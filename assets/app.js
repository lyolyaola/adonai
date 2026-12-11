// Адонай — учёт. Single-page app: login, sections menu with roles, bank balances and statements.
(function () {
  "use strict";

  /* ---------------- helpers ---------------- */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const root = $("#root");
  const KYIV = "Europe/Kyiv";
  const nf = new Intl.NumberFormat("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nf0 = new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 0 });
  const money = (n) => nf.format(Number(n) || 0);
  const CUR = { UAH: "₴", USD: "$", EUR: "€", PLN: "zł", GBP: "£" };
  const cur = (c) => CUR[c] || c || "₴";
  const isoToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: KYIV }).format(new Date());
  const addDays = (iso, d) => { const t = new Date(iso + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
  const dayLabel = (iso) => {
    const t = isoToday();
    if (iso === t) return "Сегодня";
    if (iso === addDays(t, -1)) return "Вчера";
    const d = new Date(iso + "T12:00:00Z");
    const s = d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: iso.slice(0, 4) === t.slice(0, 4) ? undefined : "numeric", timeZone: "UTC" });
    const w = d.toLocaleDateString("ru-RU", { weekday: "short", timeZone: "UTC" });
    return s + ", " + w;
  };
  const longDate = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const timeOf = (ts) => ts ? new Date(ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: KYIV }) : "";
  const ago = (ts) => {
    if (!ts) return "ещё не было";
    const m = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    if (m < 1) return "только что";
    if (m < 60) return m + " мин назад";
    const h = Math.round(m / 60);
    if (h < 24) return h + " ч назад";
    return new Date(ts).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: KYIV });
  };
  const plainEmail = (e) => esc(String(e || "").replace("@", "@\u2060").replace(/\./g, ".\u2060"));
  const ibanTail = (a) => a ? "•••• " + String(a).slice(-4) : "";
  const initials = (name) => {
    const clean = String(name || "").replace(/["«»'“”]/g, " ").replace(/\b(ФОП|ТОВ|ТзОВ|ПП|ПрАТ|АТ|КП|ФІЗИЧНА ОСОБА|ПІДПРИЄМЕЦЬ)\b/gi, " ").trim();
    const w = clean.split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x));
    if (!w.length) return "₴";
    return (w[0][0] + (w[1] ? w[1][0] : "")).toUpperCase();
  };
  let toastTimer;
  function toast(text) {
    let t = $(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
    t.innerHTML = I.check + esc(text);
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
  }
  async function copyText(v) {
    try { await navigator.clipboard.writeText(v); toast("Скопировано"); } catch (_) { toast("Не получилось скопировать"); }
  }

  /* ---------------- icons ---------------- */
  const ic = (paths) => '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + paths + "</svg>";
  const I = {
    logo: ic('<path d="M4 20 12 4l8 16"/><path d="M8 14h8"/>'),
    bank: ic('<path d="M12 3 3 8h18z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8"/><path d="M3 21h18"/>'),
    cash: ic('<rect x="2" y="6" width="20" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 10v.01M18 14v.01"/>'),
    store: ic('<path d="M3 9 4.5 4h15L21 9"/><path d="M4 9v11h16V9"/><path d="M3 9c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3c0 1.7 1.3 3 3 3s3-1.3 3-3"/><path d="M10 20v-5h4v5"/>'),
    warehouse: ic('<path d="M3 21V8l9-5 9 5v13"/><path d="M7 21v-9h10v9"/><path d="M7 15h10M7 18h10"/>'),
    swap: ic('<path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="m17 20 4-4-4-4"/><path d="M21 16H7"/>'),
    factory: ic('<path d="M2 20V10l6 3.5V10l6 3.5V6h3l1 0V4h2v16z"/><path d="M2 20h20"/><path d="M7 17h2M12 17h2"/>'),
    truck: ic('<path d="M2 6h12v10H2z"/><path d="M14 9h4l3.5 3.5V16H14"/><circle cx="6.5" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/>'),
    route: ic('<circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H17a3.5 3.5 0 0 0 0-7H7a3.5 3.5 0 0 1 0-7h8.5"/>'),
    building: ic('<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/><path d="M10 21v-3h4v3"/>'),
    users: ic('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.4 2.9-5.6 6.5-5.6s6.5 2.2 6.5 5.6"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M21.5 20c0-2.6-1.5-4.5-3.8-5.3"/>'),
    box: ic('<path d="M12 3 3 7.5v9L12 21l9-4.5v-9z"/><path d="m3 7.5 9 4.5 9-4.5"/><path d="M12 12v9"/>'),
    handshake: ic('<path d="m11 17 2 2a1.4 1.4 0 0 0 2-2"/><path d="m14 14 2.5 2.5a1.4 1.4 0 0 0 2-2l-3.9-3.9a3 3 0 0 0-4.2 0l-.9.9a1.4 1.4 0 0 1-2-2l2.8-2.8a5 5 0 0 1 6 -.8l.5.3a2 2 0 0 0 1.5.2L21 6"/><path d="m21 3 1 11h-2"/><path d="M3 3 2 14l6.5 6.5a1.4 1.4 0 0 0 2-2"/><path d="M3 4h8"/>'),
    chart: ic('<path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/>'),
    search: ic('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
    download: ic('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>'),
    sun: ic('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    moon: ic('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
    logout: ic('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>'),
    menu: ic('<path d="M4 7h16M4 12h16M4 17h10"/>'),
    x: ic('<path d="M6 6l12 12M18 6 6 18"/>'),
    copy: ic('<rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
    check: ic('<path d="m5 12 5 5 9-10"/>'),
    inArrow: ic('<path d="M17 7 7 17"/><path d="M17 17H7V7"/>'),
    outArrow: ic('<path d="M7 17 17 7"/><path d="M7 7h10v10"/>'),
    eye: ic('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    filter: ic('<path d="M3 5h18l-7 8v6l-4-2v-4z"/>'),
    lock: ic('<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    receipt: ic('<path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>'),
    key: ic('<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3"/><path d="m17 6 2.5 2.5M14.5 8.5 17 11"/>'),
    layers: ic('<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>'),
    clock: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    wallet: ic('<path d="M3 7a2 2 0 0 1 2-2h13v4"/><rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M16 13.5h2"/>'),
    back: ic('<path d="M15 18l-6-6 6-6"/>'),
    chevron: ic('<path d="M9 18l6-6-6-6"/>'),
    sparkle: ic('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17v4M17 19h4"/>')
  };

  /* ---------------- sections & roles ---------------- */
  // ERP-style structure: documents and movements grouped by area, reference books, reports.
  const NAV = [
    { title: "Финансы", items: [
      { id: "bank", name: "Банк", icon: "bank", ready: true, perm: ["bank"] },
      { id: "cash", name: "Касса", icon: "cash", perm: ["cash"] }
    ]},
    { title: "Продажи", items: [
      { id: "sales", name: "Продажи", icon: "receipt", perm: ["sales"] },
      { id: "shops", name: "Магазины и точки", icon: "store", perm: ["shops"] }
    ]},
    { title: "Склад", items: [
      { id: "stock", name: "Остатки товаров", icon: "warehouse", perm: ["stock"] },
      { id: "transfers", name: "Перемещения", icon: "swap", perm: ["stock"] }
    ]},
    { title: "Производство", items: [
      { id: "production", name: "Производство", icon: "factory", perm: ["production"] }
    ]},
    { title: "Транспорт", items: [
      { id: "fleet", name: "Автопарк", icon: "truck", perm: ["fleet"] },
      { id: "trips", name: "Путевые листы", icon: "route", perm: ["fleet"] }
    ]},
    { title: "Справочники", items: [
      { id: "companies", name: "Предприятия", icon: "building", ready: true, perm: ["bank"] },
      { id: "counterparties", name: "Контрагенты", icon: "handshake", perm: ["bank", "sales"] },
      { id: "items", name: "Номенклатура", icon: "box", perm: ["stock", "production", "sales"] },
      { id: "staff", name: "Сотрудники", icon: "users" }
    ]},
    { title: "Аналитика", items: [
      { id: "reports", name: "Отчёты", icon: "chart", perm: ["reports"] }
    ]},
    { title: "Администрирование", items: [
      { id: "users", name: "Пользователи", icon: "users", ready: true }
    ]}
  ];
  // Access is given by sections (checkboxes). The database checks the same sections.
  const PERMS = [
    { id: "bank", name: "Банк", icon: "bank", about: "Счета, выписки, предприятия" },
    { id: "sales", name: "Продажи", icon: "receipt", about: "Заказы, покупатели, выручка" },
    { id: "cash", name: "Касса", icon: "cash", about: "Наличные и инкассация" },
    { id: "shops", name: "Магазины и точки", icon: "store", about: "Смены и выручка точек" },
    { id: "stock", name: "Склады", icon: "warehouse", about: "Остатки, приход, перемещения" },
    { id: "production", name: "Производство", icon: "factory", about: "Выпуск, сырьё, рецептуры" },
    { id: "fleet", name: "Автопарк", icon: "truck", about: "Машины, путевые листы, топливо" },
    { id: "reports", name: "Отчёты", icon: "chart", about: "Сводки по всей фирме" }
  ];
  const PERM_NAME = Object.fromEntries(PERMS.map((x) => [x.id, x.name]));
  const TEMPLATES = [
    { name: "Бухгалтерия", perms: ["bank", "cash", "reports"] },
    { name: "Менеджер продаж", perms: ["sales", "shops"] },
    { name: "Магазин / точка", perms: ["shops", "cash"] },
    { name: "Кладовщик", perms: ["stock"] },
    { name: "Производство", perms: ["production", "stock"] },
    { name: "Водитель", perms: ["fleet"] },
    { name: "Управляющий", perms: PERMS.map((x) => x.id) }
  ];
  const permList = (arr) => (arr || []).filter((x) => PERM_NAME[x]).map((x) => PERM_NAME[x]);
  const accessLabel = () => state.role === "owner" ? "Владелец" : (permList(state.sections).join(", ") || "Разделы не открыты");

  const SOON = {
    cash: { lead: "Наличные по всем точкам в одном месте, вместе с безналом из банка.", list: [["Приход и расход", "по каждой точке и кассиру"], ["Инкассация", "сдача выручки и её путь до банка"], ["Сверка с терминалами", "наличные плюс оплаты картой за день"]] },
    shops: { lead: "Продажи, выручка и смены по каждой точке. У каждой точки свой вход и только свои данные.", list: [["Смены и выручка", "открытие и закрытие дня"], ["План и факт", "по точкам и месяцам"], ["Возвраты", "и списания"]] },
    stock: { lead: "Сколько чего лежит на каждом складе и в каждой точке прямо сейчас.", list: [["Остатки", "по складам и точкам"], ["Приход товара", "от поставщиков"], ["Инвентаризация", "с телефона"]] },
    transfers: { lead: "Перемещения товара между складами и точками: кто отправил, кто принял, что в пути.", list: [["Накладная перемещения", "со сканом и подписью"], ["В пути", "что ещё не принято"], ["Расхождения", "недостачи при приёмке"]] },
    sales: { lead: "Продажи по всей фирме: заказы, покупатели, выручка и оплаты.", list: [["Заказы", "от покупателей и точек"], ["Выручка", "по дням, точкам и менеджерам"], ["Оплаты", "сверка с банком и кассой"]] },
    production: { lead: "Что произвели, из какого сырья и во что это обошлось.", list: [["Рецептуры", "нормы сырья на продукт"], ["Выпуск", "по дням и сменам"], ["Себестоимость", "по каждому продукту"]] },
    fleet: { lead: "Все машины, документы и расходы. Водители вносят данные со своего телефона.", list: [["Машины", "документы, страховки, сроки"], ["Топливо и пробег", "по каждой машине"], ["Ремонты", "и плановое ТО"]] },
    trips: { lead: "Путевые листы, которые водитель заполняет с телефона, и сразу видно в базе.", list: [["Выезд и возврат", "время, пробег, маршрут"], ["Чеки на топливо", "фото с телефона"], ["Доставки", "какие точки объехал"]] },
    counterparties: { lead: "Единый список покупателей и поставщиков с реквизитами из банковских выписок.", list: [["Карточка контрагента", "реквизиты, счета, история"], ["Обороты", "сколько пришло и ушло"], ["Долги", "кто кому должен"]] },
    items: { lead: "Единый список товаров, сырья и продукции с единицами и ценами.", list: [["Товары и сырьё", "с артикулами и единицами"], ["Цены", "закупка и продажа"], ["Группы", "для отчётов"]] },
    staff: { lead: "Сотрудники, их роли и доступ к сайту: точкам, складу и водителям свой вход.", list: [["Сотрудники", "контакты и должности"], ["Доступ", "кто какие разделы видит"], ["Точки", "кто где работает"]] },
    reports: { lead: "Управленческие отчёты по всей фирме: деньги, продажи, склад, производство.", list: [["Движение денег", "по предприятиям и статьям"], ["Прибыль", "по точкам и месяцам"], ["Сводка дня", "главное на одном экране"]] }
  };
  const allSections = NAV.flatMap((g) => g.items);
  const canSee = (role, id) => {
    if (role === "owner") return true;
    const sec = allSections.find((x) => x.id === id);
    return !!(role && sec && sec.perm && sec.perm.some((x) => state.sections.includes(x)));
  };

  /* ---------------- app state ---------------- */
  const state = { role: null, sections: [], companies: [], route: null, companiesReady: null };

  /* ---------------- theme ---------------- */
  const theme = () => document.documentElement.getAttribute("data-theme");
  function toggleTheme() {
    const t = theme() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("adonai.theme", t); } catch (_) {}
    $$("[data-theme-ico]").forEach((el) => { el.innerHTML = t === "dark" ? I.sun : I.moon; });
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    if (!Api.signedIn) { renderLogin(null, /^#\/register/.test(location.hash) ? "register" : "login"); hideSplash(); return; }
    try {
      const acc = await Api.rpc("app_my_access");
      state.role = acc ? acc.role : null;
      state.sections = acc && Array.isArray(acc.sections) ? acc.sections : [];
    } catch (e) {
      await Api.signOut(); renderLogin(); hideSplash(); return;
    }
    if (!state.role) { await renderWaiting(); hideSplash(); return; }
    renderShell();
    hideSplash();
    window.addEventListener("hashchange", route);
    route();
  }
  const hideSplash = () => { const s = $("#splash"); if (s) { s.classList.add("gone"); setTimeout(() => s.remove(), 450); } };

  /* ---------------- login and registration ---------------- */
  const eyeBtn = (id) => `<button type="button" class="pw-eye" data-eye="${id}" aria-label="Показать пароль">${I.eye}</button>`;
  const wireEyes = (scope) => $$("[data-eye]", scope).forEach((b) => b.onclick = () => { const i = $("#" + b.dataset.eye); i.type = i.type === "password" ? "text" : "password"; });
  const pwState = (a, b) => ({ len: a.length >= 8, mix: /\p{L}/u.test(a) && /\d/.test(a), same: a.length > 0 && a === b });

  // Section checkboxes with ready-made sets. compact = small toggles for the users page.
  function picker(key, selected, compact) {
    const sel = new Set(selected || []);
    const tpl = `<div class="tpl-row" data-tpl-row="${esc(key)}">${TEMPLATES.map((t, i) => `<button type="button" class="chip" data-tpl="${i}">${esc(t.name)}</button>`).join("")}</div>`;
    const boxes = PERMS.map((x) => compact
      ? `<label class="perm-chip"><input type="checkbox" value="${x.id}"${sel.has(x.id) ? " checked" : ""}><span>${I[x.icon]}${esc(x.name)}</span></label>`
      : `<label class="role-opt"><input type="checkbox" value="${x.id}"${sel.has(x.id) ? " checked" : ""}>
          <span class="role-ico">${I[x.icon]}</span>
          <span class="role-txt"><b>${esc(x.name)}</b><span>${esc(x.about)}</span></span><span class="tick">${I.check}</span></label>`).join("");
    return `<div class="picker${compact ? " compact" : ""}" data-picker="${esc(key)}">
      <div class="picker-cap">Готовые наборы</div>${tpl}
      <div class="picker-cap">Разделы</div><div class="${compact ? "perm-chips" : "role-pick"}">${boxes}</div></div>`;
  }
  const pickerValue = (el) => $$("input[type=checkbox]", el).filter((c) => c.checked).map((c) => c.value);
  function wirePicker(el, onChange) {
    const sync = () => {
      const v = pickerValue(el).sort().join(",");
      $$("[data-tpl]", el).forEach((b) => b.classList.toggle("on", TEMPLATES[b.dataset.tpl].perms.slice().sort().join(",") === v));
      if (onChange) onChange(pickerValue(el));
    };
    $$("[data-tpl]", el).forEach((b) => b.onclick = () => {
      const want = new Set(TEMPLATES[b.dataset.tpl].perms);
      $$("input[type=checkbox]", el).forEach((c) => { c.checked = want.has(c.value); });
      sync();
    });
    $$("input[type=checkbox]", el).forEach((c) => c.onchange = sync);
    sync();
  }

  function renderLogin(message, mode) {
    mode = mode === "register" ? "register" : "login";
    const reg = mode === "register";
    root.innerHTML = `
      <div class="login">
        <section class="login-art">
          <div class="brand"><div class="logo-mark">${I.logo}</div><div class="brand-name">Адонай</div></div>
          <div>
            <h1>Вся фирма на одном экране</h1>
            <p>Счета и выписки всех предприятий, а дальше касса, склады, производство и автопарк. Данные обновляются сами.</p>
            <div class="login-tags"><span>Банк</span><span>Касса</span><span>Магазины</span><span>Склады</span><span>Производство</span><span>Автопарк</span></div>
          </div>
          <div class="faint">© Адонай</div>
        </section>
        <section class="login-form-wrap">
          <div class="login-card${reg ? " reg-card" : ""} fade-in">
            <div class="seg auth-tabs" role="tablist">
              <button type="button" data-mode="login" class="${reg ? "" : "on"}" role="tab" aria-selected="${!reg}">Вход</button>
              <button type="button" data-mode="register" class="${reg ? "on" : ""}" role="tab" aria-selected="${reg}">Регистрация</button>
            </div>
            ${reg ? registerForm() : loginForm(message)}
          </div>
        </section>
      </div>`;
    $$("[data-mode]").forEach((b) => b.onclick = () => {
      history.replaceState(null, "", b.dataset.mode === "register" ? "#/register" : location.pathname + location.search);
      renderLogin(null, b.dataset.mode);
    });
    wireEyes(root);
    if (reg) wireRegister(); else wireLogin();
  }

  function loginForm(message) {
    return `<form id="loginForm" novalidate>
      <h2>Вход</h2>
      <p class="lead">Войдите, чтобы увидеть данные.</p>
      ${message ? `<div class="form-error">${esc(message)}</div>` : ""}
      <div class="form-error hidden" id="loginError"></div>
      <div class="field"><label for="email">Почта</label>
        <input class="input" id="email" type="email" autocomplete="username" inputmode="email" required></div>
      <div class="field"><label for="password">Пароль</label>
        <div class="pw-wrap"><input class="input" id="password" type="password" autocomplete="current-password" required>${eyeBtn("password")}</div></div>
      <button class="btn btn-primary" id="loginBtn" type="submit">Войти</button>
      <div class="login-foot">${I.lock}<span>Нет доступа? Откройте «Регистрация» и отправьте заявку.</span></div>
    </form>`;
  }
  function wireLogin() {
    $("#loginForm").onsubmit = async (e) => {
      e.preventDefault();
      const email = $("#email").value.trim(), password = $("#password").value;
      const err = $("#loginError"), btn = $("#loginBtn");
      if (!email || !password) { err.textContent = "Введите почту и пароль."; err.classList.remove("hidden"); return; }
      btn.disabled = true; btn.textContent = "Входим…"; err.classList.add("hidden");
      try {
        await Api.signIn(email, password);
        history.replaceState(null, "", location.pathname + location.search);
        boot();
      } catch (ex) {
        const m = String(ex.code || "") + " " + String(ex.message || "");
        err.textContent = /invalid/i.test(m) ? "Неверная почта или пароль." : /confirm/i.test(m) ? "Почта ещё не подтверждена. Откройте письмо от сайта и нажмите ссылку." : /fetch|network/i.test(m) ? "Нет связи с сервером. Проверьте интернет." : "Не получилось войти. Попробуйте ещё раз.";
        err.classList.remove("hidden");
        btn.disabled = false; btn.textContent = "Войти";
      }
    };
  }

  function registerForm() {
    return `<form id="regForm" novalidate>
      <h2>Заявка на доступ</h2>
      <p class="lead">Заполните форму. Владелец проверит заявку и откроет доступ.</p>
      <div class="form-error hidden" id="regError"></div>
      <div class="field"><label for="rName">Имя и фамилия</label>
        <input class="input" id="rName" type="text" autocomplete="name" maxlength="120" required></div>
      <div class="field"><label for="rEmail">Почта</label>
        <input class="input" id="rEmail" type="email" autocomplete="email" inputmode="email" required></div>
      <div class="field"><label for="rPhone">Телефон <span class="opt">необязательно</span></label>
        <input class="input" id="rPhone" type="tel" autocomplete="tel" inputmode="tel" maxlength="40"></div>
      <div class="field"><label>Какие разделы нужны</label>
        <p class="field-hint">Выберите готовый набор или отметьте разделы сами. Владелец проверит и может поправить.</p>
        ${picker("reg", [], false)}</div>
      <div class="field"><label for="rComment">Где работаете <span class="opt">точка, склад или машина</span></label>
        <input class="input" id="rComment" type="text" maxlength="300" placeholder="Например: магазин на Центральной"></div>
      <div class="field"><label for="rPw1">Придумайте пароль</label>
        <div class="pw-wrap"><input class="input" id="rPw1" type="password" autocomplete="new-password" required>${eyeBtn("rPw1")}</div></div>
      <div class="field"><label for="rPw2">Повторите пароль</label>
        <div class="pw-wrap"><input class="input" id="rPw2" type="password" autocomplete="new-password" required>${eyeBtn("rPw2")}</div></div>
      <ul class="pw-rules"><li data-rule="len">Не короче 8 символов</li><li data-rule="mix">Буквы и цифры</li><li data-rule="same">Оба поля совпадают</li></ul>
      <button class="btn btn-primary" id="regBtn" type="submit">Отправить заявку</button>
      <div class="login-foot">${I.lock}<span>Пароль вводится только здесь. Никому его не отправляйте.</span></div>
    </form>`;
  }
  function wireRegister() {
    const p1 = $("#rPw1"), p2 = $("#rPw2"), err = $("#regError"), btn = $("#regBtn");
    const check = () => {
      const ok = pwState(p1.value, p2.value);
      $$(".pw-rules li").forEach((li) => li.classList.toggle("ok", ok[li.dataset.rule]));
      return ok.len && ok.mix && ok.same;
    };
    p1.oninput = check; p2.oninput = check;
    wirePicker($("[data-picker=reg]"));
    const fail = (t) => { err.textContent = t; err.classList.remove("hidden"); err.scrollIntoView({ block: "center", behavior: "smooth" }); };
    $("#regForm").onsubmit = async (e) => {
      e.preventDefault();
      err.classList.add("hidden");
      const name = $("#rName").value.trim(), email = $("#rEmail").value.trim(), phone = $("#rPhone").value.trim(), comment = $("#rComment").value.trim();
      const picked = pickerValue($("[data-picker=reg]"));
      if (!name) return fail("Напишите имя и фамилию.");
      if (!/^\S+@\S+\.\S+$/.test(email)) return fail("Проверьте почту.");
      if (!picked.length) return fail("Отметьте хотя бы один раздел.");
      if (!check()) return fail("Пароль должен быть не короче 8 символов, с буквами и цифрами, и совпадать в обоих полях.");
      btn.disabled = true; btn.textContent = "Отправляем…";
      try {
        const r = await Api.signUp(email, p1.value, { full_name: name, phone, comment, requested_sections: picked });
        p1.value = ""; p2.value = "";
        history.replaceState(null, "", location.pathname + location.search);
        if (r.session) { boot(); return; }
        renderCheckMail(email);
      } catch (ex) {
        const c = String(ex.code || "") + " " + String(ex.message || "");
        fail(/already|exists|registered/i.test(c) ? "Эта почта уже зарегистрирована. Откройте «Вход»."
          : /weak|pwned|leaked/i.test(c) ? "Пароль слишком простой. Придумайте посложнее."
          : /rate|limit|429/i.test(c) ? "Сейчас слишком много заявок. Попробуйте через час."
          : /disabled|not allowed/i.test(c) ? "Регистрация сейчас закрыта. Обратитесь к владельцу."
          : /fetch|network/i.test(c) ? "Нет связи с сервером. Проверьте интернет."
          : "Не получилось отправить заявку. Попробуйте ещё раз.");
        btn.disabled = false; btn.textContent = "Отправить заявку";
      }
    };
  }

  function statusScreen({ icon, title, text, art, extra = "" }) {
    root.innerHTML = `
      <div class="login"><section class="login-art">
        <div class="brand"><div class="logo-mark">${I.logo}</div><div class="brand-name">Адонай</div></div>
        <div><h1>${esc(art[0])}</h1><p>${esc(art[1])}</p></div><div></div></section>
        <section class="login-form-wrap"><div class="login-card fade-in">
          <div class="empty"><div class="big">${I[icon]}</div><h3>${esc(title)}</h3><p>${text}</p></div>
          ${extra}
          <button class="btn btn-primary" id="reload">Проверить ещё раз</button>
          <div class="login-foot"><button class="link-btn" id="out">${I.logout} Выйти</button></div>
        </div></section></div>`;
    $("#reload").onclick = () => location.reload();
    $("#out").onclick = async () => { await Api.signOut(); renderLogin(); };
  }
  function renderCheckMail(email) {
    root.innerHTML = `
      <div class="login"><section class="login-art">
        <div class="brand"><div class="logo-mark">${I.logo}</div><div class="brand-name">Адонай</div></div>
        <div><h1>Заявка создана</h1><p>Осталось подтвердить почту.</p></div><div></div></section>
        <section class="login-form-wrap"><div class="login-card fade-in">
          <div class="empty"><div class="big">${I.check}</div><h3>Проверьте почту</h3>
          <p>На <b>${plainEmail(email)}</b> придёт письмо. Нажмите в нём ссылку, потом войдите на сайт.</p></div>
          <button class="btn btn-primary" id="toLogin">Ко входу</button>
        </div></section></div>`;
    $("#toLogin").onclick = () => renderLogin();
  }
  async function renderWaiting() {
    const email = (Api.user && Api.user.email) || "";
    let me = null;
    try { const { data } = await Api.select("app_users", [["select", "status,requested_sections,full_name"], ["user_id", "eq." + Api.user.id]]); me = data[0] || null; } catch (_) { /* show generic */ }
    const st = me ? me.status : "pending";
    const who = `<b>${esc((me && me.full_name) || "")}</b>${me && me.full_name ? ", " : ""}${plainEmail(email)}`;
    if (st === "rejected") return statusScreen({ icon: "x", title: "Заявка отклонена", text: `${who}. Если это ошибка, свяжитесь с владельцем.`, art: ["Доступ не открыт", "Владелец отклонил заявку."] });
    if (st === "disabled") return statusScreen({ icon: "lock", title: "Доступ отключён", text: `${who}. Владелец отключил этот вход. Если это ошибка, свяжитесь с ним.`, art: ["Доступ отключён", "Данные сейчас недоступны."] });
    const asked = permList(me && me.requested_sections).join(", ");
    statusScreen({
      icon: "clock", title: "Заявка на рассмотрении",
      text: `${who}. Владелец увидит заявку и откроет доступ. После этого нажмите «Проверить ещё раз».`,
      art: ["Почти готово", "Заявка отправлена владельцу."],
      extra: asked ? `<div class="hint wait-role">${I.layers} Запрошены разделы: <b>${esc(asked)}</b></div>` : ""
    });
  }

  /* ---------------- shell ---------------- */
  function renderShell() {
    const email = (Api.user && Api.user.email) || "";
    const nav = NAV.map((g) => {
      const items = g.items.filter((it) => canSee(state.role, it.id));
      if (!items.length) return "";
      return `<div class="nav-group"><div class="nav-title">${esc(g.title)}</div>${items.map((it) => `
        <a class="nav-item" href="#/${it.id}" data-nav="${it.id}">${I[it.icon]}<span>${esc(it.name)}</span>${it.ready ? (it.id === "companies" ? '<span class="dot hidden" data-token-dot></span>' : it.id === "users" ? '<span class="badge-count hidden" data-users-badge></span>' : "") : '<span class="soon">скоро</span>'}</a>`).join("")}</div>`;
    }).join("");
    root.innerHTML = `
      <div class="app">
        <aside class="sidebar" id="sidebar">
          <div class="brand"><div class="logo-mark">${I.logo}</div><div><div class="brand-name">Адонай</div><div class="brand-sub">Управленческий учёт</div></div></div>
          <nav class="nav">${nav}</nav>
          <div class="side-foot">
            <div class="me"><div class="avatar">${esc(email.slice(0, 2).toUpperCase())}</div><div class="me-text"><div class="me-name">${plainEmail(email)}</div><div class="me-role">${esc(accessLabel())}</div></div></div>
            <button class="btn pw-btn" data-act="profile">${I.key}Сменить пароль</button>
            <div class="side-actions">
              <button class="icon-btn" data-act="theme" title="Тема"><span data-theme-ico>${theme() === "dark" ? I.sun : I.moon}</span>Тема</button>
              <button class="icon-btn" data-act="logout" title="Выйти">${I.logout}Выйти</button>
            </div>
          </div>
        </aside>
        <div class="col">
          <header class="topbar">
            <button class="icon-btn" data-act="menu" aria-label="Меню">${I.menu}</button>
            <div class="brand"><div class="logo-mark">${I.logo}</div><div class="brand-name">Адонай</div></div>
            <div class="top-actions"><button class="icon-btn" data-act="profile" aria-label="Сменить пароль" title="Сменить пароль">${I.key}</button>
            <button class="icon-btn" data-act="theme" aria-label="Тема"><span data-theme-ico>${theme() === "dark" ? I.sun : I.moon}</span></button></div>
          </header>
          <main class="main" id="main"></main>
        </div>
      </div>
      <div class="scrim" id="scrim"></div>
      <aside class="drawer" id="drawer" aria-hidden="true"><div class="drawer-head"><div></div><button class="icon-btn" data-act="close">${I.x}</button></div><div class="drawer-body" id="drawerBody"></div></aside>`;
    root.addEventListener("click", onShellClick);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeDrawer(); closeMenu(); } });
    state.companiesReady = loadCompanies();
    if (state.role === "owner") Users.count();
  }
  async function onShellClick(e) {
    const a = e.target.closest("[data-act]");
    if (a) {
      const act = a.dataset.act;
      if (act === "theme") toggleTheme();
      if (act === "logout") { await Api.signOut(); location.hash = ""; location.reload(); }
      if (act === "menu") openMenu();
      if (act === "close") closeDrawer();
      if (act === "profile") { closeMenu(); openProfile(); }
      return;
    }
    if (e.target.id === "scrim") { closeDrawer(); closeMenu(); }
    if (e.target.closest(".nav-item")) closeMenu();
  }
  const openMenu = () => { $("#sidebar").classList.add("open"); $("#scrim").classList.add("show"); };
  const closeMenu = () => { const s = $("#sidebar"); if (s && s.classList.contains("open")) { s.classList.remove("open"); if (!$("#drawer").classList.contains("show")) $("#scrim").classList.remove("show"); } };
  function openDrawer(html) { $("#drawerBody").innerHTML = html; $("#drawer").classList.add("show"); $("#drawer").setAttribute("aria-hidden", "false"); $("#scrim").classList.add("show"); }
  function closeDrawer() { const d = $("#drawer"); if (!d) return; d.classList.remove("show"); d.setAttribute("aria-hidden", "true"); if (!$("#sidebar").classList.contains("open")) $("#scrim").classList.remove("show"); }

  /* ---------------- profile: change password ---------------- */
  function openProfile() {
    const email = (Api.user && Api.user.email) || "";
    openDrawer(`
      <div class="d-hero">
        <div class="avatar avatar-lg">${esc(email.slice(0, 2).toUpperCase())}</div>
        <div class="d-amount d-name">${plainEmail(email)}</div>
        <div class="d-sub">${esc(accessLabel())}</div>
      </div>
      <form class="pw-form" id="pwForm" novalidate>
        <div class="d-section">Сменить пароль</div>
        <p class="muted pw-note">Новый пароль вводится только здесь. Никому его не отправляйте.</p>
        <div class="form-error hidden" id="pwError"></div>
        <div class="field"><label for="pw1">Новый пароль</label>
          <div class="pw-wrap"><input class="input" id="pw1" type="password" autocomplete="new-password" minlength="8" required>
          <button type="button" class="pw-eye" data-eye="pw1" aria-label="Показать пароль">${I.eye}</button></div></div>
        <div class="field"><label for="pw2">Повторите пароль</label>
          <div class="pw-wrap"><input class="input" id="pw2" type="password" autocomplete="new-password" minlength="8" required>
          <button type="button" class="pw-eye" data-eye="pw2" aria-label="Показать пароль">${I.eye}</button></div></div>
        <ul class="pw-rules"><li data-rule="len">Не короче 8 символов</li><li data-rule="mix">Буквы и цифры</li><li data-rule="same">Оба поля совпадают</li></ul>
        <button class="btn btn-primary" id="pwSave" type="submit">Сохранить пароль</button>
      </form>`);
    const p1 = $("#pw1"), p2 = $("#pw2"), err = $("#pwError"), btn = $("#pwSave");
    $$("[data-eye]").forEach((b) => b.onclick = () => { const i = $("#" + b.dataset.eye); i.type = i.type === "password" ? "text" : "password"; });
    const check = () => {
      const a = p1.value, b = p2.value;
      const ok = { len: a.length >= 8, mix: /\p{L}/u.test(a) && /\d/.test(a), same: a.length > 0 && a === b };
      $$(".pw-rules li").forEach((li) => li.classList.toggle("ok", ok[li.dataset.rule]));
      return ok.len && ok.mix && ok.same;
    };
    p1.oninput = check; p2.oninput = check;
    setTimeout(() => p1.focus(), 350);
    $("#pwForm").onsubmit = async (e) => {
      e.preventDefault();
      err.classList.add("hidden");
      if (!check()) { err.textContent = "Пароль должен быть не короче 8 символов, с буквами и цифрами, и совпадать в обоих полях."; err.classList.remove("hidden"); return; }
      btn.disabled = true; btn.textContent = "Сохраняем…";
      try {
        await Api.updatePassword(p1.value);
        p1.value = ""; p2.value = "";
        closeDrawer();
        toast("Пароль изменён");
      } catch (ex) {
        const c = String(ex.code || "") + " " + String(ex.message || "");
        err.textContent = /same_password|different from the old/i.test(c) ? "Новый пароль совпадает со старым. Придумайте другой."
          : /weak|pwned|leaked/i.test(c) ? "Пароль слишком простой. Придумайте посложнее."
          : /reauth/i.test(c) ? "Для смены пароля нужно войти заново. Выйдите и войдите, потом повторите."
          : /fetch|network/i.test(c) ? "Нет связи с сервером. Проверьте интернет."
          : "Не получилось сменить пароль. Попробуйте ещё раз.";
        err.classList.remove("hidden");
      }
      btn.disabled = false; btn.textContent = "Сохранить пароль";
    };
  }

  async function loadCompanies() {
    try {
      const { data } = await Api.select("site_companies", [["select", "*"], ["order", "name.asc"]]);
      state.companies = data;
      const bad = data.some((c) => c.token_status === "нужен новый токен" || c.token_status === "нет токена");
      $$("[data-token-dot]").forEach((d) => d.classList.toggle("hidden", !bad));
    } catch (_) { /* shown later on the page */ }
  }

  /* ---------------- router ---------------- */
  let pageTimer = null;
  function route() {
    clearInterval(pageTimer);
    closeDrawer();
    let id = (location.hash.match(/^#\/([a-z]+)/) || [])[1];
    const first = allSections.find((s) => canSee(state.role, s.id) && s.ready) || allSections.find((s) => canSee(state.role, s.id));
    if (!first) { renderNothing($("#main")); return; }
    if (!id || !allSections.some((s) => s.id === id) || !canSee(state.role, id)) { location.replace("#/" + first.id); return; }
    state.route = id;
    $$(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.nav === id));
    const main = $("#main");
    main.scrollTop = 0; window.scrollTo(0, 0);
    if (id === "bank") return Bank.render(main);
    if (id === "companies") return Companies.render(main);
    if (id === "users") return Users.render(main);
    renderSoon(main, allSections.find((s) => s.id === id));
  }

  function renderNothing(main) {
    main.innerHTML = `<div class="card empty fade-in"><div class="big">${I.lock}</div><h3>Разделы пока не открыты</h3><p>Вход одобрен, но разделы ещё не отмечены. Владелец откроет нужные разделы, потом обновите страницу.</p></div>`;
  }

  function renderSoon(main, sec) {
    const info = SOON[sec.id] || { lead: "", list: [] };
    main.innerHTML = `
      <div class="page-head fade-in"><div><h1 class="page-title">${esc(sec.name)}</h1><div class="page-sub">Раздел готовится</div></div></div>
      <div class="card soon-hero fade-in"><div class="soon-ico">${I[sec.icon]}</div><h2>Скоро здесь</h2><p>${esc(info.lead)}</p></div>
      <div class="soon-list stagger">${info.list.map(([b, s]) => `<div class="card soon-item"><div class="acc-ico">${I.sparkle}</div><div><b>${esc(b)}</b><span>${esc(s)}</span></div></div>`).join("")}</div>`;
  }

  /* ================= BANK ================= */
  const Bank = (() => {
    const PERIODS = [
      ["today", "Сегодня"], ["yesterday", "Вчера"], ["7d", "7 дней"], ["30d", "30 дней"],
      ["month", "Этот месяц"], ["prev", "Прошлый месяц"], ["year", "Этот год"], ["all", "Всё время"]
    ];
    const f = { q: "", company: "", account: "", dir: "", period: "30d", from: "", to: "" };
    let balances = [], accStats = {}, showZero = false, ops = [], total = 0, page = 0, loading = false, reqId = 0, expanded = false;
    let mode = "list", monthsCache = []; // list: account cards; all: every account together; acc: one account
    const PAGE = 50;

    function periodRange(p) {
      const t = isoToday(), y = t.slice(0, 4), m = t.slice(0, 7);
      switch (p) {
        case "today": return [t, t];
        case "yesterday": return [addDays(t, -1), addDays(t, -1)];
        case "7d": return [addDays(t, -6), t];
        case "30d": return [addDays(t, -29), t];
        case "month": return [m + "-01", t];
        case "prev": { const first = addDays(m + "-01", -1).slice(0, 7) + "-01"; return [first, addDays(m + "-01", -1)]; }
        case "year": return [y + "-01-01", t];
        default: return ["", ""];
      }
    }
    function applyPeriod(p) { f.period = p; [f.from, f.to] = periodRange(p); }
    applyPeriod(f.period);

    const BANKS = { "305299": "ПриватБанк", "322001": "monobank", "300465": "Ощадбанк", "380805": "Райффайзен Банк", "300528": "ОТП Банк", "351005": "УкрСиббанк" };
    const bankOf = (iban) => BANKS[String(iban || "").slice(4, 10)] || "Банк";
    const ibanFull = (a) => String(a || "").replace(/(.{4})/g, "$1 ").trim();
    const accKind = (name) => {
      const n = String(name || "");
      if (/ЗП|зарплат/i.test(n)) return "Зарплатный";
      if (/Мас\.?\s*вип/i.test(n)) return "Массовые выплаты";
      if (/Ціл|цільов/i.test(n)) return "Целевые зачисления";
      if (/депоз/i.test(n)) return "Депозит";
      if (/карт/i.test(n)) return "Карточный";
      return "Текущий счёт";
    };
    const accHref = (a) => "#/bank/" + encodeURIComponent(a);
    const companyOf = (code) => state.companies.find((c) => c.code === code) || {};
    const subPath = () => { const m = location.hash.match(/^#\/bank\/([^?#]+)/); return m ? decodeURIComponent(m[1]) : ""; };
    // What a card should warn about: closed, idle, or a statement that stopped loading.
    function accFlags(b) {
      const out = [];
      const st = accStats[b.account] || {};
      const co = companyOf(b.company_code);
      if (b.state && b.state !== "a") out.push(["bad", "Счёт закрыт"]);
      if (co.token_status && co.token_status !== "работает" && co.token_status !== "не проверен") out.push(["bad", "Выписка не загружается"]);
      else if (b.balance_date && b.balance_date < addDays(isoToday(), -2)) out.push(["wait", "Остаток на " + longDate(b.balance_date)]);
      if (!st.last_op_date) out.push(["idle", "Операций не было"]);
      else if (st.last_op_date < addDays(isoToday(), -180)) out.push(["idle", "Без движений полгода"]);
      return out;
    }

    function render(main) {
      const sub = subPath();
      mode = !sub ? "list" : sub === "all" ? "all" : "acc";
      f.account = mode === "acc" ? sub : "";
      if (mode !== "all") f.company = "";
      if (mode === "list") return renderList(main);
      const head = mode === "acc"
        ? `<div class="page-head fade-in acc-head">
             <div><a class="back-link" href="#/bank">${I.back}Все счета</a>
               <h1 class="page-title" id="accTitle">Счёт</h1><div class="page-sub" id="accSub"></div></div>
             <button class="btn" id="exportBtn">${I.download}Скачать выписку</button>
           </div>`
        : `<div class="page-head fade-in">
             <div><a class="back-link" href="#/bank">${I.back}Все счета</a>
               <h1 class="page-title">Все счета вместе</h1><div class="page-sub"><span class="live"></span><span id="updated">Загружаем…</span></div></div>
             <button class="btn" id="exportBtn">${I.download}Скачать выписку</button>
           </div>`;
      main.innerHTML = `${head}
        <div class="hero-grid">
          <div class="hero fade-in" id="hero"><div class="hero-label">${I.wallet} Деньги на счетах</div><div><div class="sk sk-hero"></div></div><div></div></div>
          <div class="stats stagger" id="stats">${[1, 2, 3, 4].map(() => '<div class="card stat"><div class="sk sk-line"></div><div class="sk sk-sum"></div></div>').join("")}</div>
        </div>
        ${mode === "all" ? `<section class="section"><div class="section-head"><h2 class="section-title">Счета</h2><span class="faint" id="accCount"></span></div><div class="accounts stagger" id="accounts"></div><div id="moreAcc"></div></section>` : ""}
        <section class="section"><div class="card chart-card"><div class="section-head"><h2 class="section-title">Приход и расход по месяцам</h2><div class="legend"><span><i class="lg-in"></i>Приход</span><span><i class="lg-out"></i>Расход</span></div></div><div class="chart" id="chart"></div></div></section>
        <section class="section" id="opsSection">
          <div class="section-head"><h2 class="section-title">Операции</h2></div>
          <div class="card filters" id="filters"></div>
          <div class="totals" id="totals"></div>
          <div class="card ops" id="ops"></div>
        </section>`;
      $("#exportBtn").onclick = exportCsv;
      renderFilters();
      loadTop();
      reload();
      pageTimer = setInterval(() => { if (document.visibilityState === "visible") { loadTop(true); reload(true); } }, 5 * 60 * 1000);
    }

    // First screen of «Банк»: every account as a card, grouped by company.
    function renderList(main) {
      main.innerHTML = `
        <div class="page-head fade-in">
          <div><h1 class="page-title">Банк</h1><div class="page-sub"><span class="live"></span><span id="updated">Загружаем…</span></div></div>
        </div>
        <div class="card totals-bar fade-in" id="curTotals"><div class="sk sk-line"></div></div>
        <div id="accGroups" class="stagger">${[1, 2, 3].map(() => '<div class="card acc2 sk-card"><div class="sk sk-line"></div><div class="sk sk-sum"></div></div>').join("")}</div>`;
      loadTop();
      pageTimer = setInterval(() => { if (document.visibilityState === "visible") loadTop(true); }, 5 * 60 * 1000);
    }

    const HIDE_KEY = "adonai.bank.hide";
    const hide = (() => { try { return Object.assign({ zero: true, idle: true }, JSON.parse(localStorage.getItem(HIDE_KEY) || "{}")); } catch (_) { return { zero: true, idle: true }; } })();
    const saveHide = () => { try { localStorage.setItem(HIDE_KEY, JSON.stringify(hide)); } catch (_) { /* private mode */ } };
    const isZero = (b) => Number(b.balance || 0) === 0;
    const isIdle = (b) => { const st = accStats[b.account] || {}; return (b.state && b.state !== "a") || !st.last_op_date || st.last_op_date < addDays(isoToday(), -180); };
    const hidden = (b) => (hide.zero && isZero(b)) || (hide.idle && isIdle(b));

    function monthOf(account, k) {
      return monthsCache.filter((r) => r.account === account && r.month.slice(0, 7) === k)
        .reduce((a, r) => ({ i: a.i + Number(r.income || 0), e: a.e + Number(r.expense || 0) }), { i: 0, e: 0 });
    }
    function drawList() {
      const box = $("#accGroups"); if (!box) return;
      const k = isoToday().slice(0, 7);
      const byCur = {};
      balances.forEach((b) => { byCur[b.currency] = (byCur[b.currency] || 0) + Number(b.balance || 0); });
      const curs = Object.keys(byCur).sort((a, b) => (a === "UAH" ? -1 : b === "UAH" ? 1 : a.localeCompare(b)));
      $("#curTotals").innerHTML = `<div class="tb-label">${I.wallet} Всего на счетах</div>
        <div class="tb-sums">${curs.map((c) => `<div class="tb-sum num">${money(byCur[c])}<span class="cur">${esc(cur(c))}</span></div>`).join("") || '<div class="tb-sum num">0,00<span class="cur">₴</span></div>'}</div>
        <div class="tb-meta">${balances.length} ${plural(balances.length, "счёт", "счёта", "счетов")} · ${state.companies.length} ${plural(state.companies.length, "предприятие", "предприятия", "предприятий")}</div>`;
      const shown = balances.filter((b) => !hidden(b));
      const nHidden = balances.length - shown.length;
      const tgl = (key, label) => `<button type="button" class="tgl ${hide[key] ? "on" : ""}" data-hide="${key}" role="switch" aria-checked="${hide[key]}"><span class="tgl-track"><span class="tgl-dot"></span></span>${label}</button>`;
      const bar = `<div class="acc-filter">${tgl("zero", "Скрыть нулевые")}${tgl("idle", "Скрыть неактивные")}
        ${nHidden ? `<button type="button" class="link-btn hidden-count" id="showAllAcc">Скрыто ${nHidden} · показать</button>` : ""}</div>`;
      const groups = new Map();
      shown.forEach((b) => { const g = b.company_code || "—"; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(b); });
      const card = (b) => {
        const st = accStats[b.account] || {};
        const m = monthOf(b.account, k);
        const flags = accFlags(b);
        const zero = Number(b.balance) === 0;
        return `<a class="card acc2 ${zero ? "zero" : ""}" href="${esc(accHref(b.account))}">
          <div class="acc2-top">
            <div class="acc-ico">${I.bank}</div>
            <div class="acc2-id"><div class="acc2-kind">${esc(accKind(b.account_name))}</div><div class="acc2-name">${esc(b.account_name || "Счёт")}</div></div>
            <span class="acc2-go">${I.chevron}</span>
          </div>
          <div class="acc2-iban"><span class="num">${esc(ibanFull(b.account))}</span><button type="button" class="copy" data-copy="${esc(b.account)}" title="Скопировать номер счёта">${I.copy}</button></div>
          <div class="acc2-bank">${esc(bankOf(b.account))} · ${esc(b.currency)}</div>
          <div class="acc2-bal num">${money(b.balance)}<span class="cur">${esc(cur(b.currency))}</span></div>
          <div class="acc2-month">
            <div><span>Пришло за месяц</span><b class="num in-text">+${money(m.i)}</b></div>
            <div><span>Ушло за месяц</span><b class="num out-text">−${money(m.e)}</b></div>
          </div>
          <div class="acc2-foot"><span>${st.last_op_date ? "Последняя операция: " + esc(st.last_op_date === isoToday() ? "сегодня" : st.last_op_date === addDays(isoToday(), -1) ? "вчера" : longDate(st.last_op_date)) + (st.last_op_at ? ", " + esc(timeOf(st.last_op_at)) : "") : "Операций ещё не было"}</span>
            ${flags.map(([t, x]) => `<span class="flag ${t}">${esc(x)}</span>`).join("")}</div>
        </a>`;
      };
      const order = (a, b) => (Number(b.balance) !== 0) - (Number(a.balance) !== 0) || String((accStats[b.account] || {}).last_op_at || "").localeCompare(String((accStats[a.account] || {}).last_op_at || ""));
      let html = "";
      groups.forEach((list, code) => {
        const co = companyOf(code);
        const sum = balances.filter((b) => (b.company_code || "—") === code && b.currency === "UAH").reduce((a, b) => a + Number(b.balance || 0), 0);
        html += `<section class="acc-group">
          <div class="group-head"><div class="acc-ico">${I.building}</div><div><div class="group-name">${esc(co.name || list[0].company || "Предприятие")}</div><div class="group-code num">ЄДРПОУ / ІПН ${esc(code)}</div></div>
            <div class="group-sum num">${money(sum)}<span class="cur">₴</span></div></div>
          <div class="accounts2">${list.slice().sort(order).map(card).join("")}</div>
        </section>`;
      });
      html += balances.length > 1 ? `<a class="card all-acc" href="#/bank/all"><div class="acc-ico">${I.layers}</div><div><b>Все счета вместе</b><span>Все операции по всем счетам в одном списке</span></div><span class="acc2-go">${I.chevron}</span></a>` : "";
      const none = balances.length
        ? `<div class="card empty"><div class="big">${I.eye}</div><h3>Все счета скрыты</h3><p>Нажмите «показать», чтобы увидеть нулевые и неактивные счета.</p></div>`
        : `<div class="card empty"><div class="big">${I.bank}</div><h3>Счетов пока нет</h3><p>Они появятся после первой загрузки из банка.</p></div>`;
      box.innerHTML = bar + (shown.length ? html : none + html);
      $$("[data-hide]", box).forEach((b) => b.onclick = () => { hide[b.dataset.hide] = !hide[b.dataset.hide]; saveHide(); drawList(); });
      const sa = $("#showAllAcc"); if (sa) sa.onclick = () => { hide.zero = false; hide.idle = false; saveHide(); drawList(); };
      $$("[data-copy]", box).forEach((b) => b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); copyText(b.dataset.copy); });
    }

    function drawAccHead() {
      const b = balances.find((x) => x.account === f.account);
      if (!b) { $("#accTitle").textContent = "Счёт не найден"; return; }
      const co = companyOf(b.company_code);
      $("#accTitle").textContent = accKind(b.account_name) + " · " + (b.account_name || "");
      $("#accSub").innerHTML = `<span>${esc(co.name || b.company || "")}</span><span class="dot-sep"></span><span>${esc(bankOf(b.account))}</span><span class="dot-sep"></span>
        <span class="num">${esc(ibanFull(b.account))}</span><button type="button" class="copy" id="copyIban" title="Скопировать номер счёта">${I.copy}</button>
        ${accFlags(b).map(([t, x]) => `<span class="flag ${t}">${esc(x)}</span>`).join("")}`;
      $("#copyIban").onclick = () => copyText(b.account);
    }

    async function loadTop(silent) {
      try {
        const [bal, months, stats] = await Promise.all([
          Api.select("site_balances", [["select", "*"], ["order", "balance.desc.nullslast"]]),
          Api.select("site_monthly_accounts", [["select", "month,account,company_code,currency,income,expense,operations"], ["month", "gte." + addDays(isoToday().slice(0, 7) + "-01", -340).slice(0, 7) + "-01"]]),
          Api.select("site_account_stats", [["select", "*"]])
        ]);
        balances = bal.data;
        accStats = Object.fromEntries(stats.data.map((x) => [x.account, x]));
        monthsCache = months.data;
        await state.companiesReady;
        if (!$("#main") || state.route !== "bank") return;
        if (mode === "list") { drawList(); }
        else { if (mode === "acc") drawAccHead(); renderHero(); renderAccounts(); renderChart(); renderStats(); }
        const last = state.companies.map((c) => c.last_success_at).filter(Boolean).sort().pop();
        const up = $("#updated"); if (up) up.textContent = "Обновляется само каждые 5 минут · последнее " + ago(last);
        if (!silent && mode !== "list") renderFilters();
      } catch (e) {
        if (mode === "list") { const g = $("#accGroups"); if (g) g.innerHTML = `<div class="card empty"><div class="big">${I.x}</div><h3>Не удалось загрузить счета</h3><p>Проверьте интернет и обновите страницу.</p></div>`; return; }
        $("#hero").innerHTML = `<div class="hero-label">${I.wallet} Деньги на счетах</div><div class="hero-meta">Не удалось загрузить. Обновите страницу.</div><div></div>`;
      }
    }

    function visibleBalances() { return balances.filter((b) => (!f.company || b.company_code === f.company) && (!f.account || mode !== "acc" || b.account === f.account)); }

    function renderHero() {
      const list = visibleBalances();
      const byCur = {};
      list.forEach((b) => { byCur[b.currency] = (byCur[b.currency] || 0) + Number(b.balance || 0); });
      const main = byCur.UAH != null ? "UAH" : Object.keys(byCur)[0] || "UAH";
      const total = byCur[main] || 0;
      const [int, cents] = money(total).split(",");
      const date = list.map((b) => b.balance_date).sort().pop();
      const inToday = list.reduce((s, b) => s + Number(b.day_income || 0), 0);
      const outToday = list.reduce((s, b) => s + Number(b.day_expense || 0), 0);
      const others = Object.keys(byCur).filter((c) => c !== main).map((c) => `<span class="pill">${money(byCur[c])} ${esc(cur(c))}</span>`).join("");
      const company = f.company ? (state.companies.find((c) => c.code === f.company) || {}).name : "";
      $("#hero").innerHTML = `
        <div class="hero-label">${I.wallet} ${mode === "acc" ? "Остаток на счёте" : company ? esc(company) : "Деньги на всех счетах"}</div>
        <div><div class="hero-amount num">${esc(int)}<span class="cents">,${esc(cents)}</span><span class="cur">${esc(cur(main))}</span></div>
        <div class="hero-meta">${date ? "на " + esc(longDate(date)) : ""}${mode === "acc" ? "" : " · " + list.length + " " + plural(list.length, "счёт", "счёта", "счетов")}</div></div>
        <div class="hero-row"><span class="pill">Сегодня</span><span class="pill">${I.inArrow} +${money(inToday)}</span><span class="pill">${I.outArrow} −${money(outToday)}</span>${others}</div>`;
    }

    function renderAccounts() {
      if (!$("#accounts")) return;
      const list = visibleBalances();
      const nonZero = list.filter((b) => Number(b.balance) !== 0 || Number(b.day_income) || Number(b.day_expense));
      const zero = list.filter((b) => !nonZero.includes(b));
      const shown = showZero ? list : nonZero;
      $("#accCount").textContent = list.length ? list.length + " " + plural(list.length, "счёт", "счёта", "счетов") : "";
      $("#accounts").innerHTML = shown.map((b) => `
        <button class="card acc ${Number(b.balance) === 0 ? "zero" : ""}" data-acc="${esc(b.account)}" title="Открыть счёт">
          <div class="acc-top"><div class="acc-ico">${I.bank}</div><div><div class="acc-name">${esc(b.account_name || "Счёт")}</div><div class="acc-iban num">${esc(ibanTail(b.account))} · ${esc(b.currency)}</div></div></div>
          <div class="acc-bal num">${money(b.balance)}<span class="cur">${esc(cur(b.currency))}</span></div>
          <div class="acc-day num">${Number(b.day_income) ? `<span class="muted">+${money(b.day_income)}</span>` : ""}${Number(b.day_expense) ? `<span class="muted">−${money(b.day_expense)}</span>` : ""}${!Number(b.day_income) && !Number(b.day_expense) ? '<span class="faint">Сегодня без движений</span>' : ""}</div>
        </button>`).join("") || `<div class="card empty"><h3>Счетов пока нет</h3><p>Они появятся после первой загрузки из банка.</p></div>`;
      $("#moreAcc").innerHTML = zero.length ? `<div class="more-acc"><button class="link-btn" id="toggleZero">${showZero ? "Скрыть счета с нулём" : "Показать ещё " + zero.length + " " + plural(zero.length, "счёт", "счёта", "счетов") + " с нулём"}</button></div>` : "";
      const tz = $("#toggleZero"); if (tz) tz.onclick = () => { showZero = !showZero; renderAccounts(); };
      $$("#accounts [data-acc]").forEach((el) => el.onclick = () => { location.hash = accHref(el.dataset.acc); });
    }

    function monthTotals(k) {
      return monthsCache.filter((r) => (!f.company || r.company_code === f.company) && (!f.account || r.account === f.account) && r.currency === "UAH" && r.month.slice(0, 7) === k)
        .reduce((a, r) => ({ i: a.i + Number(r.income || 0), e: a.e + Number(r.expense || 0), n: a.n + Number(r.operations || 0) }), { i: 0, e: 0, n: 0 });
    }
    function renderStats() {
      const box = $("#stats"); if (!box) return;
      const k = isoToday().slice(0, 7), pk = addDays(k + "-01", -1).slice(0, 7);
      const cm = monthTotals(k), pm = monthTotals(pk);
      const NOM = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
      const PREP = ["январе", "феврале", "марте", "апреле", "мае", "июне", "июле", "августе", "сентябре", "октябре", "ноябре", "декабре"];
      const mName = (x) => NOM[Number(x.slice(5, 7)) - 1];
      const prevName = PREP[Number(pk.slice(5, 7)) - 1];
      const net = cm.i - cm.e;
      const cos = f.company ? 1 : state.companies.length;
      const accs = visibleBalances().length;
      box.innerHTML = `
        <div class="card stat"><div class="stat-label"><span class="stat-ico in">${I.inArrow}</span>Приход за ${esc(mName(k))}</div><div><div class="stat-value num">${money(cm.i)}</div><div class="stat-foot">в ${esc(prevName)}: ${money(pm.i)}</div></div></div>
        <div class="card stat"><div class="stat-label"><span class="stat-ico out">${I.outArrow}</span>Расход за ${esc(mName(k))}</div><div><div class="stat-value num">${money(cm.e)}</div><div class="stat-foot">в ${esc(prevName)}: ${money(pm.e)}</div></div></div>
        <div class="card stat"><div class="stat-label"><span class="stat-ico ac">${I.layers}</span>Итог месяца</div><div><div class="stat-value num ${net >= 0 ? "in-text" : "out-text"}">${net >= 0 ? "+" : "−"}${money(Math.abs(net))}</div><div class="stat-foot">${nf0.format(cm.n)} ${plural(cm.n, "операция", "операции", "операций")}</div></div></div>
        ${mode === "acc"
          ? `<div class="card stat"><div class="stat-label"><span class="stat-ico ac">${I.clock}</span>Последняя операция</div><div><div class="stat-value stat-small">${esc((accStats[f.account] || {}).last_op_date ? dayLabel(accStats[f.account].last_op_date) : "не было")}</div><div class="stat-foot">${nf0.format((accStats[f.account] || {}).operations || 0)} ${plural(Number((accStats[f.account] || {}).operations || 0), "операция", "операции", "операций")} за всё время</div></div></div>`
          : `<div class="card stat"><div class="stat-label"><span class="stat-ico ac">${I.building}</span>Предприятия</div><div><div class="stat-value num">${cos}</div><div class="stat-foot">${accs} ${plural(accs, "счёт", "счёта", "счетов")} в банке</div></div></div>`}`;
    }
    let chartResize = null;
    function renderChart(rows) {
      if (rows) monthsCache = rows;
      const box = $("#chart"); if (!box) return;
      if (!chartResize) { let t; chartResize = () => { clearTimeout(t); t = setTimeout(() => { if ($("#chart")) renderChart(); }, 150); }; window.addEventListener("resize", chartResize); }
      const map = new Map();
      monthsCache.filter((r) => (!f.company || r.company_code === f.company) && (!f.account || r.account === f.account) && r.currency === "UAH").forEach((r) => {
        const k = r.month.slice(0, 7); const v = map.get(k) || { i: 0, e: 0 };
        v.i += Number(r.income) || 0; v.e += Number(r.expense) || 0; map.set(k, v);
      });
      const months = []; let m = isoToday().slice(0, 7) + "-01";
      for (let k = 0; k < 12; k++) { months.unshift(m.slice(0, 7)); m = addDays(m, -1).slice(0, 7) + "-01"; }
      const data = months.map((k) => ({ k, ...(map.get(k) || { i: 0, e: 0 }) }));
      const max = Math.max(1, ...data.map((d) => Math.max(d.i, d.e)));
      const nice = niceMax(max);
      const W = Math.max(300, box.clientWidth), H = Math.max(160, box.clientHeight), pl = 52, pb = 26, pt = 8, cw = (W - pl) / data.length, bw = Math.max(4, Math.min(22, cw / 3.4));
      const y = (v) => pt + (H - pt - pb) * (1 - v / nice);
      const grid = [0, .25, .5, .75, 1].map((t) => `<line class="grid" x1="${pl}" x2="${W}" y1="${y(nice * t)}" y2="${y(nice * t)}"/><text class="axis" x="${pl - 8}" y="${y(nice * t) + 4}" text-anchor="end">${shortNum(nice * t)}</text>`).join("");
      const cols = data.map((d, i) => {
        const cx = pl + cw * i + cw / 2;
        const lab = new Date(d.k + "-15T12:00:00Z").toLocaleDateString("ru-RU", { month: "short", timeZone: "UTC" }).replace(".", "");
        return `<g class="col" data-i="${i}"><rect class="hit" x="${cx - cw / 2 + 2}" y="${pt}" width="${cw - 4}" height="${H - pt - pb}" rx="8"/>
          <rect class="bar-in" x="${cx - bw - 2}" y="${y(d.i)}" width="${bw}" height="${Math.max(0, H - pb - y(d.i))}" rx="${Math.min(6, bw / 2)}"/>
          <rect class="bar-out" x="${cx + 2}" y="${y(d.e)}" width="${bw}" height="${Math.max(0, H - pb - y(d.e))}" rx="${Math.min(6, bw / 2)}"/>
          <text class="axis" x="${cx}" y="${H - 6}" text-anchor="middle">${esc(lab)}</text></g>`;
      }).join("");
      box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Приход и расход по месяцам">${grid}${cols}</svg><div class="tip" id="tip"></div>`;
      const tip = $("#tip");
      $$(".col", box).forEach((g) => {
        const show = () => {
          const d = data[+g.dataset.i];
          const name = new Date(d.k + "-15T12:00:00Z").toLocaleDateString("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
          tip.innerHTML = `<b>${esc(name)}</b><br>Приход: ${money(d.i)} ₴<br>Расход: ${money(d.e)} ₴<br>Итог: ${d.i - d.e >= 0 ? "+" : "−"}${money(Math.abs(d.i - d.e))} ₴`;
          const r = g.getBoundingClientRect(), br = box.getBoundingClientRect();
          tip.style.left = Math.min(Math.max(r.left - br.left + r.width / 2, 90), br.width - 90) + "px";
          tip.style.top = "40px";
          tip.classList.add("show");
        };
        g.addEventListener("mouseenter", show);
        g.addEventListener("click", show);
        g.addEventListener("mouseleave", () => tip.classList.remove("show"));
      });
    }
    const niceMax = (v) => { const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };
    const shortNum = (v) => v >= 1e6 ? nf0.format(v / 1e6) + " млн" : v >= 1e3 ? nf0.format(v / 1e3) + " тыс" : nf0.format(v);
    const plural = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? b : c; };

    function activeAdv() { return [f.company, mode === "acc" ? "" : f.account, f.dir].filter(Boolean).length + (f.period === "custom" ? 1 : 0); }

    function renderFilters() {
      const box = $("#filters"); if (!box) return;
      const companies = state.companies;
      const accs = balances.filter((b) => !f.company || b.company_code === f.company);
      const n = activeAdv();
      box.classList.toggle("expanded", expanded);
      box.innerHTML = `
        <div class="filter-row">
          <div class="search">${I.search}<input class="input" id="q" type="search" placeholder="Поиск: контрагент, назначение, код" value="${esc(f.q)}" autocomplete="off"></div>
          <div class="seg" id="dir">${[["", "Все"], ["C", "Приход"], ["D", "Расход"]].map(([v, t]) => `<button type="button" data-v="${v}" class="${f.dir === v ? "on" : ""}">${t}</button>`).join("")}</div>
          <button class="btn filters-toggle" id="fToggle" type="button">${I.filter}Фильтры${n ? ` <span class="badge-count">${n}</span>` : ""}</button>
        </div>
        <div class="chips">${PERIODS.map(([v, t]) => `<button type="button" class="chip ${f.period === v ? "on" : ""}" data-p="${v}">${t}</button>`).join("")}</div>
        <div class="filter-row adv">
          ${companies.length > 1 && mode !== "acc" ? `<select class="select" id="company"><option value="">Все предприятия</option>${companies.map((c) => `<option value="${esc(c.code)}" ${f.company === c.code ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>` : ""}
          ${mode === "acc" ? "" : `<select class="select" id="account"><option value="">Все счета</option>${accs.map((b) => `<option value="${esc(b.account)}" ${f.account === b.account ? "selected" : ""}>${esc((b.account_name || "Счёт") + " · " + ibanTail(b.account))}</option>`).join("")}</select>`}
          <input class="date" type="date" id="from" value="${esc(f.from)}" aria-label="С даты">
          <span class="faint">—</span>
          <input class="date" type="date" id="to" value="${esc(f.to)}" aria-label="По дату">
          ${n || f.q ? `<button class="link-btn" id="reset" type="button">Сбросить</button>` : ""}
        </div>`;
      let t;
      $("#q").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { f.q = e.target.value.trim(); reload(); }, 300); };
      $$("#dir button").forEach((b) => b.onclick = () => { f.dir = b.dataset.v; renderFilters(); reload(); });
      $$(".chips .chip").forEach((b) => b.onclick = () => { applyPeriod(b.dataset.p); renderFilters(); reload(); });
      $("#fToggle").onclick = () => { expanded = !expanded; box.classList.toggle("expanded", expanded); };
      const co = $("#company"); if (co) co.onchange = (e) => { f.company = e.target.value; f.account = ""; renderHero(); renderStats(); renderAccounts(); renderChart(); renderFilters(); reload(); };
      const ac = $("#account"); if (ac) ac.onchange = (e) => { f.account = e.target.value; renderFilters(); reload(); };
      $("#from").onchange = (e) => { f.from = e.target.value; f.period = "custom"; renderFilters(); reload(); };
      $("#to").onchange = (e) => { f.to = e.target.value; f.period = "custom"; renderFilters(); reload(); };
      const r = $("#reset"); if (r) r.onclick = () => { Object.assign(f, { q: "", company: "", account: mode === "acc" ? f.account : "", dir: "" }); applyPeriod("30d"); renderHero(); renderStats(); renderAccounts(); renderChart(); renderFilters(); reload(); };
    }

    function queryParams() {
      const q = [];
      if (f.from) q.push(["op_date", "gte." + f.from]);
      if (f.to) q.push(["op_date", "lte." + f.to]);
      if (f.company) q.push(["company_code", "eq." + f.company]);
      if (f.account) q.push(["account", "eq." + f.account]);
      if (f.dir) q.push(["direction", "eq." + f.dir]);
      if (f.q) {
        const s = f.q.replace(/[",()\\*%]/g, " ").trim();
        if (s) q.push(["or", `(counterparty.ilike."*${s}*",purpose.ilike."*${s}*",counterparty_code.ilike."*${s}*")`]);
      }
      return q;
    }
    const LIST_COLS = "id,op_date,op_at,company,account,account_name,currency,direction,amount,income,expense,counterparty,counterparty_code,purpose,doc_number";

    async function reload(silent) {
      const id = ++reqId; page = 0;
      if (!silent) $("#ops").innerHTML = skeletonRows();
      const s = f.q.replace(/[",()\\*%]/g, " ").trim();
      try {
        const [list, sum] = await Promise.all([
          Api.select("site_operations", [["select", LIST_COLS], ...queryParams(), ["order", "op_at.desc.nullslast,id.desc"]], { range: [0, PAGE - 1] }),
          Api.rpc("site_operations_summary", { p_from: f.from || null, p_to: f.to || null, p_company: f.company || null, p_account: f.account || null, p_direction: f.dir || null, p_q: s || null })
        ]);
        if (id !== reqId) return;
        ops = list.data; total = sum.count;
        renderTotals(sum); renderOps();
      } catch (e) {
        if (id !== reqId) return;
        $("#ops").innerHTML = `<div class="empty"><div class="big">${I.x}</div><h3>Не удалось загрузить операции</h3><p>Проверьте интернет и обновите страницу.</p></div>`;
      }
    }
    async function more(btn) {
      if (loading) return; loading = true; btn.disabled = true; btn.textContent = "Загружаем…";
      const id = reqId; page++;
      try {
        const { data } = await Api.select("site_operations", [["select", LIST_COLS], ...queryParams(), ["order", "op_at.desc.nullslast,id.desc"]], { range: [page * PAGE, page * PAGE + PAGE - 1] });
        if (id === reqId) { ops = ops.concat(data); renderOps(); }
      } finally { loading = false; }
    }

    function renderTotals(s) {
      const net = Number(s.income) - Number(s.expense);
      $("#totals").innerHTML = `
        <div><div class="k">Приход</div><div class="v num">+${money(s.income)}</div></div>
        <div><div class="k">Расход</div><div class="v num">−${money(s.expense)}</div></div>
        <div><div class="k">Итог</div><div class="v num">${net >= 0 ? "+" : "−"}${money(Math.abs(net))}</div></div>
        <div><div class="k">Операций</div><div class="v num">${nf0.format(s.count)}</div></div>`;
      const v = $$("#totals .v"); v[0].classList.add("in-text"); v[1].classList.add("out-text");
    }

    function skeletonRows() {
      return Array.from({ length: 6 }, () => `<div class="op"><div class="sk op-ava"></div><div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div><div class="sk sk-sum"></div></div>`).join("");
    }

    function renderOps() {
      const box = $("#ops");
      if (!ops.length) {
        box.innerHTML = `<div class="empty"><div class="big">${I.search}</div><h3>Операций не нашлось</h3><p>Попробуйте другой период или уберите часть фильтров.</p></div>`;
        return;
      }
      const days = new Map();
      ops.forEach((o) => { const k = o.op_date; if (!days.has(k)) days.set(k, []); days.get(k).push(o); });
      let html = "";
      days.forEach((list, day) => {
        const net = list.reduce((s, o) => s + Number(o.income || 0) - Number(o.expense || 0), 0);
        html += `<div class="day-head"><span>${esc(dayLabel(day))}</span><span class="num">${net >= 0 ? "+" : "−"}${money(Math.abs(net))}</span></div>`;
        html += list.map((o) => {
          const inc = o.direction === "C";
          return `<button class="op" data-op="${esc(o.id)}">
            <div class="op-ava ${inc ? "in" : "out"}">${esc(initials(o.counterparty))}</div>
            <div class="op-main"><div class="op-name">${esc(o.counterparty || "Без контрагента")}</div><div class="op-purpose">${esc(o.purpose || "")}</div>
              <div class="op-meta"><span>${esc(o.account_name || "")} ${esc(ibanTail(o.account))}</span>${o.doc_number ? `<span>№ ${esc(o.doc_number)}</span>` : ""}</div></div>
            <div><div class="op-sum num ${inc ? "in" : ""}">${inc ? "+" : "−"}${money(o.amount)}<span class="cur">${esc(cur(o.currency))}</span></div><div class="op-time num">${esc(timeOf(o.op_at))}</div></div>
          </button>`;
        }).join("");
      });
      if (ops.length < total) html += `<div class="list-foot"><button class="btn" id="moreOps">Показать ещё · осталось ${nf0.format(total - ops.length)}</button></div>`;
      box.innerHTML = html;
      $$("[data-op]", box).forEach((el) => el.onclick = () => detail(el.dataset.op));
      const mb = $("#moreOps"); if (mb) mb.onclick = () => more(mb);
    }

    async function detail(id) {
      openDrawer(`<div class="d-hero"><div class="sk op-ava"></div><div class="sk sk-line"></div></div>`);
      try {
        const { data } = await Api.select("site_operations", [["select", "*"], ["id", "eq." + id]]);
        const o = data[0]; if (!o) { closeDrawer(); return; }
        const inc = o.direction === "C";
        const row = (k, v, copy) => v ? `<dl class="kv"><dt>${esc(k)}</dt><dd><span>${esc(v)}</span>${copy ? `<button class="copy" data-copy="${esc(v)}" title="Скопировать">${I.copy}</button>` : ""}</dd></dl>` : "";
        $("#drawerBody").innerHTML = `
          <div class="d-hero">
            <div class="op-ava ${inc ? "in" : "out"}">${esc(initials(o.counterparty))}</div>
            <div class="d-amount num ${inc ? "in" : ""}">${inc ? "+" : "−"}${money(o.amount)} ${esc(cur(o.currency))}</div>
            <div class="d-sub">${inc ? "Приход" : "Расход"} · ${esc(longDate(o.op_date))}${o.op_at ? ", " + esc(timeOf(o.op_at)) : ""}</div>
            ${o.purpose ? `<div class="d-purpose">${esc(o.purpose)}</div>` : ""}
          </div>
          <div class="d-section">Контрагент</div>
          ${row("Название", o.counterparty, true)}
          ${row("Код ЕДРПОУ / ИНН", o.counterparty_code, true)}
          ${row("Счёт", o.counterparty_account, true)}
          ${row("Банк", o.counterparty_bank)}
          <div class="d-section">Наш счёт</div>
          ${row("Предприятие", o.company)}
          ${row("Счёт", o.account, true)}
          ${row("Название счёта", o.account_name)}
          <div class="d-section">Документ</div>
          ${row("Номер", o.doc_number, true)}
          ${row("Сумма в гривнах", o.amount_uah != null && o.currency !== "UAH" ? money(o.amount_uah) + " ₴" : "")}
          ${row("Статус", o.status === "r" ? "Проведена" : o.status)}`;
        $$("[data-copy]", $("#drawerBody")).forEach((b) => b.onclick = () => copyText(b.dataset.copy));
      } catch (e) {
        $("#drawerBody").innerHTML = `<div class="empty"><h3>Не удалось открыть операцию</h3></div>`;
      }
    }

    async function exportCsv() {
      const btn = $("#exportBtn"); btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = I.download + "Готовим файл…";
      try {
        let rows = [], from = 0;
        while (from < 20000) {
          const { data } = await Api.select("site_operations", [["select", "*"], ...queryParams(), ["order", "op_at.asc.nullsfirst,id.asc"]], { range: [from, from + 999] });
          rows = rows.concat(data); if (data.length < 1000) break; from += 1000;
        }
        const cell = (v) => { let s = String(v == null ? "" : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
        const n2 = (v) => v == null ? "" : Number(v).toFixed(2).replace(".", ",");
        const head = ["Дата", "Время", "Предприятие", "Код предприятия", "Счёт", "Название счёта", "Контрагент", "Код контрагента", "Счёт контрагента", "Банк контрагента", "Назначение платежа", "Приход", "Расход", "Валюта", "Номер документа"];
        const lines = [head.map(cell).join(";")].concat(rows.map((o) => [
          o.op_date ? o.op_date.split("-").reverse().join(".") : "", timeOf(o.op_at), o.company, o.company_code, o.account, o.account_name,
          o.counterparty, o.counterparty_code, o.counterparty_account, o.counterparty_bank, o.purpose
        ].map(cell).concat([n2(o.income), n2(o.expense), cell(o.currency), cell(o.doc_number)]).join(";")));
        const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "vypiska_" + (f.account ? f.account.slice(-4) + "_" : "") + (f.from || "nachalo") + "_" + (f.to || isoToday()) + ".csv";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        toast("Файл готов: " + rows.length + " операций");
      } catch (e) { toast("Не получилось скачать"); }
      btn.disabled = false; btn.innerHTML = old;
    }

    return { render };
  })();

  /* ================= COMPANIES ================= */
  const Companies = {
    async render(main) {
      main.innerHTML = `<div class="page-head fade-in"><div><h1 class="page-title">Предприятия</h1><div class="page-sub">ФОП и ТОВ, подключённые к банку</div></div></div><div class="companies stagger" id="cos"></div>`;
      await loadCompanies();
      const list = state.companies;
      const cls = (s) => s === "работает" ? "ok" : s === "не проверен" ? "wait" : "bad";
      $("#cos").innerHTML = list.map((c) => `
        <div class="card co">
          <div class="co-top"><div class="acc-ico">${I.building}</div><div><div class="co-name">${esc(c.name)}</div><div class="co-code num">Код ${esc(c.code)}</div></div></div>
          <span class="status ${cls(c.token_status)}">${esc(c.token_status === "работает" ? "Банк подключён" : c.token_status === "не проверен" ? "Проверяем токен" : c.token_status === "нет токена" ? "Нет токена" : "Нужен новый токен")}</span>
          <div class="co-facts"><div><b class="num">${esc(c.accounts)}</b>счетов</div><div><b>${esc(ago(c.last_success_at))}</b>последняя загрузка</div></div>
          ${cls(c.token_status) === "bad" ? `<div class="hint">${I.key} Банк не принимает токен. Вставьте новый токен в Supabase: Integrations → Vault, секрет этого предприятия. Загрузка продолжится сама.</div>` : ""}
        </div>`).join("") || `<div class="card empty"><div class="big">${I.building}</div><h3>Предприятий пока нет</h3><p>Предприятие появится, когда для него добавят токен банка.</p></div>`;
    }
  };

  /* ================= USERS (owner only) ================= */
  const Users = (() => {
    let list = [], tab = "pending", touched = 0;
    const TABS = [["pending", "Заявки"], ["active", "Активные"], ["off", "Отключённые"]];
    const inTab = (u, t) => t === "off" ? (u.status === "rejected" || u.status === "disabled") : u.status === t;
    const signupLink = () => location.origin + location.pathname + "#/register";
    const myId = () => Api.user && Api.user.id;
    const badge = (n) => $$("[data-users-badge]").forEach((b) => { b.textContent = n; b.classList.toggle("hidden", !n); });

    async function load() {
      const { data } = await Api.select("app_users", [["select", "user_id,full_name,email,phone,comment,status,role,sections,requested_sections,created_at,decided_at"], ["order", "created_at.desc"]]);
      list = data || [];
      badge(list.filter((u) => u.status === "pending").length);
    }
    async function count() { try { await load(); } catch (_) { /* badge stays hidden */ } }

    const when = (ts) => ts ? new Date(ts).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: KYIV }) : "";
    const tags = (arr) => permList(arr).map((n) => `<span class="ptag">${esc(n)}</span>`).join("") || `<span class="muted">ничего</span>`;
    const same = (a, b) => (a || []).slice().sort().join(",") === (b || []).slice().sort().join(",");

    function card(u) {
      const self = u.user_id === myId();
      const owner = u.role === "owner";
      const st = { pending: ["wait", "Ждёт решения"], active: ["ok", "Доступ открыт"], rejected: ["bad", "Отклонена"], disabled: ["bad", "Отключён"] }[u.status] || ["wait", u.status];
      const uid = esc(u.user_id);
      const start = u.status === "active" ? u.sections : (u.sections && u.sections.length ? u.sections : u.requested_sections);
      let body = "";
      if (owner) body = `<div class="u-self">${I.sparkle} ${self ? "Это вы. " : ""}Владелец, полный доступ ко всему</div>`;
      else {
        const btns = u.status === "pending"
          ? `<button class="btn btn-primary" data-do="approve" data-id="${uid}">${I.check}Одобрить</button><button class="btn" data-do="reject" data-id="${uid}">Отклонить</button>`
          : u.status === "active"
            ? `<button class="btn btn-primary" data-do="save" data-id="${uid}" disabled>Сохранить доступ</button><button class="btn btn-danger" data-do="disable" data-id="${uid}">Отключить</button>`
            : `<button class="btn btn-primary" data-do="enable" data-id="${uid}">${I.check}Открыть доступ</button>`;
        body = `${u.status === "pending" ? `<div class="u-asked"><span>Просит</span><div class="ptags">${tags(u.requested_sections)}</div></div>` : ""}
          <details class="u-edit"${u.status === "pending" ? " open" : ""}><summary>${u.status === "active" ? "Разделы: " + esc(permList(u.sections).join(", ") || "не отмечены") : "Какие разделы открыть"}</summary>${picker(u.user_id, start, true)}</details>
          <div class="u-actions">${btns}</div>`;
      }
      return `<div class="card u-card" data-card="${uid}">
        <div class="u-top">
          <div class="avatar u-ava">${esc(initials(u.full_name || u.email))}</div>
          <div class="u-id"><div class="u-name">${esc(u.full_name || "Без имени")}</div><div class="u-mail">${plainEmail(u.email)}</div></div>
          <span class="status ${st[0]}">${esc(st[1])}</span>
        </div>
        <div class="u-facts">
          ${u.phone ? `<div><span>Телефон</span><b class="num">${esc(u.phone)}</b></div>` : ""}
          <div><span>Заявка</span><b>${esc(when(u.created_at))}</b></div>
        </div>
        ${u.comment ? `<div class="u-comment">${esc(u.comment)}</div>` : ""}
        ${body}
      </div>`;
    }
    function draw() {
      const shown = list.filter((u) => inTab(u, tab));
      const counts = Object.fromEntries(TABS.map(([t]) => [t, list.filter((u) => inTab(u, t)).length]));
      $("#uTabs").innerHTML = TABS.map(([t, n]) => `<button type="button" data-tab="${t}" class="${t === tab ? "on" : ""}">${n}${counts[t] ? ` <span class="u-cnt">${counts[t]}</span>` : ""}</button>`).join("");
      const empty = { pending: ["Новых заявок нет", "Отправьте человеку ссылку выше. Его заявка появится здесь."], active: ["Пока никого", "Одобренные пользователи появятся здесь."], off: ["Пусто", "Здесь будут отклонённые заявки и отключённые пользователи."] }[tab];
      $("#uList").innerHTML = shown.map(card).join("") || `<div class="card empty"><div class="big">${I.users}</div><h3>${esc(empty[0])}</h3><p>${esc(empty[1])}</p></div>`;
      $$("[data-picker]", $("#uList")).forEach((el) => {
        const u = list.find((x) => x.user_id === el.dataset.picker);
        const save = $(`[data-do="save"][data-id="${CSS.escape(el.dataset.picker)}"]`);
        wirePicker(el, (v) => { if (save && u) save.disabled = same(v, u.sections); });
      });
    }
    async function act(btn) {
      const id = btn.dataset.id, what = btn.dataset.do;
      const u = list.find((x) => x.user_id === id);
      if (!u) return;
      const el = $(`[data-picker="${CSS.escape(id)}"]`);
      const secs = el ? pickerValue(el) : u.sections;
      const who = u.full_name || u.email;
      let body = null, done = "";
      if (what === "approve" || what === "enable" || what === "save") {
        if (!secs.length) { toast("Отметьте хотя бы один раздел"); return; }
        body = { status: "active", sections: secs };
        done = what === "save" ? "Доступ сохранён" : "Доступ открыт: " + who;
      }
      if (what === "reject") { if (!confirm("Отклонить заявку: " + who + "?")) return; body = { status: "rejected" }; done = "Заявка отклонена"; }
      if (what === "disable") { if (!confirm("Отключить доступ: " + who + "? Человек сразу перестанет видеть данные.")) return; body = { status: "disabled" }; done = "Доступ отключён"; }
      if (!body) return;
      btn.disabled = true;
      try {
        const saved = await Api.patch("app_users", [["user_id", "eq." + id]], body);
        if (!saved || !saved.length) throw new Error("not_allowed");
        await load(); draw(); toast(done);
      } catch (_) {
        toast("Не получилось сохранить. Обновите страницу.");
        btn.disabled = false;
      }
    }
    async function render(main) {
      main.innerHTML = `
        <div class="page-head fade-in"><div><h1 class="page-title">Пользователи</h1><div class="page-sub">Заявки на доступ и разделы сотрудников</div></div></div>
        <div class="card invite fade-in">
          <div class="acc-ico">${I.handshake}</div>
          <div class="invite-txt"><b>Ссылка для новых сотрудников</b><span>Человек открывает её, отмечает нужные разделы и ждёт, пока вы откроете доступ. До этого он не видит никаких данных.</span>
          <code class="invite-link">${esc(signupLink())}</code></div>
          <button class="btn btn-primary" id="copyLink">${I.copy}Копировать</button>
        </div>
        <div class="seg u-tabs fade-in" id="uTabs" role="tablist"></div>
        <div class="u-list stagger" id="uList"><div class="card sk sk-line"></div><div class="card sk sk-line"></div></div>`;
      $("#copyLink").onclick = () => copyText(signupLink());
      $("#uTabs").onclick = (e) => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; draw(); } };
      $("#uList").onclick = (e) => { touched = Date.now(); const b = e.target.closest("[data-do]"); if (b) act(b); };
      try { await load(); draw(); }
      catch (_) { $("#uList").innerHTML = `<div class="card empty"><div class="big">${I.users}</div><h3>Не получилось загрузить</h3><p>Проверьте интернет и обновите страницу.</p></div>`; }
      // Refresh the list every minute, but never while the owner is ticking boxes.
      pageTimer = setInterval(async () => {
        if (state.route !== "users" || Date.now() - touched < 120000) return;
        try { await load(); draw(); } catch (_) { /* next tick */ }
      }, 60000);
    }
    return { render, count };
  })();

  boot();
})();
