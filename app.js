/* SACP 质检取数 · 云端页面 app.js（v2.3.0）
 * 部署在 GitHub Pages（仓库 sacp-qushu 根目录），浏览器打开即用；
 * 通过扩展桥（window.postMessage ↔ bridge.js ↔ background.js）调 SACP 接口和自动取 TOKEN。
 * 改这个文件 push 到 GitHub 后，所有人刷新页面即生效，扩展不用重新加载。
 * 流程：① 选日期+拉取内容 → ② 状态细化 → ③ 选格式/列 → 确定下载
 */
(() => {
  const VERSION = "2.3.4";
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
      { key: "taskTypeName", title: "任务类型", width: 26 },
      { key: "version", title: "版本", width: 8 },
      { key: "link", title: "任务链接", width: 72 },
      { key: "qualityUserName", title: "质检员", width: 12 },
      { key: "qualityStatusDesc", title: "质检状态", width: 14 }
    ],
    defaultFmt: "xlsx",      // 打开弹窗默认选中的导出格式
    fontName: "Arial",       // 导出 xlsx 字体（腾讯文档默认字体）
    smallFontCols: ["taskTypeName", "version"], // 这些列导出统一用 9 号字
    latestVersion: "",       // 云端最新版本号；比本地大时弹窗提示「发现新版本」
    notice: ""               // 公告文案，弹窗顶部显示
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
  let STATUSES = [];       // SCOPED 中出现过的状态码
  let PICK = null;         // 可选数据下载：null = 全选；Set = 勾选的记录 key
  let cur = null;          // 当前导出 { list, tag, desc }

  const pad = n => String(n).padStart(2, "0");
  const fmtDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmtTime = t => (t ? new Date(t).toLocaleString() : "");
  const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  const dayEnd = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
  const count = (arr, f) => arr.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m; }, {});
  const statusKey = x => `[${x.qualityStatus}] ${statusTextOf(x)}`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
  const linkOf = x => x.datasetId
    ? `https://sacp.seres.cn/vector/?dataId=${x.datasetId}&sourceType=Train&mode=View&specVersionCode=${/DRIVING/i.test(x.taskTypeCode || "") ? "OCC_DRIVING_PRELABEL_TRAIN_1.0.0" : "OCC_PRELABEL_TRAIN_1.0.0"}`
    : "";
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

  // 从 TOKEN（JWT）里解出本人姓名：导出 Excel 的质检员列一律填这个，保证和密钥的人一致
  function tokenOwner(token) {
    try {
      const part = String(token || "").split(".")[1] || "";
      if (!part) return "";
      const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64 + "=".repeat((4 - b64.length % 4) % 4));
      const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
      const obj = JSON.parse(new TextDecoder().decode(bytes));
      return obj.displayName || obj.username || "";
    } catch (e) { return ""; }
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

  function getToken() {
    let t = ($("token").value || "").trim();
    if (/^Bearer\s+/i.test(t)) t = t.replace(/^Bearer\s+/i, "").trim();
    return t;
  }

  function setMsg(text, cls) {
    const el = $("msg");
    el.textContent = text || "";
    el.className = cls || "";
  }

  async function pullPage(token, p, statusList) {
    const res = await extSend("sacp-api", {
      url: CFG.api || DEFAULT_CONFIG.api,
      token,
      body: { ...BASE_BODY, pageSize: CFG.pageSize || DEFAULT_CONFIG.pageSize, qualityStatusList: statusList, pageNo: p }
    });
    if (res.status === 401) throw new Error("401 TOKEN 过期，请点「自动获取 TOKEN」或重新粘贴 TOKEN");
    if (res.status === 403) throw new Error("403 无权限（TOKEN 与当前账号不符或已失效）");
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = res.json || {};
    // 该接口成功时 code 为 0（兼容 200 / 无 code）
    if (j && j.code != null && Number(j.code) !== 0 && Number(j.code) !== 200) {
      throw new Error("接口返回异常: " + (j.msg || j.code));
    }
    return j.data || {};
  }

  // 拉取分页。接口列表是 updateTime 倒序（实测 6321/6321 有序），
