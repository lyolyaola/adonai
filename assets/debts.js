/* «Задолженность контрагентов» — дебиторка и кредиторка на дату (Оля, 22.12.2026: директор просил, помощник не смог выдать).
   Вкладка в «Отчётах», только просмотр. Как в один-эс: организация → контрагент (с кодом) → договор (с кодом).
   + контрагент должен нам (дебиторка), − мы должны (кредиторка). Расхождения с один-эс только показываются.
   Основной вид (Оля 23.12.2026 «Да, так»): одна сумма на контрагента, без своих, банка, ведомостей и закрытых организаций;
   «Как в один-эс» — всё по договорам. */
(() => {
  const nf = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const m2 = (x) => { const v = Number(x) || 0; return Math.abs(v) < 0.005 ? "—" : nf.format(v); };
  const dmy = (iso) => iso ? String(iso).slice(0, 10).split("-").reverse().join(".") : "";
  const KIND = { own: "своя", bank: "банк", budget: "бюджет", shop: "своя точка", buyer: "покупатель", supplier: "поставщик", external: "пост. и покуп." };
  const PAGE = 200;
  const st = { at: "", org: "", q: "", side: "all", view: "main", by: "cp", open: new Set(), shown: PAGE };
  let data = null, rid = 0, qT = 0;

  function lastDay(iso) { // the movement time of 1C is the start of the Kyiv day; show it as a date
    if (!iso) return "";
    const d = new Date(iso); if (isNaN(d)) return dmy(iso);
    return new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
  }

  const orgNames = () => new Map(((data && data.org_list) || []).concat((data && data.orgs) || []).map((o) => [o.o, o.name]));

  /* rows → groups: by counterparty (all its contracts) or by organization (its counterparties) */
  // main view: the contracts of one counterparty are summed into one figure (by organization: within each organization)
  function groups() {
    const rows = (data && data.rows) || [], map = new Map(), orgName = orgNames(), net = data && data.view === "main";
    rows.forEach((r) => {
      const key = st.by === "org" ? (r.o || "") : (r.p || r.c);
      let g = map.get(key);
      if (!g) { g = { key, name: st.by === "org" ? (orgName.get(r.o) || "Без организации") : (r.pn || "—"), code: st.by === "org" ? "" : r.pc, cp: r.cp, k: r.k, deb: 0, cred: 0, diff: 0, rows: [], np: new Map() }; map.set(key, g); }
      const b = Number(r.b) || 0;
      if (net) g.np.set(r.p || r.c, (g.np.get(r.p || r.c) || 0) + b);
      else if (b > 0) g.deb += b; else g.cred -= b;
      if (r.x != null && Math.abs(b - Number(r.x)) >= 0.005) g.diff++;
      g.rows.push(r);
    });
    const gs = Array.from(map.values());
    if (net) gs.forEach((g) => g.np.forEach((v) => { v = Math.round(v * 100) / 100; if (v > 0) g.deb += v; else g.cred -= v; }));
    return gs.filter((g) => g.deb >= 0.005 || g.cred >= 0.005 || g.diff).sort((a, b) => (b.deb + b.cred) - (a.deb + a.cred));
  }

  async function load(ctx, body) {
    const my = ++rid;
    body.innerHTML = `<div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
    const p = { at: st.at, side: st.side, view: st.view };
    if (st.org) p.org = st.org;
    if (st.q) p.q = st.q;
    try {
      const r = await ctx.Api.rpc("report_debts", { p });
      if (my !== rid) return;
      data = r; st.shown = PAGE; draw(ctx, body); orgOptions(ctx);
    } catch (e) {
      if (my !== rid) return;
      const m = String((e && e.message) || "");
      body.innerHTML = `<div class="card empty"><p>${ctx.esc(/not_allowed/.test(m) ? "Нет доступа к этому отчёту." : /bad_date/.test(m) ? "Выберите дату не раньше 31.12.2025: долги считаются с 1 января 2026." : /fetch|network/i.test(m) ? "Нет связи с сервером. Проверьте интернет." : "Не получилось открыть отчёт. Попробуйте ещё раз.")}</p></div>`;
    }
  }

  function draw(ctx, body) {
    const { esc } = ctx, T = (data && data.totals) || {}, gs = groups(), snap = data && data.snapshot;
    if (!gs.length) { body.innerHTML = `<div class="card empty"><h3>Долгов нет</h3><p>${esc("На " + dmy(data && data.at) + " по выбранному отбору долгов нет.")}</p></div>`; return; }
    const tot = gs.reduce((a, g) => { a.deb += g.deb; a.cred += g.cred; return a; }, { deb: 0, cred: 0 });
    const saldo = tot.deb - tot.cred;
    const chk = snap
      ? (Number(T.diff) ? `<span class="rd-chk bad">Расходится с один-эс: ${T.diff} дог.</span>` : `<span class="rd-chk ok">Совпадает с один-эс</span>`)
      : `<span class="rd-chk">Сверка с один-эс на эту дату: остатков из один-эс нет</span>`;
    const head = `<div class="rd-sum">
        <span>Нам должны <b class="num in">${m2(tot.deb)}</b></span><span>Мы должны <b class="num out">${m2(tot.cred)}</b></span>
        <span>Сальдо <b class="num ${saldo < 0 ? "out" : "in"}">${m2(saldo)}</b></span>
        <span class="rd-mut">${T.partners || 0} контр. · ${T.contracts || 0} дог. · на ${esc(dmy(data.at))}${data.view === "main" ? " · без своих, банка и закрытых" : " · как в один-эс"}</span>${chk}</div>`;
    const cols = `<span class="num">Нам должны</span><span class="num">Мы должны</span>${snap ? `<span class="num">В один-эс</span>` : ""}`;
    const line = (g) => {
      const op = st.open.has(g.key);
      const name = `${esc(g.name)}${g.code ? ` <i class="rd-code">${esc(g.code)}</i>` : ""}${g.k && KIND[g.k] && st.by === "cp" ? ` <i class="rd-k">${esc(KIND[g.k])}</i>` : ""}`;
      const x = g.rows.reduce((a, r) => a + (r.x == null ? 0 : Number(r.x)), 0);
      return `<button type="button" class="rd-row rd-g${g.diff ? " rd-bad" : ""}" data-g="${esc(g.key)}"><span class="rd-n"><b class="rd-tg">${op ? "▾" : "▸"}</b>${name}</span>
          <span class="num in">${m2(g.deb)}</span><span class="num out">${m2(g.cred)}</span>${snap ? `<span class="num">${m2(x)}</span>` : ""}</button>`
        + (op ? g.rows.map((r) => sub(r)).join("") : "");
    };
    const orgName = orgNames();
    const sub = (r) => {
      const b = Number(r.b) || 0, bad = r.x != null && Math.abs(b - Number(r.x)) >= 0.005;
      const who = st.by === "org" ? `${esc(r.pn || "—")} <i class="rd-code">${esc(r.pc || "")}</i> · ${esc(r.cn || "")}` : `${esc(orgName.get(r.o) || "Без организации")} · ${esc(r.cn || "")}`;
      return `<div class="rd-row rd-c${bad ? " rd-bad" : ""}"><span class="rd-n">${who} <i class="rd-code">${esc(r.cc || "")}</i>${r.l ? ` <i class="rd-mut">посл. ${esc(lastDay(r.l))}</i>` : ""}${r.cp ? ` <button type="button" class="rd-cp" data-cp="${esc(r.cp)}" title="Карточка контрагента">↗</button>` : ""}</span>
        <span class="num in">${b > 0 ? m2(b) : "—"}</span><span class="num out">${b < 0 ? m2(-b) : "—"}</span>${snap ? `<span class="num${bad ? " out" : ""}">${m2(r.x)}</span>` : ""}</div>`;
    };
    const shown = gs.slice(0, st.shown);
    body.innerHTML = `<div class="card rd fade-in">${head}
      <div class="rd-tab${snap ? " rd-x" : ""}"><div class="rd-row rd-hd"><span class="rd-n">${st.by === "org" ? "Организация" : "Контрагент"}</span>${cols}</div>
      ${shown.map(line).join("")}
      <div class="rd-row rd-tot"><span class="rd-n">Итого</span><span class="num in">${m2(tot.deb)}</span><span class="num out">${m2(tot.cred)}</span>${snap ? `<span class="num">${m2((Number(T.onec_deb) || 0) - (Number(T.onec_cred) || 0))}</span>` : ""}</div></div>
      ${gs.length > st.shown ? `<button type="button" class="btn btn-sm rd-more" id="rdMore">Показать ещё (${gs.length - st.shown})</button>` : ""}
      <p class="muted rd-note">Долги по договорам из один-эс: долг на 1 января 2026 из регистра «Взаиморасчёты с контрагентами», дальше документы 2026 года.${data.view === "main" ? " Здесь договоры одного контрагента сложены в одну сумму, свои организации и точки, банк, бюджет, зарплатные ведомости, внутренние перемещения и закрытые организации не показаны. Всё по договорам — кнопка «Как в один-эс»." : ""} Нажмите на строку, чтобы увидеть договоры, ↗ откроет карточку контрагента. Здесь только просмотр, ничего не исправляется.</p></div>`;
    body.onclick = (e) => {
      const cpb = e.target.closest("[data-cp]"); if (cpb) { e.stopPropagation(); ctx.cpPeek(Number(cpb.dataset.cp)); return; }
      const g = e.target.closest("[data-g]"); if (g) { const k = g.dataset.g; st.open.has(k) ? st.open.delete(k) : st.open.add(k); draw(ctx, body); return; }
      if (e.target.closest("#rdMore")) { st.shown += PAGE; draw(ctx, body); }
    };
  }

  function orgOptions(ctx) {
    const sel = document.getElementById("rdOrg"), list = (data && data.org_list) || [];
    if (!sel || sel.options.length === list.length + 1) return;
    const opt = (v, l) => `<option value="${ctx.esc(v)}"${String(st.org) === String(v) ? " selected" : ""}>${ctx.esc(l)}</option>`;
    sel.innerHTML = opt("", "Все организации") + list.map((o) => opt(o.o || "", o.name || "Без организации")).join("");
  }

  /* filters go into the reports' filter row (flt), the table into body */
  function render(flt, body, ctx) {
    const { esc } = ctx;
    if (!st.at) st.at = ctx.isoToday();
    const opt = (v, l, c) => `<option value="${esc(v)}"${String(c) === String(v) ? " selected" : ""}>${esc(l)}</option>`;
    const orgs = (data && data.org_list) || [];
    flt.innerHTML = `<label class="rd-at"><span>на</span><input type="date" class="sel-sm" id="rdAt" value="${esc(st.at)}" min="2025-12-31"></label>
      <div class="seg seg-sm" id="rdSide">${[["all", "Все"], ["deb", "Нам должны"], ["cred", "Мы должны"]].map(([k, n]) => `<button type="button" data-k="${k}" class="${st.side === k ? "on" : ""}">${n}</button>`).join("")}</div>
      <div class="seg seg-sm" id="rdBy">${[["cp", "По контрагентам"], ["org", "По организациям"]].map(([k, n]) => `<button type="button" data-k="${k}" class="${st.by === k ? "on" : ""}">${n}</button>`).join("")}</div>
      <select class="sel-sm" id="rdOrg">${opt("", "Все организации", st.org)}${orgs.map((o) => opt(o.o || "", o.name || "Без организации", st.org)).join("")}</select>
      <input type="search" class="sel-sm rd-q" id="rdQ" placeholder="Контрагент, договор или код" value="${esc(st.q)}">
      <div class="seg seg-sm" id="rdView">${[["main", "Основной"], ["onec", "Как в один-эс"]].map(([k, n]) => `<button type="button" data-k="${k}" class="${st.view === k ? "on" : ""}">${n}</button>`).join("")}</div>`;
    document.getElementById("rdAt").onchange = (e) => { if (!e.target.value) return; st.at = e.target.value; load(ctx, body); };
    document.getElementById("rdSide").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b || b.dataset.k === st.side) return; st.side = b.dataset.k; render(flt, body, ctx); load(ctx, body); };
    document.getElementById("rdBy").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b || b.dataset.k === st.by) return; st.by = b.dataset.k; st.open.clear(); render(flt, body, ctx); if (data) draw(ctx, body); };
    document.getElementById("rdOrg").onchange = (e) => { st.org = e.target.value; load(ctx, body); };
    document.getElementById("rdView").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b || b.dataset.k === st.view) return; st.view = b.dataset.k; st.org = ""; st.open.clear(); render(flt, body, ctx); load(ctx, body); };
    document.getElementById("rdQ").oninput = (e) => { clearTimeout(qT); qT = setTimeout(() => { st.q = e.target.value.trim(); load(ctx, body); }, 400); };
    if (!data) load(ctx, body); else draw(ctx, body);
  }

  window.adonaiDebts = render;
})();
