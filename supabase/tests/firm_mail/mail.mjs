// Чтение ящика против выдуманного почтового сервера. Без базы и без сети: node mail.mjs
import { Buffer } from "node:buffer"; import { T, done } from "./t.mjs"; import { fakeimap, USER, PASS } from "./fakeimap.mjs"; import { box, table } from "./letters.mjs";
import { handle } from "../../functions/firm-mail/handler.js"; import { imap, tree } from "../../functions/firm-mail/imap.js"; import { word, html, addr, body, parts } from "../../functions/firm-mail/parse.js";
const key = "a".repeat(64), base = { enabled: true, user: USER, days: 30, uidvalidity: null, last_uid: 0 };
const run = async (o = {}, plan = {}, msgs = box, q = {}) => { const f = await fakeimap(msgs, plan), calls = [], items = []; let st = { ...base, ...o };
  const r = await handle({ method: "POST", key, ...q }, { pass: "pass" in q ? q.pass : PASS, mail: f.mail, asUser: q.asUser, rpc: async (n, a) => { calls.push([n, a.p ?? a]); if (n === "mail_sync_open") return a.p_key === key ? st : null; if (n === "mail_sync_put") { items.push(...a.p.items); return a.p.items.length; } return null; } }).catch((e) => ["throw", e.message]);
  f.close(); return { r, calls, items, f, by: (u) => items.find((x) => x.uid === u), end: calls.filter((c) => c[0] === "mail_sync_done").map((c) => c[1].p_stop) }; };

