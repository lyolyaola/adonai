/* Путевые листы (Оля, 15–22.12.2026). Водитель с телефона, большими кнопками:
   утром маршрут, машина и фото спидометра (сайт сам читает цифры), днём точки («Был», сколько взял денег)
   и расходы из собранных денег с фото чека (сайт сам читает сумму и литры), вечером фото спидометра.
   Сайт сам считает, сколько сдать в кассу. Кто ведёт автопарк — видит журнал путевых листов за день.
   Кассир сверяет и принимает деньги: в кассе Адоная сайт сам делает ПКО по точкам, РКО под отчёт с авансовым отчётом
   и РКО наёмному за рейс; в кассе, которая ещё ведётся в один-эс, только находит документы один-эс (Оля 22–23.12). */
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
    not_allowed: t("Нет прав", "Немає прав", "Not allowed"), not_closed: t("Смена ещё не закрыта", "Зміну ще не закрито", "Shift not closed"),
    already_accepted: t("Деньги уже приняты", "Гроші вже прийнято", "Already accepted"), bad_desk: t("Выберите кассу", "Оберіть касу", "Choose a desk"),
    no_note: t("Чека нет — напишите в заметке, за что заплатили", "Чека немає — напишіть у примітці, за що заплатили", "No receipt — write what it was for"),
    no_advance: t("У вас нет денег под отчётом. Выберите «Из выручки».", "У вас немає грошей під звітом. Оберіть «З виручки».", "You have no advance. Choose «From collected cash»."),
    bad_vehicle: t("Выберите машину из списка", "Оберіть машину зі списку", "Choose a vehicle from the list"),
    split_sum: t("Части на другие машины больше всего чека", "Частини на інші машини більші за весь чек", "Split parts exceed the receipt"),
    bad_pay: t("Выберите, чем платили", "Оберіть, чим платили", "Choose how you paid"),
    vehicle_blocked: t("На этой машине выезжать нельзя: при осмотре отмечено «Опасно». Сообщите ответственному.", "На цій машині виїжджати не можна: під час огляду позначено «Небезпечно». Повідомте відповідального.", "This vehicle may not go out: marked dangerous at inspection. Tell the person in charge."),
    no_check: t("Ответьте, в порядке ли машина", "Дайте відповідь, чи в порядку машина", "Say whether the vehicle is fine"),
    no_check_photo: t("Есть замечание — сфотографируйте его", "Є зауваження — сфотографуйте його", "Take a photo of the problem")
  };
  // Осмотр машины перед выездом (план Дота, этап 4; Оля 23.12: «максимально упростить») — один вопрос, одно нажатие.
  const CHV = [["ok", t("Да, всё в порядке", "Так, усе гаразд", "Yes, all fine")], ["warn", t("Есть замечание", "Є зауваження", "There is an issue")], ["danger", t("Опасно, ехать нельзя", "Небезпечно, їхати не можна", "Dangerous, cannot go")]];
  const errText = (e) => { const m = String(e && e.message || e); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : t("Не сохранено. Проверьте интернет.", "Не збережено. Перевірте інтернет.", "Not saved. Check the connection."); };
  let D = null;
  // Сколько ещё под отчётом у экспедитора (выдано − вернул − отчитался), из кассы Адоная и один-эс.
  const PAY = { cash: t("из выручки", "з виручки", "from collected cash"), advance: t("из подотчёта", "з підзвіту", "from advance"), card: t("картой фирмы", "карткою фірми", "company card") };
  const balLine = () => {
    const b = D && D.balance; if (!(b && b.linked && Number(b.open))) return "";
    const ops = (D.advances && D.advances.ops) || [];
    const head = esc(t("Под отчётом: ", "Під звітом: ", "Advance to report: ") + money(b.open) + " ₴");
    return ops.length ? `<details class="tr-bal"><summary>${head}</summary>${ops.map((o) => `<div class="tr-c"><span>${esc(dd(o.at) + (o.doc ? " · № " + o.doc : ""))}<small>${esc(t("выдано ", "видано ", "issued ") + money(o.amount))}</small></span><b>${money(o.open)}</b></div>`).join("")}</details>` : `<p class="tr-bal">${head}</p>`;
  };
  const costMarks = (s, c) => [c.vehicle_id && c.vehicle_id !== s.vehicle_id && c.vehicle ? c.vehicle : "", c.pay && c.pay !== "cash" ? PAY[c.pay] : "", c.no_receipt ? t("чека нет", "чека немає", "no receipt") : ""].filter(Boolean);
  const otherSpent = (s) => { const a = [Number(s.spent_advance) ? PAY.advance + " " + money(s.spent_advance) : "", Number(s.spent_card) ? PAY.card + " " + money(s.spent_card) : "", Number(s.no_receipt) ? t("без чека ", "без чека ", "without receipt ") + money(s.no_receipt) : ""].filter(Boolean); return a.length ? `<p class="tr-hint">${esc(t("Ещё расходы: ", "Ще витрати: ", "Other costs: ") + a.join(", "))}</p>` : ""; };

  /* Накладные путевого листа: сайт запомнил их при старте смены. Пришла позже — «после выезда», изменилась в один-эс —
     показываем новое содержимое и метку, убрана в один-эс — не везём. Водителю без сумм. Места и вес как в погрузочном листе. */
  const n3 = (x) => x == null ? "?" : Number(x).toLocaleString("uk-UA", { maximumFractionDigits: 3 });
  function loadBox(s, cashier) {
    const L = s.load || [];
    if (!L.length) return s.status === "open" && cashier ? `<p class="tr-hint">${esc(t("Накладные маршрута из один-эс ещё не пришли. Сайт проверит снова, когда вы откроете эту страницу.", "Накладні маршруту з один-ес ще не прийшли. Сайт перевірить знову, коли ви відкриєте цю сторінку.", "Route invoices have not arrived from 1C yet."))}</p>` : "";
    const live = L.filter((x) => !x.gone_at && x.kind !== "ret");
    const G = new Map(); let pl = 0, plUnk = false, w = 0, wUnk = false;
    live.forEach((x) => (x.rows_now || x.rows).forEach((r) => {
      const k = r.g + "|" + (r.pl_unit || "") + "|" + (r.pl_k || "") + "|" + (r.unit || "");
      const g = G.get(k) || G.set(k, { name: r.name, unit: r.unit, pl_unit: r.pl_unit, src: r.pl_src, qty: 0, pl: 0, plUnk: false }).get(k);
      g.qty += +r.qty; if (r.places == null) { g.plUnk = plUnk = true; } else { g.pl += +r.places; pl += +r.places; }
      if (r.weight == null) wUnk = true; else w += +r.weight;
      if (r.pl_src === "pack") g.src = "pack";
    }));
    const gs = [...G.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), "uk"));
    const late = L.filter((x) => !x.at_start && !x.gone_at).length, chg = L.filter((x) => x.changed_at && !x.gone_at).length, gone = L.filter((x) => x.gone_at).length;
    const note = [late ? t("после выезда пришло накладных: ", "після виїзду прийшло накладних: ", "arrived after departure: ") + late : "",
      chg ? t("изменено в один-эс: ", "змінено в один-ес: ", "changed in 1C: ") + chg : "", gone ? t("убрано в один-эс: ", "прибрано в один-ес: ", "removed in 1C: ") + gone : ""].filter(Boolean).join(", ");
    const head = t("Что везу", "Що везу", "Load") + ": " + live.length + " " + t("накл.", "накл.", "inv.") + " · " + n3(pl) + (plUnk ? "+?" : "") + " " + t("мест", "місць", "packs") + " · " + n3(w) + (wUnk ? "+?" : "") + " " + t("кг", "кг", "kg");
    const goods = gs.map((g) => `<div class="tr-g"><span>${esc(g.name)}<small>${esc(n3(g.qty) + " " + (g.unit || ""))}</small></span><b class="${g.src === "pack" ? "guess" : ""}">${g.plUnk && !g.pl ? "?" : esc(n3(g.pl) + (g.plUnk ? "+?" : ""))} <small>${esc(g.pl_unit || "")}</small></b></div>`).join("");
    const docs = cashier ? `<div class="tr-list">${L.map((x) => `<div class="tr-c${x.gone_at ? " off" : ""}"><span>${esc((x.kind === "ret" ? t("Возврат ", "Повернення ", "Return ") : x.kind === "move" ? t("Перемещение ", "Переміщення ", "Transfer ") : "") + (x.no || ""))}<small>${esc([x.cp, x.org, !x.at_start ? t("после выезда", "після виїзду", "after departure") : "", x.changed_at ? t("изменена в один-эс", "змінена в один-ес", "changed in 1C") : "", x.gone_at ? t("убрана в один-эс", "прибрана в один-ес", "removed in 1C") : ""].filter(Boolean).join(" · "))}</small></span><b>${x.sum_mode === "ok" ? money(x.changed_at && x.sum_now != null ? x.sum_now : x.sum_doc) : ""}</b></div>`).join("")}</div>` : "";
    return `<details class="tr-load"><summary>${esc(head)}</summary>${note ? `<p class="tr-hint tr-warn">${esc(note)}</p>` : ""}${docs}<div class="tr-list">${goods || `<p class="tr-msg">${esc(t("Товаров нет", "Товарів немає", "No goods"))}</p>`}</div></details>`;
  }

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
    if (!what) { cap.textContent = t("Фото сохранено", "Фото збережено", "Photo saved"); return { path, read: null }; }
    cap.textContent = t("Читаю фото…", "Читаю фото…", "Reading…");
    let read = null;
    try { read = await Api.fn("fleet-photo", { what, media_type: "image/jpeg", data: data64 }); } catch (_) { read = null; }
    cap.textContent = read && !read.error ? t("Проверьте цифры", "Перевірте цифри", "Check the numbers") : t("Впишите цифры с фото", "Впишіть цифри з фото", "Type the numbers");
    return { path, read: read && !read.error ? read : null };
  }

  /* ---------- утро ---------- */
  function startView() {
    // Маршрут, водитель и машина связаны только по умолчанию (Оля 24.12): сначала маршрут, где он водитель по умолчанию,
    // иначе прошлый; сам первый попавшийся маршрут не подставляем. Машина — по умолчанию у маршрута, её можно поменять.
    const last = D.last || {}, mine = D.routes.filter((r) => r.mine);
    const rid = (mine.find((r) => r.id === last.route_id) || mine[0] || D.routes.find((r) => r.id === last.route_id) || {}).id;
    const rdef = (id) => (D.routes.find((r) => String(r.id) === String(id)) || {}).vehicle_id;
    const vid = rdef(rid) || last.vehicle_id || D.driver.vehicle_id;
    main.innerHTML = `<section class="tr"><h1 class="tr-h">${esc(D.driver.name)}</h1>${balLine()}
      <form class="tr-card" autocomplete="off">
        <label class="tr-f"><span>${t("Маршрут", "Маршрут", "Route")}</span><select class="select input" name="route_id">${rid ? "" : `<option value="" selected>${esc(t("Выберите маршрут", "Оберіть маршрут", "Choose a route"))}</option>`}${D.routes.map((r) =>
          `<option value="${r.id}"${r.id === rid ? " selected" : ""}>${esc(r.name)}${r.mine ? " · " + t("ваш", "ваш", "yours") : ""}${r.today ? " · " + r.today + " " + t("точек сегодня", "точок сьогодні", "stops today") : ""}</option>`).join("")}</select></label>
        <label class="tr-f"><span>${t("Машина", "Машина", "Vehicle")}</span><select class="select input" name="vehicle_id"><option value="">${t("Не наша машина", "Не наша машина", "Not ours")}</option>${D.vehicles.map((v) =>
          `<option value="${v.id}"${v.id === vid ? " selected" : ""}>${esc([v.plate, v.name].filter(Boolean).join(" ") + (v.blocked ? " · " + t("нельзя выезжать", "не можна виїжджати", "not allowed out") : ""))}</option>`).join("")}</select></label>
        <div class="tr-odo">${photoField("trPh", t("Сфотографируйте спидометр", "Сфотографуйте спідометр", "Photo of the odometer"))}
          <label class="tr-f"><span>${t("Пробег, км", "Пробіг, км", "Odometer, km")}</span><input class="input tr-big" name="odo" inputmode="numeric"></label><p class="tr-hint"></p>
          <div class="tr-insp"><b>${t("Машина в порядке?", "Машина в порядку?", "Is the vehicle fine?")}</b>${CHV.map(([v, vl]) => `<label class="tr-iv ${v}"><input type="radio" name="ck" value="${v}"><span>${esc(vl)}</span></label>`).join("")}
            <div class="tr-ckx" hidden>${photoField("trCk", t("Сфотографируйте, что не так", "Сфотографуйте, що не так", "Photo of the problem"))}
              <label class="tr-f"><span>${t("Что не так, если нужно", "Що не так, якщо треба", "What is wrong, optional")}</span><input class="input" name="ck_note" maxlength="300"></label></div></div></div>
        <button class="btn btn-primary tr-go" type="submit">${t("Начать смену", "Почати зміну", "Start shift")}</button></form></section>`;
    const form = main.querySelector("form"), vs = form.querySelector("[name=vehicle_id]"), odoBox = form.querySelector(".tr-odo"), hint = form.querySelector(".tr-hint");
    let photo = null;
    const ownCar = () => { const v = D.vehicles.find((x) => String(x.id) === vs.value); return !!(v && v.own); };
    const showOdo = () => { odoBox.hidden = !ownCar(); const v = D.vehicles.find((x) => String(x.id) === vs.value); hint.textContent = v && v.odo != null ? t("Прошлый раз: ", "Минулого разу: ", "Last time: ") + v.odo + " " + t("км", "км", "km") : ""; };
    vs.onchange = showOdo; showOdo();
    form.querySelector("[name=route_id]").onchange = (e) => { const v = rdef(e.target.value); if (v && D.vehicles.some((x) => x.id === v)) { vs.value = String(v); showOdo(); } };
    form.querySelector("#trPh").onchange = async (e) => { const r = await takePhoto(e.target, "odometer"); if (!r) return; photo = r.path; if (r.read && r.read.km != null) form.elements.namedItem("odo").value = r.read.km; };
    let ckPhoto = null;
    const ckVal = () => { const x = form.querySelector("[name=ck]:checked"); return x ? x.value : ""; };
    const ckBad = () => ckVal() === "warn" || ckVal() === "danger";
    const goBtn = form.querySelector("[type=submit]");
    form.querySelector(".tr-insp").onchange = () => { form.querySelector(".tr-ckx").hidden = !ckBad();
      goBtn.textContent = ckVal() === "danger" ? t("Отправить осмотр", "Надіслати огляд", "Send the check") : t("Начать смену", "Почати зміну", "Start shift"); };
    form.querySelector("#trCk").onchange = async (e) => { const r = await takePhoto(e.target, null); if (r) ckPhoto = r.path; };
    form.onsubmit = async (e) => {
      e.preventDefault(); const own = ownCar();
      if (!form.elements.namedItem("route_id").value) return toast(ERR.no_route);
      if (own && !photo) return toast(ERR.no_photo);
      if (own && num(form.elements.namedItem("odo").value) == null) return toast(ERR.no_odo);
      if (own && !ckVal()) return toast(ERR.no_check);
      if (own && ckBad() && !ckPhoto) return toast(ERR.no_check_photo);
      const check = own ? { status: ckVal(), photo: ckBad() ? ckPhoto : "", note: ckBad() ? form.elements.namedItem("ck_note").value : "" } : null;
      const b = form.querySelector("[type=submit]"); b.disabled = true;
      try {
        const s = await Api.rpc("fleet_shift_start", { p: Object.assign({ route_id: form.elements.namedItem("route_id").value, vehicle_id: vs.value, odo: own ? String(Math.round(num(form.elements.namedItem("odo").value))) : "", photo: own ? photo : "" }, check ? { check } : {}) });
        if (s && s.blocked) { blockedView(Object.assign({ vehicle_id: vs.value }, s)); return; }
        shiftView(s);
      }
      catch (ex) { toast(errText(ex)); b.disabled = false; }
    };
  }

  // «Опасно» при осмотре: смена не начинается, осмотр уже сохранён, ответственный видит его в карточке машины
  function blockedView(r) {
    const v = D.vehicles.find((x) => String(x.id) === String(r.vehicle_id)); if (v) v.blocked = true;
    main.innerHTML = `<section class="tr"><div class="tr-card tr-stop"><h2>${esc(t("Выезжать нельзя", "Виїжджати не можна", "Do not go out"))}</h2>
      <p>${esc((r.vehicle ? r.vehicle + ": " : "") + t("при осмотре отмечено «Опасно». Осмотр сохранён. Сообщите ответственному — он отметит, когда исправят. Можно выбрать другую машину.", "під час огляду позначено «Небезпечно». Огляд збережено. Повідомте відповідального — він позначить, коли виправлять. Можна обрати іншу машину.", "marked dangerous. The check is saved. Tell the person in charge. You can choose another vehicle."))}</p>
      <button class="btn tr-go" type="button">${esc(t("Назад", "Назад", "Back"))}</button></div></section>`;
    main.querySelector("button").onclick = startView;
  }

  /* ---------- день ---------- */
  function shiftView(s) {
    D.shift = s;
    const done = s.stops.filter((x) => x.done_at).length;
    main.innerHTML = `<section class="tr"><div class="tr-top"><b>${esc(s.route || "")}</b><span>${esc([s.no, s.vehicle, s.start_odo != null ? s.start_odo + " " + t("км", "км", "km") : "", t("с ", "з ", "from ") + tm(s.started_at)].filter(Boolean).join(" · "))}</span></div>
      ${balLine()}<div class="tr-sum"><span><small>${t("Собрал", "Зібрав", "Collected")}</small><b>${money(s.collected)}</b></span><span><small>${t("Потратил", "Витратив", "Spent")}</small><b>${money(s.spent)}</b></span>
        ${s.own ? "" : `<span><small>${t("За рейс", "За рейс", "Trip pay")}</small><b>${s.pay_trip != null ? money(s.pay_trip) : "—"}</b></span>`}
        <span class="tr-hand"><small>${Number(s.to_hand) < 0 ? t("Получить в кассе", "Отримати в касі", "To receive") : t("Сдать в кассу", "Здати в касу", "To the desk")}</small><b>${money(Math.abs(Number(s.to_hand)))}</b></span></div>
      ${s.status === "open" ? `<div class="tr-acts"><button class="btn tr-cost" data-cost="fuel">${t("Заправка", "Заправка", "Fuel")}</button><button class="btn tr-cost" data-cost="other">${t("Другой расход", "Інша витрата", "Other cost")}</button></div>` : ""}
      ${otherSpent(s)}
      ${s.costs.length ? `<div class="tr-list">${s.costs.map((c) => `<div class="tr-c"><span>${esc(KIND[c.kind] || c.kind)}${c.liters ? " · " + c.liters + " " + t("л", "л", "l") : ""}<small>${tm(c.at)}${esc(costMarks(s, c).map((m) => " · " + m).join(""))}${c.note ? " · " + esc(c.note) : ""}</small></span><b>${money(c.amount)}</b>${s.status === "open" ? `<button class="tr-x" data-uncost="${c.id}" aria-label="${esc(t("Отменить", "Скасувати", "Cancel"))}">×</button>` : ""}</div>`).join("")}</div>` : ""}
      <h2 class="tr-h2">${t("Точки", "Точки", "Stops")} <small>${done} / ${s.stops.length}</small></h2>
      <div class="tr-list">${s.stops.map((x) => `<div class="tr-s ${x.done_at ? "done" : ""}" data-stop="${x.id}">
          <span class="tr-sn"><b>${esc(x.name)}</b><small>${esc([x.code ? "№ " + x.code : "", x.planned ? t("по накладной ", "за накладною ", "invoice ") + money(x.planned) : "", x.extra ? t("лишняя точка", "зайва точка", "extra stop") : "", x.done_at ? t("был в ", "був о ", "at ") + tm(x.done_at) : ""].filter(Boolean).join(" · "))}</small></span>
          ${s.status === "open" ? `<input class="input tr-amt" inputmode="decimal" placeholder="${esc(t("Взял ₴", "Взяв ₴", "Took ₴"))}" value="${x.amount ?? ""}"><button class="btn ${x.done_at ? "" : "btn-primary"} tr-ok">${x.done_at ? "✓" : t("Был", "Був", "Done")}</button>` : `<b>${x.amount != null ? money(x.amount) : ""}</b>`}</div>`).join("")
        || `<p class="tr-msg">${t("Точек нет", "Точок немає", "No stops")}</p>`}</div>
      ${s.status === "open" ? `<button class="btn tr-add">+ ${t("Точка не из списка", "Точка не зі списку", "Stop not on the list")}</button>
        <button class="btn btn-primary tr-go tr-end">${t("Закончить смену", "Закінчити зміну", "End shift")}</button>`
        : `<p class="tr-done">${esc(t("Смена закрыта в ", "Зміну закрито о ", "Shift closed at ") + tm(s.ended_at) + (s.km != null ? " · " + s.km + " " + t("км", "км", "km") : ""))}<br>${esc((Number(s.to_hand) < 0 ? t("Получите в кассе ", "Отримайте в касі ", "Receive ") : t("Сдайте в кассу ", "Здайте в касу ", "Hand in ")) + money(Math.abs(Number(s.to_hand))) + " ₴")}</p>
           <button class="btn tr-go tr-new">${t("Новая смена", "Нова зміна", "New shift")}</button>`}
      ${loadBox(s, false)}</section>`;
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
    const vs = (D && D.vehicles) || [];
    const vopt = (cur) => vs.map((v) => `<option value="${v.id}"${String(v.id) === String(cur ?? "") ? " selected" : ""}>${esc([v.plate, v.name].filter(Boolean).join(" "))}</option>`).join("");
    const adv = D && D.balance && Number(D.balance.open) > 0;
    openDrawer(`<form class="tr-card" autocomplete="off"><h2>${esc(kind === "fuel" ? KIND.fuel : t("Расход", "Витрата", "Cost"))}</h2>
      ${photoField("trCost", t("Сфотографируйте чек", "Сфотографуйте чек", "Photo of the receipt"))}
      <label class="tr-chk"><input type="checkbox" name="no_receipt"> ${t("Чека нет", "Чека немає", "No receipt")}</label>
      ${kind === "fuel" ? "" : `<label class="tr-f"><span>${t("Что купил", "Що купив", "What")}</span><select class="select input" name="kind" data-native>${Object.entries(KIND).filter(([k]) => k !== "fuel").map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>`}
      <label class="tr-f"><span>${t("Сумма, ₴", "Сума, ₴", "Amount, ₴")}</span><input class="input tr-big" name="amount" inputmode="decimal"></label>
      ${kind === "fuel" ? `<label class="tr-f"><span>${t("Литров", "Літрів", "Liters")}</span><input class="input tr-big" name="liters" inputmode="decimal"></label>` : ""}
      <details class="tr-more"><summary>${t("Ещё: чем платил, другая машина, заметка", "Ще: чим платив, інша машина, примітка", "More: paid with, other vehicle, note")}</summary>
      <div class="tr-f"><span>${t("Чем платил", "Чим платив", "Paid with")}</span><div class="seg tr-pay">
        <label><input type="radio" name="pay" value="cash" checked> ${t("Из выручки", "З виручки", "Collected cash")}</label>
        ${adv ? `<label><input type="radio" name="pay" value="advance"> ${t("Из подотчёта", "З підзвіту", "Advance")}</label>` : ""}
        <label><input type="radio" name="pay" value="card"> ${t("Картой фирмы", "Карткою фірми", "Company card")}</label></div></div>
      ${vs.length ? `<label class="tr-f"><span>${t("Для какой машины", "Для якої машини", "For which vehicle")}</span><select class="select input" name="vehicle_id" data-native><option value="">—</option>${vopt(s.vehicle_id)}</select></label>
      <div class="tr-split"></div><button type="button" class="btn tr-addsplit">+ ${t("Часть чека на другую машину", "Частина чека на іншу машину", "Part of receipt for another vehicle")}</button>` : ""}
      <label class="tr-f"><span>${t("Заметка, если нужно", "Примітка, якщо треба", "Note")}</span><input class="input" name="note" maxlength="200"></label></details>
      <button class="btn btn-primary tr-go" type="submit">${t("Сохранить", "Зберегти", "Save")}</button></form>`);
    const f = document.querySelector("#drawerBody form"); let photo = null, ai = null;
    const split = f.querySelector(".tr-split");
    const addBtn = f.querySelector(".tr-addsplit");
    if (addBtn) addBtn.onclick = () => {
      const row = document.createElement("div"); row.className = "tr-sprow";
      row.innerHTML = `<select class="select input" data-sv data-native><option value="">—</option>${vopt(null)}</select><input class="input" data-sa inputmode="decimal" placeholder="${esc(t("Сумма ₴", "Сума ₴", "Amount ₴"))}"><button type="button" class="tr-x" aria-label="${esc(t("Убрать", "Прибрати", "Remove"))}">×</button>`;
      row.querySelector(".tr-x").onclick = () => row.remove(); split.appendChild(row);
    };
    f.querySelector("#trCost").onchange = async (e) => {
      const r = await takePhoto(e.target, "receipt"); if (!r) return; photo = r.path; ai = r.read;
      if (ai) { if (ai.total) f.elements.namedItem("amount").value = ai.total; if (f.elements.namedItem("liters") && ai.liters) f.elements.namedItem("liters").value = ai.liters; if (f.elements.namedItem("kind") && ai.kind && ai.kind !== "fuel") f.elements.namedItem("kind").value = ai.kind; }
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const nr = f.elements.namedItem("no_receipt").checked;
      if (!photo && !nr) return toast(ERR.no_photo);
      if (nr && !f.elements.namedItem("note").value.trim()) return toast(ERR.no_note);
      const amt = num(f.elements.namedItem("amount").value);
      if (!(amt > 0)) return toast(ERR.bad_amount);
      const parts = [...split.querySelectorAll(".tr-sprow")].map((r) => ({ vehicle_id: r.querySelector("[data-sv]").value, amount: String(num(r.querySelector("[data-sa]").value) ?? "") }));
      if (parts.some((x) => !x.vehicle_id)) return toast(ERR.bad_vehicle);
      if (parts.some((x) => !(Number(x.amount) > 0))) return toast(ERR.bad_amount);
      if (parts.reduce((a, x) => a + Number(x.amount), 0) >= amt) return toast(ERR.split_sum);
      const pay = (f.querySelector("[name=pay]:checked") || {}).value || "cash";
      const b = f.querySelector("[type=submit]"); b.disabled = true;
      try {
        const r = await Api.rpc("fleet_cost_save", { p: { shift_id: s.id, kind: f.elements.namedItem("kind") ? f.elements.namedItem("kind").value : "fuel", amount: String(amt), liters: f.elements.namedItem("liters") ? String(num(f.elements.namedItem("liters").value) ?? "") : "", photo, ai, note: f.elements.namedItem("note").value,
          pay, no_receipt: nr, vehicle_id: f.elements.namedItem("vehicle_id") ? f.elements.namedItem("vehicle_id").value : "", split: parts } });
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

  /* ---------- журнал путевых листов: кто ведёт автопарк и кассир (принимает деньги) ---------- */
  const STAT = (s) => s.status === "open" ? t("в пути", "в дорозі", "on the road") : s.status === "closed" ? t("ждёт приёма", "чекає прийому", "to accept")
    : s.status === "accepted" ? t("принят", "прийнято", "accepted") : s.status;
  const DOCK = { buyer: t("ПКО", "ПКО", "Receipt"), accountable: t("РКО под отчёт", "ВКО під звіт", "Advance"), accountable_return: t("ПКО возврат подотчёта", "ПКО повернення", "Return"),
    supplier: t("РКО за рейс", "ВКО за рейс", "Trip pay") };
  async function journal() {
    const st = { day: isoToday(), todo: false };
    main.innerHTML = `<section class="fl"><div class="page-head"><h1 class="page-title">${t("Путевые листы", "Подорожні листи", "Trip sheets")}</h1></div>
      <div class="fl-bar"><input class="input" type="date" value="${st.day}" aria-label="${esc(t("День", "День", "Day"))}">
        <label class="fl-chk"><input type="checkbox" class="tr-todo"> ${t("Только ждут приёма денег", "Лише чекають прийому грошей", "Only waiting for cash")}</label></div><div class="fl-list"></div>
      <p class="fl-empty">${esc(t("Водитель видит здесь свой отчёт, когда его вход связан с карточкой водителя в «Автопарке».", "Водій бачить тут свій звіт, коли його вхід пов’язаний з карткою водія в «Автопарку».", "A driver sees the report here once the login is linked to the driver card."))}</p></section>`;
    const list = main.querySelector(".fl-list"), inp = main.querySelector("input[type=date]"), todo = main.querySelector(".tr-todo");
    const draw = async () => {
      let rows = [];
      try { rows = await Api.rpc("fleet_shifts_list", { p: todo.checked ? { todo: true } : { from: inp.value, to: inp.value } }) || []; } catch (_) { list.innerHTML = `<p class="fl-empty">${esc(ERR.not_allowed)}</p>`; return; }
      inp.disabled = todo.checked;
      list.innerHTML = rows.map((s) => `<button class="fl-row fl-sh" data-sh="${s.id}"><span class="fl-code">${esc(s.no.replace(/^ПЛ-0*/, ""))}</span>
        <span class="fl-main"><b>${esc(s.driver)} · ${esc(s.route || "")}</b><small>${esc([todo.checked ? dd(s.day) : "", s.vehicle, tm(s.started_at) + (s.ended_at ? "–" + tm(s.ended_at) : ""), s.km != null ? s.km + " " + t("км", "км", "km") : ""].filter(Boolean).join(" · "))}</small></span>
        <span class="fl-num">${money(s.collected)}<small>${t("собрал", "зібрав", "collected")}</small></span><span class="fl-num">${money(s.spent)}<small>${t("потратил", "витратив", "spent")}</small></span>
        <span class="fl-num">${money(s.to_hand)}<small>${t("в кассу", "в касу", "to desk")}</small></span><span class="fl-st st-${esc(s.status)}">${esc(STAT(s))}</span></button>`).join("")
        || `<p class="fl-empty">${esc(todo.checked ? t("Все путевые листы приняты", "Усі подорожні листи прийнято", "All trip sheets accepted") : t("За этот день путевых листов нет", "За цей день подорожніх листів немає", "No trip sheets this day"))}</p>`;
    };
    inp.onchange = draw; todo.onchange = draw; await draw();
    list.onclick = async (e) => {
      const b = e.target.closest("[data-sh]"); if (!b) return;
      openDrawer(`<div class="tr-card">…</div>`);
      let s; try { s = await Api.rpc("fleet_shift_get", { p_id: +b.dataset.sh }); } catch (_) { return; }
      const box = document.querySelector("#drawerBody .tr-card"); if (!box || !s) return;
      sheet(box, s, draw);
    };
  }

  // Карточка путевого листа. Кассир сверяет суммы по точкам, пересчитывает деньги и принимает.
  function sheet(box, s, after) {
    const fix = s.status === "closed" && s.can_accept;
    const desks = s.desks || [];
    const deskId = s.desk_id || (desks[0] && desks[0].id) || "";
    const neg = Number(s.to_hand) < 0;
    const bal = s.balance && s.balance.linked ? s.balance : null;
    const plan = (d) => {
      if (!d) return "";
      if (d.ledger === "1c") return t("Касса «{d}» ведётся в один-эс: проведите ПКО и РКО там, сайт сам найдёт их и покажет здесь.", "Каса «{d}» ведеться в один-ес: проведіть ПКО і ВКО там, сайт сам знайде їх.", "Desk «{d}» is kept in 1C: post the documents there.").replace("{d}", d.name);
      const pts = s.stops.filter((x) => Number(x.amount) > 0);
      return t("Сайт сам сделает: ", "Сайт сам зробить: ", "The site will make: ") + [
        pts.length ? t("ПКО по {n} точкам на {s}", "ПКО по {n} точках на {s}", "{n} receipts for {s}").replace("{n}", pts.length).replace("{s}", money(s.collected)) : "",
        Number(s.spent) > 0 ? t("РКО под отчёт {s} и авансовый отчёт по чекам", "ВКО під звіт {s} і авансовий звіт за чеками", "advance {s} with the expense report").replace("{s}", money(s.spent)) : "",
        Number(s.pay_trip) > 0 ? t("РКО за рейс {s}", "ВКО за рейс {s}", "trip pay {s}").replace("{s}", money(s.pay_trip)) : "",
        Number(s.spent_advance) > 0 ? t("расходы из подотчёта {s} — строками в авансовый отчёт его прошлой выдачи", "витрати з підзвіту {s} — рядками в авансовий звіт його минулої видачі", "advance costs {s} added to his earlier advance").replace("{s}", money(s.spent_advance)) : ""].filter(Boolean).join(", ") + "."
        + (Number(s.no_receipt) > 0 ? " " + t("Расходы без чека на {s} в авансовый отчёт сами не попадут и останутся под отчётом, пока он не принесёт чек.", "Витрати без чека на {s} в авансовий звіт самі не потраплять і залишаться під звітом.", "Costs without receipt {s} stay unreported.").replace("{s}", money(s.no_receipt)) : "")
        + (Number(s.spent_card) > 0 ? " " + t("Картой фирмы оплачено {s} — это не деньги водителя, в кассе ничего не делаем.", "Карткою фірми сплачено {s} — це не гроші водія, в касі нічого не робимо.", "Paid by company card {s} — no cash documents.").replace("{s}", money(s.spent_card)) : "");
    };
    const photos = [[t("Спидометр утром", "Спідометр зранку", "Odometer, morning"), s.start_photo], [t("Спидометр вечером", "Спідометр увечері", "Odometer, evening"), s.end_photo], ...s.costs.map((c) => [KIND[c.kind] + " " + money(c.amount), c.photo])].filter((x) => x[1]);
    box.innerHTML = `<h2>${esc(s.no)} · ${esc(s.driver)} <span class="fl-st st-${esc(s.status)}">${esc(STAT(s))}</span></h2><p class="fl-meta">${esc([dd(s.day), s.route, s.vehicle, s.start_odo != null ? s.start_odo + "–" + (s.end_odo ?? "…") + " " + t("км", "км", "km") : t("не наша машина", "не наша машина", "hired vehicle")].filter(Boolean).join(" · "))}</p>
      <div class="tr-sum"><span><small>${t("Собрал", "Зібрав", "Collected")}</small><b>${money(s.collected)}</b></span><span><small>${t("Потратил", "Витратив", "Spent")}</small><b>${money(s.spent)}</b></span>${s.own ? "" : `<span><small>${t("За рейс", "За рейс", "Trip pay")}</small><b>${s.pay_trip != null ? money(s.pay_trip) : "—"}</b></span>`}<span class="tr-hand"><small>${neg ? t("Доплатить", "Доплатити", "To pay out") : t("В кассу", "В касу", "To desk")}</small><b>${money(Math.abs(Number(s.to_hand)))}</b></span></div>
      ${bal ? `<p class="fl-meta">${esc(t("Под отчётом у экспедитора сейчас: ", "Під звітом в експедитора зараз: ", "Advance not reported: ") + money(bal.open) + " ₴")}</p>` : ""}
      ${loadBox(s, true)}
      <div class="tr-list">${s.stops.map((x) => `<div class="tr-s ${x.done_at ? "done" : ""}" data-fix="${x.id}"><span class="tr-sn"><b>${esc(x.name)}</b><small>${esc([x.code ? "№ " + x.code : "", x.planned ? t("по накладной ", "за накладною ", "invoice ") + money(x.planned) : "", x.done_at ? tm(x.done_at) : t("не был", "не був", "not visited")].filter(Boolean).join(" · "))}</small></span>
        ${fix ? `<input class="input tr-amt" inputmode="decimal" value="${x.amount ?? ""}" aria-label="${esc(t("Сумма", "Сума", "Amount"))}">` : `<b>${x.amount != null ? money(x.amount) : ""}</b>`}</div>`).join("")}</div>
      ${otherSpent(s)}
      ${s.costs.length ? `<div class="tr-list">${s.costs.map((c) => `<div class="tr-c"><span>${esc(KIND[c.kind] || c.kind)}${c.liters ? " · " + c.liters + " " + t("л", "л", "l") : ""}<small>${tm(c.at)}${esc([c.vehicle, c.pay && c.pay !== "cash" ? PAY[c.pay] : "", c.no_receipt ? t("чека нет", "чека немає", "no receipt") : ""].filter(Boolean).map((m) => " · " + m).join(""))}${c.note ? " · " + esc(c.note) : ""}</small></span><b>${money(c.amount)}</b></div>`).join("")}</div>` : ""}
      ${fix ? `<form class="tr-acc" autocomplete="off"><div class="tr-accrow">
          <label class="tr-f"><span>${t("Касса", "Каса", "Cash desk")}</span><select class="select input" name="desk">${desks.map((d) => `<option value="${esc(d.id)}"${d.id === deskId ? " selected" : ""}>${esc(d.name)}${d.ledger === "1c" ? " · " + t("в один-эс", "в один-ес", "in 1C") : ""}</option>`).join("")}</select></label>
          <label class="tr-f"><span>${neg ? t("Выдаю водителю, ₴", "Видаю водію, ₴", "Paying out, ₴") : t("Пересчитала, ₴", "Перерахувала, ₴", "Counted, ₴")}</span><input class="input tr-big" name="counted" inputmode="decimal" placeholder="${esc(money(Math.abs(Number(s.to_hand))))}"></label></div>
          <p class="tr-hint tr-plan"></p><button class="btn btn-primary tr-go" type="submit">${t("Принять", "Прийняти", "Accept")}</button></form>` : ""}
      ${s.status === "accepted" ? `<p class="tr-done">${esc(t("Принято ", "Прийнято ", "Accepted ") + dd(s.accepted_at) + " " + tm(s.accepted_at) + (s.accepted_by ? ", " + s.accepted_by : "") + (s.desk ? ", " + t("касса ", "каса ", "desk ") + s.desk : ""))}</p>
        ${s.docs.length ? `<div class="tr-list">${s.docs.map((o) => `<div class="tr-c${o.cancelled ? " off" : ""}"><span>${esc((DOCK[o.kind] || o.kind) + (o.doc_no ? " № " + o.doc_no : ""))}<small>${esc(o.name || "")}</small></span><b>${money(o.amount)}</b></div>`).join("")}</div>` : ""}
        ${s.ledger === "1c" ? (s.found_1c && s.found_1c.length ? `<p class="fl-meta">${esc(t("Нашла в один-эс:", "Знайшла в один-ес:", "Found in 1C:"))}</p><div class="tr-list">${s.found_1c.map((o) => `<div class="tr-c"><span>${esc((DOCK[o.kind] || o.kind) + (o.doc ? " № " + o.doc : ""))}<small>${esc([o.name, o.desk].filter(Boolean).join(" · "))}</small></span><b>${money(o.amount)}</b></div>`).join("")}</div>`
          : `<p class="fl-meta">${esc(t("В один-эс документов по этому листу пока нет. Они появятся здесь после обмена.", "В один-ес документів за цим листом поки немає.", "No 1C documents for this sheet yet."))}</p>`) : ""}
        ${s.can_accept ? `<button class="btn tr-unacc">${t("Отменить приём", "Скасувати прийом", "Undo")}</button>` : ""}` : ""}
      <div class="tr-photos"></div>`;
    const form = box.querySelector(".tr-acc");
    if (form) {
      const sel = form.elements.namedItem("desk"), planEl = form.querySelector(".tr-plan");
      const showPlan = () => { planEl.textContent = plan(desks.find((d) => d.id === sel.value)); };
      sel.onchange = showPlan; showPlan();
      form.onsubmit = async (e) => {
        e.preventDefault();
        const v = num(form.elements.namedItem("counted").value);
        if (v == null || !Number.isFinite(v)) { toast(ERR.bad_amount); return; }
        const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
        try { const r = await Api.rpc("fleet_shift_accept", { p: { id: s.id, desk_id: sel.value, counted: String(neg ? -Math.abs(v) : v) } }); toast(t("Деньги приняты", "Гроші прийнято", "Accepted")); sheet(box, { ...s, ...r }, after); if (after) after(); }
        catch (ex) {
          btn.disabled = false;
          const m = String(ex && ex.message || ex);
          if (m.includes("mismatch")) toast(t("Сумма не сходится: по листу ", "Сума не збігається: за листом ", "Does not match: the sheet says ") + money(Math.abs(Number(s.to_hand))) + t(". Поправьте сумму на точке или пересчитайте.", ". Виправте суму на точці або перерахуйте.", "."));
          else if (m.includes("need_payee")) toast(t("Для оплаты за рейс выберите контрагента водителя в «Автопарке» → «Водители».", "Для оплати за рейс оберіть контрагента водія в «Автопарку».", "Choose the driver's payee in Fleet → Drivers."));
          else toast(errText(ex));
        }
      };
    }
    box.querySelectorAll("[data-fix] .tr-amt").forEach((i) => i.onchange = async () => {
      const row = i.closest("[data-fix]");
      try { const r = await Api.rpc("fleet_stop_fix", { p: { stop_id: row.dataset.fix, amount: String(num(i.value) ?? "") } }); sheet(box, { ...s, ...r }, after); if (after) after(); }
      catch (ex) { toast(errText(ex)); }
    });
    const un = box.querySelector(".tr-unacc");
    if (un) un.onclick = async () => {
      if (!confirm(t("Отменить приём? Документы, которые сделал сайт, будут отменены.", "Скасувати прийом? Документи, які зробив сайт, буде скасовано.", "Undo? Documents made by the site will be cancelled."))) return;
      un.disabled = true;
      try { const r = await Api.rpc("fleet_shift_unaccept", { p: { id: s.id } }); const full = await Api.rpc("fleet_shift_get", { p_id: s.id }); sheet(box, full || { ...s, ...r }, after); if (after) after(); }
      catch (ex) { un.disabled = false; toast(errText(ex)); }
    };
    const ph = box.querySelector(".tr-photos");
    (async () => {
      for (const [cap, path] of photos) {
        try { const blob = await Api.download("fleet-photos", path); const url = "data:" + (blob.type || "image/jpeg") + ";base64," + await b64(blob); if (!ph.isConnected) return; ph.insertAdjacentHTML("beforeend", `<figure><img src="${esc(url)}" alt=""><figcaption>${esc(cap)}</figcaption></figure>`); } catch (_) { /* фото не открылось */ }
      }
    })();
  }

  await load();
};
