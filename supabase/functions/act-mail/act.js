// Акт сверки один-эс -> книга Excel, как печатная форма «Акт звірки взаємних розрахунків»: слева наши данные, справа данные контрагента. Без сторонних библиотек.
// d — ответ базы cp_act_doc. Если сторона контрагента в один-эс пуста, его столбцы остаются пустыми: он заполнит сам.
import { Buffer } from "node:buffer";
import { deflateRawSync } from "node:zlib";
export const day = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "";
export const cents = (v) => Math.round((Number(v) || 0) * 100);
export const money = (c) => { const a = Math.abs(c), s = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+$)/g, " "); return `${s},${String(a % 100).padStart(2, "0")}`; };
const sum = (l, k) => l.reduce((a, r) => a + cents(r[k]), 0);

// итоги в копейках; + значит «контрагент должен нам»
export function totals(d) {
  const o = d.ours || [], t = d.theirs || [], start = cents(d.start), od = sum(o, "d"), oc = sum(o, "c"), td = sum(t, "d"), tc = sum(t, "c");
  return { start, od, oc, end: start + od - oc, td, tc, tend: -start + td - tc, filled: t.length > 0 };
}
export const debt = (d, c) => c === 0 ? "заборгованість відсутня" : `заборгованість на користь ${c > 0 ? d.org : d.cp} становить ${money(c)} грн`;
export const fileName = (d) => `Акт звірки ${d.no} на ${day(d.to)}.xlsx`.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ");

// строки листа: [значения…], стиль; число — сумма в копейках { n }
export function rows(d) {
  const T = totals(d), R = [], add = (kind, ...c) => R.push({ kind, c }), n = (c) => c ? { n: c } : "", side = (c) => c === 0 ? [{ n: 0 }, ""] : [n(c > 0 ? c : 0), n(c < 0 ? -c : 0)], code = (x) => x ? `, код ЄДРПОУ ${x}` : "";
  add("title", "АКТ ЗВІРКИ ВЗАЄМНИХ РОЗРАХУНКІВ"); add("sub", `№ ${d.no}, за період з ${day(d.from)} по ${day(d.to)}`);
  add("sub", `між ${d.org}${code(d.org_code)}, та ${d.cp}${code(d.cp_code)}`); add("sub", d.contract ? `за договором: ${d.contract}` : "за всіма договорами"); add("gap");
  add("side", `За даними ${d.org}, грн`, "", "", "", `За даними ${d.cp}, грн`); add("head", "№", "Зміст запису", "Дебет", "Кредит", "№", "Зміст запису", "Дебет", "Кредит");
  const o = d.ours || [], t = d.theirs || [], f = T.filled;
  add("bold", "", "Сальдо початкове", ...side(T.start), "", f ? "Сальдо початкове" : "", ...(f ? side(-T.start) : ["", ""]));
  const cell = (r, i) => r ? [String(i + 1), r.name || day(r.at), n(cents(r.d)), n(cents(r.c))] : ["", "", "", ""];
  for (let i = 0; i < Math.max(o.length, t.length); i++) add("row", ...cell(o[i], i), ...cell(t[i], i));
  add("bold", "", "Обороти за період", n(T.od), n(T.oc), "", f ? "Обороти за період" : "", ...(f ? [n(T.td), n(T.tc)] : ["", ""]));
  add("bold", "", "Сальдо кінцеве", ...side(T.end), "", f ? "Сальдо кінцеве" : "", ...(f ? side(T.tend) : ["", ""])); add("gap");
  add("text", `За даними ${d.org} на ${day(d.to)} ${debt(d, T.end)}`); add("gap");
  add("sign", `Від ${d.org}`, "", "", "", `Від ${d.cp}`); add("gap"); add("sign", "______________________  (____________________)", "", "", "", "______________________  (____________________)"); add("sign", "М.П.", "", "", "", "М.П.");
  return R;
}

