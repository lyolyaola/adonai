/* Donai — справочник «где что находится» (DONAI-001, фаза 1, 24.12.2026). Простой вопрос о разделе получает ответ отсюда, без ИИ-модели.
   Здесь только устройство сайта: ни данных фирмы, ни имён, ни сумм. Названия разделов берутся из самого меню, здесь — вкладки, слова-синонимы и шаги.
   Правило: пункта нет в меню, он закрыт или не готов — не угадываем, а честно говорим. Каждый выпуск: tests/donai/check.mjs открывает каждую ссылку
   в браузере и сверяет меню и вкладки со справочником; затем node supabase/tests/donai/build.mjs обновляет список для ИИ (functions/ai/nav.ts). */
(() => {
  const V = "2026-12-28.1";
  // [id, раздел меню, права на вкладку, {tab, hash, d: понимает даты}, [ru, uk, en] вкладки, [ru, uk, en] что делать, слова]
  // слова: начало слова; фраза через пробел — нужны все слова; варианты через «|»
  const I = [
    ["home", "home", "", {}, null, ["Графики и главное на сегодня.", "Графіки й головне на сьогодні.", "Charts and today's summary."], "главн страниц|главн|график|головн сторінк|графік|home page|chart|dashboard"],
    ["cabinet", "cabinet", "", {}, null, ["Ваша зарплата, табель, документы и вопросы.", "Ваша зарплата, табель, документи й питання.", "Your pay, timesheet, documents and questions."], "мой кабинет|личн кабинет|кабинет|мо документ|мо зарплат|мій кабінет|кабінет|мої документ|моя зарплат|my cabinet|cabinet"],
    ["tasks", "tasks", "", {}, null, ["Ваши задания и те, что дали вы.", "Ваші завдання й ті, що дали ви.", "Tasks given to you and by you."], "задани|задач|поручени|завданн|доручен|task"],
    ["chat", "chat", "", {}, null, ["Переписка сотрудников.", "Листування співробітників.", "Staff messages."], "чат|переписк|сообщени|листуванн|повідомлен|chat|message"],
    ["mail", "mail", "", {}, null, ["Письма из почты фирмы: заказы, возвраты, документы. Реклама отдельно.", "Листи з пошти фірми: замовлення, повернення, документи. Реклама окремо.", "Company mail: orders, returns, documents. Ads kept apart."], "почт фирм|почта фирм|письм|пошт фірм|пошта фірм|лист фірм|mail|letter"],
    ["contacts", "contacts", "", {}, null, ["Рабочие телефоны и почта: кто за что отвечает.", "Робочі телефони й пошта: хто за що відповідає.", "Work phones and email: who is responsible for what."], "рабоч контакт|контакт|телефон сотрудник|телефон|номер телефон|робоч контакт|телефон співробітник|contact|phone"],
    ["bank", "bank", "bank.journal", {}, null, ["Все счета и остатки. Нажмите на счёт, чтобы открыть его выписку.", "Усі рахунки й залишки. Натисніть на рахунок, щоб відкрити виписку.", "All accounts and balances. Tap an account for its statement."], "банк|счет|счёт|остатк счет|выписк счет|рахунк|залишк рахунк|виписк|bank|account|statement"],
    ["bank.all", "bank", "bank.journal", { hash: "bank/all", d: 1 }, ["Журнал банковских документов", "Журнал банківських документів", "Bank documents"], ["Все платежи всех счетов по времени. Сверху отборы: дата, счёт, контрагент, сумма.", "Усі платежі всіх рахунків за часом. Угорі відбори: дата, рахунок, контрагент, сума.", "Every payment of every account. Filters are on top."], "журнал банк|банковск документ|банковск операц|платеж|платёж|платежк|платёжк|поступлен денег|оплат покупател|проверк банк|банківськ документ|платіж|перевірк банк|bank journal|payment|transaction"],
    ["bank.card", "bank", "owner.only", { hash: "bank/card" }, ["Личная карта", "Особиста картка", "Personal card"], ["Расходы ФОП с личной карты. Видит только владелец.", "Витрати ФОП з особистої картки. Бачить лише власник.", "Business costs paid from a personal card. Owner only."], "личн карт|личн карточк|особист картк|personal card"],
    ["reconcile", "reconcile", "bank.recon", {}, null, ["Загрузите акт поставщика или откройте прежний: сайт сам сверит его с базой.", "Завантажте акт постачальника або відкрийте попередній: сайт сам звірить його з базою.", "Upload a supplier's act or open an earlier one."], "акт сверк|сверк|акт звір|звірк|reconcil"],
    ["cash", "cash", "cash.journal", { d: 1 }, ["Журнал", "Журнал", "Journal"], ["Приход и расход наличных. Новый ордер — кнопки «Приход» и «Расход».", "Прихід і витрата готівки. Новий ордер — кнопки «Прихід» і «Витрата».", "Cash in and out. New order: the In and Out buttons."], "касс|кассов документ|кассов журнал|кассов ордер|пко|рко|приходн ордер|расходн ордер|наличн|кас|касов|готівк|прибутков ордер|видатков ордер|cash|cash order"],
    ["cashbook", "cash", "cash.book", { hash: "cashbook" }, ["Кассовая книга", "Касова книга", "Cash book"], ["Остаток на начало и конец каждого дня и подсчёт денег.", "Залишок на початок і кінець кожного дня та підрахунок грошей.", "Opening and closing balance of each day."], "кассов книг|остатк касс|подсчет денег|касов книг|залишк кас|cash book"],
    ["spend", "spend", "", {}, ["Заявки", "Заявки", "Requests"], ["Нажмите «Новая заявка», приложите счёт. Одобряет владелец.", "Натисніть «Нова заявка», додайте рахунок. Погоджує власник.", "Press New request and attach the invoice."], "заявк|заявок|заявк расход|заявк оплат|оплат счет поставщик|согласован|погодженн|request|expense request|approval"],
    ["spend.calendar", "spend", "spend.all!", { hash: "spend/calendar" }, ["Календарь", "Календар", "Calendar"], ["Кому и когда платить, хватит ли денег на каждый день.", "Кому й коли платити, чи вистачить грошей на кожен день.", "Whom to pay and when, and whether the money is enough."], "календар|календар платеж|платежн календар|график платеж|календар оплат|календар платеж|платіжн календар|payment calendar|calendar"],
    ["spend.docs", "spend", "doc.spend", { hash: "spend/docs" }, ["Из один-эс", "З один-ес", "From 1C"], ["Заявки на расход и авансовые отчёты из один-эс, только просмотр.", "Заявки на витрати й авансові звіти з один-ес, лише перегляд.", "Requests and advance reports from 1C, view only."], "заявк один эс|заявк 1с|заявк один ес|requests 1c"],
    ["payroll", "payroll", "salary.sheet", {}, ["Табель", "Табель", "Timesheet"], ["Часы по дням. Месяц переключается стрелками.", "Години за днями. Місяць перемикається стрілками.", "Hours by day. Arrows switch the month."], "табел|зарплат|рабоч час|зарплатн|робоч час|timesheet|payroll|salar"],
    ["paysheet", "payroll", "salary.sheet", { hash: "paysheet" }, ["Ведомость", "Відомість", "Pay sheet"], ["Начислено, удержано и к выплате за месяц.", "Нараховано, утримано й до виплати за місяць.", "Accrued, withheld and payable for the month."], "ведомост|зарплатн ведомост|начислен зарплат|відомост|нарахован зарплат|pay sheet"],
    ["privpay", "payroll", "salary.bank", { hash: "privpay" }, ["Ведомости Привата", "Відомості Привату", "Privat payrolls"], ["Выплаты зарплаты из Приватбанка, только просмотр.", "Виплати зарплати з Приватбанку, лише перегляд.", "Salary payouts from PrivatBank, view only."], "ведомост приват|зарплат приват|выплат зарплат|відомост приват|виплат зарплат|privat payroll"],
    ["handover", "handover", "", { d: 1 }, null, ["Точка сдаёт выручку, касса принимает.", "Точка здає виторг, каса приймає.", "Shops hand in takings, the desk accepts."], "сдач выручк|сдат выручк|выручк|инкассац|здач виторг|здат виторг|виторг|інкасац|takings|revenue handover"],
    ["sales", "sales", "sales.orders", { tab: "order", d: 1 }, ["Заказы", "Замовлення", "Orders"], ["Заказы покупателей с сайта и из один-эс. Новый — кнопка «+ Новый заказ».", "Замовлення покупців із сайту та з один-ес. Нове — кнопка «+ Нове замовлення».", "Customer orders from the site and 1C, and a new order."], "заказ|заказ покупател|нов заказ|замовлен|order"],
    ["sales.sale", "sales", "doc.sale", { tab: "sale", d: 1 }, ["Реализация", "Реалізація", "Sales"], ["Расходные накладные покупателям из один-эс: что отгружено и что не оплачено.", "Видаткові накладні покупцям з один-ес: що відвантажено й що не оплачено.", "Sales invoices from 1C: shipped and unpaid."], "реализац|реализац товар|расходн накладн|продаж|накладн покупател|накладн клиент|отгрузк|реалізац|видатков накладн|накладн покупц|відвантажен|sales invoice|sale"],
    ["sales.ret", "sales", "doc.ret", { tab: "ret", d: 1 }, ["Возврат от покупателя", "Повернення від покупця", "Return from customer"], ["Возвраты товара от покупателей из один-эс.", "Повернення товару від покупців з один-ес.", "Customer returns from 1C."], "возврат|возврат покупател|возврат товар|поверненн|поверненн покупц|customer return|return"],
    ["sales.invoice", "sales", "doc.sale", { tab: "invoice", d: 1 }, ["Счета", "Рахунки", "Invoices"], ["Счета на оплату покупателям из один-эс.", "Рахунки на оплату покупцям з один-ес.", "Payment invoices to customers from 1C."], "счет покупател|счет оплат покупател|выставлен счет|рахунк покупц|customer invoice"],
    ["sales.agents", "sales", "sales.orders", { hash: "sales/agents" }, ["Торговые и маршруты", "Торгові й маршрути", "Agents and routes"], ["Кто из торговых какие точки обслуживает.", "Хто з торгових які точки обслуговує.", "Which agent serves which points."], "торгов маршрут|торгов представител|торгов|торгов агент|sales agent"],
    ["receipts.main", "receipts", "doc.receipt", { tab: "main", d: 1 }, ["Поступление", "Надходження", "Receipts"], ["Накладные поставщиков из один-эс. Нажмите на строку, чтобы открыть документ и оплаты.", "Накладні постачальників з один-ес. Натисніть на рядок, щоб відкрити документ і оплати.", "Supplier receipts from 1C. Tap a row for the document."], "накладн|приходн накладн|накладн поставщик|поступлен товар|поступлен|приход товар|закупк|закупок|накладн постачальник|надходжен товар|надходжен|закупівл|goods receipt|supplier invoice|purchase"],
    ["receipts.ntt", "receipts", "doc.receipt_ntt", { tab: "ntt", d: 1 }, ["Поступление в НТТ", "Надходження в НТТ", "Receipt to shops"], ["Поступления на торговые точки из один-эс.", "Надходження на торгові точки з один-ес.", "Receipts at shops from 1C."], "нтт|поступлен нтт|поступлен точк|надходжен нтт"],
    ["receipts.proc", "receipts", "doc.receipt_proc", { tab: "proc", d: 1 }, ["Из переработки", "З переробки", "From processing"], ["Документы переработки из один-эс.", "Документи переробки з один-ес.", "Processing receipts from 1C."], "переработк|поступлен переработк|переробк|надходжен переробк|processing"],
    ["receipts.retsup", "receipts", "doc.retsup", { tab: "retsup", d: 1 }, ["Возврат поставщику", "Повернення постачальнику", "Return to supplier"], ["Возвраты товара поставщикам из один-эс.", "Повернення товару постачальникам з один-ес.", "Returns to suppliers from 1C."], "возврат поставщик|поверненн постачальник|supplier return|return supplier"],
    ["receipts.retntt", "receipts", "doc.retntt", { tab: "retntt", d: 1 }, ["Возврат поставщику из НТТ", "Повернення постачальнику з НТТ", "Return to supplier from shops"], ["Возвраты поставщикам с торговых точек из один-эс.", "Повернення постачальникам з торгових точок з один-ес.", "Supplier returns from shops, from 1C."], "возврат нтт|возврат поставщик нтт|поверненн нтт"],
    ["transfers.move", "transfers", "doc.move", { tab: "move", d: 1 }, ["Перемещения", "Переміщення", "Transfers"], ["Перемещение товара между складами из один-эс.", "Переміщення товару між складами з один-ес.", "Goods moved between warehouses, from 1C."], "перемещен|перемещен товар|переміщен|goods transfer|transfer"],
    ["transfers.writeoff", "transfers", "doc.writeoff", { tab: "writeoff", d: 1 }, ["Списания", "Списання", "Write-offs"], ["Списание товара из один-эс.", "Списання товару з один-ес.", "Goods written off, from 1C."], "списан|списан товар|write off|writeoff"],
    ["transfers.gain", "transfers", "doc.gain", { tab: "gain", d: 1 }, ["Оприходования", "Оприбуткування", "Stock gains"], ["Оприходование товара из один-эс.", "Оприбуткування товару з один-ес.", "Goods added to stock, from 1C."], "оприходован|оприбуткуван|stock gain"],
    ["transfers.count", "transfers", "doc.count", { tab: "count", d: 1 }, ["Инвентаризации", "Інвентаризації", "Stock counts"], ["Инвентаризации складов из один-эс.", "Інвентаризації складів з один-ес.", "Stock counts from 1C."], "инвентаризац|інвентаризац|stock count|inventory"],
    ["transfers.prod", "transfers", "doc.prod", { tab: "prod", d: 1 }, ["Выпуск продукции", "Випуск продукції", "Production"], ["Отчёты производства за смену из один-эс.", "Звіти виробництва за зміну з один-ес.", "Production reports from 1C."], "выпуск продукц|отчет производств смен|випуск продукц|звіт виробництв змін|production output"],
    ["lab", "lab", "milk.lab", {}, null, ["Сфотографируйте прибор: сайт запишет жирность.", "Сфотографуйте прилад: сайт запише жирність.", "Take a photo of the device to record fat."], "замер жирност|жирност|замір жирност|fat test"],
    ["milk.day", "milk", "milk.docs", { tab: "-1" }, ["Баланс дня", "Баланс дня", "Баланс дня"], ["Сколько молока принято, израсходовано и осталось за день.", "Скільки молока прийнято, витрачено й залишилося за день.", "Milk received, used and left for the day."], "молок|баланс молок|молочн сырь|сырь|баланс дня|молочн сировин|сировин|milk"],
    ["milk.docs", "milk", "milk.docs", { tab: "-2" }, ["Накладные на молоко", "Накладные на молоко", "Накладные на молоко"], ["Приёмка молока. Новая — кнопка «+ Накладная».", "Приймання молока. Нова — кнопка «+ Накладная».", "Milk intake documents."], "накладн молок|приемк молок|приёмк молок|прийманн молок|milk intake"],
    ["milk.check", "milk", "milk.check", { tab: "-4" }, ["Сверка с один-эс", "Сверка с один-эс", "Сверка с один-эс"], ["Поставки, где вес или сумма не сходятся с один-эс.", "Поставки, де вага або сума не збігаються з один-ес.", "Milk that differs from 1C."], "сверк молок|проверк молок|расхожден молок|звірк молок|розбіжн молок|milk check"],
    ["milk.years", "milk", "milk.report", { tab: "-3" }, ["Анализ по годам", "Анализ по годам", "Анализ по годам"], ["Молоко по месяцам и годам.", "Молоко за місяцями й роками.", "Milk by month and year."], "анализ год|аналіз рок|анализ молок|молок год|отчет молок|отчёт молок|аналіз молок|звіт молок|milk report"],
    ["fleet.routes", "fleet", "fleet", { tab: "routes" }, ["Маршруты", "Маршрути", "Routes"], ["Маршруты из один-эс: машина и водитель.", "Маршрути з один-ес: машина й водій.", "Routes from 1C with vehicle and driver."], "автопарк|маршрут|маршрут машин|fleet|route"],
    ["fleet.vehicles", "fleet", "fleet", { tab: "vehicles" }, ["Машины", "Машини", "Vehicles"], ["Машины, документы, сроки и ремонты.", "Машини, документи, строки й ремонти.", "Vehicles, papers and repairs."], "машин|автомобил|страховк|ремонт машин|техосмотр|авто|автівк|ремонт авто|vehicle|car"],
    ["fleet.drivers", "fleet", "fleet", { tab: "drivers" }, ["Водители", "Водії", "Drivers"], ["Список водителей и их данные.", "Список водіїв та їхні дані.", "The list of drivers."], "водител|шофер|водії|водій|водія|driver"],
    ["fleet.load", "fleet", "fleet", { tab: "load" }, ["Погрузка", "Завантаження", "Loading"], ["Погрузочный лист маршрута на день.", "Завантажувальний лист маршруту на день.", "The route's loading sheet for a day."], "погрузк|погрузок|погрузочн лист|загрузк машин|завантажен|завантажувальн лист|loading"],
    ["trips", "trips", "fleet", {}, null, ["Выезд, возврат, накладные и топливо водителя.", "Виїзд, повернення, накладні й пальне водія.", "Departure, return, deliveries and fuel."], "путев лист|путевк|топлив|рейс|путевок|подорожн лист|дорожн лист|пальн|trip sheet|waybill|fuel"],
    ["companies", "companies", "ref.companies", {}, null, ["Свои ФОП и ТОВ, счета и токены банка.", "Свої ФОП і ТОВ, рахунки й токени банку.", "Own companies and their accounts."], "организац|предприят|фоп|тов|організац|підприємств|compan|entit"],
    ["counterparties", "counterparties", "ref.cps", {}, null, ["Начните вводить название или код. В карточке договоры и долги.", "Почніть вводити назву або код. У картці договори й борги.", "Type a name or code. The card shows contracts and debts."], "контрагент|клиент|покупател|клієнт|покупц|customer|поставщик|справочник контрагент|договор|терминал|постачальник|довідник контрагент|договір|термінал|counterpart|supplier|contract"],
    ["desks", "desks", "ref.desks", {}, null, ["Список касс, их точки и кто принимает деньги.", "Список кас, їхні точки й хто приймає гроші.", "Cash desks and their shops."], "справочник касс|список касс|настройк касс|довідник кас|список кас|desk list"],
    ["items", "items", "ref.goods", {}, null, ["Товары и цены из один-эс. Ищите по названию или коду.", "Товари й ціни з один-ес. Шукайте за назвою або кодом.", "Products and prices from 1C."], "номенклатур|товар|цен товар|цін товар|продукц|product|price"],
    ["staff", "staff", "ref.staff", {}, null, ["Сотрудники, должности и ставки.", "Співробітники, посади й ставки.", "Employees, positions and rates."], "сотрудник|справочник сотрудник|ставк|должност|співробітник|працівник|посад|employee|staff"],
    ["ledger.osv", "ledger", "acc.ledger", { tab: "osv", d: 1 }, ["Оборотно-сальдовая ведомость", "Оборотно-сальдова відомість", "Trial balance"], ["Обороты и остатки по счетам учёта.", "Обороти й залишки за рахунками обліку.", "Turnover and balances by account."], "осв|оборотн сальдов|оборотн ведомост|бухгалтер|оборотн відомост|trial balance|accounting"],
    ["ledger.grid", "ledger", "acc.ledger", { tab: "grid", d: 1 }, ["Шахматка", "Шахова відомість", "Debit / credit matrix"], ["Обороты «дебет × кредит».", "Обороти «дебет × кредит».", "Debit by credit turnover."], "шахматк|шахов|matrix"],
    ["ledger.book", "ledger", "acc.ledger", { tab: "book", d: 1 }, ["Главная книга", "Головна книга", "General ledger"], ["Движение по счёту учёта за период.", "Рух за рахунком обліку за період.", "Movement of an account for a period."], "главн книг|головн книг|general ledger"],
    ["ledger.docs", "ledger", "acc.ledger", { tab: "docs", d: 1 }, ["Журнал проводок", "Журнал проведень", "Journal entries"], ["Все проводки с документами.", "Усі проведення з документами.", "All postings with documents."], "проводк|проводок|проведень|журнал проводк|проведенн|posting|journal entr"],
    ["ledger.plan", "ledger", "acc.ledger", { tab: "plan" }, ["План счетов", "План рахунків", "Chart of accounts"], ["Счета учёта Украины.", "Рахунки обліку України.", "The Ukrainian chart of accounts."], "план счет|план рахунк|chart of account"],
    ["ledger.contracts", "ledger", "acc.ledger", { tab: "contracts" }, ["Договоры", "Договори", "Contracts"], ["Договоры контрагентов по организациям.", "Договори контрагентів за організаціями.", "Contracts by company."], "журнал договор|список договор|журнал договорів|contract list"],
    ["reports.acc", "reports", "acc.reports", { tab: "acc", d: 1 }, ["Подотчётные лица", "Підзвітні особи", "Accountable persons"], ["Кому выданы деньги под отчёт и что ещё не закрыто.", "Кому видано гроші під звіт і що ще не закрито.", "Who has advances and what is open."], "авансов отчет|авансов отчёт|подотчет|подотчёт|аванс|авансов звіт|підзвіт|advance|accountable"],
    ["reports.cost", "reports", "acc.reports", { tab: "cost", d: 1 }, ["Затраты", "Витрати", "Costs"], ["Расходы по статьям, сверху отбор по организации и кассе. Отбора по подразделению (например ГП) здесь пока нет.", "Витрати за статтями, угорі відбір за організацією й касою. Відбору за підрозділом (наприклад ГП) тут поки немає.", "Costs by item, with company and desk filters. No department filter yet."], "затрат|расход|отчет расход|расход стат|гп расход|расход подразделен|витрат|звіт витрат|гп витрат|cost|expense"],
    ["reports.gl", "reports", "acc.reports", { tab: "gl", d: 1 }, ["Оборотно-сальдовая ведомость", "Оборотно-сальдова відомість", "Trial balance"], ["Проводки по счетам с раскрытием до документов, здесь же восстановление последовательности.", "Проведення за рахунками з розкриттям до документів, тут же відновлення послідовності.", "Accounts down to documents; restoring the posting order is here too."], "отчет осв|отчёт осв|последовательност|восстановлен последовательност|звіт осв|послідовніст"],
    ["reports.debts", "reports", "acc.reports", { hash: "reports/debts" }, ["Задолженность контрагентов", "Заборгованість контрагентів", "Counterparty debts"], ["Кто должен нам и кому должны мы, на выбранную дату.", "Хто винен нам і кому винні ми, на обрану дату.", "Who owes us and whom we owe on a date."], "задолженност|задолженност контрагент|заборгован контрагент|долг|дебиторк|кредиторк|взаиморасчет|взаиморасчёт|заборгован|борг|дебіторк|debt|receivable|payable"],
    ["users", "users", "sys.users", {}, null, ["Кто может входить и что видит. Доступ даёт владелец.", "Хто може входити й що бачить. Доступ дає власник.", "Who can sign in and what they see."], "пользовател|прав доступ|доступ|регистрац сотрудник|користувач|прав доступ|user|permission"],
    ["audit", "audit", "", {}, null, ["Кто и что менял, входы и обновления сайта.", "Хто й що змінював, входи й оновлення сайту.", "Who changed what, sign-ins and releases."], "журнал регистрац|истори изменен|обновлен сайт|кто менял|журнал реєстрац|історі змін|оновлен сайт|audit|change log"],
    ["feedback", "feedback", "", {}, null, ["Напишите, что не так или что улучшить.", "Напишіть, що не так або що покращити.", "Tell us what's wrong or could be better."], "замечан|ошибк сайт|пожелан|зауважен|помилк сайт|feedback|bug"],
    ["security", "security", "", {}, null, ["Входы, тревоги и устройства. Видит только владелец.", "Входи, тривоги й пристрої. Бачить лише власник.", "Sign-ins, alerts and devices. Owner only."], "безопасност|тревог|устройств|безпек|тривог|пристро|security|device"],
    ["prices", "prices", "", {}, null, ["Отпускные цены по типам цен и движение товара за 30 дней.", "Відпускні ціни за типами цін і рух товару за 30 днів.", "Selling prices by price type and 30-day movement."], "прайс|прайс остатк|цен опт|цін опт|тип цен|тип цін|price list|wholesale price"],
    ["saleskpi", "saleskpi", "", {}, null, ["Продажи менеджеров за месяц и их предварительная премия.", "Продажі менеджерів за місяць і їх попередня премія.", "Managers' monthly sales and estimated bonus."], "мотивац|мотивац продаж|преми менеджер|премі менеджер|motivation|sales bonus"],
    ["stock", "stock", "", {}, null, ["Движение товара по складам за 30 дней и цены.", "Рух товару за складами за 30 днів і ціни.", "Goods movement by warehouse for 30 days, and prices."], "остатк товар|остатк склад|остатк|склад|залишк товар|залишк склад|залишк|stock|warehouse"],
    ["buhaudit", "buhaudit", "", {}, null, ["Проверка банка, налогов ФОП, сверок и касс. Показывает только то, что вам открыто.", "Перевірка банку, податків ФОП, звірок і кас. Показує лише те, що вам відкрито.", "Checks of bank, FOP taxes, reconciliations and cash, within your access."], "аудит|аудит бухгалтер|проверк бухгалтер|проверк налог|перевірк бухгалтер|перевірк податк|audit accounting|accounting audit"],
    ["modules", "modules", "", {}, null, ["Какие блоки программы включены. Только владелец.", "Які блоки програми увімкнені. Лише власник.", "Which blocks of the program are on. Owner only."], "модул|модул компан|блок программ|блоки програм|module"],
    // в меню есть, но раздел ещё готовится
    ["production", "production", "", { no: 1 }, null, null, "производств|рецептур|виробництв|production|recipe"]
  ].map(([id, s, a, x, tab, how, syn]) => ({ id, s, a, ...x, name: tab, how, syn: syn.split("|").map((p) => p.split(" ")) }));

  const norm = (t) => String(t || "").toLowerCase().replace(/ё/g, "е").replace(/['’`]/g, "").replace(/[^\p{L}\p{N}.]+/gu, " ").replace(/\.(?!\d)/g, " ").trim();
  const HEY = /^\s*@?(donai|донай|донаи|донаю|ии|ai|ші|помощник|помічник)[\s,:!.?]+/iu;
  // вопрос «где / как открыть»; вопросы о цифрах и причинах идут к ИИ с проверкой прав
  const ASK = /(^| )(где|куда|откр\p{L}*|найти|найди|зайти|перейти|перейди|де|куди|відкр\p{L}*|знайти|знайди|where|open|find|show me|go to|как (внести|создать|добавить|посмотреть|увидеть|сделать|сдать|подать)|як (внести|створити|додати|подивитися|побачити|зробити|здати|подати)|how (do i|to))( |$)/u;
  const DATA = /(^| )(скольк\p{L}*|скільк\p{L}*|сумм\p{L}*|итог\p{L}*|больше|меньше|топ|самы\p{L}*|почему|зачем|чому|навіщо|більше|менше|найбільш\p{L}*|сравни\p{L}*|порівня\p{L}*|постро\p{L}*|побуду\p{L}*|how much|how many|why|total|top|compare|build)( |$)/u;
  const FILL = /^(где|де|мне|мои|мой|моя|мое|мої|мій|моє|я|как|як|тут|на|в|во|у|з|с|со|из|за|от|до|и|й|та|а|the|a|an|my|is|are|i|to|in|on|for|of|can|do|me|пожалуйста|будь|ласка|please|раздел\p{L}*|розділ\p{L}*|section|журнал\p{L}*|journal|отчет\p{L}*|звіт\p{L}*|report\p{L}*|все|всі|усі|all|новы\p{L}*|нова|новую|нову|new|сайт\p{L}*|site|можно|можна|нужн\p{L}*|потрібн\p{L}*|хочу|посмотреть|подивитися|see|это|цей|этот|этой|this|last|прошл\p{L}*|минул\p{L}*|месяц\p{L}*|місяц\p{L}*|month|недел\p{L}*|тижд\p{L}*|тижні|week|год\p{L}*|рік|року|year|вчера\p{L}*|вчора\p{L}*|yesterday|сегодня\p{L}*|сьогодні\p{L}*|today|открыть|открой|найти|найди|зайти|перейти|відкрити|відкрий|знайти|знайди|where|open|find|show|go|внести|создать|добавить|сделать|створити|додати|зробити|how|[\d.]+)$/u;
  const iso = (d) => d.toISOString().slice(0, 10), add = (s, n) => iso(new Date(Date.parse(s + "T12:00:00Z") + n * 864e5));
  // «за вчера», «за прошлый месяц», «23.12» → даты; не понято — период не трогаем
  function period(q, today) {
    const m1 = today.slice(0, 8) + "01", has = (r) => r.test(" " + q + " ");
    const d = [...(" " + q + " ").matchAll(/ (\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?= )/g)].map((m) => { let y = m[3] ? Number(m[3].length === 2 ? "20" + m[3] : m[3]) : Number(today.slice(0, 4)); const s = `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; if (Number.isNaN(Date.parse(s)) || iso(new Date(s + "T12:00:00Z")) !== s) return null; return !m[3] && s > today ? (y - 1) + s.slice(4) : s; }).filter(Boolean);
    if (d.length) return { from: d[0] < (d[1] || d[0]) ? d[0] : d[1] || d[0], to: d[0] < (d[1] || d[0]) ? d[1] : d[0] };
    if (has(/ (позавчера|позавчора) /)) return { from: add(today, -2), to: add(today, -2) };
    if (has(/ (вчера\p{L}*|вчора\p{L}*|yesterday\p{L}*) /u)) return { from: add(today, -1), to: add(today, -1) };
    if (has(/ (сегодня\p{L}*|сьогодні\p{L}*|today\p{L}*) /u)) return { from: today, to: today };
    if (has(/ (прошл\p{L}*|минул\p{L}*|last) (месяц\p{L}*|місяц\p{L}*|month) /u)) { const e = add(m1, -1); return { from: e.slice(0, 8) + "01", to: e }; }
    if (has(/ (этот|этом|текущ\p{L}*|цей|цьому|поточн\p{L}*|this) (месяц\p{L}*|місяц\p{L}*|month) /u)) return { from: m1, to: today };
    if (has(/ (недел\p{L}*|тиждень|тижні|week) /u)) return { from: add(today, -6), to: today };
    return null;
  }
  const hit = (words, stem) => words.findIndex((w) => w.startsWith(norm(stem)));
  function rank(q) {
    const words = q.split(" ").filter(Boolean), out = [];
    for (const x of I) {
      let best = 0, used = [];
      for (const p of x.syn) { const at = p.map((s) => hit(words, s)); if (at.some((i) => i < 0) || new Set(at).size < at.length) continue; const sc = p.reduce((n, s) => n + s.length, 0) + p.length * 4; if (sc > best) { best = sc; used = at; } }
      if (best) out.push({ x, sc: best, used: used.map((i) => words[i]) });
    }
    return out.sort((a, b) => b.sc - a.sc);
  }
  const W = {
    closed: ["Среди открытых вам разделов этого нет. Если он нужен для работы, напишите владельцу в «Замечания».", "Серед відкритих вам розділів цього немає. Якщо він потрібен для роботи, напишіть власнику в «Зауваження».", "It isn't among the sections open to you. If you need it, write to the owner in Feedback."],
    none: ["Такого раздела я не вижу. Спросите другими словами или откройте меню.", "Такого розділу я не бачу. Спитайте іншими словами або відкрийте меню.", "I couldn't find that section. Try other words or open the menu."],
    soon: ["Этого раздела на сайте пока нет, он готовится.", "Цього розділу на сайті поки немає, він готується.", "This section isn't on the site yet."],
    many: ["Уточните, что открыть:", "Уточніть, що відкрити:", "Which one do you mean?"],
    when: ["Период", "Період", "Period"]
  };
  const li = (lang) => lang === "uk" ? 1 : lang === "en" ? 2 : 0;
  /* c: {lang, today, sections: [{id, name, ready}], see(sectionId), area(code)} — всё берётся из самого сайта в момент вопроса */
  const known = (x, c) => c.sections.find((s) => s.id === x.s);
  const open = (x, c) => { const s = known(x, c); return !!(s && s.ready && !x.no && c.see(x.s) && (!x.a || c.area(x.a))); };
  const title = (x, c) => { const s = known(x, c), n = s ? s.name : x.s, t = x.name && x.name[li(c.lang)]; return t && t !== n ? n + " → " + t : n; };
  // null — это не вопрос о том, где что находится: пусть отвечает ИИ
  function answer(text, c) {
    const q = norm(String(text || "").replace(HEY, "")); if (!q || q.length > 160) return null;
    const R = rank(q), ask = ASK.test(" " + q + " "), i = li(c.lang);
    if (DATA.test(" " + q + " ")) return null;
    const rest = q.split(" ").filter((w) => !FILL.test(w)), covered = R.length && rest.length <= 4 && rest.every((w) => R[0].used.includes(w));
    if (!ask && !covered) return null;
    if (!R.length) return rest.length && rest.length <= 2 ? { text: W.none[i], go: [] } : null;
    if (!covered && R[0].used.length < rest.length / 2) return null;           // в вопросе много непонятного — не угадываем
    const top = R.filter((r) => r.sc >= R[0].sc - 1), able = top.filter((r) => open(r.x, c));
    if (!able.length) return { text: top.some((r) => { const s = known(r.x, c); return s && (!s.ready || r.x.no); }) ? W.soon[i] : W.closed[i], go: [] };
    const p = period(q, c.today), mk = (x) => ({ id: x.id, ...(x.d && p ? p : {}) });
    if (able.length > 1) return { text: W.many[i], go: able.slice(0, 3).map((r) => mk(r.x)) };
    const x = able[0].x, dd = (s) => s.split("-").reverse().join(".");
    return { text: `**${title(x, c)}**\n${x.how[i]}` + (x.d && p ? `\n${W.when[i]}: ${dd(p.from)}${p.to !== p.from ? " – " + dd(p.to) : ""}` : ""), go: [mk(x)] };
  }
  const KEY = "adonai.go";
  window.Donai = {
    v: V, items: I, answer, HEY,
    find: (id) => I.find((x) => x.id === id), open, title,
    hash: (x) => "#/" + (x.hash || x.s),
    // «Открыть»: вкладка и период передаются странице один раз
    go(g) {
      const x = I.find((y) => y.id === g.id); if (!x) return;
      try { sessionStorage.setItem(KEY, JSON.stringify({ s: x.s, tab: x.tab || "", from: g.from || "", to: g.to || "" })); } catch (_) { /* откроется раздел без вкладки */ }
      const h = "#/" + (x.hash || x.s); if (location.hash === h) window.dispatchEvent(new Event("hashchange")); else location.hash = h;
    }
  };
  // страница забирает переданное: {tab, from, to} или null
  window.donaiGo = (s) => { try { const g = JSON.parse(sessionStorage.getItem(KEY) || "null"); sessionStorage.removeItem(KEY); return g && g.s === s ? g : null; } catch (_) { return null; } };
})();
