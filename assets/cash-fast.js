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
  const pack = (r) => { const d = {}; ["dt", "desk", "in", "out", "cp", "cpn", "kind", "co", "dept", "item", "purp", "cmt", "b", "okorg", "src", "auto"].forEach((k) => { if (r[k] !== undefined && r[k] !== "" && r[k] !== null) d[k] = r[k]; }); return { id: r.id, data: d }; };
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
    rows.filter((r) => !used(r)).forEach((r) => { if (!r.desk) Object.assign(r, blank()); });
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
  }
  async function hint(r) {
    const id = String(r.cp || ""); if (!id) return;
    if (!hints.has(id)) { try { hints.set(id, (await Api.rpc("cash_fast", { p: { action: "hint", cp: id } })) || {}); } catch (_) { return; } }
    if (String(r.cp) !== id || !rows.includes(r)) return;
    fill(r); touch(r); paint(r); say();
  }
  function setVal(r, k, v, extra) {
    r.auto = r.auto || {}; delete r.auto[k];
    if (k === "sum") { // минус — расход, плюс — приход; без знака направление прежнее, по виду операции или по контрагенту
      const own = r.kind && !r.auto.kind ? (fits(r.kind, "in") ? "in" : "out") : "", d = extra || dir(r) || own || "in";
      if (extra || own) delete r.auto.dir; else if (!dir(r)) r.auto.dir = 1;
      r.in = r.out = undefined; if (v) r[d] = v; else delete r.auto.dir;
      if (v && r.kind && !fits(r.kind, d)) r.kind = "";
      fill(r);
    } else if (k === "who") { r.cp = v || ""; r.cpn = extra ? extra.name : ""; r.cpk = extra ? extra.kind : ""; delete r.auto.who; fill(r); if (v) r.wait = hint(r); }
    else {
      r[AUTO[k] || k] = v; if (k === "purpose") delete r.auto.purp;
      if (k === "co") r.okorg = 0;
      if (k === "desk") { r.okorg = 0; if (!r.co || r.auto.co) { r.co = coOfDesk(v); r.auto.co = 1; } }
      if (k === "kind" && v && dir(r)) { delete r.auto.dir; if (!fits(v, dir(r))) flip(r); }
      if (k === "kind" && !ITEM_KINDS.includes(v)) r.item = "";
      if ((k === "desk" || k === "co") && r.b && noBux(r)) r.b = 0;
    }
    touch(r); return r;
  }
  const noBux = (r) => { const d = deskOf(r.desk); return !d || !d.company_id ? "desk_no_company" : r.co !== d.company_id ? "desk_other_company" : ""; };

  /* ---------- ячейки черновика: вид, как их показывает журнал, и чем они правятся ---------- */
  const EDIT = { b: "tog", tm: "date", desk: "list", sum: "num", who: "find", kind: "list", co: "list", dept: "list", item: "list", purpose: "text", comment: "text" };
  const AUTO = { purpose: "purp", comment: "cmt" };
  const listOf = (r, k) => k === "desk" ? ctx.desks().filter((d) => d.active).map((d) => [d.id, d.name, (deskRef(d.id) || {}).ledger === "1c" ? t("ведётся в один-эс") : d.company || ""])
    : k === "kind" ? (dir(r) === "out" ? ["out", "in"] : ["in", "out"]).flatMap((d) => kindsOf(d).map((x) => [x[0], x[1], d === "in" ? t("приход") : t("расход")]))
    : k === "co" ? [...(r.op && r.op.onec_no && ctx.companies().some((c) => c.name === "МК") ? [] : [["none", t("МК"), ""]]), ...ctx.companies().map((c) => [c.id, c.name, ""])]
    : k === "dept" ? [["", t("без подразделения"), ""], ...((refs && refs.depts) || []).map((d) => [d.id, d.name, ""])]
    : [["", t("без статьи"), ""], ...ctx.items().filter((i) => i.active).map((i) => [String(i.id), ctx.itemName(i), ""])];
  function cell(r, k) {
    switch (k) {
      case "u": {  // у черновика вместо галочки значок: заполнен или нет
        const s = !used(r) ? t("Новая строка") : ready(r) ? t("Готова к проведению") : t("Черновик"); return [`<span class="cf-st${used(r) ? ready(r) ? " rdy" : " dr" : ""}"></span>`, s]; }
      case "b": return r.b ? [`<span class="jg-ok">✓</span>`, t("Бухгалтерский и управленческий учёт")] : ["", ""];
      case "tm": { const s = ctx.fmtD(r.dt); return [esc(s), s]; }
      case "no": return used(r) ? [esc(t("черновик")), t("Номер появится при проведении")] : ["", ""];
      case "ct": return used(r) ? [`<span class="faint">${esc(t("сам"))}</span>`, t("Договор подставится сам при проведении, потом его можно поменять здесь же.")] : ["", ""];
      case "doc": { const s = r.in ? t("ПКО") : r.out ? t("РКО") : ""; return [esc(s), s]; }
      case "sum": { const s = r.in ? "+" + money(r.in) : r.out ? "−" + money(r.out) : ""; return [`<b class="${r.out ? "out-text" : "in-text"}">${esc(s)}</b>`, s]; }
      default: { const s = k === "desk" ? (deskOf(r.desk) || {}).name || "" : k === "who" ? r.cpn || "" : k === "kind" ? KIND_NAME[r.kind] || "" : k === "co" ? coName(r.co) : k === "dept" ? deptName(r.dept) : k === "item" ? itemName(r.item) : AUTO[k] ? r[AUTO[k]] || "" : k === "note" ? r.err || "" : ""; return [esc(s), s]; }
    }
  }
  const tr = (r) => {
    const nd = used(r) ? need(r) : [], cf = used(r) && conflict(r) ? "co" : "";
    return `<tr class="cf-r${r.bad ? " cf-bad" : ""}${act && act.id === r.id ? " jg-sel" : ""}" data-dr="${esc(r.id)}">${cols.map((c) => {
      const [h, txt] = cell(r, c.k);
      return `<td class="jg-${c.k}${c.al ? " jg-" + c.al : ""}${nd.includes(c.k) ? " cf-need" : ""}${cf === c.k ? " cf-conf" : ""}${(r.auto || {})[AUTO[c.k] || c.k] && txt ? " cf-auto" : ""}${act && act.id === r.id && act.k === c.k ? " cf-act" : ""}" data-k="${c.k}"${txt ? ` title="${esc(txt)}"` : ""}>${h}</td>`;
    }).join("")}<td class="jg-fill"></td></tr>`;
  };
  const body = () => rows.map(tr).join("");
  const html = (c) => { cols = c; return ctx.can() ? `<tbody id="cfBody">${body()}</tbody>` : ""; };
  // перерисовать только черновики; открытую правку не трогаем
  function draw() { if (ed) return tools(); const b = $("#cfBody"); if (b) b.innerHTML = body(); marks(); tools(); say(); }
  function paint(r) { if (ed && ed.r === r) return; const e = $(`#cfBody tr[data-dr="${r.id}"]`); if (e) { const x = document.createElement("tbody"); x.innerHTML = tr(r); e.replaceWith(x.firstElementChild); } tools(); }
  const marks = () => { $$("#cGrid tr[data-op]").forEach((e) => { const on = !!act && act.id === "o" + e.dataset.op; e.classList.toggle("jg-sel", on); $$("td.cf-act", e).forEach((x) => x.classList.remove("cf-act")); if (on) { const c = $(`td[data-k="${act.k}"]`, e); if (c) c.classList.add("cf-act"); } }); };

  /* ---------- кнопки и строка сообщений ---------- */
  const bar = () => ctx.can() ? `<div class="cf-bar" id="cfBar">${[["add", t("+ Строка"), "Ins"], ["copy", t("Копировать"), "F9"], ["open", t("Открыть"), "F2"], ["del", t("Удалить"), "Del"]].map(([k, n, h]) => `<button type="button" class="btn btn-sm" data-cf-b="${k}">${esc(n)} <kbd>${h}</kbd></button>`).join("")}
      <button type="button" class="btn btn-sm btn-primary" data-cf-b="post">${esc(t("Провести"))}</button><span class="cf-sep"></span>${fbtns()}</div><div class="cf-msg" id="cfMsg" role="status" aria-live="polite"></div>` : `<div class="cf-bar" id="cfBar"><button type="button" class="btn btn-sm" data-cf-b="open">${esc(t("Открыть"))} <kbd>F2</kbd></button>${fbtns()}</div>`;
  const fbtns = () => `<button type="button" class="btn btn-sm" data-cf-b="val" title="${esc(t("Нажмите на ячейку, потом сюда"))}">${esc(t("Отбор по ячейке"))}</button><button type="button" class="btn btn-sm" data-cf-b="hist">${esc(t("История отборов"))}</button><button type="button" class="btn btn-sm" data-cf-b="own" title="${esc(t("Ордера, где на сайте поменяли контрагента, организацию или назначение, а в один-эс стоит другое"))}">${esc(t("Отличия от один-эс"))}</button><button type="button" class="btn btn-sm" data-cf-b="off">${esc(t("Снять отбор"))}</button>`;
  function tools() {
    const b = (k) => $(`#cfBar [data-cf-b="${k}"]`); if (!$("#cfBar")) return;
    const r = act && row(act.id), o = act && op(act.id), n = rows.filter(ready).length, set = (k, off) => { const e = b(k); if (e) e.disabled = !!off; };
    const p = b("post"); if (p) { p.textContent = n ? t("Провести готовые: {n}", { n }) : t("Провести"); p.disabled = busy || !rows.some(used); }
    set("copy", !(r ? used(r) : o && ctx.copyable(o))); set("open", !(r || o)); set("del", !(r ? used(r) : o && !o.cancelled_at && !o.spend_request_id)); set("val", !(o && ctx.valFilter(o, act.k)));
    set("off", !ctx.anyFlt()); set("hist", !ctx.history().length);
  }
  const tell = (x, c) => { note = { x, c: c || "ok" }; say(); };
  const quiet = () => { note = null; ask = null; untip(); };
  // ответ рядом с самой ячейкой: строку вверху легко не заметить. Почему закрыто и кнопка, которая открывает ордер
  let tipEl = null; const untip = () => { if (tipEl) { tipEl.remove(); tipEl = null; } };
  function tip(td, x, o) {
    untip(); if (!td) return; tipEl = document.createElement("div"); tipEl.className = "cf-tip"; tipEl.innerHTML = `<span>${esc(x)}</span><button type="button" class="btn btn-sm btn-primary">${esc(t("Открыть ордер"))}</button>`;
    document.body.appendChild(tipEl); $("button", tipEl).onclick = () => { untip(); ctx.openOp(o.id); };
    const a = td.getBoundingClientRect(), h = tipEl.offsetHeight; tipEl.style.left = Math.max(6, Math.min(a.left, innerWidth - tipEl.offsetWidth - 6)) + "px"; tipEl.style.top = (a.bottom + h + 8 > innerHeight ? a.top - h - 4 : a.bottom + 4) + "px";
  }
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
    } else h = esc(phone() ? t("Нажмите на ячейку, впишите сумму и выберите контрагента. Остальное подставится.") : t("Щёлкните по жёлтой ячейке и впишите своё. Щелчок по номеру открывает ордер. Новая строка: сумма (расход с минусом), Enter, первые буквы контрагента, Enter."));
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
  const allIds = () => [...rows.map((r) => r.id), ...$$("#cGrid tr[data-op]").map((e) => "o" + e.dataset.op)];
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
  const sumKey = () => (cols.some((c) => c.k === "sum") ? "sum" : "");
  function nextRow(r) { let n = rows[rows.indexOf(r) + 1]; if (!n) { n = blank(r); rows.push(n); } else if (!used(n)) { Object.assign(n, { desk: r.desk, dt: r.dt, b: r.b, co: r.co, auto: { co: 1 } }); } go(n.id, sumKey() || cols[0].k, !!sumKey()); }
  // Enter: следующее незаполненное поле, а если строка готова — новая строка
  async function enterNext() {
    const r = row(act.id); if (!r) { draw(); return focus(); }  // после правки ордера остаёмся на его ячейке
    if (r.cp && !r.kind && r.wait) { const w = r.wait; r.wait = null; draw(); focus(); await w; if (!act || act.id !== r.id || ed) return; }
    if (conflict(r)) return go(r.id, "co");
    const nd = need(r), k = ["sum", "who", "kind", "desk"].find((x) => nd.includes(x));
    if (k) { if (cols.some((c) => c.k === k)) go(r.id, k, 1); else side(r); } else nextRow(r);
  }

  /* ---------- правка в ячейке ---------- */
  function start(ch) {
    let r = row(act.id); const e = EDIT[act.k]; quiet();
    if (!r) { const o = op(act.id); if (!o) return; const no = locked(o, act.k); if (no || !ctx.can()) { const x = ctx.can() ? no : t("У вас просмотр: менять ордера может тот, у кого есть право «меняет»."); if (ctx.can()) tell(x, "i"); tip(tdOf(act.id, act.k), x, o); return; } if (saving) return; r = asRow(o);
      if (act.k === "b") { const w = noBux(r); if (o.acc !== "both" && w) { tell(ctx.accFix(w), "w"); return; } askSign(o, "b", o.acc === "both" ? "mgmt" : "both", o.acc, o.acc === "both" ? t("Убрать {no} из бухгалтерского учёта?", { no: ctx.noOf(o) }) : t("Провести {no} и по бухгалтерскому учёту?", { no: ctx.noOf(o) })); say(); return; } }
    if ((!e && !(r.op && act.k === "ct")) || busy) { say(); return; }
    if (e === "tog") { const no = noBux(r); if (!r.b && no) { tell(ctx.accFix(no), "w"); return; } r.b = r.b ? 0 : 1; touch(r); draw(); focus(); return; }
    if (act.k === "item" && !r.op && !ITEM_KINDS.includes(r.kind)) { tell(t("Статья нужна только для оплаты поставщику, зарплаты и прочего расхода."), "w"); return; }
    const e0 = act.k === "ct" ? "list" : e; const td = tdOf(r.id, act.k); if (!td) return; const back = td.innerHTML, seen = td.textContent.trim(); td.classList.add("cf-ed"); td.innerHTML = `<input autocomplete="off" spellcheck="false" maxlength="500">`;
    const i = td.firstChild, k = act.k; i.setAttribute("aria-label", (cols.find((c) => c.k === k) || { n: () => k }).n());
    if (e === "num") i.inputMode = "decimal"; if (e === "date") { i.type = "date"; i.max = isoToday(); }
    const far = r.op && (k === "ct" || k === "item");  // список зависит от ордера: договоры контрагента, статьи один-эс или сайта
    const cur = far ? (k === "ct" ? r.op.contract && ctx.ctName(r.op) : r.op.item_name) || "" : e === "num" && r.op ? String(r.in || r.out).replace(".", ctx.decimal) : e === "num" ? (dir(r) ? (r.out ? "-" : "") + String(r.in || r.out).replace(".", ctx.decimal) : "") : e === "date" ? r.dt : AUTO[k] ? r[AUTO[k]] || "" : k === "who" ? r.cpn || "" : (listOf(r, k).find((x) => String(x[0]) === String(r[k] || "")) || [])[1] || "";
    i.value = ch !== undefined && e !== "date" ? ch : cur; if (!cur && r.op) i.placeholder = seen;  // контрагент без карточки в справочнике: имя остаётся видно
    
    ed = { r, k, e: e0, i, was: cur, at: 0, opts: [], typed: ch !== undefined, req: 0, back, far };
    if (r.op) tell(r.op.onec_no && OWN.includes(k) ? (r.op.own && k in r.op.own ? t("В один-эс стоит: {x}.", { x: ctx.ownTxt(r.op, k) }) + " " : "") + t("Enter — записать, Esc — оставить как было. Меняется только на сайте, в один-эс останется прежнее.") : t("Enter — записать, Esc — оставить как было. Ордер получит пометку «изменён»."), "");
    if (far) farOpts(ed);
    if (e0 === "list" || e0 === "find") { i.setAttribute("role", "combobox"); i.oninput = () => { ed.at = 0; ed.typed = true; sug(); }; sug(); }
    i.focus(); if (ch === undefined && e !== "date") i.select();
    i.onblur = () => setTimeout(() => { if (ed && ed.i === i) { if (commit()) { ed = null; draw(); } else cancel(); } }, 150);
  }
  async function farOpts(me) {
    me.wait = true; let j = null, bad = "";
    try { j = await Api.rpc("cash_cell", { p: { action: "opts", id: me.r.op.id, field: me.k } }); } catch (e) { bad = ctx.errText(e); }
    if (ed !== me) return; me.wait = null; if (!j) { cancel(); tell(bad, "e"); return; }
    me.r[me.k] = j.cur || ""; me.list = [["", me.k === "ct" ? t("без договора") : t("без статьи"), ""], ...(j.list || [])];
    if (me.k === "ct" && !(j.list || []).length) { cancel(); tell(t("У этого контрагента нет договоров с этой организацией."), "w"); return; }
    sug(); if (me.enter) { me.enter = false; me.pick = true; if (commit()) enterNext(); }
  }
  /* ---------- правка проведённого ордера: одно поле, сервер помечает ордер «изменён» ---------- */
  const OPF = { tm: "dt", sum: "sum", kind: "kind", b: "acc", who: "cp", ct: "ct", purpose: "purp", comment: "cmt", co: "co", item: "item", dept: "dept" }; let saving = false;
  const asRow = (o) => ({ id: "o" + o.id, op: o, kind: o.kind, dt: ctx.day(o.op_at), desk: o.desk_id, [o.direction]: Number(o.amount), sum: Number(o.amount), acc: o.acc, cp: o.counterparty_id || "", cpn: o.counterparty_id ? o.counterparty || "" : "", co: o.company_id || "none", item: o.item_id ? String(o.item_id) : "", ct: o.contract_1c || "", dept: o.dept_1c || "", purp: o.purpose || "", cmt: o.comment || "" });
  const OWN = ["who", "co", "purpose"];  // у ордера из один-эс это меняется поверх него: обмен правку не стирает, прежнее значение видно
  const CTK = ["buyer", "supplier_return", "loan_in", "loan_return", "supplier", "buyer_refund", "loan_out"];  // виды с договором, как на сервере
  // почему эту ячейку нельзя поменять здесь; пусто — можно
  function locked(o, k) {
    const mv = ["to_desk", "from_desk"].includes(o.kind), bk = ["to_bank", "from_bank"].includes(o.kind);
    if (["no", "doc"].includes(k)) return t("Щёлкните по номеру: откроется весь ордер.");
    if (k === "desk") return o.onec_no ? t("Это поле приходит из один-эс, здесь оно закрыто. Меняются жёлтые ячейки.") : t("Касса у проведённого ордера не меняется: отмените его и внесите в другой кассе.");
    if (!OPF[k]) return t("Эта колонка считается сама.");
    if (o.cancelled_at) return t("Документ отменён.");
    if (o.onec_no) {
      if (k === "comment") return "";
      if (OWN.includes(k)) return o.bank_tx_id || o.auto ? t("Ордер связан с выпиской банка: здесь меняется только комментарий.") : k !== "purpose" && (mv || bk) ? t("У перемещения и операций с банком контрагент и организация не меняются.") : "";
      if (k === "dept" && !mv && !o.fix_dept || k === "item" && !o.fix_item && ITEM_KINDS.includes(o.kind)) return "";
      if (k === "item" && !o.fix_item) return t("Статья нужна только для оплаты поставщику, зарплаты и прочего расхода.");
      return t("Это поле приходит из один-эс, здесь оно закрыто. Меняются жёлтые ячейки.");
    }
    if ((o.bank_tx_id || o.auto) && k !== "comment") return t("Ордер связан с выпиской банка: здесь меняется только комментарий.");
    if (mv && !["tm", "sum", "purpose", "comment"].includes(k)) return t("У перемещения здесь меняются дата, сумма, назначение и комментарий.");
    if (bk && !["tm", "sum", "purpose", "comment", "dept"].includes(k)) return t("У операции с банком здесь меняются дата, сумма, подразделение, назначение и комментарий.");
    if (k === "ct" && !CTK.includes(o.kind)) return t("У этого вида операции договора нет.");
    if (k === "item" && !ITEM_KINDS.includes(o.kind) && !(o.item_1c && CTK.includes(o.kind))) return t("Статья нужна только для оплаты поставщику, зарплаты и прочего расхода.");
    return "";
  }
  const can = (o, k) => ctx.can() && !!OPF[k] && !locked(o, k);
  async function saveOp(o, k, v, was) {
    if (saving) return; saving = true; act = { id: "o" + o.id, k }; draw(); tell(t("Записываю…"), "");
    let bad = "";
    try { await Api.rpc("cash_cell", { p: { action: "set", id: o.id, field: k, value: String(v), was: String(was) } }); }
    catch (e) { bad = /fetch|network|timeout/i.test(String(e && e.message)) ? t("Сервер не ответил. Проверьте, что в ячейке, и повторите.") : ctx.errText(e); }
    await ctx.refresh(); saving = false; if (act && act.id === "o" + o.id && !ed) { draw(); focus(); }
    const n = op("o" + o.id), own = o.onec_no && OWN.includes(k);
    tell(bad || (own && n && !(n.own && k in n.own) ? t("{no}: записано, снова как в один-эс.", { no: ctx.noOf(o) }) : own && k === "who" ? t("{no}: записано на сайте. Договор, накладные и долги остаются по один-эс.", { no: ctx.noOf(o) }) : own ? t("{no}: записано на сайте, в один-эс осталось прежнее.", { no: ctx.noOf(o) }) : t("{no}: записано, ордер помечен «изменён».", { no: ctx.noOf(o) })), bad ? "e" : "ok");
  }
  // подпись стояла под другими данными — сначала вопрос; q — вопрос, который нужен и без подписи
  function askSign(o, k, v, was, q) {
    const sg = (o.signs || []).length && !["comment", "dept", "item", "ct", "b"].includes(k);
    if (!sg && !q) return saveOp(o, k, v, was);
    ask = { q: sg ? t("Ордер {no} подписан. После изменения подпись снимется. Изменить?", { no: ctx.noOf(o) }) : q, y: sg ? t("Изменить") : t("Да"), f: () => saveOp(o, k, v, was) };
  }
  function commitOp() {
    const { r, k, e, i, opts, at, typed, pick } = ed, o = r.op, was = r[OPF[k]], v0 = i.value.trim(); let v = was;
    if (ed.far && ed.wait) { unEd(); return true; }
    if (e === "text") v = v0;
    else if (e === "num") { const g = signed(v0); if (Number.isNaN(g.v) || !g.v) { tell(t("Сумма пишется цифрами, например 1250,50."), "e"); i.select(); return false; }
      if (g.d && g.d !== o.direction) { tell(t("Приход в расход так не меняется: отмените ордер и внесите новый."), "e"); return false; } v = g.v; }
    else if (e === "date") { if (!v0 || v0 > isoToday()) { tell(t("Дата не может быть позже сегодняшней."), "e"); return false; } v = v0; }
    else if (typed && !v0) { if (k === "kind") { unEd(); return true; } v = k === "co" ? "none" : ""; }
    else if (typed || pick) { const z = opts[at]; if (z) v = String(z[0]); else if (typed) { tell(t("«{v}» нет в справочнике.", { v: v0 }), "e"); return false; } }
    unEd(); if (String(v) === String(was)) return true;
    if (k === "who" && !v && (o.kind !== "retail" || o.onec_no)) { tell(t("Выберите контрагента."), "e"); return true; }
    askSign(o, k, v, was); return true;
  }
  // черновики draw() рисует заново, а ячейку проведённого ордера возвращаем как была
  const unEd = () => { if (ed && ed.r.op) { const d = ed.i.closest("td"); if (d) { d.classList.remove("cf-ed"); d.innerHTML = ed.back; } quiet(); } ed = null; hide(); };
  const cancel = () => { unEd(); draw(); };
  const hide = () => { if (pop) { pop.remove(); pop = null; } };
  function show() {
    if (!ed) return; if (!pop) { pop = document.createElement("div"); pop.className = "cf-pop"; pop.setAttribute("role", "listbox"); document.body.appendChild(pop);
      pop.addEventListener("mousedown", (e) => { e.preventDefault(); const b = e.target.closest("[data-o]"); if (b && ed) { ed.at = +b.dataset.o; ed.pick = true; if (commit()) enterNext(); } }); }
    pop.innerHTML = ed.wait && !ed.opts.length ? `<p>${esc(t("Ищу…"))}</p>` : ed.opts.map((o, i) => `<button type="button" tabindex="-1" role="option" data-o="${i}" class="${i === ed.at ? "on" : ""}"><span>${esc(o[1])}</span><i>${esc(o[2] || "")}</i></button>`).join("") || `<p>${esc(t("Не нашлось. Проверьте буквы."))}</p>`;
    const a = ed.i.getBoundingClientRect(); pop.style.minWidth = Math.max(230, a.width) + "px"; pop.style.left = Math.max(6, Math.min(a.left, innerWidth - pop.offsetWidth - 6)) + "px";
    pop.style.top = (a.bottom + pop.offsetHeight + 8 > innerHeight && a.top > pop.offsetHeight + 8 ? a.top - pop.offsetHeight - 2 : a.bottom + 2) + "px";
  }
  function sug() {
    const q = ed.typed ? ed.i.value.trim() : "", me = ed;
    if (ed.e === "list") { const n = q.toLowerCase(); if (ed.far && !ed.list) return show(); ed.opts = (ed.list || listOf(ed.r, ed.k)).filter((o) => !(ed.r.op && ed.k === "kind") || kindsOf(ed.r.op.direction).some((x) => x[0] === o[0])).filter((o) => !n || o[1].toLowerCase().includes(n)).slice(0, 60); if (!ed.typed) ed.at = Math.max(0, ed.opts.findIndex((o) => String(o[0]) === String(ed.r[ed.k] || ""))); show(); return; }
    const my = ++ed.req; clearTimeout(ed.tm);
    ed.wait = new Promise((done) => { me.tm = setTimeout(async () => {
      let L = null; try { L = await ctx.findCp(q, !me.r.op && in1c(me.r)); } catch (_) { L = null; }
      if (my !== me.req) return done(); me.wait = null;
      me.opts = (L || []).slice(0, 30).map((c) => [c.id, c.name, c.sub, c]); if (ed === me) show(); done();
      if (ed === me && me.enter) { me.enter = false; me.pick = true; if (commit()) enterNext(); }
    }, q ? 140 : 0); }); show();
  }
  const parse = (s) => { s = String(s).replace(/[\s\u00a0]/g, "").replace(",", "."); return s === "" ? 0 : /^\d+(\.\d{1,2})?$/.test(s) && +s > 0 && +s < 1e10 ? +s : NaN; };
  const signed = (s) => { const m = /^\s*([-−–+])?(.*)$/.exec(String(s)); return { d: m[1] ? (m[1] === "+" ? "in" : "out") : "", v: parse(m[2]) }; };
  // записать правку; false — значение не подошло, поле остаётся открытым
  function commit() {
    if (!ed) return true; if (ed.r.op) return commitOp(); const { r, k, e, i, opts, at, typed, pick } = ed; let v = i.value.trim(), x = r;
    if (e === "num") { const g = signed(v); if (Number.isNaN(g.v)) { tell(t("Сумма пишется цифрами, например 1250,50."), "e"); i.select(); return false; } if (g.v !== (r.in || r.out || 0) || (g.v && g.d && g.d !== dir(r))) x = setVal(r, k, g.v, g.d); }
    else if (e === "date") { if (!v || v > isoToday()) { tell(t("Дата не может быть позже сегодняшней."), "e"); return false; } if (v !== r.dt) { r.dt = v; touch(r); } }
    else if (e === "text") { if (v !== (r[AUTO[k]] || "")) setVal(r, k, v); }
    else if (typed && !v) setVal(r, k, k === "co" ? "none" : "");
    else if (typed || pick) { const o = opts[at]; if (o) { if (String(o[0]) !== String((k === "who" ? r.cp : r[k]) || "")) setVal(r, k, k === "who" ? o[0] : String(o[0]), o[3]); } else if (typed) { tell(t("«{v}» нет в справочнике.", { v }), "e"); return false; } }
    ed = null; hide(); if (x !== r) act = { id: x.id, k }; return true;
  }

  /* ---------- действия ---------- */
  const done = () => !ed || commit();
  function add() { if (!done()) return; quiet(); let r = rows.find((x) => !used(x)); if (!r) { r = blank(rows[rows.length - 1]); rows.push(r); } if (sumKey()) go(r.id, sumKey(), 1); else side(r); }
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
  async function drop(r) { rows = rows.filter((x) => x !== r); dirty.delete(r.id); if (!rows.length || used(rows[rows.length - 1])) rows.push(blank(r)); act = null; draw(); focus(); try { await Api.rpc("cash_fast", { p: { action: "drop", id: r.id } }); } catch (_) { tell(t("Строка убрана здесь, но сервер не ответил. После обновления страницы она может вернуться."), "w"); } }
  function del() {
    if (ed) unEd(); const r = act && row(act.id), o = act && op(act.id); quiet();
    if (r) { if (!used(r)) { draw(); return; } drop(r); tell(t("Черновик удалён.")); return; }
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
    const left = U.length - ok.length; act = er.length ? { id: er[0].id, k: "note" } : null; draw();
    if (ok.length) await ctx.refresh();
    if (!er.length || ok.length) tell(ok.length ? (res.wait ? t("Записано: {n}. Ждут один-эс: {w}, уже слились с такими же: {p}.", { n: ok.length, w: res.wait - res.paired, p: res.paired }) : t("Проведено документов: {n}.", { n: ok.length })) + (left ? " " + t("Осталось строк: {n}, они ждут вверху.", { n: left }) : "") : "", left ? "w" : "ok");
    if (er.length && !ok.length) say(); draw();
  }

  /* ---------- та же строка формой: телефон и редкие поля ---------- */
  function side(r) {
    const F = [["tm", t("Дата")], ["sum", t("Сумма")], ["who", t("Контрагент")], ["kind", t("Вид операции")], ["desk", t("Касса")], ["co", t("Организация")], ["dept", t("Подразделение")], ["item", t("Статья")], ["purpose", t("Назначение")], ["comment", t("Комментарий")]];
    const val = (k) => k === "tm" ? r.dt : k === "who" ? r.cpn || "" : AUTO[k] ? r[AUTO[k]] || "" : r.in || r.out ? String(r.in || r.out).replace(".", ctx.decimal) : "";
    // на телефонной цифровой клавиатуре минуса нет, поэтому рядом с суммой две кнопки
    const seg = () => ["in", "out"].map((d) => `<button type="button" data-d="${d}" class="${(dir(r) || sd) === d ? "on" : ""}">${esc(d === "in" ? t("Приход") : t("Расход"))}</button>`).join(""); let sd = dir(r) || "in", touched = false;
    const opts = (k) => (r[k] ? [] : [["", t("Выберите"), ""]]).concat(listOf(r, k).filter((o) => o[0] !== "" || r[k])).map((o) => `<option value="${esc(o[0])}"${String(o[0]) === String(r[k] || "") ? " selected" : ""}>${esc(o[1])}</option>`).join("");
    const h = () => `<h2 class="d-title">${esc(t("Новая строка"))}</h2><form class="cf" id="cfSide" autocomplete="off">${F.map(([k, n]) => `<div class="field${k === "item" && !ITEM_KINDS.includes(r.kind) ? " hidden" : ""}"><label for="cfs-${k}">${esc(n)}</label>${EDIT[k] === "list" ? `<select class="select input" id="cfs-${k}" data-s="${k}" data-native>${opts(k)}</select>`
      : `<div class="${k === "sum" ? "cf-sum" : "cp-pick"}"><input class="input${EDIT[k] === "num" ? " num" : ""}" id="cfs-${k}" data-s="${k}" ${k === "tm" ? `type="date" max="${isoToday()}"` : EDIT[k] === "num" ? `inputmode="decimal"` : `maxlength="500"`} value="${esc(val(k))}">${k === "sum" ? `<div class="seg seg-sm" id="cfsDir">${seg()}</div>` : ""}</div>`}</div>`).join("")}<p class="cf-msg" id="cfSideMsg"></p><div class="d-actions"><button class="btn btn-primary" type="submit">${esc(t("Готово"))}</button><button class="btn" type="button" data-x>${esc(t("Удалить"))}</button></div></form>`;
    const paintSide = () => {
      const f = $("#cfSide"); if (!f) return;
      ctx.miniSug($("#cfs-who"), async (q) => ctx.findCp(q, in1c(r)), (c) => { setVal(r, "who", c.id, c); $("#cfs-who").value = c.name; Promise.resolve(r.wait).then(again); again(); }, (c) => ({ name: c.name, sub: c.sub }));
      f.onchange = (e) => {
        const k = e.target.dataset.s; if (!k) return; let v = e.target.value.trim();
        if (k === "who") { if (v !== (r.cpn || "")) { if (!v) setVal(r, "who", ""); else { e.target.value = r.cpn || ""; msg(t("Выберите контрагента из списка.")); } } return; }
        if (EDIT[k] === "num") { const g = signed(v); if (Number.isNaN(g.v)) { msg(t("Сумма пишется цифрами, например 1250,50.")); e.target.focus(); return; } setVal(r, k, g.v, g.d || (touched ? sd : "")); }
        else if (k === "tm") { if (v && v <= isoToday()) { r.dt = v; touch(r); } else { msg(t("Дата не может быть позже сегодняшней.")); return; } } else setVal(r, k, v);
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
      $("#cfs-item").closest(".field").classList.toggle("hidden", !ITEM_KINDS.includes(r.kind)); need1();
    };
    ctx.openDrawer(h()); paintSide();
  }

  /* ---------- меню правой кнопки: сначала привычные команды один-эс, отборы ниже отдельным блоком ---------- */
  function menu(td) {
    const r = act && row(act.id), o = act && op(act.id), L = [], can = ctx.can(); const it = (label, val, run) => L.push({ label, val, run });
    if (can) { it(t("Добавить"), "Ins", add); if (r ? used(r) : o && ctx.copyable(o)) it(t("Копировать"), "F9", copy); }
    if (r || o) it(t("Открыть"), "F2", open);
    if (can) { if (r ? used(r) : o && !o.cancelled_at && !o.spend_request_id) it(r ? t("Удалить") : t("Отменить запись"), "Del", del); if (rows.some(ready)) { L.push({ sep: true }); it(t("Провести готовые: {n}", { n: rows.filter(ready).length }), "", () => post()); } }
    const f = o && ctx.valFilter(o, act.k); if (f || ctx.anyFlt() || ctx.history().length) L.push({ sep: true });
    if (f) it(t("Отобрать: {x}", { x: f.label }), String(f.val).slice(0, 26), f.run); const lk = ctx.linkFilter(o); if (lk) it(lk.label, "", lk.run);
    if (ctx.anyFlt()) it(t("Снять отбор"), "", ctx.offFlt); if (ctx.history().length) it(t("История отборов"), "", () => { const q = td.isConnected ? td.getBoundingClientRect() : { left: innerWidth / 3, bottom: innerHeight / 3 }; hist(q.left, q.bottom); });
    return L;
  }
  const hist = (x, y) => ctx.menuOpen(x, y, [{ head: t("История отборов") }, ...ctx.history().map((h) => ({ label: h.label, run: h.run }))]);

  /* ---------- события ---------- */
  function wire() {
    const g = wrap(); if (!g) return; g.tabIndex = 0;
    g.addEventListener("mousedown", (e) => {
      if (e.target.closest("th, [data-chk]") || e.target.tagName === "INPUT" || e.button) return; const td = e.target.closest("td[data-k]"); if (!td || td.closest("#cwBody")) return; e.preventDefault();
      const x = td.closest("tr"), id = x.dataset.dr || "o" + x.dataset.op, k = td.dataset.k; if (!done()) return; quiet();
      if (x.dataset.dr && EDIT[k] && (k !== "b" || !phone())) return go(id, k, 1);
      if (x.dataset.dr) { go(id, k); if (phone()) side(row(id)); return; }
      // проведённый ордер: щелчок меняет ячейку или говорит рядом, почему нельзя; сам документ открывают щелчок по номеру или виду документа, «Открыть» или F2
      if (phone() && (["no", "doc", "u"].includes(k) || !ctx.can())) return go(id, k);  // сам ордер открывает click: иначе это же касание попадало в фон и закрывало его
      go(id, k, !["no", "doc"].includes(k));
    });
    g.addEventListener("click", (e) => { const x = e.target.closest("tr[data-op]"), td = e.target.closest("td[data-k]"); if (x && td && (["no", "doc"].includes(td.dataset.k) || phone() && (td.dataset.k === "u" || !ctx.can()))) ctx.openOp(Number(x.dataset.op)); });
    if (!ctx.can()) g.addEventListener("dblclick", (e) => { const x = e.target.closest("tr[data-op]"), td = e.target.closest("td[data-k]"); if (x && td && !["no", "doc"].includes(td.dataset.k)) ctx.openOp(Number(x.dataset.op)); });
    g.addEventListener("scroll", () => { untip(); if (ed && pop) show(); }, { passive: true });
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
    if (!wired) { wired = true; document.addEventListener("keydown", keys); document.addEventListener("mousedown", (e) => { if (tipEl && !tipEl.contains(e.target)) untip(); }, true); addEventListener("hashchange", untip); addEventListener("pagehide", () => { if (dirty.size) flush(); }); addEventListener("beforeunload", (e) => { if (dirty.size && saveBad) { e.preventDefault(); e.returnValue = ""; } }); }
    marks(); tools(); say();
    // журнал дозагрузился, пока человек печатал: возвращаем ту же ячейку с тем же текстом
    const w = keep; keep = null;
    if (w && (row(w.id) || op(w.id)) && EDIT[w.k] !== "tog") { act = { id: w.id, k: w.k }; start(w.typed ? w.v : undefined); if (ed && w.typed && ed.e === "date") ed.i.value = w.v; }
  }
  function keys(e) {
    if (!wrap() || ctx.drawerOpen() || $("#cMenu") || $("#cPick") || e.defaultPrevented) return;
    const K = e.key, a = document.activeElement, mine = ed ? a === ed.i : a === wrap(), free = a === document.body || mine || !!(a && a.closest && a.closest("#cfBar"));
    if (!free) return;
    if (K === "Insert" && ctx.can()) { e.preventDefault(); return add(); }
    if (K === "F9" && !e.shiftKey) { e.preventDefault(); return copy(); }
    if ((e.ctrlKey || e.metaKey) && K === "Enter" && ctx.can()) { e.preventDefault(); return post(); }
    if (ed) {
      if (K === "Escape") { e.preventDefault(); cancel(); return focus(); }
      const L = ed.e === "list" || ed.e === "find";
      if (L && (K === "ArrowDown" || K === "ArrowUp")) { e.preventDefault(); const n = ed.opts.length; if (n) { ed.at = (ed.at + (K === "ArrowDown" ? 1 : n - 1)) % n; ed.pick = true; show(); const b = pop && $(".on", pop); if (b) b.scrollIntoView({ block: "nearest" }); } return; }
      if (K === "Enter") { e.preventDefault(); if (ed.wait && ed.typed) { ed.enter = true; return; } if (ed.typed || (L && !(ed.k === "who" ? ed.r.cp : ed.r[ed.k]))) ed.pick = L; if (commit()) enterNext(); return; }
      if (K === "Tab") { e.preventDefault(); if (ed.wait && ed.typed) { ed.enter = true; return; } if (commit()) tabStep(e.shiftKey); return; }
      if (!L && ed.e !== "date" && (K === "ArrowDown" || K === "ArrowUp")) { e.preventDefault(); if (commit()) step(0, K === "ArrowDown" ? 1 : -1); }
      return;
    }
    if (!mine) return;
    if (!act) { if (/^Arrow|^Enter$/.test(K)) { e.preventDefault(); const f = allIds()[0]; if (f) go(f, sumKey() || cols[0].k); } return; }
    const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[K]; if (mv) { e.preventDefault(); quiet(); return step(...mv); }
    const r = row(act.id);
    if (K === "Home" || K === "End") { e.preventDefault(); const I = allIds(); return go(K === "Home" ? I[0] : I[I.length - 1], act.k); }
    if (K === "Enter" || K === "F2") { e.preventDefault(); if (K === "Enter" && (r ? EDIT[act.k] : !["no", "doc"].includes(act.k)) && ctx.can()) return go(act.id, act.k, 1); if (r && EDIT[act.k]) return start(); return open(); }
    if (K === "Tab" && r) { e.preventDefault(); return tabStep(e.shiftKey); }
    if (K === "Escape") { quiet(); return draw(); }
    if (!ctx.can()) return;
    if (K === "Delete" || (K === "Backspace" && !r)) { e.preventDefault(); return del(); }
    if (K.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); start(K === " " ? undefined : K); }
  }
  return { load, html, bar, wire, can, copyOp, canCopy, menu, select: (id, k) => { act = { id, k }; draw(); }, act: () => act, sums: () => { const U = rows.filter(used); return U.length ? { n: U.length, s: U.reduce((a, r) => a + (r.in || 0) - (r.out || 0), 0) } : null; }, stop: () => { keep = ed && { id: ed.r.id, k: ed.k, v: ed.i.value, typed: ed.typed || ed.i.value !== ed.was }; ed = null; hide(); untip(); }, rowsForTest: () => rows };
};
