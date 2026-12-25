/* 极简 XLSX 生成器（纯 JS，无依赖）
 * 用 ZIP store（不压缩）方式打包 OOXML，支持内联文本、加粗表头、外链超链接、列宽。
 * 用法：SacpXlsx.build({ sheetName, headers, rows, hyperlinks, colWidths }) -> Uint8Array
 *   rows: 二维数组，值为 string / number / null
 *   hyperlinks: { "E2": "https://..." } 单元格 => 外链
 */
(function (root) {
  "use strict";

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  const crc32 = (u8) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };
  const enc = new TextEncoder();

  // XML 文本转义 + 去掉 XML 1.0 非法控制字符
  const esc = (s) => String(s)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));

  // 1 -> A, 26 -> Z, 27 -> AA
  function colName(n) {
    let s = "";
    while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  function zipStore(files) {
    const d = new Date();
    const dosTime = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31);
    const dosDate = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = f.data;
      const crc = crc32(data);
      const lh = new Uint8Array(30 + name.length);
      const dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);           // UTF-8 文件名的 flag
      dv.setUint16(8, 0, true);                // store
      dv.setUint16(10, dosTime, true);
      dv.setUint16(12, dosDate, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, name.length, true);
      dv.setUint16(28, 0, true);
      lh.set(name, 30);
      chunks.push(lh, data);
      central.push({ name, crc, size: data.length, offset });
      offset += lh.length + data.length;
    }
    const cdStart = offset;
    for (const e of central) {
      const h = new Uint8Array(46 + e.name.length);
      const dv = new DataView(h.buffer);
      dv.setUint32(0, 0x02014b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 20, true);
      dv.setUint16(8, 0x0800, true);
      dv.setUint16(10, 0, true);
      dv.setUint16(12, dosTime, true);
      dv.setUint16(14, dosDate, true);
      dv.setUint32(16, e.crc, true);
      dv.setUint32(20, e.size, true);
      dv.setUint32(24, e.size, true);
      dv.setUint16(28, e.name.length, true);
      dv.setUint16(30, 0, true);
      dv.setUint16(32, 0, true);
      dv.setUint16(34, 0, true);
      dv.setUint16(36, 0, true);
      dv.setUint32(38, 0, true);
      dv.setUint32(42, e.offset, true);
      h.set(e.name, 46);
      chunks.push(h);
      offset += h.length;
    }
    const end = new Uint8Array(22);
    const dv = new DataView(end.buffer);
    dv.setUint32(0, 0x06054b50, true);
    dv.setUint16(8, central.length, true);
    dv.setUint16(10, central.length, true);
    dv.setUint32(12, offset - cdStart, true);
    dv.setUint32(16, cdStart, true);
    dv.setUint16(20, 0, true);
    chunks.push(end);

    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }

  function build(opts) {
    const sheetName = (opts.sheetName || "Sheet1").replace(/[\\\/\?\*\[\]:]/g, "").slice(0, 31) || "Sheet1";
    const headers = opts.headers || [];
    const rows = opts.rows || [];
    const links = opts.hyperlinks || {};
    const widths = opts.colWidths || [];
    const fontName = opts.fontName || "Arial";
    const smallSet = new Set(opts.smallCols || []); // 兼容旧参数：这些列 9 号字
    const colCount = Math.max(headers.length, ...rows.map(r => r.length), 1);
    // 每列字号与对齐：opts.colFontSizes[c]（0/空 = 默认 11 号）；opts.colAligns[c]（如 "center"）
    const colSizes = [], colAligns = [];
    for (let c = 0; c < colCount; c++) {
      let sz = opts.colFontSizes && opts.colFontSizes[c] ? Number(opts.colFontSizes[c]) : 0;
      if (!sz && smallSet.has(c)) sz = 9;
      colSizes.push(sz || 11);
      colAligns.push((opts.colAligns && opts.colAligns[c]) ? String(opts.colAligns[c]) : "");
    }
    const extraSizes = Array.from(new Set(colSizes.filter(s => s !== 11))).sort((a, b) => a - b);
    // 按「字号+对齐」组合生成 cellXfs（"11|" 用默认样式 0；表头固定样式 1）
    const comboKey = c => colSizes[c] + "|" + colAligns[c];
    const combos = [];
    for (let c = 0; c < colCount; c++) {
      const k = comboKey(c);
      if (k !== "11|" && !combos.includes(k)) combos.push(k);
    }
    const styleOfCol = c => {
      const k = comboKey(c);
      return k === "11|" ? 0 : 2 + combos.indexOf(k);
    };
    const cellXml = (ref, val, style) => {
      // 公式单元格：{ f: "HYPERLINK(\"url\",\"url\")", v: "缓存显示值" }
      if (val && typeof val === "object" && val.f != null) {
        const v = val.v == null ? "" : esc(val.v);
        return `<c r="${ref}" t="str"${style ? ` s="${style}"` : ""}><f>${esc(val.f)}</f><v>${v}</v></c>`;
      }
      if (val == null || val === "") return `<c r="${ref}"${style ? ` s="${style}"` : ""}/>`;
      if (typeof val === "number" && isFinite(val)) return `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${val}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${esc(val)}</t></is></c>`;
    };

    let sheetRows = "";
    if (headers.length) {
      sheetRows += `<row r="1">` + headers.map((h, i) => cellXml(colName(i + 1) + "1", h, 1)).join("") + `</row>`;
    }
    for (let r = 0; r < rows.length; r++) {
      const rn = r + (headers.length ? 2 : 1);
      const cells = [];
      for (let c = 0; c < colCount; c++) cells.push(cellXml(colName(c + 1) + rn, rows[r][c], styleOfCol(c)));
      sheetRows += `<row r="${rn}">` + cells.join("") + `</row>`;
    }

    const linkRefs = Object.keys(links).filter(k => links[k]);
    let hyperXml = "";
    let relsXml = "";
    if (linkRefs.length) {
      hyperXml = `<hyperlinks>` + linkRefs.map((ref, i) => `<hyperlink ref="${ref}" r:id="rId${i + 1}"/>`).join("") + `</hyperlinks>`;
      relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        linkRefs.map((ref, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${esc(links[ref])}" TargetMode="External"/>`).join("") +
        `</Relationships>`;
    }

    const colsXml = widths.length
      ? `<cols>` + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("") + `</cols>`
      : "";

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="15"/>` + colsXml +
      `<sheetData>${sheetRows}</sheetData>` + hyperXml +
      `</worksheet>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

    const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`;

    const fontsXml = `<font><sz val="11"/><name val="${esc(fontName)}"/></font>` +
      `<font><b/><sz val="11"/><name val="${esc(fontName)}"/></font>` +
      extraSizes.map(sz => `<font><sz val="${sz}"/><name val="${esc(fontName)}"/></font>`).join("");
    const xfsXml = `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
      combos.map(k => {
        const [szStr, align] = k.split("|");
        const sz = Number(szStr);
        const fontId = sz === 11 ? 0 : (2 + extraSizes.indexOf(sz));
        const applyFont = sz === 11 ? "" : ` applyFont="1"`;
        const al = align ? ` applyAlignment="1"` : "";
        const alTag = align ? `<alignment horizontal="${esc(align)}" vertical="center"/>` : "";
        return `<xf numFmtId="0" fontId="${fontId}" fillId="0" borderId="0" xfId="0"${applyFont}${al}>${alTag}</xf>`;
      }).join("");
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<fonts count="${2 + extraSizes.length}">${fontsXml}</fonts>` +
      `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${2 + combos.length}">${xfsXml}</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `</styleSheet>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      `</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`;

    const files = [
      { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
      { name: "_rels/.rels", data: enc.encode(rootRels) },
      { name: "xl/workbook.xml", data: enc.encode(workbookXml) },
      { name: "xl/_rels/workbook.xml.rels", data: enc.encode(workbookRels) },
      { name: "xl/styles.xml", data: enc.encode(stylesXml) },
      { name: "xl/worksheets/sheet1.xml", data: enc.encode(sheetXml) }
    ];
    if (relsXml) files.push({ name: "xl/worksheets/_rels/sheet1.xml.rels", data: enc.encode(relsXml) });

    return zipStore(files);
  }

  root.SacpXlsx = { build, colName };
})(typeof window !== "undefined" ? window : globalThis);