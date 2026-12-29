/* SACP 质检取数 · 云壳扩展（v2.6.3）后台脚本
 * 2.6.2：自动选 TOKEN 优先“未过期的 access”（看 exp 与令牌类型，不再只按 iat）；
 *        扫描到的过期/refresh 令牌不覆盖本地仍有效的手动 TOKEN；手动保存后同步身份缓存，路由立即按新账号。
 * 职责：
 *   1. 点扩展图标 → 打开云端页面（GitHub Pages 上的 SACP云页面）
 *   2. 替云端页面转发对 sacp.seres.cn 的请求（绕开网页跨域限制）
 *   3. 替云端页面自动找 TOKEN（已开 sacp 页 / cookie / 后台临时标签页）
 *   4. 后台挂机领取：管理独立后台标签、持久化进度、停止标志与系统通知
 * 以后改界面、改取数逻辑、改列、改文案，全改云端网页，扩展不用重新加载；
 * 只有新增后台能力（如本文件的挂机协议）才需要在 edge://extensions 重新加载扩展。
 */
const CLOUD_URL_STABLE = "https://nekochan-wty.github.io/sacp.qushu/"; // 正式版（根目录，同事默认）
const CLOUD_URL_BETA = CLOUD_URL_STABLE + "beta/";                      // 先行版（/beta/，仅白名单账号）
// 先行版白名单：按登录 JWT 的工号或姓名匹配（与 beta/config.json 内门禁保持一致）。
// 壳层只负责在网页加载前选静态地址；beta 页面内部还有第二道账号门禁，两处都命中才放行。
const BETA_ALLOW_EMPLOYEES = ["wx252278", "wx099908"];
const BETA_ALLOW_NAMES = ["吴天宇", "杨林康"];
const IDENTITY_KEY = "sacp_identity";

// 统一解析 JWT payload；非 JWT / 解析失败返回 null（兼容不透明令牌）
function jwtClaims(token) {
  try {
    const part = String(token || "").split(".")[1] || "";
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - b64.length % 4) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
  } catch (e) { return null; }
}
function parseJwtIdentity(token) {
  const obj = jwtClaims(token);
  if (!obj) return null;
  const employeeNo = String(obj.employeeNo || obj.username || "").trim();
  const name = String(obj.displayName || obj.name || obj.username || "").trim();
  if (!employeeNo && !name) return null;
  return { employeeNo, name };
}
async function rememberIdentity(token) {
  const id = parseJwtIdentity(token);
  if (!id) return null;
  try { await chrome.storage.local.set({ [IDENTITY_KEY]: Object.assign({ ts: Date.now() }, id) }); } catch (e) {}
  return id;
}
function isBetaIdentity(id) {
  if (!id) return false;
  return BETA_ALLOW_EMPLOYEES.includes(String(id.employeeNo || "").trim())
    || BETA_ALLOW_NAMES.includes(String(id.name || "").trim());
}
// 仅用本地缓存的身份/TOKEN 选路，不发网络请求、不开临时标签，避免拖慢弹窗首屏。
// 取不到身份时兜底正式版；autoToken 成功后会回写身份，下一次打开即按账号分发。
async function resolveChannel() {
  try {
    const st = await chrome.storage.local.get([IDENTITY_KEY, "sacp_token"]);
    let id = st[IDENTITY_KEY];
    if (!id || (!id.employeeNo && !id.name)) id = await rememberIdentity(st.sacp_token);
    return isBetaIdentity(id) ? "beta" : "stable";
  } catch (e) { return "stable"; }
}
async function cloudBase() {
  return (await resolveChannel()) === "beta" ? CLOUD_URL_BETA : CLOUD_URL_STABLE;
}
// 点图标由 popup.html 弹窗（iframe 嵌云端页面）处理，这里不再需要 action.onClicked

// ---------- 后台挂机领取：状态存 storage，领取循环跑在独立监控小窗里（SW 休眠不影响） ----------
const CLAIM_BG_KEY = "sacp_claim_bg";
const CLAIM_BG_FINAL = new Set(["reached", "stale", "stopped", "error", "interrupted"]);
const CLAIM_WIN_W = 460, CLAIM_WIN_H = 780;
let claimTabId = null;
let claimWinId = null;

