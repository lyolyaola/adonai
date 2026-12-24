// Вся функция ai целиком, с подменой модели: какие инструменты уходят модели у каждого человека и в чате сотрудников, доходит ли ответ инструмента.
import { registerHooks } from "node:module";
globalThis.S = { areas: {}, sections: [], reqs: [], use: null, scope: null, rpc: [] };
const SDK = `class E extends Error{}; class A { constructor(){ const mk=async(r)=>{ S.reqs.push(structuredClone(r)); const last=r.messages.at(-1); const done=Array.isArray(last.content)&&last.content[0]?.type==="tool_result";
  return done||!S.use?{stop_reason:"end_turn",content:[{type:"text",text:"готово"}]}:{stop_reason:"tool_use",content:[{type:"tool_use",id:"t1",name:S.use[0],input:S.use[1]}]}; };
  this.messages={create:mk,stream:(r)=>({on(){},finalMessage:()=>mk(r)})}; } } for (const k of ["AuthenticationError","PermissionDeniedError","RateLimitError","BadRequestError","APIError"]) A[k]=class extends E{}; export default A;`;
const SB = `export const createClient=()=>({ auth:{getUser:async()=>({data:{user:{id:"u"}}})}, from:()=>{const o={select:()=>o,order:()=>Promise.resolve({data:[],error:null})};return o;},
  rpc:async(f,a)=>{S.rpc.push(f); return {error:null,data:f==="app_my_access"?{sections:S.sections,areas:S.areas}:f==="chat_ai_scope"?S.scope:f==="chat_thread"?{msgs:[{id:1,author_id:"u",author_name:"Я",kind:"text",text:"ИИ, сколько в кассе?",created_at:new Date().toISOString()}]}:f==="chat_ai_msg"?{id:2}:f==="cash_journal"?{totals:{income:5,expense:0,count:1},by_desk:[],rows:[]}:null};} });`;
const m = (s) => "data:text/javascript," + encodeURIComponent(s);
registerHooks({ resolve: (s, c, n) => s.startsWith("npm:@anthropic") ? { url: m(SDK), shortCircuit: true } : s.startsWith("npm:@supabase") ? { url: m(SB), shortCircuit: true } : n(s, c) });
let H; globalThis.Deno = { env: { get: () => "x" }, serve: (h) => (H = h) };
await import("../../functions/ai/index.ts");
const ask = async (o, body) => { Object.assign(S, { reqs: [], rpc: [], use: null }, o); const r = await H(new Request("http://x/", { method: "POST", headers: { authorization: "Bearer j" }, body: JSON.stringify(body) })); return { j: await r.json(), names: (S.reqs[0]?.tools || []).map((t) => t.name), sys: S.reqs[0]?.system?.map((x) => x.text).join("\n") || "", last: S.reqs.at(-1)?.messages.at(-1) }; };
let bad = 0; const t = (n, c, g) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " → " + JSON.stringify(g)?.slice(0, 500))); };
const q = { messages: [{ role: "user", text: "Сколько в кассе?" }], lang: "ru" }, NEW = /cash_operations|cash_handovers|goods|milk|counterparty_card/;
let r = await ask({ sections: ["cash"], areas: { "cash.journal": "v" }, use: ["cash_operations", { from: "2026-12-01", to: "2026-12-10" }] }, q);
t("кассир: касса есть, склада и молока нет", r.names.includes("cash_operations") && !r.names.some((n) => /goods|milk|counterparty_card|debts|operations_totals/.test(n)), r.names);
t("кассир: ответ инструмента дошёл до модели", r.j.text === "готово" && /"income":5/.test(r.last.content[0].content), r.last);
t("кассир: закрытое названо", /Closed to this person: bank, warehouse documents/.test(r.sys), r.sys.slice(-400));
r = await ask({ sections: ["cash"], areas: { "cash.journal": "v" }, use: ["milk_intake", {}] }, q); t("закрытый инструмент модель вызвать не может", r.last.content[0].is_error === true && !S.rpc.includes("milk_register"), r.last);
r = await ask({ sections: ["fleet"], areas: { fleet: "v" } }, q); t("водитель: никаких данных", !r.names.some((n) => NEW.test(n) || /cash|query|debts/.test(n)), r.names);
const all = ["cash.journal", "doc.receipt", "milk.docs", "milk.report", "milk.check", "ref.cps", "sales.orders", "bank.journal", "acc.reports"], A = Object.fromEntries(all.map((x) => [x, "v"])), SEC = ["bank", "cash", "reports", "requests", "payments"];
r = await ask({ sections: SEC, areas: A }, q); t("владелец: старые и новые инструменты без повторов", new Set(r.names).size === r.names.length && ["query_data", "debts", "cash_desks", "cash_operations", "goods_docs", "goods", "milk_intake", "counterparty_card", "add_chart"].every((n) => r.names.includes(n)), r.names);
t("правила об остатках и датах есть", /does not have yet/.test(r.sys) && !/Closed to this person/.test(r.sys));
r = await ask({ sections: SEC, areas: A, scope: { ok: true, kind: "all", readers: 4, all_sections: true, sections: [] } }, { mode: "chat", room: 1, lang: "ru" }); t("чат сотрудников: новых инструментов нет, старые прежние", r.names.length === 9 && !r.names.some((n) => NEW.test(n) && n !== "cash_desks"), r.names);
console.log(bad ? `${bad} FAIL` : "все ok"); process.exit(bad ? 1 : 0);
