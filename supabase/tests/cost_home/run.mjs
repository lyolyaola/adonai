// Расходы на ФОП в «Затратах»: node run.mjs <новая база> [шаблон]. Настоящие функции базы, вход каждого человека как через сайт, данные выдуманы.
import { execFileSync } from "node:child_process"; import fs from "node:fs"; import { u, TOV, FOP, DESK, PAY, seed, seedAcq } from "./data.mjs";
const [DB, TPL = "tpl"] = process.argv.slice(2), root = new URL("../../", import.meta.url);
const psql = (q, db = DB) => execFileSync("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-d", db], { input: q, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const as = (who, q) => { try { return { data: JSON.parse(psql(`begin; select set_config('request.jwt.claims', '{"sub":"${u(who)}","role":"authenticated","aal":"aal2"}', true), set_config('request.jwt.claim.sub', '${u(who)}', true) \\g /dev/null\nset local role authenticated;\n${q};\nrollback;`) || "null") }; }
  catch (e) { const m = String(e.stderr || e).match(/ERROR:\s+(\w+): (.*)/); return { error: `${m?.[1]} ${m?.[2] || String(e.stderr || e).slice(0, 200)}` }; } };
let n = 0, bad = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} | ${name}${ok ? "" : ` | ${JSON.stringify(got)?.slice(0, 700)}, ждали ${JSON.stringify(want)}`}`); };
const MIG = fs.readFileSync(new URL("migrations/20261231_costs_fop.sql", root), "utf8"), BACK = fs.readFileSync(new URL("ops/cost_fop/rollback.sql", root), "utf8");
const MIGA = fs.readFileSync(new URL("migrations/20261231_costs_fop_acq.sql", root), "utf8"), BACKA = fs.readFileSync(new URL("ops/cost_acq/rollback.sql", root), "utf8");
const sig = () => psql("select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') q");
psql(`create database ${DB} template ${TPL}`, "postgres");
psql(BACKA); psql(BACKA); psql(BACK); psql(BACK); const clean = sig(); T("откат: рабочий текст отчёта слово в слово", psql("select md5(prosrc) from pg_proc where oid = 'app_private.report_costs(jsonb)'::regprocedure"), "0ed66d62836a940401fe05a4313f27d3");
T("откат убирает таблицы и статью", psql("select (to_regclass('app_private.fop_payee') is null)::int || '' || (select count(*) from public.expense_items where name_ru = 'Плата за ФОП')"), "10");
psql(MIG); psql(MIG); T("миграция ставится дважды, статья одна", [sig() !== clean, psql("select count(*) from public.expense_items where name_ru = 'Плата за ФОП'")], [true, "1"]); psql(BACK); T("откат возвращает прежние функции", sig(), clean); psql(MIG);
const P = { a1: ["owner", false], d1: ["member", true], b1: ["member", false], c1: ["member", false] };   // владелец, директор, бухгалтер одной организации, кассир
psql(`set session_replication_role = replica; delete from public.app_users; delete from public.user_access; delete from public.user_scope;
${Object.entries(P).map(([k, [r, d]]) => `insert into auth.users(id, email, email_confirmed_at) values ('${u(k)}', '${k}@test.invalid', now()) on conflict do nothing; insert into public.app_users(user_id, role, full_name, status, email, sections, lang, is_director) values ('${u(k)}', '${r}', 'Людина ${k}', 'active', '${k}@test.invalid', '{}', 'ru', ${d});`).join("\n")}
insert into public.user_access(user_id, area, can_view, can_edit) values ('${u("d1")}', 'acc.reports', true, false), ('${u("d1")}', 'data.free_text', true, false), ('${u("b1")}', 'acc.reports', true, false), ('${u("b1")}', 'data.free_text', true, false), ('${u("c1")}', 'cash.journal', true, true);
insert into public.user_scope(user_id, kind, ref) values ('${u("d1")}', 'company', '*'), ('${u("d1")}', 'desk', '*'), ('${u("b1")}', 'company', '${TOV}'), ('${u("b1")}', 'desk', '*');`);
psql(seed({ cur: "2026-12", prev: "2026-11" }));
const rep = (who, p) => as(who, `select public.report_costs('${JSON.stringify(p)}'::jsonb)`), Y = { from: "2026-11-01", to: "2026-12-28" }, D = { from: "2026-12-01", to: "2026-12-28" };
const items = (r) => Object.fromEntries((r.cells || []).map((c) => [c.item ?? "none", c.sum])), parts = (r) => Object.fromEntries((r.fop || []).map((c) => [c.part, [c.sum, c.n]]).sort()), srt = (o) => Object.entries(o).sort((a, b) => String(a[0]).localeCompare(b[0]));
const a = rep("a1", D).data;
T("пустые статьи отнесены: налоги, банк, зарплата, плата за ФОП", srt(items(a)), srt({ 3: 17500, 4: 4200, 13: 150, 16: 77, [PAY]: 12000, 5: 300, 2: 600, none: 4811 }));
T("из них ФОП: только налоги за себя, свой банк, плата людям", parts(a), { bank: [100, 1], pay: [13500, 4], tax: [1000, 1] });
T("плата через табель: нет декабря, взят ноябрь и это видно", a.fop_sheet, [{ of: "2026-11", mon: "2026-12", sum: 55000, people: 11 }]);
const doc = (who, k, p = D) => (rep(who, { ...p, item: k }).data || []).map((x) => [x.src, Number(x.doc), Number(x.amount), x.item_id]).sort((x, y) => x[0].localeCompare(y[0]) || x[1] - y[1]);
T("документы платы", doc("a1", "f:pay"), [["cash", 7001, 5000, PAY], ["cash", 7002, 5000, PAY], ["cash", 7004, 2000, PAY], ["cash", 7005, 1500, 3]]);
T("документы налогов и банка", [doc("a1", "f:tax"), doc("a1", "f:bank")], [[["bank", 1, 1000, 4]], [["bank", 4, 100, 13]]]);
T("все документы ФОП, сумма равна срезу", [doc("a1", "f:all").length, doc("a1", "f:all").reduce((s, x) => s + x[2], 0)], [6, 14600]);
T("без статьи остались: другая сумма, чужой хлеб, иное списание банка", doc("a1", "none").map((x) => x[1]), [7, 7003, 7008]);
T("статья руками главнее", [doc("a1", "16"), doc("a1", "5")], [[["bank", 8, 77, 16]], [["cash", 7007, 300, 5]]]);
T("неизвестный срез пуст", doc("a1", "f:zzz"), []);
T("сами документы не изменены", psql("select (select count(*) from public.cash_ops where item_id is null) || ' ' || (select count(*) from public.bank_tx_items) || ' ' || (select count(*) from public.item_rules)"), "14 2 0");
const y1 = rep("a1", Y).data, tot = (r) => { const o = {}; r.cells.forEach((c) => { o[c.mon] = Math.round(((o[c.mon] || 0) + c.sum) * 100) / 100; o[c.mon + " n"] = (o[c.mon + " n"] || 0) + c.n; }); return srt(o); };
const dir = rep("d1", D).data; T("директор видит то же", [srt(items(dir)), parts(dir), dir.fop_sheet], [srt(items(a)), parts(a), a.fop_sheet]);
const b = rep("b1", D).data; T("бухгалтер одной организации: чужого ФОП и табеля нет", [items(b)[4], parts(b).tax, parts(b).bank, b.fop_sheet], [3000, undefined, undefined, null]);
T("отбор по организации, кассе, учёту: табель не примешан", [{ company: FOP }, { desk: DESK }, { acc: "both" }].map((x) => rep("a1", { ...D, ...x }).data.fop_sheet), [null, null, null]);
T("без отчётов: отказ", rep("c1", D).error, "42501 not_allowed");
T("таблицы закрыты для всех вошедших", ["fop_item", "fop_payee", "fop_sheet"].map((t) => as("a1", `select to_json(count(*)) from app_private.${t}`).error?.slice(0, 5)), ["42501", "42501", "42501"]);
T("перенос табеля сайтом не вызвать", /42501/.test(as("a1", "select app_private.fop_sheet_put('2026-12-01', 1, 1, '2026-12-01')").error));
psql("select app_private.fop_sheet_put('2026-12-01', 10, 50000, '2026-12-29'); select app_private.fop_sheet_put('2026-12-01', 12, 60000, '2026-12-30');"); T("новый месяц табеля считается сам, повтор заменяет", rep("a1", D).data.fop_sheet, [{ of: "2026-12", mon: "2026-12", sum: 60000, people: 12 }]);
T("табель принимает только первое число месяца", /23514/.test((() => { try { psql("select app_private.fop_sheet_put('2026-12-02', 1, 1, '2026-12-29')"); return ""; } catch (e) { return String(e.stderr); } })()));
{ // комиссия банка за оплату картой (20261231_costs_fop_acq)
  const lim = () => psql(`begin; select set_config('request.jwt.claims', '{"sub":"${u("a1")}","role":"authenticated","aal":"aal2"}', true) \\g /dev/null\nselect md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from app_private.fop_income('2026-11-01', '2026-12-31') x; rollback;`), gl = () => psql("select md5(coalesce(string_agg(l::text, '|' order by l::text), '')) from app_private.gl_lines l");
  psql(seedAcq({ cur: "2026-12", prev: "2026-11" })); const s0 = sig(), before = rep("a1", Y).data, l0 = lim(), g0 = gl(); psql(MIGA); psql(MIGA); const s1 = sig(), ACQ = Number(psql("select item_id from app_private.acq_item"));
  const f = rep("a1", D).data, it = f.items.find((i) => i.id === ACQ), tm = (r, m) => Math.round(r.cells.filter((c) => c.mon === m).reduce((s, c) => s + c.sum, 0) * 100) / 100, y = rep("a1", Y).data;
  T("комиссия: новая статья в «Прочих», руками не выбрать", [it.grp, it.in_costs, it.active], ["Прочие расходы", true, false]);
  T("комиссия: сумма из назначений, без суммы и чужой приход не взяты", f.cells.filter((c) => c.item === ACQ).map((c) => [c.sum, c.n]), [[21, 2]]);
  T("комиссия: каждый месяц вырос ровно на неё", ["2026-11", "2026-12"].map((m) => Math.round((tm(y, m) - tm(before, m)) * 100) / 100), [21, 21]);
  T("комиссия: остальные статьи, «Банковские услуги» и «Из них ФОП» прежние", [y.cells.filter((c) => c.item !== ACQ).length, srt(items(f)).filter((x) => x[0] !== String(ACQ)), parts(f)], [before.cells.length, srt(items(a)), parts(a)]);
  const d = rep("a1", { ...D, item: String(ACQ) }).data; T("комиссия: строка на организацию и месяц", d.map((x) => [x.src, x.company, x.amount, x.purpose, x.op_id]).sort((p, q) => p[2] - q[2]), [["fee", "ТОВ Приклад", 6.7, "Зачислений: 1", null], ["fee", "ФОП Зразок", 14.3, "Зачислений: 2", null]]);
  const own = (w, p) => (rep(w, { ...D, ...p }).data.cells.find((c) => c.item === ACQ) || {}).sum;
  T("комиссия: чужая организация не видна, отборы работают", [own("b1", {}), own("d1", {}), own("a1", { company: FOP }), own("a1", { desk: DESK }), own("a1", { acc: "both" }), own("a1", { acc: "upr" })], [6.7, 21, 14.3, undefined, 21, undefined]);
  T("комиссия: статью строке не поставить, выключенную не выбрать", [as("a1", `select to_json(public.cost_assign('{"src":"fee","id":"${d[0].id}","item":16}'::jsonb))`).error, as("a1", `select to_json(public.cost_assign('{"src":"cash","id":"7003","item":${ACQ}}'::jsonb))`).error], ["22023 bad_item", "22023 bad_item"]);
  T("комиссия: оборот и лимиты ФОП, проводки не изменились", [lim() === l0, gl() === g0], [true, true]);
  T("комиссия: таблица закрыта", as("a1", "select to_json(count(*)) from app_private.acq_item").error?.slice(0, 5), "42501");
  psql(BACKA); T("комиссия: откат возвращает отчёт и убирает статью", [s1 !== s0, sig() === s0, psql("select count(*) from public.expense_items where name_ru = 'Комиссия за оплату картой'")], [true, true, "0"]); psql("set session_replication_role = replica; delete from public.bank_transactions where doc_no > 5000");
}
psql(BACK); const y0 = rep("a1", Y).data; T("итог каждого месяца прежний до копейки, документы не задвоены", tot(y1), tot(y0));
T("прежние статьи только пополнились", Object.entries(items(rep("a1", D).data)).filter(([k, v]) => k !== "none" && v > (items(a)[k] || 0)), []);
T("до миграции это было без статьи", items(rep("a1", D).data).none, 28161);
console.log(`\nИтого: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
