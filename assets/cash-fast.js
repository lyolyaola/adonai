// Касса: ввод приходов и расходов прямо в строках журнала (CASH-FAST-001, Оля, 24.12.2026).
// Черновики — отдельные строки над журналом: в остаток не входят, пока их не провели. Хранятся в базе, у каждого человека свои.
// «Провести» отправляет строку с её постоянным ключом (id): повтор, вторая вкладка или обрыв связи второй ордер не создадут.
window.adonaiCashFast = (ctx) => {
  "use strict";
  const { t, esc, money, Api, KINDS, KIND_NAME, isoToday } = ctx;
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const phone = () => innerWidth <= 640;
  const NOT_HERE = ["from_bank", "to_bank", "from_desk", "to_desk"], ITEM_KINDS = ["supplier", "other_out", "salary"];
  const kindsOf = (dir) => KINDS[dir].filter(([k]) => !NOT_HERE.includes(k));
  // чем обычно бывает контрагент, если его ордеров ещё не было; сомнительное не подставляем
  const BY_CP = { in: { shop: "retail", buyer: "buyer" }, out: { supplier: "supplier", person: "accountable", budget: "other_out" } };
  let rows = [], refs = null, act = null, ed = null, note = null, ask = null, busy = false, cols = [], pop = null, wired = false, keep = null;
  const hints = new Map(), dirty = new Set(); let saveT = null, saveBad = false;

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)));
  const deskOf = (id) => ctx.desks().find((d) => d.id === id) || null;
  const deskRef = (id) => ((refs && refs.desks) || []).find((d) => d.id === id) || null;
  // касса ведётся в один-эс на эту дату: документ придёт оттуда сам
  const in1c = (r) => { const d = deskRef(r.desk); return !!d && (d.ledger === "1c" ? !(d.from && r.dt >= d.from) : !!(d.from && r.dt < d.from)); };
  const coName = (id) => id === "none" ? t("МК") : ((ctx.companies().find((c) => c.id === id) || {}).name || "");
  const deptName = (id) => (((refs && refs.depts) || []).find((d) => d.id === id) || {}).name || "";
  const itemName = (id) => { const i = ctx.items().find((x) => String(x.id) === String(id)); return i ? ctx.itemName(i) : ""; };
  const coOfDesk = (id) => { const d = deskOf(id); return d && d.company_id && coName(d.company_id) ? d.company_id : "none"; };
  const firstDesk = () => {
    const L = ctx.desks().filter((d) => d.active), only = ctx.oneDesk();
    if (only && L.some((d) => d.id === only)) return only;
    const free = L.filter((d) => (deskRef(d.id) || {}).ledger !== "1c");
    return ((free.length ? free : L)[0] || {}).id || "";
  };
  const blank = (from) => { const desk = from && from.desk || firstDesk(); return { id: uid(), dt: from ? from.dt : isoToday(), desk, co: from ? from.co : coOfDesk(desk), b: from ? from.b : 0, auto: { co: 1 } }; };
  const used = (r) => !!(r.in || r.out || r.cp || r.cmt || (r.purp && !(r.auto || {}).purp));
  const dir = (r) => r.in ? "in" : r.out ? "out" : "";
  const need = (r) => ["desk", "kind"].filter((k) => !r[k]).concat(!r.cp && r.kind !== "retail" ? ["who"] : [], r.in || r.out ? [] : ["sum"]);
  const conflict = (r) => { const d = deskOf(r.desk); return d && d.company_id && r.co && d.company_id !== r.co && coName(d.company_id) && !r.okorg ? d : null; };
  const ready = (r) => used(r) && !need(r).length && !conflict(r);
  const row = (id) => rows.find((r) => r.id === id) || null;
  const op = (id) => ctx.ops().find((o) => "o" + o.id === id) || null;

  /* ---------- хранение ---------- */
  const pack = (r) => { const d = {}; ["dt", "desk", "in", "out", "cp", "cpn", "kind", "co", "dept", "item", "purp", "cmt", "b", "okorg", "src", "auto", "ct", "it1"].forEach((k) => { if (r[k] !== undefined && r[k] !== "" && r[k] !== null) d[k] = r[k]; }); return { id: r.id, data: d }; };
  const touch = (r) => { r.err = ""; if (used(r) || r.saved) { dirty.add(r.id); clearTimeout(saveT); saveT = setTimeout(flush, 500); } };
  async function flush() {
    clearTimeout(saveT); saveT = null; if (busy || !dirty.size) return;
    const L = rows.filter((r) => dirty.has(r.id)).slice(0, 100), ids = L.map((r) => r.id); ids.forEach((i) => dirty.delete(i)); if (!L.length) return;
    try {
      const res = await Api.rpc("cash_fast", { p: { action: "save", rows: L.map(pack) } }); L.forEach((r) => { r.saved = 1; });
      if (saveBad) { saveBad = false; say(); }
      const p = (res && res.posted) || []; if (p.length) { rows = rows.filter((r) => !p.includes(r.id)); draw(); tell(t("Эта строка уже проведена в другой вкладке."), "w"); ctx.refresh(); }
    } catch (e) { ids.forEach((i) => dirty.add(i)); saveBad = true; say(); saveT = setTimeout(flush, 5000); }
  }
  async function load() {
    if (!ctx.can()) return;
    try {
      const r = await Api.rpc("cash_fast", { p: { action: "refs" } }); refs = r || { depts: [], desks: [], rows: [] };
      const have = new Set(rows.map((x) => x.id)); (refs.rows || []).forEach((x) => { if (!have.has(x.id)) rows.push({ auto: {}, ...x.data, in: Number(x.data.in) || undefined, out: Number(x.data.out) || undefined, id: x.id, saved: 1 }); });
      rows = [...rows.filter(used), ...rows.filter((x) => !used(x)).slice(0, 1)];
    } catch (e) { refs = refs || { depts: [], desks: [], rows: [] }; tell(ctx.errText(e), "e"); }
    if (!rows.length || used(rows[rows.length - 1])) rows.push(blank());
    rows.filter(used).forEach(contracts);
    rows.filter((r) => !used(r)).forEach((r) => { if (!r.desk) Object.assign(r, blank()); });
  }

  /* ---------- договор, его статья и ответственный, как в один-эс: основной стоит сам, другой выбирают в ячейке ---------- */
  const CT = ["buyer", "supplier", "buyer_refund", "supplier_return", "loan_in", "loan_out", "loan_return"], cts = new Map();
  const ctKey = (r) => CT.includes(r.kind) && /^\d+$/.test(String(r.cp || "")) && r.desk ? [r.desk, r.co, r.kind, r.cp].join("|") : "";
  const cd = (r) => { const h = cts.get(ctKey(r)); return h && h.on ? h : null; };
  const ctRow = (r) => { const h = cd(r); return h ? h.contracts.find((c) => c.id === (r.ct || h.def)) || null : null; };
  const ctTxt = (r) => { const c = ctRow(r); return c ? c.name || c.code : ""; };
  const it1 = (r) => { const h = cd(r), c = ctRow(r); return !h ? "" : r.it1 || (c && (c.info || {}).item) || h.item || ""; };
  const itTxt = (r) => { const h = cd(r); if (!h) return itemName(r.item); const i = h.items.find((x) => x.id === it1(r)); return i ? i.name : itemName(r.item); };
  const cv = (r, k) => k === "who" ? r.cp : k === "ct" ? r.ct || (cd(r) || {}).def : k === "item" && cd(r) ? it1(r) : r[k];  // что стоит в ячейке сейчас
  let again1 = null;
  async function contracts(r) {
    const k = ctKey(r); if (!k) return; let h = cts.get(k);
    if (!h) { h = Api.rpc("cash_day", { p: { action: "contracts", desk: r.desk, cp: r.cp, kind: r.kind, company: r.co === "none" ? "" : r.co } }); cts.set(k, h); }
    try { h = (await h) || {}; } catch (_) { cts.delete(k); return; } cts.set(k, h);
    if (!rows.includes(r) || ctKey(r) !== k) return; if (r.ct && !(h.contracts || []).some((c) => c.id === r.ct)) { r.ct = ""; r.it1 = ""; touch(r); } paint(r); say(); if (again1) again1();
  }

  /* ---------- подстановка: только в пустые поля или в те, что раньше подставились сами ---------- */
  const put = (r, k, v) => { r.auto = r.auto || {}; if (!r[k] || r.auto[k]) { r[k] = v || ""; if (v) r.auto[k] = 1; else delete r.auto[k]; } };
  const fits = (k, d) => !!k && kindsOf(d).some((x) => x[0] === k);
  // приход или расход, если человек сам не сказал: по прошлым ордерам контрагента, а без них — по тому, кто он
  const flip = (r) => { const d = dir(r); if (d) { const o = d === "in" ? "out" : "in"; r[o] = r[d]; r[d] = undefined; } };
  function aim(r) {
    const d = dir(r); if (!d || !r.cp || !(r.auto || {}).dir) return;
    const h = hints.get(String(r.cp)) || {}, I = !!(h.in || {}).kind, O = !!(h.out || {}).kind;
    const w = I !== O ? (I ? "in" : "out") : !I ? (BY_CP.in[r.cpk] ? "in" : BY_CP.out[r.cpk] ? "out" : "") : "";
    if (w && w !== d) flip(r);
  }
  function fill(r) {
    aim(r); const d = dir(r); if (!r.cp || !d) return;
    const h = (hints.get(String(r.cp)) || {})[d] || {};
    const k = fits(h.kind, d) ? h.kind : (BY_CP[d][r.cpk] || "");
    put(r, "kind", k); if (!fits(r.kind, d)) { r.kind = k; r.auto.kind = 1; }
    if (h.dept && deptName(h.dept)) put(r, "dept", h.dept);
    if (h.purpose) put(r, "purp", h.purpose);
    if (ITEM_KINDS.includes(r.kind)) { if (h.item) put(r, "item", h.item); } else if (r.item) { r.item = ""; delete r.auto.item; }
    contracts(r);
  }
  async function hint(r) {
    const id = String(r.cp || ""); if (!id) return;
    if (!hints.has(id)) { try { hints.set(id, (await Api.rpc("cash_fast", { p: { action: "hint", cp: id } })) || {}); } catch (_) { return; } }
    if (String(r.cp) !== id || !rows.includes(r)) return;
    fill(r); touch(r); paint(r); say(); await contracts(r);
  }
  function setVal(r, k, v, extra) {
    r.auto = r.auto || {}; delete r.auto[k];
    if (k === "sum") { // минус — расход, плюс — приход; без знака направление прежнее, по виду операции или по контрагенту
      const own = r.kind && !r.auto.kind ? (fits(r.kind, "in") ? "in" : "out") : "", d = extra || dir(r) || own || "in";
      if (extra || own) delete r.auto.dir; else if (!dir(r)) r.auto.dir = 1;
      r.in = r.out = undefined; if (v) r[d] = v; else delete r.auto.dir;
      if (v && r.kind && !fits(r.kind, d)) r.kind = "";
      fill(r);
    } else if (k === "who") { r.ct = r.it1 = ""; r.cp = v || ""; r.cpn = extra ? extra.name : ""; r.cpk = extra ? extra.kind : ""; delete r.auto.who; fill(r); if (v) r.wait = hint(r); }
    else if (k === "ct") { r.ct = cd(r) && v === cd(r).def ? "" : v; r.it1 = ""; }  // другой договор: статья и остальное из него
    else if (k === "item" && cd(r)) r.it1 = v || "-";
    else {
      r[AUTO[k] || k] = v; if (k === "purpose") delete r.auto.purp;
      if (k === "co") r.okorg = 0;
      if (k === "desk") { r.okorg = 0; if (!r.co || r.auto.co) { r.co = coOfDesk(v); r.auto.co = 1; } }
      if (k === "kind" && v && dir(r)) { delete r.auto.dir; if (!fits(v, dir(r))) flip(r); }
      if (k === "kind" && !ITEM_KINDS.includes(v)) r.item = "";
      if ((k === "desk" || k === "co") && r.b && noBux(r)) r.b = 0;
      if (["desk", "co", "kind"].includes(k)) { r.ct = r.it1 = ""; contracts(r); }
    }
    touch(r); return r;
  }
  const noBux = (r) => { const d = deskOf(r.desk); return !d || !d.company_id ? "desk_no_company" : r.co !== d.company_id ? "desk_other_company" : ""; };

  /* ---------- ячейки черновика: вид, как их показывает журнал, и чем они правятся ---------- */
  const EDIT = { b: "tog", tm: "date", desk: "list", sum: "num", who: "find", kind: "list", co: "list", dept: "list", ct: "list", item: "list", purpose: "text", comment: "text" };
  const AUTO = { purpose: "purp", comment: "cmt" };
  const listOf = (r, k) => k === "desk" ? ctx.desks().filter((d) => d.active).map((d) => [d.id, d.name, (deskRef(d.id) || {}).ledger === "1c" ? t("ведётся в один-эс") : d.company || ""])
    : k === "kind" ? (dir(r) === "out" ? ["out", "in"] : ["in", "out"]).flatMap((d) => kindsOf(d).map((x) => [x[0], x[1], d === "in" ? t("приход") : t("расход")]))
    : k === "co" ? [["none", t("МК"), ""], ...ctx.companies().map((c) => [c.id, c.name, ""])]
    : k === "dept" ? [["", t("без подразделения"), ""], ...(window.adonaiDeptTree ? window.adonaiDeptTree((refs && refs.depts) || []) : (refs && refs.depts) || []).map((d) => [d.id, d.name, d.sub || "", d.l || 0])]  // по группам, как в один-эс
    : k === "ct" ? (cd(r) ? cd(r).contracts.map((c) => [c.id, c.name || c.code, [c.code !== c.name ? c.code : "", c.id === cd(r).def ? t("основной") : ""].filter(Boolean).join(" · ")]) : [])
    : cd(r) ? [["-", t("без статьи"), ""], ...cd(r).items.map((i) => [i.id, i.name, ""])]
    : [["", t("без статьи"), ""], ...ctx.items().filter((i) => i.active).map((i) => [String(i.id), ctx.itemName(i), ""])];
  function cell(r, k) {
    switch (k) {
      case "u": {  // у черновика вместо галочки значок: заполнен или нет
        const s = !used(r) ? t("Новая строка") : ready(r) ? t("Готова к проведению") : t("Черновик"); return [`<span class="cf-st${used(r) ? ready(r) ? " rdy" : " dr" : ""}"></span>`, s]; }
      case "b": return r.b ? [`<span class="jg-ok">✓</span>`, t("Бухгалтерский и управленческий учёт")] : ["", ""];
      case "tm": { const s = ctx.fmtD(r.dt); return [esc(s), s]; }
      case "no": return used(r) ? [esc(t("черновик")), t("Номер появится при проведении")] : ["", ""];
      case "ct": { const s = ctTxt(r); return [esc(s), s]; }
      case "whos": { const c = ctRow(r), s = c && (c.info || {}).agent || ""; return [`<span class="faint">${esc(s)}</span>`, s ? t("Ответственный из договора") + ": " + s : ""]; }
      case "doc": { const s = r.in ? t("ПКО") : r.out ? t("РКО") : ""; return [esc(s), s]; }
      case "who": { const s=r.cpn||"", d=(deskOf(r.desk)||{}).name||t("Касса не выбрана"); return [`<span>${esc(s)}</span><small class="jg-draft-desk">${esc(d)}</small>`, s+" · "+d]; }
      case "sum": { const s = r.in ? "+" + money(r.in) : r.out ? "−" + money(r.out) : ""; const h = `<b class="${r.out ? "out-text" : "in-text"}">${esc(s)}</b>`; return [`<span class="jg-split-money"><span>${r.in ? h : ""}</span><span>${r.out ? h : ""}</span></span>`, s]; }
      default: { const s = k === "desk" ? (deskOf(r.desk) || {}).name || "" : k === "who" ? r.cpn || "" : k === "kind" ? KIND_NAME[r.kind] || "" : k === "co" ? coName(r.co) : k === "dept" ? deptName(r.dept) : k === "item" ? itTxt(r) : AUTO[k] ? r[AUTO[k]] || "" : k === "note" ? r.err || "" : ""; return [esc(s), s]; }
    }
  }
  const tr = (r) => {
    const nd = used(r) ? need(r) : [], cf = used(r) && conflict(r) ? "co" : "";
    return `<tr class="cf-r${r.bad ? " cf-bad" : ""}${act && act.id === r.id ? " jg-sel" : ""}" data-dr="${esc(r.id)}">${cols.map((c) => {
      const [h, txt] = cell(r, c.k);
      return `<td class="jg-${c.k}${c.al ? " jg-" + c.al : ""}${nd.includes(c.k) ? " cf-need" : ""}${cf === c.k ? " cf-conf" : ""}${(r.auto || {})[AUTO[c.k] || c.k] && txt ? " cf-auto" : ""}${act && act.id === r.id && act.k === c.k ? " cf-act" : ""}" data-k="${c.k}"${txt ? ` title="${esc(txt)}"` : ""}>${h}</td>`;
    }).join("")}<td class="jg-fill"></td></tr>`;
  };
  // пустая строка появляется по «+ Строка»: черновики дня стоят в таблице выше (assets/cash-grid.js)
  const body = () => rows.filter((r) => used(r) || r.show).map(tr).join("");
  const draftBody = () => { const h=body(); return h ? `<tr class="cf-draft-title"><td colspan="${cols.length+1}">${esc(t("Черновики строк · все кассы. + приход, − расход."))}</td></tr>`+h : ""; };
  const html = (c) => { cols = c; return ctx.can() ? `<tbody id="cfBody">${draftBody()}</tbody>` : ""; };
  // перерисовать только черновики; открытую правку не трогаем
  function draw() { if (ed) return tools(); const b = $("#cfBody"); if (b) b.innerHTML = draftBody(); ctx.fit(); marks(); tools(); say(); }
  function paint(r) { if (ed && ed.r === r) return; const e = $(`#cfBody tr[data-dr="${r.id}"]`); if (e) { const x = document.createElement("tbody"); x.innerHTML = tr(r); e.replaceWith(x.firstElementChild); } tools(); }
  const marks = () => { $$("#cGrid tr[data-op]").forEach((e) => { const on = !!act && act.id === "o" + e.dataset.op; e.classList.toggle("jg-sel", on); $$("td.cf-act", e).forEach((x) => x.classList.remove("cf-act")); if (on) { const c = $(`td[data-k="${act.k}"]`, e); if (c) c.classList.add("cf-act"); } }); };

  /* ---------- кнопки и строка сообщений ---------- */
  const bar = () => ctx.can() ? `<div class="cf-bar" id="cfBar">${[["add", t("+ Строка"), "Ins"], ["copy", t("Копировать"), "F9"], ["open", t("Открыть"), "F2"], ["del", t("Удалить"), "Del"]].map(([k, n, h]) => `<button type="button" class="btn btn-sm" data-cf-b="${k}">${esc(n)} <kbd>${h}</kbd></button>`).join("")}
      <button type="button" class="btn btn-sm btn-primary" data-cf-b="post" title="${esc(t("Провести готовые черновики всех касс"))}">${esc(t("Провести"))}</button><span class="cf-sep"></span>${fbtns()}</div><div class="cf-msg" id="cfMsg" role="status" aria-live="polite"></div>` : `<div class="cf-bar" id="cfBar"><button type="button" class="btn btn-sm" data-cf-b="open">${esc(t("Открыть"))} <kbd>F2</kbd></button>${fbtns()}</div>`;
  const fbtns = () => `<details class="cf-more"><summary>${esc(t("Дополнительно"))}</summary><div class="cf-more-body"><button type="button" class="btn btn-sm" data-cf-b="val" title="${esc(t("Нажмите на ячейку, потом сюда"))}">${esc(t("Отбор по ячейке"))}</button><button type="button" class="btn btn-sm" data-cf-b="hist">${esc(t("История отборов"))}</button><button type="button" class="btn btn-sm" data-cf-b="own" title="${esc(t("Ордера, где на сайте поменяли контрагента, организацию или назначение, а в один-эс стоит другое"))}">${esc(t("Отличия от один-эс"))}</button><button type="button" class="btn btn-sm" data-cf-b="off">${esc(t("Снять отбор"))}</button></div></details>`;
  function tools() {
    const b = (k) => $(`#cfBar [data-cf-b="${k}"]`); if (!$("#cfBar")) return;
    const r = act && row(act.id), o = act && op(act.id), n = rows.filter(ready).length, set = (k, off) => { const e = b(k); if (e) e.disabled = !!off; };
    const p = b("post"); if (p) { p.textContent = n ? t("Провести все готовые: {n}", { n }) : t("Провести"); p.disabled = busy || !rows.some(used); }
    set("copy", !(r ? used(r) : o && ctx.copyable(o))); set("open", !(r || o)); set("del", !(r ? used(r) : o && !o.cancelled_at && !o.spend_request_id && !o.onec_no)); set("val", !(o && ctx.valFilter(o, act.k)));
    set("off", !ctx.anyFlt()); set("hist", !ctx.history().length);
  }
  const tell = (x, c) => { note = { x, c: c || "ok" }; say(); };
  const quiet = () => { note = null; ask = null; };
  function say() {
    const m = $("#cfMsg"); if (!m) return; const r = act && row(act.id); let c = "", h = "";
    const B = (k, n) => `<button type="button" class="btn btn-sm" data-cf-m="${k}">${esc(n)}</button>`;
    if (saveBad) { c = "e"; h = esc(t("Нет связи: строки ещё не сохранены. Не закрывайте страницу, я повторю сама.")); }
    else if (ask) { c = "w"; h = `<span>${esc(ask.q)}</span>${B("y", ask.y)}${B("n", t("Нет"))}`; }
    else if (note) { c = note.c; h = esc(note.x); }
    else if (r && used(r)) {
      const cf = conflict(r), nd = need(r), d = deskOf(r.desk);
      if (r.err) { c = "e"; h = esc(r.err); }
      else if (cf) { c = "w"; h = `<span>${esc(t("«{d}» ведётся для «{a}», а в строке «{b}».", { d: cf.name, a: coName(cf.company_id), b: coName(r.co) }))}</span>${B("org", t("Поставить «{a}»", { a: coName(cf.company_id) }))}${B("okorg", t("Оставить"))}`; }
      else if (nd.length) h = esc(t("Осталось заполнить: {x}.", { x: nd.map((k) => ({ desk: t("кассу"), kind: t("вид операции"), who: t("контрагента"), sum: t("сумму") })[k]).join(", ") }));
      else if (in1c(r)) h = esc(t("Строка готова. Кассу «{d}» ведёт один-эс: ордер будет ждать такой же оттуда и сольётся с ним в одну строку.", { d: d ? d.name : "" }));
      else if (r.out && d && r.out > Number(d.balance || 0) + 0.004) { c = "w"; h = esc(t("В кассе «{d}» сейчас {h}. После этого расхода будет минус {m}.", { d: d.name, h: money(d.balance), m: money(r.out - Number(d.balance || 0)) })); }
      else h = esc(t("Строка готова. Enter начинает следующую, «Провести готовые» делает ордера."));
      if (!r.err && dir(r) && !cf) h = `<span>${h}</span>${B("flip", r.in ? t("Сделать расходом") : t("Сделать приходом"))}`;
    } else h = esc(phone() ? rows.some((x) => used(x) || x.show) ? t("Нажмите на ячейку, выберите контрагента и впишите сумму. Остальное подставится.") : "" : rows.some((x) => used(x) || x.show) ? t("Новая строка: первые буквы контрагента, Enter, сумма (расход с минусом), Enter.") : "");
    const mh = m.offsetHeight; m.className = "cf-msg" + (c ? " " + c : ""); m.innerHTML = h; if (m.offsetHeight !== mh) ctx.fit();
  }

  /* ---------- движение ---------- */
  const wrap = () => $("#cGrid"), focus = () => { const w = wrap(); if (w) w.focus({ preventScroll: true }); };
  const tdOf = (id, k) => $(id[0] === "o" && op(id) ? `#cGrid tr[data-op="${id.slice(1)}"] td[data-k="${k}"]` : `#cfBody tr[data-dr="${id}"] td[data-k="${k}"]`);
  const see = (td) => {
    if (!td) return; const w = wrap(), a = td.getBoundingClientRect(), b = w.getBoundingClientRect(), n = $('th[data-k="no"]', w), q = n && td.dataset.k !== "no" && getComputedStyle(n).position === "sticky" && getComputedStyle(n).left === "0px" ? n.getBoundingClientRect() : null;
    const L = q && q.left - b.left < 3 ? q.right : b.left, R = b.left + w.clientWidth, B = b.top + w.clientHeight;
    if (td.dataset.k !== "no") { if (a.left < L) w.scrollLeft -= L - a.left + 8; else if (a.right > R) w.scrollLeft += Math.min(a.right - R + 8, a.left - L); }
    if (a.top < b.top + 32) w.scrollTop -= b.top + 32 - a.top; else if (a.bottom > B) w.scrollTop += a.bottom - B + 4;
  };
  function go(id, k, edit) { act = { id, k }; draw(); see(tdOf(id, k)); if (edit) start(); if (!ed) focus(); }
  const allIds = () => [...rows.filter((r) => used(r) || r.show).map((r) => r.id), ...$$("#cGrid tr[data-op]").map((e) => "o" + e.dataset.op)];
  function step(dx, dy) {
    const ids = allIds(); let i = cols.findIndex((c) => c.k === act.k), j = ids.indexOf(act.id); i += dx;
    if (i < 0) { i = cols.length - 1; j--; } if (i >= cols.length) { i = 0; j++; }
    j = Math.max(0, Math.min(ids.length - 1, j + dy)); go(ids[j], cols[Math.max(0, i)].k);
  }
  const editable = () => cols.filter((c) => EDIT[c.k] && EDIT[c.k] !== "tog").map((c) => c.k);
  function tabStep(back) {
    const ks = editable(), r = row(act.id); if (!r) return step(back ? -1 : 1, 0); const i = ks.indexOf(act.k) + (back ? -1 : 1), j = rows.indexOf(r);
    if (i >= ks.length) return nextRow(r); if (i < 0) return j > 0 ? go(rows[j - 1].id, ks[ks.length - 1], 1) : go(r.id, ks[0], 1); go(r.id, ks[i], 1);
  }
  const sumKey = () => (cols.some((c) => c.k === "sum") ? "sum" : ""), whoKey = () => (cols.some((c) => c.k === "who") ? "who" : sumKey());
  function nextRow(r) { let n = rows[rows.indexOf(r) + 1]; if (!n) { n = blank(r); n.show = 1; rows.push(n); } else if (!used(n)) { n.show = 1; Object.assign(n, { desk: r.desk, dt: r.dt, b: r.b, co: r.co, auto: { co: 1 } }); } go(n.id, whoKey() || cols[0].k, !!whoKey()); }
  // Enter: следующее незаполненное поле, а если строка готова — новая строка
  async function enterNext() {
    const r = row(act.id); if (!r) { draw(); return focus(); }  // после правки ордера остаёмся на его ячейке
    if (r.cp && !r.kind && r.wait && dir(r)) { const w = r.wait; r.wait = null; draw(); focus(); held = true; await w; held = false; if (!act || act.id !== r.id || ed) { hold = ""; return; } }
    if (conflict(r)) return go(r.id, "co");
    const nd = need(r), k = ["who", "sum", "kind", "desk"].find((x) => nd.includes(x));
    if (k) { if (cols.some((c) => c.k === k)) go(r.id, k, 1); else side(r); } else nextRow(r);
    release();
  }
  // печатают быстрее, чем отвечает справочник: набранное после Enter ждёт и встаёт в следующую ячейку
  let held = false, hold = "";
  function release() {
    if (held || !hold) return; const h = hold, m = h.indexOf("\n"), s = m < 0 ? h : h.slice(0, m); hold = m < 0 ? "" : h.slice(m + 1);
    if (s) { if (ed) { ed.i.value = s; ed.typed = true; ed.i.dispatchEvent(new Event("input", { bubbles: true })); } else if (act && row(act.id)) start(s); }
    if (m >= 0) { if (ed) enter(); else hold = ""; }
  }
  function enter() {
    if (ed.wait && ed.typed) { ed.enter = true; held = true; return; } const L = ed.e === "list" || ed.e === "find";
    if (ed.typed || (L && !cv(ed.r, ed.k))) ed.pick = L; if (commit()) enterNext(); else hold = "";
  }

  /* ---------- правка в ячейке ---------- */
  function start(ch) {
    const r = row(act.id), e = EDIT[act.k]; quiet();
    if (!r) return;  // записанный ордер в таблице не меняется: скопировать, удалить или открыть (Оля, 27.12.2026)
    if (!e || busy) { say(); return; }
    if (e === "tog") { const no = noBux(r); if (!r.b && no) { tell(ctx.accFix(no), "w"); return; } r.b = r.b ? 0 : 1; touch(r); draw(); focus(); return; }
    if (act.k === "ct" && !cd(r)) { tell(t("Договор встанет сам, когда выбран контрагент и вписана сумма."), "w"); return; }
    if (act.k === "item" && !ITEM_KINDS.includes(r.kind) && !cd(r)) { tell(t("Статья нужна только для оплаты поставщику, зарплаты и прочего расхода."), "w"); return; }
    const td = tdOf(r.id, act.k); if (!td) return; td.classList.add("cf-ed"); td.innerHTML = `<input autocomplete="off" spellcheck="false" maxlength="500">`;
    const i = td.firstChild, k = act.k; i.setAttribute("aria-label", (cols.find((c) => c.k === k) || { n: () => k }).n());
    if (e === "num") i.inputMode = "decimal"; if (e === "date") { i.inputMode = "numeric"; i.maxLength = 10; }
    const cur = e === "num" ? (dir(r) ? (r.out ? "-" : "") + String(r.in || r.out).replace(".", ctx.decimal) : "") : e === "date" ? DF.show(r.dt) : AUTO[k] ? r[AUTO[k]] || "" : k === "who" ? r.cpn || "" : k === "ct" ? ctTxt(r) : k === "item" ? itTxt(r) : (listOf(r, k).find((x) => String(x[0]) === String(r[k] || "")) || [])[1] || "";
    i.value = ch !== undefined && (e !== "date" || /\d/.test(ch)) ? ch : cur;
    ed = { r, k, e, i, was: cur, at: 0, opts: [], typed: ch !== undefined, req: 0 };
    if (e === "list" || e === "find") { i.setAttribute("role", "combobox"); i.oninput = () => { ed.at = 0; ed.typed = true; sug(); }; sug(); }
    i.focus(); if (ch === undefined || (e === "date" && i.value === cur)) i.select();
    if (e === "date") { const cal = () => DF.open(td, { value: r.dt, min: "2020-01-01", max: isoToday(), pick: (d) => { if (ed && ed.i === i) { i.value = DF.show(d); if (commit()) enterNext(); } } }); i.oninput = () => { ed.typed = true; DF.look(DF.parse(i.value, isoToday())); }; i.onclick = cal; i.addEventListener("keydown", (x) => { DF.key(x); }); if (ch === undefined) cal(); }
    i.onblur = () => setTimeout(() => { if (ed && ed.i === i) { if (commit()) { ed = null; draw(); } else cancel(); } }, 150);
  }
  const unEd = () => { ed = null; hide(); };
  const cancel = () => { unEd(); draw(); };
  const DF = window.adonaiDate;  // вид даты и календарь: assets/date-field.js
  const hide = () => { DF.close(); if (pop) { pop.remove(); pop = null; } };
  function show() {
    if (!ed) return; if (!pop) { pop = document.createElement("div"); pop.className = "cf-pop"; pop.setAttribute("role", "listbox"); document.body.appendChild(pop);
      pop.addEventListener("mousedown", (e) => { e.preventDefault(); const b = e.target.closest("[data-o]"); if (b && ed) { ed.at = +b.dataset.o; ed.pick = true; if (commit()) enterNext(); } }); }
    pop.innerHTML = ed.wait && !ed.opts.length ? `<p>${esc(t("Ищу…"))}</p>` : ed.opts.map((o, i) => `<button type="button" tabindex="-1" role="option" data-o="${i}" class="${i === ed.at ? "on" : ""}"><span>${esc(o[1])}</span><i>${esc(o[2] || "")}</i></button>`).join("") || `<p>${esc(t("Не нашлось. Проверьте буквы."))}</p>`;
    const a = ed.i.getBoundingClientRect(); pop.style.minWidth = Math.max(230, a.width) + "px"; pop.style.left = Math.max(6, Math.min(a.left, innerWidth - pop.offsetWidth - 6)) + "px";
    pop.style.top = (a.bottom + pop.offsetHeight + 8 > innerHeight && a.top > pop.offsetHeight + 8 ? a.top - pop.offsetHeight - 2 : a.bottom + 2) + "px";
  }
  function sug() {
    const q = ed.typed ? ed.i.value.trim() : "", me = ed;
    if (ed.e === "list") { const n = q.toLowerCase(); ed.opts = listOf(ed.r, ed.k).filter((o) => !n || o[1].toLowerCase().includes(n) || (ed.k === "dept" && o[2].toLowerCase().includes(n))).sort((a, b) => (n && ed.k === "dept" ? !a[1].toLowerCase().includes(n) - !b[1].toLowerCase().includes(n) : 0)).slice(0, ed.k === "dept" ? 300 : 60); if (!ed.typed) ed.at = Math.max(0, ed.opts.findIndex((o) => String(o[0]) === String(cv(ed.r, ed.k) || ""))); show(); return; }
    const my = ++ed.req; clearTimeout(ed.tm);
    ed.wait = new Promise((done) => { me.tm = setTimeout(async () => {
      let L = null; try { L = await ctx.findCp(q, in1c(me.r)); } catch (_) { L = null; }
      if (my !== me.req) return done(); me.wait = null;
      me.opts = (L || []).slice(0, 30).map((c) => [c.id, c.name, c.sub, c]); if (ed === me) show(); done();
      if (me.enter) { held = false; me.enter = false; if (ed !== me) hold = ""; else { me.pick = true; if (commit()) enterNext(); else hold = ""; } }
    }, q ? 140 : 0); }); show();
  }
  const parse = (s) => { s = String(s).replace(/[\s\u00a0]/g, "").replace(",", "."); return s === "" ? 0 : /^\d+(\.\d{1,2})?$/.test(s) && +s > 0 && +s < 1e10 ? +s : NaN; };
  const signed = (s) => { const m = /^\s*([-−–+])?(.*)$/.exec(String(s)); return { d: m[1] ? (m[1] === "+" ? "in" : "out") : "", v: parse(m[2]) }; };
  // записать правку; false — значение не подошло, поле остаётся открытым
  function commit() {
    if (!ed) return true; const { r, k, e, i, opts, at, typed, pick } = ed; let v = i.value.trim(), x = r;
    if (e === "num") { const g = signed(v); if (Number.isNaN(g.v)) { tell(t("Сумма пишется цифрами, например 1250,50."), "e"); i.select(); return false; } if (g.v !== (r.in || r.out || 0) || (g.v && g.d && g.d !== dir(r))) x = setVal(r, k, g.v, g.d); }
    else if (e === "date") { const s = v; v = DF.parse(s, isoToday()); const x1 = DF.why(s, v, "2020-01-01", isoToday()); if (x1) { tell(x1, "e"); return false; } if (v !== r.dt) { r.dt = v; touch(r); } }
    else if (e === "text") { if (v !== (r[AUTO[k]] || "")) setVal(r, k, v); }
    else if (typed && !v) setVal(r, k, k === "co" ? "none" : "");
    else if (typed || pick) { const o = opts[at]; if (o) { if (String(o[0]) !== String(cv(r, k) || "")) setVal(r, k, k === "who" ? o[0] : String(o[0]), o[3]); } else if (typed) { tell(t("«{v}» нет в справочнике.", { v }), "e"); return false; } }
    ed = null; hide(); if (x !== r) act = { id: x.id, k }; return true;
  }

  /* ---------- действия ---------- */
  const done = () => !ed || commit();
  function add() { if (!done()) return; quiet(); let r = rows.find((x) => !used(x)); if (!r) { r = blank(rows[rows.length - 1]); rows.push(r); } r.show = 1; if (whoKey()) go(r.id, whoKey(), 1); else side(r); }
  // копия — новая непроведённая строка: дата сегодня, без номера, подписей, фото и связей
  function copyInto(s, title) {
    quiet(); const n = blank(); Object.assign(n, s, { id: n.id, dt: isoToday(), auto: {} }); if (!n.desk) n.desk = "";
    const i = rows.findIndex((x) => !used(x)); rows.splice(i < 0 ? rows.length : i, 0, n); touch(n); go(n.id, "sum", 1);
    tell(!n.cp && n.kind !== "retail" ? t("Копия {no}: контрагента нет в справочнике, выберите его.", { no: title }) : !n.desk ? t("Копия {no}: та касса вам недоступна, выберите другую.", { no: title }) : t("Копия {no}: дата сегодняшняя, номер появится при проведении. Проверьте сумму.", { no: title }), !n.desk || (!n.cp && n.kind !== "retail") ? "w" : "ok");
  }
  function copyOp(o) {
    const d = o.direction, desk = ctx.desks().some((x) => x.id === o.desk_id && x.active) ? o.desk_id : "", co = o.company_id ? (coName(o.company_id) ? o.company_id : "none") : "none";
    const nm = !o.counterparty_id && desk && in1c({ desk, dt: isoToday() }) ? o.counterparty || "" : "";  // магазин или человек из один-эс без карточки
    const dept = ((refs && refs.depts) || []).find((x) => x.name === o.onec_dept), it = o.item_id || (ctx.items().find((i) => i.name_ru === o.item_name) || {}).id || "";
    copyInto({ desk, co, [d]: Number(o.amount), [d === "in" ? "out" : "in"]: undefined, cp: o.counterparty_id || (nm ? "n:" + nm : ""), cpn: o.counterparty_id ? o.counterparty || "" : nm, kind: fits(o.kind, d) ? o.kind : "", dept: dept ? dept.id : "", item: ITEM_KINDS.includes(o.kind) ? String(it) : "", purp: o.purpose || "", cmt: o.comment || "", b: o.acc === "both" ? 1 : 0, src: o.onec_no ? o.id : undefined }, ctx.noOf(o));
    const n = act && row(act.id); if (n && n.b && noBux(n)) n.b = 0;
  }
  const canCopy = (o) => !NOT_HERE.includes(o.kind);
  function copy() { if (!done()) return; const r = act && row(act.id), o = act && op(act.id); if (r && used(r)) { const s = { ...r }; delete s.err; delete s.bad; delete s.saved; delete s.wait; copyInto(s, t("строки")); } else if (o && ctx.copyable(o)) ctx.copyOp(o); }
  function open() { if (!done()) return; const r = act && row(act.id), o = act && op(act.id); if (r) side(r); else if (o) ctx.openOp(o.id); }
  async function drop(r) { rows = rows.filter((x) => x !== r); dirty.delete(r.id); if (!rows.length || used(rows[rows.length - 1])) rows.push(blank(r)); act = null; rows.forEach((x) => { if (!used(x)) x.show = 0; }); draw(); focus(); try { await Api.rpc("cash_fast", { p: { action: "drop", id: r.id } }); } catch (_) { tell(t("Строка убрана здесь, но сервер не ответил. После обновления страницы она может вернуться."), "w"); } }
  function del() {
    if (ed) unEd(); const r = act && row(act.id), o = act && op(act.id); quiet();
    if (r) { if (!used(r)) { draw(); return; } drop(r); tell(t("Черновик удалён.")); return; }
    if (o && o.onec_no && !o.cancelled_at) return tell(t("Ордер {no} внесён в один-эс, удаляют его там. Здесь его можно скопировать.", { no: ctx.noOf(o) }), "i");
    if (o && !o.cancelled_at && !o.spend_request_id) ctx.cancelOp(o);
  }
  async function post(force) {
    if (busy || !done()) return; quiet(); clearTimeout(saveT);
    const U = rows.filter(used), L = U.filter(ready); U.forEach((r) => { r.bad = !ready(r); });
    if (!L.length) { draw(); const f = U[0]; if (f && !act) act = { id: f.id, k: "sum" }; draw(); tell(t("Нет готовых строк: розовые ячейки надо заполнить."), "e"); return; }
    busy = true; tools(); tell(t("Провожу…"), "");
    let res = null; try { res = await Api.rpc("cash_fast", { p: { action: "post", force: !!force, rows: L.map(pack) } }); } catch (e) { busy = false; L.forEach((r) => dirty.add(r.id)); tell(/fetch|network|timeout/i.test(String(e && e.message)) ? t("Сервер не ответил. Нажмите «Провести» ещё раз: второго ордера не будет.") : ctx.errText(e), "e"); tools(); return; }
    busy = false; L.forEach((r) => { r.saved = 1; dirty.delete(r.id); });
    if (res && res.low) { const l = res.low[0]; ask = { q: t("В кассе «{d}» не хватит {s} на расход {a}. Всё равно провести?", { d: l.desk, s: money(l.short), a: money(l.sum) }), y: t("Провести"), f: () => post(true) }; note = null; act = { id: l.id, k: "sum" }; draw(); return; }
    const ok = ((res && res.rows) || []).filter((x) => x.op || x.wait), er = ((res && res.rows) || []).filter((x) => x.err);
    er.forEach((x) => { const r = row(x.id); if (r) { r.bad = true; r.err = x.err === "draft_gone" ? t("Эту строку уже удалили в другой вкладке.") : ctx.errText({ message: x.err, details: x.detail }); } });
    const gone = new Set(ok.map((x) => x.id)), last = L.filter((r) => gone.has(r.id)).pop(); rows = rows.filter((r) => !gone.has(r.id)); if (!rows.length || used(rows[rows.length - 1])) rows.push(blank(last));
    const old = L.filter((r) => r.dt < isoToday() && gone.has(r.id)), days = [...new Set(old.map((r) => r.dt))].sort().map((d) => d.split("-").reverse().join(".")); if (ctx.fresh) ctx.fresh(old.map((r) => ok.find((x) => x.id === r.id).wait).filter(Boolean));
    const left = U.length - ok.length; act = er.length ? { id: er[0].id, k: "note" } : null; draw();
    if (ok.length) await ctx.refresh();
    if (!er.length || ok.length) tell(ok.length ? (res.wait ? t("Записано: {n}. Ждут один-эс: {w}, уже слились с такими же: {p}.", { n: ok.length, w: res.wait - res.paired, p: res.paired }) : t("Проведено документов: {n}.", { n: ok.length })) + (days.length ? " " + t("Прошлым числом: {d}.", { d: days.join(", ") }) : "") + (left ? " " + t("Осталось строк: {n}, они ждут вверху.", { n: left }) : "") : "", left ? "w" : "ok");
    if (er.length && !ok.length) say(); draw();
  }

  /* ---------- та же строка формой: телефон и редкие поля ---------- */
  function side(r) {
    const F = [["tm", t("Дата")], ["who", t("Контрагент")], ["sum", t("Сумма")], ["ct", t("Договор")], ["kind", t("Вид операции")], ["desk", t("Касса")], ["co", t("Организация")], ["dept", t("Подразделение")], ["item", t("Статья")], ["purpose", t("Назначение")], ["comment", t("Комментарий")]];
    const val = (k) => k === "tm" ? r.dt : k === "who" ? r.cpn || "" : AUTO[k] ? r[AUTO[k]] || "" : r.in || r.out ? String(r.in || r.out).replace(".", ctx.decimal) : "";
    // на телефонной цифровой клавиатуре минуса нет, поэтому рядом с суммой две кнопки
    const seg = () => ["in", "out"].map((d) => `<button type="button" data-d="${d}" class="${(dir(r) || sd) === d ? "on" : ""}">${esc(d === "in" ? t("Приход") : t("Расход"))}</button>`).join(""); let sd = dir(r) || "in", touched = false;
    const opts = (k) => (cv(r, k) ? [] : [["", t("Выберите"), ""]]).concat(listOf(r, k).filter((o) => o[0] !== "" || r[k])).map((o) => `<option value="${esc(o[0])}"${String(o[0]) === String(cv(r, k) || "") ? " selected" : ""}>${"\u2003".repeat(o[3] || 0)}${esc(o[1])}</option>`).join("");
    const noFld = (k) => k === "item" ? !ITEM_KINDS.includes(r.kind) && !cd(r) : k === "ct" && !cd(r);
    const h = () => `<h2 class="d-title">${esc(t("Новая строка"))}</h2><form class="cf" id="cfSide" autocomplete="off">${F.map(([k, n]) => `<div class="field${noFld(k) ? " hidden" : ""}"><label for="cfs-${k}">${esc(n)}</label>${EDIT[k] === "list" ? `<select class="select input" id="cfs-${k}" data-s="${k}" data-native>${opts(k)}</select>`
      : `<div class="${k === "sum" ? "cf-sum" : "cp-pick"}"><input class="input${EDIT[k] === "num" ? " num" : ""}" id="cfs-${k}" data-s="${k}" ${k === "tm" ? `type="date" max="${isoToday()}"` : EDIT[k] === "num" ? `inputmode="decimal"` : `maxlength="500"`} value="${esc(val(k))}">${k === "sum" ? `<div class="seg seg-sm" id="cfsDir">${seg()}</div>` : ""}</div>`}</div>`).join("")}<p class="cf-msg" id="cfSideMsg"></p><div class="d-actions"><button class="btn btn-primary" type="submit">${esc(t("Готово"))}</button><button class="btn" type="button" data-x>${esc(t("Удалить"))}</button></div></form>`;
    const paintSide = () => {
      const f = $("#cfSide"); if (!f) return;
      ctx.miniSug($("#cfs-who"), async (q) => ctx.findCp(q, in1c(r)), (c) => { setVal(r, "who", c.id, c); $("#cfs-who").value = c.name; Promise.resolve(r.wait).then(again); again(); }, (c) => ({ name: c.name, sub: c.sub }));
      f.onchange = (e) => {
        const k = e.target.dataset.s; if (!k) return; let v = e.target.value.trim();
        if (k === "who") { if (v !== (r.cpn || "")) { if (!v) setVal(r, "who", ""); else { e.target.value = r.cpn || ""; msg(t("Выберите контрагента из списка.")); } } return; }
        if (EDIT[k] === "num") { const g = signed(v); if (Number.isNaN(g.v)) { msg(t("Сумма пишется цифрами, например 1250,50.")); e.target.focus(); return; } setVal(r, k, g.v, g.d || (touched ? sd : "")); }
        else if (k === "tm") { if (v >= "2020-01-01" && v <= isoToday()) { r.dt = v; touch(r); } else { msg(v > isoToday() ? t("Дата не может быть позже сегодняшней.") : t("Проверьте дату: день, месяц и год целиком.")); return; } } else setVal(r, k, v);
        msg(""); again();
      };
      $("#cfsDir").onclick = (e) => { const b = e.target.closest("[data-d]"); if (!b) return; sd = b.dataset.d; touched = true; const g = signed($("#cfs-sum").value); if (g.v) setVal(r, "sum", g.v, sd); again(); };
      f.onsubmit = (e) => { e.preventDefault(); if (document.activeElement) document.activeElement.blur(); ctx.closeDrawer(true); act = { id: r.id, k: "sum" }; draw(); };
      $("[data-x]", f).onclick = () => { ctx.closeDrawer(true); act = { id: r.id, k: "sum" }; del(); };
      need1();
    };
    const need1 = () => { const nd = used(r) ? need(r) : []; ["who", "kind", "desk"].forEach((k) => { const x = $("#cfs-" + k); if (x) x.classList.toggle("cf-need", nd.includes(k)); }); };
    const msg = (x) => { const m = $("#cfSideMsg"); if (m) { m.textContent = x; m.className = "cf-msg" + (x ? " e" : ""); } };
    // обновить остальные поля на месте: то, в котором сейчас пишут, не трогаем
    const again = () => {
      if (!$("#cfSide")) return; if (dir(r)) sd = dir(r); $("#cfsDir").innerHTML = seg();
      F.forEach(([k]) => { const e = $("#cfs-" + k); if (!e || e === document.activeElement) return; if (EDIT[k] === "list") e.innerHTML = opts(k); else e.value = val(k); });
      ["item", "ct"].forEach((k) => $("#cfs-" + k).closest(".field").classList.toggle("hidden", noFld(k))); need1();
    };
    ctx.openDrawer(h()); DF.field($("#cfs-tm"), { min: "2020-01-01", hold: 1 }); paintSide(); again1 = again;
  }

  /* ---------- меню правой кнопки: сначала привычные команды один-эс, отборы ниже отдельным блоком ---------- */
  function menu(td) {
    const r = act && row(act.id), o = act && op(act.id), L = [], can = ctx.can(); const it = (label, val, run) => L.push({ label, val, run });
    if (can) { it(t("Добавить"), "Ins", add); if (r ? used(r) : o && ctx.copyable(o)) it(t("Копировать"), "F9", copy); }
    if (r || o) it(t("Открыть"), "F2", open);
    if (can) { if (r ? used(r) : o && !o.cancelled_at && !o.spend_request_id && !o.onec_no) it(t("Удалить"), "Del", del); if (rows.some(ready)) { L.push({ sep: true }); it(t("Провести готовые: {n}", { n: rows.filter(ready).length }), "", () => post()); } }
    const f = o && ctx.valFilter(o, act.k); if (f || ctx.anyFlt() || ctx.history().length) L.push({ sep: true });
    if (f) it(t("Отобрать: {x}", { x: f.label }), String(f.val).slice(0, 26), f.run); const lk = ctx.linkFilter(o); if (lk) it(lk.label, "", lk.run);
    if (ctx.anyFlt()) it(t("Снять отбор"), "", ctx.offFlt); if (ctx.history().length) it(t("История отборов"), "", () => { const q = td.isConnected ? td.getBoundingClientRect() : { left: innerWidth / 3, bottom: innerHeight / 3 }; hist(q.left, q.bottom); });
    return L;
  }
  const hist = (x, y) => ctx.menuOpen(x, y, [{ head: t("История отборов") }, ...ctx.history().map((h) => ({ label: h.label, run: h.run }))]);

  /* ---------- события ---------- */
  function wire() {
    const g = wrap(); if (!g) return; g.tabIndex = 0; let press = null;
    g.addEventListener("mousedown", (e) => {
      if (e.target.closest("th, [data-chk]") || e.target.tagName === "INPUT" || e.button) return; const td = e.target.closest("td[data-k]"); if (!td || td.closest("#cwBody")) return; e.preventDefault();
      const x = td.closest("tr"), id = x.dataset.dr || "o" + x.dataset.op, k = td.dataset.k; if (!done()) return; quiet();
      if (x.dataset.dr && EDIT[k] && (k !== "b" || !phone())) return go(id, k, 1);
      if (x.dataset.dr) { go(id, k); if (phone()) side(row(id)); return; }
      // Записанный ордер: щелчок выбирает строку («Копировать», «Удалить»), ордер открывает click: иначе это же касание попадало в фон и закрывало его.
      // Таблицу под пальцем не двигаем и помним, где нажали: сдвиг между нажатием и отпусканием терял открытие
      press = { op: Number(x.dataset.op), k, x: e.clientX, y: e.clientY }; act = { id, k }; draw(); focus();
    });
    g.addEventListener("click", (e) => {
      const p = press, x = e.target.closest("tr[data-op]"), td = e.target.closest("td[data-k]"); press = null; if (e.target.closest("th, [data-chk], #cfBody, #cwBody")) return;
      const at = p && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 10 ? p : !p && x && td ? { op: Number(x.dataset.op), k: td.dataset.k } : null;
      if (at && (["no", "doc"].includes(at.k) || phone())) ctx.openOp(at.op);
    });
    g.addEventListener("dblclick", (e) => { const x = e.target.closest("tr[data-op]"), td = e.target.closest("td[data-k]"); if (x && td && !["no", "doc"].includes(td.dataset.k)) ctx.openOp(Number(x.dataset.op)); });
    g.addEventListener("scroll", () => { if (ed && pop) show(); }, { passive: true });
    const b = $("#cfBar"); if (b && !b.dataset.w) {
      b.dataset.w = 1; b.addEventListener("mousedown", (e) => e.preventDefault());
      b.onclick = (e) => { const x = e.target.closest("[data-cf-b]"); if (!x || x.disabled) return; const k = x.dataset.cfB; if (k !== "del" && !done()) return; const q = x.getBoundingClientRect();
        ({ add, copy, open, del, post: () => post(), val: () => { const f = op(act && act.id) && ctx.valFilter(op(act.id), act.k); if (f) f.run(); }, off: ctx.offFlt, own: ctx.ownFlt, hist: () => hist(q.left, q.bottom + 4) })[k](); };
      const m = $("#cfMsg"); if (m) m.onclick = (e) => {
        const x = e.target.closest("[data-cf-m]"); if (!x) return; const k = x.dataset.cfM, r = act && row(act.id);
        if (k === "y") { const f = ask.f; ask = null; f(); } else if (k === "n") { ask = null; draw(); }
        else if (r) { if (k === "org") { r.co = conflict(r).company_id; delete r.auto.co; } else if (k === "flip") setVal(r, "sum", r.in || r.out, r.in ? "out" : "in"); else r.okorg = 1; touch(r); draw(); focus(); }
      };
    }
    if (!wired) { wired = true; if (window.AdonaiRefresh) window.AdonaiRefresh.keep(() => !!dirty.size && saveBad); document.addEventListener("keydown", keys); addEventListener("pagehide", () => { if (dirty.size) flush(); }); addEventListener("beforeunload", (e) => { if (dirty.size && saveBad) { e.preventDefault(); e.returnValue = ""; } }); }
    marks(); tools(); say();
    // журнал дозагрузился, пока человек печатал: возвращаем ту же ячейку с тем же текстом
    const w = keep; keep = null;
    if (w && row(w.id) && EDIT[w.k] !== "tog") { act = { id: w.id, k: w.k }; start(w.typed ? w.v : undefined); if (ed && w.typed && ed.e === "date") ed.i.value = w.v; }
  }
  function keys(e) {
    if (!wrap() || ctx.drawerOpen() || $("#cMenu") || $("#cPick") || e.defaultPrevented) return;
    const K = e.key, a = document.activeElement, mine = ed ? a === ed.i : a === wrap(), free = a === document.body || mine || !!(a && a.closest && a.closest("#cfBar"));
    if (!free) return;
    if (K === "Insert" && ctx.can()) { e.preventDefault(); return add(); }
    if (K === "F9" && !e.shiftKey) { e.preventDefault(); return copy(); }
    if ((e.ctrlKey || e.metaKey) && K === "Enter" && ctx.can()) { e.preventDefault(); return post(); }
    if (held && !e.ctrlKey && !e.metaKey && !e.altKey && (K.length === 1 || K === "Enter" || K === "Backspace")) { e.preventDefault(); hold = K === "Backspace" ? hold.slice(0, -1) : hold + (K === "Enter" ? "\n" : K); return; }
    if (ed) {
      if (K === "Escape") { e.preventDefault(); cancel(); return focus(); }
      const L = ed.e === "list" || ed.e === "find";
      if (L && (K === "ArrowDown" || K === "ArrowUp")) { e.preventDefault(); const n = ed.opts.length; if (n) { ed.at = (ed.at + (K === "ArrowDown" ? 1 : n - 1)) % n; ed.pick = true; show(); const b = pop && $(".on", pop); if (b) b.scrollIntoView({ block: "nearest" }); } return; }
      if (K === "Enter") { e.preventDefault(); enter(); return; }
      if (K === "Tab") { e.preventDefault(); if (ed.wait && ed.typed) { ed.enter = true; return; } if (commit()) tabStep(e.shiftKey); return; }
      if (!L && ed.e !== "date" && (K === "ArrowDown" || K === "ArrowUp")) { e.preventDefault(); if (commit()) step(0, K === "ArrowDown" ? 1 : -1); }
      return;
    }
    if (!mine) return;
    if (!act) { if (/^Arrow|^Enter$/.test(K)) { e.preventDefault(); const f = allIds()[0]; if (f) go(f, sumKey() || cols[0].k); } return; }
    const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[K]; if (mv) { e.preventDefault(); quiet(); return step(...mv); }
    const r = row(act.id);
    if (K === "Home" || K === "End") { e.preventDefault(); const I = allIds(); return go(K === "Home" ? I[0] : I[I.length - 1], act.k); }
    if (K === "Enter" || K === "F2") { e.preventDefault(); if (K === "Enter" && r && EDIT[act.k] && ctx.can()) return go(act.id, act.k, 1); if (r && EDIT[act.k]) return start(); return open(); }
    if (K === "Tab" && r) { e.preventDefault(); return tabStep(e.shiftKey); }
    if (K === "Escape") { quiet(); return draw(); }
    if (!ctx.can()) return;
    if (K === "Delete" || (K === "Backspace" && !r)) { e.preventDefault(); return del(); }
    if (K.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); if (r) start(K === " " ? undefined : K); }
  }
  return { load, html, bar, wire, copyOp, canCopy, menu, select: (id, k) => { act = { id, k }; draw(); }, act: () => act, depts: () => (refs || {}).depts || [], sums: () => { const U = rows.filter(used); return U.length ? { n: U.length, s: U.reduce((a, r) => a + (r.in || 0) - (r.out || 0), 0) } : null; }, stop: () => { keep = ed && { id: ed.r.id, k: ed.k, v: ed.i.value, typed: ed.typed || ed.i.value !== ed.was }; ed = null; hide(); }, rowsForTest: () => rows };
};
