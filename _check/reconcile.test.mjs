import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import vm from "node:vm";

const reconcileCode = fs.readFileSync("assets/reconcile.js", "utf8");
const indexHtml = fs.readFileSync("index.html", "utf8");
const ctx = vm.createContext({
  TextDecoder, TextEncoder, Uint8Array, DataView, DecompressionStream,
  Date, Math, Number, String, Array, Object, Set, Map, RegExp, Error, parseInt
});
vm.runInContext(reconcileCode, ctx);
const E = ctx.adonaiReconcileEngine;

// Minimal valid ZIP builder (supports deflate-raw method 8) for testing real .xlsx files
function buildZip(entries) {
  const localParts = [], centralParts = [];
  let offset = 0;
  for (const [name, content, compress = true] of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const rawBuf = Buffer.from(content, "utf8");
    const dataBuf = compress ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = compress ? 8 : 0;
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, dataBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + dataBuf.length;
  }
  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test("parses Ukrainian/Russian dates, embedded 1C dates, rejects fake 2099 numbers, and parses kopeck amounts", () => {
  assert.equal(E.parseDateValue("15.12.2026"), "2026-12-15");
  assert.equal(E.parseDateValue("2026-12-15 14:30:00"), "2026-12-15");
  assert.equal(E.parseDateValue("05/11/26"), "2026-11-05");
  assert.equal(E.parseDateValue("Оплата постачальнику №12 від 15.12.2026"), "2026-12-15");
  assert.equal(E.parseDateValue("Платіж 00045 от 05.11.26 10:15"), "2026-11-05");
  // Plain 5-digit numbers (doc numbers / sums) MUST NOT be mistaken for dates
  assert.equal(E.parseDateValue("72989"), "");
  assert.equal(E.parseDateValue(72989), "");
  assert.equal(E.parseDateValue("45000"), "");
  assert.equal(E.excelSerialToIso(72989), "");
  // Valid Excel serial inside 2015..2032 only when explicitly allowed
  assert.equal(E.excelSerialToIso(46371), "2026-12-15");
  assert.equal(E.parseDateValue(46371, true), "2026-12-15");
  assert.equal(E.parseDateValue(46371, false), "");
  // Invalid calendar day rejected
  assert.equal(E.parseDateValue("31.02.2026"), "");
  // Number format detector rejects [Red] currency styles and accepts real date formats
  assert.equal(E.isDateFormatCode("#,##0.00;[Red]-#,##0.00"), false);
  assert.equal(E.isDateFormatCode("0.00;[Magenta]-0.00"), false);
  assert.equal(E.isDateFormatCode('#,##0" грн"'), false);
  assert.equal(E.isDateFormatCode("General"), false);
  assert.equal(E.isDateFormatCode("[$-419]dd.mm.yyyy;@"), true);
  assert.equal(E.isDateFormatCode("dd.mm.yy hh:mm"), true);
  // Kopeck amounts
  assert.equal(E.parseAmountKopecks("12 345,67 грн"), 1234567);
  assert.equal(E.parseAmountKopecks("-1\u00a0200,50"), -120050);
  assert.equal(E.parseAmountKopecks("(450.25)"), -45025);
  assert.equal(E.parseAmountKopecks("1,234.56"), 123456);
  assert.equal(E.parseAmountKopecks("—"), null);
  // Bank MFO lookup
  assert.equal(E.bankOf("UA123052990000026001234567890"), "ПриватБанк");
  assert.equal(E.ibanTail("UA123052990000026001234567890"), "···7890");
});

test("parses CSV (semicolon, tab, quotes, UTF-8 BOM, Windows-1251), 2-row 1C headers, and XML/HTML spreadsheets", async () => {
  const csv = "\uFEFFАкт звірки\nДата;Документ;Дебет;Кредит;Призначення\nСальдо на початок;;1000,00;;\n10.12.2026;Пл-101;;2 500,50;Оплата за товар\n12.12.2026;Пл-102;1 000,00;;Повернення\nОбороти за період;;1000,00;2500,50;\n";
  const parsed = await E.parseUploadedFile("akt.csv", Buffer.from(csv, "utf8"));
  assert.equal(parsed.kind, "csv");
  const rows = parsed.sheets[0].rows;
  const map = E.detectColumns(rows);
  assert.equal(map.headerRow, 1);
  assert.equal(map.date, 0);
  assert.equal(map.debit, 2);
  assert.equal(map.credit, 3);
  const ext = E.extractExternalRows(rows, map);
  assert.equal(ext.skippedSummary, 2);
  assert.equal(ext.items.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(ext.items.map((x) => [x.date, x.dir, x.amountKop]))), [
    ["2026-12-10", "C", 250050],
    ["2026-12-12", "D", 100000]
  ]);

  // 1C 2-row merged header ("Дата | Документ | За даними..." + " | | Дебет | Кредит")
  const rows1c = [
    ["Акт звірки взаєморозрахунків"],
    ["Дата", "Документ", "За даними ТОВ Альфа", ""],
    ["", "", "Дебет", "Кредит"],
    ["14.12.2026", "Пл-72989", "", "72 989,00"],
    ["15.12.2026", "Пл-72770", "1 200,00", ""]
  ];
  const map1c = E.detectColumns(rows1c);
  assert.equal(map1c.headerRow, 2);
  assert.equal(map1c.date, 0);
  assert.equal(map1c.debit, 2);
  assert.equal(map1c.credit, 3);
  const ext1c = E.extractExternalRows(rows1c, map1c);
  assert.equal(ext1c.items.length, 2);
  assert.equal(ext1c.items[0].date, "2026-12-14");
  assert.equal(ext1c.items[0].amountKop, 7298900);

  // Windows-1251 bytes ("Дата;Сума\n01.12.2026;150,00")
  const win1251 = Buffer.from([0xc4, 0xe0, 0xf2, 0xe0, 0x3b, 0xd1, 0xf3, 0xec, 0xe0, 0x0a, 0x30, 0x31, 0x2e, 0x31, 0x32, 0x2e, 0x32, 0x30, 0x32, 0x36, 0x3b, 0x31, 0x35, 0x30, 0x2c, 0x30, 0x30]);
  const p1251 = await E.parseUploadedFile("1c.csv", win1251);
  assert.equal(p1251.sheets[0].rows[0][0], "Дата");

  // XML SpreadsheetML 2003
  const xml = `<?xml version="1.0"?><Workbook><Worksheet><Table><Row><Cell><Data>Дата</Data></Cell><Cell><Data>Сума</Data></Cell></Row><Row><Cell><Data>2026-12-14</Data></Cell><Cell><Data>320.00</Data></Cell></Row></Table></Worksheet></Workbook>`;
  const pXml = await E.parseUploadedFile("1c.xls", Buffer.from(xml, "utf8"));
  assert.equal(pXml.kind, "xml");
  assert.equal(pXml.sheets[0].rows.length, 2);

  // Legacy binary OLE2 .xls gives clear error code
  await assert.rejects(() => E.parseUploadedFile("old.xls", Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0])), /legacy_xls_binary/);
});