async function claimBgGet() {
  const st = await chrome.storage.local.get(CLAIM_BG_KEY);
  return st[CLAIM_BG_KEY] || { status: "idle" };
}
async function claimBgSet(patch) {
  const cur = await claimBgGet();
  const next = Object.assign({}, cur, patch, { updatedAt: Date.now() });
  await chrome.storage.local.set({ [CLAIM_BG_KEY]: next });
  return next;
}
async function claimBgNotify(title, message) {
  try {
    await chrome.notifications.create("sacp-claim-" + Date.now(), {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icon128.png"),
      title: String(title || "SACP 自动领取"),
      message: String(message || "").slice(0, 220),
      priority: 1
    });
  } catch (e) {}
}
async function claimBgStart(cfg) {
  cfg = cfg || {};
  const mode = cfg.mode === "guard" ? "guard" : "count";
  const valid = mode === "guard"
    ? (Number(cfg.high) > 0 && Number(cfg.batch) > 0)
    : (!!cfg.type && Number(cfg.count) > 0 && Number(cfg.target) > 0);
  if (!valid) throw new Error("挂机参数不完整");
  const cur = await claimBgGet();
  if ((cur.status === "running" || cur.status === "starting")) {
    let alive = false;
    try {
      if (cur.windowId != null) { await chrome.windows.get(cur.windowId); alive = true; }
      else if (cur.tabId != null) { await chrome.tabs.get(cur.tabId); alive = true; }
    } catch (e) {}
    if (alive) return { ok: true, already: true, windowId: cur.windowId || null, tabId: cur.tabId || null };
  }
  await claimBgSet({
    status: "starting",
    mode,
    config: cfg,
    type: cfg.type || "driving", scope: cfg.scope || "0",
    count: Number(cfg.count) || 0, target: Number(cfg.target) || Number(cfg.high) || 0,
    high: Number(cfg.high) || 0, batch: Number(cfg.batch) || 0,
    intervalSec: Number(cfg.intervalSec) || 60,
    accumulated: 0, round: 0,
    msg: mode === "guard" ? "正在打开监控小窗…" : "正在打开监控小窗…",
    cls: "",
    startedAt: Date.now(), finishedAt: null, stopRequested: false,
    endReason: "", windowId: null, tabId: null
  });
  // 独立 popup 型小窗：无标签栏/地址栏，可最小化；关扩展弹窗不影响，关窗或点停止才结束
  const base = await cloudBase();
  const win = await chrome.windows.create({
    url: base + "?claimbg=1",
    type: "popup",
    width: CLAIM_WIN_W,
    height: CLAIM_WIN_H
  });
  claimWinId = win.id;
  const tab = (win.tabs && win.tabs[0]) || null;
  claimTabId = tab ? tab.id : null;
  await claimBgSet({ windowId: win.id, tabId: claimTabId });
  return { ok: true, windowId: win.id, tabId: claimTabId };
}
async function claimBgHello() {
  const st = await claimBgGet();
  if (st.status === "starting") {
    await claimBgSet({
      status: "running",
      msg: st.mode === "guard" ? "监控窗已连接，开始水位守护…" : "监控窗已连接，开始领取…"
    });
  }
  let config = st.config || null;
  if (!config && st.count && st.target) {
    config = { mode: "count", type: st.type, scope: st.scope, count: st.count, target: st.target };
  }
  return {
    ok: true,
    config,
    stopRequested: !!st.stopRequested
  };
}
async function claimBgProgress(p) {
  p = p || {};
  const st = await claimBgGet();
  // 已进入终态：让后台标签停止，不再续报
  if (CLAIM_BG_FINAL.has(st.status)) return { ok: true, stop: true };
  await claimBgSet({
    status: "running",
    type: p.type || st.type,
    target: Number(p.target) || st.target,
    accumulated: Number(p.accumulated) || 0,
    round: Number(p.round) || 0,
    msg: String(p.msg || "").slice(0, 300),
    cls: p.cls || ""
  });
  const after = await claimBgGet();
  return { ok: true, stop: !!after.stopRequested };
}
async function claimBgDone(p) {
  p = p || {};
  const st0 = await claimBgGet();
  const isGuard = st0.mode === "guard";
  const map = isGuard ? {
    reached: ["reached", "水位守护已结束"],
    stale: ["stale", "水位守护已停止（连续异常）"],
    stopped: ["stopped", "水位守护已停止"],
    error: ["error", "水位守护异常停止"]
  } : {
    reached: ["reached", "自动领取已完成目标"],
    stale: ["stale", "自动领取已停止（连续无有效领取）"],
    stopped: ["stopped", "自动领取已停止"],
    error: ["error", "自动领取异常停止"]
  };
  const hit = map[p.status] || ["stopped", isGuard ? "水位守护已结束" : "自动领取已停止"];
  const st = await claimBgSet({
    status: hit[0],
    accumulated: Number(p.accumulated) || 0,
    round: Number(p.round) || 0,
    msg: String(p.msg || "").slice(0, 300),
    cls: hit[0] === "error" ? "err" : "ok",
    finishedAt: Date.now(),
    stopRequested: false,
    endReason: p.status || ""
  });
  await claimBgNotify(hit[1], p.msg || ("累计" + (isGuard ? "补领 " : "领取 ") + (p.accumulated || 0) + " 条"));
  return { ok: true, windowId: st.windowId || null, tabId: st.tabId || null };
}
async function claimBgStop() {
  await claimBgSet({ stopRequested: true, msg: "正在停止（等待当前请求结束）…" });
  return { ok: true };
}

