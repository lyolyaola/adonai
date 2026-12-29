// Касса и один-эс: ордер вносят на сайте, в один-эс он уходит сам (Оля, 24.12.2026).
// Здесь только то, что видит человек: договор и магазин в форме, отметка «ушло / ждёт / не ушло» и список того, что надо поправить.
window.adonaiCash1c = (ctx) => {
  "use strict";
  const { t, esc, money, Api, toast } = ctx;
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const WHY = {
    contract: () => t("не выбран договор"), contract_org: () => t("договор другой организации"), split: () => t("расшифровка не сходится с ордером: откройте его и запишите заново"), cp: () => t("контрагент вписан словами, выберите его из справочника"),
    partner: () => t("этого контрагента нет в один-эс"), shop: () => t("не выбран магазин"), shop_new: () => t("у этого магазина в один-эс ещё не было выручки: первый ордер внесите там"),
    person: () => t("неясно, кто это в один-эс"), item: () => t("неясна статья для один-эс"), desk: () => t("у второй кассы нет пары в один-эс"), org: () => t("организации нет в один-эс"),
    sample: () => t("такого ордера в один-эс ещё не было: внесите там первый и нажмите «Это он»"), issue: () => t("в один-эс нет выдачи этому человеку"), paired: () => t("этот ордер ведётся в один-эс, поправьте его там"), kind: () => t("этот вид не отправляется"),
    dept: () => t("не выбрана точка"), cost: () => t("такого расхода у точек ещё не было: покажите один раз, на что он похож"), cost_txt: () => t("не написано, за что расход"),
    pay_dup: () => t("такая же зарплата уже пришла ведомостью из один-эс: один из двух ордеров лишний"), pay_req: () => t("в один-эс нет заявки на эту зарплату"), pay_more: () => t("в заявке один-эс осталось меньше, чем выдали")
  };
  const why = (x) => x.why === "move" ? t("в один-эс это перемещение между кассами: {no}. Один из двух лишний", { no: x.info || "" }) : x.why === "move_ask" ? t("у этого человека в один-эс своя касса: это передача в неё или подотчёт?") : x.why === "twin" ? t("такой же ордер там уже есть: {no}", { no: x.info || "" }) : x.why === "1c" ? t("один-эс не приняла: {m}", { m: x.info || "—" }) : WHY[x.why] ? WHY[x.why]() : x.why || "";
  const CH = { removed: () => t("в один-эс его удалили"), alive: () => t("на сайте отменён, а в один-эс остался"), sum: () => t("в один-эс другая сумма"), ct: () => t("в один-эс другие договоры, накладные или суммы"), vn: () => t("в один-эс изменили или удалили документ услуг этого расхода"), project: () => t("в один-эс нет проекта, который стоит на сайте") };
  const when = (x) => x.at ? ctx.stamp(x.at) : "";  // когда выгрузился; после правки — когда ушла правка
  const txt = (x) => x.st === "ok" ? (x.linked ? t("Есть в один-эс: {no}", { no: x.no || "✓" }) : t("Выгружен в один-эс {at}: {no}", { at: when(x), no: x.no || "✓" })) : x.st === "draft" ? t("Выгружен в один-эс {at}: {no}, черновик, не проведён", { at: when(x), no: x.no || "" }) : x.st === "wait" ? (x.edit ? t("Исправлен, ждёт повторной отправки в один-эс") : t("Ждёт отправки в один-эс"))
    : x.st === "changed" ? t("Не совпадает с один-эс") + ": " + (CH[x.why] ? CH[x.why]() : "") : t("Не ушёл в один-эс") + ": " + why(x);
  const isBad = (x) => x.st === "bad" || x.st === "changed";

  // хоть одна касса ведётся в Адонае: иначе спрашивать сервер не о чем
  const on = () => ctx.desks().some((d) => d.in_1c && d.adonai_from && d.adonai_from <= ctx.isoToday());
  let sum = null;
  async function marks(rows) {
    if (!on()) { sum = null; return; }
    const ids = (rows || []).filter((o) => !o.onec_no).map((o) => o.id);
    const [m, l] = await Promise.all([ids.length ? Api.rpc("cash_1c", { p: { action: "marks", ids } }).catch(() => null) : null, Api.rpc("cash_1c", { p: { action: "list" } }).catch(() => null)]);
    (rows || []).forEach((o) => { if (m && m[o.id]) o.x1 = m[o.id]; }); sum = l;
  }
  const chip = (o) => { if (!o.x1) return null; const s = txt(o.x1); return [`<span class="${isBad(o.x1) ? "out-text" : "faint"}">${esc(s)}</span>`, s]; };
  const box = (o) => !o.x1 ? "" : `<dl class="kv"><dt>${esc(t("Один-эс"))}</dt><dd><span class="${isBad(o.x1) ? "out-text" : ""}">${esc(txt(o.x1))}</span></dd></dl>
    ${o.contract && !o.onec_no ? `<dl class="kv"><dt>${esc(t("Договор"))}</dt><dd><span>${esc([o.contract.code, o.contract.name].filter(Boolean).join(" · "))}</span></dd></dl>` : ""}
    ${isBad(o.x1) ? `<button type="button" class="btn btn-sm" data-x1-list>${esc(t("Что поправить"))}</button>` : ""}`;
  const wire = (el) => { const b = $("[data-x1-list]", el); if (b) b.onclick = () => open(); };
  function head(el) {
    if (!sum) return;
    const n = (sum.rows || []).length, k = (sum.extra || []).length;
    if (!n && !k && !(sum.owner && !sum.send) && !Number(sum.wait)) return;
    const L = [n ? t("Поправить: {n}", { n }) : "", k ? t("лишнее в один-эс: {n}", { n: k }) : "", Number(sum.wait) ? t("ждут отправки: {n}", { n: sum.wait }) : "", sum.send ? "" : t("отправка выключена")].filter(Boolean).join(" · ");
    el.insertAdjacentHTML("beforeend", `<button type="button" class="cash-pend${n || k ? "" : " cash-unchk"}" id="c1c"><span>${esc(t("Один-эс"))}</span><b>${esc(L)}</b><em>${esc(t("Открыть"))}</em></button>`);
    $("#c1c", el).onclick = () => open();
  }

  /* ---------- что поправить ---------- */
  const no = (x) => (x.dir === "in" ? t("ПКО") : t("РКО")) + (x.no ? "-" + x.no : "");
  const FIX = { item: () => t("Статья в один-эс"), shop: () => t("Магазин в один-эс"), person: () => t("Кто это в один-эс"), cost: () => t("На что похож этот расход") };
  async function open() {
    ctx.openDrawer(`<h2 class="d-title">${esc(t("Касса и один-эс"))}</h2><div id="x1Body"><p class="faint">${esc(t("Загрузка…"))}</p></div>`);
    await draw();
  }
  async function draw() {
    const el = $("#x1Body"); if (!el) return; let r;
    try { r = await Api.rpc("cash_1c", { p: { action: "list" } }); } catch (e) { el.innerHTML = `<p>${esc(ctx.errText(e))}</p>`; return; }
    sum = r; const rows = r.rows || [], ex = r.extra || [], line = (a, b, s) => `<div class="x1-l"><b>${a}</b><b class="num">${money(s)}</b><i>${b}</i></div>`;
    const fixable = (x) => r.edit && x.st === "bad" && FIX[x.why] && !(x.why === "item" && !x.item);
    el.innerHTML = `
      ${r.owner ? `<form class="cf" id="x1Cfg"><label class="check-row"><input type="checkbox" name="send"${r.send ? " checked" : ""}> <span>${esc(t("Отправлять ордера в один-эс"))}</span></label>
        <div class="field"><label>${esc(t("Имя базы один-эс, которой можно их забирать"))}</label><input class="input" name="base" maxlength="200" value="${esc(r.base || "")}"></div><button class="btn btn-sm" type="submit">${esc(t("Сохранить"))}</button></form>` : ""}
      <div class="field-note">${esc(r.send ? t("Ждут отправки: {n}", { n: r.wait || 0 }) + ". " + (r.asked ? t("Один-эс забирала ордера: {at}", { at: ctx.stamp(r.asked) }) : t("Один-эс их ещё ни разу не забирала")) : t("Отправка выключена. Ордера на сайте остаются, в один-эс не уходят."))}</div>
      ${rows.length ? `<div class="d-section">${esc(t("Поправить"))} · ${rows.length}</div>${rows.map((x, i) => `<div class="x1-it">${line(esc(no(x)) + " · " + esc(x.name || ""), esc(ctx.stamp(x.at) + " · " + x.desk + " · " + (x.st === "changed" ? txt(x) : why(x))) + (x.why === "cost" && x.purpose ? " (" + esc(x.purpose) + ")" : "") + (x.item && x.why === "item" ? " (" + esc(x.item) + ")" : ""), x.amount)}
        <div class="x1-a">${fixable(x) ? `<select class="select input input-sm" data-fix="${i}"><option value="">${esc(FIX[x.why]())}</option></select>` : ""}
          ${r.edit && x.why === "twin" ? (x.twins || []).filter((w) => !w.taken).slice(0, 3).map((w) => `<button type="button" class="btn btn-sm btn-primary" data-same="${i}" data-doc="${esc(w.id)}">${esc(t("Это он: {no}", { no: w.no || ctx.stamp(w.at) }))}</button>`).join("") + `<button type="button" class="btn btn-sm" data-apart="${i}">${esc(t("Это другой, отправить"))}</button>` : ""}
          ${r.edit && x.why === "move" ? (x.moves || []).slice(0, 3).map((w) => `<button type="button" class="btn btn-sm btn-primary" data-mv="${i}" data-doc="${esc(w.id)}">${esc(t("Это оно: {no}", { no: w.no || ctx.stamp(w.at) }))}</button>`).join("") + `<button type="button" class="btn btn-sm" data-apart="${i}">${esc(t("Это другой, отправить"))}</button>` : ""}
          ${r.edit && x.why === "move_ask" ? `<button type="button" class="btn btn-sm btn-primary" data-mv="${i}">${esc(t("Передача: {d}", { d: x.info || t("другая касса") }))}</button><button type="button" class="btn btn-sm" data-apart="${i}">${esc(x.kind === "accountable" || x.kind === "accountable_return" ? t("Подотчёт, отправить") : t("Обычный ордер, отправить"))}</button>` : ""}
          <button type="button" class="btn btn-sm" data-go="${i}">${esc(t("Открыть ордер"))}</button>${r.edit && (x.st === "changed" || x.why === "1c") ? `<button type="button" class="btn btn-sm" data-again="${i}">${esc(t("Отправить ещё раз"))}</button>` : ""}</div></div>`).join("")}` : ""}
      ${ex.length ? `<div class="d-section">${esc(t("Лишнее в один-эс"))} · ${ex.length}</div><div class="field-note">${esc(t("Это набрали в один-эс, хотя касса ведётся на сайте. В кассе и в долгах их нет."))}</div>${ex.map((x, i) => `<div class="x1-it">${line(esc((x.move ? t("Перемещение") : x.dir === "in" ? t("ПКО") : t("РКО")) + " " + (x.no || "")) + " · " + esc(x.name || ""), esc(ctx.stamp(x.at) + " · " + x.desk), x.amount)}
        ${r.edit ? `<div class="x1-a">${(x.same || []).slice(0, 3).map((s) => `<button type="button" class="btn btn-sm btn-primary" data-link="${i}" data-op="${s.op}">${esc(t("Это он: {no}", { no: no(s) }))}</button>`).join("")}<button type="button" class="btn btn-sm" data-take="${i}">${esc(t("Принять в кассу"))}</button></div>` : ""}</div>`).join("")}` : ""}
      ${rows.length || ex.length ? "" : `<p class="faint">${esc(t("Всё сходится, поправлять нечего."))}</p>`}`;
    const act = async (p, b, okTxt) => { if (b) b.disabled = true; try { await Api.rpc("cash_1c", { p }); toast(okTxt || t("Сохранено")); await draw(); ctx.refresh(); } catch (e) { if (b) b.disabled = false; toast(ctx.errText(e)); } };
    const f = $("#x1Cfg", el); if (f) f.onsubmit = (e) => { e.preventDefault(); const s = f.elements.namedItem("send").checked; if (s && !r.send && !confirm(t("Включить отправку ордеров в базу «{b}»?", { b: f.elements.namedItem("base").value.trim() }))) return;
      act({ action: "cfg", send: s, base: f.elements.namedItem("base").value.trim() }, $("button", f)); };
    $$("[data-go]", el).forEach((b) => b.onclick = () => { const x = rows[b.dataset.go]; ctx.closeDrawer(); ctx.goDoc(x.op, x.desk_id, ""); });
    $$("[data-again]", el).forEach((b) => b.onclick = () => act({ action: "again", op: rows[b.dataset.again].op }, b));
    $$("[data-take]", el).forEach((b) => b.onclick = () => { const x = ex[b.dataset.take]; if (confirm(t("Принять {no} в кассу? Его сумма войдёт в остаток и в долги.", { no: x.no || "" }))) act({ action: "take", doc: x.id }, b); });
    $$("[data-link]", el).forEach((b) => b.onclick = () => act({ action: "link", op: Number(b.dataset.op), doc: ex[b.dataset.link].id }, b, t("Связано: это один документ")));
    $$("[data-same]", el).forEach((b) => b.onclick = () => act({ action: "link", op: rows[b.dataset.same].op, doc: b.dataset.doc }, b, t("Связано: это один документ")));
    $$("[data-mv]", el).forEach((b) => b.onclick = () => { const x = rows[b.dataset.mv], d = b.dataset.doc; if (confirm(d ? t("Останется перемещение из один-эс, а {our} на сайте будет удалён. Так?", { our: no(x) }) : t("Вместо {our} запишется передача в другую кассу: «{d}». Так?", { our: no(x), d: x.info || "" }))) act({ action: "move", op: x.op, ...(d ? { doc: d } : {}) }, b, d ? t("Осталось одно перемещение") : t("Записано передачей")); });
    $$("[data-apart]", el).forEach((b) => b.onclick = () => { const x = rows[b.dataset.apart]; if (x.why === "move_ask" || confirm(t("В один-эс уже есть {no} на ту же сумму. Отправить {our} ещё одним документом?", { no: x.info || "", our: no(x) }))) act({ action: "apart", op: x.op }, b); });
    const opts = {};
    const okey = (x) => x.why === "cost" ? "cost " + x.desk_id : x.why, first = {};  // расходы у каждой кассы свои
    $$("[data-fix]", el).forEach((s) => { const x = rows[s.dataset.fix]; if (!first[okey(x)]) first[okey(x)] = x; });
    await Promise.all(Object.entries(first).map(async ([k, x]) => { try { opts[k] = (await Api.rpc("cash_1c", { p: { action: "options", kind: x.why, ...(x.why === "cost" ? { op: x.op } : {}) } })) || []; } catch (_) { opts[k] = []; } }));
    $$("[data-fix]", el).forEach((s) => {
      const x = rows[s.dataset.fix], L = opts[okey(x)] || [], low = (v) => String(v || "").trim().toLowerCase();
      s.insertAdjacentHTML("beforeend", L.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}${o.code ? " · " + esc(o.code) : ""}</option>`).join(""));
      const same = x.why === "person" ? L.filter((o) => low(o.name) === low(x.name)) : []; // подсказка по имени; решает человек
      if (same.length === 1) s.closest(".x1-a").insertAdjacentHTML("afterbegin", `<button type="button" class="btn btn-sm btn-primary" data-sug>${esc(t("Это {n}", { n: same[0].name }))}</button>`);
      const go = (dst, b) => act({ action: "map", op: x.op, kind: x.why, dst }, b, t("Запомнили, дальше само"));
      s.onchange = () => { if (s.value) go(s.value, s); };
      const g = $("[data-sug]", s.closest(".x1-a")); if (g) g.onclick = () => go(same[0].id, g);
    });
  }

  /* ---------- форма ордера: договор и магазин ---------- */
  function form(el, get, o) {
    let item = o ? o.item_1c || null : null, itemOf = o ? o.contract_1c || "" : ""; // статья и договор, к которому она выбрана
    let res = null, seq = 0, was = "", last = "", chosen = o ? o.contract_1c || "" : "", touched = false, shopT = false, shop = o && o.x1 && o.x1.shop || "";
    async function upd() {
      const p = get(), key = JSON.stringify(p); if (key === was) return; const cpNew = was && JSON.parse(was).cp !== p.cp; was = key;
      if (cpNew) { chosen = ""; touched = false; item = null; itemOf = ""; }
      const my = ++seq; let r = null;
      if (p.kind !== "to_desk") { try { r = await Api.rpc("cash_1c", { p: { action: "refs", ...p } }); } catch (_) { r = null; } }
      // кассу ведёт один-эс: ордер подождёт такой же оттуда, а договор и статью подставляем так же (Оля, 24 и 27.12.2026)
      const w1c = !!(r && !r.on && r.ledger === "1c" && !o); if (w1c && p.cp) { try { const q = await Api.rpc("cash_day", { p: { action: "contracts", ...p } }); if (q && q.on) r = q; } catch (_) { /* без договора ордер тоже запишется */ } }
      if (my !== seq || !el.isConnected) return; res = r;
      const own = document.querySelector("#cfItemBox"); if (own) own.classList.remove("cf-off");
      if (!r || !r.on) { last = ""; el.innerHTML = r && r.ledger === "1c" && !o ? `<div class="field-note cf-diff bad">${esc(t("Кассу ведёт один-эс: ордер будет ждать такой же оттуда и сольётся с ним в одну строку."))}</div>` : ""; return; }
      const L = r.contracts || [], cur = L.some((c) => c.id === chosen) ? chosen : touched ? "" : r.def || "";
      // Статья и показатели — из договора, как в один-эс (Оля, 24.12.2026); статью можно поменять в самом ордере
      const art = (r.items || []).length ? `<div class="field"><label for="cfArt">${esc(t("Статья"))}</label><select class="select input" id="cfArt"><option value="">${esc(t("Выберите статью"))}</option>${r.items.map((c) => `<option value="${esc(c.id)}">${esc([c.name, c.code].filter(Boolean).join(" · "))}</option>`).join("")}</select></div>` : "";
      const html = (r.contracts ? (!p.cp ? "" : L.length ? `<div class="cf-2"><div class="field cf-ctf"><label for="cfCt">${esc(t("Договор"))}</label><select class="select input" id="cfCt" data-native><option value="">${esc(t("Выберите договор"))}</option>${L.map((c) => `<option value="${esc(c.id)}"${c.id === cur ? " selected" : ""}>${esc([c.name, c.code].filter(Boolean).join(" · "))}</option>`).join("")}</select></div>${art}</div>
          <div class="field-note cf-ct" id="cfCtInfo"></div>`
        : r.ledger === "1c" ? "" : `<div class="field-note cf-diff bad">${esc(t("У контрагента нет договора в один-эс: ордер не изменит долг и не уйдёт туда."))}</div>`)
        : r.shops && r.in_1c ? `<div class="field"><label for="cfShop">${esc(t("Магазин"))}</label><select class="select input" id="cfShop"><option value="">${esc(t("Выберите магазин"))}</option>${r.shops.map((c) => `<option value="${esc(c.id)}"${c.id === shop ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></div>` : "") + (r.ledger === "1c" ? `<div class="field-note">${esc(t("Кассу ведёт один-эс: ордер будет ждать такой же оттуда и сольётся с ним в одну строку."))}</div>` : "");
      if (own) own.classList.toggle("cf-off", !!(art && r.contracts && p.cp && L.length));  // своя статья сайта не нужна, пока статья берётся из договора; её значение не теряется
      // то же самое не перерисовываем: иначе поле меняется под рукой и выбор теряется
      const h0 = $("#cfCt, #cfShop", el); if (html && html === last && h0 && h0.value === (r.contracts ? cur : shop)) return; last = html; el.innerHTML = html;
      const s = $("#cfCt", el), aS = $("#cfArt", el); if (s) { s.onchange = () => { chosen = s.value; touched = true; info(true); }; info(false); }
      if (aS) aS.addEventListener("change", () => { item = aS.value; itemOf = s.value; });
      const h = $("#cfShop", el); if (h) h.addEventListener("change", () => { shopT = true; shop = h.value; });
    }
    // строка «что в договоре» и его статья. fresh — договор только что сменили
    function info(fresh) {
      const s = $("#cfCt", el), c = (res.contracts || []).find((x) => x.id === s.value), i = (c && c.info) || {}, aS = $("#cfArt", el);
      if (aS) {
        const has = (v) => !!v && (res.items || []).some((x) => x.id === v);
        // выбранное в этом ордере держится за своим договором; сменили договор — статья его, а если у него её нет, остаётся прежняя
        const v = !fresh && itemOf === s.value && item !== null ? item : has(i.item) ? i.item : item || "";
        aS.value = has(v) ? v : ""; item = aS.value; itemOf = s.value;
      }
      const P = !c ? [res.ledger === "1c" ? "" : t("Без договора ордер не изменит долг и не уйдёт в один-эс.")].filter(Boolean) : [i.agent && t("Ответственный: {n}", { n: i.agent }), i.region && t("Маршрут: {n}", { n: i.region }), i.form, i.limit && t("Долг не больше {s}", { s: money(i.limit) }),
        i.days && t("Отсрочка, дней: {n}", { n: i.days }), i.till && t("Договор до {d}", { d: i.till.split("-").reverse().join(".") }), i.comment, aS && !i.item && t("статьи в договоре нет")].filter(Boolean);
      const n = $("#cfCtInfo", el); n.textContent = P.join(" · "); n.classList.toggle("bad", !!(c && i.till && i.till < get().day)); n.classList.toggle("hidden", !P.length);
    }
    const value = () => { const c = $("#cfCt", el), s = $("#cfShop", el), p = {}; if (c) p.contract_1c = c.value; if (s && (s.value || shopT)) p.shop_1c = s.value; const a = $("#cfArt", el); if (a) p.item_1c = a.value; return p; };
    // договор не выбран, а выбрать есть из чего — спросить один раз
    const ask = () => { const c = $("#cfCt", el), s = $("#cfShop", el);
      if (res && res.ledger === "1c") return true;  // ордер только ждёт пару: договор в нём для справки
      if (c && !c.value) return confirm(t("Договор не выбран: долг не изменится, в один-эс ордер не уйдёт. Записать так?")); if (s && !s.value) return confirm(t("Магазин не выбран: в один-эс ордер не уйдёт. Записать так?")); return true; };
    return { upd, value, ask };
  }
  return { marks, chip, box, wire, head, open, form };
};
