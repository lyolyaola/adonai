// Итог дня с помощником: node --experimental-strip-types run.mjs <новая база> [шаблон].
// Настоящие функции базы и инструменты Donai (functions/ai/workday.ts), вход каждого человека как через сайт, данные выдуманы.
import { execFileSync } from "node:child_process"; import fs from "node:fs";
const { WORKDAY_TOOLS, dayForm } = await import("../../functions/ai/workday.ts");
const [DB, TPL = "tpl"] = process.argv.slice(2), u = (x) => `00000000-0000-0000-0000-0000000000${x}`, root = new URL("../../", import.meta.url);
const psql = (q, db = DB) => execFileSync("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-d", db], { input: q, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const as = (who, q) => { try { return { data: JSON.parse(psql(`begin; select set_config('request.jwt.claims', '{"sub":"${u(who)}","role":"authenticated","aal":"aal2"}', true), set_config('request.jwt.claim.sub', '${u(who)}', true) \\g /dev/null\nset local role authenticated;\n${q};\nrollback;`) || "null"), error: null }; }
  catch (e) { const m = String(e.stderr || e).match(/ERROR:\s+(\w+): (.*)/); return { data: null, error: { code: m?.[1], message: m?.[2] || String(e.stderr || e).slice(0, 200) } }; } };
let n = 0, bad = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} | ${name}${ok ? "" : ` | ${JSON.stringify(got)?.slice(0, 700)}, ждали ${JSON.stringify(want)}`}`); };
const MIG = fs.readFileSync(new URL("migrations/20261228235500_workday_facts.sql", root), "utf8"), BACK = fs.readFileSync(new URL("ops/workday_facts/rollback.sql", root), "utf8");
const sig = () => psql("select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') q");
psql(`create database ${DB} template ${TPL}`, "postgres");
psql(BACK); const clean = sig(); psql(MIG); psql(MIG); T("миграция ставится дважды", sig() !== clean); psql(BACK); T("откат возвращает прежние функции", sig(), clean); psql(MIG);
T("права: только вошедшим, внутренние никому", psql("select has_function_privilege('authenticated','public.workday_facts(jsonb)','execute')::int||''||has_function_privilege('anon','public.workday_facts(jsonb)','execute')::int||has_function_privilege('authenticated','app_private.wd_act_label(text,text)','execute')::int||has_function_privilege('authenticated','app_private.wd_doc_area(text)','execute')::int"), "1000");

// a1 владелец, c1 кассир (касса К1), d1 директор (смотрит кассу и банк), w1 без единого права, n1 без карточки, e1 отключён, b1 бухгалтер зарплаты
const P = { a1: "owner", c1: "member", d1: "member", w1: "member", n1: "member", b1: "member", e1: "member" }, K1 = u("a7"), K2 = u("a8");
const today = psql("select (now() at time zone 'Europe/Kyiv')::date"), D = (k) => psql(`select ((now() at time zone 'Europe/Kyiv')::date + ${k})::text`), at = (k, t) => `'${D(k)} ${t}'::timestamp at time zone 'Europe/Kyiv'`;
psql(`set session_replication_role = replica;
${Object.entries(P).map(([k, r], i) => `insert into auth.users(id, email, email_confirmed_at) values ('${u(k)}', '${k}@test.invalid', now()); insert into public.app_users(user_id, role, full_name, status, email, sections, lang) values ('${u(k)}', '${r}', 'Людина ${k}', '${k === "e1" ? "disabled" : "active"}', '${k}@test.invalid', '{}', 'ru');
 ${k === "n1" ? "" : `insert into public.persons(id, full_name, created_at, updated_at) overriding system value values (${9001 + i}, 'Людина ${k}', now(), now()); update public.app_users set person_id = ${9001 + i} where user_id = '${u(k)}'; insert into public.employees(id, full_name, person_id) overriding system value values (${9101 + i}, 'Людина ${k}', ${9001 + i});`}`).join("\n")}