// ---------- 转发接口请求 ----------
async function handleApi(p) {
  const method = String(p.method || "POST").toUpperCase();
  const headers = {
    accept: "application/json, text/plain, */*",
    authorization: "Bearer " + sanitizeToken(p.token)
  };
  const opt = { method, headers };
  if (method !== "GET") {
    headers["content-type"] = "application/json";
    opt.body = JSON.stringify(p.body || {});
  }
  const r = await fetch(p.url, opt);
  let j = null;
  try { j = await r.json(); } catch (e) {}
  return { status: r.status, ok: r.ok, json: j };
}

// ---------- 质检批开：打开 / 列出 / 关闭质检页标签 ----------
function assertSacpUrl(url) {
  return /^https:\/\/sacp\.seres\.cn\//.test(String(url || ""));
}
async function handleOpenTab(p) {
  const url = String((p && p.url) || "");
  if (!assertSacpUrl(url)) return { error: "只允许打开 sacp.seres.cn 的页面" };
  try {
    let winId = p.windowId;
    if (p.newWindow && winId == null) {
      const w = await chrome.windows.create({ url, focused: !!p.active, state: "maximized" });
      return { ok: true, windowId: w.id, tabId: (w.tabs && w.tabs[0] && w.tabs[0].id) || null, created: true };
    }
    const tab = await chrome.tabs.create({ url, active: !!p.active, windowId: winId });
    return { ok: true, tabId: tab.id, windowId: tab.windowId };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}
async function handleListTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: ["https://sacp.seres.cn/vector", "https://sacp.seres.cn/vector/*"] });
    return { tabs: (tabs || []).map(t => ({ id: t.id, url: t.url })) };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}
