// Касса: ордера из двух мест (Оля, 27.12.2026). Пока кассу ведёт один-эс, внесённое на сайте ждёт такой же ордер оттуда и в деньгах не считается.
// Нашлась пара — строка одна, «1С + Адонай». Похожих несколько — сайт спрашивает. Считает и сливает сервер: supabase/migrations/20261228_cash_wait.sql
window.adonaiCashWait = (ctx) => {
  "use strict";
  const { t, esc, money, Api } = ctx;
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const MANY = 8; let mine = new Set(), rows = [], pairs = new Map(), all = false, seq = 0;
  const asOp = (w) => ({ ...w, id: "w" + w.wait, edited_at: null, acc: "mgmt" });
  const dmy = (at) => ctx.stamp(at);
  let tot = null;  // сколько ждёт по каждой кассе на сегодня, какие бы даты и отборы ни стояли в журнале; null — не узнали
  const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());
  async function load(p) {
    const my = ++seq, d = today(), ask = (x) => Api.rpc("cash_wait", { p: { action: "list", ...x } }).catch(() => null);  // журнал работает и без этого списка
    const [r, z] = await Promise.all([ask({ from: p.from || "", to: p.to || "", desks: p.desk ? [p.desk] : p.desks || [] }), p.desk || (p.desks || []).length || p.to && p.to < d ? ask({ from: d, to: d, desks: [] }) : null]);
    if (my !== seq) return; rows = ((r && r.rows) || []).map(asOp); if (mine.size) rows = [...rows.filter((o) => mine.has(o.wait)), ...rows.filter((o) => !mine.has(o.wait))]; pairs = new Map(((r && r.pairs) || []).map((x) => [Number(x.op), x]));
    const L = p.desk || (p.desks || []).length || p.to && p.to < d ? z && z.rows : r && r.rows; tot = L ? new Map() : null;
    (L || []).filter((o) => !o.cancelled_at).forEach((o) => { const s = waits(o.desk_id); s[o.direction] = Math.round((s[o.direction] + Number(o.amount)) * 100) / 100; s.n++; tot.set(o.desk_id, s); });
  }
  // только что внесённое прошлым числом стоит в списке первым, иначе оно в самом конце и кажется, что не внеслось
  const fresh = (ids) => { mine = new Set((ids || []).map(Number)); };
  const waits = (id) => tot && (tot.get(id) || { in: 0, out: 0, n: 0 });
  const BL = window.adonaiCashBills ? window.adonaiCashBills({ esc, money, Api, lang: ctx.lang, toast: ctx.toast }) : null;  // накладные покупателя (cash-bills.js)
  // накладные, отмеченные на сайте, и накладные из один-эс у одного ордера: другие — сказать. null — сказать нечего
  function billsDiff(o) {
    const p = o.wait ? null : pairOf(o), A = ((p && p.pays) || []).filter((x) => x.no), B = (o.pays || []).filter((x) => x.no); if (!A.length || !BL) return null;
    const k = (L) => [...new Set(L.map((x) => (x.kind || "") + "|" + x.no))].sort().join(); return k(A) === k(B) ? null : { site: BL.line(A), onec: BL.line(B) };
  }
  const payList = (L) => (L || []).map((x) => `<div class="op-pay"><span>${esc(x.adv ? t("Аванс, без накладной") : x.locked ? t("Накладная закрыта для вас") : BL ? "№ " + BL.num(x) : "")}${x.at ? `<i>${esc(t("от") + " " + String(x.at).slice(0, 10).split("-").reverse().join("."))}</i>` : ""}</span><b class="num">${money(x.sum)}</b></div>`).join("");
  const pairOf = (o) => pairs.get(Number(o.id)) || null;
  // откуда ордер: один-эс, сайт или оба
  const source = (o) => {
    const s = o.wait ? t("Адонай") : o.onec_no ? (pairOf(o) || o.auto ? t("1С + Адонай") : t("1С")) : t("Адонай");
    const p = o.wait ? null : pairOf(o), tip = o.wait ? t("Внесено на сайте, из один-эс такой ордер ещё не пришёл") : p ? t("Есть и в один-эс, и на сайте: на сайте внесено {at}, {who}", { at: dmy(p.at), who: p.by || "—" }) : o.onec_no && o.auto ? t("Есть и в один-эс, и на сайте: на сайт пришёл из выписки банка") : o.onec_no ? t("Внесено в один-эс") : t("Внесено на сайте");
    return [`<span class="cf-src${o.wait || !o.onec_no ? " a" : p || o.auto ? " ab" : ""}">${esc(s)}</span>`, s + ". " + tip];
  };
  const state = (o) => o.cancelled_at ? ["x", t("удалена {at}, {who}", { at: dmy(o.cancelled_at), who: o.cancelled_by_name || "—" })]
    : o.ask ? ["ask", t("в один-эс есть одинаковые, выберите свой")]
    : o.lost ? ["ask", o.lost.why === "gone" ? t("в один-эс удалили {no}, снова ждёт", { no: o.lost.no || "" }) : t("в один-эс исправили {no}, снова ждёт", { no: o.lost.no || "" })]
    : ["", t("ждёт 1С") + (o.near ? " · " + t("есть похожие: {n}", { n: o.near }) : "")];
  function cell(o, k) {
    if (k === "no") { const s = ctx.noOf(o); return [`<button type="button" class="link-btn cw-no">${esc(s)}</button>`, s]; }
    if (k === "bal") return o.cancelled_at ? ["", ""] : [`<span class="faint">${esc(t("ждёт 1С"))}</span>`, t("В остаток не входит, пока такой же ордер не придёт из один-эс")];
    if (k === "u" || k === "b") return ["", ""];
    if (k === "src") return source(o);
    if (k === "note") { const [c, s] = state(o); return [`<span class="cw-st ${c}">${esc(s)}</span>`, s]; }
    return ctx.cell(o, k);
  }
  const tr = (o, cols) => `<tr class="cw-r ${o.direction === "in" ? "jg-in" : "jg-out"}${o.cancelled_at ? " cw-x" : o.ask || o.lost ? " cw-ask" : ""}${mine.has(o.wait) ? " cw-new" : ""}" data-wt="${o.wait}">${cols.map((c) => { const [h, s] = cell(o, c.k); return `<td class="jg-${c.k}${c.al ? " jg-" + c.al : ""}" data-k="${c.k}"${s ? ` title="${esc(s)}"` : ""}>${h}</td>`; }).join("")}<td class="jg-fill"></td></tr>`;
  // отдельный блок над журналом: деньги этих строк нигде не посчитаны
  function html(cols, filtered) {
    const live = rows.filter((o) => !o.cancelled_at); if (!rows.length) return "";
    const sum = (d) => live.filter((o) => o.direction === d).reduce((a, o) => a + Number(o.amount), 0), ask = live.filter((o) => o.ask).length;
    const L = filtered ? [] : all ? rows : rows.slice(0, MANY);
    return `<tbody id="cwBody"><tr class="cw-h"><td colspan="${cols.length + 1}"><div><b>${esc(live.length ? t("Ждут один-эс: {n}", { n: live.length }) : t("Удалённые строки: {n}", { n: rows.length }))}</b>${live.length ? `<span class="in-text num">+${money(sum("in"))}</span><span class="out-text num">−${money(sum("out"))}</span><span>${esc(t("в остаток не входят"))}</span>` : ""}${ask ? `<span class="cw-st ask">${esc(t("нужен выбор: {n}", { n: ask }))}</span>` : ""}${filtered ? `<span class="faint">${esc(t("снимите отбор, чтобы увидеть строки"))}</span>` : rows.length > MANY ? `<button type="button" class="link-btn" data-cw-all>${esc(all ? t("Свернуть") : t("Показать все: {n}", { n: rows.length }))}</button>` : ""}</div></td></tr>${L.map((o) => tr(o, cols)).join("")}</tbody>`;
  }
  function wire(redraw) {
    const b = $("#cwBody"); if (!b) return;
    b.addEventListener("click", (e) => {
      if (e.target.closest("[data-cw-all]")) { all = !all; return redraw(); }
      const x = e.target.closest("tr[data-wt]"); if (x) open(Number(x.dataset.wt));
    });
  }

  /* ---------- карточка ордера, который ждёт ---------- */
  // подпись ставят сразу, не дожидаясь один-эс: когда ордер сольётся, она перейдёт на него
  const signs = (o, imgs, can) => `<div class="sig-h">${esc(t("Подписи"))}</div><div class="sig-row">${["party", "cashier"].map((role) => { const s = (o.signs || []).find((x) => x.role === role), im = (imgs || []).find((x) => x.role === role);
    return `<div class="sig-slot"><div class="sig-l">${esc(ctx.SIGN_ROLE(o)[role])}</div>${s ? `<div class="sig-img">${im ? `<img src="${esc(im.image)}" alt="${esc(t("Подпись"))}">` : ""}</div><div class="sig-m">${esc(ctx.stamp(s.at) + (s.by ? ", " + s.by : ""))}</div>` : `<div class="sig-none">${esc(t("Без подписи"))}</div>`}${can ? `<button type="button" class="link-btn" data-sign="${role}">${esc(s ? t("Подписать заново") : t("Подписать"))}</button>` : ""}</div>`; }).join("")}</div>`;
  async function act(p, b, ok, after) {
    if (b) b.disabled = true;
    try { await Api.rpc("cash_wait", { p }); ctx.toast(ok); ctx.closeDrawer(); await ctx.refresh(); if (after) after(); } catch (e) { if (b) b.disabled = false; ctx.toast(ctx.errText(e)); }
  }
  // удаляют приход точки, а её расход остаётся (или наоборот): сказать до удаления
  const dayK = (at) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date(at));
  function left(o) {
    if (!/^тт\s/i.test(o.onec_dept || "")) return ""; const L = rows.filter((x) => x.wait !== o.wait && !x.cancelled_at && x.desk_id === o.desk_id && x.direction !== o.direction && x.onec_dept === o.onec_dept && dayK(x.op_at) === dayK(o.op_at)); if (!L.length) return "";
    return "\n\n" + t("У этой точки останется: {x}. Чтобы убрать всё вместе, нажмите «Исправить», потом «Убрать строку».", { x: L.map((x) => ctx.noOf(x) + " " + (x.direction === "in" ? t("приход") : t("расход")) + " " + money(x.amount)).join(", ") });
  }
  async function open(id) {
    let w = null; try { w = await Api.rpc("cash_wait", { p: { action: "open", id } }); } catch (e) { ctx.toast(ctx.errText(e)); return; }
    const o = { ...asOp(w), ...(rows.find((x) => x.wait === id) || {}) }, inc = o.direction === "in", c = ctx.curOf(o.desk_id), C = w.cands || [], ex = C.filter((x) => x.exact), can = ctx.can() && !o.cancelled_at && !w.op;
    const kv = (k, v) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span></dd></dl>` : "";
    const same = (x) => Number(x.amount) === Number(o.amount);
    ctx.openDrawer(`<div class="d-hero"><div class="op-ava ${inc ? "in" : "out"}">${inc ? "+" : "−"}</div>
        <div class="d-amount num ${inc ? "in" : ""}${o.cancelled_at ? " cj-x-sum" : ""}">${inc ? "+" : "−"}${money(o.amount)} ${esc(c)}</div>
        <div class="d-sub"><b class="doc-no">${esc(ctx.noOf(o))}</b> · ${esc(ctx.KIND_NAME[o.kind] || "")} · ${esc(ctx.stamp(o.op_at))}</div>
        ${o.purpose ? `<div class="d-purpose">${esc(o.purpose)}</div>` : ""}</div>
      <div class="cw-box" id="cwBox">${w.op ? `<b>${esc(t("Такой ордер уже пришёл из один-эс, строка одна."))}</b>` : o.cancelled_at ? `<b>${esc(t("Удалена {at}, {who}", { at: dmy(o.cancelled_at), who: o.cancelled_by_name || "—" }))}</b>`
        : `<b>${source(o)[0]} ${esc(ex.length ? t("В один-эс есть одинаковые ордера. Какой из них этот?") : t("Ждёт такой же ордер из один-эс"))}</b><p>${esc(ex.length ? t("Сайт сам не выбирает, чтобы не слить чужой ордер.") : t("Когда он придёт, строка станет одна. До этого деньги в остаток, долги и отчёты не входят."))}</p>
        ${o.lost && !C.length ? `<p>${esc(state({ ...o, ask: false })[1])}</p>` : ""}
        ${C.length ? `${ex.length ? "" : `<p><b>${esc(t("Похожие в один-эс"))}</b></p>`}<div class="cw-c">${C.map((x) => `<div><p><b>${esc(x.no || "")}</b> · ${esc(ctx.stamp(x.op_at))} · <b class="num">${money(x.amount)}</b><br><span>${esc([x.counterparty, x.purpose].filter(Boolean).join(" · "))}</span>${x.move && can ? `<br><i class="faint">${esc(t("Это передача между кассами. Нажмёте «Это он», и дальше такие же найдутся сами."))}</i>` : ""}</p>${can && same(x) ? `<button type="button" class="btn btn-sm btn-primary" data-pick="${x.op}">${esc(t("Это он"))}</button>` : same(x) ? "" : `<span class="faint">${esc(t("другая сумма"))}</span>`}</div>`).join("")}</div>${can ? `<button type="button" class="btn btn-sm" id="cwNone">${esc(C.length > 1 ? t("Ни один из них") : t("Это другой ордер"))}</button>` : ""}` : ""}`}</div>
      ${kv(t("Касса"), o.desk_name)}${kv(inc ? t("От кого") : t("Кому"), o.counterparty)}${kv(t("Организация"), o.company || t("МК"))}${kv(t("Статья"), o.item_name)}${kv(t("Подразделение"), o.onec_dept)}${kv(t("Проект"), o.project)}${kv(t("Договор"), o.contract ? [o.contract.code, o.contract.name].filter(Boolean).join(" · ") : "")}${kv(t("Через кого"), o.onec_who)}${kv(t("Комментарий"), o.comment)}
      ${kv(t("Исправлен, вместо него"), (w.redo_to || []).map((x) => "А-" + x).join(", "))}${kv(t("Исправляет"), (w.redo_of || []).map((x) => "А-" + x).join(", "))}
      ${kv(t("Внесено"), ctx.stamp(o.entered_at) + (o.entered_by_name ? ", " + o.entered_by_name : ""))}
      ${(w.pays || []).length || (can && BL && inc && o.kind === "buyer" && o.counterparty_id && !(w.pays || []).some((x) => x.locked)) ? `<div class="op-pays" id="cwBills"><div class="op-pays-h">${esc(t("Какие накладные оплачены"))}</div><div id="cwBl">${payList(w.pays) || `<div class="op-pay"><span>${esc(t("Не отмечены"))}</span></div>`}</div>${can && BL && inc && o.kind === "buyer" && o.counterparty_id && !(w.pays || []).some((x) => x.locked) ? `<div class="cb-w-a cb-w-e"><button type="button" class="btn btn-sm" id="cwBlEdit">${esc((w.pays || []).length ? t("Изменить накладные") : t("Отметить накладные"))}</button></div>` : ""}</div>` : ""}
      ${o.cancelled_at || w.op ? "" : `<div class="sig-box" id="cwSigns">${signs(o, w.sign_images, can)}</div>`}
      ${ctx.can() ? `<div class="d-actions d-acts"><button type="button" class="btn" id="cwCopy">${esc(t("Копировать"))}</button>${can && ctx.fix && document.getElementById("cgBody") ? `<button type="button" class="btn btn-primary" id="cwFix">${esc(t("Исправить"))}</button>` : ""}${can ? `<button type="button" class="btn btn-danger" id="cwDel">${esc(t("Удалить"))}</button>` : ""}</div>` : ""}`);
    const B = $("#drawerBody") || document;
    $$("[data-pick]", B).forEach((b) => { b.onclick = () => act({ action: "pick", id, op: Number(b.dataset.pick) }, b, t("Слито в одну строку")); });
    const sb = $("#cwSigns", B); if (sb) sb.onclick = async (e) => {
      const b = e.target.closest("[data-sign]"); if (!b) return; const role = b.dataset.sign, img = await ctx.signPad(ctx.SIGN_ROLE(o)[role] + " · " + ctx.noOf(o)); if (!img) return;
      try { const r = await Api.rpc("cash_wait", { p: { action: "sign", id, role, image: img } }); o.signs = [...(o.signs || []).filter((x) => x.role !== role), { role, at: r.at, by: r.by }]; w.sign_images = [...(w.sign_images || []).filter((x) => x.role !== role), { role, image: img }]; sb.innerHTML = signs(o, w.sign_images, can); ctx.toast(t("Подпись сохранена")); ctx.refresh(); } catch (ex) { ctx.toast(ctx.errText(ex)); }
    };
    const be = $("#cwBlEdit", B); if (be) be.onclick = () => { const x = $("#cwBl", B); be.parentNode.remove(); x.innerHTML = ""; BL.forget(); BL.edit(x, { desk: o.desk_id, company: o.company_id || "", cp: o.counterparty_id, wait: id, amount: Number(o.amount) }, w.pays, (split, b) => act({ action: "bills", id, split }, b, t("Накладные сохранены"))); };
    const n = $("#cwNone", B), cp = $("#cwCopy", B), d = $("#cwDel", B);
    if (n) n.onclick = () => act({ action: "none", id }, n, t("Ордер ждёт дальше"));
    const fx = $("#cwFix", B); if (fx) fx.onclick = () => { ctx.closeDrawer(); ctx.fix(o); };
    if (cp) cp.onclick = () => { ctx.closeDrawer(); ctx.copy(o); };
    if (d) d.onclick = () => { if (confirm(t("Удалить {no}? Строка останется в журнале зачёркнутой.", { no: ctx.noOf(o) }) + left(o))) act({ action: "cancel", id }, d, t("Строка удалена")); };
  }

  /* ---------- в карточке ордера один-эс: кто внёс его и на сайте, и кнопка «Разъединить» ---------- */
  const box = (o) => { const p = pairOf(o); if (!p) return "";
    return `<div class="cw-box" id="cwPair"><b>${source(o)[0]} ${esc(t("Внесён в двух местах, посчитан один раз"))}</b><p>${esc(t("На сайте: № {no}, {at}, {who}", { no: "А-" + p.wait, at: dmy(p.at), who: p.by || "—" }))}${p.matched_by ? "<br>" + esc(t("Пару выбрал человек: {who}", { who: p.matched_by })) : ""}${p.purpose ? "<br>" + esc(p.purpose) : ""}${p.comment ? "<br>" + esc(p.comment) : ""}${(p.pays || []).some((x) => x.no) && BL ? "<br>" + esc(t("Накладные на сайте: {x}", { x: BL.line(p.pays) })) : ""}${billsDiff(o) ? `<br><b class="cw-st ask">${esc(billsDiff(o).onec ? t("В один-эс накладные другие: {x}", { x: billsDiff(o).onec }) : t("В один-эс накладная не указана"))}</b>` : ""}</p>${ctx.can() ? `<button type="button" class="btn btn-sm" id="cwSplit">${esc(t("Разъединить"))}</button>` : ""}</div>`; };
  const wireBox = (o) => { const b = $("#cwSplit"), p = pairOf(o); if (b && p) b.onclick = () => { if (confirm(t("Это разные ордера? Ордер из один-эс останется как есть, а внесённый на сайте снова будет ждать."))) act({ action: "split", id: p.wait }, b, t("Разъединено")); }; };

  // магазины и люди, которых один-эс пишет без карточки контрагента
  const KIND = { retail: "shop", accountable: "person", accountable_return: "person", salary: "person" };
  const who = async (q) => { try { return ((await Api.rpc("cash_wait", { p: { action: "who", q } })) || []).map((x) => ({ id: "n:" + x.name, name: x.name, kind: KIND[x.kind] || "", sub: t("из один-эс") })); } catch (_) { return []; } };
  return { billsDiff, waits, fresh, load, html, wire, open, source, box, wireBox, who, pairOf, rows: () => rows };
};