test("parses real compressed .xlsx with [Red] numeric formats without turning numbers into 2099 dates", async () => {
  const zip = buildZip([
    ["xl/workbook.xml", `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Акт сверки" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`],
    ["xl/styles.xml", `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/><numFmt numFmtId="165" formatCode="[$-419]dd.mm.yyyy;@"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="165"/><xf numFmtId="164"/></cellXfs></styleSheet>`],
    ["xl/sharedStrings.xml", `<sst><si><t>Дата</t></si><si><t>Код</t></si><si><t>Сумма</t></si><si><t>Оплата по счету 7</t></si></sst>`],
    ["xl/worksheets/sheet1.xml", `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" s="1"><v>46371</v></c><c r="B2" s="2"><v>72989</v></c><c r="C2" s="2"><v>4500.75</v></c><c r="D2" t="s"><v>3</v></c></row></sheetData></worksheet>`]
  ]);
  const parsed = await E.parseUploadedFile("report.xlsx", zip);
  assert.equal(parsed.kind, "xlsx");
  assert.equal(parsed.sheets[0].name, "Акт сверки");
  const rows = parsed.sheets[0].rows;
  assert.equal(rows[1][0], "2026-12-15");
  // Cell B2 uses [Red] numeric format and value 72989 — MUST stay "72989", NOT "2099-11-02"!
  assert.equal(rows[1][1], "72989");
  assert.equal(rows[1][2], "4500.75");
  assert.equal(rows[1][3], "Оплата по счету 7");
  const map = E.detectColumns(rows);
  assert.equal(map.date, 0);
  assert.equal(map.amount, 2);
  const ext = E.extractExternalRows(rows, map);
  assert.equal(ext.items.length, 1);
  assert.equal(ext.items[0].date, "2026-12-15");
  assert.equal(ext.items[0].amountKop, 450075);
});

