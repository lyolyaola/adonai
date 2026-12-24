/* Безопасность (Оля, 20.12.2026: «хочу свою систему безопасности, чтоб охраняла наши данные»).
   Видит только владелец. Тревоги, журнал входов, журнал обращений в Приват, ночная проверка базы и GitHub,
   устройства и код с телефона. Данные дают функции базы security_*; сайт ничего не меняет, кроме «прочитано»,
   «проверить сейчас» и включения уведомлений на этот телефон. */
(function () {
  let ctx = null, data = null, tab = "alerts", timer = null, inspKey = "";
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
    payroll: tr("Зарплатные ведомости", "Зарплатні відомості", "Payroll sheets"),
    other: tr("Непонятное", "Незрозуміле", "Unknown")
  });

  async function load() {
    data = await ctx.Api.rpc("security_overview", { p: { days: 30 } });
    data.code = { required: false, devices: [] };
    try { const c = await ctx.Api.rpc("security_devices_list"); if (c) data.code = c; } catch (_) {}
    data.insp = null; try { data.insp = await ctx.Api.rpc("inspector_access", { p: { action: "state" } }); } catch (_) {}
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
    const req = !!d.code.required;
    const unseen = d.unseen || 0;
    const t = (cls, icon, head, big, small, go) => `<button type="button" class="sec-tile ${cls}" data-go="${go}">${icon}<span class="sec-tt"><b>${head}</b><span class="sec-big">${big}</span><span class="sec-sm">${small}</span></span></button>`;
    return `<div class="sec-tiles">
      ${t(unseen ? "bad" : "good", unseen ? IC.warn : IC.ok, tr("Тревоги", "Тривоги", "Alerts"), unseen ? num(unseen) + " " + tr("новых", "нових", "new") : tr("нет новых", "немає нових", "none new"), tr("всего за 30 дней: ", "усього за 30 днів: ", "30 days: ") + num(d.alerts.length), "alerts")}
      ${t(nw ? "mid" : "good", IC.door, tr("Входы за неделю", "Входи за тиждень", "Sign-ins, 7 days"), num(lg.length), nw ? tr("новых устройств: ", "нових пристроїв: ", "new devices: ") + nw : tr("все устройства знакомые", "усі пристрої знайомі", "all devices known"), "logins")}
      ${t(d.check ? (red ? "bad" : yel ? "mid" : "good") : "mid", red ? IC.warn : IC.ok, tr("Ночная проверка", "Нічна перевірка", "Night check"), d.check ? (red ? red + " " + tr("проблем", "проблем", "problems") : tr("всё в порядке", "усе гаразд", "all good")) : tr("ещё не было", "ще не було", "not yet"), d.check ? when(d.check.at) : "", "check")}
      ${t("good", IC.bank, tr("Приват за час", "Приват за годину", "Privat, last hour"), num(d.bank_hour), tr("за сутки: ", "за добу: ", "24 h: ") + num(d.bank_day), "bank")}
      ${t(req ? "good" : "mid", IC.phone, tr("Код из письма", "Код з листа", "Code by mail"), req ? tr("включён", "увімкнено", "on") : tr("выключен", "вимкнено", "off"), tr("запомнено устройств: ", "запам'ятовано пристроїв: ", "devices remembered: ") + d.code.devices.length, "devices")}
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
      <div class="sec-note">${tr("Открытые таблицы на Google Диске сайт не проверяет: это можно попросить меня отдельно.", "Відкриті таблиці на Google Диску сайт не перевіряє: це можна попросити мене окремо.", "Google Drive sharing is not checked by the site.")}</div>${inspView()}`;
  }

  // Внешний проверяющий (Gemini): видит только счётчики. Ключ показывается один раз и на сайте не хранится.
  function inspView() {
    const s = data.insp; if (!s) return "";
    const cap = `<div class="sec-cap">${tr("Gemini: только счётчики", "Gemini: лише лічильники", "Gemini: counters only")}</div>`;
    if (inspKey) return `${cap}<div class="sec-code"><b>${tr("Ключ для Gemini. Он показан один раз", "Ключ для Gemini. Його показано один раз", "Key for Gemini, shown once")}</b>
        <span>${tr("Вставьте его только в настройки Gemini. В чат и письма не отправляйте.", "Вставте його лише в налаштування Gemini. У чат і листи не надсилайте.", "Paste it only into Gemini's settings, never into a chat or a letter.")}</span>
        <div class="sec-code-row insp-row"><input class="input" id="inspKeyIn" type="password" readonly value="${esc(inspKey)}"><button type="button" class="btn btn-sm btn-primary" id="inspCopy">${tr("Копировать", "Копіювати", "Copy")}</button><button type="button" class="btn btn-sm" id="inspDone">${tr("Готово", "Готово", "Done")}</button></div></div>`;
    return `${cap}<div class="sec-ck ${s.on ? "good" : ""}"><span class="sec-dot"></span><b>${s.on ? tr("Включён до ", "Увімкнено до ", "On until ") + when(s.until) : tr("Выключен", "Вимкнено", "Off")}</b>
      <span>${s.on ? (s.last_used_at ? tr("заходил ", "заходив ", "last visit ") + when(s.last_used_at) : tr("ещё не заходил", "ще не заходив", "no visits yet")) + (s.denied_24h ? " · " + tr("отказов за сутки: ", "відмов за добу: ", "refused, 24 h: ") + num(s.denied_24h) : "")
        : tr("имён, сумм и документов он не видит и ничего не меняет", "імен, сум і документів він не бачить і нічого не змінює", "sees no names, sums or documents and changes nothing")}
      <button type="button" class="link-btn" id="${s.on ? "inspOff" : "inspOn"}">${s.on ? tr("Выключить", "Вимкнути", "Turn off") : tr("Включить на 30 дней", "Увімкнути на 30 днів", "Turn on for 30 days")}</button></span></div>`;
  }

  function devicesView() {
    const d = data;
    const by = new Map();
    d.devices.forEach((x) => { if (!by.has(x.who)) by.set(x.who, []); by.get(x.who).push(x); });
    const c = d.code;
    const head = c.required
      ? `<div class="sec-ck good"><span class="sec-dot"></span><b>${tr("Код из письма включён для всех", "Код з листа увімкнено для всіх", "Code by mail is on for everyone")}</b><span>${tr("новое устройство получает код на почту, знакомое сайт помнит 90 дней", "новий пристрій отримує код на пошту, знайомий сайт пам'ятає 90 днів", "a new device gets a code by mail; known ones are remembered 90 days")} <button type="button" class="link-btn" id="secCodeOff">${tr("Выключить", "Вимкнути", "Turn off")}</button></span></div>`
      : `<div class="sec-code" id="secCodeBox"><b>${tr("Код из письма сейчас выключен", "Код з листа зараз вимкнено", "Code by mail is off")}</b>
          <span>${tr("Сайт пришлёт вам письмо с кодом. Введёте код, и он включится для всех: на новом устройстве после пароля придёт письмо с цифрами.", "Сайт надішле вам лист із кодом. Введете код, і він увімкнеться для всіх: на новому пристрої після пароля прийде лист із цифрами.", "The site mails you a code. Enter it, and the code turns on for everyone.")}</span>
          <button type="button" class="btn btn-sm btn-primary" id="secCodeOn">${IC.shield}${tr("Проверить и включить", "Перевірити й увімкнути", "Check and turn on")}</button></div>`;
    return `<div class="sec-cap">${tr("Код из письма", "Код з листа", "Code by mail")}</div>${head}
      <div class="sec-cap">${tr("Запомненные устройства", "Запам'ятовані пристрої", "Remembered devices")}</div>
      ${c.devices.length ? `<div class="tbl-wrap"><table class="sec-tbl"><tbody>${c.devices.map((x) => `<tr><td>${esc(x.who)}</td><td>${esc(x.name)}</td><td class="nw sec-ip">${when(x.last)}<span>${tr("до ", "до ", "until ")}${when(x.until)}</span></td><td><button type="button" class="link-btn" data-forget="${x.id}" data-fwho="${esc(x.who)}">${tr("Забыть", "Забути", "Forget")}</button></td></tr>`).join("")}</tbody></table></div>`
        : `<div class="sec-none">${tr("Пока ни одного", "Поки жодного", "None yet")}</div>`}
      <div class="sec-note">${tr("«Забыть»: на этом устройстве при следующем входе сайт снова спросит код из письма. Так делают, если телефон потерян или сменился.", "«Забути»: на цьому пристрої під час наступного входу сайт знову спитає код з листа. Так роблять, якщо телефон загублено або змінено.", "Forget: the next sign-in on that device asks for the mailed code again.")}</div>
      <div class="sec-cap">${tr("Входили с устройств", "Входили з пристроїв", "Signed in from")}</div>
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

  // «Проверить и включить»: the owner gets the letter herself first, so the letter is known to work before everyone needs it.
  async function codeOn() {
    const box = $("#secCodeBox"); if (!box) return;
    const email = ctx.Api.user && ctx.Api.user.email;
    box.innerHTML = `<b>${tr("Письмо отправлено на ", "Лист надіслано на ", "Letter sent to ")}${esc(email)}</b>
      <span>${tr("Введите цифры из письма. Письма нет: посмотрите в «Спаме».", "Введіть цифри з листа. Листа немає: подивіться у «Спамі».", "Enter the digits from the letter. Check Spam if it's not there.")}</span>
      <div class="sec-code-row"><input class="input mfa-code" id="secCodeIn" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8"><button type="button" class="btn btn-primary" id="secCodeGo">${tr("Включить", "Увімкнути", "Turn on")}</button></div>
      <div class="form-error hidden" id="secCodeErr"></div>`;
    const err = $("#secCodeErr"), show = (m) => { err.textContent = m; err.classList.remove("hidden"); };
    try { await ctx.Api.emailCode.send(email); }
    catch (ex) { if (!/rate|seconds|429/i.test(String(ex.code || "") + String(ex.message || ""))) show(tr("Не получилось отправить письмо. Попробуйте через минуту.", "Не вдалося надіслати лист. Спробуйте за хвилину.", "Couldn't send the letter.")); }
    $("#secCodeGo").onclick = async () => {
      const code = $("#secCodeIn").value.replace(/\D/g, "");
      if (code.length < 6) { show(tr("Введите цифры из письма.", "Введіть цифри з листа.", "Enter the digits.")); return; }
      const b = $("#secCodeGo"); b.disabled = true;
      try {
        await ctx.Api.emailCode.verify(email, code);
        try { const r = await ctx.Api.rpc("security_device_trust", { p: {} }); if (r && r.device) ctx.Api.device.set(r.device); } catch (_) {}
        await ctx.Api.rpc("security_code_require", { p: { on: true } });
        ctx.toast(tr("Код из письма включён для всех", "Код з листа увімкнено для всіх", "Code by mail is on"));
        await load(); draw();
      } catch (ex) {
        const m = String(ex.code || "") + " " + String(ex.message || "");
        show(/expired|invalid|otp|token/i.test(m) ? tr("Код не подошёл или устарел.", "Код не підійшов або застарів.", "Wrong or old code.") : tr("Не получилось включить. Попробуйте ещё раз.", "Не вдалося увімкнути. Спробуйте ще раз.", "Couldn't turn on."));
        b.disabled = false;
      }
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
    $$("[data-forget]").forEach((b) => b.onclick = async () => {
      if (!confirm(tr("Забыть устройство: ", "Забути пристрій: ", "Forget the device: ") + b.dataset.fwho + "? " + tr("При следующем входе там спросят код из письма.", "Під час наступного входу там спитають код з листа.", "The next sign-in there asks for the code."))) return;
      b.disabled = true;
      try { await ctx.Api.rpc("security_device_forget", { p: { id: Number(b.dataset.forget) } }); ctx.toast(tr("Устройство забыто", "Пристрій забуто", "Device forgotten")); await load(); draw(); }
      catch (_) { ctx.toast(tr("Не получилось", "Не вдалося", "Didn't work")); b.disabled = false; }
    });
    const off = $("#secCodeOff");
    if (off) off.onclick = async () => {
      if (!confirm(tr("Выключить код из письма для всех? Входить будут только по паролю.", "Вимкнути код з листа для всіх? Входитимуть лише за паролем.", "Turn off the mailed code for everyone?"))) return;
      try { await ctx.Api.rpc("security_code_require", { p: { on: false } }); await load(); draw(); } catch (_) { ctx.toast(tr("Не получилось", "Не вдалося", "Didn't work")); }
    };
    const insp = async (action) => {
      try { const r = await ctx.Api.rpc("inspector_access", { p: { action } }); inspKey = (r && r.key) || ""; await load(); draw(); }
      catch (_) { ctx.toast(tr("Не получилось", "Не вдалося", "Didn't work")); }
    };
    const iOn = $("#inspOn"), iOff = $("#inspOff"), iCopy = $("#inspCopy"), iDone = $("#inspDone");
    if (iOn) iOn.onclick = () => { if (confirm(tr("Включить Gemini на 30 дней? Он увидит только счётчики ошибок: без имён, сумм и документов.", "Увімкнути Gemini на 30 днів? Він побачить лише лічильники помилок: без імен, сум і документів.", "Turn on Gemini for 30 days? It sees only error counters."))) insp("on"); };
    if (iOff) iOff.onclick = () => insp("off");
    if (iCopy) iCopy.onclick = async () => { try { await navigator.clipboard.writeText(inspKey); ctx.toast(tr("Ключ скопирован", "Ключ скопійовано", "Key copied")); } catch (_) { const i = $("#inspKeyIn"); i.type = "text"; i.select(); } };
    if (iDone) iDone.onclick = () => { inspKey = ""; draw(); };
    const on = $("#secCodeOn");
    if (on) on.onclick = () => codeOn();
    drawPush();
  }

  window.adonaiSecurity = async function (main, opts) {
    ctx = { main, ...opts }; inspKey = "";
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
