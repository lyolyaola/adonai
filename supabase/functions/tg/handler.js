// Telegram-бот Адоная: три входа, каждый со своим пропуском.
// 1) Telegram (пропуск adonai_tg_hook): «Старт» с одноразовым кодом из профиля и сообщения подключённых людей. Куда поставить ответ, решает база (tg_take, tg_pick);
//    текст человека — только данные: его не выполняем и не разбираем. Передано — бот ставит 👍. Фото, файлы и голосовые не передаём и прямо об этом говорим.
// 2) база (ключ adonai_digest_key): разослать очередь, { action: "hook" } — заново назвать Telegram адрес. 3) владелец своим входом: подключить бота.
// Ключ бота есть только внутри tg(); ошибки наружу идут короткими кодами: в адресе запроса к Telegram стоит ключ.
const SAY = {
  ru: { ok: "Готово, Telegram подключён к вашему входу на сайте Адонай.\n\nСюда будут приходить личные сообщения из чата сайта и сообщения Donai, ИИ-помощника фирмы.\n\nЧтобы ответить, нажмите на сообщение и выберите «Ответить». Ответ появится в той же переписке на сайте, а я поставлю 👍. Отключить можно в «Профиле».",
    bad: "Эта ссылка уже не действует. Откройте «Профиль» на сайте Адонай и нажмите «Подключить Telegram» ещё раз.", taken: "Этот Telegram уже подключён к другому человеку на сайте. Сначала отключите его там, в «Профиле».",
    ask: "Кому передать это сообщение?", none: "Никому", old: "Это сообщение уже нельзя передать. Напишите его ещё раз.", no: "Не передано.", to: "Передано: ",
    help: "Чтобы ответить человеку, нажмите на его сообщение и выберите «Ответить». Или просто напишите, и я спрошу, кому передать. 👍 значит, что ответ появился в чате сайта.",
    media: "Не передано: фото, файлы и голосовые я пока не передаю. Отправьте их в чате сайта Адонай.", long: "Не передано: сообщение слишком длинное. Разделите его на части.",
    empty: "Не передано: у вас ещё нет личных переписок. Начните разговор в чате сайта Адонай.", left: "Не передано: эта переписка вам больше не доступна.",
    alien: "Не передано: этот Telegram не подключён к сайту Адонай. Подключить его можно на сайте, в «Профиле»." },
  uk: { ok: "Готово, Telegram підключено до вашого входу на сайті Адонай.\n\nСюди приходитимуть особисті повідомлення з чату сайту та повідомлення Donai, ШІ-помічника фірми.\n\nЩоб відповісти, натисніть на повідомлення і виберіть «Відповісти». Відповідь з’явиться в тій самій переписці на сайті, а я поставлю 👍. Вимкнути можна в «Профілі».",
    bad: "Це посилання вже не діє. Відкрийте «Профіль» на сайті Адонай і натисніть «Підключити Telegram» ще раз.", taken: "Цей Telegram уже підключено до іншої людини на сайті. Спочатку вимкніть його там, у «Профілі».",
    ask: "Кому передати це повідомлення?", none: "Нікому", old: "Це повідомлення вже не можна передати. Напишіть його ще раз.", no: "Не передано.", to: "Передано: ",
    help: "Щоб відповісти людині, натисніть на її повідомлення і виберіть «Відповісти». Або просто напишіть, і я запитаю, кому передати. 👍 означає, що відповідь з’явилася в чаті сайту.",
    media: "Не передано: фото, файли та голосові я поки не передаю. Надішліть їх у чаті сайту Адонай.", long: "Не передано: повідомлення задовге. Поділіть його на частини.",
    empty: "Не передано: у вас ще немає особистих переписок. Почніть розмову в чаті сайту Адонай.", left: "Не передано: ця переписка вам більше не доступна.",
    alien: "Не передано: цей Telegram не підключено до сайту Адонай. Підключити його можна на сайті, у «Профілі»." }
};
const MEDIA = ["photo", "document", "voice", "audio", "video", "video_note", "animation", "sticker", "contact", "location", "venue", "poll", "story", "dice"], LIMIT = 4000;
const fit = (j) => { const s = String(j.text || ""); if (s.length <= LIMIT) return s; const end = j.more || "…", c = s.slice(0, LIMIT - end.length); return c.replace(/[\uD800-\uDBFF]$/, "") + end; };   // длинное режем, хвост ведёт на сайт
const hookArgs = async (srv, self, drop) => ({ url: self, secret_token: await srv("hook_key", {}), allowed_updates: ["message", "callback_query"], drop_pending_updates: drop, max_connections: 5 });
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