// 关闭前清除页面 beforeunload 拦截，避免浏览器弹"是否离开网站"确认框。
// addEventListener 匿名监听无法从外部移除引用，这里置空 onbeforeunload/onunload 属性为最大努力；注入带超时兜底，挂起标签跳过不堵关闭流程。
async function suppressBeforeUnload(tabId) {
  try {
    await Promise.race([
      chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => { try { window.onbeforeunload = null; window.onunload = null; } catch (e) {} }
      }),
      new Promise((resolve) => setTimeout(() => resolve(null), 3000))
    ]);
  } catch (e) {}
}
async function handleCloseTabs(p, sender) {
  try {
    let ids;
    if (p && p.mode === "all") {
      // 枚举全部质检标签，排除触发本消息的页面（保留平台主页 / 面板自身）
      const tabs = await chrome.tabs.query({ url: ["https://sacp.seres.cn/vector", "https://sacp.seres.cn/vector/*"] });
      const keep = (sender && sender.tab && sender.tab.id) != null ? sender.tab.id : null;
      ids = (tabs || []).map(t => t.id).filter(id => id !== keep);
    } else {
      ids = Array.isArray(p && p.ids) ? p.ids : [];
    }
    if (!ids.length) return { ok: true, closed: 0 };
    await Promise.all(ids.map(id => suppressBeforeUnload(id)));
    await chrome.tabs.remove(ids);
    return { ok: true, closed: ids.length };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}

// ---------- 自动获取 TOKEN ----------
function scanPageForJwt() {
  const re = new RegExp("eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}", "g");
  const hits = [];
  const push = (where, val) => {
    if (typeof val !== "string") return;
    const m = val.match(re);
    if (m) m.forEach(t => hits.push({ val: t, where }));
  };
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); push("localStorage:" + k, localStorage.getItem(k)); } } catch (e) {}
  try { for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); push("sessionStorage:" + k, sessionStorage.getItem(k)); } } catch (e) {}
  try { push("cookie", document.cookie); } catch (e) {}
  return hits;
}

function jwtIat(t) {
  const obj = jwtClaims(t);
  return obj ? (Number(obj.iat) || 0) : 0;
}
// exp（秒）；无 exp 返回 null，不武断判过期。30 秒时钟宽限，与云端页面口径一致。
function jwtExp(t) {
  const obj = jwtClaims(t);
  return obj && Number(obj.exp) ? Number(obj.exp) : null;
}
function isTokenExpired(t, nowMs) {
  const exp = jwtExp(t);
  if (exp == null) return false;
  return exp * 1000 < (nowMs || Date.now()) - 30000;
}
// 只看“令牌类型字段”，避免业务 payload 里的 refresh 字样误判；无法识别返回 unknown。
function jwtTokenKind(t) {
  const obj = jwtClaims(t);
  if (!obj) return "unknown";
  const keys = ["type", "tokenType", "token_type", "typ", "tokenUse", "token_use", "grantType", "grant_type"];
  let s = "";
  for (const k of keys) { if (obj[k] != null) s += " " + String(obj[k]); }
  s = s.toLowerCase();
  if (/refresh/.test(s)) return "refresh";
  if (/access|bearer/.test(s)) return "access";
  return "unknown";
}
// 从 Network 面板整行复制内容提取纯令牌：优先抽三段式 JWT；否则去 authorization/Bearer/引号/末尾逗号与 Cookie 片段。
function sanitizeToken(raw) {
  let s = String(raw == null ? "" : raw).trim();
  if (!s) return "";
  const m = s.match(/eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/);
  if (m) return m[0];
  s = s.replace(/^authorization\s*:\s*/i, "").replace(/^bearer\s+/i, "");
  s = s.replace(/^["']+|["',;\s]+$/g, "").trim();
  const first = s.split(/[\s,;]+/).find(Boolean);
  return first || s;
}
// 扫描候选是否明显劣于当前已保存令牌：候选过期而当前有效，或候选是 refresh 而当前是 access/未知且有效。
function tokenWorse(candidate, current) {
  if (!candidate || !current) return false;
  if (isTokenExpired(candidate) && !isTokenExpired(current)) return true;
  if (jwtTokenKind(candidate) === "refresh"
      && jwtTokenKind(current) !== "refresh"
      && !isTokenExpired(current)) return true;
  return false;
}

function pickBestToken(hits) {
  const now = Date.now();
  const uniq = [];
  const seen = new Set();
  for (const h of (hits || [])) {
    const val = h && h.val ? sanitizeToken(h.val) : "";
    if (!val || seen.has(val)) continue;
    seen.add(val);
    uniq.push({ val, where: h.where || "" });
  }
  if (!uniq.length) return null;
  const rankExpired = t => (isTokenExpired(t, now) ? 1 : 0);            // 有效/无 exp 优先于明确过期
  const rankKind = t => { const k = jwtTokenKind(t); return k === "access" ? 0 : k === "unknown" ? 1 : 2; };
  const timeScore = t => { const e = jwtExp(t); return e != null ? e : jwtIat(t); }; // 优先剩余有效期更晚，其次签发更新
  uniq.sort((a, b) =>
    rankExpired(a.val) - rankExpired(b.val) ||
    rankKind(a.val) - rankKind(b.val) ||
    timeScore(b.val) - timeScore(a.val) ||
    jwtIat(b.val) - jwtIat(a.val)
  );
  return uniq[0];
}

async function tokenFromOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: "https://sacp.seres.cn/*" });
    // 并行注入；个别挂起标签的注入会永久不返回，加超时兜底跳过，避免堵死整条取 TOKEN 链路
    const tasks = (tabs || []).map(async (tab) => {
      try {
        const res = await Promise.race([
          chrome.scripting.executeScript({ target: { tabId: tab.id }, func: scanPageForJwt }),
          new Promise((resolve) => setTimeout(() => resolve(null), 3000))
        ]);
        return (res && res[0] && res[0].result) || [];
      } catch (e) { return []; }
    });
    const all = await Promise.all(tasks);
    return all.flat();
  } catch (e) { return []; }
}

