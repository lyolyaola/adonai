// Новые подсказки Donai не расширяют доступ: всё, что инструмент показал человеку, есть в ответе базы этому же человеку. Вход человека, роль authenticated. Данные seed.sql.
import { execFileSync } from "node:child_process";
const { SITE_TOOLS, can } = await import("../../functions/ai/site_tools.ts"), { REPORT_TOOLS } = await import("../../functions/ai/reports.ts"), { siteNews } = await import("../../functions/ai/site_map.ts");
const lit = (s) => "'" + String(s).replace(/'/g, "''") + "'", calls = [];
const sql = (u, q) => { const s = `begin; set local role authenticated; select set_config('request.jwt.claims', ${lit(JSON.stringify({ sub: u, role: "authenticated" }))}, true) \\g /dev/null\nselect set_config('request.jwt.claim.sub', ${lit(u)}, true) \\g /dev/null\n${q};\nrollback;`;
  try { return { data: JSON.parse(execFileSync("psql", ["-XAtq", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: s, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 1e8 }).trim() || "null"), error: null }; } catch (e) { return { data: null, error: { code: /not_allowed|permission/.test(String(e.stderr)) ? "42501" : undefined, message: String(e.stderr || e).slice(0, 200) } }; } };
const db = (u) => ({ rpc: async (f, a) => { calls.push(f); return sql(u, `select to_json(public.${f}(${Object.keys(a || {}).map((k) => `${k} => ${lit(JSON.stringify(a[k]))}::jsonb`).join(",")}))`); } });
const id = (x) => "00000000-0000-0000-0000-0000000000" + x, ctx = (x) => ({ u: id(x), db: db(id(x)), areas: sql(id(x), "select public.app_my_access()").data?.areas || {}, today: "2026-12-24" });
let n = 0, bad = 0; const T = (name, ok, got) => { n++; if (!ok) bad++; console.log(ok ? `PASS | ${name}` : `FAIL | ${name} | ${JSON.stringify(got)?.slice(0, 600)}`); };
const ALL = [...SITE_TOOLS, ...REPORT_TOOLS], tool = (t) => ALL.find((y) => y.tool.name === t), run = async (c, t, i) => { try { return await tool(t).run(c, i); } catch (e) { return { error: e.message }; } };
const P = { from: "2026-11-01", to: "2026-11-30" }, A = ctx("a1"), C = ctx("c1"), D = ctx("c2"), Z = ctx("c3"), F = ctx("f1"), V = ctx("f3");
const Q = [{}, { sort: "amount" }, { sort: "amount", direction: "out", limit: 40 }, { sort: "amount", counterparty: "Точка" }, { direction: "in" }, { q: "ТАЄМНЕ" }, { limit: 0 }, { min_amount: 1000 }, { sort: "amount", min_amount: 400000 }];
const SECRET = /ТАЄМНЕ|ЧУЖА|888000|777000/;

// 1. Кассир первой кассы: ни чужой кассы, ни чужой организации, ни скрытого назначения
for (const i of Q) {
  const r = await run(C, "cash_operations", { ...P, ...i }), name = JSON.stringify(i);
  T(`кассир 1 ${name}: чужого и скрытого нет`, !r.error && !SECRET.test(JSON.stringify(r).replace(/"counted":"[^"]*"/, "")), r);
  T(`кассир 1 ${name}: касса только своя`, (r.desks || []).every((d) => d.desk === "Каса Тест-1") && [...(r.entries || []), ...(r.moves_list || [])].every((d) => d.desk === "Каса Тест-1"), r);
}
// 2. Каждая показанная запись и каждое перемещение есть в журнале, который база отдаёт этому же человеку
for (const [who, c] of [["владелец", A], ["кассир 1", C], ["кассир 2", D]]) {
  const raw = []; for (const x of [{}, { amin: 700 }, { kind: "internal" }]) raw.push(...(sql(c.u, `select to_json(public.cash_journal(${lit(JSON.stringify({ ...P, ...x }))}::jsonb))`).data?.rows || []));
  const has = new Set(raw.map((x) => `${x.desk_name}|${x.direction}|${Number(x.amount)}`)), text = new Set(raw.flatMap((x) => [x.purpose, x.peer_desk]).filter(Boolean));
  for (const i of Q) { const r = await run(c, "cash_operations", { ...P, ...i });
    T(`${who} ${JSON.stringify(i)}: лишних строк нет`, (r.entries || []).every((x) => has.has(`${x.desk}|${x.type === "ПКО" ? "in" : "out"}|${x.amount}`)) && (r.moves_list || []).every((x) => has.has(`${x.desk}|${x.type}|${x.amount}`) && (x.what === "not written" || text.has(x.what))), r); }
}
// 3. Новое работает в пределах своего
let r = await run(C, "cash_operations", { ...P, sort: "amount" }); T("кассир 1: самая крупная своя выдача, хотя она старше 500 записей", r.entries?.[0]?.amount === 99000 && r.order === "largest first", r);
r = await run(A, "cash_operations", { ...P, sort: "amount" }); T("владелец: самая крупная по всем кассам", r.entries?.[0]?.amount === 888000, r);
r = await run(C, "cash_operations", { ...P, limit: 0 }); T("кассир 1: своё перемещение видно отдельно от расхода", r.moves_list?.length === 1 && r.moves_list[0].amount === 5000 && r.totals.moves_out === 5000, r);
r = await run(C, "cash_operations", { ...P, direction: "out" }); T("отбор расхода: прихода «0» не говорит", !("income" in r.totals) && /not zero/.test(r.counted), r);
T("кассир 1: чужая касса по имени закрыта", /not found or not open/.test((await run(C, "cash_operations", { ...P, desk: "Тест-2", sort: "amount" })).error || ""));
// 4. Кому касса, склад и рейсы закрыты
for (const [who, c] of [["без прав", Z], ["диспетчер", F], ["водитель", V]]) {
  T(`${who}: касса не предлагается`, !can(c, ...tool("cash_operations").areas), c.areas);
  r = await run({ ...c, areas: A.areas }, "cash_operations", { ...P, sort: "amount" }); T(`${who}: касса в обход, база отказывает`, !!r.error && !/Каса/.test(JSON.stringify(r)), r);
}
for (const [who, c] of [["кассир 1", C], ["без прав", Z]]) for (const [t, i] of [["goods_docs", { kind: "sale", sort: "amount" }], ["trips", {}]]) {
  T(`${who}: ${t} не предлагается`, !can(c, ...tool(t).areas)); r = await run({ ...c, areas: A.areas }, t, { from: "2026-12-01", to: "2026-12-24", ...i }); T(`${who}: ${t} в обход, данных нет`, !!r.error || r.documents === 0 || r.state === "empty" || !r.trips && !r.rows?.length, r);
}
// 5. Вызываются только прежние функции чтения; журнал выпусков даёт только то, что в нём записано
T("новых функций базы нет", calls.every((f) => ["cash_desks_list", "cash_journal", "receipt_filters", "receipt_journal", "fleet_shifts_list", "fleet_vehicle_costs"].includes(f)), [...new Set(calls)]);
const rel = [{ v: 2, at: "2026-12-28T10:00:00Z", added: ["Приход можно внести прошлым числом"], changed: [], removed: [], how: "" }, { v: 1, at: "2026-12-01T10:00:00Z", added: ["Чат"], changed: [], removed: [], how: "" }];
r = siteNews({ rel, site: 2, nav: { release: 2 } }, { q: "задним числом" }); T("журнал выпусков: находит по части слов, своего не добавляет", r.only_part_of_the_words?.length === 1 && r.only_part_of_the_words[0].v === 2 && r.only_part_of_the_words[0].says[0] === rel[0].added[0], r);
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
