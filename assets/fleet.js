/* Автопарк: машины, водители и маршруты (Оля, 20–22.12.2026).
   Всё приходит из один-эс: машины и водители из своих справочников, маршруты из справочника «Регионы»
   (их ставят в реализации), точки маршрута — клиенты из реализаций за 60 дней. Адонай ведёт своё поверх:
   своя или наёмная машина, топливо, сроки страховки и техосмотра, цена маршрута для наёмных, доплата за лишнюю точку,
   касса, вход водителя на сайт, физлицо один-эс для подотчёта и кому платить за рейс. Одна узкая строка на запись, карточка открывается справа. */
window.adonaiFleet = async function (main, { Api, esc, money, lang, openDrawer, closeDrawer, toast, card, cps, shrink }) {
  const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const d = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "";
  const norm = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[іїи]/g, "и").replace(/[єе]/g, "е").replace(/ґ/g, "г").replace(/['’`ʼ\s-]+/g, " ").trim();
  const code = (c) => String(c || "").replace(/^0+(?=\d)/, "");
  const FUEL = { diesel: t("Дизель", "Дизель", "Diesel"), petrol: t("Бензин", "Бензин", "Petrol"), gas: t("Газ", "Газ", "LPG"), petrol_gas: t("Бензин и газ", "Бензин і газ", "Petrol and LPG") };
  const ERR = { trip_paid: t("Оплату за этот рейс кассир уже выдал при приёме путевого листа", "Оплату за цей рейс касир уже видав під час приймання шляхового листа", "Trip pay already paid at acceptance"),
    need_desk: t("В карточке маршрута не указана касса", "У картці маршруту не вказано касу", "Route has no cash desk"),
    no_price: t("В карточке маршрута не указана цена рейса", "У картці маршруту не вказано ціну рейсу", "Route has no trip price"),
    trip_requested: t("На этот рейс уже есть заявка на оплату, оплата пойдёт по ней", "На цей рейс уже є заявка на оплату, оплата піде за нею", "A pay request exists for this trip"),
    not_allowed: t("Нет прав", "Немає прав", "Not allowed"), not_found: t("Запись не найдена, обновите страницу", "Запис не знайдено, оновіть сторінку", "Not found, reload"),
    no_note: t("Напишите пояснение", "Напишіть пояснення", "Write a note"), bad_next: t("Следующий раз должен быть позже этого", "Наступний раз має бути пізніше за цей", "Next time must be later"),
    no_day: t("Укажите дату", "Вкажіть дату", "Enter the date"), bad_amount: t("Проверьте сумму", "Перевірте суму", "Check the amount"), bad_kind: t("Выберите, что делали", "Оберіть, що робили", "Choose the work") };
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
    root.querySelector(".fl-tabs").innerHTML = [["routes", t("Маршруты", "Маршрути", "Routes")], ["vehicles", t("Машины", "Машини", "Vehicles")], ["drivers", t("Водители", "Водії", "Drivers")], ["load", t("Погрузка", "Завантаження", "Loading")]]
      .map(([k, s]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${s}${n[k] != null ? ` <b>${n[k]}</b>` : ""}</button>`).join("");
    root.querySelector(".fl-q").hidden = root.querySelector(".fl-all").hidden = tab === "load";
  }
  const match = (txt) => { const w = norm(q).split(" ").filter(Boolean); if (!w.length) return true; const n = norm(txt); return w.every((x) => n.includes(x)); };

  function draw() {
    tabs();
    if (tab === "load") return loadTab();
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
          <span class="fl-due">${v.cond && v.cond.blocked ? `<small class="fl-cflag">${esc(t("нельзя выезжать", "не можна виїжджати", "not allowed out"))}</small>` : ""}${v.cond && v.cond.service ? `<small class="fl-cflag">${esc(t("есть замечание", "є зауваження", "has an issue"))}</small>` : ""}${v.cond && v.cond.overdue ? `<small class="fl-cflag">${esc(t("работы просрочены", "роботи прострочено", "service overdue"))}</small>` : ""}${due.map(([k, s]) => `<small class="${soon(s)}">${esc(k)} ${d(s)}</small>`).join("")}</span>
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
      <button type="button" class="btn fl-toload" data-load="${r.id}">${t("Погрузочный лист на день", "Завантажувальний лист на день", "Loading sheet for a day")}</button>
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
    box.querySelector(".fl-toload").onclick = () => { L.route = id; tab = "load"; closeDrawer(); draw(); };
    pts.onclick = async (e) => {
      const c = e.target.closest("[data-cp]"); if (c && card) return card(+c.dataset.cp);
      const h = e.target.closest("[data-hide]"); if (!h) return;
      const x = rows.find((y) => y.cp_id === +h.dataset.hide); h.disabled = true;
      try { await Api.rpc("fleet_save", { p: { kind: "point", id, cp_id: x.cp_id, hidden: !x.hidden } }); x.hidden = !x.hidden; drawPts(); }
      catch (ex) { toast(errText(ex)); h.disabled = false; }
    };
  }

  /* ---------- Погрузка: как в один-эс «Выбор документов для печати» → «Погрузочный лист» ----------
     Маршрут и день → накладные этого маршрута (реализации и перемещения, возвраты отдельно) с галочками,
     ниже — товары по выбранным накладным: общее количество, единица мест, мест, вес, сумма и итоги.
     Места: из строки накладной, иначе по единице мест товара, иначе по упаковке товара (помечено серым).
     Неизвестное (вес, места, сумма) не считаем нулём — показываем «?». */
  const L = { route: null, day: new Date(Date.now() + 2 * 36e5).toISOString().slice(0, 10), org: "", S: null, off: new Set(), view: "docs" };
  const n3 = (x) => x == null ? "?" : Number(x).toLocaleString("uk-UA", { maximumFractionDigits: 3 });
  const KIND = { sale: t("реализация", "реалізація", "sale"), move: t("перемещение", "переміщення", "transfer"), ret: t("возврат", "повернення", "return") };
  async function loadTab() {
    const routes = R.routes.filter((r) => r.active || r.id === L.route);
    if (L.route == null) L.route = (routes.find((r) => used(r)) || routes[0] || {}).id ?? null;
    list.innerHTML = `<div class="fl-ld"><div class="fl-ldbar">
        <label class="fl-f">${t("Маршрут", "Маршрут", "Route")}<select class="select input" data-ld="route">${routes.map((r) => `<option value="${r.id}"${r.id === L.route ? " selected" : ""}>${esc(code(r.code) + " " + r.name)}</option>`).join("")}</select></label>
        <label class="fl-f">${t("День", "День", "Day")}<input class="input" type="date" data-ld="day" value="${L.day}"></label>
        <label class="fl-f">${t("Организация", "Організація", "Company")}<select class="select input" data-ld="org" data-native><option value="">${t("Все", "Усі", "All")}</option></select></label></div>
      <div class="fl-ldbody"><div class="sk sk-line"></div></div></div>`;
    const box = list.querySelector(".fl-ld"), body = box.querySelector(".fl-ldbody");
    box.querySelector("[data-ld=route]").onchange = (e) => { L.route = +e.target.value; L.org = ""; fetchSheet(); };
    box.querySelector("[data-ld=day]").onchange = (e) => { L.day = e.target.value; L.org = ""; fetchSheet(); };
    box.querySelector("[data-ld=org]").onchange = (e) => { L.org = e.target.value; render(); };
    async function fetchSheet() {
      body.innerHTML = `<div class="sk sk-line"></div>`; L.off = new Set();
      try { L.S = await Api.rpc("fleet_load_sheet", { p: { route_id: L.route, day: L.day } }); }
      catch (e) { body.innerHTML = `<p class="fl-empty">${esc(errText(e))}</p>`; return; }
      if (!body.isConnected) return;
      L.S.docs.filter((x) => x.kind === "ret").forEach((x) => L.off.add(x.ref));
      const orgs = [...new Map(L.S.docs.map((x) => [x.org_1c, x.org])).entries()];
      box.querySelector("[data-ld=org]").innerHTML = `<option value="">${t("Все", "Усі", "All")}</option>` + orgs.map(([k, v]) => `<option value="${esc(k)}"${k === L.org ? " selected" : ""}>${esc(v || "?")}</option>`).join("");
      render();
    }
    function render() {
      const S = L.S, drv = S.driver_view, docs = S.docs.filter((x) => !L.org || x.org_1c === L.org);
      const on = docs.filter((x) => !L.off.has(x.ref));
      // w_src 'kg': в один-эс у товара не заполнен вес единицы — один-эс считает строку 0, сайт берёт реальные кг (Оля 24.12 «Да, пометить»)
      const wsum = (ds) => { let w = 0, unk = false, kg = 0; ds.forEach((x) => x.rows.forEach((r) => { if (r.weight == null) unk = true; else { w += +r.weight; if (r.w_src === "kg") kg += +r.weight; } })); return { w, unk, kg }; };
      const KGT = t("В один-эс у товара не заполнен вес, поэтому в один-эс эта строка идёт как 0. Здесь вес посчитан по килограммам.", "В один-ес у товару не заповнено вагу, тому в один-ес цей рядок іде як 0. Тут вагу пораховано за кілограмами.", "No weight set in 1C (counted as 0 there); weight here is the kg quantity.");
      const kgNote = (kg) => kg > 0 ? `<p class="fl-meta"><span class="guess">${t("Серым вес", "Сірим вага", "Grey weight")}</span> — ${esc(t("в один-эс у товара не заполнен вес, посчитан по килограммам. В один-эс итог будет меньше на {w} кг. Чтобы совпадало, заполните вес единицы в карточке товара в один-эс.", "в один-ес у товару не заповнено вагу, пораховано за кілограмами. В один-ес підсумок буде менший на {w} кг. Щоб збігалося, заповніть вагу одиниці в картці товару в один-ес.", "no weight in 1C; counted by kg. 1C total will be {w} kg less.").replace("{w}", n3(kg)))}</p>` : "";
      const dw = (x) => wsum([x]);
      const stale = !S.fresh ? `<p class="fl-warn">${esc(t("Накладные за этот день из один-эс могли ещё не прийти: последняя реализация в загрузке ", "Накладні за цей день з один-ес могли ще не прийти: остання реалізація в завантаженні ", "Invoices for this day may not have arrived from 1C yet: last sale loaded ") + (S.last_sale ? new Date(S.last_sale).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—") + ". " + t("Пустой список не значит, что маршрут пустой.", "Порожній список не означає, що маршрут порожній.", "An empty list does not mean the route is empty."))}</p>` : "";
      const hid = S.hidden_docs ? `<p class="fl-meta">${esc(t("Ещё накладных других организаций, к которым у вас нет доступа: ", "Ще накладних інших організацій, до яких у вас немає доступу: ", "More invoices of companies you cannot see: ") + S.hidden_docs)}</p>` : "";
      const head = `<div class="seg seg-sm fl-ldv"><button data-v="docs" class="${L.view === "docs" ? "on" : ""}">${t("Накладные", "Накладні", "Invoices")} <b>${on.length}/${docs.length}</b></button><button data-v="goods" class="${L.view === "goods" ? "on" : ""}">${t("Погрузочный лист", "Завантажувальний лист", "Loading sheet")}</button></div>
        <button type="button" class="btn fl-print">${t("Печать", "Друк", "Print")}</button>`;
      let html;
      if (L.view === "docs") {
        const tw = wsum(on);
        html = docs.length ? `<div class="fl-tbl"><table class="fl-t"><thead><tr><th></th><th>${t("Дата", "Дата", "Date")}</th><th>${t("Номер", "Номер", "No.")}</th><th>${t("Организация", "Організація", "Company")}</th><th>${t("Контрагент", "Контрагент", "Customer")}</th><th>${t("Договор", "Договір", "Contract")}</th><th class="r">${t("Вес", "Вага", "Weight")}</th>${drv ? "" : `<th class="r">${t("Сумма", "Сума", "Amount")}</th>`}<th>${t("Адрес доставки", "Адреса доставки", "Delivery address")}</th></tr></thead><tbody>
          ${docs.map((x) => { const w = dw(x); return `<tr class="${L.off.has(x.ref) ? "off" : ""} k-${x.kind}"><td><input type="checkbox" data-doc="${esc(x.ref)}"${L.off.has(x.ref) ? "" : " checked"} aria-label="${esc(x.no)}"></td>
            <td>${new Date(x.at).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</td><td><b>${esc(x.no)}</b>${x.kind !== "sale" ? `<small>${esc(KIND[x.kind])}</small>` : ""}${x.posted ? "" : `<small class="bad">${t("не проведена", "не проведена", "not posted")}</small>`}</td>
            <td>${esc(x.org || "")}</td><td>${esc(x.cp || "")}</td><td>${esc(x.contract || "")}</td><td class="r${w.kg > 0 ? " guess" : ""}"${w.kg > 0 ? ` title="${esc(KGT)}"` : ""}>${w.unk && !w.w ? "?" : n3(w.w) + (w.unk ? "+?" : "")}</td>
            ${drv ? "" : `<td class="r">${x.sum_mode === "ok" ? money(x.sum_doc) : x.sum_mode === "none" ? `<small>${t("не предусмотрена", "не передбачена", "n/a")}</small>` : `<small>${t("нет доступа", "немає доступу", "hidden")}</small>`}</td>`}<td>${esc(x.addr || "")}</td></tr>`; }).join("")}
          </tbody><tfoot><tr><td colspan="6">${t("Итого выбрано", "Разом вибрано", "Selected total")}: ${on.length}</td><td class="r"><b>${n3(tw.w)}${tw.unk ? "+?" : ""}</b></td>${drv ? "" : `<td class="r"><b>${money(on.filter((x) => x.sum_mode === "ok" && x.kind !== "ret").reduce((a, x) => a + +x.sum_doc, 0))}</b></td>`}<td></td></tr></tfoot></table></div>${kgNote(tw.kg)}`
          : `<p class="fl-empty">${esc(t("За этот день накладных по маршруту в загрузке нет.", "За цей день накладних за маршрутом у завантаженні немає.", "No invoices for this route and day."))}</p>`;
      } else {
        const G = new Map(); let sumUnk = false;
        on.filter((x) => x.kind !== "ret").forEach((x) => x.rows.forEach((r) => {
          const k = r.g + "|" + (r.unit || "") + "|" + (r.pl_unit || "") + "|" + (r.pl_k || "");
          const g = G.get(k) || G.set(k, { name: r.name, code: r.code, unit: r.unit, pl_unit: r.pl_unit, pl_k: r.pl_k, src: r.pl_src, qty: 0, pl: 0, plUnk: false, w: 0, wUnk: false, wkg: 0, sum: 0, sumNone: true }).get(k);
          g.qty += +r.qty; if (r.places == null) g.plUnk = true; else g.pl += +r.places;
          if (r.weight == null) g.wUnk = true; else { g.w += +r.weight; if (r.w_src === "kg") g.wkg += +r.weight; }
          if (x.sum_mode === "ok" && r.sum != null) { g.sum += +r.sum; g.sumNone = false; } else if (x.sum_mode === "hidden") sumUnk = true;
          if (r.pl_src === "pack") g.src = "pack";
        }));
        const gs = [...G.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), "uk"));
        const tot = gs.reduce((a, g) => ({ pl: a.pl + g.pl, w: a.w + g.w, sum: a.sum + g.sum, wUnk: a.wUnk || g.wUnk, plUnk: a.plUnk || g.plUnk }), { pl: 0, w: 0, sum: 0, wUnk: false, plUnk: false });
        const packs = gs.filter((g) => g.src === "pack").length;
        html = gs.length ? `<div class="fl-tbl"><table class="fl-t fl-g"><thead><tr><th>№</th><th>${t("Товар", "Товар", "Item")}</th><th class="r">${t("Общее к-во", "Загальна к-ть", "Total qty")}</th><th>${t("Ед. мест", "Од. місць", "Pack")}</th><th class="r">${t("Мест", "Місць", "Packs")}</th><th class="r">${t("Вес", "Вага", "Weight")}</th>${drv ? "" : `<th class="r">${t("Сумма", "Сума", "Amount")}</th>`}</tr></thead><tbody>
          ${gs.map((g, i) => `<tr><td>${i + 1}</td><td><b>${esc(g.name)}</b><small>${esc(code(g.code))}</small></td><td class="r">${n3(g.qty)} <small>${esc(g.unit || "")}</small></td>
            <td class="${g.src === "pack" ? "guess" : ""}" title="${g.src === "pack" ? esc(t("В один-эс у товара не задана единица мест — взята его упаковка", "В один-ес у товару не задана одиниця місць — взято його упаковку", "No pack unit set in 1C — the item's package is used")) : ""}">${esc(g.pl_unit || "")}${g.pl_k ? ` <small>×${n3(g.pl_k)}</small>` : ""}</td>
            <td class="r ${g.src === "pack" ? "guess" : ""}">${g.plUnk && !g.pl ? "?" : n3(g.pl) + (g.plUnk ? "+?" : "")}</td><td class="r${g.wkg > 0 ? " guess" : ""}"${g.wkg > 0 ? ` title="${esc(KGT)}"` : ""}>${g.wUnk && !g.w ? "?" : n3(g.w) + (g.wUnk ? "+?" : "")}</td>
            ${drv ? "" : `<td class="r">${g.sumNone ? `<small>—</small>` : money(g.sum)}</td>`}</tr>`).join("")}
          </tbody><tfoot><tr><td></td><td>${t("Итого", "Разом", "Total")}: ${gs.length} ${t("товаров", "товарів", "items")}</td><td></td><td></td><td class="r"><b>${n3(tot.pl)}${tot.plUnk ? "+?" : ""}</b></td><td class="r"><b>${n3(tot.w)}${tot.wUnk ? "+?" : ""}</b></td>${drv ? "" : `<td class="r"><b>${money(tot.sum)}${sumUnk ? "+?" : ""}</b></td>`}</tr></tfoot></table></div>
          ${packs ? `<p class="fl-meta"><span class="guess">${t("Серым", "Сірим", "Grey")}</span> — ${esc(t("у товара в один-эс не задана единица мест, места посчитаны по его упаковке (ящик, ведро). Проверьте или задайте единицу мест в карточке товара в один-эс.", "у товару в один-ес не задана одиниця місць, місця пораховані за його упаковкою (ящик, відро). Перевірте або задайте одиницю місць у картці товару в один-ес.", "no pack unit set in 1C; packs counted by the item's package."))} (${packs})</p>` : ""}
          ${kgNote(gs.reduce((a, g) => a + g.wkg, 0))}
          ${tot.plUnk || tot.wUnk ? `<p class="fl-meta">«?» — ${esc(t("у части товаров в один-эс нет единицы мест или веса, их не считаем нулём.", "у частини товарів в один-ес немає одиниці місць або ваги, їх не рахуємо нулем.", "some items have no pack unit or weight in 1C; not counted as zero."))}</p>` : ""}`
          : `<p class="fl-empty">${esc(t("Отметьте накладные на вкладке «Накладные».", "Позначте накладні на вкладці «Накладні».", "Select invoices first."))}</p>`;
      }
      body.innerHTML = stale + hid + `<div class="fl-tpay"></div><div class="fl-ldhead">${head}</div>` + html;
      if (!drv) tripPay(body.querySelector(".fl-tpay"));
      body.querySelector(".fl-ldv").onclick = (e) => { const b = e.target.closest("[data-v]"); if (b) { L.view = b.dataset.v; render(); } };
      body.querySelectorAll("[data-doc]").forEach((c) => c.onchange = () => { c.checked ? L.off.delete(c.dataset.doc) : L.off.add(c.dataset.doc); render(); });
      body.querySelector(".fl-print").onclick = () => {
        const r = R.routes.find((x) => x.id === L.route) || {};
        const w = window.open("", "_blank"); if (!w) return toast(t("Разрешите всплывающие окна для печати", "Дозвольте спливаючі вікна для друку", "Allow pop-ups to print"));
        const tbl = body.querySelector(".fl-t"); const c = tbl ? tbl.cloneNode(true) : document.createElement("p");
        c.querySelectorAll("input").forEach((i) => i.closest("td").remove()); c.querySelectorAll("thead th:first-child").forEach((th) => L.view === "docs" && th.remove());
        c.querySelectorAll("tr.off").forEach((tr) => tr.remove()); c.querySelectorAll("tfoot td[colspan='6']").forEach((td) => td.colSpan = 5);
        w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc((L.view === "docs" ? t("Маршрутный лист", "Маршрутний лист", "Route sheet") : t("Погрузочный лист", "Завантажувальний лист", "Loading sheet")) + " " + r.name + " " + d(L.day))}</title><style>
          body{font:12px Arial,sans-serif;margin:16px}h2{font-size:15px;margin:0 0 8px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:3px 5px;vertical-align:top}th{background:#eee}.r{text-align:right}small{display:block;color:#555;font-size:10px}tfoot td{font-weight:bold}.guess{color:#777;font-style:italic}
          </style></head><body><h2>${esc((L.view === "docs" ? t("Маршрутный лист", "Маршрутний лист", "Route sheet") : t("Погрузочный лист", "Завантажувальний лист", "Loading sheet")) + " · " + r.name + " · " + d(L.day))}</h2>${c.outerHTML}<script>setTimeout(function(){window.print()},300)<\/script></body></html>`);
        w.document.close();
      };
    }
    /* Наёмный на маршруте (Оля 24.12): программой не пользуется, это контрагент; выручку сдаёт целиком, оплату за рейс
       получает в кассе по заявке на расход. Сайт готовит черновик заявки, менеджер или кассир проверяет и отправляет. */
    const RQS = { draft: t("черновик", "чернетка", "draft"), pending: t("на согласовании", "на погодженні", "pending"), approved: t("одобрена", "погоджена", "approved"),
      rejected: t("отклонена", "відхилена", "rejected"), paid: t("оплачена", "оплачена", "paid"), cancelled: t("отменена", "скасована", "cancelled") };
    async function tripPay(el) {
      const key = L.route + "|" + L.day;
      let P; try { P = await Api.rpc("fleet_trip_pay", { p: { route_id: L.route, day: L.day } }); } catch (_) { return; }
      if (!el.isConnected || key !== L.route + "|" + L.day || !P || !P.hired) return;
      const who = P.payee || P.driver || t("наёмный", "найманий", "hired");
      const miss = !P.payee ? t("в карточке водителя {d} не указано, кому платить за рейс", "у картці водія {d} не вказано, кому платити за рейс", "set the payee in driver card {d}").replace("{d}", P.driver || "")
        : !(Number(P.price) > 0) ? ERR.no_price : !P.desk ? ERR.need_desk : "";
      const rq = P.request && P.request.status !== "cancelled" ? P.request : null;
      el.innerHTML = `<div class="fl-tp"><span>${t("Наёмный", "Найманий", "Hired")}: <b>${esc(who)}</b>${Number(P.price) > 0 ? " · " + t("за рейс", "за рейс", "trip") + " " + money(P.price) : ""}</span>
        ${P.paid_rko ? `<small>${esc(ERR.trip_paid)}</small>`
          : rq ? `<button type="button" class="btn btn-sm" data-tp="open">${esc(t("Заявка", "Заявка", "Request"))} №${rq.id} · ${esc(RQS[rq.status] || rq.status)}</button>`
          : miss ? `<small class="bad">${esc(miss.charAt(0).toUpperCase() + miss.slice(1))}</small>`
          : `<button type="button" class="btn btn-sm btn-primary" data-tp="make">${esc(t("Сделать заявку на оплату рейса", "Зробити заявку на оплату рейсу", "Make trip pay request"))}</button>`}</div>`;
      const b = el.querySelector("[data-tp]"); if (!b) return;
      b.onclick = async () => {
        if (b.dataset.tp === "open") { location.hash = "#/spend/" + rq.id; return; }
        b.disabled = true;
        try { const r = await Api.rpc("fleet_trip_pay", { p: { route_id: L.route, day: L.day, create: true } });
          toast(t("Черновик заявки готов. Проверьте и отправьте", "Чернетку заявки готово. Перевірте й надішліть", "Draft ready, check and send"));
          if (r && r.request) location.hash = "#/spend/" + r.request.id; }
        catch (ex) { toast(errText(ex)); b.disabled = false; }
      };
    }
    if (L.S && L.S.route && L.S.route.id === L.route && L.S.day === L.day) render(); else fetchSheet();
  }

  const CK = { fuel: t("Заправка", "Заправка", "Fuel"), parts: t("Запчасти", "Запчастини", "Parts"), repair: t("Ремонт", "Ремонт", "Repair"), wash: t("Мойка", "Мийка", "Wash"), parking: t("Стоянка", "Стоянка", "Parking"), other: t("Другое", "Інше", "Other") };
  const CP = { cash: t("из выручки", "з виручки", "from cash"), advance: t("из подотчёта", "з підзвіту", "from advance"), card: t("картой фирмы", "карткою фірми", "company card") };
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
      ${foot()}
      <h3>${t("Расходы машины за 30 дней", "Витрати машини за 30 днів", "Vehicle costs, 30 days")} <small>${t("из путевых листов; один чек — одна запись", "з подорожніх листів; один чек — один запис", "from trip sheets")}</small></h3>
      <div class="fl-vc">…</div></form><div class="fl-cond">…</div>`);
    const box = document.querySelector("#drawerBody .fl-card");
    condBlock(id, document.querySelector("#drawerBody .fl-cond"));
    box.onsubmit = (e) => { e.preventDefault(); const n = box.querySelector("[name=norm_l100]"); n.value = n.value.replace(",", ".").replace(/\s/g, ""); save("vehicle", id, box); };
    const vc = box.querySelector(".fl-vc");
    Api.rpc("fleet_vehicle_costs", { p: { vehicle_id: id } }).then((c) => {
      if (!vc.isConnected) return;
      if (!c) { vc.textContent = t("Нет прав", "Немає прав", "Not allowed"); return; }
      const kinds = Object.entries(c.by_kind || {}).map(([k, a]) => (CK[k] || k) + " " + money(a)).join(" · ");
      const pays = Object.entries(c.by_pay || {}).map(([k, a]) => (CP[k] || k) + " " + money(a)).join(" · ");
      const fuel = c.liters ? t("Заправлено ", "Заправлено ", "Fuelled ") + c.liters + " " + t("л", "л", "l") + ". " + t("Расход л/100 км не считаю: нужны остатки в баке на начало и конец смены, их пока нет.", "Витрату л/100 км не рахую: потрібні залишки в баку, їх поки немає.", "No l/100 km without tank levels.") : "";
      vc.innerHTML = `<div class="fl-info">${info(t("Всего", "Усього", "Total"), money(c.total))}${info(t("Пробег", "Пробіг", "Distance"), c.km ? c.km + " " + t("км", "км", "km") + " · " + c.trips + " " + t("рейс.", "рейс.", "trips") : "")}${info(t("На 1 км", "На 1 км", "Per km"), c.per_km != null ? money(c.per_km) : "")}${info(t("Норма", "Норма", "Norm"), c.norm_l100 != null ? c.norm_l100 + " " + t("л/100 км", "л/100 км", "l/100 km") : "")}</div>
        ${kinds ? `<p class="fl-meta">${esc(kinds)}</p>` : ""}${pays ? `<p class="fl-meta">${esc(pays)}</p>` : ""}${fuel ? `<p class="fl-meta">${esc(fuel)}</p>` : ""}
        ${c.rows.length ? `<div class="fl-pts">${c.rows.slice(0, 40).map((r) => `<div class="fl-pt fl-vcr"><span class="fl-code">${d(r.day)}</span><span><b>${esc((CK[r.kind] || r.kind) + (r.liters ? " · " + r.liters + " " + t("л", "л", "l") : ""))}</b><small>${esc([r.driver, r.no, r.pay !== "cash" ? CP[r.pay] : "", r.no_receipt ? t("чека нет", "чека немає", "no receipt") : "", r.note].filter(Boolean).join(" · "))}</small></span><b class="fl-num">${money(r.amount)}</b></div>`).join("")}</div>`
          : `<p class="fl-empty">${esc(t("Расходов за 30 дней нет", "Витрат за 30 днів немає", "No costs in 30 days"))}</p>`}`;
    }).catch(() => { if (vc.isConnected) vc.textContent = t("Не удалось загрузить расходы", "Не вдалося завантажити витрати", "Could not load costs"); });
  }

  /* ---------- состояние машины: осмотры перед выездом, замечания, работы СТО, сроки (план Дота, этап 4) ---------- */
  const CHK = { tires: t("шины", "шини", "tyres"), lights: t("свет", "світло", "lights"), brakes: t("тормоза и руль", "гальма і кермо", "brakes/steering"), leaks: t("утечки", "підтікання", "leaks"), body: t("повреждения", "пошкодження", "damage") };
  const CST = { ok: t("без замечаний", "без зауважень", "no issues"), service: t("нужно обслуживание", "потрібне обслуговування", "needs service"), danger: t("опасно — не выпускать", "небезпечно — не випускати", "danger — keep off the road") };
  const SK = { diag: t("Диагностика СТО", "Діагностика СТО", "Diagnostics"), to: t("ТО", "ТО", "Service"), repair: t("Ремонт", "Ремонт", "Repair"), tires: t("Шины", "Шини", "Tyres"), otk: t("Техконтроль (ОТК)", "Техконтроль (ОТК)", "Roadworthiness test"), other: t("Другое", "Інше", "Other") };
  const DUE = { overdue: ["bad", t("просрочено", "прострочено", "overdue")], soon: ["mid", t("скоро", "скоро", "soon")], ok: ["good", t("в порядке", "гаразд", "ok")] };
  async function showPhoto(path) {
    try { const u = await Api.signedUrl("fleet-photos", path, 300); window.open(u, "_blank", "noopener"); } catch (_) { toast(t("Фото не открылось", "Фото не відкрилося", "Could not open the photo")); }
  }
  function condBlock(vid, el) {
    if (!el) return;
    const draw = (c) => {
      if (!el.isConnected) return;
      if (!c) { el.innerHTML = ""; return; }
      const f = c.flags || {}, man = !!c.manage;
      const bad = (x) => Object.entries(x.items || {}).filter(([, v]) => v !== "ok").map(([k, v]) => (CHK[k] || k) + (v === "danger" ? " — " + t("опасно", "небезпечно", "danger") : ""));
      const ck = (x, open) => `<div class="fl-ckr"><span class="fl-code">${d(x.at)}</span><b>${esc(CST[x.status] || x.status)}</b><span>${esc([x.driver, x.shift].filter(Boolean).join(" · "))}</span>
          <span class="fl-ckb">${x.photo ? `<button type="button" class="btn btn-sm" data-ph="${esc(x.photo)}">${esc(t("Фото", "Фото", "Photo"))}</button>` : ""}${open && man ? `<button type="button" class="btn btn-sm btn-primary" data-fix="${x.id}">${esc(t("Исправлено", "Виправлено", "Fixed"))}</button>` : ""}</span>
          ${bad(x).length || x.note ? `<small>${esc([bad(x).join(", "), x.note].filter(Boolean).join(" · "))}</small>` : ""}${x.resolved_at ? `<small>${esc(t("Исправлено ", "Виправлено ", "Fixed ") + d(x.resolved_at) + " · " + [x.resolved_by, x.resolve_note].filter(Boolean).join(": "))}</small>` : ""}</div>`;
      const dueTxt = (x) => [SK[x.kind] || x.kind, x.next_date ? t("до ", "до ", "by ") + d(x.next_date) : "", x.next_km ? t("на ", "на ", "at ") + x.next_km + " " + t("км", "км", "km") : ""].filter(Boolean).join(" ");
      el.innerHTML = `<h3>${t("Состояние машины", "Стан машини", "Vehicle condition")}</h3>
        <p>${f.blocked ? `<span class="fl-flag bad">${esc(t("Нельзя выезжать", "Не можна виїжджати", "Not allowed out"))}</span>` : ""}${f.service ? `<span class="fl-flag mid">${esc(t("Есть замечание", "Є зауваження", "Has an issue"))}</span>` : ""}${!f.blocked && !f.service ? `<span class="fl-flag good">${esc(t("Открытых замечаний нет", "Відкритих зауважень немає", "No open issues"))}</span>` : ""}${c.odo != null ? ` <span class="fl-meta">${esc(t("Пробег по путевым: ", "Пробіг за подорожніми: ", "Odometer: ") + c.odo + " " + t("км", "км", "km"))}</span>` : ""}</p>
        ${c.open.length ? c.open.map((x) => ck(x, true)).join("") : ""}
        ${c.due.length ? `<p class="fl-meta">${esc(t("Следующие работы:", "Наступні роботи:", "Next service:"))}</p>${c.due.map((x) => `<div class="fl-ckr"><span class="fl-flag ${DUE[x.state][0]}">${esc(DUE[x.state][1])}</span><span>${esc(dueTxt(x))}</span></div>`).join("")}` : ""}
        <h3>${t("Работы и ремонты", "Роботи й ремонти", "Service and repairs")} <small>${t("заправки и запчасти из путевых листов — в расходах выше", "заправки й запчастини з подорожніх — у витратах вище", "fuel and parts are in costs above")}</small></h3>
        ${c.service.length ? c.service.map((x) => `<div class="fl-ckr fl-srv${x.cancelled_at ? " off" : ""}"><span class="fl-code">${d(x.day)}</span><b>${esc(SK[x.kind] || x.kind)}</b><span>${esc([x.place, x.odo != null ? x.odo + " " + t("км", "км", "km") : "", x.cost != null ? money(x.cost) : ""].filter(Boolean).join(" · "))}</span>
            <span class="fl-ckb">${x.doc_photo ? `<button type="button" class="btn btn-sm" data-ph="${esc(x.doc_photo)}">${esc(t("Документ", "Документ", "Document"))}</button>` : ""}${man && !x.cancelled_at ? `<button type="button" class="btn btn-sm" data-scancel="${x.id}">${esc(t("Отменить", "Скасувати", "Cancel"))}</button>` : ""}</span>
            <small>${esc([x.measures && t("Замеры: ", "Заміри: ", "Measured: ") + x.measures, x.defects && t("Нашли: ", "Знайшли: ", "Found: ") + x.defects, x.advice && t("Советуют: ", "Радять: ", "Advice: ") + x.advice, (x.next_date || x.next_km) && t("Следующий раз: ", "Наступного разу: ", "Next: ") + [x.next_date ? d(x.next_date) : "", x.next_km ? x.next_km + " " + t("км", "км", "km") : ""].filter(Boolean).join(t(" или ", " або ", " or ")), x.note, x.by, x.cancelled_at && t("Отменено: ", "Скасовано: ", "Cancelled: ") + (x.cancel_note || "")].filter(Boolean).join(" · "))}</small></div>`).join("")
          : `<p class="fl-empty">${esc(t("Записей пока нет", "Записів поки немає", "No records yet"))}</p>`}
        ${man ? `<details class="fl-sadd"><summary class="btn btn-sm">${esc(t("+ Запись о работах", "+ Запис про роботи", "+ Service record"))}</summary>
          <div class="fl-sform">${fld(t("Что делали", "Що робили", "Work"), `<select class="select input" name="s_kind" data-native>${Object.entries(SK).map(([k, x]) => `<option value="${k}">${esc(x)}</option>`).join("")}</select>`)}
            ${fld(t("Дата", "Дата", "Date"), `<input class="input" type="date" name="s_day" value="${new Date().toISOString().slice(0, 10)}">`)}
            ${fld(t("Пробег, км", "Пробіг, км", "Odometer, km"), `<input class="input num" name="s_odo" inputmode="numeric" value="${c.odo ?? ""}">`)}
            ${fld(t("СТО или где делали", "СТО або де робили", "Workshop"), `<input class="input" name="s_place" maxlength="200">`)}
            <div class="wide">${fld(t("Замеры (шины, колодки…)", "Заміри (шини, колодки…)", "Measurements"), `<input class="input" name="s_measures" maxlength="500">`)}</div>
            <div class="wide">${fld(t("Что нашли", "Що знайшли", "Found"), `<input class="input" name="s_defects" maxlength="500">`)}</div>
            <div class="wide">${fld(t("Что советуют", "Що радять", "Advice"), `<input class="input" name="s_advice" maxlength="500">`)}</div>
            ${fld(t("Следующий раз — дата", "Наступного разу — дата", "Next — date"), `<input class="input" type="date" name="s_next_date">`)}
            ${fld(t("или пробег, км", "або пробіг, км", "or odometer, km"), `<input class="input num" name="s_next_km" inputmode="numeric">`)}
            ${fld(t("Стоимость, ₴", "Вартість, ₴", "Cost, ₴"), `<input class="input num" name="s_cost" inputmode="decimal">`)}
            ${fld(t("Фото документа", "Фото документа", "Document photo"), `<input class="input" type="file" name="s_photo" accept="image/*">`)}
            <div class="wide">${fld(t("Заметка", "Примітка", "Note"), `<input class="input" name="s_note" maxlength="300">`)}</div>
            <div class="wide"><button type="button" class="btn btn-primary" data-ssave>${esc(t("Записать", "Записати", "Save"))}</button></div></div></details>` : ""}
        ${c.checks.length ? `<details><summary class="fl-meta">${esc(t("Осмотры перед выездом за последнее время: ", "Огляди перед виїздом за останній час: ", "Recent pre-trip checks: ") + c.checks.length)}</summary>${c.checks.map((x) => ck(x, false)).join("")}</details>` : ""}`;
    };
    const ask = (q) => { const v = window.prompt(q); return v == null ? null : v.trim(); };
    el.onclick = async (e) => {
      const ph = e.target.closest("[data-ph]"); if (ph) { showPhoto(ph.dataset.ph); return; }
      const fx = e.target.closest("[data-fix]");
      if (fx) { const note = ask(t("Что сделали? Например: заменили колодки", "Що зробили? Наприклад: замінили колодки", "What was done?")); if (!note) return;
        try { draw(await Api.rpc("fleet_check_resolve", { p: { id: Number(fx.dataset.fix), note } })); await load(); } catch (ex) { toast(errText(ex)); } return; }
      const sc = e.target.closest("[data-scancel]");
      if (sc) { const note = ask(t("Почему отменяете запись?", "Чому скасовуєте запис?", "Why cancel?")); if (!note) return;
        try { draw(await Api.rpc("fleet_service_save", { p: { cancel: Number(sc.dataset.scancel), note } })); await load(); } catch (ex) { toast(errText(ex)); } return; }
      const sv = e.target.closest("[data-ssave]");
      if (sv) {
        const g = (n) => { const x = el.querySelector(`[name=s_${n}]`); return x ? x.value.trim() : ""; };
        const p = { vehicle_id: vid, kind: g("kind"), day: g("day"), odo: g("odo"), place: g("place"), measures: g("measures"), defects: g("defects"), advice: g("advice"), next_date: g("next_date"), next_km: g("next_km"), cost: g("cost"), note: g("note") };
        sv.disabled = true;
        try {
          const fi = el.querySelector("[name=s_photo]"), file = fi && fi.files && fi.files[0];
          if (file) { const blob = shrink ? await shrink(file) : file; const path = "service/" + vid + "/" + Date.now() + ".jpg"; await Api.upload("fleet-photos", path, blob); p.doc_photo = path; }
          draw(await Api.rpc("fleet_service_save", { p })); toast(t("Записано", "Записано", "Saved")); await load();
        } catch (ex) { sv.disabled = false; toast(errText(ex)); }
      }
    };
    Api.rpc("fleet_condition", { p: { vehicle_id: vid } }).then(draw).catch(() => { if (el.isConnected) el.textContent = t("Не удалось загрузить состояние машины", "Не вдалося завантажити стан машини", "Could not load the condition"); });
  }

  function driverCard(id) {
    const x = R.drivers.find((y) => y.id === id); if (!x) return;
    openDrawer(`<form class="fl-card" autocomplete="off"><h2>${esc(x.name)}</h2>
      <p class="fl-meta">${esc(t("Из один-эс, код ", "З один-ес, код ", "From 1C, code ") + code(x.code))}</p>
      <div class="fl-info">${info(t("Машина", "Машина", "Vehicle"), x.vehicle)}${info(t("Маршруты", "Маршрути", "Routes"), x.routes)}</div>
      ${R.manage ? fld(t("Сотрудник", "Співробітник", "Staff card"), `<select class="select input" name="employee_id">${opt(R.employees || [], x.employee_id, (e) => e.name + (e.pos ? " · " + e.pos : ""))}</select>`)
        + fld(t("Вход на сайт", "Вхід на сайт", "Site login"), `<select class="select input" name="user_id">${opt(R.users || [], x.user_id, (u) => u.name)}</select>`)
        : info(t("Сотрудник", "Співробітник", "Staff card"), x.employee) + info(t("Вход на сайт", "Вхід на сайт", "Site login"), x.user)}
      ${R.manage && R.salary_edit ? fld(t("Доплата за 1 км, ₴", "Доплата за 1 км, ₴", "Extra pay per km, ₴"), `<input class="input" name="km_rate" inputmode="decimal" maxlength="10" value="${esc(x.km_rate != null ? String(x.km_rate).replace(".", ",") : "")}" placeholder="${esc(t("пусто — без доплаты", "порожньо — без доплати", "empty: no extra pay"))}">`)
          + `<p class="fl-meta">${esc(t("Ставку задаёт директор. В ведомости сайт посчитает километры из путевых листов за месяц × ставку и предложит поставить в премию.", "Ставку задає директор. У відомості сайт порахує кілометри з подорожніх листів за місяць × ставку й запропонує поставити в премію.", "Set by the director. The payroll sheet multiplies the month's trip-sheet km by this rate and offers it as a bonus."))}</p>`
        : R.salary && x.km_rate != null ? info(t("Доплата за 1 км", "Доплата за 1 км", "Extra pay per km"), money(x.km_rate)) : ""}
      ${R.manage ? fld(t("Физлицо в один-эс (подотчёт)", "Фізособа в один-ес (підзвіт)", "Person in 1C (advances)"), `<select class="select input" name="fiz_1c">${opt(R.persons || [], x.fiz_1c, (f) => f.name)}</select>`)
          + fld(t("Кому платить за рейс (наёмному)", "Кому платити за рейс (найманому)", "Payee for trips (hired)"), `<select class="select input" name="payee_id" data-ref="cp">${opt(x.payee_id ? [{ id: x.payee_id, name: x.payee }] : [], x.payee_id, (c) => c.name)}</select>`)
        : info(t("Физлицо в один-эс", "Фізособа в один-ес", "Person in 1C"), x.fiz) + info(t("Кому платить за рейс", "Кому платити за рейс", "Payee for trips"), x.payee)}
      ${x.balance && x.balance.linked ? `<div class="fl-info">${info(t("Выдано под отчёт", "Видано під звіт", "Advanced"), money(x.balance.issued))}${info(t("Отчитался и вернул", "Звітував і повернув", "Reported and returned"), money(Number(x.balance.reported) + Number(x.balance.returned)))}${info(t("Ещё под отчётом", "Ще під звітом", "Still to report"), money(x.balance.open))}</div>
        <p class="fl-meta">${esc(t("С 01.01.2026, по кассе Адоная и авансовым отчётам один-эс.", "З 01.01.2026, за касою Адоная й авансовими звітами один-ес.", "Since 01.01.2026."))}</p><div class="fl-adv"></div>` : ""}
      ${fld(t("Телефон", "Телефон", "Phone"), `<input class="input" name="phone" type="tel" maxlength="30" value="${esc(x.phone || "")}"${dis()}>`)}
      ${fld(t("Заметка", "Примітка", "Note"), `<input class="input" name="note" maxlength="300" value="${esc(x.note || "")}"${dis()}>`)}
      ${foot()}</form>`);
    const box = document.querySelector("#drawerBody .fl-card");
    box.onsubmit = (e) => { e.preventDefault(); save("driver", id, box); };
    // Подотчёт по выдачам: что из каждой выдачи ещё не закрыто (возвраты и отчёты раскладываются на самые старые выдачи).
    const adv = box.querySelector(".fl-adv");
    if (adv) Api.rpc("fleet_driver_advances", { p_driver: id }).then((a) => {
      if (!adv.isConnected || !a) return;
      adv.innerHTML = a.ops.length ? `<p class="fl-meta">${esc(t("Не закрыто по выдачам:", "Не закрито по видачах:", "Open by advance:"))}</p><div class="fl-pts">${a.ops.map((o) => `<div class="fl-pt fl-vcr"><span class="fl-code">${d(o.at)}</span><span><b>${esc(o.doc ? "№ " + o.doc : t("выдача", "видача", "advance"))}</b><small>${esc(t("выдано ", "видано ", "issued ") + money(o.amount))}</small></span><b class="fl-num">${money(o.open)}</b></div>`).join("")}</div>`
        : (a.over ? `<p class="fl-meta">${esc(t("Отчитался больше, чем выдано, на ", "Звітував більше, ніж видано, на ", "Over-reported by ") + money(a.over))}</p>` : "");
    }).catch(() => {});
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
