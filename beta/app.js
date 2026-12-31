/* SACP 质检取数 · 云端页面 app.js（v2.6.1）
 * 部署在 GitHub Pages（仓库 sacp-qushu 根目录），浏览器打开即用；
 * 通过扩展桥（window.postMessage ↔ bridge.js ↔ background.js）调 SACP 接口和自动取 TOKEN。
 * 改这个文件 push 到 GitHub 后，所有人刷新页面即生效，扩展不用重新加载。
 * 流程：① 选日期+拉取内容 → ② 状态细化 → ③ 选格式/列 → 确定下载
 */
(() => {
  const VERSION = "3.1.1-beta.7先行版";
  // ---------- 与扩展后台通信 ----------
  const BRIDGE_CH = "sacp-bridge";
  let __seq = 0;
  const __pending = new Map();
  window.addEventListener("message", (ev) => {
    const d = ev.data;
    // 只处理扩展桥回来的「响应」：必须带 ok(布尔)；请求是自己发出去的（没有 ok），要忽略
    if (!d || d.__sacp !== BRIDGE_CH || !d.id || typeof d.ok !== "boolean") return;
    const p = __pending.get(d.id);
    if (!p) return;
    __pending.delete(d.id);
    clearTimeout(p.timer);
    if (d.ok) p.resolve(d.data); else p.reject(new Error(d.error || "扩展返回错误"));
  });
  function extSend(type, payload) {
    return new Promise((resolve, reject) => {
      const id = ++__seq;
      const timer = setTimeout(() => { if (__pending.has(id)) { __pending.delete(id); reject(new Error("扩展无响应：请用 Edge 打开本页，并确认「SACP 质检取数」扩展已启用")); } }, 60000);
      __pending.set(id, { resolve, reject, timer });
      window.postMessage({ __sacp: BRIDGE_CH, id, type, payload: payload || {} }, "*");
    });
  }

  // 直连网关：浏览器实测 github.io → sacp.seres.cn 跨域已放行，优先 fetch；
  // 仅当直连在网络层被拦（离线/跨域被拦）时，才回退到扩展后台兜底转发。
  async function directRequest(p) {
    const method = String(p.method || "POST").toUpperCase();
    const headers = { authorization: "Bearer " + p.token };
    const opt = { method, headers };
    if (method !== "GET") { headers["content-type"] = "application/json"; opt.body = JSON.stringify(p.body || {}); }
    const res = await fetch(p.url, opt);
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    return { status: res.status, ok: res.ok, json };
  }
  // ===================== 先行版（beta）访问门禁 =====================
  // 仅 beta/config.json 显式 betaGate=true 时启用：用 SACP TOKEN 解出的工号/姓名做前端白名单。
  // 这是防同事误开的“前端软门禁”，不是服务端鉴权（公开仓库 JS 可被查看/绕过）；
  // 接口安全仍由使用者本人 TOKEN 保证，前端不内置任何令牌。
  const BETA = {
    enabled: false,
    authed: false,
    allowEmp: [],
    allowName: [],
    ready: null,
    resolveReady: null
  };
  BETA.ready = new Promise(res => { BETA.resolveReady = res; });

  function betaIdentity() {
    const tok = getToken();
    if (!tok) return { tok: "", emp: "", owner: "", ok: false };
    const emp = String(tokenEmployeeNo(tok) || "");
    const owner = String(tokenOwner(tok) || "");
    const ok = BETA.allowEmp.some(x => x && emp === String(x)) ||
               BETA.allowName.some(x => x && owner === String(x));
    return { tok, emp, owner, ok };
  }

  function betaMaskRender(state, info) {
    let mask = document.getElementById("betaGateMask");
    if (!mask) {
      mask = document.createElement("div");
      mask.id = "betaGateMask";
      mask.style.cssText = "position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:24px;background:linear-gradient(160deg,#fff5f5,#fde8e8);font-family:system-ui,'Microsoft YaHei',sans-serif;";
      document.body.appendChild(mask);
    }
    const btnStyle = "padding:8px 16px;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;border:1px solid #e0b4b4;";
    let main = "";
    if (state === "checking") {
      main = `<div style="font-size:15px;font-weight:800;color:#a51f18">正在校验先行版权限…</div>
              <div style="margin-top:8px;font-size:13px;color:#8a6a6a">正在读取 SACP 登录态，请稍候。</div>`;
    } else if (state === "notoken") {
      main = `<div style="font-size:17px;font-weight:800;color:#a51f18">未检测到登录态</div>
              <div style="margin-top:10px;font-size:13px;line-height:1.7;color:#7a5a5a">请用已登录授权账号的 Edge，并通过「SACP 质检取数」云壳打开本页；<br>登录 SACP 后点下方按钮重新检测。</div>
              <div id="betaWho" style="margin-top:8px;font-size:12px;color:#9a6a6a"></div>
              <div style="margin-top:18px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
                <button id="betaRetry" style="${btnStyle}background:#a51f18;color:#fff;border-color:#a51f18">重新检测</button>
                <button id="betaHome" style="${btnStyle}background:#fff;color:#a51f18">返回正式版</button>
              </div>`;
    } else {
      main = `<div style="font-size:17px;font-weight:800;color:#a51f18">先行版仅限授权账号</div>
              <div style="margin-top:10px;font-size:13px;line-height:1.7;color:#7a5a5a">当前 SACP 账号不在先行版白名单内。<br>请切换到授权账号后重新检测。</div>
              <div id="betaWho" style="margin-top:8px;font-size:12px;color:#9a6a6a"></div>
              <div style="margin-top:18px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
                <button id="betaRetry" style="${btnStyle}background:#a51f18;color:#fff;border-color:#a51f18">重新检测</button>
                <button id="betaHome" style="${btnStyle}background:#fff;color:#a51f18">返回正式版</button>
              </div>`;
    }
    mask.innerHTML = `<div style="max-width:380px;width:100%;background:#fff;border:1px solid #f3c9c9;border-radius:16px;box-shadow:0 12px 40px rgba(165,31,24,.15);padding:28px 24px;text-align:center">${main}</div>`;
    const who = mask.querySelector("#betaWho");
    if (who && info && (info.owner || info.emp)) who.textContent = `当前账号：${info.owner || ""} ${info.emp || ""}`;
    const rb = mask.querySelector("#betaRetry");
    if (rb) rb.onclick = () => location.reload();
    const hb = mask.querySelector("#betaHome");
    if (hb) hb.onclick = () => { location.href = "../"; };
  }

  function betaMaskRemove() {
    const m = document.getElementById("betaGateMask");
    if (m) m.remove();
  }

  async function betaGateStart() {
    if (!BETA.enabled) { BETA.authed = true; BETA.resolveReady(true); return; }
    betaMaskRender("checking");
    const deadline = Date.now() + 20000;
    let info = betaIdentity();
    while (!info.tok && Date.now() < deadline) {
      await sleep(600); // 等云壳自动取 TOKEN / 启动回填
      info = betaIdentity();
    }
    info = betaIdentity();
    if (info.ok) {
      BETA.authed = true;
      betaMaskRemove();
      BETA.resolveReady(true);
    } else {
      BETA.authed = false;
      betaMaskRender(info.tok ? "denied" : "notoken", info);
      BETA.resolveReady(false);
    }
  }

  // 网络层统一闸门：beta 未授权前不发出任何 SACP 业务请求（含后台挂机自动领取）
  async function betaEnsure() {
    if (!BETA.enabled) return true;
    await BETA.ready;
    return BETA.authed;
  }

  async function callApi(p) {
    if (CFG.masterOff) throw new Error("功能已停用");
    if (BETA.enabled) {
      const allowed = await betaEnsure();
      if (!allowed) throw new Error("先行版未授权：当前 SACP 账号不在白名单");
    }
    try { return await directRequest(p); }
    catch (netErr) { return await extSend("sacp-api", p); }
  }

  // ===================== 云配置 =====================
  // ★ 把 GitHub 仓库里 config.json 的 Raw 地址填这里；留空 = 只用下面内置默认配置
  //   例：https://raw.githubusercontent.com/你的用户名/仓库名/main/config.json
  //       国内不稳可用：https://cdn.jsdelivr.net/gh/你的用户名/仓库名@main/config.json
  const CONFIG_URL = ""; // 留空 = 读取同目录 config.json（GitHub Pages 同仓库，改完刷新即生效）

  const DEFAULT_CONFIG = {
    api: "https://sacp.seres.cn/gateway/sacp-label-train-server/api/data-quality-checks/page",
    pageSize: 200,
    statusDesc: { "1": "质检中", "2": "质检通过", "3": "质检不通过", "4": "待复检", "6": "通过含告警" },
    columns: [
      { key: "date", title: "日期", width: 12 },
      { key: "datasetName", title: "数据集名称", width: 42 },
      { key: "taskTypeName", title: "任务类型", width: 20.71 },
      { key: "version", title: "版本", width: 8 },
      { key: "link", title: "任务链接", width: 17.86 },
      { key: "qualityUserName", title: "质检员", width: 12.14 },
      { key: "qualityStatusDesc", title: "质检状态", width: 14 }
    ],
    defaultFmt: "xlsx",      // 打开弹窗默认选中的导出格式
    fontName: "Arial",       // 导出 xlsx 字体（腾讯文档默认字体）
    smallFontCols: ["taskTypeName", "version", "qualityStatusDesc"], // 这些列导出统一用 9 号字
    fontSizes: { date: 10, datasetName: 10, taskTypeName: 9, version: 9, qualityUserName: 10, qualityStatusDesc: 9 }, // 按列指定导出字号（未列出的列 11 号）
    colAligns: { qualityUserName: "center" }, // 按列指定水平对齐（center 居中）
    latestVersion: "",       // 云端最新版本号；比本地大时弹窗提示「发现新版本」
    notice: "",              // 最新公告文案（打开弹窗提示）
    changelog: [],           // 历史更新日志 [{ version, text }]，新的在前；「更新日志」按钮里全部展示
    claimApi: "https://sacp.seres.cn/gateway/sacp-label-train-server/api/data-quality-checks",
    claimListApis: {
      preprocess: "https://sacp.seres.cn/gateway/sacp-label-train-server/api/prebrush/datasets/page"
    },
    claimPageSize: 500,      // 池子列表接口每页最多 500（实测）
    claimBatchSize: 200,     // 领取接口每批提交数量
    // 先行版门禁（仅 beta/config.json 开启；正式版恒为关闭）
    channel: "",             // "beta" = 先行通道
    betaGate: false,         // 是否启用按 SACP 工号/姓名的前端白名单
    betaAllowEmployeeNos: [],
    betaAllowNames: [],
    // 全局熔断总闸：masterOff=true 时全部功能停用，只留提示，不发业务请求、不起自动流程
    masterOff: false,
    masterMsg: ""
  };
  let CFG = JSON.parse(JSON.stringify(DEFAULT_CONFIG));

  // 默认 TOKEN（在扩展里点「保存 TOKEN」后会改用你填的那串）
  const DEFAULT_TOKEN = ""; // 云端页面不内置 TOKEN（公开仓库不放令牌），靠扩展自动获取或手动粘贴
  const MODE_STATUS = { zj: [1], fj: [4], done: [2, 3, 6], all: null };

  // 台账列的取值规则（key → 取数函数）；列的顺序/标题/宽度/是否启用由 config.columns 决定
  const COL_GETTERS = {
    date: (x, ctx) => ctx.ledgerDate,
    datasetName: x => x.datasetName || "",
    taskTypeName: x => x.taskTypeName || "",
    version: x => x.version || "",
    link: x => linkOf(x),
    qualityUserName: (x, ctx) => ctx.owner || x.qualityUserName || x.qualityUser || "",
    qualityStatusDesc: x => ledgerStatusOf(x)
  };
  const ledgerCols = () => (CFG.columns || []).filter(c => c && COL_GETTERS[c.key]).map(c => ({
    key: c.key, title: c.title || c.key, width: Number(c.width) || 14, get: COL_GETTERS[c.key]
  }));

  const $ = id => document.getElementById(id);
  let SCOPED = null;       // 按 ① 条件过滤后的基础集合（未按②状态细化）
  let MODES = [];          // ① 拉取内容（可多选）：done / zj / fj / all
  let TIME_FROM = "";      // 时段筛选 HH:MM（空 = 不限）
  let TIME_TO = "";
  let PULL_DATE = "";      // ①里选的日期 YYYY-MM-DD
  let PULL_LIMIT = 0;      // ①里填的数量上限（0 = 不限）
  let STATUSES = [];       // SCOPED 中出现过的状态码
  let cur = null;          // 当前导出 { list, tag, desc }

  const pad = n => String(n).padStart(2, "0");
  const fmtDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmtTime = t => (t ? new Date(t).toLocaleString() : "");
  const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  const dayEnd = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
  const count = (arr, f) => arr.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m; }, {});
  const statusKey = x => `[${x.qualityStatus}] ${statusTextOf(x)}`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
  // 编辑器 / 素材接口的训练态 specVersionCode：按任务编码精确映射；列表若直接带 specVersionCode 则优先使用。
  // 未知类型维持普通泊车兜底，避免影响既有行车 / 泊车链接。
  const TRAIN_SPEC = {
    driving: "OCC_DRIVING_PRELABEL_TRAIN_1.0.0",
    parking: "OCC_PRELABEL_TRAIN_1.0.0",
    ciParking: "CI_OCC_PARKING_PRELABEL_TRAIN_1.0.0"
  };
  function specVersionOf(x) {
    const direct = x && (x.specVersionCode || x.specVersion);
    if (typeof direct === "string" && /^[A-Za-z0-9._-]+$/.test(direct) && /_TRAIN_[\d.]+$/i.test(direct)) return direct;
    const s = `${(x && x.taskTypeCode) || ""} ${(x && x.taskTypeName) || ""}`;
    // CI 泊车真值预刷（编码形如 CI_OCC_PARKING_PRELABEL）：要求独立 CI 标识 + OCC + 泊车，避免匹配名称里偶然出现的 ci 字母。
    if (/(^|[^A-Z0-9])CI([^A-Z0-9]|$)/i.test(s) && /OCC/i.test(s) && /PARKING|泊车/i.test(s)) return TRAIN_SPEC.ciParking;
    if (/DRIVING|行车/i.test(s)) return TRAIN_SPEC.driving;
    return TRAIN_SPEC.parking;
  }
  const linkOf = x => x.datasetId
    ? `https://sacp.seres.cn/vector/?dataId=${x.datasetId}&sourceType=Train&mode=View&specVersionCode=${specVersionOf(x)}`
    : "";
  // 质检取数任务类型：主筛选走服务端 taskTypeCode（单值字符串，传数组会 500；编码与领取/本人余量一致）。
  // taskKindOf 仅用于首页采样校验服务端是否真按类型返回，以及摘要展示，不再拿它本地过滤全量数据。
  const QUALITY_TYPE_CODE = { driving: "OCC_DRIVING_PRELABEL", parking: "OCC_PRELABEL" };
  function taskKindOf(x) {
    const s = `${(x && x.taskTypeCode) || ""} ${(x && x.taskTypeName) || ""}`;
    if (/DRIVING|行车/i.test(s)) return "driving";
    if (/OCC_PRELABEL|PARKING|泊车/i.test(s)) return "parking";
    return "other";
  }
  function taskFilterLabel(f) {
    return f === "driving" ? "仅行车" : f === "parking" ? "仅泊车" : "全部类型";
  }
  const parseDay = s => {
    const p = String(s || "").split(/[-\/]/).map(Number);
    if (p.length !== 3 || p.some(isNaN)) return null;
    return new Date(p[0], p[1] - 1, p[2]);
  };
  // 时间段 HH:MM → 当天第几分钟；withinTime(t, 起, 止) 判断时间戳的本地时:分是否在 [起, 止] 内（含两端）
  const parseHM = s => {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(s || "").trim());
    if (!m) return null;
    const h = Number(m[1]), mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  };
  const withinTime = (t, fromMin, toMin) => {
    if (fromMin == null && toMin == null) return true;
    if (t == null || t === "") return false;
    const d = new Date(Number(t));
    const mm = d.getHours() * 60 + d.getMinutes();
    return mm >= (fromMin == null ? 0 : fromMin) && mm <= (toMin == null ? 1439 : toMin);
  };

  const BASE_BODY = {
    dataType: null, taskTypeCode: null, demandSceneIdList: null, opTags: null,
    qualityStatusList: null, recordSource: null, autoQualityCheckStatus: null,
    qualityUser: null, issueContentCode: null, versionList: null, id: null,
    datasetNameList: null, storagePath: null,
    createTimeStart: null, createTimeEnd: null,
    finishTimeStart: null, finishTimeEnd: null,
    claimTimeStart: null, claimTimeEnd: null,
    pageNo: 1, pageSize: DEFAULT_CONFIG.pageSize
  };

  // 解析 JWT payload（不校验签名，仅用于展示/工号/过期判断；鉴权仍以服务端为准）
  function parseJwtClaims(token) {
    try {
      const part = String(token || "").split(".")[1] || "";
      if (!part) return null;
      const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64 + "=".repeat((4 - b64.length % 4) % 4));
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
    } catch (e) { return null; }
  }

  // 从 TOKEN（JWT）里解出本人姓名：导出 Excel 的质检员列一律填这个，保证和密钥的人一致
  function tokenOwner(token) {
    const obj = parseJwtClaims(token);
    return obj ? (obj.displayName || obj.username || "") : "";
  }

  // 从 TOKEN 解出本人 employeeNo（工号），台账按 qualityUser=工号 过滤
  function tokenEmployeeNo(token) {
    const obj = parseJwtClaims(token);
    return obj ? (obj.employeeNo || obj.username || "") : "";
  }

  // 质检状态（预览/统计用）：用台账文案（质检通过/质检不通过/通过含告警），认不出再用接口描述
  function statusTextOf(x) {
    const s = Number(x.qualityStatus);
    return CFG.statusDesc[s] || x.qualityStatusDesc || "";
  }

  // 导出台账的质检状态列：质检中（1）、待复检（4）还没出最终质检结果 → 留空；通过/通过含告警/不通过按实际填
  function ledgerStatusOf(x) {
    const s = Number(x.qualityStatus);
    return (s === 1 || s === 4) ? "" : statusTextOf(x);
  }

  // 从网络面板复制时可能带整行 authorization: Bearer xxx、引号、末尾逗号/换行；
  // 优先直接抽取三段式 JWT；抽不到（可能是不透明令牌）再做前缀/符号清洗，绝不清空原值。
  const JWT_RE = /eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/;
  function sanitizeToken(raw) {
    let t = String(raw == null ? "" : raw).trim();
    if (!t) return "";
    const m = t.match(JWT_RE);
    if (m) return m[0];
    return t
      .replace(/^authorization\s*:\s*/i, "")
      .replace(/^bearer\s+/i, "")
      .replace(/^["'`]+|["'`,;\s]+$/g, "")
      .trim();
  }

  // exp 判定：无 exp 字段时不武断判过期（hasExp=false），避免误杀非标准令牌
  function tokenExpInfo(token) {
    const o = parseJwtClaims(token);
    if (!o) return { jwt: false, hasExp: false, expired: false, expAt: 0 };
    if (!o.exp) return { jwt: true, hasExp: false, expired: false, expAt: 0 };
    const expMs = Number(o.exp) * 1000;
    return { jwt: true, hasExp: true, expired: expMs < Date.now() - 30000, expAt: expMs };
  }

  function tokenTail(token) {
    const t = String(token || "");
    return t.length > 10 ? t.slice(-6) : "";
  }

  // 401 时给出可操作的区分诊断，而不是一律“已过期”
  function tokenAuthHint(token) {
    const t = sanitizeToken(token);
    if (!t) return "TOKEN 为空，请先点「获取」或粘贴 TOKEN";
    const info = tokenExpInfo(t);
    if (!info.jwt) {
      return "TOKEN 格式不是常见的三段式 JWT：若你是从网络面板复制，请只复制请求头 authorization 里 Bearer 后面那串（eyJ 开头、两个点分三段），不要复制整行或 Cookie";
    }
    if (info.expired) {
      return "TOKEN 已过期（到期时间 " + new Date(info.expAt).toLocaleString() + "），请重新登录 SACP 后点「获取」，或复制最新请求里的 Bearer 值";
    }
    return "TOKEN 被服务端拒绝：可能复制成了刷新令牌/其他环境的令牌、与当前登录账号不符，或扩展缓存了旧 TOKEN；请重新获取最新 TOKEN（尾号 " + tokenTail(t) + "）";
  }

  function getToken() {
    return sanitizeToken($("token").value);
  }

  // 账号收纳条：登录成功显示姓名/工号，TOKEN 默认折叠，只在展开时可见
  function setAcctOpen(open) {
    const detail = $("acctDetail");
    const btn = $("acctToggle");
    const box = $("acctBox");
    if (detail) detail.hidden = !open;
    if (btn) btn.textContent = open ? "收起" : "查看";
    // 获取/复制失败等需要展开输入框时，连带打开右上角账号浮层
    if (open && box) box.hidden = false;
  }
  function renderAcct() {
    const box = $("acctBox");
    if (!box) return;
    const t = getToken();
    const name = t ? tokenOwner(t) : "";
    const emp = t ? tokenEmployeeNo(t) : "";
    const nm = $("acctName");
    const em = $("acctEmp");
    const cp = $("acctCopy");
    box.classList.toggle("on", !!t);
    if (nm) nm.textContent = !t ? "未获取登录态" : (name || "已保存 TOKEN");
    if (em) {
      const exp = t ? tokenExpInfo(t) : null;
      if (exp && exp.expired) {
        em.textContent = "TOKEN 已过期，请重新获取或粘贴";
        em.style.color = "#d83931";
      } else {
        em.style.color = "";
        em.textContent = emp
          ? ("工号 " + emp)
          : (t ? "未能从 TOKEN 解析工号" : "点右侧「获取」，或展开手动粘贴");
      }
    }
    if (cp) cp.disabled = !t;
    const chip = $("acctChip");
    const chipName = $("acctChipName");
    if (chip) {
      chip.classList.toggle("on", !!t);
      chip.classList.toggle("need", !t);
      chip.title = !t ? "点击获取或粘贴 TOKEN" : (emp ? ("工号 " + emp) : "账号与 TOKEN");
    }
    if (chipName) chipName.textContent = !t ? "未登录" : (name || "TOKEN");
  }

  function setMsg(text, cls) {
    const el = $("msg");
    el.textContent = text || "";
    el.className = cls || "";
  }

  // ========== 运营标签：可搜索多选下拉（领取 / 释放共用） ==========
  // 已知预置标签：服务端按标签“名称字符串”精确匹配。平台运营标签字典较杂（异形/异型系列、安全岛等），
  // 这里先放已确认的名称；其余靠手动输入与列表 opScenes 自动聚合补全，并持久化在本机。
  const OP_TAG_PRESETS = ["异形车", "异型车", "异型车-评测", "高速晴天异形车-评测", "安全岛"];
  const OP_TAG_EXTRA_KEY = "sacp_op_tag_extra_v1";
  function loadOpTagExtra() {
    try {
      const a = JSON.parse(localStorage.getItem(OP_TAG_EXTRA_KEY) || "[]");
      return Array.isArray(a) ? a.map(x => String(x == null ? "" : x).trim()).filter(Boolean) : [];
    } catch (e) { return []; }
  }
  let OP_TAG_EXTRA = loadOpTagExtra();
  function saveOpTagExtra() {
    try { localStorage.setItem(OP_TAG_EXTRA_KEY, JSON.stringify(OP_TAG_EXTRA.slice(-300))); } catch (e) {}
  }
  // 归一化为去重标签名数组；兼容旧 "all" / 单字符串 / 逗号顿号分隔 / 数组。空数组 = 全部（不传 opScenes）。
  function normalizeOpScenes(v) {
    if (Array.isArray(v)) {
      return [...new Set(v.map(x => String(x == null ? "" : x).trim()).filter(Boolean))];
    }
    if (v == null) return [];
    const s = String(v).trim();
    if (!s || s === "all") return [];
    return [...new Set(s.split(/[,，;；、\n]+/).map(x => x.trim()).filter(Boolean))];
  }
  function allOpTagOptions() {
    return [...new Set([...OP_TAG_PRESETS, ...OP_TAG_EXTRA])];
  }
  const opTagPickers = new Set();
  // 从列表行 opScenes 自动聚合候选并持久化（预置不重复存，只增不删）。
  function collectOpScenes(list) {
    let changed = false;
    (list || []).forEach(it => {
      const arr = it && it.opScenes;
      if (Array.isArray(arr)) arr.forEach(x => {
        const s = String(x == null ? "" : x).trim();
        if (s && !OP_TAG_PRESETS.includes(s) && !OP_TAG_EXTRA.includes(s)) {
          OP_TAG_EXTRA.push(s); changed = true;
        }
      });
    });
    if (changed) {
      saveOpTagExtra();
      const opts = allOpTagOptions();
      opTagPickers.forEach(p => { try { p.addOptions(opts); } catch (e) {} });
    }
  }
  // 仿平台原生：搜索/选择输入框 + 候选勾选 + 清空/确定；选中以 chips 呈现，不选 = 全部。
  function createOpTagPicker(mount, opts) {
    opts = opts || {};
    if (!mount) return null;
    let selected = normalizeOpScenes(opts.values);
    let draft = selected.slice();
    let optionList = allOpTagOptions();
    let disabled = false;
    let open = false;
    mount.classList.add("opick-mount");
    mount.innerHTML =
      '<div class="opick">' +
        '<div class="opick-trigger" tabindex="0">' +
          '<span class="opick-chips" style="display:contents"></span>' +
          '<span class="ph">全部（不选 = 不限运营标签）</span>' +
          '<span class="opick-caret">▾</span>' +
        '</div>' +
        '<div class="opick-menu">' +
          '<input class="opick-search" type="text" placeholder="搜索标签，或输入完整标签名后回车添加" />' +
          '<div class="opick-list"></div>' +
          '<div class="opick-foot">' +
            '<span class="cnt"></span>' +
            '<span class="btns"><button type="button" class="clear">清空</button><button type="button" class="ok">确定</button></span>' +
          '</div>' +
        '</div>' +
      '</div>';
    const root = mount.querySelector(".opick");
    const trigger = root.querySelector(".opick-trigger");
    const chipsBox = root.querySelector(".opick-chips");
    const ph = root.querySelector(".ph");
    const search = root.querySelector(".opick-search");
    const listBox = root.querySelector(".opick-list");
    const cnt = root.querySelector(".cnt");
    const btnClear = root.querySelector(".clear");
    const btnOk = root.querySelector(".ok");

    function emit() {
      try { mount.dispatchEvent(new Event("change", { bubbles: true })); } catch (e) {}
      if (typeof opts.onChange === "function") { try { opts.onChange(selected.slice()); } catch (e) {} }
    }
    function renderChips() {
      chipsBox.innerHTML = "";
      ph.style.display = selected.length ? "none" : "";
      selected.forEach(name => {
        const c = document.createElement("span");
        c.className = "opick-chip";
        const t = document.createElement("span");
        t.textContent = name;
        const x = document.createElement("b");
        x.textContent = "×";
        x.title = "移除";
        x.addEventListener("click", (e) => {
          e.stopPropagation();
          if (disabled) return;
          selected = selected.filter(s => s !== name);
          draft = draft.filter(s => s !== name);
          renderChips(); renderList(search.value); emit();
        });
        c.appendChild(t); c.appendChild(x);
        chipsBox.appendChild(c);
      });
    }
    function addExtra(name) {
      const s = String(name || "").trim();
      if (!s) return;
      if (!OP_TAG_PRESETS.includes(s) && !OP_TAG_EXTRA.includes(s)) {
        OP_TAG_EXTRA.push(s); saveOpTagExtra(); optionList = allOpTagOptions();
      }
      if (!optionList.includes(s)) optionList.push(s);
      if (!draft.includes(s)) draft.push(s);
    }
    function updateCnt() { cnt.textContent = draft.length ? "已选 " + draft.length + " 个" : "不选 = 全部"; }
    function renderList(filter) {
      const kw = String(filter || "").trim().toLowerCase();
      const kwRaw = String(filter || "").trim();
      const matched = optionList.filter(n => !kw || n.toLowerCase().includes(kw));
      listBox.innerHTML = "";
      const exact = !!kw && optionList.some(n => n.toLowerCase() === kw);
      if (kwRaw && !exact) {
        const add = document.createElement("div");
        add.className = "opick-opt opick-add";
        const pre = document.createElement("span"); pre.textContent = "＋ 添加 “";
        const mid = document.createElement("span"); mid.textContent = kwRaw;
        const suf = document.createElement("span"); suf.textContent = "”";
        add.appendChild(pre); add.appendChild(mid); add.appendChild(suf);
        add.addEventListener("mousedown", (e) => { e.preventDefault(); addExtra(kwRaw); search.value = ""; renderList(""); search.focus(); });
        listBox.appendChild(add);
      }
      if (!matched.length && !(kwRaw && !exact)) {
        const em = document.createElement("div");
        em.className = "opick-empty";
        em.textContent = kwRaw ? "无匹配标签，可回车直接添加该名称" : "暂无候选，可直接输入完整标签名";
        listBox.appendChild(em);
      }
      matched.forEach(name => {
        const lab = document.createElement("label");
        lab.className = "opick-opt";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = draft.includes(name);
        cb.addEventListener("change", () => {
          if (cb.checked) { if (!draft.includes(name)) draft.push(name); }
          else draft = draft.filter(s => s !== name);
          updateCnt();
        });
        const tx = document.createElement("span");
        tx.textContent = name;
        lab.appendChild(cb); lab.appendChild(tx);
        if (!OP_TAG_PRESETS.includes(name) && OP_TAG_EXTRA.includes(name)) {
          const src = document.createElement("span");
          src.className = "src"; src.textContent = "已记录";
          lab.appendChild(src);
        }
        lab.addEventListener("mousedown", (e) => {
          if (e.target.tagName !== "INPUT") { e.preventDefault(); cb.checked = !cb.checked; cb.dispatchEvent(new Event("change")); }
        });
        listBox.appendChild(lab);
      });
      updateCnt();
    }
    function openMenu() {
      if (disabled) return;
      open = true; root.classList.add("open");
      draft = selected.slice();
      search.value = ""; renderList("");
      setTimeout(() => { try { search.focus(); } catch (e) {} }, 0);
    }
    function closeMenu(commit) {
      if (!open) return;
      if (commit) { selected = draft.slice(); renderChips(); emit(); }
      else { draft = selected.slice(); }
      open = false; root.classList.remove("open");
    }
    trigger.addEventListener("click", () => { if (open) closeMenu(true); else openMenu(); });
    trigger.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (open) closeMenu(true); else openMenu(); }
    });
    search.addEventListener("input", () => renderList(search.value));
    search.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const v = search.value.trim();
        if (v) { addExtra(v); search.value = ""; renderList(""); }
      } else if (e.key === "Escape") { closeMenu(false); }
    });
    btnOk.addEventListener("click", (e) => { e.stopPropagation(); closeMenu(true); });
    btnClear.addEventListener("click", (e) => {
      e.stopPropagation();
      draft = []; selected = [];
      renderChips(); renderList(""); emit(); closeMenu(false);
    });
    document.addEventListener("pointerdown", (e) => { if (open && !root.contains(e.target)) closeMenu(true); });
    renderChips(); renderList("");
    const api = {
      getValues: () => selected.slice(),
      setValues(v) { selected = normalizeOpScenes(v); draft = selected.slice(); renderChips(); if (open) renderList(search.value); },
      addOptions(o) {
        optionList = normalizeOpScenes([...optionList, ...(Array.isArray(o) ? o : [o])]);
        if (open) renderList(search.value);
      },
      setDisabled(d) { disabled = !!d; root.classList.toggle("is-disabled", disabled); if (disabled) closeMenu(false); }
    };
    opTagPickers.add(api);
    return api;
  }
  let claimOpPicker = null, releaseOpPicker = null;
  function initOpTagPickers() {
    const c = document.getElementById("claimOpTagBox");
    if (c && !claimOpPicker) claimOpPicker = createOpTagPicker(c, {});
    const r = document.getElementById("releaseOpTagBox");
    if (r && !releaseOpPicker) releaseOpPicker = createOpTagPicker(r, {});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initOpTagPickers);
  else initOpTagPickers();

  async function pullPage(token, p, statusList, taskTypeCode, opTag) {
    const body = { ...BASE_BODY, taskTypeCode: taskTypeCode || null, pageSize: CFG.pageSize || DEFAULT_CONFIG.pageSize, qualityStatusList: statusList, pageNo: p };
    const pullOpScenes = normalizeOpScenes(opTag);
    if (pullOpScenes.length) body.opScenes = pullOpScenes;
    const res = await callApi({
      url: CFG.api || DEFAULT_CONFIG.api,
      token, method: "POST",
      body
    });
    if (res.status === 401) throw new Error("401：" + tokenAuthHint(token));
    if (res.status === 403) throw new Error("403 无权限（TOKEN 与当前账号不符或已失效）");
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = res.json || {};
    // 该接口成功时 code 为 0（兼容 200 / 无 code）
    if (j && j.code != null && Number(j.code) !== 0 && Number(j.code) !== 200) {
      throw new Error("接口返回异常: " + (j.msg || j.code));
    }
    const pullData = j.data || {};
    collectOpScenes(pullData.list);
    return pullData;
  }

  // 通用 SACP POST（池子查询 / 领取共用）
  async function sacpPost(token, url, body) {
    const res = await callApi({ url, token, method: "POST", body: body || {} });
    if (res.status === 401) throw new Error("401：" + tokenAuthHint(token));
    if (res.status === 403) throw new Error("403 无权限（TOKEN 与当前账号不符或已失效）");
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = res.json || {};
    if (j && j.code != null && Number(j.code) !== 0 && Number(j.code) !== 200) {
      throw new Error(j.msg || ("接口返回异常: " + j.code));
    }
    return j;
  }

  // 通用 SACP GET（素材信息接口；info 只支持 GET，不带请求体）
  async function sacpGet(token, url) {
    const res = await callApi({ url, token, method: "GET" });
    if (res.status === 401) throw new Error("401：" + tokenAuthHint(token));
    if (res.status === 403) throw new Error("403 无权限（TOKEN 与当前账号不符或已失效）");
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = res.json || {};
    if (j.code != null && Number(j.code) !== 0 && Number(j.code) !== 200) {
      throw new Error(j.msg || ("接口返回异常: " + j.code));
    }
    return j.data || {};
  }

  // ---------- 更多功能：无素材数据排查（仅质检中） ----------
  let PROBE_BAD = [], PROBE_ERRS = [];
  function probeVectorUrl(x) {
    return `https://sacp.seres.cn/gateway/sacp-vector-server/data/info/${x.datasetId}?sourceType=Train&specVersionCode=${specVersionOf(x)}`;
  }
  function probeSetMsg(text, cls) { const el = $("probeMsg"); if (!el) return; el.textContent = text || ""; el.className = cls || "hint"; }
  function probeCopyMsg(text, cls) { const el = $("probeCopyMsg"); if (!el) return; el.textContent = text || ""; el.className = cls || "hint"; }
  function probeCell(v) { const s = String(v == null ? "" : v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

  function renderProbeResult(totalN, bad, errs) {
    errs = errs || [];
    let html = `<div>共核对 <b>${totalN}</b> 条质检中数据，其中素材为空 <b>${bad.length}</b> 条。</div>`;
    if (errs.length) html += `<div style="color:#b06000;margin-top:2px">另有 <b>${errs.length}</b> 条查询异常（未计入无素材）；请确认 TOKEN 有效后重试。</div>`;
    $("probeSummary").innerHTML = html;
    const box = $("probeTable");
    if (!bad.length) { $("probeResult").hidden = true; if (box) box.innerHTML = ""; return; }
    const rows = bad.map(x => `<tr>
      <td>${esc(x.datasetName || "")}</td>
      <td>${esc(x.taskTypeName || "")}</td>
      <td><a href="${linkOf(x)}" target="_blank" rel="noopener">打开</a></td>
    </tr>`).join("");
    if (box) box.innerHTML = `<table class="st"><tr><th>数据集名称</th><th>任务类型</th><th>任务链接</th></tr>${rows}</table>`;
    $("probeResult").hidden = false;
  }

  async function runProbe() {
    const token = getToken();
    if (!token) { probeSetMsg("请先粘贴或自动获取 TOKEN", "err"); return; }
    const btn = $("probeBtn");
    btn.disabled = true;
    $("probeResult").hidden = true;
    $("probeSummary").textContent = "";
    probeCopyMsg("");
    try {
      // 1) 拉取质检中（服务端过滤 qualityStatus=1），按页翻全量
      const rows = [];
      let pageNo = 1, total = null;
      const pageSize = CFG.pageSize || DEFAULT_CONFIG.pageSize;
      while (true) {
        const d = await pullPage(token, pageNo, [1]);
        total = d.total != null ? d.total : total;
        const lst = d.list || [];
        rows.push(...lst);
        probeSetMsg(`拉取质检中… ${rows.length}${total != null ? " / " + total : ""}`);
        if (lst.length < pageSize || (total != null && rows.length >= total)) break;
        pageNo++;
      }
      // 2) 并发 4 核对素材映射：rebuildAssets 条目数 >0 正常，=0 确认空，查询失败单独计数
      const bad = [], errs = [];
      let done = 0, idx = 0;
      const totalN = rows.length;
      const CONC = 4;
      async function worker() {
        while (idx < rows.length) {
          const x = rows[idx++];
          let rb = 0;
          try {
            const d = await sacpGet(token, probeVectorUrl(x));
            rb = d.rebuildAssets ? Object.keys(d.rebuildAssets).length : 0;
          } catch (e) { rb = -1; }
          if (rb === 0) bad.push(x);
          else if (rb === -1) errs.push(x);
          done++;
          if (done % 20 === 0 || done === totalN) probeSetMsg(`正在核对素材… ${done} / ${totalN}`);
        }
      }
      await Promise.all(Array.from({ length: CONC }, worker));
      PROBE_BAD = bad; PROBE_ERRS = errs;
      renderProbeResult(totalN, bad, errs);
      if (errs.length) probeSetMsg(`排查完成：${bad.length} 条素材为空，${errs.length} 条查询异常。`, "err");
      else probeSetMsg(bad.length ? `排查完成：${bad.length} 条素材为空。` : "排查完成：质检中数据素材均正常。", "ok");
    } catch (e) {
      probeSetMsg("排查失败：" + (e && e.message ? e.message : e), "err");
    } finally {
      btn.disabled = false;
    }
  }

  function probeExportCsv() {
    if (!PROBE_BAD.length) { probeCopyMsg("没有可导出的记录", "hint"); return; }
    const head = ["数据集名称", "任务类型", "任务链接"];
    const lines = [head.map(probeCell).join(",")];
    for (const x of PROBE_BAD) lines.push([x.datasetName || "", x.taskTypeName || "", linkOf(x)].map(probeCell).join(","));
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "sacp_无素材清单.csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    probeCopyMsg("已导出 CSV", "ok");
  }

  async function probeCopyNames() {
    const names = PROBE_BAD.map(x => x.datasetName || "");
    try {
      await navigator.clipboard.writeText(names.join("\n"));
      probeCopyMsg(`已复制 ${names.length} 条名称`, "ok");
    } catch (e) {
      probeCopyMsg("复制失败：" + (e && e.message ? e.message : e), "err");
    }
  }

  $("probeBtn").addEventListener("click", runProbe);
  $("probeExportCsv").addEventListener("click", probeExportCsv);
  $("probeCopyNames").addEventListener("click", probeCopyNames);

  // 拉取分页。接口列表是 updateTime 倒序（实测 6321/6321 有序），
// 传了 stopBefore（某天 00:00 的毫秒时间戳）时，翻到某页最后一条 updateTime < stopBefore 就早停：
// 后面的记录 updateTime 更早，finishTime 不可能落在目标日期，不用再翻。
// opts.maxCount: 只要前 N 条 → 手机满足条件的记录数，凑够 N 条就停止翻页（不多拉）
// opts.isMatch(x): 判断记录是否符合当前拉取条件（日期/时段/状态）
// 返回 { list, pagesFetched, total, earlyStopped, cutByCount }
  async function pullAll(token, statusList, stopBefore, opts) {
    const maxCount = (opts && opts.maxCount) || 0;
    const isMatch = (opts && opts.isMatch) || null;
    const taskTypeCode = (opts && opts.taskTypeCode) || null;
    const seenM = new Set();
    let matched = 0;
    const countMatch = (lst) => {
      if (!maxCount || !isMatch) return;
      for (const x of lst) {
        const k = x.id != null ? x.id : x.datasetId;
        if (seenM.has(k)) continue;
        if (isMatch(x)) { seenM.add(k); matched++; }
      }
    };
    const d0 = await pullPage(token, 1, statusList, taskTypeCode);
    const total = d0.total != null ? d0.total : null;
    const pages = d0.pages ? Number(d0.pages) : (total != null ? Math.ceil(total / (CFG.pageSize || DEFAULT_CONFIG.pageSize)) : 1);
    const all = (d0.list || []).slice();
    let pagesFetched = 1;
    let earlyStopped = false;
    let cutByCount = false;
    countMatch(all);
    const lastUpd = (lst) => lst.length ? Number(lst[lst.length - 1].updateTime) : NaN;
    if (maxCount && matched >= maxCount) {
      cutByCount = true;
      if (pages > 1) earlyStopped = true;
    } else if (stopBefore != null && all.length && lastUpd(all) < stopBefore) {
      earlyStopped = pages > 1;
    } else {
      for (let p = 2; p <= pages; p++) {
        $("pullMsg").textContent = `拉取中… 第 ${p}/${pages} 页（已 ${all.length} 条）`;
        const lst = (await pullPage(token, p, statusList, taskTypeCode)).list || [];
        if (!lst.length) break;
        all.push(...lst);
        countMatch(lst);
        pagesFetched = p;
        if (maxCount && matched >= maxCount) { cutByCount = true; if (p < pages) earlyStopped = true; break; }
        if (stopBefore != null && lastUpd(lst) < stopBefore) { earlyStopped = p < pages; break; }
      }
    }
    if (!cutByCount && !earlyStopped && total != null && all.length < total) {
      setMsg(`⚠️ 只拉到 ${all.length} / ${total} 条，分页可能没取全`, "err");
    }
    return { list: all, pagesFetched, total, earlyStopped, cutByCount };
  }

  function statusTable(map) {
    const rows = Object.entries(map).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v} 条</td></tr>`).join("");
    return `<table class="st"><tr><th>质检状态</th><th>条数</th></tr>${rows}</table>`;
  }

  const TABULAR = ["xlsx", "csv", "txt", "md"];
  const EXT = { xlsx: "xlsx", csv: "csv", json: "json", names: "txt", txt: "txt", md: "md" };
  // CSV / TSV / Markdown 单元格转义
  const csvCell = v => { const s = String(v == null ? "" : v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const tsvCell = v => String(v == null ? "" : v).replace(/[\t\r\n]+/g, " ");
  const mdCell = v => String(v == null ? "" : v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

  function currentFmt() {
    const r = document.querySelector("input[name=fmt]:checked");
    return r ? r.value : "xlsx";
  }
  // 导出种类：TXT 再分「表格（制表符）」和「只要数据集名称（一行一个）」
  function currentKind() {
    const f = currentFmt();
    if (f === "txt" && $("txtNames") && $("txtNames").checked) return "names";
    return f;
  }
  // 让「TXT 只要数据集名称」只在选了 TXT 时出现（自动隐藏/显示）
  function syncFmtSub() {
    const f = currentFmt();
    const row = $("txtNamesRow");
    if (row) row.style.display = (f === "txt") ? "flex" : "none";
    const box = $("colBox");
    if (box) box.style.display = TABULAR.includes(currentKind()) ? "block" : "none";
  }

  function checkedStatuses() {
    return Array.from(document.querySelectorAll('#statusFilter input[name="st"]:checked')).map(i => Number(i.value));
  }

  function selectedCols() {
    const set = new Set(Array.from(document.querySelectorAll('#cols input[name="col"]:checked')).map(i => i.value));
    return ledgerCols().filter(c => set.has(c.key));
  }

  // ② 按质检状态细化
  function statusFilteredList() {
    const st = checkedStatuses();
    return (SCOPED || []).filter(x => st.includes(Number(x.qualityStatus)));
  }
  // ① 数量上限输入值（>0 才生效）
  function limitCount() {
    const el = $("limitNum");
    const v = el ? parseInt(el.value, 10) : NaN;
    return (v > 0) ? v : 0;
  }

  // ---------- 预览 + 当前导出对象 ----------
  function renderPreview() {
    cur = null;
    if (!SCOPED) return;
    const list = statusFilteredList();
    const kind = currentKind();
    const st = checkedStatuses();
    const full = STATUSES.every(s => st.includes(s));
    let tagParts = [], descParts = [];
    if (MODES.includes("done")) { tagParts.push("done_" + PULL_DATE); descParts.push(`完成 ${PULL_DATE}`); }
    if (MODES.includes("zj")) { tagParts.push("st1"); descParts.push("质检中（全部）"); }
    if (MODES.includes("fj")) { tagParts.push("st4"); descParts.push("待复检（全部）"); }
    if (MODES.includes("all")) { tagParts.push("all"); descParts.push("全部状态"); }
    let tag = tagParts.join("+") || "data", desc = descParts.join(" + ") || "";
    if (TIME_FROM || TIME_TO) {
      tag += "_t" + (TIME_FROM || "00:00").replace(":", "") + "-" + (TIME_TO || "23:59").replace(":", "");
      desc += ` · 时段 ${TIME_FROM || "00:00"}–${TIME_TO || "23:59"}`;
    }
    if (PULL_LIMIT > 0) { tag += "_n" + PULL_LIMIT; desc += ` · 前${PULL_LIMIT}条`; }
    if (!full) { tag += "_s" + [...st].sort().join(""); desc += ` · 仅 ${[...st].sort().map(s => CFG.statusDesc[s] || s).join("/")}`; }

    const sub = count(list, statusKey);
    const lines = [`<b>【${esc(desc)}】共 ${list.length} 条</b>`];
    Object.entries(sub).forEach(([k, v]) => lines.push(`  ${esc(k)}：${v} 条`));

    if (!list.length) {
      lines.push("没有数据可导出");
      $("preview").innerHTML = lines.join("\n");
      $("dl").disabled = true; $("dlMsg").textContent = "";
      return;
    }
    if (TABULAR.includes(kind)) {
      const cols = selectedCols();
      if (!cols.length) {
        lines.push("⚠️ 至少勾选一列");
        $("preview").innerHTML = lines.join("\n");
        $("dl").disabled = true; $("dlMsg").textContent = "";
        return;
      }
      const ld = $("ledgerDate").value;
      const ow = tokenOwner(getToken());
      const fn = (kind === "txt") ? `sacp_${tag}_table.txt` : `sacp_${tag}.${EXT[kind]}`;
      lines.push(`文件名：${esc(fn)}`);
      if (kind === "txt") lines.push(`内容：制表符分隔表格（可直接粘贴进表格）`);
      lines.push(`列：${cols.map(c => c.title).join("、")}`);
      if (cols.some(c => c.key === "date")) lines.push(`A 列日期：${ld ? ld.replace(/-/g, "/") : "（留空）"}`);
      if (cols.some(c => c.key === "qualityUserName")) lines.push(`质检员列：${ow ? ow + "（按 TOKEN 本人）" : "按记录"}`);
      if (cols.some(c => c.key === "qualityStatusDesc")) lines.push(`质检状态列：完成类按台账文案（质检通过 / 质检不通过 / 通过含告警），质检中、待复检留空`);
      if (cols.some(c => c.key === "link")) lines.push(`链接列：完整 URL 文本（xlsx 在本地 Excel 可点；腾讯文档不支持粘贴超链接/公式，贴过去就是纯文本网址）`);
    } else if (kind === "names") {
      lines.push(`文件名：sacp_${esc(tag)}.${EXT.names}`);
      lines.push(`内容：只要数据集名称，一行一个（B 列数据）`);
    } else {
      lines.push(`文件名：sacp_${esc(tag)}.json`);
      lines.push(`内容：全部字段（不受列勾选影响）`);
    }
    $("preview").innerHTML = lines.join("\n");
    $("dl").disabled = false;
    $("dlMsg").textContent = "";
    cur = { list, tag, desc, sub };
  }

  function renderStatusFilter() {
    const map = count(SCOPED, statusKey);
    $("statusFilter").innerHTML = STATUSES.map(s => {
      const key = `[${s}] ${CFG.statusDesc[s] || ""}`;
      return `<label><input type="checkbox" name="st" value="${s}" checked>${esc(key)}（${map[key] || 0} 条）</label>`;
    }).join("");
  }

  function renderCols() {
    $("cols").innerHTML = ledgerCols().map(c =>
      `<label><input type="checkbox" name="col" value="${c.key}" checked>${esc(c.title)}</label>`
    ).join("");
  }

  function downloadBlob(blob, filename, okText) {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000); // 留足时间给浏览器下载，避免大文件被提前释放报网络错误
      $("dlMsg").textContent = okText;
    } catch (e) {
      $("dlMsg").textContent = "下载失败：" + String((e && e.message) || e);
    }
  }

  // ---------- 自动获取 TOKEN（由扩展后台完成） ----------
  async function autoGetToken(userClicked) {
    if (userClicked) $("tokMsg").textContent = "正在自动获取 TOKEN…";
    try {
      const r = await extSend("sacp-get-token");
      if (!r || !r.token) {
        const detail = (r && r.error) ? String(r.error).replace(/^没找到有效 TOKEN，?/, "") : "请先在浏览器打开并登录 sacp.seres.cn，或手动粘贴";
        if (userClicked) { $("tokMsg").textContent = "自动获取失败：" + detail; setAcctOpen(true); }
        return false;
      }
      const nt = sanitizeToken(r.token);
      if (!nt) {
        if (userClicked) { $("tokMsg").textContent = "自动获取失败：返回内容里没有可用 TOKEN"; setAcctOpen(true); }
        return false;
      }
      const cur = getToken();
      const nInfo = tokenExpInfo(nt);
      const cInfo = tokenExpInfo(cur);
      // 壳扫描可能抓到过期/刷新令牌：静默启动时不用它覆盖仍有效的手动 TOKEN
      if (nInfo.expired && cur && !cInfo.expired && nt !== cur) {
        $("token").value = cur;
        renderAcct();
        $("tokMsg").textContent = "自动扫描到的 TOKEN 已过期，已保留当前 TOKEN（" + (tokenOwner(cur) || ("尾号 " + tokenTail(cur))) + "）；如需切换账号请手动粘贴";
        return true;
      }
      $("token").value = nt;
      const nm = tokenOwner(nt);
      const fromTxt = r.source === "已保存" ? "沿用已保存的" : `来自${r.source || "页面"}`;
      $("tokMsg").textContent = nInfo.expired
        ? "获取到的 TOKEN 已过期，请重新登录 SACP 后再点「获取」，或手动粘贴最新值"
        : `已自动${userClicked ? "获取" : "更新"} TOKEN（${nm || "已识别"}，${fromTxt}）✓`;
      renderAcct();
      renderPreview();
      return true;
    } catch (e) {
      if (userClicked) { $("tokMsg").textContent = "自动获取失败：" + String((e && e.message) || e); setAcctOpen(true); }
      return false;
    }
  }

  // ---------- 事件 ----------
  $("autoTok").addEventListener("click", async () => {
    const btn = $("autoTok");
    const original = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>获取中…';
    try {
      if (await autoGetToken(true)) refreshClaimCounts(true);
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });

  $("save").addEventListener("click", () => {
    const t = getToken();
    if (!t) { $("tokMsg").textContent = "TOKEN 为空"; return; }
    $("token").value = t;
    renderAcct();
    const expired = tokenExpInfo(t).expired;
    extSend("sacp-save-token", { token: t }).then(() => {
      $("tokMsg").textContent = expired ? "已保存，但这串 TOKEN 已过期，请求仍会 401，建议重新获取最新值" : "已保存 ✓";
      refreshClaimCounts(true);
    }).catch(e => { $("tokMsg").textContent = "保存失败：" + e.message; });
    renderPreview();
  });

  // 账号条：展开/收起 TOKEN、复制、手动粘贴时实时刷新姓名
  const acctToggleBtn = $("acctToggle");
  if (acctToggleBtn) {
    acctToggleBtn.addEventListener("click", () => {
      const detail = $("acctDetail");
      const open = !detail || detail.hidden;
      setAcctOpen(open);
      if (open) { const ta = $("token"); if (ta) ta.focus(); }
    });
  }
  // 顶部胶囊：点开/收起账号浮层；点击浮层外部关闭（浮层内部操作不关闭）
  const acctChipBtn = $("acctChip");
  if (acctChipBtn) {
    acctChipBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const box = $("acctBox");
      if (!box) return;
      box.hidden = !box.hidden;
      acctChipBtn.setAttribute("aria-expanded", box.hidden ? "false" : "true");
    });
    document.addEventListener("pointerdown", (e) => {
      const box = $("acctBox");
      if (!box || box.hidden) return;
      if (box.contains(e.target) || acctChipBtn.contains(e.target)) return;
      box.hidden = true;
      acctChipBtn.setAttribute("aria-expanded", "false");
    });
  }
  const acctCopyBtn = $("acctCopy");
  if (acctCopyBtn) {
    acctCopyBtn.addEventListener("click", async () => {
      const t = getToken();
      if (!t) { $("tokMsg").textContent = "TOKEN 为空，无法复制"; setAcctOpen(true); return; }
      const old = acctCopyBtn.textContent;
      try {
        await navigator.clipboard.writeText(t);
        acctCopyBtn.textContent = "已复制";
        setTimeout(() => { acctCopyBtn.textContent = old; }, 1200);
      } catch (e) {
        $("tokMsg").textContent = "复制失败，请展开后手动选择复制";
        setAcctOpen(true);
      }
    });
  }
  const tokenArea = $("token");
  if (tokenArea) tokenArea.addEventListener("input", () => renderAcct());

  $("pull").addEventListener("click", async () => {
    const token = getToken();
    if (!token) { setMsg("请先粘贴 TOKEN", "err"); return; }
    const modes = Array.from(document.querySelectorAll('#modeBox input[name="mode"]:checked')).map(i => i.value);
    if (!modes.length) { setMsg("请至少勾选一项「拉取内容」（完成 / 质检中 / 待复检 / 全部状态）", "err"); return; }
    const pdate = $("pullDate").value;
    if (modes.includes("done") && !parseDay(pdate)) { setMsg("请先选日期（「完成」按这天的 finishTime 筛）", "err"); return; }
    const tFrom = ($("timeFrom") && $("timeFrom").value) || "";
    const tTo = ($("timeTo") && $("timeTo").value) || "";
    const fromMin = tFrom ? parseHM(tFrom) : null;
    const toMin = tTo ? parseHM(tTo) : null;
    if ((tFrom && fromMin == null) || (tTo && toMin == null)) { setMsg("时间段格式不对，应为 HH:MM", "err"); return; }
    if (fromMin != null && toMin != null && fromMin > toMin) { setMsg("开始时间不能晚于结束时间", "err"); return; }
    const hasRange = fromMin != null || toMin != null;
    const rangeText = hasRange ? ` · 时段 ${tFrom || "00:00"}–${tTo || "23:59"}` : "";

    // 服务端状态列表：勾「全部状态」= 不过滤；否则把所选几类状态合并传服务端（多选）
    let statusList;
    if (modes.includes("all")) statusList = null;
    else {
      const set = new Set();
      modes.forEach(m => (MODE_STATUS[m] || []).forEach(s => set.add(s)));
      statusList = Array.from(set).sort((a, b) => a - b);
    }

    $("token").value = token;
    renderAcct();
    extSend("sacp-save-token", { token }).catch(() => {});
    $("pull").disabled = true;
    $("pulled").hidden = true;
    $("pullMsg").textContent = "拉取中…";
    setMsg("");
    try {
      const dd = modes.includes("done") ? parseDay(pdate) : null;
      // 只有「只勾了完成」才用日期做早停；混选质检中/待复检（不限日期）必须全量翻完，否则会漏掉更早的记录
      const earlyStop = modes.length === 1 && modes[0] === "done";
      const mStart = dd ? dayStart(dd) : 0, mEnd = dd ? dayEnd(dd) : 0;
      const matchAll = x => withinTime(x.finishTime != null ? x.finishTime : x.claimTime, fromMin, toMin);
      const matchDone = x => [2, 3, 6].includes(Number(x.qualityStatus)) && x.finishTime != null && x.finishTime >= mStart && x.finishTime <= mEnd && withinTime(x.finishTime, fromMin, toMin);
      const matchZj = x => Number(x.qualityStatus) === 1 && withinTime(x.claimTime, fromMin, toMin);
      const matchFj = x => Number(x.qualityStatus) === 4 && withinTime(x.claimTime, fromMin, toMin);
      const typeFilter = ($("taskTypeFilter") && $("taskTypeFilter").value) || "";
      const typeCode = QUALITY_TYPE_CODE[typeFilter] || null;
      // 类型已由服务端 taskTypeCode 过滤，返回行即目标类型；本地只保留日期/时段/状态匹配与数量早停。
      const isMatch = modes.includes("all") ? matchAll : x => (modes.includes("done") && matchDone(x)) || (modes.includes("zj") && matchZj(x)) || (modes.includes("fj") && matchFj(x));
      const maxCount = limitCount();
      const res = await pullAll(token, statusList, earlyStop && dd ? dayStart(dd) : null, { maxCount, isMatch, taskTypeCode: typeCode });
      const all = res.list;
      const scoped = [];
      const seen = new Set();
      const add = (arr) => { for (const x of arr) { const k = x.id != null ? x.id : x.datasetId; if (!seen.has(k)) { seen.add(k); scoped.push(x); } } };
      const notes = [];
      if (modes.includes("all")) {
        const arr = all.filter(matchAll);
        add(arr);
        notes.push(`全部状态${rangeText}：${arr.length} 条`);
      } else {
        if (modes.includes("done")) {
          const arr = all.filter(matchDone);
          add(arr);
          notes.push(`完成 ${pdate}${rangeText}（finishTime 在这天）：${arr.length} 条`);
        }
        if (modes.includes("zj")) {
          const arr = all.filter(matchZj);
          add(arr);
          notes.push(`质检中（全部，按领取时间）${rangeText}：${arr.length} 条`);
        }
        if (modes.includes("fj")) {
          const arr = all.filter(matchFj);
          add(arr);
          notes.push(`待复检（全部，按领取时间）${rangeText}：${arr.length} 条`);
        }
      }
      const matchedTotal = scoped.length;
      if (maxCount && scoped.length > maxCount) scoped.length = maxCount;
      const limitNote = maxCount ? `；数量上限前 ${maxCount} 条（符合条件共 ${matchedTotal} 条，${res.cutByCount ? "凑够即停未多翻" : "已拉完"}）` : "";
      const head = `服务端状态=${statusList ? JSON.stringify(statusList) : "全部"}，任务类型=${typeCode || "全部"}，updateTime 倒序翻 ${res.pagesFetched} 页${res.earlyStopped ? (res.cutByCount ? "凑够数量后早停" : "后早停") : ""}，共取回 ${all.length} 条${limitNote}`;
      const typeTag = typeFilter ? `【任务类型：${taskFilterLabel(typeFilter)}】` : "";
      // 采样校验：选了类型且服务端有返回，但前 50 条没有一条像目标类型，多半是 taskTypeCode 未被该状态接口识别或编码不符。
      let typeWarn = "";
      if (typeFilter && typeCode && Array.isArray(all) && all.length) {
        const sample = all.slice(0, 50);
        if (!sample.some(x => taskKindOf(x) === typeFilter)) {
          typeWarn = `⚠️ 前 ${sample.length} 条均不像「${taskFilterLabel(typeFilter)}」，服务端可能未按 taskTypeCode=${typeCode} 过滤，请核对请求参数；`;
        }
      }
      const summaryNote = `${typeWarn}${typeTag}${notes.join(" ｜ ")}　（${head}）`;
      MODES = modes;
      PULL_DATE = pdate;
      PULL_LIMIT = maxCount;
      TIME_FROM = hasRange ? (tFrom || "00:00") : "";
      TIME_TO = hasRange ? (tTo || "23:59") : "";
      SCOPED = scoped;
      STATUSES = Array.from(new Set(scoped.map(x => Number(x.qualityStatus)))).sort((a, b) => a - b);
      const sm = count(scoped, statusKey);
      $("summary").innerHTML = `<div><b>${esc(summaryNote)}</b></div>` + (scoped.length ? statusTable(sm) : "");
      $("pullMsg").textContent = `完成（${scoped.length} 条）`;
      $("pulled").hidden = false;
      renderStatusFilter();
      renderPreview();
    } catch (e) {
      setMsg("运行失败：" + (e && e.message ? e.message : e), "err");
      $("pullMsg").textContent = "";
    } finally {
      $("pull").disabled = false;
    }
  });

  // 拉取内容互斥（按作业口径）：「完成」「全部状态」是单独模式，各自与其它项互斥；
  // 「质检中」「待复检」可多选共存。取消勾选时不强制补选，点「拉取」再校验至少一项。
  $("modeBox").addEventListener("change", (e) => {
    const t = e.target;
    if (!t || t.name !== "mode" || !t.checked) return;
    const clearModes = (vals) => {
      document.querySelectorAll('#modeBox input[name="mode"]').forEach(i => {
        if (vals.includes(i.value)) i.checked = false;
      });
    };
    if (t.value === "all") clearModes(["done", "zj", "fj"]);
    else if (t.value === "done") clearModes(["zj", "fj", "all"]);
    else if (t.value === "zj" || t.value === "fj") clearModes(["done", "all"]);
  });

  $("statusFilter").addEventListener("change", renderPreview);
  $("cols").addEventListener("change", renderPreview);
  $("ledgerDate").addEventListener("change", renderPreview);
  $("fmtOpts").addEventListener("change", () => {
    syncFmtSub();
    renderPreview();
  });

  // ---------- 勾选项收纳为下拉（只外包 details，不改动 input/name/取值与既有事件） ----------
  function ddShortLabel(lab) {
    let t = ((lab && lab.textContent) || "").replace(/\s+/g, " ").trim();
    t = t.replace(/^\[\d+\]\s*/, "");
    return t.split(/[（(]/)[0].trim();
  }
  function enhanceDropdown(container, kind) {
    if (!container || container.closest(".dd")) return;
    const single = kind === "single";
    const d = document.createElement("details");
    d.className = "dd";
    const summary = document.createElement("summary");
    summary.innerHTML = '<span class="dd-text"></span><span class="dd-arrow">▾</span>';
    const textEl = summary.querySelector(".dd-text");
    const panel = document.createElement("div");
    panel.className = "dd-panel";
    const body = document.createElement("div");
    panel.appendChild(body);

    container.parentNode.insertBefore(d, container);
    body.appendChild(container);
    d.appendChild(summary);
    d.appendChild(panel);

    function update() {
      if (single) {
        const checked = container.querySelector('input[type="radio"]:checked');
        textEl.textContent = checked ? ddShortLabel(checked.closest("label")) : "请选择";
        d.title = textEl.textContent;
        return;
      }
      const all = Array.from(container.querySelectorAll('input[type="checkbox"]'));
      const on = all.filter(i => i.checked);
      if (!all.length) { textEl.textContent = "拉取后显示可选项"; d.title = ""; return; }
      const names = on.map(i => ddShortLabel(i.closest("label"))).filter(Boolean);
      d.title = names.join("、");
      if (!on.length) textEl.textContent = "未选择";
      else if (on.length === all.length) textEl.textContent = `全部（${all.length} 项）`;
      else if (names.length <= 2) textEl.textContent = names.join("、");
      else textEl.textContent = `${names[0] || "已选"} 等 ${on.length} 项`;
    }

    container.addEventListener("change", () => {
      update();
      if (single) setTimeout(() => { d.open = false; }, 0);
    });
    // #statusFilter 拉取后整体重建内部 DOM，用子节点观察刷新摘要（不观察勾选属性，避免重复触发）
    try { new MutationObserver(update).observe(container, { childList: true, subtree: true }); } catch (e) {}
    document.addEventListener("pointerdown", (e) => { if (d.open && !d.contains(e.target)) d.open = false; });
    update();
  }
  // 顶部版本号自动跟随代码 VERSION，避免 index.html 写死导致发版后标题仍停在旧版
  (function renderVerTag() {
    const el = $("verTag");
    if (el) el.textContent = "v" + VERSION.replace(/(先行版|正式版)$/, " $1");
  })();
  enhanceDropdown($("modeBox"), "multi");
  enhanceDropdown($("statusFilter"), "multi");
  enhanceDropdown($("fmtOpts"), "single");

  // 按勾选的列组装表头与二维数据（Excel/CSV/TSV/Markdown 共用）
  function buildTable() {
    const cols = selectedCols();
    if (!cols.length) return null;
    const ld = $("ledgerDate").value;
    const ctx = { ledgerDate: ld ? ld.replace(/-/g, "/") : "", owner: tokenOwner(getToken()) }; // 质检员列固定为 TOKEN 对应的人
    const headers = cols.map(c => c.title);
    const rows = cur.list.map(x => cols.map(c => c.get(x, ctx)));
    const linkColIdx = cols.findIndex(c => c.key === "link");
    return { cols, headers, rows, linkColIdx };
  }

  $("dl").addEventListener("click", () => {
    if (!cur) return;
    const kind = currentKind();
    const base = `sacp_${cur.tag}`;

    // TXT · 只要数据集名称（一行一个）
    if (kind === "names") {
      const txt = cur.list.map(x => x.datasetName || "").filter(Boolean).join("\r\n");
      const filename = `${base}.txt`;
      downloadBlob(new Blob(["\ufeff" + txt], { type: "text/plain;charset=utf-8" }), filename, `已下载 ${filename}（${txt ? txt.split("\r\n").length : 0} 行）✓`);
      return;
    }
    // JSON（全部字段）
    if (kind === "json") {
      const out = cur.list.map(x => ({
        id: x.id, datasetId: x.datasetId, datasetName: x.datasetName,
        taskTypeCode: x.taskTypeCode, taskTypeName: x.taskTypeName, version: x.version,
        qualityUser: x.qualityUser, qualityUserName: x.qualityUserName,
        qualityStatus: x.qualityStatus, qualityStatusDesc: x.qualityStatusDesc,
        finishTime: x.finishTime, finishTimeText: fmtTime(x.finishTime),
        claimTime: x.claimTime, claimTimeText: fmtTime(x.claimTime),
        createTime: x.createTime, link: linkOf(x)
      }));
      const payload = { date: fmtDay(new Date()), export: cur.desc, total: out.length, statusBreakdown: cur.sub, list: out };
      const filename = `${base}.json`;
      downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), filename, `已下载 ${filename}（${out.length} 条）✓`);
      return;
    }

    // 表格类：Excel / CSV / TXT（制表符） / Markdown
    const t = buildTable();
    if (!t) return;
    if (kind === "xlsx") {
      // E 列：Excel 里是真超链接（可点），显示文本为完整 URL；
      // 粘贴到腾讯文档后腾讯文档只保留文本（它不支持 HYPERLINK 公式也不接收超链接属性），会显示成纯文本 URL
      const links = {};
      if (t.linkColIdx >= 0) {
        cur.list.forEach((x, i) => {
          const url = t.rows[i][t.linkColIdx];
          if (url) links[SacpXlsx.colName(t.linkColIdx + 1) + (i + 2)] = url;
        });
      }
      const fsz = CFG.fontSizes || DEFAULT_CONFIG.fontSizes;
      const smallKeys = CFG.smallFontCols || DEFAULT_CONFIG.smallFontCols;
      const colFontSizes = t.cols.map(c => (fsz && fsz[c.key] != null) ? Number(fsz[c.key]) : (smallKeys.includes(c.key) ? 9 : 0));
      const al = CFG.colAligns || DEFAULT_CONFIG.colAligns;
      const colAligns = t.cols.map(c => (al && al[c.key]) ? String(al[c.key]) : "");
      const u8 = SacpXlsx.build({ sheetName: "质检数据", headers: t.headers, rows: t.rows, hyperlinks: links, colWidths: t.cols.map(c => c.width), fontName: CFG.fontName || DEFAULT_CONFIG.fontName, colFontSizes, colAligns });
      const filename = `${base}.xlsx`;
      downloadBlob(new Blob([u8], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename, `已下载 ${filename}（${t.rows.length} 行）✓`);
      return;
    }
    if (kind === "csv") {
      const lines = [t.headers.map(csvCell).join(",")].concat(t.rows.map(r => r.map(csvCell).join(",")));
      const filename = `${base}.csv`;
      downloadBlob(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), filename, `已下载 ${filename}（${t.rows.length} 行）✓`);
      return;
    }
    if (kind === "txt") {
      const lines = [t.headers.map(tsvCell).join("\t")].concat(t.rows.map(r => r.map(tsvCell).join("\t")));
      const filename = `${base}_table.txt`;
      downloadBlob(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/plain;charset=utf-8" }), filename, `已下载 ${filename}（${t.rows.length} 行）✓`);
      return;
    }
    if (kind === "md") {
      const md = [`| ${t.headers.map(mdCell).join(" | ")} |`, `|${t.headers.map(() => " --- ").join("|")}|`]
        .concat(t.rows.map(r => `| ${r.map(mdCell).join(" | ")} |`)).join("\n");
      const filename = `${base}.md`;
      downloadBlob(new Blob([md + "\n"], { type: "text/markdown;charset=utf-8" }), filename, `已下载 ${filename}（${t.rows.length} 行）✓`);
      return;
    }
  });

  // ---------- 预刷数据集直接领取（批量，行车集 / 泊车集） ----------
  const CLAIM_TYPES = {
    driving: { name: "行车集", full: "行车OCC真值预刷训练", code: "OCC_DRIVING_PRELABEL", keyword: "行车" },
    parking: { name: "泊车集", full: "泊车OCC真值预刷训练", code: "OCC_PRELABEL", keyword: "泊车" },
    // 总池：虚拟合并池，不用 datasetTypeCode=null 拉混合列表；由 queryClaimTotal/fetchClaimItems 分别精确查行车、泊车后合并。
    // 提交接口只按 datasetIds 领取、不带类型，因此两类 id 可在同一批内提交。
    all: { name: "总池", full: "行车+泊车", code: null, keyword: "" }
  };
  let CLAIM_PENDING = null;
  let CLAIM_TYPE = "driving";
  let CLAIM_COUNTS = { driving: null, parking: null };
  // 展示用保守值：后端 total 统计/落库有延迟，短窗口内数值来回跳时不在界面上大起大落；内部领取决策仍用 CLAIM_COUNTS 实时值
  let CLAIM_SHOWN = { driving: null, parking: null };
  let CLAIM_COUNT_AT = 0;
  let CLAIM_LAST_NAMES = [];
  let CLAIM_COUNT_BUSY = false;
  let CLAIM_AUTO_TIMER = null;
  let CLAIM_AUTO_RUNNING = false;
  let CLAIM_AUTO_STOP = false;
  let CLAIM_COUNTS_LOADED = false; // 首次切到「数据领取」面板才查库存，加快弹窗打开
  // 本次运行内候选拉取需跳过的 id：被服务端拒绝（质检中/已被领等）的坏 id，
  // 以及已收到 code=0 确认的 id（防库存/列表延迟时又被捞回重复提交）。每次手动/自动/守护启动时清空。
  const CLAIM_SKIP_IDS = new Set();
  const CLAIM_AUTO_KEY = "sacp_claim_auto";
  // 手动领取防重入；提交结果未知（超时/网络/5xx 等）时熔断，需人工核对台账后解锁，避免盲目重复领取
  let CLAIM_MANUAL_BUSY = false;
  let CLAIM_NEED_RECONCILE = false;

  // ---------- 后台挂机：勾选后由扩展另开一个后台标签跑领取循环，关闭弹窗不中断 ----------
  const CLAIM_BG_PREF = "sacp_claim_bg_pref";
  const CLAIM_BG = {
    isBgTab: /[?&]claimbg=1(?:&|$)/.test(location.search),
    mirror: false,        // 弹窗是否正在镜像后台标签任务
    hbTimer: null,        // 后台标签 → 扩展 的进度心跳
    pollTimer: null,      // 弹窗 → 扩展 的状态轮询
    endReason: "",
    mode: "count",        // count=定额自动领取；guard=水位守护
    snap: { status: "idle", mode: "count", type: "", target: 0, accumulated: 0, round: 0, msg: "", cls: "" }
  };
  function bgPrefOn() { try { return localStorage.getItem(CLAIM_BG_PREF) === "1"; } catch (e) { return false; } }
  function bgSetPref(v) { try { localStorage.setItem(CLAIM_BG_PREF, v ? "1" : "0"); } catch (e) {} }
  // 带超时的扩展消息：无扩展 / 旧壳时快速失败，避免等满 extSend 的 60s
  function bgRequest(type, payload, timeoutMs) {
    let timer = null;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("扩展无响应")), timeoutMs || 4000); });
    return Promise.race([extSend(type, payload), timeout]).finally(() => clearTimeout(timer));
  }
  function bgSync(patch) { Object.assign(CLAIM_BG.snap, patch || {}); }

  // 运行小窗顶部累计条：直接读本页实时 snap（执行页自身更新，不依赖弹窗轮询）
  function renderClaimRunStat() {
    const el = $("claimRunStat");
    if (!el) return;
    const s = CLAIM_BG.snap || {};
    const acc = Number(s.accumulated) || 0;
    const tg = Number(s.target) || 0;
    const rd = Number(s.round) || 0;
    const isGuard = CLAIM_BG.mode === "guard" || s.mode === "guard";
    const ended = !!CLAIM_BG.endReason;
    if (ended) {
      el.className = "end";
      el.textContent = (isGuard ? "水位守护已结束 · 累计补领 " : "自动领取已结束 · 累计领取 ") + acc + " 条";
      return;
    }
    if (s.status === "starting") {
      el.className = "start";
      el.textContent = "正在启动运行…";
      return;
    }
    el.className = "run";
    el.textContent = isGuard
      ? `水位守护运行中 · 第 ${rd || 0} 轮 · 累计补领 ${acc} 条`
      : `自动领取运行中 · 第 ${rd || 0} 轮 · 累计领取 ${acc}${tg ? ` / 目标 ${tg}` : ""} 条`;
  }

  function claimSetMsg(text, cls) {
    const el = $("claimMsg");
    if (!el) return;
    el.textContent = text || "";
    el.className = cls || "hint";
  }
  function claimAutoSetMsg(text, cls) {
    const msgText = text || "";
    const msgCls = cls || "hint";
    const el = $("claimAutoMsg");
    if (el) {
      // 文本/样式没变就不碰 DOM，避免等待期同文案高频重排造成视觉抖动
      if (el.textContent !== msgText) el.textContent = msgText;
      if (el.className !== msgCls) el.className = msgCls;
    }
    bgSync({ msg: msgText, cls: msgCls });
  }
  function guardSetMsg(text, cls) {
    const el = $("claimGuardMsg");
    if (el) {
      el.textContent = text || "";
      el.className = cls || "hint";
    }
    bgSync({ msg: text || "", cls: cls || "" });
  }
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  function syncClaimAuthUI() {
    const running = CLAIM_AUTO_RUNNING;
    ["claimAutoStart", "claimGuardStart"].forEach(id => { const b = $(id); if (b) b.disabled = running; });
    ["claimAutoStop", "claimGuardStop"].forEach(id => { const b = $(id); if (b) b.disabled = !running; });
  }
  function setClaimControlsDisabled(disabled) {
    ["claimCount", "guardHigh", "guardBatch", "guardInterval", "guardCap", "claimAutoTarget"].forEach(id => { const el = $(id); if (el) el.disabled = disabled; });
    document.querySelectorAll("#claimTypeBox .claim-type, #claimScopeBox input[name='claimScope'], #claimOpTagBox .opick-trigger, #claimPresets .claim-preset, input[name='claimAutoGoal']")
      .forEach(el => { el.disabled = disabled; });
    if (claimOpPicker) claimOpPicker.setDisabled(disabled);
    // 运行结束恢复时，按当前口径重新禁用另一组输入
    if (!disabled && typeof syncAutoGoalUI === "function") syncAutoGoalUI();
  }
  // 领取范围：0=待质检；45=待复检（4/5）；all=全部（0/4/5）。兼容旧值 045。
  function normalizeClaimScope(s) {
    if (s === "4" || s === "45") return "45";
    if (s === "all" || s === "045" || s === "0,4,5") return "all";
    return "0";
  }
  function claimScopeVal() {
    const r = document.querySelector('#claimScopeBox input[name="claimScope"]:checked');
    // 页面默认选中 all（待质检+待复检）；仅在 DOM 异常没有选中项时用 all 兜底。
    // 注意 normalizeClaimScope 对显式 "0" 仍返回 "0"，不会把用户手选的“仅待质检”并入复检。
    return normalizeClaimScope(r ? r.value : "all");
  }
  // 运营标签：返回选中标签名数组；空数组 = 全部（不传 opScenes）。兼容旧单选字符串 / 挂机配置。
  function claimOpTagVal() {
    if (claimOpPicker) return claimOpPicker.getValues();
    return normalizeOpScenes(null);
  }
  function claimListUrl() {
    const apis = CFG.claimListApis || DEFAULT_CONFIG.claimListApis;
    return apis.preprocess || DEFAULT_CONFIG.claimListApis.preprocess;
  }
  function claimListBody(scope, typeKey, pageNo, pageSize, opTag) {
    const info = CLAIM_TYPES[typeKey] || CLAIM_TYPES.driving;
    const body = {
      name: null,
      datasetTypeCode: info.code,
      statusList: [8],
      qualityStatusList: (function () {
        const s = normalizeClaimScope(scope);
        if (s === "45") return [4, 5];
        if (s === "all") return [0, 4, 5];
        return [0];
      })(),
      pageNo,
      pageSize
    };
    // 运营标签：空选=全部（不传 opScenes，服务端不过滤）；多选时按名称数组透传（多值语义以后端为准）。
    const claimOpScenes = normalizeOpScenes(opTag);
    if (claimOpScenes.length) body.opScenes = claimOpScenes;
    return body;
  }
  function isItemOfType(x, typeKey) {
    if (typeKey === "all") return isItemOfType(x, "driving") || isItemOfType(x, "parking");
    const info = CLAIM_TYPES[typeKey];
    if (!info || !x) return false;
    // 有类型编码时只认精确编码；不能在编码不匹配时再用名称兜底，否则“C泊车地图预测”等含“泊车”的其他类型会被误纳。
    if (x.datasetTypeCode) return String(x.datasetTypeCode) === info.code;
    // 仅当列表不返回编码时，才要求名称同时含 OCC 与 行车/泊车 关键字（排除地图 / DLP / 相机遮挡等）。
    const name = String(x.datasetTypeName || "");
    return /OCC/i.test(name) && name.includes(info.keyword);
  }
  async function queryClaimTotal(token, typeKey, scope, opTag) {
    if (typeKey === "all") {
      const [d, p] = await Promise.all([
        queryClaimTotal(token, "driving", scope, opTag),
        queryClaimTotal(token, "parking", scope, opTag)
      ]);
      // 总池查询本就拿到两个精确库存，顺手回填卡片，避免领取过程中行车 / 泊车卡仍为 --
      CLAIM_COUNTS.driving = d;
      CLAIM_COUNTS.parking = p;
      return d + p;
    }
    const j = await sacpPost(token, claimListUrl(), claimListBody(scope, typeKey, 1, 1, opTag));
    return Number((j.data || {}).total) || 0;
  }
  // 总池按行车 / 泊车实时库存比例分配本次条数；一池容量不足时把缺口让给另一池，保证不超库存且尽量凑满。
  function allocClaimNeed(need, totalD, totalP) {
    const capD = Math.max(0, Math.floor(Number(totalD) || 0));
    const capP = Math.max(0, Math.floor(Number(totalP) || 0));
    const n = Math.max(0, Math.min(Math.floor(Number(need) || 0), capD + capP));
    if (n <= 0) return { d: 0, p: 0 };
    let d = Math.min(capD, Math.floor(n * capD / (capD + capP)));
    let p = Math.min(capP, n - d);
    d = Math.min(capD, d + (n - d - p)); // 泊车不足的缺口转给行车
    p = Math.min(capP, n - d);           // 再校正一次，避免浮点 / 取整残留
    return { d, p };
  }
  // 以库存中间点为基准，先取中间，再向左、向右交替扩散；避免一上来就扫最前面那批
  function centerClaimOrder(total, index) {
    const center = Math.max(0, Math.floor((total - 1) / 2));
    const dist = Math.abs(index - center);
    return dist * 2 + (index > center ? 1 : 0);
  }
  function orderedCenterPages(centerPage, pageCount) {
    const pages = [];
    const center = Math.min(centerPage, pageCount);
    pages.push(center);
    for (let d = 1; d <= pageCount; d++) {
      if (center - d >= 1) pages.push(center - d);
      if (center + d <= pageCount) pages.push(center + d);
    }
    return pages;
  }
  // 跨页从中间向两侧凑够 need 条（每页最多 500）；只收当前分类的数据，避免分类筛选失效时领错
  async function fetchClaimItems(token, typeKey, scope, need, totalHint, opTag) {
    if (typeKey === "all") {
      // 总池：分别精确拉行车 / 泊车，按库存配额取中段候选，再合并 id；
      // 不再用 datasetTypeCode=null 的混合列表，避免把地图 / DLP / 相机等其他预刷类型纳入提交。
      let td = 0, tp = 0;
      try {
        [td, tp] = await Promise.all([
          queryClaimTotal(token, "driving", scope, opTag),
          queryClaimTotal(token, "parking", scope, opTag)
        ]);
      } catch (e) { td = 0; tp = 0; }
      const needAll = Math.max(1, Math.floor(Number(need) || 1));
      const q = allocClaimNeed(needAll, td, tp);
      const emptyPage = (t) => Promise.resolve({ items: [], total: t, range: { whole: true, center: 0, start: 0, end: 0 } });
      const [rd, rp] = await Promise.all([
        q.d > 0 ? fetchClaimItems(token, "driving", scope, q.d, td, opTag) : emptyPage(td),
        q.p > 0 ? fetchClaimItems(token, "parking", scope, q.p, tp, opTag) : emptyPage(tp)
      ]);
      const merged = new Map();
      rd.items.concat(rp.items).forEach(x => {
        if (x && x.id != null && !merged.has(String(x.id))) merged.set(String(x.id), x);
      });
      const items = [...merged.values()].slice(0, needAll);
      return {
        items,
        total: td + tp,
        range: { whole: needAll >= td + tp, center: 0, start: 0, end: items.length }
      };
    }
    const pageSize = Math.min(500, Math.max(1, Number(CFG.claimPageSize) || DEFAULT_CONFIG.claimPageSize));
    const needN = Math.max(1, Math.floor(Number(need) || 1));
    let total = Math.max(0, Math.floor(Number(totalHint) || 0));
    const whole = total <= 0 || needN >= total;
    const collected = new Map();
    const seen = new Set();
    let pageCount = Math.max(1, Math.ceil(total / pageSize));
    const center = Math.max(0, Math.floor((total - 1) / 2));
    const centerPage = total > 0 ? Math.floor(center / pageSize) + 1 : 1;
    const pages = whole
      ? Array.from({ length: pageCount }, (_, i) => i + 1)
      : orderedCenterPages(centerPage, pageCount);

    for (const page of pages) {
      const j = await sacpPost(token, claimListUrl(), claimListBody(scope, typeKey, page, pageSize, opTag));
      const d = j.data || {};
      if (!total) total = Number(d.total) || 0;
      pageCount = Math.max(1, Math.ceil(total / pageSize));
      const list = d.list || [];
      collectOpScenes(list);
      if (!list.length) break;
      list.forEach((x, idx) => {
        const globalIndex = (page - 1) * pageSize + idx;
        if (x && x.id != null && !CLAIM_SKIP_IDS.has(String(x.id)) && !seen.has(x.id) && isItemOfType(x, typeKey)) {
          seen.add(x.id);
          collected.set(x.id, { id: x.id, name: x.datasetName || x.name || "", idx: globalIndex });
        }
      });
      if (!whole && collected.size >= needN) break;
      if (list.length < pageSize) break;
    }

    const eligible = [...collected.values()].sort(
      (a, b) => centerClaimOrder(total, a.idx) - centerClaimOrder(total, b.idx)
    );
    const items = whole ? eligible : eligible.slice(0, needN);
    const range = {
      whole,
      center,
      start: items.length ? items[0].idx : 0,
      end: items.length ? items[items.length - 1].idx : 0
    };
    return { items, total, range };
  }
  // 按每批 200 条提交领取（只领预刷数据集 dataType=2）
  // 服务端“单条不可领”类业务拒绝：质检中/已被他人领走等，可跳过并刷新候选重试；其余鉴权/HTTP/网络错误仍按致命错误中断
  function isRejectableClaim(msg) {
    return /无法领取|不可领取|质检中|已被|已领取|重复领取|状态不允许|当前状态/.test(String(msg || ""));
  }

  async function submitClaim(token, ids) {
    const batchSize = Math.max(1, Number(CFG.claimBatchSize) || DEFAULT_CONFIG.claimBatchSize);
    const url = CFG.claimApi || DEFAULT_CONFIG.claimApi;
    let done = 0, batches = 0;
    const rejected = [];
    let lastMsg = "";
    for (let i = 0; i < ids.length; i += batchSize) {
      const chunk = ids.slice(i, i + batchSize);
      claimSetMsg(`正在提交领取… 第 ${batches + 1} 批（${i + 1}–${Math.min(i + chunk.length, ids.length)} / ${ids.length}）`);
      try {
        await sacpPost(token, url, { dataType: 2, datasetIds: chunk });
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        // 明确“单条状态不可领”的业务拒绝（且不是鉴权/HTTP 错误）：整批丢弃、拉黑坏 id、刷新候选后重试
        if (!/^(401|403|HTTP \d)/.test(msg) && isRejectableClaim(msg)) {
          const m = String(msg).match(/(\d{10,})/);
          if (m) CLAIM_SKIP_IDS.add(m[1]);
          // 整批按不可领处理：全部 id 记入跳过集合，避免下一轮又从延迟列表里捞到同一批
          chunk.forEach(id => { const sid = String(id); rejected.push(sid); CLAIM_SKIP_IDS.add(sid); });
          lastMsg = msg;
          continue;
        }
        // 其余错误向上中断。401/403/4xx 多为请求被拒（通常未进入领取）；网络/超时/5xx/未识别业务错误
        // 无法证明服务端没处理，标记 claimUnknown=true，上层必须停止且不得自动/引导重试。
        const authOrClientHttp = /^(401|403)\b/.test(msg) || /^HTTP 4\d\d\b/.test(msg);
        const err = new Error(
          (authOrClientHttp
            ? `第 ${batches + 1} 批失败（本批 ${chunk.length} 条、此前已确认 ${done} 条）：${msg}`
            : `第 ${batches + 1} 批提交后未收到明确成功响应（本批 ${chunk.length} 条、此前已确认 ${done} 条），可能已领取：${msg}`)
        );
        err.claimUnknown = !authOrClientHttp;
        err.batchNo = batches + 1;
        err.confirmedDone = done;
        err.batchSize = chunk.length;
        throw err;
      }
      done += chunk.length;
      // 已确认成功的 id 本轮不再作为候选重复提交（库存扣减/列表刷新可能延迟）
      chunk.forEach(id => CLAIM_SKIP_IDS.add(String(id)));
      batches++;
    }
    return { done, batches, rejected, msg: lastMsg };
  }
  function resetClaimConfirm() {
    CLAIM_PENDING = null;
    const box = $("claimConfirm");
    if (box) box.hidden = true;
  }
  // 库存总数平滑：回升即时显示；下降在短窗口内沿用上次展示值，超时再采用新值，避免界面随后端统计快照来回跳
  function smoothShown(prev, next) {
    if (next == null) return prev;
    if (prev == null) return next;
    if (next >= prev) return next;
    return (Date.now() - CLAIM_COUNT_AT < 10000) ? prev : next;
  }
  function renderClaimCounts() {
    CLAIM_SHOWN.driving = smoothShown(CLAIM_SHOWN.driving, CLAIM_COUNTS.driving);
    CLAIM_SHOWN.parking = smoothShown(CLAIM_SHOWN.parking, CLAIM_COUNTS.parking);
    const cd = $("cntDriving"), cp = $("cntParking"), ca = $("cntAll");
    const sd = CLAIM_SHOWN.driving, sp = CLAIM_SHOWN.parking;
    if (cd) cd.textContent = "可用 " + (sd == null ? "--" : sd) + " 条";
    if (cp) cp.textContent = "可用 " + (sp == null ? "--" : sp) + " 条";
    if (ca) { const tot = (sd == null || sp == null) ? null : sd + sp; ca.textContent = "可用 " + (tot == null ? "--" : tot) + " 条"; }
  }
  async function refreshClaimCounts(silent) {
    if (CLAIM_COUNT_BUSY) return false; // 查询期间 busy 锁防并发，按钮同步 disabled，结束即可再点
    const token = getToken();
    if (!token) {
      if (!silent) claimSetMsg("请先粘贴或自动获取 TOKEN", "err");
      return false;
    }
    const scope = claimScopeVal();
    const opTag = claimOpTagVal();
    const btn = $("claimRefresh");
    CLAIM_COUNT_BUSY = true;
    if (!silent) {
      if (btn) btn.disabled = true;
      claimSetMsg("正在查询行车集 / 泊车集库存…");
    }
    try {
      const [d, p] = await Promise.all([
        queryClaimTotal(token, "driving", scope, opTag),
        queryClaimTotal(token, "parking", scope, opTag)
      ]);
      CLAIM_COUNTS = { driving: d, parking: p }; // 内部领取决策用实时值
      CLAIM_COUNT_AT = Date.now();
      CLAIM_COUNTS_LOADED = true;
      renderClaimCounts();
      $("claimPoolInfo").textContent = "库存更新 " + new Date().toLocaleTimeString();
      if (!silent) claimSetMsg(`库存已更新：行车集 ${d} 条，泊车集 ${p} 条，总池合计 ${d + p} 条`, "ok");
      return true;
    } catch (e) {
      CLAIM_COUNTS_LOADED = false;
      if (!silent) claimSetMsg("查询库存失败：" + (e && e.message ? e.message : e), "err");
      return false;
    } finally {
      CLAIM_COUNT_BUSY = false;
      if (btn) btn.disabled = false;
    }
  }
  // 自动刷新：弹窗打开时每 30 秒只查两条 total（pageSize=1），切后台/关闭弹窗自动停
  function syncClaimAuto() {
    if (CLAIM_AUTO_TIMER) { clearInterval(CLAIM_AUTO_TIMER); CLAIM_AUTO_TIMER = null; }
    const cb = $("claimAuto");
    if (!cb || !cb.checked) return;
    CLAIM_AUTO_TIMER = setInterval(() => {
      if (document.hidden) return;
      const claimPanel = $("panelClaim");
      if (claimPanel && claimPanel.hidden) return;
      if ($("claimConfirmBtn") && $("claimConfirmBtn").disabled) return;
      refreshClaimCounts(true);
    }, 30000);
  }
  function syncClaimPresets() {
    const n = parseInt($("claimCount").value, 10);
    // target=补到账号质检总量时，100/200/500 仅服务于手动与按条数模式，不显示选中态（输入框数值保留）
    const isTarget = autoGoalValue() === "target";
    document.querySelectorAll("#claimPresets .claim-preset").forEach(b => {
      b.classList.toggle("active", !isTarget && Number(b.getAttribute("data-n")) === n);
    });
  }
  function setClaimCount(n) {
    $("claimCount").value = String(n);
    syncClaimPresets();
    resetClaimConfirm();
    try { if (autoGoalValue() === "amount") saveAutoGoalPref(); } catch (e) {}
  }
  function fallbackCopyText(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) {}
    ta.remove();
    if (!ok) throw new Error("浏览器不允许自动复制，请手动复制");
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopyText(text));
    }
    return Promise.resolve().then(() => fallbackCopyText(text));
  }

  $("claimTypeBox").addEventListener("click", (e) => {
    const btn = e.target && e.target.closest ? e.target.closest(".claim-type") : null;
    if (!btn) return;
    const t = btn.getAttribute("data-type");
    CLAIM_TYPE = (t === "parking" || t === "all") ? t : "driving";
    document.querySelectorAll("#claimTypeBox .claim-type").forEach(b => b.classList.toggle("active", b === btn));
    resetClaimConfirm();
    claimSetMsg("");
    if (CLAIM_TYPE === "all") {
      const sd = CLAIM_SHOWN.driving, sp = CLAIM_SHOWN.parking;
      const tot = (sd == null || sp == null) ? null : sd + sp;
      $("claimPoolInfo").textContent = tot == null ? "" : `总池（行车+泊车）可用 ${tot} 条`;
    } else {
      const c = CLAIM_SHOWN[CLAIM_TYPE];
      $("claimPoolInfo").textContent = c == null ? "" : `${CLAIM_TYPES[CLAIM_TYPE].name}可用 ${c} 条`;
    }
  });

  $("claimRefresh").addEventListener("click", () => { refreshClaimCounts(false); });

  $("claimPresets").addEventListener("click", (e) => {
    const btn = e.target && e.target.closest ? e.target.closest(".claim-preset") : null;
    if (!btn) return;
    setClaimCount(Number(btn.getAttribute("data-n")) || 100);
    // 点快捷数量即按条数领取：自动切到 amount 口径，syncAutoGoalUI 会刷新按钮文案与预设高亮
    const amountRadio = document.querySelector("input[name='claimAutoGoal'][value='amount']");
    if (amountRadio && !amountRadio.checked) amountRadio.checked = true;
    syncAutoGoalUI();
    saveAutoGoalPref();
    claimSetMsg("");
  });

  async function copyLastClaimNames(msgEl) {
    if (!CLAIM_LAST_NAMES.length) return;
    try {
      await copyText(CLAIM_LAST_NAMES.join("\r\n"));
      if (msgEl) msgEl.textContent = `已复制 ${CLAIM_LAST_NAMES.length} 个名称 ✓`;
    } catch (e) {
      if (msgEl) msgEl.textContent = "复制失败：" + (e && e.message ? e.message : e);
    }
  }
  $("claimCopyNames").addEventListener("click", () => copyLastClaimNames($("claimCopyMsg")));
  const guardCopyNamesBtn = $("claimGuardCopyNames");
  if (guardCopyNamesBtn) guardCopyNamesBtn.addEventListener("click", () => copyLastClaimNames($("claimGuardCopyMsg")));

  async function executeClaim(p) {
    const info = CLAIM_TYPES[p.type];
    const token = getToken();
    if (!token) { claimSetMsg("请先粘贴或自动获取 TOKEN", "err"); resetClaimConfirm(); return; }
    if (CLAIM_MANUAL_BUSY) return; // 防连点/多入口并发重复提交
    CLAIM_MANUAL_BUSY = true;
    CLAIM_SKIP_IDS.clear(); // 一次新的手动任务重新评估候选（上一轮跳过/已领集合不跨任务残留）
    $("claimConfirmBtn").disabled = true;
    $("claimBtn").disabled = true;
    $("claimRefresh").disabled = true;
    try {
      claimSetMsg("正在拉取" + info.name + "中间扩散数据…");
      let got = 0, passed = 0, after = null, guard = 0;
      const names = [];
      const targetCount = Math.min(p.count, Number(p.available) || p.count);
      while (got < targetCount && guard < 20) {
        guard++;
        let total = await queryClaimTotal(token, p.type, p.scope, p.opTag);
        CLAIM_COUNTS[p.type] = total;
        renderClaimCounts();
        if (total <= 0) break;
        const needNow = targetCount - got;
        const r = await fetchClaimItems(token, p.type, p.scope, Math.min(needNow, total), total, p.opTag);
        if (!r.items.length) break;
        if (passed === 0) {
          if (r.range && !r.range.whole) {
            claimSetMsg(`已从库存中间点（第 ${r.range.center + 1} 条）向两侧选取，准备提交 ${r.items.length} 条；`);
          }
          if (r.range && r.range.whole) {
            claimSetMsg(`库存少于申请数量，按当前实际剩余领取 ${r.items.length} 条；`);
          }
        } else {
          claimSetMsg(`检测到仍有剩余数据，继续补领 ${r.items.length} 条…`);
        }
        const res = await submitClaim(token, r.items.map(x => x.id));
        passed += res.done;
        r.items.forEach(x => { if (x.name) names.push(x.name); });
        try { after = await queryClaimTotal(token, p.type, p.scope, p.opTag); } catch (e) { after = null; }
        if (after != null) {
          CLAIM_COUNTS[p.type] = after;
          renderClaimCounts();
        }
        // 以服务端 code=0 确认的提交数为准；库存扣减/列表状态可能延迟，
        // 不能用“前后库存差”把已确认领取数钳成 0，进而误报失败、诱导重复领取。
        const delta = res.done;
        if (delta <= 0) break;
        got += delta;
        if (got >= targetCount) break;
        if (after != null && after <= 0) break;
        await sleep(400);
      }
      CLAIM_LAST_NAMES = names;
      if (CLAIM_LAST_NAMES.length) {
        $("claimCopyRow").hidden = false;
        $("claimCopyNames").textContent = `复制本次领取名称（${CLAIM_LAST_NAMES.length} 条）`;
        $("claimCopyMsg").textContent = "";
      }
      if (got <= 0) {
        const e0 = new Error(passed > 0
          ? `已有 ${passed} 条收到成功响应，但库存/台账统计延迟，请以 SACP 台账或领取记录为准，勿立即重复领取`
          : `本轮候选未被确认领取（可能状态已变化或库存统计延迟）；若台账显示已到账，请勿重复领取`);
        e0.claimUnknown = passed > 0;
        throw e0;
      }
      try {
        if (p.type === "all") {
          // 总池执行中用的是混合列表回查；结束后静默把行车/泊车两个卡片分别校准
          await refreshClaimCounts(true);
        } else {
          const other = p.type === "driving" ? "parking" : "driving";
          CLAIM_COUNTS[other] = await queryClaimTotal(token, other, p.scope, p.opTag);
          renderClaimCounts();
        }
      } catch (e) {}
      $("claimPoolInfo").textContent = `${info.name}可用 ${after != null ? after : (CLAIM_COUNTS[p.type] == null ? "--" : CLAIM_COUNTS[p.type])} 条`;
      const clampTip = p.requested > got ? `（申请 ${p.requested} 条，受库存${p.cap > 0 ? "或账号硬上限" : ""}按实领 ${got}）` : "";
      const mineTip = p.mineTotal != null ? `；领后账号合计约 ${p.mineTotal + got} 条（以台账为准${p.cap > 0 ? `，硬顶 ${p.cap}` : "，未设硬上限"}）` : "";
      claimSetMsg(`已领取 ${got} 条${info.name}✓` + (after != null ? `，${info.name}剩余 ${after} 条` : "") + (passed > got ? `（已提交 ${passed} 条）` : "") + clampTip + mineTip, "ok");
      resetClaimConfirm();
    } catch (e) {
      if (e && e.claimUnknown) {
        // 结果未知：熔断并把主按钮变成“核对后解锁”，避免用户以为失败而反复输入数量重领
        CLAIM_NEED_RECONCILE = true;
        claimSetMsg("⚠ " + (e.message || "提交结果未知") + "。已停止继续提交且不会自动重试；请先到 SACP 核对实际到账数量，确认后点本按钮解锁，不要直接重复领取。", "err");
        $("claimBtn").textContent = "我已核对，解锁领取";
      } else {
        claimSetMsg("领取失败：" + (e && e.message ? e.message : e), "err");
      }
      resetClaimConfirm();
    } finally {
      CLAIM_MANUAL_BUSY = false;
      $("claimConfirmBtn").disabled = false;
      $("claimRefresh").disabled = false;
      $("claimBtn").disabled = false;
      if (!CLAIM_NEED_RECONCILE) $("claimBtn").textContent = "直接领取";
    }
  }

  // 自动领取口径偏好：goal=target 贴账号目标总量；goal=amount 按本次领取条数
  const AUTO_GOAL_KEY = "sacp_auto_goal_v307";
  function autoGoalValue() {
    const checked = document.querySelector("input[name='claimAutoGoal']:checked");
    return checked && checked.value === "amount" ? "amount" : "target";
  }
  function syncAutoGoalUI() {
    const goal = autoGoalValue();
    const t = $("claimAutoTarget");
    if (t) t.disabled = goal !== "target";
    // v3.0.12：按条数模式不再有独立输入框，总条数与手动共用 #claimCount，这里只切换启动按钮文案。
    const startBtn = $("claimAutoStart");
    if (startBtn) startBtn.textContent = goal === "amount" ? "开始按条数领取" : "开始补到质检总量";
    // 口径切换后同步快捷数量高亮（target 全灭、amount 按当前值高亮）
    syncClaimPresets();
  }
  function saveAutoGoalPref() {
    try {
      const countEl = $("claimCount");
      const amount = countEl ? parseInt(countEl.value, 10) : NaN;
      localStorage.setItem(AUTO_GOAL_KEY, JSON.stringify({
        goal: autoGoalValue(),
        amount: Number.isFinite(amount) && amount > 0 ? amount : 200
      }));
    } catch (e) {}
  }

  // 读取并校验自动领取表单（本地运行与后台挂机启动共用）
  function readAutoClaimForm() {
    const token = getToken();
    if (!token) return { error: "请先粘贴或自动获取 TOKEN" };
    if (CLAIM_TYPE === "all") return { error: "总池（行车+泊车）目前支持上方手动「直接领取」；自动补到账号质检总量 / 按条数领取请先选择行车集或泊车集。" };
    const lim = claimLimits(); // high 与「自动水位」共用；cap=0 不封顶
    const goal = autoGoalValue();
    // v3.0.12：按条数总目标与手动「直接领取」共用 #claimCount；count 仍是每轮提交基准（接口单批上限内）。
    const countEl = $("claimCount");
    const amount = countEl ? parseInt(countEl.value, 10) : NaN;
    if (goal === "amount" && !(amount > 0)) return { error: "按条数领取时，请在上方填写正整数的领取条数" };
    // count=每轮提交基准（固定 200），target 为进度分母；字段保留以兼容旧扩展壳协议（要求正数）。
    return {
      token,
      cfg: {
        type: CLAIM_TYPE, scope: claimScopeVal(), opTag: claimOpTagVal(),
        high: lim.high, cap: lim.cap,
        goal, amount: goal === "amount" ? amount : 0,
        count: 200, target: goal === "amount" ? amount : lim.high
      }
    };
  }
  // 后台标签：把终态回报给扩展（触发系统通知、写状态）
  function bgReportDone(status, accumulated, target, msg) {
    if (!CLAIM_BG.isBgTab) return;
    if (CLAIM_BG.hbTimer) { clearInterval(CLAIM_BG.hbTimer); CLAIM_BG.hbTimer = null; }
    bgRequest("sacp-claim-bg-done", {
      status, accumulated: accumulated || 0, target: target || 0,
      round: CLAIM_BG.snap.round || 0, msg: msg || ""
    }, 5000).catch(() => {});
  }
  // 后台标签：定时上报进度，并接收扩展的停止指令（下一轮边界生效）
  function bgStartHeartbeat() {
    if (!CLAIM_BG.isBgTab) return;
    if (CLAIM_BG.hbTimer) clearInterval(CLAIM_BG.hbTimer);
    const beat = async () => {
      try {
        const r = await bgRequest("sacp-claim-bg-progress", { ...CLAIM_BG.snap }, 5000);
        if (r && r.stop) CLAIM_AUTO_STOP = true;
      } catch (e) {}
    };
    beat();
    CLAIM_BG.hbTimer = setInterval(beat, 2000);
  }

  async function runAutoClaim() {
    const form = readAutoClaimForm();
    if (form.error) {
      claimAutoSetMsg(form.error, "err");
      bgReportDone("error", 0, 0, form.error);
      return;
    }
    const token = form.token;
    const { type, scope, high, cap, goal, amount, opTag } = form.cfg;
    const batch = Number(form.cfg.count) || 200;
    const info = CLAIM_TYPES[type];
    CLAIM_AUTO_RUNNING = true;
    CLAIM_AUTO_STOP = false;
    CLAIM_LAST_NAMES = [];
    CLAIM_SKIP_IDS.clear(); // 一次新的自动运行重新评估候选；运行中的重试不清，避免反复撞同一批
    CLAIM_BG.endReason = "";
    CLAIM_BG.mode = "count";
    bgSync({
      status: "running", mode: "count", goal, type,
      target: goal === "amount" ? amount : high,
      accumulated: 0, round: 0,
      msg: goal === "amount" ? `开始按条数自动领取（本次目标 ${amount} 条）…` : "开始自动补领…",
      cls: ""
    });
    if (CLAIM_BG.isBgTab) bgStartHeartbeat();
    syncClaimAuthUI();
    $("claimBtn").disabled = true;
    $("claimRefresh").disabled = true;
    setClaimControlsDisabled(true);

    let accumulated = 0;
    let round = 0;
    let stale = 0;
    let waiting = false;   // v3.0.10：无货/延迟等待态，避免循环顶部“尝试中”文案反复覆盖等待提示
    let waitSince = 0;     // 连续等待起点，提示按秒低频变化，而不是轮次数字每 0.5s 跳
    let inflight = 0;   // 已提交但本人合计台账尚未反映的“在途”数量，防止到账延迟时重复领
    let lastMine = null;
    let planned = null; // 预计补领空间，仅用于进度分母 / 通知展示
    // v3.0.9：按用户要求取消“连续 N 轮无货自动停止”，无货/未扣库存时持续等待重试，
    // 直到领够目标、触发硬顶、接口失败或用户手动停止；stale 仅用于显示连续等待轮数。
    // 快速累计口径（未设正数硬顶时）：启动只查一次当前合计作为基数，之后按每批实际到账
    // delta 累加凑缺口，循环中不再每轮查账号余量；末批按剩余收窄，台账延迟也不易超领。
    // 显式设置正数硬上限 cap 时，保留每轮实时余量 + 在途修正的保守路径。
    const fastAccum = !(cap > 0);
    let baseMine = 0, baseDoing = 0, baseRecheck = 0;
    let totalWanted = 0;
    let reportTarget = goal === "amount" ? amount : high;
    try {
      if (fastAccum) {
        try {
          const pair0 = await queryMyTotalPair(token);
          baseMine = pair0.total;
          baseDoing = pair0.doing;
          baseRecheck = pair0.recheck;
        } catch (e) { CLAIM_BG.endReason = "error"; throw e; }
        if (goal === "amount") {
          totalWanted = Math.max(0, Math.floor(amount));
        } else if (baseMine >= high) {
          CLAIM_BG.endReason = "reached";
          totalWanted = 0;
          planned = 0;
          reportTarget = 0;
          bgSync({ target: 0 });
          claimAutoSetMsg(`名下未完成约 ${baseMine} 条（质检中 ${baseDoing}、待复检 ${baseRecheck}），已达目标 ${high}，无需补领 ✓`, "ok");
          return;
        } else {
          totalWanted = Math.max(1, Math.floor(high - baseMine));
        }
        planned = totalWanted;
        reportTarget = totalWanted;
        bgSync({ target: totalWanted });
        claimAutoSetMsg(goal === "amount"
          ? `按条数领取：本次目标 ${totalWanted} 条，开始…`
          : `起始质检中 ${baseDoing}、待复检 ${baseRecheck}，共 ${baseMine} 条；目标 ${high}，约需补 ${totalWanted} 条，开始…`);
      }
      while (!CLAIM_AUTO_STOP) {
        let want = 0;
        let est = null, mine = null, dMine = null, pMine = null, doingMine = 0, recheckMine = 0;
        if (fastAccum) {
          // 纯累计：剩余 = 本次计划总数 − 已实际到账；不查账号余量、不依赖在途估算。
          const remain = Math.max(0, Math.floor(totalWanted - accumulated));
          if (remain < 1) {
            CLAIM_BG.endReason = "reached";
            claimAutoSetMsg(goal === "amount"
              ? `本次已累计领取 ${accumulated} 条，达到设定数量 ${totalWanted}，自动领取停止 ✓`
              : `已累计补领 ${accumulated} 条（${baseMine} 起，约至 ${baseMine + accumulated}），贴近目标 ${high}，自动领取停止 ✓`, "ok");
            break;
          }
          want = Math.min(batch, remain);
          if (!waiting) claimAutoSetMsg(goal === "amount"
            ? `按条数领取：已领 ${accumulated}/${totalWanted} 条，本轮按${info.name}库存最多领 ${want} 条…`
            : `起始 ${baseMine} → 目标 ${high}：已补 ${accumulated}/${totalWanted} 条，本轮按${info.name}库存最多领 ${want} 条…`);
        } else {
          // 保守路径（cap>0）：每轮先核对行车+泊车合计，并用合计增量核销在途。
          try {
            const pair = await queryMyTotalPair(token);
            dMine = pair.driving; pMine = pair.parking; mine = pair.total;
            doingMine = pair.doing; recheckMine = pair.recheck;
          } catch (e) { CLAIM_BG.endReason = "error"; throw e; }

          if (inflight > 0 && lastMine != null) {
            const grown = mine - lastMine;
            if (grown > 0) inflight = Math.max(0, inflight - grown);
          }
          if (goal === "target" && mine >= high) inflight = 0;
          lastMine = mine;
          est = mine + inflight; // 保守预估：当前合计 + 尚未到账的已领数量
          if (goal === "target" && planned == null) {
            planned = Math.max(1, high - mine);
            bgSync({ target: planned });
          }

          // cap=0 表示不设硬上限；仅在用户显式填正数时按账号总量裁剪。
          const room = cap > 0 ? Math.floor(cap - est) : Infinity;
          if (cap > 0 && room < 1) {
            CLAIM_BG.endReason = "reached";
            claimAutoSetMsg(`账号预估合计约 ${est} 条，已到硬上限 ${cap}，自动领取停止`, "ok");
            break;
          }

          // 两种停止口径：target=贴目标总量（gap 已扣在途，末批收窄）；amount=按累计条数。
          if (goal === "amount") {
            const remain = Math.max(0, Math.floor(amount - accumulated));
            if (remain < 1) {
              CLAIM_BG.endReason = "reached";
              claimAutoSetMsg(`本次已累计领取 ${accumulated} 条，达到设定数量 ${amount}，自动领取停止 ✓`, "ok");
              break;
            }
            want = Math.min(batch, room, remain);
            if (!waiting) claimAutoSetMsg(`按条数领取：本次已领 ${accumulated}/${amount} 条，本轮按${info.name}库存最多领 ${want} 条（硬顶 ${cap}）…`);
          } else {
            if (est >= high) {
              CLAIM_BG.endReason = "reached";
              claimAutoSetMsg(`名下未完成约 ${est} 条（质检中${doingMine}/待复检${recheckMine}${inflight > 0 ? `，在途${inflight}` : ""}），已到目标 ${high}，自动补领停止 ✓`, "ok");
              break;
            }
            const gap = Math.max(0, Math.floor(high - est));
            if (gap < 1) {
              CLAIM_BG.endReason = "reached";
              claimAutoSetMsg(`账号预估合计约 ${est} 条，已贴近目标 ${high}，自动补领停止 ✓`, "ok");
              break;
            }
            want = Math.min(batch, room, gap);
            if (!waiting) claimAutoSetMsg(`名下未完成 ${mine}（质检中${doingMine}/待复检${recheckMine}）${inflight > 0 ? `（在途${inflight}，预估${est}）` : ""} 低于目标 ${high}（还差约 ${gap} 条），按${info.name}库存补领，本轮最多 ${want} 条（硬顶 ${cap}）…`);
          }
        }
        if (want < 1) {
          CLAIM_BG.endReason = "reached";
          claimAutoSetMsg(`当前可领空间为 0，自动领取停止（本次累计 ${accumulated}）`, "ok");
          break;
        }
        const progressCtx = fastAccum
          ? `累计 ${accumulated}/${totalWanted}`
          : `合计约 ${est}/${high}，累计 ${accumulated}`;

        const total = await queryClaimTotal(token, type, scope, opTag);
        CLAIM_COUNTS[type] = total;
        renderClaimCounts();
        $("claimPoolInfo").textContent = `${info.name}可用 ${total} 条`;
        if (total <= 0) {
          stale++;
          if (!waiting) { waiting = true; waitSince = Date.now(); }
          const waitSec = Math.floor((Date.now() - waitSince) / 1000);
          claimAutoSetMsg(`${info.name}暂无可领取数据，持续等待中 ${waitSec}s（${progressCtx}）；来货立即重试，不会自动停止，可点「停止」结束。`);
          await sleep(500);
          continue;
        }

        const effective = Math.min(want, total);
        const r = await fetchClaimItems(token, type, scope, effective, total, opTag);
        if (!r.items.length) {
          stale++;
          if (!waiting) { waiting = true; waitSince = Date.now(); }
          const waitSec = Math.floor((Date.now() - waitSince) / 1000);
          claimAutoSetMsg(`本轮暂未凑到${info.name}可领取数据，持续等待中 ${waitSec}s（${progressCtx}）；不会自动停止，可点「停止」结束。`);
          await sleep(500);
          continue;
        }
        const submitIds = r.items.map(x => x.id);
        const res = await submitClaim(token, submitIds);
        const rejectedIds = new Set((res.rejected || []).map(String));
        const rejectedN = rejectedIds.size;
        // 计数一律以服务端 code=0 确认数 res.done 为准。提交后库存/列表/从库可能延迟，
        // 不能用“前后库存差”把已确认批次钳成 0：否则累计不涨、末批不收窄，会反复按整批领取，
        // 表现为提示只领了一批、实际到账数千，且界面一直停在“库存未扣除”的等待态。
        const delta = Math.max(0, Number(res.done) || 0);
        let after = null;
        try { after = await queryClaimTotal(token, type, scope, opTag); } catch (e) {}
        if (after != null) {
          CLAIM_COUNTS[type] = after; renderClaimCounts();
        }
        if (delta <= 0) {
          stale++;
          if (!waiting) { waiting = true; waitSince = Date.now(); }
          const waitSec = Math.floor((Date.now() - waitSince) / 1000);
          const reason = rejectedN
            ? `本批 ${rejectedN} 条当前不可领（质检中/已被他人领取等），已跳过并刷新候选`
            : `本批未收到成功确认（库存统计延迟或候选状态已变化）`;
          claimAutoSetMsg(`${reason}，持续重试 ${waitSec}s（${progressCtx}）；不会自动停止，可点「停止」结束。`);
          await sleep(rejectedN ? 800 : 500);
          continue;
        }
        stale = 0;
        waiting = false;
        waitSince = 0;
        accumulated += delta;
        inflight += delta;
        round++;
        bgSync({ accumulated, round });
        // 复制名称只保留服务端确认成功的项，被拒 id 对应的名称不计入
        const okNames = r.items
          .filter(x => x && x.name && !rejectedIds.has(String(x.id)))
          .map(x => x.name);
        CLAIM_LAST_NAMES = CLAIM_LAST_NAMES.concat(okNames);

        if (okNames.length) {
          $("claimCopyRow").hidden = false;
          $("claimCopyNames").textContent = `复制本次领取名称（${CLAIM_LAST_NAMES.length} 条）`;
          $("claimCopyMsg").textContent = "";
        }

        const rejectTip = rejectedN ? `；另有 ${rejectedN} 条不可领已跳过` : "";
        let progressText;
        if (fastAccum) {
          progressText = goal === "amount"
            ? `第 ${round} 轮领取 ${delta} 条，本次累计 ${accumulated}/${totalWanted}${rejectTip}`
            : `第 ${round} 轮领取 ${delta} 条，已补 ${accumulated}/${totalWanted}（${baseMine} → 目标 ${high}）${rejectTip}`;
        } else {
          progressText = goal === "amount"
            ? `第 ${round} 轮领取 ${delta} 条，本次累计 ${accumulated}/${amount}${rejectTip}`
            : `第 ${round} 轮领取 ${delta} 条，账号合计 ${mine}${inflight > 0 ? `+在途${inflight}` : ""}（预估 ${mine + inflight}/${high}${cap > 0 ? `，硬顶 ${cap}` : ""}），本次累计 ${accumulated}${rejectTip}`;
        }
        claimAutoSetMsg(progressText, "ok");

        if (CLAIM_AUTO_STOP) { CLAIM_BG.endReason = "stopped"; break; }
        // 后端可能只扣除了提交数量的一部分：还有剩余就立即补领，不空等
        if (after != null && after > 0) {
          await sleep(400);
          continue;
        }
        await sleep(1500);
      }
      if (CLAIM_AUTO_STOP) claimAutoSetMsg(`已停止，本次累计领取 ${accumulated} 条`, "");
    } catch (e) {
      CLAIM_BG.endReason = "error";
      if (e && e.claimUnknown) {
        // 超时/5xx/未知 code：服务端可能已受理，自动路径同样立即停止，不重试，提示人工核对台账
        CLAIM_NEED_RECONCILE = true;
        claimAutoSetMsg("⚠ 提交结果未知，已停止且不会自动重试：" + (e.message || e) + "。请先到 SACP 核对实际到账数量，切勿直接重新开始，避免重复领取。", "err");
      } else {
        claimAutoSetMsg("自动补领失败：" + (e && e.message ? e.message : e), "err");
      }
    } finally {
      const bgStatus = CLAIM_BG.endReason || (CLAIM_AUTO_STOP ? "stopped" : "stopped");
      CLAIM_AUTO_RUNNING = false;
      CLAIM_AUTO_STOP = false;
      syncClaimAuthUI();
      $("claimBtn").disabled = false;
      $("claimRefresh").disabled = false;
      setClaimControlsDisabled(false);
      if (CLAIM_BG.isBgTab) bgReportDone(bgStatus, accumulated, reportTarget, CLAIM_BG.snap.msg);
    }
  }

  // ---------- 水位守护：分别监控本人行车/泊车「质检中」余量，低于阈值按批补领 ----------
  const GUARD_CFG_KEY = "sacp_guard_cfg";
  function guardLowLine(cfg) { return Math.max(0, cfg.high - cfg.batch); }
  function readGuardForm() {
    const token = getToken();
    if (!token) return { error: "请先粘贴或自动获取 TOKEN" };
    if (CLAIM_TYPE === "all") return { error: "水位守护按行车/泊车分别监控，请先选择具体分类；总池可用于手动直接领取。" };
    const high = parseInt($("guardHigh").value, 10);
    const batch = parseInt($("guardBatch").value, 10);
    const intervalSec = parseInt($("guardInterval").value, 10);
    const capParsed = parseInt($("guardCap").value, 10);
    // 硬上限：显式正数才封顶；0 / 留空 / 非法值一律视为不限制
    const cap = Number.isFinite(capParsed) && capParsed > 0 ? capParsed : 0;
    if (!(high > 0)) return { error: "目标水位必须是正整数" };
    if (!(batch > 0)) return { error: "每批数量必须是正整数" };
    if (!(intervalSec >= 10)) return { error: "检查间隔至少 10 秒" };
    if (high <= batch) return { error: "目标水位需大于每批数量（触发线 = 目标水位 − 每批数量）" };
    if (cap > 0 && cap < high) return { error: "硬上限不能低于目标水位（否则永远补不到目标）；如不需要硬上限请填 0" };
    return { token, cfg: { mode: "guard", high, batch, intervalSec, cap, type: CLAIM_TYPE, scope: claimScopeVal(), opTag: claimOpTagVal() } };
  }
  // 本人某分类、指定质检状态集合的数量；taskTypeCode 必须传单值字符串（数组会 500）
  async function queryMyStatusTotal(token, typeKey, statusList) {
    const emp = tokenEmployeeNo(token);
    if (!emp) throw new Error("无法从 TOKEN 解析工号");
    const info = CLAIM_TYPES[typeKey];
    const j = await sacpPost(token, CFG.api || DEFAULT_CONFIG.api, {
      ...BASE_BODY,
      qualityUser: emp,
      qualityStatusList: statusList,
      taskTypeCode: info.code,
      pageNo: 1,
      pageSize: 1
    });
    return Number((j.data || {}).total) || 0;
  }
  // 水位守护触发线仍只看「质检中（qualityStatus=1）」
  function queryMyDoingTotal(token, typeKey) {
    return queryMyStatusTotal(token, typeKey, [1]);
  }
  // 领取范围对应的实际到账状态：领待质检(0)→质检中(1)；领复检(45)→待复检(4/5)；全部→1/4/5。
  // 复检领取成功后不会变成 1，在途核销若只查 [1] 会把已到账的复检长期挂成在途。
  function claimSettleStatuses(scope) {
    const s = normalizeClaimScope(scope);
    if (s === "45") return [4, 5];
    if (s === "all") return [1, 4, 5];
    return [1];
  }
  // 本人行车 + 泊车按指定状态集合合计
  async function queryMyStatusPair(token, statusList) {
    const [driving, parking] = await Promise.all([
      queryMyStatusTotal(token, "driving", statusList),
      queryMyStatusTotal(token, "parking", statusList)
    ]);
    return { driving, parking, total: driving + parking };
  }
  // 领取阈值：目标水位 high（默认 300）；硬上限 cap 默认 0 = 不封顶。
  // 仅当用户在「硬上限」显式填写正数时才按 cap 裁剪（建议预留台账延迟/在途缓冲）。
  function claimLimits() {
    const readPositive = (id, dft) => {
      const el = $(id);
      const v = el ? parseInt(el.value, 10) : NaN;
      return Number.isFinite(v) && v > 0 ? v : dft;
    };
    const high = readPositive("guardHigh", 300);
    const capEl = $("guardCap");
    const capRaw = capEl ? parseInt(capEl.value, 10) : NaN;
    let cap = Number.isFinite(capRaw) && capRaw > 0 ? capRaw : 0; // 0/留空 = 不设硬上限
    if (cap > 0 && cap < high) cap = high; // 自动/守护封顶时兜底，避免可领空间为负
    return { high, cap };
  }
  // 手动「直接领取」专用：只认用户在「硬上限」里显式填写的正数。
  // 不读目标水位 high，也不做 cap=max(cap,high) 兜底，因此下方“补到账号质检总量/目标水位”
  // 填多少都不会拦截上方手动领取；cap=0/留空/非法一律不限制、不查账号合计。
  function readManualCap() {
    const el = $("guardCap");
    const v = el ? parseInt(el.value, 10) : NaN;
    return Number.isFinite(v) && v > 0 ? v : 0;
  }
  // 「补到账号质检总量」/正数硬顶口径：质检中(1)+待复检(4/5) 都算名下未完成；
  // doing/recheck 为分项，driving/parking 为两状态之和，total 为总合计。
  async function queryMyTotalPair(token) {
    const [doingPair, recheckPair] = await Promise.all([
      queryMyStatusPair(token, [1]),
      queryMyStatusPair(token, [4, 5])
    ]);
    const doing = doingPair.total;
    const recheck = recheckPair.total;
    return {
      driving: doingPair.driving + recheckPair.driving,
      parking: doingPair.parking + recheckPair.parking,
      doing,
      recheck,
      dDoing: doingPair.driving,
      pDoing: doingPair.parking,
      dRecheck: recheckPair.driving,
      pRecheck: recheckPair.parking,
      total: doing + recheck
    };
  }
  // 单次补一批：中间扩散取数 + 提交（提交内每 200 一片）；公共池空/凑不到返回 reason
  async function guardTopUp(token, typeKey, scope, want, opTag) {
    const total = await queryClaimTotal(token, typeKey, scope, opTag);
    CLAIM_COUNTS[typeKey] = total;
    renderClaimCounts();
    if (total <= 0) return { submitted: 0, poolTotal: 0, reason: "empty" };
    const need = Math.min(want, total);
    const r = await fetchClaimItems(token, typeKey, scope, need, total, opTag);
    if (!r.items.length) return { submitted: 0, poolTotal: total, reason: "no-items" };
    const res = await submitClaim(token, r.items.map(x => x.id));
    return { submitted: res.done, poolTotal: total, names: r.items.map(x => x.name).filter(Boolean), rejected: res.rejected || [], msg: res.msg || "" };
  }
  // 可被停止快速打断的等待（每 300ms 检查一次）
  function guardSleep(ms) {
    return new Promise(resolve => {
      const t0 = Date.now();
      (function tick() {
        if (CLAIM_AUTO_STOP || Date.now() - t0 >= ms) resolve();
        else setTimeout(tick, 300);
      })();
    });
  }
  async function runGuardClaim(cfg0) {
    let token, cfg;
    if (cfg0 && cfg0.mode === "guard") {
      token = getToken();
      cfg = cfg0;
    } else {
      const form = readGuardForm();
      if (form.error) { guardSetMsg(form.error, "err"); bgReportDone("error", 0, 0, form.error); return; }
      token = form.token; cfg = form.cfg;
    }
    if (!token) { const e = "请先粘贴或自动获取 TOKEN"; guardSetMsg(e, "err"); bgReportDone("error", 0, 0, e); return; }
    const low = guardLowLine(cfg);
    CLAIM_AUTO_RUNNING = true;
    CLAIM_AUTO_STOP = false;
    CLAIM_LAST_NAMES = [];
    CLAIM_SKIP_IDS.clear(); // 一次新的守护运行重新评估候选
    CLAIM_BG.mode = "guard";
    CLAIM_BG.endReason = "";
    bgSync({ status: "running", mode: "guard", target: cfg.high, accumulated: 0, round: 0, msg: "水位守护启动…", cls: "" });
    if (CLAIM_BG.isBgTab) bgStartHeartbeat();
    syncClaimAuthUI();
    $("claimBtn").disabled = true;
    $("claimRefresh").disabled = true;
    setClaimControlsDisabled(true);

    const cap = Number(cfg.cap) > 0 ? Number(cfg.cap) : 0; // 0 = 不设硬上限，仅按每批数量补领
    const fillType = CLAIM_TYPES[cfg.type] ? cfg.type : "driving";
    const fillInfo = CLAIM_TYPES[fillType];
    // inflight：已提交但合计台账尚未反映的“在途”数量，防止到账延迟时重复领导致超上限
    let inflight = 0;
    let lastTotal = null;
    let lastSettle = null;
    // 低水位触发仍只看质检中[1]；在途核销按本次领取范围的实际到账状态（复检会落到4/5）
    const settleStatuses = claimSettleStatuses(cfg.scope);
    const settleIsDoing = settleStatuses.length === 1 && settleStatuses[0] === 1;
    let totalFilled = 0, cycle = 0;
    try {
      while (!CLAIM_AUTO_STOP) {
        cycle++;
        const parts = [];

        // 水位口径：行车+泊车本人质检中[1]（守护触发线不变）；核销口径按领取范围到账状态另查
        let dMine, pMine, settleTotal;
        try {
          const waterP = Promise.all([
            queryMyDoingTotal(token, "driving"),
            queryMyDoingTotal(token, "parking")
          ]);
          const settleP = settleIsDoing
            ? waterP.then(([d, p]) => d + p)
            : queryMyStatusPair(token, settleStatuses).then(x => x.total);
          const [[dd, pp], st] = await Promise.all([waterP, settleP]);
          dMine = dd; pMine = pp; settleTotal = st;
        } catch (e) { CLAIM_BG.endReason = "error"; throw e; }
        const totalMine = dMine + pMine;

        // 在途按“领取范围对应状态”的到账增量核销；质检中回到触发线上方时保守清零。
        if (inflight > 0) {
          if (lastSettle != null) {
            const grownSettle = settleTotal - lastSettle;
            if (grownSettle > 0) inflight = Math.max(0, inflight - grownSettle);
          }
          if (totalMine > low) inflight = 0;
        }
        lastTotal = totalMine;
        lastSettle = settleTotal;
        const est = totalMine + inflight; // 水位预估：质检中 + 尚未到账的已领数量
        parts.push(`行车${dMine}/泊车${pMine}质检中${totalMine}${inflight > 0 ? `（在途${inflight}）` : ""}`);

        if (est <= low) {
          // 硬上限裁剪（cap=0 时不封顶）：按最保守估计，本批提交后合计也不超过 cap
          const room = cap > 0 ? Math.floor(cap - est) : Infinity;
          const want = Math.min(cfg.batch, room);
          if (cap > 0 && want < 1) {
            parts.push(`预估约${est}条/达上限${cap}`);
            guardSetMsg(`合计预估约 ${est} 条，已达硬上限 ${cap}，本轮不再补领（累计补领 ${totalFilled}）`, "");
          } else {
            guardSetMsg(`合计余量 ${totalMine}${inflight > 0 ? `（另有在途${inflight}）` : ""} ≤ 触发线 ${low}，按上方选中的${fillInfo.name}补领 ${want} 条${cap > 0 ? `（硬上限 ${cap}）` : ""}…`, "");
            try {
              const up = await guardTopUp(token, fillType, cfg.scope, want, cfg.opTag);
              if (up.submitted > 0) {
                totalFilled += up.submitted;
                inflight += up.submitted;
                if (up.names && up.names.length) {
                  CLAIM_LAST_NAMES = CLAIM_LAST_NAMES.concat(up.names);
                  const gRow = $("claimGuardCopyRow");
                  if (gRow) {
                    gRow.hidden = false;
                    const gBtn = $("claimGuardCopyNames");
                    if (gBtn) gBtn.textContent = `复制本次领取名称（${CLAIM_LAST_NAMES.length} 条）`;
                    const gMsg = $("claimGuardCopyMsg");
                    if (gMsg) gMsg.textContent = "";
                  }
                }
                await sleep(1500); // 等领取记录落库后复查水位/到账状态
                let afterTotal = null;   // 质检中[1]，仅展示与水位
                let afterSettle = null;  // 本次领取对应状态合计，用于核销在途
                try {
                  const [ad, ap] = await Promise.all([
                    queryMyDoingTotal(token, "driving"),
                    queryMyDoingTotal(token, "parking")
                  ]);
                  afterTotal = ad + ap;
                  afterSettle = settleIsDoing
                    ? afterTotal
                    : (await queryMyStatusPair(token, settleStatuses)).total;
                } catch (e) {}
                if (afterSettle != null) {
                  const grown = Math.max(0, afterSettle - settleTotal);
                  inflight = Math.max(0, inflight - grown);
                  lastSettle = afterSettle;
                }
                if (afterTotal != null) lastTotal = afterTotal;
                parts.push(`提交${up.submitted}${afterTotal == null ? "" : `，质检中约${afterTotal}`}${inflight > 0 ? `，在途${inflight}` : ""}`);
                guardSetMsg(`第${cycle}轮 ${fillInfo.name}提交 ${up.submitted} 条${afterTotal == null ? "，台账稍后刷新" : `，当前质检中约 ${afterTotal} 条`}；累计补领 ${totalFilled}`, "ok");
              } else if (up.rejected && up.rejected.length) {
                parts.push(`${fillInfo.name}${up.rejected.length}条被拒`);
                guardSetMsg(`部分数据被拒（${up.rejected.length} 条：${up.msg || "当前状态不可领"}），下个周期刷新后再试；累计补领 ${totalFilled}`, "");
              } else {
                parts.push(`${fillInfo.name}暂无可领`);
                guardSetMsg(`合计余量偏低，但当前选中的${fillInfo.name}公共池暂无可领数据，下个周期再试；如需换车型，请停止后在上方改选再开启（累计补领 ${totalFilled}）`, "");
              }
            } catch (e) { CLAIM_BG.endReason = "error"; throw e; }
          }
        }

        if (CLAIM_AUTO_STOP) { CLAIM_BG.endReason = "stopped"; break; }
        bgSync({ round: cycle, accumulated: totalFilled });
        await guardSleep(cfg.intervalSec * 1000);
        if (!CLAIM_AUTO_STOP) {
          guardSetMsg(`第 ${cycle} 轮巡检：${parts.join("，")}；触发线 ${low}，${cfg.intervalSec}s 后再查（累计补领 ${totalFilled}）`, "");
        }
      }
      if (CLAIM_AUTO_STOP) guardSetMsg(`守护已停止，本次累计补领 ${totalFilled} 条`, "");
    } catch (e) {
      CLAIM_BG.endReason = "error";
      guardSetMsg("水位守护失败：" + (e && e.message ? e.message : e), "err");
    } finally {
      const bgStatus = CLAIM_BG.endReason || "stopped";
      CLAIM_AUTO_RUNNING = false;
      CLAIM_AUTO_STOP = false;
      CLAIM_BG.mode = "count";
      syncClaimAuthUI();
      $("claimBtn").disabled = false;
      $("claimRefresh").disabled = false;
      setClaimControlsDisabled(false);
      if (CLAIM_BG.isBgTab) bgReportDone(bgStatus, totalFilled, cfg.high, CLAIM_BG.snap.msg);
    }
  }

  $("claimBtn").addEventListener("click", async () => {
    // 结果未知熔断后的第一次点击只负责解锁，不发起领取
    if (CLAIM_NEED_RECONCILE) {
      CLAIM_NEED_RECONCILE = false;
      CLAIM_MANUAL_BUSY = false;
      const unlockBtn = $("claimBtn");
      unlockBtn.textContent = "直接领取";
      unlockBtn.disabled = false;
      claimSetMsg("已解锁，请在核对台账确认到账情况后再发起领取。", "");
      return;
    }
    if (CLAIM_MANUAL_BUSY) return;
    const token = getToken();
    if (!token) { claimSetMsg("请先粘贴或自动获取 TOKEN", "err"); return; }
    const n = parseInt($("claimCount").value, 10);
    if (!(n > 0)) { claimSetMsg("领取数量必须是正整数", "err"); return; }
    const type = CLAIM_TYPE, info = CLAIM_TYPES[type], scope = claimScopeVal(), opTag = claimOpTagVal();
    const cap = readManualCap(); // 手动与下方“补到账号质检总量/目标水位”完全无关，仅受显式正数硬上限约束
    resetClaimConfirm();
    $("claimBtn").disabled = true;
    claimSetMsg("正在核对" + info.name + "库存…");
    try {
      let mineTotal = null;
      let room = Infinity;
      if (cap > 0) {
        // 只有设置了正数硬上限，才需要查账号合计来裁剪；查询失败时为保证硬顶不被突破而中止
        let mine;
        try {
          mine = await queryMyTotalPair(token);
        } catch (e) {
          claimSetMsg("领取中止：你设置了硬上限 " + cap + "，但无法获取账号质检中合计（" + (e && e.message ? e.message : e) + "）；如不需要硬上限，可把它改为 0 后直接领取。", "err");
          return;
        }
        mineTotal = mine.total;
        room = Math.floor(cap - mine.total);
        if (room < 1) {
          claimSetMsg(`账号合计 ${mine.total} 条已达你设置的硬上限 ${cap}，未提交。该限制只来自「硬上限」，与下方“补到账号质检总量 / 目标水位”无关；不需要封顶可把硬上限改为 0 后直接领取。`, "err");
          return;
        }
      }
      const total = await queryClaimTotal(token, type, scope, opTag);
      CLAIM_COUNTS[type] = total;
      renderClaimCounts();
      $("claimPoolInfo").textContent = `${info.name}可用 ${total} 条`;
      if (total <= 0) { claimSetMsg(`${info.name}当前没有可领取的数据`, "err"); return; }
      const effectiveCount = Math.min(n, room, total);
      if (effectiveCount < 1) { claimSetMsg("当前可领取数量为 0（库存不足或触发硬上限），未提交。", "err"); return; }
      CLAIM_PENDING = {
        type, scope, opTag, count: effectiveCount, requested: n, available: total,
        mineTotal, cap
      };
      await executeClaim(CLAIM_PENDING);
    } catch (e) {
      claimSetMsg("核对失败：" + (e && e.message ? e.message : e), "err");
    } finally {
      $("claimBtn").disabled = false;
    }
  });

  $("claimConfirmBtn").addEventListener("click", async () => {
    if (CLAIM_PENDING) await executeClaim(CLAIM_PENDING);
  });

  $("claimCancelBtn").addEventListener("click", () => {
    resetClaimConfirm();
    claimSetMsg("已取消", "");
  });
  $("claimAutoStart").addEventListener("click", async () => {
    // 后台执行标签内，或未勾选后台挂机：走本页循环
    if (CLAIM_BG.isBgTab || !bgPrefOn()) { runAutoClaim(); return; }
    // 勾选后台挂机：校验后让扩展另开后台标签承接
    const form = readAutoClaimForm();
    if (form.error) { claimAutoSetMsg(form.error, "err"); return; }
    claimAutoSetMsg("正在打开监控小窗…");
    try {
      const r = await bgRequest("sacp-claim-bg-start", Object.assign({ mode: "count" }, form.cfg), 8000);
      if (!r || !r.ok) throw new Error((r && r.error) || "扩展返回失败");
      try { sessionStorage.setItem("sacp_bg_watching", "1"); } catch (e) {}
      CLAIM_BG.mode = "count";
      CLAIM_BG.mirror = true;
      CLAIM_AUTO_RUNNING = true;
      syncClaimAuthUI();
      $("claimBtn").disabled = true;
      $("claimRefresh").disabled = true;
      setClaimControlsDisabled(true);
      claimAutoSetMsg("监控小窗已启动：可关闭本弹窗，领取会在独立小窗继续，可最小化；达到目标或异常停止时会系统通知。", "ok");
      bgStopPolling();
      CLAIM_BG.pollTimer = setInterval(bgRefreshMirror, 2000);
    } catch (e) {
      CLAIM_AUTO_RUNNING = false;
      syncClaimAuthUI();
      claimAutoSetMsg("后台挂机需新版扩展支持，请在 edge://extensions 重新加载扩展后再试；本次未启动。也可取消「后台挂机」直接在弹窗内运行。（" + (e && e.message ? e.message : e) + "）", "err");
    }
  });

  // 水位守护开始：同样支持后台标签 / 弹窗内两种运行方式
  $("claimGuardStart").addEventListener("click", async () => {
    if (CLAIM_BG.isBgTab || !bgPrefOn()) { runGuardClaim(); return; }
    const form = readGuardForm();
    if (form.error) { guardSetMsg(form.error, "err"); return; }
    guardSetMsg("正在打开守护监控小窗…");
    try {
      const r = await bgRequest("sacp-claim-bg-start", form.cfg, 8000);
      if (!r || !r.ok) throw new Error((r && r.error) || "扩展返回失败");
      try { sessionStorage.setItem("sacp_bg_watching", "1"); } catch (e) {}
      CLAIM_BG.mode = "guard";
      CLAIM_BG.mirror = true;
      CLAIM_AUTO_RUNNING = true;
      syncClaimAuthUI();
      $("claimBtn").disabled = true;
      $("claimRefresh").disabled = true;
      setClaimControlsDisabled(true);
      guardSetMsg("后台水位守护已启动：可关闭本弹窗，余量低于阈值会自动补领，停止 / 异常时系统通知。", "ok");
      bgStopPolling();
      CLAIM_BG.pollTimer = setInterval(bgRefreshMirror, 2000);
    } catch (e) {
      CLAIM_AUTO_RUNNING = false;
      syncClaimAuthUI();
      guardSetMsg("后台守护需 2.5.0 及以上版扩展，请在 edge://extensions 重新加载扩展后再试；本次未启动。也可取消「后台挂机」在弹窗内运行。（" + (e && e.message ? e.message : e) + "）", "err");
    }
  });

  // 停止：弹窗镜像后台任务时通知扩展；本地 / 后台标签内直接置停止标志
  async function requestClaimStop() {
    if (!CLAIM_BG.isBgTab && CLAIM_BG.mirror) {
      try { await bgRequest("sacp-claim-bg-stop", {}, 4000); } catch (e) {}
      (CLAIM_BG.mode === "guard" ? guardSetMsg : claimAutoSetMsg)("已通知监控窗停止，等待当前请求结束…", "");
      return;
    }
    CLAIM_AUTO_STOP = true;
    claimAutoSetMsg("正在停止自动领取…", "");
    guardSetMsg("正在停止守护…", "");
  }
  $("claimAutoStop").addEventListener("click", requestClaimStop);
  $("claimGuardStop").addEventListener("click", requestClaimStop);
  let claimScopeChangeTimer = null;
  const onClaimFilterChange = () => {
    resetClaimConfirm();
    CLAIM_COUNTS = { driving: null, parking: null };
    CLAIM_SHOWN = { driving: null, parking: null };
    CLAIM_COUNT_AT = 0;
    CLAIM_COUNTS_LOADED = false;
    renderClaimCounts();
    $("claimPoolInfo").textContent = "";
    claimSetMsg("");
    // 切换范围/标签后静默刷新库存，不必手点“刷新”或等 30 秒轮询；防抖避免快速连点时请求被 busy 锁跳过。
    // 运行中单选框被禁用不会由用户触发；挂机回填的程序化 change 同样只发只读 total 查询。
    try {
      clearTimeout(claimScopeChangeTimer);
      claimScopeChangeTimer = setTimeout(() => {
        try { Promise.resolve(refreshClaimCounts(true)).catch(() => {}); } catch (e) {}
      }, 250);
    } catch (e) {}
  };
  $("claimScopeBox").addEventListener("change", onClaimFilterChange);
  $("claimOpTagBox").addEventListener("change", onClaimFilterChange);
  $("claimCount").addEventListener("input", () => {
    // 用户手动输入有效条数即切到「按条数领」；程序化回填不触发 input，不会冲掉 target 模式
    const v = parseInt($("claimCount").value, 10);
    let switched = false;
    if (Number.isFinite(v) && v > 0 && autoGoalValue() !== "amount") {
      const amountRadio = document.querySelector("input[name='claimAutoGoal'][value='amount']");
      if (amountRadio) { amountRadio.checked = true; switched = true; }
      syncAutoGoalUI();
    }
    syncClaimPresets();
    resetClaimConfirm();
    try { if (switched || autoGoalValue() === "amount") saveAutoGoalPref(); } catch (e) {}
  });
  const claimAutoCb = $("claimAuto");
  if (claimAutoCb) {
    try { if (localStorage.getItem(CLAIM_AUTO_KEY) === "0") claimAutoCb.checked = false; } catch (e) {}
    claimAutoCb.addEventListener("change", () => {
      try { localStorage.setItem(CLAIM_AUTO_KEY, claimAutoCb.checked ? "1" : "0"); } catch (e) {}
      syncClaimAuto();
    });
  }

  // ---------- 后台挂机：弹窗状态镜像 + 后台标签自启动 ----------
  function bgStopPolling() {
    if (CLAIM_BG.pollTimer) { clearInterval(CLAIM_BG.pollTimer); CLAIM_BG.pollTimer = null; }
  }
  function bgSetLocalRunning(running) {
    CLAIM_BG.mirror = running;
    CLAIM_AUTO_RUNNING = running;
    syncClaimAuthUI();
    const b = $("claimBtn"), r = $("claimRefresh");
    if (b) b.disabled = running;
    if (r) r.disabled = running;
    setClaimControlsDisabled(running);
  }
  // 弹窗轮询扩展里的后台任务状态：运行中则镜像进度，转终态后恢复控件并提示
  async function bgRefreshMirror() {
    if (CLAIM_BG.isBgTab) return;
    let res = null;
    try { res = await bgRequest("sacp-claim-bg-state", {}, 4000); } catch (e) { return; }
    const st = res && res.state ? res.state : null;
    if (!st || !st.status || st.status === "idle") return;
    const active = st.status === "running" || st.status === "starting";
    if (active) {
      try { sessionStorage.setItem("sacp_bg_watching", "1"); } catch (e) {}
      bgSetLocalRunning(true);
      // 重开弹窗后 pollTimer 已丢失，这里确保续上 2s 轮询（已在轮询则不重复建）
      if (!CLAIM_BG.pollTimer) CLAIM_BG.pollTimer = setInterval(bgRefreshMirror, 2000);
      const acc = Number(st.accumulated) || 0, tg = Number(st.target) || 0;
      const isGuard = st.mode === "guard";
      const setM = isGuard ? guardSetMsg : claimAutoSetMsg;
      if (isGuard) {
        const prefix = st.status === "starting" ? "[后台守护启动中] " : "[后台守护] ";
        setM(prefix + (st.msg || "运行中…") + `（累计补领 ${acc} 条）`, st.cls || "");
      } else {
        const prefix = st.status === "starting" ? "[后台挂机启动中] " : "[后台挂机] ";
        setM(prefix + (st.msg || "运行中…") + `（累计 ${acc}/${tg || "?"}）`, st.cls || "");
      }
      return;
    }
    let wasWatching = false;
    try { wasWatching = sessionStorage.getItem("sacp_bg_watching") === "1"; } catch (e) {}
    if (CLAIM_BG.mirror || wasWatching) {
      bgStopPolling();
      bgSetLocalRunning(false);
      try { sessionStorage.removeItem("sacp_bg_watching"); } catch (e) {}
      const isGuard = st.mode === "guard";
      const setM = isGuard ? guardSetMsg : claimAutoSetMsg;
      const map = isGuard ? {
        reached: ["ok", "水位守护已结束"],
        stale: ["err", "水位守护已停止（连续异常）"],
        stopped: ["", "水位守护已停止"],
        error: ["err", "水位守护异常停止"],
        interrupted: ["err", "守护被中断（监控窗被关闭或扩展重载）"]
      } : {
        reached: ["ok", "后台挂机已完成目标"],
        stale: ["err", "后台挂机已自动停止（连续无有效领取）"],
        stopped: ["", "后台挂机已停止"],
        error: ["err", "后台挂机异常停止"],
        interrupted: ["err", "后台挂机被中断（监控窗被关闭或扩展重载）"]
      };
      const hit = map[st.status] || ["", isGuard ? "水位守护已结束" : "后台挂机已结束"];
      setM(`${hit[1]}：${st.msg || ""}（累计 ${Number(st.accumulated) || 0} 条）`, hit[0]);
    } else {
      bgStopPolling();
    }
  }
  // 后台执行标签（?claimbg=1）：显示提示、向扩展领取配置并自动开跑
  async function bgBootTab() {
    // 小窗精简运行布局 + 累计条定时刷新
    document.body.classList.add("claim-run");
    renderClaimRunStat();
    setInterval(renderClaimRunStat, 800);
    const banner = $("claimBgBanner");
    if (banner) {
      banner.hidden = false;
      banner.textContent = "本窗口是挂机运行窗：领取在此继续，可点窗口「－」最小化；关闭本窗口即停止。可直接查看进度、点停止或复制本次名称。";
    }
    const bgCb0 = $("claimBgMode");
    if (bgCb0) { bgCb0.checked = true; bgCb0.disabled = true; }
    const guardBgCb0 = $("guardBgMode");
    if (guardBgCb0) { guardBgCb0.checked = true; guardBgCb0.disabled = true; }
    try { switchPanel("panelClaim"); } catch (e) {}
    let hello = null;
    try { hello = await bgRequest("sacp-claim-bg-hello", {}, 5000); } catch (e) {}
    const cfg = hello && hello.config;
    const isGuard = cfg && cfg.mode === "guard";
    const valid = isGuard ? (cfg.high && cfg.batch) : (cfg && cfg.count && cfg.target);
    if (!cfg || !valid) {
      claimAutoSetMsg("未找到有效的挂机任务配置（扩展可能已重载或任务已结束）；可在本页直接设置后开始。", "err");
      guardSetMsg("未找到有效的守护配置；可在本页直接设置后开启。", "err");
      if (isGuard) { try { switchPanel("panelMore"); showMoreView("guard"); } catch (e) {} }
      return;
    }
    try {
      if (cfg.scope) {
        const sc = normalizeClaimScope(cfg.scope); // 兼容旧挂机任务配置里的 045
        const rb = document.querySelector(`#claimScopeBox input[name="claimScope"][value="${sc}"]`);
        if (rb) { rb.checked = true; rb.dispatchEvent(new Event("change")); }
      }
      if (cfg.opTag != null && claimOpPicker) {
        claimOpPicker.setValues(cfg.opTag); // 兼容旧配置里的 "all"/单字符串
        if (normalizeOpScenes(cfg.opTag).length) {
          const ob = $("claimOpTagBox");
          if (ob) ob.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
      if (cfg.type) {
        const tb = document.querySelector(`#claimTypeBox .claim-type[data-type="${cfg.type}"]`);
        if (tb) tb.click();
      }
      if (cfg.high) {
        $("guardHigh").value = String(cfg.high);
        const at0 = $("claimAutoTarget");
        if (at0) at0.value = String(cfg.high);
      }
      if (cfg.cap != null) $("guardCap").value = String(cfg.cap);
      if (isGuard) {
        if (cfg.batch) $("guardBatch").value = String(cfg.batch);
        if (cfg.intervalSec) $("guardInterval").value = String(cfg.intervalSec);
        // 守护运行窗直达「更多功能 → 自动水位」二级视图
        try { switchPanel("panelMore"); showMoreView("guard"); } catch (e) {}
      } else if (cfg.count) {
        $("claimCount").value = String(cfg.count); syncClaimPresets();
      }
      // 自动领取口径：补到账号质检总量(target) / 按条数(amount)
      if (cfg.goal === "amount" || cfg.goal === "target") {
        const grb = document.querySelector(`input[name="claimAutoGoal"][value="${cfg.goal}"]`);
        if (grb) grb.checked = true;
        if (cfg.goal === "amount" && cfg.amount) {
          // v3.0.12：按条数总目标回填到与手动共用的 #claimCount（覆盖前面的每轮 count=200 显示值）
          const cc0 = $("claimCount");
          if (cc0) { cc0.value = String(cfg.amount); syncClaimPresets(); }
        }
        try { syncAutoGoalUI(); } catch (e) {}
      }
    } catch (e) {}
    // 等启动流程回填 / 自动获取 TOKEN（最多约 15s），避免抢跑误报无 TOKEN
    let bootTok = getToken();
    for (let i = 0; i < 25 && !bootTok; i++) { await sleep(600); bootTok = getToken(); }
    // 若标签打开后立刻被请求停止，启动后的首次心跳会拿到停止标志
    setTimeout(() => { if (isGuard) runGuardClaim(cfg); else runAutoClaim(); }, 300);
  }
  async function bgInit() {
    const bgCb = $("claimBgMode");
    const guardBgCb = $("guardBgMode");
    const syncBgChecks = (v) => {
      if (bgCb) bgCb.checked = v;
      if (guardBgCb) guardBgCb.checked = v;
    };
    if (!CLAIM_BG.isBgTab) {
      syncBgChecks(bgPrefOn());
      if (bgCb) bgCb.addEventListener("change", () => { bgSetPref(bgCb.checked); if (guardBgCb) guardBgCb.checked = bgCb.checked; });
      if (guardBgCb) guardBgCb.addEventListener("change", () => { bgSetPref(guardBgCb.checked); if (bgCb) bgCb.checked = guardBgCb.checked; });
    }
    // 水位守护参数记忆
    try {
      const CAP_MIG_KEY = "sacp_cap_unlimited_v304";
      const saved = JSON.parse(localStorage.getItem(GUARD_CFG_KEY) || "null");
      if (saved) {
        if (saved.high) $("guardHigh").value = String(saved.high);
        if (saved.batch) $("guardBatch").value = String(saved.batch);
        if (saved.intervalSec) $("guardInterval").value = String(saved.intervalSec);
        if (saved.cap != null) $("guardCap").value = String(saved.cap);
      }
      // 3.0.4：按需求一次性解除旧硬上限（旧默认 350/380 及已保存的正数 cap），0 = 不封顶。
      // 仅自动迁移一次；之后用户手动填写的正数会被正常保留。
      let capMigrated = false;
      try { capMigrated = localStorage.getItem(CAP_MIG_KEY) === "1"; } catch (e) {}
      if (!capMigrated) {
        $("guardCap").value = "0";
        const migratedCfg = Object.assign(
          { high: 300, batch: 200, intervalSec: 60 },
          saved || {},
          { cap: 0 }
        );
        localStorage.setItem(GUARD_CFG_KEY, JSON.stringify(migratedCfg));
        try { localStorage.setItem(CAP_MIG_KEY, "1"); } catch (e) {}
      }
      ["guardHigh", "guardBatch", "guardInterval", "guardCap"].forEach(id => {
        const el = $(id);
        if (el) el.addEventListener("change", () => {
          try {
            const capParsed = parseInt($("guardCap").value, 10);
            localStorage.setItem(GUARD_CFG_KEY, JSON.stringify({
              high: parseInt($("guardHigh").value, 10) || 300,
              batch: parseInt($("guardBatch").value, 10) || 200,
              intervalSec: parseInt($("guardInterval").value, 10) || 60,
              cap: Number.isFinite(capParsed) && capParsed > 0 ? capParsed : 0
            }));
          } catch (e) {}
        });
      });
    } catch (e) {}
    // 自动领取：目标输入与守护水位双向同步；口径（目标总量 / 本次条数）与条数本地记忆
    try {
      const autoTarget = $("claimAutoTarget");
      const guardHighEl = $("guardHigh");
      if (autoTarget && guardHighEl) {
        autoTarget.value = guardHighEl.value;
        autoTarget.addEventListener("input", () => { guardHighEl.value = autoTarget.value; });
        autoTarget.addEventListener("change", () => {
          guardHighEl.dispatchEvent(new Event("change"));
          saveAutoGoalPref();
        });
        guardHighEl.addEventListener("input", () => {
          if (document.activeElement !== autoTarget) autoTarget.value = guardHighEl.value;
        });
      }
      let goalPref = null;
      try { goalPref = JSON.parse(localStorage.getItem(AUTO_GOAL_KEY) || "null"); } catch (e) {}
      if (goalPref) {
        if (goalPref.goal === "amount" || goalPref.goal === "target") {
          const rb = document.querySelector(`input[name="claimAutoGoal"][value="${goalPref.goal}"]`);
          if (rb) rb.checked = true;
        }
        // v3.0.12：旧版独立“按本次条数”输入迁移到与手动共用的 #claimCount（仅条数模式覆盖，避免影响目标模式下的手动数量）
        if (goalPref.goal === "amount" && goalPref.amount) {
          const cc0 = $("claimCount");
          if (cc0) { cc0.value = String(goalPref.amount); syncClaimPresets(); }
        }
      }
      document.querySelectorAll("input[name='claimAutoGoal']").forEach(rb => {
        rb.addEventListener("change", () => { syncAutoGoalUI(); saveAutoGoalPref(); });
      });
      syncAutoGoalUI();
    } catch (e) {}
    if (CLAIM_BG.isBgTab) {
      await bgBootTab();
      return;
    }
    // 弹窗重开时静默恢复一次后台任务镜像：不 await、不阻塞首屏与 TOKEN 扫描，
    // 查询失败/旧壳/无任务都静默；运行中由 bgRefreshMirror 自动续上 2s 轮询。
    try { Promise.resolve(bgRefreshMirror()).catch(() => {}); } catch (e) {}
  }
  syncClaimAuthUI();
  syncClaimAuto();
  syncClaimPresets();

  // ---------- 云配置加载 ----------
  // 从 CONFIG_URL 拉 config.json（带时间戳防缓存），与内置默认合并；失败/没配就用内置默认
  async function loadConfig() {
    const baseUrl = CONFIG_URL || "./config.json";
    try {
      const url = baseUrl + (baseUrl.includes("?") ? "&" : "?") + "_t=" + Date.now();
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (!j || typeof j !== "object") throw new Error("不是合法 JSON 对象");
      const merged = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
      if (typeof j.api === "string" && j.api) merged.api = j.api;
      if (Number(j.pageSize) > 0) merged.pageSize = Number(j.pageSize);
      if (j.statusDesc && typeof j.statusDesc === "object") merged.statusDesc = { ...merged.statusDesc, ...j.statusDesc };
      if (Array.isArray(j.columns) && j.columns.some(c => c && COL_GETTERS[c.key])) merged.columns = j.columns;
      if (typeof j.defaultFmt === "string" && j.defaultFmt) merged.defaultFmt = j.defaultFmt;
      if (typeof j.fontName === "string" && j.fontName) merged.fontName = j.fontName;
      if (Array.isArray(j.smallFontCols)) merged.smallFontCols = j.smallFontCols;
      if (j.fontSizes && typeof j.fontSizes === "object") merged.fontSizes = Object.assign({}, DEFAULT_CONFIG.fontSizes, j.fontSizes);
      if (j.colAligns && typeof j.colAligns === "object") merged.colAligns = Object.assign({}, DEFAULT_CONFIG.colAligns, j.colAligns);
      if (typeof j.claimApi === "string" && j.claimApi) merged.claimApi = j.claimApi;
      if (j.claimListApis && typeof j.claimListApis === "object") merged.claimListApis = Object.assign({}, DEFAULT_CONFIG.claimListApis, j.claimListApis);
      if (Number(j.claimPageSize) > 0) merged.claimPageSize = Number(j.claimPageSize);
      if (Number(j.claimBatchSize) > 0) merged.claimBatchSize = Number(j.claimBatchSize);
      merged.channel = typeof j.channel === "string" ? j.channel : "";
      merged.betaGate = j.betaGate === true;
      merged.betaAllowEmployeeNos = Array.isArray(j.betaAllowEmployeeNos) ? j.betaAllowEmployeeNos.map(String) : [];
      merged.betaAllowNames = Array.isArray(j.betaAllowNames) ? j.betaAllowNames.map(String) : [];
      merged.masterOff = j.masterOff === true;
      merged.masterMsg = typeof j.masterMsg === "string" ? j.masterMsg : "";
      merged.latestVersion = typeof j.latestVersion === "string" ? j.latestVersion : "";
      merged.notice = typeof j.notice === "string" ? j.notice : "";
      if (Array.isArray(j.changelog)) {
        merged.changelog = j.changelog
          .filter(x => x && typeof x === "object")
          .map(x => ({ version: String(x.version || "").replace(/^v/i, ""), text: String(x.text || "") }))
          .filter(x => x.text);
      }
      CFG = merged;
      return "cloud";
    } catch (e) {
      CFG = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
      return "fail:" + (e && e.message ? e.message : e);
    }
  }

  function verCmp(a, b) {
    const pa = String(a || "").replace(/^v/i, "").split(".").map(n => parseInt(n, 10) || 0);
    const pb = String(b || "").replace(/^v/i, "").split(".").map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  // 把云配置应用到界面：默认导出格式、列勾选、顶部云配置提示 / 公告 / 新版本提示
  function applyConfigUI(src) {
    const fmt = String(CFG.defaultFmt || "xlsx").toLowerCase();
    let fmtVal = (fmt === "tsv" || fmt === "names") ? "txt" : fmt;
    const radio = document.querySelector(`input[name=fmt][value="${fmtVal}"]`);
    if (radio) radio.checked = true;
    if (fmt === "names" && $("txtNames")) $("txtNames").checked = true;
    renderCols();
    syncFmtSub();

    const curVer = VERSION;
    let msg = "";
    if (src === "off") msg = "云配置：未启用（用内置默认配置）";
    else if (src === "cloud") msg = "云配置：已加载 ✓";
    else msg = "云配置加载失败，已用内置默认（" + String(src).replace(/^fail:/, "") + "）";
    if (CFG.latestVersion && curVer && verCmp(CFG.latestVersion, curVer) > 0) {
      msg += ` ｜ 云端已更新到 v${String(CFG.latestVersion).replace(/^v/i, "")}（当前页面 v${curVer}）：关掉弹窗再打开即生效`;
    }
    const el = $("cloudNote");
    if (el) {
      el.textContent = msg;
      el.style.color = src === "cloud" ? "#86efac" : (src === "off" ? "rgba(219,234,254,.78)" : "#fcd34d");
    }
    // 公告弹窗在启动段按已读标记自动弹一次；右上角「更新日志」按钮可随时手动查看全文
  }

  // 全局熔断：总闸开启后禁用全部交互控件、挂停用提示，不发业务请求、不起自动流程
  function applyMasterKill() {
    const msg = CFG.masterMsg || "功能已停用，暂不可用";
    let bar = $("masterKillBar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "masterKillBar";
      bar.style.cssText = "margin:6px 0;padding:12px;border-radius:10px;background:#7f1d1d;color:#fecaca;font-size:13px;font-weight:600;text-align:center;line-height:1.5;";
      const tabs = document.querySelector(".tabs");
      if (tabs && tabs.parentNode) tabs.parentNode.insertBefore(bar, tabs);
      else document.body.insertBefore(bar, document.body.firstChild);
    }
    bar.textContent = msg;
    document.querySelectorAll("button, select, input, textarea").forEach(el => {
      el.disabled = true;
      el.style.pointerEvents = "none";
    });
    document.querySelectorAll("a").forEach(el => {
      el.style.pointerEvents = "none";
      el.removeAttribute("href");
    });
  }

  const ACK_KEY = "sacp_notice_ack";
  // 更新日志全文：有 changelog 就按版本倒序拼接（保留历史），否则退回单条 notice
  function changelogText() {
    const hist = Array.isArray(CFG.changelog) ? CFG.changelog : [];
    if (hist.length) return hist.map(x => `【v${x.version}】${x.text}`).join("\n\n");
    return CFG.notice || "";
  }
  function showNotice(force) {
    const m = $("noticeModal"), body = $("noticeModalBody");
    if (!m || !body) return;
    const latest = CFG.notice || (CFG.changelog && CFG.changelog[0] ? `【v${CFG.changelog[0].version}】${CFG.changelog[0].text}` : "");
    if (!latest) {
      if (!force) return;
      body.textContent = "暂无更新日志";
      m.hidden = false;
      return;
    }
    if (!force) {
      try { if (localStorage.getItem(ACK_KEY) === latest) return; } catch (e) {}
    }
    body.textContent = force ? changelogText() : latest;
    m.hidden = false;
  }
  function hideNotice() {
    const m = $("noticeModal");
    if (m) m.hidden = true;
  }
  $("noticeAck").addEventListener("click", () => {
    const latest = CFG.notice || (CFG.changelog && CFG.changelog[0] ? `【v${CFG.changelog[0].version}】${CFG.changelog[0].text}` : "");
    try { if (latest) localStorage.setItem(ACK_KEY, latest); } catch (e) {}
    hideNotice();
  });
  $("logBtn").addEventListener("click", () => showNotice(true));

  function switchPanel(panelId) {
    document.querySelectorAll(".tab").forEach(btn => btn.classList.toggle("active", btn.dataset.panel === panelId));
    ["panelQuality", "panelClaim", "panelMore"].forEach(id => {
      const el = $(id);
      if (el) el.hidden = id !== panelId;
    });
    try { localStorage.setItem("sacp_active_panel", panelId); } catch (e) {}
    if (panelId === "panelClaim" && !CLAIM_COUNTS_LOADED) refreshClaimCounts(true);
  }
  // 「更多功能」二级视图：menu=入口按钮，probe=无效数据筛选，guard=自动水位，release=按名称释放
  function showMoreView(name) {
    const menu = $("moreMenu"), probe = $("moreProbe"), guard = $("moreGuard"), release = $("moreRelease"), open = $("moreOpen");
    if (!menu) return;
    menu.hidden = name !== "menu";
    if (probe) probe.hidden = name !== "probe";
    if (guard) guard.hidden = name !== "guard";
    if (release) release.hidden = name !== "release";
    if (open) open.hidden = name !== "open";
  }
  document.querySelectorAll("[data-more]").forEach(btn => {
    btn.addEventListener("click", () => showMoreView(btn.dataset.more));
  });
  document.querySelectorAll("[data-more-back]").forEach(btn => {
    btn.addEventListener("click", () => showMoreView("menu"));
  });

  // ---------- 更多功能：按数据集名称释放（本人质检中 / 待复检；手动预检 + 二次确认，不接自动/守护） ----------
  const RELEASE_NAME_BATCH = 50;       // 名称较多时分组提交，保守控制单次 in 条件规模
  const RELEASE_NAME_CHECK_LIMIT = 100; // 超过该数量不逐个核对 0 命中，只做合并预检
  // 释放范围走本人 data-quality-checks 状态：质检中=1，待复检=4/5（与领取池复检口径一致；5 以服务端实际返回为准）。
  const RELEASE_SCOPES = {
    all: { statuses: [1, 4, 5], label: "质检中 + 待复检" },
    doing: { statuses: [1], label: "质检中" },
    recheck: { statuses: [4, 5], label: "待复检" }
  };
  let releasePendingNames = null;      // 预检通过、等待确认的名称快照；改动文本 / 范围即失效
  let releasePendingStatuses = null;   // 预检时快照的状态数组，最终释放沿用，避免预检后改范围
  let releasePendingOpTag = null;        // 预检时快照的运营标签，最终释放沿用，避免预检后改标签

  function releaseApiUrl() {
    return String(CFG.api || DEFAULT_CONFIG.api).replace(/\/page(?:\?.*)?$/, "/release-by-query");
  }
  function releaseScopeVal() {
    const r = document.querySelector('#moreRelease input[name="releaseScope"]:checked');
    const k = r ? r.value : "all";
    return RELEASE_SCOPES[k] ? k : "all";
  }
  function releaseScopeLabel(k) {
    return (RELEASE_SCOPES[k] || RELEASE_SCOPES.all).label;
  }
  function releaseOpTagVal() {
    return releaseOpPicker ? releaseOpPicker.getValues() : [];
  }
  // 质检分页与释放共用筛选 DTO；释放请求不带 pageNo/pageSize（与平台抓包一致）
  function releaseQueryDTO(names, statuses, opTag) {
    const dto = {};
    Object.keys(BASE_BODY).forEach(k => {
      if (k !== "pageNo" && k !== "pageSize") dto[k] = BASE_BODY[k];
    });
    dto.qualityStatusList = (statuses && statuses.length)
      ? statuses.slice()
      : RELEASE_SCOPES.all.statuses.slice();
    dto.datasetNameList = names;
    const releaseOpScenes = normalizeOpScenes(opTag);
    if (releaseOpScenes.length) dto.opScenes = releaseOpScenes;
    return dto;
  }
  // 一行一个完整名称，也兼容逗号 / 分号 / 顿号 / 空白分隔；去包裹引号、去重保序
  function parseReleaseNames(text) {
    const out = [], seen = new Set();
    String(text || "").split(/[\s,，;；、]+/).forEach(raw => {
      const s = raw.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "");
      if (s && !seen.has(s)) { seen.add(s); out.push(s); }
    });
    return out;
  }
  async function releaseMapLimit(items, limit, worker) {
    const ret = new Array(items.length);
    let cursor = 0;
    const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
      while (cursor < items.length) { const i = cursor++; ret[i] = await worker(items[i], i); }
    });
    await Promise.all(runners);
    return ret;
  }
  function releaseSetMsg(msg, kind) {
    const el = $("releaseMsg");
    if (!el) return;
    el.textContent = msg || "";
    el.style.color = kind === "err" ? "#b91c1c" : (kind === "ok" ? "#15803d" : "");
  }
  function releaseResetConfirm() {
    releasePendingNames = null;
    releasePendingStatuses = null;
    releasePendingOpTag = null;
    const row = $("releaseConfirmRow");
    const pv = $("releasePreview");
    if (row) row.hidden = true;
    if (pv) { pv.hidden = true; pv.innerHTML = ""; }
  }
  // 预检核心：按名称数组查合并命中数，可选逐个核对 0 命中名称，渲染预览并放行二次确认。返回命中总数。
  async function releaseRunCheck(names, opts) {
    opts = opts || {};
    const token = getToken();
    const resultBox = $("releaseResult");
    releaseResetConfirm();
    if (resultBox) { resultBox.hidden = true; resultBox.innerHTML = ""; }
    if (!token) { releaseSetMsg("请先粘贴或自动获取 TOKEN", "err"); return 0; }
    if (!names || !names.length) { releaseSetMsg(opts.emptyMsg || "请先提供至少一个完整数据集名称", "err"); return 0; }
    const scopeKey = opts.scope || releaseScopeVal();
    const scopeLabel = releaseScopeLabel(scopeKey);
    const statuses = (RELEASE_SCOPES[scopeKey] || RELEASE_SCOPES.all).statuses.slice();
    const opTag = opts.opTag || releaseOpTagVal();
    releaseSetMsg(`正在查询${scopeLabel}命中数量…`);
    try {
      const j = await sacpPost(token, CFG.api, Object.assign(releaseQueryDTO(names, statuses, opTag), { pageNo: 1, pageSize: 1 }));
      const total = Number((j.data || {}).total) || 0;
      let zero = [], failed = 0;
      if (!opts.skipZero && names.length <= RELEASE_NAME_CHECK_LIMIT) {
        const stats = await releaseMapLimit(names, 4, async (nm) => {
          try {
            const rj = await sacpPost(token, CFG.api, Object.assign(releaseQueryDTO([nm], statuses, opTag), { pageNo: 1, pageSize: 1 }));
            return { name: nm, total: Number((rj.data || {}).total) || 0 };
          } catch (e) { return { name: nm, error: true }; }
        });
        zero = stats.filter(s => !s.error && s.total === 0).map(s => s.name);
        failed = stats.filter(s => s.error).length;
      }
      const pv = $("releasePreview");
      if (pv) {
        const html = [];
        const lead = typeof opts.leadHtml === "function" ? opts.leadHtml(total, names) : "";
        html.push(`<div style="font-weight:600">${lead || (`名称 ${names.length} 个，${scopeLabel}命中 <span style="color:#b91c1c">${total}</span> 条。`)}</div>`);
        if (zero.length) {
          html.push(`<div style="color:#6b7280;margin-top:6px">以下 ${zero.length} 个名称当前没有${scopeLabel}任务（可能已释放 / 已完成 / 名称不完整）：</div>`);
          html.push(`<div style="max-height:120px;overflow:auto;margin-top:4px;padding:6px 8px;border:1px solid #eee;border-radius:8px;background:#fff;font:11px/1.6 ui-monospace,Menlo,Consolas,monospace;color:#6b7280;white-space:pre-wrap;word-break:break-all">${zero.map(esc).join("\n")}</div>`);
        }
        if (failed) html.push(`<div style="color:#b45309;margin-top:6px">${failed} 个名称单独核对失败，不影响按合并条件释放，以总命中数为准。</div>`);
        if (!opts.skipZero && names.length > RELEASE_NAME_CHECK_LIMIT) html.push(`<div style="color:#6b7280;margin-top:6px">名称超过 ${RELEASE_NAME_CHECK_LIMIT} 个，未逐个核对未命中项，合并命中总数以上方为准。</div>`);
        if (total <= 0) html.push(`<div style="color:#b91c1c;margin-top:6px">没有可释放的${scopeLabel}数据，确认按钮不会启用。</div>`);
        pv.innerHTML = html.join("");
        pv.hidden = false;
      }
      const row = $("releaseConfirmRow");
      const cb = $("releaseConfirmBtn");
      if (total > 0) {
        releasePendingNames = names;
        releasePendingStatuses = statuses;
        releasePendingOpTag = opTag;
        if (row) row.hidden = false;
        if (cb) { cb.disabled = false; cb.textContent = `确认释放 ${total} 条（${scopeLabel}）`; }
        releaseSetMsg(opts.confirmHint || `请核对名称、范围（${scopeLabel}）与命中数，确认后释放；释放不可撤销。`, "");
      } else {
        if (row) row.hidden = true;
        releaseSetMsg(`未查询到${scopeLabel}数据，无需释放。`, "err");
      }
      return total;
    } catch (e) {
      releaseSetMsg("查询失败：" + (e && e.message ? e.message : e), "err");
      return 0;
    }
  }
  async function releaseCheck() {
    const ta = $("releaseNames");
    const names = parseReleaseNames(ta ? ta.value : "");
    const btn = $("releaseCheckBtn");
    if (btn) { btn.disabled = true; btn.textContent = "查询中…"; }
    try {
      await releaseRunCheck(names, { emptyMsg: "请先粘贴至少一个完整数据集名称" });
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "查询命中数量"; }
    }
  }

  // ---- 按数量选取：拉本人质检中列表 → 过滤 / 抽样 → 复用名称预检与分组释放 ----
  function releaseTypeCode(v) {
    return v === "driving" ? "OCC_DRIVING_PRELABEL" : v === "parking" ? "OCC_PRELABEL" : null;
  }
  async function fetchReleasePool(token, typeCode, statuses, opTag) {
    const pageSize = 200, maxPages = 20; // 安全上限约 4000 条；更多时提示加筛选，避免无限翻页
    const qs = (statuses && statuses.length) ? statuses : RELEASE_SCOPES.all.statuses;
    let total = 0;
    const items = [], seen = new Set();
    for (let pageNo = 1; pageNo <= maxPages; pageNo++) {
      const d = await pullPage(token, pageNo, qs, typeCode, opTag);
      if (pageNo === 1) total = Number(d.total) || 0;
      const list = d.list || [];
      if (!list.length) break;
      list.forEach(x => {
        const k = x.id != null ? "i" + x.id : (x.datasetId != null ? "d" + x.datasetId : "n" + x.datasetName);
        if (k && !seen.has(k)) { seen.add(k); items.push(x); }
      });
      if (list.length < pageSize) break;
      if (total > 0 && items.length >= total) break;
    }
    return { items, total: total || items.length, truncated: items.length >= maxPages * pageSize };
  }
  // 纯选取：关键字过滤 + 随机 / 时间排序后取前 count；缺失时间排最后。
  function pickReleaseItems(items, count, strategy, keyword) {
    const arr = (items || []).slice();
    const kw = String(keyword || "").trim();
    if (kw) {
      for (let i = arr.length - 1; i >= 0; i--) {
        if (!String(arr[i].datasetName || "").includes(kw)) arr.splice(i, 1);
      }
    }
    if (strategy === "oldest") {
      arr.sort((a, b) => (Number(a.claimTime) || Infinity) - (Number(b.claimTime) || Infinity));
    } else if (strategy === "newest") {
      arr.sort((a, b) => (Number(b.claimTime) || -Infinity) - (Number(a.claimTime) || -Infinity));
    } else {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      }
    }
    const n = Math.max(0, Math.floor(Number(count) || 0));
    return { picked: arr.slice(0, n), matched: arr.length };
  }
  function releaseNamesOf(rows) {
    return [...new Set((rows || []).map(x => String(x.datasetName || "").trim()).filter(Boolean))];
  }
  async function releasePickAndCheck() {
    const token = getToken();
    const btn = $("releasePickBtn");
    const info = $("releaseCountInfo");
    const numEl = $("releaseCountNum");
    const count = parseInt(numEl ? numEl.value : "0", 10);
    const type = ($("releaseCountType") || {}).value || "all";
    const strategy = ($("releaseCountStrategy") || {}).value || "random";
    const keyword = ($("releaseCountKeyword") || {}).value || "";
    const scopeKey = releaseScopeVal();
    const scopeLabel = releaseScopeLabel(scopeKey);
    const statuses = (RELEASE_SCOPES[scopeKey] || RELEASE_SCOPES.all).statuses.slice();
    const opTag = releaseOpTagVal();
    releaseResetConfirm();
    const oldResult = $("releaseResult");
    if (oldResult) { oldResult.hidden = true; oldResult.innerHTML = ""; }
    if (!token) { releaseSetMsg("请先粘贴或自动获取 TOKEN", "err"); return; }
    if (!(count > 0)) { releaseSetMsg("释放数量必须是正整数", "err"); return; }
    if (btn) { btn.disabled = true; btn.textContent = "拉取中…"; }
    releaseSetMsg(`正在拉取当前${scopeLabel}列表…`);
    try {
      const { items, total, truncated } = await fetchReleasePool(token, releaseTypeCode(type), statuses, opTag);
      if (info) info.textContent = `服务端${scopeLabel}约 ${total} 条${truncated ? "（达到拉取上限，请加类型 / 关键字缩小范围）" : ""}。`;
      if (!items.length) { releaseSetMsg(`当前所选范围内没有${scopeLabel}数据。`, "err"); return; }
      const { picked, matched } = pickReleaseItems(items, count, strategy, keyword);
      if (!picked.length) {
        releaseSetMsg(keyword.trim() ? `没有名称包含“${keyword.trim()}”的${scopeLabel}数据。` : "没有可选取的数据。", "err");
        return;
      }
      const names = releaseNamesOf(picked);
      const stratText = strategy === "oldest" ? "最早领取" : strategy === "newest" ? "最晚领取" : "随机";
      const typeText = type === "driving" ? "仅行车 OCC" : type === "parking" ? "仅泊车 OCC" : "行车 + 泊车";
      await releaseRunCheck(names, {
        skipZero: true,
        scope: scopeKey,
        opTag,
        confirmHint: `请核对预选范围、释放范围（${scopeLabel}）与命中数；确认后这些名称下命中状态的任务会被释放，不可撤销。`,
        leadHtml: (hit) => `按数量选取（${typeText} · ${stratText} · ${scopeLabel}${keyword.trim() ? ` · 名称含“${esc(keyword.trim())}”` : ""}）：匹配 ${matched} 条，选中 ${picked.length} 条${picked.length < count ? `（不足 ${count}，按实际选取）` : ""}，去重名称 ${names.length} 个，服务端命中 <span style="color:#b91c1c">${hit}</span> 条。`
      });
    } catch (e) {
      releaseSetMsg("拉取 / 预选失败：" + (e && e.message ? e.message : e), "err");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "拉取并预选"; }
    }
  }
  async function releaseDo() {
    const token = getToken();
    const names = releasePendingNames;
    const statuses = releasePendingStatuses || RELEASE_SCOPES.all.statuses.slice();
    const opTag = releasePendingOpTag || [];
    const btn = $("releaseConfirmBtn");
    const row = $("releaseConfirmRow");
    const resultBox = $("releaseResult");
    if (!token) { releaseSetMsg("请先粘贴或自动获取 TOKEN", "err"); return; }
    if (!names || !names.length) { releaseSetMsg("请先查询命中再确认", "err"); return; }
    if (btn) { btn.disabled = true; btn.textContent = "释放中…"; }
    releaseSetMsg("正在释放，名称较多时分组提交，请勿关闭页面…");
    let released = 0;
    const groups = [];
    try {
      for (let i = 0; i < names.length; i += RELEASE_NAME_BATCH) {
        const group = names.slice(i, i + RELEASE_NAME_BATCH);
        const j = await sacpPost(token, releaseApiUrl(), releaseQueryDTO(group, statuses, opTag));
        const n = Number((j && j.data) || 0) || 0;
        released += n;
        groups.push({ from: i + 1, to: i + group.length, n });
        if (i + RELEASE_NAME_BATCH < names.length) await sleep(350);
      }
      releasePendingNames = null;
      if (row) row.hidden = true;
      if (resultBox) {
        resultBox.hidden = false;
        resultBox.innerHTML =
          `<div style="color:#15803d;font-weight:600">释放完成：服务端确认释放 ${released} 条。</div>` +
          (groups.length > 1
            ? `<div class="hint" style="margin-top:4px">分 ${groups.length} 组提交：${groups.map(g => `第 ${g.from}-${g.to} 个名称 ${g.n} 条`).join("；")}</div>`
            : "");
      }
      releaseSetMsg(`已释放 ${released} 条；可重新查询确认剩余数量。`, "ok");
      try { refreshClaimCounts(true); } catch (e) {}
    } catch (e) {
      // 写操作结果不确定：不自动重试，作废本次确认，要求重新查询核对，避免盲目重复提交。
      releasePendingNames = null;
      if (row) row.hidden = true;
      if (resultBox) {
        resultBox.hidden = false;
        resultBox.innerHTML =
          `<div style="color:#b91c1c;font-weight:600">释放中断：${esc(e && e.message ? e.message : String(e))}</div>` +
          `<div class="hint" style="margin-top:4px">中断前服务端可能已释放成功（本次累计确认 ${released} 条）。请重新查询剩余命中，核对台账后再决定是否继续，不要直接重复提交。</div>`;
      }
      releaseSetMsg("释放失败或结果不确定，请重新查询核对：" + (e && e.message ? e.message : e), "err");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "确认释放"; }
    }
  }
  const releaseCheckBtn = $("releaseCheckBtn");
  if (releaseCheckBtn) releaseCheckBtn.addEventListener("click", releaseCheck);
  const releaseClearBtn = $("releaseClearBtn");
  if (releaseClearBtn) releaseClearBtn.addEventListener("click", () => {
    const ta = $("releaseNames");
    if (ta) ta.value = "";
    releaseResetConfirm();
    const rb = $("releaseResult");
    if (rb) { rb.hidden = true; rb.innerHTML = ""; }
    releaseSetMsg("");
  });
  const releaseConfirmBtn = $("releaseConfirmBtn");
  if (releaseConfirmBtn) releaseConfirmBtn.addEventListener("click", releaseDo);
  const releaseCancelBtn = $("releaseCancelBtn");
  if (releaseCancelBtn) releaseCancelBtn.addEventListener("click", () => {
    releaseResetConfirm();
    releaseSetMsg("已取消，未释放任何数据。", "");
  });
  const releaseNamesTa = $("releaseNames");
  if (releaseNamesTa) releaseNamesTa.addEventListener("input", () => {
    if (releasePendingNames) {
      releaseResetConfirm();
      releaseSetMsg("名称已修改，请重新查询命中。", "");
    }
  });
  const releasePickBtn = $("releasePickBtn");
  if (releasePickBtn) releasePickBtn.addEventListener("click", releasePickAndCheck);
  document.querySelectorAll('input[name="releaseMode"]').forEach(radio => {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      const byCount = radio.value === "count";
      const paneText = $("releasePaneText"), paneCount = $("releasePaneCount");
      if (paneText) paneText.hidden = byCount;
      if (paneCount) paneCount.hidden = !byCount;
      releaseResetConfirm();
      const rb = $("releaseResult");
      if (rb) { rb.hidden = true; rb.innerHTML = ""; }
      releaseSetMsg("");
    });
  });
  // 释放状态范围一改，旧预检 / 确认立即作废，必须按新范围重新查命中，避免按旧状态误释放
  document.querySelectorAll('#moreRelease input[name="releaseScope"]').forEach(radio => {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      releaseResetConfirm();
      const rb = $("releaseResult");
      if (rb) { rb.hidden = true; rb.innerHTML = ""; }
      releaseSetMsg("释放范围已修改，请重新查询命中。", "");
    });
  });
  // 运营标签一改（多选确定 / 清空 / 删 chip 都会冒泡 change），旧预检 / 确认作废，必须重新查命中
  const releaseOpBox = $("releaseOpTagBox");
  if (releaseOpBox) releaseOpBox.addEventListener("change", () => {
    releaseResetConfirm();
    const rb = $("releaseResult");
    if (rb) { rb.hidden = true; rb.innerHTML = ""; }
    releaseSetMsg("运营标签已修改，请重新查询命中。", "");
  });
  // ---------- 更多功能：质检批开（批量打开质检页） ----------
  let OPEN_ROWS = [], OPEN_TAB_IDS = [], OPEN_STOP = false, OPEN_RUNNING = false;
  const OPEN_PAGE_SIZE = 200, OPEN_MAX_PAGES = 60;
  function openMsg(text, cls) { const el = $("openMsg"); if (!el) return; el.textContent = text || ""; el.className = "hint" + (cls ? " " + cls : ""); }
  function openBar(done, total) { const b = $("openBar"); if (b) b.style.width = total ? Math.round(done / total * 100) + "%" : "0"; }
  function openCheckedStatuses() {
    const vals = [];
    document.querySelectorAll('#openStBox input[name="openSt"]:checked').forEach(i => {
      if (i.value === "done") vals.push(2, 3, 6); else vals.push(Number(i.value));
    });
    return Array.from(new Set(vals)).sort((a, b) => a - b);
  }
  function openTypeCode() {
    const t = $("openType").value;
    if (t === "driving") return QUALITY_TYPE_CODE.driving;
    if (t === "parking") return QUALITY_TYPE_CODE.parking;
    return null;
  }
  function openTypeMatch(x) {
    const t = $("openType").value;
    if (t === "all") return true;
    return taskKindOf(x) === t;
  }
  // 完成日期筛选：留空不过滤；按完成时间 finishTime 匹配选中日；进行中无完成时间则放行（本地兜底，状态/类型走服务端）
  function openOnDay(x, day) {
    if (!day) return true;
    const t = x.finishTime;
    if (t == null || t === "") return true;
    return fmtDay(new Date(Number(t))) === day;
  }
  // 单条是否符合本地筛选（类型/日期/关键字）；状态、类型已随请求下推服务端
  function openMatchOne(x) {
    const kw = ($("openKw").value || "").trim().toLowerCase();
    const day = ($("openDate").value || "").trim();
    return openTypeMatch(x) && openOnDay(x, day) && (!kw || String(x.datasetName || "").toLowerCase().includes(kw));
  }
  async function openPullPage(token, statuses, pageNo) {
    const emp = tokenEmployeeNo(token);
    const body = Object.assign({}, BASE_BODY, {
      qualityUser: emp || null,
      qualityStatusList: statuses,
      taskTypeCode: openTypeCode(),
      pageNo, pageSize: OPEN_PAGE_SIZE
    });
    const j = await sacpPost(token, CFG.api || DEFAULT_CONFIG.api, body);
    return j.data || {};
  }
  async function openFetchCandidates(maxCount) {
    const token = getToken();
    if (!token) throw new Error("请先粘贴或自动获取 TOKEN");
    const statuses = openCheckedStatuses();
    if (!statuses.length) throw new Error("请至少勾选一个质检状态");
    openMsg("正在拉取本人任务列表…");
    const all = [], seen = new Set();
    let matched = 0, pages = 1;
    for (let p = 1; p <= OPEN_MAX_PAGES; p++) {
      const d = await openPullPage(token, statuses, p);
      if (p === 1) {
        const total = Number(d.total) || 0;
        pages = d.pages ? Number(d.pages) : Math.max(1, Math.ceil(total / OPEN_PAGE_SIZE));
        openMsg(`共 ${total} 条，正在拉取…`);
      }
      let pageMatched = 0;
      (d.list || []).forEach(x => {
        const k = x.id != null ? x.id : x.datasetId;
        if (k == null || seen.has(k)) return;
        seen.add(k); all.push(x);
        if (openMatchOne(x)) pageMatched++;
      });
      matched += pageMatched;
      // 凑够要打开的数量就停止翻页，不全量拉回；状态/类型已下推服务端
      if ((d.list || []).length < OPEN_PAGE_SIZE || p >= pages || (maxCount > 0 && matched >= maxCount)) break;
    }
    return all;
  }
  function openApplyFilters(all) {
    return all.filter(openMatchOne);
  }
  function openPick(list, n) {
    return list.slice(0, n);
  }
  function openRender() {
    const tb = $("openTbody"); if (!tb) return;
    tb.innerHTML = OPEN_ROWS.map((r, i) => `
      <tr data-i="${i}">
        <td><input type="checkbox" class="open-pick" checked></td>
        <td>${i + 1}</td>
        <td class="nm" title="${esc(r.datasetName)}">${esc(r.datasetName)}</td>
        <td>${esc(r.taskTypeName || "")}</td>
        <td>${esc(statusTextOf(r))}</td>
        <td class="open-res" style="color:#8a8f99">—</td>
      </tr>`).join("");
    tb.querySelectorAll("input.open-pick").forEach(cb => cb.addEventListener("change", openSyncSum));
    openSyncSum();
  }
  function openSyncSum() {
    const picked = document.querySelectorAll('#openTbody input.open-pick:checked').length;
    const sum = $("openSum");
    if (sum) sum.innerHTML = OPEN_ROWS.length
      ? `候选 <b>${OPEN_ROWS.length}</b> 条，已勾选 <b>${picked}</b> 条（只会打开勾选的）`
      : "还没有数据，先点「拉取预览」";
    const ob = $("openBtnOpen"); if (ob) ob.disabled = OPEN_RUNNING || picked === 0;
  }
  async function openDoOpen() {
    const token = getToken();
    if (!token) { openMsg("请先粘贴或自动获取 TOKEN", "err"); return; }
    const picked = [];
    document.querySelectorAll('#openTbody input.open-pick').forEach((cb, i) => { if (cb.checked) picked.push({ x: OPEN_ROWS[i], i }); });
    if (!picked.length) { openMsg("没有勾选任何数据", "err"); return; }
    const items = picked.map(o => o.x);
    OPEN_STOP = false; OPEN_RUNNING = true;
    const ob = $("openBtnOpen"), st = $("openBtnStop"), fch = $("openBtnFetch");
    if (ob) ob.disabled = true; if (st) st.disabled = false; if (fch) fch.disabled = true;
    try {
      const delay = Math.max(0, parseInt($("openDelay").value, 10) || 0);
      const newWindow = !!( $("openNewWindow") && $("openNewWindow").checked );
      const active = !!( $("openActive") && $("openActive").checked );
      let winId = null;
      for (let k = 0; k < items.length; k++) {
        if (OPEN_STOP) break;
        const x = items[k];
        const line = document.querySelector(`#openTbody tr[data-i="${picked[k].i}"] .open-res`);
        const url = linkOf(x);
        if (!url) { if (line) { line.textContent = "缺 datasetId"; line.style.color = "#d83931"; } continue; }
        const payload = { url, active };
        if (newWindow) {
          if (winId == null) payload.newWindow = true;
          if (winId != null) payload.windowId = winId;
        }
        const res = await extSend("open-tab", payload);
        if (res && res.ok) {
          if (res.windowId) winId = res.windowId;
          if (res.tabId) OPEN_TAB_IDS.push(res.tabId); if (line) { line.textContent = "已打开"; line.style.color = "#15803d"; }
        }
        else { if (line) { line.textContent = "失败"; line.style.color = "#d83931"; } }
        openBar(k + 1, items.length);
        openMsg(`已打开 ${k + 1} / ${items.length}` + (delay ? `，间隔 ${delay}ms` : ""));
        if (k < items.length - 1) await sleep(delay);
      }
      openMsg(`完成：打开 ${OPEN_TAB_IDS.length} 个标签页` + (OPEN_STOP ? "（已手动停止）" : ""), "ok");
    } catch (e) { openMsg("出错：" + (e && e.message ? e.message : e), "err"); }
    finally {
      OPEN_RUNNING = false; OPEN_STOP = false;
      if (ob) ob.disabled = false; if (st) st.disabled = true; if (fch) fch.disabled = false;
      openSyncSum();
    }
  }
  (function bindOpenPanel() {
    const fch = $("openBtnFetch");
    if (fch) fch.addEventListener("click", async () => {
      fch.disabled = true;
      try {
        const n = Math.max(1, parseInt($("openCount").value, 10) || 1);
        const all = await openFetchCandidates(n);
        const filtered = openApplyFilters(all);
        OPEN_ROWS = openPick(filtered, n);
        openRender();
        openMsg(`拉到 ${all.length} 条，符合筛选 ${filtered.length} 条，按设置取前 ${OPEN_ROWS.length} 条（可自行勾选）`, "ok");
        const ca = $("openCheckAll"); if (ca) ca.checked = true;
      } catch (e) { openMsg(e.message || String(e), "err"); }
      finally { fch.disabled = false; }
    });
    const ob = $("openBtnOpen"); if (ob) ob.addEventListener("click", openDoOpen);
    const st = $("openBtnStop"); if (st) st.addEventListener("click", () => { OPEN_STOP = true; openMsg("正在停止…"); });
    const cp = $("openBtnCopy"); if (cp) cp.addEventListener("click", async () => {
      const links = OPEN_ROWS.map(linkOf).filter(Boolean);
      if (!links.length) { openMsg("没有可复制的链接", "err"); return; }
      try { await copyText(links.join("\r\n")); openMsg(`已复制 ${links.length} 条链接，一行一个`, "ok"); }
      catch (e) { openMsg("复制失败：" + (e && e.message ? e.message : e), "err"); }
    });
    const cl = $("openBtnClose"); if (cl) cl.addEventListener("click", async () => {
      cl.disabled = true;
      try {
        const res = await extSend("close-tabs", { mode: "all" });
        if (res && res.ok) {
          OPEN_TAB_IDS = [];
          openMsg(res.closed ? `已关闭 ${res.closed} 个质检标签页（保留平台主页）` : "当前没有可关闭的质检标签", res.closed ? "ok" : "err");
        } else openMsg("关闭失败：" + ((res && res.error) || "未知"), "err");
      } finally { cl.disabled = false; }
    });
    const stBox = $("openStBox");
    if (stBox) stBox.addEventListener("change", (e) => {
      const t = e.target;
      if (t && t.name === "openSt" && t.checked) {
        Array.from(stBox.querySelectorAll('input[name="openSt"]')).forEach(i => {
          if (i === t) return;
          // 已完成与其余状态互斥；待质检(0)与质检中(1)互斥
          if (t.value === "done" || i.value === "done") { i.checked = false; return; }
          if ((t.value === "0" && i.value === "1") || (t.value === "1" && i.value === "0")) i.checked = false;
        });
      }
    });
    const ca = $("openCheckAll"); if (ca) ca.addEventListener("change", () => {
      const on = ca.checked;
      document.querySelectorAll('#openTbody input.open-pick').forEach(cb => cb.checked = on);
      openSyncSum();
    });
  })();
  // 数量 / 范围 / 方式 / 关键字一改，旧预选确认立即作废，避免按旧条件误释放
  const releaseCountPane = $("releasePaneCount");
  if (releaseCountPane) {
    ["input", "change"].forEach(ev => releaseCountPane.addEventListener(ev, (e) => {
      if (e.target && e.target.id === "releasePickBtn") return;
      if (releasePendingNames) {
        releaseResetConfirm();
        releaseSetMsg("选取条件已修改，请重新拉取并预选。", "");
      }
    }));
  }
  document.querySelectorAll(".tab").forEach(btn => {
    btn.addEventListener("click", () => {
      switchPanel(btn.dataset.panel);
      if (btn.dataset.panel === "panelMore") showMoreView("menu");
    });
  });
  try {
    const savedPanel = localStorage.getItem("sacp_active_panel");
    if (savedPanel === "panelClaim") switchPanel(savedPanel);
  } catch (e) {}

  // ---------- 启动：加载配置 → 回填 TOKEN、默认今天、列勾选 ----------
  (async () => {
    const cfgSrc = await loadConfig();
    applyConfigUI(cfgSrc);
    // 全局熔断总闸：开启后直接停用全部功能，只留提示，不起自动流程、不发业务请求
    if (CFG.masterOff) {
      applyMasterKill();
      return;
    }
    // 先行版门禁：开启后先遮罩校验账号，token 由下方自动获取流程填充，门禁自行轮询等待
    if (CFG.betaGate) {
      BETA.enabled = true;
      BETA.allowEmp = CFG.betaAllowEmployeeNos || [];
      BETA.allowName = CFG.betaAllowNames || [];
      betaGateStart();
    }
    // 新公告自动弹一次：与本地已读标记一致则不重复弹；后台挂机标签不弹窗遮挡；门禁未决时不弹
    if (!CLAIM_BG.isBgTab && !CFG.betaGate) showNotice(false);
    const td = fmtDay(new Date());
    $("pullDate").value = td;
    $("ledgerDate").value = td;
    $("openDate").value = td;
    // 挂机勾选 / 状态镜像 / 后台标签引导先就绪，不被 TOKEN 获取阻塞
    bgInit().catch(() => {});
    let savedTok = "";
    try { const r = await extSend("sacp-saved-token"); savedTok = (r && r.token) || ""; } catch (e) {}
    $("token").value = savedTok || DEFAULT_TOKEN;
    renderAcct();
    // 启动静默自动获取/更新 TOKEN；库存仍延后到切到「数据领取」面板再查
    await autoGetToken(false);
  })();
})();