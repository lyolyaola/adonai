// Затраты подразделения: node run.mjs <новая база> [шаблон]. Настоящие функции базы, вход каждого человека как через сайт, данные выдуманы.
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import { u, seed, WANT } from "./data.mjs";
const [DB, TPL = "tpl"] = process.argv.slice(2), root = new URL("../../", import.meta.url);
const psql = (q, db = DB) => execFileSync("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-d", db], { input: q, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const as = (who, q, role = "authenticated") => { try { return { data: JSON.parse(psql(`begin; select set_config('request.jwt.claims', '{"sub":"${u(who)}","role":"${role}","aal":"aal2"}', true), set_config('request.jwt.claim.sub', '${u(who)}', true) \\g /dev/null\nset local role ${role};\n${q};\nrollback;`)) }; }
  catch (e) { const m = String(e.stderr || e).match(/ERROR:\s+(\w+): (.*)/); return { error: `${m?.[1]} ${m?.[2] || String(e.stderr || e).slice(0, 200)}` }; } };
let n = 0, bad = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} | ${name}${ok ? "" : ` | ${JSON.stringify(got)?.slice(0, 500)}, ждали ${JSON.stringify(want)}`}`); };
const MIG = fs.readFileSync(new URL("migrations/20270103090000_dept_home.sql", root), "utf8"), BACK = fs.readFileSync(new URL("ops/dept_home/rollback.sql", root), "utf8");
const sig = () => psql("select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select n.nspname||c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z");
psql(`create database ${DB} template ${TPL}`, "postgres");
const s1 = sig(); psql(MIG); T("повторная миграция ничего не меняет", sig(), s1); psql(BACK); psql(BACK); const s0 = sig(); T("откат убирает таблицу и функции", psql("select (to_regclass('app_private.dept_home') is null)::int || '' || (select count(*) from pg_proc where proname in ('dept_costs','dept_lines'))"), "10"); psql(MIG); T("снова поставлена, как была", [sig() === s1, s0 === s1], [true, false]);
// владелец; директор; с отчётами, но не директор; директор без отчётов; директор одной организации; кассир
const P = { a1: ["owner", false], d1: ["member", true, "acc.reports", "*"], b1: ["member", false, "acc.reports", "*"], d2: ["member", true, "cash.book", "*"], d3: ["member", true, "acc.reports", u("99")], c1: ["member", false, "cash.book", "*"] };
psql(`set session_replication_role = replica; delete from public.app_users; delete from public.user_access; delete from public.user_scope;
${Object.entries(P).map(([k, [r, d, a, s]]) => `insert into auth.users(id, email, email_confirmed_at) values ('${u(k)}', '${k}@test.invalid', now()) on conflict do nothing; insert into public.app_users(user_id, role, full_name, status, email, sections, lang, is_director) values ('${u(k)}', '${r}', 'Тест ${k}', 'active', '${k}@test.invalid', '{}', 'ru', ${d}); ${a ? `insert into public.user_access(user_id, area, can_view, can_edit) values ('${u(k)}', '${a}', true, false), ('${u(k)}', 'data.free_text', true, false); insert into public.user_scope(user_id, kind, ref) values ('${u(k)}', 'company', '${s}');` : ""}`).join("\n")}`);
const [cur, prev] = psql("select to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM') || '|' || to_char((now() at time zone 'Europe/Kyiv') - interval '1 month', 'YYYY-MM')").split("|");
const get = (who, p = {}) => as(who, `select public.dept_costs('${JSON.stringify(p)}'::jsonb)`);
psql("delete from app_private.dept_home"); T("ничего не выбрано: пусто", get("a1").data, []);
psql(seed({ cur, prev })); const r = get("a1").data[0];
T("итог: каждый расход один раз, заявка и оплата не прибавлены", [r.sum, r.n], [WANT.sum, WANT.n]);
T("по месяцам", r.mon.map((x) => [x.mon, x.sum, x.n]), [[prev, WANT.prev, 4], [cur, WANT.cur, 2]]);
T("последний день с документами", r.last, { d: cur + "-01", n: 2, sum: WANT.cur });
T("кому: по убыванию, итог тот же", [r.who.map((x) => [x.who, x.sum]), r.who.reduce((a, x) => a + x.sum, 0)], [[["ТОВ Приклад", 1680], ["ФОП Зразок <b>", 250], ["Людина Тест", 30]], WANT.sum]);
T("название и главная цифра из базы", [r.title, r.main, r.month, "dept" in r], ["Затраты: Тест-цех", "total", cur, false]);
const docs = (p) => (get("a1", { id: 1, ...p }).data || []).map((x) => [x.no, x.amount]);
T("документы: сумма равна итогу, чужих строк нет", [docs({}).length, docs({}).reduce((a, x) => a + x[1], 0)], [WANT.n, WANT.sum]);
T("документы месяца, дня, поставщика", [docs({ month: prev }).length, docs({ day: cur + "-01" }).map((x) => x[0]).sort(), docs({ who: "Людина Тест" })], [4, ["Т-r4", "Т-r5"], [["Т-a1", 30]]]);
T("НДС сверху прибавлен, внутри нет", Object.fromEntries(docs({ month: cur })), { "Т-r4": 120, "Т-r5": 60 });
T("неизвестный номер пуст", get("a1", { id: 77 }).data, []);
T("директор видит то же", get("d1").data[0].sum, WANT.sum);
T("отказ: не директор, без отчётов, одна организация, кассир", ["b1", "d2", "d3", "c1"].map((w) => get(w).error), Array(4).fill("42501 not_allowed"));
T("отказ и на документы", ["b1", "c1"].map((w) => get(w, { id: 1 }).error), Array(2).fill("42501 not_allowed"));
T("без входа закрыто", as("a1", "select public.dept_costs('{}')", "anon").error?.slice(0, 5), "42501");
T("таблицу и строки сайт напрямую не прочтёт", [as("a1", "select to_json(count(*)) from app_private.dept_home").error?.slice(0, 5), as("a1", "select to_json(count(*)) from app_private.dept_lines('x', '2025-01-01')").error?.slice(0, 5)], ["42501", "42501"]);
psql("update app_private.dept_home set skip = array['Справочник.Контрагенты:c-2']"); { const x = get("a1").data[0]; T("контрагент убран: нет в сумме, в «Кому» и в документах", [x.sum, x.n, x.who.map((w) => w.who), docs({}).some((d) => /Т-r[23]/.test(d[0]))], [1710, 4, ["ТОВ Приклад", "Людина Тест"], false]); }
psql("update app_private.dept_home set skip = '{}'"); T("вернули: сумма прежняя", get("a1").data[0].sum, WANT.sum);
psql(BACK); T("откат чистый", sig(), s0);
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
