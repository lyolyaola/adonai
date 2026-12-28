// Таблица из вложения: assets/mail-sheet.js на вымышленных книгах .xlsx и .xls. node sheet.mjs <корень репозитория>
import fs from "node:fs"; import vm from "node:vm"; import { Buffer } from "node:buffer"; import { T, done } from "./t.mjs"; import { xlsx, xls, zip, C, S } from "./books.mjs";
vm.runInThisContext(fs.readFileSync((process.argv[2] || new URL("../../..", import.meta.url).pathname) + "/assets/mail-sheet.js", "utf8"));
const read = async (b) => { try { return await globalThis.MailSheet.read(new Uint8Array(b)); } catch (e) { return "ошибка"; } };
const want = [[S[0], "", "", "", "", ""], ["№", "Товар", "Кількість", "", "Ціна", "Сума"], ["1", S[6], "20", "шт", "28,92", "578,40"], ["", "", "", "", "Разом:", "578,40"], [S[9], "", "", "", "", "28.12.2026"]];
let r = await read(xlsx()); T(".xlsx: заказ целиком, пустые столбцы убраны, деньги с копейками, дата датой", [r.length, r[0].name, r[0].rows, r[0].cut], [1, "Заказ", want, false]);
r = await read(xls()); T(".xls: то же самое", [r.length, r[0].name, r[0].rows, r[0].cut], [1, "Заказ", want, false]);
T(".xls: строка разрезана между записями в любом месте", (await Promise.all([2, 4, 10, 30, 50].map(async (n) => (await read(xls(C, n)))[0].rows[0][0]))).filter((x) => x !== S[0]), []);
T("не таблица, пустой файл и обрывки — ошибка, а не мусор", [await read(Buffer.from("%PDF-1.4")), await read(Buffer.alloc(0)), await read(xlsx().subarray(0, 300)), await read(zip({ "word/document.xml": "<w/>" }))], Array(4).fill("ошибка"));
r = xls(); let bad = 0; for (let i = 0; i < 300; i++) { const b = Buffer.from(r); for (let k = 0; k < 6; k++) b[(i * 7919 + k * 104729) % b.length] = (i * 31 + k * 17) & 255; const t = Date.now(); await read(b); if (Date.now() - t > 1500) bad++; } T("испорченный .xls не подвешивает страницу", bad, 0);
const big = zip({ "xl/workbook.xml": '<workbook><sheets><sheet name="a" r:id="r1"/></sheets></workbook>', "xl/_rels/workbook.xml.rels": '<R><Relationship Id="r1" Target="worksheets/sheet1.xml"/></R>', "xl/worksheets/sheet1.xml": " ".repeat(30e6) }); T("маленький файл с огромным содержимым остановлен", [big.length < 100000, await read(big)], [true, "ошибка"]);
r = await read(xlsx(Array.from({ length: 900 }, (_, i) => [i, 0, i + 1]))); T("очень длинная таблица: первые 600 строк и пометка", [r[0].rows.length, r[0].cut], [600, true]);
done();
