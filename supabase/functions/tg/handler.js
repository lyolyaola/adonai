// Telegram-бот Адоная: три входа, каждый со своим пропуском.
// 1) Telegram (пропуск adonai_tg_hook): «Старт» с одноразовым кодом из профиля и сообщения подключённых людей. Куда поставить ответ, решает база (tg_take, tg_pick);
//    текст человека — только данные: его не выполняем и не разбираем. Передано — бот ставит 👍.
//    Фото: к расходному ордеру (бот спрашивает, к какому) или ответом человеку. Голосовые и кружочки бот не принимает и сразу удаляет из переписки с собой (Оля 02.01.2027: «с бота вообще убрать голосовой набор»). Просто текст: вопрос Помощнику (функция ai), ответ приходит сюда же.
//    Кому можно и куда — решает база от имени этого человека (tg_take, tg_pick, tg_put); файлы лежат там же, где у сайта: фото ордера в базе, чат в закрытом хранилище.
// 2) база (ключ adonai_digest_key): разослать очередь, { action: "hook" } — заново назвать Telegram адрес. 3) владелец своим входом: подключить бота.
// Ключ бота есть только внутри tg(); ошибки наружу идут короткими кодами: в адресе запроса к Telegram стоит ключ.
const SAY = {
  ru: { ok: "Готово, Telegram подключён к вашему входу на сайте Адонай.\n\nСюда будут приходить личные сообщения из чата сайта и сообщения Donai, ИИ-помощника фирмы.\n\nЧтобы ответить, нажмите на сообщение и выберите «Ответить». Ответ появится в той же переписке на сайте, а я поставлю 👍. Что ещё я умею: /help. Отключить можно в «Профиле».",
    bad: "Эта ссылка уже не действует. Откройте «Профиль» на сайте Адонай и нажмите «Подключить Telegram» ещё раз.", taken: "Этот Telegram уже подключён к другому человеку на сайте. Сначала отключите его там, в «Профиле».",
    ask: "Кому передать это сообщение?", none: "Никому", old: "Это сообщение уже нельзя передать. Напишите его ещё раз.", no: "Не передано.", to: "Передано: ",
    help: "Ответить коллеге: нажмите на его сообщение и выберите «Ответить». Можно текстом или фото. Голосовые и видеосообщения не принимаю и сразу удаляю.\n\nНаписать первым: /write\n\nФото служебной или чека: пришлите фото, и я спрошу, к какому расходному ордеру его прикрепить.\n\n👍 значит, что сообщение появилось в чате сайта.",
    helpAsk: "Спросить Помощника: просто напишите вопрос, например «сколько в кассе?». Он видит только то, что открыто вам на сайте, и ничего не меняет.\n\n",
    media: "Не передано: принимаю текст и фото. Файлы и видео отправьте в чате сайта Адонай. Если это фото, пришлите его как фото, а не файлом.",
    big: "Не принято: фото слишком большое. Пришлите его как обычное фото, не файлом.", voice: "Голосовые и видеосообщения не принимаю, напишите, пожалуйста, текстом.",
    where: "К какому расходному ордеру прикрепить фото?", found: "К какому из этих прикрепить?", nofound: "Такого расходного ордера за последние три месяца не вижу. Вот последние:", noorders: "Расходных ордеров, открытых вам, не вижу.", many: "уже 5 фото", other: "Другой ордер", mate: "Коллеге в чат", nowhere: "Никуда", find: "Ответьте на это сообщение: номер ордера, сумма или имя.", num: "Номер, сумма или имя",
    put: "Фото прикреплено к ордеру ", puts: "Прикреплено фото: {n}. Ордер ", undo: "Убрать", undone: "Фото убрано из ордера.", closed: "Не прикреплено: этот ордер или касса вам не открыты.", full: "Не прикреплено: в ордере уже 5 фото.", cancelled: "Не прикреплено: этот ордер отменён.", fail: "Не получилось забрать файл из Telegram. Пришлите его ещё раз.",
    write: "Кому написать?", say: "Ответьте на это сообщение, и ваш текст получит: ", msg: "Сообщение",
    ai: "Помощник", limit: "На сегодня вопросов из Telegram достаточно: больше Помощник здесь не ответит до завтра. На сайте Адонай он отвечает без этого ограничения.", aiFail: "Помощник сейчас не ответил. Спросите ещё раз чуть позже или на сайте Адонай.", aiOff: "Помощник сейчас не отвечает: закончились средства на его счёте. Об этом нужно сказать Оле.",
    menu: [["write", "Написать коллеге"], ["help", "Что умеет бот"]], long: "Не передано: сообщение слишком длинное. Разделите его на части.",
    empty: "Не передано: у вас ещё нет личных переписок. Начните разговор в чате сайта Адонай.", left: "Не передано: эта переписка вам больше не доступна.",
    alien: "Не передано: этот Telegram не подключён к сайту Адонай. Подключить его можно на сайте, в «Профиле»." },
  uk: { ok: "Готово, Telegram підключено до вашого входу на сайті Адонай.\n\nСюди приходитимуть особисті повідомлення з чату сайту та повідомлення Donai, ШІ-помічника фірми.\n\nЩоб відповісти, натисніть на повідомлення і виберіть «Відповісти». Відповідь з’явиться в тій самій переписці на сайті, а я поставлю 👍. Що ще я вмію: /help. Вимкнути можна в «Профілі».",
    bad: "Це посилання вже не діє. Відкрийте «Профіль» на сайті Адонай і натисніть «Підключити Telegram» ще раз.", taken: "Цей Telegram уже підключено до іншої людини на сайті. Спочатку вимкніть його там, у «Профілі».",
    ask: "Кому передати це повідомлення?", none: "Нікому", old: "Це повідомлення вже не можна передати. Напишіть його ще раз.", no: "Не передано.", to: "Передано: ",
    help: "Відповісти колезі: натисніть на його повідомлення і виберіть «Відповісти». Можна текстом або фото. Голосові та відеоповідомлення не приймаю й одразу видаляю.\n\nНаписати першим: /write\n\nФото службової чи чека: надішліть фото, і я запитаю, до якого видаткового ордера його прикріпити.\n\n👍 означає, що повідомлення з’явилося в чаті сайту.",
    helpAsk: "Запитати Помічника: просто напишіть запитання, наприклад «скільки в касі?». Він бачить лише те, що відкрито вам на сайті, і нічого не змінює.\n\n",
    media: "Не передано: приймаю текст і фото. Файли й відео надішліть у чаті сайту Адонай. Якщо це фото, надішліть його як фото, а не файлом.",
    big: "Не прийнято: фото завелике. Надішліть його як звичайне фото, не файлом.", voice: "Голосові та відеоповідомлення не приймаю, напишіть, будь ласка, текстом.",
    where: "До якого видаткового ордера прикріпити фото?", found: "До якого з цих прикріпити?", nofound: "Такого видаткового ордера за останні три місяці не бачу. Ось останні:", noorders: "Видаткових ордерів, відкритих вам, не бачу.", many: "уже 5 фото", other: "Інший ордер", mate: "Колезі в чат", nowhere: "Нікуди", find: "Дайте відповідь на це повідомлення: номер ордера, сума або ім’я.", num: "Номер, сума або ім’я",
    put: "Фото прикріплено до ордера ", puts: "Прикріплено фото: {n}. Ордер ", undo: "Прибрати", undone: "Фото прибрано з ордера.", closed: "Не прикріплено: цей ордер або каса вам не відкриті.", full: "Не прикріплено: в ордері вже 5 фото.", cancelled: "Не прикріплено: цей ордер скасовано.", fail: "Не вдалося забрати файл із Telegram. Надішліть його ще раз.",
    write: "Кому написати?", say: "Дайте відповідь на це повідомлення, і ваш текст отримає: ", msg: "Повідомлення",
    ai: "Помічник", limit: "На сьогодні запитань із Telegram досить: більше Помічник тут не відповість до завтра. На сайті Адонай він відповідає без цього обмеження.", aiFail: "Помічник зараз не відповів. Запитайте ще раз трохи пізніше або на сайті Адонай.", aiOff: "Помічник зараз не відповідає: закінчилися кошти на його рахунку. Про це треба сказати Олі.",
    menu: [["write", "Написати колезі"], ["help", "Що вміє бот"]], long: "Не передано: повідомлення задовге. Поділіть його на частини.",
    empty: "Не передано: у вас ще немає особистих переписок. Почніть розмову в чаті сайту Адонай.", left: "Не передано: ця переписка вам більше не доступна.",
    alien: "Не передано: цей Telegram не підключено до сайту Адонай. Підключити його можна на сайті, у «Профілі»." }
};
const MEDIA = ["document", "audio", "video", "video_note", "animation", "sticker", "contact", "location", "venue", "poll", "story", "dice"], LIMIT = 4000;
export const told = new Map();   // кому и когда сказано «напишите текстом»: на несколько записей подряд (минута) одна строчка. Память этой копии функции: после её перезапуска строчка может прийти ещё раз
const fit = (j) => { const s = String(j.text || ""); if (s.length <= LIMIT) return s; const end = j.more || "…", c = s.slice(0, LIMIT - end.length); return c.replace(/[\uD800-\uDBFF]$/, "") + end; };   // длинное режем, хвост ведёт на сайт
// «12761 · 31.12 · 1 250 ₴ · Имя»
const money = (v) => { const [a, b] = Number(v || 0).toFixed(2).split("."); return a.replace(/\B(?=(\d{3})+$)/g, " ") + (b === "00" ? "" : "," + b) + " ₴"; };
const line = (o) => [o.no || "б/н", o.day, money(o.sum), o.who].filter(Boolean).join(" · ");
const btn = (text, data) => ({ text, callback_data: data });
// вопрос «к какому ордеру»: список словами, под ним кнопки с номерами строк
function whereTo(a, t) {
  const L = a.orders || [], many = new Set(L.map((o) => o.desk)).size > 1, nums = L.map((o, i) => [o, i + 1]).filter(([o]) => o.n < 5).map(([o, i]) => btn(String(i), `o:${a.mid}:${o.id}`)), rows = [];
  for (let i = 0; i < nums.length; i += 3) rows.push(nums.slice(i, i + 3));
  return { text: [!L.length ? t.noorders : a.found === false ? t.nofound : a.found ? t.found : t.where, L.map((o, i) => `${i + 1}. ${line(o)}${many ? " · " + o.desk : ""}${o.n >= 5 ? ` (${t.many})` : ""}`).join("\n")].filter(Boolean).join("\n\n"),
    reply_markup: { inline_keyboard: [...rows, [btn(t.other, `f:${a.mid}`), ...(a.chat ? [btn(t.mate, `c:${a.mid}`)] : [])], [btn(t.nowhere, `r:${a.mid}:0`)]] } };
}
const whom = (a, mid, t) => ({ text: t.ask, reply_markup: { inline_keyboard: [...a.rooms.map((x) => [btn(x.name, `r:${mid}:${x.id}`)]), [btn(t.none, `r:${mid}:0`)]] } });
const b64 = (u) => { let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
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
    return { ok: false, why: s.slice(0, 120), n: (d && d.error_code) || r.status, wait: d && d.parameters && d.parameters.retry_after, gone: /chat not found|user is deactivated|bot was blocked/i.test(s) };
  };
}
// файл человека из Telegram: байты или null. В адресе стоит ключ бота, поэтому адрес и ошибка наружу не выходят
export function files(token, tg, base = "https://api.telegram.org", timeout = 20000) {
  return async (id, max) => {
    const g = await tg("getFile", { file_id: id }), path = g.ok && g.result && g.result.file_path; if (!path || !/^[\w./-]+$/.test(path) || path.includes("..") || g.result.file_size > max) return null;
    try { const r = await fetch(`${base}/file/bot${token}/${path}`, { signal: AbortSignal.timeout(timeout) }); if (!r.ok) return null; const u = new Uint8Array(await r.arrayBuffer()); return u.length && u.length <= max ? u : null; } catch (_) { return null; }
  };
}
const how = (a) => a.ok ? "sent" : a.lost ? "unknown" : a.n === 403 || a.gone ? "blocked" : a.n === 401 || a.n === 404 || a.n === 429 ? "wait" : a.n === 400 ? "perm" : "temp";

