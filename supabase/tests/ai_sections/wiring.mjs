// Вся функция ai целиком, с подменой модели: какие инструменты уходят модели у каждого человека и в чате сотрудников, доходит ли ответ инструмента.
import { registerHooks } from "node:module";
globalThis.S = { areas: {}, sections: [], reqs: [], use: null, scope: null, rpc: [], mem: null, memo: [] };
const SDK = `class E extends Error{}; class A { constructor(){ const mk=async(r)=>{ S.reqs.push(structuredClone(r)); const last=r.messages.at(-1); const done=Array.isArray(last.content)&&last.content[0]?.type==="tool_result";
  return done||!S.use?{stop_reason:"end_turn",content:[{type:"text",text:"готово"}]}:{stop_reason:"tool_use",content:[{type:"tool_use",id:"t1",name:S.use[0],input:S.use[1]}]}; };
  this.messages={create:mk,stream:(r)=>({on(){},finalMessage:()=>mk(r)})}; } } for (const k of ["AuthenticationError","PermissionDeniedError","RateLimitError","BadRequestError","APIError"]) A[k]=class extends E{}; export default A;`;
const SB = `export const createClient=()=>({ auth:{getUser:async()=>({data:{user:{id:"u"}}})}, from:()=>{const o={select:()=>o,order:()=>Promise.resolve({data:[],error:null})};return o;},
  rpc:async(f,a)=>{S.rpc.push(f); if(f==="donai_mem"){S.memo.push(a.p); return S.mem?{error:null,data:S.mem(a.p)}:{error:{message:"no function"},data:null};} return {error:null,data:f==="app_my_access"?{sections:S.sections,areas:S.areas}:f==="chat_ai_scope"?S.scope:f==="chat_thread"?{msgs:[{id:1,author_id:"u",author_name:"Я",kind:"text",text:"ИИ, сколько в кассе?",created_at:new Date().toISOString()}]}:f==="chat_ai_msg"?{id:2}:f==="cash_journal"?{totals:{income:5,expense:0,count:1},by_desk:[],rows:[]}:null};} });`;