update public.app_users set is_director = true where user_id = '${u("d1")}';
insert into public.user_access(user_id, area, can_view, can_edit) values ('${u("c1")}', 'cash.journal', true, true), ('${u("c1")}', 'doc.sale', true, false), ('${u("d1")}', 'cash.journal', true, false), ('${u("d1")}', 'bank.journal', true, false), ('${u("b1")}', 'salary.sheet', true, true), ('${u("e1")}', 'cash.journal', true, true);
insert into public.user_scope(user_id, kind, ref) values ('${u("c1")}', 'desk', '${K1}'), ('${u("c1")}', 'company', '*'), ('${u("d1")}', 'desk', '*'), ('${u("d1")}', 'company', '*'), ('${u("b1")}', 'company', '*'), ('${u("e1")}', 'desk', '*');
insert into public.cash_desks(id, name, currency, balance, balance_at, active, created_at, kind, is_main) values ('${K1}', 'Каса Перша', 'UAH', 0, now(), true, now(), 'main', false), ('${K2}', 'Каса Друга', 'UAH', 0, now(), true, now(), 'main', false);
insert into public.cash_ops(id, doc_no, desk_id, op_at, direction, kind, amount, counterparty_name, entered_by, entered_by_name, entered_at, cancelled_at, purpose) overriding system value values
 (91, 91, '${K1}', now(), 'in', 'retail', 777, 'ТАЄМНА ТОЧКА', '${u("c1")}', 'c1', ${at(0, "00:01")}, null, 'ТАЄМНО'), (92, 92, '${K1}', now(), 'in', 'retail', 5, 'Х', '${u("c1")}', 'c1', ${at(0, "00:02")}, now(), ''),
 (93, 93, '${K1}', now(), 'in', 'retail', 5, 'Х', '${u("c1")}', 'c1', ${at(0, "00:03")}, null, ''), (94, 94, '${K1}', now(), 'in', 'retail', 5, 'Х', '${u("a1")}', 'a1', ${at(0, "00:03")}, null, ''), (95, 95, '${K1}', now(), 'out', 'other_out', 5, 'Х', '${u("c1")}', 'c1', ${at(-1, "23:59")}, null, '');
insert into app_private.cash_wait(desk_id, op_at, direction, kind, amount, counterparty_name, entered_by, entered_at, op_id, cancelled_at) values
 ('${K1}', now(), 'out', 'other_out', 10, 'Х', '${u("c1")}', ${at(0, "00:04")}, null, null), ('${K1}', now(), 'in', 'retail', 5, 'Х', '${u("c1")}', ${at(0, "00:05")}, 93, null), ('${K1}', now(), 'in', 'retail', 5, 'Х', '${u("c1")}', ${at(0, "00:05")}, null, now()),
 ('${K2}', now(), 'in', 'retail', 5, 'Х', '${u("c1")}', ${at(0, "00:06")}, null, null), ('${K1}', now(), 'in', 'retail', 5, 'Х', '${u("e1")}', ${at(0, "00:06")}, null, null);
insert into public.audit_log(at, user_id, user_name, section, tbl, row_id, action, new_data) values
 (${at(0, "00:05")}, '${u("c1")}', 'c1', 'cash', 'cash_ops', '91', 'update', '{"desk_id":"${K1}"}'), (${at(0, "00:06")}, '${u("c1")}', 'c1', 'cash', 'cash_ops', '91', 'update', '{"desk_id":"${K1}"}'),
 (${at(0, "00:06")}, '${u("c1")}', 'c1', 'salary', 'payroll_lines', '5', 'update', '{}'), (${at(0, "00:06")}, '${u("c1")}', 'c1', 'login', null, null, 'login', null), (${at(0, "00:06")}, '${u("c1")}', 'c1', 'users', 'app_users', '${u("c1")}', 'update', '{}'),
 (${at(0, "00:07")}, '${u("c1")}', 'c1', 'workday', 'workday_reports', '${today}', 'report', null), (${at(0, "00:07")}, '${u("c1")}', 'c1', 'feedback', 'feedback', '7', 'insert', '{}'),
 (${at(0, "00:07")}, '${u("a1")}', 'a1', 'users', 'user_access', '3', 'insert', '{}'), (${at(0, "00:07")}, '${u("a1")}', 'a1', 'login', 'app_users', '${u("a1")}', 'sec_my_end', '{}'), (${at(-1, "12:00")}, '${u("a1")}', 'a1', 'mail', 'mail_msgs', '3', 'status', '{}');
