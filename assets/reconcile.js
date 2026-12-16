// Адонай — Акты сверок контрагентов и банковских выписок (100% локальный разбор файлов, без внешних библиотек).
(function (root) {
  "use strict";

  const HIST_KEY = "adonai.reconcile.history.v1";

  // --- Pure parsing & reconciliation engine (also exported for Node tests) ---
  function excelSerialToIso(num) {
    if (!Number.isFinite(num) || num < 25000 || num > 73000) return "";
    const ms = Math.round((num - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return "";
    return d.toISOString().slice(0, 10);
  }

  function parseDateValue(raw) {
    if (raw == null) return "";
    if (typeof raw === "number") return excelSerialToIso(raw);
    const s = String(raw).trim();
    if (!s) return "";
    if (/^\d{5}(?:\.\d+)?$/.test(s)) {
      const n = Number(s);
      if (n >= 25000 && n <= 73000) return excelSerialToIso(n);
    }
    let m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[T\s].*)?$/);
    if (m) {
      const y = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
      if (y >= 1995 && y <= 2100 && mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
      }
    }
    m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:\s.*)?$/);
    if (m) {
      let y = Number(m[3]);
      if (y < 100) y += y >= 70 ? 1900 : 2000;
      const mo = Number(m[2]), da = Number(m[1]);
      if (y >= 1995 && y <= 2100 && mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
      }
    }
    return "";
  }

  function parseAmountKopecks(raw) {
    if (raw == null) return null;
    if (typeof raw === "number") return Number.isFinite(raw) ? Math.round(raw * 100) : null;
    let s = String(raw).trim();
    if (!s || s === "-" || s === "—" || s === "–") return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
    s = s.replace(/[\u00a0\u202f\s]/g, "").replace(/[₴$€]|грн\.?|uah|usd|eur/gi, "");
    if (s.startsWith("−") || s.startsWith("–") || s.startsWith("-")) { neg = !neg; s = s.slice(1); }
    else if (s.startsWith("+")) s = s.slice(1);
    if (!s) return null;
    const hasComma = s.includes(","), hasDot = s.includes(".");
    if (hasComma && hasDot) {
      if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
      else s = s.replace(/,/g, "");
    } else if (hasComma) {
      const parts = s.split(",");
      if (parts.length === 2 && parts[1].length <= 2) s = parts[0] + "." + parts[1];
      else s = s.replace(/,/g, "");
    } else if (hasDot) {
      const parts = s.split(".");
      if (parts.length > 2) s = parts.slice(0, -1).join("") + "." + parts[parts.length - 1];
    }
    if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
    const val = Number(s);
    if (!Number.isFinite(val)) return null;
    const kop = Math.round(val * 100);
    return neg ? -kop : kop;
  }

  function decodeBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
      return new TextDecoder("utf-8").decode(u8.subarray(3));
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(u8);
    } catch (_) {
      try { return new TextDecoder("windows-1251").decode(u8); }
      catch (_) { return new TextDecoder("utf-8").decode(u8); }
    }
  }

  function parseDelimitedText(text) {
    const clean = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const sampleLines = clean.split("\n").filter((l) => l.trim()).slice(0, 20);
    if (!sampleLines.length) return [];
    const candidates = ["\t", ";", ","];
    let bestDelim = ";", bestScore = -1;
    for (const d of candidates) {
      const counts = sampleLines.map((line) => {
        let inQ = false, c = 0;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') inQ = !inQ;
          else if (!inQ && ch === d) c++;
        }
        return c;
      });
      const nonZero = counts.filter((c) => c > 0);
      if (!nonZero.length) continue;
      const freq = new Map();
      for (const c of nonZero) freq.set(c, (freq.get(c) || 0) + 1);
      const mode = Math.max(...freq.values());
      const score = mode * 10 + Math.min(8, Math.max(...nonZero));
      if (score > bestScore) { bestScore = score; bestDelim = d; }
    }
    const rows = [];
    let row = [], cell = "", inQ = false;
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQ) {
        if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') inQ = false;
        else cell += ch;
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === bestDelim) {
        row.push(cell.trim()); cell = "";
      } else if (ch === "\n") {
        row.push(cell.trim());
        if (row.some((x) => x !== "")) rows.push(row);
        row = []; cell = "";
      } else {
        cell += ch;
      }
    }
    row.push(cell.trim());
    if (row.some((x) => x !== "")) rows.push(row);
    return rows;
  }

  function colLettersToIndex(ref) {
    const m = String(ref || "").match(/^([A-Za-z]+)/);
    if (!m) return -1;
    let idx = 0;
    const letters = m[1].toUpperCase();
    for (let i = 0; i < letters.length; i++) idx = idx * 26 + (letters.charCodeAt(i) - 64);
    return idx - 1;
  }

  function decodeXmlEntities(s) {
    return String(s || "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
      .replace(/&amp;/g, "&");
  }

  function parseSpreadsheetXmlText(text) {
    const rows = [];
    const rowRe = /<(?:[a-z0-9]+:)?Row\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?Row>/gi;
    const cellRe = /<(?:[a-z0-9]+:)?Cell\b([^>]*)>([\s\S]*?)<\/(?:[a-z0-9]+:)?Cell>/gi;
    let rm;
    while ((rm = rowRe.exec(text)) !== null) {
      const r = [];
      let cm, colIdx = 0;
      while ((cm = cellRe.exec(rm[1])) !== null) {
        const idxAttr = cm[1].match(/Index="(\d+)"/i);
        if (idxAttr) colIdx = Math.max(0, Number(idxAttr[1]) - 1);
        const dm = cm[2].match(/<(?:[a-z0-9]+:)?Data\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?Data>/i);
        r[colIdx] = dm ? decodeXmlEntities(dm[1]).trim() : "";
        colIdx++;
      }
      for (let i = 0; i < r.length; i++) if (r[i] === undefined) r[i] = "";
      if (r.some((x) => x !== "")) rows.push(r);
    }
    return rows;
  }

  function parseHtmlTableText(text) {
    const rows = [];
    const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    const tdRe = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let tr;
    while ((tr = trRe.exec(text)) !== null) {
      const r = [];
      let td;
      while ((td = tdRe.exec(tr[1])) !== null) {
        const plain = decodeXmlEntities(td[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
        r.push(plain);
      }
      if (r.some((x) => x !== "")) rows.push(r);
    }
    return rows;
  }

  async function inflateRaw(compressed) {
    if (typeof DecompressionStream === "function") {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      writer.write(compressed);
      writer.close();
      const chunks = [];
      const reader = ds.readable.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (value) chunks.push(value);
        if (done) break;
      }
      const total = chunks.reduce((s, c) => s + c.byteLength, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { out.set(c, off); off += c.byteLength; }
      return out;
    }
    throw new Error("deflate_unsupported");
  }

  async function unzipEntries(buffer) {
    const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    const minOff = Math.max(0, u8.length - 65557);
    for (let i = u8.length - 22; i >= minOff; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("invalid_zip");
    const totalEntries = dv.getUint16(eocd + 10, true);
    let ptr = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder("utf-8");
    const files = new Map();
    for (let e = 0; e < totalEntries; e++) {
      if (ptr + 46 > u8.length || dv.getUint32(ptr, true) !== 0x02014b50) break;
      const method = dv.getUint16(ptr + 10, true);
      const compSize = dv.getUint32(ptr + 20, true);
      const nameLen = dv.getUint16(ptr + 28, true);
      const extraLen = dv.getUint16(ptr + 30, true);
      const cmtLen = dv.getUint16(ptr + 32, true);
      const localOff = dv.getUint32(ptr + 42, true);
      const name = dec.decode(u8.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + cmtLen;
      if (localOff + 30 > u8.length || dv.getUint32(localOff, true) !== 0x04034b50) continue;
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const slice = u8.subarray(dataStart, dataStart + compSize);
      if (method === 0) files.set(name, slice);
      else if (method === 8) files.set(name, await inflateRaw(slice));
    }
    return files;
  }

  function parseSharedStrings(xml) {
    const out = [];
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
    let m;
    while ((m = siRe.exec(xml)) !== null) {
      const parts = [];
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
      let tm;
      while ((tm = tRe.exec(m[1])) !== null) parts.push(decodeXmlEntities(tm[1]));
      out.push(parts.join(""));
    }
    return out;
  }

  function parseDateStyles(stylesXml) {
    const dateStyleIdx = new Set();
    if (!stylesXml) return dateStyleIdx;
    const customDateIds = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
    const nfRe = /<numFmt\b([^>]*)\/>/gi;
    let m;
    while ((m = nfRe.exec(stylesXml)) !== null) {
      const idM = m[1].match(/numFmtId="(\d+)"/i);
      const codeM = m[1].match(/formatCode="([^"]+)"/i);
      if (idM && codeM && /[ymd]/i.test(codeM[1].replace(/"[^"]*"/g, ""))) customDateIds.add(Number(idM[1]));
    }
    const xfsM = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/i);
    if (xfsM) {
      const xfRe = /<xf\b([^>]*)(?:\/>|>[\s\S]*?<\/xf>)/gi;
      let idx = 0, xm;
      while ((xm = xfRe.exec(xfsM[1])) !== null) {
        const nfId = xm[1].match(/numFmtId="(\d+)"/i);
        if (nfId && customDateIds.has(Number(nfId[1]))) dateStyleIdx.add(idx);
        idx++;
      }
    }
    return dateStyleIdx;
  }

  function parseSheetXml(xml, shared, dateStyles) {
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
    const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/gi;
    let rm;
    while ((rm = rowRe.exec(xml)) !== null) {
      const r = [];
      let cm, seq = 0;
      while ((cm = cellRe.exec(rm[1])) !== null) {
        const attrs = cm[1] || "", body = cm[2] || "";
        const refM = attrs.match(/\br="([A-Za-z]+\d+)"/);
        const col = refM ? colLettersToIndex(refM[1]) : seq;
        seq = col + 1;
        const tM = attrs.match(/\bt="([^"]+)"/);
        const sM = attrs.match(/\bs="(\d+)"/);
        const type = tM ? tM[1] : "";
        let val = "";
        if (type === "inlineStr") {
          const ts = [];
          const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
          let tm;
          while ((tm = tRe.exec(body)) !== null) ts.push(decodeXmlEntities(tm[1]));
          val = ts.join("").trim();
        } else {
          const vm = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i);
          const raw = vm ? decodeXmlEntities(vm[1]).trim() : "";
          if (type === "s") val = (shared[Number(raw)] || "").trim();
          else if (type === "b") val = raw === "1" ? "TRUE" : "FALSE";
          else if (raw !== "" && sM && dateStyles.has(Number(sM[1])) && /^\d+(?:\.\d+)?$/.test(raw)) {
            val = excelSerialToIso(Number(raw)) || raw;
          } else {
            val = raw;
          }
        }
        if (col >= 0) r[col] = val;
      }
      for (let i = 0; i < r.length; i++) if (r[i] === undefined) r[i] = "";
      if (r.some((x) => x !== "")) rows.push(r);
    }
    return rows;
  }

  async function parseXlsxBuffer(buffer) {
    const files = await unzipEntries(buffer);
    const dec = new TextDecoder("utf-8");
    const getText = (p) => files.has(p) ? dec.decode(files.get(p)) : "";
    const shared = files.has("xl/sharedStrings.xml") ? parseSharedStrings(getText("xl/sharedStrings.xml")) : [];
    const dateStyles = parseDateStyles(getText("xl/styles.xml"));
    const wbXml = getText("xl/workbook.xml");
    const relsXml = getText("xl/_rels/workbook.xml.rels");
    const relMap = new Map();
    const relRe = /<Relationship\b([^>]*)\/>/gi;
    let rm;
    while ((rm = relRe.exec(relsXml)) !== null) {
      const idM = rm[1].match(/\bId="([^"]+)"/);
      const tgtM = rm[1].match(/\bTarget="([^"]+)"/);
      if (idM && tgtM) relMap.set(idM[1], tgtM[1].replace(/^\/+/, "").replace(/^xl\//, ""));
    }
    const sheets = [];
    const shRe = /<sheet\b([^>]*)\/>/gi;
    let sm;
    while ((sm = shRe.exec(wbXml)) !== null) {
      const nameM = sm[1].match(/\bname="([^"]+)"/);
      const ridM = sm[1].match(/\br:id="([^"]+)"/);
      const target = ridM && relMap.has(ridM[1]) ? "xl/" + relMap.get(ridM[1]) : "";
      if (target && files.has(target)) {
        sheets.push({ name: decodeXmlEntities(nameM ? nameM[1] : "Лист"), rows: parseSheetXml(getText(target), shared, dateStyles) });
      }
    }
    if (!sheets.length) {
      for (const [k, v] of files.entries()) {
        if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(k)) {
          sheets.push({ name: k.split("/").pop().replace(/\.xml$/i, ""), rows: parseSheetXml(dec.decode(v), shared, dateStyles) });
        }
      }
    }
    return sheets;
  }

  async function parseUploadedFile(name, buffer) {
    const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04) {
      return { kind: "xlsx", sheets: await parseXlsxBuffer(u8) };
    }
    if (u8.length >= 4 && u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0) {
      throw new Error("legacy_xls_binary");
    }
    const text = decodeBytes(u8);
    if (/<Workbook\b|<ss:Workbook\b|<Worksheet\b/i.test(text) && /<Row\b|<ss:Row\b/i.test(text)) {
      return { kind: "xml", sheets: [{ name: name || "Лист 1", rows: parseSpreadsheetXmlText(text) }] };
    }
    if (/<table\b/i.test(text) && /<tr\b/i.test(text)) {
      return { kind: "html", sheets: [{ name: name || "Лист 1", rows: parseHtmlTableText(text) }] };
    }
    return { kind: "csv", sheets: [{ name: name || "Таблица", rows: parseDelimitedText(text) }] };
  }

  const SUMMARY_RE = /(?:^|\s)(?:сальдо|залишок|остаток|итого|всього|разом|обороты|обороти|баланс|total|subtotal)(?:\s|:|$)/i;

  function detectColumns(rows) {
    if (!rows || !rows.length) return { headerRow: -1, date: -1, amount: -1, debit: -1, credit: -1, doc: -1, desc: -1, cp: -1, colCount: 0 };
    const colCount = Math.max(...rows.slice(0, 60).map((r) => r.length), 0);
    const matchers = {
      date: /^(?:дата|date|дата\s+док|дата\s+опер|дата\s+плат|період|период)/i,
      debit: /(?:дебет|\bдт\b|приход|прихід|надходж|зарахуван|поступлен)/i,
      credit: /(?:кредит|\bкт\b|расход|витрат|списан|видаток)/i,
      amount: /^(?:сума|сумма|amount|сума\s+грн|сумма\s+грн|платіж|платёж|оплата|оборот)/i,
      doc: /(?:№\s*док|номер\s*док|документ|\bдок\b|\b№\b|номер|doc)/i,
      desc: /(?:признач|назнач|опис|коментар|комментар|зміст|содержан|деталі|детали)/i,
      cp: /(?:контрагент|платник|плательщик|отримувач|получатель|покупец|покупатель|постачальник|поставщик|клиент|клієнт|єдрпоу|едрпоу)/i
    };
    let bestRow = -1, bestHits = 0, bestMap = null;
    const scanLimit = Math.min(rows.length, 25);
    for (let r = 0; r < scanLimit; r++) {
      const map = { date: -1, amount: -1, debit: -1, credit: -1, doc: -1, desc: -1, cp: -1 };
      let hits = 0;
      const line = rows[r] || [];
      for (let c = 0; c < line.length; c++) {
        const cell = String(line[c] || "").replace(/\s+/g, " ").trim();
        if (!cell || cell.length > 60) continue;
        if (map.date === -1 && matchers.date.test(cell)) { map.date = c; hits += 2; continue; }
        if (map.debit === -1 && matchers.debit.test(cell)) { map.debit = c; hits += 2; continue; }
        if (map.credit === -1 && matchers.credit.test(cell)) { map.credit = c; hits += 2; continue; }
        if (map.amount === -1 && matchers.amount.test(cell)) { map.amount = c; hits += 2; continue; }
        if (map.cp === -1 && matchers.cp.test(cell)) { map.cp = c; hits++; continue; }
        if (map.desc === -1 && matchers.desc.test(cell)) { map.desc = c; hits++; continue; }
        if (map.doc === -1 && matchers.doc.test(cell)) { map.doc = c; hits++; continue; }
      }
      if (hits > bestHits && (map.date !== -1 || map.amount !== -1 || map.debit !== -1 || map.credit !== -1)) {
        bestHits = hits; bestRow = r; bestMap = map;
      }
    }
    const res = bestMap ? { headerRow: bestRow, ...bestMap, colCount } : { headerRow: -1, date: -1, amount: -1, debit: -1, credit: -1, doc: -1, desc: -1, cp: -1, colCount };
    // Heuristic fallback if date or amount wasn't found via header labels
    const startData = res.headerRow >= 0 ? res.headerRow + 1 : 0;
    const sample = rows.slice(startData, startData + 35);
    if (res.date === -1) {
      let bestC = -1, bestN = 0;
      for (let c = 0; c < colCount; c++) {
        let n = 0;
        for (const r of sample) if (parseDateValue(r[c])) n++;
        if (n > bestN) { bestN = n; bestC = c; }
      }
      if (bestN >= 1) res.date = bestC;
    }
    if (res.amount === -1 && res.debit === -1 && res.credit === -1) {
      const numCols = [];
      for (let c = 0; c < colCount; c++) {
        if (c === res.date) continue;
        let n = 0;
        for (const r of sample) {
          const val = parseAmountKopecks(r[c]);
          if (val !== null && val !== 0 && !/^\d{8,10}$/.test(String(r[c] || "").trim())) n++;
        }
        if (n >= 1) numCols.push([c, n]);
      }
      numCols.sort((a, b) => b[1] - a[1]);
      if (numCols.length) res.amount = numCols[0][0];
    }
    if (res.desc === -1) {
      for (let c = 0; c < colCount; c++) {
        if ([res.date, res.amount, res.debit, res.credit, res.doc, res.cp].includes(c)) continue;
        const avgLen = sample.reduce((s, r) => s + String(r[c] || "").trim().length, 0) / Math.max(1, sample.length);
        if (avgLen >= 8) { res.desc = c; break; }
      }
    }
    return res;
  }

  function extractExternalRows(rows, mapping) {
    const start = mapping.headerRow >= 0 ? mapping.headerRow + 1 : 0;
    const items = [];
    let skippedSummary = 0, skippedInvalid = 0;
    for (let i = start; i < rows.length; i++) {
      const r = rows[i] || [];
      const joined = r.join(" ").trim();
      if (!joined) continue;
      if (SUMMARY_RE.test(joined)) { skippedSummary++; continue; }
      const date = mapping.date >= 0 ? parseDateValue(r[mapping.date]) : "";
      let dir = "", amountKop = null;
      if (mapping.debit >= 0 || mapping.credit >= 0) {
        const dKop = mapping.debit >= 0 ? parseAmountKopecks(r[mapping.debit]) : null;
        const cKop = mapping.credit >= 0 ? parseAmountKopecks(r[mapping.credit]) : null;
        if (dKop && Math.abs(dKop) > 0) { dir = "D"; amountKop = Math.abs(dKop); }
        else if (cKop && Math.abs(cKop) > 0) { dir = "C"; amountKop = Math.abs(cKop); }
      }
      if (amountKop === null && mapping.amount >= 0) {
        const aKop = parseAmountKopecks(r[mapping.amount]);
        if (aKop !== null && aKop !== 0) {
          dir = aKop > 0 ? "IN" : "OUT";
          amountKop = Math.abs(aKop);
        }
      }
      if (!date || amountKop === null || amountKop === 0) { skippedInvalid++; continue; }
      const doc = mapping.doc >= 0 ? String(r[mapping.doc] || "").trim() : "";
      const desc = mapping.desc >= 0 ? String(r[mapping.desc] || "").trim() : "";
      const cp = mapping.cp >= 0 ? String(r[mapping.cp] || "").trim() : "";
      items.push({ idx: i + 1, date, amountKop, dir, doc, desc, cp });
    }
    return { items, skippedSummary, skippedInvalid };
  }

  function dayDiff(isoA, isoB) {
    const a = Date.parse(isoA + "T00:00:00Z"), b = Date.parse(isoB + "T00:00:00Z");
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
    return Math.round((a - b) / 86400000);
  }

  function directionCompatible(bankDir, extDir, mode) {
    if (mode === "any" || !extDir) return true;
    // bankDir: "C" = приход (money in), "D" = расход (money out)
    if (mode === "mirror") {
      // Акт от контрагента: Кт (кредит у поставщика = наша оплата) <-> наш расход D; Дт <-> наш приход C
      if (extDir === "C" || extDir === "OUT") return bankDir === "D";
      if (extDir === "D" || extDir === "IN") return bankDir === "C";
      return true;
    }
    if (mode === "direct") {
      // Прямое совпадение: приход/Дт <-> наш приход C; расход/Кт <-> наш расход D
      if (extDir === "IN" || extDir === "D") return bankDir === "C";
      if (extDir === "OUT" || extDir === "C") return bankDir === "D";
      return true;
    }
    return true;
  }

  function normText(s) {
    return String(s || "").toLowerCase().replace(/[^a-zа-яіїєґ0-9]+/gi, " ").trim();
  }

  function pairHintScore(bank, ext) {
    let score = 0;
    const bDoc = normText(bank.doc_number || bank.doc_no || "");
    const eDoc = normText(ext.doc || "");
    if (bDoc && eDoc && (bDoc === eDoc || bDoc.includes(eDoc) || eDoc.includes(bDoc))) score += 5;
    const bCp = normText(bank.counterparty || "");
    const eCp = normText(ext.cp || ext.desc || "");
    if (bCp && eCp) {
      const words = bCp.split(" ").filter((w) => w.length >= 4);
      if (words.some((w) => eCp.includes(w))) score += 2;
    }
    return score;
  }

  function reconcileRows(bankOps, extRows, opts) {
    const tolerance = Math.max(0, Number(opts?.toleranceDays ?? 3));
    const dirMode = opts?.dirMode || "any";
    const bankItems = (bankOps || []).map((op, i) => {
      const amt = Math.round(Math.abs(Number(op.amount ?? (op.direction === "C" ? op.income : op.expense) ?? 0)) * 100);
      return {
        _i: i,
        id: op.id,
        date: String(op.op_date || "").slice(0, 10),
        amountKop: amt,
        direction: op.direction || (Number(op.income || 0) > 0 ? "C" : "D"),
        counterparty: op.counterparty || "",
        counterparty_code: op.counterparty_code || "",
        purpose: op.purpose || "",
        doc_number: op.doc_number || "",
        doc_no: op.doc_no || "",
        account: op.account || "",
        currency: op.currency || "UAH"
      };
    }).filter((b) => b.date && b.amountKop > 0);

    const usedBank = new Set();
    const usedExt = new Set();
    const matched = [];

    // Pass 1: exact date (delta = 0), exact amount
    // Pass 2..N: delta = 1..tolerance, exact amount
    for (let maxD = 0; maxD <= tolerance; maxD++) {
      const candidates = [];
      for (let ei = 0; ei < extRows.length; ei++) {
        if (usedExt.has(ei)) continue;
        const ext = extRows[ei];
        for (let bi = 0; bi < bankItems.length; bi++) {
          if (usedBank.has(bi)) continue;
          const bank = bankItems[bi];
          if (bank.amountKop !== ext.amountKop) continue;
          if (!directionCompatible(bank.direction, ext.dir, dirMode)) continue;
          const delta = Math.abs(dayDiff(bank.date, ext.date));
          if (delta !== maxD) continue;
          candidates.push({ ei, bi, delta, hint: pairHintScore(bank, ext) });
        }
      }
      candidates.sort((a, b) => b.hint - a.hint || a.ei - b.ei || a.bi - b.bi);
      for (const c of candidates) {
        if (usedExt.has(c.ei) || usedBank.has(c.bi)) continue;
        usedExt.add(c.ei);
        usedBank.add(c.bi);
        matched.push({
          status: c.delta === 0 ? "matched" : "date_shift",
          dayDelta: dayDiff(bankItems[c.bi].date, extRows[c.ei].date),
          bank: bankItems[c.bi],
          ext: extRows[c.ei]
        });
      }
    }

    const extOnly = [];
    for (let ei = 0; ei < extRows.length; ei++) {
      if (!usedExt.has(ei)) extOnly.push({ status: "ext_only", dayDelta: null, bank: null, ext: extRows[ei] });
    }
    const bankOnly = [];
    for (let bi = 0; bi < bankItems.length; bi++) {
      if (!usedBank.has(bi)) bankOnly.push({ status: "bank_only", dayDelta: null, bank: bankItems[bi], ext: null });
    }

    const all = [...extOnly, ...bankOnly, ...matched].sort((a, b) => {
      const da = (a.ext?.date || a.bank?.date || "");
      const db = (b.ext?.date || b.bank?.date || "");
      return db.localeCompare(da);
    });

    const sumKop = (arr, fn) => arr.reduce((s, x) => s + fn(x), 0);
    const exactCount = matched.filter((x) => x.status === "matched").length;
    const shiftCount = matched.filter((x) => x.status === "date_shift").length;

    return {
      rows: all,
      summary: {
        bankCount: bankItems.length,
        bankTotalKop: sumKop(bankItems, (b) => b.amountKop),
        bankInKop: sumKop(bankItems, (b) => b.direction === "C" ? b.amountKop : 0),
        bankOutKop: sumKop(bankItems, (b) => b.direction === "D" ? b.amountKop : 0),
        extCount: extRows.length,
        extTotalKop: sumKop(extRows, (e) => e.amountKop),
        matchedCount: matched.length,
        exactCount,
        shiftCount,
        matchedKop: sumKop(matched, (m) => m.ext.amountKop),
        extOnlyCount: extOnly.length,
        extOnlyKop: sumKop(extOnly, (m) => m.ext.amountKop),
        bankOnlyCount: bankOnly.length,
        bankOnlyKop: sumKop(bankOnly, (m) => m.bank.amountKop),
        diffCount: extOnly.length + bankOnly.length
      }
    };
  }

  root.adonaiReconcileEngine = {
    excelSerialToIso, parseDateValue, parseAmountKopecks, decodeBytes,
    parseDelimitedText, parseSpreadsheetXmlText, parseHtmlTableText,
    parseXlsxBuffer, parseUploadedFile, detectColumns, extractExternalRows, reconcileRows
  };

  // --- UI Component ---
  if (typeof document === "undefined") return;

  root.adonaiReconcile = async function (main, { Api, esc, money, isoToday, lang, companies, companiesReady, toast }) {
    const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
    const fmtDate = (iso) => iso ? iso.slice(0, 10).split("-").reverse().join(".") : "—";
    const fmtKop = (k) => money((k || 0) / 100);
    const shiftDate = (iso, days) => {
      if (!iso) return "";
      const d = new Date(iso + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };

    const st = {
      companies: companies || [],
      balances: [],
      counterparties: [],
      companyCode: "",
      account: "",
      counterpartyId: "",
      counterpartyQuery: "",
      bankDir: "",
      from: isoToday().slice(0, 7) + "-01",
      to: isoToday(),
      datesLocked: false,
      toleranceDays: 3,
      dirMode: "any",
      fileName: "",
      sheets: [],
      sheetIdx: 0,
      mapping: null,
      extracted: null,
      result: null,
      filter: "diff",
      search: "",
      busy: false,
      error: ""
    };

    function loadHistory() {
      try {
        const arr = JSON.parse(localStorage.getItem(HIST_KEY) || "[]");
        return Array.isArray(arr) ? arr : [];
      } catch (_) { return []; }
    }
    function saveHistory(entry) {
      const list = [entry, ...loadHistory()].slice(0, 15);
      try { localStorage.setItem(HIST_KEY, JSON.stringify(list)); } catch (_) {}
    }

    main.innerHTML = `<section class="rc fade-in">
      <div class="page-head">
        <div>
          <h1 class="page-title">${t("Акты сверок", "Акти звірок", "Reconciliation")}</h1>
          <div class="page-sub">${t("Сверка внешних актов контрагентов и отчётов с банковской выпиской ФОП или компании. Файл обрабатывается прямо в браузере.", "Звірка зовнішніх актів контрагентів та звітів із банківською випискою ФОП чи компанії. Файл обробляється просто в браузері.", "Match external counterparty statements and reports against bank statements locally in your browser.")}</div>
        </div>
      </div>

      <div class="rc-card" id="rcStep1">
        <h2 class="rc-step-title"><span class="rc-step-num">1</span>${t("Выберите ФОП / организацию и период в Адонае", "Оберіть ФОП / організацію та період в Адонаї", "Choose company / FOP and period")}</h2>
        <div class="rc-grid">
          <label class="rc-field">${t("Организация / ФОП", "Організація / ФОП", "Company / FOP")}
            <select class="select" id="rcCompany"><option value="">${t("Загружаем список…", "Завантажуємо список…", "Loading…")}</option></select>
          </label>
          <label class="rc-field">${t("Банковский счёт (необязательно)", "Банківський рахунок (необов’язково)", "Bank account (optional)")}
            <select class="select" id="rcAccount"><option value="">${t("Все счета организации", "Усі рахунки організації", "All company accounts")}</option></select>
          </label>
          <label class="rc-field">${t("Контрагент (необязательно)", "Контрагент (необов’язково)", "Counterparty (optional)")}
            <input class="input" id="rcCpInput" list="rcCpList" placeholder="${t("Все контрагенты (или введите название / ЕДРПОУ)", "Усі контрагенти (або введіть назву / ЄДРПОУ)", "All counterparties (or search name / code)")}">
            <datalist id="rcCpList"></datalist>
          </label>
          <label class="rc-field">${t("Период банковской выписки", "Період банківської виписки", "Bank statement period")}
            <div class="rc-dates">
              <input class="input" type="date" id="rcFrom" value="${esc(st.from)}">
              <input class="input" type="date" id="rcTo" value="${esc(st.to)}">
            </div>
          </label>
          <label class="rc-field">${t("Операции в выписке", "Операції у виписці", "Bank directions")}
            <select class="select" id="rcBankDir">
              <option value="">${t("Приход и расход", "Надходження і витрати", "Income & expense")}</option>
              <option value="C">${t("Только приход (+)", "Тільки надходження (+)", "Income only (+)")}</option>
              <option value="D">${t("Только расход (−)", "Тільки витрати (−)", "Expense only (−)")}</option>
            </select>
          </label>
          <label class="rc-field">${t("Допуск по дате платежа", "Допуск за датою платежу", "Date tolerance")}
            <select class="select" id="rcTol">
              <option value="0">${t("День в день (0 дн.)", "День у день (0 дн.)", "Exact day (0d)")}</option>
              <option value="1">${t("± 1 день", "± 1 день", "± 1 day")}</option>
              <option value="3" selected>${t("± 3 дня (рекомендуется)", "± 3 дні (рекомендовано)", "± 3 days (recommended)")}</option>
              <option value="7">${t("± 7 дней", "± 7 днів", "± 7 days")}</option>
            </select>
          </label>
          <label class="rc-field">${t("Как сверять стороны (Дт / Кт)", "Як звіряти сторони (Дт / Кт)", "Direction matching")}
            <select class="select" id="rcDirMode">
              <option value="any" selected>${t("По сумме (универсально)", "За сумою (універсально)", "By amount (universal)")}</option>
              <option value="mirror">${t("Акт контрагента (зеркально: Кт ↔ расход)", "Акт контрагента (дзеркально: Кт ↔ витрата)", "Counterparty act (mirrored)")}</option>
              <option value="direct">${t("Прямой отчёт (приход ↔ приход)", "Прямий звіт (прихід ↔ прихід)", "Direct report (same side)")}</option>
            </select>
          </label>
        </div>
      </div>

      <div class="rc-card" id="rcStep2">
        <h2 class="rc-step-title"><span class="rc-step-num">2</span>${t("Загрузите акт сверки или внешний отчёт", "Завантажте акт звірки або зовнішній звіт", "Upload reconciliation file or external report")}</h2>
        <div class="rc-drop" id="rcDrop" tabindex="0" role="button">
          <div class="rc-drop-title">${t("Нажмите, чтобы выбрать файл, или перетащите его сюда", "Натисніть, щоб обрати файл, або перетягніть його сюди", "Click to choose a file or drop it here")}</div>
          <div class="rc-drop-sub">${t("Поддерживаются Excel (.xlsx), CSV, TXT и выгрузки 1С/банков (XML/HTML .xls). Кодировки UTF-8 и Windows-1251 определяются сами.", "Підтримуються Excel (.xlsx), CSV, TXT та вивантаження 1С/банків (XML/HTML .xls). Кодування UTF-8 і Windows-1251 визначаються автоматично.", "Supports Excel (.xlsx), CSV, TXT, and XML/HTML spreadsheets.")}</div>
          <div id="rcFileBadge"></div>
        </div>
        <input type="file" id="rcFile" accept=".xlsx,.csv,.txt,.tsv,.xls,.xml,.html,.htm" hidden>
        <details class="rc-paste-wrap" id="rcPasteDetails">
          <summary>${t("Или вставьте таблицу из буфера обмена (если файл в PDF или старом Excel .xls)", "Або вставте таблицю з буфера обміну (якщо файл у PDF чи старому Excel .xls)", "Or paste a table from clipboard (for PDF or legacy .xls)")}</summary>
          <textarea class="input rc-paste-area" id="rcPaste" placeholder="${t("Выделите строки в Excel, Google Таблицах или PDF, нажмите Ctrl+C и вставьте сюда (Ctrl+V)…", "Виділіть рядки в Excel, Google Таблицях або PDF, натисніть Ctrl+C і вставте сюди (Ctrl+V)…", "Copy rows from Excel, Google Sheets, or PDF and paste here…")}"></textarea>
          <div class="rc-row-actions">
            <button type="button" class="btn" id="rcParsePaste">${t("Разобрать вставленную таблицу", "Розібрати вставлену таблицю", "Parse pasted table")}</button>
          </div>
        </details>
        <div id="rcUploadMsg"></div>
        <div id="rcMappingBox"></div>
        <div class="rc-row-actions">
          <button type="button" class="btn btn-primary" id="rcRun" disabled>${t("Сверить с банковской выпиской", "Звірити з банківською випискою", "Reconcile with bank statement")}</button>
          <button type="button" class="btn" id="rcClear" hidden>${t("Очистить файл", "Очистити файл", "Clear file")}</button>
        </div>
      </div>

      <div id="rcResultBox"></div>

      <div class="rc-card" id="rcHistCard">
        <h2 class="rc-step-title">${t("Недавние сверки (на этом устройстве)", "Нещодавні звірки (на цьому пристрої)", "Recent reconciliations (local)")}</h2>
        <div class="rc-history" id="rcHistory"></div>
      </div>
    </section>`;

    const $ = (s) => main.querySelector(s);

    function drawHistory() {
      const box = $("#rcHistory");
      if (!box) return;
      const list = loadHistory();
      if (!list.length) {
        box.innerHTML = `<p class="rc-hint">${t("Здесь появятся итоги ваших проведённых сверок.", "Тут з’являться підсумки проведених звірок.", "Your completed reconciliation summaries will appear here.")}</p>`;
        return;
      }
      box.innerHTML = list.map((h) => `<div class="rc-hist-item">
        <div><b>${esc(h.company || t("Все организации", "Усі організації", "All companies"))}</b>${h.cp ? " · " + esc(h.cp) : ""}<div class="rc-hist-meta">${esc(h.file)} · ${esc(fmtDate(h.from))} — ${esc(fmtDate(h.to))} · ${esc(h.at)}</div></div>
        <div><span class="rc-badge ${h.diffs ? "ext_only" : "matched"}">${h.diffs ? t("Расхождений: ", "Розбіжностей: ", "Mismatches: ") + h.diffs : t("Всё сошлось ✓", "Усе зійшлося ✓", "All matched ✓")}</span> <span class="rc-hist-meta">${t("Сошлось", "Зійшлося", "Matched")}: ${h.matched}</span></div>
      </div>`).join("");
    }

    function drawAccounts() {
      const sel = $("#rcAccount");
      if (!sel) return;
      const list = st.balances.filter((b) => !st.companyCode || b.company_code === st.companyCode);
      sel.innerHTML = `<option value="">${t("Все счета организации", "Усі рахунки організації", "All company accounts")}</option>` +
        list.map((b) => `<option value="${esc(b.account)}"${st.account === b.account ? " selected" : ""}>${esc((b.account_name || t("Счёт", "Рахунок", "Account")) + " · " + String(b.account || "").slice(-6) + " (" + (b.currency || "UAH") + ")")}</option>`).join("");
    }

    function drawMapping() {
      const box = $("#rcMappingBox");
      if (!box) return;
      if (!st.sheets.length) { box.innerHTML = ""; $("#rcRun").disabled = true; $("#rcClear").hidden = true; return; }
      $("#rcClear").hidden = false;
      const sheet = st.sheets[st.sheetIdx] || st.sheets[0];
      const rows = sheet.rows || [];
      if (!st.mapping) st.mapping = detectColumns(rows);
      st.extracted = extractExternalRows(rows, st.mapping);
      $("#rcRun").disabled = st.extracted.items.length === 0 || st.busy;

      // Auto-adjust period to cover external file dates if user hasn't edited dates manually
      if (!st.datesLocked && st.extracted.items.length) {
        const dates = st.extracted.items.map((x) => x.date).sort();
        st.from = shiftDate(dates[0], -3);
        st.to = shiftDate(dates[dates.length - 1], 3);
        $("#rcFrom").value = st.from;
        $("#rcTo").value = st.to;
      }

      const headerLine = st.mapping.headerRow >= 0 ? rows[st.mapping.headerRow] : [];
      const colOpts = (selected) => {
        let html = `<option value="-1">${t("— не использовать —", "— не використовувати —", "— none —")}</option>`;
        for (let c = 0; c < st.mapping.colCount; c++) {
          const sample = (headerLine[c] || rows[(st.mapping.headerRow >= 0 ? st.mapping.headerRow + 1 : 0)]?.[c] || "").slice(0, 32);
          html += `<option value="${c}"${selected === c ? " selected" : ""}>${t("Колонка", "Стовпець", "Col")} ${c + 1}${sample ? " · " + esc(sample) : ""}</option>`;
        }
        return html;
      };

      const previewRows = rows.slice(Math.max(0, st.mapping.headerRow), Math.max(0, st.mapping.headerRow) + 6);
      const sheetSel = st.sheets.length > 1
        ? `<label class="rc-field">${t("Лист Excel", "Аркуш Excel", "Excel sheet")}<select class="select" id="rcSheet">${st.sheets.map((s, i) => `<option value="${i}"${i === st.sheetIdx ? " selected" : ""}>${esc(s.name)} (${s.rows.length})</option>`).join("")}</select></label>`
        : "";

      box.innerHTML = `<div class="rc-mapping">
        <div class="${st.extracted.items.length ? "rc-ok-note" : "rc-err"}">
          ${st.extracted.items.length
            ? t("Распознано строк с датой и суммой: ", "Розпізнано рядків із датою та сумою: ", "Parsed rows with date & amount: ") + `<b>${st.extracted.items.length}</b>` +
              (st.extracted.skippedSummary ? ` · ${t("пропущено итоговых/сальдо", "пропущено підсумкових/сальдо", "skipped summary rows")}: ${st.extracted.skippedSummary}` : "")
            : t("Не удалось найти строки с датой и суммой. Проверьте выбор колонок ниже.", "Не вдалося знайти рядки з датою та сумою. Перевірте вибір стовпців нижче.", "No rows with date & amount found. Adjust column mapping below.")}
        </div>
        <div class="rc-grid rc-grid-mt">
          ${sheetSel}
          <label class="rc-field">${t("Колонка «Дата»", "Стовпець «Дата»", "Date column")}<select class="select" data-col="date">${colOpts(st.mapping.date)}</select></label>
          <label class="rc-field">${t("Колонка «Сумма» (одна)", "Стовпець «Сума» (один)", "Single Amount column")}<select class="select" data-col="amount">${colOpts(st.mapping.amount)}</select></label>
          <label class="rc-field">${t("Колонка «Дебет / Приход»", "Стовпець «Дебет / Прихід»", "Debit / In column")}<select class="select" data-col="debit">${colOpts(st.mapping.debit)}</select></label>
          <label class="rc-field">${t("Колонка «Кредит / Расход»", "Стовпець «Кредит / Витрата»", "Credit / Out column")}<select class="select" data-col="credit">${colOpts(st.mapping.credit)}</select></label>
          <label class="rc-field">${t("№ документа", "№ документа", "Doc number")}<select class="select" data-col="doc">${colOpts(st.mapping.doc)}</select></label>
          <label class="rc-field">${t("Назначение / комментарий", "Призначення / коментар", "Description")}<select class="select" data-col="desc">${colOpts(st.mapping.desc)}</select></label>
          <label class="rc-field">${t("Контрагент в файле", "Контрагент у файлі", "Counterparty in file")}<select class="select" data-col="cp">${colOpts(st.mapping.cp)}</select></label>
        </div>
        ${previewRows.length ? `<div class="rc-preview-wrap"><table class="rc-preview"><tbody>${previewRows.map((r, ri) =>
          `<tr>${Array.from({ length: Math.min(st.mapping.colCount, 12) }, (_, c) => ri === 0 && st.mapping.headerRow >= 0 ? `<th>${esc(r[c] || "")}</th>` : `<td>${esc(r[c] || "")}</td>`).join("")}</tr>`
        ).join("")}</tbody></table></div>` : ""}
      </div>`;

      const shEl = $("#rcSheet");
      if (shEl) shEl.onchange = () => { st.sheetIdx = Number(shEl.value); st.mapping = null; st.datesLocked = false; drawMapping(); };
      box.querySelectorAll("[data-col]").forEach((sel) => {
        sel.onchange = () => {
          st.mapping[sel.dataset.col] = Number(sel.value);
          st.datesLocked = false;
          drawMapping();
        };
      });
    }

    function statusLabel(row) {
      if (row.status === "matched") return t("Сошлось ✓", "Зійшлося ✓", "Matched ✓");
      if (row.status === "date_shift") {
        const d = row.dayDelta > 0 ? "+" + row.dayDelta : String(row.dayDelta);
        return t("Сдвиг даты (", "Зсув дати (", "Date shift (") + d + " " + t("дн.)", "дн.)", "d)");
      }
      if (row.status === "ext_only") return t("Нет в банке", "Немає в банку", "Missing in bank");
      return t("Нет в файле", "Немає у файлі", "Missing in file");
    }

    function filteredResultRows() {
      if (!st.result) return [];
      const q = st.search.trim().toLowerCase();
      return st.result.rows.filter((r) => {
        if (st.filter === "diff" && r.status !== "ext_only" && r.status !== "bank_only") return false;
        if (st.filter !== "all" && st.filter !== "diff" && r.status !== st.filter) return false;
        if (!q) return true;
        const hay = [
          r.bank?.date, r.bank?.counterparty, r.bank?.purpose, r.bank?.doc_number, r.bank ? fmtKop(r.bank.amountKop) : "",
          r.ext?.date, r.ext?.cp, r.ext?.desc, r.ext?.doc, r.ext ? fmtKop(r.ext.amountKop) : ""
        ].join(" ").toLowerCase();
        return hay.includes(q);
      });
    }

    function exportResultCsv(onlyDiff) {
      if (!st.result) return;
      const rows = onlyDiff ? st.result.rows.filter((r) => r.status !== "matched") : st.result.rows;
      const escCsv = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
      const head = [
        t("Статус", "Статус", "Status"),
        t("Дата (банк)", "Дата (банк)", "Bank date"),
        t("Сумма (банк)", "Сума (банк)", "Bank amount"),
        t("Сторона (банк)", "Сторона (банк)", "Bank side"),
        t("Контрагент (банк)", "Контрагент (банк)", "Bank counterparty"),
        t("Назначение (банк)", "Призначення (банк)", "Bank purpose"),
        t("Дата (файл)", "Дата (файл)", "File date"),
        t("Сумма (файл)", "Сума (файл)", "File amount"),
        t("Документ / описание (файл)", "Документ / опис (файл)", "File doc / note")
      ];
      const lines = [head.map(escCsv).join(";")];
      for (const r of rows) {
        const bSide = r.bank ? (r.bank.direction === "C" ? t("Приход", "Прихід", "In") : t("Расход", "Витрата", "Out")) : "";
        const bAmt = r.bank ? ((r.bank.direction === "C" ? "" : "-") + (r.bank.amountKop / 100).toFixed(2).replace(".", ",")) : "";
        const eAmt = r.ext ? (r.ext.amountKop / 100).toFixed(2).replace(".", ",") : "";
        lines.push([
          statusLabel(r),
          r.bank ? fmtDate(r.bank.date) : "",
          bAmt,
          bSide,
          r.bank?.counterparty || "",
          r.bank?.purpose || "",
          r.ext ? fmtDate(r.ext.date) : "",
          eAmt,
          [r.ext?.doc, r.ext?.cp, r.ext?.desc].filter(Boolean).join(" · ")
        ].map(escCsv).join(";"));
      }
      const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sverka_${st.from || "all"}_${st.to || "all"}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    function drawResults() {
      const box = $("#rcResultBox");
      if (!box) return;
      if (!st.result) { box.innerHTML = ""; return; }
      const s = st.result.summary;
      const rows = filteredResultRows();
      const tabs = [
        ["diff", t("Только расхождения", "Тільки розбіжності", "Mismatches"), s.diffCount],
        ["ext_only", t("Нет в банке", "Немає в банку", "Missing in bank"), s.extOnlyCount],
        ["bank_only", t("Нет в файле", "Немає у файлі", "Missing in file"), s.bankOnlyCount],
        ["date_shift", t("Сдвиг даты", "Зсув дати", "Date shift"), s.shiftCount],
        ["matched", t("Сошлись точно", "Зійшлися точно", "Exact match"), s.exactCount],
        ["all", t("Все строки", "Усі рядки", "All rows"), st.result.rows.length]
      ];
      const deltaKop = s.bankTotalKop - s.extTotalKop;
      box.innerHTML = `
        <div class="rc-metrics">
          <div class="rc-metric">
            <span class="rc-metric-lbl">${t("В банковской выписке", "У банківській виписці", "Bank statement")}</span>
            <span class="rc-metric-val">${s.bankCount} ${t("оп.", "оп.", "ops")}</span>
            <span class="rc-metric-sub">+${esc(fmtKop(s.bankInKop))} / −${esc(fmtKop(s.bankOutKop))} ₴</span>
          </div>
          <div class="rc-metric">
            <span class="rc-metric-lbl">${t("В загруженном файле", "У завантаженому файлі", "Uploaded file")}</span>
            <span class="rc-metric-val">${s.extCount} ${t("стр.", "ряд.", "rows")}</span>
            <span class="rc-metric-sub">${t("Сумма", "Сума", "Sum")}: ${esc(fmtKop(s.extTotalKop))} ₴</span>
          </div>
          <div class="rc-metric good">
            <span class="rc-metric-lbl">${t("Сошлось", "Зійшлося", "Matched")}</span>
            <span class="rc-metric-val">${s.matchedCount}</span>
            <span class="rc-metric-sub">${esc(fmtKop(s.matchedKop))} ₴${s.shiftCount ? ` · ${t("сдвиг", "зсув", "shift")}: ${s.shiftCount}` : ""}</span>
          </div>
          <div class="rc-metric ${s.diffCount ? "bad" : "good"}">
            <span class="rc-metric-lbl">${t("Расхождения", "Розбіжності", "Discrepancies")}</span>
            <span class="rc-metric-val">${s.diffCount}</span>
            <span class="rc-metric-sub">${t("Нет в банке", "Немає в банку", "File only")}: ${esc(fmtKop(s.extOnlyKop))} · ${t("Нет в файле", "Немає у файлі", "Bank only")}: ${esc(fmtKop(s.bankOnlyKop))}</span>
          </div>
        </div>
        <div class="rc-card">
          <div class="rc-res-tools">
            <div class="rc-tabs">${tabs.map(([k, lbl, cnt]) => `<button type="button" class="rc-tab" data-f="${k}" aria-pressed="${st.filter === k}">${esc(lbl)}<span class="rc-tab-cnt">${cnt}</span></button>`).join("")}</div>
            <input type="search" class="input" id="rcSearch" value="${esc(st.search)}" placeholder="${t("Поиск по сумме, дате, контрагенту…", "Пошук за сумою, датою, контрагентом…", "Search amount, date, party…")}">
          </div>
          <div class="rc-row-actions rc-row-actions-top">
            <button type="button" class="btn" id="rcExportDiff">${t("Скачать расхождения (CSV для Excel)", "Завантажити розбіжності (CSV для Excel)", "Download mismatches (CSV)")}</button>
            <button type="button" class="btn" id="rcExportAll">${t("Скачать всю сверку (CSV)", "Завантажити всю звірку (CSV)", "Download full report (CSV)")}</button>
            <span class="rc-hint">${t("Разница итоговых сумм (банк − файл):", "Різниця підсумкових сум (банк − файл):", "Total difference (bank − file):")} <b>${deltaKop >= 0 ? "+" : "−"}${esc(fmtKop(Math.abs(deltaKop)))} ₴</b></span>
          </div>
          ${rows.length ? `<div class="rc-table-wrap"><table class="rc-table">
            <thead><tr>
              <th>${t("Статус", "Статус", "Status")}</th>
              <th>${t("Банк (Адонай)", "Банк (Адонай)", "Bank (Adonai)")}</th>
              <th>${t("Внешний файл / акт", "Зовнішній файл / акт", "External file / act")}</th>
            </tr></thead>
            <tbody>${rows.slice(0, 400).map((r) => `<tr class="st-${r.status}">
              <td><span class="rc-badge ${r.status}">${esc(statusLabel(r))}</span></td>
              <td>${r.bank
                ? `<div class="rc-cell-main ${r.bank.direction === "C" ? "rc-cell-in" : "rc-cell-out"}">${r.bank.direction === "C" ? "+" : "−"}${esc(fmtKop(r.bank.amountKop))} ${esc(r.bank.currency === "UAH" ? "₴" : r.bank.currency)}</div>
                   <div class="rc-cell-sub">${esc(fmtDate(r.bank.date))}${r.bank.doc_number ? " · № " + esc(r.bank.doc_number) : ""}</div>
                   <div class="rc-cell-sub"><b>${esc(r.bank.counterparty)}</b></div>
                   <div class="rc-cell-sub">${esc(r.bank.purpose)}</div>`
                : `<span class="rc-cell-sub">— ${t("не найдено в выписке", "не знайдено у виписці", "not in bank")}</span>`}</td>
              <td>${r.ext
                ? `<div class="rc-cell-main">${esc(fmtKop(r.ext.amountKop))} ₴${r.ext.dir ? " · " + esc(r.ext.dir === "D" ? t("Дт", "Дт", "Dr") : r.ext.dir === "C" ? t("Кт", "Кт", "Cr") : r.ext.dir === "IN" ? "+" : "−") : ""}</div>
                   <div class="rc-cell-sub">${esc(fmtDate(r.ext.date))}${r.ext.doc ? " · № " + esc(r.ext.doc) : ""} · ${t("стр.", "ряд.", "row")} ${r.ext.idx}</div>
                   ${r.ext.cp ? `<div class="rc-cell-sub"><b>${esc(r.ext.cp)}</b></div>` : ""}
                   ${r.ext.desc ? `<div class="rc-cell-sub">${esc(r.ext.desc)}</div>` : ""}`
                : `<span class="rc-cell-sub">— ${t("не найдено в файле", "не знайдено у файлі", "not in file")}</span>`}</td>
            </tr>`).join("")}</tbody>
          </table></div>${rows.length > 400 ? `<p class="rc-hint">${t("Показаны первые 400 строк. Полный список доступен в выгрузке CSV.", "Показано перші 400 рядків. Повний список доступний у файлі CSV.", "Showing first 400 rows. Download CSV for full list.")}</p>` : ""}`
          : `<p class="rc-ok-note">${st.filter === "diff" ? t("Расхождений не найдено — все строки сошлись!", "Розбіжностей не знайдено — усі рядки зійшлися!", "No discrepancies found!") : t("По этому фильтру строк нет.", "За цим фільтром рядків немає.", "No matching rows.")}</p>`}
        </div>`;

      box.querySelectorAll(".rc-tab").forEach((b) => {
        b.onclick = () => { st.filter = b.dataset.f; drawResults(); };
      });
      const se = $("#rcSearch");
      if (se) se.oninput = () => { st.search = se.value; drawResults(); const el = $("#rcSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };
      const ed = $("#rcExportDiff"); if (ed) ed.onclick = () => exportResultCsv(true);
      const ea = $("#rcExportAll"); if (ea) ea.onclick = () => exportResultCsv(false);
    }

    async function handleFile(file) {
      if (!file) return;
      $("#rcUploadMsg").innerHTML = "";
      try {
        const buf = await file.arrayBuffer();
        const parsed = await parseUploadedFile(file.name, buf);
        if (!parsed.sheets.length || !parsed.sheets.some((s) => s.rows.length)) {
          $("#rcUploadMsg").innerHTML = `<div class="rc-err">${t("Файл пустой или не содержит табличных строк.", "Файл порожній або не містить табличних рядків.", "File is empty or has no rows.")}</div>`;
          return;
        }
        st.fileName = file.name;
        st.sheets = parsed.sheets;
        st.sheetIdx = 0;
        st.mapping = null;
        st.result = null;
        st.datesLocked = false;
        $("#rcFileBadge").innerHTML = `<span class="rc-file-badge">📄 ${esc(file.name)}</span>`;
        drawMapping();
        drawResults();
      } catch (e) {
        const msg = e && e.message === "legacy_xls_binary"
          ? t("Это старый бинарный формат Excel (.xls). Пересохраните его как .xlsx или .csv — либо просто скопируйте таблицу из Excel (Ctrl+C) и вставьте в блок ниже.", "Це старий бінарний формат Excel (.xls). Перезбережіть його як .xlsx або .csv — або просто скопіюйте таблицю з Excel (Ctrl+C) та вставте в поле нижче.", "Legacy binary .xls is not supported directly. Save as .xlsx/.csv or paste rows below.")
          : t("Не удалось прочитать файл. Попробуйте формат .xlsx / .csv или вставьте таблицу через буфер обмена ниже.", "Не вдалося прочитати файл. Спробуйте формат .xlsx / .csv або вставте таблицю через буфер обміну нижче.", "Could not read file. Try .xlsx/.csv or paste rows below.");
        $("#rcUploadMsg").innerHTML = `<div class="rc-err">${esc(msg)}</div>`;
      }
    }

    async function fetchBankOperations() {
      const cols = "id,op_date,direction,amount,income,expense,counterparty,counterparty_code,counterparty_id,purpose,doc_number,doc_no,account,currency,company_code";
      const q = [["select", cols], ["order", "op_date.desc,id.desc"]];
      if (st.companyCode) q.push(["company_code", "eq." + st.companyCode]);
      if (st.account) q.push(["account", "eq." + st.account]);
      if (st.counterpartyId) q.push(["counterparty_id", "eq." + st.counterpartyId]);
      if (st.bankDir) q.push(["direction", "eq." + st.bankDir]);
      if (st.from) q.push(["op_date", "gte." + st.from]);
      if (st.to) q.push(["op_date", "lte." + st.to]);

      const all = [];
      for (let start = 0; start < 5000; start += 1000) {
        const { data } = await Api.select("site_operations", q, { range: [start, start + 999] });
        if (!Array.isArray(data) || !data.length) break;
        all.push(...data);
        if (data.length < 1000) break;
      }
      if (!st.counterpartyId && st.counterpartyQuery.trim()) {
        const needle = st.counterpartyQuery.trim().toLowerCase();
        return all.filter((op) => [op.counterparty, op.counterparty_code, op.purpose].join(" ").toLowerCase().includes(needle));
      }
      return all;
    }

    async function runReconcile() {
      if (st.busy || !st.extracted || !st.extracted.items.length) return;
      st.busy = true;
      const btn = $("#rcRun");
      btn.disabled = true;
      btn.textContent = t("Сверяем с банком…", "Звіряємо з банком…", "Reconciling…");
      $("#rcUploadMsg").innerHTML = "";
      try {
        const bankOps = await fetchBankOperations();
        st.result = reconcileRows(bankOps, st.extracted.items, {
          toleranceDays: st.toleranceDays,
          dirMode: st.dirMode
        });
        st.filter = st.result.summary.diffCount > 0 ? "diff" : "all";
        st.search = "";
        const coObj = st.companies.find((c) => c.code === st.companyCode);
        saveHistory({
          at: new Date().toLocaleString(lang === "uk" ? "uk-UA" : "ru-RU", { dateStyle: "short", timeStyle: "short" }),
          company: coObj ? coObj.name : "",
          cp: st.counterpartyQuery.trim(),
          file: st.fileName || t("Вставленная таблица", "Вставлена таблиця", "Pasted table"),
          from: st.from,
          to: st.to,
          matched: st.result.summary.matchedCount,
          diffs: st.result.summary.diffCount
        });
        drawHistory();
        drawResults();
        toast(st.result.summary.diffCount
          ? t("Сверка готова: найдено расхождений — ", "Звірка готова: знайдено розбіжностей — ", "Done, mismatches: ") + st.result.summary.diffCount
          : t("Сверка готова: всё сошлось!", "Звірка готова: усе зійшлося!", "Done: everything matched!"));
      } catch (_) {
        $("#rcUploadMsg").innerHTML = `<div class="rc-err">${t("Не удалось загрузить банковские операции. Проверьте связь и попробуйте ещё раз.", "Не вдалося завантажити банківські операції. Перевірте зв’язок і спробуйте ще раз.", "Could not load bank operations.")}</div>`;
      } finally {
        st.busy = false;
        btn.disabled = !st.extracted || !st.extracted.items.length;
        btn.textContent = t("Сверить с банковской выпиской", "Звірити з банківською випискою", "Reconcile with bank statement");
      }
    }

    // Wire events
    const drop = $("#rcDrop"), fileInput = $("#rcFile");
    drop.onclick = () => fileInput.click();
    drop.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } };
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("drag"); };
    drop.ondragleave = () => drop.classList.remove("drag");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("drag"); if (e.dataTransfer?.files?.[0]) handleFile(e.dataTransfer.files[0]); };
    fileInput.onchange = () => { if (fileInput.files?.[0]) handleFile(fileInput.files[0]); fileInput.value = ""; };

    $("#rcParsePaste").onclick = () => {
      const txt = ($("#rcPaste").value || "").trim();
      if (!txt) return;
      const rows = parseDelimitedText(txt);
      if (!rows.length) {
        $("#rcUploadMsg").innerHTML = `<div class="rc-err">${t("Не удалось разобрать вставленный текст.", "Не вдалося розібрати вставлений текст.", "Could not parse pasted text.")}</div>`;
        return;
      }
      st.fileName = t("Вставленная таблица", "Вставлена таблиця", "Pasted table");
      st.sheets = [{ name: st.fileName, rows }];
      st.sheetIdx = 0;
      st.mapping = null;
      st.result = null;
      st.datesLocked = false;
      $("#rcFileBadge").innerHTML = `<span class="rc-file-badge">📋 ${esc(st.fileName)} (${rows.length})</span>`;
      $("#rcUploadMsg").innerHTML = "";
      drawMapping();
      drawResults();
    };

    $("#rcCompany").onchange = (e) => { st.companyCode = e.target.value; st.account = ""; drawAccounts(); };
    $("#rcAccount").onchange = (e) => { st.account = e.target.value; };
    $("#rcCpInput").oninput = (e) => {
      st.counterpartyQuery = e.target.value;
      const match = st.counterparties.find((c) => c.label === e.target.value || c.name === e.target.value);
      st.counterpartyId = match ? String(match.id) : "";
    };
    $("#rcFrom").onchange = (e) => { st.from = e.target.value; st.datesLocked = true; };
    $("#rcTo").onchange = (e) => { st.to = e.target.value; st.datesLocked = true; };
    $("#rcBankDir").onchange = (e) => { st.bankDir = e.target.value; };
    $("#rcTol").onchange = (e) => { st.toleranceDays = Number(e.target.value); };
    $("#rcDirMode").onchange = (e) => { st.dirMode = e.target.value; };
    $("#rcRun").onclick = runReconcile;
    $("#rcClear").onclick = () => {
      st.fileName = ""; st.sheets = []; st.mapping = null; st.extracted = null; st.result = null; st.datesLocked = false;
      $("#rcFileBadge").innerHTML = ""; $("#rcUploadMsg").innerHTML = ""; $("#rcPaste").value = "";
      drawMapping(); drawResults();
    };

    drawHistory();

    // Load companies, accounts, and counterparties from Adonai
    try {
      if (companiesReady) await companiesReady;
      const [coRes, balRes, cpRes] = await Promise.all([
        st.companies.length ? Promise.resolve({ data: st.companies }) : Api.select("site_companies", [["select", "code,name"], ["order", "name.asc"]]),
        Api.select("site_balances", [["select", "account,company_code,company,account_name,currency"], ["order", "company_code.asc,balance.desc.nullslast"]]),
        Api.select("site_counterparties", [["select", "id,name,code"], ["order", "last_op.desc.nullslast"]], { range: [0, 2999] })
      ]);
      if (!main.isConnected) return;
      st.companies = Array.isArray(coRes?.data) ? coRes.data : [];
      st.balances = Array.isArray(balRes?.data) ? balRes.data : [];
      st.counterparties = (Array.isArray(cpRes?.data) ? cpRes.data : []).map((c) => ({
        id: c.id, name: c.name || "", code: c.code || "",
        label: c.code ? `${c.name} (${c.code})` : (c.name || "")
      }));

      const coSel = $("#rcCompany");
      if (coSel) {
        coSel.innerHTML = `<option value="">${t("Все организации и ФОП", "Усі організації та ФОП", "All companies & FOPs")}</option>` +
          st.companies.map((c) => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join("");
      }
      drawAccounts();
      const dl = $("#rcCpList");
      if (dl) dl.innerHTML = st.counterparties.map((c) => `<option value="${esc(c.label)}"></option>`).join("");
    } catch (_) {
      const coSel = $("#rcCompany");
      if (coSel) coSel.innerHTML = `<option value="">${t("Все организации и ФОП", "Усі організації та ФОП", "All companies & FOPs")}</option>`;
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
