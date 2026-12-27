// Черновики дня прямо в журнале кассы (Оля, 27.12.2026): «чтобы это была таблица. И набраны уже черновики. Кто максимально просто».
// Кто, приход, расход. Строки постоянных точек, покупателей, поставщиков и водителей этого дня недели стоят сами; пустая строка — не ордер.
// «Провести» отправляет всё одним нажатием через прежний cash_fast: у каждой суммы свой ключ, повтор второй ордер не создаёт.
// Проведённая строка уходит отсюда в журнал. Кто бывает по каким дням, считает сервер (cash_day «load»).
window.adonaiCashGrid = (ctx) => {
  "use strict";
  const { esc, money, Api, isoToday } = ctx, lang = ctx.lang, T = (ru, uk, en) => (lang === "uk" ? uk : lang === "en" ? en : ru);
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)));
  const nm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase(), isTT = (d) => /^тт\s/i.test(d || "");
  const F = (n) => money(Math.round(n * 100) / 100), dec = (n) => String(Math.round(n * 100) / 100).replace(".", ctx.decimal);
  // сумма как в Excel: 1250,50 или 6200+150-50
  const num = (x) => { x = String(x == null ? "" : x).replace(/[\s\u00a0=]/g, "").replace(/,/g, "."); if (!x) return 0; if (!/^\d+(\.\d+)?([+\-]\d+(\.\d+)?)*$/.test(x)) return NaN; const v = (x.match(/[+\-]?[\d.]+/g) || []).reduce((a, b) => a + Number(b), 0); return v > 0 && v < 1e12 ? Math.round(v * 100) / 100 : NaN; };
  const val = (x) => { const v = num(x); return v > 0 ? v : 0; };
  const PK = [["salary", T("Зарплата", "Зарплата", "Salary")], ["point", T("Затраты точки", "Витрати точки", "Shop costs")], ["supplier", T("Поставщик", "Постачальник", "Supplier")]];
  const CT_KINDS = ["buyer", "supplier", "buyer_refund", "supplier_return", "loan_in", "loan_out", "loan_return"];
  const ERR = { bad_dept: T("Выберите подразделение из списка.", "Виберіть підрозділ зі списку.", "Choose the department from the list."), bad_project: T("Такого проекта в один-эс уже нет.", "Такого проєкту в один-ес уже немає.", "This project is gone."), need_person: T("Такого человека один-эс не знает. Выберите его из списка.", "Такої людини один-ес не знає. Виберіть її зі списку.", "This person is unknown to 1C."), bad_point: T("У точки нет подразделения.", "У точки немає підрозділу.", "This shop has no department.") };
  const errT = (e) => { const m = String((e && e.message) || e || ""), k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : ctx.errText(e && e.message ? e : { message: m }); };
  let desk = "", day = isoToday(), D = null, R = [], busy = false, seq = 0, pop = null, sug = null, note = null, ask = null, empty = "";
  const memo = new Map(), cts = new Map();  // недописанное: своё у каждой кассы и дня; договоры контрагентов
  const st = () => { const k = desk + "|" + day; if (!memo.has(k)) memo.set(k, { c: {}, x: [] }); return memo.get(k); };
  const cell = (key) => { const S = st(); return S.c[key] || (S.c[key] = { i: "", o: "", ii: uid(), oi: uid() }); };
  const used = (c) => !!(c && (String(c.i || "").trim() || String(c.o || "").trim()));
  const dirty = () => [...memo.values()].some((s) => Object.values(s.c).some(used));
  window.addEventListener("beforeunload", (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ""; } });
  const deskOf = () => ctx.desks().find((d) => d.id === desk) || {};

  /* ---------- строки ---------- */
  const live = (o) => !o.cancelled_at, adv = (o) => o.kind === "accountable" || o.kind === "accountable_return";
  const person = (p) => ({ key: "p:" + nm(p.counterparty), name: p.counterparty, g: 3, i: { kind: "accountable_return", cp: "n:" + p.counterparty }, o: { kind: "accountable", cp: "n:" + p.counterparty, dept: p.dept, dn: p.dept_name } });
  function line(x, y) {  // x — приходы, y — расходы того же, если бывает и то, и другое
    const t = x || y, r = { key: t.key, name: t.counterparty, g: x ? (x.kind === "retail" ? 0 : 1) : 2, dn: t.dept_name || "" };
    if (x) r.i = { kind: x.kind, cp: x.key, item: x.item, dept: x.dept, dn: x.dept_name };
    if (y) r.o = { kind: y.kind, cp: y.key, item: y.item, dept: y.dept, dn: y.dept_name };
    if (x && isTT(x.dept_name)) { r.point = 1; r.dept = x.dept; r.g = 0; }
    return r;
  }
  const tpl = (side, key) => D.tpl.find((z) => z.side === side && z.key === key);
  const known = () => { const m = new Map(); D.tpl.forEach((z) => { if (z.side !== "adv" && !m.has(z.key)) m.set(z.key, line(tpl("in", z.key), tpl("out", z.key))); }); D.people.forEach((p) => { const r = person(p); if (!m.has(r.key)) m.set(r.key, r); }); return m; };
  function build() {
    let plan = false; const left = [], S = st(), w = new Date(day + "T12:00:00Z").getUTCDay(), K = known(), L = [], ops = D.ops.filter(live);
    const did = (side, r) => ops.some((o) => o.direction === side && (r.g === 3 ? adv(o) && nm(o.counterparty) === nm(r.name) : !adv(o) && (o.key || "") === r.key));
    K.forEach((r) => {
      const a = r.g !== 3 && tpl("in", r.key), b = r.g !== 3 && tpl("out", r.key), p = r.g === 3 && D.people.find((q) => nm(q.counterparty) === nm(r.name));
      const on = (z) => !!z && (z.days || []).includes(w), I = on(a) && !did("in", r), O = (on(b) || on(p)) && !did("out", r);
      r.f = ((a || {}).days || []).length + ((b || p || {}).days || []).length; plan = plan || on(a) || on(b) || on(p); left.push([r, did("in", r) || did("out", r)]);
      if (I || O || keep(S.c[r.key]) || (S.c[r.key] || {}).pin) L.push(r);
    });
    // в этот день недели обычно никого (воскресенье): таблица всё равно не пустая — весь постоянный набор кассы, сначала точки, потом кто бывает чаще (Оля, 27.12.2026: «там нету таблицы черновиков»)
    const all = !plan; if (all) left.forEach(([r, d]) => { if (!d && (r.g === 0 || r.f) && !L.includes(r)) L.push(r); });
    empty = L.length ? "" : plan ? T("На этот день всё внесено.", "На цей день усе внесено.", "Everything for this day is entered.") : T("Постоянных точек у этой кассы нет. Впишите, кто, в строку ниже.", "Постійних точок у цієї каси немає. Впишіть, хто, у рядок нижче.", "No regulars at this desk. Type a name below.");
    S.x.forEach((r) => { if (!K.has(r.key)) L.push(r); });
    R = L.sort((a, b) => (all ? (a.g > 0) - (b.g > 0) || (a.g && b.g ? (b.f || 0) - (a.f || 0) : 0) : 0) || a.g - b.g || (a.n || 0) - (b.n || 0) || String(a.name).localeCompare(String(b.name), "ru", { numeric: true }));
  }
  /* ---------- подразделение, проект, комментарий: одни на строку, идут и в приход, и в расход ---------- */
  const depts = () => (ctx.depts() || []);
  // само: у точки — точка, у остальных — как в прошлом таком же ордере
  const dept0 = (r, c) => { if (r.point) return { id: r.dept, name: r.dn }; const i = r.i || {}, o = r.o || {}, w = val((c || {}).o) && !val((c || {}).i) ? (o.dept ? o : i) : i.dept ? i : o; return w.dept ? { id: w.dept, name: w.dn || (depts().find((d) => d.id === w.dept) || {}).name || "" } : { id: "", name: "" }; };
  // выбранное человеком главнее; набранное, но не выбранное из списка — ошибка
  const deptOf = (r, c) => { if (!c || c.d === undefined) return dept0(r, c); const t = c.d.trim(); if (!t) return { id: "", name: "" }; if (c.di) return { id: c.di, name: c.d }; const z = depts().filter((d) => nm(d.name) === nm(t)); return z.length === 1 ? { id: z[0].id, name: z[0].name } : { bad: 1, name: c.d }; };
  const keep = (c) => used(c) || !!(c && (c.m || c.j || c.d !== undefined));
  const rowOf = (key) => R.find((r) => r.key === key);
  const kindIn = (r, c) => c.ik || (r.i || {}).kind || "", kindOut = (r, c) => (r.point ? { salary: "salary", point: "other_out", supplier: "supplier" }[c.k] || "" : c.ok || (r.o || {}).kind || "");
  // на что точка тратила в прошлый раз
  function guess(r, c) {
    if (!r.point || c.k || !String(c.o).trim()) return; const s = D.spent.find((z) => nm(z.dept) === nm(r.dn)) || {}, sel = D.sellers.find((z) => nm(z.dept) === nm(r.dn));
    c.k = s.k || ""; if (c.k === "salary") { const p = s.name ? { counterparty: s.name, key: s.key } : sel; if (p) { c.p = p.counterparty; c.cp = p.key; } } else if (c.k === "supplier" && s.name) { c.p = s.name; c.cp = s.key; }
  }

  /* ---------- договор: основной подставлен, другой выбирают здесь же ---------- */
  const ctOf = (r, c, side) => { const p = side === "i" ? { kind: kindIn(r, c), cp: (r.i || r.o || {}).cp } : r.point ? { kind: kindOut(r, c), cp: c.cp } : { kind: kindOut(r, c), cp: (r.o || r.i || {}).cp }; return CT_KINDS.includes(p.kind) && /^\d+$/.test(String(p.cp || "")) ? { ...p, id: [desk, p.kind, p.cp].join("|") } : null; };
  function contracts(q) {
    if (!q) return null; const h = cts.get(q.id); if (h) return h.on === undefined ? null : h;
    cts.set(q.id, {}); Api.rpc("cash_day", { p: { action: "contracts", desk, cp: q.cp, kind: q.kind, company: deskOf().company_id || "" } }).then((x) => { cts.set(q.id, x || { on: false }); if (D && $("#cgBody")) redraw(); }).catch(() => cts.delete(q.id)); return null;
  }

  /* ---------- вид ---------- */
  const inp = (key, k, v, l, o) => `<input data-r="${esc(key)}" data-k="${k}" value="${esc(v || "")}"${(o || {}).txt ? "" : ' inputmode="decimal"'} autocomplete="off" aria-label="${esc(l)}"${(o || {}).ph ? ` placeholder="${esc(o.ph)}"` : ""} maxlength="${(o || {}).max || 200}">`;
  const pick = (key, k, v, L, ph) => `<select data-r="${esc(key)}" data-k="${k}" data-native aria-label="${esc(ph)}">${v ? "" : `<option value="">${esc(ph)}</option>`}${L.map((x) => `<option value="${esc(x[0])}"${String(x[0]) === String(v || "") ? " selected" : ""}>${esc(x[1])}</option>`).join("")}</select>`;
  function ctHtml(r, c, side) {
    const q = ctOf(r, c, side), h = contracts(q); if (!q) return ""; if (!h) return `<span class="cg-m">${esc(T("договор…", "договір…", "contract…"))}</span>`; if (!h.on || !h.contracts.length) return "";
    const k = side + "ct", v = c[k] && h.contracts.some((x) => x.id === c[k]) ? c[k] : h.def || "", z = h.contracts.find((x) => x.id === v), it = z && (z.info || {}).item || (v === h.def && h.item) || "", itn = it && (h.items.find((x) => x.id === it) || {}).name;
    return (h.contracts.length > 1 || !v ? pick(r.key, k, v, h.contracts.map((x) => [x.id, x.name || x.code]), T("Договор", "Договір", "Contract")) : `<span class="cg-m">${esc(z.name || z.code)}</span>`) + (itn ? `<span class="cg-m">${esc(itn)}</span>` : "");
  }
  function extra(r) {
    const c = st().c[r.key]; if (!c) return ""; let h = ""; const I = String(c.i).trim(), O = String(c.o).trim(), man = r.g === 3;
    if (I && !man) { if (!(r.i || {}).kind || c.ask_i) h += pick(r.key, "ik", kindIn(r, c), ctx.kinds("in"), T("Вид прихода", "Вид надходження", "Kind")); h += ctHtml(r, c, "i"); }
    if (O && r.point) {
      h += `<span class="cd-seg" role="group">${PK.map(([k, n]) => `<button type="button" data-seg="${esc(r.key)}" data-v="${k}" class="${k === c.k ? "on" : ""}" aria-pressed="${k === c.k}">${esc(n)}</button>`).join("")}</span>`;
      if (c.k === "point") { if (!ctx.free()) h += inp(r.key, "c", c.c, T("За что", "За що", "What for"), { txt: 1, ph: T("За что", "За що", "What for"), max: 300 }); }
      else if (c.k) h += inp(r.key, "p", c.p, c.k === "salary" ? T("Кому", "Кому", "To whom") : PK[2][1], { txt: 1, ph: c.k === "salary" ? T("Кому", "Кому", "To whom") : T("Поставщик: название", "Постачальник: назва", "Supplier") });
      if (c.k === "supplier" && c.cp) h += ctHtml(r, c, "o");
    } else if (O && !man) { if (!(r.o || {}).kind || c.ask_o) h += pick(r.key, "ok", kindOut(r, c), ctx.kinds("out"), T("Вид расхода", "Вид видатку", "Kind")); h += ctHtml(r, c, "o"); }
    return h;
  }
  const bad = (r) => { const c = st().c[r.key]; if (!c) return ""; if (c.err) return c.err;
    if (!c.chk) return ""; if (Number.isNaN(num(c.i)) || Number.isNaN(num(c.o))) return T("Здесь не сумма. Пишите цифрами, например 1250,50.", "Тут не сума. Пишіть цифрами, наприклад 1250,50.", "Not a sum.");
    if (used(c) && deptOf(r, c).bad) return ERR.bad_dept;
    if (val(c.i) && !kindIn(r, c)) return T("Выберите вид прихода.", "Виберіть вид надходження.", "Choose the kind."); if (!val(c.o)) return "";
    if (r.point) return !c.k ? T("Выберите, на что расход.", "Виберіть, на що видаток.", "What was it for?") : c.k !== "point" && !c.cp ? (c.k === "salary" ? T("Выберите, кому зарплата.", "Виберіть, кому зарплата.", "Choose who.") : T("Выберите поставщика из списка.", "Виберіть постачальника зі списку.", "Choose the supplier.")) : c.k === "point" && !deptOf(r, c).id ? ERR.bad_point : "";
    return kindOut(r, c) ? "" : T("Выберите вид расхода.", "Виберіть вид видатку.", "Choose the kind."); };
  const rowHtml = (r) => { const c = st().c[r.key] || {}, e = bad(r); return `<tr class="cg-r${e ? " cg-bad" : used(c) ? " cg-on" : ""}" data-row="${esc(r.key)}"><td class="n" title="${esc(r.name)}">${esc(r.name)}</td><td class="s">${inp(r.key, "i", c.i, r.name + ", " + T("приход", "надходження", "in"))}</td><td class="s">${inp(r.key, "o", c.o, r.name + ", " + T("расход", "видаток", "out"))}</td>${more(r, c)}<td class="x">${xHtml(r, e)}</td></tr>`; };
  const small = () => innerWidth <= 640, H = { d: T("Подразделение", "Підрозділ", "Department"), j: T("Проект", "Проєкт", "Project"), m: T("Комментарий", "Коментар", "Comment") };
  const more = (r, c) => `<td class="d">${inp(r.key, "d", deptOf(r, c).name, r.name + ", " + H.d, { txt: 1, ph: small() ? H.d : "" })}</td><td class="j"><select data-r="${esc(r.key)}" data-k="j" data-native aria-label="${esc(r.name + ", " + H.j)}"><option value="">${small() ? esc(H.j) : ""}</option>${(D.projects || []).map((x) => `<option value="${esc(x.id)}"${x.id === c.j ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></td>${ctx.free() ? `<td class="m">${inp(r.key, "m", c.m, r.name + ", " + H.m, { txt: 1, max: 500, ph: small() ? H.m : r.point && c.k === "point" ? T("За что", "За що", "What for") : "" })}</td>` : ""}`;
  const xHtml = (r, e) => { const h = extra(r); return h || e ? `<div class="cg-x">${h}${e ? `<b class="cg-err">${esc(e)}</b>` : ""}</div>` : ""; };
  const newRow = (n) => `<tr class="cg-r cg-new"><td class="n">${inp("+" + n, "n", "", T("Ещё кто", "Ще хто", "Who else"), { txt: 1, ph: T("Ещё кто", "Ще хто", "Who else") })}</td><td class="s"></td><td class="s"></td><td class="d"></td><td class="j"></td>${ctx.free() ? `<td class="m"></td>` : ""}<td class="x"></td></tr>`;
  const html = () => ctx.can() ? `<section class="card cg fade-in" id="cgBox"><div class="cg-top"><h2 class="cg-h">${esc(T("Черновики дня: приход и расход", "Чернетки дня: надходження і видаток", "Drafts of the day: in and out"))}</h2><select id="cgDesk" data-native aria-label="${esc(T("Касса", "Каса", "Desk"))}"></select><input type="date" id="cgDay" value="${day}" max="${isoToday()}" aria-label="${esc(T("Дата", "Дата", "Date"))}"></div>
      <div class="cg-scr"><table class="cg-t${ctx.free() ? "" : " cg-nom"}"><thead><tr><th class="n">${esc(T("Кто", "Хто", "Who"))}</th><th class="s">${esc(T("Приход", "Надходження", "In"))}</th><th class="s">${esc(T("Расход", "Видаток", "Out"))}</th><th class="d">${esc(H.d)}</th><th class="j">${esc(H.j)}</th>${ctx.free() ? `<th class="m">${esc(H.m)}</th>` : ""}</tr></thead><tbody id="cgBody"><tr><td class="all"><div class="sk sk-line"></div></td></tr></tbody></table></div>
      <div class="cg-bot"><span id="cgSum" role="status" aria-live="polite"></span><button type="button" class="btn btn-primary" id="cgPost" disabled>${esc(T("Провести", "Провести", "Post"))}</button></div></section>` : "";
  const field = (key, k) => $$("#cgBody [data-k]").find((e) => e.dataset.r === key && e.dataset.k === k);
  const trOf = (key) => $$("#cgBody tr[data-row]").find((e) => e.dataset.row === key);
  function draw(focus) { const b = $("#cgBody"); if (!b || !D) return; hide(); build(); b.innerHTML = (empty && !R.length ? `<tr><td class="all cg-none">${esc(empty)}</td></tr>` : "") + R.map(rowHtml).join("") + newRow(1) + newRow(2); sum(); if (focus) to(field(focus[0], focus[1])); ctx.fit(); }
  // перерисовать строки, не выбивая человека из ячейки
  function redraw() { const f = document.activeElement, w = f && f.dataset && f.closest("#cgBody") ? [f.dataset.r, f.dataset.k, f.value, f.selectionStart, f.selectionEnd] : null; if (sug) return; $$("#cgBody tr[data-row]").forEach((tr) => { const r = rowOf(tr.dataset.row); if (r && used(st().c[r.key])) side(r, w && w[0] === r.key && !["i", "o"].includes(w[1]) ? w : null); }); }
  // поле под рукой не трогаем: меняется только правая часть строки
  function side(r, w) {
    const tr = trOf(r.key); if (!tr) return; const c = st().c[r.key], e = bad(r); tr.className = "cg-r" + (e ? " cg-bad" : used(c) ? " cg-on" : ""); $("td.x", tr).innerHTML = xHtml(r, e); const df = field(r.key, "d"); if (df && c.d === undefined && document.activeElement !== df) df.value = dept0(r, c).name;
    if (w) { const g = field(w[0], w[1]); if (g) { g.focus(); if (g.tagName === "INPUT") { g.value = w[2]; try { g.setSelectionRange(w[3], w[4]); } catch (_) { /* поле без выделения */ } } } }
  }
  const to = (e) => { if (!e) return; e.focus(); if (e.select) e.select(); e.scrollIntoView({ block: "nearest" }); };
  function sum() {
    const b = $("#cgPost"), m = $("#cgSum"); if (!b) return; let i = 0, o = 0, any = false; R.forEach((r) => { const c = st().c[r.key]; if (!used(c)) return; any = true; i += val(c.i); o += val(c.o); });
    b.disabled = busy || !any; m.className = ask ? "w" : note ? note.c : "";
    m.innerHTML = ask ? `${esc(ask.q)} <button type="button" class="btn btn-sm" data-ask="y">${esc(T("Да", "Так", "Yes"))}</button> <button type="button" class="btn btn-sm" data-ask="n">${esc(T("Нет", "Ні", "No"))}</button>` : note ? esc(note.x) : `${esc(T("Приход", "Надходження", "In"))} <b class="num">${F(i)}</b>, ${esc(T("расход", "видаток", "out"))} <b class="num">${F(o)}</b>`;
  }
  const tell = (x, c) => { note = x ? { x, c: c || "ok" } : null; sum(); };

  /* ---------- загрузка ---------- */
  async function load(focus) {
    const my = ++seq; if (!desk) { const b = $("#cgBox"); if (b) b.remove(); return; } let r = null;
    try { r = await Api.rpc("cash_day", { p: { action: "load", desk, day } }); } catch (e) { if (my === seq && $("#cgBody")) { $("#cgBody").innerHTML = `<tr><td class="all">${esc(errT(e))}</td></tr>`; } return; }
    if (my !== seq || !$("#cgBody")) return; r.spent = r.spent || []; D = r; draw(focus);
  }
  async function mount() {
    const box = $("#cgBox"); if (!box) return; note = ask = null; D = null; const L = ctx.desks().filter((d) => d.active), one = ctx.oneDesk(); let s = ""; try { s = localStorage.getItem("adonai.cg.desk") || ""; } catch (_) { s = ""; }
    if (!L.some((d) => d.id === desk) || one) desk = (L.find((d) => d.id === (one || s)) || L.find((d) => d.is_main) || L[0] || {}).id || "";
    if (day > isoToday() || !dirty()) day = isoToday(); $("#cgDay").value = day; $("#cgDay").max = isoToday();
    $("#cgDesk").innerHTML = L.map((d) => `<option value="${esc(d.id)}"${d.id === desk ? " selected" : ""}>${esc(d.name)}</option>`).join("");
    wire(box); await load();
  }

  /* ---------- проведение ---------- */
  function collect() {
    const ops = [], base = { dt: day, desk, co: deskOf().company_id || "none" }; let wrong = 0;
    const add2 = (r, c) => ({ dept: deptOf(r, c).id, pj: c.j, cmt: ctx.free() ? String(c.m || "").trim() : "" });
    const push = (id, d, key, k) => ops.push({ id, key, k, data: { ...base, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== "" && v !== null && v !== undefined)) } });
    const itemOk = (k) => ["supplier", "other_out", "salary"].includes(k), ct = (r, c, s) => { const q = ctOf(r, c, s), h = q && cts.get(q.id); return h && h.on && c[s + "ct"] && c[s + "ct"] !== h.def && h.contracts.some((x) => x.id === c[s + "ct"]) ? c[s + "ct"] : ""; };
    R.forEach((r) => {
      const c = st().c[r.key]; if (!used(c)) return; c.err = ""; c.chk = 1; if (bad(r)) { wrong++; return; }
      const w = r.i || r.o || {}, z = r.o || r.i || {};
      if (val(c.i)) { const k = kindIn(r, c); push(c.ii, { in: val(c.i), cp: w.cp, cpn: r.name, kind: k, ct: ct(r, c, "i"), ...add2(r, c) }, r.key, "i"); }
      if (val(c.o)) {
        const k = kindOut(r, c);
        if (r.point) push(c.oi, c.k === "point" ? { out: val(c.o), kind: k, pt: 1, ...add2(r, c), purp: String((ctx.free() ? c.m : c.c) || "").trim() } : { out: val(c.o), kind: k, cp: c.cp, cpn: c.p, ct: ct(r, c, "o"), ...add2(r, c) }, r.key, "o");
        else push(c.oi, { out: val(c.o), cp: z.cp, cpn: r.name, kind: k, item: itemOk(k) && !CT_KINDS.includes(k) ? (r.o || {}).item : "", ct: ct(r, c, "o"), ...add2(r, c) }, r.key, "o");
      }
    });
    return { ops, wrong };
  }
  async function post(force) {
    if (busy || !D) return; ask = note = null; const S = st(), my = desk + "|" + day, C = collect();
    if (C.wrong) { draw(); const e = $("#cgBody tr.cg-bad"); if (e) e.scrollIntoView({ block: "center" }); return tell(T("Поправьте розовые строки.", "Виправте рожеві рядки.", "Fix the marked rows."), "e"); }
    if (!C.ops.length) return; busy = true; tell(T("Провожу…", "Проводжу…", "Posting…"), ""); let n = 0, wait = 0, pair = 0, fail = 0, stop = "";
    for (let i = 0; i < C.ops.length && !stop; i += 50) {
      const part = C.ops.slice(i, i + 50); let res = null;
      try { res = await Api.rpc("cash_fast", { p: { action: "post", force: !!force, rows: part.map((x) => ({ id: x.id, data: x.data })) } }); } catch (e) { stop = /fetch|network|timeout/i.test(String(e && e.message)) ? T("Сервер не ответил. Нажмите «Провести» ещё раз: второго ордера не будет.", "Сервер не відповів. Натисніть «Провести» ще раз: другого ордера не буде.", "No answer. Press «Post» again: no duplicates will be made.") : errT(e); break; }
      if (res.low) { const l = res.low[0]; note = null; ask = { q: T("В кассе «{d}» не хватит {s}. Всё равно провести?", "У касі «{d}» не вистачить {s}. Усе одно провести?", "«{d}» is short of {s}. Post anyway?").replace("{d}", l.desk).replace("{s}", F(Number(l.short))), f: () => post(true) }; break; }
      (res.rows || []).forEach((x) => { const o = part.find((z) => z.id === x.id), c = o && S.c[o.key]; if (!c) return; if (x.err) { fail++; c.err = errT({ message: x.err }); } else { n++; c.sent = 1; if (o.k === "i") { c.i = ""; c.ii = uid(); c.ict = ""; } else { c.o = ""; c.oi = uid(); c.c = ""; c.oct = ""; } } }); wait += res.wait || 0; pair += res.paired || 0;
    }
    Object.keys(S.c).forEach((k) => { const c = S.c[k]; if (!used(c) && (c.sent || !keep(c))) delete S.c[k]; }); S.x = S.x.filter((r) => keep(S.c[r.key]));
    busy = false; if (ask) return sum(); if (desk + "|" + day !== my || !$("#cgBody")) return;
    if (n) { await load(); ctx.refresh(); } else draw();
    tell((n ? T("Проведено ордеров", "Проведено ордерів", "Orders posted") + ": " + n + ". " : "") + (wait - pair > 0 ? T("Ждут такие же из один-эс", "Чекають на такі самі з один-ес", "Waiting for 1C") + ": " + (wait - pair) + ". " : "") + (fail ? T("Не прошло: {n}, причина в строке.", "Не пройшло: {n}, причина в рядку.", "Failed: {n}.").replace("{n}", fail) : "") + stop, fail || stop ? "e" : "ok");
  }

  /* ---------- подсказка имён ---------- */
  const hide = () => { if (pop) { pop.remove(); pop = null; } sug = null; };
  function show(e, L, choose) {
    hide(); if (!L.length || !e.isConnected) return; sug = { e, L, at: 0, choose }; pop = document.createElement("div"); pop.className = "cf-pop"; pop.setAttribute("role", "listbox"); document.body.appendChild(pop);
    pop.innerHTML = L.map((o, i) => `<button type="button" tabindex="-1" role="option" data-o="${i}" class="${i ? "" : "on"}"><span>${esc(o.name)}</span><i>${esc(o.sub || "")}</i></button>`).join("");
    const a = e.getBoundingClientRect(); pop.style.minWidth = Math.max(230, a.width) + "px"; pop.style.left = Math.max(6, Math.min(a.left, innerWidth - pop.offsetWidth - 6)) + "px"; pop.style.top = (a.bottom + pop.offsetHeight + 8 > innerHeight && a.top > pop.offsetHeight + 8 ? a.top - pop.offsetHeight - 2 : a.bottom + 2) + "px";
    pop.onmousedown = (x) => { x.preventDefault(); const b = x.target.closest("[data-o]"); if (b) choose(L[+b.dataset.o]); };
  }
  let qn = 0, qt = null;
  const find = (e, near, f) => { const q = e.value.trim(), my = ++qn; clearTimeout(qt); if (!q) return hide(); show(e, near, f); qt = setTimeout(async () => { let L = []; try { L = await ctx.findCp(q); } catch (_) { L = []; } if (my !== qn || !e.isConnected || document.activeElement !== e) return; const seen = new Set(near.map((x) => nm(x.name))); show(e, [...near, ...(L || []).filter((c) => !seen.has(nm(c.name))).slice(0, 30)], f); }, 180); };
  const KN = { 0: T("точка", "точка", "shop"), 1: "", 2: "", 3: T("водитель, подотчёт", "водій, підзвіт", "advance") };
  const near = (q) => [...known().values()].filter((r) => nm(r.name).includes(nm(q))).sort((a, b) => (nm(b.name).startsWith(nm(q)) ? 1 : 0) - (nm(a.name).startsWith(nm(q)) ? 1 : 0) || a.g - b.g).slice(0, 12).map((r) => ({ name: r.name, sub: KN[r.g], row: r }));
  async function add(o) {
    hide(); const S = st(), K = known(), key = o.row ? o.row.key : String(o.id), man = D.people.find((p) => nm(p.counterparty) === nm(o.name)); note = null;
    if (o.row || K.has(key)) { cell(key).pin = 1; const r = K.get(key); return draw([key, r.i && r.g !== 3 ? "i" : "o"]); }
    if (man && /^n:/.test(key)) { const r = person(man); cell(r.key).pin = 1; return draw([r.key, "o"]); }
    if (rowOf(key)) return draw([key, "i"]);
    const r = { key, name: o.name, g: 4, n: Date.now(), i: { cp: key }, o: { cp: key } }; S.x.push(r); const c = cell(key); draw([key, "i"]);
    let h = {}; try { h = (await Api.rpc("cash_fast", { p: { action: "hint", cp: key } })) || {}; } catch (_) { h = {}; }
    const by = { in: { shop: "retail", buyer: "buyer" }, out: { supplier: "supplier", person: "accountable", budget: "other_out", buyer: "buyer_refund" } }, ok = (s, k) => k && !["from_bank", "to_bank", "from_desk", "to_desk"].includes(k) ? k : "";
    [["i", "in"], ["o", "out"]].forEach(([a, s]) => { const z = h[s] || {}; r[a] = { cp: key, kind: "", item: z.item || "", dept: z.dept || "", dn: (depts().find((d) => d.id === z.dept) || {}).name || "" }; if (ok(s, z.kind)) r[a].kind = z.kind; else c[a + "k"] = by[s][o.kind] || ""; });
    const f = document.activeElement; if (!$("#cgBody")) return; if (f && f.dataset && f.dataset.r === key && !String(c.i + c.o).trim() && !r.i.kind && r.o.kind) return to(field(key, "o")); redraw(); const df = field(key, "d"); if (df && c.d === undefined && document.activeElement !== df) df.value = dept0(r, c).name;
  }

  /* ---------- ввод ---------- */
  function onInput(e) {
    const { r: key, k } = e.target.dataset, v = e.target.value; if (!key) return; if (note) { note = null; }
    if (key[0] === "+") { sum(); return find(e.target, v.trim() ? near(v) : [], add); }
    const r = rowOf(key), c = cell(key); if (!r) return; c[k] = v; c.err = ""; c.chk = 0;
    if (k === "i" || k === "o") { if (k === "o") { if (!v.trim()) { c.k = ""; c.p = ""; c.cp = ""; } else guess(r, c); } const x = $("td.x", trOf(key)), on = !!x.firstChild; if (on !== !!extra(r) || k === "o") side(r); else trOf(key).className = "cg-r" + (used(c) ? " cg-on" : ""); return sum(); }
    if (k === "d") { c.di = ""; const q = nm(v); return show(e.target, q ? depts().filter((d) => nm(d.name).includes(q)).sort((a, b) => (nm(b.name).startsWith(q) ? 1 : 0) - (nm(a.name).startsWith(q) ? 1 : 0)).slice(0, 12) : [], (d) => { hide(); c.d = d.name; c.di = d.id; e.target.value = d.name; side(r); to(field(key, ctx.free() ? "m" : "j")); }); }
    if (k === "p") { c.cp = ""; const set = (o) => { hide(); c.p = o.name; c.cp = String(o.id); draw(); down(r, "o"); };
      if (c.k === "salary") { const seen = new Set(), L = [...D.sellers.filter((s) => nm(s.dept) === nm(r.dn)), ...D.sellers.filter((s) => nm(s.dept) !== nm(r.dn))].filter((s) => nm(s.counterparty).includes(nm(v)) && !seen.has(s.key) && seen.add(s.key)).slice(0, 12).map((s) => ({ name: s.counterparty, id: s.key, sub: s.dept })); return find(e.target, L, set); }
      return find(e.target, [], set); }
  }
  const down = (r, k, back) => { const j = R.indexOf(r) + (back ? -1 : 1); if (j < 0) return; if (j < R.length) return to(field(R[j].key, k)); to(field("+1", "n")); };
  function onKey(e) {
    if (e.isComposing) return; const t0 = e.target, { r: key, k } = t0.dataset; if (!key) return;
    if (sug && sug.e === t0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sug.at = (sug.at + (e.key === "ArrowDown" ? 1 : sug.L.length - 1)) % sug.L.length; $$("button", pop).forEach((b, i) => { b.classList.toggle("on", i === sug.at); if (i === sug.at) b.scrollIntoView({ block: "nearest" }); }); return; }
      if (e.key === "Enter") { e.preventDefault(); return sug.choose(sug.L[sug.at]); } if (e.key === "Escape") { e.preventDefault(); return hide(); }
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); return post(); }
    const r = rowOf(key), main = k === "i" || k === "o", col = main || k === "d" || k === "m"; if (e.key === "Escape" && main) { return t0.blur(); }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && col) { e.preventDefault(); norm(t0); return down(r, k, e.key === "ArrowUp"); }
    if (e.key !== "Enter" || t0.tagName === "SELECT") return; e.preventDefault(); if (!r) return;
    if (main && Number.isNaN(num(t0.value))) { cell(key).chk = 1; side(r); return t0.select(); }
    const c = cell(key); if (main) norm(t0);
    if (k === "o" && r.point && val(t0.value) && !c.k) { const b = $("[data-seg]", trOf(key)); if (b) return b.focus(); }
    if (k === "o" && r.point && val(t0.value) && c.k !== "point" && !c.cp) { const p = field(key, "p"); if (p) { to(p); return onInput({ target: p }); } }
    down(r, col ? k : "o");
  }
  // 6200+150 после ухода из ячейки превращается в сумму
  function norm(e) { if (!e.dataset || !["i", "o"].includes(e.dataset.k)) return; const v = num(e.value); if (v > 0 && /[+\-]/.test(e.value.trim().slice(1))) { e.value = dec(v); onInput({ target: e }); } }
  function wire(box) {
    const b = $("#cgBody");
    $("#cgDesk").onchange = (e) => { desk = e.target.value; try { localStorage.setItem("adonai.cg.desk", desk); } catch (_) { /* забудет, не страшно */ } hide(); tell(); load(); };
    $("#cgDay").onchange = (e) => { const d = e.target.value; if (!/^\d{4}-\d\d-\d\d$/.test(d) || d > isoToday()) { e.target.value = day; return; } day = d; hide(); tell(); load(); };
    $("#cgPost").onclick = () => post(); $("#cgSum").onclick = (e) => { const x = e.target.closest("[data-ask]"); if (!x || !ask) return; const f = ask.f; ask = null; if (x.dataset.ask === "y") f(); else sum(); };
    b.addEventListener("input", onInput); b.addEventListener("keydown", onKey); b.addEventListener("focusout", (e) => { norm(e.target); setTimeout(() => { if (sug && document.activeElement !== sug.e) hide(); }, 120); });
    b.addEventListener("focusin", (e) => { if (e.target.dataset && e.target.dataset.k === "p" && !e.target.value) onInput({ target: e.target }); });
    b.addEventListener("change", (e) => { if (e.target.tagName !== "SELECT") return; const r = rowOf(e.target.dataset.r); if (!r) return; const c = cell(r.key), k = e.target.dataset.k; c[k] = e.target.value; if (k === "j") return; c.err = ""; c.chk = 0; if (k === "ik") { c.ask_i = 1; c.ict = ""; } if (k === "ok") { c.ask_o = 1; c.oct = ""; } side(r); });
    b.addEventListener("click", (e) => { const x = e.target.closest("[data-seg]"); if (!x || busy) return; const r = rowOf(x.dataset.seg), c = cell(r.key); if (c.k !== x.dataset.v) { c.k = x.dataset.v; c.p = ""; c.cp = ""; c.oct = ""; const s = c.k === "salary" && D.sellers.filter((z) => nm(z.dept) === nm(r.dn)); if (s && s.length === 1) { c.p = s[0].counterparty; c.cp = s[0].key; } } c.err = ""; c.chk = 0; side(r); const f = field(r.key, c.k === "point" ? (ctx.free() ? "m" : "c") : "p"); if (f) to(f); });
  }
  return { html, mount, dirty, load: () => (D && $("#cgBody") ? load() : null) };
};
