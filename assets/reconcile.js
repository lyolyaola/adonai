// Адонай — Акты сверок контрагентов и банковских выписок (локальный разбор + ИИ-помощник для 1С, PDF и расхождений).
(function (root) {
  "use strict";

  const HIST_KEY = "adonai.reconcile.history.v1";
  const MIN_YEAR = 2015;
  const MAX_YEAR = 2032;
  // Excel serial date bounds for 2015-01-01 (42005) .. 2032-12-31 (48578)
  const MIN_EXCEL_SERIAL = 42005;
  const MAX_EXCEL_SERIAL = 48578;

  const BANKS = {
    "305299": "ПриватБанк",
    "307770": "А-Банк",
    "334851": "ПУМБ",
    "320478": "Укргазбанк",
    "322001": "monobank",
    "300465": "Ощадбанк",
    "380805": "Райффайзен Банк",
    "300528": "ОТП Банк",
    "351005": "УкрСиббанк"
  };

  function bankOf(iban) {
    const s = String(iban || "");
    return BANKS[s.slice(4, 10)] || "Банк";
  }

  function ibanTail(iban) {
    const s = String(iban || "").trim();
    return s.length >= 4 ? "···" + s.slice(-4) : s;
  }

  // --- Pure parsing & reconciliation engine (also exported for Node tests) ---
  function validIsoDate(y, mo, da) {
    if (y < MIN_YEAR || y > MAX_YEAR || mo < 1 || mo > 12 || da < 1 || da > 31) return "";
    const d = new Date(Date.UTC(y, mo - 1, da));
    if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da) return "";
    return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(da).padStart(2, "0")}`;
  }

  function excelSerialToIso(num) {
    if (!Number.isFinite(num) || num < MIN_EXCEL_SERIAL || num > MAX_EXCEL_SERIAL) return "";
    const ms = Math.round((Math.floor(num) - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return "";
    return validIsoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  function parseDateValue(raw, allowSerial) {
    if (raw == null) return "";
    if (typeof raw === "number") return allowSerial ? excelSerialToIso(raw) : "";
    const s = String(raw).trim();
    if (!s) return "";
    if (/^\d{5}(?:\.\d+)?$/.test(s)) {
      return allowSerial ? excelSerialToIso(Number(s)) : "";
    }
    // ISO date YYYY-MM-DD (at start or embedded in text)
    let m = s.match(/(?:^|[^\d])(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[^\d]|$)/);
    if (m) {
      const iso = validIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
      if (iso) return iso;
    }
    // DD.MM.YYYY or DD.MM.YY (at start or embedded in 1C document description, e.g. "Оплата від 15.12.2026")
    m = s.match(/(?:^|[^\d])(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:[^\d]|$)/);
    if (m) {
      let y = Number(m[3]);
      if (m[3].length === 2) y += 2000;
      const iso = validIsoDate(y, Number(m[2]), Number(m[1]));
      if (iso) return iso;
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

  function normZipPath(name) {
    return String(name || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/^\.\//, "").toLowerCase();
  }

  function decodeXmlBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(u8.subarray(2));
    }
    if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(u8.subarray(2));
    }
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
      return new TextDecoder("utf-8").decode(u8.subarray(3));
    }
    return new TextDecoder("utf-8").decode(u8);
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
      const name = normZipPath(dec.decode(u8.subarray(ptr + 46, ptr + 46 + nameLen)));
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
    const siRe = /<(?:[a-z0-9]+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:[a-z0-9]+:)?si>)/gi;
    let m;
    while ((m = siRe.exec(xml)) !== null) {
      const inner = (m[1] || "").replace(/<(?:[a-z0-9]+:)?rPh\b[\s\S]*?<\/(?:[a-z0-9]+:)?rPh>/gi, "");
      const parts = [];
      const tRe = /<(?:[a-z0-9]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?t>/gi;
      let tm;
      while ((tm = tRe.exec(inner)) !== null) parts.push(decodeXmlEntities(tm[1]));
      out.push(parts.join(""));
    }
    return out;
  }

  function isDateFormatCode(formatCode) {
    const clean = decodeXmlEntities(formatCode || "")
      .replace(/"[^"]*"/g, "")
      .replace(/\[[^\]]*\]/g, "")
      .replace(/\\./g, "")
      .replace(/s\.0+/gi, "s");
    if (/[#0]/.test(clean)) return false;
    return /(?:yy|dd|mm)/i.test(clean) || /[dmy][^a-z]*[dmy]/i.test(clean);
  }

  function parseDateStyles(stylesXml) {
    const dateStyleIdx = new Set();
    if (!stylesXml) return dateStyleIdx;
    const customDateIds = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
    const nfRe = /<(?:[a-z0-9]+:)?numFmt\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:[a-z0-9]+:)?numFmt>)/gi;
    let m;
    while ((m = nfRe.exec(stylesXml)) !== null) {
      const idM = m[1].match(/numFmtId=["'](\d+)["']/i);
      const codeM = m[1].match(/formatCode=["']([^"']+)["']/i);
      if (idM && codeM && isDateFormatCode(codeM[1])) customDateIds.add(Number(idM[1]));
    }
    const xfsM = stylesXml.match(/<(?:[a-z0-9]+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?cellXfs>/i);
    if (xfsM) {
      const xfRe = /<(?:[a-z0-9]+:)?xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:[a-z0-9]+:)?xf>)/gi;
      let idx = 0, xm;
      while ((xm = xfRe.exec(xfsM[1])) !== null) {
        const nfId = xm[1].match(/numFmtId=["'](\d+)["']/i);
        if (nfId && customDateIds.has(Number(nfId[1]))) dateStyleIdx.add(idx);
        idx++;
      }
    }
    return dateStyleIdx;
  }

  function parseSheetXml(xml, shared, dateStyles) {
    const rows = [];
    const rowRe = /<(?:[a-z0-9]+:)?row\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?row>/gi;
    const cellRe = /<(?:[a-z0-9]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[a-z0-9]+:)?c>)/gi;
    let rm;
    while ((rm = rowRe.exec(xml)) !== null) {
      const r = [];
      let cm, seq = 0;
      while ((cm = cellRe.exec(rm[1])) !== null) {
        const attrs = cm[1] || "", body = cm[2] || "";
        const refM = attrs.match(/\br=["']([A-Za-z]+\d+)["']/);
        const col = refM ? colLettersToIndex(refM[1]) : seq;
        seq = col + 1;
        const tM = attrs.match(/\bt=["']([^"']+)["']/);
        const sM = attrs.match(/\bs=["'](\d+)["']/);
        const type = tM ? tM[1] : "";
        let val = "";
        if (type === "inlineStr" || /<(?:[a-z0-9]+:)?is\b/i.test(body)) {
          const ts = [];
          const tRe = /<(?:[a-z0-9]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?t>/gi;
          let tm;
          while ((tm = tRe.exec(body)) !== null) ts.push(decodeXmlEntities(tm[1]));
          val = ts.join("").trim();
        } else {
          const vm = body.match(/<(?:[a-z0-9]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?v>/i);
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

  function resolveXlTarget(tgt) {
    const clean = normZipPath(tgt).replace(/^(?:\.\.\/)+/, "");
    return clean.startsWith("xl/") ? clean : "xl/" + clean;
  }

  async function parseXlsxBuffer(buffer) {
    const files = await unzipEntries(buffer);
    const getText = (p) => {
      const k = normZipPath(p);
      return files.has(k) ? decodeXmlBytes(files.get(k)) : "";
    };
    const wbXml = getText("xl/workbook.xml");
    const relsXml = getText("xl/_rels/workbook.xml.rels");
    const relMap = new Map();
    let sharedPath = "xl/sharedstrings.xml";
    let stylesPath = "xl/styles.xml";
    const relRe = /<(?:[a-z0-9]+:)?Relationship\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:[a-z0-9]+:)?Relationship>)/gi;
    let rm;
    while ((rm = relRe.exec(relsXml)) !== null) {
      const idM = rm[1].match(/\bId=["']([^"']+)["']/i);
      const tgtM = rm[1].match(/\bTarget=["']([^"']+)["']/i);
      const typeM = rm[1].match(/\bType=["']([^"']+)["']/i);
      if (idM && tgtM) {
        const resolved = resolveXlTarget(tgtM[1]);
        relMap.set(idM[1], resolved);
        if (typeM && /\/sharedstrings$/i.test(typeM[1])) sharedPath = resolved;
        if (typeM && /\/styles$/i.test(typeM[1])) stylesPath = resolved;
      }
    }
    // Fallback lookup in case sharedStrings has an unusual filename inside xl/
    if (!files.has(sharedPath)) {
      for (const k of files.keys()) {
        if (/sharedstrings.*\.xml$/i.test(k)) { sharedPath = k; break; }
      }
    }
    const shared = files.has(sharedPath) ? parseSharedStrings(getText(sharedPath)) : [];
    const dateStyles = parseDateStyles(getText(stylesPath));

    const sheets = [];
    const shRe = /<(?:[a-z0-9]+:)?sheet\b([^>]*?)(?:\/>|>[\s\S]*?<\/(?:[a-z0-9]+:)?sheet>)/gi;
    let sm;
    while ((sm = shRe.exec(wbXml)) !== null) {
      const nameM = sm[1].match(/\bname=["']([^"']+)["']/i);
      const ridM = sm[1].match(/\b(?:[a-z0-9]+:)?id=["']([^"']+)["']/i);
      const target = ridM && relMap.has(ridM[1]) ? relMap.get(ridM[1]) : "";
      if (target && files.has(target)) {
        sheets.push({ name: decodeXmlEntities(nameM ? nameM[1] : "Лист"), rows: parseSheetXml(getText(target), shared, dateStyles) });
      }
    }
    if (!sheets.length) {
      for (const [k, v] of files.entries()) {
        if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(k)) {
          sheets.push({ name: k.split("/").pop().replace(/\.xml$/i, ""), rows: parseSheetXml(decodeXmlBytes(v), shared, dateStyles) });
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
    if (!rows || !rows.length) {
      return { headerRow: -1, headerLabels: [], date: -1, amount: -1, debit: -1, credit: -1, doc: -1, desc: -1, cp: -1, skipPatterns: [], colCount: 0 };
    }
    const colCount = Math.max(...rows.slice(0, 80).map((r) => r.length), 0);
    const matchers = {
      date: /^(?:дата|date|дата\s+док|дата\s+опер|дата\s+плат|період|период)/i,
      debit: /(?:дебет|\bдт\b|приход|прихід|надходж|зарахуван|поступлен)/i,
      credit: /(?:кредит|\bкт\b|расход|витрат|списан|видаток)/i,
      amount: /^(?:сума|сумма|amount|сума\s+грн|сумма\s+грн|платіж|платёж|оплата|оборот)/i,
      doc: /(?:№\s*док|номер\s*док|документ|реєстратор|регистратор|\bдок\b|\b№\b|номер|doc)/i,
      desc: /(?:признач|назнач|опис|коментар|комментар|зміст|содержан|деталі|детали|операці|операци)/i,
      cp: /(?:контрагент|платник|плательщик|отримувач|получатель|покупец|покупатель|постачальник|поставщик|клиент|клієнт|єдрпоу|едрпоу)/i
    };

    const scoreHeaderLine = (line) => {
      const map = { date: -1, amount: -1, debit: -1, credit: -1, doc: -1, desc: -1, cp: -1 };
      let hits = 0;
      for (let c = 0; c < line.length; c++) {
        const cell = String(line[c] || "").replace(/\s+/g, " ").trim();
        if (!cell || cell.length > 70) continue;
        if (map.date === -1 && matchers.date.test(cell)) { map.date = c; hits += 2; continue; }
        if (map.debit === -1 && matchers.debit.test(cell)) { map.debit = c; hits += 2; continue; }
        if (map.credit === -1 && matchers.credit.test(cell)) { map.credit = c; hits += 2; continue; }
        if (map.amount === -1 && matchers.amount.test(cell)) { map.amount = c; hits += 2; continue; }
        if (map.cp === -1 && matchers.cp.test(cell)) { map.cp = c; hits++; continue; }
        if (map.desc === -1 && matchers.desc.test(cell)) { map.desc = c; hits++; continue; }
        if (map.doc === -1 && matchers.doc.test(cell)) { map.doc = c; hits++; continue; }
      }
      return { map, hits };
    };

    const looksLikeDataRow = (line) => {
      if (!line) return false;
      for (const cell of line) {
        if (parseDateValue(cell, false)) return true;
        const k = parseAmountKopecks(cell);
        if (k !== null && k !== 0) return true;
      }
      return false;
    };

    let bestRow = -1, bestHits = 0, bestMap = null, bestLabels = [];
    const scanLimit = Math.min(rows.length, 40);
    for (let r = 0; r < scanLimit; r++) {
      const line = rows[r] || [];
      const single = scoreHeaderLine(line);
      if (single.hits > bestHits && (single.map.date !== -1 || single.map.amount !== -1 || single.map.debit !== -1 || single.map.credit !== -1)) {
        bestHits = single.hits;
        bestRow = r;
        bestMap = single.map;
        bestLabels = line.map((x) => String(x || "").trim());
      }
      if (r + 1 < scanLimit && single.hits >= 2 && !looksLikeDataRow(rows[r + 1])) {
        const nextLine = rows[r + 1] || [];
        const merged = [];
        const len = Math.max(line.length, nextLine.length);
        for (let c = 0; c < len; c++) {
          const a = String(line[c] || "").trim();
          const b = String(nextLine[c] || "").trim();
          merged[c] = b || a;
        }
        const comb = scoreHeaderLine(merged);
        if (comb.hits > bestHits && (comb.map.date !== -1 || comb.map.amount !== -1 || comb.map.debit !== -1 || comb.map.credit !== -1)) {
          bestHits = comb.hits;
          bestRow = r + 1;
          bestMap = comb.map;
          bestLabels = merged.map((v, c) => {
            const a = String(line[c] || "").trim();
            const b = String(nextLine[c] || "").trim();
            return a && b && a !== b ? `${a} / ${b}` : (b || a);
          });
        }
      }
    }

    const res = bestMap
      ? { headerRow: bestRow, headerLabels: bestLabels, ...bestMap, skipPatterns: [], colCount }
      : { headerRow: -1, headerLabels: [], date: -1, amount: -1, debit: -1, credit: -1, doc: -1, desc: -1, cp: -1, skipPatterns: [], colCount };

    const startData = res.headerRow >= 0 ? res.headerRow + 1 : 0;
    const sample = [];
    for (let i = startData; i < rows.length && sample.length < 120; i++) {
      const r = rows[i] || [];
      const joined = r.join(" ").trim();
      if (!joined || SUMMARY_RE.test(joined)) continue;
      sample.push(r);
    }

    if (res.date === -1) {
      let bestC = -1, bestN = 0;
      for (let c = 0; c < colCount; c++) {
        let n = 0;
        for (const r of sample) if (parseDateValue(r[c], false)) n++;
        if (n > bestN) { bestN = n; bestC = c; }
      }
      if (bestN >= 1) res.date = bestC;
    }

    if (res.amount === -1 && res.debit === -1 && res.credit === -1) {
      const numCols = [];
      for (let c = 0; c < colCount; c++) {
        if (c === res.date) continue;
        let n = 0, decBonus = 0;
        for (const r of sample) {
          const raw = String(r[c] || "").trim();
          if (!raw || parseDateValue(raw, false)) continue;
          if (/^\d{8,12}$/.test(raw)) continue;
          const val = parseAmountKopecks(raw);
          if (val !== null && val !== 0) {
            n++;
            if (/[.,]\d{1,2}$/.test(raw.replace(/[^\d.,]/g, ""))) decBonus++;
          }
        }
        if (n >= 1) numCols.push([c, n + decBonus]);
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
    const extraSkip = Array.isArray(mapping.skipPatterns)
      ? mapping.skipPatterns.map((p) => String(p || "").toLowerCase().trim()).filter((p) => p.length >= 3)
      : [];
    const items = [];
    let skippedSummary = 0, skippedInvalid = 0;
    for (let i = start; i < rows.length; i++) {
      const r = rows[i] || [];
      const joined = r.join(" ").trim();
      if (!joined) continue;
      const lower = joined.toLowerCase();
      if (SUMMARY_RE.test(joined) || (extraSkip.length && extraSkip.some((p) => lower.includes(p)))) {
        skippedSummary++;
        continue;
      }
      const date = mapping.date >= 0 ? parseDateValue(r[mapping.date], false) : "";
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

  function buildAiRowsSheet(aiRows) {
    const header = ["Дата", "Документ", "Контрагент", "Дебет", "Кредит", "Сумма", "Описание"];
    const rows = [header];
    for (const r of (aiRows || [])) {
      const amt = Number(r.amount);
      if (!r.date || !Number.isFinite(amt) || amt <= 0) continue;
      const amtStr = Math.abs(amt).toFixed(2);
      const d = String(r.dir || "").toUpperCase();
      rows.push([
        String(r.date),
        String(r.doc || ""),
        String(r.cp || ""),
        d === "D" ? amtStr : "",
        d === "C" ? amtStr : "",
        d === "D" || d === "C" ? "" : (d === "OUT" ? "-" + amtStr : amtStr),
        String(r.desc || "")
      ]);
    }
    const mapping = {
      headerRow: 0,
      headerLabels: header,
      date: 0,
      doc: 1,
      cp: 2,
      debit: 3,
      credit: 4,
      amount: 5,
      desc: 6,
      skipPatterns: [],
      colCount: 7
    };
    return { rows, mapping };
  }

  function dayDiff(isoA, isoB) {
    const a = Date.parse(isoA + "T00:00:00Z"), b = Date.parse(isoB + "T00:00:00Z");
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
    return Math.round((a - b) / 86400000);
  }

  function directionCompatible(bankDir, extDir, mode) {
    if (mode === "any" || !extDir) return true;
    if (mode === "mirror") {
      if (extDir === "C" || extDir === "OUT") return bankDir === "D";
      if (extDir === "D" || extDir === "IN") return bankDir === "C";
      return true;
    }
    if (mode === "direct") {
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
        company: op.company || "",
        account: op.account || "",
        account_name: op.account_name || "",
        counterparty: op.counterparty || "",
        counterparty_code: op.counterparty_code || "",
        purpose: op.purpose || "",
        doc_number: op.doc_number || "",
        doc_no: op.doc_no || "",
        currency: op.currency || "UAH"
      };
    }).filter((b) => b.date && b.amountKop > 0);

    const usedBank = new Set();
    const usedExt = new Set();
    const matched = [];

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

  // Deterministic kopeck-exact hints for split payments, wide date shifts, and bank fees
  const FEE_RE = /(?:комісі|комисс|рко|обслугов|тариф|еквайр|эквайр|смс-?інф|смс-?инф|плата\s+за\s+переказ|плата\s+за\s+обслуг)/i;

  function findSmartHints(result) {
    if (!result || !Array.isArray(result.rows)) {
      return { wideDateShifts: [], splitPayments: [], likelyFees: { count: 0, totalKop: 0, sample: [] } };
    }
    const bankOnly = result.rows.filter((r) => r.status === "bank_only" && r.bank).map((r) => r.bank);
    const extOnly = result.rows.filter((r) => r.status === "ext_only" && r.ext).map((r) => r.ext);

    // 1. Likely bank fees
    const feeOps = bankOnly.filter((b) => FEE_RE.test(b.purpose || "") || FEE_RE.test(b.counterparty || ""));
    const likelyFees = {
      count: feeOps.length,
      totalKop: feeOps.reduce((s, b) => s + b.amountKop, 0),
      sample: feeOps.slice(0, 8).map((b) => ({
        date: b.date, amount: +(b.amountKop / 100).toFixed(2), purpose: (b.purpose || "").slice(0, 90)
      }))
    };

    // 2. Wide date shifts (exact same kopecks, 4..45 days apart)
    const wideDateShifts = [];
    const usedB = new Set(), usedE = new Set();
    for (let ei = 0; ei < extOnly.length && wideDateShifts.length < 10; ei++) {
      const e = extOnly[ei];
      let bestBi = -1, bestDelta = 999;
      for (let bi = 0; bi < bankOnly.length; bi++) {
        if (usedB.has(bi)) continue;
        const b = bankOnly[bi];
        if (b.amountKop !== e.amountKop) continue;
        const delta = Math.abs(dayDiff(b.date, e.date));
        if (delta >= 4 && delta <= 45 && delta < bestDelta) {
          bestDelta = delta;
          bestBi = bi;
        }
      }
      if (bestBi >= 0) {
        usedE.add(ei);
        usedB.add(bestBi);
        const b = bankOnly[bestBi];
        wideDateShifts.push({
          amount: +(e.amountKop / 100).toFixed(2),
          bankDate: b.date,
          fileDate: e.date,
          dayDelta: dayDiff(b.date, e.date),
          bankCp: b.counterparty.slice(0, 60),
          fileRow: e.idx
        });
      }
    }

    // 3. Exact-kopeck 2-to-1 and 3-to-1 split payments (within ±14 days)
    const splitPayments = [];
    const bPool = bankOnly.slice(0, 80);
    const ePool = extOnly.slice(0, 80);
    const spUsedB = new Set(usedB);
    const spUsedE = new Set(usedE);

    // 2 bank payments = 1 file row
    for (let ei = 0; ei < ePool.length && splitPayments.length < 8; ei++) {
      if (spUsedE.has(ei)) continue;
      const e = ePool[ei];
      let found = null;
      for (let i = 0; i < bPool.length && !found; i++) {
        if (spUsedB.has(i) || bPool[i].amountKop >= e.amountKop) continue;
        if (Math.abs(dayDiff(bPool[i].date, e.date)) > 14) continue;
        const need = e.amountKop - bPool[i].amountKop;
        for (let j = i + 1; j < bPool.length; j++) {
          if (spUsedB.has(j) || bPool[j].amountKop !== need) continue;
          if (Math.abs(dayDiff(bPool[j].date, e.date)) > 14) continue;
          found = [i, j];
          break;
        }
      }
      if (found) {
        spUsedE.add(ei);
        found.forEach((k) => spUsedB.add(k));
        splitPayments.push({
          kind: "bank_split_to_file",
          total: +(e.amountKop / 100).toFixed(2),
          fileDate: e.date,
          fileRow: e.idx,
          parts: found.map((k) => ({ date: bPool[k].date, amount: +(bPool[k].amountKop / 100).toFixed(2), cp: bPool[k].counterparty.slice(0, 50) }))
        });
      }
    }

    // 2 file rows = 1 bank payment
    for (let bi = 0; bi < bPool.length && splitPayments.length < 10; bi++) {
      if (spUsedB.has(bi)) continue;
      const b = bPool[bi];
      let found = null;
      for (let i = 0; i < ePool.length && !found; i++) {
        if (spUsedE.has(i) || ePool[i].amountKop >= b.amountKop) continue;
        if (Math.abs(dayDiff(ePool[i].date, b.date)) > 14) continue;
        const need = b.amountKop - ePool[i].amountKop;
        for (let j = i + 1; j < ePool.length; j++) {
          if (spUsedE.has(j) || ePool[j].amountKop !== need) continue;
          if (Math.abs(dayDiff(ePool[j].date, b.date)) > 14) continue;
          found = [i, j];
          break;
        }
      }
      if (found) {
        spUsedB.add(bi);
        found.forEach((k) => spUsedE.add(k));
        splitPayments.push({
          kind: "file_split_to_bank",
          total: +(b.amountKop / 100).toFixed(2),
          bankDate: b.date,
          bankCp: b.counterparty.slice(0, 50),
          parts: found.map((k) => ({ date: ePool[k].date, amount: +(ePool[k].amountKop / 100).toFixed(2), fileRow: ePool[k].idx }))
        });
      }
    }

    return { wideDateShifts, splitPayments, likelyFees };
  }

  root.adonaiReconcileEngine = {
    bankOf, ibanTail, isDateFormatCode, excelSerialToIso, parseDateValue, parseAmountKopecks, decodeBytes,
    parseDelimitedText, parseSpreadsheetXmlText, parseHtmlTableText,
    parseXlsxBuffer, parseUploadedFile, detectColumns, extractExternalRows, buildAiRowsSheet,
    reconcileRows, findSmartHints
  };

  // --- UI Component ---
  if (typeof document === "undefined") return;

  function arrayBufferToBase64(buf) {
    const u8 = new Uint8Array(buf);
    let bin = "";
    const step = 0x8000;
    for (let i = 0; i < u8.length; i += step) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + step));
    }
    return btoa(bin);
  }

  async function prepareDocumentPayload(file) {
    const name = file.name || "document";
    const ext = name.toLowerCase().split(".").pop() || "";
    const isPdf = file.type === "application/pdf" || ext === "pdf";
    if (isPdf) {
      if (file.size > 6.5 * 1024 * 1024) throw new Error("pdf_too_large");
      const buf = await file.arrayBuffer();
      return { name, media_type: "application/pdf", data: arrayBufferToBase64(buf) };
    }
    // Image file: compress/resize nicely if larger than 1.2 MB so mobile photos upload fast
    const mime = ["image/png", "image/jpeg", "image/webp"].includes(file.type)
      ? file.type
      : (ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg");
    if (file.size <= 1.2 * 1024 * 1024) {
      const buf = await file.arrayBuffer();
      return { name, media_type: mime, data: arrayBufferToBase64(buf) };
    }
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("img_read_failed"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("img_decode_failed"));
        img.onload = () => {
          const maxSide = 1900;
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
          const b64 = dataUrl.split(",")[1] || "";
          resolve({ name, media_type: "image/jpeg", data: b64 });
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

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

    const formatAccountLabel = (b) => {
      const bank = bankOf(b.account);
      const kind = b.account_name ? ` · ${b.account_name}` : "";
      const tail = ibanTail(b.account);
      const cur = b.currency && b.currency !== "UAH" ? ` (${b.currency})` : "";
      return `${bank}${kind} · ${tail}${cur}`;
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
      fileKind: "",
      sheets: [],
      sheetIdx: 0,
      mapping: null,
      extracted: null,
      aiFileNote: "",
      aiStructBusy: false,
      aiDocBusy: false,
      result: null,
      resultHints: null,
      resultContext: null,
      aiExplain: null,
      aiExplainBusy: false,
      aiExplainErr: "",
      filter: "diff",
      search: "",
      busy: false
    };

    function loadHistory() {
      try {
        const arr = JSON.parse(localStorage.getItem(HIST_KEY) || "[]");
        return Array.isArray(arr) ? arr : [];
      } catch (_) { return []; }
    }
    function saveHistory(entry) {
      const list = [entry, ...loadHistory()].slice(0, 10);
      try { localStorage.setItem(HIST_KEY, JSON.stringify(list)); } catch (_) {}
    }

    function selectedCompanyName() {
      if (!st.companyCode) return "";
      const co = st.companies.find((c) => c.code === st.companyCode);
      return co ? co.name : st.companyCode;
    }

    function selectedAccountName() {
      if (!st.companyCode) return "";
      if (st.account) {
        const acc = st.balances.find((b) => b.account === st.account);
        return acc ? formatAccountLabel(acc) : `${bankOf(st.account)} · ${ibanTail(st.account)}`;
      }
      const list = st.balances.filter((b) => b.company_code === st.companyCode);
      return list.length > 1
        ? t(`Все счета (${list.length})`, `Усі рахунки (${list.length})`, `All accounts (${list.length})`)
        : list.length === 1 ? formatAccountLabel(list[0]) : t("Все счета", "Усі рахунки", "All accounts");
    }

    function aiErrorText(code) {
      if (code === "not_allowed" || code === "auth") return t("Нет доступа к ИИ-помощнику. Попробуйте обновить страницу и войти снова.", "Немає доступу до ШІ-помічника. Оновіть сторінку та увійдіть знову.", "No access to AI assistant.");
      if (code === "file_size" || code === "pdf_too_large") return t("Файл слишком большой для чтения ИИ (максимум ~6 МБ).", "Файл завеликий для читання ШІ (максимум ~6 МБ).", "File is too large for AI reading (max ~6 MB).");
      if (code === "file_type") return t("Поддерживаются PDF и картинки JPG, PNG, WebP.", "Підтримуються PDF та зображення JPG, PNG, WebP.", "Supported: PDF, JPG, PNG, WebP.");
      return t("ИИ-помощник сейчас временно занят. Попробуйте нажать ещё раз через несколько секунд.", "ШІ-помічник зараз тимчасово зайнятий. Спробуйте натиснути ще раз за кілька секунд.", "AI assistant is temporarily busy. Please try again in a few seconds.");
    }

    main.innerHTML = `<section class="rc fade-in">
      <div class="page-head">
        <div>
          <h1 class="page-title">${t("Акты сверок", "Акти звірок", "Reconciliation")}</h1>
          <div class="page-sub">${t("Сверьте отчёт из 1С, акт контрагента (Excel, PDF или фото) с банковской выпиской конкретного ФОП или организации.", "Звірте звіт із 1С, акт контрагента (Excel, PDF чи фото) з банківською випискою конкретного ФОП чи організації.", "Match a 1C report or counterparty act (Excel, PDF, or photo) against a company's bank statement.")}</div>
        </div>
      </div>

      <div class="rc-card" id="rcStep1">
        <h2 class="rc-step-title"><span class="rc-step-num">1</span>${t("Выберите организацию / ФОП и банковский счёт", "Оберіть організацію / ФОП та банківський рахунок", "Choose company / FOP and bank account")}</h2>
        <div class="rc-grid">
          <label class="rc-field">${t("Организация / ФОП *", "Організація / ФОП *", "Company / FOP *")}
            <select class="select" id="rcCompany"><option value="">${t("Загружаем список…", "Завантажуємо список…", "Loading…")}</option></select>
          </label>
          <label class="rc-field">${t("Банковский счёт", "Банківський рахунок", "Bank account")}
            <select class="select" id="rcAccount" disabled><option value="">${t("Сначала выберите организацию / ФОП", "Спочатку оберіть організацію / ФОП", "Select company first")}</option></select>
          </label>
          <label class="rc-field">${t("Период банковской выписки", "Період банківської виписки", "Bank statement period")}
            <div class="rc-dates">
              <input class="input" type="date" id="rcFrom" value="${esc(st.from)}">
              <input class="input" type="date" id="rcTo" value="${esc(st.to)}">
            </div>
          </label>
          <label class="rc-field">${t("Контрагент (если нужен только один)", "Контрагент (якщо потрібен лише один)", "Counterparty (optional)")}
            <input class="input" id="rcCpInput" list="rcCpList" placeholder="${t("Все контрагенты", "Усі контрагенти", "All counterparties")}">
            <datalist id="rcCpList"></datalist>
          </label>
        </div>
        <details class="rc-details">
          <summary>${t("Дополнительные настройки сверки (допуск по дате, приход/расход)", "Додаткові налаштування звірки (допуск за датою, прихід/витрата)", "Advanced matching options")}</summary>
          <div class="rc-grid rc-grid-mt">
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
        </details>
      </div>

      <div class="rc-card" id="rcStep2">
        <h2 class="rc-step-title"><span class="rc-step-num">2</span>${t("Загрузите отчёт из 1С, Excel, PDF или фото акта", "Завантажте звіт із 1С, Excel, PDF або фото акта", "Upload 1C report, Excel, PDF, or photo")}</h2>
        <div class="rc-drop" id="rcDrop" tabindex="0" role="button">
          <div class="rc-drop-title">${t("Нажмите, чтобы выбрать файл, или перетащите его сюда", "Натисніть, щоб обрати файл, або перетягніть його сюди", "Click to choose a file or drop it here")}</div>
          <div class="rc-drop-sub">${t("Таблицы из 1С и Excel (.xlsx, .htm, .txt, .csv), а также PDF и фото/сканы актов (их прочитает ИИ).", "Таблиці з 1С і Excel (.xlsx, .htm, .txt, .csv), а також PDF і фото/скани актів (їх прочитає ШІ).", "1C & Excel tables (.xlsx, .htm, .txt, .csv), plus PDF & photos (read by AI).")}</div>
          <div id="rcFileBadge"></div>
        </div>
        <input type="file" id="rcFile" accept=".xlsx,.csv,.txt,.tsv,.xls,.xml,.html,.htm,.pdf,.png,.jpg,.jpeg,.webp" hidden>
        <details class="rc-details" id="rcPasteDetails">
          <summary>${t("Или скопируйте таблицу из Excel / 1С и вставьте текстом", "Або скопіюйте таблицю з Excel / 1С і вставте текстом", "Or paste rows from clipboard")}</summary>
          <textarea class="input rc-paste-area" id="rcPaste" placeholder="${t("Выделите строки в Excel или 1С, нажмите Ctrl+C и вставьте сюда (Ctrl+V)…", "Виділіть рядки в Excel або 1С, натисніть Ctrl+C і вставте сюди (Ctrl+V)…", "Copy rows and paste here…")}"></textarea>
          <div class="rc-row-actions">
            <button type="button" class="btn" id="rcParsePaste">${t("Разобрать вставленную таблицу", "Розібрати вставлену таблицю", "Parse pasted table")}</button>
          </div>
        </details>
        <div id="rcUploadMsg"></div>
        <div id="rcMappingBox"></div>
        <div class="rc-row-actions">
          <button type="button" class="btn btn-primary" id="rcRun" disabled>${t("Сверить с банковской выпиской", "Звірити з банківською випискою", "Reconcile with bank statement")}</button>
          <button type="button" class="btn rc-ai-btn" id="rcAiStructure" hidden>${t("✨ Разобрать таблицу с ИИ", "✨ Розібрати таблицю з ШІ", "✨ Parse table with AI")}</button>
          <button type="button" class="btn" id="rcClear" hidden>${t("Загрузить другой файл", "Завантажити інший файл", "Clear file")}</button>
        </div>
      </div>

      <div id="rcResultBox"></div>

      <div class="rc-card" id="rcHistCard">
        <h2 class="rc-step-title">${t("Недавние сверки", "Нещодавні звірки", "Recent reconciliations")}</h2>
        <div class="rc-history" id="rcHistory"></div>
      </div>
    </section>`;

    const $ = (s) => main.querySelector(s);

    function updateButtons() {
      const runBtn = $("#rcRun");
      const aiBtn = $("#rcAiStructure");
      const clearBtn = $("#rcClear");
      const hasSheets = st.sheets.length > 0;
      const hasRows = Boolean(st.extracted && st.extracted.items.length > 0);
      if (runBtn) runBtn.disabled = st.busy || st.aiStructBusy || st.aiDocBusy || !hasRows;
      if (clearBtn) clearBtn.hidden = !hasSheets && !st.aiDocBusy;
      if (aiBtn) {
        const showAiStruct = hasSheets && st.fileKind !== "ai_document";
        aiBtn.hidden = !showAiStruct;
        aiBtn.disabled = st.aiStructBusy || st.busy;
        aiBtn.textContent = st.aiStructBusy
          ? t("✨ ИИ изучает шапку файла…", "✨ ШІ вивчає шапку файлу…", "✨ AI analyzing table…")
          : t("✨ Разобрать таблицу с ИИ", "✨ Розібрати таблицю з ШІ", "✨ Parse table with AI");
      }
    }

    function drawHistory() {
      const box = $("#rcHistory");
      if (!box) return;
      const list = loadHistory();
      if (!list.length) {
        box.innerHTML = `<p class="rc-hint">${t("Здесь появятся итоги ваших сверок.", "Тут з’являться підсумки ваших звірок.", "Your completed reconciliations will appear here.")}</p>`;
        return;
      }
      box.innerHTML = list.map((h) => `<div class="rc-hist-item">
        <div><b>${esc(h.company || t("Организация не указана", "Організацію не вказано", "No company"))}</b>${h.account ? " · " + esc(h.account) : ""}${h.cp ? " · " + esc(h.cp) : ""}<div class="rc-hist-meta">${esc(h.file)} · ${esc(fmtDate(h.from))} — ${esc(fmtDate(h.to))} · ${esc(h.at)}</div></div>
        <div><span class="rc-badge ${h.diffs ? "ext_only" : "matched"}">${h.diffs ? t("Расхождений: ", "Розбіжностей: ", "Mismatches: ") + h.diffs : t("Всё сошлось ✓", "Усе зійшлося ✓", "All matched ✓")}</span> <span class="rc-hist-meta">${t("Сошлось", "Зійшлося", "Matched")}: ${h.matched}</span></div>
      </div>`).join("");
    }

    function drawAccounts() {
      const sel = $("#rcAccount");
      if (!sel) return;
      if (!st.companyCode) {
        sel.disabled = true;
        sel.innerHTML = `<option value="">${t("Сначала выберите организацию / ФОП", "Спочатку оберіть організацію / ФОП", "Select company first")}</option>`;
        st.account = "";
        return;
      }
      const list = st.balances.filter((b) => b.company_code === st.companyCode);
      sel.disabled = false;
      if (list.length === 1) {
        st.account = list[0].account;
        sel.innerHTML = `<option value="${esc(list[0].account)}" selected>${esc(formatAccountLabel(list[0]))}</option>`;
        return;
      }
      if (!list.some((b) => b.account === st.account)) st.account = "";
      sel.innerHTML = `<option value="">${t(`Все счета этой организации (${list.length})`, `Усі рахунки цієї організації (${list.length})`, `All company accounts (${list.length})`)}</option>` +
        list.map((b) => `<option value="${esc(b.account)}"${st.account === b.account ? " selected" : ""}>${esc(formatAccountLabel(b))}</option>`).join("");
    }

    function drawMapping() {
      const box = $("#rcMappingBox");
      if (!box) return;
      if (!st.sheets.length) {
        box.innerHTML = "";
        updateButtons();
        return;
      }
      const sheet = st.sheets[st.sheetIdx] || st.sheets[0];
      const rows = sheet.rows || [];
      if (!st.mapping) st.mapping = detectColumns(rows);
      st.extracted = extractExternalRows(rows, st.mapping);
      updateButtons();

      const items = st.extracted.items;
      let minDate = "", maxDate = "", totalKop = 0;
      if (items.length) {
        const dates = items.map((x) => x.date).sort();
        minDate = dates[0];
        maxDate = dates[dates.length - 1];
        totalKop = items.reduce((s, x) => s + x.amountKop, 0);
        if (!st.datesLocked) {
          st.from = shiftDate(minDate, -3);
          st.to = shiftDate(maxDate, 3);
          $("#rcFrom").value = st.from;
          $("#rcTo").value = st.to;
        }
      }

      const headerLine = st.mapping.headerLabels?.length
        ? st.mapping.headerLabels
        : (st.mapping.headerRow >= 0 ? rows[st.mapping.headerRow] : []);
      const firstDataRow = rows[st.mapping.headerRow >= 0 ? st.mapping.headerRow + 1 : 0] || [];
      const colOpts = (selected) => {
        let html = `<option value="-1">${t("— не использовать —", "— не використовувати —", "— none —")}</option>`;
        for (let c = 0; c < st.mapping.colCount; c++) {
          const sample = String(headerLine[c] || firstDataRow[c] || "").slice(0, 32);
          html += `<option value="${c}"${selected === c ? " selected" : ""}>${t("Колонка", "Стовпець", "Col")} ${c + 1}${sample ? " · " + esc(sample) : ""}</option>`;
        }
        return html;
      };

      const rawPreviewRows = rows.slice(Math.max(0, st.mapping.headerRow), Math.max(0, st.mapping.headerRow) + 6);
      const sheetSel = st.sheets.length > 1
        ? `<label class="rc-field">${t("Лист Excel", "Аркуш Excel", "Excel sheet")}<select class="select" id="rcSheet">${st.sheets.map((s, i) => `<option value="${i}"${i === st.sheetIdx ? " selected" : ""}>${esc(s.name)} (${s.rows.length})</option>`).join("")}</select></label>`
        : "";

      const parsedPreview = items.length
        ? `<div class="rc-preview-title">${t("Проверьте первые строки, как они прочитались из файла:", "Перевірте перші рядки, як вони прочиталися з файлу:", "Preview of parsed rows:")}</div>
           <div class="rc-preview-wrap"><table class="rc-preview">
             <thead><tr>
               <th>${t("Строка", "Рядок", "Row")}</th>
               <th>${t("Дата", "Дата", "Date")}</th>
               <th>${t("Сумма", "Сума", "Amount")}</th>
               <th>${t("Документ / описание", "Документ / опис", "Document / note")}</th>
             </tr></thead>
             <tbody>${items.slice(0, 5).map((it) => `<tr>
               <td>${it.idx}</td>
               <td><b>${esc(fmtDate(it.date))}</b></td>
               <td><b>${esc(fmtKop(it.amountKop))} ₴</b>${it.dir ? " · " + esc(it.dir === "D" ? "Дт" : it.dir === "C" ? "Кт" : it.dir === "IN" ? "+" : "−") : ""}</td>
               <td>${esc([it.doc, it.cp, it.desc].filter(Boolean).join(" · ") || "—")}</td>
             </tr>`).join("")}</tbody>
           </table></div>`
        : "";

      const aiNoteBlock = st.aiFileNote
        ? `<div class="rc-ai-note"><b>✨ ${t("ИИ-помощник:", "ШІ-помічник:", "AI assistant:")}</b> ${esc(st.aiFileNote)}</div>`
        : "";

      box.innerHTML = `<div class="rc-mapping">
        ${aiNoteBlock}
        <div class="${items.length ? "rc-ok-note" : "rc-err"}">
          ${items.length
            ? `${t("Из файла прочитано операций:", "З файлу прочитано операцій:", "Parsed rows:")} <b>${items.length}</b> · ${t("даты:", "дати:", "dates:")} <b>${esc(fmtDate(minDate))} — ${esc(fmtDate(maxDate))}</b> · ${t("сумма:", "сума:", "total:")} <b>${esc(fmtKop(totalKop))} ₴</b>` +
              (st.extracted.skippedSummary ? ` (${t("пропущено итогов/сальдо:", "пропущено підсумків/сальдо:", "skipped summary:")} ${st.extracted.skippedSummary})` : "")
            : t("Автоматически не нашлись даты и суммы. Нажмите «✨ Разобрать таблицу с ИИ» ниже — ИИ сам найдёт нужные колонки.", "Автоматично не знайшлися дати й суми. Натисніть «✨ Розібрати таблицю з ШІ» нижче — ШІ сам знайде потрібні стовпці.", "Could not detect columns automatically. Click «Parse table with AI» below.")}
        </div>
        ${parsedPreview}
        ${st.fileKind !== "ai_document" ? `<details class="rc-details">
          <summary>${t("Поправить выбор колонок вручную", "Виправити вибір стовпців вручну", "Adjust columns manually")}</summary>
          <div class="rc-grid rc-grid-mt">
            ${sheetSel}
            <label class="rc-field">${t("Колонка «Дата»", "Стовпець «Дата»", "Date column")}<select class="select" data-col="date">${colOpts(st.mapping.date)}</select></label>
            <label class="rc-field">${t("Колонка «Сумма» (одна)", "Стовпець «Сума» (один)", "Single Amount")}<select class="select" data-col="amount">${colOpts(st.mapping.amount)}</select></label>
            <label class="rc-field">${t("Колонка «Дебет / Приход»", "Стовпець «Дебет / Прихід»", "Debit / In")}<select class="select" data-col="debit">${colOpts(st.mapping.debit)}</select></label>
            <label class="rc-field">${t("Колонка «Кредит / Расход»", "Стовпець «Кредит / Витрата»", "Credit / Out")}<select class="select" data-col="credit">${colOpts(st.mapping.credit)}</select></label>
            <label class="rc-field">${t("№ документа", "№ документа", "Doc number")}<select class="select" data-col="doc">${colOpts(st.mapping.doc)}</select></label>
            <label class="rc-field">${t("Назначение / описание", "Призначення / опис", "Description")}<select class="select" data-col="desc">${colOpts(st.mapping.desc)}</select></label>
            <label class="rc-field">${t("Контрагент в файле", "Контрагент у файлі", "Counterparty")}<select class="select" data-col="cp">${colOpts(st.mapping.cp)}</select></label>
          </div>
          ${rawPreviewRows.length ? `<div class="rc-preview-wrap"><table class="rc-preview"><tbody>${rawPreviewRows.map((r, ri) =>
            `<tr>${Array.from({ length: Math.min(st.mapping.colCount, 12) }, (_, c) => ri === 0 && st.mapping.headerRow >= 0 ? `<th>${esc(r[c] || "")}</th>` : `<td>${esc(r[c] || "")}</td>`).join("")}</tr>`
          ).join("")}</tbody></table></div>` : ""}
        </details>` : ""}
      </div>`;

      const shEl = $("#rcSheet");
      if (shEl) shEl.onchange = () => { st.sheetIdx = Number(shEl.value); st.mapping = null; st.aiFileNote = ""; st.datesLocked = false; drawMapping(); };
      box.querySelectorAll("[data-col]").forEach((sel) => {
        sel.onchange = () => {
          st.mapping[sel.dataset.col] = Number(sel.value);
          st.datesLocked = false;
          drawMapping();
        };
      });
    }

    async function runAiStructure() {
      if (st.aiStructBusy || !st.sheets.length) return;
      const sheet = st.sheets[st.sheetIdx] || st.sheets[0];
      const rows = sheet.rows || [];
      if (!rows.length) return;
      st.aiStructBusy = true;
      updateButtons();
      $("#rcUploadMsg").innerHTML = `<div class="rc-ai-note">✨ ${t("ИИ изучает шапку и первые строки таблицы (все остальные строки остаются у вас на устройстве)…", "ШІ вивчає шапку та перші рядки таблиці (усі інші рядки залишаються у вас на пристрої)…", "AI is inspecting the header and sample rows…")}</div>`;
      try {
        const colCount = Math.min(20, Math.max(...rows.slice(0, 60).map((r) => r.length), 1));
        const sampleRows = rows.slice(0, 35).map((r) =>
          Array.from({ length: colCount }, (_, c) => String(r[c] || "").slice(0, 120))
        );
        const res = await Api.fn("reconcile-ai", {
          mode: "structure",
          fileName: st.fileName,
          sheetName: sheet.name,
          totalRows: rows.length,
          colCount,
          sampleRows,
          lang
        });
        if (!res || !res.ok || !res.mapping) {
          $("#rcUploadMsg").innerHTML = `<div class="rc-err">${esc(aiErrorText(res?.error))}</div>`;
          return;
        }
        const m = res.mapping;
        const hdr = m.headerRow >= 0 && rows[m.headerRow] ? rows[m.headerRow].map((x) => String(x || "").trim()) : [];
        st.mapping = {
          headerRow: m.headerRow,
          headerLabels: hdr,
          date: m.date,
          amount: m.amount,
          debit: m.debit,
          credit: m.credit,
          doc: m.doc,
          desc: m.desc,
          cp: m.cp,
          skipPatterns: Array.isArray(res.skipPatterns) ? res.skipPatterns : [],
          colCount
        };
        if (res.dirMode && ["any", "mirror", "direct"].includes(res.dirMode)) {
          st.dirMode = res.dirMode;
          const dm = $("#rcDirMode");
          if (dm) dm.value = res.dirMode;
        }
        st.aiFileNote = res.summary || t("ИИ настроил колонки файла.", "ШІ налаштував стовпці файлу.", "AI configured the table columns.");
        st.datesLocked = false;
        $("#rcUploadMsg").innerHTML = "";
        drawMapping();
        toast(t("ИИ разобрал структуру файла!", "ШІ розібрав структуру файлу!", "AI parsed file structure!"));
      } catch (_) {
        $("#rcUploadMsg").innerHTML = `<div class="rc-err">${esc(aiErrorText("failed"))}</div>`;
      } finally {
        st.aiStructBusy = false;
        updateButtons();
      }
    }

    function statusLabel(row) {
      if (row.status === "matched") return t("Сошлось ✓", "Зійшлося ✓", "Matched ✓");
      if (row.status === "date_shift") {
        const d = row.dayDelta > 0 ? "+" + row.dayDelta : String(row.dayDelta);
        return t("Сошлось (сдвиг ", "Зійшлося (зсув ", "Matched (shift ") + d + " " + t("дн.)", "дн.)", "d)");
      }
      if (row.status === "ext_only") return t("Нет в банке", "Немає в банку", "Missing in bank");
      return t("Нет в файле", "Немає у файлі", "Missing in file");
    }

    function filteredResultRows() {
      if (!st.result) return [];
      const q = st.search.trim().toLowerCase();
      return st.result.rows.filter((r) => {
        if (st.filter === "diff" && r.status !== "ext_only" && r.status !== "bank_only") return false;
        if (st.filter === "matched_all" && r.status !== "matched" && r.status !== "date_shift") return false;
        if (st.filter === "ext_only" && r.status !== "ext_only") return false;
        if (st.filter === "bank_only" && r.status !== "bank_only") return false;
        if (!q) return true;
        const hay = [
          r.bank?.date, r.bank?.company, r.bank?.account, r.bank?.counterparty, r.bank?.purpose, r.bank?.doc_number, r.bank ? fmtKop(r.bank.amountKop) : "",
          r.ext?.date, r.ext?.cp, r.ext?.desc, r.ext?.doc, r.ext ? fmtKop(r.ext.amountKop) : ""
        ].join(" ").toLowerCase();
        return hay.includes(q);
      });
    }

    function exportResultCsv(onlyDiff) {
      if (!st.result) return;
      const rows = onlyDiff ? st.result.rows.filter((r) => r.status === "ext_only" || r.status === "bank_only") : st.result.rows;
      const escCsv = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
      const head = [
        t("Статус", "Статус", "Status"),
        t("Организация / ФОП", "Організація / ФОП", "Company / FOP"),
        t("Счёт (банк)", "Рахунок (банк)", "Bank account"),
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
        const bAcc = r.bank ? `${bankOf(r.bank.account)} ${ibanTail(r.bank.account)}` : "";
        lines.push([
          statusLabel(r),
          r.bank?.company || st.resultContext?.company || "",
          bAcc,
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

    async function runAiExplain() {
      if (st.aiExplainBusy || !st.result) return;
      st.aiExplainBusy = true;
      st.aiExplainErr = "";
      drawResults();
      try {
        const s = st.result.summary;
        const bankOnly = st.result.rows
          .filter((r) => r.status === "bank_only" && r.bank)
          .slice(0, 40)
          .map((r) => ({
            date: r.bank.date,
            amount: +(r.bank.amountKop / 100).toFixed(2),
            side: r.bank.direction === "C" ? "приход" : "расход",
            cp: (r.bank.counterparty || "").slice(0, 60),
            doc: (r.bank.doc_number || "").slice(0, 30),
            purpose: (r.bank.purpose || "").slice(0, 100)
          }));
        const extOnly = st.result.rows
          .filter((r) => r.status === "ext_only" && r.ext)
          .slice(0, 40)
          .map((r) => ({
            row: r.ext.idx,
            date: r.ext.date,
            amount: +(r.ext.amountKop / 100).toFixed(2),
            side: r.ext.dir || "",
            cp: (r.ext.cp || "").slice(0, 60),
            doc: (r.ext.doc || "").slice(0, 30),
            desc: (r.ext.desc || "").slice(0, 100)
          }));
        const res = await Api.fn("reconcile-ai", {
          mode: "explain",
          lang,
          context: st.resultContext,
          summary: {
            bankCount: s.bankCount,
            bankInUah: +(s.bankInKop / 100).toFixed(2),
            bankOutUah: +(s.bankOutKop / 100).toFixed(2),
            fileCount: s.extCount,
            fileTotalUah: +(s.extTotalKop / 100).toFixed(2),
            matchedCount: s.matchedCount,
            shiftCount: s.shiftCount,
            fileOnlyCount: s.extOnlyCount,
            fileOnlyUah: +(s.extOnlyKop / 100).toFixed(2),
            bankOnlyCount: s.bankOnlyCount,
            bankOnlyUah: +(s.bankOnlyKop / 100).toFixed(2)
          },
          hints: st.resultHints || {},
          bankOnly,
          extOnly
        });
        if (!res || !res.ok) {
          st.aiExplainErr = aiErrorText(res?.error);
        } else {
          st.aiExplain = res;
        }
      } catch (_) {
        st.aiExplainErr = aiErrorText("failed");
      } finally {
        st.aiExplainBusy = false;
        drawResults();
      }
    }

    function renderAiExplainPanel() {
      if (st.aiExplainBusy) {
        return `<div class="rc-ai-card">✨ ${t("ИИ изучает расхождения (проверяет разбитые платежи, комиссии, сдвиги дат)…", "ШІ аналізує розбіжності (перевіряє розбиті платежі, комісії, зсуви дат)…", "AI is analyzing discrepancies…")}</div>`;
      }
      if (st.aiExplainErr) {
        return `<div class="rc-err">${esc(st.aiExplainErr)}</div>`;
      }
      if (!st.aiExplain) return "";
      const a = st.aiExplain;
      const icons = { split: "🧩", fee: "🏦", date_shift: "📅", direction: "⇄", missing_in_bank: "📄", missing_in_file: "💳", other: "💡" };
      return `<div class="rc-ai-card">
        <div class="rc-ai-head">✨ ${t("Разбор расхождений от ИИ", "Розбір розбіжностей від ШІ", "AI Discrepancy Summary")}</div>
        ${a.overview ? `<p class="rc-ai-overview">${esc(a.overview)}</p>` : ""}
        ${a.groups?.length ? `<div class="rc-ai-groups">${a.groups.map((g) => `<div class="rc-ai-group">
          <div class="rc-ai-group-title">${icons[g.kind] || "💡"} ${esc(g.title)}</div>
          <div class="rc-ai-group-body">${esc(g.details)}</div>
        </div>`).join("")}</div>` : ""}
        ${a.nextSteps?.length ? `<div class="rc-ai-steps-wrap">
          <div class="rc-ai-steps-title">${t("Что проверить дальше:", "Що перевірити далі:", "Next steps:")}</div>
          <ul class="rc-ai-steps">${a.nextSteps.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        </div>` : ""}
      </div>`;
    }

    function drawResults() {
      const box = $("#rcResultBox");
      if (!box) return;
      if (!st.result) { box.innerHTML = ""; return; }
      const s = st.result.summary;
      const ctx = st.resultContext || {};
      const hints = st.resultHints || { wideDateShifts: [], splitPayments: [], likelyFees: { count: 0 } };
      const rows = filteredResultRows();
      const tabs = [
        ["diff", t("Расхождения", "Розбіжності", "Mismatches"), s.diffCount],
        ["ext_only", t("Нет в банке", "Немає в банку", "Not in bank"), s.extOnlyCount],
        ["bank_only", t("Нет в файле", "Немає у файлі", "Not in file"), s.bankOnlyCount],
        ["matched_all", t("Сошлись", "Зійшлися", "Matched"), s.matchedCount]
      ];
      const deltaKop = s.bankTotalKop - s.extTotalKop;
      const quickHintParts = [];
      if (hints.splitPayments.length) quickHintParts.push(t("разбитые платежи: ", "розбиті платежі: ", "split payments: ") + hints.splitPayments.length);
      if (hints.wideDateShifts.length) quickHintParts.push(t("совпадения с другим днём: ", "збіги в інший день: ", "wide date shifts: ") + hints.wideDateShifts.length);
      if (hints.likelyFees.count) quickHintParts.push(t("похоже на комиссии банка: ", "схоже на комісії банку: ", "likely bank fees: ") + hints.likelyFees.count);

      box.innerHTML = `
        <div class="rc-context-bar">
          <div class="rc-context-item"><span>${t("Организация / ФОП:", "Організація / ФОП:", "Company / FOP:")}</span> <b>${esc(ctx.company || "—")}</b></div>
          <div class="rc-context-item"><span>${t("Счёт:", "Рахунок:", "Account:")}</span> <b>${esc(ctx.account || "—")}</b></div>
          <div class="rc-context-item"><span>${t("Период:", "Період:", "Period:")}</span> <b>${esc(fmtDate(ctx.from))} — ${esc(fmtDate(ctx.to))}</b></div>
          ${ctx.cp ? `<div class="rc-context-item"><span>${t("Контрагент:", "Контрагент:", "Counterparty:")}</span> <b>${esc(ctx.cp)}</b></div>` : ""}
          <div class="rc-context-item"><span>${t("Файл:", "Файл:", "File:")}</span> <b>${esc(ctx.file || "—")}</b></div>
        </div>
        <div class="rc-metrics">
          <div class="rc-metric">
            <span class="rc-metric-lbl">${t("В банке (выписка)", "У банку (виписка)", "Bank statement")}</span>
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
            <span class="rc-metric-sub">${esc(fmtKop(s.matchedKop))} ₴${s.shiftCount ? ` · ${t("сдвиг даты", "зсув дати", "date shift")}: ${s.shiftCount}` : ""}</span>
          </div>
          <div class="rc-metric ${s.diffCount ? "bad" : "good"}">
            <span class="rc-metric-lbl">${t("Расхождения", "Розбіжності", "Discrepancies")}</span>
            <span class="rc-metric-val">${s.diffCount}</span>
            <span class="rc-metric-sub">${t("Нет в банке", "Немає в банку", "File only")}: ${esc(fmtKop(s.extOnlyKop))} · ${t("Нет в файле", "Немає у файлі", "Bank only")}: ${esc(fmtKop(s.bankOnlyKop))}</span>
          </div>
        </div>
        ${renderAiExplainPanel()}
        <div class="rc-card">
          <div class="rc-res-tools">
            <div class="rc-tabs">${tabs.map(([k, lbl, cnt]) => `<button type="button" class="rc-tab" data-f="${k}" aria-pressed="${st.filter === k}">${esc(lbl)}<span class="rc-tab-cnt">${cnt}</span></button>`).join("")}</div>
            <input type="search" class="input" id="rcSearch" value="${esc(st.search)}" placeholder="${t("Поиск по сумме, дате, контрагенту…", "Пошук за сумою, датою, контрагентом…", "Search amount, date, party…")}">
          </div>
          <div class="rc-row-actions rc-row-actions-top">
            ${s.diffCount ? `<button type="button" class="btn rc-ai-btn" id="rcAiExplain"${st.aiExplainBusy ? " disabled" : ""}>${st.aiExplainBusy ? t("✨ Разбираем…", "✨ Розбираємо…", "✨ Analyzing…") : t("✨ Разобрать расхождения с ИИ", "✨ Розібрати розбіжності з ШІ", "✨ Explain mismatches with AI")}</button>` : ""}
            <button type="button" class="btn" id="rcExportDiff">${t("Скачать расхождения в Excel", "Завантажити розбіжності в Excel", "Download mismatches (CSV)")}</button>
            <button type="button" class="rc-link-btn" id="rcExportAll">${t("или скачать всю сверку целиком", "або завантажити всю звірку повністю", "or download full report")}</button>
            <span class="rc-hint">${t("Разница итогов (банк − файл):", "Різниця підсумків (банк − файл):", "Difference (bank − file):")} <b>${deltaKop >= 0 ? "+" : "−"}${esc(fmtKop(Math.abs(deltaKop)))} ₴</b></span>
          </div>
          ${quickHintParts.length && !st.aiExplain ? `<div class="rc-quick-hint">💡 ${t("Найдены зацепки — ", "Знайдено підказки — ", "Clues found — ")}${esc(quickHintParts.join(" · "))}.</div>` : ""}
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
                   <div class="rc-bank-tag">${esc(r.bank.company || ctx.company || "")}${r.bank.account ? " · " + esc(bankOf(r.bank.account)) + " " + esc(ibanTail(r.bank.account)) : ""}</div>
                   <div class="rc-cell-sub"><b>${esc(r.bank.counterparty)}</b></div>
                   <div class="rc-cell-sub">${esc(r.bank.purpose)}</div>`
                : `<span class="rc-cell-sub">— ${t("не найдено в выписке", "не знайдено у виписці", "not in bank")}</span>`}</td>
              <td>${r.ext
                ? `<div class="rc-cell-main">${esc(fmtKop(r.ext.amountKop))} ₴${r.ext.dir ? " · " + esc(r.ext.dir === "D" ? "Дт" : r.ext.dir === "C" ? "Кт" : r.ext.dir === "IN" ? "+" : "−") : ""}</div>
                   <div class="rc-cell-sub">${esc(fmtDate(r.ext.date))}${r.ext.doc ? " · № " + esc(r.ext.doc) : ""} · ${t("стр.", "ряд.", "row")} ${r.ext.idx}</div>
                   ${r.ext.cp ? `<div class="rc-cell-sub"><b>${esc(r.ext.cp)}</b></div>` : ""}
                   ${r.ext.desc ? `<div class="rc-cell-sub">${esc(r.ext.desc)}</div>` : ""}`
                : `<span class="rc-cell-sub">— ${t("не найдено в файле", "не знайдено у файлі", "not in file")}</span>`}</td>
            </tr>`).join("")}</tbody>
          </table></div>${rows.length > 400 ? `<p class="rc-hint">${t("Показаны первые 400 строк. Полный список — в выгрузке для Excel.", "Показано перші 400 рядків. Повний список — у вивантаженні для Excel.", "Showing first 400 rows. Download CSV for full list.")}</p>` : ""}`
          : `<p class="rc-ok-note">${st.filter === "diff" ? t("Расхождений не найдено — все строки сошлись!", "Розбіжностей не знайдено — усі рядки зійшлися!", "No discrepancies found!") : t("По этому фильтру строк нет.", "За цим фільтром рядків немає.", "No matching rows.")}</p>`}
        </div>`;

      box.querySelectorAll(".rc-tab").forEach((b) => {
        b.onclick = () => { st.filter = b.dataset.f; drawResults(); };
      });
      const se = $("#rcSearch");
      if (se) se.oninput = () => { st.search = se.value; drawResults(); const el = $("#rcSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };
      const ed = $("#rcExportDiff"); if (ed) ed.onclick = () => exportResultCsv(true);
      const ea = $("#rcExportAll"); if (ea) ea.onclick = () => exportResultCsv(false);
      const aiEx = $("#rcAiExplain"); if (aiEx) aiEx.onclick = runAiExplain;
    }

    async function handleFile(file) {
      if (!file) return;
      $("#rcUploadMsg").innerHTML = "";
      st.aiFileNote = "";
      st.aiExplain = null;
      st.aiExplainErr = "";
      const ext = (file.name || "").toLowerCase().split(".").pop() || "";
      const isDocAi = file.type === "application/pdf" || /^image\/(png|jpeg|webp)$/.test(file.type || "") || ["pdf", "png", "jpg", "jpeg", "webp"].includes(ext);

      if (isDocAi) {
        st.fileName = file.name;
        st.fileKind = "ai_document";
        st.sheets = [];
        st.mapping = null;
        st.extracted = null;
        st.result = null;
        st.aiDocBusy = true;
        $("#rcFileBadge").innerHTML = `<span class="rc-file-badge">📄 ${esc(file.name)}</span>`;
        drawMapping();
        drawResults();
        $("#rcUploadMsg").innerHTML = `<div class="rc-ai-note">✨ ${t("ИИ читает ваш PDF / фото акта сверки (обычно 5–15 секунд)…", "ШІ читає ваш PDF / фото акта звірки (зазвичай 5–15 секунд)…", "AI is reading your PDF / photo…")}</div>`;
        try {
          const payload = await prepareDocumentPayload(file);
          const res = await Api.fn("reconcile-ai", { mode: "document", file: payload, lang });
          if (!res || !res.ok || !Array.isArray(res.rows)) {
            $("#rcUploadMsg").innerHTML = `<div class="rc-err">${esc(aiErrorText(res?.error))}</div>`;
            return;
          }
          if (!res.rows.length) {
            $("#rcUploadMsg").innerHTML = `<div class="rc-err">${t("ИИ прочитал файл, но не нашёл в нём строк с датами и суммами. Попробуйте более чёткое фото или выгрузку в Excel.", "ШІ прочитав файл, але не знайшов у ньому рядків із датами та сумами. Спробуйте чіткіше фото або Excel.", "No operation rows found in document.")}</div>`;
            return;
          }
          const built = buildAiRowsSheet(res.rows);
          st.sheets = [{ name: file.name, rows: built.rows }];
          st.sheetIdx = 0;
          st.mapping = built.mapping;
          st.datesLocked = false;
          if (res.dirMode && ["any", "mirror", "direct"].includes(res.dirMode)) {
            st.dirMode = res.dirMode;
            const dm = $("#rcDirMode");
            if (dm) dm.value = res.dirMode;
          }
          st.aiFileNote = res.summary || t("Документ прочитан с помощью ИИ.", "Документ прочитано за допомогою ШІ.", "Document read by AI.");
          $("#rcUploadMsg").innerHTML = "";
          drawMapping();
          toast(t("ИИ прочитал документ: строк — ", "ШІ прочитав документ: рядків — ", "AI read rows: ") + res.rows.length);
        } catch (e) {
          $("#rcUploadMsg").innerHTML = `<div class="rc-err">${esc(aiErrorText(e && e.message))}</div>`;
        } finally {
          st.aiDocBusy = false;
          updateButtons();
        }
        return;
      }

      try {
        const buf = await file.arrayBuffer();
        const parsed = await parseUploadedFile(file.name, buf);
        if (!parsed.sheets.length || !parsed.sheets.some((s) => s.rows.length)) {
          $("#rcUploadMsg").innerHTML = `<div class="rc-err">${t("Файл пустой или не содержит табличных строк.", "Файл порожній або не містить табличних рядків.", "File is empty or has no rows.")}</div>`;
          return;
        }
        st.fileName = file.name;
        st.fileKind = parsed.kind;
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
          ? t("Это старый формат Excel (.xls). Сохраните отчёт в 1С как «Аркуш Excel2007 (*.xlsx)», «Документ HTML (*.htm)» или PDF — либо скопируйте строки и вставьте текстом ниже.", "Це старий формат Excel (.xls). Збережіть звіт у 1С як «Аркуш Excel2007 (*.xlsx)», «Документ HTML (*.htm)» або PDF — або скопіюйте рядки і вставте текстом нижче.", "Legacy binary .xls is not supported. Save as .xlsx, .htm, or PDF, or paste rows below.")
          : t("Не удалось прочитать файл. Сохраните его из 1С как .xlsx, .htm или PDF — либо вставьте строки текстом ниже.", "Не вдалося прочитати файл. Збережіть його з 1С як .xlsx, .htm або PDF — або вставте рядки текстом нижче.", "Could not read file. Try .xlsx, .htm, or PDF.");
        $("#rcUploadMsg").innerHTML = `<div class="rc-err">${esc(msg)}</div>`;
      }
    }

    async function fetchBankOperations() {
      const cols = "id,op_date,direction,amount,income,expense,company,account,account_name,counterparty,counterparty_code,counterparty_id,purpose,doc_number,doc_no,currency,company_code";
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
      if (!st.companyCode) {
        $("#rcUploadMsg").innerHTML = `<div class="rc-err">${t("Сначала выберите конкретную организацию или ФОП в шаге 1 (наверху), чтобы не смешивать чужие счета.", "Спочатку оберіть конкретну організацію або ФОП у кроці 1 (зверху), щоб не змішувати чужі рахунки.", "Please select a company or FOP in step 1 first.")}</div>`;
        const coSel = $("#rcCompany");
        if (coSel) { coSel.focus(); coSel.scrollIntoView({ behavior: "smooth", block: "center" }); }
        return;
      }
      st.busy = true;
      st.aiExplain = null;
      st.aiExplainErr = "";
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
        st.resultHints = findSmartHints(st.result);
        st.resultContext = {
          company: selectedCompanyName(),
          account: selectedAccountName(),
          from: st.from,
          to: st.to,
          cp: st.counterpartyQuery.trim(),
          file: st.fileName || t("Вставленная таблица", "Вставлена таблиця", "Pasted table")
        };
        st.filter = st.result.summary.diffCount > 0 ? "diff" : "matched_all";
        st.search = "";
        saveHistory({
          at: new Date().toLocaleString(lang === "uk" ? "uk-UA" : "ru-RU", { dateStyle: "short", timeStyle: "short" }),
          company: st.resultContext.company,
          account: st.resultContext.account,
          cp: st.resultContext.cp,
          file: st.resultContext.file,
          from: st.from,
          to: st.to,
          matched: st.result.summary.matchedCount,
          diffs: st.result.summary.diffCount
        });
        drawHistory();
        drawResults();
        toast(st.result.summary.diffCount
          ? t("Сверка готова: расхождений — ", "Звірка готова: розбіжностей — ", "Done, mismatches: ") + st.result.summary.diffCount
          : t("Сверка готова: всё сошлось!", "Звірка готова: усе зійшлося!", "Done: everything matched!"));
      } catch (_) {
        $("#rcUploadMsg").innerHTML = `<div class="rc-err">${t("Не удалось загрузить банковские операции. Проверьте связь и попробуйте ещё раз.", "Не вдалося завантажити банківські операції. Перевірте зв’язок і спробуйте ще раз.", "Could not load bank operations.")}</div>`;
      } finally {
        st.busy = false;
        updateButtons();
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
      st.fileKind = "paste";
      st.sheets = [{ name: st.fileName, rows }];
      st.sheetIdx = 0;
      st.mapping = null;
      st.aiFileNote = "";
      st.result = null;
      st.aiExplain = null;
      st.datesLocked = false;
      $("#rcFileBadge").innerHTML = `<span class="rc-file-badge">📋 ${esc(st.fileName)} (${rows.length})</span>`;
      $("#rcUploadMsg").innerHTML = "";
      drawMapping();
      drawResults();
    };

    $("#rcCompany").onchange = (e) => { st.companyCode = e.target.value; st.account = ""; $("#rcUploadMsg").innerHTML = ""; drawAccounts(); };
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
    $("#rcAiStructure").onclick = runAiStructure;
    $("#rcClear").onclick = () => {
      st.fileName = ""; st.fileKind = ""; st.sheets = []; st.mapping = null; st.extracted = null;
      st.aiFileNote = ""; st.result = null; st.resultHints = null; st.resultContext = null;
      st.aiExplain = null; st.aiExplainErr = ""; st.datesLocked = false;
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
        if (st.companies.length === 1) {
          st.companyCode = st.companies[0].code;
          coSel.innerHTML = `<option value="${esc(st.companies[0].code)}" selected>${esc(st.companies[0].name)}</option>`;
        } else {
          coSel.innerHTML = `<option value="">${t("— Выберите организацию или ФОП —", "— Оберіть організацію або ФОП —", "— Select company or FOP —")}</option>` +
            st.companies.map((c) => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join("");
        }
      }
      drawAccounts();
      const dl = $("#rcCpList");
      if (dl) dl.innerHTML = st.counterparties.map((c) => `<option value="${esc(c.label)}"></option>`).join("");
    } catch (_) {
      const coSel = $("#rcCompany");
      if (coSel) coSel.innerHTML = `<option value="">${t("— Не удалось загрузить список —", "— Не вдалося завантажити список —", "— Failed to load list —")}</option>`;
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
