/* Управление модулями компании (только владелец): единая основа под будущую продажу по тарифам */
window.adonaiModules = async function (main, { Api, esc, lang, toast, onModulesChanged }) {
  const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const CATALOG = [
    { code: "finance", num: 1, name: t("Финансы", "Фінанси", "Finance"),
      desc: t("Банк, Касса, Заявки на расходы, Акты сверок", "Банк, Каса, Заявки на витрати, Акти звірок", "Bank, Cash, Expense requests, Reconciliations"),
      roles: [t("Кассир", "Касир", "Cashier"), t("Бухгалтер", "Бухгалтер", "Accountant")] },
    { code: "hr", num: 2, name: t("Кадры и Зарплата", "Кадри і Зарплата", "HR & Payroll"),
      desc: t("Зарплата, Табель, Сотрудники, Ведомости Привата", "Зарплата, Табель, Співробітники, Відомості Привату", "Payroll, Timesheet, Employees"),
      roles: [t("Кадровик / зарплата", "Кадровик / зарплата", "HR / Payroll")] },
    { code: "wholesale", num: 3, name: t("Оптовая торговля", "Оптова торгівля", "Wholesale"),
      desc: t("Заказы и реализации, Прайсы и остатки, Мотивация отдела продаж", "Замовлення і реалізації, Прайси й залишки, Мотивація продажів", "Orders, Prices & stock, Sales motivation"),
      roles: [t("Менеджер по продажам", "Менеджер з продажів", "Sales manager"), t("Торговый агент", "Торговий агент", "Sales agent")] },
    { code: "retail", num: 4, name: t("Розничная сеть", "Роздрібна мережа", "Retail"),
      desc: t("Сдача выручки, Торговые точки (НТТ), Кассы и терминалы", "Здача виручки, Торгові точки (НТТ), Каси і термінали", "Daily cash handover, Retail stores"),
      roles: [t("Продавец", "Продавець", "Cashier / Store"), t("Управляющий розницей", "Керуючий роздрібом", "Retail manager")] },
    { code: "warehouse", num: 5, name: t("Склад", "Склад", "Warehouse"),
      desc: t("Поступление товаров и услуг, Перемещения, Остатки и цены", "Надходження товарів і послуг, Переміщення, Залишки й ціни", "Receipts, Transfers, Stock balances"),
      roles: [t("Кладовщик", "Комірник", "Storekeeper")] },
    { code: "fleet", num: 6, name: t("Автопарк и логистика", "Автопарк і логістика", "Fleet & Logistics"),
      desc: t("Автопарк, Путевые листы, Маршруты и расходы водителей", "Автопарк, Дорожні листи, Маршрути й витрати водіїв", "Vehicles, Trip sheets, Driver routes"),
      roles: [t("Водитель", "Водій", "Driver"), t("Логист / диспетчер", "Логіст / диспетчер", "Dispatcher")] },
    { code: "production", num: 7, name: t("Производство", "Виробництво", "Production"),
      desc: t("Замер жирности, Молочное сырьё, Сверка с один-эс, Выпуск", "Замір жирності, Молочна сировина, Звірка з 1С, Випуск", "Fat lab, Raw milk, Production"),
      roles: [t("Лаборант", "Лаборант", "Lab tech"), t("Приёмка молока", "Приймання молока", "Milk intake"), t("Начальник производства", "Начальник виробництва", "Production lead")] },
    { code: "accounting", num: 8, name: t("Бухгалтерия и отчёты", "Бухгалтерія та звіти", "Accounting & Reports"),
      desc: t("Бухгалтерия, Аудит бухгалтерии и ДПС, Проводки, ОСВ, Отчёты", "Бухгалтерія, Аудит бухгалтерії та ДПС, Проводки, ОСВ, Звіти", "Ledger, Accounting audit & DPS, Reports"),
      roles: [t("Главный бухгалтер", "Головний бухгалтер", "Chief accountant"), t("Директор", "Директор", "Director")] }
  ];

  main.innerHTML = `<div class="page-head">
      <div>
        <h1 class="page-title">${t("Модули компании", "Модулі компанії", "Company modules")}</h1>
        <p class="page-sub">${t("Включайте и выключайте отдельные блоки: выключенный модуль сразу скрывается из левого меню и настройки прав.", "Вмикайте і вимикайте окремі блоки: вимкнений модуль одразу ховається з лівого меню та налаштування прав.", "Enable or disable independent business modules across navigation and permissions.")}</p>
      </div>
    </div>
    <div class="mod-body"><div class="skel"></div></div>`;

  const body = main.querySelector(".mod-body");
  let data;
  try {
    data = await Api.rpc("company_modules_get");
  } catch (e) {
    body.innerHTML = `<div class="empty">${t("Не удалось загрузить список модулей.", "Не вдалося завантажити список модулів.", "Failed to load modules.")}</div>`;
    return;
  }
  if (!body.isConnected) return;

  const stateMap = new Map((data.items || []).map((x) => [x.code, !!x.enabled]));
  const isOwner = !!data.is_owner;

  function draw() {
    const enabledCount = CATALOG.filter((m) => stateMap.get(m.code) !== false).length;
    body.innerHTML = `
      <div class="mod-core">
        <div>
          <div class="mod-core-t">${t("Ядро системы — всегда включено", "Ядро системи — завжди увімкнене", "Core platform — always enabled")}</div>
          <div class="mod-core-s">${t("Главная · Мой кабинет · Задания · Чат · Рабочие контакты · Справочники · Пользователи · Журнал регистрации · Безопасность", "Головна · Мій кабінет · Завдання · Чат · Робочі контакти · Довідники · Користувачі · Журнал реєстрації · Безпека", "Home · My cabinet · Tasks · Chat · Contacts · References · Users · Audit · Security")}</div>
        </div>
        <span class="mod-pill">${t("Подключено: {n} из 8", "Підключено: {n} з 8", "Active: {n} of 8").replace("{n}", String(enabledCount))}</span>
      </div>
      <div class="mod-grid">
        ${CATALOG.map((m) => {
          const on = stateMap.get(m.code) !== false;
          return `<div class="mod-card${on ? "" : " off"}" data-mod-card="${m.code}">
            <div class="mod-card-h">
              <div class="mod-card-title"><span class="mod-card-num">${m.num}</span><span>${esc(m.name)}</span></div>
              <label class="mod-sw">
                <input type="checkbox" data-mod-toggle="${m.code}"${on ? " checked" : ""}${isOwner ? "" : " disabled"}>
                <span class="mod-sw-track"></span>
                <span class="mod-sw-lbl${on ? " on" : ""}">${on ? t("Включён", "Увімкнено", "Enabled") : t("Выключен", "Вимкнено", "Disabled")}</span>
              </label>
            </div>
            <div class="mod-card-desc">${esc(m.desc)}</div>
            <div class="mod-card-roles">${m.roles.map((r) => `<span class="mod-chip">${esc(r)}</span>`).join("")}</div>
          </div>`;
        }).join("")}
      </div>`;
  }

  body.onchange = async (e) => {
    const inp = e.target.closest("[data-mod-toggle]");
    if (!inp || !isOwner) return;
    const code = inp.dataset.modToggle;
    const enabled = inp.checked;
    inp.disabled = true;
    try {
      const res = await Api.rpc("company_modules_set", { p: { code, enabled } });
      (res.items || []).forEach((x) => stateMap.set(x.code, !!x.enabled));
      draw();
      if (typeof onModulesChanged === "function" && Array.isArray(res.modules)) {
        onModulesChanged(res.modules);
      }
      const m = CATALOG.find((x) => x.code === code);
      toast((m ? m.name + ": " : "") + (enabled ? t("модуль включён", "модуль увімкнено", "enabled") : t("модуль скрыт", "модуль приховано", "disabled")));
    } catch (err) {
      stateMap.set(code, !enabled);
      draw();
      toast(t("Не получилось сохранить настройку модуля", "Не вдалося зберегти налаштування модуля", "Could not save module setting"), true);
    }
  };

  draw();
};
