// Проверка инструментов помощника (site_tools.ts) на копии базы: настоящие функции базы, выдуманные данные.
// PGHOST PGPORT PGDATABASE=ai node --experimental-strip-types run.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const { SITE_TOOLS, SITE_PROMPT, can, closedNote, dbFail } = await import("../../functions/ai/site_tools.ts");
const lit = (s) => "'" + String(s).replace(/'/g, "''") + "'";
function sql(user, q) { // как PostgREST: роль authenticated, вход человека, только чтение кроме временных таблиц
  const s = `begin; set local role authenticated; select set_config('request.jwt.claim.sub', ${lit(user || "")}, true) \\g /dev/null\n${q};\nrollback;`;
  try { return { data: JSON.parse(execFileSync("psql", ["-U", "postgres", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"], { input: s, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1e8 }).trim() || "null"), error: null }; }
  catch (e) { const m = String(e.stderr || e).match(/ERROR:\s+(\w+): (.*)/); return { data: null, error: { code: m?.[1], message: m?.[2] || String(e.stderr || e).slice(0, 200) } }; }
}
const calls = [];
const db = (u) => ({
  rpc: async (fn, a) => { calls.push([fn, a]); const k = Object.keys(a || {}); return sql(u, `select to_json(public.${fn}(${k.map((x) => `${x} => ${lit(JSON.stringify(a[x]))}::jsonb`).join(",")}))`); },
  from: (t) => { let w = "true", l = "", one = false, sel = "*"; const o = {
    select: (s) => (sel = s, o), order: () => o, limit: (n) => (l = ` limit ${+n}`, o), eq: (k, v) => (w = `${k} = ${lit(v)}`, o), maybeSingle: () => (one = true, o),
    or: (s) => (w = s.split(",").map((x) => { const m = x.match(/^(\w+)\.ilike\.(.*)$/); return `${m[1]} ilike ${lit(m[2].replace(/\*/g, "%"))}`; }).join(" or "), o),
    then: (f, g) => { const r = sql(u, `select coalesce(json_agg(x),'[]') from (select ${sel} from public.${t} where ${w} order by last_op desc nulls last${l}) x`); if (one && r.data) r.data = r.data[0] || null; return Promise.resolve(r).then(f, g); } }; return o; },
});
const U = Object.fromEntries(["owner", "cashier", "store", "milk", "driver", "off", "acc"].map((n, i) => [n, `00000000-0000-0000-0000-0000000000a${i + 1}`]));
const ctx = (u) => { const a = sql(U[u], "select public.app_my_access()").data; return { db: db(U[u]), areas: a?.areas || {}, today: "2026-12-24", active: !!a }; };
const T = Object.fromEntries(SITE_TOOLS.map((t) => [t.tool.name, t]));
const run = async (c, n, i = {}) => { try { return await T[n].run(c, i); } catch (e) { return { error: String(e.message) }; } };
let ok = 0, bad = 0; const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const t = (name, cond, got) => { cond ? ok++ : bad++; console.log((cond ? "ok   " : "FAIL ") + name + (cond ? "" : "  → " + JSON.stringify(got)?.slice(0, 700))); };
const D = { from: "2026-12-01", to: "2026-12-24" }, offered = (c) => SITE_TOOLS.filter((x) => can(c, ...x.areas)).map((x) => x.tool.name);
const C = Object.fromEntries(Object.keys(U).map((u) => [u, ctx(u)]));

// 1. Что предлагается каждому
t("владельцу — все инструменты", eq(offered(C.owner), SITE_TOOLS.map((x) => x.tool.name)), offered(C.owner));
t("кассиру — только касса и сдача выручки", eq(offered(C.cashier), ["cash_operations", "cash_expected", "cash_handovers"]), offered(C.cashier));
t("кладовщику — только документы склада", eq(offered(C.store), ["goods_docs", "goods_doc"]), offered(C.store));
t("молоку — только журнал молока", eq(offered(C.milk), ["milk_intake"]), offered(C.milk));
t("водителю — ничего (суммы не узнает)", eq(offered(C.driver), []), offered(C.driver));
t("отключённому доступа нет", !C.off.active && eq(offered(C.off), []), C.off.areas);
t("закрытое названо модели", /cash desk journal/.test(closedNote(C.driver)) && /milk register/.test(closedNote(C.driver)) && closedNote(C.owner) === "", closedNote(C.driver));

// 2. Обход: инструмент вызван, хотя не предложен — отказывает сама база
const ARG = { goods_docs: { kind: "sale", ...D }, goods_doc: { kind: "receipt", no: "П-1" }, goods: { q: "Сир" }, counterparty_card: { q: "Ромашка" } };
for (const u of ["cashier", "store", "milk", "driver", "off"]) for (const x of SITE_TOOLS) if (!can(C[u], ...x.areas)) {
  const forced = { ...C[u], areas: C.owner.areas }; const r = await run(forced, x.tool.name, ARG[x.tool.name] || D);
  t(`${u}: ${x.tool.name} в обход — пусто или отказ`, /^no (access|such counterparty$)/.test(r.error || "") || r.found === 0, r);
}
{ const r = await run({ ...C.store, areas: C.owner.areas }, "goods_docs", { kind: "sale", ...D }); t("кладовщик: продажи закрыты базой", /no access/.test(r.error), r); }
t("кладовщик: вид документа без права", /no access/.test((await run(C.store, "goods_docs", { kind: "sale" })).error));

// 3. Касса
let r = await run(C.owner, "cash_operations", D);
t("касса, владелец: итоги", r.totals.income === 827 && r.totals.expense === 20 && r.totals.entries === 3 && r.entries.length === 3, r);
t("касса: остаток на конец по кассе", r.desks.find((d) => d.desk === "Каса Північ").closing === 1030, r.desks);
r = await run(C.cashier, "cash_operations", D);
t("касса, кассир: чужой кассы нет", r.totals.income === 50 && r.desks.length === 1 && !/ЧУЖАКАСА|777|Південь/.test(JSON.stringify(r)), r);
t("касса, кассир: назначение скрыто без права", !/ВИРУЧКА1/.test(JSON.stringify(r)), r);
t("касса, кассир: чужая касса по имени", /not found or not open/.test((await run(C.cashier, "cash_operations", { ...D, desk: "Південь" })).error));
r = await run(C.owner, "cash_operations", { ...D, desk: "північ", direction: "out", limit: 0 }); t("касса: отбор и только итоги", r.totals.expense === 20 && r.entries.length === 0 && r.more === 1, r);
r = await run(C.acc, "cash_operations", D); t("касса, бухгалтер: операции чужой организации нет", r.totals.expense === 0 && !/Ромашка/.test(JSON.stringify(r.entries)), r);
r = await run(C.cashier, "cash_handovers", { ...D, status: "pending" }); t("сдача выручки: ждёт кассу, чужой точки нет", r.n === 1 && r.sum === 60, r);
r = await run(C.owner, "cash_handovers", D); t("сдача выручки, владелец", r.n === 3 && r.by_point[0].point === "Точка Б", r);

r = await run(C.cashier, "cash_expected", { day: "2026-12-24" }); t("ожидаемые поступления, кассир: только своя касса, помечено как оценка", r.estimate === true && r.desks.length === 1 && !/ЧУЖАКАСА|777|Південь/.test(JSON.stringify(r)), r);
t("ожидаемые поступления: чужая касса по имени, слишком далёкий день", /not found or not open/.test((await run(C.cashier, "cash_expected", { desk: "Південь" })).error) && /7 days/.test((await run(C.owner, "cash_expected", { day: "2027-02-01" })).error));
// Отказ и сбой — разные ответы (замечание № 5)
t("закрыто человеку: «нет доступа»", /^no access/.test(dbFail({ code: "42501", message: "not_allowed" })) && /purpose/.test(dbFail({ code: "42501", message: "not_allowed", details: "purpose" })));
{ const x = dbFail({ code: "42501", message: "permission denied for table cash_ops", hint: "GRANT SELECT ON public.cash_ops TO authenticated" }); t("сбой сайта: не «нет доступа», не «нет данных», без совета открыть таблицу", /^technical failure/.test(x) && !/^no access|GRANT|cash_ops/.test(x), x); }
t("слишком долгий запрос назван своим именем, прочие ошибки — своим текстом", /too slow/.test(dbFail({ code: "57014", message: "canceling statement due to statement timeout" })) && dbFail({ message: "bad x amount", hint: "x for cash: desk" }) === "bad x amount (x for cash: desk)");

// 4. Складские документы
r = await run(C.owner, "goods_docs", { kind: "receipt", ...D }); t("поступления: число и сумма", r.documents === 3 && r.sum === 5655 && r.rows[0].no === "П-3", r);
r = await run(C.owner, "goods_docs", { kind: "receipt", from: "2026-11-01", to: "2026-12-24", group_by: "warehouse" }); t("поступления по складам за два месяца", r.documents === 4 && eq(r.groups[0], { key: "Склад Дальній", n: 1, sum: 3333 }) && r.groups[1].sum === 2722, r);
r = await run(C.store, "goods_docs", { kind: "receipt", from: "2026-11-01", to: "2026-12-24" }); t("кладовщик: только свой склад и организация", r.documents === 2 && r.sum === 500 && !/2222|3333|Друга|Дальній/.test(JSON.stringify(r)), r);
t("кладовщик: комментарий и IBAN скрыты", !/КОМЕНТАР|0003/.test(JSON.stringify(r)), r);
r = await run(C.store, "goods_docs", { kind: "receipt", ...D, organization: "Друга" }); t("кладовщик: чужая организация не названа", /no such organization/.test(r.error), r);
r = await run(C.owner, "goods_docs", { kind: "sale", ...D, group_by: "day" }); t("продажи по дням частями", r.documents === 52 && r.sum === 1150 && eq(r.groups.map((g) => [g.key, g.n]), [["2026-12-01", 1], ["2026-12-05", 25], ["2026-12-06", 25], ["2026-12-10", 1]]), r);
r = await run(C.owner, "goods_docs", { kind: "sale", ...D }); t("продажи: граница суток по Киеву", r.documents === 52 && r.rows.length === 10, r);
r = await run(C.owner, "goods_docs", { kind: "receipt", ...D, unpaid: true, q: "Ромашка" }); t("неоплаченные поступления", r.documents === 2 && r.unpaid === 2262, r);
t("слишком длинный период", /too long/.test((await run(C.owner, "goods_docs", { kind: "sale", from: "2026-01-01", to: "2026-12-24" })).error));
r = await run(C.owner, "goods_doc", { kind: "receipt", no: "П-1", date: "2026-12-10" }); t("накладная со строками", r.sum === 100 && r.goods[0].name === "Сир Тестовий" && r.goods[0].qty === 2 && r.unpaid === 40, r);
r = await run(C.store, "goods_doc", { kind: "receipt", no: "П-2" }); t("кладовщик: накладная чужой организации", !!r.error && !/2222/.test(JSON.stringify(r)), r);
r = await run(C.store, "goods_doc", { kind: "receipt", no: "П-3" }); t("кладовщик: накладная чужого склада без сумм", !!r.error && !/3333/.test(JSON.stringify(r)), r);
r = await run(C.owner, "goods", { q: "сир" }); t("товары: поиск", r.found === 2 && !/stock/.test(JSON.stringify(r)), r);
r = await run(C.owner, "goods", { q: "сири" }); t("товары: по названию группы", r.found === 3, r);
r = await run(C.acc, "goods", { q: "Т-1" }); t("товар: карточка с ценами", r.found === 1 && r.price === 120 && eq(r.prices[0].type, "Опт"), r);

// 5. Молоко
r = await run(C.milk, "milk_intake", { from: "2026-12-01", to: "2026-12-24" }); t("молоко: 120 строк из трёх страниц", r.total.kg === 12000 && r.total.receipts === 120 && r.total.fat === 3.5 && r.rows.length === 2, r);
t("молоко: сказано, по какой день данные", r.last_day === "2026-12-20" && /2026-12-20/.test(r.warning), r);
r = await run(C.milk, "milk_intake", { from: "2026-12-22", to: "2026-12-24" }); t("молоко: пустой день — не ноль", typeof r.total === "string" && !!r.warning, r);
r = await run(C.milk, "milk_intake", { ...D, supplier: "схід", group_by: "day" }); t("молоко: один маршрут по дням", r.total.kg === 6000 && r.rows[0].day > r.rows[1].day, r);
r = await run(C.acc, "milk_report", {}); t("молоко по месяцам", r.months.length === 1 && r.months[0].in_kg === 12000 && r.table_up_to === "2026-12-20", r);
r = await run(C.acc, "milk_report", { show: "suppliers" }); t("молоко: поставщики за год", r.suppliers.length === 2 && r.total_kg === 12000, r);
r = await run(C.acc, "milk_check", {}); t("сверка молока: открытое расхождение и состояние", r.open === 1 && r.rows[0].kg_1c === 100 && !!r.state, r);

// 6. Контрагенты
r = await run(C.owner, "counterparty_card", { q: "Ромашка" }); t("контрагент: долг по договорам", r.debt.total === -2322 && r.debt.meaning === "we owe them" && r.contracts.length === 2, r);
r = await run(C.acc, "counterparty_card", { q: "К-0001" }); t("контрагент, бухгалтер: только своя организация", r.debt.total === -100 && !/таємний|2222|ТАЄМНО/.test(JSON.stringify(r)), r);
t("контрагент: банк не показан без права", !r.bank, r);
r = await run(C.owner, "counterparty_card", { q: "Покупець" }); t("контрагент: несколько — список", r.several?.length === 2, r);
t("контрагент: не найден", /no such/.test((await run(C.owner, "counterparty_card", { q: "Невідомий" })).error));

// 7. Только чтение
t("вызываются только функции чтения", calls.every(([f]) => ["cash_desks_list", "cash_expect", "cash_journal", "handover_list", "receipt_filters", "receipt_journal", "receipt_doc", "sales_catalog", "goods_card", "milk_register", "milk_report", "milk_check", "cp_settle"].includes(f))
  && calls.every(([f, a]) => !["milk_register", "milk_check"].includes(f) || ["page", "list"].includes(a.p.action)), [...new Set(calls.map((x) => x[0]))]);
r = await run(C.owner, "goods_docs", { kind: "receipt", ...D, q: "'; drop table x; --" }); t("кавычки в запросе безопасны", r.documents === 0, r);
// 8. Чат сотрудников: новых инструментов нет
const src = readFileSync(new URL("../../functions/ai/index.ts", import.meta.url), "utf8"), read = src.match(/const READ = \[(.*?)\]/s)[1];
t("в чате сотрудников новых инструментов нет", SITE_TOOLS.every((x) => !read.includes(`"${x.tool.name}"`)) && /TOOLS\.push\(\{ section: \[\]/.test(src));
console.log(`\n${ok} ok, ${bad} FAIL; описания инструментов ${JSON.stringify(SITE_TOOLS.map((x) => x.tool)).length} знаков, подсказка ${SITE_PROMPT.length}`);
process.exit(bad ? 1 : 0);
