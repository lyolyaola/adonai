/* Затраты подразделения на Главной (assets/dept-home.js; Оля, 02.01.2027: «эту цифру… хочет видеть каждый день»).
   Считает сервер (public.dept_costs): поступления и авансовые отчёты один-эс с этим подразделением, каждый расход один раз.
   Какие подразделения, название и главная цифра (всего или месяц) записаны в базе. Строгий CSP: без inline style="" и onclick="". */
(function () {
  "use strict";
  const KEEP = 5 * 60000; let owner = null, hit = null;   // возврат на Главную не считает заново
  window.adonaiDeptHome = function (box, ctx) {
    if (!box) return;
    const { Api, esc } = ctx, lang = ctx.lang, me = ctx.me && ctx.me();
    if (owner !== me) { hit = null; owner = me; }
    if (ctx.force) hit = null;
    const T = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r, loc = lang === "uk" ? "uk-UA" : lang === "en" ? "en-GB" : "ru-RU", open = new Set();
    let rows = hit && Date.now() - hit.at < KEEP ? hit.rows : null, err = false;
    const n0 = (v) => { const x = Math.round(Number(v) || 0); return x ? x.toLocaleString("uk-UA") + " ₴" : "—"; };
    const day = (d, y) => d.slice(8) + "." + d.slice(5, 7) + (y ? "." + d.slice(0, 4) : ""), year = () => ctx.isoToday().slice(0, 4);
    const mon = (m) => new Date(m + "-01T12:00:00Z").toLocaleDateString(loc, { month: "long", timeZone: "UTC" }) + (m.slice(0, 4) === year() ? "" : " " + m.slice(0, 4));
    const prev = (m) => { const [y, k] = m.split("-").map(Number), x = y * 12 + k - 2; return Math.floor(x / 12) + "-" + String(x % 12 + 1).padStart(2, "0"); };
    const since = (r) => /-01-01$/.test(r.since) ? T("с начала ", "з початку ", "since ") + r.since.slice(0, 4) + T(" года", " року", "") : T("с ", "з ", "since ") + day(r.since, true);
    const of = (r, m) => (r.mon.find((x) => x.mon === m) || {}).sum || 0;
    const sum = (r, v, by, cls) => Number(v) ? `<button type="button" class="num ${cls || ""}" data-dpt="${esc(r.id)}" data-by="${esc(JSON.stringify(by))}">${n0(v)}</button>` : `<span class="num ${cls || ""}">${n0(v)}</span>`;
    function card(r) {
      const p = prev(r.month), isM = r.main === "month", cell = (l, h) => `<span class="dpt-c"><i>${esc(l)}</i>${h}</span>`;
      const all = [since(r), sum(r, r.sum, {}, isM ? "" : "dpt-big")], now = [mon(r.month), sum(r, of(r, r.month), { month: r.month }, isM ? "dpt-big" : "")], [main, other] = isM ? [now, all] : [all, now];
      const who = open.has(r.id) ? `<div class="dpt-w">${r.who.map((w) => `<div class="dpt-r"><span title="${esc(w.who || "")}">${esc(w.who || "—")}</span>${sum(r, w.sum, { who: w.who })}</div>`).join("")}</div>` : "";
      return `<section class="card dpt" aria-label="${esc(r.title)}"><div class="dpt-top"><span class="dpt-m"><b class="dpt-tt">${esc(r.title)}</b><i>${esc(main[0])}</i></span>${main[1]}
        <span class="dpt-cs">${cell(other[0], other[1])}${cell(mon(p), sum(r, of(r, p), { month: p }))}${r.last ? cell(T("последний день, ", "останній день, ", "last day, ") + day(r.last.d, r.last.d.slice(0, 4) !== year()), sum(r, r.last.sum, { day: r.last.d })) : ""}</span>
        <span class="dpt-acts">${r.who.length ? `<button type="button" class="link-btn" data-dpt-w="${esc(r.id)}" aria-expanded="${open.has(r.id)}">${esc(T("Кому", "Кому", "To whom"))} ${open.has(r.id) ? "▾" : "▸"}</button>` : ""}<button type="button" class="dpt-q" data-dpt-q aria-label="${esc(T("Откуда эта цифра", "Звідки ця цифра", "Where this number comes from"))}">?</button></span></div>${who}</section>`;
    }
    function draw() {
      if (err) { box.innerHTML = `<section class="card dpt"><p class="dpt-e">${esc(T("Затраты подразделения не загрузились. Нажмите «Обновить».", "Витрати підрозділу не завантажилися. Натисніть «Оновити».", "Department costs did not load. Press Refresh."))}</p></section>`; return; }
      box.innerHTML = rows ? rows.map(card).join("") : "";
    }
    async function load() {
      draw(); if (rows) return;
      try { const r = await Api.rpc("dept_costs", { p: {} }); if (!box.isConnected) return; rows = Array.isArray(r) ? r : []; hit = { at: Date.now(), rows }; }
      catch (_) { if (!box.isConnected) return; err = true; }
      draw();
    }
    async function docs(id, by) {
      const r = rows.find((x) => String(x.id) === String(id)), sub = by.month ? mon(by.month) : by.day ? day(by.day, true) : "who" in by ? (by.who || "—") + ", " + since(r) : since(r);
      ctx.openDrawer(`<h2 class="d-title">${esc(r.title)}</h2><div class="d-sub">${esc(sub)}</div><div id="dptDocs"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`);
      const el = document.getElementById("dptDocs"); let L;
      try { L = await Api.rpc("dept_costs", { p: { id: r.id, ...by } }); } catch (_) { if (el.isConnected) el.innerHTML = `<p class="muted">${esc(T("Не получилось загрузить документы.", "Не вдалося завантажити документи.", "Could not load the documents."))}</p>`; return; }
      if (!el.isConnected) return;
      L = Array.isArray(L) ? L : []; const KIND = { receipt: T("Поступление", "Надходження", "Receipt"), advance: T("Авансовый отчёт", "Авансовий звіт", "Expense report") };
      el.innerHTML = `<div class="rc-dsum"><span>${esc(T("Документов: ", "Документів: ", "Documents: "))}${L.length}${L.length >= 500 ? " " + esc(T("(показаны последние 500)", "(показано останні 500)", "(latest 500 shown)")) : ""}</span><b class="num">${n0(L.reduce((a, x) => a + Number(x.amount), 0))}</b></div>`
        + L.map((x, i) => `<div class="rc-doc"><span class="num">${esc(day(x.d, x.d.slice(0, 4) !== year()))}</span><span class="rc-dw"><a href="#" data-dpt-doc="${i}"><b>${esc(KIND[x.src])} ${esc(x.no)}</b></a><i>${esc(x.who || "")}</i><i>${esc([x.what, x.note].filter(Boolean).join(" · "))}</i></span><b class="num">${n0(x.amount)}</b></div>`).join("");
      el.onclick = (e) => { const a = e.target.closest("[data-dpt-doc]"); if (!a) return; e.preventDefault(); const x = L[Number(a.dataset.dptDoc)]; ctx.openDoc(x.src, x.id); };
    }
    box.onclick = (e) => {
      const s = e.target.closest("[data-dpt]"), w = e.target.closest("[data-dpt-w]");
      if (s) { docs(s.dataset.dpt, JSON.parse(s.dataset.by)); return; }
      if (w) { const k = Number(w.dataset.dptW); open.has(k) ? open.delete(k) : open.add(k); draw(); const f = box.querySelector(`[data-dpt-w="${k}"]`); if (f) f.focus(); return; }
      if (e.target.closest("[data-dpt-q]")) ctx.openDrawer(`<h2 class="d-title">${esc(T("Откуда эта цифра", "Звідки ця цифра", "Where this number comes from"))}</h2><p class="dpt-p">${esc(T("Это поступления товаров и услуг и авансовые отчёты из один-эс, где стоит это подразделение. Нажмите на сумму, и откроются документы.", "Це надходження товарів і послуг та авансові звіти з один-ес, де стоїть цей підрозділ. Натисніть на суму, і відкриються документи.", "These are receipts and expense reports from 1C with this department. Press a sum to see the documents."))}</p><p class="dpt-p">${esc(T("Каждый расход посчитан один раз: заявка и оплата к нему не прибавляются. Расход без этого подразделения сюда не попадёт.", "Кожну витрату враховано один раз: заявка й оплата до неї не додаються. Витрата без цього підрозділу сюди не потрапить.", "Each cost is counted once: requests and payments are not added to it. A cost without this department is not included."))}</p>`);
    };
    load();
  };
})();