/* ---------- .xlsx ---------- */
const x = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }), crc = (b) => { let c = ~0; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zip(files) {
  const out = [], dir = []; let at = 0;
  for (const [name, text] of files) {
    const nm = Buffer.from(name), raw = Buffer.from(text, "utf8"), z = deflateRawSync(raw), h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc(raw), 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42); dir.push(c, nm); out.push(h, nm, z); at += 30 + nm.length + z.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...out, d, e]);
}
// стили: 0 обычный, 1 заголовок, 2 подзаголовок по центру, 3 шапка, 4 текст в рамке, 5 сумма, 6 жирный текст, 7 жирная сумма, 8 текст с переносом, 9 № в рамке
const STYLE = { title: [1, 1], sub: [2, 2], side: [3, 3], head: [3, 3], row: [4, 5], bold: [6, 7], text: [8, 8], sign: [0, 0], gap: [0, 0] };
export function book(d) {
  const R = rows(d), merges = [], body = R.map((r, i) => {
    const y = i + 1, [st, sn] = STYLE[r.kind], wide = ["title", "sub", "text"].includes(r.kind), pair = ["side", "sign"].includes(r.kind), c = [];
    if (wide) merges.push(`A${y}:H${y}`); if (pair) merges.push(`A${y}:D${y}`, `E${y}:H${y}`);
    const box = ["side", "head", "row", "bold"].includes(r.kind), len = box ? 8 : r.c.length;
    for (let k = 0; k < len; k++) { const v = r.c[k] ?? "", ref = "ABCDEFGH"[k] + y, s = r.kind === "row" && k % 4 === 0 ? 9 : k % 4 > 1 ? sn : st;
      c.push(v === "" ? (box ? `<c r="${ref}" s="${s}"/>` : "") : typeof v === "object" ? `<c r="${ref}" s="${s}"><v>${(v.n / 100).toFixed(2)}</v></c>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${x(v)}</t></is></c>`); }
    // объединённые ячейки Excel сам по высоте не растягивает: считаем строки по длине
    const w = wide ? 118 : pair ? 58 : 0, ln = w ? Math.max(1, ...r.c.map((v) => Math.ceil(String(v).length / w))) : 1;
    return `<row r="${y}"${w && ln > 1 ? ` ht="${15 * ln + 2}" customHeight="1"` : ""}>${c.join("")}</row>`; }).join("");
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", RL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", CT = "application/vnd.openxmlformats-officedocument.spreadsheetml.", bd = '<left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/>';
  const xf = (num, font, border, al) => `<xf numFmtId="${num}" fontId="${font}" fillId="0" borderId="${border}" xfId="0"${num ? ' applyNumberFormat="1"' : ""} applyFont="1" applyBorder="1" applyAlignment="1"><alignment ${al}/></xf>`;
  return zip([
    ["[Content_Types].xml", `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CT}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${CT}worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${CT}styles+xml"/></Types>`],
    ["_rels/.rels", `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${head}<workbook xmlns="${M}" xmlns:r="${RL}"><sheets><sheet name="Акт звірки" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${RL}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${head}<styleSheet xmlns="${M}"><fonts count="3"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="13"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border/><border>${bd}</border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="10">${xf(0, 0, 0, 'vertical="top"')}${xf(0, 2, 0, 'horizontal="center"')}${xf(0, 0, 0, 'horizontal="center" vertical="top" wrapText="1"')}${xf(0, 1, 1, 'horizontal="center" vertical="center" wrapText="1"')}${xf(0, 0, 1, 'vertical="top" wrapText="1"')}${xf(4, 0, 1, 'horizontal="right" vertical="top"')}${xf(0, 1, 1, 'vertical="top" wrapText="1"')}${xf(4, 1, 1, 'horizontal="right" vertical="top"')}${xf(0, 0, 0, 'vertical="top" wrapText="1"')}${xf(0, 0, 1, 'horizontal="center" vertical="top"')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ["xl/worksheets/sheet1.xml", `${head}<worksheet xmlns="${M}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><cols>${[5, 32, 14, 14, 5, 32, 14, 14].map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${body}</sheetData><mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`]]);
}

// письмо по умолчанию. Подпись — ИИ-агент, а не Оля (её правило); приглашения на сайт контрагентам не ставим
export const letter = (d) => ({ subject: `Акт звірки № ${d.no} на ${day(d.to)}, ${d.org}`.slice(0, 200),
  body: `Добрий день!\n\nНадсилаємо акт звірки взаємних розрахунків № ${d.no} за період з ${day(d.from)} по ${day(d.to)} між ${d.org} та ${d.cp}.\nЗа нашими даними на ${day(d.to)} ${debt(d, totals(d).end)}.\n\nАкт у вкладенні. Будь ласка, перевірте його. Якщо все сходиться, надішліть підписаний примірник у відповідь на цей лист. Якщо ні, напишіть, у чому різниця.\n\nЗ повагою,\nClaude, ШІ-агент ${d.org}` });