test("reconciles bank statement vs external report with exact kopecks, date shift, duplicates, and mirror mode", () => {
  const bankOps = [
    { id: 1, op_date: "2026-12-10", direction: "D", amount: 2500.50, company: "ФОП Тест", account: "UA123052990000026001234567890", counterparty: "ТОВ Молоко", purpose: "Оплата №101", doc_number: "101" },
    { id: 2, op_date: "2026-12-12", direction: "D", amount: 1000.00, company: "ФОП Тест", account: "UA123052990000026001234567890", counterparty: "ТОВ Молоко", purpose: "Оплата №102", doc_number: "102" },
    { id: 3, op_date: "2026-12-12", direction: "D", amount: 1000.00, company: "ФОП Тест", account: "UA123052990000026001234567890", counterparty: "ТОВ Молоко", purpose: "Оплата №103", doc_number: "103" },
    { id: 4, op_date: "2026-12-14", direction: "D", amount: 777.00, company: "ФОП Тест", account: "UA123052990000026001234567890", counterparty: "ТОВ Молоко", purpose: "Лишний платёж в банке", doc_number: "104" }
  ];
  const extRows = [
    { idx: 2, date: "2026-12-10", amountKop: 250050, dir: "C", doc: "101", desc: "Оплата", cp: "ТОВ Молоко" },
    { idx: 3, date: "2026-12-11", amountKop: 100000, dir: "C", doc: "102", desc: "Сдвиг +1 день", cp: "ТОВ Молоко" },
    { idx: 4, date: "2026-12-12", amountKop: 100000, dir: "C", doc: "103", desc: "Второй одинаковый", cp: "ТОВ Молоко" },
    { idx: 5, date: "2026-12-15", amountKop: 50000, dir: "C", doc: "105", desc: "Нет в банке", cp: "ТОВ Молоко" }
  ];
  const res = E.reconcileRows(bankOps, extRows, { toleranceDays: 3, dirMode: "mirror" });
  assert.equal(res.summary.exactCount, 2);
  assert.equal(res.summary.shiftCount, 1);
  assert.equal(res.summary.extOnlyCount, 1);
  assert.equal(res.summary.bankOnlyCount, 1);
  assert.equal(res.summary.extOnlyKop, 50000);
  assert.equal(res.summary.bankOnlyKop, 77700);
  assert.equal(res.rows.find((r) => r.bank)?.bank.company, "ФОП Тест");
});

