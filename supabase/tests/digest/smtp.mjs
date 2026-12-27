// Отправитель через почту фирмы против выдуманного почтового сервера (fakemail.mjs). Без базы и без сети: node smtp.mjs
import { T, done } from "/qa/tests/lib.mjs";
import { smtp, message } from "../../functions/digest/smtp.js"; import { run, Perm, Wait, Unknown } from "../../functions/digest/run.js"; import { handle } from "../../functions/digest/handler.js";
import { fakemail, parse, USER, PASS } from "./fakemail.mjs";
const site = "https://site.invalid/adonai/", L = (to = "e1@test.invalid", o = {}) => ({ to, key: "digest-7", subject: "Адонай: сводка за 23.12, среда — «касса», склад и всё, что требует внимания", text: "Привет!\n.\nточка в начале строки\n" + "длинная строка ".repeat(40), html: "<b>Привет — ёжик ґ</b>", ...o });
const kind = async (f) => { try { return ["ok", (await f()) ?? null]; } catch (e) { return [e instanceof Perm ? "perm" : e instanceof Wait ? "wait" : e instanceof Unknown ? "unknown" : "temp", e.code]; } };
const once = async (plan, o = {}) => { const f = await fakemail(plan), c = smtp({ ...f.mail, user: USER, pass: PASS, site, ...o }); const a = await kind(c.open), b = a[0] === "ok" ? await kind(() => c.send(o.letter || L())) : null; c.close(); f.close(); return { a, b, f }; };

let r = await once({}, { pass: "abcd efgh ijkl mnop" }), m = parse(r.f.box[0].raw);
T("пароль группами с пробелами подходит; письмо ушло", [r.a[0], r.b], ["ok", ["ok", { id: "<digest-7@site.invalid>" }]]);
T("один получатель, без копий; от имени «Адонай»", [r.f.box[0].to, m.h.to, m.h.from, m.h.cc, m.h.bcc], [["e1@test.invalid"], "<e1@test.invalid>", `Адонай <${USER}>`, undefined, undefined]);
T("тема, текст и оформленная часть дошли без искажений", [m.h.subject, m.text, m.html], [L().subject, L().text, L().html]);
T("номер письма постоянный, помечено как автоматическое", [m.h["message-id"], m.h["auto-submitted"], message(L(), { user: USER, name: "Адонай", host: "x.invalid" }).id], ["<digest-7@site.invalid>", "auto-generated", "<digest-7@x.invalid>"]);
T("строки письма не длиннее 76 знаков, кроме адресов в заголовке; только латиница", [r.f.box[0].raw.split("\r\n").every((l) => l.length <= 78), /^[\x00-\x7f]*$/.test(r.f.box[0].raw)], [true, true]);
r = await once({}, { pass: "wrongwrongwrong1" }); T("неверный пароль: остановка до писем", [r.a, r.f.box.length, r.f.log.some((l) => /MAIL/.test(l))], [["wait", "login"], 0, false]);
r = await once({ auth: "454 4.7.0 Too many login attempts" }); T("почта временно не пускает: ждём", r.a, ["wait", "busy"]);
r = await once({ hello: "hang" }); T("почта молчит при входе: ждём", r.a, ["wait", "timeout"]);
r = await once({ hello: "drop" }); T("связь оборвалась при входе: ждём", r.a, ["wait", "connect"]);
r = await once({}, { ca: undefined }); T("чужой сертификат: пароль не отправлен", [r.a, r.f.logins()], [["wait", "connect"], 0]);
r = await once({ rcpt: "550 5.1.1 e1@test.invalid does not exist" }); T("адреса нет: больше не пробовать; адрес в код не попал", r.b, ["perm", "550_5.1.1"]);
r = await once({ rcpt: "450 4.2.1 rate" }); T("ящик занят: повторить позже", r.b, ["temp", "450_4.2.1"]);
r = await once({ done: "550-5.4.5 Daily user sending limit exceeded.\r\n550 5.4.5 see help" }); T("дневной лимит почты: остановка", r.b, ["wait", "limit"]);
r = await once({ mail: "421 4.7.0 Try again later" }); T("почта закрывается: остановка", r.b, ["wait", "busy"]);
r = await once({ done: "552 5.7.0 blocked" }); T("почта отказала по своим правилам: остановка", r.b, ["wait", "refused"]);
r = await once({ rcpt: "drop" }); T("обрыв до письма: повторить можно", r.b[0], "temp");
r = await once({ done: "drop" }); T("обрыв после письма: «неизвестно», хотя сервер его принял", [r.b, r.f.box.length], [["unknown", "no_answer"], 1]);
r = await once({ done: "hang" }); T("нет ответа после письма: «неизвестно»", r.b, ["unknown", "no_answer"]);
const evil = []; for (const to of ["a@b.invalid>\r\nRCPT TO:<c@d.invalid", "a@b.invalid, c@d.invalid", "Имя <a@b.invalid>", "", "ящик@test.invalid"]) { const x = await once({}, { letter: L(to) }); evil.push([x.b[0], x.b[1], x.f.log.some((l) => /MAIL/.test(l))].join()); }
T("второй получатель или команда в адресе не проходят", evil, Array(5).fill("perm,bad_address,false"));
r = await once({}, { letter: L("e1@test.invalid", { subject: "Тема\r\nBcc: c@d.invalid" }) }); m = parse(r.f.box[0].raw); T("перенос строки в теме не добавляет скрытую копию", [m.h.bcc, m.h.subject], [undefined, "Тема Bcc: c@d.invalid"]);