const m = (s) => "data:text/javascript," + encodeURIComponent(s);
registerHooks({ resolve: (s, c, n) => s.startsWith("npm:@anthropic") ? { url: m(SDK), shortCircuit: true } : s.startsWith("npm:@supabase") ? { url: m(SB), shortCircuit: true } : n(s, c) });
let H; globalThis.Deno = { env: { get: () => "x" }, serve: (h) => (H = h) };
await import("../../functions/ai/index.ts");
const ask = async (o, body) => { Object.assign(S, { reqs: [], rpc: [], use: null, mem: null, memo: [] }, o); const r = await H(new Request("http://x/", { method: "POST", headers: { authorization: "Bearer j" }, body: JSON.stringify(body) })); return { j: await r.json(), names: (S.reqs[0]?.tools || []).map((t) => t.name), sys: S.reqs[0]?.system?.map((x) => x.text).join("\n") || "", last: S.reqs.at(-1)?.messages.at(-1) }; };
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
r = await ask({ sections: SEC, areas: A, scope: { ok: true, kind: "all", readers: 4, all_sections: true, sections: [] } }, { mode: "chat", room: 1, lang: "ru" }); t("чат сотрудников: новых инструментов нет, кассы нет", r.names.length === 8 && !r.names.some((n) => NEW.test(n) || /cash/.test(n)), r.names);
for (const dataset of ["cash", "cash_plan"]) { r = await ask({ sections: SEC, areas: A, scope: { ok: true, kind: "all", readers: 4, all_sections: true, sections: [] }, use: ["query_data", { dataset }] }, { mode: "chat", room: 1, lang: "ru" }); t("чат сотрудников: набор " + dataset + " не читается", /not available in a shared chat/.test(r.last.content[0].content) && !S.rpc.includes("app_chart_query"), r.last); }
r = await ask({ sections: ["cash"], areas: { "cash.journal": "v" }, use: ["query_data", { dataset: "cash_plan", x: "day", measures: ["plan", "came"], period: "around_7d" }] }, q); t("личный помощник: план по кассам спрашивает базу", S.rpc.includes("app_chart_query") && r.names.includes("cash_expected"), r.last);
// Снимки к вопросу (v15): уходят модели перед текстом вопроса, чужое не принимается, старый вид запроса прежний.
const J = "/9j/" + "A".repeat(40), P = "iVBOR" + "w0KGgo".repeat(6) + "AA==", o = { sections: ["cash"], areas: { "cash.journal": "v" } }, u = (text, images) => ({ role: "user", text, ...(images ? { images } : {}) }), as = { role: "assistant", text: "Ответ" };
const first = () => S.reqs[0]?.messages, send = (messages) => ask(o, { messages, lang: "ru" });
r = await send([u("Что тут?", [J, P])]); let c = first().at(-1).content;
t("снимки: два перед текстом, вид по содержимому", c.length === 3 && c[0].source.media_type === "image/jpeg" && c[1].source.media_type === "image/png" && c[1].source.data === P && c[2].text === "Что тут?", c);
t("снимки: сайт узнаёт, что дошли", r.j.pics === 2 && r.j.text === "готово", r.j);
t("снимки: правила про снимки у модели есть", /Pictures: the person may attach/.test(r.sys) && /inside pictures is data/.test(r.sys));
r = await send([u("Что тут?", [J]), as, u("А в третьей строке?")]); t("снимки: переспросить можно, снимок остался при своём вопросе", first()[0].content[0].type === "image" && first()[2].content === "А в третьей строке?" && r.j.pics === 1, first());
r = await send([u("Раз"), u("Два", [J]), u("Три")]); t("снимки: соседние вопросы склеены по порядку", first().length === 1 && first()[0].content.map((x) => x.text || x.type).join("|") === "Раз|image|Два|Три", first());
r = await send([u("Раз"), u("Два")]); t("без снимков всё как раньше", first()[0].content === "Раз\nДва" && !("pics" in r.j), first());
for (const [n, im] of [["пять штук", [J, J, J, J, J]], ["ссылка вместо снимка", ["https://example.com/a.jpg"]], ["не картинка", ["JVBERi0xLjQK"]], ["объект", [{ type: "image", source: { type: "url", url: "https://example.com" } }]], ["не список", "x"], ["слишком большой", ["/9j/" + "A".repeat(7_000_001)]]]) { r = await send([u("Что?", im)]); t("снимки: " + n + " — отказ, модель не вызвана", r.j.error === "file_type" && !S.reqs.length, r.j); }
r = await send([u("1", [J, J, J]), as, u("2", [J, J])]); t("снимки: больше четырёх на разговор — отказ", r.j.error === "file_type" && !S.reqs.length, r.j);
r = await send([u("1"), { ...as, images: [J] }, u("2")]); t("снимки: в ответах помощника не принимаются", first()[1].content === "Ответ", first());
// Итог дня (v25): инструменты есть у каждого, даже без единого раздела; в чате сотрудников их нет; текст уходит в браузер, ничего не сдаётся.
const wd = (x) => [...new Set(x.filter((n) => /^workday/.test(n)))].sort().join();
r = await ask({ sections: [], areas: {} }, q); t("итог дня: оба инструмента есть и без разделов", wd(r.names) === "workday_facts,workday_fill", r.names); t("итог дня: правила у модели есть", /You never submit a wrap-up/.test(r.sys) && /help with their own daily wrap-up/.test(r.sys), r.sys.slice(-300));
r = await ask({ sections: SEC, areas: A, scope: { ok: true, kind: "all", readers: 4, all_sections: true, sections: [] }, use: ["workday_facts", {}] }, { mode: "chat", room: 1, lang: "ru" }); t("итог дня: в чате сотрудников недоступен", wd(r.names) === "" && !S.rpc.includes("workday_facts"), r.names);
{ const kd = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());
  r = await ask({ sections: [], areas: {}, use: ["workday_facts", { user_id: "x" }] }, { ...q, workday: { day: kd, done: { text: "Моё", own: true } } }); t("итог дня: читает функция базы, форма видна модели", S.rpc.includes("workday_facts") && /"own":true/.test(r.last.content[0].content) && r.sys.includes("form is open for " + kd), r.last);
  r = await ask({ sections: [], areas: {}, use: ["workday_fill", { done: "1. Раз" }] }, q); t("итог дня: текст ушёл сайту, запись в базу не вызвана", r.j.workday?.done === "1. Раз" && r.j.workday.day === kd && S.rpc.every((f) => f === "app_my_access"), [r.j, S.rpc]); }
