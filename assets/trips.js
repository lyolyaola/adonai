/* Путевые листы (Оля, 15–22.12.2026). Водитель с телефона, большими кнопками:
   утром маршрут, машина и фото спидометра (сайт сам читает цифры), днём точки («Был», сколько взял денег)
   и расходы из собранных денег с фото чека (сайт сам читает сумму и литры), вечером фото спидометра.
   Сайт сам считает, сколько сдать в кассу. Кто ведёт автопарк — видит журнал путевых листов за день. */
window.adonaiTrips = async function (main, { Api, esc, money, isoToday, lang, openDrawer, closeDrawer, toast, shrink, b64, card }) {
  const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const num = (v) => { const s = String(v ?? "").replace(/\s/g, "").replace(",", "."); return s === "" ? null : Number(s); };
  const tm = (s) => s ? new Date(s).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" }) : "";
  const dd = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "";
  const KIND = { fuel: t("Заправка", "Заправка", "Fuel"), parts: t("Запчасти", "Запчастини", "Parts"), repair: t("Ремонт", "Ремонт", "Repair"),
    wash: t("Мойка", "Мийка", "Wash"), parking: t("Стоянка", "Стоянка", "Parking"), other: t("Другое", "Інше", "Other") };
  const ERR = {
    not_driver: t("Ваш вход не связан с водителем. Попросите владельца связать его в «Автопарке».", "Ваш вхід не пов’язаний з водієм. Попросіть власника пов’язати його в «Автопарку».", "Your login is not linked to a driver."),
    shift_open: t("Смена уже начата", "Зміну вже розпочато", "Shift already started"), no_route: t("Выберите маршрут", "Оберіть маршрут", "Choose a route"),
    no_odo: t("Впишите пробег со спидометра", "Впишіть пробіг зі спідометра", "Enter the odometer"), no_photo: t("Сфотографируйте", "Сфотографуйте", "Take a photo"),
    odo_less: t("Вечерний пробег меньше утреннего", "Вечірній пробіг менший за ранковий", "Evening reading is below the morning one"),
    shift_closed: t("Смена уже закрыта", "Зміну вже закрито", "Shift is closed"), bad_amount: t("Впишите сумму", "Впишіть суму", "Enter the amount"),
    not_allowed: t("Нет прав", "Немає прав", "Not allowed")
  };
  const errText = (e) => { const m = String(e && e.message || e); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : t("Не сохранено. Проверьте интернет.", "Не збережено. Перевірте інтернет.", "Not saved. Check the connection."); };
  let D = null;

  async function load() {
    main.innerHTML = `<section class="tr"><div class="sk sk-line"></div><div class="sk sk-line"></div></section>`;
    try { D = await Api.rpc("fleet_my_day"); } catch (e) { main.innerHTML = `<p class="tr-msg">${esc(t("Не удалось открыть. Проверьте интернет.", "Не вдалося відкрити. Перевірте інтернет.", "Could not open."))}</p>`; return; }
    if (!main.isConnected) return;
    if (!D.driver) return journal();
    D.shift ? shiftView(D.shift) : startView();
  }

  /* ---------- фото: снять, сохранить на Адонае, прочитать ---------- */
  function photoField(id, label) {
    return `<label class="tr-photo" for="${id}"><input id="${id}" type="file" accept="image/*" capture="environment" hidden>
      <span class="tr-cam" aria-hidden="true"></span><span class="tr-cap">${esc(label)}</span><img alt="" hidden></label>`;
  }
  async function takePhoto(input, what) {
    const f = input.files && input.files[0]; if (!f) return null;
    const box = input.closest(".tr-photo"), img = box.querySelector("img"), cap = box.querySelector(".tr-cap");
    let blob; try { blob = await shrink(f); } catch (_) { toast(t("Это не фото", "Це не фото", "Not a photo")); return null; }
    const data64 = await b64(blob); img.src = "data:image/jpeg;base64," + data64; img.hidden = false; cap.textContent = t("Сохраняю фото…", "Зберігаю фото…", "Saving…");
    const path = D.driver.id + "/" + isoToday() + "/" + Date.now() + ".jpg";
    try { await Api.upload("fleet-photos", path, blob); } catch (_) { cap.textContent = t("Фото не сохранилось. Снимите ещё раз.", "Фото не збереглося. Зніміть ще раз.", "Photo not saved."); return null; }
    cap.textContent = t("Читаю фото…", "Читаю фото…", "Reading…");
    let read = null;
    try { read = await Api.fn("fleet-photo", { what, media_type: "image/jpeg", data: data64 }); } catch (_) { read = null; }
    cap.textContent = read && !read.error ? t("Проверьте цифры", "Перевірте цифри", "Check the numbers") : t("Впишите цифры с фото", "Впишіть цифри з фото", "Type the numbers");
    return { path, read: read && !read.error ? read : null };
  }

  /* ---------- утро ---------- */
  function startView() {
    const last = D.last || {}, vid = last.vehicle_id || D.driver.vehicle_id;
    main.innerHTML = `<section class="tr"><h1 class="tr-h">${esc(D.driver.name)}</h1>
      <form class="tr-card" autocomplete="off">
        <label class="tr-f"><span>${t("Маршрут", "Маршрут", "Route")}</span><select class="select input" name="route_id">${D.routes.map((r) =>
          `<option value="${r.id}"${r.id === last.route_id ? " selected" : ""}>${esc(r.name)}${r.today ? " · " + r.today + " " + t("точек сегодня", "точок сьогодні", "stops today") : ""}</option>`).join("")}</select></label>
        <label class="tr-f"><span>${t("Машина", "Машина", "Vehicle")}</span><select class="select input" name="vehicle_id"><option value="">${t("Не наша машина", "Не наша машина", "Not ours")}</option>${D.vehicles.map((v) =>
          `<option value="${v.id}"${v.id === vid ? " selected" : ""}>${esc([v.plate, v.name].filter(Boolean).join(" "))}</option>`).join("")}</select></label>
        <div class="tr-odo">${photoField("trPh", t("Сфотографируйте спидометр", "Сфотографуйте спідометр", "Photo of the odometer"))}
          <label class="tr-f"><span>${t("Пробег, км", "Пробіг, км", "Odometer, km")}</span><input class="input tr-big" name="odo" inputmode="numeric"></label><p class="tr-hint"></p></div>
        <button class="btn btn-primary tr-go" type="submit">${t("Начать смену", "Почати зміну", "Start shift")}</button></form></section>`;
    const form = main.querySelector("form"), vs = form.querySelector("[name=vehicle_id]"), odoBox = form.querySelector(".tr-odo"), hint = form.querySelector(".tr-hint");
    let photo = null;
    const ownCar = () => { const v = D.vehicles.find((x) => String(x.id) === vs.value); return !!(v && v.own); };
    const showOdo = () => { odoBox.hidden = !ownCar(); const v = D.vehicles.find((x) => String(x.id) === vs.value); hint.textContent = v && v.odo != null ? t("Прошлый раз: ", "Минулого разу: ", "Last time: ") + v.odo + " " + t("км", "км", "km") : ""; };
    vs.onchange = showOdo; showOdo();
    form.querySelector("#trPh").onchange = async (e) => { const r = await takePhoto(e.target, "odometer"); if (!r) return; photo = r.path; if (r.read && r.read.km != null) form.elements.namedItem("odo").value = r.read.km; };
    form.onsubmit = async (e) => {
      e.preventDefault(); const own = ownCar();
      if (own && !photo) return toast(ERR.no_photo);
      if (own && num(form.elements.namedItem("odo").value) == null) return toast(ERR.no_odo);
      const b = form.querySelector("[type=submit]"); b.disabled = true;
      try { const s = await Api.rpc("fleet_shift_start", { p: { route_id: form.elements.namedItem("route_id").value, vehicle_id: vs.value, odo: own ? String(Math.round(num(form.elements.namedItem("odo").value))) : "", photo: own ? photo : "" } }); shiftView(s); }
      catch (ex) { toast(errText(ex)); b.disabled = false; }
    };
  }

  /* ---------- день ---------- */
  function shiftView(s) {
    D.shift = s;
    const done = s.stops.filter((x) => x.done_at).length;
    main.innerHTML = `<section class="tr"><div class="tr-top"><b>${esc(s.route || "")}</b><span>${esc([s.no, s.vehicle, s.start_odo != null ? s.start_odo + " " + t("км", "км", "km") : "", t("с ", "з ", "from ") + tm(s.started_at)].filter(Boolean).join(" · "))}</span></div>
      <div class="tr-sum"><span><small>${t("Собрал", "Зібрав", "Collected")}</small><b>${money(s.collected)}</b></span><span><small>${t("Потратил", "Витратив", "Spent")}</small><b>${money(s.spent)}</b></span>
        ${s.own ? "" : `<span><small>${t("За рейс", "За рейс", "Trip pay")}</small><b>${s.pay_trip != null ? money(s.pay_trip) : "—"}</b></span>`}
        <span class="tr-hand"><small>${t("Сдать в кассу", "Здати в касу", "To the desk")}</small><b>${money(s.to_hand)}</b></span></div>
      ${s.status === "open" ? `<div class="tr-acts"><button class="btn tr-cost" data-cost="fuel">${t("Заправка", "Заправка", "Fuel")}</button><button class="btn tr-cost" data-cost="other">${t("Другой расход", "Інша витрата", "Other cost")}</button></div>` : ""}
      ${s.costs.length ? `<div class="tr-list">${s.costs.map((c) => `<div class="tr-c"><span>${esc(KIND[c.kind] || c.kind)}${c.liters ? " · " + c.liters + " " + t("л", "л", "l") : ""}<small>${tm(c.at)}${c.note ? " · " + esc(c.note) : ""}</small></span><b>${money(c.amount)}</b>${s.status === "open" ? `<button class="tr-x" data-uncost="${c.id}" aria-label="${esc(t("Отменить", "Скасувати", "Cancel"))}">×</button>` : ""}</div>`).join("")}</div>` : ""}
      <h2 class="tr-h2">${t("Точки", "Точки", "Stops")} <small>${done} / ${s.stops.length}</small></h2>
      <div class="tr-list">${s.stops.map((x) => `<div class="tr-s ${x.done_at ? "done" : ""}" data-stop="${x.id}">
          <span class="tr-sn"><b>${esc(x.name)}</b><small>${esc([x.code ? "№ " + x.code : "", x.planned ? t("по накладной ", "за накладною ", "invoice ") + money(x.planned) : "", x.extra ? t("лишняя точка", "зайва точка", "extra stop") : "", x.done_at ? t("был в ", "був о ", "at ") + tm(x.done_at) : ""].filter(Boolean).join(" · "))}</small></span>
          ${s.status === "open" ? `<input class="input tr-amt" inputmode="decimal" placeholder="${esc(t("Взял ₴", "Взяв ₴", "Took ₴"))}" value="${x.amount ?? ""}"><button class="btn ${x.done_at ? "" : "btn-primary"} tr-ok">${x.done_at ? "✓" : t("Был", "Був", "Done")}</button>` : `<b>${x.amount != null ? money(x.amount) : ""}</b>`}</div>`).join("")
        || `<p class="tr-msg">${t("Точек нет", "Точок немає", "No stops")}</p>`}</div>
      ${s.status === "open" ? `<button class="btn tr-add">+ ${t("Точка не из списка", "Точка не зі списку", "Stop not on the list")}</button>
        <button class="btn btn-primary tr-go tr-end">${t("Закончить смену", "Закінчити зміну", "End shift")}</button>`
        : `<p class="tr-done">${esc(t("Смена закрыта в ", "Зміну закрито о ", "Shift closed at ") + tm(s.ended_at) + (s.km != null ? " · " + s.km + " " + t("км", "км", "km") : ""))}<br>${esc(t("Сдайте в кассу ", "Здайте в касу ", "Hand in ") + money(s.to_hand) + " ₴")}</p>
           <button class="btn tr-go tr-new">${t("Новая смена", "Нова зміна", "New shift")}</button>`}</section>`;
    const sec = main.querySelector(".tr");
    sec.onclick = async (e) => {
      const ok = e.target.closest(".tr-ok"), row = e.target.closest("[data-stop]");
      if (ok && row) {
        ok.disabled = true;
        try { shiftView(await Api.rpc("fleet_stop_save", { p: { shift_id: s.id, stop_id: row.dataset.stop, done: true, amount: String(num(row.querySelector(".tr-amt").value) ?? "") } })); }
        catch (ex) { toast(errText(ex)); ok.disabled = false; }
        return;
      }
      if (!row && e.target.closest(".tr-sn")) return;
      const c = e.target.closest("[data-cost]"); if (c) return costForm(s, c.dataset.cost);
      const u = e.target.closest("[data-uncost]");
      if (u) { u.disabled = true; try { shiftView(await Api.rpc("fleet_cost_save", { p: { shift_id: s.id, cancel: u.dataset.uncost } })); } catch (ex) { toast(errText(ex)); u.disabled = false; } return; }
      if (e.target.closest(".tr-add")) return addStop(s);
      if (e.target.closest(".tr-end")) return endForm(s);
      if (e.target.closest(".tr-new")) { D.shift = null; return load(); }
    };
  }

  function costForm(s, kind) {
    openDrawer(`<form class="tr-card" autocomplete="off"><h2>${esc(kind === "fuel" ? KIND.fuel : t("Расход из собранных денег", "Витрата з зібраних грошей", "Cost paid from collected cash"))}</h2>
      ${photoField("trCost", t("Сфотографируйте чек", "Сфотографуйте чек", "Photo of the receipt"))}
      ${kind === "fuel" ? "" : `<label class="tr-f"><span>${t("Что купил", "Що купив", "What")}</span><select class="select input" name="kind" data-native>${Object.entries(KIND).filter(([k]) => k !== "fuel").map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>`}
      <label class="tr-f"><span>${t("Сумма, ₴", "Сума, ₴", "Amount, ₴")}</span><input class="input tr-big" name="amount" inputmode="decimal"></label>
      ${kind === "fuel" ? `<label class="tr-f"><span>${t("Литров", "Літрів", "Liters")}</span><input class="input tr-big" name="liters" inputmode="decimal"></label>` : ""}
      <label class="tr-f"><span>${t("Заметка, если нужно", "Примітка, якщо треба", "Note")}</span><input class="input" name="note" maxlength="200"></label>
      <button class="btn btn-primary tr-go" type="submit">${t("Сохранить", "Зберегти", "Save")}</button></form>`);
    const f = document.querySelector("#drawerBody form"); let photo = null, ai = null;
    f.querySelector("#trCost").onchange = async (e) => {
      const r = await takePhoto(e.target, "receipt"); if (!r) return; photo = r.path; ai = r.read;
      if (ai) { if (ai.total) f.elements.namedItem("amount").value = ai.total; if (f.elements.namedItem("liters") && ai.liters) f.elements.namedItem("liters").value = ai.liters; if (f.elements.namedItem("kind") && ai.kind && ai.kind !== "fuel") f.elements.namedItem("kind").value = ai.kind; }
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!photo) return toast(ERR.no_photo);
      if (!(num(f.elements.namedItem("amount").value) > 0)) return toast(ERR.bad_amount);
      const b = f.querySelector("[type=submit]"); b.disabled = true;
      try {
        const r = await Api.rpc("fleet_cost_save", { p: { shift_id: s.id, kind: f.elements.namedItem("kind") ? f.elements.namedItem("kind").value : "fuel", amount: String(num(f.elements.namedItem("amount").value)), liters: f.elements.namedItem("liters") ? String(num(f.elements.namedItem("liters").value) ?? "") : "", photo, ai, note: f.elements.namedItem("note").value } });
        closeDrawer(); shiftView(r);
      } catch (ex) { toast(errText(ex)); b.disabled = false; }
    };
  }

  async function addStop(s) {
    openDrawer(`<div class="tr-card"><h2>${t("Точка не из списка", "Точка не зі списку", "Stop not on the list")}</h2><label class="tr-f"><span>${t("Клиент", "Клієнт", "Customer")}</span><select class="select input" id="trCp"><option value="">…</option></select></label>
      <button class="btn btn-primary tr-go" type="button" id="trCpGo">${t("Добавить", "Додати", "Add")}</button></div>`);
    const sel = document.querySelector("#trCp");
    try {
      const pts = await Api.rpc("fleet_route_points", { p_route: s.route_id }) || [];
      const have = new Set(s.stops.map((x) => x.cp_id));
      sel.innerHTML = `<option value="">—</option>` + pts.filter((x) => !have.has(x.cp_id) && !x.hidden).map((x) => `<option value="${x.cp_id}">${esc(x.name)}${x.code ? " · " + esc(x.code) : ""}</option>`).join("");
    } catch (_) { toast(ERR.not_allowed); }
    document.querySelector("#trCpGo").onclick = async (e) => {
      if (!sel.value) return; e.target.disabled = true;
      try { const r = await Api.rpc("fleet_stop_save", { p: { shift_id: s.id, cp_id: sel.value } }); closeDrawer(); shiftView(r); }
      catch (ex) { toast(errText(ex)); e.target.disabled = false; }
    };
  }

  function endForm(s) {
    const left = s.stops.filter((x) => !x.done_at).length;
    openDrawer(`<form class="tr-card" autocomplete="off"><h2>${t("Закончить смену", "Закінчити зміну", "End shift")}</h2>
      ${left ? `<p class="tr-warn">${esc(t("Не отмечено точек: ", "Не відмічено точок: ", "Stops not marked: ") + left)}</p>` : ""}
      ${s.own ? photoField("trEnd", t("Сфотографируйте спидометр", "Сфотографуйте спідометр", "Photo of the odometer"))
        + `<label class="tr-f"><span>${t("Пробег, км", "Пробіг, км", "Odometer, km")}</span><input class="input tr-big" name="odo" inputmode="numeric"></label><p class="tr-hint">${esc(t("Утром: ", "Зранку: ", "Morning: ") + s.start_odo)}</p>` : ""}
      <p class="tr-hand1">${esc(t("Сдать в кассу: ", "Здати в касу: ", "To the desk: ") + money(s.to_hand) + " ₴")}</p>
      <button class="btn btn-primary tr-go" type="submit">${t("Закончить", "Закінчити", "Finish")}</button></form>`);
    const f = document.querySelector("#drawerBody form"); let photo = null;
    if (s.own) f.querySelector("#trEnd").onchange = async (e) => { const r = await takePhoto(e.target, "odometer"); if (!r) return; photo = r.path; if (r.read && r.read.km != null) f.elements.namedItem("odo").value = r.read.km; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (s.own && !photo) return toast(ERR.no_photo);
      if (s.own && num(f.elements.namedItem("odo").value) == null) return toast(ERR.no_odo);
      const b = f.querySelector("[type=submit]"); b.disabled = true;
      try { const r = await Api.rpc("fleet_shift_end", { p: { shift_id: s.id, odo: s.own ? String(Math.round(num(f.elements.namedItem("odo").value))) : "", photo: photo || "" } }); closeDrawer(); shiftView(r); }
      catch (ex) { toast(errText(ex)); b.disabled = false; }
    };
  }

  /* ---------- журнал для тех, кто ведёт автопарк ---------- */
  async function journal() {
    const day = { v: isoToday() };
    main.innerHTML = `<section class="fl"><div class="page-head"><h1 class="page-title">${t("Путевые листы", "Подорожні листи", "Trip sheets")}</h1></div>
      <div class="fl-bar"><input class="input" type="date" value="${day.v}" aria-label="${esc(t("День", "День", "Day"))}"></div><div class="fl-list"></div>
      <p class="fl-empty">${esc(t("Водитель видит здесь свой отчёт, когда его вход связан с карточкой водителя в «Автопарке».", "Водій бачить тут свій звіт, коли його вхід пов’язаний з карткою водія в «Автопарку».", "A driver sees the report here once the login is linked to the driver card."))}</p></section>`;
    const list = main.querySelector(".fl-list"), inp = main.querySelector("input[type=date]");
    const draw = async () => {
      let rows = [];
      try { rows = await Api.rpc("fleet_shifts_list", { p: { from: inp.value, to: inp.value } }) || []; } catch (_) { list.innerHTML = `<p class="fl-empty">${esc(ERR.not_allowed)}</p>`; return; }
      list.innerHTML = rows.map((s) => `<button class="fl-row fl-sh" data-sh="${s.id}"><span class="fl-code">${esc(s.no.replace(/^ПЛ-0*/, ""))}</span>
        <span class="fl-main"><b>${esc(s.driver)} · ${esc(s.route || "")}</b><small>${esc([s.vehicle, tm(s.started_at) + (s.ended_at ? "–" + tm(s.ended_at) : " " + t("в пути", "в дорозі", "on the road")), s.km != null ? s.km + " " + t("км", "км", "km") : ""].filter(Boolean).join(" · "))}</small></span>
        <span class="fl-num">${money(s.collected)}<small>${t("собрал", "зібрав", "collected")}</small></span><span class="fl-num">${money(s.spent)}<small>${t("потратил", "витратив", "spent")}</small></span>
        <span class="fl-num">${money(s.to_hand)}<small>${t("в кассу", "в касу", "to desk")}</small></span></button>`).join("") || `<p class="fl-empty">${esc(t("За этот день путевых листов нет", "За цей день подорожніх листів немає", "No trip sheets this day"))}</p>`;
    };
    inp.onchange = draw; await draw();
    list.onclick = async (e) => {
      const b = e.target.closest("[data-sh]"); if (!b) return;
      openDrawer(`<div class="tr-card">…</div>`);
      let s; try { s = await Api.rpc("fleet_shift_get", { p_id: +b.dataset.sh }); } catch (_) { return; }
      const box = document.querySelector("#drawerBody .tr-card"); if (!box || !s) return;
      const photos = [[t("Спидометр утром", "Спідометр зранку", "Odometer, morning"), s.start_photo], [t("Спидометр вечером", "Спідометр увечері", "Odometer, evening"), s.end_photo], ...s.costs.map((c) => [KIND[c.kind] + " " + money(c.amount), c.photo])].filter((x) => x[1]);
      box.innerHTML = `<h2>${esc(s.no)} · ${esc(s.driver)}</h2><p class="fl-meta">${esc([dd(s.day), s.route, s.vehicle, s.start_odo != null ? s.start_odo + "–" + (s.end_odo ?? "…") + " " + t("км", "км", "km") : t("не наша машина", "не наша машина", "hired vehicle")].filter(Boolean).join(" · "))}</p>
        <div class="tr-sum"><span><small>${t("Собрал", "Зібрав", "Collected")}</small><b>${money(s.collected)}</b></span><span><small>${t("Потратил", "Витратив", "Spent")}</small><b>${money(s.spent)}</b></span>${s.own ? "" : `<span><small>${t("За рейс", "За рейс", "Trip pay")}</small><b>${s.pay_trip != null ? money(s.pay_trip) : "—"}</b></span>`}<span class="tr-hand"><small>${t("В кассу", "В касу", "To desk")}</small><b>${money(s.to_hand)}</b></span></div>
        <div class="tr-list">${s.stops.map((x) => `<div class="tr-s ${x.done_at ? "done" : ""}"><span class="tr-sn"><b>${esc(x.name)}</b><small>${esc([x.planned ? t("по накладной ", "за накладною ", "invoice ") + money(x.planned) : "", x.done_at ? tm(x.done_at) : t("не был", "не був", "not visited")].filter(Boolean).join(" · "))}</small></span><b>${x.amount != null ? money(x.amount) : ""}</b></div>`).join("")}</div>
        <div class="tr-photos"></div>`;
      const ph = box.querySelector(".tr-photos");
      for (const [cap, path] of photos) {
        try { const blob = await Api.download("fleet-photos", path); const url = "data:" + (blob.type || "image/jpeg") + ";base64," + await b64(blob); if (!ph.isConnected) return; ph.insertAdjacentHTML("beforeend", `<figure><img src="${esc(url)}" alt=""><figcaption>${esc(cap)}</figcaption></figure>`); } catch (_) { /* фото не открылось */ }
      }
    };
  }

  await load();
};
