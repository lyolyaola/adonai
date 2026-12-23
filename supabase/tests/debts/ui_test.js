// jsdom test of assets/debts.js with a fake Api (no network, no real data)
const fs = require("fs");
const { JSDOM } = require("jsdom");
const src = fs.readFileSync(process.argv[2], "utf8");
const dom = new JSDOM(`<div id="flt"></div><div id="body"></div>`, { runScripts: "outside-only" });
const w = dom.window; w.eval(src);
const calls = []; let mode = "now";
const rows = [
  { c: "c1", cn: "Основной договор", cc: "000005464", o: "o1", p: "p1", pc: "000003318", pn: "Контрагент А", cp: 3034, k: "supplier", b: -10558980.01, l: "2026-12-21T22:00:00Z", x: null },
  { c: "c2", cn: "Самовывоз", cc: "000000777", o: "o2", p: "p1", pc: "000003318", pn: "Контрагент А", cp: 3034, k: "supplier", b: 1200.5, l: "2026-12-20T22:00:00Z", x: null },
  { c: "c3", cn: "Поставка", cc: "000000001", o: "o1", p: "p2", pc: "000000120", pn: "Банк Б", cp: 1, k: "bank", b: 5000, l: null, x: null }
];
const resp = (p) => {
  let rs = rows.map((r) => Object.assign({}, r));
  if (p.org) rs = rs.filter((r) => r.o === p.org);
  const view = p.view || "main";
  if (view === "main") rs = rs.filter((r) => r.k !== "bank");
  if (p.side === "deb") rs = rs.filter((r) => r.b > 0);
  if (p.side === "cred") rs = rs.filter((r) => r.b < 0);
  if (p.q) rs = rs.filter((r) => r.pn.includes(p.q));
  const snap = p.at === "2025-12-31";
  if (snap) rs.forEach((r, i) => { r.x = i === 0 ? r.b + 10 : r.b; });
  const deb = rs.filter((r) => r.b > 0).reduce((a, r) => a + r.b, 0), cred = -rs.filter((r) => r.b < 0).reduce((a, r) => a + r.b, 0);
  return { at: p.at, view, snapshot: snap, totals: { deb, cred, contracts: rs.length, partners: new Set(rs.map((r) => r.p)).size, diff: snap ? 1 : 0, onec_deb: snap ? deb : null, onec_cred: snap ? cred + 10 : null },
    orgs: [], rows: rs, more: 0, org_list: [{ o: "o1", name: "МК" }, { o: "o2", name: "2026 Адонай" }] };
};
const Api = { rpc: async (n, a) => { calls.push([n, JSON.parse(JSON.stringify(a.p))]); if (mode === "err") throw new Error("not_allowed"); return resp(a.p); } };
const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let peeked = null;
const ctx = { Api, esc, isoToday: () => "2026-12-22", cpPeek: (id) => { peeked = id; } };
const $ = (s) => w.document.querySelector(s);
const tick = () => new Promise((r) => setTimeout(r, 20));
let fails = 0; const ok = (c, m) => { console.log((c ? "OK  " : "FAIL") + " " + m); if (!c) fails++; };
(async () => {
  w.adonaiDebts($("#flt"), $("#body"), ctx); await tick();
  const T = () => $("#body").textContent.replace(/\u00a0/g, " ");
  ok(calls[0][0] === "report_debts" && calls[0][1].at === "2026-12-22" && calls[0][1].view === "main", "first call today, main view");
  ok(/Мы должны\s*10 557 779,51/.test(T()), "main view: contracts of one counterparty netted (-10 558 980,01 + 1 200,50)");
  ok(!T().includes("Банк Б"), "main view: bank left out");
  ok(w.document.querySelectorAll(".rd-g").length === 1, "1 counterparty row");
  ok($("#rdOrg").options.length === 3, "org list filled (Все + 2)");
  ok(T().includes("000003318"), "1C code of counterparty shown");
  ok(T().includes("остатков из один-эс нет"), "no 1C snapshot note");
  $(".rd-g").click(); await tick();
  ok(w.document.querySelectorAll(".rd-c").length === 2, "expand shows 2 contracts, signed");
  ok(T().includes("000005464") && T().includes("1 200,50"), "contract code and contract amount shown");
  $(".rd-cp").click(); ok(peeked === 3034, "↗ opens counterparty card");
  $('#rdView [data-k="onec"]').click(); await tick();
  ok(calls.at(-1)[1].view === "onec", "view onec sent");
  ok(/Нам должны\s*6 200,50/.test(T()) && /10 558 980,01/.test(T()) && T().includes("Банк Б"), "as in 1C: gross by contract, bank included");
  ok(w.document.querySelectorAll(".rd-g").length === 2, "2 counterparty rows as in 1C");
  $('#rdBy [data-k="org"]').click(); await tick();
  ok(w.document.querySelectorAll(".rd-g").length === 2 && T().includes("МК"), "by organization view");
  const n0 = calls.length;
  $('#rdBy [data-k="cp"]').click(); await tick();
  ok(calls.length === n0, "switch grouping does not reload");
  $('#rdSide [data-k="deb"]').click(); await tick();
  ok(calls.at(-1)[1].side === "deb", "side=deb sent");
  ok(!T().includes("10 558 980,01"), "payable gone with deb filter");
  $('#rdSide [data-k="all"]').click(); await tick();
  const sel = $("#rdOrg"); sel.value = "o2"; sel.dispatchEvent(new w.Event("change")); await tick();
  ok(calls.at(-1)[1].org === "o2", "org filter sent");
  sel.value = ""; sel.dispatchEvent(new w.Event("change")); await tick();
  const q = $("#rdQ"); q.value = "Контр"; q.dispatchEvent(new w.Event("input")); await new Promise((r) => setTimeout(r, 500));
  ok(calls.at(-1)[1].q === "Контр", "search sent after pause");
  q.value = ""; q.dispatchEvent(new w.Event("input")); await new Promise((r) => setTimeout(r, 500));
  const at = $("#rdAt"); at.value = "2025-12-31"; at.dispatchEvent(new w.Event("change")); await tick();
  ok(T().includes("Расходится с один-эс: 1"), "snapshot: 1 diff shown");
  ok(w.document.querySelectorAll(".rd-bad").length >= 1, "diff row red");
  ok(w.document.querySelectorAll(".rd-hd span").length === 4, "extra column «В один-эс»");
  mode = "err"; at.value = "2026-12-21"; at.dispatchEvent(new w.Event("change")); await tick();
  ok(T().includes("Нет доступа"), "no access message");
  mode = "now"; q.value = "нет такого"; q.dispatchEvent(new w.Event("input")); await new Promise((r) => setTimeout(r, 500));
  ok(T().includes("Долгов нет"), "empty state");
  ok(!$("#body").innerHTML.includes("<script"), "no script injection");
  console.log(fails ? fails + " FAILED" : "ALL PASSED", calls.length, "calls");
  process.exit(fails ? 1 : 0);
})();
