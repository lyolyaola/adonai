/* Наличные чеки ФОП (Оля, 28.12.2026: «наличные, сколько пробито, это же тоже увеличивает оборот ФОПу… Сделай загрузку»).
   Файл — «Детальний звіт з ПРРО «Каса»» ПриватБанка (PDF). Он разбирается здесь, в браузере, и никуда не отправляется: на сервер уходят точка, период и суммы наличными.
   Вид отчёта — по инструкции банка «ПРРО «Каса»», раздел 5.2. Если в файле что-то не так, как там, файл не берётся: лучше отказ, чем неверная сумма. */
(() => {
  /* ================= разбор отчёта (без страницы, проверяется отдельно) ================= */
  const low = (s) => String(s == null ? "" : s).toLowerCase().replace(/[’`ʼ]/g, "'").replace(/\s+/g, " ").trim();
  const err = (code, x) => Object.assign(new Error(code), { code, x });
  const pad = (n) => String(n).padStart(2, "0"), iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`, last = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const MON = ["січ", "лют", "берез", "квіт", "трав", "черв", "лип", "серп", "верес", "жовт", "листопад", "груд"];   // січень / січня
  const monOf = (w) => MON.findIndex((m) => w.startsWith(m)) + 1;
  // копейки целым числом: «35 900.00 UAH», «35 900,00»; другой вид суммы не угадываем
  function cents(s) {
    const m = String(s).replace(/[\s\u00a0\u202f]/g, "").replace(/(uah|грн\.?|₴)$/i, "").match(/^[-\u2212\u2013]?(\d+)[.,](\d{2})$/);
    return m ? Number(m[1]) * 100 + Number(m[2]) : null;
  }
  // куски текста страницы -> строки сверху вниз, в строке слева направо
  function lines(items) {
    const rows = [];
    for (const i of items.filter((x) => x.s.trim()).sort((a, b) => b.y - a.y || a.x - b.x)) {
      const r = rows[rows.length - 1];
      if (r && Math.abs(r.y - i.y) <= Math.max(2, i.h * 0.45)) r.it.push(i); else rows.push({ y: i.y, it: [i] });
    }
    return rows.map((r) => ({ it: r.it.sort((a, b) => a.x - b.x), text: join(r.it) }));
  }
  function join(it) { let s = "", end = null; for (const i of it) { if (end != null && i.x - end > i.h * 0.18 && !/\s$/.test(s) && !/^\s/.test(i.s)) s += " "; s += i.s; end = i.x + i.w; } return s.replace(/[\s\u00a0\u202f]+/g, " ").trim(); }

  // «Січень 2025», «01.12.2026 – 15.12.2026», «1 грудня 2026 – 15 грудня 2026», «1–15 грудня 2026», «15.12.2026»
  function period(text) {
    const s = low(text).replace(/[–—−]/g, "-").replace(/ р\.?(?= |$)/g, "").replace(/^(за )?(період|дата)[: ]*/, "").replace(/^(з|від) /, "").replace(/ (по|до) /g, " - ").replace(/\s*-\s*/g, " - ").trim(); let m;
    if ((m = s.match(/^([а-яіїєґ']+) (\d{4})$/)) && monOf(m[1])) { const k = monOf(m[1]); return { from: iso(m[2], k, 1), to: iso(m[2], k, last(+m[2], k)) }; }
    const D = "(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})", W = "(\\d{1,2}) ([а-яіїєґ']+) (\\d{4})", ok = (y, k, d) => k >= 1 && k <= 12 && d >= 1 && d <= last(+y, +k) ? iso(y, +k, +d) : null;
    const two = (a, b) => a && b && a <= b ? { from: a, to: b } : null;
    if ((m = s.match(new RegExp(`^${D}(?: - ${D})?$`)))) return two(ok(m[3], +m[2], +m[1]), m[4] ? ok(m[6], +m[5], +m[4]) : ok(m[3], +m[2], +m[1]));
    if ((m = s.match(new RegExp(`^${W}(?: - ${W})?$`)))) return two(ok(m[3], monOf(m[2]), +m[1]), m[4] ? ok(m[6], monOf(m[5]), +m[4]) : ok(m[3], monOf(m[2]), +m[1]));
    if ((m = s.match(/^(\d{1,2})(?: ([а-яіїєґ']+))? - (\d{1,2}) ([а-яіїєґ']+) (\d{4})$/))) return two(ok(m[5], monOf(m[2] || m[4]), +m[1]), ok(m[5], monOf(m[4]), +m[3]));
    return null;
  }
  const RATE = /^[а-яґєії]\s*[-–—]\s*.*(пдв|акциз)|(пдв|акциз)\s*\d+\s*%/i, PAGE = /^((стор\.?|сторінка)\s*)?\d+(\s*(\/|з|із)\s*\d+)?$/i, TOTAL = /^(загалом|усього|всього|разом)/i;

  /* pages: [[{s, x, y, w, h}]]; made — день, когда отчёт сделан: «Грудень 2026», скачанный 28-го, — это 1–28 декабря */
  function parse(pages, made, today) {
    const all = pages.flatMap((p) => lines(p)), txt = all.map((l) => l.text).join("\n"), t = low(txt);
    if (!t) throw err("no_text");
    if (/(зведений|узагальнений)\s+звіт/.test(t)) throw err("summary");
    if (!/детальний\s+звіт/.test(t) || !/каса/.test(t)) throw err("other");
    let i = all.findIndex((l) => /детальний\s+звіт/i.test(l.text)), per = null;
    const secs = []; let head = [], cur = null, col = null, grp = null;
    const near = (l, re) => l.it.find((x) => re.test(low(x.s)));
    for (i++; i < all.length; i++) {
      const l = all[i], s = low(l.text);
      if (/тип оплати/.test(s) && /сума/.test(s)) {   // шапка таблицы: новая точка или та же таблица на следующей странице
        const k = [near(l, /^тип оплати|^тип$/), l.it.find((x) => /операці/.test(low(x.s))), near(l, /^кількість/), near(l, /^сума/)];
        if (!/тип операції/.test(s) || !/кількість чеків/.test(s) || k.some((x) => !x)) throw err("other");
        const ops = l.it.filter((x) => x.x < k[2].x && x.x > k[0].x && /^(тип|операції|тип операції)$/.test(low(x.s)));
        col = { op: Math.min(...ops.map((x) => x.x)), n: k[2].x, sum: k[2].x + (l.it.filter((x) => x.x >= k[2].x && x.x < k[3].x).reduce((a, x) => Math.max(a, x.x + x.w), k[2].x) - k[2].x) };
        const name = head.join(" ").trim();
        if (name || !cur) { if (grp && grp.length) throw err("cut"); if (!name) throw err("no_point"); cur = { p: name, cash: [0, 0], ret: [0, 0], card: 0, tot: 0 }; secs.push(cur); grp = []; }
        head = []; continue;
      }
      if (!per && !cur && (per = period(l.text))) { head = []; continue; }
      const c = col ? ["", "", "", ""] : null; if (col) { const g = [[], [], [], []]; l.it.forEach((x) => g[x.x < col.op - 2 ? 0 : x.x < col.n - 2 ? 1 : x.x < col.sum ? 2 : 3].push(x)); g.forEach((a, k) => { c[k] = join(a); }); }
      const sum = c ? cents(c[3]) : null, n = c && /^\d[\d ]*$/.test(c[2]) ? Number(c[2].replace(/ /g, "")) : null;
      if (cur && sum != null && n != null) {
        const pay = low(c[0]), op = low(c[1]);
        if (TOTAL.test(pay) && !op) {   // «Загалом» закрывает группу: наша сумма обязана сойтись с суммой банка
          if (!grp.length || grp.reduce((a, x) => a + x[0], 0) !== sum || grp.reduce((a, x) => a + x[1], 0) !== n) throw err("bad_sum", cur.p);
          grp = []; cur.tot++; continue;
        }
        const back = op.startsWith("повернення"), sale = op.startsWith("продаж");
        if (!back && !sale) throw err("other_op", c[1] || "—");
        if (pay === "готівка") { const a = back ? cur.ret : cur.cash; a[0] += sum; a[1] += n; } else if (/^картка/.test(pay)) cur.card += back ? -sum : sum; else throw err("other_pay", c[0] || "—");
        grp.push([sum, n]); continue;
      }
      if (cur && c && (c[3] || c[2]) && /\d/.test(c[2] + c[3]) && /^(готівка|картка|загалом)/.test(low(c[0]))) throw err("bad_row", l.text);
      if (RATE.test(l.text) || PAGE.test(l.text)) continue;
      head.push(l.text);
    }
    if (!per) throw err("no_period");
    if (!secs.length) throw err("empty");
    if (grp.length || secs.some((s) => !s.tot)) throw err("cut");
    // общий итог по всем точкам в оборот второй раз не берём, только сверяем
    const tot = secs.filter((s) => TOTAL.test(s.p)), pts = secs.filter((s) => !TOTAL.test(s.p)), S = (a, k) => a.reduce((x, s) => x + s[k][0], 0);
    if (!pts.length) throw err("empty");
    if (tot.length > 1 || tot.length && (S(tot, "cash") !== S(pts, "cash") || S(tot, "ret") !== S(pts, "ret"))) throw err("bad_sum", "Загалом");
    const by = new Map(); for (const s of pts) { const k = keyOf(s.p); if (by.has(k)) throw err("twice", s.p); by.set(k, s); }
    const cap = [made, today].filter(Boolean).sort()[0];
    if (cap && per.from > cap) throw err("future"); if (cap && per.to > cap) per.to = cap;
    if (per.from.slice(0, 4) !== per.to.slice(0, 4)) throw err("two_years");
    if ((Date.parse(per.to) - Date.parse(per.from)) / 864e5 > 30) throw err("long");
    return { ...per, points: pts.map((s) => ({ p: s.p.slice(0, 160), sale: s.cash[0], ret: s.ret[0], n: s.cash[1], nr: s.ret[1] })), card: pts.reduce((a, s) => a + s.card, 0), text: t };
  }
  const keyOf = (s) => String(s || "").toLowerCase().replace(/[«»"“”„''’`]/g, "").replace(/\s+/g, " ").trim();   // как app_private.fop_cash_key
  // чей отчёт: код ФОП в файле, ФИО в файле или его названии, иначе эти же точки уже загружали
  function owner(rep, file, cos, points) {
    const hay = " " + low(rep.text + " " + String(file || "").replace(/[_\-.]+/g, " ")) + " ", bare = (c) => low(c.k).replace(/^(фоп|тов)[, ]+/, "");
    const one = (a) => { const u = [...new Set(a)]; return u.length === 1 ? u[0] : u.length ? null : undefined; };
    const code = one(cos.filter((c) => c.code && new RegExp(`(^|\\D)${c.code}(\\D|$)`).test(hay)).map((c) => c.id));
    const name = one(cos.filter((c) => bare(c).split(" ").length > 1 && hay.includes(" " + bare(c) + " ")).map((c) => c.id));
    if (code && name && code !== name) return { co: null, how: "" };   // код одного, имя другого: пусть выберет человек
    if (code !== undefined) return { co: code, how: "code" }; if (name !== undefined) return { co: name, how: "name" };
    const sets = rep.points.map((x) => points.filter((q) => q.p === keyOf(x.p)).map((q) => q.co)), hit = sets.filter((a) => a.length);
    if (!hit.length) return { co: null, how: "" };
    const common = [...new Set(hit[0])].filter((id) => hit.every((a) => a.includes(id)));
    return { co: common.length === 1 ? common[0] : null, how: "point" };
  }
  let lib = null; const base = (document.currentScript && document.currentScript.src || "assets/fop-cash.js").replace(/[^/]*$/, "");
  async function readPdf(buf) {
    if (buf.byteLength > 20e6) throw err("too_big");
    if (new TextDecoder("latin1").decode(buf.slice(0, 1024)).indexOf("%PDF") < 0) throw err("not_pdf");
    if (!lib) lib = import(base + "pdf/pdf.min.js?v=6").then((m) => { m.GlobalWorkerOptions.workerSrc = base + "pdf/pdf.worker.min.js?v=6"; return m; }).catch((e) => { lib = null; throw e; });
    const m = await lib, task = m.getDocument({ data: new Uint8Array(buf), disableFontFace: true, isEvalSupported: false, useWasm: false, enableXfa: false, stopAtErrors: false });
    let doc; try { doc = await task.promise; } catch (e) { throw err(/password/i.test(String(e && e.name)) ? "locked" : "bad_file"); }
    try {
      if (doc.numPages > 60) throw err("too_big");
      const pages = []; for (let p = 1; p <= doc.numPages; p++) { const c = await (await doc.getPage(p)).getTextContent(); pages.push(c.items.filter((i) => typeof i.str === "string").map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width || 0, h: Math.hypot(i.transform[2], i.transform[3]) || i.height || 10 }))); }
      const inf = ((await doc.getMetadata().catch(() => null)) || {}).info || {}, d = String(inf.CreationDate || "").match(/^D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:Z|([+-])(\d\d)'?(\d\d)?)?/);
      const at = d ? Date.UTC(+d[1], d[2] - 1, +d[3], +d[4], +d[5]) - (d[7] ? (d[7] === "-" ? -1 : 1) * (d[8] * 60 + +(d[9] || 0)) * 6e4 : 0) : null;
      return { pages, made: at };
    } finally { task.destroy(); }
  }
  const kyiv = (ms) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv" }).format(new Date(ms));

  /* ================= окно ================= */
  const nf = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }), m0 = (v) => nf.format(Math.round(Number(v) || 0)), c2 = (k) => new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(k / 100);
  const dm = (s) => s ? s.slice(8, 10) + "." + s.slice(5, 7) : "", span = (a, b) => dm(a) + "–" + dm(b);
  const year = { y: null };

  async function open(ctx, only) {
    const { Api, esc, openDrawer, toast, lang } = ctx, t = (ru, uk, en) => lang === "uk" ? uk : lang === "en" ? en : ru, $ = (s) => document.querySelector("#drawerBody " + s);
    const MN = t("янв фев мар апр май июн июл авг сен окт ноя дек", "січ лют бер кві тра чер лип сер вер жов лис гру", "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec").split(" ");
    const ERR = {
      not_pdf: t("Это не PDF. Скачай отчёт в «Касе» кнопкой со стрелкой.", "Це не PDF. Завантаж звіт у «Касі» кнопкою зі стрілкою.", "Not a PDF."), bad_file: t("Файл повреждён. Скачай его ещё раз.", "Файл пошкоджено. Завантаж його ще раз.", "The file is damaged."),
      locked: t("Файл под паролем.", "Файл під паролем.", "The file is locked."), no_text: t("В файле картинка, а не отчёт. Скачай его в «Касе» кнопкой со стрелкой, не печатью.", "У файлі картинка, а не звіт. Завантаж його в «Касі» кнопкою зі стрілкою.", "The file is an image."),
      summary: t("Это сводный отчёт. Нужен «Детальний звіт»: в нём видна каждая точка.", "Це зведений звіт. Потрібен «Детальний звіт»: у ньому видно кожну точку.", "Use the detailed report."),
      other: t("Это не «Детальний звіт» из «Касы», или банк поменял его вид.", "Це не «Детальний звіт» з «Каси», або банк змінив його вигляд.", "Not a detailed Kasa report."), no_period: t("Не вижу в отчёте, за какие он дни.", "Не бачу у звіті, за які він дні.", "No period in the report."),
      empty: t("В отчёте нет ни одной точки.", "У звіті немає жодної точки.", "The report is empty."), cut: t("Отчёт обрывается: последней суммы «Загалом» нет.", "Звіт обривається: немає останньої суми «Загалом».", "The report is cut."),
      bad_sum: t("Суммы не сходятся с «Загалом»: {x}.", "Суми не сходяться із «Загалом»: {x}.", "Totals do not match: {x}."), no_point: t("Не вижу названия точки.", "Не бачу назви точки.", "No point name."), bad_row: t("Не поняла строку: {x}", "Не зрозуміла рядок: {x}", "Unreadable row: {x}"),
      other_op: t("Незнакомая операция: {x}.", "Незнайома операція: {x}.", "Unknown operation: {x}."), other_pay: t("Незнакомый вид оплаты: {x}.", "Незнайомий вид оплати: {x}.", "Unknown payment: {x}."), twice: t("Точка в отчёте дважды: {x}.", "Точка у звіті двічі: {x}.", "Point listed twice: {x}."),
      future: t("Дни отчёта ещё не наступили.", "Дні звіту ще не настали.", "The period is in the future."), two_years: t("Отчёт захватывает два года. Сделай отдельно за каждый.", "Звіт захоплює два роки. Зроби окремо за кожен.", "Split the report by year."), long: t("Отчёт длиннее 31 дня.", "Звіт довший за 31 день.", "Longer than 31 days."),
      too_big: t("Файл слишком большой.", "Файл завеликий.", "The file is too big."), not_allowed: t("Нет права загружать.", "Немає права завантажувати.", "Not allowed."), bad_period: t("Дни отчёта не подходят.", "Дні звіту не підходять.", "Bad period."), bad_points: t("Точки в отчёте не подходят.", "Точки у звіті не підходять.", "Bad points."),
      other_fop: t("Этот же отчёт уже записан другому ФОП.", "Цей самий звіт уже записано іншому ФОП.", "Already loaded for another owner."), overlap: t("Дни пересекаются с уже загруженным отчётом {x}. Возьми отчёт за целый месяц.", "Дні перетинаються з уже завантаженим звітом {x}. Візьми звіт за цілий місяць.", "Overlaps the loaded report {x}."),
      net: t("Не получилось. Проверь интернет и попробуй ещё раз.", "Не вийшло. Перевір інтернет і спробуй ще раз.", "Failed. Try again.")
    };
    const say = (e) => { const m = String(e && (e.code && ERR[e.code] ? e.code : e.message) || e), k = Object.keys(ERR).find((x) => new RegExp("(^|\\W)" + x + "($|\\W)").test(m)) || "net"; return ERR[k].replace("{x}", k === "overlap" ? (m.match(/overlap ([\d.]+–[\d.]+)/) || [])[1] || "" : String(e.x || "").slice(0, 80)); };
    let D = null, Q = [], wide = only || null, busy = false; const thisY = Number(ctx.isoToday().slice(0, 4)); if (!year.y) year.y = thisY;
    openDrawer(`<div class="fcz"><h2 class="fcz-h">${t("Наличные чеки ФОП", "Готівкові чеки ФОП", "Cash receipts")}</h2><div class="fcz-body"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`);
    const alive = () => $(".fcz-body");
    async function load() { try { D = await Api.rpc("fop_cash_open", { p: { year: year.y } }); } catch (e) { if (alive()) $(".fcz-body").innerHTML = `<p class="muted">${esc(say(e))}</p>`; return; } draw(); }
    const short = (s) => String(s || "").replace(/^(ФОП|ТОВ)[, ]+/i, "").replace(/^(\S+) (\S)\S* (\S)\S*$/, "$1 $2. $3."), cos = () => D.lim.rows.filter((r) => r.g || r.miss),
      brief = (k) => D.lim.rows.filter((r) => short(r.k) === short(k)).length > 1 ? String(k).replace(/^(ФОП|ТОВ)[, ]+/i, "").replace(/^(\S+ \S+) (\S)\S*$/, "$1 $2.") : short(k);   // у однофамильцев имя целиком
    // «янв–мар, май»: месяцы подряд одной чертой
    function months(a) { const n = a.map((s) => Number(s.slice(5))), out = []; for (let i = 0; i < n.length; i++) { let j = i; while (n[j + 1] === n[j] + 1) j++; out.push(j > i ? MN[n[i] - 1] + "–" + MN[n[j] - 1] : MN[n[i] - 1]); i = j; } return out.join(", "); }

    function draw() {
      if (!alive()) return; const rows = cos().sort((a, b) => (Number(b.pct) || 0) - (Number(a.pct) || 0)), miss = rows.reduce((a, r) => a + (Number(r.fee_miss) || 0), 0), T = (k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0), dup = T("dup");
      $(".fcz-body").innerHTML = `
        <div class="fcz-top">${D.edit ? `<label class="btn btn-primary btn-sm fcz-up">${t("Загрузить отчёты «Касы»", "Завантажити звіти «Каси»", "Upload Kasa reports")}<input type="file" accept=".pdf,application/pdf" multiple hidden></label>` : ""}
          <span class="fcz-y">${[thisY, thisY - 1].map((y) => `<button type="button" class="chip${y === year.y ? " on" : ""}" data-y="${y}">${y}</button>`).join("")}</span></div>
        <div class="fcz-q"></div>
        ${D.edit ? `<details class="fcz-how"><summary>${t("Где взять отчёт", "Де взяти звіт", "Where to get it")}</summary><ol>
          <li>${t("«Приват24 для бизнеса» нужного ФОП: «Каса» → «Зміни і чеки» → «Сформувати звіт».", "«Приват24 для бізнесу» потрібного ФОП: «Каса» → «Зміни і чеки» → «Сформувати звіт».", "Privat24: Kasa → Зміни і чеки → Сформувати звіт.")}</li>
          <li>${t("«Детальний звіт», период один месяц, все точки и все ПРРО.", "«Детальний звіт», період один місяць, усі точки й усі ПРРО.", "Detailed, one month, all points.")}</li>
          <li>${t("Галочки: «Готівка», «Продаж», «Повернення» и все налоговые ставки.", "Галочки: «Готівка», «Продаж», «Повернення» й усі податкові ставки.", "Tick cash, sales, returns, all rates.")}</li>
          <li>${t("Скачай PDF и загрузи сюда. Можно сразу много файлов.", "Завантаж PDF і додай сюди. Можна одразу багато файлів.", "Upload the PDFs here.")}</li></ol></details>` : ""}
        <table class="fcz-t"><thead><tr><th>ФОП</th><th>${t("Банк", "Банк", "Bank")}</th><th>${t("Комиссия", "Комісія", "Fee")}</th><th>${t("Наличные", "Готівка", "Cash")}</th><th>${t("Вместе", "Разом", "Total")}</th><th>%</th></tr></thead><tbody>
        ${rows.map((r) => { const p = Number(r.pct) || 0, miss = r.miss || [], ld = D.loads.filter((x) => x.co === r.id), on = wide === r.id;
          return `<tr class="fcz-r${on ? " on" : ""}" data-co="${esc(r.id)}"><td title="${esc(r.k)}">${esc(brief(r.k))}</td><td class="num">${m0(r.bank)}</td><td class="num"${r.fee_miss ? ` title="${t("Без комиссии в выписке: ", "Без комісії у виписці: ", "No fee stated: ")}${r.fee_miss}"` : ""}>${r.fee == null ? "—" : m0(r.fee)}${r.fee_miss ? "?" : ""}</td><td class="num">${r.cash == null ? "—" : m0(r.cash)}</td><td class="num"><b>${m0(r.v)}</b></td><td class="num ${p >= 95 ? "bad" : p >= 80 ? "warn" : ""}">${r.lim ? p.toFixed(1) : "—"}</td></tr>
            ${miss.length ? `<tr class="fcz-m"><td colspan="6">${t("нет чеков", "немає чеків", "missing")}: ${esc(months(miss))}</td></tr>` : ""}
            ${on ? `<tr class="fcz-d"><td colspan="6">${ld.length ? ld.map((x) => { const need = ((D.terms || {})[r.code] || {})[x.d_from.slice(0, 7)], few = need > x.points.length;
              return `<div><span class="num">${span(x.d_from, x.d_to)}</span><span class="fcz-pt" title="${esc(x.points.map((q) => q.p + ": " + m0(q.sale - q.ret)).join("\n"))}">${t("точек", "точок", "points")} ${x.points.length}${few ? ` <i class="warn">${t("по карте платили на", "карткою платили на", "card at")} ${need}</i>` : ""}</span><span class="num">${m0(x.sale - x.ret)}</span>${D.edit ? `<button type="button" class="link-btn" data-del="${esc(x.id)}">${t("Убрать", "Прибрати", "Remove")}</button>` : ""}</div>`; }).join("") : `<div class="muted">${t("Отчётов ещё нет.", "Звітів ще немає.", "No reports yet.")}</div>`}</td></tr>` : ""}`; }).join("")}
        </tbody><tfoot><tr><td>${t("Всего", "Усього", "Total")}</td><td class="num">${m0(T("bank"))}</td><td class="num">${m0(T("fee"))}</td><td class="num">${m0(T("cash"))}</td><td class="num"><b>${m0(T("v"))}</b></td><td></td></tr></tfoot></table>
        <p class="fc-note">${t("Наличные = чеки минус возвраты. Оплаты картой уже в банке, второй раз не считаются.", "Готівка = чеки мінус повернення. Оплати карткою вже в банку, вдруге не рахуються.", "Cash = receipts minus returns. Card payments are already in the bank.")}${dup ? " " + t("Внесённая на счёт выручка {s} ₴ из банка вычтена.", "Внесену на рахунок виручку {s} ₴ з банку віднято.", "Deposited cash {s} ₴ is deducted.").replace("{s}", m0(dup)) : ""} ${t("Комиссия — то, что банк удержал с оплат картой: для налоговой это тоже оборот. Взята из выписки.", "Комісія — те, що банк утримав з оплат карткою: для податкової це теж оборот. Взята з виписки.", "Fee: kept by the bank from card payments, taken from statements.")}${miss ? " " + t("Знак ? — у {n} оплат комиссии в выписке нет, она не добавлена.", "Знак ? — у {n} оплат комісії у виписці немає, її не додано.", "? — {n} payments state no fee.").replace("{n}", miss) : ""}</p>`;
      const up = $(".fcz-up input"); if (up) up.onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; take(f); };
      drawQ();
    }
    function drawQ() {
      const box = $(".fcz-q"); if (!box) return; const good = Q.filter((q) => q.rep && q.co && !q.bad && !q.same);
      box.innerHTML = !Q.length ? "" : `<div class="fcz-files">${Q.map((q, i) => `<div class="fcz-f${q.bad ? " bad" : ""}"><div class="fcz-f1"><b title="${esc(q.name)}">${q.rep ? span(q.rep.from, q.rep.to) + "." + q.rep.from.slice(2, 4) : esc(q.name)}</b>${q.rep ? `<span title="${esc(q.rep.points.map((p) => p.p + ": " + c2(p.sale) + (p.ret ? " − " + c2(p.ret) : "")).join("\n"))}">${t("точек", "точок", "points")} ${q.rep.points.length}</span><span class="num">${c2(q.sale)}${q.ret ? ` − ${c2(q.ret)}` : ""} ₴</span>` : ""}<button type="button" class="link-btn" data-drop="${i}" aria-label="${t("Не брать", "Не брати", "Skip")}">✕</button></div>
          ${q.rep ? `<select class="select sel-sm" data-who="${i}"><option value="">${t("Чей отчёт?", "Чий звіт?", "Whose report?")}</option>${cos().map((c) => `<option value="${esc(c.id)}"${c.id === q.co ? " selected" : ""}>${esc(c.k)}</option>`).join("")}</select>` : ""}
          <small>${q.bad ? esc(q.bad) : q.wait ? t("Проверяю…", "Перевіряю…", "Checking…") : q.same ? t("Уже загружен, суммы те же.", "Уже завантажено, суми ті самі.", "Already loaded.") : [!q.co ? t("Выбери ФОП, дальше эти точки узнаю сама.", "Обери ФОП, далі ці точки впізнаю сама.", "Pick the owner once.") : q.old ? t("Заменит прежний отчёт за эти дни.", "Замінить попередній звіт за ці дні.", "Replaces the earlier report.") : "", !q.ret ? t("Возвратов нет: стояла ли галочка «Повернення»?", "Повернень немає: чи стояла галочка «Повернення»?", "No returns: was the box ticked?") : ""].filter(Boolean).join(" ")}</small></div>`).join("")}</div>
        <button type="button" class="btn btn-primary btn-sm" data-save ${good.length && !busy ? "" : "disabled"}>${t("Записать", "Записати", "Save")}${good.length ? `: ${good.length}, ${m0(good.reduce((a, q) => a + q.sale - q.ret, 0) / 100)} ₴` : ""}</button>`;
    }
    const arg = (q, check) => ({ p: { company: q.co, from: q.rep.from, to: q.rep.to, points: q.rep.points, check } });
    async function check(q) {
      q.bad = q.same = q.old = null; if (!q.co) return;
      const twin = Q.find((o) => o !== q && o.rep && !o.bad && o.co === q.co && o.rep.from <= q.rep.to && o.rep.to >= q.rep.from && o.rep.points.some((a) => q.rep.points.some((b) => keyOf(a.p) === keyOf(b.p))) && Q.indexOf(o) < Q.indexOf(q));
      if (twin) { q.bad = t("Те же дни и точки уже есть в другом файле выше.", "Ті самі дні й точки вже є в іншому файлі вище.", "Same days and points as a file above."); return; }
      q.wait = true; const co = q.co; try { const r = await Api.rpc("fop_cash_save", arg(q, true)); if (q.co === co) { q.same = !!r.same; q.old = r.old || 0; } } catch (e) { if (q.co === co) q.bad = say(e); } q.wait = false;
    }
    async function take(files) {
      for (const f of files.slice(0, 60)) { const q = { name: f.name, wait: true }; Q.push(q); drawQ();
        try { const { pages, made } = await readPdf(await f.arrayBuffer()); q.rep = parse(pages, kyiv(made || f.lastModified || Date.now()), ctx.isoToday()); q.sale = q.rep.points.reduce((a, p) => a + p.sale, 0); q.ret = q.rep.points.reduce((a, p) => a + p.ret, 0); const o = owner(q.rep, f.name, cos(), D.points); q.co = o.co; delete q.rep.text; await check(q); }
        catch (e) { q.bad = say(e); } q.wait = false; if (!alive()) return; drawQ(); }
    }
    const root = $(".fcz");
    root.addEventListener("change", async (e) => {
      const s = e.target.closest("[data-who]"); if (!s) return; const q = Q[Number(s.dataset.who)]; q.co = s.value || null; await check(q);
      // те же точки в остальных файлах — тот же ФОП
      const k = q.rep.points.map((p) => keyOf(p.p)).sort().join("|"); for (const o of Q) if (o !== q && o.rep && !o.co && q.co && o.rep.points.map((p) => keyOf(p.p)).sort().join("|") === k) { o.co = q.co; await check(o); }
      if (alive()) drawQ();
    });
    root.addEventListener("click", async (e) => {
      const y = e.target.closest("[data-y]"), d = e.target.closest("[data-del]"), x = e.target.closest("[data-drop]"), r = e.target.closest("[data-co]");
      if (y) { year.y = Number(y.dataset.y); load(); return; }
      if (x) { Q.splice(Number(x.dataset.drop), 1); drawQ(); return; }
      if (d) { if (!confirm(t("Убрать этот отчёт из оборота?", "Прибрати цей звіт з обороту?", "Remove this report?"))) return; d.disabled = true; try { await Api.rpc("fop_cash_del", { p: { id: d.dataset.del } }); toast(t("Отчёт убран", "Звіт прибрано", "Removed")); } catch (er) { toast(say(er)); } await load(); if (ctx.changed) ctx.changed(); return; }
      if (e.target.closest("[data-save]")) {
        if (busy) return; busy = true; drawQ(); let n = 0; const left = [];
        for (const q of Q) { if (!q.rep || !q.co || q.bad) { left.push(q); continue; } if (q.same) continue; try { await Api.rpc("fop_cash_save", arg(q, false)); n++; } catch (er) { q.bad = say(er); left.push(q); } }
        Q = left; busy = false; if (n) toast(t("Записано отчётов: ", "Записано звітів: ", "Saved: ") + n); if (alive()) await load(); if (n && ctx.changed) ctx.changed(); return;
      }
      if (r) { wide = wide === r.dataset.co ? null : r.dataset.co; draw(); }
    });
    await load();
  }
  window.FopCash = { open, core: { parse, period, cents, lines, owner, keyOf, readPdf, kyiv } };
})();