// 传了 stopBefore（某天 00:00 的毫秒时间戳）时，翻到某页最后一条 updateTime < stopBefore 就早停：
// 后面的记录 updateTime 更早，finishTime 不可能落在目标日期，不用再翻。
// 返回 { list, pagesFetched, total, earlyStopped }
  async function pullAll(token, statusList, stopBefore) {
    const d0 = await pullPage(token, 1, statusList);
    const total = d0.total != null ? d0.total : null;
    const pages = d0.pages ? Number(d0.pages) : (total != null ? Math.ceil(total / (CFG.pageSize || DEFAULT_CONFIG.pageSize)) : 1);
    const all = (d0.list || []).slice();
    let pagesFetched = 1;
    let earlyStopped = false;
    const lastUpd = (lst) => lst.length ? Number(lst[lst.length - 1].updateTime) : NaN;
    if (stopBefore != null && all.length && lastUpd(all) < stopBefore) {
      earlyStopped = pages > 1;
    } else {
      for (let p = 2; p <= pages; p++) {
        $("pullMsg").textContent = `拉取中… 第 ${p}/${pages} 页（已 ${all.length} 条）`;
        const lst = (await pullPage(token, p, statusList)).list || [];
        if (!lst.length) break;
        all.push(...lst);
        pagesFetched = p;
        if (stopBefore != null && lastUpd(lst) < stopBefore) { earlyStopped = p < pages; break; }
      }
    }
    if (!earlyStopped && total != null && all.length < total) {
      setMsg(`⚠️ 只拉到 ${all.length} / ${total} 条，分页可能没取全`, "err");
    }
    return { list: all, pagesFetched, total, earlyStopped };
  }

  function statusTable(map) {
    const rows = Object.entries(map).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v} 条</td></tr>`).join("");
    return `<table class="st"><tr><th>质检状态</th><th>条数</th></tr>${rows}</table>`;
  }

  const TABULAR = ["xlsx", "csv", "tsv", "md"];
  const EXT = { xlsx: "xlsx", csv: "csv", json: "json", names: "names.txt", tsv: "tsv", md: "md" };
  // CSV / TSV / Markdown 单元格转义
  const csvCell = v => { const s = String(v == null ? "" : v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const tsvCell = v => String(v == null ? "" : v).replace(/[\t\r\n]+/g, " ");
  const mdCell = v => String(v == null ? "" : v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

  function currentFmt() {
    const r = document.querySelector("input[name=fmt]:checked");
    return r ? r.value : "xlsx";
  }

  function checkedStatuses() {
    return Array.from(document.querySelectorAll('#statusFilter input[name="st"]:checked')).map(i => Number(i.value));
  }

  function selectedCols() {
    const set = new Set(Array.from(document.querySelectorAll('#cols input[name="col"]:checked')).map(i => i.value));
    return ledgerCols().filter(c => set.has(c.key));
  }

  // ② 状态勾选后的数据 → 再按数量上限截取（接口按 updateTime 倒序，取前 N 条）
  function statusFilteredList() {
    const st = checkedStatuses();
    return (SCOPED || []).filter(x => st.includes(Number(x.qualityStatus)));
  }
  function limitCount() {
    const el = $("limitNum");
    const v = el ? parseInt(el.value, 10) : NaN;
    return (v > 0) ? v : 0;
  }
  function limitedList() {
    const base = statusFilteredList();
    const n = limitCount();
    return n && base.length > n ? base.slice(0, n) : base;
  }
  const recordKey = x => String(x.id != null ? x.id : x.datasetId);
  function readPickedFromDom() {
    const set = new Set();
    document.querySelectorAll('#dataPick input[name="pick"]:checked').forEach(i => set.add(String(i.value)));
    return set;
  }
  // 渲染「可选数据下载」勾选列表（默认全选）
  function renderPickList() {
    const box = $("pickBox");
    const el = $("dataPick");
    if (!el || !box) return;
    const list = limitedList();
    if (!list.length) {
      box.hidden = true;
      el.innerHTML = "";
      return;
    }
    box.hidden = false;
    el.innerHTML = list.map((x, i) => {
      const k = recordKey(x);
      const t = x.finishTime ? fmtTime(x.finishTime) : "";
      return `<label style="display:flex;gap:6px;align-items:flex-start;margin:2px 0;font-size:12px;color:#1f2329;cursor:pointer"><input type="checkbox" name="pick" value="${esc(k)}" checked><span>${i + 1}. ${esc(x.datasetName || "")} <span style="color:#8a8f99">[${esc(statusTextOf(x))}]${t ? " " + esc(t) : ""}</span></span></label>`;
    }).join("");
    const pm = $("pickMsg");
    if (pm) pm.textContent = `已选 ${list.length} / ${list.length} 条`;
  }

  // ---------- 预览 + 当前导出对象 ----------
  function renderPreview() {
    cur = null;
    if (!SCOPED) return;
    const base = statusFilteredList();
    const n = limitCount();
    const limited = n && base.length > n ? base.slice(0, n) : base;
    const list = PICK ? limited.filter(x => PICK.has(recordKey(x))) : limited.slice();
    const fmt = currentFmt();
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
    if (n && base.length > n) { tag += "_n" + n; desc += ` · 前${n}条`; }
    if (!full) { tag += "_s" + [...st].sort().join(""); desc += ` · 仅 ${[...st].sort().map(s => CFG.statusDesc[s] || s).join("/")}`; }

    const sub = count(list, statusKey);
    const lines = [`<b>【${esc(desc)}】共 ${list.length} 条</b>`];
    Object.entries(sub).forEach(([k, v]) => lines.push(`  ${esc(k)}：${v} 条`));
    if (n && base.length > n) lines.push(`数量上限：前 ${n} 条（筛选后共 ${base.length} 条）`);
    if (PICK && list.length !== limited.length) lines.push(`可选数据：已勾选 ${list.length} / ${limited.length} 条`);

    if (!base.length) {
      lines.push("没有数据可导出");
      $("preview").innerHTML = lines.join("\n");
      $("dl").disabled = true; $("dlMsg").textContent = "";
      return;
    }
    if (!list.length) {
      lines.push("⚠️ 没有勾选任何数据，请在「可选数据下载」里勾选要导出的记录");
      $("preview").innerHTML = lines.join("\n");
      $("dl").disabled = true; $("dlMsg").textContent = "";
      return;
    }
    if (TABULAR.includes(fmt)) {
      const cols = selectedCols();
      if (!cols.length) {
        lines.push("⚠️ 至少勾选一列");
        $("preview").innerHTML = lines.join("\n");
        $("dl").disabled = true; $("dlMsg").textContent = "";
        return;
      }
      const ld = $("ledgerDate").value;
      const ow = tokenOwner(getToken());
      lines.push(`文件名：sacp_${esc(tag)}.${EXT[fmt]}`);
      lines.push(`列：${cols.map(c => c.title).join("、")}`);
      if (cols.some(c => c.key === "date")) lines.push(`A 列日期：${ld ? ld.replace(/-/g, "/") : "（留空）"}`);
      if (cols.some(c => c.key === "qualityUserName")) lines.push(`质检员列：${ow ? ow + "（按 TOKEN 本人）" : "按记录"}`);
      if (cols.some(c => c.key === "qualityStatusDesc")) lines.push(`质检状态列：完成类按台账文案（质检通过 / 质检不通过 / 通过含告警），质检中、待复检留空`);
      if (cols.some(c => c.key === "link")) lines.push(`链接列：完整 URL 文本（xlsx 在本地 Excel 可点；腾讯文档不支持粘贴超链接/公式，贴过去就是纯文本网址）`);
    } else if (fmt === "names") {
      lines.push(`文件名：sacp_${esc(tag)}.${EXT.names}`);
      lines.push(`内容：数据集名称，一行一个（B 列数据）`);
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
        if (userClicked) $("tokMsg").textContent = "没找到 TOKEN：请先在浏览器打开并登录 sacp.seres.cn，或手动粘贴";
        return false;
      }
      $("token").value = r.token;
      const nm = tokenOwner(r.token);
      $("tokMsg").textContent = `已自动${userClicked ? "获取" : "更新"} TOKEN（${nm || "已识别"}，来自${r.source || "页面"}）✓`;
      renderPreview();
      return true;
    } catch (e) {
      if (userClicked) $("tokMsg").textContent = "自动获取失败：" + String((e && e.message) || e);
      return false;
    }
  }

  // ---------- 事件 ----------
  $("autoTok").addEventListener("click", async () => {
    $("autoTok").disabled = true;
    try { await autoGetToken(true); } finally { $("autoTok").disabled = false; }
  });

  $("save").addEventListener("click", () => {
    const t = getToken();
    if (!t) { $("tokMsg").textContent = "TOKEN 为空"; return; }
    $("token").value = t;
    extSend("sacp-save-token", { token: t }).then(() => { $("tokMsg").textContent = "已保存 ✓"; }).catch(e => { $("tokMsg").textContent = "保存失败：" + e.message; });
    renderPreview();
  });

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
    extSend("sacp-save-token", { token }).catch(() => {});
    $("pull").disabled = true;
    $("pulled").hidden = true;
    $("pullMsg").textContent = "拉取中…";
    setMsg("");
    try {
      const dd = modes.includes("done") ? parseDay(pdate) : null;
      // 只有「只勾了完成」才用日期做早停；混选质检中/待复检（不限日期）必须全量翻完，否则会漏掉更早的记录
      const earlyStop = modes.length === 1 && modes[0] === "done";
      const res = await pullAll(token, statusList, earlyStop && dd ? dayStart(dd) : null);
      const all = res.list;
      const scoped = [];
      const seen = new Set();
      const add = (arr) => { for (const x of arr) { const k = x.id != null ? x.id : x.datasetId; if (!seen.has(k)) { seen.add(k); scoped.push(x); } } };
      const notes = [];
      if (modes.includes("all")) {
        const arr = all.filter(x => withinTime(x.finishTime != null ? x.finishTime : x.claimTime, fromMin, toMin));
        add(arr);
        notes.push(`全部状态${rangeText}：${arr.length} 条`);
      } else {
        if (modes.includes("done")) {
          const arr = all.filter(x => [2, 3, 6].includes(Number(x.qualityStatus)) && x.finishTime != null && x.finishTime >= dayStart(dd) && x.finishTime <= dayEnd(dd) && withinTime(x.finishTime, fromMin, toMin));
          add(arr);
          notes.push(`完成 ${pdate}${rangeText}（finishTime 在这天）：${arr.length} 条`);
        }
        if (modes.includes("zj")) {
          const arr = all.filter(x => Number(x.qualityStatus) === 1 && withinTime(x.claimTime, fromMin, toMin));
          add(arr);
          notes.push(`质检中（全部，按领取时间）${rangeText}：${arr.length} 条`);
        }
        if (modes.includes("fj")) {
          const arr = all.filter(x => Number(x.qualityStatus) === 4 && withinTime(x.claimTime, fromMin, toMin));
          add(arr);
          notes.push(`待复检（全部，按领取时间）${rangeText}：${arr.length} 条`);
        }
      }
      const head = `服务端状态=${statusList ? JSON.stringify(statusList) : "全部"}，updateTime 倒序翻 ${res.pagesFetched} 页${res.earlyStopped ? "后早停" : ""}，共取回 ${all.length} 条`;
      const summaryNote = `${notes.join(" ｜ ")}　（${head}）`;
      MODES = modes;
      PULL_DATE = pdate;
      TIME_FROM = hasRange ? (tFrom || "00:00") : "";
      TIME_TO = hasRange ? (tTo || "23:59") : "";
      SCOPED = scoped;
      STATUSES = Array.from(new Set(scoped.map(x => Number(x.qualityStatus)))).sort((a, b) => a - b);
      const sm = count(scoped, statusKey);
      $("summary").innerHTML = `<div><b>${esc(summaryNote)}</b></div>` + (scoped.length ? statusTable(sm) : "");
      $("pullMsg").textContent = `完成（${scoped.length} 条）`;
      $("pulled").hidden = false;
      if ($("limitNum")) $("limitNum").value = "";
      PICK = null;
      renderStatusFilter();
      renderPickList();
      renderPreview();
    } catch (e) {
      setMsg("运行失败：" + (e && e.message ? e.message : e), "err");
      $("pullMsg").textContent = "";
    } finally {
      $("pull").disabled = false;
    }
  });

  // ② 状态细化 / 数量上限变化 → 重置「可选数据下载」并刷新
  $("statusFilter").addEventListener("change", () => { PICK = null; renderPickList(); renderPreview(); });
  if ($("limitNum")) $("limitNum").addEventListener("input", () => { PICK = null; renderPickList(); renderPreview(); });
  if ($("dataPick")) $("dataPick").addEventListener("change", () => {
    PICK = readPickedFromDom();
    const pm = $("pickMsg");
    if (pm) { const lim = limitedList(); pm.textContent = `已选 ${PICK.size} / ${lim.length} 条`; }
    renderPreview();
  });
  if ($("pickAll")) $("pickAll").addEventListener("click", () => {
    document.querySelectorAll('#dataPick input[name="pick"]').forEach(i => i.checked = true);
    PICK = null;
    const pm = $("pickMsg"); if (pm) { const lim = limitedList(); pm.textContent = `已选 ${lim.length} / ${lim.length} 条`; }
    renderPreview();
  });
  if ($("pickNone")) $("pickNone").addEventListener("click", () => {
    document.querySelectorAll('#dataPick input[name="pick"]').forEach(i => i.checked = false);
    PICK = new Set();
    const pm = $("pickMsg"); if (pm) pm.textContent = "已选 0 / " + limitedList().length + " 条";
    renderPreview();
  });
  $("cols").addEventListener("change", renderPreview);
  $("ledgerDate").addEventListener("change", renderPreview);
  $("fmtOpts").addEventListener("change", () => {
    $("colBox").style.display = TABULAR.includes(currentFmt()) ? "block" : "none";
    renderPreview();
  });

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
    const fmt = currentFmt();
    const base = `sacp_${cur.tag}`;

    // TXT · 数据集名称清单
    if (fmt === "names") {
      const txt = cur.list.map(x => x.datasetName || "").filter(Boolean).join("\r\n");
      const filename = `${base}.names.txt`;
      downloadBlob(new Blob(["\ufeff" + txt], { type: "text/plain;charset=utf-8" }), filename, `已下载 ${filename}（${txt ? txt.split("\r\n").length : 0} 行）✓`);
      return;
    }
    // JSON（全部字段）
    if (fmt === "json") {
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

    // 表格类：Excel / CSV / TSV / Markdown
    const t = buildTable();
    if (!t) return;
    if (fmt === "xlsx") {
      // E 列：Excel 里是真超链接（可点），显示文本为完整 URL；
      // 粘贴到腾讯文档后腾讯文档只保留文本（它不支持 HYPERLINK 公式也不接收超链接属性），会显示成纯文本 URL
      const links = {};
      if (t.linkColIdx >= 0) {
        cur.list.forEach((x, i) => {
          const url = t.rows[i][t.linkColIdx];
          if (url) links[SacpXlsx.colName(t.linkColIdx + 1) + (i + 2)] = url;
        });
      }
      const smallKeys = CFG.smallFontCols || DEFAULT_CONFIG.smallFontCols;
      const smallCols = t.cols.map((c, i) => smallKeys.includes(c.key) ? i : -1).filter(i => i >= 0);
      const u8 = SacpXlsx.build({ sheetName: "质检数据", headers: t.headers, rows: t.rows, hyperlinks: links, colWidths: t.cols.map(c => c.width), fontName: CFG.fontName || DEFAULT_CONFIG.fontName, smallCols });
      const filename = `${base}.xlsx`;
      downloadBlob(new Blob([u8], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename, `已下载 ${filename}（${t.rows.length} 行）✓`);
      return;
    }
    if (fmt === "csv") {
      const lines = [t.headers.map(csvCell).join(",")].concat(t.rows.map(r => r.map(csvCell).join(",")));
      const filename = `${base}.csv`;
      downloadBlob(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), filename, `已下载 ${filename}（${t.rows.length} 行）✓`);
      return;
    }
    if (fmt === "tsv") {
      const lines = [t.headers.map(tsvCell).join("\t")].concat(t.rows.map(r => r.map(tsvCell).join("\t")));
      const filename = `${base}.tsv`;
      downloadBlob(new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/tab-separated-values;charset=utf-8" }), filename, `已下载 ${filename}（${t.rows.length} 行）✓`);
      return;
    }
    if (fmt === "md") {
      const md = [`| ${t.headers.map(mdCell).join(" | ")} |`, `|${t.headers.map(() => " --- ").join("|")}|`]
        .concat(t.rows.map(r => `| ${r.map(mdCell).join(" | ")} |`)).join("\n");
      const filename = `${base}.md`;
      downloadBlob(new Blob([md + "\n"], { type: "text/markdown;charset=utf-8" }), filename, `已下载 ${filename}（${t.rows.length} 行）✓`);
      return;
    }
  });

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
      merged.latestVersion = typeof j.latestVersion === "string" ? j.latestVersion : "";
      merged.notice = typeof j.notice === "string" ? j.notice : "";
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
    const radio = document.querySelector(`input[name=fmt][value="${fmt}"]`);
    if (radio) radio.checked = true;
    renderCols();
    $("colBox").style.display = TABULAR.includes(currentFmt()) ? "block" : "none";

    const curVer = VERSION;
    let msg = "";
    if (src === "off") msg = "云配置：未启用（用内置默认配置）";
    else if (src === "cloud") msg = "云配置：已加载 ✓";
    else msg = "云配置加载失败，已用内置默认（" + String(src).replace(/^fail:/, "") + "）";
    if (CFG.latestVersion && curVer && verCmp(CFG.latestVersion, curVer) > 0) {
      msg += ` ｜ 云端已更新到 v${String(CFG.latestVersion).replace(/^v/i, "")}（当前页面 v${curVer}）：关掉弹窗再打开即生效`;
    }
    if (CFG.notice) msg += ` ｜ 公告：${CFG.notice}`;
    const el = $("cloudNote");
    if (el) {
      el.textContent = msg;
      el.style.color = src === "cloud" ? "#137333" : (src === "off" ? "#777" : "#b06000");
    }
  }

  // ---------- 启动：加载配置 → 回填 TOKEN、默认今天、列勾选 ----------
  (async () => {
    const cfgSrc = await loadConfig();
    let savedTok = "";
    try { const r = await extSend("sacp-saved-token"); savedTok = (r && r.token) || ""; } catch (e) {}
    $("token").value = savedTok || DEFAULT_TOKEN;
    const td = fmtDay(new Date());
    $("pullDate").value = td;
    $("ledgerDate").value = td;
    applyConfigUI(cfgSrc);
    await autoGetToken(false);
  })();
})();