export async function handle({ method, hook, key, jwt, body }, { srv, asUser, tg, self, push, max = 20 }) {
  const told = async (a) => { try { if (push) await push(a.msg, a.user); } catch (_) { /* сообщение уже в чате, уведомление сайта не обязательно */ } };
  if (method !== "POST") return [405, { error: "method" }];
  if (hook != null) {
    if (!(await srv("hook_ok", { key: hook }))) return [401, { error: "no_access" }];
    const q = body && body.callback_query;
    if (q) {
      const c = q.message && q.message.chat, d = /^r:(\d{1,15}):(\d{1,15})$/.exec(String(q.data || ""));
      if (!c || c.type !== "private" || !q.from || q.from.id !== c.id || !d) return [200, {}];
      const a = await srv("pick", { chat: c.id, mid: Number(d[1]), room: Number(d[2]) }), t = SAY[a.lang] || SAY.ru;
      await tg("answerCallbackQuery", { callback_query_id: q.id });
      await tg("editMessageText", { chat_id: c.id, message_id: q.message.message_id, text: a.r === "ok" ? t.to + (a.name || "") : t[a.r] || t.old });
      if (a.msg) await told(a);
      return [200, {}];
    }
    const m = body && body.message, c = m && m.chat;
    if (!m || !c || c.type !== "private" || !m.from || m.from.is_bot || m.from.id !== c.id || !Number.isSafeInteger(m.message_id)) return [200, {}];
    const s = /^\/start\s+([A-Za-z0-9_-]{1,64})\s*$/.exec(typeof m.text === "string" ? m.text : "");
    if (s) {
      const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(" ") + (m.from.username ? ` (@${m.from.username})` : "");
      const a = await srv("start", { code: s[1], chat: c.id, name });
      await tg("sendMessage", { chat_id: c.id, text: (SAY[a.lang] || SAY.ru)[a.r] || SAY.ru.bad });
      return [200, {}];
    }
    const a = await srv("take", { chat: c.id, mid: m.message_id, reply: (m.reply_to_message && m.reply_to_message.message_id) || null, text: typeof m.text === "string" ? m.text : "", media: MEDIA.some((k) => m[k]) }), t = SAY[a.lang] || SAY.ru;
    const re = { chat_id: c.id, reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true } };
    if (a.r === "ok") {
      if (!(await tg("setMessageReaction", { chat_id: c.id, message_id: m.message_id, reaction: [{ type: "emoji", emoji: "👍" }] })).ok) await tg("sendMessage", { ...re, text: "👍" });
      if (a.msg) await told(a);
    } else if (a.r === "ask") { const z = await tg("sendMessage", { ...re, text: t.ask, reply_markup: { inline_keyboard: [...a.rooms.map((x) => [{ text: x.name, callback_data: `r:${m.message_id}:${x.id}` }]), [{ text: t.none, callback_data: `r:${m.message_id}:0` }]] } });
      if (!z.ok && how(z) === "temp") throw new Error("ask"); }                          // Telegram повторит сообщение, и вопрос уйдёт снова
    else if (a.r !== "none" && t[a.r]) await tg("sendMessage", { ...re, text: t[a.r] });
    return [200, {}];
  }
  if (key != null) {
    if (!/^[a-f0-9]{64}$/.test(key) || !(await srv("send_ok", { key }))) return [401, { error: "no_access" }];
    const out = { sent: 0, failed: 0, later: 0, stop: null };
    if (!tg) return [200, { ...out, stop: "no_token" }];
    if (body && body.action === "hook") return [200, { hook: (await tg("setWebhook", await hookArgs(srv, self, false))).ok, push: push ? ((await push(0, "check").catch(() => null)) || {}).status || null : null }];   // push 400 — уведомления сайта слышат нас, 401 — ключ не принят
    for (let i = 0; i < max; i++) {
      const j = await srv("next", {}); if (!j) break;
      const a = await tg("sendMessage", { chat_id: j.chat, text: fit(j), link_preview_options: { is_disabled: true }, ...(j.quiet ? { disable_notification: true } : {}) }), h = how(a);
      await srv("result", { id: j.id, result: h, wait: a.wait || null, chat: j.chat, tg: (a.result && a.result.message_id) || null });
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
  const w = await tg("setWebhook", await hookArgs(srv, self, true));
  if (!w.ok) return [200, { error: "telegram" }];
  await srv("ready", { bot: g.result.username });
  return [200, { bot: g.result.username }];
}