insert into public.employee_1c_links(onec_user_id, onec_user_name, employee_id, user_id) values ('1cC', 'Касир', ${9101 + 1}, null), ('1cA', 'Власник', null, '${u("a1")}') on conflict do nothing;
insert into public.onec_raw(meta, id, kind, doc_at, data, removed) values ('Документ.РеализацияТоваровУслуг', 'x1', 'doc', ${at(0, "00:10")}, '{"Ответственный":"Справочник.Пользователи:1cC"}', false), ('Документ.РеализацияТоваровУслуг', 'x2', 'doc', ${at(0, "00:11")}, '{"Ответственный":"Справочник.Пользователи:1cC"}', false),
 ('Документ.НачислениеЗарплатыВРознице', 'x3', 'doc', ${at(0, "00:12")}, '{"Ответственный":"Справочник.Пользователи:1cC"}', false), ('Документ.РеализацияТоваровУслуг', 'x4', 'doc', ${at(0, "00:12")}, '{"Ответственный":"Справочник.Пользователи:1cA"}', false), ('Документ.РеализацияТоваровУслуг', 'x5', 'doc', ${at(0, "00:12")}, '{"Ответственный":"Справочник.Пользователи:1cC"}', true);
insert into public.tasks(title, assignee, created_by, due, status, done_at, created_at, updated_at, kind) values ('Своє зроблене', '${u("c1")}', '${u("a1")}', null, 'done', ${at(0, "00:20")}, now() - interval '3 days', now(), 'manual'), ('Своє на завтра', '${u("c1")}', '${u("a1")}', '${D(1)}', 'open', null, now() - interval '3 days', now(), 'manual'),
 ('Своє далеке', '${u("c1")}', '${u("a1")}', '${D(9)}', 'open', null, now() - interval '3 days', now(), 'manual'), ('ЧУЖЕ завдання', '${u("b1")}', '${u("a1")}', '${today}', 'open', null, now() - interval '3 days', now(), 'manual');
