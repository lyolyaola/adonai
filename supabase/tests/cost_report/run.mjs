// Отчёт «Затраты» у помощника Donai (инструмент cost_report): node --experimental-strip-types run.mjs <новая база> [шаблон].
// Настоящие функции базы, вход каждого человека как через сайт, данные выдуманы. Последняя строка — итог.
import { execFileSync } from "node:child_process";
const { SITE_TOOLS, can, closedNote } = await import("../../functions/ai/site_tools.ts");
const [DB, TPL = "cashtpl"] = process.argv.slice(2), u = (x) => `00000000-0000-0000-0000-0000000000${x}`, lit = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const psql = (q, db = DB) => execFileSync("psql", ["-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-d", db], { input: q, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const as = (who, q) => { try { return { data: JSON.parse(psql(`begin; select set_config('request.jwt.claims', '{"sub":"${u(who)}","role":"authenticated","aal":"aal2"}', true), set_config('request.jwt.claim.sub', '${u(who)}', true) \\g /dev/null\nset local role authenticated;\n${q};\nrollback;`) || "null"), error: null }; }
  catch (e) { const m = String(e.stderr || e).match(/ERROR:\s+(\w+): (.*)/); return { data: null, error: { code: m?.[1], message: m?.[2] || String(e.stderr || e).slice(0, 200) } }; } };
let n = 0, bad = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log(`${ok ? "PASS" : "FAIL"} | ${name}${ok ? "" : ` | ${JSON.stringify(got)?.slice(0, 600)}, ждали ${JSON.stringify(want)}`}`); };
psql(`create database ${DB} template ${TPL}`, "postgres");
const A = "00000000-0000-0000-0000-00000000ca01", C = "00000000-0000-0000-0000-00000000ca02", K1 = u("d1"), K2 = u("d2"), P = { a1: ["owner", "active"], b2: ["member", "active"], t3: ["member", "active"], c1: ["member", "active"], e1: ["member", "disabled"] };
P.f3 = P.t3; delete P.t3; // f3 — отчёты без права на тексты; b2 — бухгалтер одной организации; c1 — кассир без отчётов; e1 — отключён
psql(`set session_replication_role = replica;
${Object.entries(P).map(([k, [r, s]]) => `insert into auth.users(id, email, email_confirmed_at) values ('${u(k)}', '${k}@test.invalid', now()); insert into public.app_users(user_id, role, full_name, status, email, sections, lang) values ('${u(k)}', '${r}', 'Людина ${k}', '${s}', '${k}@test.invalid', '{}', 'ru');`).join("\n")}
insert into public.user_access(user_id, area, can_view, can_edit) values ${[["b2", "acc.reports"], ["b2", "data.free_text"], ["b2", "data.iban_full"], ["f3", "acc.reports"], ["c1", "cash.journal"], ["e1", "acc.reports"]].map(([k, a]) => `('${u(k)}', '${a}', true, false)`)};
insert into public.user_scope(user_id, kind, ref) values ${[["b2", "company", A], ["b2", "desk", "*"], ["f3", "company", "*"], ["f3", "desk", K1], ["c1", "company", "*"], ["c1", "desk", "*"], ["e1", "company", "*"], ["e1", "desk", "*"]].map(([k, a, b]) => `('${u(k)}', '${a}', '${b}')`)};
insert into public.bank_companies(id, tax_id, name, active, token_secret_name, token_status) values ('${A}', '44444441', 'ТОВ Альфа', true, 't1', 'нет токена'), ('${C}', '44444442', 'ТОВ Бета', true, 't2', 'нет токена');
insert into public.cash_desks(id, name, currency, balance, balance_at, active, created_at, kind, is_main) values ('${K1}', 'Каса Перша', 'UAH', 0, now(), true, now(), 'main', false), ('${K2}', 'Каса Друга', 'UAH', 0, now(), true, now(), 'main', false);
delete from public.expense_items where true;
insert into public.expense_items(id, name_ru, name_uk, name_en, grp, in_costs, active, sort) overriding system value values (2, 'Товары для продажи', 'Т', 'G', 'Не затраты', false, true, 1), (3, 'Зарплата', 'З', 'S', 'Персонал и налоги', true, true, 2), (5, 'Аренда', 'О', 'R', 'Помещения', true, true, 3), (7, 'Топливо', 'П', 'F', 'Транспорт', true, true, 4), (9, 'Транспорт и доставка', 'Т', 'D', 'Транспорт', true, true, 5);
insert into public.cash_ops(id, doc_no, desk_id, op_at, direction, kind, amount, counterparty_name, company_id, entered_by_name, cancelled_at, purpose, item_id) overriding system value values
 (1, 1, '${K1}', '2026-12-05 10:00+02', 'out', 'supplier', 1000, 'Орендодавець', '${A}', 'Касир', null, 'ТЕКСТОРЕНДА', 5), (2, 2, '${K2}', '2026-12-06 10:00+02', 'out', 'other_out', 300, 'АЗС', '${C}', 'Касир', null, 'пальне', 7),
 (3, 3, '${K1}', '2026-12-07 10:00+02', 'out', 'salary', 500, 'Люди', '${A}', 'Касир', null, '', null), (4, 4, '${K1}', '2026-11-20 10:00+02', 'out', 'supplier', 70, 'Хтось', '${A}', 'Касир', null, '', null),
 (5, 5, '${K1}', '2026-12-08 10:00+02', 'out', 'supplier', 9000, 'Постачальник', '${A}', 'Касир', null, '', 2), (6, 6, '${K1}', '2026-12-08 11:00+02', 'out', 'supplier', 40, 'Х', '${A}', 'Касир', now(), '', 7),
 (7, 7, '${K1}', '2026-12-08 12:00+02', 'in', 'buyer', 5000, 'Покупець', '${A}', 'Касир', null, '', null), (8, 8, '${K1}', '2026-12-09 10:00+02', 'out', 'accountable', 600, 'Водій', '${A}', 'Касир', null, '', null);
insert into public.cash_advance_lines(op_id, report_at, amount, item_id, note) values (8, '2026-12-10 10:00+02', 250, 9, 'доставка');
insert into public.bank_connections(id, name, provider, token_secret_name, owner_tax_id, account, company_id) values ('${u("b1")}', 'Рахунок', 'privatbank', 't1', '44444441', 'UA000000000000000000000000001', '${A}');
insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, amount_uah, source_aut_cntr_crf, source_aut_cntr_acc, source_aut_cntr_nam, source_num_doc, source_dat_od, source_osnd, doc_no, acc) values
 ('${u("71")}', '${u("b1")}', '44444441', 'UA000000000000000000000000001', 'UAH', 'R1', '1', 'D', 2000, 2000, '99999999', 'UA1', 'Банк-орендар', '11', '10.11.2026', 'Оренда складу', 1, 'both'),
 ('${u("72")}', '${u("b1")}', '44444441', 'UA000000000000000000000000001', 'UAH', 'R2', '1', 'D', 8888, 8888, '44444442', 'UA2', 'ТОВ Бета', '12', '11.11.2026', 'Переказ своїм', 2, 'both');
insert into public.bank_tx_items(tx_id, item_id) values ('${u("71")}', 5);
set session_replication_role = origin;`);
const calls = [], ctx = (k) => { const a = as(k, "select public.app_my_access()").data; return { areas: a?.areas || {}, today: "2026-12-28", db: { rpc: async (fn, x) => { calls.push([fn, x]); const key = Object.keys(x || {}); return as(k, `select to_json(public.${fn}(${key.map((y) => `${y} => ${lit(JSON.stringify(x[y]))}::jsonb`).join(",")}))`); } } }; };
const X = Object.fromEntries(Object.keys(P).map((k) => [k, ctx(k)])), tool = SITE_TOOLS.find((t) => t.tool.name === "cost_report"), D = { from: "2026-11-01", to: "2026-12-28" };
const run = async (k, i = D, c = X[k]) => { try { return await tool.run(c, i); } catch (e) { return { error: String(e.message) }; } };
T("предлагается только тем, у кого открыты отчёты", Object.keys(P).filter((k) => can(X[k], ...tool.areas)), ["a1", "b2", "f3"]);
T("закрытое названо модели", [/reports and debts/.test(closedNote(X.c1)), /reports and debts/.test(closedNote(X.b2))], [true, false]);
T("в обход: кассиру и отключённому отказывает база", [(await run("c1")).error, (await run("e1")).error].map((e) => /^no access/.test(e || "")), [true, true]);
let r = await run("a1");
T("владелец: итог без товаров, отменённых, прихода и переводов своим", [r.total_costs, r.docs, r.not_costs.sum, r.without_item], [4120, 6, 9000, { sum: 70, docs: 1 }]);
T("мало без статьи: предупреждения нет", r.warning === undefined); { const w = await run("a1", { from: "2026-11-15", to: "2026-11-30" }); T("почти всё без статьи: итог не выдаётся за затраты", [w.total_costs, /^100% of total_costs has no cost item/.test(w.warning)], [70, true]); }
T("группы и статьи", r.groups.map((g) => [g.group, g.sum, g.items.map((x) => [x.item, x.sum])]), [["Помещения", 3000, [["Аренда", 3000]]], ["Транспорт", 550, [["Топливо", 300], ["Транспорт и доставка", 250]]], ["Персонал и налоги", 500, [["Зарплата", 500]]]]);
T("по месяцам, сумма месяцев равна итогу", r.by_month, [{ month: "2026-11", sum: 2070 }, { month: "2026-12", sum: 2050 }]);
const raw = as("a1", `select public.report_costs('${JSON.stringify(D)}'::jsonb)`).data, page = raw.cells.filter((c) => c.item == null || raw.items.find((i) => i.id === c.item).in_costs).reduce((s, c) => s + Number(c.sum), 0);
T("то же, что «Всего затрат» на странице", r.total_costs, page);
r = await run("b2"); T("бухгалтер одной организации: чужих затрат нет", [r.total_costs, /Топливо|АЗС|Бета/.test(JSON.stringify(r))], [3820, false]);
r = await run("b2", { ...D, company: "Бета" }); T("чужая организация по имени: не найдена и не названа", [/^organization: not found/.test(r.error), /Альфа/.test(r.error), r.total_costs], [true, true, undefined]);
r = await run("a1", { ...D, company: "бета" }); T("отбор по организации", [r.organization, r.total_costs], ["ТОВ Бета", 300]);
r = await run("a1", { ...D, desk: "перша" }); T("отбор по кассе: без банка", [r.desk, r.total_costs], ["Каса Перша", 1820]);
T("имя подходит нескольким: спрашивает", /several match.*Альфа.*Бета/.test((await run("a1", { ...D, company: "тов" })).error));
r = await run("a1", { ...D, item: "аренда" }); T("статья: сумма, месяцы, документы новые сверху", [r.item, r.sum, r.docs, r.is_cost, r.by_month.map((m) => m.sum), r.documents.map((d) => [d.day, d.from, d.amount, d.purpose])], ["Аренда", 3000, 2, true, [2000, 1000], [["2026-12-05", "Касса", 1000, "ТЕКСТОРЕНДА"], ["2026-11-10", "Банк", 2000, "Оренда складу"]]]);
r = await run("a1", { ...D, item: "Аренда", biggest: true, limit: 1 }); T("самые крупные и сколько ещё", [r.documents.map((d) => d.amount), r.more], [[2000], 1]);
r = await run("a1", { ...D, item: "транспорт" }); T("группа с тем же началом, что у статьи: берётся группа", [r.group, r.sum, r.items.map((x) => x.item), r.documents.map((d) => d.from)], ["Транспорт", 550, ["Топливо", "Транспорт и доставка"], ["Подотчёт", "Касса"]]);
r = await run("a1", { ...D, item: "товары" }); T("товары: сказано, что это не затраты", [r.sum, r.is_cost], [9000, false]);
r = await run("a1", { ...D, without_item: true }); T("без статьи", [r.item, r.sum, r.documents.length], ["Без статьи", 70, 1]);
T("неизвестная статья: список, а не ноль", /^cost item or group: not found.*Аренда/.test((await run("a1", { ...D, item: "реклама" })).error));
calls.length = 0; r = await run("a1", { ...D, item: "аренда", limit: 0 }); T("только итоги: второго запроса нет", [r.documents, calls.length], [[], 1]);
r = await run("f3", { ...D, item: "аренда" }); T("без права на тексты: назначение скрыто, чужой кассы нет", [/ТЕКСТОРЕНДА|Оренда складу/.test(JSON.stringify(r)), (await run("f3")).groups.some((g) => g.items.some((x) => x.item === "Топливо"))], [false, false]);
r = await run("a1", { from: "2026-10-01", to: "2026-10-31" }); T("пустой период: ноль без выдумок", [r.total_costs, r.groups, r.without_item, r.by_month], [0, [], undefined, undefined].map((x) => x ?? null).map((x, i) => [0, [], undefined, undefined][i]));
T("длинный период: отказ со словами, что делать", /at most 366 days/.test((await run("a1", { from: "2025-01-01", to: "2026-12-28" })).error));
T("подстановка остаётся текстом", /not found/.test((await run("a1", { ...D, item: "'; drop table x; --" })).error));
r = await run("a1", D, { ...X.a1, db: { rpc: async () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }) } }); T("отчёт не успел: просит период короче", /shorter period/.test(r.error));
console.log(`\nИтого: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
