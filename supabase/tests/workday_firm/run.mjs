// «Подразделения»: node run.mjs <новая база> [шаблон]. Настоящие функции базы, данные выдуманы.
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import { createHash } from "node:crypto"; import { u, seed } from "./data.mjs";
const [DB, TPL = "tpl"] = process.argv.slice(2), root = new URL("../../", import.meta.url);
const psql = (q, db = DB) => execFileSync("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-d", db], { input: q, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const as = (who, q) => { try { return { data: JSON.parse(psql(`begin; select set_config('request.jwt.claims', '{"sub":"${u(who)}","role":"authenticated","aal":"aal2"}', true), set_config('request.jwt.claim.sub', '${u(who)}', true) \\g /dev/null\nset local role authenticated;\n${q};\nrollback;`) || "null") }; }
  catch (e) { const m = String(e.stderr || e).match(/ERROR:\s+(\w+): (.*)/); return { error: `${m?.[1]} ${m?.[2] || String(e.stderr || e).slice(0, 200)}` }; } };
const canon = (x) => JSON.stringify(x, (k, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v);
let n = 0, bad = 0; const T = (name, got, want = true) => { const ok = canon(got) === canon(want); n++; if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} | ${name}${ok ? "" : ` | ${JSON.stringify(got)?.slice(0, 700)}, ждали ${JSON.stringify(want)}`}`); };
const MIG2 = fs.readFileSync(new URL("migrations/20261229050000_staff_sheet_refresh.sql", root), "utf8"), BACK2 = fs.readFileSync(new URL("ops/staff_sheet_refresh/rollback.sql", root), "utf8");
const MIG = fs.readFileSync(new URL("migrations/20261229040000_workday_firm.sql", root), "utf8"), BACK = fs.readFileSync(new URL("ops/workday_firm/rollback.sql", root), "utf8");
const sig = () => psql("select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select 't:'||schemaname||'.'||tablename from pg_tables where schemaname in ('public','app_private')) q");
psql(`create database ${DB} template ${TPL}`, "postgres");
psql(BACK2.replace(/create or replace function[^]*?end \$\$;/, "")); psql(BACK); const clean = sig(); psql(MIG); psql(MIG); T("миграция ставится дважды", sig() !== clean); psql(BACK); T("откат возвращает всё как было", sig(), clean); psql(MIG);
{ const s1 = sig(); psql(MIG2); psql(MIG2); T("еженедельный перенос ставится дважды", sig() !== s1); psql(BACK2); T("откат переноса возвращает как было", sig(), s1); psql(MIG2); }
T("права: отчёт только вошедшим, таблица и перенос закрыты", psql("select has_function_privilege('authenticated','public.workday_firm(jsonb)','execute')::int||''||has_function_privilege('anon','public.workday_firm(jsonb)','execute')::int||has_function_privilege('authenticated','app_private.staff_sheet_put(jsonb)','execute')::int||has_function_privilege('authenticated','app_private.firm_facts(date,date)','execute')::int||has_table_privilege('authenticated','app_private.staff_sheet','select')::int"), "10000");
const P = { a1: "owner", b1: "member", c1: "member", d1: "member", d2: "member", f1: "member" };
psql(`set session_replication_role = replica;
${Object.entries(P).map(([k, r]) => `insert into auth.users(id, email, email_confirmed_at) values ('${u(k)}', '${k}@test.invalid', now()) on conflict do nothing; insert into public.app_users(user_id, role, full_name, status, email, sections, lang) values ('${u(k)}', '${r}', 'Людина ${k}', 'active', '${k}@test.invalid', '{}', 'ru');`).join("\n")}
update public.app_users set is_director = true where user_id in ('${u("d1")}', '${u("d2")}');
insert into public.user_access(user_id, area, can_view, can_edit) values ('${u("b1")}', 'salary.sheet', true, true), ('${u("c1")}', 'cash.journal', true, true), ('${u("d1")}', 'cash.journal', true, false), ('${u("d2")}', 'salary.sheet', true, false), ('${u("f1")}', 'sys.users', true, true);`);
const D = "2026-11-11", PREV = "2026-10-30"; psql(seed({ d: D, prev: PREV }));
const firm = (who, period, day = D) => as(who, `select public.workday_firm('${JSON.stringify({ period, day })}'::jsonb)`), m = firm("a1", "month").data, g = (b, id) => (b?.depts || []).find((x) => x.id === id) || {}, f = (r, ...k) => k.map((x) => r[x]), row = (x, re) => (x.rows || []).find((r) => re.test(r.name)) || {};
T("подразделения месяца", (m?.depts || []).map((x) => x.id).sort(), ["accounting", "admin", "retail", "sales", "shops"]);
T("розница: люди, часы, без отметок и ещё не вышел", f(g(m, "retail"), "people", "h", "sh", "nomark", "wait", "filled_to"), [4, 26, null, 1, 1, D]);
T("две должности в один день — один человек и 8 часов, не 16", f(row(g(m, "retail"), /Подвійний/), "h", "days", "job"), [8, 1, "Грузчик, Экспедитор"]);
T("«A» в отметках — 10 часов", row(g(m, "retail"), /Водій/).h, 18);
T("чем заняты: по числу людей", g(m, "retail").jobs, [{ n: "Экспедитор", c: 3 }, { n: "Бухгалтер", c: 1 }, { n: "Грузчик", c: 1 }]);
T("где: по местам", g(m, "retail").places, [{ n: "Маршрут А", c: 2, pts: null }, { n: "Маршрут Б", c: 1, pts: null }, { n: "Офис", c: 1, pts: null }]);
T("склад в сменах, часов не выдумываем", f(g(m, "sales"), "people", "h", "sh", "unit"), [1, null, 1, "shift"]);
T("ставка без отметок", f(g(m, "accounting"), "people", "h", "sh", "nomark"), [1, null, null, 1]);
T("привязка к карточке: имя из карточки", f(row(g(m, "admin"), /./), "name", "emp_id"), ["Нова Назва", 9604]);
T("магазины: дни на точках, две точки в день — один день", f(g(m, "shops"), "people", "sh", "h", "unit"), [2, 12, null, "day"]);
T("продавец найден по имени, несмотря на другой апостроф", f(row(g(m, "shops"), /Арт/), "emp_id", "sh", "place"), [9603, 1, "Точка 1, Точка 2"]);
T("период начисления обрезан по месяцу, непроведённые и снятые не в счёт", row(g(m, "shops"), /Друга/).sh, 11);
T("где у магазинов: направление и число точек", g(m, "shops").places, [{ n: "Напрямок Тест", c: 2, pts: 2 }]);
T("завод за месяц пуст: прошлый месяц с данными, а не ноль", m.prev, [{ id: "plant", month: "2026-10-01", people: 2, h: 20, sh: null, unit: null }]);
T("всего людей без повторов", m.people, 9);
const o = firm("a1", "month", PREV).data;
T("октябрь: завод день и ночь вместе", [f(g(o, "plant"), "people", "h"), g(o, "plant").jobs], [[2, 20], [{ n: "", c: 1 }, { n: "Фасувальник", c: 1 }]]);
T("октябрь: до первой перенесённой таблицы офиса нет, и это видно", [o.depts.map((x) => x.id).sort(), o.sheet_from], [["plant", "shops"], "2026-11-01"]);
T("неделя и день", [f(firm("a1", "week").data, "from", "to"), g(firm("a1", "week").data, "retail").h, g(firm("a1", "day", "2026-11-12").data, "retail").h, firm("a1", "day", "2026-11-12").data.prev], [["2026-11-09", "2026-11-15"], 16, null, []]);
T("пустой период", f(firm("a1", "month", "2025-03-03").data, "depts", "prev", "people"), [[], [], 0]);
T("чужой период не принят", firm("a1", "year").error, "22023 bad_period");
T("сумм зарплаты нет", /98765|сумм|rate|тариф/i.test(JSON.stringify([m, o])), false);
psql(`select app_private.staff_sheet_put('{"month":"2026-11-01","rows":[["Офис","admin","Одна Людина","Кассир","none",""]]}')`);
T("повторный перенос заменяет месяц целиком", psql("select count(*)||' '||min(full_name) from app_private.staff_sheet where month = '2026-11-01'"), "1 Одна Людина");
{ // еженедельный перенос: проверки, сохранённая копия, возврат
  const put = (o) => { try { return psql(`select app_private.staff_sheet_put($j$${JSON.stringify(o)}$j$::jsonb)`); } catch (e) { return String(e.stderr).match(/staff_sheet: ([^\n]+)/)?.[1] || String(e.stderr); } };
  const md5 = (rows) => createHash("md5").update(rows.map((x) => x.join("|")).join("\n")).digest("hex"), names = () => psql("select string_agg(full_name, ',' order by line) from app_private.staff_sheet where month = '2026-11-01'");
  const day = (s) => s.padEnd(30, "."), one = (s) => ["Маршрут", "retail", "Нова Людина", "Водій", "h", s], two = ["", "admin", "Друга", "", "none", "", 9604], rows = [one(day("8")), two], base = { month: "2026-11-01", read_at: "2026-11-12T10:00:00Z", rows };
  T("контрольная сумма сошлась", put({ ...base, check: md5(rows) }), "2"); T("месяц заменён", names(), "Нова Людина,Друга");
  T("описка в тексте не проходит", put({ ...base, rows: [one(day(".8")), two], check: md5(rows) }), "контрольная сумма не сошлась");
  T("лишний день не проходит", put({ ...base, rows: [one("8".padEnd(31, "."))] }), "отметок не столько, сколько дней в месяце"); T("будущий день не проходит", put({ ...base, rows: [one(day("............8"))] }), "отметки на будущие дни");
  T("пустой список не проходит", put({ ...base, rows: [] }), "нет строк"); T("после отказов данные прежние", names(), "Нова Людина,Друга");
  T("возврат к прошлому переносу", [psql("select app_private.staff_sheet_restore('2026-11-01')"), names()], ["1", "Одна Людина"]);
  T("копии и перенос закрыты для сайта", psql("select has_table_privilege('authenticated','app_private.staff_sheet_backup','select')::int||''||has_function_privilege('authenticated','app_private.staff_sheet_restore(date)','execute')::int||has_function_privilege('anon','app_private.staff_sheet_save(date)','execute')::int||has_function_privilege('authenticated','app_private.staff_sheet_put(jsonb)','execute')::int"), "0000");
}
for (const [k, w, nm] of [["a1", true, "владелец"], ["b1", true, "«Зарплата»"], ["d2", true, "директор с «Зарплатой»"], ["f1", false, "управляет пользователями, без «Зарплаты»"], ["c1", false, "кассир"], ["d1", false, "директор без «Зарплаты»"]]) T(`доступ, ${nm}`, firm(k, "month").error || "видит", w ? "видит" : "42501 not_allowed");
T("аноним не вызывает", (() => { try { psql(`set role anon; select public.workday_firm('{}')`); return "ok"; } catch (e) { return /42501/.test(String(e.stderr)); } })(), true);
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
