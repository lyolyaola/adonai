/* «Кто сколько работает» на Главной (assets/team-board.js): часы, документы 1С и работа на сайте по людям за день, неделю или месяц.
   Те же данные, что в «Фотографии дня» (public.workday_board рядом с workday_day). Три показателя стоят отдельно и в один балл не складываются.
   Строгий CSP: без inline style="" и onclick="". */
(function () {
  "use strict";
  const TOP = 7, KEEP = 5 * 60000, PREF = "adonai.team";
  const cache = new Map();   // период → { at, d }: возврат на Главную не считает месяц заново
  let owner = null;
  const shift = (iso, kind, n) => {
    const x = new Date(iso + "T12:00:00Z");
    if (kind === "month") { x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n); } else x.setUTCDate(x.getUTCDate() + n * (kind === "week" ? 7 : 1));
    return x.toISOString().slice(0, 10);
  };
  const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());

  window.adonaiTeamBoard = function (box, ctx) {
    if (!box) return;
    const { Api, esc } = ctx, lang = ctx.lang, me = ctx.me && ctx.me();
    if (owner !== me) { cache.clear(); owner = me; }
    const tr = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
    const loc = lang === "uk" ? "uk-UA" : lang === "en" ? "en-GB" : "ru-RU";
    let pref = {}; try { pref = JSON.parse(localStorage.getItem(PREF) || "{}") || {}; } catch (_) { /* без памяти выбора */ }
    let kind = ["day", "week", "month"].includes(pref.p) ? pref.p : "month", sort = ["h", "docs", "site"].includes(pref.s) ? pref.s : "docs";
    let day = today(), all = false, seq = 0, d = null, err = false;
    const save = () => { try { localStorage.setItem(PREF, JSON.stringify({ p: kind, s: sort })); } catch (_) { /* не страшно */ } };

    const num = (v) => Number(v || 0).toLocaleString("uk-UA");
    const dur = (m) => { m = Math.round(Number(m) || 0); const h = Math.floor(m / 60), r = m % 60, H = tr("ч", "год", "h"), M = tr("мин", "хв", "min"); return h ? `${num(h)} ${H}${r && h < 100 ? ` ${r} ${M}` : ""}` : `${r} ${M}`; };
    const dm = (iso, o) => new Date(iso + "T12:00:00Z").toLocaleDateString(loc, { timeZone: "UTC", ...(o || { day: "numeric", month: "short" }) });
    const dayKyiv = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date(ts));
    const hm = (ts) => new Date(ts).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" });
    const words = (s) => String(s || "").toLowerCase().split(/[^\p{L}]+/u).filter((x) => x.length > 2);   // чужой логин 1С под человеком виден, свой не повторяем
    const VAL = { h: (r) => r.h_min == null ? -1 : r.h_min, docs: (r) => r.docs, site: (r) => r.site_min };
    const title = () => {
      if (kind === "day") return day === today() ? tr("сегодня", "сьогодні", "today") : dm(day);
      if (kind === "month") { const [y, m] = day.split("-"); const s = new Date(Date.UTC(+y, +m - 1, 1, 12)).toLocaleDateString(loc, { month: "long", timeZone: "UTC" }); return `${s} ${y}`; }
      const x = new Date(day + "T12:00:00Z"), a = shift(day, "day", -((x.getUTCDay() + 6) % 7)); return `${dm(a)} – ${dm(shift(a, "day", 6))}`;
    };
    const COLS = [["h", tr("Рабочие часы", "Робочі години", "Work hours")], ["docs", tr("Документы 1С", "Документи 1С", "1C documents")], ["site", tr("На сайте", "На сайті", "On the site")]];
    const isLast = () => { const n = shift(day, kind, 1), t = today(); return kind === "day" ? n > t : kind === "month" ? n.slice(0, 7) > t.slice(0, 7) : shift(n, "day", -((new Date(n + "T12:00:00Z").getUTCDay() + 6) % 7)) > t; };

    function cell(k, r, max) {
      const v = Math.max(0, VAL[k](r)), w = max > 0 && v > 0 ? Math.max(2, Math.round(v / max * 100)) : 0;
      const days = (n) => n ? `${n} ${tr("дн.", "дн.", "d")}` : "";
      let main, sub = "", tip;
      if (k === "h") {
        main = r.h_min == null ? tr("нет отметок", "немає позначок", "no marks") : dur(r.h_min);
        sub = r.h_min == null ? (r.docs_hours ? `${num(r.docs_hours)} ${tr("ч в 1С", "год в 1С", "h in 1C")}` : "") : r.live ? tr("на работе", "на роботі", "at work") : kind === "day" ? "" : days(r.h_days);
        tip = r.h_min == null ? tr("Нет ни отметок начала и конца дня, ни часов в Табеле. Это не значит, что человек не работал.", "Немає ні позначок початку й кінця дня, ні годин у Табелі. Це не означає, що людина не працювала.", "No start/end marks and no timesheet hours. It does not mean the person was not working.") + (r.docs_hours ? " " + tr("«Ч в 1С»: в скольких разных часах с 7:00 до 22:00 у человека были документы.", "«Год в 1С»: у скількох різних годинах з 7:00 до 22:00 у людини були документи.", "“h in 1C”: distinct hours between 7:00 and 22:00 with documents.") : "") : tr("По отметкам начала и конца дня и Табелю", "За позначками початку й кінця дня та Табелем", "From start/end marks and the timesheet");
      } else if (k === "docs") {
        main = num(r.docs); sub = kind === "day" ? "" : days(r.docs_days);
        tip = r.docs ? tr("Документы, где человек стоит ответственным", "Документи, де людина відповідальна", "Documents where the person is responsible") : tr("Документов на этого человека нет", "Документів на цю людину немає", "No documents for this person");
      } else {
        main = r.site_min ? dur(r.site_min) : r.site_acts ? "" : "—"; sub = r.site_acts ? `${num(r.site_acts)} ${tr("действ.", "дій", "actions")}` : "";
        tip = tr("Минуты, когда человек был активен на сайте, и записи в Журнале регистрации", "Хвилини, коли людина була активна на сайті, і записи в Журналі реєстрації", "Active minutes on the site and entries in the Registration log");
      }
      return `<span class="tb-c tb-k-${k}${k === sort ? " on" : ""}${k === "h" && r.h_min == null ? " none" : ""}" title="${esc(tip)}"><span class="tb-bar"><i data-tb-w="${w}"></i></span><b class="num">${esc(main)}</b><em>${esc(sub)}</em></span>`;
    }
    function rowsHtml() {
      if (err) return `<div class="tb-empty">${esc(tr("Не получилось загрузить. Нажмите период ещё раз.", "Не вдалося завантажити. Натисніть період ще раз.", "Could not load. Press the period again."))}</div>`;
      if (!d) return `<div class="tb-empty"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
      const rows = (d.rows || []).slice().sort((a, b) => VAL[sort](b) - VAL[sort](a) || b.docs - a.docs || b.site_min - a.site_min || String(a.name).localeCompare(b.name, "uk"));
      if (!rows.length) return `<div class="tb-empty">${esc(tr("За этот период данных ещё нет.", "За цей період даних ще немає.", "No data for this period yet."))}</div>`;
      const max = {}; for (const [k] of COLS) max[k] = Math.max(0, ...rows.map(VAL[k]));
      const shown = all ? rows : rows.slice(0, TOP);
      return shown.map((r, i) => {
        const own = words(r.name), other = (r.logins || []).filter((n) => !words(n).some((x) => own.includes(x))), sub = [r.position, other.length ? "1С: " + other.join(", ") : ""].filter(Boolean).join(" · ");
        return `<button type="button" class="tb-r" data-tb="${esc(r.key)}"><span class="tb-n num">${VAL[sort](r) > 0 ? i + 1 : ""}</span><span class="tb-p"><b>${esc(r.name)}</b>${sub ? `<small title="${esc(sub)}">${esc(sub)}</small>` : ""}</span>${COLS.map(([k]) => cell(k, r, max[k])).join("")}</button>`;
      }).join("") + (rows.length > TOP ? `<button type="button" class="link-btn tb-more" data-tb-all>${esc(all ? tr("Свернуть", "Згорнути", "Collapse") : tr("Показать всех", "Показати всіх", "Show all") + ` (${rows.length})`)}</button>` : "");
    }
    function noteHtml() {
      if (!d) return "";
      const out = [];
      out.push(tr("Порядок: по столбцу «", "Порядок: за стовпцем «", "Order: by “") + COLS.find(([k]) => k === sort)[1] + tr("», нажмите другой, чтобы сменить.", "», натисніть інший, щоб змінити.", "”, press another column to change."));
      out.push(tr("Работа у всех разная: мало документов не значит, что человек мало работал.", "Робота в усіх різна: мало документів не означає, що людина мало працювала.", "Jobs differ: few documents does not mean little work."));
      if (d.rows && d.rows.length && !d.rows.some((r) => r.h_min != null)) out.push(tr("Часы появятся, когда люди начнут нажимать «Начать рабочий день» в «Моём дне» или когда заполнят Табель.", "Години з'являться, коли люди почнуть натискати «Почати робочий день» у «Моєму дні» або коли заповнять Табель.", "Hours appear once people press “Start workday” in “My day” or the timesheet is filled."));
      if (d.site_since && d.site_since > d.from && d.site_since <= d.to) out.push(tr("Время на сайте считается с ", "Час на сайті рахується з ", "Site time is counted since ") + dm(d.site_since, { day: "numeric", month: "long" }) + ".");
      return out.map((x) => `<span>${esc(x)}</span>`).join(" ");
    }
    function asof() {
      if (!d || d.to < d.today && d.onec_at && dayKyiv(d.onec_at) > d.to) return "";   // период закрыт и выгрузка уже после него
      const o = d.onec_at ? (dayKyiv(d.onec_at) === d.today ? "" : dm(dayKyiv(d.onec_at)) + ", ") + hm(d.onec_at) : tr("нет", "немає", "none");
      return `${tr("1С: выгрузка", "1С: вивантаження", "1C: export")} ${o} · ${tr("сайт", "сайт", "site")}: ${hm(d.now)}`;
    }
    function paint() {
      const P = [["day", tr("День", "День", "Day")], ["week", tr("Неделя", "Тиждень", "Week")], ["month", tr("Месяц", "Місяць", "Month")]];
      box.innerHTML = `<section class="card tb fade-in" aria-label="${esc(tr("Кто сколько работает", "Хто скільки працює", "Who works how much"))}">
        <div class="tb-top"><b class="tb-t">${esc(tr("Кто сколько работает", "Хто скільки працює", "Who works how much"))}</b>
          <div class="tb-per"><div class="seg" role="group">${P.map(([k, n]) => `<button type="button" data-tb-p="${k}"${k === kind ? ' class="on" aria-pressed="true"' : ""}>${esc(n)}</button>`).join("")}</div>
            <span class="tb-nav"><button type="button" data-tb-go="-1" aria-label="${esc(tr("Раньше", "Раніше", "Earlier"))}">‹</button><span>${esc(title())}</span><button type="button" data-tb-go="1"${isLast() ? " disabled" : ""} aria-label="${esc(tr("Позже", "Пізніше", "Later"))}">›</button></span></div>
          <span class="tb-as num">${esc(asof())}</span></div>
        <div class="tb-h"><span></span><span>${esc(tr("Сотрудник", "Співробітник", "Employee"))}</span>${COLS.map(([k, n]) => `<button type="button" data-tb-s="${k}"${k === sort ? ' class="on" aria-pressed="true"' : ""}>${esc(n)}${k === sort ? " ↓" : ""}</button>`).join("")}</div>
        <div class="tb-b">${rowsHtml()}</div><div class="tb-note">${noteHtml()}</div></section>`;
      box.querySelectorAll("[data-tb-w]").forEach((el) => { el.style.width = el.dataset.tbW + "%"; });
    }
    async function load(force) {
      const my = ++seq, key = kind + "|" + day, hit = cache.get(key);
      err = false;
      if (!force && hit && Date.now() - hit.at < KEEP) { d = hit.d; paint(); return; }
      d = null; paint();
      let r = null;
      try { r = await Api.rpc("workday_board", { p: { period: kind, day } }); cache.set(key, { at: Date.now(), d: r }); } catch (_) { err = true; }
      if (my !== seq || !box.isConnected) return;
      d = r; paint();
    }
    box.onclick = (e) => {
      const q = (s) => e.target.closest(s); let b;
      if ((b = q("[data-tb-p]"))) { kind = b.dataset.tbP; day = today(); all = false; save(); load(err); }
      else if ((b = q("[data-tb-go]"))) { day = shift(day, kind, Number(b.dataset.tbGo)); if (day > today()) day = today(); all = false; load(); }
      else if ((b = q("[data-tb-s]"))) { sort = b.dataset.tbS; save(); paint(); }
      else if (q("[data-tb-all]")) { all = !all; paint(); }
      else if ((b = q("[data-tb]"))) {
        const r = ((d && d.rows) || []).find((x) => x.key === b.dataset.tb); if (!r) return;
        // часы только из Табеля: в «Фотографии дня» такого человека нет, открываем его карточку
        if (!r.last_day) { if (r.emp_id && ctx.openEmpCard) ctx.openEmpCard(r.emp_id); return; }
        location.hash = "#/workday?" + (kind === "month" ? "m=" + d.from.slice(0, 7) : "d=" + (kind === "day" ? day : r.last_day)) + "&who=" + encodeURIComponent(r.key);
      }
    };
    load(ctx.force);
  };
})();