{ const f = await fakemail(), g = await fakemail({ hello: "drop" }), P = (x) => smtp({ ...x.mail, user: "", pass: "", site }).probe(); T("видна ли почта: здоровается без адреса и пароля", [await P(f), await P(g), f.log.filter((l) => /AUTH|MAIL/.test(l)), f.logins()], ["ok", "connect", [], 0]); f.close(); g.close(); }

// очередь: одно соединение на все письма, после обрыва новый вход
const data = { day: "2026-12-23", y: [{ k: "tasks_new", n: 2 }], a: [], n: [] };
const queue = async (plan, tos, o = {}) => { const f = await fakemail(plan), c = smtp({ ...f.mail, user: USER, pass: PASS, site }), res = []; let i = 0; const out = await run({ next: async () => { if (o.cut === i) { f.cut(); await new Promise((z) => setTimeout(z, 30)); } return i < tos.length ? { id: ++i, key: "digest-" + i, to: tos[i - 1], lang: "ru", data } : null; }, result: async (id, how, pid, code) => { res.push([id, how, code]); return { sent: "sent", temp: "queued", wait: "queued", unknown: "unknown" }[how] || "failed"; }, open: c.open, send: c.send, site }); c.close(); f.close(); return { out, res, f, left: tos.length - i }; };
const five = ["a", "b", "c", "d", "e"].map((x) => x + "@test.invalid");
let z = await queue({}, five); T("пять писем: один вход, каждому своё", [z.out.sent, z.f.logins(), z.f.box.map((b) => b.to.join())], [5, 1, five]);
z = await queue({ rcpt: (to) => to[0] === "b" ? "550 5.1.1 no" : null }, five); T("один плохой адрес не мешает остальным", [z.out, z.f.box.length, z.f.logins()], [{ sent: 4, retry: 0, failed: 1, unknown: 0, stop: null }, 4, 1]);
z = await queue({ done: (to) => to[0] === "c" ? "550 5.4.5 limit" : null }, five); T("лимит на третьем письме: дальше из очереди не берём", [z.out.stop, z.out.sent, z.res.at(-1), z.left], ["limit", 2, [3, "wait", "limit"], 2]);
z = await queue({ done: (to) => to[0] === "b" ? "drop" : null }, five); T("обрыв после письма: остальные уходят через новый вход, повтора нет", [z.out, z.f.logins(), z.f.box.map((b) => b.to[0][0]).join("")], [{ sent: 4, retry: 0, failed: 0, unknown: 1, stop: null }, 2, "abcde"]);

// один вызов отправителя
const key = "a".repeat(64), call = async (o = {}, q = {}) => { const f = await fakemail(), calls = []; const a = await handle({ method: q.method || "POST", key: "key" in q ? q.key : key }, { pass: PASS, mail: f.mail, rpc: async (n, p) => { calls.push(n); return n === "digest_send_open" ? (p.p_key === key ? { enabled: true, user: USER, site, ...o.open } : null) : null; }, ...o.d }); f.close(); return [a[0], a[1], calls.map((c) => c.replace("digest_send_", "")).join(), f.logins()]; };
T("чужой, пустой ключ и чтение по ссылке: закрыто, почта не тронута", [await call({}, { key: "b".repeat(64) }), await call({}, { key: null }), await call({}, { method: "GET" })], [[401, { error: "no_access" }, "open", 0], [401, { error: "no_access" }, "", 0], [405, { error: "method" }, "", 0]]);
T("рассылка выключена или пароля нет: очередь не тронута", [await call({ open: { enabled: false } }), await call({ d: { pass: "" } }), await call({ open: { user: null } })], [[200, { stop: "off", mail: "ok" }, "open", 0], [200, { stop: "not_configured" }, "open,done", 0], [200, { stop: "not_configured" }, "open,done", 0]]);
T("писем нет: в ответе только числа", await call(), [200, { sent: 0, retry: 0, failed: 0, unknown: 0, stop: null }, "open,next,done", 1]);
done();