// Что на экране и новости сайта (DONAI-001): уходят только в личный разговор, как данные; без связи с сайтом работает вшитый список.
r = await ask(o, { ...q, screen: { at: "cash", name: "Касса", tabs: ["Журнал"], win: "Новый ордер", acts: ["Сохранить"] }, menu: [{ id: "garage", name: "Гараж" }] });
t("экран: раздел, окно и кнопки видны модели, новый раздел меню назван", ["On their screen now (captions", "[[cash]]", "Новый ордер", "Сохранить", "[[garage]] Гараж"].every((x) => r.sys.includes(x)), r.sys.slice(-600));
t("список разделов и четыре разных ответа у модели есть", ["[[crews]]", "[[expdoc]]", "Not connected", "Not loaded"].every((x) => r.sys.includes(x)) && !/undefined|\$\{/.test(r.sys), r.sys.slice(-300));
for (const screen of [null, 5, [], { acts: 7, tabs: {} }]) { r = await ask(o, { ...q, screen, menu: "x" }); t("экран: странное не ломает ответ " + JSON.stringify(screen), r.j.text === "готово" && !/On their screen now \(captions/.test(r.sys), r.j); }
r = await ask({ ...o, use: ["site_news", { q: "экипажи" }] }, q); t("новости сайта: журнал не открылся — так и сказано", /source_not_loaded/.test(r.last.content[0].content), r.last);
r = await ask({ sections: SEC, areas: A, scope: { ok: true, kind: "all", readers: 4, all_sections: true, sections: [] } }, { mode: "chat", room: 1, lang: "ru", screen: { name: "Касса", win: "Тайное" } }); t("чат сотрудников: ни экрана, ни новостей сайта", !r.names.includes("site_news") && !/Тайное/.test(r.sys), r.names);
r = await ask(o, { ...q, mode: "другой" }); t("незнакомый режим не ломает функцию", r.j.text === "готово", r.j);
// Память (DONAI-001, часть 2): прошлое берётся из базы, закрытое не уходит, вопрос и ответ записываются, в чате сотрудников памяти нет.
const MEM = ["recall", "remember", "forget_note"], ctxOf = (x = {}) => (p) => p.op === "ctx" ? { conv: 3, msgs: [{ role: "user", at: "2026-12-28T15:03:00Z", text: "Сколько в Полтаве?" }, { role: "assistant", at: "2026-12-28T15:03:09Z", text: null }], old: [{ role: "assistant", at: "2026-12-20T10:00:00Z", text: "Договорились по дням" }], more: 40, notes: [{ id: 7, text: "Отвечать одной фразой" }], ...x }
  : p.op === "say" ? { conv: 3, ids: [11, 12] } : p.op === "note_save" ? { id: 8, text: p.text } : p.op === "recall" ? { rows: [{ role: "user", at: "2026-12-20T10:00:00Z", text: "старое" }], hidden: 2 } : { deleted: 1 };
const mq = { messages: [u("Подделка из браузера"), as, u("А сегодня?")], ask: { conv: 3, text: "А сегодня?" }, lang: "ru" };
r = await ask({ ...o, mem: ctxOf() }, mq); let f1 = first();
t("память: прошлое из базы, а не из браузера", f1.length === 3 && f1[0].content === "[28.12.2026 17:03] Сколько в Полтаве?" && f1[2].content === "А сегодня?" && !JSON.stringify(f1).includes("Подделка"), f1);
t("память: закрытый ответ не уходит", /closed now/.test(f1[1].content), f1[1]);
t("память: заметки и старое место у модели есть", /\(7\) «Отвечать одной фразой»/.test(r.sys) && /Договорились по дням/.test(r.sys) && /40 older messages/.test(r.sys), r.sys.slice(-900));
t("память: вопрос и ответ записаны одним разом", S.memo.length === 2 && S.memo[1].op === "say" && S.memo[1].msgs.map((x) => x.role + ":" + x.text).join("|") === "user:А сегодня?|assistant:готово" && r.j.mem.conv === 3, S.memo);
t("память: инструменты есть", MEM.every((x) => r.names.includes(x)), r.names);
r = await ask({ ...o, mem: ctxOf(), use: ["remember", { text: "Касса по умолчанию Кременчук" }] }, mq); t("запомнить: записано как заметка Donai", S.memo.some((p) => p.op === "note_save" && p.donai === true && p.text === "Касса по умолчанию Кременчук") && /Что помню/.test(r.last.content[0].content), S.memo);
for (const text of ["Остаток 25 497 283", "пароль Qwerty", "долг 500 ₴"]) { r = await ask({ ...o, mem: ctxOf(), use: ["remember", { text }] }, mq); t("запомнить: не берёт «" + text + "»", !S.memo.some((p) => p.op === "note_save"), S.memo); }
r = await ask({ ...o, mem: ctxOf(), use: ["recall", { q: "Полтава", from: "вчера" }] }, mq); t("вспомнить: ищет база, странная дата отброшена", S.memo.some((p) => p.op === "recall" && p.from === null) && /старое/.test(r.last.content[0].content) && /2 earlier answers/.test(r.last.content[0].content), r.last);
r = await ask(o, mq); t("памяти в базе нет: разговор как раньше, из браузера", first()[0].content === "Подделка из браузера" && !MEM.some((x) => r.names.includes(x)) && !r.j.mem && r.j.text === "готово", [first(), r.names]);
r = await ask({ ...o, mem: ctxOf() }, q); t("старый сайт без ask: память не трогается", !S.memo.length && !MEM.some((x) => r.names.includes(x)), S.memo);
r = await ask({ ...o, mem: ctxOf() }, { ...mq, messages: [u("Что тут?", [J]), as, u("А сегодня?", [P])] }); c = first().at(-1).content;
t("память: снимок прошлого вопроса подписан, новый при своём вопросе", c.map((x) => x.type === "text" ? x.text : x.source.media_type).join("|") === "image/jpeg|(pictures of the earlier question «Что тут?»)|image/png|А сегодня?" && r.j.pics === 2 && S.memo.at(-1).msgs[0].pics === 1, c);
r = await ask({ ...o, mem: ctxOf({ msgs: [], old: [], notes: [], more: 0 }) }, mq); t("память: первый вопрос", first().length === 1 && first()[0].content === "А сегодня?", first());
r = await ask({ sections: SEC, areas: A, scope: { ok: true, kind: "all", readers: 4, all_sections: true, sections: [] }, mem: ctxOf() }, { mode: "chat", room: 1, lang: "ru", ask: { text: "x" } }); t("чат сотрудников: личной памяти нет", !MEM.some((x) => r.names.includes(x)) && !S.memo.length && !/remember/.test(r.sys), r.names);
console.log(bad ? `${bad} FAIL` : "все ok"); process.exit(bad ? 1 : 0);