async function tokenFromCookies() {
  try {
    if (!chrome.cookies) return [];
    const list = await chrome.cookies.getAll({ domain: "sacp.seres.cn" });
    const re = new RegExp("eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}", "g");
    const hits = [];
    (list || []).forEach(c => { const m = String(c.value || "").match(re); if (m) m.forEach(t => hits.push({ val: t, where: "cookie:" + c.name })); });
    return hits;
  } catch (e) { return []; }
}

async function tokenFromHiddenTab() {
  let tab = null;
  try {
    tab = await chrome.tabs.create({ url: "https://sacp.seres.cn/", active: false });
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      const to = setTimeout(finish, 8000);
      const listener = (id, info) => { if (id === tab.id && info.status === "complete") { clearTimeout(to); try { chrome.tabs.onUpdated.removeListener(listener); } catch (e) {} finish(); } };
      chrome.tabs.onUpdated.addListener(listener);
    });
    await new Promise(r => setTimeout(r, 1200));
    const res = await Promise.race([
      chrome.scripting.executeScript({ target: { tabId: tab.id }, func: scanPageForJwt }),
      new Promise((resolve) => setTimeout(() => resolve(null), 3000))
    ]);
    return (res && res[0] && res[0].result) || [];
  } catch (e) { return []; }
  finally { if (tab && tab.id != null) { try { await chrome.tabs.remove(tab.id); } catch (e) {} } }
}

