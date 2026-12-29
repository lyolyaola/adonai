/* Экипажи и ведомость грузчиков (assets/crews.js):
   1) «Ведомость дня» — водитель/диспетчер отмечает маршрут, свои часы (8/10/Н), кто сегодня грузчик и подмены;
      кассир выдаёт 600 ₴ по единой ведомости прямо из Кассы (с ФИО грузчика, маршрутом и водителем) и печатает ведомость.
   2) «Табель месяца» — электронная копия бумажного табеля 1–31 (пары Водитель + Грузчик, подмены, итоги по каждому грузчику).
   3) «Состав экипажей» — добавление и настройка экипажей (водитель, постоянный грузчик, ставка, привязка логина).
   Строгий CSP: без inline style="" и onclick="". */
(function () {
  const KYIV = "Europe/Kyiv";
  const MONTHS_RU = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  const MONTHS_UK = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
  const WD_RU = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
  const WD_UK = ["нд", "пн", "вт", "ср", "чт", "пт", "сб"];

  const trOf = (lang) => (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const isoToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: KYIV }).format(new Date());
  const shiftDay = (iso, d) => { const x = new Date(iso + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
  const shiftMon = (ym, d) => { const [y, m] = ym.split("-").map(Number); const x = new Date(Date.UTC(y, m - 1 + d, 1)); return x.toISOString().slice(0, 7); };
  const fmtMon = (ym, lang) => { const [y, m] = ym.split("-").map(Number); return ((lang === "uk" ? MONTHS_UK : MONTHS_RU)[m - 1] || m) + " " + y; };
  const fmtDay = (iso) => iso ? String(iso).slice(0, 10).split("-").reverse().join(".") : "";
  const fmtMoney = (v) => Number(v || 0).toLocaleString("uk-UA", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + " ₴";
  const fmtH = (v) => { const n = Number(v || 0); return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ","); };

  window.adonaiCrews = async function (main, ctx) {
    const tr = trOf(ctx.lang), esc = ctx.esc;
    const go = window.donaiGo && window.donaiGo("crews");   // Donai: «Открыть» нужную вкладку
    let tab = go && ["month", "roster"].includes(go.tab) ? go.tab : "day";
    let day = isoToday();
    let mon = day.slice(0, 7);
    let deskId = "";
    let dayData = null;
    let monData = null;
    let editCrewId = null;

    try { deskId = localStorage.getItem("adonai.crewDesk") || ""; } catch (_) {}

    function setDesk(id) {
      deskId = id || "";
      try { if (deskId) localStorage.setItem("adonai.crewDesk", deskId); } catch (_) {}
    }

    function errText(e) {
      const m = String(e && e.message || e || "");
      if (m.includes("already_paid")) return tr("Уже выдано кассиром — сначала отмените выдачу, если нужно изменить сумму.", "Вже видано касиром — спочатку скасуйте видачу.", "Already paid; cancel payout first.");
      if (m.includes("bad_desk")) return tr("Выберите кассу для выдачи.", "Оберіть касу для видачі.", "Select a cash desk.");
      if (m.includes("desk_1c")) return tr("Эту кассу сейчас ведёт один-эс: выдачу внесите там, сюда она придёт сама.", "Цю касу зараз веде один-ес: видачу внесіть там, сюди вона прийде сама.", "This desk is still kept in 1C: enter the payout there.");
      if (m.includes("bad_driver_name")) return tr("Укажите имя и фамилию водителя.", "Вкажіть ім'я та прізвище водія.", "Enter driver name.");
      if (m.includes("not_allowed")) return tr("Недостаточно прав для этого действия.", "Недостатньо прав для цієї дії.", "Not allowed.");
      return tr("Не получилось сохранить. Проверьте связь.", "Не вийшло зберегти. Перевірте зв'язок.", "Failed to save.");
    }

    main.innerHTML = `<section class="cr">
      <div class="cr-head">
        <div>
          <h1 class="page-title">🚛 ${esc(tr("Экипажи и ведомость грузчиков", "Екіпажі та відомість вантажників", "Crews & Loaders"))}</h1>
          <div class="cr-sub">${esc(tr("Ставим 8 часов в день (если доплата — 10 ч или подмена) · грузчики 600 ₴ по ведомости в кассе", "Ставимо 8 годин на день (якщо доплата — 10 год або підміна) · вантажники 600 ₴ за відомістю в касі", "8h default (+overtime/subs) · 600 ₴ loader payout sheet"))}</div>
        </div>
        <div id="crNavSlot"></div>
      </div>
      <div class="cr-tabs seg" id="crTabs"></div>
      <div id="crBody"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>
    </section>`;

    const navSlot = main.querySelector("#crNavSlot");
    const tabsEl = main.querySelector("#crTabs");
    const bodyEl = main.querySelector("#crBody");

    function renderChrome() {
      tabsEl.innerHTML = [
        ["day", "💵 " + tr("Ведомость дня", "Відомість дня", "Daily payout sheet")],
        ["month", "📅 " + tr("Табель месяца", "Табель місяця", "Monthly timesheet")],
        ["roster", "⚙️ " + tr("Состав экипажей", "Склад екіпажів", "Crew roster")]
      ].map(([k, lbl]) => `<button type="button" class="${tab === k ? "on" : ""}" data-cr-tab="${k}">${esc(lbl)}</button>`).join("");
      tabsEl.querySelectorAll("[data-cr-tab]").forEach((b) => {
        b.onclick = () => { tab = b.dataset.crTab; load(); };
      });

      if (tab === "day") {
        navSlot.innerHTML = `<div class="wd-nav">
          <button type="button" id="crPrev" aria-label="‹">‹</button>
          <input type="date" id="crDate" value="${esc(day)}">
          <button type="button" id="crNext" aria-label="›">›</button>
          ${day !== isoToday() ? `<button type="button" class="btn btn-sm" id="crToday">${esc(tr("Сегодня", "Сьогодні", "Today"))}</button>` : ""}
        </div>`;
        navSlot.querySelector("#crPrev").onclick = () => { day = shiftDay(day, -1); mon = day.slice(0, 7); load(); };
        navSlot.querySelector("#crNext").onclick = () => { day = shiftDay(day, 1); mon = day.slice(0, 7); load(); };
        navSlot.querySelector("#crDate").onchange = (e) => { if (e.target.value) { day = e.target.value; mon = day.slice(0, 7); load(); } };
        const tb = navSlot.querySelector("#crToday");
        if (tb) tb.onclick = () => { day = isoToday(); mon = day.slice(0, 7); load(); };
      } else if (tab === "month") {
        navSlot.innerHTML = `<div class="wd-nav">
          <button type="button" id="crMPrev" aria-label="‹">‹</button>
          <span class="wd-mon-lbl">${esc(fmtMon(mon, ctx.lang))}</span>
          <button type="button" id="crMNext" aria-label="›">›</button>
        </div>`;
        navSlot.querySelector("#crMPrev").onclick = () => { mon = shiftMon(mon, -1); load(); };
        navSlot.querySelector("#crMNext").onclick = () => { mon = shiftMon(mon, 1); load(); };
      } else {
        navSlot.innerHTML = "";
      }
    }

    function readCardForm(form, crew) {
      const drvSt = form.dataset.drvSt || "work";
      const drvH = drvSt === "off" ? 0 : Math.max(0, Math.min(24, Number(form.elements.driver_hours.value) || 0));
      const lMode = form.dataset.lMode || "regular";
      const lName = lMode === "self" ? crew.driver_name
        : lMode === "none" ? ""
        : lMode === "regular" ? (crew.default_loader_name || form.elements.loader_name.value || "")
        : (form.elements.loader_name.value || "");
      const lH = lMode === "none" ? 0 : Math.max(0, Math.min(24, Number(form.elements.loader_hours.value) || 0));
      const lPay = lMode === "none" ? 0 : Math.max(0, Math.min(50000, Number(form.elements.loader_pay.value) || 0));
      return {
        crew_id: crew.id,
        day,
        route_name: form.elements.route_name.value,
        driver_status: drvSt,
        driver_hours: drvH,
        loader_mode: lMode,
        loader_name: lName,
        loader_hours: lH,
        loader_pay: lPay,
        receiver_type: form.elements.receiver_type.value,
        sub_note: form.elements.sub_note.value,
        note: form.elements.note.value
      };
    }

    function renderDay() {
      const d = dayData;
      const crews = d.crews || [], desks = d.desks || [], routes = d.routes || [], loaders = d.known_loaders || [];
      if (deskId && !desks.some((x) => x.id === deskId)) deskId = "";   // запомненная касса закрыта или стала чужой: на экране была бы одна, а выдача шла бы из другой
      if (!deskId && desks.length) {
        const kr = desks.find((x) => /кременч/i.test(x.name)) || desks[0];
        deskId = kr ? kr.id : "";
      }

      let activeCnt = 0, totalDue = 0, totalPaid = 0, unpaidCnt = 0, unpaidSum = 0;
      const printRows = [];
      crews.forEach((c) => {
        const e = c.entry;
        if (!e) return;
        if (e.driver_status === "work" && Number(e.driver_hours) > 0) activeCnt++;
        if (e.loader_mode !== "none" && Number(e.loader_pay) > 0) {
          totalDue += Number(e.loader_pay);
          if (e.paid_at) totalPaid += Number(e.loader_pay);
          else { unpaidCnt++; unpaidSum += Number(e.loader_pay); }
          printRows.push({
            driver: c.driver_name,
            hours: e.driver_status === "off" ? "Н" : fmtH(e.driver_hours) + " ч",
            route: e.route_name || "—",
            loader: e.loader_mode === "self" ? c.driver_name + " (сам)" : (e.loader_name || "—"),
            receiver: e.receiver_type === "driver" ? tr("Водитель", "Водій", "Driver") : tr("Грузчик", "Вантажник", "Loader"),
            pay: Number(e.loader_pay),
            paid: !!e.paid_at,
            sub: e.sub_note || ""
          });
        }
      });

      bodyEl.innerHTML = `
      <datalist id="crRoutesDL">${routes.map((r) => `<option value="${esc(r)}"></option>`).join("")}</datalist>
      <datalist id="crLoadersDL">${loaders.map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>
      <div class="cr-kpis">
        <div class="cr-kpi"><small>${esc(tr("Отмечено экипажей", "Відмічено екіпажів", "Active crews"))}</small><b>${activeCnt} / ${crews.length}</b></div>
        <div class="cr-kpi"><small>${esc(tr("Начислено грузчикам", "Нараховано вантажникам", "Loaders total"))}</small><b class="num">${esc(fmtMoney(totalDue))}</b></div>
        <div class="cr-kpi ok"><small>${esc(tr("Выдано из кассы", "Видано з каси", "Paid out"))}</small><b class="num">${esc(fmtMoney(totalPaid))}</b></div>
        <div class="cr-kpi${unpaidSum > 0 ? " warn" : ""}"><small>${esc(tr("Осталось выдать", "Залишилось видати", "Remaining"))}</small><b class="num">${esc(fmtMoney(unpaidSum))}</b></div>
      </div>
      <div class="cr-cashbar">
        <div class="cr-cashbar-l">
          ${d.can_pay && desks.length ? `<label class="cr-fld"><span>${esc(tr("Касса выдачи", "Каса видачі", "Cash desk"))}</span>
            <select class="select input" id="crDeskSel">${desks.map((dk) => `<option value="${esc(dk.id)}"${dk.id === deskId ? " selected" : ""}>${esc(dk.name)}</option>`).join("")}</select>
          </label>` : `<span class="cr-meta">${esc(tr("Отметьте маршрут, часы и грузчика — кассир выдаст по этой ведомости.", "Позначте маршрут, години та вантажника — касир видасть за цією відомістю.", "Record route, hours, and loader for cashier payout."))}</span>`}
        </div>
        <div class="cr-cashbar-r">
          ${d.can_pay && unpaidCnt > 0 ? `<button type="button" class="btn btn-primary" id="crPayAll">💵 ${esc(tr("Выдать всем оставшимся", "Видати всім решті", "Pay all remaining"))} (${unpaidCnt} · ${esc(fmtMoney(unpaidSum))})</button>` : ""}
          <button type="button" class="btn" id="crPrint">🖨 ${esc(tr("Печать ведомости", "Друк відомості", "Print sheet"))}</button>
        </div>
      </div>
      <div class="cr-list">
        ${crews.map((c) => {
          const e = c.entry;
          const canEditThis = d.can_edit || c.is_mine;
          const drvSt = e ? e.driver_status : "work";
          const drvH = e ? Number(e.driver_hours) : Number(c.default_hours || 8);
          const hasReg = !!(c.default_loader_name && c.default_loader_name.trim());
          const regIsSelf = hasReg && c.default_loader_name.trim().toLowerCase() === c.driver_name.trim().toLowerCase();
          const lMode = e ? e.loader_mode : (regIsSelf ? "self" : hasReg ? "regular" : "custom");
          const lName = e ? (e.loader_name || "") : (c.default_loader_name || "");
          const lH = e ? Number(e.loader_hours) : Number(c.default_hours || 8);
          const lPay = e ? Number(e.loader_pay) : Number(c.default_loader_rate || 600);
          const recv = e ? e.receiver_type : (lMode === "self" ? "driver" : "loader");
          const route = e ? (e.route_name || "") : (c.default_route_name || "");
          const paid = !!(e && e.paid_at);

          const badge = paid
            ? `<span class="cr-badge paid">✓ ${esc(tr("Выдано", "Видано", "Paid"))} ${esc(fmtMoney(e.loader_pay))}${e.paid_desk_name ? " · " + esc(e.paid_desk_name) : ""}</span>`
            : !e ? `<span class="cr-badge new">${esc(tr("Не отмечен за день", "Не відмічено за день", "Not filled"))}</span>`
            : e.loader_mode === "none" || Number(e.loader_pay) <= 0
              ? `<span class="cr-badge none">${esc(tr("Без грузчика (Н)", "Без вантажника (Н)", "No loader"))}</span>`
              : `<span class="cr-badge due">⏳ ${esc(tr("К выдаче", "До видачі", "Due"))} ${esc(fmtMoney(e.loader_pay))}</span>`;

          return `<form class="cr-card${paid ? " paid" : ""}${c.is_mine ? " mine" : ""}" data-cr-form="${c.id}" data-drv-st="${esc(drvSt)}" data-l-mode="${esc(lMode)}">
            <div class="cr-card-top">
              <div class="cr-drv">
                <b>${esc(c.driver_name)}</b>
                <span class="cr-role">${esc(c.driver_role)}${hasReg && !regIsSelf ? ` · ${esc(tr("пост. грузчик:", "пост. вантажник:", "regular:"))} ${esc(c.default_loader_name)}` : ""}</span>
              </div>
              ${badge}
            </div>
            <div class="cr-grid">
              <label class="cr-fld">
                <span>${esc(tr("Маршрут сегодня", "Маршрут сьогодні", "Today's route"))}</span>
                <input class="input" type="text" name="route_name" list="crRoutesDL" maxlength="140" value="${esc(route)}" placeholder="${esc(tr("Выберите или введите маршрут…", "Оберіть або введіть маршрут…", "Select or enter route…"))}"${canEditThis ? "" : " disabled"}>
              </label>
              <div class="cr-fld">
                <span>${esc(tr("Часы водителя", "Години водія", "Driver hours"))}</span>
                <div class="cr-chips">
                  <button type="button" class="cr-chip${drvSt === "work" && drvH === 8 ? " on" : ""}" data-drv-set="8"${canEditThis ? "" : " disabled"}>8 ${esc(tr("ч", "г", "h"))}</button>
                  <button type="button" class="cr-chip${drvSt === "work" && drvH === 10 ? " on" : ""}" data-drv-set="10"${canEditThis ? "" : " disabled"}>10 ${esc(tr("ч", "г", "h"))}</button>
                  <button type="button" class="cr-chip off${drvSt === "off" ? " on" : ""}" data-drv-set="off"${canEditThis ? "" : " disabled"}>Н</button>
                  <input class="input num cr-num-sm" type="number" step="0.5" min="0" max="24" name="driver_hours" value="${esc(drvSt === "off" ? 0 : drvH)}"${canEditThis ? "" : " disabled"}>
                </div>
              </div>
              <div class="cr-fld">
                <span>${esc(tr("Кто сегодня грузчик?", "Хто сьогодні вантажник?", "Today's loader"))}</span>
                <div class="cr-chips">
                  ${hasReg && !regIsSelf ? `<button type="button" class="cr-chip${lMode === "regular" ? " on" : ""}" data-lmode="regular"${canEditThis ? "" : " disabled"}>${esc(c.default_loader_name.split(" ")[0])}</button>` : ""}
                  <button type="button" class="cr-chip${lMode === "custom" ? " on" : ""}" data-lmode="custom"${canEditThis ? "" : " disabled"}>${esc(tr("Вписать ФИО", "Вписати ПІБ", "Other"))}</button>
                  <button type="button" class="cr-chip${lMode === "self" ? " on" : ""}" data-lmode="self"${canEditThis ? "" : " disabled"}>${esc(tr("Сам водитель", "Сам водій", "Driver self"))}</button>
                  <button type="button" class="cr-chip off${lMode === "none" ? " on" : ""}" data-lmode="none"${canEditThis ? "" : " disabled"}>${esc(tr("Нет (Н)", "Немає (Н)", "None"))}</button>
                </div>
                <input class="input" type="text" name="loader_name" list="crLoadersDL" maxlength="140" value="${esc(lName)}" placeholder="${esc(tr("Фамилия и имя грузчика…", "Прізвище та ім'я вантажника…", "Loader full name…"))}"${lMode === "none" || lMode === "self" ? " hidden" : ""}${canEditThis ? "" : " disabled"}>
              </div>
              <div class="cr-fld" data-pay-wrap${lMode === "none" ? " hidden" : ""}>
                <span>${esc(tr("Оплата и часы грузчика", "Оплата і години вантажника", "Loader pay & hours"))}</span>
                <div class="cr-pay-row">
                  <input class="input num cr-pay-inp" type="number" step="50" min="0" max="50000" name="loader_pay" value="${esc(lPay)}"${canEditThis && !paid ? "" : " disabled"}>
                  <span class="cr-role">₴ ·</span>
                  <input class="input num cr-num-sm" type="number" step="0.5" min="0" max="24" name="loader_hours" value="${esc(lH)}" title="${esc(tr("Часы грузчика", "Години вантажника", "Loader hours"))}"${canEditThis ? "" : " disabled"}>
                  <span class="cr-role">${esc(tr("ч", "г", "h"))}</span>
                </div>
                <select class="select input" name="receiver_type"${canEditThis ? "" : " disabled"}>
                  <option value="loader"${recv === "loader" ? " selected" : ""}>${esc(tr("Получает в кассе: грузчик", "Отримує в касі: вантажник", "Paid to: loader"))}</option>
                  <option value="driver"${recv === "driver" ? " selected" : ""}>${esc(tr("Получает в кассе: водитель за грузчика", "Отримує в касі: водій за вантажника", "Paid to: driver"))}</option>
                </select>
              </div>
              <label class="cr-fld">
                <span>${esc(tr("Подмена / доплата (если была)", "Підміна / доплата (якщо була)", "Substitution / extra"))}</span>
                <input class="input" type="text" name="sub_note" maxlength="200" value="${esc(e ? e.sub_note : "")}" placeholder="${esc(tr("Например: экспед + грузчик, фура…", "Наприклад: експед + вантажник, фура…", "Optional…"))}"${canEditThis ? "" : " disabled"}>
              </label>
              <label class="cr-fld">
                <span>${esc(tr("Заметка / расходы экипажа", "Примітка / витрати екіпажу", "Note / crew expenses"))}</span>
                <input class="input" type="text" name="note" maxlength="300" value="${esc(e ? e.note : "")}" placeholder="${esc(tr("По желанию…", "За бажанням…", "Optional…"))}"${canEditThis ? "" : " disabled"}>
              </label>
            </div>
            <div class="cr-foot">
              <div class="cr-meta">
                ${paid ? `✓ ${esc(tr("Выдал(а):", "Видав(ла):", "Paid by:"))} ${esc(e.paid_by_name || "—")}` : e && e.updated_by_name ? `${esc(tr("Заполнил(а):", "Заповнив(ла):", "Saved by:"))} ${esc(e.updated_by_name)}` : esc(tr("Ещё не сохранено", "Ще не збережено", "Not saved yet"))}
              </div>
              <div class="cr-foot-acts">
                ${canEditThis ? `<button type="submit" class="btn${paid ? "" : " btn-primary"}">✓ ${esc(tr("Сохранить", "Зберегти", "Save"))}</button>` : ""}
                ${d.can_pay && !paid && lMode !== "none" ? `<button type="button" class="btn btn-primary" data-cr-pay="${c.id}">💵 ${esc(tr("Выдать", "Видати", "Pay"))} ${esc(fmtMoney(lPay))}</button>` : ""}
                ${d.can_pay && paid ? `<button type="button" class="btn" data-cr-unpay="${e.id}">${esc(tr("Отменить выдачу", "Скасувати видачу", "Cancel payout"))}</button>` : ""}
              </div>
            </div>
          </form>`;
        }).join("")}
      </div>
      ${d.onec_loaders && Number(d.onec_loaders.count) > 0 ? `<div class="cr-1c-note">
        <span>📊 ${esc(tr("Сверка с 1С за ", "Звірка з 1С за ", "1C check for ") + fmtDay(day))}: <b>${d.onec_loaders.count}</b> ${esc(tr("строк «ЗП общая грузчик» на", "рядків «ЗП загальна вантажник» на", "rows totaling"))} <b>${esc(fmtMoney(d.onec_loaders.sum))}</b></span>
        <span class="cr-meta">${esc(tr("Здесь видно фамилии и маршруты вместо обезличенных 600 ₴", "Тут видно прізвища й маршрути замість знеособлених 600 ₴", "Named crew records replace anonymous 600 ₴ rows"))}</span>
      </div>` : ""}
      <div class="cr-print-only">
        <h2>${esc(tr("Ведомость выдачи грузчикам и экипажам за ", "Відомість видачі вантажникам та екіпажам за ", "Crew & loader payout sheet — ") + fmtDay(day))}</h2>
        <table class="cr-print-tbl">
          <thead><tr><th>№</th><th>${esc(tr("Экипаж (водитель)", "Екіпаж (водій)", "Driver"))}</th><th>${esc(tr("Часы", "Години", "Hrs"))}</th><th>${esc(tr("Маршрут", "Маршрут", "Route"))}</th><th>${esc(tr("Грузчик (ФИО)", "Вантажник (ПІБ)", "Loader"))}</th><th>${esc(tr("Кто получает", "Хто отримує", "Receiver"))}</th><th class="num">${esc(tr("Сумма, ₴", "Сума, ₴", "Amount"))}</th><th>${esc(tr("Подпись", "Підпис", "Signature"))}</th></tr></thead>
          <tbody>
            ${printRows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.driver)}</td><td>${esc(r.hours)}</td><td>${esc(r.route)}</td><td>${esc(r.loader)}${r.sub ? ` (${esc(r.sub)})` : ""}</td><td>${esc(r.receiver)}</td><td class="num">${esc(fmtMoney(r.pay))}</td><td>${r.paid ? esc(tr("Выдано", "Видано", "Paid")) : ""}</td></tr>`).join("") || `<tr><td colspan="8">${esc(tr("Нет начислений за этот день", "Немає нарахувань за цей день", "No entries"))}</td></tr>`}
          </tbody>
          <tfoot><tr><th colspan="6">${esc(tr("ИТОГО ПО ВЕДОМОСТИ", "РАЗОМ ЗА ВІДОМІСТЮ", "TOTAL"))}</th><th class="num">${esc(fmtMoney(totalDue))}</th><th></th></tr></tfoot>
        </table>
      </div>`;

      const deskSel = bodyEl.querySelector("#crDeskSel");
      if (deskSel) deskSel.onchange = () => setDesk(deskSel.value);

      const printBtn = bodyEl.querySelector("#crPrint");
      if (printBtn) printBtn.onclick = () => window.print();

      const payAllBtn = bodyEl.querySelector("#crPayAll");
      if (payAllBtn) payAllBtn.onclick = async () => {
        if (!deskId) { ctx.toast(tr("Выберите кассу", "Оберіть касу", "Select desk")); return; }
        if (!confirm(tr("Выдать из выбранной кассы всем невыданным грузчикам за ", "Видати з обраної каси всім невиданим вантажникам за ", "Pay all remaining loaders for ") + fmtDay(day) + " (" + fmtMoney(unpaidSum) + ")?")) return;
        payAllBtn.disabled = true;
        try {
          const r = await ctx.Api.rpc("crew_day_pay", { p: { day, desk_id: deskId } });
          ctx.toast(tr("Выдано по ведомости: ", "Видано за відомістю: ", "Paid: ") + (r.paid_count || 0) + " · " + fmtMoney(r.paid_sum || 0));
          load();
        } catch (e) { ctx.toast(errText(e)); payAllBtn.disabled = false; }
      };

      crews.forEach((crew) => {
        const form = bodyEl.querySelector(`[data-cr-form="${crew.id}"]`);
        if (!form) return;

        function syncVis() {
          const ds = form.dataset.drvSt, lm = form.dataset.lMode;
          form.querySelectorAll("[data-drv-set]").forEach((b) => {
            const v = b.dataset.drvSet;
            const cur = Number(form.elements.driver_hours.value);
            b.classList.toggle("on", (v === "off" && ds === "off") || (v !== "off" && ds === "work" && cur === Number(v)));
          });
          form.querySelectorAll("[data-lmode]").forEach((b) => b.classList.toggle("on", b.dataset.lmode === lm));
          form.elements.loader_name.hidden = lm === "none" || lm === "self";
          const pw = form.querySelector("[data-pay-wrap]");
          if (pw) pw.hidden = lm === "none";
          const pb = form.querySelector("[data-cr-pay]");
          if (pb) {
            pb.hidden = lm === "none";
            pb.textContent = "💵 " + tr("Выдать ", "Видати ", "Pay ") + fmtMoney(form.elements.loader_pay.value || 0);
          }
        }

        form.querySelectorAll("[data-drv-set]").forEach((b) => {
          b.onclick = () => {
            const v = b.dataset.drvSet;
            if (v === "off") { form.dataset.drvSt = "off"; form.elements.driver_hours.value = "0"; }
            else { form.dataset.drvSt = "work"; form.elements.driver_hours.value = v; }
            syncVis();
          };
        });
        form.elements.driver_hours.oninput = () => {
          form.dataset.drvSt = Number(form.elements.driver_hours.value) > 0 ? "work" : "off";
          syncVis();
        };

        form.querySelectorAll("[data-lmode]").forEach((b) => {
          b.onclick = () => {
            const lm = b.dataset.lmode;
            form.dataset.lMode = lm;
            if (lm === "regular") {
              form.elements.loader_name.value = crew.default_loader_name || "";
              if (!Number(form.elements.loader_pay.value)) form.elements.loader_pay.value = String(crew.default_loader_rate || 600);
              if (!Number(form.elements.loader_hours.value)) form.elements.loader_hours.value = String(crew.default_hours || 8);
              form.elements.receiver_type.value = "loader";
            } else if (lm === "custom") {
              if (form.elements.loader_name.value === crew.default_loader_name || form.elements.loader_name.value === crew.driver_name) form.elements.loader_name.value = "";
              if (!Number(form.elements.loader_pay.value)) form.elements.loader_pay.value = String(crew.default_loader_rate || 600);
              if (!Number(form.elements.loader_hours.value)) form.elements.loader_hours.value = String(crew.default_hours || 8);
              form.elements.loader_name.focus();
            } else if (lm === "self") {
              form.elements.loader_name.value = crew.driver_name;
              if (!Number(form.elements.loader_pay.value)) form.elements.loader_pay.value = String(crew.default_loader_rate || 600);
              if (!Number(form.elements.loader_hours.value)) form.elements.loader_hours.value = String(crew.default_hours || 8);
              form.elements.receiver_type.value = "driver";
            } else {
              form.elements.loader_pay.value = "0";
              form.elements.loader_hours.value = "0";
            }
            syncVis();
          };
        });
        form.elements.loader_pay.oninput = () => syncVis();

        form.onsubmit = async (ev) => {
          ev.preventDefault();
          const btn = form.querySelector("button[type=submit]");
          if (btn) btn.disabled = true;
          try {
            await ctx.Api.rpc("crew_day_save", { p: readCardForm(form, crew) });
            ctx.toast(tr("Экипаж сохранён", "Екіпаж збережено", "Crew saved"));
            load();
          } catch (e) { ctx.toast(errText(e)); if (btn) btn.disabled = false; }
        };

        const payBtn = form.querySelector("[data-cr-pay]");
        if (payBtn) payBtn.onclick = async () => {
          if (!deskId) { ctx.toast(tr("Выберите кассу сверху", "Оберіть касу зверху", "Select cash desk above")); return; }
          const payload = readCardForm(form, crew);
          if (payload.loader_mode === "none" || payload.loader_pay <= 0) return;
          if (!confirm(tr("Выдать ", "Видати ", "Pay ") + fmtMoney(payload.loader_pay) + " (" + (payload.loader_name || crew.driver_name) + ")?")) return;
          payBtn.disabled = true;
          try {
            const saved = await ctx.Api.rpc("crew_day_save", { p: payload });
            await ctx.Api.rpc("crew_day_pay", { p: { entry_id: saved.id, desk_id: deskId } });
            ctx.toast(tr("Выдано из кассы: ", "Видано з каси: ", "Paid from cash: ") + fmtMoney(payload.loader_pay));
            load();
          } catch (e) { ctx.toast(errText(e)); payBtn.disabled = false; }
        };

        const unpayBtn = form.querySelector("[data-cr-unpay]");
        if (unpayBtn) unpayBtn.onclick = async () => {
          if (!confirm(tr("Отменить выдачу? Запись расхода в Кассе тоже будет отменена.", "Скасувати видачу? Запис витрати в Касі також буде скасовано.", "Cancel payout and void cash entry?"))) return;
          unpayBtn.disabled = true;
          try {
            await ctx.Api.rpc("crew_day_unpay", { p: { entry_id: Number(unpayBtn.dataset.crUnpay) } });
            ctx.toast(tr("Выдача отменена", "Видачу скасовано", "Payout cancelled"));
            load();
          } catch (e) { ctx.toast(errText(e)); unpayBtn.disabled = false; }
        };
      });
    }

    function renderMonth() {
      const m = monData;
      const crews = m.crews || [], daysCnt = Number(m.days_in_month || 31), subs = m.subs || [], sum = m.loaders_summary || [];
      const [yy, mm] = mon.split("-").map(Number);
      const wdNames = ctx.lang === "uk" ? WD_UK : WD_RU;
      const cols = Array.from({ length: daysCnt }, (_, i) => {
        const dn = i + 1;
        const dow = new Date(Date.UTC(yy, mm - 1, dn)).getUTCDay();
        const iso = `${mon}-${String(dn).padStart(2, "0")}`;
        return { dn, dow, isSun: dow === 0, iso };
      });

      const bodyRows = crews.map((c) => {
        const dm = c.days || {};
        const drvCells = cols.map((col) => {
          const x = dm[String(col.dn)];
          let lbl = "", cls = "";
          if (x) {
            if (x.drv_st === "off") { lbl = "Н"; cls = "off"; }
            else { lbl = fmtH(x.drv_h); if (Number(x.drv_h) > 8) cls = "over"; }
          }
          const tip = x ? `${fmtDay(col.iso)}${x.route ? " · " + x.route : ""}${x.sub_note ? " · " + x.sub_note : ""}` : fmtDay(col.iso);
          return `<td class="${col.isSun ? "sun" : ""}"><button type="button" class="cr-cell-btn ${cls}" data-go-day="${col.iso}" title="${esc(tip)}">${esc(lbl)}</button></td>`;
        }).join("");

        const ldrCells = cols.map((col) => {
          const x = dm[String(col.dn)];
          let lbl = "", cls = "";
          if (x) {
            if (x.ldr_mode === "none") { lbl = "Н"; cls = "off"; }
            else {
              lbl = fmtH(x.ldr_h);
              if (x.paid) cls += " paid";
              if (x.ldr_mode === "custom") cls += " custom";
              if (Number(x.ldr_h) > 8) cls += " over";
            }
          }
          const tip = x ? `${fmtDay(col.iso)} · ${x.ldr_name || tr("без грузчика", "без вантажника", "no loader")} · ${fmtMoney(x.ldr_pay)}${x.paid ? " ✓" : ""}${x.route ? " · " + x.route : ""}` : fmtDay(col.iso);
          return `<td class="${col.isSun ? "sun" : ""}"><button type="button" class="cr-cell-btn ${cls}" data-go-day="${col.iso}" title="${esc(tip)}">${esc(lbl)}</button></td>`;
        }).join("");

        return `<tr>
          <td class="cr-col-name">${esc(c.driver_name)}</td>
          <td class="cr-col-role">${esc(c.driver_role)}</td>
          ${drvCells}
          <td class="num"><b>${esc(fmtH(c.driver_total_hours))}</b></td>
          <td class="num">${c.driver_total_days || 0}</td>
        </tr>
        <tr class="ldr-row">
          <td class="cr-col-name">${esc(c.default_loader_name || tr("(вписывается по дням)", "(вписується по днях)", "(per day)"))}</td>
          <td class="cr-col-role">${esc(c.default_loader_role)}</td>
          ${ldrCells}
          <td class="num"><b>${esc(fmtH(c.loader_total_hours))}</b></td>
          <td class="num">${esc(fmtMoney(c.loader_total_pay))}</td>
        </tr>`;
      }).join("");

      bodyEl.innerHTML = `
      <div class="cr-sheet-wrap">
        <table class="cr-sheet">
          <thead>
            <tr>
              <th class="cr-col-name" rowspan="2">${esc(tr("Ф.И.О.", "П.І.Б.", "Name"))}</th>
              <th class="cr-col-role" rowspan="2">${esc(tr("Должность", "Посада", "Role"))}</th>
              ${cols.map((c) => `<th class="${c.isSun ? "sun" : ""}">${esc(wdNames[c.dow])}</th>`).join("")}
              <th rowspan="2">${esc(tr("Часов", "Годин", "Hrs"))}</th>
              <th rowspan="2">${esc(tr("Дн / ₴", "Дн / ₴", "Days / ₴"))}</th>
            </tr>
            <tr>${cols.map((c) => `<th class="${c.isSun ? "sun" : ""}">${c.dn}</th>`).join("")}</tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
      </div>
      <div class="cr-meta">${esc(tr("Нажмите на любую клетку в табеле, чтобы открыть этот день и отметить экипаж или выдать 600 ₴. Зелёная цифра = выдано кассиром, подчёркнутая = другой/разовый грузчик.", "Натисніть на будь-яку клітинку в табелі, щоб відкрити цей день. Зелена цифра = видано касиром.", "Click any cell to open that day."))}</div>
      ${subs.length ? `<div class="cr-box"><h3>📝 ${esc(tr("Подмены и доплаты за месяц", "Підміни й доплати за місяць", "Substitutions & extras"))}</h3>
        ${subs.map((s) => `<div class="cr-sub-row"><span><b>${esc(fmtDay(s.day))}</b> · ${esc(s.driver_name)}${s.route_name ? ` (${esc(s.route_name)})` : ""}</span><span>${esc(s.sub_note)}</span></div>`).join("")}
      </div>` : ""}
      <div class="cr-box">
        <h3>💵 ${esc(tr("Итого по грузчикам за месяц (включая разовых)", "Разом по вантажниках за місяць (включаючи разових)", "Loaders monthly summary"))}</h3>
        ${sum.length ? sum.map((x) => `<div class="cr-sub-row">
          <span><b>${esc(x.name)}</b> · ${x.days} ${esc(tr("дн.", "дн.", "d"))} · ${esc(fmtH(x.hours))} ${esc(tr("ч", "год", "h"))}</span>
          <span class="num"><b>${esc(fmtMoney(x.total_pay))}</b>${Number(x.paid_sum) < Number(x.total_pay) ? ` <span class="cr-role">(${esc(tr("выдано", "видано", "paid"))} ${esc(fmtMoney(x.paid_sum))})</span>` : " ✓"}</span>
        </div>`).join("") : `<div class="cr-meta">${esc(tr("За этот месяц пока нет отмеченных выходов грузчиков.", "За цей місяць поки немає відмічених виходів вантажників.", "No loader entries this month yet."))}</div>`}
      </div>`;

      bodyEl.querySelectorAll("[data-go-day]").forEach((b) => {
        b.onclick = () => { day = b.dataset.goDay; tab = "day"; load(); };
      });
    }

    function renderRoster() {
      const d = dayData;
      const crews = d.crews || [], users = d.users || [], routes = d.routes || [];
      const cur = editCrewId ? crews.find((x) => x.id === editCrewId) : null;

      bodyEl.innerHTML = `
      <datalist id="crRoutesDL2">${routes.map((r) => `<option value="${esc(r)}"></option>`).join("")}</datalist>
      ${d.can_edit ? `<div class="cr-box">
        <h3>${cur ? "✏️ " + esc(tr("Редактировать экипаж: ", "Редагувати екіпаж: ", "Edit crew: ") + cur.driver_name) : "+ " + esc(tr("Добавить новый экипаж", "Додати новий екіпаж", "Add new crew"))}</h3>
        <form class="cr-roster-form" id="crRosterForm">
          <label class="cr-fld">${esc(tr("Водитель (ФИО) *", "Водій (ПІБ) *", "Driver name *"))}
            <input class="input" type="text" name="driver_name" required maxlength="140" value="${esc(cur ? cur.driver_name : "")}" placeholder="${esc(tr("Например: Иванов Иван", "Наприклад: Іванов Іван", "Driver full name"))}">
          </label>
          <label class="cr-fld">${esc(tr("Должность водителя", "Посада водія", "Driver role"))}
            <input class="input" type="text" name="driver_role" maxlength="80" value="${esc(cur ? cur.driver_role : tr("Экспедитор-водитель", "Експедитор-водій", "Driver-forwarder"))}">
          </label>
          <label class="cr-fld">${esc(tr("Постоянный грузчик (или пусто)", "Постійний вантажник (або порожньо)", "Regular loader (optional)"))}
            <input class="input" type="text" name="default_loader_name" maxlength="140" value="${esc(cur ? cur.default_loader_name : "")}" placeholder="${esc(tr("Пусто — если меняется", "Порожньо — якщо змінюється", "Leave empty if varies"))}">
          </label>
          <label class="cr-fld">${esc(tr("Должность грузчика", "Посада вантажника", "Loader role"))}
            <input class="input" type="text" name="default_loader_role" maxlength="80" value="${esc(cur ? cur.default_loader_role : tr("Грузчик", "Вантажник", "Loader"))}">
          </label>
          <label class="cr-fld">${esc(tr("Привычный маршрут", "Звичний маршрут", "Default route"))}
            <input class="input" type="text" name="default_route_name" list="crRoutesDL2" maxlength="140" value="${esc(cur ? cur.default_route_name : "")}">
          </label>
          <label class="cr-fld">${esc(tr("Оплата грузчика, ₴", "Оплата вантажника, ₴", "Loader rate, ₴"))}
            <input class="input num" type="number" step="50" min="0" max="50000" name="default_loader_rate" value="${esc(cur ? cur.default_loader_rate : 600)}">
          </label>
          <label class="cr-fld">${esc(tr("Часов в день", "Годин на день", "Default hours"))}
            <input class="input num" type="number" step="0.5" min="1" max="24" name="default_hours" value="${esc(cur ? cur.default_hours : 8)}">
          </label>
          ${users.length ? `<label class="cr-fld">${esc(tr("Логин водителя на сайте", "Логін водія на сайті", "Driver site account"))}
            <select class="select input" name="driver_user_id">
              <option value="">— ${esc(tr("не привязан", "не прив'язано", "not linked"))} —</option>
              ${users.map((u) => `<option value="${esc(u.id)}"${cur && cur.driver_user_id === u.id ? " selected" : ""}>${esc(u.name)}</option>`).join("")}
            </select>
          </label>` : ""}
          <div class="cr-foot-acts">
            <button type="submit" class="btn btn-primary">${esc(cur ? tr("Сохранить изменения", "Зберегти зміни", "Save changes") : tr("Добавить экипаж", "Додати екіпаж", "Add crew"))}</button>
            ${cur ? `<button type="button" class="btn" id="crEditCancel">${esc(tr("Отмена", "Скасувати", "Cancel"))}</button>` : ""}
          </div>
        </form>
      </div>` : ""}
      <div class="cr-box">
        <h3>🚛 ${esc(tr("Текущие экипажи", "Поточні екіпажі", "Active crews"))} (${crews.length})</h3>
        ${crews.map((c) => `<div class="cr-sub-row">
          <span><b>${esc(c.driver_name)}</b> <span class="cr-role">(${esc(c.driver_role)})</span> → ${c.default_loader_name ? `<b>${esc(c.default_loader_name)}</b> <span class="cr-role">(${esc(c.default_loader_role)})</span>` : `<span class="cr-role">${esc(tr("грузчик вписывается по дням", "вантажник вписується по днях", "loader per day"))}</span>`} · ${esc(fmtH(c.default_hours))} ${esc(tr("ч", "г", "h"))} · ${esc(fmtMoney(c.default_loader_rate))}</span>
          ${d.can_edit ? `<span class="cr-foot-acts">
            <button type="button" class="btn btn-sm" data-cr-edit="${c.id}">✏️ ${esc(tr("Изменить", "Змінити", "Edit"))}</button>
            <button type="button" class="btn btn-sm" data-cr-arch="${c.id}">${esc(tr("Убрать", "Прибрати", "Archive"))}</button>
          </span>` : ""}
        </div>`).join("")}
      </div>`;

      const rf = bodyEl.querySelector("#crRosterForm");
      if (rf) rf.onsubmit = async (ev) => {
        ev.preventDefault();
        const b = rf.querySelector("button[type=submit]"); b.disabled = true;
        try {
          await ctx.Api.rpc("crew_save", {
            p: {
              id: cur ? cur.id : null,
              sort_order: cur ? cur.sort_order : (crews.length + 1) * 10,
              driver_name: rf.elements.driver_name.value,
              driver_role: rf.elements.driver_role.value,
              default_loader_name: rf.elements.default_loader_name.value,
              default_loader_role: rf.elements.default_loader_role.value,
              default_route_name: rf.elements.default_route_name.value,
              default_loader_rate: Number(rf.elements.default_loader_rate.value) || 600,
              default_hours: Number(rf.elements.default_hours.value) || 8,
              driver_user_id: rf.elements.driver_user_id ? rf.elements.driver_user_id.value : (cur ? cur.driver_user_id : null),
              active: true
            }
          });
          editCrewId = null;
          ctx.toast(tr("Экипаж сохранён", "Екіпаж збережено", "Crew saved"));
          load();
        } catch (e) { ctx.toast(errText(e)); b.disabled = false; }
      };
      const cb = bodyEl.querySelector("#crEditCancel");
      if (cb) cb.onclick = () => { editCrewId = null; renderRoster(); };
      bodyEl.querySelectorAll("[data-cr-edit]").forEach((b) => {
        b.onclick = () => { editCrewId = Number(b.dataset.crEdit); renderRoster(); };
      });
      bodyEl.querySelectorAll("[data-cr-arch]").forEach((b) => {
        b.onclick = async () => {
          const c = crews.find((x) => x.id === Number(b.dataset.crArch));
          if (!c || !confirm(tr("Убрать экипаж ", "Прибрати екіпаж ", "Archive crew ") + c.driver_name + "?")) return;
          try {
            await ctx.Api.rpc("crew_save", { p: { ...c, active: false } });
            ctx.toast(tr("Экипаж убран в архив", "Екіпаж прибрано в архів", "Crew archived"));
            load();
          } catch (e) { ctx.toast(errText(e)); }
        };
      });
    }

    async function load() {
      renderChrome();
      bodyEl.innerHTML = `<div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
      try {
        if (tab === "month") {
          monData = await ctx.Api.rpc("crews_month_get", { p: { month: mon + "-01" } });
          if (!bodyEl.isConnected) return;
          renderMonth();
        } else {
          dayData = await ctx.Api.rpc("crews_day_get", { p: { day } });
          if (!bodyEl.isConnected) return;
          if (tab === "roster") renderRoster();
          else renderDay();
        }
      } catch (e) {
        if (!bodyEl.isConnected) return;
        bodyEl.innerHTML = `<div class="card wd-empty">${esc(errText(e))}</div>`;
      }
    }

    main.adFresh = { run: () => load(), dirty: () => false };
    return load();
  };
})();
