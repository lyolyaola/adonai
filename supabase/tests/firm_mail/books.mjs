// Собирает маленькие книги Excel с вымышленным заказом: .xlsx (как пишет 1С: SharedStrings.xml с большой буквы) и .xls
import zlib from "node:zlib"; import { Buffer } from "node:buffer";
const crc = (b) => zlib.crc32 ? zlib.crc32(b) : 0;
export function zip(files) {
  const a = [], c = []; let at = 0;
  for (const [name, text] of Object.entries(files)) { const n = Buffer.from(name), raw = Buffer.from(text), d = zlib.deflateRawSync(raw), h = Buffer.alloc(30), e = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc(raw), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    e.writeUInt32LE(0x02014b50); e.writeUInt16LE(8, 10); e.writeUInt32LE(crc(raw), 16); e.writeUInt32LE(d.length, 20); e.writeUInt32LE(raw.length, 24); e.writeUInt16LE(n.length, 28); e.writeUInt32LE(at, 42); a.push(h, n, d); c.push(e, n); at += 30 + n.length + d.length; }
  const cd = Buffer.concat(c), z = Buffer.alloc(22); z.writeUInt32LE(0x06054b50); z.writeUInt16LE(Object.keys(files).length, 8); z.writeUInt16LE(Object.keys(files).length, 10); z.writeUInt32LE(cd.length, 12); z.writeUInt32LE(at, 16); return Buffer.concat([...a, cd, z]);
}
export const S = ["Замовлення № 7 від 28 грудня", "№", "Товар", "Кількість", "Ціна", "Сума", "Кефір & «Приклад» <b>", "шт", "Разом:", "Всього найменувань 1, на суму 578,40 грн"];
const col = (n) => n > 25 ? "A" + String.fromCharCode(39 + n) : String.fromCharCode(65 + n), x = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
// [строка, столбец, значение, стиль]; столбцы далеко друг от друга, как в печатных формах 1С
export const C = [[1, 1, { s: 0 }], [3, 1, { s: 1 }], [3, 5, { s: 2 }], [3, 30, { s: 3 }], [3, 40, { s: 4 }], [3, 45, { s: 5 }], [4, 1, 1], [4, 5, { s: 6 }], [4, 30, 20], [4, 35, { s: 7 }], [4, 40, 28.92, 1], [4, 45, 578.4, 1], [5, 40, { s: 8 }], [5, 45, 578.4, 1], [6, 1, { s: 9 }], [6, 45, 46384, 2]];
export function xlsx(cells = C) {
  const rows = new Map(); for (const c of cells) rows.set(c[0], [...(rows.get(c[0]) || []), c]);
  return zip({ "xl/workbook.xml": '<workbook><sheets><sheet name="Сховано" sheetId="2" state="hidden" r:id="r9"/><sheet name="Заказ" sheetId="1" r:id="r1"/></sheets></workbook>', "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/SharedStrings.xml": `<sst>${S.map((s, i) => i === 2 ? `<si><r><t>То</t></r><r><t xml:space="preserve">вар</t></r></si>` : `<si><t>${x(s)}</t></si>`).join("")}</sst>`,
    "xl/styles.xml": '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="#,##0.00"/><numFmt numFmtId="171" formatCode="dd\\.mm\\.yyyy"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="171"/></cellXfs></styleSheet>',
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${[...rows].map(([r, l]) => `<row r="${r + 1}">${l.map(([, c, v, s]) => `<c r="${col(c)}${r + 1}"${s ? ` s="${s}"` : ""}${v.s != null ? ' t="s"' : ""}><v>${v.s ?? v}</v></c>`).join("")}</row>`).join("")}</sheetData></worksheet>` });
}
const rec = (t, ...p) => { const b = Buffer.concat(p), h = Buffer.alloc(4); h.writeUInt16LE(t); h.writeUInt16LE(b.length, 2); return Buffer.concat([h, b]); }, u2 = (...a) => { const b = Buffer.alloc(a.length * 2); a.forEach((v, i) => b.writeUInt16LE(v, i * 2)); return b; }, u4 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; }, f8 = (v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return b; };
export function xls(cells = C, split = 20) {
  const us = (s) => Buffer.concat([u2(s.length), Buffer.from([1]), Buffer.from(s, "utf16le")]), all = Buffer.concat(S.map(us)), BOF = (t) => rec(0x809, u2(0x600, t, 0, 0), u4(0), u4(0));
  // общие строки разрезаны посреди слова: продолжение начинается с повторного признака ширины
  const first = u2(S[0].length).length + 1 + split, sst = Buffer.concat([rec(0xFC, u4(S.length), u4(S.length), all.subarray(0, first)), rec(0x3C, Buffer.from([1]), all.subarray(first))]);
  const xf = (f) => rec(0xE0, u2(0, f, 0, 0, 0, 0, 0, 0, 0, 0)), fmt = (id, s) => rec(0x41E, u2(id, s.length), Buffer.from([0]), Buffer.from(s, "latin1")), name = Buffer.from("Заказ", "utf16le");
  const head = (at) => Buffer.concat([BOF(5), fmt(170, "#,##0.00"), fmt(171, "dd\\.mm\\.yyyy"), xf(0), xf(170), xf(171), rec(0x85, u4(at), Buffer.from([0, 0, 5, 1]), name), sst, rec(0x0A)]), at = head(0).length;
  const body = cells.map(([r, c, v, s = 0]) => v.s != null ? rec(0xFD, u2(r, c, s), u4(v.s)) : Number.isInteger(v) && v < 100 ? rec(0x27E, u2(r, c, s), u4((v << 2) | 2)) : v === 28.92 ? rec(0x6, u2(r, c, s), f8(v), u2(0), u4(0), u2(0)) : rec(0x203, u2(r, c, s), f8(v)));
  let w = Buffer.concat([head(at), BOF(16), ...body, rec(0x0A)]); w = Buffer.concat([w, Buffer.alloc(Math.max(0, 4608 - w.length))]); const n = Math.ceil(w.length / 512); w = Buffer.concat([w, Buffer.alloc(n * 512 - w.length)]);
  const h = Buffer.alloc(512, 0xFF); Buffer.from("D0CF11E0A1B11AE1", "hex").copy(h); h.fill(0, 8, 24); u2(0x3E, 3, 0xFFFE, 9, 6).copy(h, 24); h.fill(0, 34, 44); u4(1).copy(h, 44); u4(1).copy(h, 48); u4(0).copy(h, 52); u4(4096).copy(h, 56); u4(0xFFFFFFFE).copy(h, 60); u4(0).copy(h, 64); u4(0xFFFFFFFE).copy(h, 68); u4(0).copy(h, 72); u4(0).copy(h, 76);
  const fat = Buffer.alloc(512, 0xFF); u4(0xFFFFFFFD).copy(fat, 0); u4(0xFFFFFFFE).copy(fat, 4); for (let i = 0; i < n; i++) u4(i === n - 1 ? 0xFFFFFFFE : i + 3).copy(fat, 8 + i * 4);
  const ent = (nm, kind, s, size) => { const e = Buffer.alloc(128); Buffer.from(nm, "utf16le").copy(e); e.writeUInt16LE(nm.length * 2 + 2, 64); e[66] = kind; e.fill(0xFF, 68, 80); e.writeUInt32LE(s >>> 0, 116); e.writeUInt32LE(size, 120); return e; };
  return Buffer.concat([h, fat, ent("Root Entry", 5, 0xFFFFFFFE, 0), ent("Workbook", 2, 2, w.length), Buffer.alloc(256), w]);
}