test("builds AI document sheet cleanly, respects custom skipPatterns, and finds split payments / wide shifts / bank fees", () => {
  // 1. AI document sheet round-trip
  const built = E.buildAiRowsSheet([
    { date: "2026-12-01", amount: 5000, dir: "C", doc: "П-1", cp: "ТОВ Альфа", desc: "Оплата" },
    { date: "2026-12-02", amount: 1250.5, dir: "D", doc: "П-2", cp: "ТОВ Альфа", desc: "Повернення" },
    { date: "2026-12-03", amount: 300, dir: "OUT", doc: "П-3", cp: "", desc: "Списание" }
  ]);
  const extBuilt = E.extractExternalRows(built.rows, built.mapping);
  assert.equal(extBuilt.items.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(extBuilt.items.map((x) => [x.date, x.dir, x.amountKop]))), [
    ["2026-12-01", "C", 500000],
    ["2026-12-02", "D", 125050],
    ["2026-12-03", "OUT", 30000]
  ]);

  // 2. Custom skipPatterns from AI
  const rows = [
    ["Дата", "Сумма", "Описание"],
    ["01.12.2026", "1000,00", "Оплата"],
    ["01.12.2026", "1000,00", "Підсумок по договору №5"]
  ];
  const extSkip = E.extractExternalRows(rows, { headerRow: 0, date: 0, amount: 1, debit: -1, credit: -1, doc: -1, desc: 2, cp: -1, skipPatterns: ["підсумок по договору"] });
  assert.equal(extSkip.items.length, 1);
  assert.equal(extSkip.skippedSummary, 1);

  // 3. findSmartHints: split payment (2 bank ops = 1 file row), wide date shift (10 days), and bank fee
  const bankOps = [
    { id: 1, op_date: "2026-12-05", direction: "D", amount: 3000.00, counterparty: "ТОВ Альфа", purpose: "Часть 1" },
    { id: 2, op_date: "2026-12-06", direction: "D", amount: 2000.00, counterparty: "ТОВ Альфа", purpose: "Часть 2" },
    { id: 3, op_date: "2026-12-20", direction: "D", amount: 888.88, counterparty: "ТОВ Альфа", purpose: "Поздний платёж" },
    { id: 4, op_date: "2026-12-10", direction: "D", amount: 25.00, counterparty: "ПриватБанк", purpose: "Комісія банку за РКО" }
  ];
  const extRows = [
    { idx: 2, date: "2026-12-05", amountKop: 500000, dir: "C", doc: "1", desc: "Одной строкой", cp: "ТОВ Альфа" },
    { idx: 3, date: "2026-12-10", amountKop: 88888, dir: "C", doc: "2", desc: "Сдвиг 10 дней", cp: "ТОВ Альфа" }
  ];
  const res = E.reconcileRows(bankOps, extRows, { toleranceDays: 3, dirMode: "any" });
  const hints = E.findSmartHints(res);
  assert.equal(hints.likelyFees.count, 1);
  assert.equal(hints.likelyFees.totalKop, 2500);
  assert.equal(hints.wideDateShifts.length, 1);
  assert.equal(hints.wideDateShifts[0].amount, 888.88);
  assert.equal(hints.wideDateShifts[0].dayDelta, 10);
  assert.equal(hints.splitPayments.length, 1);
  assert.equal(hints.splitPayments[0].kind, "bank_split_to_file");
  assert.equal(hints.splitPayments[0].total, 5000);
  assert.equal(hints.splitPayments[0].parts.length, 2);
});

