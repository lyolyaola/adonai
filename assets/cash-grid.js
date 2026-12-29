// Черновики дня прямо в журнале кассы (Оля, 27.12.2026): «чтобы это была таблица. И набраны уже черновики. Кто максимально просто».
// Кто, получили, расход, приход (считается сам). У точки приход = получили + её расходы: «я ввела 1000 получили денег, и рядом в расход… пересчитывается приход в 1200» (Оля, 27.12.2026).
// Поставщик, водитель, покупатель: расход идёт из кассы, приход не растёт. Строки постоянных точек, покупателей, поставщиков и водителей этого дня недели стоят сами; пустая строка — не ордер.
// Серым стоит ожидаемое: кто, в этот день и сколько обычно платит (Оля, 27.12.2026: «это как ожидаемое поступление денежных средств»). Считает сервер (cash_expect).
// Само оно не проводится: берётся нажатием на галочку или Enter в пустой ячейке. День вперёд, до недели, открывается только посмотреть.
// «Провести» отправляет всё одним нажатием через прежний cash_fast: у каждой суммы свой ключ, повтор второй ордер не создаёт.
// Точки стоят по маршрутам или по алфавиту, как выберет человек.
// Проведённое остаётся в таблице и помечено, у маршрута видно, сколько точек внесено (Оля, 28.12.2026: «суммы пропадают из таблички, а это не нужно… чтобы было видно, какие введены маршруты, а какие нет»).
// Проведённые суммы — просто текст: второй раз не уходят. Нажали на них — строку можно исправить, перенести на другую точку или убрать (cash_redo):
// прежние ордера зачёркиваются, а новые записываются одним действием. Только то, что внесено на сайте и ещё ждёт один-эс. Расход точки сразу открывает строку: сумма, на что, кому, комментарий.
// У оптового покупателя под строкой его накладные: отметить одну или несколько, сумма разложится сама (cash-bills.js).
// Забыли внести — ставят прошлую дату (Оля, 28.12.2026: «почему-то я не могу вносить их прошлым периодом… иногда бывает забыли внести»). Дата держится, пока человек сам её не сменит;
// набранное за другой день сайт предлагает забрать с собой; у исправляемой строки дата своя. После «Провести» сказано, каким числом внесено.
// Кто бывает по каким дням, считает сервер (cash_day «load»).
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
  let desk = "", day = isoToday(), D = null, X = null, XM = new Map(), R = [], busy = false, seq = 0, pop = null, sug = null, note = null, ask = null, empty = "", again = false, picked = false, badAt = 0;  // badAt — только что набрали дату с ошибкой: «Провести» этим же нажатием не сработает; picked — прошлый день выбрал сам человек
  // маршруты точек: «Регион» склада НТТ в один-эс (Оля, 28.12.2026: «не по алфавиту сортировка, а по маршрутам»). Считает сервер (cash_routes)
  let RT = new Map(), order = "route"; try { if (localStorage.getItem("adonai.cg.sort") === "name") order = "name"; } catch (_) { /* по маршрутам */ }
  const byRoute = () => order === "route" && RT.size > 0, routeOf = (r) => (r.g === 0 ? RT.get(r.key) || "" : ""), rNo = (x) => (x ? Number((x.match(/^\d+/) || [1e6])[0]) : 1e9);
  const cmpRoute = (a, b) => { if (!byRoute() || a.g !== 0 || b.g !== 0) return 0; const x = routeOf(a), y = routeOf(b); return rNo(x) - rNo(y) || x.localeCompare(y, "ru", { numeric: true }); };
  const NOR = T("Без маршрута", "Без маршруту", "No route"), REST = T("Покупатели, поставщики, водители", "Покупці, постачальники, водії", "Buyers, suppliers, drivers");
  // строки таблицы с заголовком перед каждым маршрутом; у маршрута — сколько точек внесено и сколько от них получили
  const headOf = (r) => (!byRoute() ? null : r.g === 0 ? routeOf(r) || NOR : REST);
  function headHtml(h) {
    const L = R.filter((r) => headOf(r) === h), n = L.filter((r) => r.done).length, all = n > 0 && n === L.length, m = L.reduce((a, r) => a + (r.done ? rec(r, st().c[r.key]) : 0), 0), rest = h === REST;
    const t = ahead() || (rest && !n) ? "" : (rest ? T("внесено {n}", "внесено {n}", "entered {n}") : T("внесено {n} из {m}", "внесено {n} з {m}", "entered {n} of {m}")).replace("{n}", n).replace("{m}", L.length) + (m > 0 && !rest ? " · " + T("получили", "отримали", "received") + " " + F(m) : "");
    return `<tr class="cg-rt${all && !rest ? " cg-full" : ""}"><td class="all"><span>${esc(h)}</span>${t ? `<i>${esc(t)}</i>` : ""}</td></tr>`;
  }
  const bodyRows = () => { let was = null; return R.map((r) => { const h = headOf(r), t = h !== null && h !== was ? headHtml(h) : ""; was = h; return t + rowHtml(r); }).join(""); };
  const memo = new Map(), cts = new Map();  // недописанное: своё у каждой кассы и дня; договоры контрагентов
  const st = () => { const k = desk + "|" + day; if (!memo.has(k)) memo.set(k, { c: {}, x: [] }); return memo.get(k); };
  const addDays = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10), ahead = () => day > isoToday(), old = () => day < isoToday(), MIN = "2020-01-01", dm = (d) => window.adonaiDate.dm(d), dmy = (d) => window.adonaiDate.show(d), wday = (d) => new Intl.DateTimeFormat(lang === "uk" ? "uk" : lang === "en" ? "en" : "ru", { weekday: "long", timeZone: "UTC" }).format(new Date(d + "T12:00:00Z"));
  const exp = (r) => (r.g === 3 ? null : XM.get(r.key)), hint = (r) => { const z = exp(r); return z && z.paid == null && Number(z.amount) > 0 ? Number(z.amount) : 0; };
  const cell = (key) => { const S = st(); return S.c[key] || (S.c[key] = { i: "", o: "", ii: uid(), oi: uid() }); };
  // расходы точки — список c.e: у каждого своя сумма, на что, кому, договор и комментарий. У остальных расход один, в самой строке (c.o)
  const newE = () => ({ o: "", oi: uid(), k: "", p: "", cp: "", m: "", c: "" }), has = (x) => !!String(x || "").trim();
  // накладные покупателя: c.b — что отмечено и что ищут; c.ai — сумма подставлена по отмеченным накладным
  const BL = window.adonaiCashBills ? window.adonaiCashBills({ esc, money, Api, lang }) : null, marked = (c) => !!(c && c.b && c.b.man && c.b.on.length);
  const buyer = (r, c) => !!(BL && !ahead() && r && c && kindIn(r, c) === "buyer" && ctOf(r, c, "i")), billQ = (r, c) => ({ desk, company: deskOf().company_id || "", cp: ctOf(r, c, "i").cp, wait: (c.re && (c.re.ops.find((o) => o.dir === "in") || {}).id) || "" });
  // накладные строки: взять список, пока человек не трогал галочки — подобрать по сумме
  function bills(r, c) { if (!buyer(r, c) || (!c.b && !val(c.i))) return null; if (!c.b) c.b = BL.blank(); const my = desk + "|" + day, X1 = BL.get(billQ(r, c), () => { const q = rowOf(r.key); if (desk + "|" + day === my && q && $("#cgBody") && st().c[r.key]) { billDraw(q); sum(); } }); if (X1 && !X1.bad && c.re) (c.re.had || []).forEach((x) => { if (!X1.docs.some((d) => BL.id(d) === x.contract + "|" + x.doc)) X1.docs.push({ ...x, amt: x.sum, debt: 0 }); }); BL.sync(X1, c.b, val(c.i)); return X1; }
  // человек что-то вписал в строку расхода; z.g — «на что» и «кому» сайт подставил сам
  const typedE = (z) => has(z.o) || has(z.m) || has(z.c) || (has(z.p) && !z.g);
  const outs = (c) => (c ? [c, ...(c.e || [])] : []), sumO = (c) => outs(c).reduce((a, z) => a + val(z.o), 0), r2 = (n) => Math.round(n * 100) / 100;
  const used = (c) => !!(c && (has(c.i) || has(c.o) || (c.e || []).some(typedE) || marked(c) || c.cov < 0 || c.re));
  // расход точки есть, а его прихода нет: приход удалили, расход остался. Впишут «получили» — приход посчитается вместе с ним
  const orph = (r) => (r.point && r.P && D && !r.P.ins.some(from1c) && D.ops.some((o) => !live(o) && o.direction === "in" && !adv(o) && (o.key || "") === r.key) ? Math.max(0, r2(r.P.o - r.P.i)) : 0);
  // приходы этой точки, которые в этот день уже есть; из один-эс — там приход один, сразу на всю сумму
  const had = (r) => (r.point && D ? D.ops.filter((o) => live(o) && o.direction === "in" && !adv(o) && (o.key || "") === r.key) : []), from1c = (o) => o.src === "1c" || o.src === "both";
  // приход строки. c.cov — сколько расходов уже вошло в проведённый приход, если сам расход не прошёл (и наоборот, с минусом)
  const gross = (r, c) => (!c ? 0 : !r.point ? val(c.i) : !val(c.i) && !c.cov && had(r).some(from1c) ? 0 : Math.max(0, r2(val(c.i) + sumO(c) - (c.cov || 0) + (val(c.i) && !c.cov ? orph(r) : 0))));
  const dirty = () => [...memo.values()].some((s) => Object.values(s.c).some(used));
  if (window.AdonaiRefresh) window.AdonaiRefresh.keep(dirty);   // «Обновить» не перезагрузит сайт, пока тут есть невнесённое
  window.addEventListener("beforeunload", (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ""; } });
  const deskOf = () => ctx.desks().find((d) => d.id === desk) || {};

  /* ---------- строки ---------- */
  let hid = new Set();  // прежние ордера строк, которые сейчас исправляют: в таблице их уже нет, в базе они стоят, пока не проведут новые
  const reHid = () => { hid = new Set(Object.values(st().c).flatMap((c) => (c.re ? c.re.ids : []))); };
  const live = (o) => !o.cancelled_at && !(o.src === "wait" && hid.has(o.wait)), adv = (o) => o.kind === "accountable" || o.kind === "accountable_return";
  const person = (p) => ({ key: "p:" + nm(p.counterparty), name: p.counterparty, g: 3, i: { kind: "accountable_return", cp: "n:" + p.counterparty }, o: { kind: "accountable", cp: "n:" + p.counterparty, dept: p.dept, dn: p.dept_name } });
  function line(x, y) {  // x — приходы, y — расходы того же, если бывает и то, и другое
    const t = x || y, r = { key: t.key, name: t.counterparty, g: x ? (x.kind === "retail" ? 0 : 1) : 2, dn: t.dept_name || "" };
    if (x) r.i = { kind: x.kind, cp: x.key, item: x.item, dept: x.dept, dn: x.dept_name };
    if (y) r.o = { kind: y.kind, cp: y.key, item: y.item, dept: y.dept, dn: y.dept_name };
    if (x && isTT(x.dept_name)) { r.point = 1; r.dept = x.dept; r.g = 0; }
    return r;
  }
  const tpl = (side, key) => D.tpl.find((z) => z.side === side && z.key === key);
  const known = () => { const m = new Map(); D.tpl.forEach((z) => { if (z.side !== "adv" && !m.has(z.key)) m.set(z.key, line(tpl("in", z.key), tpl("out", z.key))); }); XM.forEach((z, k) => { if (!(m.get(k) || {}).i) m.set(k, line(z, tpl("out", k))); }); D.people.forEach((p) => { const r = person(p); if (!m.has(r.key)) m.set(r.key, r); }); return m; };
  // уже внесённое в этот день: ложится в свою строку. Затраты точки и зарплата её продавца — в строку точки; оплата поставщику, у которого есть своя строка, — в его строку
  const INT = ["from_bank", "to_bank", "from_desk", "to_desk"], none = () => ({ i: 0, o: 0, ins: [], os: [], n: 0 });
  function place(K) {
    const by = new Map(), dn = new Map(), lost = new Map(), S = st(); [...K.values(), ...S.x.filter((r) => !K.has(r.key))].forEach((r) => { r.P = none(); by.set(r.g === 3 ? "a:" + nm(r.name) : r.key, r); if (r.point && r.dn) dn.set(nm(r.dn), [...(dn.get(nm(r.dn)) || []), r]); });
    if (ahead()) return []; const ops = D.ops.filter((o) => live(o) && !INT.includes(o.kind)), put = (r, o) => { const s = o.direction === "in" ? "i" : "o"; r.P[s] = r2(r.P[s] + Number(o.amount)); r.P[s === "i" ? "ins" : "os"].push(o); r.P.n++; };
    [...ops.filter((o) => o.direction === "in"), ...ops.filter((o) => o.direction !== "in")].forEach((o) => {
      const own = by.get(adv(o) ? "a:" + nm(o.counterparty) : o.key || ""), pts = !adv(o) && o.direction === "out" && (o.point || !(own && !own.point && own.o)) ? dn.get(nm(o.dept)) : null, r = pts ? pts.find((x) => x.P.ins.length) || pts[0] : own;
      if (r) return put(r, o); if (o.src === "1c" && !ctx.view) return;   // чужое из один-эс видно в журнале, сюда не тянем; на главной журнала рядом нет, там видно всё
      const key = adv(o) ? "p:" + nm(o.counterparty) : o.key || "z:" + (o.wait || o.op); if (!lost.has(key)) lost.set(key, { key, name: o.counterparty || o.dept || o.comment || T("Без имени", "Без імені", "No name"), g: 4, ro: 1, dn: o.dept || "", P: none() }); put(lost.get(key), o);
    });
    return [...lost.values()];
  }
  // получили у внесённой строки: у точки приход больше на её расходы; c.cov — расход, который вошёл в приход, а сам ещё не прошёл
  const rec = (r, c) => (r.point ? Math.max(0, r2(r.P.i - r.P.o - Math.max(0, (c || {}).cov || 0))) : r.P.i);
  // деньги от этой строки уже внесены. У точки приход только на сумму расхода — ещё не «получили»
  const doneI = (r) => !!(r.ro || (r.P && r.P.ins.length && (!r.point || r2(r.P.i - r.P.o) > 0.004 || r.P.ins.some(from1c))));
  const reS = (c, s) => !!(c && c.re && c.re.ops.some((o) => o.dir === s)), fixI = (r, c) => !!r.ro || (doneI(r) && !reS(c, "in") && !(c || {}).pin && !has((c || {}).i)), fixO = (r, c) => !!r.ro || (!r.point && !reS(c, "out") && !!r.P && r.P.os.length > 0 && !(c || {}).pin && !has((c || {}).o));
  function build() {
    reHid();
    let plan = false; const left = [], S = st(), w = new Date(day + "T12:00:00Z").getUTCDay(), K = known(), L = [], ops = D.ops.filter(live), lost = place(K);
    const did = (side, r) => ops.some((o) => o.direction === side && (r.g === 3 ? adv(o) && nm(o.counterparty) === nm(r.name) : !adv(o) && (o.key || "") === r.key));
    K.forEach((r) => {
      const a = r.g !== 3 && tpl("in", r.key), b = r.g !== 3 && tpl("out", r.key), p = r.g === 3 && D.people.find((q) => nm(q.counterparty) === nm(r.name));
      const on = (z) => !!z && (z.days || []).includes(w), w1 = X && X.by_ship && a && a.kind === "buyer" && !a.own ? !!exp(r) : on(a) || !!exp(r), I = w1 && !(r.point ? doneI(r) : did("in", r)), O = (on(b) || on(p)) && !did("out", r);
      r.f = ((a || {}).days || []).length + ((b || p || {}).days || []).length; plan = plan || on(a) || on(b) || on(p) || !!exp(r); if (ahead()) { if (hint(r)) L.push(r); return; } left.push([r, did("in", r) || did("out", r)]);
      r.done = r.point ? doneI(r) : r.P.n > 0 && !I && !O; if (I || O || r.P.n || keep(S.c[r.key]) || (S.c[r.key] || {}).pin) L.push(r);
    });
    // в этот день недели обычно никого (воскресенье): таблица всё равно не пустая — весь постоянный набор кассы, сначала точки, потом кто бывает чаще (Оля, 27.12.2026: «там нету таблицы черновиков»)
    const all = !plan && !ahead() && !ctx.view; if (all) left.forEach(([r, d]) => { if (!d && (r.g === 0 || r.f) && !L.includes(r)) L.push(r); });
    empty = L.length ? "" : ahead() ? T("На этот день ожидаемых поступлений нет.", "На цей день очікуваних надходжень немає.", "Nothing is expected on this day.") : plan ? T("На этот день всё внесено.", "На цей день усе внесено.", "Everything for this day is entered.") : T("Постоянных точек у этой кассы нет. Впишите, кто, в строку ниже.", "Постійних точок у цієї каси немає. Впишіть, хто, у рядок нижче.", "No regulars at this desk. Type a name below.");
    if (!ahead()) { S.x.forEach((r) => { if (!K.has(r.key)) { r.done = r.P.n > 0; L.push(r); } }); lost.forEach((r) => { r.done = true; L.push(r); }); }
    R = L.sort((a, b) => (all ? (a.g > 0) - (b.g > 0) || (a.g && b.g ? (b.f || 0) - (a.f || 0) : 0) : 0) || a.g - b.g || cmpRoute(a, b) || (a.n || 0) - (b.n || 0) || String(a.name).localeCompare(String(b.name), "ru", { numeric: true }));
  }
  /* ---------- подразделение, проект, комментарий: одни на строку, идут и в приход, и в расход ---------- */
  const depts = () => (ctx.depts() || []);
  // само: у точки — точка, у остальных — как в прошлом таком же ордере
  const dept0 = (r, c) => { if (r.point) return { id: r.dept, name: r.dn }; const i = r.i || {}, o = r.o || {}, w = val((c || {}).o) && !val((c || {}).i) ? (o.dept ? o : i) : i.dept ? i : o; return w.dept ? { id: w.dept, name: w.dn || (depts().find((d) => d.id === w.dept) || {}).name || "" } : { id: "", name: "" }; };
  // выбранное человеком главнее; набранное, но не выбранное из списка — ошибка
  const deptOf = (r, c) => { if (!c || c.d === undefined) return dept0(r, c); const t = c.d.trim(); if (!t) return r.point ? dept0(r, c) : { id: "", name: "" }; if (c.di) return { id: c.di, name: c.d }; const z = depts().filter((d) => nm(d.name) === nm(t)); return z.length === 1 ? { id: z[0].id, name: z[0].name } : { bad: 1, name: c.d }; };
  const keep = (c) => used(c) || !!(c && (c.cov || c.m || c.j || c.d !== undefined));
  const rowOf = (key) => R.find((r) => r.key === key);
  const kindIn = (r, c) => c.ik || (r.i || {}).kind || "", kindOut = (r, c) => (r.point ? { salary: "salary", point: "other_out", supplier: "supplier" }[c.k] || "" : c.ok || (r.o || {}).kind || "");
  // на что точка тратила в прошлый раз: стоит сразу, как строка открылась
  function guess(r, z) {
    const s = D.spent.find((q) => nm(q.dept) === nm(r.dn)) || {}, sel = D.sellers.find((q) => nm(q.dept) === nm(r.dn));
    z.k = s.k || ""; z.g = 1; if (z.k === "salary") { const p = s.name ? { counterparty: s.name, key: s.key } : sel; if (p) { z.p = p.counterparty; z.cp = p.key; } } else if (z.k === "supplier" && s.name) { z.p = s.name; z.cp = s.key; }
  }

  /* ---------- договор: основной подставлен, другой выбирают здесь же ---------- */
  const ctOf = (r, c, side) => { const p = side === "i" ? { kind: kindIn(r, c), cp: (r.i || r.o || {}).cp } : r.point ? { kind: kindOut(r, c), cp: c.cp } : { kind: kindOut(r, c), cp: (r.o || r.i || {}).cp }; return CT_KINDS.includes(p.kind) && /^\d+$/.test(String(p.cp || "")) ? { ...p, id: [desk, p.kind, p.cp].join("|") } : null; };
  function contracts(q) {
    if (!q) return null; const h = cts.get(q.id); if (h) return h.on === undefined ? null : h;
    cts.set(q.id, {}); Api.rpc("cash_day", { p: { action: "contracts", desk, cp: q.cp, kind: q.kind, company: deskOf().company_id || "" } }).then((x) => { cts.set(q.id, x || { on: false }); if (D && $("#cgBody")) redraw(); }).catch(() => cts.delete(q.id)); return null;
  }

  /* ---------- вид ---------- */
  const nAt = (n) => (n ? ` data-n="${n}"` : ""), inp = (key, k, v, l, o) => `<input data-r="${esc(key)}" data-k="${k}"${nAt((o || {}).n)} value="${esc(v || "")}"${(o || {}).txt ? "" : ' inputmode="decimal"'} autocomplete="off"${ahead() ? " readonly" : ""} aria-label="${esc(l)}"${(o || {}).ph ? ` placeholder="${esc(o.ph)}"` : ""} maxlength="${(o || {}).max || 200}">`;
  const pick = (key, k, v, L, ph, n) => `<select data-r="${esc(key)}" data-k="${k}"${nAt(n)} data-native aria-label="${esc(ph)}">${v ? "" : `<option value="">${esc(ph)}</option>`}${L.map((x) => `<option value="${esc(x[0])}"${String(x[0]) === String(v || "") ? " selected" : ""}>${esc(x[1])}</option>`).join("")}</select>`;
  function ctHtml(r, c, side, n) {
    const q = ctOf(r, c, side), h = contracts(q); if (!q) return ""; if (!h) return `<span class="cg-m">${esc(T("договор…", "договір…", "contract…"))}</span>`; if (!h.on || !h.contracts.length) return "";
    const k = side + "ct", v = c[k] && h.contracts.some((x) => x.id === c[k]) ? c[k] : h.def || "", z = h.contracts.find((x) => x.id === v), it = z && (z.info || {}).item || (v === h.def && h.item) || "", itn = it && (h.items.find((x) => x.id === it) || {}).name;
    return (h.contracts.length > 1 || !v ? pick(r.key, k, v, h.contracts.map((x) => [x.id, x.name || x.code]), T("Договор", "Договір", "Contract"), n) : `<span class="cg-m">${esc(z.name || z.code)}</span>`) + (itn ? `<span class="cg-m">${esc(itn)}</span>` : "");
  }
  const IN = T("Приход", "Надходження", "In"), FOR = T("За что", "За що", "What for"), TO = T("Кому", "Кому", "To whom");
  // на что расход точки, кому, договор; z — первый расход (сама строка) или один из следующих
  function what(r, z, n) {
    let h = `<span class="cd-seg" role="group">${PK.map(([k, t]) => `<button type="button" data-seg="${esc(r.key)}"${nAt(n)} data-v="${k}" class="${k === z.k ? "on" : ""}" aria-pressed="${k === z.k}">${esc(t)}</button>`).join("")}</span>`;
    if (z.k === "point") { if (!ctx.free()) h += inp(r.key, "c", z.c, FOR, { txt: 1, ph: FOR, max: 300, n }); }
    else if (z.k) h += inp(r.key, "p", z.p, z.k === "salary" ? TO : PK[2][1], { txt: 1, n, ph: z.k === "salary" ? TO : T("Поставщик: название", "Постачальник: назва", "Supplier") });
    return h + (z.k === "supplier" && z.cp ? ctHtml(r, z, "o", n) : "");
  }
  const lines = (r) => { const L = (r.point && (st().c[r.key] || {}).e) || []; return L.map((z, i) => `<div class="cg-x cg-e">${inp(r.key, "o", z.o, T("Сумма расхода", "Сума видатку", "Sum"), { n: i + 1, ph: T("Сумма", "Сума", "Sum") })}${what(r, z, i + 1)}${ctx.free() ? inp(r.key, "m", z.m, H.m, { txt: 1, max: 500, n: i + 1, ph: z.k === "point" ? FOR : H.m }) : ""}<button type="button" class="cg-del" data-less="${i + 1}" data-row="${esc(r.key)}" aria-label="${esc(T("Убрать расход", "Прибрати видаток", "Remove"))}">×</button></div>`).join("") + (L.length ? `<div class="cg-x"><button type="button" class="cg-add" data-more="${esc(r.key)}">${esc(T("+ ещё расход", "+ ще видаток", "+ one more"))}</button></div>` : ""); };
  // что уже внесено: видно, когда к строке дописывают ещё
  const opTxt = (o) => [F(Number(o.amount)), o.direction === "in" ? "" : o.point ? PK[1][1] : o.kind === "salary" ? PK[0][1] : "", o.direction === "in" || (o.kind === "supplier" && o.point) ? "" : o.counterparty, billTxt(o), o.comment].filter(Boolean).join(" ");
  const billTxt = (o) => { const s = BL && o.bills ? BL.line(o.bills) : ""; return s ? T("накл.", "накл.", "inv.") + " " + s : ""; };
  // блок накладных под строкой покупателя: поиск по номеру, галочки и что получилось
  function billHtml(r, c) {
    if (!buyer(r, c) || (!c.b && !val(c.i))) return ""; const X1 = bills(r, c);
    return `<div class="cb" data-bill="${esc(r.key)}"><span class="cb-t">${esc(BL.LBL)}</span><input data-r="${esc(r.key)}" data-k="bq" inputmode="numeric" autocomplete="off" maxlength="12" value="${esc(c.b.q)}" placeholder="${esc(BL.PH)}" aria-label="${esc(r.name + ", " + BL.PH)}"><div class="cb-l">${BL.body(X1, c.b, val(c.i))}</div></div>`;
  }
  // галочки перерисовать, не трогая поле поиска и курсор на галочке
  function billDraw(r) { const tr = trOf(r.key), c = st().c[r.key], x = tr && $(".cb-l", tr); if (!x || !c) return tr && c ? side(r) : undefined; const f = document.activeElement, k = f && f.dataset && x.contains(f) ? f.dataset.bd : ""; x.innerHTML = BL.body(bills(r, c), c.b, val(c.i)); if (k) { const g = $$("[data-bd]", x).find((e) => e.dataset.bd === k); if (g) g.focus(); } mark(r); }
  // отметили или сняли. Сумму человек ещё не вписал — она берётся из накладных
  function billFlip(r, k, on) {
    const c = cell(r.key), X1 = bills(r, c) || BL.get(billQ(r, c)); if (!X1) return; BL.flip(c.b, k, on); c.err = ""; c.chk = 0; const e = field(r.key, "i");
    if (!has(c.i) || c.ai) { const n = BL.plan(X1, c.b, 0).need; c.i = n > 0 ? dec(n) : ""; c.ai = 1; if (e) e.value = c.i; }
    const f = document.activeElement, w = f && f.dataset && f.dataset.k === "bq" ? here() : null, bd = f && f.dataset ? f.dataset.bd : ""; side(r); if (w) back(w); else if (bd) { const g = $$("[data-bd]", trOf(r.key)).find((x) => x.dataset.bd === bd); if (g) g.focus(); } sum();
  }
  const was = (r) => [[IN, r.P.ins], [T("расход", "видаток", "out"), r.P.os]].filter(([, L]) => L.length).map(([t, L]) => t.toLowerCase() + " " + L.map(opTxt).join(", ")).join("; ");
  // у слов «Уже внесено» — свои кнопки: крестик рядом убирает только пустую строку ввода
  const DO = { fix: T("Исправить", "Виправити", "Correct"), rm: T("Убрать", "Прибрати", "Remove"), rmR: T("Убрать строку", "Прибрати рядок", "Remove the row") };
  const fbtn = (r, k, id, txt) => `<button type="button" class="cg-add" data-${k}="${esc(r.key)}"${id ? ` data-id="${id}"` : ""}>${esc(txt)}</button>`;
  const dot = (s) => s.replace(/\.$/, "") + ".";
  const wasHtml = (r) => { const L = canFix(r), all = [...r.P.ins, ...r.P.os]; if (!L.length || !ctx.can()) return esc(dot(was(r))); if (r.point || all.length === 1) return `${esc(dot(was(r)))} ${fbtn(r, "fix", "", DO.fix)} ${fbtn(r, "rm", "", r.point && all.length > 1 ? DO.rmR : DO.rm)}`;
    return all.map((o) => esc((o.direction === "in" ? IN.toLowerCase() : T("расход", "видаток", "out")) + " " + opTxt(o)) + (L.includes(o) ? ` ${fbtn(r, "fix", o.wait, DO.fix)} ${fbtn(r, "rm", o.wait, DO.rm)}` : "")).join("; "); };
  // строка, которую исправляют: что было, перенести, убрать, не исправлять
  const reTxt = (L) => L.map((o) => o.no + " " + (o.dir === "in" ? IN.toLowerCase() : T("расход", "видаток", "out")) + " " + F(o.a)).join(", ");
  function reHtml(r, c) {
    if (!c.re) return ""; const K = r.point ? [...known().values()].filter((x) => x.point && x.key !== r.key).sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true })) : [];
    return `<div class="cg-x cg-re"><span class="cg-m"><b>${esc(T("Исправляете", "Виправляєте", "Correcting"))}</b> ${esc(reTxt(c.re.ops))}. ${esc(T("Поправьте и нажмите «Провести». Прежние останутся в журнале зачёркнутыми.", "Виправте і натисніть «Провести». Попередні лишаться в журналі закресленими.", "Correct and press «Post». The old ones stay crossed out."))}${c.re.sign ? " " + esc(T("Подпись придётся поставить заново.", "Підпис доведеться поставити заново.", "It must be signed again.")) : ""}</span><label class="cg-rd">${esc(T("Дата", "Дата", "Date"))} <input type="date" data-rd="${esc(r.key)}" value="${day}" min="${MIN}" max="${isoToday()}"></label>${K.length ? `<select data-mv="${esc(r.key)}" data-native aria-label="${esc(T("Перенести на другую точку", "Перенести на іншу точку", "Move to another shop"))}"><option value="">${esc(T("Перенести на точку…", "Перенести на точку…", "Move to a shop…"))}</option>${K.map((x) => `<option value="${esc(x.key)}">${esc(x.name)}</option>`).join("")}</select>` : ""}${fbtn(r, "rm", "", c.re.ids.length > 1 ? DO.rmR : DO.rm)}${fbtn(r, "un", "", T("Не исправлять", "Не виправляти", "Leave as is"))}</div>`;
  }
  function already(r, c) {
    const P = r.P || none(); if (!P.n || r.ro) return ""; const lone = !r.done && orph(r) > 0; const two = r.point && P.ins.some(from1c) && P.ins.some((o) => o.src === "wait");
    const a = lone || pickR === r.key || (P.ins.length && !fixI(r, c)) || (P.os.length && (r.point ? (c.e || []).length : !fixO(r, c))) ? `<span>${esc(T("Уже внесено", "Уже внесено", "Already entered"))}: ${wasHtml(r)}${lone ? " " + esc(T("Приход к этому расходу удалён. Впишите, сколько получили, или уберите расход.", "Надходження до цього видатку видалено. Впишіть, скільки отримали, або приберіть видаток.", "Its receipt was deleted. Enter the sum received or remove the expense.")) : ""}</span>` : "";
    return a + (two ? " " + T("Приход есть и в один-эс, и на сайте, пары друг другу они не нашли: проверьте, не одни ли это деньги.", "Надходження є і в один-ес, і на сайті, пари одне одному вони не знайшли: перевірте, чи це не ті самі гроші.", "One receipt is in 1C and another on the site: check that this is not the same money.") : "");
  }
  // приход этой точки уже есть, а расход дописывают: сказать до «Провести»
  function late(r) {
    const c = st().c[r.key], L = c && !c.cov && sumO(c) > 0 ? had(r) : []; if (!L.length) return ""; const all = F(L.reduce((a, o) => a + Number(o.amount), 0)), w = L.filter((o) => o.src === "wait").map((o) => o.no).join(", ");
    if (L.some(from1c)) return val(c.i) ? "" : T("Приход этой точки уже есть в один-эс: {s}. Проведём только расход.", "Надходження цієї точки вже є в один-ес: {s}. Проведемо лише видаток.", "This shop's receipt is already in 1C: {s}. Only the expense will be posted.").replace("{s}", all);
    if (!w) return T("Приход этой точки уже проведён: {s}. На сумму расхода добавится ещё один приход.", "Надходження цієї точки вже проведене: {s}. На суму видатку додасться ще одне надходження.", "Already posted: {s}. One more receipt will be added.").replace("{s}", all);
    return T("Приход {n} на {s} уже внесён, а в один-эс приход будет один, на всю сумму. Лучше нажмите «Исправить» и впишите расход там: приход пересчитается. Если провести так, будет второй приход на сумму расхода.", "Надходження {n} на {s} вже внесене, а в один-ес надходження буде одне, на всю суму. Краще натисніть «Виправити» і впишіть видаток там: надходження перерахується. Якщо провести так, буде друге надходження на суму видатку.", "Receipt {n} for {s} is already entered, while 1C will have one receipt for the full sum. Better press «Correct» and enter the expense there.").split("{n}").join(w).replace("{s}", all);
  }
  function extra(r) {
    const c = st().c[r.key]; if (!c) return ""; let h = ""; const I = String(c.i).trim(), O = String(c.o).trim(), man = r.g === 3;
    if (I && !man) { if (!(r.i || {}).kind || c.ask_i) h += pick(r.key, "ik", kindIn(r, c), ctx.kinds("in"), T("Вид прихода", "Вид надходження", "Kind")); bills(r, c); if (!(buyer(r, c) && c.b && c.b.on.length)) h += ctHtml(r, c, "i"); }
    if (!r.point && O && !man) { if (!(r.o || {}).kind || c.ask_o) h += pick(r.key, "ok", kindOut(r, c), ctx.kinds("out"), T("Вид расхода", "Вид видатку", "Kind")); h += ctHtml(r, c, "o"); }
    return h;
  }
  const bad = (r) => { const c = st().c[r.key]; if (!c) return ""; if (c.err) return c.err;
    if (!c.chk) return ""; if (Number.isNaN(num(c.i)) || outs(c).some((z) => Number.isNaN(num(z.o)))) return T("Здесь не сумма. Пишите цифрами, например 1250,50.", "Тут не сума. Пишіть цифрами, наприклад 1250,50.", "Not a sum.");
    if (r.point && (c.e || []).some((z) => typedE(z) && !val(z.o))) return T("Впишите сумму расхода.", "Впишіть суму видатку.", "Enter the sum.");
    if (used(c) && deptOf(r, c).bad) return ERR.bad_dept;
    if (c.re && !val(c.i) && !(sumO(c) > 0)) return T("Суммы нет. Впишите сумму или нажмите «Убрать».", "Суми немає. Впишіть суму або натисніть «Прибрати».", "No sum. Enter it or remove the row.");
    if (c.re && c.b && c.b.on.length && buyer(r, c)) { const z = bills(r, c); if (!z || z.bad) return T("Накладные ещё не загрузились. Нажмите «Провести» ещё раз.", "Накладні ще не завантажилися. Натисніть «Провести» ще раз.", "Invoices are still loading. Press «Post» again."); }
    if (marked(c) && !val(c.i)) return T("Впишите, сколько получили по накладным.", "Впишіть, скільки отримали за накладними.", "Enter the sum received.");
    if (c.b && c.b.on.length && buyer(r, c)) { const s = BL.shortTxt(BL.get(billQ(r, c)), c.b, val(c.i)); if (s) return s; }
    if (val(c.i) && !kindIn(r, c)) return T("Выберите вид прихода.", "Виберіть вид надходження.", "Choose the kind.");
    if (r.point) return outs(c).filter((z) => val(z.o)).map((z) => badOut(r, c, z)).find(Boolean) || ""; if (!val(c.o)) return "";
    return kindOut(r, c) ? "" : T("Выберите вид расхода.", "Виберіть вид видатку.", "Choose the kind."); };
  const badOut = (r, row, c) => { return !c.k ? T("Выберите, на что расход.", "Виберіть, на що видаток.", "What was it for?") : c.k !== "point" && !c.cp ? (c.k === "salary" ? T("Выберите, кому зарплата.", "Виберіть, кому зарплата.", "Choose who.") : T("Выберите поставщика из списка.", "Виберіть постачальника зі списку.", "Choose the supplier.")) : c.k === "point" && !deptOf(r, row).id ? ERR.bad_point : ""; };
  // приход и расход строки: уже внесённое и то, что вписано сейчас
  const gTxt = (r, c) => { const g = r2((r.P || none()).i + gross(r, c)); return g ? F(g) : ""; }, oTxt = (r, c) => { const g = r2((r.P || none()).o + sumO(c)); return g ? F(g) : ""; };
  const short = (n) => F(n).replace(/[.,]00$/, ""), whyT = (r) => (exp(r).why === "ship" ? T("Взять {s}: отгрузка этого дня", "Взяти {s}: відвантаження цього дня", "Take {s}: shipped this day") : T("Взять {s}: столько обычно в этот день", "Взяти {s}: стільки зазвичай цього дня", "Take {s}: usual for this day")).replace("{s}", F(hint(r)));
  const cls = (r, c, e) => "cg-r" + (e ? " cg-bad" : used(c) ? " cg-on" : "") + (r.done ? " cg-done" : "");
  const cellI = (r, c) => (fixI(r, c) ? `<td class="s v" data-side="in">${r.P.ins.length ? F(rec(r, c)) : ""}</td>` : `<td class="s ex">${inp(r.key, "i", c.i, r.name + ", " + T("получили", "отримали", "received"), { ph: hint(r) ? (exp(r).why === "ship" ? T("ждём", "чекаємо", "due") : T("обычно", "зазвичай", "usual")) + " " + short(hint(r)) : "" })}${hint(r) && !ahead() ? `<button type="button" class="cg-take" tabindex="-1" data-take="${esc(r.key)}" title="${esc(whyT(r))}" aria-label="${esc(r.name + ": " + whyT(r))}">✓</button>` : ""}</td>`);
  const OUT = T("расход", "видаток", "out"), PLUS = T("Вписать расход", "Вписати видаток", "Add an expense");
  // у точки расход — кнопка: сумму, на что, кому и комментарий вписывают в строке под ней
  const cellO = (r, c) => (r.point ? `<td class="s cg-op">${ahead() ? "" : `<button type="button" class="cg-out" data-open="${esc(r.key)}" title="${esc(PLUS)}" aria-label="${esc(r.name + ", " + OUT + (oTxt(r, c) ? " " + oTxt(r, c) : "") + ". " + PLUS)}">${oTxt(r, c) || "<i>+</i>"}</button>`}</td>` : fixO(r, c) ? `<td class="s v" data-side="out">${oTxt(r, c)}</td>` : `<td class="s">${inp(r.key, "o", c.o, r.name + ", " + OUT)}</td>`);
  const rowHtml = (r) => { const c = st().c[r.key] || {}, e = bad(r); return `<tr class="${cls(r, c, e)}" data-row="${esc(r.key)}"><td class="n" title="${esc(r.name + (r.P && r.P.n ? ". " + T("Внесено", "Внесено", "Entered") + ": " + was(r) : ""))}">${esc(r.name)}${buyer(r, c) && !fixI(r, c) ? `<button type="button" class="cg-bl" tabindex="-1" data-bills="${esc(r.key)}" title="${esc(T("Выбрать накладные, которые он оплачивает", "Вибрати накладні, які він оплачує", "Choose the invoices being paid"))}">${esc(T("накладные", "накладні", "invoices"))}</button>` : !c.re && ctx.can() && canFix(r).length ? `<button type="button" class="cg-bl cg-fb" tabindex="-1" data-fix="${esc(r.key)}">${esc(DO.fix.toLowerCase())}</button>` : ""}</td>${cellI(r, c)}${cellO(r, c)}<td class="s g" data-l="${esc(IN)}">${gTxt(r, c)}</td>${more(r, c)}<td class="x">${xHtml(r, e)}</td></tr>`; };
  const small = () => innerWidth <= 640, H = { d: T("Подразделение", "Підрозділ", "Department"), j: T("Проект", "Проєкт", "Project"), m: T("Комментарий", "Коментар", "Comment") };
  // внесённая строка, к которой ничего не дописывают: подразделение и комментарий — просто текст
  const quiet = (r, c) => !!r.ro || (r.done && !keep(c) && !(c.e || []).length && !c.pin), said = (r) => [...new Set([...r.P.ins, ...r.P.os].flatMap((o) => [billTxt(o), String(o.comment || "").trim()]).filter(Boolean))].join("; ");
  // у ордеров из один-эс сюда же всё, что написано там (assets/cash-note.js)
  const NT = ctx.notes || null, fromC = (o) => !!(NT && o.op && NT.of(o)), saidH = (r) => { const L = [...r.P.ins, ...r.P.os]; return !NT || !L.some(fromC) ? esc(said(r)) : [...new Set(L.map((o) => { const b = esc(billTxt(o)), h = NT.html(o); return [b, h].filter(Boolean).join(" · "); }).filter(Boolean))].join("; "); }, saidT = (r) => { const L = [...r.P.ins, ...r.P.os]; return !NT || !L.some(fromC) ? said(r) : L.map((o) => [(o.direction === "in" ? "+" : "−") + F(Number(o.amount)), billTxt(o), NT.full(o)].filter(Boolean).join("\n")).join("\n\n"); };
  const more = (r, c) => (quiet(r, c) ? `<td class="d v">${esc(((r.P.ins[0] || r.P.os[0] || {}).dept) || r.dn || "")}</td><td class="j v"></td>${ctx.free() ? `<td class="m v" title="${esc(saidT(r))}"><span class="cg-c">${saidH(r)}</span></td>` : ""}`
    : `<td class="d">${inp(r.key, "d", deptOf(r, c).name, r.name + ", " + H.d, { txt: 1, ph: small() ? H.d : "" })}${ahead() ? "" : `<button type="button" class="cg-dd" tabindex="-1" data-dd="${esc(r.key)}" aria-label="${esc(r.name + ", " + H.d + ": " + T("список", "список", "list"))}"></button>`}</td><td class="j"><select data-r="${esc(r.key)}" data-k="j" data-native${ahead() ? " disabled" : ""} aria-label="${esc(r.name + ", " + H.j)}"><option value="">${small() ? esc(H.j) : ""}</option>${(D.projects || []).map((x) => `<option value="${esc(x.id)}"${x.id === c.j ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></td>${ctx.free() ? `<td class="m">${inp(r.key, "m", c.m, r.name + ", " + H.m, { txt: 1, max: 500, ph: small() ? H.m : "" })}</td>` : ""}`);
  const xHtml = (r, e) => { const c = st().c[r.key] || {}, h = extra(r), w = late(r), a = already(r, c); return reHtml(r, c) + (h ? `<div class="cg-x">${h}</div>` : "") + (a ? `<div class="cg-x cg-m">${a}</div>` : "") + billHtml(r, c) + lines(r) + (w ? `<div class="cg-x cg-late">${esc(w)}</div>` : "") + (e ? `<div class="cg-x"><b class="cg-err">${esc(e)}</b></div>` : ""); };
  const newRow = (n) => `<tr class="cg-r cg-new"><td class="n">${inp("+" + n, "n", "", T("Ещё кто", "Ще хто", "Who else"), { txt: 1, ph: T("Ещё кто", "Ще хто", "Who else") })}</td><td class="s"></td><td class="s"></td><td class="s g"></td><td class="d"></td><td class="j"></td>${ctx.free() ? `<td class="m"></td>` : ""}<td class="x"></td></tr>`;
  const html = () => ctx.can() ? `<section class="card cg fade-in" id="cgBox"><div class="cg-top"><h2 class="cg-h">${esc(T("Черновики дня: приход и расход", "Чернетки дня: надходження і видаток", "Drafts of the day: in and out"))}</h2><select id="cgDesk" data-native aria-label="${esc(T("Касса", "Каса", "Desk"))}"></select><input type="date" id="cgDay" value="${day}" max="${addDays(isoToday(), 7)}" aria-label="${esc(T("Дата", "Дата", "Date"))}"><select id="cgSort" data-native hidden aria-label="${esc(T("Порядок строк", "Порядок рядків", "Row order"))}">${[["route", T("По маршрутам", "За маршрутами", "By route")], ["name", T("По алфавиту", "За абеткою", "By name")]].map(([k, n]) => `<option value="${k}"${k === order ? " selected" : ""}>${esc(n)}</option>`).join("")}</select><div class="c-bal" id="cgBal"></div></div><div class="cg-old" id="cgOld" hidden></div>
      <div class="cg-scr"><table class="cg-t${ctx.free() ? "" : " cg-nom"}"><thead><tr><th class="n">${esc(T("Кто", "Хто", "Who"))}</th><th class="s">${esc(T("Получили", "Отримали", "Received"))}</th><th class="s">${esc(T("Расход", "Видаток", "Out"))}</th><th class="s g">${esc(IN)}</th><th class="d">${esc(H.d)}</th><th class="j">${esc(H.j)}</th>${ctx.free() ? `<th class="m">${esc(H.m)}</th>` : ""}</tr></thead><tbody id="cgBody"><tr><td class="all"><div class="sk sk-line"></div></td></tr></tbody></table></div>
      <div class="cg-bot"><div class="cg-l"><div id="cgExp"></div><span id="cgSum" role="status" aria-live="polite"></span></div><button type="button" class="btn btn-primary" id="cgPost" disabled>${esc(T("Провести", "Провести", "Post"))}</button></div></section>` : "";
  const field = (key, k, n) => $$("#cgBody [data-k]").find((e) => e.dataset.r === key && e.dataset.k === k && (e.dataset.n || "") === String(n || ""));
  const trOf = (key) => $$("#cgBody tr[data-row]").find((e) => e.dataset.row === key);
  // куда встать в столбце «Расход»: у точки это кнопка, у остальных ячейка
  const outAt = (key) => field(key, "o") || $$("#cgBody [data-open]").find((e) => e.dataset.open === key);
  // где стоит человек: журнал обновился сам — курсор и недонабранное остаются
  const here = () => { const f = document.activeElement; if (!f || !f.dataset || !f.closest("#cgBody")) return null; return f.dataset.open ? { open: f.dataset.open } : f.dataset.r ? { f: [f.dataset.r, f.dataset.k, f.dataset.n], v: f.value, a: f.selectionStart, b: f.selectionEnd, sug: !!sug } : null; };
  function back(w) {
    if (!w) return; const e = w.open ? outAt(w.open) : field(...w.f); if (!e) return; e.focus({ preventScroll: true }); if (w.open || e.tagName !== "INPUT") return;
    if (w.f[0][0] === "+") e.value = w.v; try { e.setSelectionRange(w.a, w.b); } catch (_) { /* поле без выделения */ } if (w.sug && has(e.value)) onInput({ target: e });
  }
  function draw(focus) { const b = $("#cgBody"); if (!b || !D) return; const w = focus ? null : here(), k = focus ? focus[0] : w && w.f ? w.f[0] : ""; hide(); Object.entries(st().c).forEach(([q, c]) => { if (c.e && q !== k) c.e = c.e.filter(typedE); }); build(); b.innerHTML = (empty && !R.length ? `<tr><td class="all cg-none">${esc(empty)}</td></tr>` : "") + bodyRows() + (ahead() ? "" : newRow(1) + newRow(2)); redates(b); sum(); if (focus) to(field(focus[0], focus[1], focus[2]) || (focus[1] === "o" ? outAt(focus[0]) : null)); else back(w); ctx.fit(); }
  // перерисовать строки, не выбивая человека из ячейки
  function redraw() { const f = document.activeElement, w = f && f.dataset && f.closest("#cgBody") ? [f.dataset.r, f.dataset.k, f.value, f.selectionStart, f.selectionEnd, f.dataset.n] : null; if (sug) { again = true; return; } $$("#cgBody tr[data-row]").forEach((tr) => { const r = rowOf(tr.dataset.row), c = r && st().c[r.key]; if (r && (used(c) || (c && (c.e || []).length))) side(r, w && w[0] === r.key && (w[5] || !["i", "o"].includes(w[1])) ? w : null); }); }
  // суммы строки: приход, расход точки, цвет
  function mark(r) { const tr = trOf(r.key); if (!tr) return; const c = st().c[r.key], b = $(".cg-out", tr); tr.className = cls(r, c, bad(r)); $("td.g", tr).textContent = gTxt(r, c); if (b) { const v = oTxt(r, c); if (v) b.textContent = v; else b.innerHTML = "<i>+</i>"; } }
  // поле под рукой не трогаем: меняется только правая часть строки
  function side(r, w) {
    const tr = trOf(r.key); if (!tr) return; const c = st().c[r.key]; mark(r); $("td.x", tr).innerHTML = xHtml(r, bad(r)); redates(tr); const df = field(r.key, "d"); if (df && c.d === undefined && document.activeElement !== df) df.value = dept0(r, c).name;
    if (w) { const g = field(w[0], w[1], w[5]); if (g) { g.focus(); if (g.tagName === "INPUT") { g.value = w[2]; try { g.setSelectionRange(w[3], w[4]); } catch (_) { /* поле без выделения */ } } } }
  }
  // человек печатает в строке расхода: поля стоят, меняются только суммы и слова под ними
  function typed(r) { mark(r); const x = $("td.x", trOf(r.key)), t = late(r), e = $(".cg-err", x); let d = $(".cg-late", x); if (e) e.parentNode.remove(); if (!t) { if (d) d.remove(); return; } if (!d) { d = document.createElement("div"); d.className = "cg-x cg-late"; x.append(d); } d.textContent = t; }
  // строку целиком заново: внесённая строка становится полем для ввода и обратно
  function whole(r) { const tr = trOf(r.key); if (!tr) return; const w = tr.contains(document.activeElement) ? here() : null; tr.outerHTML = rowHtml(r); redates(trOf(r.key)); back(w); }
  const to = (e) => { if (!e) return; e.focus(); if (e.select) e.select(); e.scrollIntoView({ block: "nearest" }); };
  /* ---------- строка расхода точки ---------- */
  // открыть сразу, ещё без суммы (Оля, 28.12.2026: «чтобы сразу оно вызывало, не вводя в ячейку ничего»)
  function openE(r, more, ch) {
    if (!r || !r.point || busy || ahead()) return; const c = cell(r.key), q = quiet(r, c); c.e = c.e || []; let i = more ? c.e.findIndex((z) => !typedE(z)) : 0;
    if (i < 0 || !c.e.length) { const z = newE(); if (!c.e.length && !(r.P && r.P.os.length)) guess(r, z); c.e.push(z); i = c.e.length - 1; }
    if (q) whole(r); else side(r); const e = field(r.key, "o", i + 1); to(e); if (e && ch) { e.value = ch; onInput({ target: e }); }
    const tr = trOf(r.key); if (tr) tr.scrollIntoView({ block: "nearest" });
  }
  // ушли, ничего не вписав, — пустая строка закрывается. Пока палец или мышь нажаты, ждём: иначе таблица уедет из-под нажатия
  let held = false; const gone = new Set();
  document.addEventListener("pointerdown", () => { held = true; }, true); ["pointerup", "pointercancel"].forEach((k) => document.addEventListener(k, () => { setTimeout(() => { held = false; [...gone].forEach(prune); }, 80); }, true));
  function prune(key) {
    if (held) { gone.add(key); return; } gone.delete(key); const c = st().c[key], r = rowOf(key), tr = r && trOf(key); if (!c || !tr || busy) return; if ($("td.x", tr).contains(document.activeElement)) return;
    if (c.b && !c.b.on.length && !has(c.i) && !tr.contains(document.activeElement)) { c.b = null; side(r); } if (!c.e) return;
    const L = c.e.filter(typedE); if (L.length === c.e.length) return; c.e = L; if (quiet(r, c)) whole(r); else side(r); sum();
  }
  function sum() {
    const b = $("#cgPost"), m = $("#cgSum"); if (!b) return; let i = 0, o = 0, g = 0, any = false; R.forEach((r) => { const c = st().c[r.key]; if (!used(c)) return; any = true; i += val(c.i); o += sumO(c); g += gross(r, c); });
    const x = $("#cgExp"), it = (t, n, k) => `${esc(t)} <b class="num">${F(Number(n))}</b> (${Number(k)})`;
    if (x) x.innerHTML = X && Number(X.n) ? [it(T("Ожидается на день", "Очікується на день", "Expected"), X.total, X.n), ahead() ? "" : it(T("уже пришло", "вже прийшло", "came"), X.came, X.came_n), ahead() ? "" : it(T("осталось", "залишилось", "left"), X.left, X.left_n)].filter(Boolean).join(", ") + (ctx.why && Number(X.left_n) ? " " + ctx.why.btn("", 'data-why') : "") : "";
    b.hidden = ahead(); if (ahead()) { strip(); m.className = ""; m.textContent = T("Это ожидаемое, только посмотреть. Вносить можно в сам день.", "Це очікуване, лише подивитися. Вносити можна в самий день.", "Expected only. Enter orders on the day itself."); return; }
    strip(); b.textContent = T("Провести", "Провести", "Post") + (old() ? " " + T("за", "за", "for") + " " + dm(day) : ""); b.disabled = busy || !any; const q = ask && !ask.top ? askHtml() : ""; m.className = q ? "w" : note ? note.c : "";
    m.innerHTML = q ? q : note ? esc(note.x) + (note.go ? ` <button type="button" class="btn btn-sm" data-go>${esc(T("Показать в журнале", "Показати в журналі", "Show in the journal"))}</button>` : "") : `${esc(T("Получили", "Отримали", "Received"))} <b class="num">${F(i)}</b>, ${esc(T("расход", "видаток", "out"))} <b class="num">${F(o)}</b>, ${esc(T("приход", "надходження", "in"))} <b class="num">${F(g)}</b>. ${esc(T("В кассу", "У касу", "To the desk"))} <b class="num">${(r2(g - o) > 0 ? "+" : "") + F(r2(g - o))}</b>`;
  }
  const bal = () => { const b = $("#cgBal"); if (b) b.innerHTML = desk ? ctx.bal(desk) : ""; };  // остаток выбранной кассы: считает и рисует журнал (app.js, balHtml)
  const tell = (x, c, go) => { note = x ? { x, c: c || "ok", go } : null; sum(); };
  const askHtml = () => `${esc(ask.q)} <button type="button" class="btn btn-sm" data-ask="y">${esc(ask.y || T("Да", "Так", "Yes"))}</button> <button type="button" class="btn btn-sm" data-ask="n">${esc(ask.n || T("Нет", "Ні", "No"))}</button>`;
  const answer = (e) => { const x = e.target.closest("[data-ask]"); if (!x || !ask) return; const f = ask.f; ask = null; if (x.dataset.ask === "y") f(); else sum(); };
  // не сегодня: полоса с числом, и где ещё осталось набранное, но не проведённое
  const left = () => [...memo].filter(([k, s]) => k.startsWith(desk + "|") && k !== desk + "|" + day && Object.values(s.c).some(used)).map(([k, s]) => [k.slice(desk.length + 1), Object.values(s.c).filter(used).length]).sort();
  function strip() {
    const e = $("#cgOld"); if (!e) return; const Q = ask && ask.top, L = Q ? [] : left(), now = isoToday(), h = (old() ? `<b>${esc(T("Вносите прошлым числом", "Вносите минулим числом", "Entering for a past day"))}: ${dmy(day)}, ${esc(wday(day))}</b><button type="button" class="cg-add" data-day="${now}">${esc(T("Вернуться на сегодня", "Повернутися на сьогодні", "Back to today"))}</button>` : "")
      + (L.length ? `<span>${esc(T("Набрано, но не проведено", "Набрано, але не проведено", "Typed but not posted"))}:</span>${L.map(([d, n]) => `<button type="button" class="cg-add" data-day="${d}">${esc(T("за", "за", "for") + " " + dm(d) + " (" + n + ")")}</button>`).join("")}` : "") + (Q ? `<span class="cg-ask">${askHtml()}</span>` : "");
    e.hidden = !h; e.classList.toggle("on", old() || !!Q); if (e.dataset.h !== h) { e.dataset.h = h; e.innerHTML = h; }
  }

  /* ---------- загрузка ---------- */
  async function load(focus, soft) {
    const my = ++seq; if (!desk) { const b = $("#cgBox"); if (b) b.remove(); return; } let r = null, x = null, m = null;
    try { [r, x, m] = await Promise.all([Api.rpc("cash_day", { p: { action: "load", desk, day } }), Api.rpc("cash_expect", { p: { desk, day } }).catch(() => null), soft ? null : Api.rpc("cash_routes", { p: { desk } }).catch(() => null)]); } catch (e) { if (my === seq && !soft && $("#cgBody")) { $("#cgBody").innerHTML = `<tr><td class="all">${esc(errT(e))}</td></tr>`; } return; }
    if (my !== seq || !$("#cgBody")) return; if (BL) BL.forget(); r.spent = r.spent || []; D = r; X = x && Array.isArray(x.rows) ? x : null; XM = new Map((X ? X.rows : []).map((z) => [z.key, z])); if (!soft) RT = new Map(((m && m.rows) || []).map((z) => [z.key, z.route])); $("#cgSort").hidden = !RT.size; draw(focus); noted(my);
  }
  // пояснения из один-эс догоняют уже показанную таблицу: меняются только готовые строки, набранное и курсор на месте
  const opIds = () => D.ops.filter((o) => live(o) && Number(o.op) && o.src !== "wait").map((o) => o.op);
  async function noted(my) {
    if (!NT || !ctx.free()) return; const L = opIds(); if (!L.length || !(await NT.load(L)) || my !== seq || !$("#cgBody")) return;
    R.forEach((r) => { const tr = trOf(r.key), td = tr && $("td.m.v", tr); if (td) { td.innerHTML = `<span class="cg-c">${saidH(r)}</span>`; td.title = saidT(r); } });
  }
  async function mount() {
    const box = $("#cgBox"); if (!box) return; note = ask = null; D = null; const L = ctx.desks().filter((d) => d.active), one = ctx.oneDesk(); let s = ""; try { s = localStorage.getItem("adonai.cg.desk") || ""; } catch (_) { s = ""; }
    if (!L.some((d) => d.id === desk) || one) desk = (L.find((d) => d.id === (one || s)) || L.find((d) => d.is_main) || L[0] || {}).id || "";
    if (day > isoToday() || (!dirty() && !picked)) { day = isoToday(); picked = false; } $("#cgDay").value = day; $("#cgDay").max = addDays(isoToday(), 7);
    $("#cgDesk").innerHTML = L.map((d) => `<option value="${esc(d.id)}"${d.id === desk ? " selected" : ""}>${esc(d.name)}</option>`).join("");
    $("#cgDesk").disabled = !!one;
    bal(); wire(box); await load();
  }

  /* ---------- другой день ---------- */
  // перейти на день. Набранное лежит у своего дня; mine — забрать эти строки с собой без вопроса (дата в исправляемой строке), иначе сайт спросит
  async function goDay(d, mine) {
    if (busy) { $("#cgDay").value = day; return; } const from = day; if (d === from) { $("#cgDay").value = day; return; }
    const S = st(), keys = mine || Object.keys(S.c).filter((k) => used(S.c[k])), was = new Map(R.map((r) => [r.key, r])), at = desk;
    day = d; picked = d < isoToday(); $("#cgDay").value = d; hide(); note = ask = null; sum(); await load(); if (desk !== at || day !== d || !D || !keys.length || ahead() || from > isoToday()) return;
    if (mine) return carry(from, keys, was);
    ask = { top: 1, q: T("За {a} набрано, но не проведено (строк: {n}). Внести это за {b}?", "За {a} набрано, але не проведено (рядків: {n}). Внести це за {b}?", "Typed for {a} but not posted ({n}). Enter it for {b}?").replace("{a}", dm(from)).replace("{n}", keys.length).replace("{b}", dmy(d)),
      y: T("Внести за {b}", "Внести за {b}", "Enter for {b}").replace("{b}", dm(d)), n: T("Оставить за {a}", "Лишити за {a}", "Keep for {a}").replace("{a}", dm(from)), f: () => carry(from, keys, was) }; sum();
  }
  // набранные строки переезжают на открытый день. Исправляемая везёт с собой прежние ордера: они зачеркнутся, когда проведут новые
  function carry(from, keys, was) {
    const F0 = memo.get(desk + "|" + from), S = st(), K = known(); let n = 0, first = "", stay = 0; if (!F0) return;
    keys.forEach((k) => {
      const c = F0.c[k], r = was.get(k) || F0.x.find((x) => x.key === k); if (!c) return; if (!r || c.cov || used(S.c[k])) { stay++; return; }
      delete F0.c[k]; if (c.re) { c.re.undo = []; c.re.sig = ""; } c.err = ""; c.chk = 0; delete c.pin; S.c[k] = c;
      if (!K.has(k) && !S.x.some((x) => x.key === k)) { const { P, done, ...x } = r; S.x = [...S.x, { ...x, ro: 0, n: x.n || Date.now() }]; } n++; first = first || k;
    });
    F0.x = F0.x.filter((x) => keep(F0.c[x.key])); draw(); const tr = first && trOf(first); if (tr) tr.scrollIntoView({ block: "nearest" });
    tell((n ? T("Перенесено на {d}, строк: {n}. Проверьте и нажмите «Провести».", "Перенесено на {d}, рядків: {n}. Перевірте і натисніть «Провести».", "Moved to {d}: {n}. Check and press «Post».").replace("{d}", dmy(day)).replace("{n}", n) : "") + (stay ? " " + T("Не перенесено: {n}, в этот день у них уже что-то набрано.", "Не перенесено: {n}, цього дня в них уже щось набрано.", "Not moved: {n}.").replace("{n}", stay) : ""), stay ? "w" : "ok");
  }
  // даты таблицы: вид и календарь — assets/date-field.js. Дата с ошибкой: «Провести» этим же нажатием не сработает
  const DF = window.adonaiDate, dateField = (e, ok) => { if (!e || e.adText && !e.adOff) return; DF.field(e, { min: MIN, bad: () => { badAt = Date.now(); } }); e.addEventListener("change", () => ok(e.value)); };
  const redates = (x) => $$("[data-rd]", x).forEach((e) => dateField(e, (d) => { if (d && d !== day) goDay(d, [e.dataset.rd]); }));

  /* ---------- только посмотреть: касса на главной (assets/cash-home.js) ---------- */
  // те же строки и те же суммы, что в этой таблице (build, rec), собранные по маршрутам; полей и кнопок записи нет
  async function look(d, when) {
    const my = ++seq; const [r, x, m] = await Promise.all([Api.rpc("cash_day", { p: { action: "load", desk: d, day: when } }), Api.rpc("cash_expect", { p: { desk: d, day: when } }).catch(() => null), Api.rpc("cash_routes", { p: { desk: d } }).catch(() => null)]);
    if (my !== seq) return null; desk = d; day = when; order = "route"; r.spent = r.spent || []; D = r; X = x && Array.isArray(x.rows) ? x : null; XM = new Map((X ? X.rows : []).map((z) => [z.key, z])); RT = new Map(((m && m.rows) || []).map((z) => [z.key, z.route])); if (NT) { await NT.load(opIds()); if (my !== seq) return null; } build();
    const G = new Map(), txt = (z, o, many) => [many ? short(Number(o.amount)) : "", o.direction === "in" ? "" : o.point ? PK[1][1] : o.kind === "salary" ? PK[0][1] : "", o.direction === "in" || nm(o.counterparty) === nm(z.name) || nm(o.counterparty) === nm(z.dn) ? "" : o.counterparty, billTxt(o), !NT && ctx.free() ? o.comment : ""].filter(Boolean).join(" ");
    // к сумме и имени — всё, что написано в один-эс; у внесённого на сайте — его комментарий и вид операции
    const LATE = T("ждёт 1С", "чекає 1С", "waiting for 1C"), TAG = `<span class="ck-w">${esc(LATE)}</span> `;
    const one = (z, o, many) => { const w = o.src === "wait" ? LATE : "", solo = [...z.P.ins, ...z.P.os].every((x) => x.src === "wait"), wh = w && !solo ? TAG : "", t = txt(z, o, many), p = { bare: !ctx.free(), nokind: o.direction !== "in" && (o.point || o.kind === "salary"), kind: 1 }; if (p.nokind) p.kind = 0; return NT ? { h: wh + [esc(t), NT.html(o, p)].filter(Boolean).join(" · "), t: [w, (o.direction === "in" ? "+" : "−") + F(Number(o.amount)) + (o.counterparty ? " " + o.counterparty : ""), billTxt(o), NT.full(ctx.free() ? o : { ...o, comment: "" })].filter(Boolean).join("\n") } : { h: wh + esc(t), t: [w, t].filter(Boolean).join(" ") }; };
    // внесено на сайте, а из один-эс ещё не пришло: в строках и итогах дня есть, в остатке нет
    const late = (L) => L.reduce((a, o) => { if (o.src === "wait") { a.n++; const k = o.direction === "in" ? "i" : "o"; a[k] = r2(a[k] + Number(o.amount)); } return a; }, { n: 0, i: 0, o: 0 });
    R.forEach((z) => {
      const rest = z.g !== 0, name = rest ? REST : RT.size ? routeOf(z) || NOR : T("Точки", "Точки", "Shops"); if (!G.has(name)) G.set(name, { name, rest, n: 0, i: 0, o: 0, g: 0, late: 0, rows: [] });
      const q = G.get(name), i = rec(z), L = z.P.os; q.n += z.done ? 1 : 0; q.i = r2(q.i + i); q.o = r2(q.o + z.P.o); q.g = r2(q.g + z.P.i); q.late += late([...z.P.ins, ...L]).n;
      q.rows.push({ name: z.name, done: !!z.done || z.P.n > 0, i, o: z.P.o, g: z.P.i, hint: z.done || i ? 0 : hint(z), ...((A) => ({ html: (z.P.n && [...z.P.ins, ...L].every((o) => o.src === "wait") ? TAG : "") + [...new Set(A.map((x) => x.h).filter(Boolean))].join("; "), note: A.map((x) => x.t).filter(Boolean).join(NT ? "\n\n" : "; ") }))([...z.P.ins.map((o) => one(z, o, z.P.ins.length > 1 && NT)), ...L.map((o) => one(z, o, L.length > 1))]) });
    });
    const mv = D.ops.filter((o) => live(o) && INT.includes(o.kind)), side = (k) => r2(mv.filter((o) => o.direction === k).reduce((a, o) => a + Number(o.amount), 0));
    return { groups: [...G.values()], moves: { n: mv.length, i: side("in"), o: side("out"), late: late(mv).n }, late: late(D.ops.filter(live)), left: X && day === isoToday() ? { sum: Number(X.left) || 0, n: Number(X.left_n) || 0 } : null };
  }

  /* ---------- проведение ---------- */
  function collect() {
    const ops = [], base = { dt: day, desk, co: deskOf().company_id || "none" }; let wrong = 0;
    const add2 = (r, c, z) => ({ dept: deptOf(r, c).id, pj: c.j, cmt: ctx.free() ? String((z || c).m || "").trim() : "", ...(z && z.j ? { pj: z.j } : {}) });
    const push = (id, d, key, k, z) => ops.push({ id, key, k, z, data: { ...base, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== "" && v !== null && v !== undefined)) } });
    const itemOk = (k) => ["supplier", "other_out", "salary"].includes(k), ct = (r, c, s) => { const q = ctOf(r, c, s), h = q && cts.get(q.id); return c.re && !(h && h.on) ? c[s + "ct"] || "" : h && h.on && c[s + "ct"] && c[s + "ct"] !== h.def && h.contracts.some((x) => x.id === c[s + "ct"]) ? c[s + "ct"] : ""; };
    R.forEach((r) => {
      const c = st().c[r.key]; if (!used(c)) return; c.err = ""; c.chk = 1; if (bad(r)) { wrong++; return; }
      const w = r.i || r.o || {}, z = r.o || r.i || {};
      if (gross(r, c)) { const k = kindIn(r, c); const sp = buyer(r, c) && c.b ? BL.split(bills(r, c), c.b, val(c.i)) : null; push(c.ii, { in: gross(r, c), cp: w.cp, cpn: r.name, kind: k, ct: sp ? "" : ct(r, c, "i"), split: sp, ...add2(r, c) }, r.key, "i"); if (val(c.i) && !c.cov) ops[ops.length - 1].lone = orph(r); }
      if (r.point) outs(c).filter((z) => val(z.o)).forEach((z) => { const k = kindOut(r, z); push(z.oi, z.k === "point" ? { out: val(z.o), kind: k, pt: 1, ...add2(r, c, z), purp: String((ctx.free() ? z.m : z.c) || "").trim() } : { out: val(z.o), kind: k, cp: z.cp, cpn: z.p, ct: ct(r, z, "o"), ...add2(r, c, z) }, r.key, "o", z); });
      else if (val(c.o)) {
        const k = kindOut(r, c); push(c.oi, { out: val(c.o), cp: z.cp, cpn: r.name, kind: k, item: itemOk(k) && !CT_KINDS.includes(k) ? c.it || (r.o || {}).item : "", ct: ct(r, c, "o"), ...add2(r, c) }, r.key, "o");
      }
    });
    return { ops, wrong };
  }
  async function post(force) {
    if (busy || !D || ahead() || Date.now() - badAt < 700) return; ask = note = null; const S = st(), my = desk + "|" + day, C = collect();
    if (C.wrong) { draw(); const e = $("#cgBody tr.cg-bad"); if (e) e.scrollIntoView({ block: "center" }); return tell(T("Поправьте розовые строки.", "Виправте рожеві рядки.", "Fix the marked rows."), "e"); }
    // исправленные строки идут каждая своим действием: прежние зачёркиваются только вместе с записью новых. Ничего не поменяли — просто закрываем
    const RE = Object.keys(S.c).filter((k) => S.c[k].re), same = RE.filter((k) => S.c[k].re.sig === sig(S.c[k])), rows = C.ops.filter((x) => !RE.includes(x.key)); same.forEach((k) => undo(k));
    if (!C.ops.length) return; if (same.length && same.length === RE.length && !rows.length) { draw(); return tell(T("Ничего не поменяли: ордера остались как были.", "Нічого не змінили: ордери лишилися як були.", "Nothing changed.")); } busy = true; tell(T("Провожу…", "Проводжу…", "Posting…"), ""); let n = 0, wait = 0, pair = 0, fail = 0, stop = ""; const nos = [], got = (q, L) => ((q && q.rows) || []).forEach((x) => { const o = !x.err && L.find((z) => z.id === x.id); if (o) nos.push([x.wait || 0, o.data.in ? "in" : "out", o.data.in || o.data.out, o]); });
    for (let i = 0; i < rows.length && !stop; i += 50) {
      const part = rows.slice(i, i + 50); let res = null;
      try { res = await Api.rpc("cash_fast", { p: { action: "post", force: !!force, rows: part.map((x) => ({ id: x.id, data: x.data })) } }); } catch (e) { stop = /fetch|network|timeout/i.test(String(e && e.message)) ? T("Сервер не ответил. Нажмите «Провести» ещё раз: второго ордера не будет.", "Сервер не відповів. Натисніть «Провести» ще раз: другого ордера не буде.", "No answer. Press «Post» again: no duplicates will be made.") : errT(e); break; }
      if (res.low) { const l = res.low[0]; note = null; ask = { q: T("В кассе «{d}» не хватит {s}. Всё равно провести?", "У касі «{d}» не вистачить {s}. Усе одно провести?", "«{d}» is short of {s}. Post anyway?").replace("{d}", l.desk).replace("{s}", F(Number(l.short))), f: () => post(true) }; break; }
      got(res, part); (res.rows || []).forEach((x) => { const o = part.find((z) => z.id === x.id), c = o && S.c[o.key]; if (!c) return; if (x.err) { fail++; c.err = errT({ message: x.err }); } else { n++; c.sent = 1; const pt = (rowOf(o.key) || {}).point;
        if (o.k === "i") { if (pt) c.cov = r2((c.cov || 0) + o.data.in - val(c.i) - (o.lone || 0)); c.i = ""; c.ii = uid(); c.ict = ""; c.b = null; c.ai = 0; }
        else { const z = o.z || c; if (pt) c.cov = r2((c.cov || 0) - o.data.out); if (z === c) { c.o = ""; c.oi = uid(); c.c = ""; c.oct = ""; } else c.e = (c.e || []).filter((q) => q !== z); } } }); wait += res.wait || 0; pair += res.paired || 0;
    }
    if (!ask && !stop) for (const k of RE.filter((x) => !same.includes(x))) {
      const c = S.c[k], L = C.ops.filter((x) => x.key === k);
      try { const q = await Api.rpc("cash_redo", { p: { cancel: c.re.ids, rows: L.map((x) => ({ id: x.id, data: x.data })) } }); got(q, L); n += L.length; wait += q.wait || 0; pair += q.paired || 0; delete S.c[k]; } catch (e) { fail++; c.err = /fetch|network|timeout/i.test(String(e && e.message)) ? T("Сервер не ответил. Нажмите «Провести» ещё раз: второго ордера не будет.", "Сервер не відповів. Натисніть «Провести» ще раз: другого ордера не буде.", "No answer. Press «Post» again.") : errT(e) + " " + T("Прежние ордера остались как были.", "Попередні ордери лишилися як були.", "The old orders are intact."); }
    }
    Object.keys(S.c).forEach((k) => { const c = S.c[k]; if (!used(c) && !c.cov && (c.sent || !keep(c))) delete S.c[k]; }); S.x = S.x.filter((r) => keep(S.c[r.key]));
    busy = false; if (ask) return sum(); if (desk + "|" + day !== my || !$("#cgBody")) return;
    const past = old() && n, ids = nos.map((x) => x[0]).filter(Boolean); if (ctx.fresh) ctx.fresh(past ? ids : []);
    if (n) { await load(); ctx.refresh("grid"); } else draw(); const gd = day;
    if (past) return tell(T("Внесено за {d}", "Внесено за {d}", "Entered for {d}").replace("{d}", dmy(day)) + ": " + nos.slice(0, 3).map(([w, s, a]) => (w ? "А-" + w + " " : "") + (s === "in" ? IN.toLowerCase() : OUT) + " " + F(a)).join(", ") + (nos.length > 3 ? " " + T("и ещё {n}", "і ще {n}", "and {n} more").replace("{n}", nos.length - 3) : "") + ". "
      + (pair ? T("Уже есть в один-эс: {n}, второй раз не посчитано. ", "Уже є в один-ес: {n}, удруге не пораховано. ", "Already in 1C: {n}, not counted twice. ").replace("{n}", pair) : "") + (wait - pair > 0 ? T("Ждут такие же из один-эс", "Чекають на такі самі з один-ес", "Waiting for 1C") + ": " + (wait - pair) + ". " : "") + (fail ? T("Не прошло: {n}, причина в строке.", "Не пройшло: {n}, причина в рядку.", "Failed: {n}.").replace("{n}", fail) : "") + stop, fail || stop ? "e" : "ok", ctx.showDay && ids.length ? () => ctx.showDay(gd, ids[0]) : null);
    tell((n ? T("Проведено ордеров", "Проведено ордерів", "Orders posted") + ": " + n + ". " : "") + (wait - pair > 0 ? T("Ждут такие же из один-эс", "Чекають на такі самі з один-ес", "Waiting for 1C") + ": " + (wait - pair) + ". " : "") + (fail ? T("Не прошло: {n}, причина в строке.", "Не пройшло: {n}, причина в рядку.", "Failed: {n}.").replace("{n}", fail) : "") + stop, fail || stop ? "e" : "ok");
  }

  /* ---------- исправить, перенести, убрать проведённое ---------- */
  let pickR = "";  // строка, где ордеров несколько и надо показать, какой править
  // можно исправить здесь: внесено на сайте, ещё ждёт один-эс, и у таблицы есть для него поля
  const kOut = (o) => (o.point ? "point" : o.kind), okFix = (r, o) => o.src === "wait" && live(o) && !o.via && !(o.bills || []).some((x) => x.locked) && (!r.ro || !!o.key) && (!r.point || o.direction === "in" || PK.some(([k]) => k === kOut(o)));
  const canFix = (r) => (r && r.P && !ahead() ? [...r.P.ins, ...r.P.os].filter((o) => okFix(r, o)) : []);
  const sig = (c) => JSON.stringify([c.i, c.o, c.d, c.di, c.j, c.m, c.ik, c.ok, c.ict, c.oct, c.b && c.b.on, (c.e || []).filter(typedE).map((z) => [z.o, z.k, z.cp, z.p, z.m, z.c, z.oct, z.j])]);
  // вернуть строку, как было до «Исправить»
  function undo(key) { const S = st(), c = S.c[key]; if (!c || !c.re) return; delete S.c[key]; c.re.undo.forEach(([k, v]) => { if (v) S.c[k] = JSON.parse(v); else delete S.c[k]; }); S.x = S.x.filter((r) => !r.fx || S.c[r.key]); reHid(); }
  const whyNot = (r) => { const L = [...r.P.ins, ...r.P.os]; return L.some(from1c) ? T("Этот ордер уже пришёл из один-эс, исправить его можно только там.", "Цей ордер уже прийшов з один-ес, виправити його можна лише там.", "It came from 1C and can only be corrected there.") : L.some((o) => o.src === "wait") ? T("Этот ордер здесь не исправить: откройте его в журнале ниже, удалите и внесите заново.", "Цей ордер тут не виправити: відкрийте його в журналі нижче, видаліть і внесіть заново.", "Delete it in the journal below and enter it again.") : T("Этот ордер откройте в журнале ниже: там его можно изменить.", "Цей ордер відкрийте в журналі нижче: там його можна змінити.", "Open it in the journal below."); };
  // side — нажали на «получили» или «расход»; id — на ордер. У точки приход и расходы исправляются вместе, иначе суммы разойдутся
  async function fix(r, sd, id, quietly) {
    if (busy || !r || !r.P || !r.P.n || ahead() || !ctx.can()) return false; const key = r.key, c0 = st().c[key]; if (c0 && c0.re) return true;
    const A = canFix(r), B = r.point ? A : A.filter((o) => (id ? o.wait === id : !sd || o.direction === sd)), L = B.length ? B : id ? [] : A; if (!L.length) { if (!r.ro && !id && !(c0 && c0.pin) && [...r.P.ins, ...r.P.os].some(from1c)) { note = null; ask = { q: whyNot(r) + " " + T("Забыли внести ещё один?", "Забули внести ще один?", "Is one more missing?"), y: T("Внести ещё один", "Внести ще один", "Enter one more"), f: () => { const s = sd === "out" ? "o" : "i"; cell(key).pin = 1; draw([key, s]); if (s === "o" && r.point) openE(rowOf(key)); } }; sum(); return false; } tell(whyNot(r), "e"); return false; }
    if (!r.point && L.length > 1) { pickR = key; whole(r); return false; }
    if (c0 && (c0.cov || (!r.point && has(c0[L[0].direction === "in" ? "i" : "o"])))) { tell(T("В этой строке уже что-то набрано. Сначала проведите это или сотрите.", "У цьому рядку вже щось набрано. Спершу проведіть це або зітріть.", "This row has unsaved input. Post or clear it first."), "e"); return false; }
    const my = desk + "|" + day; busy = true; tell(T("Открываю…", "Відкриваю…", "Opening…"), ""); let W = null; try { W = await Promise.all(L.map((o) => Api.rpc("cash_wait", { p: { action: "open", id: o.wait } }))); } catch (e) { busy = false; tell(errT(e), "e"); return false; }
    busy = false; if (my !== desk + "|" + day || !$("#cgBody")) return false; if (W.some((w) => !w || w.op || w.cancelled_at)) { await load(null, true); tell(T("Этот ордер только что изменился. Проверьте строку.", "Цей ордер щойно змінився. Перевірте рядок.", "It has just changed. Check the row."), "e"); return false; }
    restore(rowOf(key) || r, L, W); pickR = ""; note = null; if (!quietly) draw([key, sd === "out" ? "o" : L.some((o) => o.direction === "in") ? "i" : "o", r.point && (sd === "out" || !L.some((o) => o.direction === "in")) ? 1 : ""]); return true;
  }
  function restore(r, L, W) {
    const S = st(), key = r.key, prev = S.c[key] ? JSON.stringify(S.c[key]) : null, inn = L.findIndex((o) => o.direction === "in"), base = W[inn < 0 ? 0 : inn], word = (w) => (ctx.free() ? w.comment || w.purpose || "" : "");
    if (r.ro) { const w = base, h = { cp: L[0].key, kind: w.kind, item: w.item_id || "", dept: w.dept_1c || "", dn: w.onec_dept || "" }; S.x = [...S.x.filter((z) => z.key !== key), adv(L[0]) ? { ...person({ counterparty: r.name, dept: w.dept_1c, dept_name: w.onec_dept }), n: Date.now(), fx: 1 } : { key, name: r.name, g: 4, n: Date.now(), fx: 1, i: { ...h, kind: L[0].direction === "in" ? w.kind : "" }, o: { ...h, kind: L[0].direction === "in" ? "" : w.kind } }]; }
    const c = cell(key), had1 = W.flatMap((w) => (w.pays || []).filter((x) => x.doc)); c.err = ""; c.chk = 0; c.cov = 0; c.ii = uid(); c.oi = uid();
    c.re = { ids: L.map((o) => o.wait), ops: L.map((o) => ({ id: o.wait, no: o.no, dir: o.direction, a: Number(o.amount) })), undo: [[key, prev]], had: had1, sign: L.some((o) => o.signed > 0) }; build(); r = rowOf(key) || r;
    const sum1 = (s) => r2(L.filter((o) => o.direction === s).reduce((a, o) => a + Number(o.amount), 0)); c.j = base.project_1c || c.j || "";
    L.forEach((o, i) => {
      const w = W[i], a = Number(o.amount);
      if (o.direction === "in") { if (r.point) return; c.i = dec(a); c.ai = 0; if (r.g !== 3 && w.kind !== (r.i || {}).kind) { c.ik = w.kind; c.ask_i = 1; } c.ict = w.contract_1c || ""; if (BL && had1.length) c.b = { ...BL.blank(), man: 1, on: had1.map((x) => x.contract + "|" + x.doc) }; return; }
      if (!r.point) { c.o = dec(a); if (r.g !== 3 && w.kind !== (r.o || {}).kind) { c.ok = w.kind; c.ask_o = 1; } c.oct = w.contract_1c || ""; c.it = w.item_id || ""; return; }
      const k = kOut(o), z = { ...newE(), o: dec(a), k, p: k === "point" ? "" : w.counterparty || "", cp: k === "point" ? "" : o.key || "", m: word(w), c: w.purpose || "", oct: w.contract_1c || "", re: 1 }; if (w.project_1c && w.project_1c !== c.j) z.j = w.project_1c; c.e = [...(c.e || []).filter((q) => typedE(q) && !q.old), { ...z, old: 1 }, ...(c.e || []).filter((q) => q.old)];
    });
    if (r.point && c.e) c.e = [...c.e.filter((q) => q.old).reverse(), ...c.e.filter((q) => !q.old)].map(({ old, ...q }) => q);
    if (r.point && inn >= 0) { const left = r2(sum1("in") - sum1("out") - orph(r)); if (left > 0) c.i = dec(left + val(c.i)); }
    if (!r.point || inn >= 0) c.m = word(base) || c.m || ""; const d0 = dept0(r, c); const noD = r.point && !base.dept_1c && !!d0.id; if (noD) { delete c.d; c.di = ""; } else if ((base.dept_1c || "") !== (d0.id || "")) { c.d = String(base.onec_dept || "").trim(); c.di = base.dept_1c || ""; }
    c.re.sig = noD ? "" : sig(c);  // приход точки ушёл без подразделения: «Провести» вернёт его, даже если больше ничего не меняли
  }
  // внесли не на ту точку: строка уезжает на другую. Там уже внесено — исправляются обе строки вместе, и приход у точки остаётся один
  async function move(r, k2) {
    const S = st(), c1 = S.c[r.key], r2nd = rowOf(k2); if (!c1 || !c1.re || !k2) return; if (S.c[k2] && S.c[k2].re) return tell(T("Та точка уже исправляется. Сначала проведите её.", "Та точка вже виправляється. Спершу проведіть її.", "That shop is being corrected already."), "e");
    if (r2nd && r2nd.P && canFix(r2nd).length && !(await fix(r2nd, "", 0, true))) return; const prev = S.c[k2] ? JSON.stringify(S.c[k2]) : null, c2 = cell(k2), q = c2.re || { ids: [], ops: [], undo: [[k2, prev]] };
    c2.re = { ids: [...q.ids, ...c1.re.ids], ops: [...q.ops, ...c1.re.ops], undo: [...q.undo, ...c1.re.undo], had: [], sign: q.sign || c1.re.sign, sig: "" }; if (!q.ids.length) { c2.ii = uid(); c2.oi = uid(); }
    c2.e = [...(c2.e || []).filter(typedE), ...(c1.e || []).filter(typedE)]; if (val(c1.i)) c2.i = dec(val(c2.i) + val(c1.i)); if (!has(c2.m)) c2.m = c1.m; if (!c2.j) c2.j = c1.j; c2.err = ""; c2.chk = 0; delete S.c[r.key]; note = null; draw([k2, "i"]); const tr = trOf(k2); if (tr) tr.scrollIntoView({ block: "center" });
  }
  // убрать совсем: у точки приход и расходы вместе, одним вопросом
  async function remove(r, id) {
    if (busy || !r || !ctx.can()) return; const key = r.key, S = st(), c = S.c[key], re = c && c.re, L = re ? re.ops : (r.point || !id ? canFix(r) : canFix(r).filter((o) => o.wait === id)).map((o) => ({ id: o.wait, no: o.no, dir: o.direction, a: Number(o.amount) })); if (!L.length) return tell(whyNot(r), "e");
    if (!confirm(T("Убрать: {x}? В журнале останется зачёркнутым.", "Прибрати: {x}? У журналі лишиться закресленим.", "Remove: {x}? It stays crossed out in the journal.").replace("{x}", reTxt(L)))) return;
    busy = true; tell(T("Убираю…", "Прибираю…", "Removing…"), ""); try { await Api.rpc("cash_redo", { p: { cancel: L.map((o) => o.id) } }); } catch (e) { busy = false; return tell(errT(e), "e"); }
    if (re) undo(key); busy = false; pickR = ""; if (!$("#cgBody")) return; await load(null, true); ctx.refresh("grid"); tell(T("Убрано", "Прибрано", "Removed") + ": " + reTxt(L) + ".");
  }
  // «Исправить» в карточке ордера в журнале: та же строка таблицы, у нужной кассы и дня
  async function fixOp(o) {
    if (!$("#cgBody") || busy) return; const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date(o.op_at)); hide();
    if (desk !== o.desk_id || day !== d || !D) { desk = o.desk_id; day = d; $("#cgDesk").value = desk; $("#cgDay").value = day; bal(); await load(); } else if (!D.ops.some((x) => x.wait === o.wait)) await load(null, true);
    const r = R.find((x) => x.P && [...x.P.ins, ...x.P.os].some((z) => z.wait === o.wait)) || R.find((x) => ((st().c[x.key] || {}).re || { ids: [] }).ids.includes(o.wait)); $("#cgBox").scrollIntoView({ block: "start" }); if (!r) return tell(T("Этого ордера нет в таблице. Удалите его в журнале и внесите заново.", "Цього ордера немає в таблиці. Видаліть його в журналі і внесіть заново.", "It is not in the table."), "e");
    await fix(r, o.direction, o.wait); const tr = trOf(r.key); if (tr) tr.scrollIntoView({ block: "center" });
  }

  /* ---------- подсказка имён ---------- */
  const hide = () => { if (pop) { pop.remove(); pop = null; } sug = null; if (again) { again = false; setTimeout(redraw, 0); } };
  // soft — подсказка, а не выбор из справочника: ничего не отмечено, Enter набранное не подменяет
  function show(e, L, choose, soft) {
    hide(); if (!L.length || !e.isConnected) return; sug = { e, L, at: soft ? -1 : 0, choose }; pop = document.createElement("div"); pop.className = "cf-pop"; pop.setAttribute("role", "listbox"); document.body.appendChild(pop);
    pop.innerHTML = L.map((o, i) => `<button type="button" tabindex="-1" role="option" data-o="${i}" class="${i || soft ? "" : "on"}"><span>${esc(o.name)}</span><i>${esc(o.sub || "")}</i></button>`).join("");
    pos(e);
    pop.onmousedown = (x) => { x.preventDefault(); const b = x.target.closest("[data-o]"); if (b) choose(L[+b.dataset.o]); };
  }
  function pos(e) {
    const a = e.getBoundingClientRect(); pop.style.minWidth = Math.max(230, a.width) + "px"; pop.style.left = Math.max(6, Math.min(a.left, innerWidth - pop.offsetWidth - 6)) + "px"; pop.style.top = (a.bottom + pop.offsetHeight + 8 > innerHeight && a.top > pop.offsetHeight + 8 ? a.top - pop.offsetHeight - 2 : a.bottom + 2) + "px";
  }
  /* ---------- подразделения списком по группам, как в один-эс ---------- */
  const dtree = () => (window.adonaiDeptTree ? window.adonaiDeptTree(depts()) : depts().map((d) => ({ ...d, l: 0, kids: 0, sub: "", ups: [] })));
  // выбрали: пишем в строку; курсор был в поле — идём дальше, список открыли стрелкой на телефоне — клавиатуру не вызываем
  function deptSet(r, e, d) { hide(); const c = cell(r.key); c.d = d.name; c.di = d.id; c.err = ""; if (e.isConnected) e.value = d.name; side(r); sum(); if (document.activeElement === e) to(field(r.key, ctx.free() ? "m" : "j")); }
  function dtOpen(r, e) {
    const A = dtree(); if (!A.length || !r || busy) return; const now = deptOf(r, st().c[r.key]).id || "", open = new Set((A.find((d) => d.id === now) || { ups: [] }).ups); let on = now;
    const none = now && !r.point ? [{ id: "", name: "", l: 0, none: T("Без подразделения", "Без підрозділу", "No department") }] : [];
    hide(); pop = document.createElement("div"); pop.className = "cf-pop cg-dt"; pop.setAttribute("role", "listbox"); document.body.appendChild(pop);
    const re = () => {
      const L = [...none, ...A.filter((d) => d.ups.every((u) => open.has(u)))], top = pop.scrollTop, at = on === null ? -1 : L.findIndex((d) => d.id === on && !(d.none && !now)); sug = { e, L, at, choose: (d) => deptSet(r, e, d), tree: (k) => { const d = L[sug.at]; if (!d || !d.kids || open.has(d.id) === (k > 0)) return; flip(d.id); } };
      pop.innerHTML = L.map((d, i) => `<button type="button" tabindex="-1" role="option" data-o="${i}" class="cg-l${Math.min(d.l, 4)}${i === at ? " on" : ""}${d.id && d.id === now ? " now" : ""}"${d.id === now ? ' aria-selected="true"' : ""}>${d.kids ? `<b data-t="${esc(d.id)}" title="${esc(open.has(d.id) ? T("Свернуть", "Згорнути", "Collapse") : T("Развернуть", "Розгорнути", "Expand"))}">${open.has(d.id) ? "▾" : "▸"}</b>` : "<b></b>"}<span>${esc(d.none || d.name)}</span>${d.kids ? `<i>${d.kids}</i>` : ""}</button>`).join(""); pop.scrollTop = top;
    };
    const flip = (id) => { if (open.has(id)) open.delete(id); else open.add(id); on = id; re(); pos(e); };
    re(); pos(e); const b = $(".now", pop); if (b) pop.scrollTop = Math.max(0, b.offsetTop - 90);
    pop.onmousedown = (x) => { x.preventDefault(); const t = x.target.closest("[data-t]"), b1 = x.target.closest("[data-o]"); if (t) return flip(t.dataset.t); if (b1) sug.choose(sug.L[+b1.dataset.o]); };
  }
  // список открыт, а курсора в поле нет (телефон): закрываем нажатием мимо
  document.addEventListener("pointerdown", (x) => { if (sug && sug.tree && !pop.contains(x.target) && x.target !== sug.e && !x.target.closest("[data-dd]")) hide(); });
  let qn = 0, qt = null;
  const find = (e, near, f) => { const q = e.value.trim(), my = ++qn; clearTimeout(qt); if (!q) return hide(); show(e, near, f); qt = setTimeout(async () => { let L = []; try { L = await ctx.findCp(q); } catch (_) { L = []; } if (my !== qn || !e.isConnected || document.activeElement !== e) return; const seen = new Set(near.map((x) => nm(x.name))); show(e, [...near, ...(L || []).filter((c) => !seen.has(nm(c.name))).slice(0, 30)], f); }, 180); };
  const KN = { 0: T("точка", "точка", "shop"), 1: "", 2: "", 3: T("водитель, подотчёт", "водій, підзвіт", "advance") };
  const near = (q) => [...known().values()].filter((r) => nm(r.name).includes(nm(q))).sort((a, b) => (nm(b.name).startsWith(nm(q)) ? 1 : 0) - (nm(a.name).startsWith(nm(q)) ? 1 : 0) || a.g - b.g).slice(0, 12).map((r) => ({ name: r.name, sub: KN[r.g], row: r }));
  async function add(o) {
    hide(); const S = st(), K = known(), key = o.row ? o.row.key : String(o.id), man = D.people.find((p) => nm(p.counterparty) === nm(o.name)); note = null;
    if (o.row || K.has(key)) { cell(key).pin = 1; const r = K.get(key); return draw([key, r.i && r.g !== 3 ? "i" : "o"]); }
    if (man && /^n:/.test(key)) { const r = person(man); cell(r.key).pin = 1; return draw([r.key, "o"]); }
    const now = rowOf(key); if (now && !now.ro) { cell(key).pin = 1; return draw([key, "i"]); }
    const r = { key, name: o.name, g: 4, n: Date.now(), i: { cp: key }, o: { cp: key } }; S.x = [...S.x.filter((z) => z.key !== key), r]; const c = cell(key); if (now) c.pin = 1; draw([key, "i"]);
    let h = {}; try { h = (await Api.rpc("cash_fast", { p: { action: "hint", cp: key } })) || {}; } catch (_) { h = {}; }
    const by = { in: { shop: "retail", buyer: "buyer" }, out: { supplier: "supplier", person: "accountable", budget: "other_out", buyer: "buyer_refund" } }, ok = (s, k) => k && !["from_bank", "to_bank", "from_desk", "to_desk"].includes(k) ? k : "";
    [["i", "in"], ["o", "out"]].forEach(([a, s]) => { const z = h[s] || {}; r[a] = { cp: key, kind: "", item: z.item || "", dept: z.dept || "", dn: (depts().find((d) => d.id === z.dept) || {}).name || "" }; if (ok(s, z.kind)) r[a].kind = z.kind; else c[a + "k"] = by[s][o.kind] || ""; });
    const f = document.activeElement; if (!$("#cgBody")) return; if (f && f.dataset && f.dataset.r === key && !String(c.i + c.o).trim() && !r.i.kind && r.o.kind) return to(field(key, "o")); redraw(); const df = field(key, "d"); if (df && c.d === undefined && document.activeElement !== df) df.value = dept0(r, c).name;
  }

  /* ---------- прежние комментарии (Оля, 28.12.2026: «чтобы подтягивало похожие комментарии, чтобы их не вводить 100 раз») ---------- */
  // сервер (cash_comments) отдаёт только из ордеров этой кассы, которые человеку и так видны; сегодняшние добавляем сами
  const cms = new Map(), kOp = (o) => (o.point ? "point" : o.kind);
  function past() {
    const id = desk, h = cms.get(id); if (h) return h.L || null; cms.set(id, {}); Api.rpc("cash_comments", { p: { desk: id } }).then((x) => { cms.set(id, { L: (x && x.rows) || [] }); const e = document.activeElement; if (desk === id && !sug && e && e.dataset && e.dataset.k === "m" && e.closest("#cgBody")) words(e); }).catch(() => cms.delete(id)); return null;
  }
  // ближе всего — эта же точка на то же самое, потом этот же человек или поставщик, потом такой же расход у других. В пустом поле — только близкое
  function words(e) {
    const { r: key, n } = e.dataset, r = rowOf(key), row = r && cell(key), c = n ? ((row || {}).e || [])[n - 1] : row; if (!c || ahead()) return; const q = nm(e.value); if (!q && !n && r.point) return hide(); const P = past(); if (!P) return hide();
    const out = !!n || (val(c.o) > 0 ? !val(c.i) : !r.i), k = out ? (r.point ? c.k : kindOut(r, c)) : kindIn(r, c), cp = String((n ? c.cp : ((out ? r.o : r.i) || {}).cp) || ""), dn = nm(r.dn), M = new Map(), W = q.split(" ").filter(Boolean);
    [...D.ops.filter((o) => live(o) && has(o.comment)).map((o) => ({ comment: o.comment, dir: o.direction, k: kOp(o), dept: o.dept, key: o.key, n: 1 })), ...P].forEach((x, i) => {
      const t = nm(x.comment); if (!t || t === q || x.dir !== (out ? "out" : "in") || !W.every((w) => t.includes(w) || (w.length > 4 && t.includes(w.slice(0, 4))))) return;
      const w = (r.point && dn && nm(x.dept) === dn ? 40 : 0) + (cp && x.key === cp ? 50 : 0) + (k && x.k === k ? 30 : 0), z = M.get(t); if (!z) M.set(t, { name: String(x.comment).trim(), w, n: x.n || 1, i }); else { z.w = Math.max(z.w, w); z.n += x.n || 1; }
    });
    const L = [...M.values()].filter((x) => q || x.w).sort((a, b) => b.w - a.w || b.n - a.n || a.i - b.i).slice(0, q ? 12 : 8);
    show(e, L, (o) => { hide(); e.value = o.name; c.m = o.name; row.err = ""; row.chk = 0; if (n) typed(r); else mark(r); sum(); e.focus(); e.setSelectionRange(o.name.length, o.name.length); }, 1);
  }

  /* ---------- ввод ---------- */
  function onInput(e) {
    const { r: key, k, n } = e.target.dataset, v = e.target.value; if (!key) return; if (note) { note = null; }
    if (key[0] === "+") { sum(); return find(e.target, v.trim() ? near(v) : [], add); }
    const r = rowOf(key), row = cell(key), c = n ? (row.e || [])[n - 1] : row; if (!r || !c) return; c[k] = v; row.err = ""; row.chk = 0;
    if (k === "bq") { if (c.b) { c.b.q = v; billDraw(r); } return; } if (k === "i") c.ai = 0;
    if (n && k !== "p") { typed(r); sum(); return k === "m" ? words(e.target) : undefined; }
    if (k === "m") return words(e.target);
    if (k === "i" || k === "o") { const x = $("td.x", trOf(key)); if (r.point && (c.e || []).length) typed(r); else if (!!x.firstChild !== !!(extra(r) || already(r, c)) || k === "o" || buyer(r, c)) side(r); else mark(r); return sum(); }
    if (k === "d") { c.di = ""; const q = nm(v); if (!q) return dtOpen(r, e.target);
      // сначала подходящие сами, потом те, у кого подходит группа; рядом стоит группа
      const w = (d) => (nm(d.name).startsWith(q) ? 0 : nm(d.name).includes(q) ? 1 : 2), L = dtree().filter((d) => w(d) < 2 || nm(d.sub).includes(q)); return show(e.target, L.map((d, i) => [w(d), i, d]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 40).map((x) => x[2]), (d) => deptSet(r, e.target, d)); }
    if (k === "p") { c.cp = ""; c.g = 0; typed(r); sum(); const set = (o) => { hide(); c.p = o.name; c.cp = String(o.id); side(r); sum(); to(field(key, ctx.free() ? "m" : "o", n)); };
      if (c.k === "salary") { const seen = new Set(), L = [...D.sellers.filter((s) => nm(s.dept) === nm(r.dn)), ...D.sellers.filter((s) => nm(s.dept) !== nm(r.dn))].filter((s) => nm(s.counterparty).includes(nm(v)) && !seen.has(s.key) && seen.add(s.key)).slice(0, 12).map((s) => ({ name: s.counterparty, id: s.key, sub: s.dept })); return find(e.target, L, set); }
      return find(e.target, [], set); }
  }
  // к следующей строке, где это поле есть: внесённые проскакиваем. В столбце «Расход» у точки стоит кнопка
  const down = (r, k, up) => { let j = R.indexOf(r); if (j < 0) return; for (;;) { j += up ? -1 : 1; if (j < 0) return; if (j >= R.length) return to(field("+1", "n")); const e = k === "o" ? outAt(R[j].key) : field(R[j].key, k); if (e) return to(e); } };
  // Enter в строке расхода: сумма → на что → кому → комментарий → следующий расход; в пустой сумме — к следующей точке
  function lineKey(e, r, z, n) {
    const t0 = e.target, { r: key, k } = t0.dataset, i = Number(n), L = cell(key).e; if (e.key === "Escape") return t0.blur();
    const first = () => field(key, "i") || outAt(key), err = () => { cell(key).chk = 1; side(r); to(field(key, "o", n)); };
    if (e.key === "Tab" && k === "o" && !has(t0.value)) { const f = e.shiftKey ? (i === 1 ? first() : null) : typedE(z) ? null : field(key, "d"); if (f && f.offsetParent) { e.preventDefault(); to(f); } return; }
    if (e.key === "Tab" && k === "o" && e.shiftKey && i === 1) { e.preventDefault(); norm(t0); return to(first()); }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && k === "o") { e.preventDefault(); norm(t0); const up = e.key === "ArrowUp", f = field(key, "o", i + (up ? -1 : 1)); return i + (up ? -1 : 1) > 0 && f ? to(f) : down(r, "o", up); }
    if (e.key !== "Enter" || t0.tagName === "SELECT") return; e.preventDefault(); const word = z.k === "point" ? (ctx.free() ? "m" : "c") : ctx.free() ? "m" : "";
    const next = () => (L[i] ? to(field(key, "o", i + 1)) : openE(r, 1)), who = () => { const p = field(key, "p", n); to(p); if (p) onInput({ target: p }); };
    if (k === "o") {
      if (Number.isNaN(num(t0.value))) return err(); if (!val(t0.value)) return typedE(z) ? err() : down(r, "i"); norm(t0);
      if (!z.k) { const b = $$("[data-seg]", trOf(key)).find((x) => x.dataset.n === n); return b && b.focus(); } if (z.k !== "point" && !z.cp) return who();
      return z.k === "point" && !has(z[word]) ? to(field(key, word, n)) : next();
    }
    if (k === "p") return !z.cp ? who() : word ? to(field(key, word, n)) : next();
    return val(z.o) ? next() : to(field(key, "o", n));
  }
  function onKey(e) {
    if (e.isComposing) return; if (e.target.dataset.open) return outKey(e); const t0 = e.target, { r: key, k, n } = t0.dataset; if (!key) return;
    if (sug && sug.e === t0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sug.at = e.key === "ArrowDown" ? (sug.at + 1) % sug.L.length : (sug.at < 1 ? sug.L.length : sug.at) - 1; $$("button", pop).forEach((b, i) => { b.classList.toggle("on", i === sug.at); if (i === sug.at) b.scrollIntoView({ block: "nearest" }); }); return; }
      if (sug.tree && (e.key === "ArrowRight" || e.key === "ArrowLeft") && sug.at >= 0) { e.preventDefault(); return sug.tree(e.key === "ArrowRight" ? 1 : -1); }
      if (e.key === "Enter") { if (sug.at >= 0) { e.preventDefault(); return sug.choose(sug.L[sug.at]); } hide(); } if (e.key === "Escape") { e.preventDefault(); return hide(); }
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); return post(); }
    if (k === "d" && e.altKey && e.key === "ArrowDown") { e.preventDefault(); return dtOpen(rowOf(key), t0); }
    if (k === "bq") {  // номер с бумажной накладной и Enter: отмечена
      const r = rowOf(key), c = r && cell(key); if (e.key === "Escape") return t0.blur(); if (e.key !== "Enter" || !c || !c.b) return; e.preventDefault(); const X1 = bills(r, c), d = BL.pickOne(X1, c.b); if (!d) return; c.b.q = t0.value = ""; return billFlip(r, BL.id(d), true);
    }
    const r = rowOf(key), main = k === "i" || k === "o", col = main || k === "d" || k === "m"; if (e.key === "Escape" && main) { return t0.blur(); }
    if (n) { const z = (cell(key).e || [])[n - 1]; return r && z ? lineKey(e, r, z, n) : undefined; }
    if (e.key === "ArrowRight" && k === "i" && r && t0.selectionStart === t0.value.length && t0.selectionEnd === t0.value.length) { e.preventDefault(); norm(t0); return r.point ? openE(r) : to(field(key, "o")); }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && col) { e.preventDefault(); norm(t0); return down(r, k, e.key === "ArrowUp"); }
    if (e.key !== "Enter" || t0.tagName === "SELECT") return; e.preventDefault(); if (!r) return;
    if (main && Number.isNaN(num(t0.value))) { cell(key).chk = 1; side(r); return t0.select(); }
    if (k === "i" && !t0.value.trim()) take(r);
    if (main) norm(t0);
    down(r, col ? k : "o");
  }
  // кнопка «Расход» у точки: стрелки ходят по столбцу, цифра сразу открывает строку с этой суммой, Enter и пробел нажимают
  function outKey(e) {
    const r = rowOf(e.target.dataset.open); if (!r || e.ctrlKey || e.metaKey || e.altKey) return; if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return down(r, "o", e.key === "ArrowUp"); }
    if (e.key === "ArrowLeft") { const f = field(r.key, "i"); if (f) { e.preventDefault(); to(f); } return; } if (/^\d$/.test(e.key)) { e.preventDefault(); openE(r, 1, e.key); }
  }
  // ожидаемое стало введённым: дальше это обычная сумма
  function take(r) { const e = r && field(r.key, "i"), h = r && hint(r); if (!e || !h || e.value.trim() || busy || ahead()) return false; e.value = dec(h); onInput({ target: e }); return true; }
  // у точки подразделение всегда своё: стёрли — возвращается
  function own(e) { if (!e.dataset || e.dataset.k !== "d" || has(e.value)) return; const r = rowOf(e.dataset.r), c = r && st().c[r.key]; if (!r || !r.point || !c) return; delete c.d; c.di = ""; e.value = dept0(r, c).name; }
  // 6200+150 после ухода из ячейки превращается в сумму
  function norm(e) { if (!e.dataset || !["i", "o"].includes(e.dataset.k)) return; const v = num(e.value); if (v > 0 && /[+\-]/.test(e.value.trim().slice(1))) { e.value = dec(v); onInput({ target: e }); } }
  function wire(box) {
    const b = $("#cgBody");
    $("#cgDesk").onchange = (e) => { desk = e.target.value; try { localStorage.setItem("adonai.cg.desk", desk); } catch (_) { /* забудет, не страшно */ } hide(); tell(); bal(); load(); };
    dateField($("#cgDay"), (d) => goDay(d)); $("#cgOld").onclick = (e) => { const x = e.target.closest("[data-day]"); if (x) goDay(x.dataset.day); else answer(e); };
    // вписанное лежит в памяти, а не в строках: порядок меняется, суммы остаются
    $("#cgSort").onchange = (e) => { order = e.target.value; try { localStorage.setItem("adonai.cg.sort", order); } catch (_) { /* забудет, не страшно */ } if (D) draw(); const b = $(".cg-scr"); if (b) b.scrollTop = 0; };
    // откуда взялось «осталось» (assets/cash-why.js)
    $("#cgExp").onclick = (e) => { if (e.target.closest("[data-why]") && X) ctx.why.open({ desk, name: deskOf().name || "", day, shown: r2(Number(X.left)), sync: () => load(null, true) }); };
    $("#cgPost").onclick = () => post(); $("#cgSum").onclick = (e) => { if (e.target.closest("[data-go]") && note && note.go) return note.go(); answer(e); };
    b.addEventListener("input", onInput); b.addEventListener("keydown", onKey); b.addEventListener("focusout", (e) => { norm(e.target); own(e.target); const q = e.target.dataset && e.target.closest("td.x") && (e.target.closest("tr[data-row]") || {}).dataset; if (q) setTimeout(() => prune(q.row), 0); setTimeout(() => { if (sug && document.activeElement !== sug.e) hide(); }, 120); });
    // кнопки в строке расхода не уводят курсор из поля: строка не закроется раньше нажатия
    b.addEventListener("mousedown", (e) => { if (e.target.closest("td.x button, .cg-dd")) e.preventDefault(); });
    b.addEventListener("focusin", (e) => { const q = e.target.dataset.open, w = e.relatedTarget; if (q && !held && w && w.dataset && w.dataset.r === q && w.dataset.k === "i") return void setTimeout(() => { if (document.activeElement === e.target) openE(rowOf(q)); }, 0); if (e.target.dataset.k === "m") return words(e.target); if (e.target.dataset && e.target.dataset.k === "p" && !e.target.value) onInput({ target: e.target }); });
    b.addEventListener("change", (e) => { if (e.target.dataset.mv) return void (!busy && move(rowOf(e.target.dataset.mv), e.target.value)); const bd = e.target.dataset.bd; if (bd) { const r = rowOf(e.target.closest("[data-bill]").dataset.bill); return r && !busy ? billFlip(r, bd, e.target.checked) : undefined; } if (e.target.tagName !== "SELECT") return; const r = rowOf(e.target.dataset.r); if (!r) return; const n = e.target.dataset.n, row = cell(r.key), c = n ? (row.e || [])[n - 1] : row, k = e.target.dataset.k; if (!c) return; c[k] = e.target.value; if (k === "j") { (row.e || []).forEach((z) => { delete z.j; }); return; } row.err = ""; row.chk = 0; if (k === "ik") { c.ask_i = 1; c.ict = ""; c.b = null; } if (k === "ok") { c.ask_o = 1; c.oct = ""; } side(r); });
    b.addEventListener("click", (e) => {
      if (busy) return; if (note && note.c === "e") tell(); const dd = e.target.closest("[data-dd]"), di = e.target.dataset.k === "d" && !e.target.disabled ? e.target : null;
      if (dd || (di && !small() && !(sug && sug.e === di))) { const r = rowOf(dd ? dd.dataset.dd : di.dataset.r), f = r && field(r.key, "d"); if (!f) return; if (dd && sug && sug.e === f && sug.tree) return hide(); if (!small()) { f.focus(); f.select(); } return dtOpen(r, f); }
      const fx = e.target.closest("[data-fix]"), rm = e.target.closest("[data-rm]"), un = e.target.closest("[data-un]"), tv = e.target.closest("td.v, tr.cg-done > td.n");
      if (fx) return void fix(rowOf(fx.dataset.fix), "", Number(fx.dataset.id) || 0); if (rm) return void remove(rowOf(rm.dataset.rm), Number(rm.dataset.id) || 0); if (un) { undo(un.dataset.un); return draw(); }
      if (tv && !e.target.closest("button") && !String(getSelection())) return void fix(rowOf(tv.parentNode.dataset.row), tv.dataset.side || "", 0);
      const bo = e.target.closest("[data-bills]"), bm = e.target.closest("[data-bm]");
      if (bo) { const r = rowOf(bo.dataset.bills), c = cell(r.key); if (!c.b) c.b = BL.blank(); side(r); return to(field(r.key, "bq")); } if (bm) { const r = rowOf(bm.closest("[data-bill]").dataset.bill), c = cell(r.key); c.b.all = 1; return billDraw(r); }
      const tk = e.target.closest("[data-take]"); if (tk) return void take(rowOf(tk.dataset.take)); const m = e.target.closest("[data-more]"), l = e.target.closest("[data-less]");
      const op = e.target.closest("[data-open]"); if (op) return openE(rowOf(op.dataset.open)); if (m) return openE(rowOf(m.dataset.more), 1);
      if (l) { const r = rowOf(l.dataset.row), c = cell(r.key); c.e = (c.e || []).filter((_, i) => i !== l.dataset.less - 1); c.err = ""; c.chk = 0; if (quiet(r, c)) whole(r); else side(r); sum(); return to(field(r.key, "o", c.e.length) || outAt(r.key)); }
      const x = e.target.closest("[data-seg]"); if (!x) return; const n = x.dataset.n, r = rowOf(x.dataset.seg), row = cell(r.key), c = n ? (row.e || [])[n - 1] : row; if (!c) return; if (c.k !== x.dataset.v) { c.k = x.dataset.v; c.p = ""; c.cp = ""; c.oct = ""; c.g = 1; const s = c.k === "salary" && D.sellers.filter((z) => nm(z.dept) === nm(r.dn)); if (s && s.length === 1) { c.p = s[0].counterparty; c.cp = s[0].key; } } row.err = ""; row.chk = 0; side(r); const f = field(r.key, c.k === "point" ? (ctx.free() ? "m" : "c") : "p", n); if (f) to(f); });
  }
  function syncJournal() {
    const sel = $("#cgDesk"); if (!sel || busy) return; const one = ctx.oneDesk();
    sel.disabled = !!one;
    if (!one || one === desk || !ctx.desks().some(d => d.id === one && d.active)) return;
    desk = one; sel.value = one; hide(); note = ask = null;
    // Invalidate the previous desk immediately; no entry/post while loading a different desk.
    D = null; R = []; X = null; XM = new Map(); RT = new Map();
    const body = $("#cgBody"), postBtn = $("#cgPost");
    if (body) body.innerHTML = '<tr><td class="all"><div class="sk sk-line"></div></td></tr>';
    if (postBtn) postBtn.disabled = true;
    tell(); bal(); load();
  }
  return { html, mount, dirty, bal, look, syncJournal, fix: fixOp, day: () => (old() && $("#cgBody") ? day : ""), load: () => (D && $("#cgBody") && !busy ? load(null, true) : null) };
};
