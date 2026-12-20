/* Безопасность (Оля, 20.12.2026: «хочу свою систему безопасности, чтоб охраняла наши данные»).
   Видит только владелец. Тревоги, журнал входов, журнал обращений в Приват, ночная проверка базы и GitHub,
   устройства и код с телефона. Данные дают функции базы security_*; сайт ничего не меняет, кроме «прочитано»,
   «проверить сейчас» и включения уведомлений на этот телефон. */
(function () {
  let ctx = null, data = null, tab = "alerts", timer = null;
  const tr = (r, u, e) => ctx.lang === "uk" ? u : ctx.lang === "en" ? e : r;
  const $ = (s) => ctx.main.querySelector(s);
  const $$ = (s) => Array.from(ctx.main.querySelectorAll(s));
  const ic = (p) => `<svg class="i" viewBox="0 0 24 24">${p}</svg>`;
  const IC = {
    shield: ic('<path d="M12 3 4 6v6c0 4.6 3.4 8.4 8 9 4.6-.6 8-4.4 8-9V6z"/>'),
    ok: ic('<path d="M12 3 4 6v6c0 4.6 3.4 8.4 8 9 4.6-.6 8-4.4 8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),
    warn: ic('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>'),
    door: ic('<path d="M14 3H6v18h8"/><path d="M10 12h10M17 9l3 3-3 3"/>'),
    bank: ic('<path d="M3 10h18L12 4z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>'),
    phone: ic('<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>'),
    bell: ic('<path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>'),
    redo: ic('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>')
  };
  const KF = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const when = (ts) => { if (!ts) return ""; const p = {}; KF().formatToParts(new Date(ts)).forEach((x) => { p[x.type] = x.value; }); return `${p.day}.${p.month} ${p.hour}:${p.minute}`; };
  const hourOf = (ts) => { const p = {}; KF().formatToParts(new Date(ts)).forEach((x) => { p[x.type] = x.value; }); return p.hour; };
  const esc = (s) => ctx.esc(s == null ? "" : String(s));
  const num = (n) => Number(n || 0).toLocaleString("ru-RU");
  const KIND = () => ({
    schedule: tr("Выписки по расписанию", "Виписки за розкладом", "Scheduled statements"),
    balance: tr("Проверка остатков", "Перевірка залишків", "Balance check"),
    pay: tr("Платёж", "Платіж", "Payment"),
    pay_status: tr("Статус платежа", "Статус платежу", "Payment status"),
    refresh: tr("«Обновить» вручную", "«Оновити» вручну", "Manual refresh"),
    accounts: tr("Поиск счетов", "Пошук рахунків", "Account search"),
    other: tr("Непонятное", "Незрозуміле", "Unknown")
  });

  async function load() {
    data = await ctx.Api.rpc("security_overview", { p: { days: 30 } });
    try { const m = await ctx.Api.rpc("security_mfa_list"); if (Array.isArray(m)) data.mfa = m; } catch (_) {}
    const n = (data && data.unseen) || 0;
    document.querySelectorAll("[data-sec-badge]").forEach((b) => { b.textContent = n; b.classList.toggle("hidden", !n); });
  }

  function tiles() {
    const d = data, items = (d.check && d.check.items) || [];
    const red = items.filter((i) => i.ok === false && (i.level || "red") === "red").length;
    const yel = items.filter((i) => i.ok === false && i.level === "yellow").length;
    const wk = Date.now() - 7 * 864e5;
    const lg = d.logins.filter((l) => new Date(l.at) > wk);
    const nw = lg.filter((l) => l.new).length;
    const mOn = d.mfa.filter((m) => m.on).length;
    const unseen = d.unseen || 0;
    const t = (cls, icon, head, big, small, go) => `<button type="button" class="sec-tile ${cls}" data-go="${go}">${icon}<span class="sec-tt"><b>${head}</b><span class="sec-big">${big}</span><span class="sec-sm">${small}</span></span></button>`;
    return `<div class="sec-tiles">
      ${t(unseen ? "bad" : "good", unseen ? IC.warn : IC.ok, tr("Тревоги", "Тривоги", "Alerts"), unseen ? num(unseen) + " " + tr("новых", "нових", "new") : tr("нет новых", "немає нових", "none new"), tr("всего за 30 дней: ", "усього за 30 днів: ", "30 days: ") + num(d.alerts.length), "alerts")}
      ${t(nw ? "mid" : "good", IC.door, tr("Входы за неделю", "Входи за тиждень", "Sign-ins, 7 days"), num(lg.length), nw ? tr("новых устройств: ", "нових пристроїв: ", "new devices: ") + nw : tr("все устройства знакомые", "усі пристрої знайомі", "all devices known"), "logins")}
      ${t(d.check ? (red ? "bad" : yel ? "mid" : "good") : "mid", red ? IC.warn : IC.ok, tr("Ночная проверка", "Нічна перевірка", "Night check"), d.check ? (red ? red + " " + tr("проблем", "проблем", "problems") : tr("всё в порядке", "усе гаразд", "all good")) : tr("ещё не было", "ще не було", "not yet"), d.check ? when(d.check.at) : "", "check")}
      ${t("good", IC.bank, tr("Приват за час", "Приват за годину", "Privat, last hour"), num(d.bank_hour), tr("за сутки: ", "за добу: ", "24 h: ") + num(d.bank_day), "bank")}
      ${t(mOn ? "good" : "mid", IC.phone, tr("Код с телефона", "Код з телефону", "Phone code"), mOn + " " + tr("из", "з", "of") + " " + d.mfa.length, tr("обязателен для всех", "обов'язковий для всіх", "required for all"), "devices")}
    </div>`;
  }

  function alertsView() {
    const a = data.alerts;
    if (!a.length) return `<div class="sec-none">${IC.ok}<span>${tr("Тревог не было. Если что-то случится, тревога появится здесь и придёт на телефон.", "Тривог не було. Якщо щось станеться, тривога з'явиться тут і прийде на телефон.", "No alerts yet.")}</span></div>`;
    return `<div class="sec-list">${a.map((x) => `<div class="sec-al ${x.level === "yellow" ? "mid" : "bad"}${x.seen ? " seen" : ""}" data-al="${x.id}">
        <span class="sec-dot"></span>
        <div class="sec-alt"><b>${esc(x.title)}</b><span>${esc(x.body)}</span></div>
        <div class="sec-alm"><span>${when(x.at)}</span>${x.seen ? `<i>${tr("прочитано", "прочитано", "read")}</i>` : `<button type="button" class="btn btn-sm" data-seen="${x.id}">${tr("Прочитано", "Прочитано", "Read")}</button>`}</div>
      </div>`).join("")}</div>`;
  }

  function loginsView() {
    const l = data.logins;
    if (!l.length) return `<div class="sec-none">${tr("Входов за 30 дней нет", "Входів за 30 днів немає", "No sign-ins")}</div>`;
    return `<div class="tbl-wrap"><table class="sec-tbl"><thead><tr><th>${tr("Когда", "Коли", "When")}</th><th>${tr("Кто", "Хто", "Who")}</th><th>${tr("Устройство", "Пристрій", "Device")}</th><th>${tr("Откуда", "Звідки", "Where")}</th></tr></thead><tbody>
      ${l.map((x) => `<tr class="${x.alert ? "flag" : ""}"><td class="nw">${when(x.at)}</td><td>${esc(x.who)}</td><td>${esc(x.device)}${x.new ? ` <em class="sec-new">${tr("новое", "нове", "new")}</em>` : ""}</td><td class="sec-ip">${esc(x.country || tr("страна не известна", "країна невідома", "unknown"))}${x.ip ? `<span>${esc(x.ip)}</span>` : ""}</td></tr>`).join("")}
    </tbody></table></div>`;
  }

  function bankView() {
    const d = data, K = KIND();
    const hours = d.bank_hours || [], max = Math.max(1, ...hours.map((h) => h.n));
    const kinds = Object.entries(d.bank_kinds || {}).sort((a, b) => b[1] - a[1]);
    const since = d.bank_since && (Date.now() - new Date(d.bank_since) < 864e5) ? `<div class="sec-note">${tr("Журнал ведётся с ", "Журнал ведеться з ", "Kept since ")}${when(d.bank_since)}</div>` : "";
    const last = (d.bank_last || []).filter((b) => b.what !== "schedule").slice(0, 40);
    return `${since}
      <div class="sec-bars" title="${tr("Обращения в Приват по часам за сутки", "Звернення до Привату по годинах за добу", "Requests per hour")}">${hours.map((h) => `<span class="sec-bar" data-h="${Math.round((h.n / max) * 100)}" title="${hourOf(h.h)}:00 — ${num(h.n)}"><i></i><em>${hourOf(h.h)}</em></span>`).join("")}</div>
      <div class="sec-kinds">${kinds.map(([k, n]) => `<span class="${k === "other" ? "bad" : ""}">${esc(K[k] || k)} <b>${num(n)}</b></span>`).join("") || tr("За сутки обращений не было", "За добу звернень не було", "No requests")}</div>
      <div class="sec-cap">${tr("Кроме выписок: платежи, ручное обновление, проверки", "Крім виписок: платежі, ручне оновлення, перевірки", "Besides statements")}</div>
      ${last.length ? `<div class="tbl-wrap"><table class="sec-tbl"><tbody>${last.map((b) => `<tr class="${b.what === "other" ? "flag" : ""}"><td class="nw">${when(b.at)}</td><td>${esc(K[b.what] || b.what)}</td><td>${esc(b.org)}</td><td>${esc(b.who || tr("по расписанию", "за розкладом", "schedule"))}</td></tr>`).join("")}</tbody></table></div>` : `<div class="sec-none">${tr("Только выписки по расписанию", "Лише виписки за розкладом", "Only scheduled statements")}</div>`}
      ${(d.bank_errors || []).length ? `<div class="sec-cap">${tr("Ошибки банка за сутки", "Помилки банку за добу", "Bank errors, 24 h")}</div><div class="tbl-wrap"><table class="sec-tbl"><tbody>${d.bank_errors.map((e) => `<tr><td class="nw">${when(e.at)}</td><td>${esc(e.org)}</td><td class="sec-ip">${esc(e.error)}<span>${tr("попыток: ", "спроб: ", "tries: ")}${e.tries}</span></td></tr>`).join("")}</tbody></table></div>` : ""}`;
  }

  function checkView() {
    const c = data.check;
    const wait = data.check_waiting ? `<div class="sec-note">${tr("Проверка запущена, результат через пару минут", "Перевірку запущено, результат за кілька хвилин", "Check started, results in a couple of minutes")}</div>` : "";
    if (!c) return wait + `<div class="sec-none">${tr("Проверки ещё не было", "Перевірки ще не було", "No check yet")}</div>`;
    return `${wait}<div class="sec-cap">${tr("Последняя: ", "Остання: ", "Last: ")}${when(c.at)} · ${tr("каждую ночь в 03:40", "щоночі о 03:40", "every night at 03:40")}</div>
      <div class="sec-list">${c.items.map((i) => {
        const st = i.ok === true ? "good" : i.ok === false ? (i.level === "yellow" ? "mid" : "bad") : "mid";
        return `<div class="sec-ck ${st}"><span class="sec-dot"></span><b>${esc(i.name)}</b><span>${esc(i.note)}</span></div>`;
      }).join("")}</div>
      <div class="sec-note">${tr("Открытые таблицы на Google Диске сайт не проверяет: это можно попросить меня отдельно.", "Відкриті таблиці на Google Диску сайт не перевіряє: це можна попросити мене окремо.", "Google Drive sharing is not checked by the site.")}</div>`;
  }

  function devicesView() {
    const d = data;
    const by = new Map();
    d.devices.forEach((x) => { if (!by.has(x.who)) by.set(x.who, []); by.get(x.who).push(x); });
    return `<div class="sec-cap">${tr("Код с телефона при входе", "Код з телефону під час входу", "Phone code at sign-in")}</div>
      <div class="sec-mfa">${d.mfa.map((m) => `<span class="${m.on ? "on" : ""}">${esc(m.who)} <b>${m.on ? tr("настроен", "налаштовано", "set up") : tr("ещё нет", "ще ні", "not yet")}</b>${m.on && m.id ? `<button type="button" class="link-btn" data-mreset="${esc(m.id)}" data-mwho="${esc(m.who)}">${tr("Сбросить", "Скинути", "Reset")}</button>` : ""}</span>`).join("")}</div>
      <div class="sec-note">${tr("Код обязателен для всех: у кого его нет, сайт при входе попросит настроить. Новый или потерянный телефон: нажмите «Сбросить», и при следующем входе сайт попросит настроить код заново.", "Код обов'язковий для всіх: у кого його немає, сайт під час входу попросить налаштувати. Новий або загублений телефон: натисніть «Скинути», і під час наступного входу сайт попросить налаштувати код знову.", "The code is required for everyone. New or lost phone: press Reset.")}</div>
      <div class="sec-cap">${tr("Знакомые устройства", "Знайомі пристрої", "Known devices")}</div>
      <div class="tbl-wrap"><table class="sec-tbl"><tbody>${[...by.entries()].map(([who, list]) => list.map((x, i) => `<tr><td>${i ? "" : esc(who)}</td><td>${esc(x.device)}</td><td class="nw sec-ip">${when(x.last)}<span>${tr("с ", "з ", "since ")}${when(x.first)}</span></td></tr>`).join("")).join("")}</tbody></table></div>`;
  }

  const pushOk = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const iosNeedsHome = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) && !(navigator.standalone || matchMedia("(display-mode: standalone)").matches);
  const keyBytes = (s) => { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  async function mySub() { if (!pushOk()) return null; const reg = await navigator.serviceWorker.getRegistration(); return reg ? reg.pushManager.getSubscription() : null; }
  async function drawPush() {
    const box = $("#secPush"); if (!box) return;
    let on = false; try { on = pushOk() && Notification.permission === "granted" && !!(await mySub()); } catch (_) {}
    if (on && data.owner_push) { box.classList.add("hidden"); return; }
    box.innerHTML = iosNeedsHome()
      ? `${IC.bell}<span>${tr("Чтобы тревоги приходили на iPhone: в Safari «Поделиться» → «На экран Домой», откройте сайт оттуда и включите здесь", "Щоб тривоги приходили на iPhone: у Safari «Поділитися» → «На екран Додому», відкрийте сайт звідти й увімкніть тут", "For alerts on iPhone: Share → Add to Home Screen, open from there")}</span>`
      : !pushOk() ? `${IC.bell}<span>${tr("Этот браузер не умеет уведомления. Тревоги видны здесь.", "Цей браузер не вміє сповіщень. Тривоги видно тут.", "This browser has no notifications.")}</span>`
      : Notification.permission === "denied" ? `${IC.bell}<span>${tr("Уведомления для сайта запрещены в настройках браузера", "Сповіщення для сайту заборонені в налаштуваннях браузера", "Notifications are blocked in the browser")}</span>`
      : `${IC.bell}<span>${tr("Тревоги на этот телефон пока не приходят", "Тривоги на цей телефон поки не приходять", "Alerts don't reach this device yet")}</span><button type="button" class="btn btn-sm btn-primary" id="secPushOn">${tr("Включить", "Увімкнути", "Turn on")}</button>`;
    box.classList.remove("hidden");
    const b = $("#secPushOn");
    if (b) b.onclick = async () => {
      b.disabled = true;
      try {
        if ((await Notification.requestPermission()) !== "granted") { drawPush(); return; }
        const reg = await navigator.serviceWorker.register("sw.js");
        await navigator.serviceWorker.ready;
        const k = await ctx.Api.fn("chat-push", { key: true });
        if (!k || !k.key) throw new Error("no_key");
        let sub = await reg.pushManager.getSubscription();
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.key) });
        const j = sub.toJSON();
        await ctx.Api.rpc("chat_push_save", { p: { endpoint: j.endpoint, keys: j.keys } });
        data.owner_push = true;
        ctx.toast(tr("Тревоги будут приходить на этот телефон", "Тривоги приходитимуть на цей телефон", "Alerts will come to this device"));
      } catch (_) { ctx.toast(tr("Не получилось включить. Попробуйте ещё раз.", "Не вдалося увімкнути. Спробуйте ще раз.", "Couldn't turn on")); }
      drawPush();
    };
  }

  function draw() {
    const views = { alerts: alertsView, logins: loginsView, bank: bankView, check: checkView, devices: devicesView };
    const names = { alerts: tr("Тревоги", "Тривоги", "Alerts"), logins: tr("Входы", "Входи", "Sign-ins"), bank: tr("Приват", "Приват", "Privat"), check: tr("Проверка", "Перевірка", "Check"), devices: tr("Устройства", "Пристрої", "Devices") };
    $("#secTiles").innerHTML = tiles();
    $("#secTabs").innerHTML = Object.keys(views).map((k) => `<button type="button" data-tab="${k}" class="${k === tab ? "on" : ""}">${names[k]}${k === "alerts" && data.unseen ? ` <b class="sec-tn">${data.unseen}</b>` : ""}</button>`).join("");
    $("#secBody").innerHTML = views[tab]();
    $("#secAll").classList.toggle("hidden", !data.unseen);
    $$(".sec-bar").forEach((b) => { const i = b.querySelector("i"); if (i) i.style.height = Math.max(3, Number(b.dataset.h) || 0) + "%"; });
    $$("[data-tab]").forEach((b) => b.onclick = () => { tab = b.dataset.tab; draw(); });
    $$("[data-go]").forEach((b) => b.onclick = () => { tab = b.dataset.go; draw(); });
    $$("[data-seen]").forEach((b) => b.onclick = async (e) => {
      e.stopPropagation(); b.disabled = true;
      try { await ctx.Api.rpc("security_seen", { p: { id: Number(b.dataset.seen) } }); await load(); draw(); } catch (_) { b.disabled = false; }
    });
    $$("[data-al]").forEach((r) => r.onclick = () => r.classList.toggle("open"));
    $$("[data-mreset]").forEach((b) => b.onclick = async () => {
      if (!confirm(tr("Сбросить код с телефона: ", "Скинути код з телефону: ", "Reset the phone code: ") + b.dataset.mwho + "? " + tr("При следующем входе сайт попросит настроить его заново.", "Під час наступного входу сайт попросить налаштувати його знову.", "The next sign-in will ask to set it up again."))) return;
      b.disabled = true;
      try { await ctx.Api.rpc("security_mfa_reset", { p: { user_id: b.dataset.mreset } }); ctx.toast(tr("Код сброшен", "Код скинуто", "Code reset")); await load(); draw(); }
      catch (_) { ctx.toast(tr("Не получилось сбросить", "Не вдалося скинути", "Couldn't reset")); b.disabled = false; }
    });
    drawPush();
  }

  window.adonaiSecurity = async function (main, opts) {
    ctx = { main, ...opts };
    clearInterval(timer);
    main.innerHTML = `<div class="page-head fade-in sec-head"><div><h1 class="page-title">${tr("Безопасность", "Безпека", "Security")}</h1>
        <div class="page-sub">${tr("Сайт сам следит за входами, базой, GitHub и Приватом и сообщает о подозрительном", "Сайт сам стежить за входами, базою, GitHub і Приватом і повідомляє про підозріле", "The site watches sign-ins, the database, GitHub and Privat")}</div></div>
        <div class="sec-acts"><button type="button" class="btn btn-sm hidden" id="secAll">${tr("Прочитать все", "Прочитати всі", "Mark all read")}</button>
        <button type="button" class="btn btn-sm" id="secNow">${IC.redo}${tr("Проверить сейчас", "Перевірити зараз", "Check now")}</button></div></div>
      <div class="sec-push hidden" id="secPush"></div>
      <div id="secTiles"></div>
      <div class="seg sec-tabs" id="secTabs"></div>
      <div class="card sec-card" id="secBody"><div class="sec-none">${tr("Загружаю…", "Завантажую…", "Loading…")}</div></div>`;
    $("#secNow").onclick = async () => {
      const b = $("#secNow"); b.disabled = true;
      try { await ctx.Api.rpc("security_check_now"); ctx.toast(tr("Проверка запущена, результат через пару минут", "Перевірку запущено, результат за кілька хвилин", "Check started")); tab = "check"; await load(); draw(); }
      catch (_) { ctx.toast(tr("Не получилось запустить", "Не вдалося запустити", "Couldn't start")); }
      b.disabled = false;
    };
    $("#secAll").onclick = async () => { try { await ctx.Api.rpc("security_seen", { p: {} }); await load(); draw(); } catch (_) {} };
    try { await load(); } catch (_) { $("#secBody").innerHTML = `<div class="sec-none">${tr("Не получилось загрузить", "Не вдалося завантажити", "Couldn't load")}</div>`; return; }
    if (location.hash === "#/security" && data.unseen) tab = "alerts";
    draw();
    timer = setInterval(async () => {
      if (ctx.route() !== "security") { clearInterval(timer); return; }
      if (document.visibilityState !== "visible") return;
      try { await load(); draw(); } catch (_) {}
    }, 60000);
  };
  // For the menu badge: unseen alerts (0 for everyone but the owner).
  window.adonaiSecurityBadge = async function (Api) { try { return (await Api.rpc("security_badge")) || 0; } catch (_) { return 0; } };
})();
