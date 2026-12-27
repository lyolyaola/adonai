// «Касса на день» (Оля, 27.12.2026): постоянные приходы и расходы этого дня недели уже стоят строками, остаётся вписать суммы.
// Слева приход и расход, который продавец выдал из выручки точки. Справа водители (взял, отчитался по чекам, вернул) и остальные расходы.
// Ордера записывает прежний cash_fast: у каждой ячейки свой постоянный ключ, повтор второй ордер не создаёт. Сервер: supabase/migrations/20261229_cash_day.sql
window.adonaiCashDay = (ctx) => {
  "use strict";
  const { esc, money, Api, toast, isoToday } = ctx, lang = ctx.lang, T = (ru, uk, en) => (lang === "uk" ? uk : lang === "en" ? en : ru);
  const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16)));
  const WD = T("Вс Пн Вт Ср Чт Пт Сб", "Нд Пн Вт Ср Чт Пт Сб", "Sun Mon Tue Wed Thu Fri Sat").split(" "), WEEK = [1, 2, 3, 4, 5, 6, 0];
  const dowOf = (d) => new Date(d + "T12:00:00Z").getUTCDay(), shift = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10), dm = (d) => d.slice(8) + "." + d.slice(5, 7);
  const COST = { fuel: T("ГСМ", "ПММ", "Fuel"), repair: T("Ремонт", "Ремонт", "Repair"), parts: T("Запчасти", "Запчастини", "Parts"), wash: T("Мойка", "Мийка", "Wash"), parking: T("Стоянка", "Стоянка", "Parking"), other: T("Другое", "Інше", "Other") };
  const COSTN = { ...COST, supplier: T("Поставщику", "Постачальнику", "To supplier") };
  const PK = { salary: T("Зарплата", "Зарплата", "Salary"), point: T("Затраты точки", "Витрати точки", "Shop costs"), supplier: T("Поставщик", "Постачальник", "Supplier") };
  const ERR = { no_advance: T("Сначала впишите, сколько этот человек взял.", "Спочатку впишіть, скільки ця людина взяла.", "First enter how much this person took."), no_note: T("Нужно фото чека или пояснение, почему его нет.", "Потрібне фото чека або пояснення, чому його немає.", "Add a receipt photo or say why there is none."),
    wait_costs: T("По этой выдаче уже внесены чеки. Сначала уберите их.", "За цією видачею вже внесено чеки. Спочатку приберіть їх.", "This advance already has receipts. Remove them first."), bad_point: T("У расхода точки нет точки. Откройте день заново.", "У витрати точки немає точки. Відкрийте день знову.", "This cost has no shop."), bad_image: T("Фото не открылось. Выберите другое.", "Фото не відкрилося. Виберіть інше.", "The photo could not be read.") };
  const errT = (e) => { const m = String((e && e.message) || e || ""), k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : ctx.errText(e && e.message ? e : { message: m }); };
  const F = (n) => money(Math.round(n * 100) / 100), dec = (n) => String(Math.round(n * 100) / 100).replace(".", ctx.decimal);
  // сумма как в Excel: 1250,50 или 6200+150-50
  const num = (x) => { x = String(x == null ? "" : x).replace(/[\s\u00a0=]/g, "").replace(/,/g, "."); if (!x) return 0; if (!/^\d+(\.\d+)?([+\-]\d+(\.\d+)?)*$/.test(x)) return NaN; const v = (x.match(/[+\-]?[\d.]+/g) || []).reduce((a, b) => a + Number(b), 0); return v > 0 && v < 1e12 ? Math.round(v * 100) / 100 : NaN; };
  const val = (x) => { const v = num(x); return v > 0 ? v : 0; };
  const nm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  let desk = "", day = isoToday(), D = null, tab = "day", busy = false, seq = 0, pop = null, sug = null;
  const memo = new Map();  // недописанное: своё у каждой кассы и дня, живёт, пока открыт сайт
  const st = () => { const k = desk + "|" + day; if (!memo.has(k)) memo.set(k, { r: {}, d: {}, xin: [], xout: [], hide: {} }); return memo.get(k); };
  const can = () => ctx.can();
  const ch = () => [...memo.values()].some((s) => [...Object.values(s.r), ...s.xin, ...s.xout].some((r) => r.v || (r.x || []).some((p) => p.v)) || Object.values(s.d).some((r) => r.took || r.back || (r.c || []).some((c) => c.v)));
  window.addEventListener("beforeunload", (e) => { if (ch()) { e.preventDefault(); e.returnValue = ""; } });

  /* ---------- что показать: постоянные строки + то, что уже есть за день ---------- */
  const live = (o) => !o.cancelled_at, isTT = (d) => /^тт\s/i.test(d || "");
  const adv = (o) => o.kind === "accountable" || o.kind === "accountable_return";
  const inner = (o) => ["from_bank", "to_bank", "from_desk", "to_desk"].includes(o.kind);
  // расход точки из выручки: зарплата продавцу, затраты точки или поставщик, записанный здесь же с этой точкой и без водителя
  const ofPoint = (o) => o.direction === "out" && isTT(o.dept) && !adv(o) && (o.kind === "salary" || o.point || (o.kind === "supplier" && o.wait && !o.via));
  const viaWho = (o) => o.wait && o.via && !adv(o) && o.direction === "out" ? o.via : "";
  function build() {
    const S = st(), w = dowOf(day), ops = D.ops, inn = new Map(), out = new Map(), drv = new Map(), pts = new Map();
    const tpl = (side) => D.tpl.filter((x) => x.side === side), on = (x) => (x.days || []).includes(w);
    const add = (m, key, base) => { if (!m.has(key)) m.set(key, { key, ops: [], xops: [], ...base }); return m.get(key); };
    tpl("in").filter(on).forEach((x) => { if (!S.hide["in" + x.key]) add(inn, x.key, { name: x.counterparty, t: x }); });
    ops.filter((o) => o.direction === "in" && !inner(o) && !adv(o)).forEach((o) => { const x = tpl("in").find((z) => z.key === o.key); add(inn, o.key || "w" + o.wait, { name: o.counterparty || o.dept || "—", t: x || { key: o.key, kind: o.kind, dept_name: o.dept } }).ops.push(o); });
    // вписанное не пропадает, даже если строка сегодня не постоянная
    Object.keys(S.r).forEach((k) => { const i = k.indexOf("|"), side = k.slice(0, i), x = tpl(side).find((z) => z.key === k.slice(i + 1)), m = side === "in" ? inn : out; if (x && !m.has(x.key) && (S.r[k].v || S.r[k].pin || (S.r[k].x || []).some((p) => p.v))) add(m, x.key, { name: x.counterparty, t: x }); });
    inn.forEach((r) => { const d = nm((r.t || {}).dept_name); if (isTT((r.t || {}).dept_name) && !pts.has(d)) { pts.set(d, r); r.point = 1; } });
    ops.filter(ofPoint).forEach((o) => { let r = pts.get(nm(o.dept)); if (!r) { const x = tpl("in").find((z) => nm(z.dept_name) === nm(o.dept)); r = add(inn, x ? x.key : "d:" + o.dept, { name: x ? x.counterparty : o.dept, t: x || { dept_name: o.dept }, point: 1 }); r.point = 1; pts.set(nm(o.dept), r); } r.xops.push(o); });
    tpl("out").filter(on).forEach((x) => { if (!S.hide["out" + x.key]) add(out, x.key, { name: x.counterparty, t: x }); });
    ops.filter((o) => o.direction === "out" && !inner(o) && !adv(o) && !ofPoint(o) && !viaWho(o)).forEach((o) => add(out, o.key || "w" + o.wait, { name: o.counterparty || o.dept || "—", t: tpl("out").find((z) => z.key === o.key) || { key: o.key, kind: o.kind } }).ops.push(o));
    const who = (name) => D.people.find((p) => nm(p.counterparty) === nm(name)), dr = (p) => add(drv, p.pk, { name: p.counterparty, p, costs: [] });
    const anon = (name) => who(name) || { pk: "n:" + nm(name), counterparty: name, left: 0, open: [] };
    D.people.filter((p) => (p.days || []).includes(w) && !S.hide["adv" + p.pk]).forEach(dr);
    ops.filter(adv).forEach((o) => dr(anon(o.counterparty)).ops.push(o)); ops.filter(viaWho).forEach((o) => dr(anon(viaWho(o))).xops.push(o));
    D.costs.forEach((c) => dr(D.people.find((p) => p.pk === c.pk) || anon(c.person)).costs.push(c));
    Object.entries(S.d).forEach(([k, r]) => { if (r.name) dr(D.people.find((p) => p.pk === k) || { pk: k, counterparty: r.name, left: 0, open: [] }); });
    const by = (a, b) => String(a.name).localeCompare(String(b.name), "ru"), shop = (r) => (r.point || (r.t || {}).kind === "retail" ? 0 : 1);
    return { inn: [...inn.values()].sort((a, b) => shop(a) - shop(b) || by(a, b)), out: [...out.values()].sort(by), drv: [...drv.values()].sort(by), move: ops.filter((o) => inner(o) && live(o)) };
  }
  const cellOf = (k) => { const S = st(); if (k.startsWith("x:")) return [...S.xin, ...S.xout].find((r) => r.id === k.slice(2)); return S.r[k] || (S.r[k] = { id: uid(), v: "", x: [] }); };
  const drvOf = (k) => { const S = st(); return S.d[k] || (S.d[k] = { id: uid(), bid: uid(), took: "", back: "", c: [] }); };
  const peek = (k) => st().r[k] || { v: "", x: [] }, peekD = (k) => st().d[k] || { took: "", back: "", c: [] };
  const costSum = (r) => (r.c || []).reduce((a, c) => a + val(c.v), 0);

  /* ---------- проверка строк и сбор ордеров ---------- */
  const xBad = (p) => val(p.v) && (!p.k || (p.k === "salary" || p.k === "supplier") && !p.cp || p.k === "point" && !String(p.c || "").trim());
  const cBad = (c) => val(c.v) && (c.k === "supplier" ? !c.cp : !c.photo && !String(c.note || "").trim());
  function collect() {
    const V = build(), S = st(), co = (ctx.desks().find((d) => d.id === desk) || {}).company_id || "none", base = { dt: day, desk, co }, ops = [], costs = [], bad = [];
    const push = (id, d, ref) => ops.push({ id, data: { ...base, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== "" && v !== null && v !== undefined)) }, ref });
    const nan = (v, where) => { if (Number.isNaN(num(v))) bad.push(where); };
    const one = (r, c, t, dir, at) => {
      nan(c.v, at + "|v");
      if (val(c.v)) { if (!(t.key || c.cp)) bad.push(at + "|n"); else if (!(c.kind || t.kind)) bad.push(at + "|k"); else push(c.id, { [dir]: val(c.v), cp: t.key || c.cp, cpn: r.name, kind: c.kind || t.kind, item: ["supplier", "other_out", "salary"].includes(c.kind || t.kind) ? t.item || c.item : "", dept: t.dept || c.dept, cmt: c.c }, at); }
      (c.x || []).forEach((p, j) => { nan(p.v, at + "|x" + j); if (!val(p.v)) return; if (xBad(p)) return bad.push(at + "|x" + j);
        push(p.id, p.k === "point" ? { out: val(p.v), kind: "other_out", pt: 1, dept: t.dept, item: p.s, purp: p.c } : { out: val(p.v), kind: p.k, cp: p.cp, cpn: p.p, dept: t.dept }, at + "|x" + j); });
    };
    V.inn.forEach((r) => one(r, peek("in|" + r.key), r.t || {}, "in", "in|" + r.key)); V.out.forEach((r) => one(r, peek("out|" + r.key), r.t || {}, "out", "out|" + r.key));
    S.xin.forEach((c) => one({ name: c.name }, c, {}, "in", "x:" + c.id)); S.xout.forEach((c) => one({ name: c.name }, c, {}, "out", "x:" + c.id));
    V.drv.forEach((r) => {
      const c = peekD(r.key), at = "d|" + r.key, cp = "n:" + r.name; nan(c.took, at + "|took"); nan(c.back, at + "|back");
      if (val(c.took)) push(c.id, { out: val(c.took), kind: "accountable", cp, cpn: r.name }, at + "|took"); if (val(c.back)) push(c.bid, { in: val(c.back), kind: "accountable_return", cp, cpn: r.name }, at + "|back");
      c.c.forEach((x, j) => { nan(x.v, at + "|c" + j); if (!val(x.v)) return; if (cBad(x)) return bad.push(at + "|c" + j);
        if (x.k === "supplier") push(x.id, { out: val(x.v), kind: "supplier", cp: x.cp, cpn: x.p, via: r.name, cmt: x.note }, at + "|c" + j);
        else costs.push({ at: at + "|c" + j, x, r, p: { action: "cost", id: x.id, desk, day, person: r.name, kind: x.k, amount: val(x.v), liters: x.k === "fuel" ? val(x.l) || "" : "", vehicle: x.veh || "", route: x.rt || "", note: x.note || "", photo: x.photo || "" } }); });
    });
    return { ops, costs, bad };
  }

  /* ---------- вид ---------- */
  const inp = (at, k, v, o) => { const x = o || {}; return `<input data-at="${esc(at)}" data-k="${k}" value="${esc(v || "")}" ${x.txt ? "" : 'inputmode="decimal"'} autocomplete="off" aria-label="${esc(x.l || "")}"${x.ph ? ` placeholder="${esc(x.ph)}"` : ""}${x.cls ? ` class="${x.cls}"` : ""} maxlength="${x.max || 200}">`; };
  const src = (o) => o.cancelled_at ? `<span class="cf-src">${esc(T("удалена", "видалено", "deleted"))}${o.cancelled_by_name ? ", " + esc(o.cancelled_by_name) : ""}</span>` : o.src === "wait" ? `<span class="cf-src a">${esc(T("ждёт 1С", "чекає 1С", "waits for 1C"))}</span>` : o.src === "both" ? `<span class="cf-src ab">1С + Адонай</span>` : o.src === "1c" ? `<span class="cf-src">1С</span>` : `<span class="cf-src a">Адонай</span>`;
  const ref = (o) => (o.op ? "o" + o.op : "w" + o.wait);
  const acts = (o) => !live(o) ? "" : `${can() && o.direction === "out" ? `<button type="button" class="cd-b${o.signed ? " ok" : ""}" data-sg="${ref(o)}" title="${esc(o.signed ? T("Подписано", "Підписано", "Signed") : T("Подписать пальцем", "Підписати пальцем", "Sign"))}">${o.signed ? "✓ " : ""}${esc(T("подпись", "підпис", "sign"))}</button>` : ""}${can() && o.src === "wait" ? `<button type="button" class="cd-b" data-del="${o.wait}" aria-label="${esc(T("Удалить", "Видалити", "Delete"))}" title="${esc(T("Удалить", "Видалити", "Delete"))}">✕</button>` : ""}`;
  const amt = (o) => `<button type="button" class="link-btn cd-n${live(o) ? "" : " x"}" data-open="${ref(o)}" title="${esc(T("Открыть ордер", "Відкрити ордер", "Open"))}">${F(Number(o.amount))}</button>`;
  const xWhat = (o) => o.kind === "salary" ? PK.salary + (o.counterparty ? ": " + o.counterparty : "") : o.point ? PK.point + (o.purpose ? ": " + o.purpose : o.comment ? ": " + o.comment : "") : PK.supplier + (o.counterparty ? ": " + o.counterparty : "");
  const seg = (at, L, on) => `<span class="cd-seg" role="group">${L.map(([k, n]) => `<button type="button" data-seg="${esc(at)}" data-v="${k}" class="${k === on ? "on" : ""}" aria-pressed="${k === on}">${esc(n)}</button>`).join("")}</span>`;
  const sel = (at, k, v, L, ph) => `<select data-at="${esc(at)}" data-k="${k}" data-native aria-label="${esc(ph)}"><option value="">${esc(ph)}</option>${L.map((x) => `<option value="${esc(x[0])}"${String(x[0]) === String(v || "") ? " selected" : ""}>${esc(x[1])}</option>`).join("")}</select>`;
  const err = (at) => { const e = (st().err || {})[at]; return e ? `<div class="cd-err">${esc(e)}</div>` : ""; };
  // расход точки: на что
  const xRow = (at, p, j, last, n) => { const a = at + "|x" + j; return `<tr class="cd-sub${xBad(p) ? " cd-ask" : ""}" data-row="${esc(a)}"><td colspan="${n}"><div class="cd-f">${j ? inp(a, "v", p.v, { l: T("Ещё расход", "Ще видаток", "Another cost"), ph: T("Сумма", "Сума", "Sum"), cls: "s" }) : `<i>${esc(T("Расход:", "Видаток:", "Cost:"))}</i>`}${seg(a, [["salary", PK.salary], ["point", PK.point], ["supplier", PK.supplier]], p.k)}${p.k === "salary" || p.k === "supplier" ? inp(a, "p", p.p, { txt: 1, l: PK[p.k], ph: p.k === "salary" ? T("Кому", "Кому", "To whom") : T("Поставщик: название", "Постачальник: назва", "Supplier") }) : p.k === "point" ? inp(a, "c", p.c, { txt: 1, l: T("За что", "За що", "What for"), ph: T("За что, коротко", "За що, коротко", "What for"), max: 300 }) + sel(a, "s", p.s, D.items.map((i) => [i.id, (lang === "uk" ? i.uk : lang === "en" ? i.en : i.ru) || i.ru]), T("Статья не выбрана", "Статтю не вибрано", "No item")) : ""}${last && p.k ? `<button type="button" class="link-btn" data-more="${esc(at)}">${esc(T("ещё расход", "ще видаток", "one more"))}</button>` : ""}<button type="button" class="cd-b" data-xoff="${esc(a)}" aria-label="${esc(T("Убрать расход", "Прибрати видаток", "Remove"))}">✕</button></div>${err(a)}</td></tr>`; };
  function row(r, side, at, c, extra) {
    const two = side === "in", done = r.ops.filter(live), sum = done.reduce((a, o) => a + Number(o.amount), 0), xs = r.xops.filter(live).reduce((a, o) => a + Number(o.amount), 0) + (c.x || []).reduce((a, p) => a + val(p.v), 0), inc = sum + val(c.v), n = two ? 5 : 3, edit = can();
    const open = edit && (extra || !done.length || c.more), cls = Number.isNaN(num(c.v)) || extra && val(c.v) && !c.cp ? " cd-ask" : inc ? (two ? " cd-i" : " cd-o") : "";
    const name = extra ? inp(at, "n", c.name, { txt: 1, l: T("Кто", "Хто", "Who"), ph: two ? T("Кто ещё: первые буквы", "Хто ще: перші літери", "Who else") : T("Кому ещё: первые буквы", "Кому ще: перші літери", "Whom else") }) : `<span title="${esc(r.name)}">${esc(r.name)}</span>`;
    const kind = extra && c.cp && !c.known ? sel(at, "kind", c.kind, ctx.kinds(two ? "in" : "out"), T("Вид операции", "Вид операції", "Kind")) : "";
    const x0 = (c.x || [])[0] || { v: "" };
    let h = `<tr class="cd-r${cls}" data-row="${esc(at)}"><td class="n">${name}${kind}</td><td class="s">${done.map(amt).join(" ")}${open ? inp(at, "v", c.v, { l: (two ? T("Приход", "Надходження", "In") : T("Расход", "Видаток", "Out")) + ", " + (r.name || "") }) : ""}</td>
      ${two ? `<td class="s">${r.point ? (edit ? inp(at + "|x0", "v", x0.v, { l: T("Расход из выручки", "Видаток з виручки", "Paid from takings") + ", " + r.name }) : xs ? F(xs) : "") : ""}</td><td class="s l${inc - xs < 0 ? " neg" : ""}">${r.point && (xs || r.xops.length) ? F(inc - xs) : ""}</td>` : ""}
      <td class="c">${done.length ? done.map((o) => src(o)).join(" ") : open && !extra ? `<button type="button" class="cd-b" data-hide="${esc(side + r.key)}" title="${esc(T("Сегодня не нужна", "Сьогодні не потрібен", "Not today"))}" aria-label="${esc(T("Убрать на сегодня", "Прибрати на сьогодні", "Hide today"))}: ${esc(r.name)}">✕</button>` : ""}${done.length && edit && !c.more ? `<button type="button" class="cd-b" data-plus="${esc(at)}" title="${esc(T("Ещё одна сумма", "Ще одна сума", "One more sum"))}">+</button>` : ""}</td></tr>`;
    if (err(at + "|v") || err(at)) h += `<tr class="cd-sub cd-ask"><td colspan="${n}">${err(at + "|v")}${err(at)}</td></tr>`;
    r.ops.filter((o) => o.src === "wait" || !live(o) || (!two && live(o))).forEach((o) => { const a = acts(o), m = [o.purpose, o.comment, o.via].filter(Boolean).join(" · "); if (a || m || !live(o)) h += `<tr class="cd-sub${live(o) ? "" : " cd-x"}"><td colspan="${n}"><div class="cd-f">${live(o) ? "" : amt(o)}<span class="cd-m">${esc(m)}</span>${live(o) ? "" : src(o)}${a}</div></td></tr>`; });
    r.xops.forEach((o) => { h += `<tr class="cd-sub${live(o) ? "" : " cd-x"}"><td colspan="${n}"><div class="cd-f"><i>${esc(T("Расход:", "Видаток:", "Cost:"))}</i>${amt(o)}<span class="cd-m">${esc(xWhat(o))}</span>${src(o)}${acts(o)}</div></td></tr>`; });
    (c.x || []).forEach((p, j) => { if (p.v || p.k || j) h += xRow(at, p, j, j === c.x.length - 1, n); });
    return h;
  }
  const oneX = (c, side) => row({ name: c.name || "", key: "", ops: [], xops: [], t: {} }, side, "x:" + c.id, c, 1);
  function drvRow(r) {
    const c = peekD(r.key), at = "d|" + r.key, edit = can(), L = r.ops.filter(live), took = L.filter((o) => o.direction === "out"), back = L.filter((o) => o.direction === "in"), left = Number(r.p.left || 0) + val(c.took) - val(c.back) - (c.c || []).filter((x) => x.k !== "supplier").reduce((a, x) => a + val(x.v), 0);
    const rep = r.costs.filter(live).reduce((a, x) => a + Number(x.amount), 0) + r.xops.filter(live).reduce((a, o) => a + Number(o.amount), 0) + costSum(c), sum = (L1) => L1.map(amt).join(" ");
    let h = `<tr class="cd-r${took.length || val(c.took) ? " cd-o" : ""}" data-row="${esc(at)}"><td class="n"><span title="${esc(r.name)}">${esc(r.name)}</span></td><td class="s">${sum(took)}${edit && (!took.length || c.more) ? inp(at, "took", c.took, { l: T("Взял", "Взяв", "Took") + ", " + r.name }) : ""}</td>
      <td class="s">${rep ? F(rep) : ""}${edit ? `<button type="button" class="cd-b" data-cost="${esc(r.key)}">+ ${esc(T("чек", "чек", "receipt"))}</button>` : ""}</td><td class="s">${sum(back)}${edit && !back.length ? inp(at, "back", c.back, { l: T("Вернул", "Повернув", "Returned") + ", " + r.name }) : ""}</td><td class="s l${left < -0.004 ? " neg" : ""}">${F(left)}</td></tr>`;
    if (err(at + "|took") || err(at + "|back")) h += `<tr class="cd-sub cd-ask"><td colspan="5">${err(at + "|took")}${err(at + "|back")}</td></tr>`;
    r.ops.filter((o) => o.direction === "out" || !live(o) || o.src === "wait").forEach((o) => { h += `<tr class="cd-sub${live(o) ? "" : " cd-x"}"><td colspan="5"><div class="cd-f"><i>${esc(o.direction === "out" ? T("Взял:", "Взяв:", "Took:") : T("Вернул:", "Повернув:", "Returned:"))}</i>${amt(o)}${src(o)}${acts(o)}${live(o) && edit && o.direction === "out" && !c.more ? `<button type="button" class="cd-b" data-plusd="${esc(r.key)}">${esc(T("взял ещё", "взяв ще", "took more"))}</button>` : ""}</div></td></tr>`; });
    r.xops.forEach((o) => { h += `<tr class="cd-sub${live(o) ? "" : " cd-x"}"><td colspan="5"><div class="cd-f"><i>${esc(T("Заплатил поставщику:", "Заплатив постачальнику:", "Paid supplier:"))}</i>${amt(o)}<span class="cd-m">${esc(o.counterparty || "")}</span>${src(o)}${acts(o)}</div></td></tr>`; });
    const veh = (id) => (D.vehicles.find((v) => String(v.id) === String(id)) || {}).name, rt = (id) => (D.routes.find((v) => String(v.id) === String(id)) || {}).name;
    r.costs.forEach((x) => { h += `<tr class="cd-sub${live(x) ? "" : " cd-x"}"><td colspan="5"><div class="cd-f"><i>${esc(COST[x.kind])}:</i><b class="num">${F(Number(x.amount))}</b><span class="cd-m">${esc([x.liters ? Number(x.liters) + " " + T("л", "л", "l") : "", veh(x.vehicle_id), rt(x.route_id), x.note].filter(Boolean).join(" · "))}</span>${x.photo ? `<button type="button" class="cd-b" data-ph="${x.id}">${esc(T("чек", "чек", "receipt"))}</button>` : `<span class="cf-src">${esc(T("без чека", "без чека", "no receipt"))}</span>`}${live(x) && edit ? `<button type="button" class="cd-b" data-cdel="${x.id}" aria-label="${esc(T("Убрать чек", "Прибрати чек", "Remove"))}">✕</button>` : ""}</div></td></tr>`; });
    (c.c || []).forEach((x, j) => { const a = at + "|c" + j; h += `<tr class="cd-sub cd-new${cBad(x) ? " cd-ask" : ""}" data-row="${esc(a)}"><td colspan="5"><div class="cd-f">${sel(a, "k", x.k, Object.entries(COSTN), T("На что", "На що", "What for"))}${inp(a, "v", x.v, { l: T("Сумма", "Сума", "Sum"), ph: T("Сумма", "Сума", "Sum"), cls: "s" })}${x.k === "fuel" ? inp(a, "l", x.l, { l: T("Литры", "Літри", "Litres"), ph: T("литры", "літри", "litres"), cls: "q" }) : ""}
        ${x.k === "supplier" ? inp(a, "p", x.p, { txt: 1, l: PK.supplier, ph: T("Поставщик: название", "Постачальник: назва", "Supplier") }) : sel(a, "veh", x.veh, D.vehicles.map((v) => [v.id, v.name]), T("Машина", "Машина", "Vehicle")) + sel(a, "rt", x.rt, D.routes.map((v) => [v.id, v.name]), T("Маршрут", "Маршрут", "Route"))}
        ${inp(a, "note", x.note, { txt: 1, l: T("Пояснение", "Пояснення", "Note"), ph: x.k === "supplier" || x.photo ? T("Примечание", "Примітка", "Note") : T("Пояснение, если чека нет", "Пояснення, якщо чека немає", "Why no receipt"), max: 300 })}${x.k === "supplier" ? "" : `<button type="button" class="cd-b${x.photo ? " ok" : ""}" data-shot="${esc(a)}">${x.photo ? "✓ " : ""}${esc(T("фото чека", "фото чека", "receipt photo"))}</button>`}<button type="button" class="cd-b" data-coff="${esc(a)}" aria-label="${esc(T("Убрать", "Прибрати", "Remove"))}">✕</button></div>${err(a)}</td></tr>`; });
    return h;
  }
  const add1 = (at, ph, n = 5) => `<tr class="cd-r cd-add"><td class="n" colspan="${n}">${inp(at, "n", "", { txt: 1, l: ph, ph })}</td></tr>`;
  const shell = () => { const ds = ctx.desks().filter((d) => d.active); return `<div class="page-head fade-in cash-head"><div><h1 class="page-title">${esc(T("Касса на день", "Каса на день", "Cash day"))}</h1></div>
      <div class="cash-acts"><div class="cd-seg cd-tab" role="group"><button type="button" data-tab="day" class="${tab === "day" ? "on" : ""}">${esc(T("День", "День", "Day"))}</button><button type="button" data-tab="rep" class="${tab === "rep" ? "on" : ""}">${esc(T("Отчёт по водителям", "Звіт за водіями", "Drivers report"))}</button></div><a class="btn jb jb-wide" href="#/cash">${esc(T("Журнал", "Журнал", "Journal"))}</a>${ctx.maxBtn()}</div></div>
      ${tab === "day" ? `<div class="cd-bar"><select id="cdDesk" class="sel-sm" data-native aria-label="${esc(T("Касса", "Каса", "Desk"))}">${ds.map((d) => `<option value="${esc(d.id)}"${d.id === desk ? " selected" : ""}>${esc(d.name)}</option>`).join("")}</select>
        <span class="cd-days">${[6, 5, 4, 3, 2, 1, 0].map((n) => shift(isoToday(), -n)).map((d) => `<button type="button" data-day="${d}" class="${d === day ? "on" : ""}">${WD[dowOf(d)]} ${dm(d)}</button>`).join("")}</span><input type="date" id="cdDay" class="input" value="${day}" max="${isoToday()}" aria-label="${esc(T("Дата", "Дата", "Date"))}">
        ${can() ? `<button type="button" class="btn btn-sm" id="cdTpl">${esc(T("Постоянные строки", "Постійні рядки", "Regular lines"))}</button>` : ""}<button type="button" class="btn btn-sm btn-primary" id="cdPost" disabled>${esc(T("Записать", "Записати", "Save"))}</button></div>
      <div class="cd-tot card" id="cdTot" aria-live="polite"></div><div class="cd-say" id="cdSay" role="status" aria-live="polite"></div><div class="cd-main" id="cdMain"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>` : `<div id="cdRep"></div>`}`; };
  const HELP = () => can() ? T("Впишите сумму и нажмите Enter: курсор пойдёт к следующей строке. Расход, который продавец выдал из выручки, вписывайте рядом. Можно считать прямо в ячейке: 6200+150.", "Впишіть суму й натисніть Enter: курсор піде до наступного рядка. Видаток, який продавець видав з виручки, вписуйте поруч. Можна рахувати просто в клітинці: 6200+150.", "Type a sum and press Enter to go to the next line. 6200+150 works too.") : T("Только просмотр.", "Лише перегляд.", "View only.");
  let sayT = null;
  const say = (x, c) => { const e = $("#cdSay"); if (!e) return; clearTimeout(sayT); e.className = "cd-say" + (c ? " " + c : ""); e.textContent = x || HELP(); if (x && c !== "e") sayT = setTimeout(() => say(), 12000); };
  function draw(focus) {
    const m = $("#cdMain"); if (!m || !D) return; const S = st(), V = build(), edit = can(); hide();
    const th = (L) => `<thead><tr>${L.map(([n, c]) => `<th class="${c}">${esc(n)}</th>`).join("")}</tr></thead>`;
    const move = V.move.length ? `<div class="cd-note">${esc(T("Перемещения и банк за день", "Переміщення та банк за день", "Transfers and bank"))}: ${V.move.map((o) => `${o.direction === "in" ? "+" : "−"}${F(Number(o.amount))} ${esc(o.counterparty || ctx.KIND_NAME[o.kind] || "")}`).join("; ")}</div>` : "";
    m.innerHTML = `<section class="card cd-c"><table class="cd-t cd-in">${th([[T("Приход: от кого", "Надходження: від кого", "In: from"), "n"], [T("Приход", "Надходження", "In"), "s"], [T("Расход", "Видаток", "Out"), "s"], [T("Сдаёт", "Здає", "Hands in"), "s"], ["", "c"]])}<tbody>${V.inn.map((r) => row(r, "in", "in|" + r.key, peek("in|" + r.key))).join("")}${S.xin.map((c) => oneX(c, "in")).join("")}${edit ? add1("+in", T("Кто ещё: первые буквы", "Хто ще: перші літери", "Who else")) : ""}</tbody></table>${move}</section>
      <div class="cd-right"><section class="card cd-c"><table class="cd-t cd-dr">${th([[T("Водители и подотчёт", "Водії та підзвіт", "Drivers"), "n"], [T("Взял", "Взяв", "Took"), "s"], [T("Отчитался", "Відзвітував", "Reported"), "s"], [T("Вернул", "Повернув", "Returned"), "s"], [T("Должен", "Винен", "Owes"), "s"]])}<tbody>${V.drv.map(drvRow).join("")}${edit ? add1("+drv", T("Ещё водитель: первые буквы", "Ще водій: перші літери", "Another driver")) : ""}</tbody></table></section>
      <section class="card cd-c"><table class="cd-t cd-out">${th([[T("Остальные расходы: кому", "Інші видатки: кому", "Other costs: to"), "n"], [T("Расход", "Видаток", "Out"), "s"], ["", "c"]])}<tbody>${V.out.map((r) => row(r, "out", "out|" + r.key, peek("out|" + r.key))).join("")}${S.xout.map((c) => oneX(c, "out")).join("")}${edit ? add1("+out", T("Кому ещё: первые буквы", "Кому ще: перші літери", "Whom else"), 3) : ""}</tbody></table></section></div>`;
    tot(); if (focus) { const e = field(focus[0], focus[1]); if (e) { e.focus(); if (e.select) e.select(); e.scrollIntoView({ block: "nearest" }); } }
  }
  const field = (at, k) => $$("#cdMain [data-k]").find((e) => e.dataset.at === at && e.dataset.k === k);
  function tot() {
    const box = $("#cdTot"); if (!box) return; const L = D.ops.filter(live), s = (f) => L.filter(f).reduce((a, o) => a + Number(o.amount), 0), C = collect();
    const i0 = s((o) => o.direction === "in"), o0 = s((o) => o.direction === "out"), wi = s((o) => o.src === "wait" && o.direction === "in"), wo = s((o) => o.src === "wait" && o.direction === "out");
    const ni = C.ops.reduce((a, x) => a + (x.data.in || 0), 0), no = C.ops.reduce((a, x) => a + (x.data.out || 0), 0), op = Number(D.opening), bf = Number(D.before || 0);
    const w = wi || wo || bf ? `<span class="cd-w">${esc(T("Из них ждут 1С", "З них чекають 1С", "Waiting for 1C"))}: ${wi ? "+" + F(wi) : ""} ${wo ? "−" + F(wo) : ""}${bf ? " · " + esc(T("раньше", "раніше", "earlier")) + ": " + (bf < 0 ? "−" : "+") + F(Math.abs(bf)) : ""}</span>` : "";
    box.innerHTML = `<span>${esc(T("Начало", "Початок", "Opening"))} <b class="num">${F(op)}</b></span><span>${esc(T("Приход", "Надходження", "In"))} <b class="num in-text">${F(i0 + ni)}</b></span><span>${esc(T("Расход", "Видаток", "Out"))} <b class="num out-text">${F(o0 + no)}</b></span><span>${esc(T("Остаток", "Залишок", "Balance"))} <b class="num">${F(op + bf + i0 + ni - o0 - no)}</b></span>${w}`;
    const n = C.ops.length + C.costs.length, b = $("#cdPost"); if (b) { b.disabled = busy || !(n || C.bad.length); b.textContent = n ? T("Записать", "Записати", "Save") + ": " + n : T("Записать", "Записати", "Save"); }
  }

  /* ---------- загрузка ---------- */
  async function load(focus) {
    const my = ++seq; let r = null; try { r = await Api.rpc("cash_day", { p: { action: "load", desk, day } }); } catch (e) { if (my === seq && $("#cdMain")) $("#cdMain").innerHTML = `<div class="card empty">${esc(errT(e))}</div>`; return; }
    if (my !== seq || !$("#cdMain")) return; D = r; draw(focus); say();
    if (D.ledger !== "1c") { $$("#cdMain input, #cdMain button").forEach((e) => { e.disabled = true; }); say(T("Эту кассу уже ведёт Адонай: пока вносите её ордера в журнале.", "Цю касу вже веде Адонай: поки вносьте її ордери в журналі.", "This desk is kept in Adonai: use the journal for now."), "w"); }
  }
  async function render(main) {
    main.innerHTML = shell();
    try { await ctx.loadDesks(); } catch (e) { toast(errT(e)); }
    const ds = ctx.desks().filter((d) => d.active); if (!$(".cash-head")) return;
    if (!ds.some((d) => d.id === desk)) { let s = ""; try { s = localStorage.getItem("cd.desk") || ""; } catch (_) { s = ""; } const one = ctx.oneDesk(); desk = (ds.find((d) => d.id === (one || s)) || ds.find((d) => d.is_main) || ds[0] || {}).id || ""; }
    main.innerHTML = shell(); wire(main); ctx.maxWire();
    if (!desk) { main.insertAdjacentHTML("beforeend", `<div class="card empty">${esc(T("Нет касс, к которым у вас есть доступ.", "Немає кас, до яких у вас є доступ.", "No desks available."))}</div>`); return; }
    if (tab === "rep") return report(); say(); await load();
  }

  /* ---------- запись ---------- */
  async function post() {
    if (busy) return; const S = st(), my = desk + "|" + day; S.err = {}; const C = collect();
    if (C.bad.length) {
      C.bad.forEach((a) => { const last = a.split("|").pop(); S.err[a.replace(/\|(n|k|v)$/, "|v")] = last === "n" ? T("Выберите, от кого или кому, из списка.", "Виберіть, від кого чи кому, зі списку.", "Choose who from the list.") : last === "k" ? T("Выберите вид операции.", "Виберіть вид операції.", "Choose the kind.") : /^x\d/.test(last) ? T("Впишите сумму и выберите, на что расход и кому.", "Впишіть суму і виберіть, на що видаток і кому.", "Fill in what the cost is for.") : /^c\d/.test(last) ? T("Нужны сумма и фото чека или пояснение, почему его нет. Для поставщика выберите его из списка.", "Потрібні сума і фото чека або пояснення, чому його немає. Для постачальника виберіть його зі списку.", "Add the sum and a receipt or a note.") : T("Здесь не сумма. Пишите цифрами, например 1250,50.", "Тут не сума. Пишіть цифрами, наприклад 1250,50.", "Not a sum."); });
      draw(); const e = $(".cd-err"); if (e) e.scrollIntoView({ block: "center" }); say(T("Поправьте отмеченные строки, потом записывайте.", "Виправте позначені рядки, потім записуйте.", "Fix the marked lines first."), "w"); return;
    }
    if (!C.ops.length && !C.costs.length) return; busy = true; tot(); let n = 0, wait = 0, pair = 0, bad = 0; const done = new Set();
    try {
      for (let i = 0; i < C.ops.length; i += 50) {
        const part = C.ops.slice(i, i + 50), r = await Api.rpc("cash_fast", { p: { action: "post", rows: part.map((x) => ({ id: x.id, data: x.data })) } });
        if (r.low) { bad += part.length; part.forEach((x) => { S.err[x.ref] = T("В кассе не хватает денег на этот расход.", "У касі не вистачає грошей на цей видаток.", "Not enough money in the desk."); }); continue; }
        (r.rows || []).forEach((x) => { const o = part.find((z) => z.id === x.id); if (!o) return; if (x.err) { bad++; S.err[o.ref] = errT({ message: x.err }); } else { n++; done.add(x.id); } }); wait += r.wait || 0; pair += r.paired || 0;
      }
      for (const c of C.costs) { try { await Api.rpc("cash_day", { p: c.p }); n++; done.add(c.x.id); } catch (e) { bad++; S.err[c.at] = errT(e); } }
    } catch (e) { bad++; say(errT(e), "e"); }
    clean(S, done); busy = false; if (desk + "|" + day !== my || !$("#cdMain")) return;
    await load(); if (n || bad) say((n ? T("Записано", "Записано", "Saved") + ": " + n + ". " : "") + (wait - pair > 0 ? T("Ждут такие же из один-эс", "Чекають на такі самі з один-ес", "Waiting for 1C") + ": " + (wait - pair) + ". " : "") + (pair ? T("Уже слились", "Уже з’єдналися", "Joined") + ": " + pair + ". " : "") + (bad ? T("Не записалось: {n}, причина у строки.", "Не записалося: {n}, причина біля рядка.", "Not saved: {n}.").replace("{n}", bad) : ""), bad ? "e" : "ok");
  }
  // записанное убираем из недописанного; ключ следующей суммы новый
  function clean(S, done) {
    const cell = (c) => { if (done.has(c.id)) { c.id = uid(); c.v = ""; c.c = ""; c.more = 0; } c.x = (c.x || []).filter((p) => !done.has(p.id)); };
    Object.values(S.r).forEach(cell); ["xin", "xout"].forEach((k) => { S[k] = S[k].filter((c) => !done.has(c.id)); S[k].forEach(cell); });
    Object.values(S.d).forEach((r) => { if (done.has(r.id)) { r.id = uid(); r.took = ""; r.more = 0; } if (done.has(r.bid)) { r.bid = uid(); r.back = ""; } r.c = r.c.filter((x) => !done.has(x.id)); });
  }

  /* ---------- подсказка имён ---------- */
  const hide = () => { if (pop) { pop.remove(); pop = null; } sug = null; };
  function show(e, L, pick) {
    hide(); if (!L.length) return; sug = { e, L, at: 0, pick }; pop = document.createElement("div"); pop.className = "cf-pop"; pop.setAttribute("role", "listbox"); document.body.appendChild(pop);
    pop.innerHTML = L.map((o, i) => `<button type="button" tabindex="-1" role="option" data-o="${i}" class="${i ? "" : "on"}"><span>${esc(o.name)}</span><i>${esc(o.sub || "")}</i></button>`).join("");
    const a = e.getBoundingClientRect(); pop.style.minWidth = Math.max(230, a.width) + "px"; pop.style.left = Math.max(6, Math.min(a.left, innerWidth - pop.offsetWidth - 6)) + "px"; pop.style.top = (a.bottom + pop.offsetHeight + 8 > innerHeight && a.top > pop.offsetHeight + 8 ? a.top - pop.offsetHeight - 2 : a.bottom + 2) + "px";
    pop.onmousedown = (x) => { x.preventDefault(); const b = x.target.closest("[data-o]"); if (b) pick(L[+b.dataset.o]); };
  }
  let qn = 0, qt = null;
  const find = (e, f) => { const q = e.value.trim(), my = ++qn; clearTimeout(qt); if (!q) return hide(); qt = setTimeout(async () => { let L = []; try { L = await ctx.findCp(q); } catch (_) { L = []; } if (my === qn && e.isConnected && document.activeElement === e) f((L || []).slice(0, 30)); }, 180); };
  const plain = (L) => L.map((c) => ({ id: c.id, name: c.name, sub: c.sub, kind: c.kind }));
  async function pickNew(side, c) {
    const S = st(), key = String(c.id), V = build(), have = (side === "in" ? V.inn : V.out).find((r) => r.key === key); hide();
    if (have) { if (have.ops.some(live)) cellOf(side + "|" + key).more = 1; return draw([side + "|" + key, "v"]); }
    const t = D.tpl.find((x) => x.side === side && x.key === key); if (t) { cellOf(side + "|" + key).pin = 1; delete S.hide[side + key]; return draw([side + "|" + key, "v"]); }
    const n = { id: uid(), v: "", x: [], cp: c.id, name: c.name, kind: "", known: 0 }; S[side === "in" ? "xin" : "xout"].push(n); draw(["x:" + n.id, "v"]);
    let h = null; try { h = ((await Api.rpc("cash_fast", { p: { action: "hint", cp: key } })) || {})[side] || {}; } catch (_) { h = {}; }
    const L = ctx.kinds(side).map((x) => x[0]), by = { in: { shop: "retail", buyer: "buyer" }, out: { supplier: "supplier", budget: "other_out" } }[side][c.kind] || "";
    n.kind = L.includes(h.kind) ? h.kind : by; n.known = n.kind ? 1 : 0; n.item = h.item || ""; n.dept = h.dept || ""; if (!$("#cdMain")) return;
    // человек уже печатает дальше: возвращаем и набранное, и место курсора, иначе следующая цифра затрёт предыдущую
    const f = document.activeElement, was = f && f.dataset && f.dataset.at ? [f.dataset.at, f.dataset.k, f.value, f.selectionStart, f.selectionEnd] : null; draw(was);
    const g = was && field(was[0], was[1]); if (!g || g.tagName !== "INPUT") return; if (g.value !== was[2]) g.value = was[2]; try { g.setSelectionRange(was[3], was[4]); } catch (_) { /* поле без выделения */ } if (["n", "p"].includes(was[1]) && was[2]) onInput({ target: g });
  }
  const people = (q) => D.people.filter((p) => nm(p.counterparty).includes(nm(q))).sort((a, b) => (b.driver ? 1 : 0) - (a.driver ? 1 : 0)).slice(0, 30).map((p) => ({ name: p.counterparty, sub: (p.driver ? T("водитель", "водій", "driver") : T("подотчёт", "підзвіт", "advances")) + (Number(p.left) ? " · " + F(Number(p.left)) : ""), p }));
  const pickDrv = (o) => { hide(); const k = o.p ? o.p.pk : "n:" + nm(o.name), r = drvOf(k); r.name = o.name; delete st().hide["adv" + k]; draw(["d|" + k, "took"]); };

  /* ---------- ввод ---------- */
  const X = (at) => { const m = at.match(/^(.*)\|x(\d+)$/); if (!m) return null; const c = cellOf(m[1]); c.x = c.x || []; const j = +m[2]; if (!c.x[j]) c.x[j] = { id: uid(), v: "" }; return { c, j, p: c.x[j], at: m[1] }; };
  const Y = (at) => { const m = at.match(/^d\|(.*)\|c(\d+)$/); return m ? { r: drvOf(m[1]), j: +m[2], x: drvOf(m[1]).c[+m[2]], key: m[1] } : null; };
  function onInput(e) {
    const { at, k } = e.target.dataset, v = e.target.value; if (!at) return; const S = st(); if (S.err) { const a = at + "|v"; delete S.err[at]; delete S.err[a]; }
    if (at[0] === "+") { if (at === "+drv") { const L = people(v); return v.trim() ? show(e.target, [...L, ...(L.some((o) => nm(o.name) === nm(v)) || v.trim().length < 3 ? [] : [{ name: v.trim(), sub: T("новый, в один-эс такого ещё не было", "новий, в один-ес такого ще не було", "new") }])], pickDrv) : hide(); } const side = at.slice(1); return find(e.target, (L) => show(e.target, plain(L), (c) => pickNew(side, c))); }
    const y = Y(at), x = !y && X(at);
    if (y) { if (!y.x) return; if (k === "p") { y.x.p = v; y.x.cp = ""; find(e.target, (L) => show(e.target, plain(L), (c) => { y.x.p = c.name; y.x.cp = c.id; hide(); draw([at, "note"]); })); } else y.x[k] = v; mark(e.target); return tot(); }
    if (x) {
      if (k === "p") { x.p.p = v; x.p.cp = ""; const t = rowT(x.at); if (x.p.k === "salary") { const L = D.sellers.filter((s) => nm(s.dept) === nm(t.dept_name)), all = [...L, ...D.sellers.filter((s) => !L.includes(s))], seen = new Set(); show(e.target, all.filter((s) => nm(s.counterparty).includes(nm(v)) && !seen.has(s.key) && seen.add(s.key)).slice(0, 12).map((s) => ({ name: s.counterparty, id: s.key, sub: s.dept })), (c) => { x.p.p = c.name; x.p.cp = c.id; next(x.at); }); } else find(e.target, (L) => show(e.target, plain(L), (c) => { x.p.p = c.name; x.p.cp = c.id; next(x.at); })); }
      else x.p[k] = v;
      if (k === "v" && !x.j) { if (!v && x.c.x.length === 1 && !x.p.k) x.c.x = []; sub(x.at, x.c, e.target); } mark(e.target); return tot();
    }
    if (at.startsWith("d|")) { drvOf(at.slice(2))[k] = v; mark(e.target); return tot(); }
    const c = cellOf(at); if (k === "n") { c.name = v; c.cp = ""; find(e.target, (L) => show(e.target, plain(L), (z) => { const S1 = st(), side = S1.xin.includes(c) ? "in" : "out"; S1[side === "in" ? "xin" : "xout"] = S1[side === "in" ? "xin" : "xout"].filter((q) => q !== c); pickNew(side, z); })); } else c[k] = v;
    mark(e.target); tot();
  }
  const rowT = (at) => { const V = build(), r = V.inn.find((x) => "in|" + x.key === at); return (r && r.t) || {}; };
  // строка под точкой появляется сразу, а курсор остаётся в ячейке суммы
  function sub(at, c, keep) {
    const tr = keep.closest("tr"); $$("#cdMain tr[data-row]").filter((x) => x.dataset.row.startsWith(at + "|x")).forEach((x) => x.remove());
    let ref = tr; while (ref.nextElementSibling && ref.nextElementSibling.classList.contains("cd-sub")) ref = ref.nextElementSibling;
    const h = (c.x || []).map((p, j) => (p.v || p.k || j ? xRow(at, p, j, j === c.x.length - 1, 5) : "")).join(""); if (h) ref.insertAdjacentHTML("afterend", h);
  }
  function mark(e) {
    const tr = e.closest("tr"), at = e.dataset.at, y = Y(at), x = !y && X2(at); if (y && y.x) tr.classList.toggle("cd-ask", !!cBad(y.x) || Number.isNaN(num(y.x.v))); else if (x && tr.classList.contains("cd-sub")) tr.classList.toggle("cd-ask", !!xBad(x));
    const base = at.replace(/\|x\d+$/, ""), V = $("#cdMain") && !y && !at.startsWith("d|") ? build() : null, r = V && V.inn.find((q) => "in|" + q.key === base), m = $$("#cdMain tr.cd-r").find((q) => q.dataset.row === base);
    if (r && m) { const c = peek(base), s = r.ops.filter(live).reduce((a, o) => a + Number(o.amount), 0) + val(c.v), xs = r.xops.filter(live).reduce((a, o) => a + Number(o.amount), 0) + (c.x || []).reduce((a, p) => a + val(p.v), 0), l = $("td.l", m); m.classList.toggle("cd-i", !!s); m.classList.toggle("cd-ask", Number.isNaN(num(c.v))); if (l) { l.textContent = r.point && xs ? F(s - xs) : ""; l.classList.toggle("neg", s - xs < 0); } }
    if (at.startsWith("d|")) { const k = at.slice(2).replace(/\|c\d+$/, ""), d = build().drv.find((q) => q.key === k), dm1 = $$("#cdMain tr.cd-r").find((q) => q.dataset.row === "d|" + k), c = peekD(k); if (d && dm1) { const l = $("td.l", dm1); l.textContent = F(Number(d.p.left || 0) + val(c.took) - val(c.back) - c.c.filter((z) => z.k !== "supplier").reduce((a, z) => a + val(z.v), 0)); } }
  }
  const X2 = (at) => { const m = at.match(/^(.*)\|x(\d+)$/); return m ? (peek(m[1]).x || [])[+m[2]] || (([...st().xin, ...st().xout].find((r) => "x:" + r.id === m[1]) || {}).x || [])[+m[2]] : null; };
  // дальше: сумма следующей строки того же столбца
  function step(e, d) { const k = e.dataset.k, tb = e.closest("tbody"), L = $$(`input[data-k="${k}"]`, tb).filter((x) => !x.closest(".cd-sub") && /\|x0$/.test(x.dataset.at) === /\|x0$/.test(e.dataset.at)), n = L[L.indexOf(e) + d]; if (n) { n.focus(); n.select(); n.scrollIntoView({ block: "nearest" }); return true; } if (d > 0) { const a = $(".cd-add input", tb); if (a) { a.focus(); a.scrollIntoView({ block: "nearest" }); } } return false; }
  function next(at) { hide(); draw(); const e = field(at, "v"); if (e) { if (!step(e, 1)) return; } else { const a = $("#cdMain .cd-in .cd-add input"); if (a) a.focus(); } }
  function onKey(e) {
    const t0 = e.target, { at, k } = t0.dataset || {}; if (!at || t0.tagName !== "INPUT") return;
    if (sug && sug.e === t0) { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sug.at = (sug.at + (e.key === "ArrowDown" ? 1 : sug.L.length - 1)) % sug.L.length; $$("button", pop).forEach((b, i) => { b.classList.toggle("on", i === sug.at); if (i === sug.at) b.scrollIntoView({ block: "nearest" }); }); return; } if (e.key === "Enter" || e.key === "Tab" && t0.value.trim()) { e.preventDefault(); return sug.pick(sug.L[sug.at]); } if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return hide(); } }
    const main = !t0.closest(".cd-sub") && ["v", "took", "back"].includes(k);
    if (main && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); return step(t0, e.key === "ArrowDown" ? 1 : -1); }
    if (e.key !== "Enter") return; e.preventDefault();
    if (at[0] === "+") { if (!t0.value.trim() && at === "+in") { const o = $("#cdMain .cd-dr input"); if (o) o.focus(); } return; }
    if (Number.isNaN(num(t0.value)) && (main || k === "v")) { say(T("Здесь не сумма. Пишите цифрами, например 1250,50 или 6200+150.", "Тут не сума. Пишіть цифрами, наприклад 1250,50 або 6200+150.", "Not a sum."), "w"); return t0.select(); }
    const m = at.match(/^(.*)\|x(\d+)$/); if (m && val(t0.value) && k === "v") { const p = X(at).p; norm(t0); const b = $$("#cdMain [data-seg]").filter((x) => x.dataset.seg === at), on = b.find((x) => x.classList.contains("on")) || b[0]; if (on && !p.k) return on.focus(); }
    if (m) return m[2] === "0" && k === "v" ? step(t0, 1) : next(m[1]);
    if (main) return step(t0, e.shiftKey ? -1 : 1);
    const L = $$("input, select, button.cd-b", t0.closest(".cd-f") || t0.closest("tr")), n = L[L.indexOf(t0) + 1]; if (n) n.focus();
  }
  // 6200+150 после ухода из ячейки превращается в сумму
  function norm(e) { if (!e.dataset || !["v", "took", "back"].includes(e.dataset.k)) return; const v = num(e.value); if (v > 0 && /[+\-]/.test(e.value.trim().slice(1))) { e.value = dec(v); onInput({ target: e }); } }
  async function shot(at) { const y = Y(at); if (!y || !y.x) return; try { const p = await ctx.photo(); if (p) { y.x.photo = p; draw(); } } catch (_) { toast(ERR.bad_image); } }
  async function sign(r) {
    const o = D.ops.find((x) => ref(x) === r); if (!o) return; const img = await ctx.signPad(T("Получил деньги", "Отримав гроші", "Received the money") + " · " + (o.no || "") + " · " + F(Number(o.amount))); if (!img) return;
    try { if (o.op) await Api.rpc("cash_op_sign", { p: { op: o.op, role: "party", image: img } }); else await Api.rpc("cash_wait", { p: { action: "sign", id: o.wait, role: "party", image: img } }); toast(T("Подпись сохранена", "Підпис збережено", "Signature saved")); await load(); } catch (e) { toast(errT(e)); }
  }
  const newCost = (key) => { const r = drvOf(key), p = D.people.find((x) => x.pk === key) || {}, l = r.c[r.c.length - 1] || {}; r.name = r.name || p.counterparty || (build().drv.find((x) => x.key === key) || {}).name; r.c.push({ id: uid(), k: "fuel", v: "", l: "", veh: l.veh || p.vehicle || "", rt: l.rt || p.route || "", note: "" }); draw(["d|" + key + "|c" + (r.c.length - 1), "v"]); };
  function wire(main) {
    const box = $("#cdMain");
    $$("[data-tab]", main).forEach((b) => { b.onclick = () => { if (b.dataset.tab === tab) return; tab = b.dataset.tab; render(main); }; });
    if (tab !== "day") return;
    $("#cdDesk").onchange = (e) => { desk = e.target.value; try { localStorage.setItem("cd.desk", desk); } catch (_) { /* забудет, не страшно */ } hide(); load(); };
    const go = (d) => { if (!/^\d{4}-\d\d-\d\d$/.test(d) || d > isoToday() || d === day) return; day = d; $("#cdDay").value = d; $$(".cd-days button").forEach((b) => b.classList.toggle("on", b.dataset.day === d)); hide(); load(); };
    $(".cd-days").onclick = (e) => { const b = e.target.closest("[data-day]"); if (b) go(b.dataset.day); }; $("#cdDay").onchange = (e) => go(e.target.value);
    if ($("#cdTpl")) $("#cdTpl").onclick = rows; $("#cdPost").onclick = post; if (!can()) $("#cdPost").remove();
    box.addEventListener("input", onInput); box.addEventListener("keydown", onKey); box.addEventListener("focusout", (e) => { norm(e.target); setTimeout(() => { if (sug && document.activeElement !== sug.e) hide(); }, 120); });
    box.addEventListener("change", (e) => { if (e.target.tagName === "SELECT") { onInput(e); const y = Y(e.target.dataset.at); if (e.target.dataset.k === "kind") cellOf(e.target.dataset.at).known = 0; if (y && e.target.dataset.k === "k") { y.x.p = ""; y.x.cp = ""; draw([e.target.dataset.at, "v"]); } } });
    box.addEventListener("click", async (e) => {
      const b = e.target.closest("button"); if (!b || busy) return; const d = b.dataset, S = st();
      if (d.seg) { const x = X(d.seg); if (x.p.k !== d.v) { x.p.k = d.v; x.p.p = ""; x.p.cp = ""; } const L = D.sellers.filter((s) => nm(s.dept) === nm(rowT(x.at).dept_name)); draw([d.seg, d.v === "point" ? "c" : "p"]); if (d.v === "salary" && L.length) { const f = field(d.seg, "p"); if (f) onInput({ target: f }); } return; }
      if (d.more) { const c = cellOf(d.more); c.x.push({ id: uid(), v: "" }); return draw([d.more + "|x" + (c.x.length - 1), "v"]); }
      if (d.xoff) { const x = X(d.xoff); x.c.x.splice(x.j, 1); return draw(); }
      if (d.hide) { S.hide[d.hide] = 1; const side = d.hide.startsWith("in") ? "in" : "out"; delete S.r[side + "|" + d.hide.slice(side.length)]; draw(); return say(T("Строка убрана на сегодня. Насовсем её убирают в «Постоянные строки».", "Рядок прибрано на сьогодні. Назовсім його прибирають у «Постійні рядки».", "Hidden for today.")); }
      if (d.plus) { cellOf(d.plus).more = 1; return draw([d.plus, "v"]); } if (d.plusd) { drvOf(d.plusd).more = 1; return draw(["d|" + d.plusd, "took"]); }
      if (d.cost) return newCost(d.cost); if (d.coff) { const y = Y(d.coff); y.r.c.splice(y.j, 1); return draw(); } if (d.shot) return shot(d.shot); if (d.sg) return sign(d.sg);
      if (d.ph) { try { const r = await Api.rpc("cash_day", { p: { action: "photo", id: Number(d.ph) } }); if (r && r.image) ctx.showPhoto(r.image); } catch (x) { toast(errT(x)); } return; }
      if (d.cdel) { if (!confirm(T("Убрать этот чек? Он останется зачёркнутым.", "Прибрати цей чек? Він залишиться закресленим.", "Remove this receipt?"))) return; try { await Api.rpc("cash_day", { p: { action: "cost_cancel", id: Number(d.cdel) } }); await load(); } catch (x) { toast(errT(x)); } return; }
      if (d.del) { if (!confirm(T("Удалить эту строку? Она останется зачёркнутой.", "Видалити цей рядок? Він залишиться закресленим.", "Delete this line?"))) return; try { await Api.rpc("cash_wait", { p: { action: "cancel", id: Number(d.del) } }); await load(); } catch (x) { toast(errT(x)); } return; }
      if (d.open) { if (d.open[0] === "w") return ctx.openWait(Number(d.open.slice(1)), load); if (ch() && !confirm(T("Ордер откроется в журнале. Недописанные суммы останутся здесь, пока открыт сайт. Перейти?", "Ордер відкриється в журналі. Недописані суми залишаться тут, доки відкрито сайт. Перейти?", "Open in the journal?"))) return; ctx.goDoc(Number(d.open.slice(1)), desk); }
    });
  }

  /* ---------- постоянные строки ---------- */
  function rows() {
    const S = { in: T("Приход", "Надходження", "In"), out: T("Расход", "Видаток", "Out"), adv: T("Водители и подотчёт", "Водії та підзвіт", "Drivers") };
    const body = () => ["in", "adv", "out"].map((s) => { const L = D.tpl.filter((x) => x.side === s); return L.length ? `<div class="d-section">${esc(S[s])}</div><table class="cd-t cd-tp"><thead><tr><th class="n"></th>${WEEK.map((w) => `<th class="q">${WD[w]}</th>`).join("")}<th class="q"></th></tr></thead><tbody>${L.map((x) => `<tr data-s="${s}" data-key="${esc(x.key)}"><td class="n" title="${esc(x.counterparty)}">${esc(x.counterparty)}</td>${WEEK.map((w) => `<td class="q"><input type="checkbox" data-w="${w}"${(x.days || []).includes(w) ? " checked" : ""} aria-label="${esc(x.counterparty)}, ${WD[w]}"></td>`).join("")}<td class="q">${x.own ? `<button type="button" class="cd-b" data-auto title="${esc(T("Снова как в журнале", "Знову як у журналі", "Back to automatic"))}">↺</button>` : ""}</td></tr>`).join("")}</tbody></table>` : ""; }).join("");
    ctx.openDrawer(`<h2 class="d-title">${esc(T("Постоянные строки", "Постійні рядки", "Regular lines"))}</h2><p class="muted">${esc(T("В какие дни строка встаёт сама. Сайт посчитал это по последним шести неделям; поправьте галочки, если нужно иначе.", "У які дні рядок стає сам. Сайт порахував це за останні шість тижнів; виправте позначки, якщо треба інакше.", "Which weekdays each line appears on."))}</p><div id="cdTplB">${body()}</div>`);
    const b = $("#cdTplB"); if (!b) return;
    const save = async (tr, days) => { const x = D.tpl.find((z) => z.side === tr.dataset.s && z.key === tr.dataset.key); try { await Api.rpc("cash_day", { p: { action: "row", desk, side: x.side, key: x.key, name: x.counterparty, days } }); const keep = $("#drawerBody"), top = keep ? keep.scrollTop : 0; await load(); if (b.isConnected) { b.innerHTML = body(); if (keep) keep.scrollTop = top; } } catch (e) { toast(errT(e)); } };
    b.onchange = (e) => { const tr = e.target.closest("tr[data-key]"); if (tr) save(tr, $$("input:checked", tr).map((i) => Number(i.dataset.w))); };
    b.onclick = (e) => { if (e.target.closest("[data-auto]")) save(e.target.closest("tr[data-key]"), null); };
  }

  /* ---------- отчёт по водителям ---------- */
  const R = { from: isoToday().slice(0, 8) + "01", to: isoToday(), all: 0, key: "" };
  async function report() {
    const b = $("#cdRep"); if (!b) return; const my = ++seq;
    b.innerHTML = `<div class="cd-bar"><input type="date" class="input" id="crF" value="${R.from}" max="${isoToday()}" aria-label="${esc(T("С", "З", "From"))}"><input type="date" class="input" id="crT" value="${R.to}" max="${isoToday()}" aria-label="${esc(T("По", "По", "To"))}"><label class="cd-chk"><input type="checkbox" id="crA"${R.all ? " checked" : ""}> ${esc(T("Показать всех подотчётных", "Показати всіх підзвітних", "Show everyone"))}</label></div><div id="crB" class="card cd-c"><div class="sk sk-line"></div><div class="sk sk-line"></div></div><div id="crD"></div>`;
    const re = () => { const f = $("#crF").value, t = $("#crT").value; if (!f || !t || f > t) return; R.from = f; R.to = t; R.all = $("#crA").checked ? 1 : 0; report(); }; ["crF", "crT", "crA"].forEach((i) => { $("#" + i).onchange = re; });
    let r = null; try { r = await Api.rpc("cash_day", { p: { action: "report", desk, from: R.from, to: R.to } }); } catch (e) { if (my === seq && $("#crB")) $("#crB").innerHTML = `<div class="empty">${esc(errT(e))}</div>`; return; } if (my !== seq || !$("#crB")) return;
    const L = r.people.filter((p) => R.all || p.driver), c = (v, k) => `<td class="s${k || ""}">${Number(v) ? F(Number(v)) : ""}</td>`, S = (k) => L.reduce((a, p) => a + Number(p[k]), 0), K = ["opening", "took", "reported", "returned", "closing", "car", "spent"];
    $("#crB").innerHTML = L.length ? `<div class="cd-scr"><table class="cd-t cd-rep"><thead><tr><th class="n">${esc(T("Кто", "Хто", "Who"))}</th>${[T("Был должен", "Був винен", "Owed before"), T("Взял", "Взяв", "Took"), T("Отчитался", "Відзвітував", "Reported"), T("Вернул", "Повернув", "Returned"), T("Должен", "Винен", "Owes"), T("На машину", "На машину", "On vehicle"), T("Все траты", "Усі витрати", "All spending")].map((n) => `<th class="s">${esc(n)}</th>`).join("")}</tr></thead><tbody>${L.map((p) => `<tr class="cd-r cd-p${p.person === R.key ? " on" : ""}" data-p="${esc(p.person)}" tabindex="0"><td class="n" title="${esc(p.name)}">${esc(p.name)}</td>${K.map((k) => c(p[k], k === "closing" ? " l" : "")).join("")}</tr>`).join("")}<tr class="cd-all"><td class="n">${esc(T("Всего", "Разом", "Total"))}</td>${K.map((k) => c(S(k))).join("")}</tr></tbody></table></div>` : `<div class="empty">${esc(R.all ? T("За эти дни никто не брал под отчёт.", "За ці дні ніхто не брав під звіт.", "Nothing for these days.") : T("За эти дни водители ничего не брали. Остальных видно по галочке «Показать всех подотчётных».", "За ці дні водії нічого не брали. Решту видно за позначкою «Показати всіх підзвітних».", "Drivers took nothing these days."))}</div>`;
    const go = (k) => { R.key = R.key === k ? "" : k; $$("#crB tr[data-p]").forEach((x) => x.classList.toggle("on", x.dataset.p === R.key)); person(L.find((p) => p.person === R.key)); };
    $("#crB").onclick = (e) => { const x = e.target.closest("tr[data-p]"); if (x) go(x.dataset.p); }; $("#crB").onkeydown = (e) => { const x = e.key === "Enter" && e.target.closest("tr[data-p]"); if (x) go(x.dataset.p); };
    const p = L.find((x) => x.person === R.key); if (p) person(p); else R.key = "";
  }
  async function person(p) {
    const b = $("#crD"); if (!b) return; if (!p) { b.innerHTML = ""; return; } const my = ++seq; let r = null; try { r = await Api.rpc("cash_day", { p: { action: "report", desk, from: R.from, to: R.to, key: p.person } }); } catch (e) { b.innerHTML = `<div class="card empty">${esc(errT(e))}</div>`; return; } if (my !== seq || !b.isConnected) return;
    const C = r.costs || [], group = (f) => { const m = new Map(); C.forEach((x) => { const k = f(x); if (k) m.set(k, (m.get(k) || 0) + Number(x.amount)); }); return [...m].sort((a, z) => z[1] - a[1]); }, chips = (n, L) => L.length ? `<div class="cd-chips"><b>${esc(n)}</b>${L.map(([k, v]) => `<span>${esc(k)} <b class="num">${F(v)}</b></span>`).join("")}</div>` : "";
    const FROM = { site: T("кассир", "касир", "cashier"), shift: T("водитель", "водій", "driver"), "1c": "1С" };
    b.innerHTML = `<div class="card cd-c"><h2 class="cd-h">${esc(p.name)}</h2>${chips(T("На что", "На що", "By kind"), group((x) => COSTN[x.kind]))}${chips(T("По маршрутам", "За маршрутами", "By route"), group((x) => x.route || (x.kind === "supplier" ? "" : T("без маршрута", "без маршруту", "no route"))))}${chips(T("По машинам", "За машинами", "By vehicle"), group((x) => x.vehicle))}
      <div class="cd-scr"><table class="cd-t cd-rep2"><thead><tr><th class="d">${esc(T("Дата", "Дата", "Date"))}</th><th class="n">${esc(T("На что потратил", "На що витратив", "Spent on"))}</th><th class="s">${esc(T("Сумма", "Сума", "Sum"))}</th><th class="n">${esc(T("Маршрут, машина", "Маршрут, машина", "Route, vehicle"))}</th><th class="d">${esc(T("Внёс", "Вніс", "Entered by"))}</th></tr></thead><tbody>${C.map((x) => `<tr><td class="d">${dm(x.day)}</td><td class="n" title="${esc(x.note || "")}">${esc([COSTN[x.kind], x.liters ? Number(x.liters) + " " + T("л", "л", "l") : "", x.note].filter(Boolean).join(", "))}</td><td class="s">${F(Number(x.amount))}</td><td class="n">${esc([x.route, x.vehicle].filter(Boolean).join(" · "))}</td><td class="d">${esc(FROM[x.src] || "")}${x.photo ? ` <button type="button" class="cd-b" data-ph="${x.id}">${esc(T("чек", "чек", "receipt"))}</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="5" class="faint">${esc(T("Трат за эти дни нет.", "Витрат за ці дні немає.", "No spending."))}</td></tr>`}</tbody></table></div>
      <div class="cd-scr"><table class="cd-t cd-rep2"><thead><tr><th class="d">${esc(T("Дата", "Дата", "Date"))}</th><th class="n">${esc(T("Взял и вернул", "Взяв і повернув", "Took and returned"))}</th><th class="s">${esc(T("Сумма", "Сума", "Sum"))}</th><th class="s">${esc(T("Отчитался", "Відзвітував", "Reported"))}</th></tr></thead><tbody>${(r.orders || []).map((x) => `<tr><td class="d">${esc(ctx.stamp(x.at).slice(0, 5))}</td><td class="n">${esc((x.kind === "accountable" ? T("Взял", "Взяв", "Took") : x.kind === "supplier" ? T("Заплатил поставщику", "Заплатив постачальнику", "Paid supplier") : T("Вернул", "Повернув", "Returned")) + " · " + (x.no || ""))}</td><td class="s">${F(Number(x.amount))}</td><td class="s">${x.rep === null || x.rep === undefined ? "" : F(Number(x.rep))}</td></tr>`).join("") || `<tr><td colspan="4" class="faint">${esc(T("Ордеров за эти дни нет.", "Ордерів за ці дні немає.", "No orders."))}</td></tr>`}</tbody></table></div></div>`;
    b.onclick = async (e) => { const x = e.target.closest("[data-ph]"); if (!x) return; try { const q = await Api.rpc("cash_day", { p: { action: "photo", desk, id: Number(x.dataset.ph) } }); if (q && q.image) ctx.showPhoto(q.image); } catch (y) { toast(errT(y)); } }; b.scrollIntoView({ block: "nearest" });
  }
  return { render, dirty: ch };
};
