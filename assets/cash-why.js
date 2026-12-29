// С 30.12.2026 сайт этот файл не подключает: Оля попросила убрать цифры ожидаемого («Нам пока не нужны эти цифры»). Расчёт в базе прежний. Вернуть: откатить выпуск «цифры ожидаемого убраны».
// «Ждём ещё»: откуда взялась цифра (Оля, 29.12.2026: «знак вопроса, и что на него нажимаешь, и там расписано, откуда взялась эта цифра, почему мы ее ожидаем»).
// Один и тот же список на главной (cash-home.js) и в черновиках дня (cash-grid.js). Кого ждём, сколько и почему, считает сервер (cash_expect_why) из того же расчёта, что и само число.
// Грузится только по нажатию.
window.adonaiCashWhy = (ctx) => {
  "use strict";
  const { esc, money, Api } = ctx, lang = ctx.lang, T = (ru, uk, en) => (lang === "uk" ? uk : lang === "en" ? en : ru);
  const c2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100, F = (n) => money(c2(n)), S = (n) => esc(F(n)).replace(/([.,]\d\d)$/, "<i>$1</i>");
  const dm = (d) => String(d || "").slice(0, 10).split("-").reverse(), short = (d) => dm(d).slice(0, 2).join("."), full = (d) => dm(d).join(".");
  const dow = (d) => new Date(d + "T12:00:00Z").getUTCDay();
  const ON = T(["по воскресеньям", "по понедельникам", "по вторникам", "по средам", "по четвергам", "по пятницам", "по субботам"], ["щонеділі", "щопонеділка", "щовівторка", "щосереди", "щочетверга", "щоп’ятниці", "щосуботи"], ["on Sundays", "on Mondays", "on Tuesdays", "on Wednesdays", "on Thursdays", "on Fridays", "on Saturdays"]);
  const pl = (n, a, b, c) => { const x = Math.abs(n) % 100, y = x % 10; return lang === "en" ? (n === 1 ? a : b) : x > 10 && x < 20 ? c : y === 1 ? a : y > 1 && y < 5 ? b : c; };
  const times = (n) => n + " " + T(pl(n, "раз", "раза", "раз"), pl(n, "раз", "рази", "разів"), pl(n, "time", "times", "times"));
  const no = (x) => (x.no ? String(x.no).replace(/^\D*0*/, "") : T("без номера", "без номера", "no number")), isRet = (x) => /Возврат/.test(x.kind || x.doc || ""), KIND = (x) => (isRet(x) ? "ret" : "sale");

  /* ---------- почему ждём: одна короткая строка ---------- */
  const ago = (r) => (r.old_days || []).slice().reverse().map((x) => short(x.d)).join(", ");
  function why(r, on) {
    if (r.why === "old") return T("за прошлые отгрузки: {d}", "за минулі відвантаження: {d}", "for earlier shipments: {d}").replace("{d}", ago(r));
    if (r.why === "both") return why({ ...r, why: "ship" }, on) + T("; и прошлые: {d}", "; і минулі: {d}", "; and earlier: {d}").replace("{d}", ago(r));
    if (r.why !== "ship") return (r.kind === "buyer" && !r.inv ? T("накладной ещё нет; ", "накладної ще немає; ", "no invoice yet; ") : "") + T("обычно {d}, {n} из 6", "зазвичай {d}, {n} з 6", "usually {d}, {n} of 6").replace("{d}", on).replace("{n}", times(r.n));
    const L = r.docs || [], hid = Number(r.hid_n) || 0, inv = L.filter((x) => !isRet(x)), ret = L.length - inv.length;
    const s = !L.length ? T("накладные этого дня, номера закрыты", "накладні цього дня, номери закриті", "invoices of this day, numbers hidden") : inv.length === 1 && !hid ? T("накладная {n} от {d}", "накладна {n} від {d}", "invoice {n} of {d}").replace("{n}", no(inv[0])).replace("{d}", short(inv[0].at)) : T("накладных за день: {n}", "накладних за день: {n}", "invoices of the day: {n}").replace("{n}", inv.length + hid);
    return s + (ret ? T(", возвратов: {n}", ", повернень: {n}", ", returns: {n}").replace("{n}", ret) : "");
  }
  /* ---------- из чего сложилось ---------- */
  const docs = (L, r) => `<ul class="cw-p cw-d">${L.map((x) => `<li><button type="button" data-cw-doc="${esc(String(x.doc).split(":").slice(1).join(":"))}" data-k="${KIND(x)}">${esc((isRet(x) ? T("возврат", "повернення", "return") + " " : "") + no(x))}</button><b class="num">${S(x.amt)}</b></li>`).join("")}${Number(r.hid_n) ? `<li><span>${esc(T("закрыто для вас: {n}", "закрито для вас: {n}", "hidden from you: {n}").replace("{n}", r.hid_n))}</span><b class="num">${S(r.hid)}</b></li>` : ""}</ul>`;
  function more(r, on) {
    const P = r.past || [], L = r.docs || [], pt = r.kind === "retail";
    if (r.why === "old" || r.why === "both") {
      const part = c2(r.old) < c2(r.owed), one = r.why === "both";
      return `<p>${esc(T("Платил {d}: {n} из 6. Обычно платит и за прошлые отгрузки.", "Платив {d}: {n} з 6. Зазвичай платить і за минулі відвантаження.", "Paid {d}: {n} of 6. Usually pays for earlier shipments too.").replace("{d}", on).replace("{n}", times(Number(r.n) || 0)))}</p>
        <p class="cw-h"><span>${esc(T("Прошлые отгрузки", "Минулі відвантаження", "Earlier shipments"))}</span><b class="num">${S(r.old)}</b></p>${part ? `<p>${esc(T("Не оплачено {a}. Ждём столько, сколько он в этот день обычно доплачивает сверх накладных дня.", "Не оплачено {a}. Чекаємо стільки, скільки він цього дня зазвичай доплачує понад накладні дня.", "Unpaid {a}. We expect what they usually add on this day on top of the day's invoices.").replace("{a}", F(r.owed)))}</p>` : ""}
        <ul class="cw-p">${(r.old_days || []).map((x) => `<li><span>${esc(short(x.d))}</span><b class="num">${S(x.open)}</b>${c2(x.open) < c2(x.sum) ? `<em>${esc(T("не оплачено из {a}", "не оплачено з {a}", "unpaid of {a}").replace("{a}", F(x.sum)))}</em>` : ""}</li>`).join("")}</ul>
        ${one ? `<p class="cw-h"><span>${esc(T("Накладные этого дня", "Накладні цього дня", "Invoices of the day"))}</span><b class="num">${S(c2(r.amount) - c2(r.old))}</b></p>${docs(L, r)}` : ""}
        <p class="cw-h"><span>${esc(T("Сколько платил {d}", "Скільки платив {d}", "What they paid {d}").replace("{d}", on))}</span></p><ul class="cw-p">${P.map((x) => `<li><span>${esc(short(x.d))}</span><b class="num">${S(x.amt)}</b></li>`).join("")}</ul>`;
    }
    if (r.why !== "ship") {
      const good = P.filter((x) => Number(x.amt) > 0), even = good.length % 2 === 0 && good.length > 1;
      return `<p>${esc((pt ? T("Сколько сдавали {d} за шесть недель, уже без расходов точки. Ждём сумму из середины: половина раз была больше, половина меньше", "Скільки здавали {d} за шість тижнів, уже без витрат точки. Чекаємо суму із середини: половина разів була більша, половина менша", "What came {d} over six weeks, after the shop's own costs. We expect the middle one")
        : T("Сколько платили {d} за шесть недель. Ждём сумму из середины: половина раз была больше, половина меньше", "Скільки платили {d} за шість тижнів. Чекаємо суму із середини: половина разів була більша, половина менша", "What was paid {d} over six weeks. We expect the middle one")).replace("{d}", on))}${even ? esc(T(" (между двумя средними)", " (між двома середніми)", " (between the two middle ones)")) : ""}.</p>
        <ul class="cw-p">${P.map((x) => `<li${Number(x.amt) > 0 ? "" : ` class="off"`}><span>${esc(short(x.d))}</span><b class="num">${S(x.amt)}</b>${Number(x.cost) ? `<em>${esc(T("сдали {a}, расход {b}", "здали {a}, витрати {b}", "brought {a}, costs {b}").replace("{a}", F(x.sum)).replace("{b}", F(x.cost)))}</em>` : ""}${Number(x.amt) > 0 ? "" : `<em>${esc(T("в середину не входит", "до середини не входить", "not counted"))}</em>`}</li>`).join("")}</ul>`;
    }
    const h = Number(r.ships) ? T("За шесть недель было отгрузок: {a}. Заплатили в тот же день: {b}.", "За шість тижнів було відвантажень: {a}. Заплатили того ж дня: {b}.", "Shipped {a} times in six weeks, paid the same day {b}.").replace("{a}", r.ships).replace("{b}", times(Number(r.same) || 0)) : "", w = Number(r.n) ? " " + T("Платил {d}: {n} из 6.", "Платив {d}: {n} з 6.", "Paid {d}: {n} of 6.").replace("{d}", on).replace("{n}", times(r.n)) : "";
    return `<p>${esc(T("Ждём оплату того, что отгрузили в этот день.", "Чекаємо оплату того, що відвантажили цього дня.", "We expect payment for what was shipped that day.") + " " + h + w)}</p>
      ${docs(L, r)}`;
  }
  const row = (r, on) => `<details class="cw-r"><summary><span class="cw-n">${r.cp ? `<button type="button" data-cw-cp="${esc(r.cp)}">${esc(r.counterparty)}</button>` : esc(r.counterparty)}<small>${esc(why(r, on))}</small></span><b class="num">${S(r.amount)}</b></summary><div class="cw-m">${more(r, on)}</div></details>`;
  function group(name, note, L, on) { return L.length ? `<section class="cw-g"><h3><span>${esc(name)} <i>${L.length}</i></span><b class="num">${S(L.reduce((a, r) => a + c2(r.amount), 0))}</b></h3><p>${esc(note)}</p>${L.map((r) => row(r, on)).join("")}</section>` : ""; }

  function body(d, desk, day, o) {
    const on = ON[dow(day)], R = d.rows || [], P = R.filter((r) => r.kind === "retail"), B = R.filter((r) => r.kind !== "retail" && r.why === "ship"), O = R.filter((r) => r.kind !== "retail" && (r.why === "old" || r.why === "both")), W = R.filter((r) => r.kind !== "retail" && r.why === "week"), sum = c2(R.reduce((a, r) => a + c2(r.amount), 0)), rnd = o.round && c2(sum) !== Math.round(sum);
    return `<h2 class="d-title">${esc(T("Ждём ещё", "Чекаємо ще", "Still expected"))}: <span class="num">${esc(F(sum))} ₴</span></h2>
      <p class="cw-s">${esc([desk, full(day), rnd ? T("в таблице округлено: ≈ {s}", "у таблиці округлено: ≈ {s}", "rounded in the table: ≈ {s}").replace("{s}", F(Math.round(sum)).replace(/[.,]00$/, "")) : ""].filter(Boolean).join(" · "))}</p>
      <p class="cw-i">${esc(T("Это ожидание, а не долг и не план: сайт сам судит по прошлым неделям и накладным. Кто уже заплатил, сюда не входит.", "Це очікування, а не борг і не план: сайт сам судить за минулими тижнями та накладними. Хто вже заплатив, сюди не входить.", "This is a guess, not a debt or a plan: the site goes by past weeks and invoices. Those who have already paid are not here."))}</p>
      ${o.fresh ? `<p class="cw-i cw-new" role="status">${esc(T("Пока таблица была открыта, пришли новые данные. Число в ней обновлено.", "Поки таблиця була відкрита, надійшли нові дані. Число в ній оновлено.", "New data came in; the number in the table is updated."))}</p>` : ""}
      ${R.length ? group(T("Точки", "Точки", "Shops"), T("Сколько точка обычно сдаёт {d}, уже без её расходов.", "Скільки точка зазвичай здає {d}, уже без її витрат.", "What the shop usually brings {d}, after its costs.").replace("{d}", on), P, on)
        + group(T("Покупатели с накладными", "Покупці з накладними", "Buyers with invoices"), T("Сумма накладных этого дня у тех, кто обычно платит сразу.", "Сума накладних цього дня у тих, хто зазвичай платить одразу.", "Invoices of this day for those who usually pay at once."), B, on)
        + group(T("Покупатели, платят и за прошлое", "Покупці, платять і за минуле", "Buyers who also pay for earlier"), T("{d} они обычно платят и за прошлые отгрузки. Старые накладные закрываются первыми, поэтому не оплачены самые свежие.", "{d} вони зазвичай платять і за минулі відвантаження. Старі накладні закриваються першими, тому не оплачені найсвіжіші.", "{d} they usually pay for earlier shipments too. Old invoices are closed first, so the latest are unpaid.").replace("{d}", on[0].toUpperCase() + on.slice(1)), O, on)
        + group(T("Покупатели, обычная сумма", "Покупці, звичайна сума", "Buyers, the usual sum"), T("Сколько обычно платят {d}. На дни вперёд прошлые отгрузки не прибавляем: их ещё могут оплатить раньше.", "Скільки зазвичай платять {d}. На дні вперед минулі відвантаження не додаємо: їх ще можуть оплатити раніше.", "What they usually pay {d}. Earlier shipments are not added ahead: they may be paid sooner.").replace("{d}", on), W.filter((r) => r.inv), on)
        + group(T("Покупатели, накладной ещё нет", "Покупці, накладної ще немає", "Buyers, no invoice yet"), T("Сколько обычно платят {d}. Придёт накладная, и сумма станет точной.", "Скільки зазвичай платять {d}. Надійде накладна, і сума стане точною.", "What they usually pay {d}. The invoice will make it exact.").replace("{d}", on), W.filter((r) => !r.inv), on) : `<p class="cw-i">${esc(T("Все, кого ждали, уже заплатили.", "Усі, кого чекали, уже заплатили.", "Everyone expected has paid."))}</p>`}
      ${R.length ? `<p class="cw-t"><span>${esc(T("Итого ждём", "Разом чекаємо", "Total expected"))}</span><b class="num">${esc(F(sum))} ₴</b></p>` : ""}`;
  }

  // q: desk, name, day, shown — число, которое человек видел (уже округлённое, если round), sync — обновить таблицу под ним
  let seq = 0;
  async function open(q) {
    const my = ++seq; ctx.openDrawer(`<div class="cw" id="cwBox"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`); const box = document.querySelector("#cwBox"); let d;
    try { d = await Api.rpc("cash_expect_why", { p: { desk: q.desk, day: q.day } }); } catch (e) { if (my === seq && box.isConnected) box.innerHTML = `<h2 class="d-title">${esc(T("Ждём ещё", "Чекаємо ще", "Still expected"))}</h2><p class="cw-i">${esc(ctx.errText(e))}</p>`; return; }
    if (my !== seq || !box.isConnected) return;
    const now = c2(d.left), was = q.shown == null ? null : c2(q.shown), diff = was !== null && (q.round ? Math.round(now) : now) !== was;
    box.innerHTML = body(d, q.name, q.day, { round: q.round, fresh: diff && q.sync });
    box.onclick = (e) => {
      const c = e.target.closest("[data-cw-cp]"), x = e.target.closest("[data-cw-doc]"); if (!c && !x) return; e.preventDefault();   // внутри строки: карточка открывается, строка не раскрывается
      if (c) ctx.cp(Number(c.dataset.cwCp)); else ctx.doc(x.dataset.k, x.dataset.cwDoc);
    };
    if (diff && q.sync) q.sync();
  }
  const btn = (t, attr) => `<button type="button" class="cw-b" ${attr} title="${esc(T("Откуда эта цифра", "Звідки ця цифра", "Where this number comes from"))}">${t}<i aria-hidden="true">?</i><span class="cw-sr">. ${esc(T("Откуда эта цифра", "Звідки ця цифра", "Where this number comes from"))}</span></button>`;
  return { open, btn };
};