test("parses 1C XLSX with capital-S xl/SharedStrings.xml, Windows backslashes, and empty <si/> entries", async () => {
  const zip1c = buildZip([
    ["xl\\Workbook.xml", `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Виписка" r:id="rId1"/></sheets></workbook>`],
    ["xl\\_rels\\workbook.xml.rels", `<Relationships><Relationship Id="rId1" Target="/xl/worksheets/Sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="/xl/SharedStrings.xml"/></Relationships>`],
    ["xl\\Styles.xml", `<styleSheet><cellXfs><xf numFmtId="0"/></cellXfs></styleSheet>`],
    ["xl\\SharedStrings.xml", `<sst><si/><si><t>Дата</t></si><si><t>Документ</t></si><si><t>Дебет</t></si><si><t>Кредит</t></si><si><t>14.12.2026</t></si><si><t>Пл-555 ТОВ Букреева</t></si></sst>`],
    ["xl\\worksheets\\Sheet1.xml", `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1" t="s"><v>2</v></c><c r="C1" t="s"><v>3</v></c><c r="D1" t="s"><v>4</v></c></row><row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2" t="s"><v>6</v></c><c r="C2"><v>2100.80</v></c></row></sheetData></worksheet>`]
  ]);
  const parsed = await E.parseUploadedFile("Букреева выписка.xlsx", zip1c);
  assert.equal(parsed.kind, "xlsx");
  const rows = parsed.sheets[0].rows;
  assert.equal(rows[0][0], "Дата");
  assert.equal(rows[1][0], "14.12.2026");
  assert.equal(rows[1][1], "Пл-555 ТОВ Букреева");
  assert.equal(rows[1][2], "2100.80");
  const map = E.detectColumns(rows);
  assert.equal(map.date, 0);
  assert.equal(map.debit, 2);
  const ext = E.extractExternalRows(rows, map);
  assert.equal(ext.items.length, 1);
  assert.equal(ext.items[0].date, "2026-12-14");
  assert.equal(ext.items[0].amountKop, 210080);
  assert.equal(ext.items[0].doc, "Пл-555 ТОВ Букреева");
});

test("computes 1C Act balances and discrepancy to the exact kopeck (matches real 1C Акт звірки)", () => {
  // Exact example from user's 1C Акт звірки screenshot:
  // Our side: opening -195,600.00 (Кт), 7 × 16,300.00 Кт -> turnover 114,100.00, closing -309,700.00
  // Counterparty side: opening +195,600.00 (Дт), 6 × 16,300.00 Дт -> turnover 97,800.00, closing +293,400.00
  // Discrepancy: -16,300.00
  const ourRows = Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-0${i + 1}`, debitKop: 0, creditKop: 1630000 }));
  const extRows = Array.from({ length: 6 }, (_, i) => ({ date: `2026-12-0${i + 2}`, debitKop: 1630000, creditKop: 0 }));
  const tot = E.computeActTotals({
    openingOurKop: -19560000,
    openingExtKop: 19560000,
    ourRows,
    extRows,
    mode: "counterparty",
    dirMode: "mirror"
  });
  assert.equal(tot.ourCreditKop, 11410000);
  assert.equal(tot.closingOurKop, -30970000);
  assert.equal(tot.extDebitKop, 9780000);
  assert.equal(tot.closingExtKop, 29340000);
  assert.equal(tot.diffKop, -1630000);

  // Bank statement mode mapping (счёт 311: Приход = Дебет, Расход = Кредит)
  const bankRows = E.bankOpsToActRows([
    { id: 1, op_date: "2026-12-10", direction: "C", amount: 500.25, counterparty: "Покупець", purpose: "Оплата" },
    { id: 2, op_date: "2026-12-11", direction: "D", amount: 200.00, counterparty: "Постачальник", purpose: "За товар" }
  ], "bank");
  assert.equal(bankRows[0].debitKop, 50025);
  assert.equal(bankRows[0].creditKop, 0);
  assert.equal(bankRows[1].debitKop, 0);
  assert.equal(bankRows[1].creditKop, 20000);
});

test("CSP hygiene: no inline HTML style or event handler attributes in reconcile.js and index.html wires module v5", () => {
  assert.equal(/\bstyle\s*=\s*["']/i.test(reconcileCode), false);
  assert.equal(/\bonclick\s*=\s*["']/i.test(reconcileCode), false);
  assert.match(indexHtml, /assets\/api\.js\?v=82/);
  assert.match(indexHtml, /assets\/reconcile\.css\?v=5/);
  assert.match(indexHtml, /assets\/reconcile\.js\?v=5/);
});
