// «Кто сколько работает»: node run.mjs <новая база> [шаблон]. Настоящие функции базы, вход каждого человека как через сайт, данные выдуманы.
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import { u, EMP, seed } from "./data.mjs";
const [DB, TPL = "tpl"] = process.argv.slice(2), root = new URL("../../", import.meta.url);
const psql = (q, db = DB) => execFileSync("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-d", db], { input: q, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const as = (who, q) => { try { return { data: JSON.parse(psql(`begin; select set_config('request.jwt.claims', '{"sub":"${u(who)}","role":"authenticated","aal":"aal2"}', true), set_config('request.jwt.claim.sub', '${u(who)}', true) \\g /dev/null\nset local role authenticated;\n${q};\nrollback;`) || "null") }; }
  catch (e) { const m = String(e.stderr || e).match(/ERROR:\s+(\w+): (.*)/); return { error: `${m?.[1]} ${m?.[2] || String(e.stderr || e).slice(0, 200)}` }; } };
let n = 0, bad = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} | ${name}${ok ? "" : ` | ${JSON.stringify(got)?.slice(0, 700)}, ждали ${JSON.stringify(want)}`}`); };
const MIG = fs.readFileSync(new URL("migrations/20261229031500_workday_board_days.sql", root), "utf8"), BACK = fs.readFileSync(new URL("ops/workday_board_days/rollback.sql", root), "utf8");
const sig = () => psql("select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') q");
psql(`create database ${DB} template ${TPL}`, "postgres");
psql(BACK); const clean = sig(); psql(MIG); psql(MIG); T("миграция ставится дважды", sig() !== clean); psql(BACK); T("откат возвращает прежние функции", sig(), clean); T("откат: функция v254 слово в слово", psql("select md5(prosrc) from pg_proc where oid = 'public.workday_board(jsonb)'::regprocedure"), "d947e5b83a6b8058b540d49cf39b1c12"); psql(MIG);
T("права: только вошедшим", psql("select has_function_privilege('authenticated','public.workday_board(jsonb)','execute')::int||''||has_function_privilege('anon','public.workday_board(jsonb)','execute')::int"), "10");

// a1 владелец, b1 «Зарплата», c1 кассир (два логина 1С: свой и коллеги), d1 директор без зарплаты, d2 директор с зарплатой, e2 без прав, f1 «Пользователи», e1 отключён
const P = { a1: "owner", b1: "member", c1: "member", d1: "member", d2: "member", e2: "member", f1: "member", e1: "member" };
const today = psql("select (now() at time zone 'Europe/Kyiv')::date"), D = "2026-11-11";   // среда, месяц закрыт
psql(`set session_replication_role = replica;
${Object.entries(P).map(([k, r]) => `insert into auth.users(id, email, email_confirmed_at) values ('${u(k)}', '${k}@test.invalid', now()) on conflict do nothing; insert into public.app_users(user_id, role, full_name, status, email, sections, lang) values ('${u(k)}', '${r}', 'Людина ${k}', '${k === "e1" ? "disabled" : "active"}', '${k}@test.invalid', '{}', 'ru');`).join("\n")}
update public.app_users set is_director = true where user_id in ('${u("d1")}', '${u("d2")}');
insert into public.user_access(user_id, area, can_view, can_edit) values ('${u("b1")}', 'salary.sheet', true, true), ('${u("c1")}', 'cash.journal', true, true), ('${u("d1")}', 'cash.journal', true, false), ('${u("d2")}', 'salary.sheet', true, false), ('${u("f1")}', 'sys.users', true, true), ('${u("e1")}', 'salary.sheet', true, true);`);
psql(seed({ today, d: D }));
const board = (who, period, day = D) => as(who, `select public.workday_board('${JSON.stringify({ period, day })}'::jsonb)`), day = board("a1", "day").data, row = (b, k) => (b?.rows || []).find((r) => r.key === k) || {};
const G = "e:" + EMP.dima, F = "e:" + EMP.plant, O = "e:" + EMP.off, A = "u:" + u("a1"), X = "1c:l-free", f = (r, ...k) => k.map((x) => r[x]);

T("людей шесть, без повторов", (day?.rows || []).map((r) => r.key).sort(), [G, F, O, A, X, "e:" + EMP.sheet].sort());
T("два логина 1С — один человек одной строкой", [(day?.rows || []).filter((r) => /Гаврило|Оксана/.test(r.name)).length, ...f(row(day, G), "name", "docs", "logins")], [1, "Гаврило Тестовий", 4, ["Гаврило Т.", "Оксана Т."]]);
T("часы с документами: разные часы, ночь не в счёт, снятый документ не в счёт", f(row(day, G), "docs_hours", "docs_days"), [2, 1]);
T("сайт: минуты и записи", f(row(day, G), "site_min", "site_acts", "site_days"), [42, 2, 1]);
T("нет отметок — пусто, а не ноль", [row(day, G).h_min, row(day, X).h_min, row(day, A).h_min], [null, null, null]);
T("Табель: день и ночь вместе", f(row(day, F), "h_min", "h_days", "docs"), [720, 1, 1]);
T("только Табель: часы есть, дня в «Фотографии» нет", f(row(day, "e:" + EMP.sheet), "h_min", "last_day"), [450, null]);
T("отметки начала и конца дня", f(row(day, O), "h_min", "live", "docs"), [510, false, 0]);
T("логин без карточки виден под своим именем", f(row(day, X), "name", "emp_id", "docs"), ["Без карточки", null, 9]);
T("порядок по документам", day?.rows?.[0]?.key, X);
T("документ в 23:30 по Киеву остаётся в своём дне", [row(day, A).docs, row(board("a1", "day", "2026-11-12").data, A).docs], [1, undefined]);
T("время выгрузки 1С и начало учёта сайта", [new Date(day.onec_at).toISOString(), day.site_since], ["2026-11-11T17:05:00.000Z", D]);

// цифры те же, что в «Фотографии дня»
const photo = as("a1", `select public.workday_day('{"day":"${D}"}'::jsonb)`).data, mon = as("a1", `select public.workday_month('{"month":"2026-11-01"}'::jsonb)`).data, mb = board("a1", "month").data;
const small = (L, a) => L.map((r) => a.map((k) => r[k] ?? 0)).sort((x, y) => String(x[0]).localeCompare(y[0]));
T("день сходится с «Фотографией дня»", small(day.rows.filter((r) => r.docs || r.site_min || r.key === O), ["key", "name", "docs", "site_min", "site_acts"]), small(photo.rows, ["key", "name", "onec_docs", "site_min", "site_actions"]));
T("месяц сходится с «Месяцем»", small(mb.rows.filter((r) => r.docs || r.site_min || r.off_min), ["key", "name", "docs", "site_min"]), small(mon.rows, ["key", "name", "onec_docs", "site_min"]));
T("месяц: работа вне сайта та же", small(mb.rows.filter((r) => r.off_min), ["key", "off_min"]), small(mon.rows.filter((r) => r.offsite_min), ["key", "offsite_min"]));
T("вне сайта: минуты, дни, по видам", f(row(day, G), "off_min", "off_days", "off_cats"), [120, 1, { calls: 60, trips: 60 }]);
T("вне сайта к часам не прибавляется", [f(row(day, O), "off_min", "h_min"), f(row(day, G), "h_min")], [[45, 510], [null]]);
T("ничего не вписал: ноль", f(row(day, A), "off_min", "off_days", "off_cats"), [0, 0, {}]);
T("заметки человека и гео-точки не отдаются", /нотатка|"lat"|"lng"|geo|route/i.test(JSON.stringify(mb)), false);
// по дням
T("за день линии нет", (day.rows || []).every((r) => !Object.keys(r.days).length), true);
{ const g = row(mb, G).days, i = 10; T("месяц по дням: 30 дней, цифра в своём дне", [g.docs.length, g.docs[i], g.site[i], g.off[i], g.docs.reduce((a, b) => a + b, 0)], [30, 4, 42, 120, 4]);
  T("нет часов — показателя нет; у Табеля пустые дни пустые", ["h" in g, row(mb, F).days.h[i], row(mb, F).days.h[0], "site" in row(mb, F).days], [false, 720, null, false]);
  const sum = (L) => (L || []).reduce((a, b) => a + (b || 0), 0); T("сумма дней равна итогу у всех", mb.rows.filter((r) => sum(r.days.docs) !== r.docs || sum(r.days.site) !== r.site_min || sum(r.days.off) !== r.off_min || sum(r.days.h) !== (r.h_min || 0)).map((r) => r.key), []);
  T("неделя: семь дней", [row(board("a1", "week").data, X).days.docs], [[0, 0, 9, 0, 0, 0, 0]]);
  const cur = board("a1", "month", today).data, len = Number(today.slice(8)); T("текущий месяц: дни только до сегодня", cur.rows.every((r) => Object.values(r.days).every((L) => L.length === len)), true); }
T("границы: неделя с понедельника, месяц целиком", [f(board("a1", "week").data, "from", "to"), f(mb, "from", "to")], [["2026-11-09", "2026-11-15"], ["2026-11-01", "2026-11-30"]]);
T("пустой период", [board("a1", "day", "2025-03-03").data?.rows], [[]]);
T("чужой период не принят", board("a1", "year").error, "22023 bad_period");

// смены сегодня: открытая считается до этой минуты, забытая нет, Табель и открытая складываются
psql(`set session_replication_role = replica; insert into public.office_shifts(user_id, employee_id, started_at) values ('${u("c1")}', ${EMP.dima}, now() - interval '30 minutes'); insert into public.office_shifts(user_id, employee_id, started_at, lost) values ('${u("a1")}', null, now() - interval '20 minutes', true);`);
const s0 = psql(`select (now() - interval '30 minutes') at time zone 'Europe/Kyiv'`).slice(0, 10), now = board("a1", "day", s0).data, G1 = row(now, G);
T("открытая смена: на работе, около 30 минут", [G1.live, G1.h_min >= 29 && G1.h_min <= 32], [true, true]);
T("забытая смена не прибавляет часов", [0, null, undefined].includes(row(board("a1", "month", s0).data, A).h_min), true);
psql(`set session_replication_role = replica; insert into public.timesheet(employee_id, day, hours, night) values (${EMP.dima}, '${s0}', 2, 0);`);
T("Табель и открытая смена", [149, 150, 151, 152].includes(row(board("a1", "day", s0).data, G).h_min), true);

// кто видит: ровно те, кому открыта «Фотография дня»
const can = (who) => [!board(who, "day").error, !as(who, `select public.workday_day('{"day":"${D}"}'::jsonb)`).error];
for (const [k, w, nm] of [["a1", true, "владелец"], ["b1", true, "«Зарплата»"], ["d2", true, "директор с «Зарплатой»"], ["f1", true, "управляет пользователями"], ["c1", false, "кассир"], ["d1", false, "директор без «Зарплаты»"], ["e2", false, "без прав"], ["e1", false, "отключён"]]) T(`доступ, ${nm}: как у «Фотографии дня»`, can(k), [w, w]);
T("отказ не отдаёт данных", board("c1", "month").error, "42501 not_allowed");
T("часы Табеля только с «Зарплатой»", [row(board("b1", "day").data, F).h_min, row(board("f1", "day").data, F).h_min], [720, null]);
T("аноним не вызывает", (() => { try { psql(`set role anon; select public.workday_board('{}')`); return "ok"; } catch (e) { return /42501/.test(String(e.stderr)); } })(), true);
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
