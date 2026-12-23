/* Автопарк: машины, водители и маршруты (Оля, 20–22.12.2026).
   Всё приходит из один-эс: машины и водители из своих справочников, маршруты из справочника «Регионы»
   (их ставят в реализации), точки маршрута — клиенты из реализаций за 60 дней. Адонай ведёт своё поверх:
   своя или наёмная машина, топливо, сроки страховки и техосмотра, цена маршрута для наёмных, доплата за лишнюю точку,
   касса, вход водителя на сайт, физлицо один-эс для подотчёта и кому платить за рейс. Одна узкая строка на запись, карточка открывается справа. */
window.adonaiFleet = async function (main, { Api, esc, money, lang, openDrawer, closeDrawer, toast, card, cps }) {
  const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const d = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "";
  const norm = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[іїи]/g, "и").replace(/[єе]/g, "е").replace(/ґ/g, "г").replace(/['’`ʼ\s-]+/g, " ").trim();
  const code = (c) => String(c || "").replace(/^0+(?=\d)/, "");
  const FUEL = { diesel: t("Дизель", "Дизель", "Diesel"), petrol: t("Бензин", "Бензин", "Petrol"), gas: t("Газ", "Газ", "LPG"), petrol_gas: t("Бензин и газ", "Бензин і газ", "Petrol and LPG") };
  const ERR = { not_allowed: t("Нет прав", "Немає прав", "Not allowed"), not_found: t("Запись не найдена, обновите страницу", "Запис не знайдено, оновіть сторінку", "Not found, reload") };
  const errText = (e) => { const m = String(e && e.message || e); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : t("Не сохранено. Проверьте связь.", "Не збережено. Перевірте зв’язок.", "Not saved. Check connection."); };
  const soon = (s) => { if (!s) return ""; const days = Math.round((new Date(s + "T12:00:00Z") - Date.now()) / 864e5); return days < 0 ? "late" : days <= 30 ? "soon" : ""; };

  let R = null, tab = (location.hash.match(/[?&]t=(\w+)/) || [])[1] || "routes", q = "", all = false;
  main.innerHTML = `<section class="fl"><div class="page-head"><div><h1 class="page-title">${t("Автопарк", "Автопарк", "Fleet")}</h1>
      <div class="page-sub fl-sub"></div></div></div>
    <div class="fl-bar"><span class="seg seg-sm fl-tabs"></span>
      <input class="input fl-q" type="search" placeholder="${esc(t("Код, название, номер машины", "Код, назва, номер машини", "Code, name, plate"))}" aria-label="${esc(t("Поиск", "Пошук", "Search"))}">
      <label class="fl-all"><input type="checkbox"> ${t("Все, и без поездок", "Усі, і без поїздок", "All, also idle")}</label></div>
    <div class="fl-list" aria-live="polite"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></section>`;
  const root = main.querySelector(".fl"), list = root.querySelector(".fl-list");

  async function load(sync) {
    try { R = await Api.rpc("fleet_ref", { p: sync ? { sync: true } : {} }); }
    catch (e) { list.innerHTML = `<p class="fl-empty">${esc(t("Не удалось загрузить автопарк. Проверьте связь.", "Не вдалося завантажити автопарк. Перевірте зв’язок.", "Could not load the fleet."))}</p>`; return; }
    if (!root.isConnected) return;
    root.querySelector(".fl-sub").textContent = t("Из один-эс", "З один-ес", "From 1C") + (R.synced ? " · " + new Date(R.synced).toLocaleString(lang === "en" ? "en-GB" : "uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
    draw();
  }
  const used = (r) => r.docs60 > 0;
  function tabs() {
    const n = { routes: R.routes.filter((r) => r.active && used(r)).length, vehicles: R.vehicles.filter((v) => v.active).length, drivers: R.drivers.filter((x) => x.active).length };
    root.querySelector(".fl-tabs").innerHTML = [["routes", t("Маршруты", "Маршрути", "Routes")], ["vehicles", t("Машины", "Машини", "Vehicles")], ["drivers", t("Водители", "Водії", "Drivers")]]
      .map(([k, s]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${s} <b>${n[k]}</b></button>`).join("");
  }
  const match = (txt) => { const w = norm(q).split(" ").filter(Boolean); if (!w.length) return true; const n = norm(txt); return w.every((x) => n.includes(x)); };

  function draw() {
    tabs();
    let rows = "";
    if (tab === "routes") {
      const rs = R.routes.filter((r) => (all || (r.active && used(r))) && match([r.code, code(r.code), r.name, r.grp, r.vehicle, r.driver, r.ttn_vehicle].join(" ")));
      let grp = null;
      rows = rs.map((r) => {
        const g = (r.grp || "").trim(), head = g !== grp ? (grp = g, `<div class="fl-grp">${esc(g || t("Без группы", "Без групи", "No group"))}</div>`) : "";
        const who = r.vehicle || r.driver ? [r.vehicle, r.driver].filter(Boolean).join(" · ") : r.ttn_vehicle || r.ttn_driver ? t("по ТТН: ", "за ТТН: ", "by waybill: ") + [r.ttn_vehicle, r.ttn_driver].filter(Boolean).join(" · ") : "";
        return head + `<button class="fl-row fl-r ${r.active && used(r) ? "" : "off"}" data-route="${r.id}"><span class="fl-code">${esc(code(r.code))}</span>
          <span class="fl-main"><b>${esc(r.name)}</b><small>${esc(who)}</small></span>
          <span class="fl-num">${r.points}<small>${t("точек", "точок", "stops")}</small></span>
          <span class="fl-num">${r.docs60}<small>${r.last_doc ? d(r.last_doc) : t("нет поездок", "немає поїздок", "no trips")}</small></span>
          <span class="fl-num">${r.price != null ? money(r.price) : "—"}<small>${t("за рейс", "за рейс", "per trip")}</small></span></button>`;
      }).join("");
    } else if (tab === "vehicles") {
      rows = R.vehicles.filter((v) => (all || v.active) && match([v.code, code(v.code), v.name, v.model, v.plate, v.driver, v.routes].join(" "))).map((v) => {
        const due = [v.insurance_until && [t("страховка", "страховка", "insurance"), v.insurance_until], v.inspection_until && [t("техосмотр", "техогляд", "inspection"), v.inspection_until]].filter(Boolean);
        return `<button class="fl-row fl-v ${v.active ? "" : "off"}" data-vehicle="${v.id}"><span class="fl-code">${esc(code(v.code))}</span>
          <span class="fl-plate">${esc(v.plate || "—")}</span>
          <span class="fl-main"><b>${esc([v.name, v.model].filter(Boolean).join(" "))}${v.year ? ` <i>${v.year}</i>` : ""}</b><small>${esc([v.driver, v.routes].filter(Boolean).join(" · "))}</small></span>
          <span class="fl-due">${due.map(([k, s]) => `<small class="${soon(s)}">${esc(k)} ${d(s)}</small>`).join("")}</span>
          <span class="fl-badge ${v.own === false ? "hire" : v.own ? "own" : ""}">${v.own === false ? t("наёмная", "найманий", "hired") : v.own ? t("своя", "своя", "own") : "?"}</span></button>`;
      }).join("");
    } else {
      rows = R.drivers.filter((x) => (all || x.active) && match([x.code, code(x.code), x.name, x.vehicle, x.employee, x.user, x.routes].join(" "))).map((x) => `<button class="fl-row fl-dr ${x.active ? "" : "off"}" data-driver="${x.id}">
          <span class="fl-code">${esc(code(x.code))}</span>
          <span class="fl-main"><b>${esc(x.name)}</b><small>${esc([x.vehicle, x.routes, owes(x)].filter(Boolean).join(" · "))}</small></span>
          <span class="fl-main fl-who"><small>${esc(x.employee ? t("сотрудник: ", "співробітник: ", "staff: ") + x.employee : t("не связан с сотрудником", "не пов’язаний зі співробітником", "no staff card"))}</small>
            <small>${esc(x.user ? t("вход: ", "вхід: ", "login: ") + x.user : t("нет входа на сайт", "немає входу на сайт", "no site login"))}</small></span></button>`).join("");
    }
    list.innerHTML = rows || `<p class="fl-empty">${esc(t("Ничего не найдено", "Нічого не знайдено", "Nothing found"))}</p>`;
  }

  root.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.tab) { tab = b.dataset.tab; draw(); return; }
    if (b.dataset.route) return routeCard(+b.dataset.route);
    if (b.dataset.vehicle) return vehicleCard(+b.dataset.vehicle);
    if (b.dataset.driver) return driverCard(+b.dataset.driver);
  };
  root.querySelector(".fl-q").oninput = (e) => { q = e.target.value; clearTimeout(root._t); root._t = setTimeout(draw, 150); };
  root.querySelector(".fl-all input").onchange = (e) => { all = e.target.checked; draw(); };

  // Сколько ещё под отчётом у экспедитора: выдано − вернул − отчитался (касса Адоная и авансовые отчёты один-эс).
  const owes = (x) => x.balance && x.balance.linked && Number(x.balance.open) ? t("под отчётом ", "під звітом ", "advance ") + money(x.balance.open) : "";
  /* ---------- карточки ---------- */
  const opt = (arr, cur, label) => `<option value="">—</option>` + arr.map((x) => `<option value="${esc(x.id)}"${String(x.id) === String(cur ?? "") ? " selected" : ""}>${esc(label(x))}</option>`).join("");
  const fld = (lab, html) => `<label class="fl-f"><span>${esc(lab)}</span>${html}</label>`;
  const info = (lab, val) => val ? `<div class="fl-i"><span>${esc(lab)}</span><b>${esc(val)}</b></div>` : "";
  async function save(kind, id, form, after) {
    const p = { kind, id };
    form.querySelectorAll("[name]").forEach((i) => { p[i.name] = i.type === "checkbox" ? i.checked : i.value; });
    const btn = form.querySelector("[type=submit]"); btn.disabled = true;
    try { await Api.rpc("fleet_save", { p }); toast(t("Сохранено", "Збережено", "Saved")); closeDrawer(); await load(); if (after) after(); }
    catch (ex) { toast(errText(ex)); btn.disabled = false; }
  }
  const foot = () => R.manage ? `<div class="fl-foot"><button class="btn btn-primary" type="submit">${t("Сохранить", "Зберегти", "Save")}</button></div>` : "";
  const dis = () => R.manage ? "" : " disabled";

  async function routeCard(id) {
    const r = R.routes.find((x) => x.id === id); if (!r) return;
    openDrawer(`<form class="fl-card" autocomplete="off"><h2>${esc(r.name)}</h2>
      <p class="fl-meta">${esc([t("код ", "код ", "code ") + code(r.code), r.grp, t("реализаций за 60 дней: ", "реалізацій за 60 днів: ", "sales in 60 days: ") + r.docs60, r.last_doc ? t("последняя ", "остання ", "last ") + d(r.last_doc) : ""].filter(Boolean).join(" · "))}</p>
      ${r.ttn_vehicle || r.ttn_driver ? `<p class="fl-meta">${esc(t("Чаще всего в ТТН: ", "Найчастіше в ТТН: ", "Most often in waybills: ") + [r.ttn_vehicle, r.ttn_driver].filter(Boolean).join(" · "))}</p>` : ""}
      <div class="fl-two">${fld(t("Машина", "Машина", "Vehicle"), `<select class="select input" name="vehicle_id"${dis()}>${opt(R.vehicles.filter((v) => v.active || v.id === r.vehicle_id), r.vehicle_id, (v) => [v.plate, v.name].filter(Boolean).join(" "))}</select>`)}
        ${fld(t("Водитель", "Водій", "Driver"), `<select class="select input" name="driver_id"${dis()}>${opt(R.drivers.filter((x) => x.active || x.id === r.driver_id), r.driver_id, (x) => x.name)}</select>`)}</div>
      <div class="fl-two">${fld(t("Цена рейса для наёмных, ₴", "Ціна рейсу для найманих, ₴", "Hired trip price, ₴"), `<input class="input num" name="price" inputmode="decimal" value="${r.price ?? ""}"${dis()}>`)}
        ${fld(t("Доплата за лишнюю точку, ₴", "Доплата за зайву точку, ₴", "Extra stop, ₴"), `<input class="input num" name="extra_point" inputmode="decimal" value="${r.extra_point ?? ""}"${dis()}>`)}</div>
      ${fld(t("Выручку сдаёт в кассу", "Виручку здає в касу", "Cash goes to desk"), `<select class="select input" name="desk_id"${dis()}>${opt(R.desks, r.desk_id, (k) => k.name)}</select>`)}
      ${fld(t("Заметка", "Примітка", "Note"), `<input class="input" name="note" maxlength="300" value="${esc(r.note || "")}"${dis()}>`)}
      ${foot()}
      <h3>${t("Точки маршрута", "Точки маршруту", "Stops")} <small>${t("клиенты из реализаций за 60 дней, чаще — выше", "клієнти з реалізацій за 60 днів, частіші — вище", "customers from sales, most frequent first")}</small></h3>
      <div class="fl-pts">…</div></form>`);
    const box = document.querySelector("#drawerBody .fl-card"), pts = box.querySelector(".fl-pts");
    box.onsubmit = (e) => { e.preventDefault(); const p = new FormData(box); ["price", "extra_point"].forEach((k) => box.querySelector(`[name=${k}]`).value = String(p.get(k) || "").replace(/\s/g, "").replace(",", ".")); save("route", id, box); };
    let rows;
    try { rows = await Api.rpc("fleet_route_points", { p_route: id }) || []; } catch (e) { pts.textContent = t("Не удалось загрузить точки", "Не вдалося завантажити точки", "Could not load stops"); return; }
    if (!pts.isConnected) return;
    const drawPts = () => {
      pts.innerHTML = rows.length ? rows.map((x, i) => `<div class="fl-pt ${x.hidden ? "off" : ""}"><span class="fl-code">${i + 1}</span>
        <button type="button" class="fl-ptn" data-cp="${x.cp_id}"><b>${esc(x.name)}</b><small>${esc([x.code ? "№ " + x.code : "", x.docs60 ? x.docs60 + " " + t("реал.", "реал.", "sales") : "", d(x.last_doc)].filter(Boolean).join(" · "))}</small></button>
        ${R.manage ? `<button type="button" class="fl-hide" data-hide="${x.cp_id}" title="${esc(x.hidden ? t("Вернуть в маршрут", "Повернути в маршрут", "Return") : t("Убрать из маршрута", "Прибрати з маршруту", "Remove"))}">${x.hidden ? "↺" : "×"}</button>` : ""}</div>`).join("")
        : `<p class="fl-empty">${esc(t("За 60 дней по этому маршруту реализаций нет", "За 60 днів реалізацій за цим маршрутом немає", "No sales on this route in 60 days"))}</p>`;
    };
    drawPts();
    pts.onclick = async (e) => {
      const c = e.target.closest("[data-cp]"); if (c && card) return card(+c.dataset.cp);
      const h = e.target.closest("[data-hide]"); if (!h) return;
      const x = rows.find((y) => y.cp_id === +h.dataset.hide); h.disabled = true;
      try { await Api.rpc("fleet_save", { p: { kind: "point", id, cp_id: x.cp_id, hidden: !x.hidden } }); x.hidden = !x.hidden; drawPts(); }
      catch (ex) { toast(errText(ex)); h.disabled = false; }
    };
  }

  function vehicleCard(id) {
    const v = R.vehicles.find((x) => x.id === id); if (!v) return;
    openDrawer(`<form class="fl-card" autocomplete="off"><h2>${esc([v.name, v.model].filter(Boolean).join(" "))} <span class="fl-plate">${esc(v.plate || "")}</span></h2>
      <p class="fl-meta">${esc(t("Из один-эс, код ", "З один-ес, код ", "From 1C, code ") + code(v.code))}</p>
      <div class="fl-info">${info(t("Водитель", "Водій", "Driver"), v.driver)}${info(t("Год", "Рік", "Year"), v.year)}${info("VIN", v.vin)}${info(t("Прицеп", "Причіп", "Trailer"), v.trailer)}${info(t("Где стоит", "Де стоїть", "Parked at"), v.place)}${info(t("Маршруты", "Маршрути", "Routes"), v.routes)}</div>
      ${fld(t("Чья машина", "Чия машина", "Owner"), `<select class="select input" name="own" data-native${dis()}><option value="">${t("Как в ТТН", "Як у ТТН", "As in waybills")}${v.own_set ? "" : v.own ? " — " + t("своя", "своя", "own") : v.own === false ? " — " + t("наёмная", "наймана", "hired") : ""}</option><option value="true"${v.own_set && v.own ? " selected" : ""}>${t("Своя", "Своя", "Own")}</option><option value="false"${v.own_set && v.own === false ? " selected" : ""}>${t("Наёмная", "Наймана", "Hired")}</option></select>`)}
      ${v.own_set ? "" : `<p class="fl-meta">${esc(v.own == null ? t("По ТТН за год не видно, чья машина.", "За ТТН за рік не видно, чия машина.", "Waybills don’t show the owner.") : t("Определено по последней ТТН.", "Визначено за останньою ТТН.", "Taken from the last waybill."))}</p>`}
      <div class="fl-two">${fld(t("Топливо", "Пальне", "Fuel"), `<select class="select input" name="fuel" data-native${dis()}><option value="">—</option>${Object.entries(FUEL).map(([k, s]) => `<option value="${k}"${v.fuel === k ? " selected" : ""}>${s}</option>`).join("")}</select>`)}
        ${fld(t("Норма, л на 100 км", "Норма, л на 100 км", "Norm, l/100 km"), `<input class="input num" name="norm_l100" inputmode="decimal" value="${v.norm_l100 ?? ""}"${dis()}>`)}</div>
      <div class="fl-two">${fld(t("Страховка до", "Страховка до", "Insurance until"), `<input class="input" type="date" name="insurance_until" value="${v.insurance_until || ""}"${dis()}>`)}
        ${fld(t("Техосмотр до", "Техогляд до", "Inspection until"), `<input class="input" type="date" name="inspection_until" value="${v.inspection_until || ""}"${dis()}>`)}</div>
      ${fld(t("Заметка", "Примітка", "Note"), `<input class="input" name="note" maxlength="300" value="${esc(v.note || "")}"${dis()}>`)}
      ${foot()}</form>`);
    const box = document.querySelector("#drawerBody .fl-card");
    box.onsubmit = (e) => { e.preventDefault(); const n = box.querySelector("[name=norm_l100]"); n.value = n.value.replace(",", ".").replace(/\s/g, ""); save("vehicle", id, box); };
  }

  function driverCard(id) {
    const x = R.drivers.find((y) => y.id === id); if (!x) return;
    openDrawer(`<form class="fl-card" autocomplete="off"><h2>${esc(x.name)}</h2>
      <p class="fl-meta">${esc(t("Из один-эс, код ", "З один-ес, код ", "From 1C, code ") + code(x.code))}</p>
      <div class="fl-info">${info(t("Машина", "Машина", "Vehicle"), x.vehicle)}${info(t("Маршруты", "Маршрути", "Routes"), x.routes)}</div>
      ${R.manage ? fld(t("Сотрудник", "Співробітник", "Staff card"), `<select class="select input" name="employee_id">${opt(R.employees || [], x.employee_id, (e) => e.name + (e.pos ? " · " + e.pos : ""))}</select>`)
        + fld(t("Вход на сайт", "Вхід на сайт", "Site login"), `<select class="select input" name="user_id">${opt(R.users || [], x.user_id, (u) => u.name)}</select>`)
        : info(t("Сотрудник", "Співробітник", "Staff card"), x.employee) + info(t("Вход на сайт", "Вхід на сайт", "Site login"), x.user)}
      ${R.manage ? fld(t("Физлицо в один-эс (подотчёт)", "Фізособа в один-ес (підзвіт)", "Person in 1C (advances)"), `<select class="select input" name="fiz_1c">${opt(R.persons || [], x.fiz_1c, (f) => f.name)}</select>`)
          + fld(t("Кому платить за рейс (наёмному)", "Кому платити за рейс (найманому)", "Payee for trips (hired)"), `<select class="select input" name="payee_id" data-ref="cp">${opt(x.payee_id ? [{ id: x.payee_id, name: x.payee }] : [], x.payee_id, (c) => c.name)}</select>`)
        : info(t("Физлицо в один-эс", "Фізособа в один-ес", "Person in 1C"), x.fiz) + info(t("Кому платить за рейс", "Кому платити за рейс", "Payee for trips"), x.payee)}
      ${x.balance && x.balance.linked ? `<div class="fl-info">${info(t("Выдано под отчёт", "Видано під звіт", "Advanced"), money(x.balance.issued))}${info(t("Отчитался и вернул", "Звітував і повернув", "Reported and returned"), money(Number(x.balance.reported) + Number(x.balance.returned)))}${info(t("Ещё под отчётом", "Ще під звітом", "Still to report"), money(x.balance.open))}</div>
        <p class="fl-meta">${esc(t("С 01.01.2026, по кассе Адоная и авансовым отчётам один-эс.", "З 01.01.2026, за касою Адоная й авансовими звітами один-ес.", "Since 01.01.2026."))}</p>` : ""}
      ${fld(t("Телефон", "Телефон", "Phone"), `<input class="input" name="phone" type="tel" maxlength="30" value="${esc(x.phone || "")}"${dis()}>`)}
      ${fld(t("Заметка", "Примітка", "Note"), `<input class="input" name="note" maxlength="300" value="${esc(x.note || "")}"${dis()}>`)}
      ${foot()}</form>`);
    const box = document.querySelector("#drawerBody .fl-card");
    box.onsubmit = (e) => { e.preventDefault(); save("driver", id, box); };
    // Контрагенты для оплаты за рейс — весь справочник, с поиском и «…», как в один-эс.
    const pay = box.querySelector("[name=payee_id]");
    if (pay && cps) cps().then((list) => {
      if (!pay.isConnected) return;
      const cur = pay.value;
      pay.innerHTML = `<option value="">—</option>` + (list || []).map((c) => `<option value="${esc(c.id)}"${String(c.id) === String(cur) ? " selected" : ""}>${esc(c.name + (c.no_1c ? " · № " + c.no_1c : ""))}</option>`).join("");
    }).catch(() => { /* останется текущий */ });
  }

  await load();
};