// 已打开的 sacp 页面 → cookies → 临时后台标签页 → 都没找到就用已保存的 TOKEN
async function autoToken() {
  let hits = await tokenFromOpenTabs();
  let src = "页面";
  if (!hits.length) { hits = await tokenFromCookies(); src = "Cookie"; }
  if (!hits.length) { hits = await tokenFromHiddenTab(); src = "页面"; }
  const best = pickBestToken(hits);
  const savedSt = await chrome.storage.local.get(["sacp_token"]);
  const saved = sanitizeToken(savedSt && savedSt.sacp_token);
  if (!best) {
    if (saved) { try { await rememberIdentity(saved); } catch (e) {} }
    return { token: saved || "", source: "已保存" };
  }
  // 扫描到的最佳值明确更差（过期 / 是 refresh 而本地是有效 access）时，保留用户已保存的有效 TOKEN，不覆盖。
  if (saved && tokenWorse(best.val, saved)) {
    try { await rememberIdentity(saved); } catch (e) {}
    return { token: saved, source: "已保留本地有效TOKEN" };
  }
  try {
    await chrome.storage.local.set({ sacp_token: best.val });
    await rememberIdentity(best.val);
  } catch (e) {}
  return { token: best.val, source: src };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      const type = msg && msg.type;
      const p = (msg && msg.payload) || {};
      if (type === "sacp-api") sendResponse(await handleApi(p));
      else if (type === "sacp-get-token") sendResponse(await autoToken());
      else if (type === "sacp-save-token") {
        const token = sanitizeToken(p.token || "");
        await chrome.storage.local.set({ sacp_token: token });
        // 手动保存后立即同步工号/姓名身份，壳选路与白名单不必等下次扫描；解析失败返回 null 但不影响保存。
        const identity = await rememberIdentity(token);
        sendResponse({ ok: true, identity });
      }
      else if (type === "sacp-saved-token") { const st = await chrome.storage.local.get(["sacp_token"]); sendResponse({ token: (st && st.sacp_token) || "" }); }
      else if (type === "sacp-claim-bg-start") sendResponse(await claimBgStart(p));
      else if (type === "sacp-claim-bg-hello") sendResponse(await claimBgHello());
      else if (type === "sacp-claim-bg-progress") sendResponse(await claimBgProgress(p));
      else if (type === "sacp-claim-bg-done") sendResponse(await claimBgDone(p));
      else if (type === "sacp-claim-bg-stop") sendResponse(await claimBgStop());
      else if (type === "sacp-claim-bg-state") sendResponse({ ok: true, state: await claimBgGet() });
      else if (type === "open-tab") sendResponse(await handleOpenTab(p));
      else if (type === "list-tabs") sendResponse(await handleListTabs());
      else if (type === "close-tabs") sendResponse(await handleCloseTabs(p, sender));
      else if (type === "sacp-resolve-channel") {
        const ch = await resolveChannel();
        sendResponse({ ok: true, channel: ch, url: ch === "beta" ? CLOUD_URL_BETA : CLOUD_URL_STABLE });
      }
      else sendResponse({ error: "未知消息类型：" + type });
    } catch (e) {
      sendResponse({ error: String((e && e.message) || e) });
    }
  })();
  return true; // 异步 sendResponse
});

// 监控小窗被关闭：任务仍在跑则标记中断并通知
chrome.windows.onRemoved.addListener(async (windowId) => {
  if (claimWinId === windowId) claimWinId = null;
  try {
    const st = await claimBgGet();
    if (st.windowId === windowId && (st.status === "running" || st.status === "starting")) {
      await claimBgSet({
        status: "interrupted", endReason: "closed",
        msg: "监控窗被关闭，挂机已停止", finishedAt: Date.now(), stopRequested: false
      });
      await claimBgNotify("自动领取已中断", "监控窗被关闭，领取已停止。");
    }
  } catch (e) {}
});

// 兜底：旧版隐藏标签被关（新小窗模式由 windows.onRemoved 主处理；终态守卫防重复通知）
chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (claimTabId === tabId) claimTabId = null;
  try {
    const st = await claimBgGet();
    if (st.tabId === tabId && st.windowId == null && (st.status === "running" || st.status === "starting")) {
      await claimBgSet({
        status: "interrupted", endReason: "closed",
        msg: "后台页面被关闭，挂机已停止", finishedAt: Date.now(), stopRequested: false
      });
      await claimBgNotify("自动领取已中断", "后台页面被关闭，领取已停止。");
    }
  } catch (e) {}
});

// 点击挂机通知：聚焦并还原对应的监控小窗
if (chrome.notifications && chrome.notifications.onClicked) {
  chrome.notifications.onClicked.addListener(async (nid) => {
    if (!String(nid || "").startsWith("sacp-claim-")) return;
    try {
      const st = await claimBgGet();
      const winId = st.windowId || claimWinId;
      if (winId != null) {
        try {
          const w = await chrome.windows.get(winId);
          if (w && w.state === "minimized") await chrome.windows.update(winId, { state: "normal" });
          await chrome.windows.update(winId, { focused: true });
          return;
        } catch (e) {}
      }
      const tabId = st.tabId || claimTabId;
      if (tabId != null) {
        const t = await chrome.tabs.update(tabId, { active: true });
        if (t && t.windowId != null) await chrome.windows.update(t.windowId, { focused: true });
      }
    } catch (e) {}
  });
}