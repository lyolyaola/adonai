// Telegram в «Профиле»: подключить свой, отключить, пробное сообщение; владельцу — подключить бота фирмы. Ключа бота здесь нет и быть не может.
(function () {
  "use strict";
  async function profileRow(host, { Api, esc, lang, toast }) {
    const t = (ru, uk, en) => (lang === "uk" ? uk : lang === "en" ? en : ru); if (!host) return;
    let d, url = "", busy = false, timer = 0;
    const get = (p) => Api.rpc("tg_my", { p: p || {} });
    try { d = await get(); } catch (_) { return; }                       // ещё нет в базе: строки просто нет
    if (!d || !d.show || !host.isConnected) return;
    const day = (s) => new Date(s).toLocaleDateString("ru-RU", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit" });
    const fail = () => toast(t("Не получилось. Попробуйте ещё раз.", "Не вийшло. Спробуйте ще раз.", "It didn't work. Try again."));
    const ERR = { no_token: t("Ключ бота ещё не вставлен в Supabase", "Ключ бота ще не вставлено в Supabase", "The bot key is not in Supabase yet"), bad_token: t("Telegram не принял ключ: проверьте, что он вставлен целиком", "Telegram не прийняв ключ: перевірте, що його вставлено повністю", "Telegram refused the key: check it was pasted in full"),
      telegram: t("Telegram не ответил, попробуйте через минуту", "Telegram не відповів, спробуйте за хвилину", "Telegram did not answer, try in a minute") };
    const testText = () => ({ queued: t("пробное отправляется", "пробне надсилається", "test is being sent"), sending: t("пробное отправляется", "пробне надсилається", "test is being sent"), sent: t("пробное ушло", "пробне надіслано", "test sent"), failed: t("пробное не дошло", "пробне не дійшло", "test failed"), unknown: t("дошло ли пробное, неизвестно", "чи дійшло пробне, невідомо", "test status unknown") })[d.test] || "";
    // ждём, пока человек нажмёт «Старт», или пока уйдёт пробное; закрыл профиль — перестаём
    const watch = (done, left) => { clearTimeout(timer); if (left > 0) timer = setTimeout(async () => { if (!host.isConnected) return; try { d = await get(); } catch (_) { /* повторим */ } if (!host.isConnected) return; if (done()) { url = ""; draw(); if (d.link && !d.test) toast(t("Telegram подключён", "Telegram підключено", "Telegram connected")); } else watch(done, left - 1); }, 3000); };
    const run = async (f) => { if (busy) return; busy = true; try { await f(); } catch (_) { fail(); } finally { busy = false; } if (host.isConnected) draw(); };
    function draw() {
      const l = d.link, ok = l && !l.broken, b = (k, x, c) => `<button type="button" class="${c || "btn btn-sm"}" data-tg="${k}">${esc(x)}</button>`;
      const note = !d.bot ? t("бот фирмы ещё не подключён", "бота фірми ще не підключено", "the company bot is not connected yet")
        : ok ? [l.name || t("подключён", "підключено", "connected"), t("с ", "з ", "since ") + day(l.at), d.test ? testText() : ""].filter(Boolean).join(" · ")
        : l ? t("бот заблокирован в Telegram, сообщения идут на почту", "бота заблоковано в Telegram, повідомлення йдуть на пошту", "the bot is blocked in Telegram; messages go by email")
        : url ? t("откройте ссылку и нажмите «Старт», она действует 10 минут", "відкрийте посилання і натисніть «Старт», воно діє 10 хвилин", "open the link and press Start; it works for 10 minutes")
        : t("личный чат и сообщения Donai, отвечать можно прямо там", "особистий чат і повідомлення Donai, відповідати можна прямо там", "personal chat and Donai messages, you can reply right there");
      const acts = !d.bot ? b("setup", t("Подключить бота", "Підключити бота", "Connect the bot")) : ok ? (d.owner ? b("test", t("Пробное", "Пробне", "Test")) : "") + b("unlink", t("Отключить", "Вимкнути", "Disconnect"), "link-btn")
        : url ? `<a class="btn btn-sm btn-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(t("Открыть Telegram", "Відкрити Telegram", "Open Telegram"))}</a>` : b("link", t("Подключить Telegram", "Підключити Telegram", "Connect Telegram"));
      host.innerHTML = `<div class="prof-row tg-row"><span>Telegram<br><small class="muted">${esc(note)}</small></span><span class="tg-acts">${acts}</span></div>`;
      const on = (k, f) => { const x = host.querySelector(`[data-tg=${k}]`); if (x) x.onclick = () => run(f); };
      on("setup", async () => { const r = await Api.fn("tg", { action: "setup" }); if (r.error) { toast(ERR[r.error] || t("Не получилось. Попробуйте ещё раз.", "Не вийшло. Спробуйте ще раз.", "It didn't work. Try again.")); return; } d = await get(); toast(t("Бот подключён: ", "Бота підключено: ", "Bot connected: ") + "@" + r.bot); });
      on("link", async () => { const was = d.link && d.link.at; d = await get({ action: "link" }); if (!/^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=[a-f0-9]+$/.test(d.url || "")) throw new Error("url"); url = d.url; watch(() => d.link && !d.link.broken && d.link.at !== was, 200); });
      on("unlink", async () => { clearTimeout(timer); d = await get({ action: "unlink" }); url = ""; toast(t("Telegram отключён, сообщения пойдут на почту", "Telegram вимкнено, повідомлення підуть на пошту", "Telegram disconnected; messages will go by email")); });
      on("test", async () => { d = await get({ action: "test" }); watch(() => !["queued", "sending"].includes(d.test), 100); });
    }
    draw();
  }
  window.AdonaiTg = { profileRow };
})();
