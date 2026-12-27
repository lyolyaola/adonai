// Адонай — Журнал и документ «Акт сверки взаиморасчётов» в формате 1С
// (сохранение в базе Адоная, согласование, печать/PDF по стандарту, сканы подписанных актов, локальный разбор 1С/Excel и ИИ-помощник).
(function (root) {
  "use strict";

  const MIN_YEAR = 2015;
  const MAX_YEAR = 2032;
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

  // --- Pure parsing, 1C accounting & reconciliation engine (exported for Node tests) ---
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
    if (/^\d{5}(?:\.\d+)?$/.test(s)) return allowSerial ? excelSerialToIso(Number(s)) : "";
    let m = s.match(/(?:^|[^\d])(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[^\d]|$)/);
    if (m) {
      const iso = validIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
      if (iso) return iso;
    }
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
    if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder("utf-16le").decode(u8.subarray(2));
    if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder("utf-16be").decode(u8.subarray(2));
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) return new TextDecoder("utf-8").decode(u8.subarray(3));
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
      desc: /(?:признач|назнач|опис|коментар|комментар|зміст|содержан|деталі|детали|операці|операци|представлен)/i,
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
      let dir = "", amountKop = null, debitKop = 0, creditKop = 0;
      if (mapping.debit >= 0 || mapping.credit >= 0) {
        const dKop = mapping.debit >= 0 ? parseAmountKopecks(r[mapping.debit]) : null;
        const cKop = mapping.credit >= 0 ? parseAmountKopecks(r[mapping.credit]) : null;
        if (dKop && Math.abs(dKop) > 0) { dir = "D"; amountKop = Math.abs(dKop); debitKop = amountKop; }
        else if (cKop && Math.abs(cKop) > 0) { dir = "C"; amountKop = Math.abs(cKop); creditKop = amountKop; }
      }
      if (amountKop === null && mapping.amount >= 0) {
        const aKop = parseAmountKopecks(r[mapping.amount]);
        if (aKop !== null && aKop !== 0) {
          dir = aKop > 0 ? "IN" : "OUT";
          amountKop = Math.abs(aKop);
          if (aKop > 0) debitKop = amountKop;
          else creditKop = amountKop;
        }
      }
      if (!date || amountKop === null || amountKop === 0) { skippedInvalid++; continue; }
      const doc = mapping.doc >= 0 ? String(r[mapping.doc] || "").trim() : "";
      const desc = mapping.desc >= 0 ? String(r[mapping.desc] || "").trim() : "";
      const cp = mapping.cp >= 0 ? String(r[mapping.cp] || "").trim() : "";
      items.push({ idx: i + 1, date, amountKop, debitKop, creditKop, dir, doc, desc, cp });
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
    return {
      rows,
      mapping: { headerRow: 0, headerLabels: header, date: 0, doc: 1, cp: 2, debit: 3, credit: 4, amount: 5, desc: 6, skipPatterns: [], colCount: 7 }
    };
  }

  // Convert bank operations into standardized 1C Act rows ({date, doc, desc, cp, debitKop, creditKop, account, company, currency})
  function bankOpsToActRows(bankOps, mode) {
    return (bankOps || []).map((op) => {
      const amtKop = Math.round(Math.abs(Number(op.amount ?? (op.direction === "C" ? op.income : op.expense) ?? 0)) * 100);
      const isIncome = (op.direction || (Number(op.income || 0) > 0 ? "C" : "D")) === "C";
      // In "bank" mode (счёт 311): Приход (+) = Дебет, Расход (−) = Кредит.
      // In "counterparty" mode (счета 631/361): Наша оплата (Расход −) = Дебет, Поступление от контрагента (Приход +) = Кредит.
      const toDebit = mode === "counterparty" ? !isIncome : isIncome;
      return {
        bankId: op.id || null,
        date: String(op.op_date || "").slice(0, 10),
        doc: op.doc_number ? `Пл. дор. №${op.doc_number}` : (op.doc_no ? `№${op.doc_no}` : (isIncome ? "Надходження на рахунок" : "Списання з рахунку")),
        docNumber: op.doc_number || String(op.doc_no || ""),
        cp: op.counterparty || "",
        desc: op.purpose || "",
        debitKop: toDebit ? amtKop : 0,
        creditKop: toDebit ? 0 : amtKop,
        bankDir: isIncome ? "C" : "D",
        company: op.company || "",
        account: op.account || "",
        currency: op.currency || "UAH"
      };
    }).filter((r) => r.date && (r.debitKop > 0 || r.creditKop > 0))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  // Compute exact 1C Act balances & discrepancy (matches Ukrainian 1C Акт звірки formula to the kopeck!)
  function computeActTotals({ openingOurKop = 0, openingExtKop = 0, ourRows = [], extRows = [], mode = "bank", dirMode = "any" }) {
    const oOur = Math.round(Number(openingOurKop) || 0);
    const oExt = Math.round(Number(openingExtKop) || 0);
    const ourDebitKop = ourRows.reduce((s, r) => s + Math.max(0, Math.round(Number(r.debitKop) || 0)), 0);
    const ourCreditKop = ourRows.reduce((s, r) => s + Math.max(0, Math.round(Number(r.creditKop) || 0)), 0);
    const extDebitKop = extRows.reduce((s, r) => s + Math.max(0, Math.round(Number(r.debitKop) || 0)), 0);
    const extCreditKop = extRows.reduce((s, r) => s + Math.max(0, Math.round(Number(r.creditKop) || 0)), 0);
    const closingOurKop = oOur + ourDebitKop - ourCreditKop;
    const closingExtKop = oExt + extDebitKop - extCreditKop;
    const mirrored = dirMode === "mirror" || (mode === "counterparty" && dirMode !== "direct");
    const diffKop = mirrored ? (closingOurKop + closingExtKop) : (closingOurKop - closingExtKop);
    return {
      openingOurKop: oOur,
      openingExtKop: oExt,
      ourDebitKop,
      ourCreditKop,
      extDebitKop,
      extCreditKop,
      closingOurKop,
      closingExtKop,
      diffKop,
      mirrored
    };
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
    const bDoc = normText(bank.doc_number || bank.doc_no || bank.doc || "");
    const eDoc = normText(ext.doc || "");
    if (bDoc && eDoc && (bDoc === eDoc || bDoc.includes(eDoc) || eDoc.includes(bDoc))) score += 5;
    const bCp = normText(bank.counterparty || bank.cp || "");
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
      const amt = op.amountKop != null
        ? Math.round(Math.abs(Number(op.amountKop)))
        : Math.round(Math.abs(Number(op.amount ?? (op.direction === "C" ? op.income : op.expense) ?? 0)) * 100);
      return {
        _i: i,
        id: op.id ?? op.bankId ?? i,
        date: String(op.op_date || op.date || "").slice(0, 10),
        amountKop: amt,
        direction: op.direction || op.bankDir || (Number(op.income || op.debitKop || 0) > 0 ? "C" : "D"),
        debitKop: op.debitKop ?? 0,
        creditKop: op.creditKop ?? 0,
        company: op.company || "",
        account: op.account || "",
        account_name: op.account_name || "",
        counterparty: op.counterparty || op.cp || "",
        counterparty_code: op.counterparty_code || "",
        purpose: op.purpose || op.desc || "",
        doc_number: op.doc_number || op.docNumber || op.doc || "",
        doc_no: op.doc_no || "",
        currency: op.currency || "UAH"
      };
    }).filter((b) => b.date && b.amountKop > 0);

    const extItems = (extRows || []).map((e, i) => {
      const amt = e.amountKop != null
        ? Math.round(Math.abs(Number(e.amountKop)))
        : Math.max(Math.round(Math.abs(Number(e.debitKop) || 0)), Math.round(Math.abs(Number(e.creditKop) || 0)));
      const dir = e.dir || ((e.debitKop || 0) > 0 ? "D" : (e.creditKop || 0) > 0 ? "C" : "");
      return {
        idx: e.idx || e.srcRow || (i + 1),
        date: String(e.date || "").slice(0, 10),
        amountKop: amt,
        debitKop: e.debitKop ?? (dir === "D" || dir === "IN" ? amt : 0),
        creditKop: e.creditKop ?? (dir === "C" || dir === "OUT" ? amt : 0),
        dir,
        doc: e.doc || "",
        desc: e.desc || "",
        cp: e.cp || ""
      };
    }).filter((e) => e.date && e.amountKop > 0);

    const usedBank = new Set();
    const usedExt = new Set();
    const matched = [];

    for (let maxD = 0; maxD <= tolerance; maxD++) {
      const candidates = [];
      for (let ei = 0; ei < extItems.length; ei++) {
        if (usedExt.has(ei)) continue;
        const ext = extItems[ei];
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
          dayDelta: dayDiff(bankItems[c.bi].date, extItems[c.ei].date),
          bank: bankItems[c.bi],
          ext: extItems[c.ei]
        });
      }
    }

    const extOnly = [];
    for (let ei = 0; ei < extItems.length; ei++) {
      if (!usedExt.has(ei)) extOnly.push({ status: "ext_only", dayDelta: null, bank: null, ext: extItems[ei] });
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
        extCount: extItems.length,
        extTotalKop: sumKop(extItems, (e) => e.amountKop),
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

  const FEE_RE = /(?:комісі|комисс|рко|обслугов|тариф|еквайр|эквайр|смс-?інф|смс-?инф|плата\s+за\s+переказ|плата\s+за\s+обслуг)/i;

  function findSmartHints(result) {
    if (!result || !Array.isArray(result.rows)) {
      return { wideDateShifts: [], splitPayments: [], likelyFees: { count: 0, totalKop: 0, sample: [] } };
    }
    const bankOnly = result.rows.filter((r) => r.status === "bank_only" && r.bank).map((r) => r.bank);
    const extOnly = result.rows.filter((r) => r.status === "ext_only" && r.ext).map((r) => r.ext);

    const feeOps = bankOnly.filter((b) => FEE_RE.test(b.purpose || "") || FEE_RE.test(b.counterparty || ""));
    const likelyFees = {
      count: feeOps.length,
      totalKop: feeOps.reduce((s, b) => s + b.amountKop, 0),
      sample: feeOps.slice(0, 8).map((b) => ({
        date: b.date, amount: +(b.amountKop / 100).toFixed(2), purpose: (b.purpose || "").slice(0, 90)
      }))
    };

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
        if (delta >= 4 && delta <= 45 && delta < bestDelta) { bestDelta = delta; bestBi = bi; }
      }
      if (bestBi >= 0) {
        usedE.add(ei); usedB.add(bestBi);
        const b = bankOnly[bestBi];
        wideDateShifts.push({
          amount: +(e.amountKop / 100).toFixed(2), bankDate: b.date, fileDate: e.date,
          dayDelta: dayDiff(b.date, e.date), bankCp: (b.counterparty || "").slice(0, 60), fileRow: e.idx
        });
      }
    }

    const splitPayments = [];
    const bPool = bankOnly.slice(0, 80);
    const ePool = extOnly.slice(0, 80);
    const spUsedB = new Set(usedB);
    const spUsedE = new Set(usedE);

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
          found = [i, j]; break;
        }
      }
      if (found) {
        spUsedE.add(ei); found.forEach((k) => spUsedB.add(k));
        splitPayments.push({
          kind: "bank_split_to_file", total: +(e.amountKop / 100).toFixed(2), fileDate: e.date, fileRow: e.idx,
          parts: found.map((k) => ({ date: bPool[k].date, amount: +(bPool[k].amountKop / 100).toFixed(2), cp: (bPool[k].counterparty || "").slice(0, 50) }))
        });
      }
    }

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
          found = [i, j]; break;
        }
      }
      if (found) {
        spUsedB.add(bi); found.forEach((k) => spUsedE.add(k));
        splitPayments.push({
          kind: "file_split_to_bank", total: +(b.amountKop / 100).toFixed(2), bankDate: b.date, bankCp: (b.counterparty || "").slice(0, 50),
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
    bankOpsToActRows, computeActTotals, reconcileRows, findSmartHints
  };

  // --- UI Component ---
  if (typeof document === "undefined") return;

  function arrayBufferToBase64(buf) {
    const u8 = new Uint8Array(buf);
    let bin = "";
    const step = 0x8000;
    for (let i = 0; i < u8.length; i += step) bin += String.fromCharCode.apply(null, u8.subarray(i, i + step));
    return btoa(bin);
  }

  async function prepareDocumentPayload(file) {
    const name = file.name || "document";
    const ext = name.toLowerCase().split(".").pop() || "";
    if (file.type === "application/pdf" || ext === "pdf") {
      if (file.size > 6.5 * 1024 * 1024) throw new Error("pdf_too_large");
      return { name, media_type: "application/pdf", data: arrayBufferToBase64(await file.arrayBuffer()) };
    }
    const mime = ["image/png", "image/jpeg", "image/webp"].includes(file.type)
      ? file.type : (ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg");
    if (file.size <= 1.2 * 1024 * 1024) {
      return { name, media_type: mime, data: arrayBufferToBase64(await file.arrayBuffer()) };
    }
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("img_read_failed"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("img_decode_failed"));
        img.onload = () => {
          const scale = Math.min(1, 1900 / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve({ name, media_type: "image/jpeg", data: (canvas.toDataURL("image/jpeg", 0.85).split(",")[1] || "") });
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  root.adonaiReconcile = async function (main, { Api, esc, money, isoToday, lang, companies, companiesReady, toast }) {
    const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
    const fmtDate = (iso) => iso ? iso.slice(0, 10).split("-").reverse().join(".") : "—";
    const fmtShortDate = (iso) => {
      if (!iso) return "";
      const p = iso.slice(0, 10).split("-");
      return p.length === 3 ? `${p[2]}.${p[1]}.${p[0].slice(2)}` : iso;
    };
    const fmtKop = (k) => money((k || 0) / 100);
    const fmtSignedKop = (k) => (k < 0 ? "−" : "") + fmtKop(Math.abs(k || 0));
    const kopToInput = (k) => k ? (k / 100).toFixed(2).replace(".", ",") : "";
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

    function blankAct() {
      const today = isoToday();
      return {
        id: null,
        doc_number: "",
        doc_date: today,
        mode: "bank",
        company_code: st.companies.length === 1 ? st.companies[0].code : "",
        company_name: st.companies.length === 1 ? st.companies[0].name : "",
        account: "",
        account_label: "",
        counterparty_id: null,
        counterparty_name: "",
        contract_name: t("Основной договор", "Основний договір", "Main contract"),
        currency: "UAH",
        period_from: today.slice(0, 7) + "-01",
        period_to: today,
        opening_our_kop: 0,
        opening_ext_kop: 0,
        our_rows: [],
        ext_rows: [],
        agreed: false,
        agreed_at: null,
        agreed_by_name: "",
        file_name: "",
        signed_file_path: "",
        signed_file_name: "",
        comment: ""
      };
    }

    const st = {
      view: "list", // "list" | "act"
      companies: companies || [],
      balances: [],
      counterparties: [],
      acts: [],
      listLoading: true,
      listFilter: "all", // "all" | "draft" | "agreed"
      listQuery: "",
      act: null,
      actTab: "our", // "our" | "ext" | "diff"
      toleranceDays: 3,
      dirMode: "any",
      bankDir: "",
      datesLocked: false,
      // Temporary uploaded spreadsheet state (for manual column mapping & AI structure)
      rawSheets: [],
      sheetIdx: 0,
      mapping: null,
      fileKind: "",
      aiFileNote: "",
      uploadMsg: "",
      // Comparison & AI explain
      cmpResult: null,
      cmpHints: null,
      diffFilter: "diff",
      diffSearch: "",
      aiExplain: null,
      aiExplainErr: "",
      // Busy flags
      busyBank: false,
      busySave: false,
      busyAiStruct: false,
      busyAiDoc: false,
      busyAiExplain: false,
      busySigned: false,
      dirty: false
    };

    function aiErrorText(code) {
      if (code === "not_allowed" || code === "auth") return t("Нет доступа к Donai. Обновите страницу и войдите снова.", "Немає доступу до Donai. Оновіть сторінку та увійдіть знову.", "No access to Donai.");
      if (code === "file_size" || code === "pdf_too_large") return t("Файл слишком большой для чтения ИИ (максимум ~6 МБ).", "Файл завеликий для читання ШІ (максимум ~6 МБ).", "File too large (max ~6 MB).");
      if (code === "file_type") return t("Поддерживаются PDF и фото JPG, PNG, WebP.", "Підтримуються PDF та фото JPG, PNG, WebP.", "Supported: PDF, JPG, PNG, WebP.");
      return t("Donai сейчас занят. Попробуйте нажать ещё раз через несколько секунд.", "Donai зараз зайнятий. Спробуйте натиснути ще раз за кілька секунд.", "Donai is busy. Try again shortly.");
    }

    function currentTotals() {
      const a = st.act;
      if (!a) return computeActTotals({});
      return computeActTotals({
        openingOurKop: a.opening_our_kop,
        openingExtKop: a.opening_ext_kop,
        ourRows: a.our_rows,
        extRows: a.ext_rows,
        mode: a.mode,
        dirMode: st.dirMode
      });
    }

    function recomputeComparison() {
      const a = st.act;
      if (!a) { st.cmpResult = null; st.cmpHints = null; return; }
      const effectiveDirMode = st.dirMode;
      const bankStyleOps = (a.our_rows || []).map((r, i) => ({
        id: r.bankId || i,
        date: r.date,
        amountKop: Math.max(r.debitKop || 0, r.creditKop || 0),
        direction: r.bankDir || ((r.debitKop || 0) > 0 ? "C" : "D"),
        debitKop: r.debitKop || 0,
        creditKop: r.creditKop || 0,
        company: r.company || a.company_name || "",
        account: r.account || a.account || "",
        counterparty: r.cp || "",
        purpose: r.desc || "",
        doc_number: r.docNumber || r.doc || "",
        currency: r.currency || a.currency || "UAH"
      }));
      st.cmpResult = reconcileRows(bankStyleOps, a.ext_rows || [], {
        toleranceDays: st.toleranceDays,
        dirMode: effectiveDirMode
      });
      st.cmpHints = findSmartHints(st.cmpResult);
    }

    main.adFresh = {
      dirty: () => st.view === "act" && st.dirty,
      run: async () => {
        if (st.view !== "act" || !st.act) return loadJournal();
        if (!st.act.id) return;                       // новый акт ещё не записан, перечитывать нечего
        const tab = st.actTab; await openActById(st.act.id); if (st.act && st.actTab !== tab) { st.actTab = tab; render(); }
      }
    };
    async function loadJournal() {
      st.listLoading = true;
      render();
      try {
        const cols = "id,doc_number,doc_date,mode,company_code,company_name,account,account_label,counterparty_name,contract_name,currency,period_from,period_to,our_debit_kop,our_credit_kop,ext_debit_kop,ext_credit_kop,closing_our_kop,closing_ext_kop,diff_kop,matched_count,mismatch_count,agreed,agreed_at,agreed_by_name,file_name,signed_file_path,signed_file_name,created_by_name,updated_at";
        const { data } = await Api.select("reconciliation_acts", [["select", cols], ["order", "doc_date.desc,created_at.desc"]], { range: [0, 299] });
        st.acts = Array.isArray(data) ? data : [];
      } catch (_) {
        st.acts = [];
      } finally {
        st.listLoading = false;
        render();
      }
    }

    async function openActById(id) {
      try {
        const { data } = await Api.select("reconciliation_acts", [["select", "*"], ["id", "eq." + id]]);
        const row = Array.isArray(data) && data[0] ? data[0] : null;
        if (!row) { toast(t("Акт не найден", "Акт не знайдено", "Act not found")); return; }
        st.act = {
          ...row,
          our_rows: Array.isArray(row.our_rows) ? row.our_rows : [],
          ext_rows: Array.isArray(row.ext_rows) ? row.ext_rows : []
        };
        st.view = "act";
        st.actTab = (st.act.our_rows.length && st.act.ext_rows.length) ? "diff" : "our";
        st.dirMode = st.act.mode === "counterparty" ? "mirror" : "any";
        st.rawSheets = [];
        st.mapping = null;
        st.aiFileNote = "";
        st.uploadMsg = "";
        st.aiExplain = null;
        st.aiExplainErr = "";
        st.datesLocked = true;
        st.dirty = false;
        recomputeComparison();
        render();
      } catch (_) {
        toast(t("Не удалось открыть акт", "Не вдалося відкрити акт", "Could not open act"));
      }
    }

    function openNewAct() {
      st.act = blankAct();
      // Auto-select single account if single company
      if (st.act.company_code) {
        const accs = st.balances.filter((b) => b.company_code === st.act.company_code);
        if (accs.length === 1) {
          st.act.account = accs[0].account;
          st.act.account_label = formatAccountLabel(accs[0]);
        }
      }
      st.view = "act";
      st.actTab = "our";
      st.dirMode = "any";
      st.bankDir = "";
      st.rawSheets = [];
      st.mapping = null;
      st.aiFileNote = "";
      st.uploadMsg = "";
      st.aiExplain = null;
      st.aiExplainErr = "";
      st.datesLocked = false;
      st.dirty = false;
      recomputeComparison();
      render();
    }

    async function saveAct(silentToast) {
      const a = st.act;
      if (!a || st.busySave) return false;
      if (!a.company_code) {
        toast(t("Сначала выберите организацию или ФОП в шапке акта", "Спочатку оберіть організацію або ФОП у шапці акта", "Select a company or FOP first"));
        return false;
      }
      st.busySave = true;
      render();
      try {
        recomputeComparison();
        const tot = currentTotals();
        const s = st.cmpResult?.summary || { matchedCount: 0, diffCount: 0 };
        const payload = {
          doc_number: a.doc_number || "",
          doc_date: a.doc_date || isoToday(),
          mode: a.mode || "bank",
          company_code: a.company_code,
          company_name: a.company_name || "",
          account: a.account || "",
          account_label: a.account_label || "",
          counterparty_id: a.counterparty_id || null,
          counterparty_name: a.counterparty_name || "",
          contract_name: a.contract_name || "",
          currency: a.currency || "UAH",
          period_from: a.period_from || isoToday(),
          period_to: a.period_to || isoToday(),
          opening_our_kop: tot.openingOurKop,
          opening_ext_kop: tot.openingExtKop,
          our_rows: a.our_rows || [],
          ext_rows: a.ext_rows || [],
          our_debit_kop: tot.ourDebitKop,
          our_credit_kop: tot.ourCreditKop,
          ext_debit_kop: tot.extDebitKop,
          ext_credit_kop: tot.extCreditKop,
          closing_our_kop: tot.closingOurKop,
          closing_ext_kop: tot.closingExtKop,
          diff_kop: tot.diffKop,
          matched_count: s.matchedCount || 0,
          mismatch_count: s.diffCount || 0,
          agreed: Boolean(a.agreed),
          file_name: a.file_name || "",
          signed_file_path: a.signed_file_path || "",
          signed_file_name: a.signed_file_name || "",
          comment: a.comment || ""
        };
        let saved;
        if (a.id) {
          const rows = await Api.patch("reconciliation_acts", [["id", "eq." + a.id]], payload);
          saved = Array.isArray(rows) ? rows[0] : rows;
        } else {
          const rows = await Api.insert("reconciliation_acts", payload);
          saved = Array.isArray(rows) ? rows[0] : rows;
        }
        if (saved && saved.id) {
          st.act = {
            ...saved,
            our_rows: Array.isArray(saved.our_rows) ? saved.our_rows : [],
            ext_rows: Array.isArray(saved.ext_rows) ? saved.ext_rows : []
          };
          st.dirty = false;
          if (!silentToast) {
            toast(saved.agreed
              ? t(`Акт ${saved.doc_number} сохранён и согласован ✓`, `Акт ${saved.doc_number} збережено та узгоджено ✓`, `Act ${saved.doc_number} agreed ✓`)
              : t(`Акт ${saved.doc_number} сохранён в журнале`, `Акт ${saved.doc_number} збережено в журналі`, `Act ${saved.doc_number} saved`));
          }
          return true;
        }
        return false;
      } catch (e) {
        const msg = e && e.message === "read_only"
          ? t("В режиме «только просмотр» сохранять акты нельзя.", "У режимі «лише перегляд» зберігати акти не можна.", "Read-only account cannot save.")
          : t("Не удалось сохранить акт. Проверьте связь и попробуйте снова.", "Не вдалося зберегти акт. Перевірте зв’язок і спробуйте знову.", "Could not save act.");
        toast(msg);
        return false;
      } finally {
        st.busySave = false;
        render();
      }
    }

    async function deleteAct(id, docNum) {
      if (!confirm(t(`Удалить черновик акта ${docNum || ""}?`, `Видалити чернетку акта ${docNum || ""}?`, `Delete draft act ${docNum || ""}?`))) return;
      try {
        await Api.del("reconciliation_acts", [["id", "eq." + id]]);
        st.acts = st.acts.filter((x) => x.id !== id);
        toast(t("Черновик удалён", "Чернетку видалено", "Draft deleted"));
        render();
      } catch (_) {
        toast(t("Не удалось удалить акт (согласованные акты защищены от удаления).", "Не вдалося видалити акт (узгоджені акти захищені від видалення).", "Could not delete act."));
      }
    }

    async function fillFromBank() {
      const a = st.act;
      if (!a || st.busyBank || a.agreed) return;
      if (!a.company_code) {
        toast(t("Сначала выберите организацию или ФОП в шапке акта", "Спочатку оберіть організацію або ФОП у шапці акта", "Select company or FOP first"));
        return;
      }
      st.busyBank = true;
      render();
      try {
        const cols = "id,op_date,direction,amount,income,expense,company,account,account_name,counterparty,counterparty_code,counterparty_id,purpose,doc_number,doc_no,currency,company_code";
        const q = [["select", cols], ["order", "op_date.asc,id.asc"], ["company_code", "eq." + a.company_code]];
        if (a.account) q.push(["account", "eq." + a.account]);
        if (a.counterparty_id) q.push(["counterparty_id", "eq." + a.counterparty_id]);
        if (st.bankDir) q.push(["direction", "eq." + st.bankDir]);
        if (a.period_from) q.push(["op_date", "gte." + a.period_from]);
        if (a.period_to) q.push(["op_date", "lte." + a.period_to]);
        const all = [];
        for (let start = 0; start < 5000; start += 1000) {
          const { data } = await Api.select("site_operations", q, { range: [start, start + 999] });
          if (!Array.isArray(data) || !data.length) break;
          all.push(...data);
          if (data.length < 1000) break;
        }
        let filtered = all;
        if (!a.counterparty_id && a.counterparty_name.trim() && a.mode === "counterparty") {
          const needle = a.counterparty_name.trim().toLowerCase();
          filtered = all.filter((op) => [op.counterparty, op.counterparty_code, op.purpose].join(" ").toLowerCase().includes(needle));
        }
        a.our_rows = bankOpsToActRows(filtered, a.mode);
        st.dirty = true;
        st.aiExplain = null;
        recomputeComparison();
        toast(a.our_rows.length
          ? t(`Заполнено из банка: ${a.our_rows.length} оп.`, `Заповнено з банку: ${a.our_rows.length} оп.`, `Loaded ${a.our_rows.length} bank ops`)
          : t("За этот период в банковской выписке операций нет", "За цей період у банківській виписці операцій немає", "No bank operations in this period"));
      } catch (_) {
        toast(t("Не удалось загрузить банковскую выписку", "Не вдалося завантажити банківську виписку", "Failed to load bank statement"));
      } finally {
        st.busyBank = false;
        render();
      }
    }

    function applyExtractedToAct() {
      if (!st.act || !st.rawSheets.length) return;
      const sheet = st.rawSheets[st.sheetIdx] || st.rawSheets[0];
      const rows = sheet.rows || [];
      if (!st.mapping) st.mapping = detectColumns(rows);
      const ex = extractExternalRows(rows, st.mapping);
      st.act.ext_rows = ex.items.map((it) => ({
        srcRow: it.idx,
        date: it.date,
        doc: it.doc || "",
        cp: it.cp || "",
        desc: it.desc || "",
        debitKop: it.debitKop || 0,
        creditKop: it.creditKop || 0,
        dir: it.dir || ""
      }));
      st.dirty = true;
      st.aiExplain = null;
      if (!st.datesLocked && st.act.ext_rows.length) {
        const dates = st.act.ext_rows.map((x) => x.date).sort();
        st.act.period_from = shiftDate(dates[0], -3);
        st.act.period_to = shiftDate(dates[dates.length - 1], 3);
      }
      recomputeComparison();
    }

    async function handleExternalFile(file) {
      if (!file || !st.act || st.act.agreed) return;
      st.uploadMsg = "";
      st.aiFileNote = "";
      st.aiExplain = null;
      const ext = (file.name || "").toLowerCase().split(".").pop() || "";
      const isDocAi = file.type === "application/pdf" || /^image\/(png|jpeg|webp)$/.test(file.type || "") || ["pdf", "png", "jpg", "jpeg", "webp"].includes(ext);

      if (isDocAi) {
        st.act.file_name = file.name;
        st.fileKind = "ai_document";
        st.rawSheets = [];
        st.mapping = null;
        st.busyAiDoc = true;
        render();
        try {
          const payload = await prepareDocumentPayload(file);
          const res = await Api.fn("reconcile-ai", { mode: "document", file: payload, lang });
          if (!res || !res.ok || !Array.isArray(res.rows)) {
            st.uploadMsg = aiErrorText(res?.error);
            return;
          }
          if (!res.rows.length) {
            st.uploadMsg = t("ИИ прочитал документ, но не нашёл в нём строк с датами и суммами.", "ШІ прочитав документ, але не знайшов у ньому рядків із датами та сумами.", "No operation rows found.");
            return;
          }
          const built = buildAiRowsSheet(res.rows);
          st.rawSheets = [{ name: file.name, rows: built.rows }];
          st.sheetIdx = 0;
          st.mapping = built.mapping;
          if (res.dirMode && ["any", "mirror", "direct"].includes(res.dirMode)) st.dirMode = res.dirMode;
          if (res.detectedParty && !st.act.counterparty_name) st.act.counterparty_name = res.detectedParty;
          st.aiFileNote = res.summary || t("Документ прочитан с помощью ИИ.", "Документ прочитано за допомогою ШІ.", "Document read by AI.");
          st.datesLocked = false;
          applyExtractedToAct();
          toast(t(`ИИ прочитал документ: ${st.act.ext_rows.length} строк`, `ШІ прочитав документ: ${st.act.ext_rows.length} рядків`, `AI read ${st.act.ext_rows.length} rows`));
        } catch (e) {
          st.uploadMsg = aiErrorText(e && e.message);
        } finally {
          st.busyAiDoc = false;
          render();
        }
        return;
      }

      try {
        const parsed = await parseUploadedFile(file.name, await file.arrayBuffer());
        if (!parsed.sheets.length || !parsed.sheets.some((s) => s.rows.length)) {
          st.uploadMsg = t("Файл пустой или не содержит табличных строк.", "Файл порожній або не містить табличних рядків.", "File is empty.");
          render();
          return;
        }
        st.act.file_name = file.name;
        st.fileKind = parsed.kind;
        st.rawSheets = parsed.sheets;
        st.sheetIdx = 0;
        st.mapping = null;
        st.datesLocked = false;
        applyExtractedToAct();
        toast(st.act.ext_rows.length
          ? t(`Загружено строк из файла: ${st.act.ext_rows.length}`, `Завантажено рядків із файлу: ${st.act.ext_rows.length}`, `Loaded ${st.act.ext_rows.length} rows`)
          : t("Строки не распознались автоматически — нажмите «✨ Разобрать таблицу с ИИ»", "Рядки не розпізнались автоматично — натисніть «✨ Розібрати таблицю з ШІ»", "Click Parse table with AI"));
        render();
      } catch (e) {
        st.uploadMsg = e && e.message === "legacy_xls_binary"
          ? t("Это старый формат Excel (.xls). Сохраните отчёт в 1С как «Аркуш Excel2007 (*.xlsx)», «Документ HTML (*.htm)» или PDF — либо скопируйте строки и вставьте текстом.", "Це старий формат Excel (.xls). Збережіть звіт у 1С як «Аркуш Excel2007 (*.xlsx)», «Документ HTML (*.htm)» або PDF — або вставте текстом.", "Legacy .xls not supported. Save as .xlsx, .htm, or PDF.")
          : t("Не удалось прочитать файл. Попробуйте .xlsx, .htm, PDF или вставку текстом.", "Не вдалося прочитати файл. Спробуйте .xlsx, .htm, PDF або вставку текстом.", "Could not read file.");
        render();
      }
    }

    async function runAiStructure() {
      if (st.busyAiStruct || !st.rawSheets.length || !st.act || st.act.agreed) return;
      const sheet = st.rawSheets[st.sheetIdx] || st.rawSheets[0];
      const rows = sheet.rows || [];
      if (!rows.length) return;
      st.busyAiStruct = true;
      st.uploadMsg = "";
      render();
      try {
        const colCount = Math.min(20, Math.max(...rows.slice(0, 60).map((r) => r.length), 1));
        const sampleRows = rows.slice(0, 35).map((r) => Array.from({ length: colCount }, (_, c) => String(r[c] || "").slice(0, 120)));
        const res = await Api.fn("reconcile-ai", {
          mode: "structure", fileName: st.act.file_name, sheetName: sheet.name, totalRows: rows.length, colCount, sampleRows, lang
        });
        if (!res || !res.ok || !res.mapping) {
          st.uploadMsg = aiErrorText(res?.error);
          return;
        }
        const m = res.mapping;
        const hdr = m.headerRow >= 0 && rows[m.headerRow] ? rows[m.headerRow].map((x) => String(x || "").trim()) : [];
        st.mapping = {
          headerRow: m.headerRow, headerLabels: hdr, date: m.date, amount: m.amount, debit: m.debit, credit: m.credit,
          doc: m.doc, desc: m.desc, cp: m.cp, skipPatterns: Array.isArray(res.skipPatterns) ? res.skipPatterns : [], colCount
        };
        if (res.dirMode && ["any", "mirror", "direct"].includes(res.dirMode)) st.dirMode = res.dirMode;
        if (res.detectedParty && !st.act.counterparty_name) st.act.counterparty_name = res.detectedParty;
        st.aiFileNote = res.summary || t("ИИ настроил колонки файла.", "ШІ налаштував стовпці файлу.", "AI configured columns.");
        st.datesLocked = false;
        applyExtractedToAct();
        toast(t("ИИ разобрал структуру файла!", "ШІ розібрав структуру файлу!", "AI parsed table!"));
      } catch (_) {
        st.uploadMsg = aiErrorText("failed");
      } finally {
        st.busyAiStruct = false;
        render();
      }
    }

    async function runAiExplain() {
      if (st.busyAiExplain || !st.cmpResult || !st.act) return;
      st.busyAiExplain = true;
      st.aiExplainErr = "";
      render();
      try {
        const s = st.cmpResult.summary;
        const bankOnly = st.cmpResult.rows.filter((r) => r.status === "bank_only" && r.bank).slice(0, 40).map((r) => ({
          date: r.bank.date, amount: +(r.bank.amountKop / 100).toFixed(2), side: r.bank.direction === "C" ? "приход" : "расход",
          cp: (r.bank.counterparty || "").slice(0, 60), doc: (r.bank.doc_number || "").slice(0, 30), purpose: (r.bank.purpose || "").slice(0, 100)
        }));
        const extOnly = st.cmpResult.rows.filter((r) => r.status === "ext_only" && r.ext).slice(0, 40).map((r) => ({
          row: r.ext.idx, date: r.ext.date, amount: +(r.ext.amountKop / 100).toFixed(2), side: r.ext.dir || "",
          cp: (r.ext.cp || "").slice(0, 60), doc: (r.ext.doc || "").slice(0, 30), desc: (r.ext.desc || "").slice(0, 100)
        }));
        const res = await Api.fn("reconcile-ai", {
          mode: "explain", lang,
          context: {
            company: st.act.company_name, account: st.act.account_label, cp: st.act.counterparty_name,
            from: st.act.period_from, to: st.act.period_to, file: st.act.file_name
          },
          summary: {
            bankCount: s.bankCount, bankInUah: +(s.bankInKop / 100).toFixed(2), bankOutUah: +(s.bankOutKop / 100).toFixed(2),
            fileCount: s.extCount, fileTotalUah: +(s.extTotalKop / 100).toFixed(2), matchedCount: s.matchedCount,
            shiftCount: s.shiftCount, fileOnlyCount: s.extOnlyCount, fileOnlyUah: +(s.extOnlyKop / 100).toFixed(2),
            bankOnlyCount: s.bankOnlyCount, bankOnlyUah: +(s.bankOnlyKop / 100).toFixed(2)
          },
          hints: st.cmpHints || {}, bankOnly, extOnly
        });
        if (!res || !res.ok) st.aiExplainErr = aiErrorText(res?.error);
        else st.aiExplain = res;
      } catch (_) {
        st.aiExplainErr = aiErrorText("failed");
      } finally {
        st.busyAiExplain = false;
        render();
      }
    }

    async function handleSignedUpload(file) {
      if (!file || !st.act || st.busySigned) return;
      if (file.size > 10 * 1024 * 1024) {
        toast(t("Скан слишком большой (максимум 10 МБ)", "Скан завеликий (максимум 10 МБ)", "File too large (max 10 MB)"));
        return;
      }
      if (!st.act.id) {
        const ok = await saveAct(true);
        if (!ok || !st.act.id) return;
      }
      st.busySigned = true;
      render();
      try {
        const safeExt = (file.name.split(".").pop() || "pdf").replace(/[^a-z0-9]/gi, "").toLowerCase() || "pdf";
        const path = `${st.act.id}/${Date.now()}_signed.${safeExt}`;
        await Api.upload("reconcile-files", path, file);
        if (st.act.signed_file_path) {
          try { await Api.removeFile("reconcile-files", st.act.signed_file_path); } catch (_) {}
        }
        st.act.signed_file_path = path;
        st.act.signed_file_name = file.name;
        await saveAct(true);
        toast(t("Скан подписанного акта прикреплён ✓", "Скан підписаного акта прикріплено ✓", "Signed scan attached ✓"));
      } catch (_) {
        toast(t("Не удалось загрузить скан подписанного акта", "Не вдалося завантажити скан підписаного акта", "Could not upload signed scan"));
      } finally {
        st.busySigned = false;
        render();
      }
    }

    async function openSignedScan() {
      if (!st.act?.signed_file_path) return;
      try {
        const url = await Api.signedUrl("reconcile-files", st.act.signed_file_path, 300);
        window.open(url, "_blank", "noopener,noreferrer");
      } catch (_) {
        toast(t("Не удалось открыть прикреплённый файл", "Не вдалося відкрити прикріплений файл", "Could not open file"));
      }
    }

    function exportActCsv() {
      if (!st.act) return;
      recomputeComparison();
      const rows = st.cmpResult?.rows || [];
      const escCsv = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
      const head = [
        t("Статус", "Статус", "Status"), t("Организация / ФОП", "Організація / ФОП", "Company"),
        t("Счёт", "Рахунок", "Account"), t("Дата (Адонай)", "Дата (Адонай)", "Our date"),
        t("Сумма (Адонай)", "Сума (Адонай)", "Our amount"), t("Документ / контрагент (Адонай)", "Документ / контрагент (Адонай)", "Our doc"),
        t("Дата (внешний)", "Дата (зовнішній)", "Ext date"), t("Сумма (внешний)", "Сума (зовнішній)", "Ext amount"),
        t("Документ / описание (внешний)", "Документ / опис (зовнішній)", "Ext doc")
      ];
      const statusText = (r) => r.status === "matched" ? "Сошлось" : r.status === "date_shift" ? `Сдвиг (${r.dayDelta} дн.)` : r.status === "ext_only" ? "Нет в Адонае" : "Нет в файле";
      const lines = [head.map(escCsv).join(";")];
      for (const r of rows) {
        lines.push([
          statusText(r), st.act.company_name || "", st.act.account_label || "",
          r.bank ? fmtDate(r.bank.date) : "", r.bank ? (r.bank.amountKop / 100).toFixed(2).replace(".", ",") : "",
          r.bank ? [r.bank.doc_number, r.bank.counterparty, r.bank.purpose].filter(Boolean).join(" · ") : "",
          r.ext ? fmtDate(r.ext.date) : "", r.ext ? (r.ext.amountKop / 100).toFixed(2).replace(".", ",") : "",
          r.ext ? [r.ext.doc, r.ext.cp, r.ext.desc].filter(Boolean).join(" · ") : ""
        ].map(escCsv).join(";"));
      }
      const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `akt_sverki_${st.act.doc_number || "new"}_${st.act.period_from || ""}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    function renderPrintSheet() {
      const a = st.act;
      if (!a) return "";
      const tot = currentTotals();
      const ourName = a.company_name || "________________";
      const extName = a.counterparty_name || a.file_name || (a.mode === "bank" ? "Банківська виписка / зовнішній звіт" : "________________");
      const maxRows = Math.max(a.our_rows.length, a.ext_rows.length);
      const opRowsHtml = Array.from({ length: maxRows }, (_, i) => {
        const l = a.our_rows[i];
        const r = a.ext_rows[i];
        const lDoc = l ? [l.doc, l.cp, l.desc].filter(Boolean).join(" — ").slice(0, 95) : "";
        const rDoc = r ? [r.doc, r.cp, r.desc].filter(Boolean).join(" — ").slice(0, 95) : "";
        return `<tr>
          <td class="rc-pr-c">${l ? esc(fmtShortDate(l.date)) : ""}</td>
          <td>${esc(lDoc)}</td>
          <td class="rc-pr-n">${l && l.debitKop ? esc(fmtKop(l.debitKop)) : ""}</td>
          <td class="rc-pr-n">${l && l.creditKop ? esc(fmtKop(l.creditKop)) : ""}</td>
          <td class="rc-pr-c">${r ? esc(fmtShortDate(r.date)) : ""}</td>
          <td>${esc(rDoc)}</td>
          <td class="rc-pr-n">${r && r.debitKop ? esc(fmtKop(r.debitKop)) : ""}</td>
          <td class="rc-pr-n">${r && r.creditKop ? esc(fmtKop(r.creditKop)) : ""}</td>
        </tr>`;
      }).join("");

      const ourFavor = tot.closingOurKop > 0 ? ourName : tot.closingOurKop < 0 ? extName : "";
      const extFavor = tot.mirrored
        ? (tot.closingExtKop > 0 ? extName : tot.closingExtKop < 0 ? ourName : "")
        : (tot.closingExtKop > 0 ? ourName : tot.closingExtKop < 0 ? extName : "");

      return `<div class="rc-print-sheet" id="rcPrintSheet">
        <div class="rc-pr-title">Акт звірки взаєморозрахунків${a.doc_number ? " № " + esc(a.doc_number) : ""}</div>
        <div class="rc-pr-sub">взаємних розрахунків за період: ${esc(fmtDate(a.period_from))} — ${esc(fmtDate(a.period_to))}</div>
        <div class="rc-pr-sub">між <b>${esc(ourName)}</b>${a.account_label ? " (" + esc(a.account_label) + ")" : ""} і <b>${esc(extName)}</b></div>
        ${a.contract_name ? `<div class="rc-pr-sub">за договором: ${esc(a.contract_name)}</div>` : ""}
        <p class="rc-pr-intro">Ми, що нижче підписалися, представник <b>${esc(ourName)}</b>, з одного боку, і представник <b>${esc(extName)}</b>, з іншого боку, склали даний акт звірки у тому, що стан взаємних розрахунків за даними обліку наступний:</p>
        <table class="rc-pr-tbl">
          <thead>
            <tr>
              <th colspan="4">За даними ${esc(ourName)}, ${esc(a.currency === "UAH" ? "грн" : a.currency)}</th>
              <th colspan="4">За даними ${esc(extName)}, ${esc(a.currency === "UAH" ? "грн" : a.currency)}</th>
            </tr>
            <tr>
              <th>Дата</th><th>Документ</th><th>Дебет</th><th>Кредит</th>
              <th>Дата</th><th>Документ</th><th>Дебет</th><th>Кредит</th>
            </tr>
          </thead>
          <tbody>
            <tr class="rc-pr-bold">
              <td colspan="2">Сальдо початкове</td>
              <td class="rc-pr-n">${tot.openingOurKop > 0 ? esc(fmtKop(tot.openingOurKop)) : ""}</td>
              <td class="rc-pr-n">${tot.openingOurKop < 0 ? esc(fmtKop(Math.abs(tot.openingOurKop))) : ""}</td>
              <td colspan="2">Сальдо початкове</td>
              <td class="rc-pr-n">${tot.openingExtKop > 0 ? esc(fmtKop(tot.openingExtKop)) : ""}</td>
              <td class="rc-pr-n">${tot.openingExtKop < 0 ? esc(fmtKop(Math.abs(tot.openingExtKop))) : ""}</td>
            </tr>
            ${opRowsHtml}
            <tr class="rc-pr-bold">
              <td colspan="2">Обороти за період</td>
              <td class="rc-pr-n">${tot.ourDebitKop ? esc(fmtKop(tot.ourDebitKop)) : ""}</td>
              <td class="rc-pr-n">${tot.ourCreditKop ? esc(fmtKop(tot.ourCreditKop)) : ""}</td>
              <td colspan="2">Обороти за період</td>
              <td class="rc-pr-n">${tot.extDebitKop ? esc(fmtKop(tot.extDebitKop)) : ""}</td>
              <td class="rc-pr-n">${tot.extCreditKop ? esc(fmtKop(tot.extCreditKop)) : ""}</td>
            </tr>
            <tr class="rc-pr-bold">
              <td colspan="2">Сальдо кінцеве</td>
              <td class="rc-pr-n">${tot.closingOurKop > 0 ? esc(fmtKop(tot.closingOurKop)) : ""}</td>
              <td class="rc-pr-n">${tot.closingOurKop < 0 ? esc(fmtKop(Math.abs(tot.closingOurKop))) : ""}</td>
              <td colspan="2">Сальдо кінцеве</td>
              <td class="rc-pr-n">${tot.closingExtKop > 0 ? esc(fmtKop(tot.closingExtKop)) : ""}</td>
              <td class="rc-pr-n">${tot.closingExtKop < 0 ? esc(fmtKop(Math.abs(tot.closingExtKop))) : ""}</td>
            </tr>
          </tbody>
        </table>
        <div class="rc-pr-verdicts">
          <div>
            <div>За даними <b>${esc(ourName)}</b></div>
            <div>на ${esc(fmtDate(a.period_to))} ${ourFavor ? `заборгованість на користь <b>${esc(ourFavor)}</b> <b>${esc(fmtKop(Math.abs(tot.closingOurKop)))} грн</b>` : "заборгованість відсутня (0,00 грн)"}</div>
          </div>
          ${a.agreed || a.ext_rows.length ? `<div>
            <div>За даними <b>${esc(extName)}</b></div>
            <div>на ${esc(fmtDate(a.period_to))} ${extFavor ? `заборгованість на користь <b>${esc(extFavor)}</b> <b>${esc(fmtKop(Math.abs(tot.closingExtKop)))} грн</b>` : "заборгованість відсутня (0,00 грн)"}</div>
          </div>` : ""}
        </div>
        ${a.agreed || (a.our_rows.length && a.ext_rows.length) ? `<div class="rc-pr-diff">
          ${tot.diffKop !== 0
            ? `В результаті звірки виявлена розбіжність інформації про стан розрахунків у розмірі ${esc(fmtKop(Math.abs(tot.diffKop)))} грн`
            : "Розбіжностей інформації про стан взаємних розрахунків не виявлено."}
        </div>` : ""}
        <div class="rc-pr-signs">
          <div>
            <div>Від ${esc(ourName)}</div>
            <div class="rc-pr-line"></div>
            <div class="rc-pr-mp">М.П.</div>
          </div>
          <div>
            <div>Від ${esc(extName)}</div>
            <div class="rc-pr-line"></div>
            <div class="rc-pr-mp">М.П.</div>
          </div>
        </div>
      </div>`;
    }

    function renderJournalView() {
      const q = st.listQuery.trim().toLowerCase();
      const filtered = st.acts.filter((x) => {
        if (st.listFilter === "draft" && x.agreed) return false;
        if (st.listFilter === "agreed" && !x.agreed) return false;
        if (!q) return true;
        return [x.doc_number, x.company_name, x.account_label, x.counterparty_name, x.file_name].join(" ").toLowerCase().includes(q);
      });
      const draftCnt = st.acts.filter((x) => !x.agreed).length;
      const agreedCnt = st.acts.filter((x) => x.agreed).length;

      main.innerHTML = `<section class="rc fade-in">
        <div class="page-head rc-head-bar">
          <div>
            <h1 class="page-title">${t("Акты сверок", "Акти звірок", "Reconciliation acts")}</h1>
            <div class="page-sub">${t("Журнал актов сверок взаиморасчётов и банковских выписок в формате 1С. Все согласованные акты хранятся в общей базе Адоная.", "Журнал актів звірок взаєморозрахунків і банківських виписок у форматі 1С. Усі узгоджені акти зберігаються у спільній базі Адоная.", "Journal of reconciliation acts saved in Adonai.")}</div>
          </div>
          <button type="button" class="btn btn-primary" id="rcNewAct">+ ${t("Новый акт сверки", "Новий акт звірки", "New reconciliation act")}</button>
        </div>

        <div class="rc-card">
          <div class="rc-res-tools">
            <div class="rc-tabs">
              <button type="button" class="rc-tab" data-lf="all" aria-pressed="${st.listFilter === "all"}">${t("Все акты", "Усі акти", "All")}<span class="rc-tab-cnt">${st.acts.length}</span></button>
              <button type="button" class="rc-tab" data-lf="draft" aria-pressed="${st.listFilter === "draft"}">${t("Черновики", "Чернетки", "Drafts")}<span class="rc-tab-cnt">${draftCnt}</span></button>
              <button type="button" class="rc-tab" data-lf="agreed" aria-pressed="${st.listFilter === "agreed"}">${t("Согласованы ✓", "Узгоджені ✓", "Agreed ✓")}<span class="rc-tab-cnt">${agreedCnt}</span></button>
            </div>
            <input type="search" class="input" id="rcListSearch" value="${esc(st.listQuery)}" placeholder="${t("Поиск по номеру, ФОП, контрагенту…", "Пошук за номером, ФОП, контрагентом…", "Search acts…")}">
          </div>
          ${st.listLoading
            ? `<p class="rc-hint">${t("Загружаем журнал актов…", "Завантажуємо журнал актів…", "Loading acts…")}</p>`
            : filtered.length
              ? `<div class="rc-table-wrap"><table class="rc-table rc-journal-tbl">
                  <thead><tr>
                    <th>${t("№ и дата", "№ і дата", "Doc № & date")}</th>
                    <th>${t("Организация / ФОП", "Організація / ФОП", "Company / FOP")}</th>
                    <th>${t("Контрагент / файл", "Контрагент / файл", "Counterparty / file")}</th>
                    <th>${t("Период", "Період", "Period")}</th>
                    <th>${t("Расхождение", "Розбіжність", "Difference")}</th>
                    <th>${t("Статус", "Статус", "Status")}</th>
                    <th></th>
                  </tr></thead>
                  <tbody>${filtered.map((x) => `<tr class="${x.agreed ? "st-matched" : (x.diff_kop ? "st-ext_only" : "")}" data-open-id="${esc(x.id)}">
                    <td><b>${esc(x.doc_number || "—")}</b><div class="rc-cell-sub">${esc(fmtDate(x.doc_date))}</div></td>
                    <td><b>${esc(x.company_name || "—")}</b>${x.account_label ? `<div class="rc-cell-sub">${esc(x.account_label)}</div>` : ""}</td>
                    <td>${esc(x.counterparty_name || x.file_name || t("Банковская выписка", "Банківська виписка", "Bank statement"))}${x.signed_file_name ? `<div class="rc-cell-sub">📎 ${esc(x.signed_file_name)}</div>` : ""}</td>
                    <td class="rc-nowrap">${esc(fmtDate(x.period_from))} — ${esc(fmtDate(x.period_to))}</td>
                    <td class="rc-nowrap ${x.diff_kop ? "rc-cell-out" : "rc-cell-in"}"><b>${x.diff_kop ? esc(fmtSignedKop(x.diff_kop)) + " ₴" : "0,00 ₴"}</b></td>
                    <td><span class="rc-badge ${x.agreed ? "matched" : "date_shift"}">${x.agreed ? t("Согласован ✓", "Узгоджено ✓", "Agreed ✓") : t("Черновик", "Чернетка", "Draft")}</span></td>
                    <td class="rc-actions-cell">
                      <button type="button" class="btn rc-btn-sm" data-open="${esc(x.id)}">${t("Открыть", "Відкрити", "Open")}</button>
                      ${!x.agreed ? `<button type="button" class="rc-icon-del" title="${t("Удалить черновик", "Видалити чернетку", "Delete")}" data-del="${esc(x.id)}" data-num="${esc(x.doc_number)}">×</button>` : ""}
                    </td>
                  </tr>`).join("")}</tbody>
                </table></div>`
              : `<div class="rc-empty">
                  <div class="rc-empty-title">${st.acts.length ? t("По этому фильтру актов нет", "За цим фільтром актів немає", "No matching acts") : t("В журнале пока нет ни одного акта сверки", "У журналі ще немає жодного акта звірки", "No reconciliation acts yet")}</div>
                  <div class="rc-empty-sub">${t("Создайте первый акт сверки — загрузите выписку из 1С или акт контрагента, сверьте с банком и при желании распечатайте по стандарту.", "Створіть перший акт звірки — завантажте виписку з 1С або акт контрагента, звірте з банком і за потреби роздрукуйте за стандартом.", "Create your first reconciliation act.")}</div>
                  <button type="button" class="btn btn-primary" id="rcEmptyNew">+ ${t("Создать акт сверки", "Створити акт звірки", "Create act")}</button>
                </div>`}
        </div>
      </section>`;

      const $ = (s) => main.querySelector(s);
      const nb = $("#rcNewAct"); if (nb) nb.onclick = openNewAct;
      const eb = $("#rcEmptyNew"); if (eb) eb.onclick = openNewAct;
      main.querySelectorAll("[data-lf]").forEach((b) => { b.onclick = () => { st.listFilter = b.dataset.lf; render(); }; });
      const ls = $("#rcListSearch");
      if (ls) ls.oninput = () => { st.listQuery = ls.value; render(); const el = $("#rcListSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };
      main.querySelectorAll("[data-open]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); openActById(b.dataset.open); }; });
      main.querySelectorAll("[data-del]").forEach((b) => { b.onclick = (e) => { e.stopPropagation(); deleteAct(b.dataset.del, b.dataset.num); }; });
    }

    function renderOurTab(a, locked) {
      return `<div class="rc-tab-pane">
        <div class="rc-row-actions rc-row-actions-top">
          <button type="button" class="btn btn-primary" id="rcFillBank"${locked || st.busyBank ? " disabled" : ""}>${st.busyBank ? t("Загружаем выписку…", "Завантажуємо виписку…", "Loading bank…") : t("Заполнить из банковской выписки", "Заповнити з банківської виписки", "Fill from bank statement")}</button>
          <button type="button" class="btn" id="rcAddOurRow"${locked ? " disabled" : ""}>+ ${t("Добавить строку", "Додати рядок", "Add row")}</button>
          ${a.our_rows.length && !locked ? `<button type="button" class="rc-link-btn" id="rcClearOur">${t("Очистить строки", "Очистити рядки", "Clear rows")}</button>` : ""}
        </div>
        ${a.our_rows.length
          ? `<div class="rc-table-wrap"><table class="rc-table rc-edit-tbl">
              <thead><tr>
                <th>№</th>
                <th>${t("Дата", "Дата", "Date")}</th>
                <th>${t("Документ / контрагент / назначение", "Документ / контрагент / призначення", "Document / party / note")}</th>
                <th>${a.mode === "bank" ? t("Дебет (Приход)", "Дебет (Прихід)", "Debit (In)") : t("Дебет (₴)", "Дебет (₴)", "Debit")}</th>
                <th>${a.mode === "bank" ? t("Кредит (Расход)", "Кредит (Витрата)", "Credit (Out)") : t("Кредит (₴)", "Кредит (₴)", "Credit")}</th>
                ${!locked ? "<th></th>" : ""}
              </tr></thead>
              <tbody>${a.our_rows.slice(0, 300).map((r, i) => `<tr>
                <td class="rc-cell-sub">${i + 1}</td>
                <td><input type="date" class="input rc-in-date" data-our-f="date" data-i="${i}" value="${esc(r.date || "")}"${locked ? " disabled" : ""}></td>
                <td>
                  <input type="text" class="input rc-in-doc" data-our-f="doc" data-i="${i}" value="${esc(r.doc || "")}" placeholder="${t("Документ", "Документ", "Doc")}"${locked ? " disabled" : ""}>
                  ${r.cp || r.desc ? `<div class="rc-cell-sub">${r.cp ? `<b>${esc(r.cp)}</b>` : ""}${r.cp && r.desc ? " · " : ""}${esc(r.desc || "")}</div>` : ""}
                  ${r.account ? `<div class="rc-bank-tag">${esc(bankOf(r.account))} ${esc(ibanTail(r.account))}</div>` : ""}
                </td>
                <td><input type="text" class="input rc-in-num" data-our-f="debit" data-i="${i}" value="${esc(kopToInput(r.debitKop))}" placeholder="0,00"${locked ? " disabled" : ""}></td>
                <td><input type="text" class="input rc-in-num" data-our-f="credit" data-i="${i}" value="${esc(kopToInput(r.creditKop))}" placeholder="0,00"${locked ? " disabled" : ""}></td>
                ${!locked ? `<td><button type="button" class="rc-icon-del" data-our-del="${i}" title="${t("Удалить строку", "Видалити рядок", "Remove")}">×</button></td>` : ""}
              </tr>`).join("")}</tbody>
            </table></div>${a.our_rows.length > 300 ? `<p class="rc-hint">${t(`Показаны первые 300 строк из ${a.our_rows.length}. Все строки участвуют в сверке и печати.`, `Показано перші 300 рядків із ${a.our_rows.length}. Усі рядки беруть участь у звірці та друці.`, `Showing first 300 of ${a.our_rows.length} rows.`)}</p>` : ""}`
          : `<div class="rc-empty-mini">${t("Нажмите «Заполнить из банковской выписки», чтобы подтянуть операции из Адоная за выбранный период.", "Натисніть «Заповнити з банківської виписки», щоб підтягнути операції з Адоная за обраний період.", "Click Fill from bank statement to load operations.")}</div>`}
      </div>`;
    }

    function renderExtTab(a, locked) {
      const sheet = st.rawSheets[st.sheetIdx] || st.rawSheets[0];
      const rawRows = sheet ? (sheet.rows || []) : [];
      const headerLine = st.mapping?.headerLabels?.length ? st.mapping.headerLabels : (st.mapping && st.mapping.headerRow >= 0 ? rawRows[st.mapping.headerRow] || [] : []);
      const firstDataRow = rawRows[st.mapping && st.mapping.headerRow >= 0 ? st.mapping.headerRow + 1 : 0] || [];
      const colOpts = (selected) => {
        let html = `<option value="-1">${t("— не использовать —", "— не використовувати —", "— none —")}</option>`;
        for (let c = 0; c < (st.mapping?.colCount || 0); c++) {
          const sample = String(headerLine[c] || firstDataRow[c] || "").slice(0, 30);
          html += `<option value="${c}"${selected === c ? " selected" : ""}>${t("Колонка", "Стовпець", "Col")} ${c + 1}${sample ? " · " + esc(sample) : ""}</option>`;
        }
        return html;
      };

      return `<div class="rc-tab-pane">
        ${!locked ? `<div class="rc-drop" id="rcDrop" tabindex="0" role="button">
          <div class="rc-drop-title">${t("Нажмите, чтобы загрузить файл из 1С, Excel, PDF или фото акта", "Натисніть, щоб завантажити файл із 1С, Excel, PDF або фото акта", "Upload 1C, Excel, PDF, or photo")}</div>
          <div class="rc-drop-sub">${t("Поддерживаются .xlsx, .htm, .txt, .csv, а также PDF и фото (их прочитает ИИ).", "Підтримуються .xlsx, .htm, .txt, .csv, а також PDF і фото (їх прочитає ШІ).", "Supports .xlsx, .htm, .txt, .csv, PDF, and photos.")}</div>
          ${a.file_name ? `<div><span class="rc-file-badge">📄 ${esc(a.file_name)}</span></div>` : ""}
        </div>
        <input type="file" id="rcFile" accept=".xlsx,.csv,.txt,.tsv,.xls,.xml,.html,.htm,.pdf,.png,.jpg,.jpeg,.webp" hidden>
        <div class="rc-row-actions">
          ${st.rawSheets.length && st.fileKind !== "ai_document" ? `<button type="button" class="btn rc-ai-btn" id="rcAiStructure"${st.busyAiStruct ? " disabled" : ""}>${st.busyAiStruct ? t("✨ ИИ разбирает таблицу…", "✨ ШІ розбирає таблицю…", "✨ AI parsing…") : t("✨ Разобрать таблицу с ИИ", "✨ Розібрати таблицю з ШІ", "✨ Parse table with AI")}</button>` : ""}
          <button type="button" class="btn" id="rcAddExtRow">+ ${t("Добавить строку вручную", "Додати рядок вручну", "Add row")}</button>
          ${a.ext_rows.length ? `<button type="button" class="rc-link-btn" id="rcClearExt">${t("Очистить строки", "Очистити рядки", "Clear rows")}</button>` : ""}
        </div>
        <details class="rc-details">
          <summary>${t("Или вставить строки из буфера обмена (Ctrl+V)", "Або вставити рядки з буфера обміну (Ctrl+V)", "Or paste rows from clipboard")}</summary>
          <textarea class="input rc-paste-area" id="rcPaste" placeholder="${t("Скопируйте таблицу в 1С или Excel и вставьте сюда…", "Скопіюйте таблицю в 1С чи Excel і вставте сюди…", "Paste table rows…")}"></textarea>
          <div class="rc-row-actions"><button type="button" class="btn" id="rcParsePaste">${t("Разобрать вставленную таблицу", "Розібрати вставлену таблицю", "Parse pasted table")}</button></div>
        </details>` : ""}

        ${st.busyAiDoc ? `<div class="rc-ai-note">✨ ${t("ИИ читает ваш PDF / фото акта (обычно 5–15 секунд)…", "ШІ читає ваш PDF / фото акта (зазвичай 5–15 секунд)…", "AI is reading your document…")}</div>` : ""}
        ${st.aiFileNote ? `<div class="rc-ai-note"><b>✨ ${"Donai:"}</b> ${esc(st.aiFileNote)}</div>` : ""}
        ${st.uploadMsg ? `<div class="rc-err">${esc(st.uploadMsg)}</div>` : ""}

        ${!locked && st.rawSheets.length && st.mapping && st.fileKind !== "ai_document" ? `<details class="rc-details">
          <summary>${t("Поправить выбор колонок файла вручную", "Виправити вибір стовпців файлу вручну", "Adjust file columns manually")}</summary>
          <div class="rc-grid rc-grid-mt">
            ${st.rawSheets.length > 1 ? `<label class="rc-field">${t("Лист Excel", "Аркуш Excel", "Sheet")}<select class="select" id="rcSheet">${st.rawSheets.map((s, i) => `<option value="${i}"${i === st.sheetIdx ? " selected" : ""}>${esc(s.name)} (${s.rows.length})</option>`).join("")}</select></label>` : ""}
            <label class="rc-field">${t("Дата", "Дата", "Date")}<select class="select" data-col="date">${colOpts(st.mapping.date)}</select></label>
            <label class="rc-field">${t("Сумма (одна)", "Сума (один)", "Amount")}<select class="select" data-col="amount">${colOpts(st.mapping.amount)}</select></label>
            <label class="rc-field">${t("Дебет", "Дебет", "Debit")}<select class="select" data-col="debit">${colOpts(st.mapping.debit)}</select></label>
            <label class="rc-field">${t("Кредит", "Кредит", "Credit")}<select class="select" data-col="credit">${colOpts(st.mapping.credit)}</select></label>
            <label class="rc-field">${t("Документ", "Документ", "Doc")}<select class="select" data-col="doc">${colOpts(st.mapping.doc)}</select></label>
            <label class="rc-field">${t("Описание", "Опис", "Note")}<select class="select" data-col="desc">${colOpts(st.mapping.desc)}</select></label>
            <label class="rc-field">${t("Контрагент", "Контрагент", "Party")}<select class="select" data-col="cp">${colOpts(st.mapping.cp)}</select></label>
          </div>
        </details>` : ""}

        ${a.ext_rows.length
          ? `<div class="rc-table-wrap rc-grid-mt"><table class="rc-table rc-edit-tbl">
              <thead><tr>
                <th>№</th>
                <th>${t("Дата", "Дата", "Date")}</th>
                <th>${t("Документ / описание", "Документ / опис", "Document / note")}</th>
                <th>${t("Дебет (₴)", "Дебет (₴)", "Debit")}</th>
                <th>${t("Кредит (₴)", "Кредит (₴)", "Credit")}</th>
                ${!locked ? "<th></th>" : ""}
              </tr></thead>
              <tbody>${a.ext_rows.slice(0, 300).map((r, i) => `<tr>
                <td class="rc-cell-sub">${i + 1}</td>
                <td><input type="date" class="input rc-in-date" data-ext-f="date" data-i="${i}" value="${esc(r.date || "")}"${locked ? " disabled" : ""}></td>
                <td>
                  <input type="text" class="input rc-in-doc" data-ext-f="doc" data-i="${i}" value="${esc(r.doc || r.desc || "")}" placeholder="${t("Документ / описание", "Документ / опис", "Doc / note")}"${locked ? " disabled" : ""}>
                  ${r.cp || (r.doc && r.desc) ? `<div class="rc-cell-sub">${r.cp ? `<b>${esc(r.cp)}</b>` : ""}${r.cp && r.doc && r.desc ? " · " : ""}${r.doc && r.desc ? esc(r.desc) : ""}</div>` : ""}
                </td>
                <td><input type="text" class="input rc-in-num" data-ext-f="debit" data-i="${i}" value="${esc(kopToInput(r.debitKop))}" placeholder="0,00"${locked ? " disabled" : ""}></td>
                <td><input type="text" class="input rc-in-num" data-ext-f="credit" data-i="${i}" value="${esc(kopToInput(r.creditKop))}" placeholder="0,00"${locked ? " disabled" : ""}></td>
                ${!locked ? `<td><button type="button" class="rc-icon-del" data-ext-del="${i}" title="${t("Удалить строку", "Видалити рядок", "Remove")}">×</button></td>` : ""}
              </tr>`).join("")}</tbody>
            </table></div>${a.ext_rows.length > 300 ? `<p class="rc-hint">${t(`Показаны первые 300 строк из ${a.ext_rows.length}.`, `Показано перші 300 рядків із ${a.ext_rows.length}.`, `Showing first 300 of ${a.ext_rows.length} rows.`)}</p>` : ""}`
          : `<div class="rc-empty-mini">${t("Загрузите отчёт из 1С, Excel, PDF/фото акта или добавьте строки вручную.", "Завантажте звіт із 1С, Excel, PDF/фото акта або додайте рядки вручну.", "Upload a file or add rows manually.")}</div>`}
      </div>`;
    }

    function renderDiffTab(a) {
      recomputeComparison();
      const res = st.cmpResult || { rows: [], summary: { bankCount: 0, extCount: 0, matchedCount: 0, diffCount: 0, extOnlyCount: 0, bankOnlyCount: 0, shiftCount: 0, extOnlyKop: 0, bankOnlyKop: 0, matchedKop: 0 } };
      const s = res.summary;
      const tot = currentTotals();
      const hints = st.cmpHints || { wideDateShifts: [], splitPayments: [], likelyFees: { count: 0 } };
      const q = st.diffSearch.trim().toLowerCase();
      const rows = res.rows.filter((r) => {
        if (st.diffFilter === "diff" && r.status !== "ext_only" && r.status !== "bank_only") return false;
        if (st.diffFilter === "matched_all" && r.status !== "matched" && r.status !== "date_shift") return false;
        if (st.diffFilter === "ext_only" && r.status !== "ext_only") return false;
        if (st.diffFilter === "bank_only" && r.status !== "bank_only") return false;
        if (!q) return true;
        return [r.bank?.date, r.bank?.counterparty, r.bank?.purpose, r.bank?.doc_number, r.ext?.date, r.ext?.doc, r.ext?.cp, r.ext?.desc, r.bank ? fmtKop(r.bank.amountKop) : "", r.ext ? fmtKop(r.ext.amountKop) : ""].join(" ").toLowerCase().includes(q);
      });
      const statusLbl = (r) => r.status === "matched" ? t("Сошлось ✓", "Зійшлося ✓", "Matched ✓")
        : r.status === "date_shift" ? t(`Сошлось (${r.dayDelta > 0 ? "+" : ""}${r.dayDelta} дн.)`, `Зійшлося (${r.dayDelta > 0 ? "+" : ""}${r.dayDelta} дн.)`, `Matched (${r.dayDelta}d)`)
        : r.status === "ext_only" ? t("Нет в Адонае", "Немає в Адонаї", "Not in Adonai")
        : t("Нет в файле", "Немає у файлі", "Not in file");

      const quickHints = [];
      if (hints.splitPayments.length) quickHints.push(t("разбитые платежи: ", "розбиті платежі: ", "splits: ") + hints.splitPayments.length);
      if (hints.wideDateShifts.length) quickHints.push(t("совпадения с другим днём: ", "збіги в інший день: ", "wide shifts: ") + hints.wideDateShifts.length);
      if (hints.likelyFees.count) quickHints.push(t("комиссии банка: ", "комісії банку: ", "bank fees: ") + hints.likelyFees.count);

      const icons = { split: "🧩", fee: "🏦", date_shift: "📅", direction: "⇄", missing_in_bank: "📄", missing_in_file: "💳", other: "💡" };
      const aiPanel = st.busyAiExplain
        ? `<div class="rc-ai-card">✨ ${t("ИИ изучает расхождения (проверяет разбитые платежи, комиссии, сдвиги дат)…", "ШІ аналізує розбіжності…", "AI analyzing mismatches…")}</div>`
        : st.aiExplainErr
          ? `<div class="rc-err">${esc(st.aiExplainErr)}</div>`
          : st.aiExplain
            ? `<div class="rc-ai-card">
                <div class="rc-ai-head">✨ ${t("Разбор расхождений от ИИ", "Розбір розбіжностей від ШІ", "AI Summary")}</div>
                ${st.aiExplain.overview ? `<p class="rc-ai-overview">${esc(st.aiExplain.overview)}</p>` : ""}
                ${st.aiExplain.groups?.length ? `<div class="rc-ai-groups">${st.aiExplain.groups.map((g) => `<div class="rc-ai-group"><div class="rc-ai-group-title">${icons[g.kind] || "💡"} ${esc(g.title)}</div><div class="rc-ai-group-body">${esc(g.details)}</div></div>`).join("")}</div>` : ""}
                ${st.aiExplain.nextSteps?.length ? `<div class="rc-ai-steps-wrap"><div class="rc-ai-steps-title">${t("Что проверить дальше:", "Що перевірити далі:", "Next steps:")}</div><ul class="rc-ai-steps">${st.aiExplain.nextSteps.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
              </div>`
            : "";

      return `<div class="rc-tab-pane">
        <div class="rc-metrics">
          <div class="rc-metric">
            <span class="rc-metric-lbl">${t("По данным Адоная", "За даними Адоная", "Adonai")}</span>
            <span class="rc-metric-val">${s.bankCount} ${t("стр.", "ряд.", "rows")}</span>
            <span class="rc-metric-sub">${t("Сальдо кон.:", "Сальдо кін.:", "Closing:")} ${esc(fmtSignedKop(tot.closingOurKop))} ₴</span>
          </div>
          <div class="rc-metric">
            <span class="rc-metric-lbl">${t("По внешним данным", "За зовнішніми даними", "External")}</span>
            <span class="rc-metric-val">${s.extCount} ${t("стр.", "ряд.", "rows")}</span>
            <span class="rc-metric-sub">${t("Сальдо кон.:", "Сальдо кін.:", "Closing:")} ${esc(fmtSignedKop(tot.closingExtKop))} ₴</span>
          </div>
          <div class="rc-metric good">
            <span class="rc-metric-lbl">${t("Сошлось строк", "Зійшлося рядків", "Matched")}</span>
            <span class="rc-metric-val">${s.matchedCount}</span>
            <span class="rc-metric-sub">${esc(fmtKop(s.matchedKop))} ₴${s.shiftCount ? ` · ${t("сдвиг", "зсув", "shift")}: ${s.shiftCount}` : ""}</span>
          </div>
          <div class="rc-metric ${tot.diffKop || s.diffCount ? "bad" : "good"}">
            <span class="rc-metric-lbl">${t("Расхождение по акту", "Розбіжність за актом", "Act difference")}</span>
            <span class="rc-metric-val">${esc(fmtSignedKop(tot.diffKop))} ₴</span>
            <span class="rc-metric-sub">${t("Не сошлось строк:", "Не зійшлося рядків:", "Unmatched rows:")} ${s.diffCount}</span>
          </div>
        </div>
        ${aiPanel}
        <div class="rc-res-tools">
          <div class="rc-tabs">
            <button type="button" class="rc-tab" data-df="diff" aria-pressed="${st.diffFilter === "diff"}">${t("Расхождения", "Розбіжності", "Mismatches")}<span class="rc-tab-cnt">${s.diffCount}</span></button>
            <button type="button" class="rc-tab" data-df="ext_only" aria-pressed="${st.diffFilter === "ext_only"}">${t("Нет в Адонае", "Немає в Адонаї", "Not in Adonai")}<span class="rc-tab-cnt">${s.extOnlyCount}</span></button>
            <button type="button" class="rc-tab" data-df="bank_only" aria-pressed="${st.diffFilter === "bank_only"}">${t("Нет в файле", "Немає у файлі", "Not in file")}<span class="rc-tab-cnt">${s.bankOnlyCount}</span></button>
            <button type="button" class="rc-tab" data-df="matched_all" aria-pressed="${st.diffFilter === "matched_all"}">${t("Сошлись", "Зійшлися", "Matched")}<span class="rc-tab-cnt">${s.matchedCount}</span></button>
          </div>
          <input type="search" class="input" id="rcDiffSearch" value="${esc(st.diffSearch)}" placeholder="${t("Поиск по сумме, дате, контрагенту…", "Пошук за сумою, датою, контрагентом…", "Search…")}">
        </div>
        <div class="rc-row-actions rc-row-actions-top">
          ${s.diffCount ? `<button type="button" class="btn rc-ai-btn" id="rcAiExplain"${st.busyAiExplain ? " disabled" : ""}>${st.busyAiExplain ? t("✨ Разбираем…", "✨ Розбираємо…", "✨ Analyzing…") : t("✨ Разобрать расхождения с ИИ", "✨ Розібрати розбіжності з ШІ", "✨ Explain with AI")}</button>` : ""}
          <button type="button" class="btn" id="rcExportCsv">${t("Скачать сверку в Excel", "Завантажити звірку в Excel", "Download CSV")}</button>
        </div>
        ${quickHints.length && !st.aiExplain ? `<div class="rc-quick-hint">💡 ${t("Найдены зацепки — ", "Знайдено підказки — ", "Clues — ")}${esc(quickHints.join(" · "))}.</div>` : ""}
        ${rows.length
          ? `<div class="rc-table-wrap"><table class="rc-table">
              <thead><tr>
                <th>${t("Статус", "Статус", "Status")}</th>
                <th>${t("По данным Адоная", "За даними Адоная", "Adonai")}</th>
                <th>${t("По внешним данным", "За зовнішніми даними", "External")}</th>
              </tr></thead>
              <tbody>${rows.slice(0, 300).map((r) => `<tr class="st-${r.status}">
                <td><span class="rc-badge ${r.status}">${esc(statusLbl(r))}</span></td>
                <td>${r.bank
                  ? `<div class="rc-cell-main ${r.bank.direction === "C" ? "rc-cell-in" : "rc-cell-out"}">${r.bank.direction === "C" ? "+" : "−"}${esc(fmtKop(r.bank.amountKop))} ₴</div>
                     <div class="rc-cell-sub">${esc(fmtDate(r.bank.date))}${r.bank.doc_number ? " · " + esc(r.bank.doc_number) : ""}</div>
                     ${r.bank.account ? `<div class="rc-bank-tag">${esc(r.bank.company || a.company_name || "")} · ${esc(bankOf(r.bank.account))} ${esc(ibanTail(r.bank.account))}</div>` : ""}
                     ${r.bank.counterparty ? `<div class="rc-cell-sub"><b>${esc(r.bank.counterparty)}</b></div>` : ""}
                     ${r.bank.purpose ? `<div class="rc-cell-sub">${esc(r.bank.purpose)}</div>` : ""}`
                  : `<span class="rc-cell-sub">— ${t("нет в Адонае", "немає в Адонаї", "missing")}</span>`}</td>
                <td>${r.ext
                  ? `<div class="rc-cell-main">${esc(fmtKop(r.ext.amountKop))} ₴${r.ext.dir ? " · " + esc(r.ext.dir === "D" ? "Дт" : r.ext.dir === "C" ? "Кт" : r.ext.dir === "IN" ? "+" : "−") : ""}</div>
                     <div class="rc-cell-sub">${esc(fmtDate(r.ext.date))}${r.ext.doc ? " · " + esc(r.ext.doc) : ""}</div>
                     ${r.ext.cp ? `<div class="rc-cell-sub"><b>${esc(r.ext.cp)}</b></div>` : ""}
                     ${r.ext.desc ? `<div class="rc-cell-sub">${esc(r.ext.desc)}</div>` : ""}`
                  : `<span class="rc-cell-sub">— ${t("нет во внешних данных", "немає у зовнішніх даних", "missing")}</span>`}</td>
              </tr>`).join("")}</tbody>
            </table></div>`
          : `<p class="rc-ok-note">${a.our_rows.length || a.ext_rows.length ? (st.diffFilter === "diff" ? t("Расхождений не найдено — всё сошлось ✓", "Розбіжностей не знайдено — усе зійшлося ✓", "No mismatches ✓") : t("По этому фильтру строк нет.", "За цим фільтром рядків немає.", "No rows.")) : t("Заполните сначала вкладки «По данным Адоная» и «По внешним данным».", "Заповніть спочатку вкладки «За даними Адоная» та «За зовнішніми даними».", "Fill both sides first.")}</p>`}
      </div>`;
    }

    function renderActView() {
      const a = st.act;
      const locked = Boolean(a.agreed);
      const tot = currentTotals();
      const coAccs = a.company_code ? st.balances.filter((b) => b.company_code === a.company_code) : [];

      main.innerHTML = `<section class="rc fade-in">
        <div class="rc-doc-topbar">
          <div class="rc-doc-topbar-left">
            <button type="button" class="btn" id="rcBackList" data-inner-back>← ${t("Журнал актов", "Журнал актів", "Journal")}</button>
            <div>
              <h1 class="rc-doc-title">${a.doc_number ? t("Акт сверки № ", "Акт звірки № ", "Act № ") + esc(a.doc_number) : t("Новый акт сверки", "Новий акт звірки", "New reconciliation act")}</h1>
              <div class="rc-cell-sub">${a.agreed ? t("Согласован ✓", "Узгоджено ✓", "Agreed ✓") + (a.agreed_by_name ? " · " + esc(a.agreed_by_name) : "") : (st.dirty ? t("Есть несохранённые изменения", "Є незбережені зміни", "Unsaved changes") : t("Черновик", "Чернетка", "Draft"))}</div>
            </div>
          </div>
          <div class="rc-doc-topbar-right">
            <button type="button" class="btn" id="rcPrintBtn">🖨 ${t("Печать / PDF", "Друк / PDF", "Print / PDF")}</button>
            <button type="button" class="btn btn-primary" id="rcSaveBtn"${st.busySave ? " disabled" : ""}>${st.busySave ? t("Сохраняем…", "Зберігаємо…", "Saving…") : t("Сохранить акт", "Зберегти акт", "Save act")}</button>
          </div>
        </div>

        <div class="rc-card">
          <div class="rc-grid">
            <label class="rc-field">${t("Режим сверки", "Режим звірки", "Mode")}
              <select class="select" id="rcMode"${locked ? " disabled" : ""}>
                <option value="bank"${a.mode === "bank" ? " selected" : ""}>${t("Банковская выписка ↔ внешний файл", "Банківська виписка ↔ зовнішній файл", "Bank statement vs file")}</option>
                <option value="counterparty"${a.mode === "counterparty" ? " selected" : ""}>${t("Акт сверки с контрагентом", "Акт звірки з контрагентом", "Counterparty act")}</option>
              </select>
            </label>
            <label class="rc-field">${t("Организация / ФОП *", "Організація / ФОП *", "Company / FOP *")}
              <select class="select" id="rcCompany"${locked ? " disabled" : ""}>
                <option value="">${t("— Выберите организацию или ФОП —", "— Оберіть організацію або ФОП —", "— Select company —")}</option>
                ${st.companies.map((c) => `<option value="${esc(c.code)}"${a.company_code === c.code ? " selected" : ""}>${esc(c.name)}</option>`).join("")}
              </select>
            </label>
            <label class="rc-field">${t("Банковский счёт", "Банківський рахунок", "Bank account")}
              <select class="select" id="rcAccount"${locked || !a.company_code ? " disabled" : ""}>
                ${!a.company_code
                  ? `<option value="">${t("Сначала выберите ФОП", "Спочатку оберіть ФОП", "Select company first")}</option>`
                  : (coAccs.length > 1 ? `<option value="">${t(`Все счета (${coAccs.length})`, `Усі рахунки (${coAccs.length})`, `All accounts (${coAccs.length})`)}</option>` : "") +
                    coAccs.map((b) => `<option value="${esc(b.account)}"${a.account === b.account ? " selected" : ""}>${esc(formatAccountLabel(b))}</option>`).join("")}
              </select>
            </label>
            <label class="rc-field">${t("Период сверки", "Період звірки", "Period")}
              <div class="rc-dates">
                <input type="date" class="input" id="rcFrom" value="${esc(a.period_from || "")}"${locked ? " disabled" : ""}>
                <input type="date" class="input" id="rcTo" value="${esc(a.period_to || "")}"${locked ? " disabled" : ""}>
              </div>
            </label>
            <label class="rc-field">${a.mode === "counterparty" ? t("Контрагент", "Контрагент", "Counterparty") : t("Контрагент (необязательно)", "Контрагент (необов’язково)", "Counterparty (optional)")}
              <input class="input" id="rcCpInput" list="rcCpList" value="${esc(a.counterparty_name || "")}" placeholder="${t("Все контрагенты или введите название", "Усі контрагенти або введіть назву", "Counterparty name")}"${locked ? " disabled" : ""}>
              <datalist id="rcCpList">${st.counterparties.map((c) => `<option value="${esc(c.label)}"></option>`).join("")}</datalist>
            </label>
            <label class="rc-field">${t("Договор", "Договір", "Contract")}
              <input class="input" id="rcContract" value="${esc(a.contract_name || "")}" placeholder="${t("Основной договор", "Основний договір", "Main contract")}"${locked ? " disabled" : ""}>
            </label>
            <label class="rc-field">${t("Нач. сальдо — наши данные (₴)", "Поч. сальдо — наші дані (₴)", "Opening balance (ours)")}
              <input class="input" id="rcOpenOur" value="${esc(kopToInput(a.opening_our_kop))}" placeholder="0,00 (с минусом если Кт)"${locked ? " disabled" : ""}>
            </label>
            <label class="rc-field">${t("Нач. сальдо — внешние данные (₴)", "Поч. сальдо — зовнішні дані (₴)", "Opening balance (external)")}
              <input class="input" id="rcOpenExt" value="${esc(kopToInput(a.opening_ext_kop))}" placeholder="0,00"${locked ? " disabled" : ""}>
            </label>
          </div>

          <div class="rc-agree-bar ${a.agreed ? "is-agreed" : ""}">
            <label class="rc-agree-check">
              <input type="checkbox" id="rcAgreed"${a.agreed ? " checked" : ""}>
              <span><b>${t("Сверка согласована", "Звірку узгоджено", "Reconciliation agreed")}</b> — ${t("зафиксировать акт как подписанный и показать итоговое расхождение", "зафіксувати акт як підписаний і показати підсумкову розбіжність", "lock as signed and show final difference")}</span>
            </label>
            ${a.agreed ? `<span class="rc-badge matched">${t("Зафиксировано ✓", "Зафіксовано ✓", "Locked ✓")}</span>` : ""}
          </div>

          <details class="rc-details">
            <summary>${t("Дополнительные реквизиты и параметры (номер, дата акта, допуск по дням, Дт/Кт)", "Додаткові реквізити та параметри (номер, дата акта, допуск по днях, Дт/Кт)", "Extra fields & matching options")}</summary>
            <div class="rc-grid rc-grid-mt">
              <label class="rc-field">${t("Номер акта (авто)", "Номер акта (авто)", "Act №")}
                <input class="input" id="rcDocNum" value="${esc(a.doc_number || "")}" placeholder="${t("Присвоится при сохранении", "Присвоїться при збереженні", "Auto")}"${locked ? " disabled" : ""}>
              </label>
              <label class="rc-field">${t("Дата акта", "Дата акта", "Act date")}
                <input type="date" class="input" id="rcDocDate" value="${esc(a.doc_date || "")}"${locked ? " disabled" : ""}>
              </label>
              <label class="rc-field">${t("Допуск по дате платежа", "Допуск за датою платежу", "Date tolerance")}
                <select class="select" id="rcTol">
                  <option value="0"${st.toleranceDays === 0 ? " selected" : ""}>${t("День в день (0 дн.)", "День у день (0 дн.)", "0 days")}</option>
                  <option value="1"${st.toleranceDays === 1 ? " selected" : ""}>± 1 ${t("день", "день", "day")}</option>
                  <option value="3"${st.toleranceDays === 3 ? " selected" : ""}>± 3 ${t("дня", "дні", "days")}</option>
                  <option value="7"${st.toleranceDays === 7 ? " selected" : ""}>± 7 ${t("дней", "днів", "days")}</option>
                </select>
              </label>
              <label class="rc-field">${t("Как сверять Дт / Кт", "Як звіряти Дт / Кт", "Direction mode")}
                <select class="select" id="rcDirMode">
                  <option value="any"${st.dirMode === "any" ? " selected" : ""}>${t("По сумме (универсально)", "За сумою (універсально)", "By amount")}</option>
                  <option value="mirror"${st.dirMode === "mirror" ? " selected" : ""}>${t("Зеркально (акт контрагента)", "Дзеркально (акт контрагента)", "Mirrored")}</option>
                  <option value="direct"${st.dirMode === "direct" ? " selected" : ""}>${t("Прямо (выписка ↔ отчёт)", "Прямо (виписка ↔ звіт)", "Direct")}</option>
                </select>
              </label>
              <label class="rc-field">${t("Комментарий", "Коментар", "Comment")}
                <input class="input" id="rcComment" value="${esc(a.comment || "")}" placeholder="${t("Заметка бухгалтера…", "Нотатка бухгалтера…", "Note…")}"${locked ? " disabled" : ""}>
              </label>
            </div>
          </details>
        </div>

        <div class="rc-card">
          <div class="rc-tabs rc-main-tabs">
            <button type="button" class="rc-tab" data-at="our" aria-pressed="${st.actTab === "our"}">${t("По данным Адоная", "За даними Адоная", "Adonai data")}<span class="rc-tab-cnt">${a.our_rows.length}</span></button>
            <button type="button" class="rc-tab" data-at="ext" aria-pressed="${st.actTab === "ext"}">${t("По внешним данным", "За зовнішніми даними", "External data")}<span class="rc-tab-cnt">${a.ext_rows.length}</span></button>
            <button type="button" class="rc-tab" data-at="diff" aria-pressed="${st.actTab === "diff"}">${t("Сверка и расхождения", "Звірка та розбіжності", "Compare & mismatches")}<span class="rc-tab-cnt">${st.cmpResult?.summary?.diffCount || 0}</span></button>
          </div>
          ${st.actTab === "our" ? renderOurTab(a, locked) : st.actTab === "ext" ? renderExtTab(a, locked) : renderDiffTab(a)}
        </div>

        <div class="rc-card rc-footer-strip">
          <div class="rc-footer-nums">
            <div><span>${t("Остаток на начало (наш):", "Залишок на початок (наш):", "Opening (ours):")}</span> <b>${esc(fmtSignedKop(tot.openingOurKop))} ₴</b></div>
            <div><span>${t("Остаток на конец (наш):", "Залишок на кінець (наш):", "Closing (ours):")}</span> <b>${esc(fmtSignedKop(tot.closingOurKop))} ₴</b></div>
            <div><span>${t("Остаток на конец (внешн.):", "Залишок на кінець (зовн.):", "Closing (ext):")}</span> <b>${esc(fmtSignedKop(tot.closingExtKop))} ₴</b></div>
            <div class="${tot.diffKop ? "rc-cell-out" : "rc-cell-in"}"><span>${t("Расхождение:", "Розбіжність:", "Difference:")}</span> <b>${esc(fmtSignedKop(tot.diffKop))} ₴</b></div>
          </div>
          <div class="rc-signed-bar">
            <span>📎 ${t("Скан подписанного акта (PDF / фото):", "Скан підписаного акта (PDF / фото):", "Signed act scan:")}</span>
            ${a.signed_file_path
              ? `<button type="button" class="rc-link-btn" id="rcOpenSigned">${esc(a.signed_file_name || t("Открыть скан", "Відкрити скан", "Open scan"))}</button>`
              : `<span class="rc-cell-sub">${t("не прикреплён", "не прикріплено", "none")}</span>`}
            <button type="button" class="btn rc-btn-sm" id="rcUploadSignedBtn"${st.busySigned ? " disabled" : ""}>${st.busySigned ? t("Загружаем…", "Завантажуємо…", "Uploading…") : (a.signed_file_path ? t("Заменить скан", "Замінити скан", "Replace") : t("Прикрепить скан", "Прикріпити скан", "Attach scan"))}</button>
            <input type="file" id="rcSignedFile" accept=".pdf,.png,.jpg,.jpeg,.webp" hidden>
          </div>
        </div>
      </section>
      ${renderPrintSheet()}`;

      const $ = (s) => main.querySelector(s);
      $("#rcBackList").onclick = () => { st.view = "list"; loadJournal(); };
      $("#rcSaveBtn").onclick = () => saveAct(false);
      $("#rcPrintBtn").onclick = () => window.print();

      // Header bindings
      const modeEl = $("#rcMode");
      if (modeEl) modeEl.onchange = (e) => {
        a.mode = e.target.value;
        st.dirMode = a.mode === "counterparty" ? "mirror" : "any";
        st.dirty = true; recomputeComparison(); render();
      };
      const coEl = $("#rcCompany");
      if (coEl) coEl.onchange = (e) => {
        a.company_code = e.target.value;
        const co = st.companies.find((c) => c.code === a.company_code);
        a.company_name = co ? co.name : "";
        const accs = st.balances.filter((b) => b.company_code === a.company_code);
        if (accs.length === 1) { a.account = accs[0].account; a.account_label = formatAccountLabel(accs[0]); }
        else { a.account = ""; a.account_label = accs.length > 1 ? t(`Все счета (${accs.length})`, `Усі рахунки (${accs.length})`, `All accounts`) : ""; }
        st.dirty = true; render();
      };
      const accEl = $("#rcAccount");
      if (accEl) accEl.onchange = (e) => {
        a.account = e.target.value;
        const b = st.balances.find((x) => x.account === a.account);
        a.account_label = b ? formatAccountLabel(b) : "";
        st.dirty = true;
      };
      const frEl = $("#rcFrom"); if (frEl) frEl.onchange = (e) => { a.period_from = e.target.value; st.datesLocked = true; st.dirty = true; };
      const toEl = $("#rcTo"); if (toEl) toEl.onchange = (e) => { a.period_to = e.target.value; st.datesLocked = true; st.dirty = true; };
      const cpEl = $("#rcCpInput");
      if (cpEl) cpEl.oninput = (e) => {
        a.counterparty_name = e.target.value;
        const match = st.counterparties.find((c) => c.label === e.target.value || c.name === e.target.value);
        a.counterparty_id = match ? match.id : null;
        if (match) a.counterparty_name = match.name;
        st.dirty = true;
      };
      const ctrEl = $("#rcContract"); if (ctrEl) ctrEl.oninput = (e) => { a.contract_name = e.target.value; st.dirty = true; };
      const ooEl = $("#rcOpenOur"); if (ooEl) ooEl.onchange = (e) => { a.opening_our_kop = parseAmountKopecks(e.target.value) || 0; st.dirty = true; render(); };
      const oeEl = $("#rcOpenExt"); if (oeEl) oeEl.onchange = (e) => { a.opening_ext_kop = parseAmountKopecks(e.target.value) || 0; st.dirty = true; render(); };
      const agEl = $("#rcAgreed"); if (agEl) agEl.onchange = (e) => { a.agreed = e.target.checked; st.dirty = true; render(); };
      const dnEl = $("#rcDocNum"); if (dnEl) dnEl.oninput = (e) => { a.doc_number = e.target.value; st.dirty = true; };
      const ddEl = $("#rcDocDate"); if (ddEl) ddEl.onchange = (e) => { a.doc_date = e.target.value; st.dirty = true; };
      const tolEl = $("#rcTol"); if (tolEl) tolEl.onchange = (e) => { st.toleranceDays = Number(e.target.value); recomputeComparison(); render(); };
      const dmEl = $("#rcDirMode"); if (dmEl) dmEl.onchange = (e) => { st.dirMode = e.target.value; recomputeComparison(); render(); };
      const cmEl = $("#rcComment"); if (cmEl) cmEl.oninput = (e) => { a.comment = e.target.value; st.dirty = true; };

      // Main 3 tabs
      main.querySelectorAll("[data-at]").forEach((b) => {
        b.onclick = () => { st.actTab = b.dataset.at; if (st.actTab === "diff") recomputeComparison(); render(); };
      });

      // Signed scan attachment
      const upBtn = $("#rcUploadSignedBtn"), sFile = $("#rcSignedFile"), opBtn = $("#rcOpenSigned");
      if (upBtn && sFile) {
        upBtn.onclick = () => sFile.click();
        sFile.onchange = () => { if (sFile.files?.[0]) handleSignedUpload(sFile.files[0]); sFile.value = ""; };
      }
      if (opBtn) opBtn.onclick = openSignedScan;

      // Tab 1 bindings
      const fb = $("#rcFillBank"); if (fb) fb.onclick = fillFromBank;
      const aor = $("#rcAddOurRow");
      if (aor) aor.onclick = () => { a.our_rows.push({ date: a.period_to || isoToday(), doc: "", cp: a.counterparty_name || "", desc: "", debitKop: 0, creditKop: 0 }); st.dirty = true; render(); };
      const coBtn = $("#rcClearOur");
      if (coBtn) coBtn.onclick = () => { a.our_rows = []; st.dirty = true; recomputeComparison(); render(); };
      main.querySelectorAll("[data-our-f]").forEach((inp) => {
        inp.onchange = () => {
          const i = Number(inp.dataset.i), f = inp.dataset.ourF, r = a.our_rows[i];
          if (!r) return;
          if (f === "debit") { r.debitKop = Math.abs(parseAmountKopecks(inp.value) || 0); if (r.debitKop > 0) r.creditKop = 0; }
          else if (f === "credit") { r.creditKop = Math.abs(parseAmountKopecks(inp.value) || 0); if (r.creditKop > 0) r.debitKop = 0; }
          else r[f] = inp.value;
          st.dirty = true; recomputeComparison(); render();
        };
      });
      main.querySelectorAll("[data-our-del]").forEach((b) => {
        b.onclick = () => { a.our_rows.splice(Number(b.dataset.ourDel), 1); st.dirty = true; recomputeComparison(); render(); };
      });

      // Tab 2 bindings
      const drop = $("#rcDrop"), fIn = $("#rcFile");
      if (drop && fIn) {
        drop.onclick = () => fIn.click();
        drop.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fIn.click(); } };
        drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("drag"); };
        drop.ondragleave = () => drop.classList.remove("drag");
        drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("drag"); if (e.dataTransfer?.files?.[0]) handleExternalFile(e.dataTransfer.files[0]); };
        fIn.onchange = () => { if (fIn.files?.[0]) handleExternalFile(fIn.files[0]); fIn.value = ""; };
      }
      const aiSt = $("#rcAiStructure"); if (aiSt) aiSt.onclick = runAiStructure;
      const aer = $("#rcAddExtRow");
      if (aer) aer.onclick = () => { a.ext_rows.push({ date: a.period_to || isoToday(), doc: "", cp: a.counterparty_name || "", desc: "", debitKop: 0, creditKop: 0 }); st.dirty = true; render(); };
      const ceBtn = $("#rcClearExt");
      if (ceBtn) ceBtn.onclick = () => { a.ext_rows = []; a.file_name = ""; st.rawSheets = []; st.mapping = null; st.aiFileNote = ""; st.dirty = true; recomputeComparison(); render(); };
      const ppBtn = $("#rcParsePaste");
      if (ppBtn) ppBtn.onclick = () => {
        const txt = ($("#rcPaste")?.value || "").trim();
        if (!txt) return;
        const rows = parseDelimitedText(txt);
        if (!rows.length) { st.uploadMsg = t("Не удалось разобрать вставленный текст.", "Не вдалося розібрати текст.", "Could not parse text."); render(); return; }
        a.file_name = t("Вставленная таблица", "Вставлена таблиця", "Pasted table");
        st.fileKind = "paste";
        st.rawSheets = [{ name: a.file_name, rows }];
        st.sheetIdx = 0; st.mapping = null; st.datesLocked = false;
        applyExtractedToAct();
        render();
      };
      const shEl = $("#rcSheet");
      if (shEl) shEl.onchange = () => { st.sheetIdx = Number(shEl.value); st.mapping = null; st.aiFileNote = ""; applyExtractedToAct(); render(); };
      main.querySelectorAll("[data-col]").forEach((sel) => {
        sel.onchange = () => { st.mapping[sel.dataset.col] = Number(sel.value); applyExtractedToAct(); render(); };
      });
      main.querySelectorAll("[data-ext-f]").forEach((inp) => {
        inp.onchange = () => {
          const i = Number(inp.dataset.i), f = inp.dataset.extF, r = a.ext_rows[i];
          if (!r) return;
          if (f === "debit") { r.debitKop = Math.abs(parseAmountKopecks(inp.value) || 0); if (r.debitKop > 0) r.creditKop = 0; }
          else if (f === "credit") { r.creditKop = Math.abs(parseAmountKopecks(inp.value) || 0); if (r.creditKop > 0) r.debitKop = 0; }
          else r[f] = inp.value;
          st.dirty = true; recomputeComparison(); render();
        };
      });
      main.querySelectorAll("[data-ext-del]").forEach((b) => {
        b.onclick = () => { a.ext_rows.splice(Number(b.dataset.extDel), 1); st.dirty = true; recomputeComparison(); render(); };
      });

      // Tab 3 bindings
      main.querySelectorAll("[data-df]").forEach((b) => { b.onclick = () => { st.diffFilter = b.dataset.df; render(); }; });
      const ds = $("#rcDiffSearch");
      if (ds) ds.oninput = () => { st.diffSearch = ds.value; render(); const el = $("#rcDiffSearch"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };
      const aeBtn = $("#rcAiExplain"); if (aeBtn) aeBtn.onclick = runAiExplain;
      const exBtn = $("#rcExportCsv"); if (exBtn) exBtn.onclick = exportActCsv;
    }

    function render() {
      if (!main.isConnected) return;
      if (st.view === "act" && st.act) renderActView();
      else renderJournalView();
    }

    render();

    // Load reference lists + journal in parallel
    try {
      if (companiesReady) await companiesReady;
      const [coRes, balRes, cpRes] = await Promise.all([
        st.companies.length ? Promise.resolve({ data: st.companies }) : Api.select("site_companies", [["select", "code,name"], ["order", "name.asc"]]),
        Api.select("site_balances", [["select", "account,company_code,company,account_name,currency"], ["order", "company_code.asc,balance.desc.nullslast"]]),
        Api.all("site_counterparties", "id,name,code,last_op")
      ]);
      if (!main.isConnected) return;
      st.companies = Array.isArray(coRes?.data) ? coRes.data : [];
      st.balances = Array.isArray(balRes?.data) ? balRes.data : [];
      st.counterparties = (Array.isArray(cpRes) ? cpRes : []).sort((a, b) => String(b.last_op || "").localeCompare(String(a.last_op || ""))).map((c) => ({
        id: c.id, name: c.name || "", code: c.code || "",
        label: c.code ? `${c.name} (${c.code})` : (c.name || "")
      }));
    } catch (_) {}
    await loadJournal();
    const rcMatch = location.hash.match(/^#\/reconcile\/([^?#]+)/);
    if (rcMatch && main.isConnected) {
      await openActById(decodeURIComponent(rcMatch[1]));
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
