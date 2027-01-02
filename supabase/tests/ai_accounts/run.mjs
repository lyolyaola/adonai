// Donai, инструмент accounts: по А-Банку прошлый остаток не называется точным (проверка Дота 01.01.2027), по Привату всё как раньше.
// Вся функция ai целиком, модель, база и сеть подменены, данные выдуманные: node --experimental-strip-types run.mjs
import { registerHooks } from "node:module";
globalThis.S = { reqs: [], sel: [], rpc: [], per: [], err: null, input: {} };
const PRIV = { account: "UA-PRIVAT", account_name: "Основний", company: "ФОП Приклад", company_code: "1", currency: "UAH", balance: 500, balance_date: "2027-01-02", history_from: null }, AB = { account: "UA-ABANK", account_name: "Картковий", company: "ТОВ Приклад", company_code: "2", currency: "UAH", balance: 900, balance_date: "2027-01-02", history_from: "2026-12-25" };
S.meta = [PRIV, AB];
const SDK = `export default class A { constructor(){ const mk=async(r)=>{ S.reqs.push(structuredClone(r)); const l=r.messages.at(-1); return Array.isArray(l.content)&&l.content[0]?.type==="tool_result"?{stop_reason:"end_turn",content:[{type:"text",text:"готово"}]}:{stop_reason:"tool_use",content:[{type:"tool_use",id:"t1",name:"accounts",input:S.input}]}; }; this.messages={create:mk,stream:(r)=>({on(){},finalMessage:()=>mk(r)})}; } }
for (const k of ["AuthenticationError","PermissionDeniedError","RateLimitError","BadRequestError","APIError"]) A[k]=class extends Error{};`;
// подмена отдаёт только запрошенные столбцы, как настоящая база
const SB = `export const createClient=()=>({ auth:{getUser:async()=>({data:{user:{id:"u"}}})}, from:(t)=>({select:(s)=>{ S.sel.push([t,s]); const k=String(s).split(","); return Object.assign(Promise.resolve(t==="site_balances"?(S.err?{data:null,error:S.err}:{data:S.meta.map((m)=>Object.fromEntries(k.map((x)=>[x,m[x]]))),error:null}):{data:[],error:null}),{order:()=>Promise.resolve({data:[],error:null})}); }}),
  rpc:async(f,a)=>{ S.rpc.push([f,a]); return {error:null,data:f==="app_my_access"?{sections:["bank"],areas:{}}:f==="site_account_period"?S.per:null}; } });`;
const m = (s) => "data:text/javascript," + encodeURIComponent(s);
registerHooks({ resolve: (s, c, n) => s.startsWith("npm:@anthropic") ? { url: m(SDK), shortCircuit: true } : s.startsWith("npm:@supabase") ? { url: m(SB), shortCircuit: true } : n(s, c) });
let H; globalThis.Deno = { env: { get: () => "x" }, serve: (h) => (H = h) }; await import("../../functions/ai/index.ts");
const ask = async (input, per) => { Object.assign(S, { reqs: [], rpc: [], input, per }); await (await H(new Request("http://x/", { method: "POST", headers: { authorization: "Bearer j" }, body: JSON.stringify({ messages: [{ role: "user", text: "Остаток на счетах" }], lang: "ru" }) }))).text(); const c = S.reqs.at(-1).messages.at(-1).content[0].content; try { const j = JSON.parse(c), r = Array.isArray(j) ? j : j.rows || j.result || j.data; return Object.fromEntries(r.map((x) => [x.account, x])); } catch { return c; } };
let n = 0, bad = 0; const T = (name, got, want) => { n++; const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(ok ? `PASS | ${name}` : `FAIL | ${name} | ожидали ${JSON.stringify(want)} | получили ${JSON.stringify(got)?.slice(0, 400)}`); };
const p = (account, opening, closing) => ({ account, opening, income: 30, expense: 10, closing, ops: 4 }), five = (r) => r && [r.opening, r.income, r.expense, r.closing, r.ops];

let r = await ask({ from: "2026-12-26", to: "2027-01-01" }, [p("UA-PRIVAT", 480, 500), p("UA-ABANK", 880, 900)]);
T("Приват: остатки на начало и конец как раньше, без пометки", [five(r["UA-PRIVAT"]), "partial_history" in r["UA-PRIVAT"]], [[480, 30, 10, 500, 4], false]);
T("А-Банк: остатков за прошлые дни нет, приход и расход есть", five(r["UA-ABANK"]), [null, 30, 10, null, 4]);
T("А-Банк: сказано, с какого дня операции и что прошлый остаток неизвестен", [/2026-12-25/.test(r["UA-ABANK"].partial_history), /unknown/.test(r["UA-ABANK"].partial_history)], [true, true]);
T("нынешний остаток назван у обоих", [r["UA-PRIVAT"].balance_now, r["UA-ABANK"].balance_now, r["UA-ABANK"].balance_date], [500, 900, "2027-01-02"]);
T("даты дошли до базы", S.rpc.find((x) => x[0] === "site_account_period")[1], { p_from: "2026-12-26", p_to: "2027-01-01" });
T("модели велено не выдавать неполное за полное", /partial_history.*not confirmed.*never add them up as complete/.test(S.reqs[0].tools.find((t) => t.name === "accounts").description), true);
r = await ask({}, [p("UA-PRIVAT", null, 500), p("UA-ABANK", null, 900)]); T("без дат: нынешний остаток есть, у А-Банка «остатка на конец» нет", [r["UA-ABANK"].balance_now, r["UA-ABANK"].closing, r["UA-PRIVAT"].closing], [900, null, 500]);
r = await ask({ from: "2026-12-26" }, [p("UA-PRIVAT", 480, 500)]); T("по А-Банку база ничего не дала: строка есть, придуманных чисел нет", [r["UA-ABANK"].balance_now, "income" in r["UA-ABANK"], "partial_history" in r["UA-ABANK"]], [900, false, false]);
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
