/* «Личная карта»: рабочие расходы, оплаченные личной картой (PERSONAL-BANK-001, 24.12.2026). Видит только владелец.
   Файл выписки разбирается здесь, в браузере: он не отправляется и нигде не сохраняется. На сервер уходят только отмеченные рабочие операции.
   Сервер отдаёт платёжки один-эс по картам за период файла, сопоставление идёт в браузере, поэтому личные покупки его не касаются. */
(() => {
  /* ================= разбор файла (без страницы, проверяется отдельно) ================= */
  const MAX_FILE = 15e6, MAX_XML = 80e6, MAX_ROWS = 20000;
  const low = (s) => String(s == null ? "" : s).toLowerCase().replace(/\s+/g, " ").trim();
  const err = (code) => Object.assign(new Error(code), { code });
  const unxml = (s) => s.replace(/<[^>]*>/g, "").replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase()]);

  // xlsx — это zip: читаем оглавление, распаковываем только нужные части средствами браузера
  async function unzip(buf) {
    const v = new DataView(buf), u = new Uint8Array(buf), dec = new TextDecoder(); let e = buf.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw err("bad_file");
    const files = {}; let p = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i > 0; i--) {
      if (v.getUint32(p, true) !== 0x02014b50) throw err("bad_file");
      const nl = v.getUint16(p + 28, true);
      files[dec.decode(u.subarray(p + 46, p + 46 + nl))] = { m: v.getUint16(p + 10, true), c: v.getUint32(p + 20, true), n: v.getUint32(p + 24, true), at: v.getUint32(p + 42, true) };
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return async (name) => {
      const f = files[name]; if (!f) return "";
      if (f.n > MAX_XML) throw err("too_big");
      const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = u.slice(s, s + f.c);
      if (f.m === 0) return dec.decode(raw);
      if (f.m !== 8) throw err("bad_file");
      const rd = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(), parts = []; let size = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; size += value.length; if (size > MAX_XML) { rd.cancel(); throw err("too_big"); } parts.push(value); }
      return new Blob(parts).text();
    };
  }
  async function xlsxRows(buf) {
    const get = await unzip(buf), wb = await get("xl/workbook.xml"), rels = await get("xl/_rels/workbook.xml.rels");
    const rid = (wb.match(/<(?:\w+:)?sheet\b[^>]*\br:id="([^"]+)"/) || [])[1], rel = (rels.match(/<Relationship\b[^>]*>/g) || []).find((r) => r.includes(`Id="${rid}"`));
    const tgt = rel ? (rel.match(/Target="([^"]+)"/) || [])[1] || "" : "";
    const xml = await get(tgt ? (tgt[0] === "/" ? tgt.slice(1) : "xl/" + tgt) : "xl/worksheets/sheet1.xml"); if (!xml) throw err("bad_file");
    const text = (s) => (s.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "").match(/<(?:\w+:)?t\b[^>]*>[\s\S]*?<\/(?:\w+:)?t>/g) || []).map(unxml).join("");
    const ss = ((await get("xl/sharedStrings.xml")).match(/<(?:\w+:)?si\b[^>]*>[\s\S]*?<\/(?:\w+:)?si>/g) || []).map(text), rows = [];
    for (const m of xml.matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const row = [];
      for (const c of m[1].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const ref = (c[1].match(/\br="([A-Z]+)\d+"/) || [])[1], ty = (c[1].match(/\bt="(\w+)"/) || [])[1], body = c[2] || "";
        const i = ref ? [...ref].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length, raw = unxml((body.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/) || [])[1] || "");
        if (i > 200) continue;
        row[i] = ty === "s" ? ss[Number(raw)] || "" : ty === "inlineStr" ? text(body) : raw;
      }
      rows.push(Array.from(row, (x) => x == null ? "" : String(x).trim())); if (rows.length > MAX_ROWS) throw err("too_big");
    }
    return rows;
  }
  function csvRows(buf) {
    let s; try { s = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (_) { s = new TextDecoder("windows-1251").decode(buf); }
    s = s.replace(/^\ufeff/, "");
    const head = s.split(/\r?\n/).slice(0, 30).join("\n"), sep = [";", "\t", ","].map((d) => [d, head.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = []; let row = [], f = "", q = false;
    for (let i = 0; i <= s.length; i++) {
      const c = s[i];
      if (q) { if (c === undefined) throw err("bad_file"); if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"' && f === "") q = true;
      else if (c === sep) { row.push(f.trim()); f = ""; }
      else if (c === "\n" || c === undefined) { row.push(f.trim()); f = ""; if (row.some(Boolean)) rows.push(row); row = []; if (rows.length > MAX_ROWS) throw err("too_big"); }
      else if (c !== "\r") f += c;
    }
    return rows;
  }
  async function readRows(name, buf) {
    if (buf.byteLength > MAX_FILE) throw err("too_big");
    const h = new Uint8Array(buf.slice(0, 4));
    if (h[0] === 0x50 && h[1] === 0x4b) return xlsxRows(buf);
    if (h[0] === 0xd0 && h[1] === 0xcf) throw err("old_xls");
    if (h[0] === 0x25 && h[1] === 0x50) throw err("pdf");
    return csvRows(buf);
  }

  const pad = (n) => String(n).padStart(2, "0");
  function when(v, tm) {
    const s = String(v || "").trim(); let m, y, mo, d, rest = "";
    if ((m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(.*)$/))) { [, d, mo, y, rest] = m; }
    else if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})(.*)$/))) { [, y, mo, d, rest] = m; }
    else if (/^\d{5}(\.\d+)?$/.test(s)) { const x = new Date(Math.round((Number(s) - 25569) * 86400) * 1000); y = x.getUTCFullYear(); mo = x.getUTCMonth() + 1; d = x.getUTCDate(); rest = ` ${pad(x.getUTCHours())}:${pad(x.getUTCMinutes())}:${pad(x.getUTCSeconds())}`; }
    else return null;
    if (tm && /^0?\.\d+$/.test(tm)) { const k = Math.round(Number(tm) * 86400); tm = `${pad(Math.floor(k / 3600))}:${pad(Math.floor(k / 60) % 60)}:${pad(k % 60)}`; }
    const h = ((tm || rest).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/)) || [], chk = new Date(Date.UTC(+y, +mo - 1, +d));
    if (chk.getUTCMonth() !== +mo - 1 || chk.getUTCDate() !== +d) return null;
    return `${y}-${pad(mo)}-${pad(d)}T${h[1] ? `${pad(h[1])}:${h[2]}:${h[3] || "00"}` : "00:00:00"}`;
  }
  // копейки целым числом: «-1 234,56», «1,234.56», «−50.00 грн»
  function cents(v) {
    let s = String(v == null ? "" : v).replace(/[\s\u00a0\u202f']/g, "").replace(/[\u2212\u2013]/g, "-").replace(/(грн\.?|uah|₴)$/i, "");
    if (!s || !/^[+-]?[\d.,]+$/.test(s)) return null;
    const c = Math.max(s.lastIndexOf(","), s.lastIndexOf("."));
    if (c >= 0 && (/[,].*[.]|[.].*[,]/.test(s) || s.length - c - 1 !== 3 || /^[+-]?0[.,]/.test(s))) s = s.slice(0, c).replace(/[.,]/g, "") + "." + s.slice(c + 1); else s = s.replace(/[.,]/g, "");
    const n = Number(s); return Number.isFinite(n) ? Math.round(n * 100) : null;
  }
  const ROLE = {
    date: [/^дата/, /^date/], time: [/^(час|время|time)$/, /^(час|время) операц/], title: [/^(опис|описан|детал)/, /^(призначення|назначение)/, /^(description|details)/, /^(контрагент|торгов)/],
    amount: [/^(сума|сумма).*(картк|карт|рахунк|счет|счёт)/, /amount.*(card|account)/, /^(card|account).*amount/, /^(сума|сумма|amount)(?!.*(операц|транзакц|коміс|комис|кеш|кэш))/],
    debit: [/^(дебет|списан|витрат|расход)/], credit: [/^(кредит|зарахув|зачислен|надходж|приход)/], cur: [/^валюта.*(картк|карт|рахунк|счет)/, /^(card|account) currency/, /^(валюта|currency)$/], card: [/^(картк|карт|card)/, /^номер карт/]
  };
  // строка заголовков — первая, где есть дата и сумма
  function columns(rows) {
    for (let r = 0; r < Math.min(rows.length, 40); r++) {
      const h = rows[r].map(low), at = {};
      for (const k in ROLE) for (const re of ROLE[k]) { const i = h.findIndex((x) => re.test(x)); if (i >= 0) { at[k] = i; break; } }
      if (at.date != null && (at.amount != null || at.debit != null && at.credit != null)) return { row: r, at };
    }
    return null;
  }
  const HRN = /^(uah|грн\.?|₴|980|гривн.*)$/i;
  function parse(rows, map) {
    const { row, at } = map, val = (r, k) => at[k] == null ? "" : r[at[k]] || "", out = [], skip = { foreign: 0, bad: 0 };
    const headCur = (low(rows[row][at.amount]).match(/\(([a-z]{3})\)/) || [])[1];
    for (const r of rows.slice(row + 1)) {
      const d = when(val(r, "date"), val(r, "time")); let a = at.amount != null ? cents(val(r, "amount")) : null;
      if (at.amount == null) { const deb = Math.abs(cents(val(r, "debit")) || 0), cre = Math.abs(cents(val(r, "credit")) || 0); a = cre - deb; }
      if (!d || a == null) { if (r.some(Boolean) && (d || a != null)) skip.bad++; continue; }
      if (!a) continue;
      const cur = val(r, "cur") || headCur || "";
      if (cur && !HRN.test(cur)) { skip.foreign++; continue; }
      out.push({ at: d, dir: a < 0 ? "out" : "in", sum: Math.abs(a), raw: String(val(r, "title")).replace(/\s+/g, " ").trim(), tail: (String(val(r, "card")).match(/(\d{2,4})\D*$/) || [])[1] || "" });
    }
    const noSign = at.amount != null && out.length > 0 && out.every((o) => o.dir === "in");
    if (noSign) out.forEach((o) => { o.dir = "out"; });
    return { ops: out, skip, noSign };
  }
  // номера карт, счетов, телефонов в названии не показываются и не уходят на сервер
  const clean = (t, n = 120) => String(t || "").replace(/(UA)?\d[\d*•xXхХ -]{5,}\d/g, "…").replace(/\s+/g, " ").trim().slice(0, n);
  const RET = /(поверн|возврат|скасув|отмен|refund|reversal|cancel)/i, MOVE = /(переказ|перевод|зарахуван|зачислен|поповнен|пополнен|зі своєї|со своей|на свою|між власн|между своими|transfer|p2p)/i;
  const shopOf = (t) => low(clean(t)).replace(/^(повернення|возврат|скасування|отмена|refund|reversal)[\s.:,–—-]*(коштів|средств|оплати|оплаты|покупки)?[\s.:,–—-]*/i, "");
  // ключ операции: одинаковые операции в одну минуту нумеруются, поэтому повтор той же выписки не задваивает, а две одинаковые покупки не теряются
  async function keys(ops, salt) {
    const seen = {};
    for (const o of ops) {
      const k = [o.at, o.dir, o.sum, low(o.raw)].join("|"), n = seen[k] = (seen[k] || 0) + 1;
      const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + "|" + k + "|" + n));
      o.key = Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
    }
  }
  const days = (a, b) => Math.round((Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 864e5);
  // пары «операция — документ один-эс» один к одному: сначала тот же день, потом до 3 дней (только подсказка)
  function match(ops, docs) {
    const free = docs.filter((d) => Number(d.covered) === 0);
    ops.forEach((o) => { o.hit = null; o.near = null; });
    for (const gap of [0, 1, 2, 3]) for (const o of ops) {
      if (o.saved || o.hit || o.near) continue;
      const i = free.findIndex((d) => d.card === o.card && d.dir === o.dir && Math.round(Number(d.amt) * 100) === o.sum && Math.abs(days(d.day, o.at)) === gap);
      if (i >= 0) { const d = free.splice(i, 1)[0]; if (gap) o.near = d; else o.hit = d; }
    }
    return free;
  }
  const core = { readRows, columns, parse, cents, when, clean, keys, match, shopOf, RET, MOVE };

  /* ================= страница ================= */
  const nf = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const m2 = (c) => nf.format(c / 100), dm = (iso) => iso ? iso.slice(8, 10) + "." + iso.slice(5, 7) + "." + iso.slice(2, 4) : "", hm = (iso) => /T00:00:00/.test(iso) ? "" : iso.slice(11, 16);
  const DOCN = { "Документ.ПлатежноеПоручениеИсходящее": "Платёжка", "Документ.ПлатежноеПоручениеВходящее": "Платёжка вх.", "Документ.ПлатежныйОрдерСписаниеДенежныхСредств": "Плат. ордер", "Документ.РасходныйКассовыйОрдер": "РКО", "Документ.АвансовыйОтчет": "Авансовый отчёт" };
  const docT = (d) => `${DOCN[String(d.doc).split(":")[0]] || "внесено раньше"}${d.no ? " " + d.no : ""} от ${dm(d.day)}`;
  const ERR = { not_allowed: "Этот раздел видит только владелец.", bad_file: "Не получилось прочитать файл. Скачайте выписку ещё раз в формате Excel (xlsx) или CSV.", old_xls: "Это старый формат Excel (xls). Откройте файл и сохраните его как xlsx или CSV.",
    pdf: "PDF не подходит. Скачайте выписку в формате Excel (xlsx) или CSV.", too_big: "Файл слишком большой. Скачайте выписку за меньший период.", empty: "В файле нет операций в гривне.", need_refs: "Выберите организацию и статью.", need_note: "У операции нет названия: напишите, за что оплата.",
    doc_busy: "Этот документ один-эс уже привязан или отменён.", has_refund: "Сначала уберите возврат по этой покупке.", bad_refund: "Сумма возврата больше покупки.", not_found: "Операция уже удалена. Обновите страницу.", bad_period: "Период слишком большой." };
  const say = (e) => { const m = String((e && (e.code && ERR[e.code] ? e.code : e.message)) || e); return ERR[m] || (Object.keys(ERR).find((k) => m.includes(k)) ? ERR[Object.keys(ERR).find((k) => m.includes(k))] : /fetch|network/i.test(m) ? "Нет связи с сервером. Проверьте интернет." : "Не получилось. Попробуйте ещё раз."); };
  const per = { from: "", to: "", card: null }; let view = "ops"; // card: null — ещё не выбрана, "" — все карты

  function page(main, ctx) {
    const { Api, esc, isoToday, toast, openDrawer, closeDrawer, dateRange, wireRange } = ctx;
    let D = null, S = null, rid = 0; // S — разобранный файл: живёт только в памяти этой страницы
    if (!per.from) per.from = per.to = isoToday();
    const alive = () => main.querySelector("#pcBody"), $ = (s) => main.querySelector(s);
    const opt = (list, cur, ph, blank) => `<option value=""${blank ? " data-show" : ""}>${esc(ph)}</option>` + list.map((x) => `<option value="${esc(x.id)}"${String(x.id) === String(cur == null ? "" : cur) ? " selected" : ""}>${esc(x.name || "—")}</option>`).join("");
    const nameOf = (list, id) => (list.find((x) => String(x.id) === String(id)) || {}).name || "";
    const load = (from, to) => Api.rpc("pcard_open", { p: { from, to } });

    main.innerHTML = `<div class="page-head pc-head fade-in"><div><a class="back-link" href="#/desks">‹ Кассы</a><h1 class="page-title">Личная карта</h1><div class="page-sub">Рабочие расходы с личной карты. Раздел видишь только ты.</div></div>
      <div class="pc-acts"><button type="button" class="btn" id="pcFile">Загрузить выписку</button><input type="file" id="pcInp" accept=".xlsx,.csv,.txt" hidden></div></div><div id="pcBody"></div>`;
    $("#pcFile").onclick = () => $("#pcInp").click();
    $("#pcInp").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) open(f); };

    /* ---------- журнал: внесённое с карты и платёжки один-эс по этой карте ---------- */
    main.adFresh = { safe: true, dirty: () => !!S, run: async () => { if (!S) await journal(); } };   // разобранная выписка остаётся на экране
    async function journal() {
      const my = ++rid; S = null; $("#pcBody").innerHTML = `<div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
      try { const r = await load(per.from, per.to); if (my !== rid || !alive()) return; D = r;
        // сначала открывается «Карта основная»: это личная карта владельца
        if (per.card === null || per.card && !D.cards.some((c) => c.ref === per.card)) per.card = (D.cards.find((c) => /основн/i.test(c.name)) || {}).ref || "";
        const day = isoToday(), y = day.slice(0, 4) + "-01-01"; D.year = null;
        if (!rows1().length && per.from === day && per.to === day) { const all = await load(y, day); if (my !== rid || !alive()) return; D.year = totals(rows1(all, y, day)); }
        drawJ(); }
      catch (e) { if (my === rid && alive()) $("#pcBody").innerHTML = `<div class="card empty"><p>${esc(say(e))}</p></div>`; }
    }
    const cts = (x) => Math.round(Number(x) * 100), live = (o) => !!(o.doc && o.doc.live);
    const signed = (o) => o.kind === "transfer" ? 0 : (o.kind === "refund" ? -1 : 1) * cts(o.amount); // расход +, возврат −, перевод не считается
    function nearOf(o) { return o.doc || o.kind === "transfer" && !D.docs.some((d) => d.transfer) ? null : D.docs.find((d) => d.card === o.card && d.dir === o.dir && Number(d.covered) === 0 && cts(d.amt) === cts(o.amount) && Math.abs(days(d.day, o.at)) <= 3 && !(o.not_docs || []).includes(d.doc)); }
    const tag1c = (o) => o.doc ? (o.doc.live ? `<span class="pc-t ok num" title="${esc(docT(o.doc) + (o.doc.cp ? " · " + o.doc.cp : ""))}">${esc(o.doc.no)} · ${esc(dm(o.doc.day))}</span>` : `<span class="pc-t bad">${esc(docT(o.doc))}: отменён в один-эс</span>`) : nearOf(o) ? `<span class="pc-t warn">похоже: ${esc(docT(nearOf(o)))}</span>` : `<span class="pc-t">нет</span>`;
    // платёжка один-эс, к которой операция карты не привязана (или остаток привязанной частично): только просмотр
    const KIND = (d) => d.transfer ? "move" : /Подотчет/i.test(d.op) ? "acc" : d.dir === "out" ? "pay" : /Возврат/i.test(d.op) ? "ret" : "in", KN = { move: "перевод", acc: "подотчёт", ret: "возврат", in: "приход" };
    const doc1 = (d) => ({ one: d, at: d.day + "T00:00:00", dir: d.dir, kind: KIND(d), left: cts(d.amt) - cts(d.covered), dept: d.dept });
    const rows1 = (r = D, from = per.from, to = per.to) => r.ops.filter((o) => !per.card || o.card === per.card).concat(r.docs.filter((d) => d.day >= from && d.day <= to && (!per.card || d.card === per.card) && cts(d.amt) > cts(d.covered)).map(doc1)).sort((a, b) => b.at.localeCompare(a.at));
    // возврат из один-эс без своей покупки расход не уменьшает, показан отдельно: так в один-эс записаны и пополнения карты владельцем
    const lone = (o) => o.one ? o.kind === "ret" : o.kind === "refund" && live(o) && !o.refund_of;
    const val = (o) => lone(o) ? 0 : !o.one ? signed(o) : o.kind === "pay" ? o.left : 0; // перевод, подотчёт и приход — не расход
    const totals = (l) => { const s = (f, v = val) => l.filter(f).reduce((a, o) => a + v(o), 0), mv = (k) => s((o) => o.one && o.kind === k, (o) => o.left); return { n: l.length, card: s((o) => !o.one && !live(o)), one: s((o) => o.one || live(o)), move: s((o) => o.kind === "move" || o.kind === "transfer", (o) => o.one ? o.left : cts(o.amount)), ret: s(lone, (o) => o.one ? o.left : cts(o.amount)), acc: mv("acc"), in: mv("in") }; };
    const extra = (t) => [t.ret ? `возвраты ${m2(t.ret)}` : "", t.move ? `переводы ${m2(t.move)}` : "", t.acc ? `подотчёт ${m2(t.acc)}` : "", t.in ? `приход ${m2(t.in)}` : ""].filter(Boolean).join(" · ");
    function drawJ() {
      const list = rows1(), ops = list.filter((o) => !o.one), sm = totals(list), warn = ops.filter((o) => o.doc && !o.doc.live || nearOf(o)).length, noco = ops.filter((o) => o.kind !== "transfer" && !o.co).length;
      const seg = [["ops", "Операции"], ["co", "По организациям"], ["dept", "По подразделениям"], ["item", "По статьям"]];
      const grp = () => { const key = view, src = { co: D.cos, dept: D.depts, item: D.items }[key], g = new Map(); list.filter((o) => o.one ? o.kind === "pay" : o.kind !== "transfer" && !lone(o)).forEach((o) => { const k = o[key] || "", x = g.get(k) || { a: 0, b: 0 }; x[o.one || live(o) ? "b" : "a"] += val(o); g.set(k, x); });
        return `<div class="pc-g pc-hd"><span></span><span class="num">Только с карты</span><span class="num">Есть в один-эс</span><span class="num">Всего</span></div>` + [...g].map(([k, x]) => [nameOf(src, k) || "Не распределено", x]).sort((p, q) => q[1].a + q[1].b - p[1].a - p[1].b).map(([n, x]) => `<div class="pc-g"><span>${esc(n)}</span><span class="num">${m2(x.a)}</span><span class="num">${m2(x.b)}</span><b class="num">${m2(x.a + x.b)}</b></div>`).join(""); };
      const row = (o) => `<button type="button" class="pc-r pc-j" data-id="${o.id}"><span class="num pc-d">${dm(o.at)} <i>${hm(o.at)}</i></span><span class="pc-n">${esc(o.title || o.note || "Без названия")}${o.part ? ` <i class="pc-k">часть чека</i>` : ""}${o.kind === "refund" ? ` <i class="pc-k">возврат</i>` : o.kind === "transfer" ? ` <i class="pc-k" title="Перевод между своими счетами: не расход">перевод</i>` : ""}</span>
        <b class="num pc-s ${o.dir}">${o.dir === "out" ? "−" : "+"}${m2(cts(o.amount))}</b><span class="pc-c">${esc(nameOf(D.cos, o.co) || (o.kind === "transfer" ? "" : "не распределено"))}</span><span class="pc-c">${esc(nameOf(D.depts, o.dept))}</span><span class="pc-c">${esc(nameOf(D.items, o.item))}</span>${tag1c(o)}</button>`;
      const row1 = (o) => `<button type="button" class="pc-r pc-j" data-doc="${esc(o.one.doc)}"><span class="num pc-d">${dm(o.at)}</span><span class="pc-n">${esc(o.one.cp || "Без контрагента")}${KN[o.kind] ? ` <i class="pc-k">${KN[o.kind]}</i>` : ""}${o.left < cts(o.one.amt) ? ` <i class="pc-k">остаток</i>` : ""}</span>
        <b class="num pc-s ${o.dir}">${o.dir === "out" ? "−" : "+"}${m2(o.left)}</b><span class="pc-c"></span><span class="pc-c">${esc(nameOf(D.depts, o.dept))}</span><span class="pc-c"></span><span class="pc-t ok num">${esc(o.one.no)}</span></button>`;
      const empty = `<div class="empty"><p>За эти дни по карте ничего нет.</p>${D.year && D.year.n ? `<p>С начала года в один-эс: расход <b class="num">${m2(D.year.one)}</b>${extra(D.year) ? " · " + extra(D.year) : ""}</p><button type="button" class="btn btn-sm" id="pcYear">Показать с начала года</button>` : ""}</div>`;
      $("#pcBody").innerHTML = `<div class="card pc-bar">${D.cards.length > 1 ? `<select class="sel-sm" id="pcJCard" aria-label="Карта">${opt(D.cards.map((c) => ({ id: c.ref, name: c.name })), per.card, "Все карты", 1)}</select>` : ""}${dateRange("pcPer", per.from, per.to)}<div class="seg seg-sm" id="pcSeg">${seg.map(([k, n]) => `<button type="button" data-k="${k}" class="${view === k ? "on" : ""}">${n}</button>`).join("")}</div>
          <span>Только с карты <b class="num">${m2(sm.card)}</b></span><span>Есть в один-эс <b class="num">${m2(sm.one)}</b></span>${extra(sm) ? `<span class="muted num">${extra(sm)}</span>` : ""}${noco ? `<span class="pc-w">не распределено: ${noco}</span>` : ""}${warn ? `<span class="pc-w">проверить: ${warn}</span>` : ""}</div>
        <div class="card pc-tab">${!list.length ? empty : view === "ops" ? `<div class="pc-r pc-j pc-hd"><span>Дата</span><span>Операция</span><span class="num">Сумма</span><span>Организация</span><span>Подразделение</span><span>Статья</span><span>Один-эс</span></div>${list.slice(0, 500).map((o) => o.one ? row1(o) : row(o)).join("")}${list.length > 500 ? `<p class="muted pc-note">Показаны последние 500. Выберите меньший период.</p>` : ""}` : grp()}</div>
        <p class="muted pc-note">Это управленческий учёт: бухгалтерских проводок и документов раздел не создаёт. Расход, который уже есть в один-эс, второй раз не считается. Полная выписка, остаток и личные покупки не хранятся.</p>`;
      wireRange("pcPer", (k, v) => { if (!v) return; per[k] = v; if (per.from > per.to) per[k === "from" ? "to" : "from"] = v; journal(); });
      const jc = $("#pcJCard"), yb = $("#pcYear"); if (jc) jc.onchange = () => { per.card = jc.value; journal(); };
      if (yb) yb.onclick = () => { per.from = isoToday().slice(0, 4) + "-01-01"; per.to = isoToday(); journal(); };
      main.querySelectorAll(".pc-j[data-doc]").forEach((b) => b.onclick = () => { const d = D.docs.find((x) => x.doc === b.dataset.doc), k = KIND(d), ln = (n, v) => v ? `<div class="pc-g pc-kv"><span>${n}</span><b>${esc(v)}</b></div>` : "";
        openDrawer(`<div class="d-hero"><div class="d-amount num">${d.dir === "out" ? "−" : "+"}${m2(cts(d.amt))} грн</div><div class="d-sub">${esc(docT(d))}</div></div>${ln("Контрагент", d.cp)}${ln("Вид", k === "pay" ? "оплата" : KN[k])}${ln("Карта", nameOf(D.cards.map((c) => ({ id: c.ref, name: c.name })), d.card))}${ln("Подразделение", nameOf(D.depts, d.dept))}${cts(d.covered) ? ln("Уже привязано с карты", m2(cts(d.covered))) : ""}<p class="muted pc-note">Документ один-эс, здесь только просмотр.${k === "pay" ? "" : k === "ret" ? " Показан отдельно, расход не уменьшает." : " В расходы не входит."}</p>`); });
      $("#pcSeg").onclick = (e) => { const b = e.target.closest("[data-k]"); if (b) { view = b.dataset.k; drawJ(); } };
      main.querySelectorAll(".pc-j[data-id]").forEach((b) => b.onclick = () => card(D.ops.find((o) => String(o.id) === b.dataset.id)));
    }
    function card(o) {
      const near = nearOf(o), box = () => document.getElementById("drawerBody");
      const cand = D.docs.filter((d) => d.card === o.card && d.dir === o.dir && Number(d.amt) - Number(d.covered) >= Number(o.amount) - 0.001).sort((a, b) => Math.abs(cts(a.amt) - cts(o.amount)) - Math.abs(cts(b.amt) - cts(o.amount)) || Math.abs(days(a.day, o.at)) - Math.abs(days(b.day, o.at))).slice(0, 30);
      openDrawer(`<div class="d-hero"><div class="d-amount num">${o.dir === "out" ? "−" : "+"}${m2(cts(o.amount))} грн</div><div class="d-sub">${esc(o.title || "Без названия")} · <span class="num">${dm(o.at)} ${hm(o.at)}</span></div></div>
        <div class="field"><label for="pcCo">Организация</label><select class="select input" id="pcCo" data-ref="co">${opt(D.cos, o.co, "Не распределено", 1)}</select></div>
        <div class="field"><label for="pcDept">Подразделение</label><select class="select input" id="pcDept">${opt(D.depts, o.dept, "Не выбрано", 1)}</select></div>
        <div class="field"><label for="pcItem">Статья</label><select class="select input" id="pcItem" data-ref="item">${opt(D.items, o.item, "Не выбрана", 1)}</select></div>
        <div class="field"><label for="pcNote">За что, номер чека или накладной</label><input class="input" id="pcNote" maxlength="200" value="${esc(o.note || "")}"></div>
        <div class="field"><label for="pcDoc">Документ один-эс</label><select class="select input" id="pcDoc">${opt((o.doc ? [{ id: o.doc.doc, name: docT(o.doc) + (o.doc.cp ? " · " + o.doc.cp : "") + (o.doc.live ? "" : " (отменён)") }] : []).concat(cand.filter((d) => !o.doc || d.doc !== o.doc.doc).map((d) => ({ id: d.doc, name: `${docT(d)} · ${m2(cts(d.amt))}${d.cp ? " · " + d.cp : ""}` }))), o.doc && o.doc.doc, "В один-эс нет", 1)}</select>
          ${near ? `<div class="field-hint">Похоже на ${esc(docT(near))}. Если это она, выберите её здесь.</div>` : ""}</div>
        <div class="form-error hidden" id="pcErr"></div><button type="button" class="btn btn-primary" id="pcSaveOne">Сохранить</button>
        <button type="button" class="link-btn pc-del" id="pcDel">Это личное: удалить из Адоная</button>`);
      const q = (id) => box().querySelector(id), bad = (e) => { q("#pcErr").textContent = say(e); q("#pcErr").classList.remove("hidden"); };
      q("#pcSaveOne").onclick = async () => {
        const p = { id: o.id, co: q("#pcCo").value, dept: q("#pcDept").value, item: q("#pcItem").value, note: q("#pcNote").value }, dv = q("#pcDoc").value; if (dv !== ((o.doc && o.doc.doc) || "")) p.doc = dv;
        try { await Api.rpc("pcard_set", { p }); closeDrawer(); toast("Сохранено"); journal(); } catch (e) { bad(e); }
      };
      q("#pcDel").onclick = async () => { if (!confirm("Удалить эту операцию из Адоная?")) return; try { await Api.rpc("pcard_del", { p: { id: o.id } }); closeDrawer(); toast("Удалено"); journal(); } catch (e) { bad(e); } };
    }

    /* ---------- файл ---------- */
    async function open(f) {
      const my = ++rid; S = null; $("#pcBody").innerHTML = `<div class="card"><p class="muted">Читаю файл здесь, в браузере…</p></div>`;
      try {
        const rows = await readRows(f.name, await f.arrayBuffer()); if (my !== rid || !alive()) return;
        const map = columns(rows); if (!map) return askCols(rows);
        await take(rows, map, my);
      } catch (e) { if (my === rid && alive()) $("#pcBody").innerHTML = `<div class="card empty"><p>${esc(say(e))}</p></div>`; }
    }
    // незнакомый банк: владелец один раз показывает, где дата, название и сумма
    function askCols(rows) {
      const my = rid, wide = rows.reduce((a, r) => Math.max(a, r.filter(Boolean).length), 0), hr = Math.max(0, rows.findIndex((r) => r.filter(Boolean).length === wide)), cols = (rows[hr] || []).map((n, i) => ({ id: i, name: clean(n, 40) || "Колонка " + (i + 1) }));
      if (cols.length < 2) { $("#pcBody").innerHTML = `<div class="card empty"><p>${esc(ERR.bad_file)}</p></div>`; return; }
      $("#pcBody").innerHTML = `<div class="card pc-map"><b>Не узнаю колонки этого банка. Покажите, где что:</b>${[["date", "Дата"], ["title", "Название операции"], ["amount", "Сумма"]].map(([k, n]) => `<div class="field"><label for="pcM_${k}">${n}</label><select class="select" id="pcM_${k}">${opt(cols, null, "Выберите")}</select></div>`).join("")}<button type="button" class="btn" id="pcMapGo">Показать операции</button></div>`;
      $("#pcMapGo").onclick = () => { const at = {}; ["date", "title", "amount"].forEach((k) => { const v = $("#pcM_" + k).value; if (v !== "") at[k] = Number(v); }); if (at.date == null || at.amount == null || at.title == null) return toast("Выберите все три колонки"); take(rows, { row: hr, at }, my).catch((e) => { $("#pcBody").innerHTML = `<div class="card empty"><p>${esc(say(e))}</p></div>`; }); };
    }
    async function take(rows, map, my) {
      const r = parse(rows, map); if (!r.ops.length) throw err("empty");
      const ds = r.ops.map((o) => o.at.slice(0, 10)).sort(), from = ds[0], to = ds[ds.length - 1];
      const d = await load(from, to); if (my !== rid || !alive()) return; // на сервер уходит только период
      D = d; r.ops.sort((a, b) => b.at.localeCompare(a.at)); await keys(r.ops, d.salt);
      const digits = (n) => (String(n).match(/(\d{2,4})\D*$/) || [])[1] || "", byTail = (t) => { const h = D.cards.filter((c) => t && digits(c.name) && (t.endsWith(digits(c.name)) || digits(c.name).endsWith(t))); return h.length === 1 ? h[0].ref : ""; };
      const was = new Set(D.ops.map((o) => o.key)), rule = new Map(D.rules.map((x) => [low(x.t), x]));
      const bought = new Set(r.ops.filter((o) => o.dir === "out").map((o) => shopOf(o.raw)));
      r.ops.forEach((o, i) => { o.i = i; o.title = clean(o.raw); o.own = byTail(o.tail); o.saved = was.has(o.key); o.rule = rule.get(low(o.title)) || null; o.part = o.sum;
        o.kind = o.dir === "in" ? (RET.test(o.raw) || !MOVE.test(o.raw) && bought.has(shopOf(o.raw)) ? "refund" : "transfer") : MOVE.test(o.raw) ? "transfer" : "expense"; });
      S = { ops: r.ops, skip: r.skip, noSign: r.noSign, from, to, card: D.cards.length === 1 ? D.cards[0].ref : new Set(r.ops.filter((o) => !o.own).map((o) => o.tail)).size <= 1 ? per.card || "" : "", f: "new", q: "", shown: 150 };
      rematch(true); if (!S.ops.some((o) => o.hit || o.saved) || !S.ops.some(fits.new)) S.f = "all"; drawF();
    }
    // ФОП владельца стоит сразу; возврат берёт организацию у своей покупки, другую организацию сайт не угадывает
    function defCo(o) { if (o.on && !o.co && !o.coHand && o.kind !== "transfer" && (o.kind !== "refund" || o.confirm)) o.co = D.def_co || ""; }
    function rematch(tick) {
      S.ops.forEach((o) => { o.card = o.own || S.card; }); S.rest = match(S.ops, D.docs);
      S.ops.forEach((o) => { if (o.hit && o.on == null && tick) { o.on = true; } if (o.hit && o.dept == null) o.dept = o.hit.dept; if (o.hit && o.hit.transfer) o.kind = "transfer"; });
    }
    const link = (o) => o.hit && !o.other && (o.bound || cts(o.hit.amt) === o.part) ? o.hit : null;
    const fits = { all: () => true, new: (o) => !o.hit && !o.saved, hit: (o) => o.hit && !o.saved, maybe: (o) => !o.saved && !o.hit && (o.near || o.rule), on: (o) => o.on && !o.saved, saved: (o) => o.saved };
    function drawF() {
      S.ops.forEach(defCo);
      const n = (k) => S.ops.filter(fits[k]).length, on = S.ops.filter(fits.on), list = S.ops.filter((o) => fits[S.f](o) && (!S.q || low(o.title).includes(low(S.q)))), needCard = S.ops.some((o) => !o.own) && D.cards.length > 1;
      const info = [S.skip.foreign ? `не в гривне, пропущено: ${S.skip.foreign}` : "", S.skip.bad ? `строк не прочитано: ${S.skip.bad}` : "", S.noSign ? "в файле нет минусов: все операции показаны как расход" : ""].filter(Boolean).join(" · ");
      $("#pcBody").innerHTML = `<div class="card pc-bar"><span class="num">${dm(S.from)} – ${dm(S.to)}</span>${D.cards.length ? (needCard ? `<label class="pc-card">Карта <select class="sel-sm" id="pcCard">${opt(D.cards.map((c) => ({ id: c.ref, name: c.name })), S.card, "Выберите карту")}</select></label>` : "") : `<span class="pc-w">В один-эс нет счёта с названием «Карта»: сохранить нельзя</span>`}
          <div class="seg seg-sm" id="pcF">${[["new", "Нет в один-эс"], ["all", "Все"], ["hit", "Есть в один-эс"], ["maybe", "Возможно рабочие"], ["on", "Отмечено"], ["saved", "Уже внесено"]].map(([k, t]) => `<button type="button" data-k="${k}" class="${S.f === k ? "on" : ""}">${t} ${n(k)}</button>`).join("")}</div>
          <input type="search" class="sel-sm pc-q" id="pcQ" placeholder="Название" value="${esc(S.q)}"><button type="button" class="link-btn" id="pcX">Закрыть</button></div>
        ${info ? `<p class="muted pc-note">${esc(info)}</p>` : ""}
        ${on.length ? `<div class="card pc-bar pc-bulk"><b>Отмечено ${on.length}</b><select class="sel-sm" id="pcBCo">${opt(D.cos, S.bco, "Организация")}</select><select class="sel-sm" id="pcBDept">${opt(D.depts, S.bdept, "Подразделение")}</select><select class="sel-sm" id="pcBItem">${opt(D.items, S.bitem, "Статья")}</select>
          <button type="button" class="btn btn-sm" id="pcFill">Подставить</button><button type="button" class="btn btn-sm pc-go" id="pcGo">Сохранить отмеченные</button></div>` : ""}
        <div class="card pc-tab"><div class="pc-r pc-i pc-hd"><span></span><span>Дата</span><span>Операция</span><span class="num">Сумма</span><span>Один-эс</span></div>
        ${list.slice(0, S.shown).map(rowF).join("") || `<div class="empty"><p>Здесь пусто.</p></div>`}${list.length > S.shown ? `<button type="button" class="btn btn-sm pc-more" id="pcMore">Показать ещё (${list.length - S.shown})</button>` : ""}</div>
        ${S.rest.length ? `<details class="pc-rest"><summary>В один-эс есть, а в этой выписке нет: ${S.rest.filter((d) => d.day >= S.from && d.day <= S.to).length}</summary>${S.rest.filter((d) => d.day >= S.from && d.day <= S.to).map((d) => `<div class="num">${esc(docT(d))} · ${d.dir === "out" ? "−" : "+"}${m2(cts(d.amt))}${d.cp ? " · " + esc(d.cp) : ""}</div>`).join("")}</details>` : ""}
        <p class="muted pc-note">Отмечай только рабочие. Неотмеченное на сервер не уходит и пропадёт, когда закроешь страницу.</p>`;
      const c = $("#pcCard"); if (c) c.onchange = () => { S.card = c.value; S.ops.forEach((o) => { if (o.hit && !o.hand) { o.on = null; o.dept = null; } }); rematch(true); drawF(); };
      $("#pcF").onclick = (e) => { const b = e.target.closest("[data-k]"); if (b) { S.f = b.dataset.k; S.shown = 150; drawF(); } };
      $("#pcQ").onchange = (e) => { S.q = e.target.value; drawF(); }; $("#pcX").onclick = journal;
      const mb = $("#pcMore"); if (mb) mb.onclick = () => { S.shown += 150; drawF(); };
      if (on.length) {
        [["#pcBCo", "bco"], ["#pcBDept", "bdept"], ["#pcBItem", "bitem"]].forEach(([s, k]) => { $(s).onchange = (e) => { S[k] = e.target.value; }; });
        $("#pcFill").onclick = () => { on.filter((o) => o.kind === "expense" || o.kind === "refund" && o.confirm).forEach((o) => { if (S.bco && !o.coHand) o.co = S.bco; if (!o.dept) o.dept = S.bdept; if (!o.item) o.item = S.bitem; if (o.co && o.item) o.bad = ""; }); drawF(); };
        $("#pcGo").onclick = save;
      }
      main.querySelectorAll(".pc-i[data-i]").forEach((el) => {
        const o = S.ops[Number(el.dataset.i)];
        el.onchange = (e) => {
          const k = e.target.dataset.f; if (!k) return;
          if (k === "on") { o.on = e.target.checked; o.hand = true; o.bad = ""; if (o.on && o.rule) { o.dept = o.dept || o.rule.dept; o.item = o.item || o.rule.item; } drawF(); }
          else if (k === "part") { const v = cents(e.target.value); if (v > 0 && v <= o.sum) o.part = v; drawF(); }
          else { o[k] = e.target.value; if (k === "co") o.coHand = true; o.bad = ""; if (k === "kind") drawF(); }
        };
        el.onclick = (e) => { const b = e.target.closest("[data-a]"); if (!b) return;
          if (b.dataset.a === "is") { o.hit = o.near; o.near = null; o.on = true; o.hand = true; o.dept = o.dept || o.hit.dept; if (o.hit.transfer) o.kind = "transfer"; }
          if (b.dataset.a === "bind") { o.hit = (o.ask.list || []).find((x) => x.doc === b.dataset.d); o.bound = true; o.ask = null; o.other = false; }
          if (b.dataset.a === "other") { o.confirm = true; o.other = !!link(o); o.ask = null; }
          if (b.dataset.a === "off") { o.on = false; o.ask = null; }
          drawF(); };
      });
    }
    function rowF(o) {
      const l = link(o), out = o.dir === "out";
      const c1 = o.saved ? `<span class="pc-t ok">уже внесено</span>` : l ? `<span class="pc-t ok" title="${esc(l.cp || "")}">${esc(docT(l))}${l.cp ? " · " + esc(l.cp) : ""}</span>` : o.near ? `<span class="pc-t warn">похоже: ${esc(docT(o.near))}</span><button type="button" class="link-btn" data-a="is">Это она</button>` : o.rule && !o.on ? `<span class="pc-t">раньше было рабочим</span>` : "";
      const sel = (k, list, ph) => `<select class="sel-sm" data-f="${k}" aria-label="${ph}">${opt(list, o[k], ph)}</select>`;
      const more = o.on && !o.saved ? `<div class="pc-x">${`<select class="sel-sm" data-native data-f="kind" aria-label="Вид">${(out ? [["expense", "Расход"], ["transfer", "Перевод"]] : [["refund", "Возврат"], ["transfer", "Перевод"]]).map(([k, n]) => `<option value="${k}"${o.kind === k ? " selected" : ""}>${n}</option>`).join("")}</select>`}
          ${o.kind === "transfer" ? "" : (o.kind === "refund" && !o.confirm ? sel("co", D.cos, "Организация покупки") + sel("dept", D.depts, "Подразделение покупки") + sel("item", D.items, "Статья покупки") : sel("co", D.cos, "Организация") + sel("dept", D.depts, "Подразделение") + sel("item", D.items, "Статья")) + (out ? `<label class="pc-p" title="Если в чеке была и личная покупка, впишите только рабочую сумму">рабочее <input class="sel-sm num" data-f="part" inputmode="decimal" value="${m2(o.part)}"></label>` : "")}
          <input class="sel-sm pc-nt" data-f="note" maxlength="200" placeholder="За что, номер чека" value="${esc(o.note || "")}"></div>` : "";
      const ask = o.ask ? `<div class="pc-ask">${o.ask.why === "no_purchase" ? "Сама покупка не отмечена как рабочая. Возврат личной покупки в учёт не идёт." : o.ask.why === "doc_busy" ? esc(ERR.doc_busy) : "Похожая оплата уже есть:"} ${(o.ask.list || []).map((x) => `<span class="num">${esc(docT(x))} · ${m2(cts(x.amt))}${x.cp ? " · " + esc(x.cp) : ""}</span>${x.why === "card" ? ` <button type="button" class="link-btn" data-a="bind" data-d="${esc(x.doc)}">Привязать</button>` : ""}`).join("; ")}
          <button type="button" class="link-btn" data-a="off">Не вносить</button><button type="button" class="link-btn" data-a="other">${o.ask.why === "no_purchase" ? "Всё равно внести" : "Это другая оплата"}</button></div>` : o.bad ? `<div class="pc-ask">${esc(o.bad)}</div>` : "";
      return `<div class="pc-r pc-i${o.on ? " on" : ""}" data-i="${o.i}"><label class="pc-ck"><input type="checkbox" data-f="on"${o.on ? " checked" : ""}${o.saved ? " disabled" : ""} aria-label="Рабочая операция"></label><span class="num pc-d">${dm(o.at)} <i>${hm(o.at)}</i></span><span class="pc-n">${esc(o.title || "Без названия")}</span><b class="num pc-s ${o.dir}">${out ? "−" : "+"}${m2(o.sum)}</b><span class="pc-1c">${c1}</span>${more}${ask}</div>`;
    }
    async function save() {
      const pick = S.ops.filter(fits.on); let stop = 0;
      pick.forEach((o) => { o.bad = !o.card ? "Выберите карту вверху." : o.kind !== "transfer" && !link(o) && !(o.kind === "refund") && (!o.co || !o.item) ? ERR.need_refs : o.kind === "expense" && !link(o) && !o.title && !o.note ? ERR.need_note : o.kind === "refund" && o.confirm && !link(o) && (!o.co || !o.item) ? ERR.need_refs : ""; if (o.bad) stop++; });
      if (stop) { toast(`Не хватает данных: ${stop}`); return drawF(); }
      const b = $("#pcGo"); b.disabled = true;
      // покупки раньше возвратов, старые раньше новых
      const ops = pick.slice().sort((x, y) => x.at.localeCompare(y.at)).map((o) => ({ key: o.key, card: o.card, at: o.at, dir: o.dir, kind: o.kind, amount: (o.part / 100).toFixed(2), part: o.part < o.sum, title: o.kind === "refund" ? clean(shopTitle(o)) : o.title, co: o.kind === "transfer" ? "" : o.co || "", dept: o.kind === "transfer" ? "" : o.dept || "", item: o.kind === "transfer" ? "" : o.item || "", note: clean(o.note, 200), doc: (link(o) || {}).doc || "", confirm: !!o.confirm }));
      try {
        let saved = 0; const ask = new Map(), done = new Set();
        for (let i = 0; i < ops.length; i += 50) { const r = await Api.rpc("pcard_save", { p: { ops: ops.slice(i, i + 50) } }); saved += r.saved; r.done.forEach((k) => done.add(k)); r.ask.forEach((x) => ask.set(x.key, x)); }
        if (!alive() || !S) return;
        S.ops.forEach((o) => { if (done.has(o.key)) { o.saved = true; o.on = false; } o.ask = ask.get(o.key) || null; });
        toast(`Сохранено: ${saved}`);
        if (ask.size) { S.f = "on"; drawF(); } else { per.from = S.from; per.to = S.to; const cs = new Set(S.ops.filter((o) => o.saved).map((o) => o.card)); per.card = cs.size === 1 ? [...cs][0] : ""; view = "ops"; journal(); }
      } catch (e) { if (alive()) { b.disabled = false; toast(say(e)); } }
    }
    // возврат ищет свою покупку по названию: берём то же название, что у покупки в этой выписке или внесённой раньше
    function shopTitle(o) { const s = shopOf(o.raw), b = S.ops.find((x) => x.dir === "out" && shopOf(x.raw) === s) || D.ops.find((x) => x.kind === "expense" && shopOf(x.title) === s) || D.rules.map((x) => ({ title: x.t })).find((x) => shopOf(x.title) === s); return b ? b.title : o.title; }
    journal();
  }
  const root = typeof window !== "undefined" ? window : globalThis;
  root.adonaiPcard = Object.assign(page, { core });
})();
