// Журналы документов (JOURNALS-001, 24.12.2026): поступления, заказы, реализации, возвраты, перемещения. Один журнал на все виды:
// вид переключается кнопкой, в строке метка «один-эс» или «Адонай». Считает и отбирает сервер (docs_journal, docs_flt),
// документ один-эс открывается только для просмотра, заказ сайта — своей карточкой. Названия и отборы в браузере не хранятся.
(() => {
  "use strict";
  const GROUPS = { receipts: ["main", "ntt", "proc", "retsup", "retntt"], sales: ["order", "sale", "ret", "invoice"], transfers: ["move", "writeoff", "gain", "count", "prod"], money: ["spend", "advance"] };
  const COLS = {
    receipts: ["st", "u", "b", "tm", "no", "src", "cp", "contract", "wh", "org", "dept", "sum", "paid", "in_no", "resp", "op", "comment"], order: ["st", "tm", "no", "src", "cp", "contract", "wh", "org", "sum", "agent", "route", "resp", "comment"],
    sales: ["st", "u", "b", "tm", "no", "src", "cp", "contract", "wh", "org", "sum", "paid", "agent", "route", "dept", "resp", "comment"], transfers: ["st", "u", "b", "tm", "no", "src", "wh", "wh2", "org", "dept", "route", "resp", "op", "comment"],
    writeoff: ["st", "u", "b", "tm", "no", "wh", "org", "dept", "sum", "op", "resp", "comment"], gain: ["st", "u", "b", "tm", "no", "wh", "org", "dept", "sum", "op", "resp", "comment"], count: ["st", "tm", "no", "wh", "org", "resp", "comment"],
    prod: ["st", "u", "b", "tm", "no", "wh", "org", "dept", "resp", "comment"], invoice: ["st", "tm", "no", "cp", "contract", "wh", "org", "dept", "sum", "resp", "comment"],
    spend: ["st", "tm", "no", "due", "cp", "agent", "org", "dept", "sum", "op", "resp", "comment"], advance: ["st", "u", "tm", "no", "agent", "org", "dept", "sum", "resp", "comment"] };
  const NOSUM = ["move", "count", "prod"];
  const PHONE = ["tm", "due", "sum", "cp", "wh", "wh2", "no", "src", "paid", "org", "contract", "agent", "route", "dept", "resp", "in_no", "comment", "st"];
  const keep = {};  // выбранное на время работы: период и отборы каждого раздела, пока страница открыта

  window.adonaiDocs = async function (main, ctx, group) {
    const { t, esc, money, Api, isoToday, fmtD, errText } = ctx, $ = (s, r) => (r || main).querySelector(s), $$ = (s, r) => [...(r || main).querySelectorAll(s)];
    const phone = () => innerWidth <= 640, day = isoToday();
    const KIND = { main: t("Поступление"), ntt: t("Поступление в НТТ"), proc: t("Из переработки"), retsup: t("Возврат поставщику"), retntt: t("Возврат поставщику из НТТ"), order: t("Заказы"), sale: t("Реализация"), ret: t("Возврат от покупателя"), move: t("Перемещения"), writeoff: t("Списания"), gain: t("Оприходования"), count: t("Инвентаризации"), prod: t("Выпуск продукции"), invoice: t("Счета"), spend: t("Заявки один-эс"), advance: t("Авансовые отчёты") };
    const TITLE = { ...KIND, main: t("Поступление товаров и услуг"), order: t("Заказы покупателей"), sale: t("Реализация товаров и услуг"), move: t("Перемещение товаров"), writeoff: t("Списание товаров"), gain: t("Оприходование товаров"), count: t("Инвентаризация товаров"), prod: t("Выпуск продукции за смену"), invoice: t("Счета на оплату покупателям"), spend: t("Заявки на расходование из один-эс") };
    const who = () => st.kind === "spend" ? t("Получатель") : st.kind === "advance" ? t("Подотчётное лицо") : t("Торговый агент");
    const ST = { ok: t("Проведён"), draft: t("Не проведён"), del: t("Помечен на удаление"), new: t("Новый"), accepted: t("Принят"), shipped: t("Отгружен"), cancelled: t("Отменён") };
    const PAID = { yes: t("Оплачено"), part: t("Частично"), no: t("Не оплачено") }, B = { both: t("Бух и упр"), mgmt: t("Только упр"), buh: t("Только бух") }, SRC = { "1c": t("один-эс"), site: t("Адонай") };
    let kinds = []; try { kinds = ((await Api.rpc("docs_flt", { p: { action: "kinds" } })) || []).filter((k) => GROUPS[group].includes(k)); } catch (e) { main.innerHTML = `<div class="card empty"><p>${esc(errText(e))}</p></div>`; return; }
    if (!kinds.length) { main.innerHTML = `<div class="card empty"><p>${esc(t("Нет доступа к этим документам."))}</p></div>`; return; }
    const st = keep[group] || (keep[group] = { kind: kinds[0], per: "today", from: day, to: day, q: "", c: {}, sort: {} }); if (!kinds.includes(st.kind)) st.kind = kinds[0];
    if (ctx.cp) { st.c[st.kind] = [{ f: "cp", op: "in", v: [String(ctx.cp)], n: [t("выбранный контрагент")] }]; Object.assign(st, { per: "all", from: "", to: "", q: "" }); }
    if (ctx.day) { if (kinds.includes(ctx.kind)) st.kind = ctx.kind; st.c[st.kind] = []; Object.assign(st, { per: "own", from: ctx.day, to: ctx.day, q: "" }); }   // ссылка из утренней сводки
    // Donai привёл по вопросу «где…»: нужный вид и период, прежние отборы этого вида сняты (assets/donai.js)
    const dgo = window.donaiGo && window.donaiGo(group); if (dgo) { if (kinds.includes(dgo.tab)) st.kind = dgo.tab; if (dgo.from) Object.assign(st, { per: "own", from: dgo.from, to: dgo.to }); st.c[st.kind] = []; st.q = ""; }
    let data = null, seq = 0, act = null, orgs = [], hist = [], histT = null, busy = false;
    const conds = () => st.c[st.kind] || (st.c[st.kind] = []), sort = () => st.sort[st.kind] || (st.sort[st.kind] = []), rows = () => (data && data.rows) || [];
    const vals = (f) => async (q) => ((await Api.rpc("docs_flt", { p: { action: "values", kind: st.kind, field: f, q } })) || []).map((x) => ({ v: String(x.v), n: x.n, sub: x.sub || "" }));
    const FLD = () => {
      const k = st.kind, has = colsOf(), F = [{ k: "tm", n: t("Дата"), ty: "date", full: true, desc: true }, { k: "no", n: t("Номер"), ty: "text" },
        { k: "src", n: t("Источник"), ty: "id", full: true, opts: () => Object.entries(SRC) }, { k: "cp", n: t("Контрагент"), ty: "id", like: true, find: vals("cp") }, { k: "contract", n: t("Договор"), ty: "id", find: vals("contract"), sort: false },
        { k: "wh", n: st.kind === "move" ? t("Склад-отправитель") : t("Склад"), ty: "id", find: vals("wh") }, { k: "wh2", n: t("Склад-получатель"), ty: "id", find: vals("wh2") },
        { k: "org", n: t("Организация"), ty: "id", opts: () => orgs.map((o) => [o.id, o.name]) }, { k: "dept", n: t("Подразделение"), ty: "text", find: vals("dept") }, { k: "sum", n: t("Сумма"), ty: "num", full: true, desc: true },
        { k: "paid", n: t("Оплата"), ty: "id", opts: () => Object.entries(PAID) }, { k: "agent", n: who(), ty: "text", find: vals("agent") }, { k: "route", n: t("Маршрут"), ty: "text", find: vals("route") },
        { k: "resp", n: t("Ответственный"), ty: "text", find: vals("resp") }, { k: "in_no", n: t("Входящий номер"), ty: "text" }, { k: "due", n: t("Дата расхода"), ty: "date" }, { k: "op", n: t("Вид операции"), ty: "text", find: vals("op") },
        ...(ctx.free ? [{ k: "comment", n: t("Комментарий"), ty: "text" }] : [])];
      return [...F.filter((f) => has.includes(f.k)), ...(!has.includes("b") ? [] : [{ k: "b", n: t("Учёт"), ty: "id", full: true, opts: () => Object.entries(B) }]),
        { k: "st", n: t("Состояние"), ty: "id", full: true, opts: () => Object.entries(ST).filter(([x]) => k === "order" || ["ok", "draft", "del"].includes(x)) }];
    };
    function colsOf() { const L = (COLS[st.kind] || COLS[group]).filter((k) => k !== "comment" || ctx.free); return phone() ? PHONE.filter((k) => L.includes(k)) : L; }
    const HEADS = { st: ["", 28, "c", t("Состояние")], u: [t("У."), 26, "c", t("Управленческий учёт")], b: [t("Б."), 26, "c", t("Бухгалтерский учёт")], tm: [t("Дата"), 124], no: [t("Номер"), 104], src: [t("Источник"), 84], cp: [t("Контрагент"), 210], contract: [t("Договор"), 130],
      wh: [group === "transfers" ? t("Откуда") : t("Склад"), group === "transfers" ? 190 : 140], wh2: [t("Куда"), 190], org: [t("Организация"), 130], dept: [t("Подразделение"), 120], sum: [t("Сумма"), 100, "r"], paid: [t("Оплата"), 110], agent: [t("Торговый агент"), 130], route: [t("Маршрут"), 120],
      resp: [t("Ответственный"), 120], in_no: [t("Входящий номер"), 110], op: [t("Вид операции"), 130], comment: [t("Комментарий"), 220], due: [t("Дата расхода"), 108] };
    const HEAD = new Proxy(HEADS, { get: (o, k) => k === "agent" ? [who(), 150] : k === "wh" ? [st.kind === "move" ? t("Откуда") : t("Склад"), st.kind === "move" ? 190 : 140] : o[k] });
    const kyiv = (s) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(s)).map((x) => [x.type, x.value])); return { d: `${p.year}-${p.month}-${p.day}`, tm: `${p.hour}:${p.minute}` }; };
    const paid = (r) => !r.settle ? "" : Math.abs(Number(r.open) || 0) < 0.005 ? "yes" : Math.abs(r.open) >= Math.abs(Number(r.sum) || 0) - 0.005 ? "no" : "part", acc = (r) => r.u && r.b ? "both" : r.b ? "buh" : "mgmt";
    function cell(r, k) {  // [html, подсказка]
      if (k === "st") return r.src === "site" ? [`<span class="dj-s dj-${r.st}"></span>`, ST[r.st]] : [r.st === "ok" ? '<span class="jg-ok">✓</span>' : r.st === "del" ? "✕" : "", ST[r.st]];
      if (k === "u" || k === "b") return [r[k] ? '<span class="jg-ok">✓</span>' : "", ""];
      if (k === "tm") { const z = kyiv(r.at), s = fmtD(z.d) + " " + z.tm; return [esc(phone() ? fmtD(z.d) : s), s]; }
      if (k === "due") { const s = r.in_at ? fmtD(r.in_at.slice(0, 10)) : ""; return [esc(s), s]; }
      if (k === "src") return [`<span class="cf-src${r.src === "site" ? " a" : ""}">${esc(SRC[r.src])}</span>`, r.src === "site" ? SRC.site + ", " + ST[r.st] : SRC[r.src]];
      if (k === "sum") { const s = r.sum == null ? "" : money(r.sum) + (r.cur && !/^(грн|UAH|грн\.)$/i.test(r.cur) ? " " + r.cur : ""); return [`<b>${esc(s)}</b>`, s]; }
      if (k === "paid") { const p = paid(r), s = p === "part" ? t("осталось {x}", { x: money(Math.abs(r.open)) }) : p === "yes" ? PAID.yes : p === "no" ? PAID.no : ""; return [`<span class="${p === "yes" ? "in-text" : p ? "out-text" : ""}">${esc(s)}</span>`, s]; }
      if (k === "cp") { const s = [r.cp || "", r.cp_del ? t("контрагент помечен на удаление в один-эс") : ""].filter(Boolean).join(" · "); return [esc(r.cp || ""), s]; }
      return [esc(r[k] == null ? "" : r[k]), r[k] == null ? "" : String(r[k])];
    }
    // «Отбор по ячейке»: условие по значению той ячейки, на которой стоят
    function byCell(r, k) {
      const f = FLD().find((x) => x.k === (k === "u" ? "b" : k)), one = (v, n) => v ? { f: f.k, op: "in", v: [String(v)], n: [String(n || v)] } : { f: f.k, op: "empty" }; if (!f) return null;
      const c = k === "tm" ? { f: "tm", op: "btw", a: kyiv(r.at).d, b: kyiv(r.at).d } : k === "due" ? r.in_at ? { f: "due", op: "btw", a: r.in_at.slice(0, 10), b: r.in_at.slice(0, 10) } : { f: "due", op: "empty" } : k === "sum" ? r.sum == null ? { f: "sum", op: "empty" } : { f: "sum", op: "btw", a: String(r.sum), b: String(r.sum) } : k === "u" || k === "b" ? one(acc(r), B[acc(r)]) : k === "src" ? one(r.src, SRC[r.src]) : k === "st" ? one(r.st, ST[r.st])
        : k === "paid" ? one(paid(r), PAID[paid(r)]) : k === "cp" ? one(r.cp_key, r.cp) : k === "contract" ? one(r.contract_1c, r.contract) : k === "wh" || k === "wh2" ? one(r[k + "_1c"], r[k]) : k === "org" ? one(r.org_1c, r.org) : one(r[k]);
      return { label: f.n, val: jr.text(c, f), run: () => { setC(c); go(); } };
    }
    const setC = (c) => { st.c[st.kind] = [...conds().filter((x) => x.f !== c.f), c]; };
    const jr = window.adonaiJrFilter({ t, esc, money, fmtD, errText, openDrawer: ctx.openDrawer, closeDrawer: ctx.closeDrawer });
    const PER = [["today", t("Сегодня")], ["yest", t("Вчера")], ["month", t("Этот месяц")], ["prev", t("Прошлый месяц")], ["year", t("Этот год")], ["all", t("Всё время")], ["own", t("Свои даты")]];
    const iso = (d) => d.toISOString().slice(0, 10), setPer = (p) => {
      st.per = p; const [y, m] = day.split("-").map(Number); if (p === "own") return;
      [st.from, st.to] = p === "today" ? [day, day] : p === "yest" ? Array(2).fill(iso(new Date(Date.parse(day) - 864e5))) : p === "month" ? [day.slice(0, 8) + "01", day] : p === "prev" ? [iso(new Date(Date.UTC(y, m - 2, 1))), iso(new Date(Date.UTC(y, m - 1, 0)))] : p === "year" ? [y + "-01-01", day] : ["", ""];
    };
    const anyFlt = () => conds().length || st.q || sort().length, sortTxt = () => sort().map((x) => ((FLD().find((f) => f.k === x.f) || {}).n || x.f) + (x.d === "d" ? " ↓" : " ↑")).join(", ");

    main.innerHTML = `<div class="dj"><div class="page-head"><h1 class="page-title" id="djT"></h1><div class="dj-kinds"></div><span class="dj-act"></span></div>
      <div class="dj-flt"><select class="sel-sm" id="djPer" data-native aria-label="${esc(t("Период"))}">${PER.map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join("")}</select>
        <input class="input in-sm" type="date" id="djA" aria-label="${esc(t("С"))}"><input class="input in-sm" type="date" id="djB" aria-label="${esc(t("По"))}">
        <select class="sel-sm" id="djOrg" data-native aria-label="${esc(t("Организация"))}"></select><select class="sel-sm" id="djSrc" data-native aria-label="${esc(t("Источник"))}"></select>
        <input class="input in-sm" type="search" id="djQ" autocomplete="off"></div>
      <div class="cf-bar" id="djBar">${[["open", t("Открыть"), "F2"], ["flt", t("Отбор и сортировка")], ["val", t("Отбор по ячейке")], ["hist", t("История отборов")], ["off", t("Снять отбор")]].map(([k, n, h]) => `<button type="button" class="btn btn-sm" data-b="${k}">${esc(n)}${h ? ` <kbd>${h}</kbd>` : ""}</button>`).join("")}</div>
      <div class="dj-chips"></div><div id="djList"><p class="muted">${esc(t("Загрузка…"))}</p></div></div>`;
    const acts = $(".dj-act"); if (ctx.actions) ctx.actions(acts, () => load());

    function top() {
      $("#djT").textContent = group === "money" ? "" : TITLE[st.kind]; $("#djT").classList.toggle("hidden", group === "money"); $(".dj-kinds").innerHTML = kinds.length < 2 ? "" : `<div class="seg seg-sm" role="tablist">${kinds.map((k) => `<button type="button" role="tab" aria-selected="${k === st.kind}" data-k="${k}" class="${k === st.kind ? "on" : ""}">${esc(KIND[k])}</button>`).join("")}</div>`;
      $("#djPer").value = st.per; $(".dj-flt").classList.toggle("dj-own", st.per === "own"); $("#djA").value = st.from; $("#djB").value = st.to; const q = $("#djQ"); if (document.activeElement !== q) q.value = st.q; q.placeholder = colsOf().includes("cp") ? t("Номер, контрагент, код") : t("Номер");
      const pick = (f, L, all) => { const c = conds().find((x) => x.f === f), v = c && c.op === "in" && c.v.length === 1 ? c.v[0] : ""; return `<option value="">${esc(c && !v ? t("по отбору") : all)}</option>` + L.map(([id, n]) => `<option value="${esc(id)}"${id === v ? " selected" : ""}>${esc(n)}</option>`).join(""); };
      $("#djOrg").innerHTML = pick("org", orgs.map((o) => [o.id, o.name]), t("Все организации")); $("#djSrc").innerHTML = pick("src", Object.entries(SRC), t("Все источники")); $("#djSrc").classList.toggle("hidden", st.kind !== "order");
      const F = FLD(); $(".dj-chips").innerHTML = [...conds().map((c) => { const f = F.find((x) => x.k === c.f) || { k: c.f, n: c.f, ty: "text" }; return ["c:" + c.f, f.n, jr.text(c, f)]; }), ...(sort().length ? [["sort", t("Порядок"), sortTxt()]] : [])]
        .map(([k, n, v]) => `<span class="fchip"><i>${esc(n)}:</i><b title="${esc(v)}">${esc(v)}</b><button type="button" data-x="${esc(k)}" aria-label="${esc(t("Убрать отбор"))}">×</button></span>`).join("");
      tools();
    }
    const cur = () => act && rows().find((r) => key(r) === act.id), key = (r) => r.src + ":" + r.id;
    function tools() { const r = cur(), set = (k, off) => { $(`#djBar [data-b="${k}"]`).disabled = !!off; }; set("open", !r); set("val", !(r && byCell(r, act.k))); set("hist", !hist.length); set("off", !anyFlt()); }
    const mark = () => { $$("#djG tr[data-id]").forEach((e) => { const on = !!act && act.id === e.dataset.id; e.classList.toggle("jg-sel", on); $$("td.cf-act", e).forEach((x) => x.classList.remove("cf-act")); if (on) { const c = $(`td[data-k="${act.k}"]`, e); if (c) c.classList.add("cf-act"); } }); tools(); };
    const open = (r) => { if (!r) return; if (r.src === "site") { if (ctx.openSite) ctx.openSite(Number(r.id), () => load()); } else ctx.openOnec(st.kind, r.id); };

    function draw(err) {
      const box = $("#djList"); if (err) { box.innerHTML = `<div class="card empty"><p>${esc(err)}</p><button type="button" class="btn" data-again>${esc(t("Повторить"))}</button></div>`; return; }
      const cols = colsOf(), L = rows(), tt = data.total || {}, w = (k) => phone() && { tm: 74, cp: 180, wh: 150, wh2: 150 }[k] || HEAD[k][1], sm = cols.reduce((a, k) => a + w(k), 0);
      const tr = (r) => `<tr class="jg-row${r.st === "del" || r.st === "cancelled" ? " jg-x" : ""}${r.cp_del ? " jg-cpdel" : ""}" data-id="${esc(key(r))}" tabindex="-1">${cols.map((k) => { const [h, s] = cell(r, k); return `<td class="jg-${k === "cp" ? "who" : k}${HEAD[k][2] ? " jg-" + HEAD[k][2] : ""}" data-k="${k}" data-cf="${k}"${s ? ` title="${esc(s)}"` : ""}>${h}</td>`; }).join("")}<td class="jg-fill"></td></tr>`;
      const foot = [`<span>${esc(t("Документов: {n}", { n: tt.n || 0 }))}</span>`, tt.site && tt.site !== tt.n ? `<span>${esc(SRC["1c"])} <b class="num">${tt.n - tt.site}</b> · ${esc(SRC.site)} <b class="num">${tt.site}</b></span>` : "", NOSUM.includes(st.kind) || !cols.includes("sum") ? "" : `<span>${esc(t("Сумма"))} <b class="num">${money(tt.sum || 0)}</b></span>`,
        Number(tt.open) ? `<span>${esc(t("Не оплачено"))} <b class="num out-text">${money(Math.abs(tt.open))}</b></span>` : "", tt.off ? `<span class="faint">${esc(t("не в сумме: {n}", { n: tt.off }))}</span>` : ""].filter(Boolean).join("");
      const none = `<tr class="jg-day"><td colspan="${cols.length + 1}"><span>${esc(anyFlt() ? t("Нет документов по этим отборам.") : t("За эти дни документов нет. Выберите другой период."))}</span></td></tr>`;
      const G = $("#djG"), sl = G ? G.scrollLeft : 0;
      box.innerHTML = `<div class="card jg-card"><div class="jg-wrap" id="djG" tabindex="0"><table class="jg"><colgroup>${cols.map((k) => `<col data-k="${k}">`).join("")}<col></colgroup><thead><tr>${cols.map((k) => `<th class="${HEAD[k][2] ? "jg-" + HEAD[k][2] : ""}" data-k="${k}" title="${esc(HEAD[k][3] || HEAD[k][0])}">${esc(HEAD[k][0])}${sort().filter((x) => x.f === k).map((x) => `<b class="jg-ar">${x.d === "d" ? "↓" : "↑"}</b>`).join("")}</th>`).join("")}<th class="jg-fill"></th></tr></thead>
        <tbody>${L.length ? L.map(tr).join("") : none}</tbody></table>${data.has_more ? `<button type="button" class="btn btn-sm dj-more" data-more>${esc(t("Показать ещё"))}</button>` : ""}</div><div class="jg-bar"><div class="jg-tot">${foot}</div></div></div>`;
      cols.forEach((k) => { $(`col[data-k="${k}"]`, box).style.width = w(k) + "px"; }); $(".jg", box).style.width = `max(100%, ${sm}px)`; fit(); $("#djG").scrollLeft = sl; if (!cur()) act = null; mark();
      ctx.cellMenu($("#djG"), "tr[data-id]", (row, td) => {
        const r = rows().find((x) => key(x) === row.dataset.id), k = td ? td.dataset.k : "no"; act = { id: row.dataset.id, k }; mark(); const v = byCell(r, k);
        return [{ label: t("Открыть"), main: true, run: () => open(r) }, ...(v ? [{ sep: true }, { label: t("Отобрать") + ": " + v.label, val: v.val, run: v.run }] : []), { label: t("Отбор и сортировка"), run: () => win() }, ...(anyFlt() ? [{ label: t("Снять отбор"), run: offAll }] : []),
          ...(ctx.askItem ? ctx.askItem({ kind: st.kind, no: r.no, at: r.at, cp: r.cp }, ["st", "u", "b"].includes(k) || !td ? null : [HEAD[k][0], td.textContent]) : [])];
      });
    }
    function fit() { const w = $("#djG"); if (!w) return; const small = phone(), h = Math.round(innerHeight - w.getBoundingClientRect().top - (window.scrollY || 0) - w.nextElementSibling.offsetHeight - (small ? 12 : 20)); w.style.height = Math.max(small ? Math.round(innerHeight * 0.6) : 300, h) + "px"; }
    main.adFresh = { run: () => load(), dirty: () => false };
    async function load(more) {
      if (more && busy) return; const my = ++seq; busy = true; $("#djList").classList.add("dj-busy");
      try {
        const r = await Api.rpc("docs_journal", { p: { kind: st.kind, from: st.from, to: st.to, q: st.q, conds: conds().map(jr.strip), sort: sort(), off: more ? rows().length : 0 } }); if (my !== seq || !main.isConnected || !$("#djList")) return;
        data = more ? { ...r, rows: [...rows(), ...r.rows.filter((x) => !rows().some((y) => key(y) === key(x)))] } : r;
        conds().forEach((c) => { if (c.f === "cp" && c.v && c.v.length === 1 && ctx.cp && String(ctx.cp) === c.v[0] && rows()[0]) { c.n = [rows()[0].cp]; ctx.cp = null; top(); } }); draw();
      } catch (e) { if (my === seq && $("#djList")) { if (more) ctx.toast(errText(e)); else { data = null; draw(errText(e)); } } } finally { if (my === seq) { busy = false; const l = $("#djList"); if (l) l.classList.remove("dj-busy"); } }
    }
    const go = () => { top(); load(); remember(); };
    const offAll = () => { st.c[st.kind] = []; st.sort[st.kind] = []; st.q = ""; $("#djQ").value = ""; go(); };
    function win(tab) {
      const F = FLD(), now = [...conds(), ...(conds().some((c) => c.f === "tm") || !(st.from || st.to) ? [] : [{ f: "tm", op: "btw", ...(st.from ? { a: st.from } : {}), ...(st.to ? { b: st.to } : {}) }])];
      jr.open({ fields: F, conds: now, sort: sort(), tab, apply: (L, s, off) => {
        if (off) { st.c[st.kind] = []; st.q = ""; } else {  // простой период из окна — это тот же период сверху
          const d = L.find((c) => c.f === "tm"); st.c[st.kind] = L.filter((c) => c.f !== "tm" || c.op !== "btw");
          if (!d) { if (st.from || st.to) setPer("all"); } else if (d.op === "btw" && ((d.a || "") !== st.from || (d.b || "") !== st.to)) Object.assign(st, { per: "own", from: d.a || "", to: d.b || "" });
        }
        st.sort[st.kind] = s; go();
      } });
    }
    async function loadHist() { const k = st.kind; hist = []; try { const L = (await Api.rpc("docs_flt", { p: { action: "hist", kind: k } })) || []; if (k === st.kind) hist = L.map((x) => x.data || {}).filter((d) => Array.isArray(d.c)); } catch (_) { /* журнал работает и без истории */ } tools(); }
    function remember() {
      clearTimeout(histT); if (!anyFlt()) return; const k = st.kind, d = { c: conds(), sort: sort(), q: st.q, label: [st.q, ...conds().map((c) => jr.text(c, FLD().find((x) => x.k === c.f) || { ty: "text" })), sortTxt()].filter(Boolean).join(" + ") }, s = JSON.stringify(d);
      hist = [JSON.parse(s), ...hist.filter((h) => JSON.stringify(h.c) + h.q !== JSON.stringify(d.c) + d.q)].slice(0, 12); tools(); histT = setTimeout(() => { Api.rpc("docs_flt", { p: { action: "hist_save", kind: k, data: JSON.parse(s) } }).catch(() => {}); }, 1500);
    }
    const kind = async (k) => { st.kind = k; act = null; data = null; clearTimeout(histT); top(); load(); loadHist(); };

    main.firstElementChild.addEventListener("click", (e) => {
      const el = (s) => e.target.closest(s); let x;
      if ((x = el("[data-k][role=tab]"))) return x.dataset.k !== st.kind && kind(x.dataset.k);
      if ((x = el("[data-x]"))) { const k = x.dataset.x; if (k === "sort") st.sort[st.kind] = []; else st.c[st.kind] = conds().filter((c) => "c:" + c.f !== k); return go(); }
      if (el("[data-more]")) return load(true); if (el("[data-again]")) return load();
      if ((x = el("#djBar [data-b]"))) {
        const b = x.dataset.b, r = cur(); if (b === "open") return open(r); if (b === "flt") return win(); if (b === "off") return offAll(); if (b === "val") { const v = r && byCell(r, act.k); return v && v.run(); }
        if (b === "hist") { const z = x.getBoundingClientRect(); return ctx.menuOpen(z.left, z.bottom + 4, hist.map((h) => ({ label: h.label || t("Отбор"), run: () => { st.c[st.kind] = h.c; st.sort[st.kind] = h.sort || []; st.q = h.q || ""; $("#djQ").value = st.q; go(); } }))); }
      }
      if ((x = el("tr[data-id]"))) { const td = el("td[data-k]"), id = x.dataset.id, was = act && act.id === id; act = { id, k: td ? td.dataset.k : "no" }; mark(); $("#djG").focus({ preventScroll: true }); if (phone() && was) open(cur()); }
    });
    main.firstElementChild.addEventListener("dblclick", (e) => { if (e.target.closest("tr[data-id]")) open(cur()); });
    main.firstElementChild.addEventListener("keydown", (e) => {
      if (!e.target.closest("#djG") || !rows().length) return; const L = rows(), i = L.findIndex((r) => act && key(r) === act.id), cs = colsOf(), c = act ? cs.indexOf(act.k) : -1; let n = i, k = c;
      if (e.key === "Enter" || e.key === "F2") { if (i < 0) return; e.preventDefault(); return open(L[i]); }
      if (e.key === "ArrowDown") n = Math.min(L.length - 1, i + 1); else if (e.key === "ArrowUp") n = Math.max(0, i - 1); else if (e.key === "ArrowRight") k = Math.min(cs.length - 1, c + 1); else if (e.key === "ArrowLeft") k = Math.max(0, c - 1); else return;
      e.preventDefault(); act = { id: key(L[Math.max(0, n)]), k: cs[Math.max(0, k)] }; mark(); const a = $("#djG td.cf-act"); if (a) a.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    $("#djPer").onchange = (e) => { setPer(e.target.value); top(); if (st.per === "own") $("#djA").focus(); else load(); };
    $("#djA").onchange = $("#djB").onchange = () => { st.per = "own"; st.from = $("#djA").value; st.to = $("#djB").value; if (st.from && st.to && st.from > st.to) [st.from, st.to] = [st.to, st.from]; top(); load(); };
    const quick = (f, L) => (e) => { const v = e.target.value, x = L().find((o) => o[0] === v); st.c[st.kind] = conds().filter((c) => c.f !== f); if (x) setC({ f, op: "in", v: [v], n: [x[1]] }); go(); };
    $("#djOrg").onchange = quick("org", () => orgs.map((o) => [o.id, o.name])); $("#djSrc").onchange = quick("src", () => Object.entries(SRC));
    let qt = null; $("#djQ").oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => { st.q = e.target.value.trim(); go(); }, 300); };
    const rs = () => { if (!main.isConnected || !$("#djG")) return removeEventListener("resize", rs); fit(); }; addEventListener("resize", rs);
    top(); load(); loadHist(); try { orgs = (await Api.rpc("docs_flt", { p: { action: "orgs", kind: st.kind } })) || []; if ($("#djOrg")) top(); } catch (_) { /* список организаций появится при следующем открытии */ }
  };
})();