let z = await run(), m = z.by(11);
T("первый заход: письма входящих забраны, итог только числами", [z.r, z.items.map((x) => x.uid), z.end], [[200, { new: 4, stop: null, left: 0 }], [11, 12, 13, 14], [null]]);
T("заказ: отправитель, тема, время, два получателя", [m.from, m.name, m.subject, m.at, m.to, m.gm, m.read], ["buyer@shop.invalid", "Мидас Приклад", "Замовлення Приклад на 29.12", "2026-12-28T12:59:04.000Z", ["firma@test.invalid", "zavod@test.invalid"], "1885000000000000011", false]);
T("вложение: имя, разрезанное посреди буквы, собрано; место в письме известно", [m.files, m.body], [[{ n: "29.12 форма 1.xlsx", t: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", s: 44, p: "2", e: "base64" }], ""]);
m = z.by(12); T("старая кодировка в теме и тексте, запятая и кавычки в имени", [m.subject, m.body, m.name, m.from, m.read, m.at], ["возврат 28", "Добрый день", 'Юля, відділ "Повернення"', "ret@shop.invalid", true, "2026-12-08T09:55:23.000Z"]);
m = z.by(13); T("рассылка: помечена, из HTML остался чистый текст без кода и стилей", [m.bulk, m.promo, m.body], [true, true, "Знижки «до 60%»\nКупуй зараз"]);
m = z.by(14); T("тема из двух кусков; ответ на другой адрес и неподтверждённый отправитель видны", [m.subject, m.reply, m.forged, m.promo], ["Додаткова угода на січень", "other@evil.invalid", true, false]);
T("картинка-логотип не вложение, имя файла по кускам прочитано", m.files.map((x) => [x.n, x.p]), [["Угода.pdf", "3"]]);
T("текст берётся простой, строки и переносы на месте", m.body, "Просимо врахувати зміну реквізитів: IBAN UA12 3456 7890 1234 5678 9012 34567.\nКод 30000001");
T("непрочитанные переданы базе", z.calls.find((c) => c[0] === "mail_sync_flags")[1], { unseen: [11, 13, 14], days: 30 });
T("ящик открыт только на чтение: ни одной меняющей команды", z.f.log.filter((l) => !/^(AUTHENTICATE PLAIN \*\*\*|EXAMINE INBOX|UID SEARCH .*|UID FETCH [\d,]+ \((UID|X-GM|FLAGS|INTERNALDATE|BODYSTRUCTURE|BODY\.PEEK|[ .()\[\]<>\w-])+\)|LOGOUT)$/.test(l)), []);
T("закладка ставится вместе с письмами", z.calls.filter((c) => c[0] === "mail_sync_put").map((c) => [c[1].uidvalidity, c[1].last_uid]), [[7, 14]]);
z = await run({ uidvalidity: 7, last_uid: 14 }); T("новых нет: старое последнее письмо второй раз не берётся", [z.r[1], z.items.length], [{ new: 0, stop: null, left: 0 }, 0]);
z = await run({ uidvalidity: 7, last_uid: 12 }); T("берутся только письма после закладки", z.items.map((x) => x.uid), [13, 14]);
z = await run({ uidvalidity: 6, last_uid: 99 }); T("ящик перенумерован: читаем заново", z.items.length, 4);
z = await run({}, {}, []); T("пустой ящик: не ошибка", [z.r[1], z.end], [{ new: 0, stop: null, left: 0 }, [null]]);
z = await run({}, { raw: 1 }); T("почта не сказала, где реклама: письма всё равно забраны", [z.r[1].new, z.by(13).promo, z.by(13).bulk], [4, false, true]);
const many = Array.from({ length: 171 }, (_, i) => ({ ...box[1], uid: 100 + i, gm: String(5000 + i) })); z = await run({}, {}, many); T("много писем: за раз 150, остаток в следующий раз", [z.r[1], z.calls.filter((c) => c[0] === "mail_sync_put").at(-1)[1].last_uid], [{ new: 150, stop: null, left: 21 }, 249]);
z = await run({}, {}, box, { pass: "wrongwrongwrong1" }); T("пароль неверный или отозван: остановка, письма не тронуты", [z.r, z.end, z.items.length], [[200, { stop: "login" }], ["login"], 0]);
z = await run({}, {}, box, { pass: "abcd efgh ijkl mnop" }); T("пароль группами с пробелами подходит", z.r[1].new, 4);
z = await run({}, {}, box, { pass: "" }); T("пароля ещё нет: ящик не тронут", [z.r[1], z.f.logins(), z.end], [{ stop: "not_configured" }, 0, ["not_configured"]]);
z = await run({}, { hello: "hang" }); T("почта молчит", z.r[1], { stop: "timeout" }); z = await run({}, { hello: "drop" }); T("связь оборвалась на входе", z.r[1], { stop: "connect" });
z = await run({}, { fetch: "drop" }); T("обрыв посреди чтения: закладка не ушла вперёд", [z.r[1], z.calls.some((c) => c[0] === "mail_sync_put")], [{ stop: "connect" }, false]);
z = await run({}, { auth: "@ NO [UNAVAILABLE] Temporary System Error" }); T("почта временно не пускает — это не «пароль неверный»", z.r[1], { stop: "busy" });
{ const f = await fakeimap(box), c = imap({ ...f.mail, ca: undefined, user: USER, pass: PASS }); let e; try { await c.open(); } catch (x) { e = x.code; } T("чужой сертификат: пароль не отправлен", [e, f.logins()], ["connect", 0]); f.close(); }
z = await run({ enabled: false }); T("выключено: видна ли почта, без адреса и пароля", [z.r, z.f.logins(), z.end], [[200, { stop: "off", mail: "ok" }], 0, []]);
z = [await run({}, {}, box, { key: "b".repeat(64) }), await run({}, {}, box, { key: "x" }), await run({}, {}, box, { method: "GET" })]; T("чужой ключ и чтение по ссылке закрыты", z.map((x) => [x.r[0], x.f.logins()]), [[401, 0], [401, 0], [405, 0]]);
z = await run(); T("в ответе нет ни адресов, ни тем", /@|Замовлення/.test(JSON.stringify(z.r)), false);

// вложение по нажатию
const F = async (o, b = { id: 1, n: 0 }, msgs = box) => { const z = await run({}, {}, msgs, { key: null, jwt: "j", body: b, asUser: async (j, n, a) => { F.asked = [j, n, a]; return o; } }); return [z.r[0], z.r[1].b64 ? Buffer.from(z.r[1].b64, "base64").toString() : z.r[1], z.f.logins()]; };
const own = { gm: "1885000000000000011", uid: 11, n: 0, name: "29.12 форма 1.xlsx", part: "2", enc: "base64", size: 44, user: USER };
T("файл открыт целым; право спрошено у базы входом человека", [await F(own), F.asked], [[200, table.toString(), 1], ["j", "mail_file_open", { p: { id: 1, n: 0 } }]]);
T("место файла неизвестно: найден по названию", (await F({ ...own, uid: null, part: null, enc: null }))[1], table.toString());
T("номер в ящике сменился: письмо найдено по номеру Gmail", (await F({ ...own, uid: 12 }))[1], table.toString());
T("письмо в архиве: найдено во «Всей почте»", (await F({ ...own, gm: "1885000000000000015", uid: 15, part: "1", enc: "7bit" }))[1], "old");
T("письма больше нет", (await F({ ...own, gm: "999", uid: null }))[1], { error: "gone" });
T("не владелец: закрыто, в почту не ходили", await F(null), [403, { error: "no_access" }, 0]);
T("слишком большой файл не тянем", await F({ ...own, size: 13e6 }), [200, { error: "too_big" }, 0]);
T("мусор в запросе", [(await F(own, { id: "1", n: 0 }))[0], (await F(own, { id: 1, n: -1 }))[0], (await F({ ...own, part: "2] BODY[" }))[1]], [400, 400, { error: "gone" }]);

// разбор по мелочи
T("команда с переводом строки внутри не уходит на сервер", await (async () => { const f = await fakeimap(box), c = imap({ ...f.mail, user: USER, pass: PASS }); await c.open(); let e; try { await c.examine('x"\r\nA1 UID STORE 1 +FLAGS (\\Deleted)'); } catch (x) { e = x.message; } c.close(); f.close(); return [e, f.log.length]; })(), ["command", 1]);
T("вложенные списки и кавычки", tree(['* 1 FETCH (UID 5 A ("x \\"y\\"" NIL (1 2)) BODY[HEADER.FIELDS (FROM TO)] ', Buffer.from("q)("), ")"]), ["UID", "5", "A", ['x "y"', null, ["1", "2"]], "BODY[HEADER.FIELDS (FROM TO)]", Buffer.from("q)(")]);
T("адрес: без имени, в скобках, пустой", [addr("a@B.invalid"), addr("Имя <a@b.invalid>"), addr("")], [{ a: "a@b.invalid", n: "" }, { a: "a@b.invalid", n: "Имя" }, { a: "", n: "" }]);
T("сырой UTF-8 в теме и неизвестная кодировка", [word(Buffer.from("Рахунок", "utf8").toString("latin1")), word("=?x-none?B?" + Buffer.from("Счёт").toString("base64") + "?=")], ["Рахунок", "Счёт"]);
T("таблица в HTML: ячейки не слипаются", html("<table><tr><td>Кефір</td><td>20</td></tr><tr><td>Молоко</td><td>149</td></tr></table>"), "Кефір 20\nМолоко 149");
T("текст обрезан посреди буквы: без мусора в конце", body(Buffer.from("Привіт").subarray(0, 11), "8bit", "utf-8"), "Приві");
T("имя файла не может быть путём", parts(["APPLICATION", "PDF", ["NAME", "../../a/b.pdf"], null, null, "BASE64", "100", null, ["ATTACHMENT", null]]).files[0].n, ".. .. a b.pdf");
done();
