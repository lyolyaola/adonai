/* «Затраты фирмы» на Главной (assets/cost-home.js; Оля, 29.12.2026: «его тоже нужно на главную вывести… такой блок затрат»).
   Те же цифры, что в «Отчёты → Затраты» (public.report_costs): месяц рядом с прошлым за те же дни. Свой расчёт здесь не делается.
   Справа «Из них ФОП»: срез тех же затрат, а не добавка к ним; плата через табель уже сидит в зарплате.
   Строгий CSP: без inline style="" и onclick="". */
(function () {
  "use strict";
  const KEEP = 5 * 60000, cache = new Map();   // месяц → { at, a, b }: возврат на Главную не считает заново
  let owner = null, mon = "";                   // выбранный месяц, пусто — текущий
  const pad = (n) => String(n).padStart(2, "0");
  const shift = (m, n) => { const [y, k] = m.split("-").map(Number), x = y * 12 + k - 1 + n; return Math.floor(x / 12) + "-" + pad(x % 12 + 1); };
  const last = (m) => { const [y, k] = m.split("-").map(Number); return new Date(Date.UTC(y, k, 0)).getUTCDate(); };

  window.adonaiCostHome = function (box, ctx) {
    if (!box) return;
    const { Api, esc } = ctx, lang = ctx.lang, me = ctx.me && ctx.me();
    if (owner !== me) { cache.clear(); owner = me; mon = ""; }
    if (ctx.force) cache.clear();
    const T = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r, loc = lang === "uk" ? "uk-UA" : lang === "en" ? "en-GB" : "ru-RU";
    const today = ctx.isoToday(), cur = today.slice(0, 7), open = new Set();
    let m = mon || cur, d = null, err = false, seq = 0;
    const n0 = (v) => { const x = Math.round(Number(v) || 0); return x ? x.toLocaleString("uk-UA") : "—"; };
    const name = (x) => { const s = new Date(x + "-01T12:00:00Z").toLocaleDateString(loc, { month: "long", timeZone: "UTC" }); return s + (x.slice(0, 4) === cur.slice(0, 4) ? "" : " " + x.slice(0, 4)); };
    // текущий месяц идёт — прошлый берём по то же число; месяц закончился — оба целиком
    const part = (x) => x === cur && Number(today.slice(8)) < last(cur);
    const span = (x) => { const p = shift(x, -1), day = part(x) ? Number(today.slice(8)) : 0; return { a: [x + "-01", x === cur ? today : x + "-" + last(x)], b: [p + "-01", p + "-" + pad(day ? Math.min(day, last(p)) : last(p))] }; };

    async function load(quiet) {
      const my = ++seq, x = m, s = span(x), hit = cache.get(x);
      if (hit && Date.now() - hit.at < KEEP) { d = hit; err = false; draw(); return; }
      if (!quiet) { d = null; err = false; draw(); }   // после правки статьи прежние цифры стоят, пока не придут новые
      const ask = ([from, to]) => Api.rpc("report_costs", { p: { from, to } });
      try {
        const [a, b] = await Promise.all([ask(s.a), ask(s.b)]), r = { at: Date.now(), a: sum(a), b: sum(b), raw: { a, b } };
        cache.set(x, r); if (my !== seq || !box.isConnected) return;
        if (!mon && x === cur && !r.a.all && r.b.all) { m = shift(cur, -1); return load(); }   // первого числа документов ещё нет: показываем прошлый месяц
        d = r; err = false;
      } catch (_) { if (my !== seq || !box.isConnected) return; err = true; }
      draw();
    }
    // ключи те же, что в отчёте: g:группа, номер статьи, none, all, f:часть ФОП
    function sum(r) {
      const by = new Map((r.items || []).map((i) => [i.id, i])), v = {}, add = (k, s) => { v[k] = (v[k] || 0) + Number(s); };
      (r.cells || []).forEach((c) => { const i = by.get(c.item); if (i && !i.in_costs) return; add("all", c.sum); add(i ? String(i.id) : "none", c.sum); if (i) add("g:" + i.grp, c.sum); });
      (r.fop || []).forEach((c) => { add("f:" + c.part, c.sum); add("f:all", c.sum); });
      (r.fop_sheet || []).forEach((c) => { add("sheet", c.sum); add("f:all", c.sum); });
      return v;
    }
    const cell = (k, side) => { const v = d[side][k]; return v && k !== "sheet" ? `<button type="button" class="num" data-cst="${esc(k)}" data-s="${side}">${n0(v)}</button>` : `<span class="num">${n0(v)}</span>`; };
    const diff = (k, plain) => { const x = Math.round((d.a[k] || 0) - (d.b[k] || 0)); return `<span class="num cst-d${plain || !x ? "" : x > 0 ? " up" : " dn"}">${x ? (x > 0 ? "+" : "−") + n0(Math.abs(x)) : "—"}</span>`; };
    const row = (k, label, cls, o) => {
      o = o || {};
      return `<div class="cst-r ${cls || ""}">${o.grp ? `<button type="button" class="cst-n" data-cst-g="${esc(o.grp)}" aria-expanded="${open.has(o.grp)}"><i aria-hidden="true">${open.has(o.grp) ? "▾" : "▸"}</i>${esc(label)}</button>` : `<span class="cst-n" title="${esc(o.tip || label)}">${esc(label)}${o.sub ? ` <em>${esc(o.sub)}</em>` : ""}</span>`}${cell(k, "a")}${cell(k, "b")}${diff(k, o.plain)}</div>`;
    };
    function left(hd) {
      const items = (d.raw.a.items || []).filter((i) => i.in_costs), grps = [...new Set(items.map((i) => i.grp))].filter((g) => d.a["g:" + g] || d.b["g:" + g]);
      const has = (k) => d.a[k] || d.b[k];
      if (!has("all")) return `<p class="cst-e">${esc(T("За этот месяц затрат ещё нет.", "За цей місяць витрат ще немає.", "No costs in this month yet."))}</p>`;
      return hd(T("Статья", "Стаття", "Item")) + grps.map((g) => row("g:" + g, ctx.t(g), "", { grp: g }) + (open.has(g) ? items.filter((i) => i.grp === g && has(String(i.id))).map((i) => row(String(i.id), ctx.t(i.name), "cst-i")).join("") : "")).join("")
        + (has("none") ? row("none", ctx.t("Без статьи"), "cst-no", { plain: true, tip: T("Эти деньги ещё не разобраны: часть может оказаться не затратами", "Ці гроші ще не розібрані: частина може виявитися не витратами", "Not sorted yet: some may turn out not to be costs") }) : "")
        + row("all", ctx.t("Всего затрат"), "cst-t");
    }
    function right(hd) {
      const sh = (d.raw.a.fop_sheet || [])[0], ppl = sh ? `${sh.people} ${T("чел.", "ос.", "ppl")}` : "", was = sh && sh.of !== sh.mon ? ". " + T("Табель за этот месяц ещё не прочитан, взят ", "Табель за цей місяць ще не прочитаний, узято ", "This month's timesheet is not read yet; taken from ") + name(sh.of) : "";
      if (!d.a["f:all"] && !d.b["f:all"]) return "";
      return hd(T("Из них ФОП", "З них ФОП", "Of which sole proprietors"))
        + row("f:tax", T("Налоги за самих ФОП", "Податки за самих ФОП", "Their own taxes"))
        + row("f:bank", T("Банк их счетов", "Банк їхніх рахунків", "Bank fees"))
        + row("f:pay", T("Плата людям из кассы", "Плата людям з каси", "Pay from the desk"))
        + (d.a.sheet || d.b.sheet ? row("sheet", T("Плата через табель", "Плата через табель", "Pay via timesheet"), "", { sub: ppl, tip: T("Уже внутри зарплаты", "Уже всередині зарплати", "Already inside salaries") + was }) : "")
        + row("f:all", T("ФОП, всего", "ФОП, усього", "Total"), "cst-t");
    }
    function draw() {
      const s = span(m), dn = (iso) => Number(iso.slice(8)), p = shift(m, -1);
      const col = (x, r) => esc(name(x)) + (part(m) ? `, <span class="cst-nw">1–${dn(r[1])}</span>` : "");
      const hd = (l) => `<div class="cst-r cst-h"><span class="cst-n">${esc(l)}</span><span>${col(m, s.a)}</span><span>${col(p, s.b)}</span><span>${esc(T("разница", "різниця", "change"))}</span></div>`;
      const R = d ? right(hd) : "";
      box.innerHTML = `<section class="card cst" aria-label="${esc(T("Затраты фирмы", "Витрати фірми", "Company costs"))}">
        <div class="cst-top"><b class="cst-tt">${esc(T("Затраты фирмы", "Витрати фірми", "Company costs"))}</b>
          <span class="cst-nav"><button type="button" data-cst-m="-1" aria-label="${esc(T("Прошлый месяц", "Минулий місяць", "Previous month"))}">‹</button><span>${esc(name(m))}</span><button type="button" data-cst-m="1" aria-label="${esc(T("Следующий месяц", "Наступний місяць", "Next month"))}"${m >= cur ? " disabled" : ""}>›</button></span>
          <button type="button" class="cst-q" data-cst-q title="${esc(T("Откуда эти цифры", "Звідки ці цифри", "Where these numbers come from"))}" aria-label="${esc(T("Откуда эти цифры", "Звідки ці цифри", "Where these numbers come from"))}">?</button>
          <button type="button" class="link-btn cst-rep" data-cst-rep>${esc(T("Отчёт", "Звіт", "Report"))}</button></div>
        ${err ? `<p class="cst-e">${esc(T("Не получилось загрузить. Нажмите «Обновить».", "Не вдалося завантажити. Натисніть «Оновити».", "Could not load. Press Refresh."))}</p>` : !d ? `<div class="cst-e"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`
          : `<div class="cst-g${R ? "" : " one"}"><div class="cst-tb">${left(hd)}</div>${R ? `<div class="cst-tb">${R}</div>` : ""}</div>`}</section>`;
    }
    function help() {
      const P = (x) => `<p class="cst-p">${x}</p>`, b = (x) => `<b>${esc(x)}</b>`;
      ctx.openDrawer(`<h2 class="d-title">${esc(T("Откуда эти цифры", "Звідки ці цифри", "Where these numbers come from"))}</h2>`
        + P(esc(T("Это отчёт «Затраты» за месяц: платежи банка, выдачи из кассы и авансовые отчёты. Нажмите на сумму, и откроются документы.", "Це звіт «Витрати» за місяць: платежі банку, видачі з каси та авансові звіти. Натисніть на суму, і відкриються документи.", "This is the Costs report for the month: bank payments, cash payouts and expense reports. Press a sum to see the documents.")))
        + P(b(T("С чем сравниваем.", "З чим порівнюємо.", "Comparison.")) + " " + esc(T("Пока месяц идёт, прошлый взят по то же число. Месяц закончился: оба целиком.", "Поки місяць триває, минулий узято по те саме число. Місяць закінчився: обидва повністю.", "While the month is running, the previous one is taken up to the same day.")))
        + P(b(ctx.t("Без статьи") + ".") + " " + esc(T("Деньги, которые ещё не разобраны. Часть может оказаться не затратами, а, например, товаром или сырьём.", "Гроші, які ще не розібрані. Частина може виявитися не витратами, а, наприклад, товаром чи сировиною.", "Money not sorted yet. Some of it may turn out to be goods or materials.")))
        + P(b(T("Из них ФОП.", "З них ФОП.", "Sole proprietors.")) + " " + esc(T("Эти деньги уже стоят слева, второй раз они не прибавляются. Налоги за самих ФОП: єдиний податок, військовий збір и ЄСВ за себя. Банк: обслуживание их счетов и терминалов. Плата людям: выдачи из кассы. Плата через табель входит в зарплату.", "Ці гроші вже стоять ліворуч, удруге вони не додаються. Податки за самих ФОП: єдиний податок, військовий збір і ЄСВ за себе. Банк: обслуговування їхніх рахунків і терміналів. Плата людям: видачі з каси. Плата через табель входить у зарплату.", "This money is already counted on the left. Taxes are their own; bank fees are for their accounts; pay via the timesheet is part of salaries.")))
        + P(b(ctx.t("Комиссия за оплату картой") + ".") + " " + esc(T("Банк берёт её с каждой оплаты картой на терминале и перечисляет выручку уже без неё. Сумма взята из зачислений банка. Обслуживание счетов и терминалов стоит отдельно, в «Банковских услугах».", "Банк бере її з кожної оплати карткою на терміналі й перераховує виручку вже без неї. Суму взято із зарахувань банку. Обслуговування рахунків і терміналів стоїть окремо, у «Банківських послугах».", "The bank takes it from every card payment and transfers the revenue without it. The sum comes from the bank's own records. Account and terminal service is separate, under Bank fees.")))
        + P(b(T("Чего здесь нет.", "Чого тут немає.", "Not included.")) + " " + esc(T("Товара и сырья, переводов между своими счетами, снятия наличных.", "Товару й сировини, переказів між своїми рахунками, зняття готівки.", "Goods and materials, transfers between own accounts, cash withdrawals."))));
    }
    box.onclick = (e) => {
      const g = e.target.closest("[data-cst-g]"), c = e.target.closest("[data-cst]"), n = e.target.closest("[data-cst-m]"), s = span(m);
      if (g) { const k = g.dataset.cstG; open.has(k) ? open.delete(k) : open.add(k); draw(); const f = box.querySelector(`[data-cst-g="${CSS.escape(k)}"]`); if (f) f.focus(); return; }
      if (c) { const x = c.dataset.s, r = x === "a" ? s.a : s.b; ctx.docs(c.dataset.cst, { cost: d.raw[x], from: r[0], to: r[1], done: () => { cache.clear(); load(true); } }); return; }
      if (n) { m = shift(m, Number(n.dataset.cstM)); mon = m; load(); return; }
      if (e.target.closest("[data-cst-q]")) return help();
      if (e.target.closest("[data-cst-rep]")) ctx.report(s.b[0], s.a[1]);
    };
    load();
  };
})();
