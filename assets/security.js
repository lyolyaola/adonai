/* Безопасность (Оля, 20.12.2026: «хочу свою систему безопасности, чтоб охраняла наши данные»).
   Видит только владелец. Сверху одна строка: всё ли спокойно, и кнопка экстренной блокировки (SEC-001). Ниже люди и их входы (с каких устройств), тревоги, журнал входов, журнал обращений в Приват, ночная проверка базы и GitHub,
   устройства и код с телефона. Данные дают функции базы security_*; сайт ничего не меняет, кроме «прочитано»,
   «проверить сейчас», закрытия входов и включения уведомлений на этот телефон.
   adonaiMySessions — «Где вы вошли» в «Профиле»: свои входы видит и закрывает каждый (Оля, 27.12.2026). */
(function () {
  let ctx = null, data = null, tab = "people", timer = null;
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
    data.ctl = null; try { data.ctl = await ctx.Api.rpc("security_control", { p: {} }); } catch (_) {}
    const n = (data && data.unseen) || 0;
    document.querySelectorAll("[data-sec-badge]").forEach((b) => { b.textContent = n; b.classList.toggle("hidden", !n); });
  }

  /* Первый экран: одна строка состояния, под ней только отклонения. Остальное — по нажатию. */
  const people = (n) => { const a = n % 10, b = n % 100; return n + " " + tr(a === 1 && b !== 11 ? "человек" : a > 1 && a < 5 && (b < 11 || b > 14) ? "человека" : "человек", a === 1 && b !== 11 ? "людина" : a > 1 && a < 5 && (b < 11 || b > 14) ? "людини" : "людей", n === 1 ? "person" : "people"); };
  const sess = (n) => { const a = n % 10, b = n % 100, few = a > 1 && a < 5 && (b < 11 || b > 14); return n + " " + tr(a === 1 && b !== 11 ? "вход" : few ? "входа" : "входов", a === 1 && b !== 11 ? "вхід" : few ? "входи" : "входів", n === 1 ? "sign-in" : "sign-ins"); };
  // «Chrome · Mac ×3, Safari · iPhone»: с каких устройств вошёл человек, одной строкой
  const devs = (s) => { const m = new Map(); s.forEach((x) => { const d = x.claude ? BYCLAUDE() : x.device || noDev(); m.set(d, (m.get(d) || 0) + 1); }); return [...m].map(([d, n]) => esc(d) + (n > 1 ? " ×" + n : "")).join(", "); };
  // Пометку ставит только служебная запись в базе. Название браузера «Claude» без неё — не доказательство, об этом и пишем.
  const BYCLAUDE = () => tr("Claude, проверка", "Claude, перевірка", "Claude, check");
  const mark = (x) => x.claude ? ` <em class="sec-cl">${BYCLAUDE()}</em>` : x.claims ? ` <em class="sec-fake">${tr("Claude не подтверждён", "Claude не підтверджений", "Claude not confirmed")}</em>` : "";
  const forTask = (x) => x.claude ? `<span class="sec-task">${tr("Задача: ", "Завдання: ", "Task: ")}${esc(x.claude)}</span>` : "";
  const noDev = () => tr("Неизвестное устройство", "Невідомий пристрій", "Unknown device");
  // Строки входов: устройство, откуда, когда был; справа «Выйти». Давние свёрнуты.
  const SHOW = 5;
  function rows(list) {
    const row = (s) => `<div class="sec-ses"><div><b>${esc(s.device || noDev())}${s.new ? ` <em class="sec-new">${tr("новое", "нове", "new")}</em>` : ""}${mark(s)}</b>${forTask(s)}<span>${s.me ? "" : tr("был ", "був ", "seen ") + when(s.seen) + " · "}${tr("вошёл ", "увійшов ", "signed in ")}${when(s.at)}${s.country ? " · " + esc(s.country) : ""}${s.ip ? " · " + esc(s.ip) : ""}</span></div>${s.me ? `<i>${tr("вы сейчас здесь", "ви зараз тут", "this device")}</i>` : `<button type="button" class="btn btn-sm" data-end="${esc(s.id)}">${tr("Выйти", "Вийти", "Sign out")}</button>`}</div>`;
    const more = list.length - SHOW;
    return list.slice(0, SHOW).map(row).join("") + (more > 0 ? `<button type="button" class="link-btn sec-more">${tr("Показать ещё ", "Показати ще ", "Show more: ")}${more}</button><div class="hidden">${list.slice(SHOW).map(row).join("")}</div>` : "");
  }
  const wireMore = (box) => box.querySelectorAll(".sec-more").forEach((b) => b.onclick = () => { b.nextElementSibling.classList.remove("hidden"); b.remove(); });
  const STRANGER = () => tr("Если входили не вы, сразу смените пароль: с прежним паролем можно войти снова.", "Якщо входили не ви, одразу змініть пароль: зі старим паролем можна увійти знову.", "If it wasn't you, change the password at once: the old one still works.");
  const users = () => (data.ctl && data.ctl.users) || [];
  function statusBar() {
    const c = data.ctl, lock = c && c.lock, items = (data.check && data.check.items) || [];
    const red = items.filter((i) => i.ok === false && (i.level || "red") === "red");
    const on = users().filter((u) => u.sessions.length), n = on.reduce((a, u) => a + u.sessions.length, 0);
    const bad = lock || data.unseen || red.length;
    const head = lock ? tr("Доступ ограничен", "Доступ обмежено", "Access is limited") : bad ? tr("Требует внимания", "Потребує уваги", "Needs attention") : tr("Нет активных тревог", "Немає активних тривог", "No active alerts");
    const sub = lock ? tr("Сотрудники не могут войти с ", "Співробітники не можуть увійти з ", "Staff can't sign in since ") + when(lock.at) + (lock.reason ? " · " + esc(lock.reason) : "")
      : c ? tr("Сейчас вошли: ", "Зараз увійшли: ", "Signed in: ") + people(on.length) + ", " + sess(n) : tr("Список входов не загрузился", "Список входів не завантажився", "Sign-ins didn't load");
    return `<div class="sec-now ${lock ? "bad" : bad ? "mid" : "good"}">${bad ? IC.warn : IC.ok}<div><b>${head}</b><span>${sub}</span></div>
      ${lock ? `<button type="button" class="btn sec-back" id="secBack">${tr("Вернуть доступ", "Повернути доступ", "Restore access")}</button>` : c ? `<button type="button" class="btn sec-stop" id="secStop">${tr("Экстренная блокировка", "Екстрене блокування", "Emergency lock")}</button>` : ""}</div>${deviations(red)}`;
  }
  function deviations(red) {
    const L = [];
    data.alerts.filter((x) => !x.seen).slice(0, 3).forEach((x) => L.push([x.level === "yellow" ? "mid" : "bad", x.title, when(x.at), "alerts"]));
    red.slice(0, 3).forEach((i) => L.push(["bad", i.name, i.note, "check"]));
    users().filter((u) => u.blocked).forEach((u) => L.push(["mid", u.who + ": " + tr("доступ заблокирован", "доступ заблоковано", "access blocked"), when(u.blocked.at) + (u.blocked.reason ? " · " + u.blocked.reason : ""), "people"]));
    if (!data.code.required) L.push(["mid", tr("Код из письма выключен", "Код з листа вимкнено", "Code by mail is off"), tr("с нового устройства входят только по паролю", "з нового пристрою входять лише за паролем", "new devices need only a password"), "devices"]);
    return L.length ? `<div class="card sec-dev">${L.map(([c, a, b, go]) => `<button type="button" class="sec-ck ${c}" data-go="${go}"><span class="sec-dot"></span><b>${esc(a)}</b><span>${esc(b)}</span></button>`).join("")}</div>` : "";
  }
  function peopleView() {
    if (!data.ctl) return `<div class="sec-none">${tr("Не получилось загрузить входы", "Не вдалося завантажити входи", "Couldn't load sign-ins")}</div>`;
    return `<div class="sec-top"><span>${tr("Кто и с каких устройств сейчас вошёл. Нажмите на человека, чтобы закрыть вход.", "Хто і з яких пристроїв зараз увійшов. Натисніть на людину, щоб закрити вхід.", "Who is signed in and from where. Tap a person to sign them out.")}</span><button type="button" class="btn btn-sm" id="secEndAll">${IC.door}${tr("Закрыть входы всем", "Закрити входи всім", "Sign everyone out")}</button></div>
      <div class="sec-list">${users().map((u) => { const s = u.sessions, w = s.some((x) => x.new); return `<button type="button" class="sec-ck ${u.blocked ? "bad" : w ? "mid" : s.length ? "good" : "off"}" data-user="${esc(u.id)}"><span class="sec-dot"></span><b>${esc(u.who)}${u.owner ? ` <i>${tr("владелец", "власник", "owner")}</i>` : ""}</b><span>${u.blocked ? tr("заблокирован", "заблоковано", "blocked") : s.length ? devs(s) + " · " + tr("был ", "був ", "seen ") + when(s.reduce((m, x) => x.seen > m ? x.seen : m, "")) + (w ? ` <em class="sec-new">${tr("новое устройство", "новий пристрій", "new device")}</em>` : "") : tr("не вошёл", "не увійшов", "not signed in")}</span></button>`; }).join("")}</div>`;
  }

  // Любая команда: база сама требует пароль, введённый не раньше 10 минут назад.
  async function command(p, done) {
    try { await ctx.Api.rpc("security_control", { p }); ctx.toast(done); ctx.closeDrawer(); await load(); draw(); return true; }
    catch (ex) {
      if (/need_password/.test(ex.message)) { askPassword(p, done); return false; }
      ctx.toast(/owner_protected/.test(ex.message) ? tr("Владельца заблокировать нельзя", "Власника заблокувати не можна", "The owner can't be blocked") : tr("Не получилось. Ничего не изменилось.", "Не вдалося. Нічого не змінилося.", "Didn't work. Nothing changed.")); return false;
    }
  }
  function askPassword(p, done, code) {
    const email = ctx.Api.user.email;
    ctx.openDrawer(`<div class="sec-dlg"><h2>${tr("Это точно вы?", "Це точно ви?", "Is it you?")}</h2><p>${code ? tr("Письмо с кодом отправлено на ", "Лист із кодом надіслано на ", "A code was sent to ") + esc(email) : tr("Введите пароль от сайта. 10 минут повторно не спросим.", "Введіть пароль від сайту. 10 хвилин повторно не спитаємо.", "Enter your site password. We won't ask again for 10 minutes.")}</p>
      <form id="secPwF"><input class="input" id="secPw" ${code ? 'type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8"' : 'type="password" autocomplete="current-password"'}><div class="form-error hidden" id="secPwE"></div><button class="btn btn-primary" id="secPwB">${tr("Продолжить", "Продовжити", "Continue")}</button></form></div>`);
    const i = document.getElementById("secPw"), e = document.getElementById("secPwE"), b = document.getElementById("secPwB"), show = (m) => { e.textContent = m; e.classList.remove("hidden"); b.disabled = false; };
    i.focus();
    document.getElementById("secPwF").onsubmit = async (ev) => {
      ev.preventDefault(); const v = i.value; if (!v.trim()) return; b.disabled = true; e.classList.add("hidden");
      try { if (code) { await ctx.Api.emailCode.verify(email, v); const r = await ctx.Api.rpc("security_device_trust", { p: {} }); if (r && r.device) ctx.Api.device.set(r.device); } else await ctx.Api.confirmPassword(v); i.value = ""; }
      catch (ex) {
        if (ex.message === "need_code") { try { await ctx.Api.emailCode.send(email); } catch (_) {} return askPassword(p, done, true); }
        return show(/invalid|expired|otp|token/i.test(String(ex.code) + ex.message) ? (code ? tr("Код не подошёл", "Код не підійшов", "Wrong code") : tr("Неверный пароль", "Невірний пароль", "Wrong password")) : tr("Не получилось, попробуйте ещё раз", "Не вдалося, спробуйте ще раз", "Didn't work, try again"));
      }
      if (!(await command(p, done))) b.disabled = false;
    };
  }
  // Последний вопрос перед командой: что закроется и для кого. Причина — по желанию, попадёт в журнал.
  function sure(title, text, yes, p, done, why) {
    ctx.openDrawer(`<div class="sec-dlg"><h2>${esc(title)}</h2><p>${text}</p>${why ? `<input class="input" id="secWhy" maxlength="200" placeholder="${tr("Причина, если нужна", "Причина, якщо потрібна", "Reason, optional")}">` : ""}<div class="sec-btns"><button type="button" class="btn sec-stop" id="secYes">${esc(yes)}</button><button type="button" class="btn" id="secNo">${tr("Отмена", "Скасувати", "Cancel")}</button></div></div>`);
    document.getElementById("secNo").onclick = () => ctx.closeDrawer();
    const b = document.getElementById("secYes"); b.onclick = async () => { b.disabled = true; const w = document.getElementById("secWhy"); if (!(await command({ ...p, reason: w ? w.value.trim() : "" }, done)) && b.isConnected) b.disabled = false; };
  }
  function userCard(id) {
    const u = users().find((x) => x.id === id); if (!u) return;
    ctx.openDrawer(`<div class="sec-dlg"><h2>${esc(u.who)}</h2>${u.blocked ? `<p class="sec-red">${tr("Доступ заблокирован ", "Доступ заблоковано ", "Blocked ")}${when(u.blocked.at)}${u.blocked.reason ? " · " + esc(u.blocked.reason) : ""}</p>` : ""}
      <div>${rows(u.sessions) || `<p>${tr("Сейчас никуда не вошёл", "Зараз нікуди не увійшов", "Not signed in anywhere")}</p>`}</div>
      <div class="sec-btns">${u.sessions.filter((s) => !s.me).length > 1 ? `<button type="button" class="btn" id="secEndU">${tr("Закрыть все входы", "Закрити всі входи", "Sign out everywhere")}</button>` : ""}${u.owner ? "" : u.blocked ? `<button type="button" class="btn sec-back" id="secUnb">${tr("Разблокировать", "Розблокувати", "Unblock")}</button>` : `<button type="button" class="btn sec-stop" id="secBlk">${tr("Заблокировать доступ", "Заблокувати доступ", "Block access")}</button>`}</div></div>`);
    const box = document.querySelector("#drawer .sec-dlg"); wireMore(box);
    const again = data.code.required ? tr("Войти с него снова можно будет только с паролем и кодом из письма.", "Увійти з нього знову можна буде лише з паролем і кодом з листа.", "Signing in there again needs the password and the mailed code.") : u.sessions.some((x) => x.me) ? STRANGER() : tr("Войти с него снова можно будет по паролю. Если входил чужой, смените пароль.", "Увійти з нього знову можна буде за паролем. Якщо входив чужий, змініть пароль.", "Signing in there again needs the password. If it was a stranger, change it.");
    box.querySelectorAll("[data-end]").forEach((b) => b.onclick = () => { const s = u.sessions.find((x) => x.id === b.dataset.end) || {}; sure(tr("Выйти на этом устройстве?", "Вийти на цьому пристрої?", "Sign this device out?"), esc(u.who) + ", " + esc(s.device || noDev()) + ": " + tr("на этом устройстве сайт сразу закроется. ", "на цьому пристрої сайт одразу закриється. ", "the site closes there at once. ") + again, tr("Выйти", "Вийти", "Sign out"), { action: "end", session: b.dataset.end }, tr("Вход закрыт", "Вхід закрито", "Signed out")); });
    const on = (i, f) => { const b = document.getElementById(i); if (b) b.onclick = f; };
    on("secEndU", () => sure(tr("Закрыть все входы?", "Закрити всі входи?", "Sign out everywhere?"), esc(u.who) + ": " + (u.owner ? tr("закроются все устройства, кроме этого. ", "закриються всі пристрої, крім цього. ", "everything but this device is signed out. ") + STRANGER() : tr("нужно будет войти заново на каждом устройстве.", "треба буде увійти знову на кожному пристрої.", "will have to sign in again on each device.")), tr("Закрыть все", "Закрити всі", "Sign out"), { action: "end_user", user: u.id }, tr("Входы закрыты", "Входи закрито", "Signed out")));
    on("secBlk", () => sure(tr("Заблокировать доступ?", "Заблокувати доступ?", "Block access?"), esc(u.who) + ": " + tr("сразу не сможет ничего видеть, менять и войти снова, пока вы не разблокируете. Документы и права останутся.", "одразу не зможе нічого бачити, змінювати й увійти знову, доки ви не розблокуєте. Документи й права залишаться.", "can't see, change or sign in until you unblock. Documents and rights stay."), tr("Заблокировать", "Заблокувати", "Block"), { action: "block", user: u.id }, tr("Доступ заблокирован", "Доступ заблоковано", "Blocked"), true));
    on("secUnb", () => sure(tr("Разблокировать?", "Розблокувати?", "Unblock?"), esc(u.who) + ": " + tr("сможет войти заново по паролю. Старые входы не вернутся.", "зможе увійти знову за паролем. Старі входи не повернуться.", "can sign in again. Old sign-ins don't come back."), tr("Разблокировать", "Розблокувати", "Unblock"), { action: "unblock", user: u.id }, tr("Доступ открыт", "Доступ відкрито", "Unblocked")));
  }
  const endAll = () => sure(tr("Закрыть входы всем?", "Закрити входи всім?", "Sign everyone out?"), tr("Сайт сразу закроется у всех людей и на ваших других устройствах. Здесь вы останетесь. Каждый сможет войти заново по паролю.", "Сайт одразу закриється в усіх людей і на ваших інших пристроях. Тут ви залишитеся. Кожен зможе увійти знову за паролем.", "The site closes for everyone and on your other devices. You stay here. Everyone can sign in again."), tr("Закрыть всем", "Закрити всім", "Sign out"), { action: "end_all" }, tr("Все входы закрыты, кроме этого", "Усі входи закрито, крім цього", "Everyone is signed out but you"), true);
  function emergency() {
    ctx.openDrawer(`<div class="sec-dlg"><h2>${tr("Экстренная блокировка", "Екстрене блокування", "Emergency lock")}</h2>
      <button type="button" class="sec-opt" id="secAllOut"><b>${tr("Закрыть входы всем", "Закрити входи всім", "Sign everyone out")}</b><span>${tr("Выйдут все люди на всех устройствах, кроме этого. Войти заново можно по паролю", "Вийдуть усі люди на всіх пристроях, крім цього. Увійти знову можна за паролем", "Everyone is signed out everywhere but here and can sign in again")}</span></button>
      <button type="button" class="sec-opt bad" id="secLockAll"><b>${tr("Остановить доступ всем сотрудникам", "Зупинити доступ усім співробітникам", "Pause access for all staff")}</b><span>${tr("Никто, кроме вас, не войдёт, пока вы не вернёте доступ. Данные, выписки банка, обмен с один-эс и копия базы работают дальше", "Ніхто, крім вас, не увійде, доки ви не повернете доступ. Дані, виписки банку, обмін з один-ес і копія бази працюють далі", "Nobody but you can sign in until you restore access. Data, bank statements, exchange and backup go on")}</span></button>
      <p class="sec-note">${tr("Одного человека закрывают в его карточке: «Люди». Уже скачанные файлы отозвать нельзя. Платежи, отправленные в банк, не отменяются.", "Одну людину закривають у її картці: «Люди». Уже завантажені файли відкликати не можна. Платежі, надіслані в банк, не скасовуються.", "One person is closed in their card. Downloaded files can't be recalled. Payments already sent aren't cancelled.")}</p></div>`);
    document.getElementById("secAllOut").onclick = endAll;
    document.getElementById("secLockAll").onclick = () => sure(tr("Остановить доступ всем?", "Зупинити доступ усім?", "Pause access for all?"), tr("Сотрудники сразу потеряют доступ и не смогут войти. Вернуть доступ сможете только вы, с паролем.", "Співробітники одразу втратять доступ і не зможуть увійти. Повернути доступ зможете лише ви, з паролем.", "Staff lose access at once. Only you can restore it."), tr("Остановить", "Зупинити", "Pause"), { action: "lock" }, tr("Доступ сотрудников остановлен", "Доступ співробітників зупинено", "Access paused"), true);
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
      ${l.map((x) => `<tr class="${x.alert && !x.claude ? "flag" : ""}"><td class="nw">${when(x.at)}</td><td>${esc(x.who)}</td><td>${esc(x.device)}${x.new && !x.claude ? ` <em class="sec-new">${tr("новое", "нове", "new")}</em>` : ""}${mark(x)}${forTask(x)}</td><td class="sec-ip">${esc(x.country || tr("страна не известна", "країна невідома", "unknown"))}${x.ip ? `<span>${esc(x.ip)}</span>` : ""}</td></tr>`).join("")}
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
    const views = { people: peopleView, alerts: alertsView, logins: loginsView, bank: bankView, check: checkView, devices: devicesView };
    const names = { people: tr("Люди", "Люди", "People"), alerts: tr("Тревоги", "Тривоги", "Alerts"), logins: tr("Входы", "Входи", "Sign-ins"), bank: tr("Приват", "Приват", "Privat"), check: tr("Проверка", "Перевірка", "Check"), devices: tr("Устройства", "Пристрої", "Devices") };
    $("#secTiles").innerHTML = statusBar();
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
    $$("[data-user]").forEach((b) => b.onclick = () => userCard(b.dataset.user));
    const st = $("#secStop"); if (st) st.onclick = emergency;
    const ea = $("#secEndAll"); if (ea) ea.onclick = endAll;
    const bk = $("#secBack"); if (bk) bk.onclick = () => sure(tr("Вернуть доступ сотрудникам?", "Повернути доступ співробітникам?", "Restore staff access?"), tr("Все войдут заново по паролю. Кого вы заблокировали отдельно, останутся закрыты.", "Усі увійдуть знову за паролем. Кого ви заблокували окремо, залишаться закритими.", "Everyone signs in again. People you blocked stay blocked."), tr("Вернуть доступ", "Повернути доступ", "Restore"), { action: "unlock" }, tr("Доступ возвращён", "Доступ повернено", "Access restored"));
    const off = $("#secCodeOff");
    if (off) off.onclick = async () => {
      if (!confirm(tr("Выключить код из письма для всех? Входить будут только по паролю.", "Вимкнути код з листа для всіх? Входитимуть лише за паролем.", "Turn off the mailed code for everyone?"))) return;
      try { await ctx.Api.rpc("security_code_require", { p: { on: false } }); await load(); draw(); } catch (_) { ctx.toast(tr("Не получилось", "Не вдалося", "Didn't work")); }
    };
    const on = $("#secCodeOn");
    if (on) on.onclick = () => codeOn();
    drawPush();
  }

  window.adonaiSecurity = async function (main, opts) {
    ctx = { main, ...opts };
    main.adFresh = { run: async () => { await load(); draw(); } };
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
    tab = "people";
    draw();
    timer = setInterval(async () => {
      if (ctx.route() !== "security") { clearInterval(timer); return; }
      if (document.visibilityState !== "visible") return;
      try { await load(); draw(); } catch (_) {}
    }, 60000);
  };
  // For the menu badge: unseen alerts (0 for everyone but the owner).
  window.adonaiSecurityBadge = async function (Api) { try { return (await Api.rpc("security_badge")) || 0; } catch (_) { return 0; } };

  // «Профиль» → «Где вы вошли»: каждый видит свои открытые входы и закрывает лишние. Пароль не нужен: здесь только свои входы.
  window.adonaiMySessions = async function (box, opts) {
    if (!box) return;
    if (!ctx || !ctx.main || !ctx.main.isConnected) ctx = { main: document.createElement("div"), route: () => "", ...opts }; else ctx.lang = opts.lang;
    let list; try { list = (await opts.Api.rpc("security_my", { p: {} })).sessions; } catch (_) { box.innerHTML = ""; return; }
    if (!box.isConnected) return;
    box.innerHTML = `<div class="d-section">${tr("Где вы вошли", "Де ви увійшли", "Where you're signed in")}</div>${rows(list)}${list.length > 2 ? `<button type="button" class="btn btn-sm sec-others">${tr("Выйти на всех, кроме этого", "Вийти на всіх, крім цього", "Sign out everywhere else")}</button>` : ""}`;
    wireMore(box);
    const go = async (b, p, ask) => {
      if (!confirm(ask + " " + STRANGER())) return;
      b.disabled = true;
      try { await opts.Api.rpc("security_my", { p }); opts.toast(tr("Вход закрыт", "Вхід закрито", "Signed out")); await window.adonaiMySessions(box, opts); }
      catch (_) { opts.toast(tr("Не получилось", "Не вдалося", "Didn't work")); b.disabled = false; }
    };
    box.querySelectorAll("[data-end]").forEach((b) => b.onclick = () => go(b, { action: "end", session: b.dataset.end }, tr("Выйти на этом устройстве?", "Вийти на цьому пристрої?", "Sign this device out?")));
    const o = box.querySelector(".sec-others"); if (o) o.onclick = () => go(o, { action: "end_others" }, tr("Выйти на всех других устройствах?", "Вийти на всіх інших пристроях?", "Sign out on all your other devices?"));
  };
})();
