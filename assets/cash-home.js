// Кассы на главной у владельца и директора (Оля, 28.12.2026 — Вариант 1):
// Две главные кассы (Кременчук и Миргород) одна под другой, без выпадающего списка и лишних колонок.
// Сверху: дата, отдельно остаток Кременчука, отдельно Миргорода и «Всего в кассах».
// В каждой кассе: название, «На начало» и «На конец», маршруты (раскрываются в точки по нажатию),
// остальные строки и итог за день — в 4 колонках: Маршрут / точка · Приход · Расход · Комментарий.
window.adonaiCashHome = (ctx) => {
  "use strict";
  const { esc, money, isoToday, Api } = ctx;
  const T = (ru, uk, en) => (ctx.lang === "uk" ? uk : ctx.lang === "en" ? en : ru);
  const $ = (s) => document.querySelector(s);
  const get = (k) => { try { return localStorage.getItem(k) || ""; } catch (_) { return ""; } };
  const put = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* ignore */ } };
  const ALL_KEY = "adonai.ck.all";

  let day = isoToday();
  let mainDesks = [];
  let extraDesks = [];
  let views = new Map();     // deskId -> look() result
  let books = new Map();     // deskId -> { opening, closing }
  let closings = new Map();  // deskId -> { closed, day_count, last_count, book }
  let guardByDesk = new Map(); // deskId -> { count, delta }
  let openGroups = new Map(); // deskId -> Set(groupName)
  let allExpanded = get(ALL_KEY) === "1";
  let extraOpen = false;
  let seq = 0;
  let at = 0;

  const numFmt = (n) => (Number(n) ? esc(money(n)).replace(/([.,]\d\d)$/, "<i>$1</i>") : "");
  const moneyFull = (n) => (n == null || Number.isNaN(Number(n))) ? "—" : `${esc(money(Number(n)))} ₴`;
  const curLabel = (d) => (!d || !d.currency || d.currency === "UAH") ? "₴" : esc(d.currency);
  const fmtBal = (n, d) => (n == null || Number.isNaN(Number(n))) ? "—" : `${esc(money(Number(n)))} ${curLabel(d)}`;

  const openSetOf = (id) => {
    if (!openGroups.has(id)) openGroups.set(id, new Set());
    return openGroups.get(id);
  };
  const isGroupOpen = (deskId, gName) => allExpanded || openSetOf(deskId).has(gName);

  function sortDesks(list) {
    const active = (list || []).filter((d) => d && d.active);
    const rank = (d) => {
      const n = String(d.name || "").toLowerCase();
      if (n.includes("кременч")) return 0;
      if (n.includes("миргород")) return 1;
      if (n.includes("инкассат") || n.includes("інкасат")) return 90;
      return d.is_main ? 2 : 10;
    };
    const sorted = [...active].sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name), "ru"));
    const main = sorted.filter((d) => rank(d) < 50);
    const extra = sorted.filter((d) => rank(d) >= 50);
    if (!main.length && extra.length) return { main: extra, extra: [] };
    return { main, extra };
  }

  function closingOf(d) {
    const bk = books.get(d.id);
    if (bk && bk.closing != null) return Number(bk.closing);
    return day === isoToday() && d.balance != null ? Number(d.balance) : null;   // d.balance — остаток на сейчас, прошлому дню не годится
  }

  function openingOf(d) {
    const bk = books.get(d.id);
    if (bk && bk.opening != null) return Number(bk.opening);
    return null;
  }

  function renderTopChips() {
    const host = $("#ckChips");
    if (!host) return;
    let total = 0;
    let hasTotal = false, gap = false;
    const chips = mainDesks.map((d) => {
      const cl = closingOf(d);
      if (cl != null && (!d.currency || d.currency === "UAH")) { total += cl; hasTotal = true; }
      if (cl == null) gap = true;   // без одной кассы «Всего» было бы неправдой
      return `<span class="ck-chip"><span>${esc(d.name)}:</span> <b class="num">${fmtBal(cl, d)}</b></span>`;
    });
    if (hasTotal && !gap && mainDesks.length > 1) {
      chips.push(`<span class="ck-chip ck-chip-tot"><span>${esc(T("Всего в кассах:", "Разом у касах:", "Total in desks:"))}</span> <b class="num">${moneyFull(Math.round(total * 100) / 100)}</b></span>`);
    }
    host.innerHTML = chips.join("");
  }

  // внесено на сайте, а такой же ордер из один-эс ещё не пришёл: в остаток не входит (Оля, 29.12.2026: «Да, сделай пометку»)
  const lateTag = (n) => (n ? `<span class="ck-w">${esc(T("ждёт 1С: {n}", "чекає 1С: {n}", "waiting for 1C: {n}").replace("{n}", n))}</span>` : "");

  function renderGroup(deskId, g, idx) {
    const on = isGroupOpen(deskId, g.name);
    const m = g.rows.length;
    const full = g.n > 0 && g.n === m && !g.rest;
    const note = g.rest
      ? (g.n ? T("внесено {n}", "внесено {n}", "entered {n}").replace("{n}", g.n) : "")
      : T("внесено {n} из {m}", "внесено {n} з {m}", "entered {n} of {m}").replace("{n}", g.n).replace("{m}", m);
    const late = lateTag(g.late);
    const inVal = Number(g.g) ? `+${numFmt(g.g)}` : "";
    const outVal = Number(g.o) ? `−${numFmt(g.o)}` : "";

    const headRow = `<tr class="ck-g${full ? " ck-full" : g.n ? "" : " ck-no"}" data-desk="${esc(deskId)}" data-g="${idx}">
      <td class="n"><button type="button" aria-expanded="${on}">${esc(g.name)}</button></td>
      <td class="s ck-in">${inVal}</td>
      <td class="s ck-out">${outVal}</td>
      <td class="m">${[esc(note), late].filter(Boolean).join(" · ")}</td>
    </tr>`;

    if (!on) return headRow;

    const childRows = g.rows.map((r) => {
      const rIn = Number(r.g) ? `+${numFmt(r.g)}` : "";
      const rOut = Number(r.o) ? `−${numFmt(r.o)}` : "";
      return `<tr class="ck-r${r.done ? " ck-done" : " ck-no"}">
        <td class="n" title="${esc(r.name)}">${esc(r.name)}</td>
        <td class="s ck-in">${rIn}</td>
        <td class="s ck-out">${rOut}</td>
        <td class="m" title="${esc(r.note)}">${r.html}</td>
      </tr>`;
    }).join("");

    return headRow + childRows;
  }

  function renderGuardBadge(d) {
    const g = guardByDesk.get(d.id);
    if (!g || !g.count) return "";
    const href = `#/cash/${encodeURIComponent(d.id)}`;
    const sgn = g.delta < 0 ? "−" : "+";
    return `<a class="ck-fact ck-fact-guard" href="${href}" title="${esc(T("После закрытия кассы в 1С проведены или изменены документы задним числом — нажмите, чтобы проверить", "Після закриття каси в 1С проведено або змінено документи заднім числом — натисніть, щоб перевірити", "Backdated edits detected after cash closing"))}">🛡️ ${esc(T("Задним числом:", "Заднім числом:", "Backdated:"))} <b>${g.count}</b> (${sgn}${fmtBal(Math.abs(g.delta), d)})</a>`;
  }

  function renderFactBadge(d) {
    const gTag = renderGuardBadge(d);
    const st = closings.get(d.id);
    const isToday = day === isoToday();
    const dc = st && st.day_count;
    const lc = (st && st.last_count) || (isToday ? d.last_count : null);
    const href = `#/cash/${encodeURIComponent(d.id)}`;
    const fmtShortDay = (s) => (s && s.length >= 10 ? `${s.slice(8, 10)}.${s.slice(5, 7)}` : "");
    if (dc) {
      const df = Math.round(Number(dc.live_diff != null ? dc.live_diff : dc.diff) * 100) / 100;
      if (Math.abs(df) < 0.005) {
        return `${gTag}<a class="ck-fact ck-fact-ok" href="${href}" title="${esc(T("Факт по купюрам сходится с документами", "Факт по купюрах збігається з документами", "Fact matches book"))}">${esc(T("Факт:", "Факт:", "Fact:"))} <b>${fmtBal(dc.counted, d)}</b> · ✓</a>`;
      }
      const cls = df < 0 ? "ck-fact-short" : "ck-fact-over";
      const lbl = df < 0 ? T("недостача", "нестача", "shortage") : T("излишек", "надлишок", "surplus");
      const sgn = df < 0 ? "−" : "+";
      return `${gTag}<a class="ck-fact ${cls}" href="${href}" title="${esc(T("Факт отличается от остатка по документам", "Факт відрізняється від залишку за документами", "Fact differs from book"))}">${esc(T("Факт:", "Факт:", "Fact:"))} <b>${fmtBal(dc.counted, d)}</b> · ${esc(lbl)} <b>${sgn}${fmtBal(Math.abs(df), d)}</b></a>`;
    }
    if (isToday) {
      const out = [];
      if (gTag) out.push(gTag);
      out.push(`<a class="ck-fact ck-fact-warn" href="${href}">${esc(T("Сегодня не закрыта", "Сьогодні не закрита", "Not closed today"))}</a>`);
      if (lc) {
        const df = Math.round(Number(lc.live_diff != null ? lc.live_diff : lc.diff) * 100) / 100;
        if (Math.abs(df) >= 0.005) {
          const cls = df < 0 ? "ck-fact-short" : "ck-fact-over";
          const lbl = df < 0 ? T("недостача", "нестача", "shortage") : T("излишек", "надлишок", "surplus");
          const sgn = df < 0 ? "−" : "+";
          out.push(`<a class="ck-fact ${cls}" href="${href}" title="${esc(T("Последний внесённый факт:", "Останній внесений факт:", "Last fact:") + " " + fmtBal(lc.counted, d))}">${esc(T("Факт", "Факт", "Fact"))} ${esc(fmtShortDay(lc.day))}: ${esc(lbl)} <b>${sgn}${fmtBal(Math.abs(df), d)}</b></a>`);
        }
      }
      return out.join("");
    }
    return `${gTag}<span class="ck-fact ck-fact-none">${esc(T("Факт не внесён", "Факт не внесено", "No fact"))}</span>`;
  }

  function renderDeskCard(d) {
    const v = views.get(d.id);
    const op = openingOf(d);
    const cl = closingOf(d);
    const groups = (v && v.groups) || [];
    const M = (v && v.moves) || { n: 0, i: 0, o: 0 };
    const L = (v && v.late) || { n: 0, i: 0, o: 0 };
    const sumOf = (k) => Math.round(groups.reduce((s, g) => s + (Number(g[k]) || 0), 0) * 100) / 100;
    const sumIn = sumOf("g");
    const sumOut = sumOf("o");

    let bodyHtml = "";
    if (!v) {
      bodyHtml = `<tr><td class="all"><div class="sk sk-line"></div></td></tr>`;
    } else if (v.error) {
      bodyHtml = `<tr><td class="all">${esc(v.error)}</td></tr>`;
    } else if (!groups.length && !M.n) {
      bodyHtml = `<tr><td class="all">${esc(T("За этот день операций нет.", "За цей день операцій немає.", "No operations for this day."))}</td></tr>`;
    } else {
      bodyHtml = groups.map((g, i) => renderGroup(d.id, g, i)).join("");
    }

    const footHtml = (!v || v.error || (!groups.length && !M.n)) ? "" :
      (M.n ? `<tr class="ck-mv">
        <td class="n">${esc(T("Перемещения и банк", "Переміщення і банк", "Transfers & bank"))}</td>
        <td class="s ck-in">${Number(M.i) ? `+${numFmt(M.i)}` : ""}</td>
        <td class="s ck-out">${Number(M.o) ? `−${numFmt(M.o)}` : ""}</td>
        <td class="m">${[esc(T("не оборот", "не оборот", "not turnover")), lateTag(M.late)].filter(Boolean).join(" · ")}</td>
      </tr>` : "")
      + `<tr class="ck-sum">
        <td class="n">${esc(T("Итого за день", "Разом за день", "Day total"))}</td>
        <td class="s ck-in">${sumIn ? `+${numFmt(sumIn)}` : "0"}</td>
        <td class="s ck-out">${sumOut ? `−${numFmt(sumOut)}` : "0"}</td>
        <td class="m"></td>
      </tr>`
      + (L.n ? `<tr class="ck-late">
        <td class="n">${esc(T("Из них ждёт 1С", "З них чекає 1С", "Of these, waiting for 1C"))}</td>
        <td class="s ck-in">${L.i ? `+${numFmt(L.i)}` : ""}</td>
        <td class="s ck-out">${L.o ? `−${numFmt(L.o)}` : ""}</td>
        <td class="m">${esc(T("ордеров: {n}, в остаток на конец ещё не вошли", "ордерів: {n}, у залишок на кінець ще не увійшли", "orders: {n}, not in the end balance yet").replace("{n}", L.n))}</td>
      </tr>` : "");

    return `<div class="ck-desk" data-desk-card="${esc(d.id)}">
      <div class="ck-dh">
        <div class="ck-dh-l">
          <a class="ck-dn" href="#/cash/${encodeURIComponent(d.id)}">${esc(d.name)}</a>
        </div>
        <div class="ck-dh-r num">
          <span class="ck-b">${esc(T("На начало:", "На початок:", "Start:"))} <b>${fmtBal(op, d)}</b></span>
          <span class="ck-b ck-b-end">${esc(T("На конец:", "На кінець:", "End:"))} <b>${fmtBal(cl, d)}</b></span>
          ${renderFactBadge(d)}
        </div>
      </div>
      <table class="ck-t">
        <thead>
          <tr>
            <th class="n">${esc(T("Маршрут / точка", "Маршрут / точка", "Route / shop"))}</th>
            <th class="s">${esc(T("Приход", "Надходження", "In"))}</th>
            <th class="s">${esc(T("Расход", "Видаток", "Out"))}</th>
            <th class="m">${esc(T("Комментарий", "Коментар", "Comment"))}</th>
          </tr>
        </thead>
        <tbody>${bodyHtml}</tbody>
        <tfoot>${footHtml}</tfoot>
      </table>
    </div>`;
  }

  function draw() {
    renderTopChips();
    const listEl = $("#ckDesks");
    if (listEl) {
      listEl.innerHTML = mainDesks.map(renderDeskCard).join("");
    }
    const allBtn = $("#ckAll");
    if (allBtn) {
      const hasAny = mainDesks.some((d) => { const v = views.get(d.id); return v && v.groups && v.groups.length; });
      allBtn.hidden = !hasAny;
      allBtn.textContent = allExpanded ? T("Свернуть точки", "Згорнути точки", "Collapse") : T("Все точки", "Усі точки", "All shops");
      allBtn.setAttribute("aria-pressed", String(allExpanded));
    }
    const extraWrap = $("#ckExtra");
    if (extraWrap) {
      if (!extraDesks.length) {
        extraWrap.innerHTML = "";
        extraWrap.hidden = true;
      } else {
        extraWrap.hidden = false;
        const summary = extraDesks.map((d) => `${d.name}: ${fmtBal(closingOf(d), d)}`).join(" · ");
        extraWrap.innerHTML = `<details class="ck-other"${extraOpen ? " open" : ""}>
          <summary>${esc(T("Другие кассы", "Інші каси", "Other desks"))} · <span class="num">${summary}</span></summary>
          <div class="ck-other-body">${extraOpen ? extraDesks.map(renderDeskCard).join("") : ""}</div>
        </details>`;
      }
    }
  }

  async function fetchBook(deskId) {
    if (!Api) return null;
    try {
      const b = await Api.rpc("cash_book", { p: { desk: deskId, from: day, to: day } });
      if (!b) return null;
      const d0 = Array.isArray(b.days) && b.days[0];
      return {
        opening: d0 && d0.opening != null ? d0.opening : b.opening,
        closing: d0 && d0.closing != null ? d0.closing : b.closing
      };
    } catch (_) {
      return null;
    }
  }

  async function fetchClosings() {
    if (!Api) return null;
    try {
      return await Api.rpc("cash_closing_status", { p_day: day });
    } catch (_) {
      return null;
    }
  }

  async function fetchGuardAlerts() {
    if (!Api) return null;
    try {
      return await Api.rpc("cash_closed_alerts_list", { p_desk: null, p_include_resolved: false });
    } catch (_) {
      return null;
    }
  }

  async function show() {
    const my = ++seq;
    const box = $("#ckBox");
    if (!box || !mainDesks.length) return;
    box.classList.add("ck-busy");

    const targets = extraOpen ? [...mainDesks, ...extraDesks] : [...mainDesks];

    // Fetch exact start/end balances, daily closing facts, and guard alerts in parallel
    const bookPromises = targets.map((d) => fetchBook(d.id).then((bk) => [d.id, bk]));
    const closingPromise = fetchClosings();
    const guardPromise = fetchGuardAlerts();

    // Fetch look() sequentially because cash-grid.js shares module-level seq state
    const newViews = new Map(views);
    for (const d of targets) {
      if (my !== seq) return;
      try {
        const v = await ctx.look(d.id, day);
        if (my !== seq) return;
        if (v) newViews.set(d.id, v);
      } catch (e) {
        if (my !== seq) return;
        newViews.set(d.id, { groups: [], moves: { n: 0, i: 0, o: 0 }, error: ctx.errText(e) });
      }
    }

    const [bkPairs, clRes, gRes] = await Promise.all([Promise.all(bookPromises), closingPromise, guardPromise]);
    if (my !== seq) return;
    bkPairs.forEach(([id, bk]) => { if (bk) books.set(id, bk); });
    const nextClosings = new Map();
    ((clRes && clRes.desks) || []).forEach((x) => { if (x && x.desk_id) nextClosings.set(x.desk_id, x); });
    closings = nextClosings;
    const nextGuard = new Map();
    ((gRes && gRes.rows) || []).forEach((a) => {
      if (!a || !a.desk_id) return;
      const curG = nextGuard.get(a.desk_id) || { count: 0, delta: 0 };
      curG.count += 1;
      curG.delta = Math.round((curG.delta + (Number(a.delta) || 0)) * 100) / 100;
      nextGuard.set(a.desk_id, curG);
    });
    guardByDesk = nextGuard;

    views = newViews;
    at = Date.now();
    box.classList.remove("ck-busy");
    draw();
  }

  async function load() {
    if (!$("#ckBox")) return;
    try { await ctx.fresh(); } catch (_) { /* ignore */ }
    const s = sortDesks(ctx.desks());
    mainDesks = s.main;
    extraDesks = s.extra;
    if (!mainDesks.length) {
      const b = $("#ckBox");
      if (b) b.remove();
      return;
    }
    await show();
  }

  function html() {
    return `<section class="card cg ck fade-in" id="ckBox">
      <div class="ck-top">
        <div class="ck-top-l">
          <h2 class="cg-h"><a href="#/cash">${esc(T("Кассы", "Каси", "Cash desks"))}</a></h2>
          <input type="date" id="ckDay" value="${day}" max="${isoToday()}" aria-label="${esc(T("Дата", "Дата", "Date"))}">
          <button type="button" class="ck-all" id="ckAll" hidden></button>
        </div>
        <div class="ck-chips" id="ckChips"></div>
      </div>
      <div class="ck-desks" id="ckDesks">
        <div class="ck-desk"><div class="sk sk-line"></div></div>
      </div>
      <div id="ckExtra" hidden></div>
    </section>`;
  }

  function wire() {
    window.adonaiDate.field($("#ckDay"), { min: "2020-01-01" });
    $("#ckDay").onchange = (e) => {
      const d = e.target.value;
      if (!/^\d{4}-\d\d-\d\d$/.test(d) || d > isoToday()) { e.target.value = day; return; }
      day = d;
      books = new Map();
      closings = new Map();
      show();
    };
    $("#ckAll").onclick = () => {
      allExpanded = !allExpanded;
      openGroups = new Map();
      put(ALL_KEY, allExpanded ? "1" : "0");
      draw();
    };
    const onDeskClick = (e) => {
      const tr = e.target.closest("tr[data-g]");
      if (!tr) return;
      const deskId = tr.dataset.desk;
      const idx = Number(tr.dataset.g);
      const v = views.get(deskId);
      const g = v && v.groups && v.groups[idx];
      if (!g) return;
      const key = e.target.tagName === "BUTTON";
      if (allExpanded) {
        allExpanded = false;
        put(ALL_KEY, "0");
        mainDesks.concat(extraDesks).forEach((d) => {
          const dv = views.get(d.id);
          if (dv && dv.groups) openGroups.set(d.id, new Set(dv.groups.map((x) => x.name)));
        });
      }
      const set = openSetOf(deskId);
      if (set.has(g.name)) set.delete(g.name); else set.add(g.name);
      draw();
      if (key) {
        const b = $(`tr[data-desk="${CSS.escape(deskId)}"][data-g="${idx}"] button`);
        if (b) b.focus({ preventScroll: true });
      }
    };
    $("#ckDesks").onclick = onDeskClick;
    $("#ckExtra").onclick = (e) => {
      const sum = e.target.closest("summary");
      if (sum) {
        const det = sum.parentElement;
        setTimeout(() => {
          extraOpen = !!det.open;
          if (extraOpen && extraDesks.some((d) => !views.has(d.id))) show();
          else draw();
        }, 0);
        return;
      }
      onDeskClick(e);
    };
  }

  async function mount(pane) {
    if (!pane) return;
    day = isoToday();
    views = new Map();
    books = new Map();
    closings = new Map();
    openGroups = new Map();
    extraOpen = false;
    pane.innerHTML = html();
    wire();
    const box = $("#ckBox");
    try { await ctx.fresh(); } catch (e) {
      const el = $("#ckDesks");
      if (el) el.innerHTML = `<div class="ck-desk ck-err">${esc(ctx.errText(e))}</div>`;
      return;
    }
    if (!box || !box.isConnected) return;
    const s = sortDesks(ctx.desks());
    mainDesks = s.main;
    extraDesks = s.extra;
    if (!mainDesks.length) { box.remove(); return; }
    draw();
    await show();
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && $("#ckBox") && Date.now() - at > 60000) load();
  });

  return { mount, load };
};