insert into public.user_activity(user_id, day, minutes, last_min, first_at, last_at, routes) values ('${u("d1")}', '${today}', 30, now(), ${at(0, "00:01")}, ${at(0, "00:30")}, '{"cash":20,"bank":9,"home":1}'), ('${u("c1")}', '${today}', 5, now(), ${at(0, "00:01")}, ${at(0, "00:30")}, '{"cash":5}');
insert into public.workday_reports(day, user_id, done_text, next_text) values ('${D(-1)}', '${u("c1")}', 'учора', 'Звірити касу'), ('${today}', '${u("a1")}', 'ЗВІТ ВЛАСНИКА', 'x');
insert into public.office_shifts(user_id, started_at) values ('${u("c1")}', ${at(0, "00:01")});
set session_replication_role = origin;`);

const facts = (k, p = {}) => as(k, `select public.workday_facts('${JSON.stringify(p)}'::jsonb)`);
let r = facts("c1").data;
T("кассир: свои ордера, без отменённых, без вчерашних, пара один раз, чужая касса закрыта", r?.cash_entered, [{ in: 2, out: 1, desk: "Каса Перша" }]);
T("кассир: свои дела; зарплата закрыта, вход и свой профиль не дела, два исправления одного ордера — одно", r?.done_on_site, [{ n: 1, what: "Замечания по сайту: записаны" }, { n: 1, what: "Касса: исправлены или отменены ордера" }]);
T("кассир: документы один-эс, закрытый вид без названия, удалённый не считается", r?.docs_1c, [{ n: 2, what: "Реализации" }, { n: 1, what: "Прочее" }]);
T("кассир: свои задания", [r?.tasks_done.map((t) => t.title), r?.tasks_open.map((t) => t.title)], [["Своє зроблене"], ["Своє на завтра"]]);
T("кассир: что планировал вчера, смена, день", [r?.planned_before, r?.shifts, r?.day, r?.today, r?.found, r?.linked, r?.saved], [{ day: D(-1), next: "Звірити касу" }, [{ to: null, from: "00:01" }], today, today, true, true, null]);
T("ни сумм, ни имён, ни чужого", /ТАЄМН|777|ЧУЖЕ|ЗВІТ ВЛАСНИКА/.test(JSON.stringify(r)), false);
r = facts("d1").data; T("директор: дел нет, только просмотр от двух минут", [r?.found, r?.done_on_site, r?.cash_entered, r?.site?.viewed], [false, [], [], { bank: 9, cash: 20 }]);
r = facts("w1").data; T("без прав и без дел: честно пусто", [r?.found, r?.done_on_site, r?.cash_entered, r?.docs_1c, r?.tasks_done, r?.tasks_open, r?.shifts, r?.site], [false, [], [], [], [], [], [], {}]);
r = facts("n1").data; T("без карточки: видно, что вкладки нет", [r?.linked, r?.found], [false, false]);
r = facts("a1").data; T("владелец: только своё, а не всей фирмы", [r?.cash_entered, r?.done_on_site, r?.docs_1c, r?.tasks_open, r?.saved?.done], [[{ in: 1, out: 0, desk: "Каса Перша" }], [{ n: 1, what: "Пользователи: настроены права доступа" }], [{ n: 1, what: "Реализации" }], [], "ЗВІТ ВЛАСНИКА"]);
r = facts("a1", { day: D(-1) }).data; T("вчерашний день — вчерашние дела", [r?.done_on_site, r?.cash_entered, r?.day], [[{ n: 1, what: "Почта фирмы: обработаны письма" }], [], D(-1)]);
for (const k of ["c1", "d1", "w1", "a1"]) T(`${k}: чужой человек в параметрах не действует`, JSON.stringify(facts(k, { user_id: u("b1"), user: u("c1"), employee_id: 9102, person_id: 9002 }).data) === JSON.stringify(facts(k).data));
T("отключённому отказ", facts("e1").error?.code, "42501");
T("без входа отказ", (() => { try { psql("set role anon; select public.workday_facts('{}')"); return "открыто"; } catch (e) { return /permission denied/.test(String(e.stderr)) ? "закрыто" : String(e.stderr); } })(), "закрыто");
T("завтра и старше недели — отказ", [facts("c1", { day: D(1) }).error?.message, facts("c1", { day: D(-8) }).error?.message, facts("c1", { day: D(-7) }).error], ["bad_day", "bad_day", null]);
T("право забрали — касса ушла из дел", (() => { psql(`delete from public.user_access where user_id = '${u("c1")}' and area = 'cash.journal'`); const x = facts("c1").data; return [x.cash_entered, x.done_on_site.map((y) => y.what)]; })(), [[], ["Замечания по сайту: записаны"]]);
T("чтение ничего не записало", psql("select count(*) from public.workday_reports"), "2");

// Инструменты Donai: тот же вход, настоящая база
const calls = [], ctx = (k, form) => ({ today, form: dayForm(form), db: { rpc: async (fn, a) => { calls.push([fn, a]); return as(k, `select public.${fn}('${JSON.stringify(a.p)}'::jsonb)`); } } });
const [F, W] = ["workday_facts", "workday_fill"].map((x) => WORKDAY_TOOLS.find((t) => t.tool.name === x));
const fld = (text, own) => ({ text, own }), form = (day, o = {}) => ({ day, saved: false, done: fld("", false), next: fld("", false), help: fld("", false), ...o });
let c = ctx("c1"); r = await F.run(c, {}); T("без формы: сегодня", [r.day, r.form], [today, "not open for this day"]);
c = ctx("c1", form(D(-1))); r = await F.run(c, {}); T("открыт вчерашний день: берётся он, и модель видит, что это не сегодня", [r.day, r.today], [D(-1), today]);
r = await W.run(c, { done: "Готово" }); T("вставка идёт в открытый день", [c.workday, r.is_today, r.submitted, r.form_open], [{ day: D(-1), done: "Готово" }, false, false, true]);
c = ctx("c1", form(today, { done: fld("Моё", true) })); r = await W.run(c, { done: "1. А\n2. Б", next: "В\nГ", help: "  " }); T("своё поле не трогается, вариант рядом; строки в одну; пустое не шлём", [r.in_fields, r.beside_their_own_text, c.workday], [["next"], ["done"], { day: today, done: "1. А\n2. Б", next: "В; Г" }]);
r = await W.run(c, { help: "Нужен чек" }); T("второй вызов дополняет", c.workday, { day: today, done: "1. А\n2. Б", next: "В; Г", help: "Нужен чек" });
c = ctx("c1"); T("пустая вставка — отказ", [!!(await W.run(c, {})).error, !!(await W.run(c, { done: 5 })).error, c.workday === undefined], [true, true, true]);
T("дни вне срока — отказ", [!!(await F.run(c, { day: D(1) })).error, !!(await W.run(c, { day: D(-8), done: "x" })).error], [true, true]);
await W.run(c, { done: "я".repeat(9000) }); T("длинное обрезано", c.workday.done.length, 1500);
T("вставка не ходит в базу", calls.every(([f]) => f === "workday_facts"));
T("мусор вместо формы не ломает", [dayForm(null), dayForm("x"), dayForm({ day: "вчера" }), dayForm({ day: today }).done], [null, null, null, { text: "", own: false }]);
await F.run(ctx("w1"), {}).then((x) => T("человек без дел: найдено — нет", x.found, false)); let err = ""; try { await F.run(ctx("e1"), {}); } catch (e) { err = e.message; } T("отключённому помощник отвечает «нет доступа»", err, "no access");
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
