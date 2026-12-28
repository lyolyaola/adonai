// Вымышленные письма в том виде, в каком их отдаёт почта
import { Buffer } from "node:buffer";
const b64 = (s) => Buffer.from(s).toString("base64"), W = (s) => `=?UTF-8?B?${b64(s)}?=`, wrap = (s) => Buffer.from(b64(s).replace(/.{76}(?=.)/g, "$&\r\n")), U = (s) => Buffer.from(s, "utf8");
const qp = (s) => Buffer.from([...U(s)].map((c) => c > 126 || c === 61 ? "=" + c.toString(16).toUpperCase().padStart(2, "0") : String.fromCharCode(c)).join("").replace(/((?:=[0-9A-F]{2}|[^=]){60})/g, "$1=\r\n"));
const cp1251 = (s) => Buffer.from([...s].map((c) => { const n = c.codePointAt(0); return n >= 0x410 && n <= 0x44f ? n - 0x350 : n < 128 ? n : 63; }));
const H = (o) => U(Object.entries(o).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n");
const att = (type, name, enc, size) => `("${type.split("/")[0]}" "${type.split("/")[1]}" ("NAME" ${name}) NIL NIL "${enc}" ${size} NIL ("ATTACHMENT" ("FILENAME" ${name})) NIL NIL)`;
const XL = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const table = Buffer.from("PK\x03\x04 выдуманная таблица");
// имя файла разрезано посреди буквы, как это делают почтовые программы
const cut = (() => { const b = U("29.12 форма 1.xlsx"); return `"=?UTF-8?B?${b.subarray(0, 8).toString("base64")}?= =?UTF-8?B?${b.subarray(8).toString("base64")}?="`; })();
export const box = [
  { uid: 11, gm: "1885000000000000011", date: "28-Dec-2026 12:59:04 +0000", head: H({ From: `${W("Мидас Приклад")} <buyer@shop.invalid>`, To: "firma@test.invalid, zavod@test.invalid", Subject: W("Замовлення Приклад на 29.12") }),
    st: U(`(("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "BASE64" 4 1 NIL NIL NIL)${att(XL, cut, "BASE64", 60)} "MIXED" ("BOUNDARY" "x") NIL NIL)`), parts: { 1: Buffer.from("\r\n"), 2: wrap(table) } },
  { uid: 12, gm: "1885000000000000012", date: " 8-Dec-2026 11:55:23 +0200", seen: true, head: H({ From: '"Юля, відділ \\"Повернення\\"" <ret@shop.invalid>', To: "firma@test.invalid", Subject: "=?windows-1251?Q?" + [...cp1251("возврат 28")].map((c) => "=" + c.toString(16).toUpperCase()).join("") + "?=" }),
    st: U(`("TEXT" "PLAIN" ("CHARSET" "windows-1251") NIL NIL "8BIT" 20 1 NIL NIL NIL NIL)`), parts: { 1: cp1251("Добрый день") } },
  { uid: 13, gm: "1885000000000000013", promo: true, date: "28-Dec-2026 09:00:00 +0000", head: H({ From: `${W("Бухгалтер Приклад")} <news@ads.invalid>`, To: "firma@test.invalid", Subject: W("🎄 Знижка: замовлення та рахунок у подарунок"), "List-Unsubscribe": "<https://ads.invalid/u?t=1>" }),
    st: U(`("TEXT" "HTML" ("CHARSET" "utf-8") NIL NIL "QUOTED-PRINTABLE" 900 9 NIL NIL NIL NIL)`), parts: { 1: qp("<html><head><title>x</title><style>p{color:red}</style></head><body><p>Знижки&nbsp;&laquo;до 60%&raquo;</p><script>alert(1)</script><div>Купуй\u200b зараз</div></body></html>") } },
  { uid: 14, gm: "1885000000000000014", date: "28-Dec-2026 14:35:57 +0000", head: H({ From: "gas@energy.invalid", To: "firma@test.invalid", Subject: W("Додаткова угода") + "\r\n " + W(" на січень"), "Reply-To": "other@evil.invalid", "Authentication-Results": "mx.google.com;\r\n       dkim=none; spf=softfail; dmarc=fail (p=NONE) header.from=energy.invalid" }),
    st: U(`((("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "QUOTED-PRINTABLE" 300 3 NIL NIL NIL)("TEXT" "HTML" ("CHARSET" "utf-8") NIL NIL "BASE64" 300 3 NIL NIL NIL) "ALTERNATIVE" ("BOUNDARY" "y") NIL NIL)("IMAGE" "PNG" ("NAME" "logo.png") "<logo>" NIL "BASE64" 100 NIL ("INLINE" ("FILENAME" "logo.png")) NIL NIL)("APPLICATION" "PDF" NIL NIL NIL "BASE64" 2000 NIL ("ATTACHMENT" ("FILENAME*0*" "utf-8''%D0%A3%D0%B3" "FILENAME*1*" "%D0%BE%D0%B4%D0%B0.pdf")) NIL NIL) "MIXED" ("BOUNDARY" "z") NIL NIL)`),
    parts: { "1.1": qp("Просимо врахувати зміну реквізитів: IBAN UA12 3456 7890 1234 5678 9012 34567.\r\nКод 30000001"), "1.2": wrap("<b>x</b>"), 3: wrap("%PDF-1.4 x") } },
  { uid: 15, gm: "1885000000000000015", archived: true, date: "20-Dec-2026 10:00:00 +0000", head: H({ From: "old@test.invalid", Subject: "old" }), st: U(`("TEXT" "PLAIN" NIL NIL NIL "7BIT" 3 1 NIL NIL NIL NIL)`), parts: { 1: U("old") } }
];