// кнопка «Меню» у бота: всем по-украински, владельцу на его языке
async function menu(srv, tg) {
  const m = await srv("menu", {}).catch(() => null), cmd = (l) => (SAY[l] || SAY.uk).menu.map(([command, description]) => ({ command, description })); await tg("setMyCommands", { commands: cmd("uk") });
  for (const x of (m && m.own) || []) await tg("setMyCommands", { commands: cmd(x.lang), scope: { type: "chat", chat_id: x.chat } });
}

export async function handle({ method, hook, key, jwt, body }, { srv, asUser, tg, self, push, file, store, drop, ask, later, max = 20 }) {
  const notify = async (a) => { try { if (push) await push(a.msg, a.user); } catch (_) { /* сообщение уже в чате, уведомление сайта не обязательно */ } };
  const react = async (chat, mid) => { if (!(await tg("setMessageReaction", { chat_id: chat, message_id: mid, reaction: [{ type: "emoji", emoji: "👍" }] })).ok) await tg("sendMessage", { chat_id: chat, text: "👍", reply_parameters: { message_id: mid, allow_sending_without_reply: true } }); };
  // забрать файлы из Telegram и поставить на место; что не встало, не остаётся нигде
  const place = async (chat, jobs) => {
    const out = [];
    for (const j of jobs) {
      if (j.kind !== "photo") { await srv("put", { chat, mid: j.mid, fail: true }); out.push({ r: "voice", mid: j.mid }); continue; }   // старая кнопка «Кому передать?» под голосовым: не передаём
      let u = await file(j.file, 510_000), a; if (u && !(u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff)) u = null;
      if (u && j.path && !(await store(j.path, u, "image/jpeg").catch(() => false))) u = null;
      try { a = await srv("put", { chat, mid: j.mid, ...(u ? j.path ? { path: j.path } : { image: "data:image/jpeg;base64," + b64(u) } : { fail: true }) }); }
      catch (e) { if (u && j.path) await drop(j.path).catch(() => {}); throw e; }
      if (u && j.path && a.r !== "ok") await drop(j.path).catch(() => {});
      if (a.msg) await notify(a);
      out.push({ ...a, mid: j.mid });
    }
    return out;
  };
  const putSay = (r, t) => { const ok = r.filter((x) => x.r === "ok"), bad = r.find((x) => x.r !== "ok" && x.r !== "none"), o = ok.find((x) => x.order); return { text: [ok.length ? o ? (ok.length > 1 ? t.puts.replace("{n}", ok.length) : t.put) + line(o.order) : t.to + (ok[0].name || "") : "", bad ? t[bad.r] || t.fail : ""].filter(Boolean).join("\n\n") || t.old, ...(o ? { reply_markup: { inline_keyboard: [[btn(t.undo, `x:${o.mid}`)]] } } : {}) }; };
  // вопрос Помощнику: функция ai читает данные правами этого человека; ответ — сюда, ответить на него — спросить дальше
  const answer = async (chat, mid, t) => {
    const re = { chat_id: chat, reply_parameters: { message_id: mid, allow_sending_without_reply: true }, link_preview_options: { is_disabled: true } };
    const typing = setInterval(() => { tg("sendChatAction", { chat_id: chat, action: "typing" }).catch(() => {}); }, 5000); let a = null;
    try { await tg("sendChatAction", { chat_id: chat, action: "typing" }); a = await ask(chat, mid); } catch (_) { a = null; } finally { clearInterval(typing); }
    const said = a && a.text ? String(a.text) : "", z = await tg("sendMessage", { ...re, text: said ? fit({ text: `${t.ai}:\n${said}` }) : a && a.error === "no_balance" ? t.aiOff : t.aiFail });
    if (z.ok && said) await srv("mark", { chat, tg: z.result.message_id, what: "ai" });
    await srv("ask_done", { chat, mid, ok: !!said && z.ok });
  };
  if (method !== "POST") return [405, { error: "method" }];
  if (hook != null) {
    if (!(await srv("hook_ok", { key: hook }))) return [401, { error: "no_access" }];
    const q = body && body.callback_query;
    if (q) {
      const c = q.message && q.message.chat, d = /^(?:(r|o):(\d{1,15}):(\d{1,15})|([cfx]):(\d{1,15})|(w):(\d{1,15}))$/.exec(String(q.data || ""));
      if (!c || c.type !== "private" || !q.from || q.from.id !== c.id || !d) return [200, {}];
      const act = d[1] || d[4] || d[6], a = await srv("pick", { chat: c.id, do: act, mid: act === "w" ? null : Number(d[2] || d[5]), room: act === "r" ? Number(d[3]) : act === "w" ? Number(d[7]) : null, op: act === "o" ? Number(d[3]) : null }), t = SAY[a.lang] || SAY.ru;
      const edit = (x) => tg("editMessageText", { chat_id: c.id, message_id: q.message.message_id, ...x });
      await tg("answerCallbackQuery", { callback_query_id: q.id });
      if (a.r === "none") return [200, {}];
      if (a.r === "put") { await edit(putSay(await place(c.id, a.jobs), t)); return [200, {}]; }
      if (a.r === "ask") { await edit(whom(a, a.mid, t)); return [200, {}]; }
      if (a.r === "find" || a.r === "say") {                                                // ответ на эту подсказку бота попадёт куда надо: поле ответа Telegram откроет сам
        const z = await tg("sendMessage", { chat_id: c.id, text: a.r === "find" ? t.find : t.say + (a.name || ""), reply_markup: { force_reply: true, input_field_placeholder: a.r === "find" ? t.num : t.msg } });
        if (z.ok) await srv("mark", { chat: c.id, tg: z.result.message_id, ...(a.r === "find" ? { what: "find", mid: a.mid } : { what: "room", room: a.room }) });
        return [200, {}];
      }
      await edit({ text: a.r === "ok" ? t.to + (a.name || "") : t[a.r] || t.old });
      if (a.msg) await notify(a);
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
    const big = Array.isArray(m.photo) ? m.photo.filter((x) => x && typeof x.file_id === "string" && !(x.file_size > 510_000)).sort((x, y) => x.width * x.height - y.width * y.height).pop() : null, str = (x) => typeof x === "string" ? x : "";
    const speech = !!(m.voice || m.video_note), a = await srv("take", { chat: c.id, mid: m.message_id, reply: (m.reply_to_message && m.reply_to_message.message_id) || null, text: str(m.text) || str(m.caption), media: speech || MEDIA.some((k) => m[k]), ...(m.media_group_id ? { grp: String(m.media_group_id) } : {}),
      ...(Array.isArray(m.photo) ? { photo: big ? { id: big.file_id, size: big.file_size || 0 } : {} } : {}) }), t = SAY[a.lang] || SAY.ru;
    const re = { chat_id: c.id, reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true } }, must = async (x) => { const z = await tg("sendMessage", { ...re, ...x }); if (!z.ok && how(z) === "temp") throw new Error("ask"); };   // Telegram повторит сообщение, и вопрос уйдёт снова
    if (a.r === "ok") { await react(c.id, m.message_id); if (a.msg) await notify(a); }
    else if (a.r === "put") { const r = await place(c.id, a.jobs); if (r.every((x) => x.r === "ok")) await react(c.id, m.message_id); else if (r.some((x) => x.r !== "none")) await tg("sendMessage", { ...re, ...putSay(r, t) }); }
    else if (a.r === "where") await must(whereTo(a, t));
    else if (a.r === "ask") await must(whom(a, m.message_id, t));
    else if (a.r === "write") await must({ text: t.write, reply_markup: { inline_keyboard: a.rooms.map((x) => [btn(x.name, `w:${x.id}`)]) } });
    else if (a.r === "ai") { const w = answer(c.id, m.message_id, t).catch(() => {}); if (later) later(w); else await w; }              // Telegram ждать не заставляем, иначе он пришлёт вопрос ещё раз
    else if (a.r === "help") await tg("sendMessage", { ...re, text: (a.ask ? t.helpAsk : "") + t.help });
    else if (a.r === "media" && speech) {                                                     // «media» база отвечает только подключённому человеку; удаляем одно это сообщение
      const gone = (await tg("deleteMessage", { chat_id: c.id, message_id: m.message_id })).ok, now = Date.now();
      if (now - (told.get(c.id) || 0) > 60_000) { told.set(c.id, now); if (!(await tg("sendMessage", gone ? { chat_id: c.id, text: t.voice } : { ...re, text: t.voice })).ok) told.delete(c.id); }
    }
    else if (a.r !== "none" && typeof t[a.r] === "string") await tg("sendMessage", { ...re, text: t[a.r] });
    return [200, {}];
  }
  if (key != null) {
    if (!/^[a-f0-9]{64}$/.test(key) || !(await srv("send_ok", { key }))) return [401, { error: "no_access" }];
    const out = { sent: 0, failed: 0, later: 0, stop: null };
    if (!tg) return [200, { ...out, stop: "no_token" }];
    // временно, для разбора: что Telegram думает об адресе бота и об отдельном сообщении. Зовёт только база своим ключом
    if (body && body.action === "check") { const w = await tg("getWebhookInfo"), i = w.result || {}; return [200, { ok: w.ok, pending: i.pending_update_count, err_at: i.last_error_date, err: i.last_error_message, sync: i.last_synchronization_error_date, kinds: i.allowed_updates, max: i.max_connections }]; }
    if (body && body.action === "gone") { const r = []; for (const mid of body.mids || []) { const z = await tg("deleteMessage", { chat_id: body.chat, message_id: mid }); r.push([mid, z.ok, z.n, z.why]); } return [200, { r }]; }
    if (body && body.action === "hook") await menu(srv, tg);
    if (body && body.action === "hook") return [200, { hook: (await tg("setWebhook", await hookArgs(srv, self, false))).ok, push: push ? ((await push(0, "check").catch(() => null)) || {}).status || null : null }];   // push 400 — уведомления сайта слышат нас, 401 — ключ не принят
    for (const x of (await srv("lost", {}).catch(() => null)) || []) await tg("sendMessage", { chat_id: x.chat, text: (SAY[x.lang] || SAY.ru)[x.kind === "ai" ? "aiFail" : "fail"], reply_parameters: { message_id: x.mid, allow_sending_without_reply: true } });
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
  await srv("ready", { bot: g.result.username }); await menu(srv, tg);
  return [200, { bot: g.result.username }];
}
