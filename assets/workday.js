/* Фотография рабочего дня (assets/workday.js):
   1) window.adonaiWorkday — раздел «Фотография дня» для руководителя (день по часам: сайт + 1С + минутные отчёты; месяц и премии в Зарплату).
   2) window.adonaiStaffWorkday — живой блок внутри Карточки сотрудника (привязка 1С, почасовка, отчёты, начисление премии в ведомость ЗП).
   3) window.adonaiMyWorkday — вкладка «Мой день» в Личном кабинете сотрудника (минутный отчёт в конце дня + его цифры дня + премии).
   Строгий CSP: без inline style="" и onclick="". */
(function () {
  const KYIV = "Europe/Kyiv";
  const HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
  const MOODS = {
    great: ["😊 Отлично", "😊 Чудово", "😊 Great"],
    ok: ["🙂 Нормально", "🙂 Нормально", "🙂 Normal"],
    hard: ["😅 Сложно", "😅 Складно", "😅 Tough"]
  };
  const OFFSITE_CATS = [
    { k: "calls", ico: "📞", ru: "Звонки и мессенджеры", uk: "Дзвінки й месенджери", en: "Calls & chats" },
    { k: "meetings", ico: "🤝", ru: "Встречи и переговоры", uk: "Зустрічі й переговори", en: "Meetings" },
    { k: "trips", ico: "🚗", ru: "Выезды и маршруты", uk: "Виїзди й маршрути", en: "Trips & routes" },
    { k: "other_apps", ico: "💻", ru: "Другие программы (Приват24, Медок, почта)", uk: "Інші програми (Приват24, Медок, пошта)", en: "Other apps" },
    { k: "field_work", ico: "📦", ru: "Точки, склад, производство", uk: "Точки, склад, виробництво", en: "Field / warehouse" },
    { k: "paperwork", ico: "📋", ru: "Бумажные документы и учёт", uk: "Паперові документи й облік", en: "Paperwork" }
  ];
  const WORK_MODES = {
    office: ["🏢 В офисе", "🏢 В офісі", "🏢 Office"],
    field: ["🚗 В разъездах (маршрут)", "🚗 У роз'їздах (маршрут)", "🚗 Field / routes"],
    hybrid: ["🔄 Смешанный (офис + выезды)", "🔄 Змішаний (офіс + виїзди)", "🔄 Hybrid"]
  };
  const MONTHS_RU = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  const MONTHS_UK = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];

  const trOf = (lang) => (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const catMeta = (k) => OFFSITE_CATS.find((c) => c.k === k) || { k, ico: "🌍", ru: k, uk: k, en: k };
  const catName = (k, lang) => { const c = catMeta(k); return lang === "uk" ? c.uk : lang === "en" ? c.en : c.ru; };
  const modeLabel = (m, lang) => { const x = WORK_MODES[m] || WORK_MODES.office; return lang === "uk" ? x[1] : lang === "en" ? x[2] : x[0]; };
  const isoToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: KYIV }).format(new Date());
  const shiftDay = (iso, d) => { const x = new Date(iso + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
  const shiftMon = (ym, d) => { const [y, m] = ym.split("-").map(Number); const x = new Date(Date.UTC(y, m - 1 + d, 1)); return x.toISOString().slice(0, 7); };
  const fmtMon = (ym, lang) => { const [y, m] = ym.split("-").map(Number); return ((lang === "uk" ? MONTHS_UK : MONTHS_RU)[m - 1] || m) + " " + y; };
  const fmtDay = (iso) => iso ? String(iso).slice(0, 10).split("-").reverse().join(".") : "";
  const fmtHM = (ts) => ts ? new Date(ts).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit", timeZone: KYIV }) : "";
  const fmtMin = (m, tr) => { m = Number(m) || 0; return m >= 60 ? `${Math.floor(m / 60)} ${tr("ч", "год", "h")} ${m % 60} ${tr("мин", "хв", "m")}` : `${m} ${tr("мин", "хв", "m")}`; };
  const fmtMoney = (v) => Number(v || 0).toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₴";
  const applyBars = (root) => { root.querySelectorAll("[data-wd-h]").forEach((el) => { el.style.height = el.dataset.wdH + "%"; }); };
  const isMob = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "") || (window.innerWidth <= 760 && "ontouchstart" in window);
  const fmtDist = (m, tr) => m == null ? "" : m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} ${tr("км", "км", "km")}` : `${m} ${tr("м", "м", "m")}`;
  const mapUrl = (lat, lng) => (lat != null && lng != null) ? `https://www.google.com/maps?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}` : "";
  function routeMapUrl(s) {
    const pts = [];
    const add = (lat, lng) => {
      if (lat == null || lng == null) return;
      const p = `${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
      if (!pts.length || pts[pts.length - 1] !== p) pts.push(p);
    };
    add(s.start_lat ?? s.lat, s.start_lng ?? s.lng);
    (s.pings || []).forEach((q) => add(q.lat, q.lng));
    add(s.end_lat, s.end_lng);
    if (pts.length < 2) return pts.length === 1 ? `https://www.google.com/maps?q=${pts[0]}` : "";
    return `https://www.google.com/maps/dir/${pts.slice(0, 12).join("/")}`;
  }
  function parseCoords(s) {
    const m = String(s || "").match(/(-?\d{1,2}\.\d{3,})[,\s/]+(-?\d{1,3}\.\d{3,})/);
    if (!m) return null;
    const lat = Number(m[1]), lng = Number(m[2]);
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
  }
  function getGeo() {
    const device = isMob() ? "mobile" : "desktop";
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve({ lat: null, lng: null, acc: null, device, denied: true });
      let done = false;
      const fin = (v) => { if (!done) { done = true; resolve(v); } };
      const tm = setTimeout(() => fin({ lat: null, lng: null, acc: null, device, denied: true }), 12000);
      navigator.geolocation.getCurrentPosition(
        (pos) => { clearTimeout(tm); fin({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Math.round(pos.coords.accuracy || 0), device, denied: false }); },
        () => { clearTimeout(tm); fin({ lat: null, lng: null, acc: null, device, denied: true }); },
        { enableHighAccuracy: true, timeout: 11000, maximumAge: 30000 }
      );
    });
  }
  /* Фоновый авто-пинг геолокации, пока у сотрудника открыта рабочая смена и открыта вкладка сайта */
  const geoWatch = {
    timer: null, api: null, lastAt: 0, onPing: null, wiredVis: false,
    start(api, onPing) {
      this.api = api;
      if (onPing) this.onPing = onPing;
      if (!this.wiredVis) {
        this.wiredVis = true;
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible" && this.timer && Date.now() - this.lastAt > 5 * 60000) this.ping();
        });
      }
      if (this.timer) return;
      this.timer = setInterval(() => {
        if (document.visibilityState === "visible") this.ping();
      }, 10 * 60000);
    },
    stop() {
      if (this.timer) { clearInterval(this.timer); this.timer = null; }
      this.onPing = null;
    },
    async ping() {
      if (!this.api) return;
      try {
        const g = await getGeo();
        const r = await this.api.rpc("office_shift_ping", { p: { kind: "auto", lat: g.lat, lng: g.lng, acc: g.acc } });
        this.lastAt = Date.now();
        if (r && !r.ok && r.error === "no_open_shift") { this.stop(); return; }
        if (r && r.ok && !r.skipped && this.onPing) this.onPing(r.ping);
      } catch (_) { /* тихо повторим в следующий интервал */ }
    }
  };

  function geoBadge(status, locName, dist, lat, lng, tr, esc) {
    if (!status) return "";
    const u = mapUrl(lat, lng), d = fmtDist(dist, tr);
    let txt = "";
    if (status === "office") txt = `📍 ${locName || tr("В офисе", "В офісі", "At office")}${d ? " · " + d : ""}`;
    else if (status === "outside") txt = `⚠ ${tr("Вне офиса", "Поза офісом", "Outside office")}${d ? " (" + d + (locName ? " " + tr("от", "від", "from") + " " + locName : "") + ")" : ""}`;
    else if (status === "low_acc") txt = `~ ${tr("Низкая точность", "Низька точність", "Low accuracy")}${d ? " · " + d : ""}`;
    else if (status === "no_office") txt = `📍 ${tr("Координаты записаны", "Координати записано", "GPS recorded")}`;
    else txt = `⚠ ${tr("Без геолокации", "Без геолокації", "No GPS")}`;
    return `<span class="wd-geo ${esc(status)}">${esc(txt)}</span>${u ? ` <a class="wd-map-link" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(tr("Карта ↗", "Карта ↗", "Map ↗"))}</a>` : ""}`;
  }
  function renderShiftPings(s, tr, esc) {
    const ps = s.pings || [];
    const rUrl = routeMapUrl(s);
    if (!ps.length && !rUrl) return "";
    return `<div class="wd-pings">
      ${ps.slice(-8).map((q) => {
        const u = mapUrl(q.lat, q.lng);
        const lbl = q.note ? q.note : (q.geo_status === "office" ? (q.loc_name || tr("Офис", "Офіс", "Office")) : q.geo_status === "outside" ? (fmtDist(q.dist_m, tr) || tr("Вне офиса", "Поза офісом", "Outside")) : tr("Точка", "Точка", "Point"));
        const inner = `${q.kind === "checkin" ? "📍" : "•"} ${fmtHM(q.at)} ${esc(lbl)}`;
        return u ? `<a class="wd-ping${q.kind === "checkin" ? " checkin" : ""}" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
          : `<span class="wd-ping${q.kind === "checkin" ? " checkin" : ""}">${inner}</span>`;
      }).join("")}
      ${ps.length > 0 && rUrl ? `<a class="wd-map-link" href="${esc(rUrl)}" target="_blank" rel="noopener noreferrer">🗺 ${esc(tr("Маршрут дня на карте ↗", "Маршрут дня на карті ↗", "Day route on map ↗"))}</a>` : ""}
    </div>`;
  }
  function renderShiftsList(shifts, tr, esc, allowFix) {
    if (!shifts || !shifts.length) return "";
    return `<div class="wd-sh-list">${shifts.map((s) => {
      const live = !s.ended_at && !s.lost;
      const dur = s.mins != null ? fmtMin(s.mins, tr) : live ? fmtMin(Math.max(1, Math.round((Date.now() - new Date(s.started_at).getTime()) / 60000)), tr) : "";
      const head = live
        ? `🟢 <b>${esc(tr("На работе с ", "На роботі з ", "Working since ") + fmtHM(s.started_at))}</b>${dur ? ` <span class="wd-pos">(${esc(dur)})</span>` : ""}`
        : s.lost
          ? `⚠ <b>${esc(tr("Забытая смена с ", "Забута зміна з ", "Unclosed shift ") + fmtDay(s.started_at) + " " + fmtHM(s.started_at))}</b>`
          : `⏱ <b>${esc(fmtDay(s.started_at))} · ${fmtHM(s.started_at)}–${fmtHM(s.ended_at)}</b>${dur ? ` <span class="wd-pos">(${esc(dur)})</span>` : ""}`;
      return `<div class="wd-sh-row">
        <div>${head}</div>
        <div>
          ${geoBadge(s.start_geo, s.start_loc, s.start_dist, s.start_lat, s.start_lng, tr, esc)}
          ${s.end_geo ? ` <span class="wd-pos">→</span> ${geoBadge(s.end_geo, s.end_loc, s.end_dist, s.end_lat, s.end_lng, tr, esc)}` : ""}
        </div>
        ${allowFix && s.lost ? `<form class="wd-fix-form" data-wd-fix="${s.id}"><input class="input" type="time" name="tm" value="18:00" required><button type="submit" class="btn btn-sm">${esc(tr("Закрыть", "Закрити", "Close"))}</button></form>` : ""}
        ${renderShiftPings(s, tr, esc)}
      </div>`;
    }).join("")}</div>`;
  }
  function renderOffsiteTags(items, profCats, lang, tr, esc) {
    if (!items || !items.length) return "";
    const hasProf = Array.isArray(profCats) && profCats.length > 0;
    return `<div class="wd-off-tags">${items.map((x) => {
      const m = catMeta(x.cat);
      const extra = hasProf && !profCats.includes(x.cat);
      return `<span class="wd-off-tag${extra ? " extra" : ""}" title="${extra ? esc(tr("Этой категории нет в профиле должности сотрудника", "Цієї категорії немає у профілі посади", "Not in role profile")) : ""}">${m.ico} ${esc(catName(x.cat, lang))}: ${esc(fmtMin(x.mins, tr))}${x.note ? ` — ${esc(x.note)}` : ""}${extra ? ` · ${esc(tr("вне профиля", "поза профілем", "off-profile"))}` : ""}</span>`;
    }).join("")}</div>`;
  }
  function renderProfileBox(prof, empId, isManager, lang, tr, esc, openByDefault) {
    const p = prof || { purpose: "", duties: "", work_mode: "office", offsite_cats: [], route_plan: "", track_gps: false, shift_prompt_exempt: false };
    const cats = Array.isArray(p.offsite_cats) ? p.offsite_cats : [];
    const filled = !!(p.purpose || p.duties || cats.length || p.route_plan);
    const title = isManager
      ? tr("Профиль должности и функции сотрудника", "Профіль посади та функції співробітника", "Role profile & duties")
      : tr("Мои функции, обязанности и работа вне сайта", "Мої функції, обов'язки та робота поза сайтом", "My role & duties");
    const sumTags = [
      filled ? modeLabel(p.work_mode, lang) : "",
      p.track_gps ? "📡 GPS" : "",
      isManager && p.shift_prompt_exempt ? tr("без отметки входа", "без відмітки входу", "no shift prompt") : ""
    ].filter(Boolean).join(" · ");
    return `<details class="wd-prof-box"${openByDefault || (!filled && !isManager) ? " open" : ""}>
      <summary>
        <span>📋 ${esc(title)}</span>
        <span class="wd-pos">${sumTags ? esc(sumTags) : esc(tr("не заполнено", "не заповнено", "not filled"))}</span>
      </summary>
      ${p.purpose ? `<div class="wd-prof-sub"><b>${esc(tr("Зачем нанят:", "Навіщо найнятий:", "Role purpose:"))}</b> ${esc(p.purpose)}</div>` : `<div class="wd-prof-sub">${esc(tr("Пропишите, зачем нанят сотрудник, какие функции исполняет и какая работа вне сайта входит в его день — по этому профилю сайт показывает загрузку.", "Пропишіть, навіщо найнятий співробітник, які функції виконує і яка робота поза сайтом входить у його день.", "Describe role purpose, duties, and expected offsite work."))}</div>`}
      <form class="wd-form" data-wd-prof-form="${empId || ""}">
        <label>${esc(tr("Зачем нанят / главная задача должности", "Навіщо найнятий / головна задача посади", "Role purpose"))}
          <input class="input" type="text" name="purpose" maxlength="500" value="${esc(p.purpose || "")}" placeholder="${esc(tr("Например: вести оптовых клиентов, контролировать оплаты и ездить по точкам", "Наприклад: вести оптових клієнтів, контролювати оплати й їздити по точках", "Main role objective…"))}">
        </label>
        <label>${esc(tr("Основные функции и ежедневные обязанности", "Основні функції та щоденні обов'язки", "Daily duties"))}
          <textarea class="input" name="duties" maxlength="1500" placeholder="${esc(tr("Что входит в работу каждый день / неделю…", "Що входить у роботу щодня / щотижня…", "Key responsibilities…"))}">${esc(p.duties || "")}</textarea>
        </label>
        <div class="wd-form-row">
          <label>${esc(tr("Формат работы", "Формат роботи", "Work mode"))}
            <select class="select input" name="work_mode">
              ${Object.keys(WORK_MODES).map((k) => `<option value="${k}"${(p.work_mode || "office") === k ? " selected" : ""}>${esc(modeLabel(k, lang))}</option>`).join("")}
            </select>
          </label>
          <label>${esc(tr("Маршрут / точки / зона работы (если есть выезды)", "Маршрут / точки / зона роботи (якщо є виїзди)", "Planned route / area"))}
            <input class="input" type="text" name="route_plan" maxlength="500" value="${esc(p.route_plan || "")}" placeholder="${esc(tr("Например: точки Кременчуг, ПриватБанк, оптовые клиенты", "Наприклад: точки Кременчук, ПриватБанк, оптові клієнти", "Route / points…"))}">
          </label>
        </div>
        <div>
          <div class="wd-pos"><b>${esc(tr("Какая работа вне сайта и 1С входит в обязанности:", "Яка робота поза сайтом і 1С входить в обов'язки:", "Expected offsite work:"))}</b></div>
          <div class="wd-prof-cats">
            ${OFFSITE_CATS.map((c) => `<label class="wd-cat-chk"><input type="checkbox" name="cat" value="${c.k}"${cats.includes(c.k) ? " checked" : ""}> ${c.ico} ${esc(catName(c.k, lang))}</label>`).join("")}
          </div>
        </div>
        ${isManager ? `<label class="check-row"><input type="checkbox" name="track_gps"${p.track_gps ? " checked" : ""}> 📡 ${esc(tr("Держать геолокацию включённой в течение всего рабочего дня (авто-точки маршрута пока открыт сайт)", "Тримати геолокацію увімкненою протягом усього робочого дня (авто-точки маршруту поки відкрито сайт)", "Keep GPS tracking active during shift"))}</label>
        <label class="check-row"><input type="checkbox" name="shift_prompt_exempt"${p.shift_prompt_exempt ? " checked" : ""}> 🔓 ${esc(tr("Отметка «Начать рабочий день» не обязательна (не показывать окно при входе на сайт)", "Відмітка «Почати робочий день» не обов'язкова (не показувати вікно при вході на сайт)", "Workday start prompt is optional (hide login modal)"))}</label>` : ""}
        <div class="wd-form-row">
          <button type="submit" class="btn btn-sm btn-primary">${esc(tr("Сохранить профиль должности", "Зберегти профіль посади", "Save role profile"))}</button>
          ${p.updated_role === "self" && isManager ? `<span class="wd-pos">${esc(tr("Заполнено самим сотрудником", "Заповнено самим співробітником", "Filled by employee"))}</span>` : ""}
        </div>
      </form>
    </details>`;
  }
  function wireProfileBox(root, ctx, empId, isManager, onSaved) {
    const tr = trOf(ctx.lang);
    const f = root.querySelector("[data-wd-prof-form]");
    if (!f) return;
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
      const cats = [...f.querySelectorAll('input[name="cat"]:checked')].map((x) => x.value);
      const payload = {
        employee_id: empId || undefined,
        purpose: f.elements.purpose.value,
        duties: f.elements.duties.value,
        work_mode: f.elements.work_mode.value,
        route_plan: f.elements.route_plan.value,
        offsite_cats: cats,
        as_self: !isManager
      };
      if (isManager && f.elements.track_gps) payload.track_gps = f.elements.track_gps.checked;
      if (isManager && f.elements.shift_prompt_exempt) payload.shift_prompt_exempt = f.elements.shift_prompt_exempt.checked;
      try {
        await ctx.Api.rpc("workday_profile_save", { p: payload });
        ctx.toast(tr("Профиль должности сохранён", "Профіль посади збережено", "Role profile saved"));
        if (window.adonaiShiftRefresh) window.adonaiShiftRefresh();
        if (onSaved) onSaved();
      } catch (_) {
        ctx.toast(tr("Не удалось сохранить профиль", "Не вдалося зберегти профіль", "Failed to save profile"));
        btn.disabled = false;
      }
    };
  }

  function renderHours(onecHrs, siteHrs, tr, esc, compact) {
    const oh = onecHrs || {}, sh = siteHrs || {};
    let maxO = 0, maxS = 0;
    for (const h of HOURS) {
      maxO = Math.max(maxO, Number(oh[String(h)] || 0));
      maxS = Math.max(maxS, Number(sh[String(h)] || 0));
    }
    // Если были документы/действия в 00..06 (например, выгрузка в полночь), покажем подсказку
    let nightO = 0;
    for (let h = 0; h < 7; h++) nightO += Number(oh[String(h)] || 0);
    if (!maxO && !maxS && !nightO) return "";
    const cols = HOURS.map((h) => {
      const ov = Number(oh[String(h)] || 0), sv = Number(sh[String(h)] || 0);
      const op = maxO ? Math.max(ov ? 14 : 0, Math.round(ov / maxO * 100)) : 0;
      const sp = maxS ? Math.max(sv ? 14 : 0, Math.round(sv / maxS * 100)) : 0;
      const tip = `${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00` +
        (ov ? ` · 1С: ${ov} ${tr("док.", "док.", "docs")}` : "") +
        (sv ? ` · ${tr("сайт", "сайт", "site")}: ${sv}` : "");
      return `<div class="wd-h" title="${esc(tip)}">
        <div class="wd-h-bars">
          ${ov ? `<span class="wd-bar onec" data-wd-h="${op}"></span>` : (!sv ? `<span class="wd-bar zero"></span>` : "")}
          ${sv ? `<span class="wd-bar site" data-wd-h="${sp}"></span>` : ""}
        </div>
        <span class="wd-h-lbl">${String(h).padStart(2, "0")}</span>
      </div>`;
    }).join("");
    return `<div class="wd-hrs-wrap">
      <div class="wd-hrs-head">
        <span>${esc(compact ? tr("Документы 1С по часам", "Документи 1С по годинах", "1C docs by hour") : tr("Активность по часам (07:00 – 21:00)", "Активність по годинах (07:00 – 21:00)", "Hourly activity (07:00 – 21:00)"))}</span>
        <span class="wd-hrs-leg">
          ${maxO ? `<span><i class="wd-dot onec"></i>1С</span>` : ""}
          ${maxS ? `<span><i class="wd-dot site"></i>${esc(tr("Сайт", "Сайт", "Site"))}</span>` : ""}
          ${nightO ? `<span>${esc(tr("Ночью/авто: ", "Вночі/авто: ", "Night/auto: ") + nightO)}</span>` : ""}
        </span>
      </div>
      <div class="wd-hrs">${cols}</div>
    </div>`;
  }

  /* =====================================================================
     1. ГЛАВНЫЙ РАЗДЕЛ «ФОТОГРАФИЯ ДНЯ» (ДЛЯ РУКОВОДИТЕЛЯ)
     ===================================================================== */
  window.adonaiWorkday = function (main, ctx) {
    const tr = trOf(ctx.lang), esc = ctx.esc;
    let tab = "day", day = isoToday(), mon = day.slice(0, 7), seq = 0;
    const go = window.donaiGo && window.donaiGo("workday"); if (go && go.tab === "month") tab = "month";   // Donai: «Открыть» нужную вкладку
    let dayData = null, monData = null;
    // переход с Главной («Кто сколько работает»): #/workday?d=2026-12-23&who=… или ?m=2026-12&who=…
    const link = new URLSearchParams((location.hash.split("?")[1]) || "");
    let who = link.get("who") || "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(link.get("d") || "") && link.get("d") <= day) { day = link.get("d"); mon = day.slice(0, 7); }
    else if (/^\d{4}-\d{2}$/.test(link.get("m") || "") && link.get("m") <= mon) { mon = link.get("m"); tab = "month"; }
    function pickWho(box) {
      if (!who) return;
      const el = [...box.querySelectorAll("[data-wd-key]")].find((x) => x.dataset.wdKey === who); who = "";
      if (el) { el.classList.add("wd-pick"); el.scrollIntoView({ block: "center" }); }
    }

    function shell() {
      main.innerHTML = `<div class="wd fade-in">
        <div class="wd-head">
          <h1 class="page-title">${esc(tr("Фотография рабочего дня", "Фотографія робочого дня", "Workday photo"))}</h1>
          <div class="wd-head-acts" id="wdHeadActs"></div>
        </div>
        <div class="wd-tabs">
          <button type="button" class="chip${tab === "day" ? " on" : ""}" data-wd-tab="day">📸 ${esc(tr("День по часам", "День по годинах", "Hourly day"))}</button>
          <button type="button" class="chip${tab === "month" ? " on" : ""}" data-wd-tab="month">🏆 ${esc(tr("Месяц и премии (в Зарплату)", "Місяць і премії (у Зарплату)", "Month & bonuses"))}</button>
        </div>
        <div id="wdBody"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>
      </div>`;
      main.querySelectorAll("[data-wd-tab]").forEach((b) => {
        b.onclick = () => { if (tab !== b.dataset.wdTab) { tab = b.dataset.wdTab; shell(); load(); } };
      });
      renderHeadActs();
    }

    function renderHeadActs() {
      const box = main.querySelector("#wdHeadActs");
      if (!box) return;
      if (tab === "day") {
        box.innerHTML = `<div class="wd-nav">
          <button type="button" id="wdPrev" aria-label="${esc(tr("Вчера", "Вчора", "Prev"))}">‹</button>
          <input type="date" id="wdDate" value="${esc(day)}" aria-label="${esc(tr("Дата", "Дата", "Date"))}">
          <button type="button" id="wdNext" aria-label="${esc(tr("Следующий день", "Наступний день", "Next"))}">›</button>
        </div>
        ${day !== isoToday() ? `<button type="button" class="btn btn-sm" id="wdToday">${esc(tr("Сегодня", "Сьогодні", "Today"))}</button>` : ""}
        ${ctx.askAi ? `<button type="button" class="btn btn-sm" id="wdAskAi">✨ ${esc(tr("Разбор с Donai", "Розбір із Donai", "Analyze with Donai"))}</button>` : ""}`;
        box.querySelector("#wdPrev").onclick = () => { day = shiftDay(day, -1); renderHeadActs(); load(); };
        box.querySelector("#wdNext").onclick = () => { day = shiftDay(day, 1); renderHeadActs(); load(); };
        box.querySelector("#wdDate").onchange = (e) => { if (e.target.value) { day = e.target.value; renderHeadActs(); load(); } };
        const td = box.querySelector("#wdToday"); if (td) td.onclick = () => { day = isoToday(); renderHeadActs(); load(); };
        const aiB = box.querySelector("#wdAskAi"); if (aiB) aiB.onclick = () => ctx.askAi(tr(`Разбери Фотографию дня команды за ${fmtDay(day)}: по каждому сотруднику свяжи профиль должности, смену с геолокацией, работу на сайте и в 1С, работу вне сайта и отчёт. Покажи, у кого всё логично, а где есть разрывы или вопросы.`, `Розбери Фотографію дня команди за ${fmtDay(day)}: по кожному співробітнику зв'яжи профіль посади, зміну з геолокацією, роботу на сайті та в 1С, роботу поза сайтом і звіт.`, `Analyze the team's workday photo for ${fmtDay(day)}: connect role profile, shift & GPS, site/1C, offsite work and wrap-up.`));
      } else {
        box.innerHTML = `<div class="wd-nav">
          <button type="button" id="wdMPrev" aria-label="${esc(tr("Прошлый месяц", "Минулий місяць", "Prev"))}">‹</button>
          <span class="wd-mon-lbl">${esc(fmtMon(mon, ctx.lang))}</span>
          <button type="button" id="wdMNext" aria-label="${esc(tr("Следующий месяц", "Наступний місяць", "Next"))}">›</button>
        </div>
        ${ctx.askAi ? `<button type="button" class="btn btn-sm" id="wdAskAiM">✨ ${esc(tr("Разбор месяца с Donai", "Розбір місяця з Donai", "Analyze month"))}</button>` : ""}
        <a class="btn btn-sm" href="#/paysheet">${esc(tr("Открыть Ведомость ЗП →", "Відкрити Відомість ЗП →", "Open Payroll →"))}</a>`;
        box.querySelector("#wdMPrev").onclick = () => { mon = shiftMon(mon, -1); renderHeadActs(); load(); };
        box.querySelector("#wdMNext").onclick = () => { mon = shiftMon(mon, 1); renderHeadActs(); load(); };
        const aiM = box.querySelector("#wdAskAiM"); if (aiM) aiM.onclick = () => ctx.askAi(tr(`Разбери загрузку команды за ${fmtMon(mon, ctx.lang)}: свяжи профили должностей, отработанные часы, 1С, сайт, работу вне сайта и отчёты. Кто как реально загружен и на что обратить внимание перед начислением премий?`, `Розбери завантаження команди за ${fmtMon(mon, ctx.lang)}: профілі посад, години, 1С, сайт, роботу поза сайтом і звіти.`, `Analyze team workload for ${fmtMon(mon, ctx.lang)} across profiles, shifts, 1C, site and offsite work.`));
      }
    }

    async function load() {
      const my = ++seq, box = main.querySelector("#wdBody");
      if (!box) return;
      box.innerHTML = `<div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
      try {
        if (tab === "day") {
          dayData = await ctx.Api.rpc("workday_day", { p: { day } });
          if (my !== seq || !box.isConnected) return;
          drawDay(box, dayData); pickWho(box);
        } else {
          monData = await ctx.Api.rpc("workday_month", { p: { month: mon + "-01" } });
          if (my !== seq || !box.isConnected) return;
          drawMonth(box, monData); pickWho(box);
        }
      } catch (_) {
        if (my === seq && box.isConnected) box.innerHTML = `<div class="card wd-empty">${esc(tr("Не удалось загрузить Фотографию дня. Попробуйте обновить.", "Не вдалося завантажити Фотографію дня. Спробуйте оновити.", "Failed to load Workday photo."))}</div>`;
      }
    }

    function empSelectHtml(emps, attr, val) {
      return `<select class="select input wd-link-sel" ${attr}>
        <option value="">${esc(tr("Привязать к сотруднику…", "Прив'язати до співробітника…", "Link to employee…"))}</option>
        ${(emps || []).map((e) => `<option value="${e.id}"${String(e.id) === String(val) ? " selected" : ""}>${esc(e.name + (e.pos ? " · " + e.pos : ""))}</option>`).join("")}
      </select>`;
    }

    function drawDay(box, d) {
      const rows = (d && d.rows) || [], emps = (d && d.employees) || [], locs = (d && d.locations) || [], reqGeo = !!(d && d.require_office_geo);
      const totDocs = rows.reduce((s, r) => s + (Number(r.onec_docs) || 0), 0);
      const totMin = rows.reduce((s, r) => s + (Number(r.site_min) || 0), 0);
      const totRep = rows.filter((r) => r.report).length;

      box.innerHTML = `
        <div class="wd-kpis">
          <div class="wd-kpi"><small>${esc(tr("Работали в программе", "Працювали в програмі", "Active people"))}</small><b class="num">${rows.length}</b></div>
          <div class="wd-kpi"><small>${esc(tr("Документов в 1С", "Документів у 1С", "1C documents"))}</small><b class="num">${totDocs.toLocaleString("uk-UA")}</b></div>
          <div class="wd-kpi"><small>${esc(tr("Активное время на сайте", "Активний час на сайті", "Site active time"))}</small><b class="num">${esc(fmtMin(totMin, tr))}</b></div>
          <div class="wd-kpi"><small>${esc(tr("Сдано минутных отчётов", "Здано хвилинних звітів", "Daily reports"))}</small><b class="num">${totRep} / ${rows.length}</b></div>
        </div>
        <details class="wd-rules"${!locs.length ? " open" : ""}>
          <summary>📍 ${esc(tr("Офисы и контроль геолокации", "Офіси й контроль геолокації", "Offices & GPS geofence"))} (${locs.length})${reqGeo ? " · 🔒 " + esc(tr("Строгий режим: только из офиса", "Суворий режим: тільки з офісу", "Strict: office only")) : ""}</summary>
          <div class="field-note">${esc(tr("Добавьте один или несколько офисов: когда сотрудник нажимает «Начать рабочий день», сайт проверит расстояние и покажет, был ли он на работе или дома.", "Додайте один або кілька офісів: коли співробітник натискає «Почати робочий день», сайт перевірить відстань і покаже, чи був він на роботі.", "Add offices so employee shift check-ins verify office presence via GPS."))}</div>
          ${locs.length ? `<div class="wd-loc-list">${locs.map((l) => `<div class="wd-loc-item">
            <div><b>${esc(l.name)}</b> <span class="wd-pos">· ${esc(tr("радиус", "радіус", "radius"))} ${l.radius_m} ${esc(tr("м", "м", "m"))}</span></div>
            <div class="wd-link-row">
              <a class="wd-map-link" href="${esc(mapUrl(l.lat, l.lng))}" target="_blank" rel="noopener noreferrer">${esc(tr("На карте ↗", "На карті ↗", "Map ↗"))}</a>
              <button type="button" class="link-btn" data-wd-del-loc="${l.id}">${esc(tr("Удалить", "Видалити", "Delete"))}</button>
            </div>
          </div>`).join("")}</div>` : ""}
          <form class="wd-loc-form" id="wdLocForm">
            <label>${esc(tr("Название офиса", "Назва офісу", "Office name"))}<input class="input" type="text" name="name" required maxlength="100" placeholder="${esc(tr("Офис Кременчуг", "Офіс Кременчук", "Main office"))}"></label>
            <label>${esc(tr("Координаты или ссылка Google Карт", "Координати або посилання Google Карт", "Coords or Google Maps URL"))}<input class="input" type="text" name="coords" required placeholder="49.0680, 33.4105"></label>
            <label>${esc(tr("Радиус, м", "Радіус, м", "Radius, m"))}<input class="input num" type="number" name="rad" min="30" max="5000" value="200"></label>
            <button type="button" class="btn btn-sm" id="wdMyCoords">📍 ${esc(tr("Взять мою точку", "Взяти мою точку", "Use my GPS"))}</button>
            <button type="submit" class="btn btn-sm btn-primary">+ ${esc(tr("Добавить", "Додати", "Add"))}</button>
          </form>
          <div class="wd-rules-foot">
            <label class="check-row"><input type="checkbox" id="wdReqGeo"${reqGeo ? " checked" : ""}> ${esc(tr("Запретить начинать рабочий день вне офиса и без геолокации (если выключено — отметка проходит, но светится красным)", "Заборонити починати робочий день поза офісом і без геолокації (якщо вимкнено — відмітка проходить, але світиться червоним)", "Block shift start outside office / without GPS"))}</label>
          </div>
        </details>
        ${rows.length ? `<div class="wd-list">${rows.map((r) => {
          const siteRange = r.site_first ? `${fmtHM(r.site_first)}–${fmtHM(r.site_last)}` : "";
          const onecRange = r.onec_first ? `${fmtHM(r.onec_first)}–${fmtHM(r.onec_last)}` : "";
          const first1c = (r.onec_users && r.onec_users[0]) ? r.onec_users[0].id : "";
          const rep = r.report, prof = r.profile || null;
          const offMin = Number(rep && rep.offsite_min) || 0;
          const shMin = (r.shifts || []).reduce((s, x) => s + (Number(x.mins) || 0), 0);
          const offOver = shMin > 0 && offMin > shMin + 30;
          const moodLbl = rep && MOODS[rep.mood] ? MOODS[rep.mood][ctx.lang === "uk" ? 1 : ctx.lang === "en" ? 2 : 0] : "";
          return `<div class="wd-card" data-wd-key="${esc(r.key || "")}">
            <div class="wd-card-top">
              <div class="wd-who">
                <div class="wd-who-row">
                  <b>${esc(r.name)}</b>
                  ${r.position ? `<span class="wd-pos">${esc(r.position)}</span>` : ""}
                  ${prof ? `<span class="wd-pill mode">${esc(modeLabel(prof.work_mode, ctx.lang))}${prof.track_gps ? " · 📡" : ""}</span>` : ""}
                </div>
                ${prof && prof.purpose ? `<span class="wd-pos">📋 ${esc(prof.purpose)}</span>` : ""}
                ${(r.onec_users || []).length ? `<span class="wd-pos">1С: ${esc(r.onec_users.map((u) => u.name).join(", "))}</span>` : ""}
              </div>
              <div class="wd-link-row">
                ${r.emp_id ? `<button type="button" class="btn btn-sm" data-wd-card="${r.emp_id}">${esc(tr("Карточка и профиль →", "Картка й профіль →", "Card & profile →"))}</button>`
                  : empSelectHtml(emps, `data-wd-link-1c="${esc(first1c)}" data-wd-link-uid="${esc(r.user_id || "")}"`, "")}
              </div>
            </div>
            ${renderShiftsList(r.shifts, tr, esc, true)}
            <div class="wd-metrics">
              ${r.site_min || r.site_actions ? `<span class="wd-pill site">💻 ${esc(tr("Сайт", "Сайт", "Site"))}: ${esc(fmtMin(r.site_min, tr))}${siteRange ? " · " + siteRange : ""}${r.site_actions ? " · " + r.site_actions + " " + tr("действ.", "дій", "acts") : ""}</span>` : ""}
              ${r.onec_docs ? `<span class="wd-pill onec">📄 1С: ${r.onec_docs} ${esc(tr("док.", "док.", "docs"))}${onecRange ? " · " + onecRange : ""}</span>` : ""}
              ${offMin > 0 ? `<span class="wd-pill offsite">🌍 ${esc(tr("Вне сайта", "Поза сайтом", "Off-site"))}: ${esc(fmtMin(offMin, tr))}</span>` : ""}
              ${rep ? `<span class="wd-pill rep-ok">✓ ${esc(tr("Отчёт сдан", "Звіт здано", "Report sent"))} ${fmtHM(rep.at)} ${esc(moodLbl)}</span>`
                : `<span class="wd-pill rep-no">${esc(tr("Отчёт за день не сдан", "Звіт за день не здано", "No report yet"))}</span>`}
            </div>
            ${(r.onec_types || []).length ? `<div class="wd-types">${r.onec_types.map((x) => `<span class="wd-type">${esc(x.k)}<b>${x.n}</b></span>`).join("")}</div>` : ""}
            ${renderHours(r.onec_hours, r.site_hours, tr, esc, false)}
            ${rep ? `<div class="wd-rep">
              ${rep.offsite_items && rep.offsite_items.length ? renderOffsiteTags(rep.offsite_items, prof && prof.offsite_cats, ctx.lang, tr, esc) : ""}
              ${offOver ? `<div class="wd-off-warn">⚠ ${esc(tr("Указано работы вне сайта больше длительности смены (", "Вказано роботи поза сайтом більше тривалості зміни (", "Off-site time exceeds shift (") + fmtMin(offMin, tr) + " > " + fmtMin(shMin, tr) + ")")}</div>` : ""}
              <div class="wd-rep-row"><b>${esc(tr("Сделано:", "Зроблено:", "Done:"))}</b> ${esc(rep.done)}</div>
              ${rep.next ? `<div class="wd-rep-row"><b>${esc(tr("На завтра:", "На завтра:", "Next:"))}</b> ${esc(rep.next)}</div>` : ""}
              ${rep.help ? `<div class="wd-rep-row wd-rep-help"><b>${esc(tr("Вопрос / помощь:", "Питання / допомога:", "Help needed:"))}</b> ${esc(rep.help)}</div>` : ""}
              ${rep.reviewed_at ? `<div class="wd-boss-ok">✓ ${esc(tr("Отчёт принят", "Звіт прийнято", "Reviewed"))}${rep.boss_rating ? ` · ★ ${rep.boss_rating}/5` : ""}${rep.boss_note ? ` — ${esc(rep.boss_note)}` : ""}</div>` : ""}
              <form class="wd-rev" data-wd-rev="${rep.id}">
                <select class="select input" name="rat" aria-label="${esc(tr("Оценка", "Оцінка", "Rating"))}">
                  <option value="">${esc(tr("Без оценки", "Без оцінки", "No rating"))}</option>
                  ${[5, 4, 3, 2, 1].map((n) => `<option value="${n}"${rep.boss_rating === n ? " selected" : ""}>★ ${n}</option>`).join("")}
                </select>
                <input class="input" type="text" name="note" maxlength="500" value="${esc(rep.boss_note || "")}" placeholder="${esc(tr("Комментарий руководителя (увидит сотрудник)…", "Коментар керівника (побачить співробітник)…", "Manager comment…"))}">
                <button type="submit" class="btn btn-sm">${esc(rep.reviewed_at ? tr("Обновить", "Оновити", "Update") : tr("Принять отчёт", "Прийняти звіт", "Approve"))}</button>
              </form>
            </div>` : ""}
          </div>`;
        }).join("")}</div>` : `<div class="card wd-empty">${esc(tr("За этот день активности на сайте и документов в 1С не найдено.", "За цей день активності на сайті та документів у 1С не знайдено.", "No activity found for this day."))}</div>`}`;

      applyBars(box);
      const myBtn = box.querySelector("#wdMyCoords"), lf = box.querySelector("#wdLocForm");
      if (myBtn && lf) myBtn.onclick = async () => {
        myBtn.disabled = true; myBtn.textContent = tr("Определяю…", "Визначаю…", "Locating…");
        const g = await getGeo();
        myBtn.disabled = false; myBtn.textContent = "📍 " + tr("Взять мою точку", "Взяти мою точку", "Use my GPS");
        if (g.lat == null) { ctx.toast(tr("Браузер не дал геолокацию — разрешите доступ или вставьте ссылку Google Карт", "Браузер не дав геолокацію — дозвольте доступ або вставте посилання Google Карт", "GPS denied")); return; }
        lf.elements.coords.value = `${g.lat.toFixed(6)}, ${g.lng.toFixed(6)}`;
        ctx.toast(tr("Координаты подставлены (точность ", "Координати підставлено (точність ", "GPS captured (±") + (g.acc || 0) + " м)");
      };
      if (lf) lf.onsubmit = async (ev) => {
        ev.preventDefault();
        const c = parseCoords(lf.elements.coords.value);
        if (!c) { ctx.toast(tr("Укажите координаты (например 49.0680, 33.4105) или ссылку Google Карт", "Вкажіть координати або посилання Google Карт", "Invalid coordinates")); return; }
        const btn = lf.querySelector("button[type=submit]"); btn.disabled = true;
        try {
          await ctx.Api.rpc("work_location_save", { p: { name: lf.elements.name.value, lat: c.lat, lng: c.lng, radius_m: Number(lf.elements.rad.value || 200) } });
          ctx.toast(tr("Офис добавлен", "Офіс додано", "Office added"));
          load();
        } catch (_) { ctx.toast(tr("Не удалось сохранить офис", "Не вдалося зберегти офіс", "Could not save office")); btn.disabled = false; }
      };
      box.querySelectorAll("[data-wd-del-loc]").forEach((b) => {
        b.onclick = async () => {
          b.disabled = true;
          try { await ctx.Api.rpc("work_location_delete", { p: { id: Number(b.dataset.wdDelLoc) } }); ctx.toast(tr("Офис удалён", "Офіс видалено", "Office removed")); load(); }
          catch (_) { b.disabled = false; }
        };
      });
      const rq = box.querySelector("#wdReqGeo");
      if (rq) rq.onchange = async () => {
        rq.disabled = true;
        try { await ctx.Api.rpc("workday_rules_save", { p: { require_office_geo: rq.checked } }); ctx.toast(rq.checked ? tr("Строгий контроль включён: смена только из офиса", "Суворий контроль увімкнено: зміна тільки з офісу", "Strict mode ON") : tr("Мягкий режим: отметки вне офиса подсвечиваются красным", "М'який режим: відмітки поза офісом підсвічуються червоним", "Soft mode ON")); load(); }
        catch (_) { rq.checked = !rq.checked; rq.disabled = false; }
      };
      box.querySelectorAll("[data-wd-fix]").forEach((f) => {
        f.onsubmit = async (ev) => {
          ev.preventDefault();
          const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
          try { await ctx.Api.rpc("office_shift_fix", { p: { id: Number(f.dataset.wdFix), end_time: f.elements.tm.value } }); ctx.toast(tr("Смена закрыта и учтена в Табеле", "Зміну закрито й враховано в Табелі", "Shift closed")); load(); }
          catch (_) { ctx.toast(tr("Не удалось закрыть смену", "Не вдалося закрити зміну", "Could not close shift")); btn.disabled = false; }
        };
      });
      box.querySelectorAll("[data-wd-card]").forEach((b) => {
        b.onclick = () => { if (ctx.openEmpCard) ctx.openEmpCard(Number(b.dataset.wdCard)); };
      });
      box.querySelectorAll("[data-wd-link-1c]").forEach((sel) => {
        sel.onchange = async () => {
          const eid = sel.value; if (!eid) return;
          sel.disabled = true;
          try {
            await ctx.Api.rpc("workday_link_1c", { p: { onec_user_id: sel.dataset.wdLink1c || "", user_id: sel.dataset.wdLinkUid || "", employee_id: Number(eid) } });
            ctx.toast(tr("Привязано к карточке сотрудника", "Прив'язано до картки співробітника", "Linked to employee card"));
            load();
          } catch (_) { ctx.toast(tr("Не удалось привязать", "Не вдалося прив'язати", "Failed to link")); sel.disabled = false; }
        };
      });
      box.querySelectorAll("[data-wd-rev]").forEach((f) => {
        f.onsubmit = async (ev) => {
          ev.preventDefault();
          const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
          try {
            await ctx.Api.rpc("workday_report_review", { p: { id: Number(f.dataset.wdRev), boss_rating: f.elements.rat.value ? Number(f.elements.rat.value) : null, boss_note: f.elements.note.value } });
            ctx.toast(tr("Отчёт принят", "Звіт прийнято", "Report reviewed"));
            load();
          } catch (_) { ctx.toast(tr("Не получилось сохранить", "Не вийшло зберегти", "Could not save")); btn.disabled = false; }
        };
      });
    }

    function openBonusDrawer(row, sheet) {
      const defAmt = Number(row.calc_bonus) > 0 ? Number(row.calc_bonus) : "";
      const defComm = [
        row.onec_docs ? `${row.onec_docs} ${tr("док. в 1С", "док. у 1С", "1C docs")}` : "",
        row.reports_cnt ? `${row.reports_cnt} ${tr("отч.", "зв.", "reports")}` : "",
        row.site_min ? fmtMin(row.site_min, tr) + " " + tr("на сайте", "на сайті", "on site") : ""
      ].filter(Boolean).join(" · ");
      ctx.openDrawer(`<div class="wd-embed">
        <h2 class="d-title">${esc(tr("Премия в Зарплату", "Премія у Зарплату", "Payroll bonus"))}</h2>
        <div class="field-note">${esc(row.name)} · ${esc(fmtMon(mon, ctx.lang))}</div>
        <div class="wd-metrics">
          <span class="wd-pill onec">1С: ${row.onec_docs} ${esc(tr("док.", "док.", "docs"))}</span>
          <span class="wd-pill site">${esc(tr("Сайт", "Сайт", "Site"))}: ${esc(fmtMin(row.site_min, tr))}</span>
          <span class="wd-pill">${esc(tr("Отчётов", "Звітів", "Reports"))}: ${row.reports_cnt}</span>
        </div>
        <div class="wd-sheet-note${!sheet || sheet.status === "draft" ? " ok" : ""}">
          ${!sheet || sheet.status === "draft"
            ? esc(tr("Сейчас в ведомости ЗП премия: ", "Зараз у відомості ЗП премія: ", "Current payroll bonus: ") + fmtMoney(row.payroll_bonus) + tr(". После сохранения сразу попадёт в расчёт ведомости и в кабинет сотрудника.", ". Після збереження одразу потрапить у розрахунок відомості та в кабінет співробітника.", ". Will immediately update payroll draft and cabinet."))
            : esc(tr("Ведомость за этот месяц уже утверждена — премия запишется в журнал карточки без изменения закрытой ведомости.", "Відомість за цей місяць уже затверджена — премія запишеться в журнал картки.", "Payroll sheet is approved; bonus will be recorded in history."))}
        </div>
        <form class="wd-form" id="wdBonForm">
          <label>${esc(tr("Сумма премии, ₴", "Сума премії, ₴", "Bonus amount, ₴"))}
            <input class="input num" type="number" step="0.01" name="amt" required value="${esc(defAmt)}" placeholder="500">
          </label>
          <label>${esc(tr("Как записать в ведомость ЗП", "Як записати у відомість ЗП", "How to apply"))}
            <select class="select input" name="mode">
              <option value="add">${esc(tr("Прибавить к текущей премии в ведомости", "Додати до поточної премії у відомості", "Add to current payroll bonus"))}</option>
              <option value="set">${esc(tr("Установить как итоговую премию за месяц", "Встановити як підсумкову премію за місяць", "Set as total monthly bonus"))}</option>
            </select>
          </label>
          <label>${esc(tr("За что (увидит сотрудник в своём кабинете)", "За що (побачить співробітник у своєму кабінеті)", "Reason (visible to employee)"))}
            <input class="input" type="text" name="comm" maxlength="400" value="${esc(defComm)}" placeholder="${esc(tr("Например: стабильная работа без ошибок, 18 отчётов", "Наприклад: стабільна робота без помилок, 18 звітів", "Reason"))}">
          </label>
          <div class="wd-form-row">
            <button type="submit" class="btn btn-primary">${esc(tr("Записать премию в Зарплату", "Записати премію у Зарплату", "Apply to Payroll"))}</button>
          </div>
        </form>
      </div>`);
      const f = document.getElementById("wdBonForm");
      if (f) f.onsubmit = async (ev) => {
        ev.preventDefault();
        const btn = f.querySelector("button[type=submit]"); btn.disabled = true;
        try {
          const r = await ctx.Api.rpc("workday_bonus_apply", {
            p: {
              employee_id: row.emp_id, month: mon + "-01",
              amount: Number(f.elements.amt.value), mode: f.elements.mode.value,
              comment: f.elements.comm.value, kind: "workday",
              basis: { onec_docs: row.onec_docs, site_min: row.site_min, reports: row.reports_cnt }
            }
          });
          ctx.toast(r && r.synced ? tr("Премия записана в ведомость ЗП: ", "Премію записано у відомість ЗП: ", "Saved to payroll: ") + fmtMoney(r.payroll_bonus) : tr("Премия записана в журнал", "Премію записано в журнал", "Bonus saved"));
          if (ctx.closeDrawer) ctx.closeDrawer();
          load();
        } catch (_) { ctx.toast(tr("Не получилось записать премию", "Не вийшло записати премію", "Failed to save bonus")); btn.disabled = false; }
      };
    }

    function drawMonth(box, d) {
      const rows = (d && d.rows) || [], rules = (d && d.rules) || {}, sheet = d && d.sheet, emps = (d && d.employees) || [];
      box.innerHTML = `
        <div class="wd-sheet-note${!sheet || sheet.status === "draft" ? " ok" : ""}">
          ${!sheet ? esc(tr("Ведомость зарплаты за этот месяц ещё не открыта — при начислении премии сайт создаст черновик автоматически.", "Відомість зарплати за цей місяць ще не відкрита — при нарахуванні премії сайт створить чернетку автоматично.", "Payroll draft will be created automatically."))
            : sheet.status === "draft" ? esc(tr("Ведомость зарплаты за ", "Відомість зарплати за ", "Payroll for ") + fmtMon(mon, ctx.lang) + tr(" в черновике — начисленные премии сразу попадают в расчёт к выплате и в кабинет сотрудника.", " у чернетці — нараховані премії одразу потрапляють у розрахунок до виплати та в кабінет співробітника.", " is a draft — bonuses sync directly."))
            : esc(tr("Ведомость зарплаты за этот месяц уже утверждена.", "Відомість зарплати за цей місяць уже затверджена.", "Payroll sheet is already approved."))}
        </div>
        <details class="wd-rules">
          <summary>⚙ ${esc(tr("Правила расчёта премии по показателям (сейчас: ", "Правила розрахунку премії за показниками (зараз: ", "Bonus calculation rules (current: ") + `${rules.per_1c_doc || 0} ₴/док. 1С · ${rules.per_report || 0} ₴/отчёт · ${rules.per_site_hour || 0} ₴/ч сайта · ${rules.discipline_bonus || 0} ₴ за дисциплину)`)}</summary>
          <form id="wdRulesForm">
            <div class="wd-rules-grid">
              <label>${esc(tr("За 1 документ в 1С, ₴", "За 1 документ у 1С, ₴", "Per 1C doc, ₴"))}<input class="input num" type="number" step="0.01" min="0" name="per_1c_doc" value="${esc(rules.per_1c_doc || 0)}"></label>
              <label>${esc(tr("За 1 дневной отчёт, ₴", "За 1 денний звіт, ₴", "Per daily report, ₴"))}<input class="input num" type="number" step="0.01" min="0" name="per_report" value="${esc(rules.per_report || 0)}"></label>
              <label>${esc(tr("За 1 активный час на сайте, ₴", "За 1 активну годину на сайті, ₴", "Per site hour, ₴"))}<input class="input num" type="number" step="0.01" min="0" name="per_site_hour" value="${esc(rules.per_site_hour || 0)}"></label>
              <label>${esc(tr("Бонус за дисциплину отчётов, ₴", "Бонус за дисципліну звітів, ₴", "Discipline bonus, ₴"))}<input class="input num" type="number" step="1" min="0" name="discipline_bonus" value="${esc(rules.discipline_bonus || 0)}"></label>
              <label>${esc(tr("Минимум отчётов для бонуса", "Мінімум звітів для бонусу", "Min reports for bonus"))}<input class="input num" type="number" step="1" min="1" max="31" name="discipline_min_reports" value="${esc(rules.discipline_min_reports || 15)}"></label>
            </div>
            <div class="wd-rules-foot">
              <button type="submit" class="btn btn-sm btn-primary">${esc(tr("Сохранить правила и пересчитать", "Зберегти правила й перерахувати", "Save & recalculate"))}</button>
            </div>
          </form>
        </details>
        <div class="wd-tbl-wrap">
          <table class="wd-tbl">
            <tr>
              <th>${esc(tr("Сотрудник", "Співробітник", "Employee"))}</th>
              <th class="num">${esc(tr("1С (док. / дн.)", "1С (док. / дн.)", "1C docs / d"))}</th>
              <th class="num">${esc(tr("На сайте", "На сайті", "On site"))}</th>
              <th class="num">${esc(tr("Вне сайта", "Поза сайтом", "Off-site"))}</th>
              <th class="num">${esc(tr("Отчётов", "Звітів", "Reports"))}</th>
              <th class="num">${esc(tr("По правилам", "За правилами", "Calculated"))}</th>
              <th class="num">${esc(tr("В ведомости ЗП", "У відомості ЗП", "In Payroll"))}</th>
              <th></th>
            </tr>
            ${rows.map((r, i) => {
              const oc = r.offsite_by_cat || {};
              const ocParts = Object.entries(oc).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 3)
                .map(([k, m]) => `${catMeta(k).ico} ${Math.round(Number(m) / 6) / 10}${tr("ч", "г", "h")}`);
              return `<tr data-wd-key="${esc(r.key || "")}">
              <td>
                <b>${esc(r.name)}</b>
                ${r.position ? `<div class="wd-pos">${esc(r.position)}${r.profile ? ` · ${esc(modeLabel(r.profile.work_mode, ctx.lang))}` : ""}</div>` : (r.profile ? `<div class="wd-pos">${esc(modeLabel(r.profile.work_mode, ctx.lang))}</div>` : "")}
                ${!r.emp_id ? empSelectHtml(emps, `data-wd-mlink-1c="${esc(r.solo_1c || "")}" data-wd-mlink-uid="${esc(r.user_id || "")}"`, "") : ""}
              </td>
              <td class="num"><b>${r.onec_docs || 0}</b>${r.days_1c ? ` <span class="wd-pos">/ ${r.days_1c} дн.</span>` : ""}</td>
              <td class="num">${r.site_min ? esc(fmtMin(r.site_min, tr)) : "—"}</td>
              <td class="num">${r.offsite_min ? `<b>${esc(fmtMin(r.offsite_min, tr))}</b>${ocParts.length ? `<div class="wd-pos">${esc(ocParts.join(" · "))}</div>` : ""}` : "—"}</td>
              <td class="num"><b>${r.reports_cnt || 0}</b>${r.avg_rating ? ` <span class="wd-pos">★ ${r.avg_rating}</span>` : ""}</td>
              <td class="num">${Number(r.calc_bonus) > 0 ? esc(fmtMoney(r.calc_bonus)) : "—"}</td>
              <td class="num"><b>${Number(r.payroll_bonus) > 0 ? esc(fmtMoney(r.payroll_bonus)) : "—"}</b></td>
              <td>${r.emp_id
                ? `<button type="button" class="btn btn-sm" data-wd-bon="${i}">${esc(tr("Премия в ЗП", "Премія в ЗП", "Bonus"))}</button>`
                : `<span class="wd-pos">${esc(tr("Сначала привяжите", "Спочатку прив'яжіть", "Link first"))}</span>`}</td>
            </tr>`;
            }).join("") || `<tr><td colspan="8" class="wd-empty">${esc(tr("За этот месяц активности пока нет.", "За цей місяць активності поки немає.", "No activity yet."))}</td></tr>`}
          </table>
        </div>`;

      const rf = box.querySelector("#wdRulesForm");
      if (rf) rf.onsubmit = async (ev) => {
        ev.preventDefault();
        const btn = rf.querySelector("button[type=submit]"); btn.disabled = true;
        try {
          await ctx.Api.rpc("workday_rules_save", {
            p: {
              per_1c_doc: Number(rf.elements.per_1c_doc.value || 0),
              per_report: Number(rf.elements.per_report.value || 0),
              per_site_hour: Number(rf.elements.per_site_hour.value || 0),
              discipline_bonus: Number(rf.elements.discipline_bonus.value || 0),
              discipline_min_reports: Number(rf.elements.discipline_min_reports.value || 15)
            }
          });
          ctx.toast(tr("Правила премирования сохранены", "Правила преміювання збережено", "Rules saved"));
          load();
        } catch (_) { ctx.toast(tr("Не удалось сохранить правила", "Не вдалося зберегти правила", "Could not save rules")); btn.disabled = false; }
      };
      box.querySelectorAll("[data-wd-bon]").forEach((b) => {
        b.onclick = () => openBonusDrawer(rows[Number(b.dataset.wdBon)], sheet);
      });
      box.querySelectorAll("[data-wd-mlink-1c]").forEach((sel) => {
        sel.onchange = async () => {
          const eid = sel.value; if (!eid) return;
          sel.disabled = true;
          try {
            await ctx.Api.rpc("workday_link_1c", { p: { onec_user_id: sel.dataset.wdMlink1c || "", user_id: sel.dataset.wdMlinkUid || "", employee_id: Number(eid) } });
            ctx.toast(tr("Сотрудник привязан", "Співробітника прив'язано", "Employee linked"));
            load();
          } catch (_) { ctx.toast(tr("Не удалось привязать", "Не вдалося прив'язати", "Failed to link")); sel.disabled = false; }
        };
      });
    }

    shell();
    main.adFresh = { run: () => load(), dirty: () => false };
    return load();
  };

  /* =====================================================================
     2. БЛОК ВНУТРИ КАРТОЧКИ СОТРУДНИКА (Pay.openCard)
     ===================================================================== */
  window.adonaiStaffWorkday = async function (box, empId, ctx) {
    if (!box || !empId) return;
    const tr = trOf(ctx.lang), esc = ctx.esc;
    const mon = isoToday().slice(0, 7);

    async function load() {
      box.innerHTML = `<div class="wd-embed"><div class="sk sk-line"></div></div>`;
      let d;
      try { d = await ctx.Api.rpc("workday_employee_card", { p: { employee_id: empId, day: isoToday(), month: mon + "-01" } }); }
      catch (_) { box.innerHTML = ""; return; }
      if (!box.isConnected || !d) return;
      const ms = d.month_stats || {}, links = d.onec_links || [], unl = d.unlinked_1c || [], reps = d.reports || [], bons = d.bonuses || [], shs = d.shifts || [], prof = d.profile || null;
      box.innerHTML = `<div class="wd-embed">
        <div class="wd-embed-head">
          <h3>📸 ${esc(tr("Фотография дня, обязанности и премии", "Фотографія дня, обов'язки й премії", "Workday, role & bonuses"))}</h3>
          <span class="wd-pos">${esc(fmtMon(mon, ctx.lang))}</span>
        </div>
        ${renderProfileBox(prof, empId, true, ctx.lang, tr, esc, !prof || (!prof.purpose && !prof.duties))}
        <div class="wd-metrics">
          <span class="wd-pill onec">1С: ${ms.onec_docs || 0} ${esc(tr("док.", "док.", "docs"))}</span>
          <span class="wd-pill site">${esc(tr("Сайт", "Сайт", "Site"))}: ${esc(fmtMin(ms.site_min || 0, tr))}</span>
          ${ms.offsite_min ? `<span class="wd-pill offsite">🌍 ${esc(tr("Вне сайта", "Поза сайтом", "Off-site"))}: ${esc(fmtMin(ms.offsite_min, tr))}</span>` : ""}
          <span class="wd-pill">${esc(tr("Отчётов", "Звітів", "Reports"))}: ${ms.reports_cnt || 0}</span>
          <span class="wd-pill rep-ok">${esc(tr("Премия в ЗП", "Премія в ЗП", "Payroll bonus"))}: ${esc(fmtMoney(ms.payroll_bonus || 0))}</span>
        </div>
        ${renderShiftsList(shs.slice(0, 5), tr, esc, false)}
        ${renderHours(d.day_hours, {}, tr, esc, true)}
        <div class="wd-form-row">
          <span class="wd-pos">${esc(tr("Логин в 1С:", "Логін у 1С:", "1C login:"))} ${links.length ? links.map((l) => `<b>${esc(l.name)}</b> <button type="button" class="link-btn" data-wd-unlink="${esc(l.id)}">✕</button>`).join(" · ") : esc(tr("не привязан", "не прив'язано", "not linked"))}</span>
          ${unl.length ? `<select class="select input wd-link-sel" data-wd-add1c><option value="">+ ${esc(tr("Привязать логин 1С…", "Прив'язати логін 1С…", "Link 1C login…"))}</option>${unl.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("")}</select>` : ""}
        </div>
        <form class="wd-rev" id="wdCardBonForm">
          <input class="input num" type="number" step="0.01" name="amt" placeholder="${esc(tr("Премия, ₴", "Премія, ₴", "Bonus, ₴"))}" value="${Number(ms.calc_bonus) > 0 ? esc(ms.calc_bonus) : ""}" required>
          <input class="input" type="text" name="comm" maxlength="300" placeholder="${esc(tr("За что премия (увидит в кабинете)…", "За що премія (побачить у кабінеті)…", "Reason…"))}">
          <button type="submit" class="btn btn-sm btn-primary">+ ${esc(tr("В ведомость ЗП", "У відомість ЗП", "Add to payroll"))}</button>
        </form>
        ${bons.length ? `<div class="wd-hist">${bons.map((b) => `<div class="wd-bon-item"><span>${esc(b.comment || tr("Премия", "Премія", "Bonus"))} <span class="wd-pos">· ${fmtDay(b.at)}</span></span><span class="wd-bon-amt num">${Number(b.amount) >= 0 ? "+" : ""}${esc(fmtMoney(b.amount))}</span></div>`).join("")}</div>` : ""}
        ${reps.length ? `<div class="wd-hist">${reps.slice(0, 5).map((r) => `<div class="wd-hist-item"><div class="wd-hist-top"><b>${fmtDay(r.day)}</b><span>${r.offsite_min ? "🌍 " + fmtMin(r.offsite_min, tr) + (r.boss_rating ? " · " : "") : ""}${r.boss_rating ? "★ " + r.boss_rating + "/5" : ""}</span></div>${r.offsite_items && r.offsite_items.length ? renderOffsiteTags(r.offsite_items, prof && prof.offsite_cats, ctx.lang, tr, esc) : ""}<div>${esc(r.done)}</div>${r.help ? `<div class="wd-rep-help">${esc(r.help)}</div>` : ""}</div>`).join("")}</div>` : `<div class="field-note">${esc(tr("Минутных дневных отчётов от сотрудника пока нет.", "Хвилинних денних звітів від співробітника поки немає.", "No daily reports yet."))}</div>`}
      </div>`;
      applyBars(box);
      wireProfileBox(box, ctx, empId, true, load);
      const sel = box.querySelector("[data-wd-add1c]");
      if (sel) sel.onchange = async () => {
        if (!sel.value) return; sel.disabled = true;
        try { await ctx.Api.rpc("workday_link_1c", { p: { onec_user_id: sel.value, employee_id: empId } }); ctx.toast(tr("Логин 1С привязан", "Логін 1С прив'язано", "1C login linked")); load(); }
        catch (_) { ctx.toast(tr("Не удалось привязать", "Не вдалося прив'язати", "Failed")); sel.disabled = false; }
      };
      box.querySelectorAll("[data-wd-unlink]").forEach((b) => {
        b.onclick = async () => {
          b.disabled = true;
          try { await ctx.Api.rpc("workday_link_1c", { p: { onec_user_id: b.dataset.wdUnlink, employee_id: null } }); ctx.toast(tr("Связь снята", "Зв'язок знято", "Unlinked")); load(); }
          catch (_) { b.disabled = false; }
        };
      });
      const bf = box.querySelector("#wdCardBonForm");
      if (bf) bf.onsubmit = async (ev) => {
        ev.preventDefault();
        const btn = bf.querySelector("button[type=submit]"); btn.disabled = true;
        try {
          const r = await ctx.Api.rpc("workday_bonus_apply", { p: { employee_id: empId, month: mon + "-01", amount: Number(bf.elements.amt.value), mode: "add", comment: bf.elements.comm.value, kind: "workday" } });
          ctx.toast(r && r.synced ? tr("Премия добавлена в ведомость ЗП: ", "Премію додано у відомість ЗП: ", "Payroll bonus: ") + fmtMoney(r.payroll_bonus) : tr("Записано в журнал премий", "Записано в журнал премій", "Saved"));
          load();
        } catch (_) { ctx.toast(tr("Не получилось записать", "Не вийшло записати", "Failed")); btn.disabled = false; }
      };
    }
    return load();
  };

  /* =====================================================================
     3. ВКЛАДКА «МОЙ ДЕНЬ» В ЛИЧНОМ КАБИНЕТЕ СОТРУДНИКА (cabinet.js)
     ===================================================================== */
  window.adonaiMyWorkday = async function (box, ctx) {
    if (!box) return;
    const tr = trOf(ctx.lang), esc = ctx.esc;
    const H = window.adonaiWorkdayHelp;   // помощник: assets/workday-help.js
    let day = (H && H.takeDay()) || isoToday(), mood = "ok", shiftErr = "";
    let offItems = [];

    async function load() {
      box.innerHTML = `<div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
      let d;
      try { d = await ctx.Api.rpc("workday_my_day", { p: { day } }); }
      catch (_) { box.innerHTML = `<div class="card wd-empty">${esc(tr("Не удалось загрузить данные дня.", "Не вдалося завантажити дані дня.", "Could not load day."))}</div>`; return; }
      if (!box.isConnected || !d) return;
      const td = d.today || {}, rep = d.report, hist = d.history || [], bons = d.bonuses || [], act = d.active_shift, daySh = d.day_shifts || [], prof = d.profile || null;
      const profCats = (prof && Array.isArray(prof.offsite_cats)) ? prof.offsite_cats : [];
      mood = (rep && rep.mood) || "ok";
      offItems = Array.isArray(rep && rep.offsite_items) ? rep.offsite_items.map((x) => ({ cat: x.cat, mins: Number(x.mins) || 60, note: x.note || "" })) : [];
      const actLive = act && !act.lost;
      const actDur = actLive ? fmtMin(Math.max(1, Math.round((Date.now() - new Date(act.started_at).getTime()) / 60000)), tr) : "";

      if (actLive) geoWatch.start(ctx.Api, () => { if (box.isConnected) load(); });

      const orderedCats = [...OFFSITE_CATS].sort((a, b) => (profCats.includes(b.k) ? 1 : 0) - (profCats.includes(a.k) ? 1 : 0));

      const shiftBlock = actLive ? `
      <div class="wd-shift-hero live">
        <div class="wd-shift-top">
          <h3>🟢 ${esc(tr("Вы на работе с ", "Ви на роботі з ", "Working since ") + fmtHM(act.started_at))} (${esc(actDur)})</h3>
          <div class="wd-shift-acts">
            <button type="button" class="btn btn-primary" id="wdShiftEnd">■ ${esc(tr("Закончить рабочий день", "Закінчити робочий день", "End workday"))}</button>
          </div>
        </div>
        <div class="wd-shift-note">${geoBadge(act.geo_status, act.loc_name, act.dist_m, act.lat, act.lng, tr, esc)}</div>
        <div class="wd-live-gps">
          <span>📡 ${esc(tr("Геолокация активна во время смены", "Геолокація активна під час зміни", "Shift GPS active"))}${act.pings_cnt ? ` · ${esc(tr("точек", "точок", "points"))}: ${act.pings_cnt}${act.last_ping_at ? ` (${fmtHM(act.last_ping_at)})` : ""}` : ""}</span>
        </div>
        <div class="wd-shift-note">${esc(tr("Не выключайте геолокацию и держите вкладку Адоная открытой на телефоне, пока идёт рабочий день. При выезде на точку или к клиенту нажмите «Отметить точку».", "Не вимикайте геолокацію й тримайте вкладку Адонаю відкритою на телефоні під час робочого дня.", "Keep location ON and tab open while working. Tap Check-in when arriving at a point or client."))}</div>
        <form class="wd-checkin" id="wdCheckinForm">
          <input class="input" type="text" name="note" maxlength="200" placeholder="${esc(tr("Куда приехали? (клиент, точка, банк, поставщик…)", "Куди приїхали? (клієнт, точка, банк, постачальник…)", "Where are you? (client, shop, bank…)"))}">
          <button type="submit" class="btn btn-sm">📍 ${esc(tr("Отметить точку", "Відмітити точку", "Check-in here"))}</button>
        </form>
        ${renderShiftPings(act, tr, esc)}
        ${shiftErr ? `<div class="wd-shift-err">${esc(shiftErr)}</div>` : ""}
        ${daySh.length ? `<div class="wd-hist">${renderShiftsList(daySh, tr, esc, false)}</div>` : ""}
      </div>` : (daySh.length || (act && act.lost) || shiftErr) ? `
      <div class="wd-shift-hero">
        ${act && act.lost ? `<div class="wd-shift-err">${esc(tr("Прошлая смена не была закрыта вовремя (старше 16 часов) — её закроет руководитель.", "Минула зміна не була закрита вчасно — її закриє керівник.", "Previous shift exceeded 16h; manager will close it."))}</div>` : ""}
        ${shiftErr ? `<div class="wd-shift-err">${esc(shiftErr)}</div>` : ""}
        ${daySh.length ? `<div class="wd-hist">${renderShiftsList(daySh, tr, esc, false)}</div>` : ""}
      </div>` : "";

      box.innerHTML = `
      ${shiftBlock}
      ${d.employee_id ? renderProfileBox(prof, d.employee_id, false, ctx.lang, tr, esc, false) : ""}
      <div class="wd-embed">
        <div class="wd-embed-head">
          <h3>📝 ${esc(tr("Итог рабочего дня (1 минута)", "Підсумок робочого дня (1 хвилина)", "Daily wrap-up (1 min)"))}</h3>
          <div class="wd-nav">
            <button type="button" id="wdMyPrev">‹</button>
            <input type="date" id="wdMyDate" value="${esc(day)}">
            <button type="button" id="wdMyNext">›</button>
          </div>
        </div>
        <div class="wd-metrics">
          <span class="wd-pill site">💻 ${esc(tr("На сайте", "На сайті", "On site"))}: ${esc(fmtMin(td.site_min || 0, tr))}${td.site_first ? " · " + fmtHM(td.site_first) + "–" + fmtHM(td.site_last) : ""}</span>
          ${td.onec_docs ? `<span class="wd-pill onec">📄 1С: ${td.onec_docs} ${esc(tr("док.", "док.", "docs"))}</span>` : ""}
          <span class="wd-pill offsite" id="wdOffPill"${offItems.length ? "" : " hidden"}>🌍 ${esc(tr("Вне сайта", "Поза сайтом", "Off-site"))}: <b id="wdOffPillVal">${esc(fmtMin(offItems.reduce((s, x) => s + x.mins, 0), tr))}</b></span>
          ${Number(d.payroll_bonus) > 0 ? `<span class="wd-pill rep-ok">🏆 ${esc(tr("Премия в ЗП за месяц", "Премія в ЗП за місяць", "Monthly bonus"))}: ${esc(fmtMoney(d.payroll_bonus))}</span>` : ""}
        </div>
        ${renderHours(td.onec_hours, {}, tr, esc, true)}
        <form class="wd-form" id="wdMyForm">
          <div class="wd-moods">
            ${Object.entries(MOODS).map(([k, v]) => `<button type="button" class="wd-mood${mood === k ? " on" : ""}" data-wd-mood="${k}">${esc(v[ctx.lang === "uk" ? 1 : ctx.lang === "en" ? 2 : 0])}</button>`).join("")}
          </div>
          <label>${esc(tr("1. Что главное сделал(а) сегодня? *", "1. Що головне зробив(ла) сьогодні? *", "1. Main things done today? *"))}
            <textarea class="input" name="done" required maxlength="2000" placeholder="${esc(tr("Коротко, 2–3 пункта своими словами…", "Коротко, 2–3 пункти своїми словами…", "2-3 short bullet points…"))}">${esc(rep ? rep.done : "")}</textarea>
          </label>
          <div class="wd-off-box">
            <div class="wd-off-head">
              <span>🌍 ${esc(tr("Работа вне сайта и 1С (звонки, выезды, Приват24, точки)", "Робота поза сайтом і 1С (дзвінки, виїзди, Приват24, точки)", "Work outside site & 1C"))}</span>
              <span class="wd-pos" id="wdOffSum"></span>
            </div>
            <div class="wd-off-chips">
              ${orderedCats.map((c) => {
                const mine = profCats.includes(c.k);
                return `<button type="button" class="wd-off-chip${mine ? " mine" : ""}" data-wd-addoff="${c.k}">+ ${c.ico} ${esc(catName(c.k, ctx.lang))}</button>`;
              }).join("")}
            </div>
            <div class="wd-off-rows" id="wdOffRows"></div>
          </div>
          <label>${esc(tr("2. Что осталось / переносится на завтра?", "2. Що залишилося / переноситься на завтра?", "2. What carries over to tomorrow?"))}
            <input class="input" type="text" name="next" maxlength="1000" value="${esc(rep ? rep.next : "")}" placeholder="${esc(tr("Если всё закрыто — оставьте пустым", "Якщо все закрито — залиште порожнім", "Optional"))}">
          </label>
          <label>${esc(tr("3. Нужна ли помощь или есть вопрос руководителю?", "3. Чи потрібна допомога або є питання керівнику?", "3. Any blockers or questions?"))}
            <input class="input" type="text" name="help" maxlength="1000" value="${esc(rep ? rep.help : "")}" placeholder="${esc(tr("Если вопросов нет — оставьте пустым", "Якщо питань немає — залиште порожнім", "Optional"))}">
          </label>
          <div class="wd-form-row">
            <button type="submit" class="btn btn-primary">${esc(rep ? tr("Обновить итог дня", "Оновити підсумок дня", "Update wrap-up") : tr("Сдать итог дня", "Здати підсумок дня", "Submit wrap-up"))}</button>
            ${rep ? `<span class="wd-pos">✓ ${esc(tr("Сохранено в ", "Збережено о ", "Saved at ") + fmtHM(rep.at))}</span>` : ""}
          </div>
        </form>
        ${rep && rep.boss_note ? `<div class="wd-boss-ok">${esc(tr("Комментарий руководителя: ", "Коментар керівника: ", "Manager note: ") + rep.boss_note)}${rep.boss_rating ? ` · ★ ${rep.boss_rating}/5` : ""}</div>` : ""}
      </div>
      ${bons.length ? `<div class="wd-embed"><div class="wd-embed-head"><h3>🏆 ${esc(tr("Мои премии за этот месяц", "Мої премії за цей місяць", "My bonuses this month"))}</h3><b class="num">${esc(fmtMoney(d.payroll_bonus || 0))}</b></div>
        ${bons.map((b) => `<div class="wd-bon-item"><span>${esc(b.comment || tr("Премия", "Премія", "Bonus"))} <span class="wd-pos">· ${fmtDay(b.at)}</span></span><span class="wd-bon-amt num">${Number(b.amount) >= 0 ? "+" : ""}${esc(fmtMoney(b.amount))}</span></div>`).join("")}</div>` : ""}
      ${hist.length ? `<div class="wd-embed"><div class="wd-embed-head"><h3>${esc(tr("Мои прошлые отчёты", "Мої попередні звіти", "My recent reports"))}</h3></div>
        <div class="wd-hist">${hist.map((r) => `<div class="wd-hist-item"><div class="wd-hist-top"><b>${fmtDay(r.day)}</b><span>${r.onec_docs ? "1С: " + r.onec_docs + " · " : ""}${fmtMin(r.site_min, tr)}${r.offsite_min ? " · 🌍 " + fmtMin(r.offsite_min, tr) : ""}${r.boss_rating ? " · ★ " + r.boss_rating + "/5" : ""}</span></div>
          ${r.offsite_items && r.offsite_items.length ? renderOffsiteTags(r.offsite_items, profCats, ctx.lang, tr, esc) : ""}
          <div>${esc(r.done)}</div>${r.boss_note ? `<div class="wd-boss-ok">${esc(tr("Руководитель: ", "Керівник: ", "Manager: ") + r.boss_note)}</div>` : ""}</div>`).join("")}</div></div>` : ""}`;

      applyBars(box);
      if (d.employee_id) wireProfileBox(box, ctx, d.employee_id, false, load);

      function renderOffRows() {
        const list = box.querySelector("#wdOffRows"), sumEl = box.querySelector("#wdOffSum");
        const pill = box.querySelector("#wdOffPill"), pillVal = box.querySelector("#wdOffPillVal");
        if (!list) return;
        const tot = offItems.reduce((s, x) => s + (Number(x.mins) || 0), 0);
        if (sumEl) sumEl.textContent = tot > 0 ? tr("Итого: ", "Разом: ", "Total: ") + fmtMin(tot, tr) : tr("Нажмите на нужную категорию выше", "Натисніть на потрібну категорію вище", "Tap a category above");
        if (pill && pillVal) { pill.hidden = tot <= 0; pillVal.textContent = fmtMin(tot, tr); }
        list.innerHTML = offItems.map((it, idx) => {
          const m = catMeta(it.cat);
          return `<div class="wd-off-row" data-off-i="${idx}">
            <span class="wd-off-cat">${m.ico} ${esc(catName(it.cat, ctx.lang))}</span>
            <span class="wd-off-qbtns">${[30, 60, 120, 180].map((v) => `<button type="button" class="wd-off-qb${it.mins === v ? " on" : ""}" data-off-q="${v}">${v < 60 ? v + tr("м", "хв", "m") : (v / 60) + tr("ч", "г", "h")}</button>`).join("")}</span>
            <input class="input num wd-off-min" type="number" min="5" max="720" step="5" value="${it.mins}" data-off-m aria-label="${esc(tr("Минут", "Хвилин", "Minutes"))}">
            <input class="input wd-off-note" type="text" maxlength="200" value="${esc(it.note)}" data-off-n placeholder="${esc(tr("Коротко (по желанию)…", "Коротко (за бажанням)…", "Short note…"))}">
            <button type="button" class="link-btn" data-off-del aria-label="${esc(tr("Убрать", "Прибрати", "Remove"))}">✕</button>
          </div>`;
        }).join("");
        list.querySelectorAll(".wd-off-row").forEach((row) => {
          const i = Number(row.dataset.offI);
          row.querySelectorAll("[data-off-q]").forEach((qb) => {
            qb.onclick = () => { offItems[i].mins = Number(qb.dataset.offQ); renderOffRows(); };
          });
          row.querySelector("[data-off-m]").onchange = (ev) => {
            offItems[i].mins = Math.max(5, Math.min(720, Number(ev.target.value) || 30));
            renderOffRows();
          };
          row.querySelector("[data-off-n]").oninput = (ev) => { offItems[i].note = ev.target.value; };
          row.querySelector("[data-off-del]").onclick = () => { offItems.splice(i, 1); renderOffRows(); };
        });
      }
      renderOffRows();
      box.querySelectorAll("[data-wd-addoff]").forEach((b) => {
        b.onclick = () => {
          if (offItems.length >= 10) return;
          offItems.push({ cat: b.dataset.wdAddoff, mins: 60, note: "" });
          renderOffRows();
        };
      });

      const cf = box.querySelector("#wdCheckinForm");
      if (cf) cf.onsubmit = async (ev) => {
        ev.preventDefault();
        const btn = cf.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = "📍 " + tr("Записываю…", "Записую…", "Saving…");
        try {
          const g = await getGeo();
          const r = await ctx.Api.rpc("office_shift_ping", { p: { kind: "checkin", lat: g.lat, lng: g.lng, acc: g.acc, note: cf.elements.note.value } });
          if (r && r.ok) ctx.toast(tr("Точка маршрута записана!", "Точку маршруту записано!", "Check-in saved!"));
          else ctx.toast(tr("Нет открытой смены", "Немає відкритої зміни", "No active shift"));
          if (window.adonaiShiftRefresh) window.adonaiShiftRefresh();
          load();
        } catch (_) { ctx.toast(tr("Не удалось записать точку", "Не вдалося записати точку", "Check-in failed")); btn.disabled = false; btn.textContent = "📍 " + tr("Отметить точку", "Відмітити точку", "Check-in here"); }
      };

      const eb = box.querySelector("#wdShiftEnd");
      if (eb) eb.onclick = async () => {
        if (!confirm(tr("Закончить рабочий день сейчас? Время смены будет передано в Табель.", "Закінчити робочий день зараз? Час зміни буде передано в Табель.", "End your workday now? Shift hours will be sent to Timesheet."))) return;
        shiftErr = ""; eb.disabled = true; eb.textContent = "📍 " + tr("Фиксирую завершение…", "Фіксую завершення…", "Finishing…");
        try {
          const g = await getGeo();
          const r = await ctx.Api.rpc("office_shift_end", { p: { lat: g.lat, lng: g.lng, acc: g.acc, device: g.device } });
          geoWatch.stop();
          if (r && !r.ok && r.error === "shift_too_old") {
            shiftErr = tr("Смена длится больше 16 часов — её закроет руководитель.", "Зміна триває понад 16 годин — її закриє керівник.", "Shift > 16h, manager will close.");
          } else {
            ctx.toast(tr("Рабочий день завершён — часы переданы в Табель!", "Робочий день завершено — години передано в Табель!", "Shift ended — hours sent to Timesheet!"));
          }
          if (window.adonaiShiftRefresh) window.adonaiShiftRefresh();
          load();
        } catch (_) { ctx.toast(tr("Не получилось завершить день", "Не вийшло завершити день", "Failed")); eb.disabled = false; }
      };
      box.querySelector("#wdMyPrev").onclick = () => { day = shiftDay(day, -1); load(); };
      box.querySelector("#wdMyNext").onclick = () => { day = shiftDay(day, 1); load(); };
      box.querySelector("#wdMyDate").onchange = (e) => { if (e.target.value) { day = e.target.value; load(); } };
      box.querySelectorAll("[data-wd-mood]").forEach((b) => {
        b.onclick = () => { mood = b.dataset.wdMood; box.querySelectorAll("[data-wd-mood]").forEach((x) => x.classList.toggle("on", x === b)); };
      });
      const mf = box.querySelector("#wdMyForm");
      if (mf) mf.onsubmit = async (ev) => {
        ev.preventDefault();
        const btn = mf.querySelector("button[type=submit]"); btn.disabled = true;
        try {
          await ctx.Api.rpc("workday_report_save", {
            p: { day, mood, done: mf.elements.done.value, next: mf.elements.next.value, help: mf.elements.help.value, offsite_items: offItems }
          });
          if (H) H.clear(day);
          ctx.toast(tr("Итог дня сохранён!", "Підсумок дня збережено!", "Daily wrap-up saved!"));
          if (window.adonaiShiftRefresh) window.adonaiShiftRefresh();
          load();
        } catch (_) { ctx.toast(tr("Напишите хотя бы пару слов в первом поле", "Напишіть хоча б кілька слів у першому полі", "Please write what you did")); btn.disabled = false; }
      };
      if (H && mf) H.mount({
        box, form: mf, day, report: rep, tr, esc,
        goDay: (d) => { day = d; load(); },
        setOffsite: (items) => {
          if (!Array.isArray(items) || !items.length) return;
          offItems = items.slice(0, 10).map((x) => ({ cat: x.cat, mins: Math.max(5, Math.min(720, Number(x.mins) || 60)), note: String(x.note || "").slice(0, 200) }));
          renderOffRows();
        }
      });
    }
    const onShiftEv = () => { if (!box.isConnected) { window.removeEventListener("adonai-shift-changed", onShiftEv); return; } load(); };
    window.addEventListener("adonai-shift-changed", onShiftEv);
    return load();
  };

  /* =====================================================================
     4. ОКНО «НАЧАТЬ РАБОЧИЙ ДЕНЬ» ПРИ ВХОДЕ НА САЙТ + ВЕРХНЯЯ ПОЛОСА СМЕНЫ
     ===================================================================== */
  let shiftEntryTimer = null;
  window.adonaiShiftEntry = function (barEl, ctx) {
    if (!barEl || !ctx || !ctx.Api) return;
    const tr = trOf(ctx.lang), esc = ctx.esc;
    let st = null, gateEl = null, cinOpen = false, justEnded = false, errText = "";

    function skipKey(day) { return "adonai.shiftSkip." + (day || isoToday()); }
    function isSkipped(day) { try { return sessionStorage.getItem(skipKey(day)) === "1"; } catch (_) { return false; } }
    function setSkipped(day, on) { try { if (on) sessionStorage.setItem(skipKey(day), "1"); else sessionStorage.removeItem(skipKey(day)); } catch (_) {} }
    function greetWord() {
      const hr = Number(new Intl.DateTimeFormat("en-GB", { timeZone: KYIV, hour: "2-digit", hour12: false }).format(new Date())) || 10;
      if (hr >= 4 && hr < 12) return tr("Доброе утро", "Доброго ранку", "Good morning");
      if (hr >= 12 && hr < 18) return tr("Добрый день", "Доброго дня", "Good afternoon");
      return tr("Добрый вечер", "Доброго вечора", "Good evening");
    }
    function closeGate() {
      if (gateEl) { gateEl.remove(); gateEl = null; }
      document.querySelectorAll(".wd-gate-bg").forEach((x) => x.remove());
    }
    closeGate();
    function notify() { try { window.dispatchEvent(new CustomEvent("adonai-shift-changed")); } catch (_) {} }

    async function doStart(btn, onFail) {
      errText = "";
      if (btn) { btn.disabled = true; btn.textContent = "📍 " + tr("Определяю геолокацию…", "Визначаю геолокацію…", "Getting GPS…"); }
      try {
        const g = await getGeo();
        const r = await ctx.Api.rpc("office_shift_start", { p: { lat: g.lat, lng: g.lng, acc: g.acc, device: g.device } });
        if (r && !r.ok) {
          if (r.error === "geo_required") errText = tr("Отметка не принята: разрешите браузеру доступ к геолокации и нажмите ещё раз.", "Відмітку не прийнято: дозвольте браузеру доступ до геолокації.", "Please allow GPS access.");
          else if (r.error === "outside_office") errText = tr("Отметка не принята: вы находитесь в ", "Відмітку не прийнято: ви знаходитесь за ", "Outside office: ") + fmtDist(r.dist_m, tr) + tr(" от ", " від ", " from ") + (r.loc_name || tr("офиса", "офісу", "office")) + tr(". Начать рабочий день можно только на работе.", ". Почати робочий день можна тільки на роботі.", ".");
          else errText = tr("Не удалось начать рабочий день.", "Не вдалося почати робочий день.", "Could not start shift.");
          if (onFail) onFail();
          return;
        }
        setSkipped(st && st.day, false);
        justEnded = false;
        closeGate();
        ctx.toast(r && r.geo_status === "office" ? tr("Рабочий день начат (в офисе)", "Робочий день розпочато (в офісі)", "Shift started (at office)") : tr("Рабочий день начат", "Робочий день розпочато", "Shift started"));
        await refresh();
        notify();
      } catch (_) {
        errText = tr("Не получилось начать рабочий день. Попробуйте ещё раз.", "Не вийшло почати робочий день. Спробуйте ще раз.", "Could not start shift.");
        if (onFail) onFail();
      }
    }

    async function doEnd(btn) {
      if (!confirm(tr("Закончить рабочий день сейчас? Время смены будет передано в Табель.", "Закінчити робочий день зараз? Час зміни буде передано в Табель.", "End your workday now? Shift hours will be sent to Timesheet."))) return;
      if (btn) { btn.disabled = true; btn.textContent = "📍 " + tr("Завершаю…", "Завершую…", "Ending…"); }
      try {
        const g = await getGeo();
        const r = await ctx.Api.rpc("office_shift_end", { p: { lat: g.lat, lng: g.lng, acc: g.acc, device: g.device } });
        geoWatch.stop();
        cinOpen = false;
        if (r && !r.ok && r.error === "shift_too_old") {
          ctx.toast(tr("Смена длится больше 16 часов — её закроет руководитель.", "Зміна триває понад 16 годин — її закриє керівник.", "Shift > 16h; manager will close."));
        } else {
          justEnded = true;
          ctx.toast(tr("Рабочий день завершён — часы переданы в Табель!", "Робочий день завершено — години передано в Табель!", "Shift ended — hours sent to Timesheet!"));
        }
        await refresh();
        notify();
      } catch (_) {
        ctx.toast(tr("Не получилось завершить день", "Не вийшло завершити день", "Failed to end shift"));
        renderBar();
      }
    }

    function openGate() {
      if (!st || !barEl.isConnected) return;
      closeGate();
      const first = String(st.user_name || "").trim().split(/\s+/)[0] || "";
      const title = first ? `${greetWord()}, ${first}!` : `${greetWord()}!`;
      const act = st.active_shift;
      const hint = st.require_office_geo
        ? tr("Нажмите кнопку, чтобы начать рабочий день. Сайт проверит геолокацию — отметка принимается на работе, а после завершения часы сами попадут в Табель.", "Натисніть кнопку, щоб почати робочий день. Сайт перевірить геолокацію, а після завершення години самі потраплять у Табель.", "Tap to start your shift. Office GPS is checked, and closed shifts sync to Timesheet.")
        : tr("Нажмите кнопку, чтобы начать рабочий день. Сайт запишет время и геолокацию, а после завершения часы сами попадут в Табель.", "Натисніть кнопку, щоб почати робочий день. Сайт запише час і геолокацію, а після завершення години самі потраплять у Табель.", "Tap to start your shift. Time and GPS are recorded, and hours sync to Timesheet.");
      gateEl = document.createElement("div");
      gateEl.className = "wd-gate-bg";
      gateEl.setAttribute("role", "dialog");
      gateEl.setAttribute("aria-modal", "true");
      gateEl.innerHTML = `<div class="wd-gate">
        <div class="wd-gate-ico">☀️</div>
        <h2>${esc(title)}</h2>
        <p>${esc(hint)}</p>
        ${act && act.lost ? `<div class="wd-shift-err">${esc(tr("Прошлая смена не была закрыта вовремя — её закроет руководитель, а сейчас можно начать новый день.", "Минула зміна не була закрита вчасно — її закриє керівник, а зараз можна почати новий день.", "Previous shift exceeded 16h; manager will close it."))}</div>` : ""}
        <div class="wd-shift-err" id="wdGateErr"${errText ? "" : " hidden"}>${esc(errText)}</div>
        <button type="button" class="btn btn-primary" id="wdGateStart">▶ ${esc(tr("Начать рабочий день", "Почати робочий день", "Start workday"))}</button>
        <button type="button" class="wd-gate-skip" id="wdGateSkip">${esc(tr("Зашёл(ла) просто посмотреть (не начинать смену)", "Зайшов(ла) просто подивитись (не починати зміну)", "Just looking (don't start shift)"))}</button>
      </div>`;
      document.body.appendChild(gateEl);
      const sb = gateEl.querySelector("#wdGateStart"), eb = gateEl.querySelector("#wdGateErr"), sk = gateEl.querySelector("#wdGateSkip");
      sb.onclick = () => doStart(sb, () => {
        sb.disabled = false;
        sb.textContent = "▶ " + tr("Начать рабочий день", "Почати робочий день", "Start workday");
        if (eb) { eb.textContent = errText; eb.hidden = !errText; }
      });
      sk.onclick = () => {
        setSkipped(st.day, true);
        closeGate();
        renderBar();
      };
    }

    function renderBar() {
      if (!barEl.isConnected || !st) return;
      const act = st.active_shift;
      const actLive = !!(act && !act.lost);

      if (actLive) {
        const dur = fmtMin(Math.max(1, Math.round((Date.now() - new Date(act.started_at).getTime()) / 60000)), tr);
        barEl.innerHTML = `<div class="wd-sbar live">
          <div class="wd-sbar-info">
            <span>🟢 <b>${esc(tr("На работе с ", "На роботі з ", "Working since ") + fmtHM(act.started_at))}</b> (${esc(dur)})</span>
            ${geoBadge(act.geo_status, act.loc_name, act.dist_m, act.lat, act.lng, tr, esc)}
            ${act.pings_cnt ? `<span class="wd-pos">📡 ${act.pings_cnt}</span>` : ""}
          </div>
          <div class="wd-sbar-acts">
            <button type="button" class="btn btn-sm" id="wdBarCinToggle">📍 ${esc(tr("Отметить точку", "Відмітити точку", "Check-in"))}</button>
            <button type="button" class="btn btn-sm btn-primary" id="wdBarEnd">■ ${esc(tr("Закончить день", "Закінчити день", "End day"))}</button>
          </div>
          ${cinOpen ? `<form class="wd-sbar-cin" id="wdBarCinForm">
            <input class="input" type="text" name="note" maxlength="200" placeholder="${esc(tr("Куда приехали? (клиент, точка, банк, поставщик…)", "Куди приїхали? (клієнт, точка, банк, постачальник…)", "Where are you? (client, shop, bank…)"))}">
            <button type="submit" class="btn btn-sm btn-primary">📍 ${esc(tr("Записать", "Записати", "Save"))}</button>
            <button type="button" class="btn btn-sm" id="wdBarCinClose">✕</button>
          </form>` : ""}
        </div>`;
        barEl.querySelector("#wdBarCinToggle").onclick = () => { cinOpen = !cinOpen; renderBar(); const inp = barEl.querySelector("#wdBarCinForm input"); if (inp) inp.focus(); };
        barEl.querySelector("#wdBarEnd").onclick = (ev) => doEnd(ev.currentTarget);
        const cf = barEl.querySelector("#wdBarCinForm");
        if (cf) {
          barEl.querySelector("#wdBarCinClose").onclick = () => { cinOpen = false; renderBar(); };
          cf.onsubmit = async (ev) => {
            ev.preventDefault();
            const b = cf.querySelector("button[type=submit]"); b.disabled = true; b.textContent = "📍 " + tr("Записываю…", "Записую…", "Saving…");
            try {
              const g = await getGeo();
              const r = await ctx.Api.rpc("office_shift_ping", { p: { kind: "checkin", lat: g.lat, lng: g.lng, acc: g.acc, note: cf.elements.note.value } });
              if (r && r.ok) ctx.toast(tr("Точка маршрута записана!", "Точку маршруту записано!", "Check-in saved!"));
              else ctx.toast(tr("Нет открытой смены", "Немає відкритої зміни", "No active shift"));
              cinOpen = false;
              await refresh();
              notify();
            } catch (_) { ctx.toast(tr("Не удалось записать точку", "Не вдалося записати точку", "Check-in failed")); b.disabled = false; b.textContent = "📍 " + tr("Записать", "Записати", "Save"); }
          };
        }
        return;
      }

      if (justEnded && !st.today_report_done) {
        barEl.innerHTML = `<div class="wd-sbar done">
          <div class="wd-sbar-info"><span>✓ <b>${esc(tr("Рабочий день завершён", "Робочий день завершено", "Workday ended"))}</b> · ${esc(tr("осталось заполнить итог дня (1 минута)", "залишилось заповнити підсумок дня (1 хвилина)", "submit your 1-min daily wrap-up"))}</span></div>
          <div class="wd-sbar-acts">
            <button type="button" class="btn btn-sm btn-primary" id="wdBarGoRep">📝 ${esc(tr("Написать итог дня", "Написати підсумок дня", "Write wrap-up"))}</button>
            <button type="button" class="btn btn-sm" id="wdBarDismiss" aria-label="${esc(tr("Закрыть", "Закрити", "Close"))}">✕</button>
          </div>
        </div>`;
        barEl.querySelector("#wdBarGoRep").onclick = () => {
          justEnded = false;
          renderBar();
          if (ctx.openMyDay) ctx.openMyDay();
        };
        barEl.querySelector("#wdBarDismiss").onclick = () => { justEnded = false; renderBar(); };
        return;
      }

      if (!st.exempt && Number(st.today_closed_cnt || 0) === 0 && isSkipped(st.day)) {
        barEl.innerHTML = `<div class="wd-sbar">
          <div class="wd-sbar-info"><span>⏱ ${esc(tr("Рабочий день ещё не начат", "Робочий день ще не розпочато", "Workday not started yet"))}</span>${errText ? `<span class="wd-off-warn">${esc(errText)}</span>` : ""}</div>
          <div class="wd-sbar-acts">
            <button type="button" class="btn btn-sm btn-primary" id="wdBarStart">▶ ${esc(tr("Начать рабочий день", "Почати робочий день", "Start workday"))}</button>
          </div>
        </div>`;
        barEl.querySelector("#wdBarStart").onclick = (ev) => doStart(ev.currentTarget, () => renderBar());
        return;
      }

      barEl.innerHTML = "";
    }

    async function refresh() {
      if (!barEl.isConnected) return;
      try { st = await ctx.Api.rpc("workday_shift_status"); } catch (_) { return; }
      if (!barEl.isConnected || !st) return;
      const actLive = !!(st.active_shift && !st.active_shift.lost);
      if (actLive) {
        geoWatch.start(ctx.Api, () => refresh());
        closeGate();
      } else {
        geoWatch.stop();
        if (!st.exempt && Number(st.today_closed_cnt || 0) === 0 && !isSkipped(st.day) && !justEnded) {
          openGate();
        } else {
          closeGate();
        }
      }
      renderBar();
    }

    if (shiftEntryTimer) clearInterval(shiftEntryTimer);
    shiftEntryTimer = setInterval(() => {
      if (!barEl.isConnected) { clearInterval(shiftEntryTimer); shiftEntryTimer = null; return; }
      if (st && st.active_shift && !st.active_shift.lost) renderBar();
    }, 60000);

    window.adonaiShiftRefresh = refresh;
    return refresh();
  };
})();

