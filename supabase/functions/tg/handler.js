// Telegram-бот Адоная: три входа, каждый со своим пропуском.
// 1) Telegram (пропуск adonai_tg_hook): только «Старт» с одноразовым кодом из профиля. Остальные сообщения не читаются, не хранятся, ответа на них нет.
// 2) база (ключ adonai_digest_key): разослать очередь. 3) владелец своим входом: подключить бота (адрес для Telegram и имя бота).
// Ключ бота есть только внутри tg(); ошибки наружу идут короткими кодами: в адресе запроса к Telegram стоит ключ.
const SAY = {
  ru: { ok: "Готово, Telegram подключён к вашему входу на сайте Адонай.\n\nСюда будут приходить сообщения Donai, ИИ-помощника фирмы. Здесь ответы не читаются, отвечайте в чате сайта. Отключить можно там же, в «Профиле».",
    bad: "Эта ссылка уже не действует. Откройте «Профиль» на сайте Адонай и нажмите «Подключить Telegram» ещё раз.", taken: "Этот Telegram уже подключён к другому человеку на сайте. Сначала отключите его там, в «Профиле»." },
  uk: { ok: "Готово, Telegram підключено до вашого входу на сайті Адонай.\n\nСюди приходитимуть повідомлення Donai, ШІ-помічника фірми. Тут відповіді не читаються, відповідайте в чаті сайту. Вимкнути можна там само, у «Профілі».",
    bad: "Це посилання вже не діє. Відкрийте «Профіль» на сайті Адонай і натисніть «Підключити Telegram» ще раз.", taken: "Цей Telegram уже підключено до іншої людини на сайті. Спочатку вимкніть його там, у «Профілі»." }
};
// вызов Telegram: { ok, result } или { ok: false, n: код, wait, lost } без текста ошибки
export function bot(token, base = "https://api.telegram.org", timeout = 15000) {
  return async (method, args) => {
    let r, d;
    try { r = await fetch(`${base}/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args || {}), signal: AbortSignal.timeout(timeout) }); }
    catch (e) { return { ok: false, n: 0, lost: e && e.name === "TimeoutError" }; }
    try { d = await r.json(); } catch (_) { return { ok: false, n: r.ok ? 0 : r.status, lost: r.ok }; }   // принято, но ответ не дочитан: могло уйти
    if (d && d.ok) return { ok: true, result: d.result };
    const s = String((d && d.description) || "");
    return { ok: false, n: (d && d.error_code) || r.status, wait: d && d.parameters && d.parameters.retry_after, gone: /chat not found|user is deactivated|bot was blocked/i.test(s) };
  };
}
const how = (a) => a.ok ? "sent" : a.lost ? "unknown" : a.n === 403 || a.gone ? "blocked" : a.n === 401 || a.n === 404 || a.n === 429 ? "wait" : a.n === 400 ? "perm" : "temp";

export async function handle({ method, hook, key, jwt, body }, { srv, asUser, tg, self, max = 20 }) {
  if (method !== "POST") return [405, { error: "method" }];
  if (hook != null) {
    if (!(await srv("hook_ok", { key: hook }))) return [401, { error: "no_access" }];
    const m = body && body.message, c = m && m.chat;
    if (!m || !c || c.type !== "private" || !m.from || m.from.is_bot || m.from.id !== c.id) return [200, {}];
    const s = /^\/start(?:\s+([A-Za-z0-9_-]{1,64}))?\s*$/.exec(typeof m.text === "string" ? m.text : "");
    if (!s || !s[1]) return [200, {}];
    const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(" ") + (m.from.username ? ` (@${m.from.username})` : "");
    const a = await srv("start", { code: s[1], chat: c.id, name });
    await tg("sendMessage", { chat_id: c.id, text: (SAY[a.lang] || SAY.ru)[a.r] || SAY.ru.bad });
    return [200, {}];
  }
  if (key != null) {
    if (!/^[a-f0-9]{64}$/.test(key) || !(await srv("send_ok", { key }))) return [401, { error: "no_access" }];
    const out = { sent: 0, failed: 0, later: 0, stop: null };
    if (!tg) return [200, { ...out, stop: "no_token" }];
    for (let i = 0; i < max; i++) {
      const j = await srv("next", {}); if (!j) break;
      const a = await tg("sendMessage", { chat_id: j.chat, text: j.text, link_preview_options: { is_disabled: true } }), h = how(a);
      await srv("result", { id: j.id, result: h, wait: a.wait || null });
      if (h === "sent") out.sent++; else if (h === "temp" || h === "wait") out.later++; else out.failed++;
      if (h === "wait") { out.stop = String(a.n); break; }
    }
    return [200, out];
  }
  if (!jwt || !body || body.action !== "setup") return [401, { error: "no_access" }];
  const me = await asUser(jwt, "tg_my", { p: { action: "setup" } });                       // не владельцу база откажет
  if (!me || !me.owner) return [403, { error: "owner_only" }];
  if (!tg) return [200, { error: "no_token" }];
  const g = await tg("getMe"); if (!g.ok) return [200, { error: g.n === 401 || g.n === 404 ? "bad_token" : "telegram" }];
  const w = await tg("setWebhook", { url: self, secret_token: await srv("hook_key", {}), allowed_updates: ["message"], drop_pending_updates: true, max_connections: 5 });
  if (!w.ok) return [200, { error: "telegram" }];
  await srv("ready", { bot: g.result.username });
  return [200, { bot: g.result.username }];
}
