/* Чат сотрудников (Оля, 20.12.2026): вместо Вайбера. Общий чат, группы и личные переписки; фото, файлы, голосовые;
   уведомления на телефон. Переписку видят только участники; встроенный помощник не получает историю чата.
   Сообщения идут только через функции базы chat_*; файлы лежат в закрытом хранилище chat-files/<чат>/<автор>/. */
(function () {
  const BUCKET = "chat-files", MAX_FILE = 10 * 1024 * 1024, MAX_VOICE = 120;
  const FILE_TYPES = ["application/pdf", "text/plain", "text/csv", "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "image/jpeg", "image/png", "image/webp"];
  const EXT = { "application/pdf": "pdf", "text/plain": "txt", "text/csv": "csv", "application/msword": "doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.ms-excel": "xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
    "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/aac": "aac", "audio/mpeg": "mp3" };
  const files = new Map(); // path -> object URL, kept while the page is open
  let receiptGeneration = 0;
  let ctx = null, rooms = [], cur = null, thread = null, people = null, timer = null, listTimer = null, rec = null, busy = false, q = "", aiBusy = false;
  // «ИИ, …» or «помощник, …» at the start of a message asks the site's assistant (v109, 20.12.2026).
  const callsAi = (s) => ctx.ai && /^\s*@?(donai|донай|ии|ai|ші|помощник|помічник)[\s,:!.?]/i.test(String(s || "") + " ");

  const tr = (r, u, e) => ctx.lang === "uk" ? u : ctx.lang === "en" ? e : r;
  const $ = (s) => ctx.main.querySelector(s);
  const ic = (p) => `<svg class="i" viewBox="0 0 24 24">${p}</svg>`;
  const IC = {
    clip: ic('<path d="M21 11l-8.5 8.5a5 5 0 01-7-7L14 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 7"/>'),
    cam: ic('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
    mic: ic('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>'),
    send: ic('<path d="M4 12l16-8-6 16-2-7z"/>'),
    eye: ic('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    file: ic('<path d="M6 2h8l5 5v15H6z"/><path d="M14 2v5h5"/>'),
    back: ic('<path d="M15 5l-7 7 7 7"/>'),
    stop: ic('<rect x="7" y="7" width="10" height="10" rx="2"/>'),
    x: ic('<path d="M6 6l12 12M18 6 6 18"/>'),
    bell: ic('<path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>'),
    spark: ic('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>')
  };
  const KF = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const when = (ts) => { const p = {}; KF().formatToParts(new Date(ts)).forEach((x) => { p[x.type] = x.value; }); return { day: `${p.day}.${p.month}`, time: `${p.hour}:${p.minute}` }; };
  const today = () => when(Date.now()).day;
  const size = (n) => n > 1048576 ? (n / 1048576).toFixed(1).replace(".0", "") + " " + tr("МБ", "МБ", "MB") : Math.max(1, Math.round(n / 1024)) + " " + tr("КБ", "КБ", "KB");
  const secs = (n) => Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
  const ini = (s) => (String(s || "?").trim()[0] || "?").toUpperCase();
  const COLORS = [0, 1, 2, 3, 4, 5, 6]; // classes ch-c0…ch-c6 in chat.css: the site allows no inline styles
  const color = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % COLORS.length; };
  // Кружочек человека: его фото, а без фото — буква (Оля, 27.12.2026: «и в переписке, везде»).
  const face = (uid, name, cls = "") => {
    const c = `ch-av ch-c${color(name)}${cls ? " " + cls : ""}`;
    return ctx.ava ? ctx.ava(uid, name, c, ini(name)) : `<span class="${c}">${ctx.esc(ini(name))}</span>`;
  };
  // База даёт имена без id: берём человека, только если имя совпало ровно с одним, иначе остаётся буква.
  const idByName = (name) => {
    const ids = (people || []).filter((p) => p.name === name).map((p) => p.id);
    if (ctx.myName && ctx.myName() === name) ids.push(ctx.me());
    return ids.length === 1 ? ids[0] : null;
  };
  const peerOf = (r) => {
    if (!r || r.kind !== "direct") return null;
    const f = faces.get(r.id); if (f && f.peer) return f.peer;
    if (r.last && r.last.author_id && r.last.author_id !== ctx.me()) return r.last.author_id;
    const m = (r.msgs || []).find((x) => !x.ai && x.author_id !== ctx.me());
    return m ? m.author_id : idByName(r.title);
  };
  // Группы и общий чат: выбранное фото или значок, иначе простой значок (Оля, 27.12.2026).
  const faces = new Map(); // чат -> { icon, img, v, edit, peer }
  const FACES = [["people", "users"], ["cash", "wallet"], ["box", "box"], ["truck", "truck"], ["milk"], ["shop", "store"], ["factory", "factory"], ["doc", "clipboard"], ["phone"], ["star"], ["heart"], ["bell"]];
  const OWN = {
    milk: '<path d="M9 3h6M10 3v4l-2 3v10a1 1 0 001 1h6a1 1 0 001-1V10l-2-3V3M8 14h8"/>',
    phone: '<path d="M6 3h3l2 5-2.5 1.5a11 11 0 006 6L16 13l5 2v3a3 3 0 01-3 3A15 15 0 013 6a3 3 0 013-3z"/>',
    star: '<path d="M12 3l2.7 5.8 6.3.8-4.6 4.3 1.2 6.3L12 17.100l-5.600 3.100 1.200-6.300L3 9.600l6.300-.8z"/>',
    heart: '<path d="M12 20S4 15 4 9.200A4.200 4.200 0 0112 7a4.200 4.200 0 018 2.200C20 15 12 20 12 20z"/>'
  };
  const glyph = (k) => OWN[k] ? ic(OWN[k]) : k === "bell" ? IC.bell : (ctx.icons && ctx.icons[(FACES.find((x) => x[0] === k) || [])[1] || k]) || "";
  const roomFace = (r, name) => {
    if (r.kind === "direct") return face(peerOf(r), name);
    const f = faces.get(r.id) || {}, g = glyph(f.icon || (r.kind === "all" ? "building" : "people"));
    return f.img ? `<span class="ch-av has-img"><img src="${ctx.esc(f.img)}" alt=""></span>` : `<span class="ch-av ch-c${color(name)}">${g || ctx.esc(ini(name))}</span>`;
  };
  const drawHead = () => {
    const h = $("#chHav"); if (!h || !thread) return;
    const name = thread.kind === "all" ? tr("Общий чат", "Загальний чат", "Everyone") : thread.title || "—", f = faces.get(thread.id), pic = roomFace(thread, name);
    h.innerHTML = f && f.edit ? `<button type="button" class="ch-fbtn" id="chFace" title="${tr("Значок или фото группы", "Значок або фото групи", "Group icon or photo")}">${pic}<i>${ctx.icons ? ctx.icons.pen : ""}</i></button>` : pic;
    const b = $("#chFace"); if (b) b.onclick = editFace;
  };
  async function loadFaces() {
    const have = {}; faces.forEach((f, id) => { if (f.img) have[id] = f.v; });
    let d; try { d = await ctx.Api.rpc("chat_faces", { p: { have } }); } catch (_) { return; } // остаются простые значки
    let changed = false;
    for (const x of d || []) {
      const o = faces.get(x.room) || {}, n = { icon: x.icon, v: x.v, edit: x.edit, peer: x.peer, img: x.img || (o.v === x.v ? o.img : null) };
      if (o.v !== n.v || o.edit !== n.edit || o.peer !== n.peer) { faces.set(x.room, n); changed = true; }
    }
    if (changed) { drawList(); drawHead(); }
  }
  function editFace() {
    const id = thread.id, f = faces.get(id) || {};
    ctx.openDrawer(`<div class="ch-new"><h2>${tr("Значок группы", "Значок групи", "Group icon")}</h2>
      <div class="ch-faces">${FACES.map(([k]) => `<button type="button" class="${f.icon === k ? "on" : ""}" data-f="${k}" aria-label="${k}">${glyph(k)}</button>`).join("")}</div>
      <button type="button" class="btn btn-primary" data-fp>${tr("Поставить фото", "Поставити фото", "Use a photo")}</button>
      ${f.icon || f.img ? `<button type="button" class="btn" data-fx>${tr("Убрать", "Прибрати", "Remove")}</button>` : ""}</div>`);
    const box = document.querySelector(".ch-new");
    const save = async (p) => {
      try { await ctx.Api.rpc("chat_face_set", { p: { room: id, ...p } }); } catch (ex) { fail(ex); return; }
      ctx.closeDrawer(); await loadFaces();
    };
    box.onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.f) return save({ icon: b.dataset.f });
      if ("fx" in b.dataset) return save({});
      if ("fp" in b.dataset) {
        const file = await ctx.attachPick(b, "image/*"); if (!file) return;
        let img; try { img = await ctx.square(file); } catch (_) { ctx.toast(tr("Не получилось прочитать фото", "Не вдалося прочитати фото", "Couldn't read the photo")); return; }
        save({ img });
      }
    };
  }
  const rnd = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  const fmt = (s) => ctx.esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>').replace(/\n/g, "<br>");
  const fail = (ex) => {
    const m = String((ex && ex.message) || ex || "");
    ctx.toast(/text_too_long/.test(m) ? tr("Слишком длинный текст", "Задовгий текст", "Text too long")
      : /no_access/.test(m) ? tr("Нет прав на это действие", "Немає прав на цю дію", "Not allowed")
      : /upload_failed_413|too_big/.test(m) ? tr("Файл больше 10 МБ", "Файл більший за 10 МБ", "File is over 10 MB")
      : /upload_failed_415|bad_type/.test(m) ? tr("Такой файл нельзя отправить", "Такий файл не можна надіслати", "This file type can't be sent")
      : /bad_name/.test(m) ? tr("Название от 2 до 60 букв", "Назва від 2 до 60 літер", "Name: 2 to 60 letters")
      : tr("Не получилось. Попробуйте ещё раз.", "Не вдалося. Спробуйте ще раз.", "Didn't work. Try again."));
  };
  const lastLine = (r) => {
    const l = r.last; if (!l) return tr("Пока нет сообщений", "Поки немає повідомлень", "No messages yet");
    const who = r.kind !== "direct" && l.author ? (l.author === "ИИ-помощник" ? "Donai" : l.author.split(" ")[0]) + ": " : "";
    const what = l.kind === "photo" ? tr("Фото", "Фото", "Photo") : l.kind === "voice" ? tr("Голосовое", "Голосове", "Voice") : l.kind === "file" ? tr("Файл", "Файл", "File") : l.text;
    return who + what;
  };

  async function fileUrl(path) {
    if (files.has(path)) return files.get(path);
    const u = URL.createObjectURL(await ctx.Api.download(BUCKET, path));
    files.set(path, u); return u;
  }

  /* ---------- layout ---------- */
  function shell() {
    ctx.main.innerHTML = `<div class="ch fade-in" id="ch">
      <aside class="ch-list">
        <div class="ch-lhead"><h1 class="page-title">${tr("Чат", "Чат", "Chat")}</h1>
          <button class="btn btn-sm" id="chNew">+ ${tr("Новая", "Нова", "New")}</button></div>
        <input class="input ch-find" id="chFind" type="search" placeholder="${tr("Поиск по названию или имени", "Пошук за назвою чи ім'ям", "Search by name")}" autocomplete="off">
        <div class="ch-rows" id="chRows"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>
        <div class="ch-push hidden" id="chPush"></div>
      </aside>
      <section class="ch-room" id="chRoom"><div class="ch-empty">${tr("Выберите переписку слева", "Оберіть листування ліворуч", "Pick a conversation")}</div></section>
    </div>`;
    $("#chNew").onclick = startNew;
    $("#chFind").oninput = (e) => { q = e.target.value.trim().toLowerCase(); drawList(); };
    $("#chRows").onclick = (e) => { const b = e.target.closest("[data-room]"); if (b) open(Number(b.dataset.room)); };
    drawPush();
  }

  function listSound(r) {
    if (!r.mine) return "";
    const v = r.silent;
    const label = v === true ? tr("Звук выключен","Звук вимкнено","Sound off") : v === false ? tr("Звук включён","Звук увімкнено","Sound on") : tr("Звук не определён","Звук не визначено","Sound unknown");
    return `<span class="ch-list-sound${v === true ? " muted" : v === false ? " audible" : " unknown"}" role="img" aria-label="${ctx.esc(label)}" title="${ctx.esc(label)}">${IC.bell}${v === true ? '<span class="ch-list-slash" aria-hidden="true"></span>' : v === false ? "" : '<span class="ch-list-question" aria-hidden="true">?</span>'}</span>`;
  }
  function listUnread(r) {
    const n = Number(r.unread);
    if(!r.mine || !Number.isSafeInteger(n) || n<=0) return "";
    const label = tr("Непрочитанных: ","Непрочитаних: ","Unread: ")+n;
    return `<span class="badge-count ch-list-unread" title="${ctx.esc(label)}" aria-label="${ctx.esc(label)}">${n>999?"999+":n}</span>`;
  }
  function drawList() {
    const box = $("#chRows"); if (!box) return;
    const list = rooms.filter((r) => !q || String(r.title).toLowerCase().includes(q));
    box.innerHTML = list.length ? list.map((r) => {
      const t = r.last_at ? when(r.last_at) : null;
      const name = r.kind === "all" ? tr("Общий чат", "Загальний чат", "Everyone") : r.title || "—";
      const sub = "";
      return `<button class="ch-row${cur === r.id ? " on" : ""}" data-room="${r.id}">
        ${roomFace(r, name)}
        <span class="ch-rt"><b>${ctx.esc(name)}${sub ? ` <i>${sub}</i>` : ""}</b><span>${ctx.esc(lastLine(r))}</span></span>
        <span class="ch-rm"><span class="ch-list-time">${t ? (t.day === today() ? t.time : t.day) : ""}</span><span class="ch-list-indicators">${listSound(r)}${listUnread(r)}</span></span></button>`;
    }).join("") : `<div class="ch-none">${tr("Ничего не нашлось", "Нічого не знайшлося", "Nothing found")}</div>`;
  }

  async function loadList() {
    rooms = (await ctx.Api.rpc("chat_list", { p: {} })) || [];
    drawList(); ctx.count();
  }

  /* ---------- a room ---------- */
  // Status covers only authenticated group members; no toggle or attendance accounting.
  let pingUser = null, pingAt = 0, presenceReadAt = 0;
  function pingPresence(Api) {
    if (document.visibilityState !== "visible" || !Api.signedIn || !Api.user?.id) return;
    const now = Date.now(), user = Api.user.id;
    if (pingUser === user && now - pingAt < 60000) return;
    pingUser = user; pingAt = now;
    Api.rpc("chat_presence_ping", {}).catch(() => {});
  }
  function presenceText(p) {
    if (p.online === true) return tr("В сети", "У мережі", "Online");
    if (!p.last_at || !Number.isFinite(Date.parse(p.last_at))) return tr("Нет данных", "Немає даних", "No data");
    const d = when(p.last_at);
    return tr("Был(а) ", "Був(ла) ", "Last seen ") + d.day + " " + d.time;
  }
  async function refreshPresence(force = false) {
    if (!thread || thread.kind !== "group" || !thread.can_write || cur !== thread.id || document.visibilityState !== "visible") return;
    const roomId = thread.id, now = Date.now(), box = $("#chPresence");
    if (!box || (!force && now - presenceReadAt < 15000)) return;
    presenceReadAt = now;
    try {
      const people = await ctx.Api.rpc("chat_presence", {p:{room:roomId}});
      if (cur !== roomId || thread?.id !== roomId || $("#chPresence") !== box) return;
      if (!Array.isArray(people)) throw new Error("bad_presence");
      box.innerHTML = people.map(p => `<span class="ch-pr-person"><span class="ch-pr-av">${face(idByName(p.name), p.name || "—", "ch-av-xs")}<i class="ch-pr-dot${p.online === true ? ' online' : ''}" aria-hidden="true"></i></span><b>${ctx.esc(p.name || "—")}</b><span>${ctx.esc(presenceText(p))}</span></span>`).join("");
    } catch (_) {
      if (cur === roomId && $("#chPresence") === box) box.textContent = tr("Статус недоступен", "Статус недоступний", "Status unavailable");
    }
  }
  async function open(id) {
    cur = id; thread = null; stopRec(true); drawList();
    $("#ch").classList.add("open");
    const room = $("#chRoom");
    room.innerHTML = `<div class="ch-empty"><div class="sk sk-line"></div></div>`;
    try {
      const d = await ctx.Api.rpc("chat_thread", { p: { room: id, after: 0 } });
      if (cur !== id) return;
      thread = { id, ...d, msgs: d.msgs || [] };
    } catch (ex) { room.innerHTML = `<div class="ch-empty">${tr("Не получилось загрузить", "Не вдалося завантажити", "Couldn't load")}</div>`; return; }
    const r = rooms.find((x) => x.id === id); if (r) r.unread = 0; drawList(); ctx.count();
    const name = thread.kind === "all" ? tr("Общий чат", "Загальний чат", "Everyone") : thread.title || "—";
    const sub = thread.kind === "all" ? tr("все сотрудники", "усі співробітники", "all staff")
      : thread.kind === "direct" ? tr("личная переписка", "особисте листування", "private chat")
      : (thread.members || []).join(", ");
    room.innerHTML = `
      <div class="ch-head"><button class="ch-back" id="chBack" aria-label="${tr("Назад", "Назад", "Back")}">${IC.back}</button>
        <span class="ch-hav" id="chHav"></span>
        <div class="ch-ht"><b>${ctx.esc(name)}</b><span>${ctx.esc(sub)}</span></div><button type="button" class="ch-sound" id="chSound" disabled aria-label="${tr("Настройка звука","Налаштування звуку","Sound setting")}">${IC.bell}</button></div>
      ${thread.kind === "group" && thread.can_write ? `<div id="chPresence" class="ch-presence" title="${tr("Статус в Адонае. Обновляется автоматически, без отключения; не означает рабочее время.", "Статус в Адонаї. Оновлюється автоматично, без вимкнення; не означає робочий час.", "Adonai presence. Updates automatically; not working hours.")}">${tr("Уточняем статус…", "Уточнюємо статус…", "Checking presence…")}</div>` : ""}
      ${ctx.ai && thread.can_write ? `<div class="ch-note ch-ainote">${IC.spark}<span>${ctx.esc(tr("Чтобы спросить Donai, начните сообщение с «Donai,» или нажмите звёздочку. Его ответ видят все в этой переписке.", "Щоб запитати Donai, почніть повідомлення з «Donai,» або натисніть зірочку. Його відповідь бачать усі в цьому листуванні.", "To ask Donai, start with «Donai,» or tap the star. Everyone in this chat sees its answer.") + " " + ctx.aiExt())}</span></div>` : ""}
      <div class="ch-msgs" id="chMsgs"></div>
      ${thread.can_write ? `<div class="ch-bar" id="chBar">
        ${thread.kind === "group" && (thread.members || []).length > 1 ? `<div class="ch-mention-hint" id="chMentionHint" role="status" hidden>${tr("Напишите @Дот и вопрос. Ответит ваш личный Дот, если он подключён к этой группе.", "Напишіть @Дот і запитання. Відповість ваш особистий Дот, якщо він підключений до цієї групи.", "Type @Dot and your question. Your personal Dot replies if connected to this group.")}</div>` : ""}
        <button class="ch-ic" data-a="att" title="${tr("Фото, файл или скриншот", "Фото, файл або скриншот", "Photo, file or screenshot")} (${ctx.pasteKeys()})">${IC.clip}</button>
        <textarea class="ch-in" id="chIn" rows="1" maxlength="4000" placeholder="${tr("Сообщение", "Повідомлення", "Message")}"></textarea>
        <button class="ch-ic" data-a="mic" id="chMic" title="${tr("Голосовое", "Голосове", "Voice")}">${IC.mic}</button>
        ${ctx.ai ? `<button class="ch-ic ch-aib" data-a="ai" title="${tr("Отправить и спросить Donai", "Надіслати й запитати Donai", "Send and ask Donai")}">${IC.spark}</button>` : ""}
        <button class="ch-ic ch-send" data-a="send" title="${tr("Отправить", "Надіслати", "Send")}">${IC.send}</button>
      </div>` : `<div class="ch-ro">${tr("Вы читаете эту переписку. Писать в неё могут только её участники.", "Ви читаєте це листування. Писати можуть лише його учасники.", "You can read this chat. Only its members can write.")}</div>`}`;
    drawHead(); loadSound(id);
    if (thread.kind === "group" && thread.can_write) {
      const head = room.querySelector(".ch-head");
      if (head) window.adonaiBuddySetup?.(ctx, id, head, () => cur === id && thread?.id === id && room.contains(head), tr);
    }
    $("#chBack").onclick = () => { cur = null; stopRec(true); $("#ch").classList.remove("open"); drawList(); };
    const bar = $("#chBar");
    if (bar) {
      bar.onclick = (e) => { const b = e.target.closest("[data-a]"); if (!b) return; const a = b.dataset.a;
        if (a === "send") sendText(); if (a === "ai") sendText(true); if (a === "att") attach(b); if (a === "mic") toggleRec(); };
      const inp = $("#chIn");
      inp.addEventListener("input", grow);
      // Скриншот из буфера обмена (Ctrl+V / ⌘+V) уходит картинкой, текст из поля — подписью.
      inp.addEventListener("paste", (e) => { const f = ctx.pastedImage(e); if (f) sendFile(f, true); });
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer: coarse)").matches) { e.preventDefault(); sendText(); } });
    }
    $("#chMsgs").onclick = (e) => {
      const act = e.target.closest("[data-msg-actions]");
      if (act) {
        const current=thread, m=current?.msgs.find(x=>String(x.id)===act.dataset.msgActions);
        if(!m || !m.text)return;
        window.adonaiMessageActions?.({Api:ctx.Api,lang:ctx.lang,toast:ctx.toast,text:m.text,source:m.author_name||"",
          ...(current.can_write ? {reply:(text)=>{
            if(thread!==current || cur!==current.id)return;
            const i=$("#chIn");if(!i)return;
            const quote="> "+text.replace(/\n/g,"\n> ")+"\n\n"+i.value;
            if(quote.length>i.maxLength)return ctx.toast(tr("Цитата слишком длинная","Цитата задовга","Quote too long"));
            i.value=quote;grow();i.focus();
          }} : {}),afterSend:(sent,room)=>{
            if(thread?.id===room && cur===room && !thread.msgs.some(x=>x.id===sent.id))appendMsgs([sent],true);
            loadList().catch(()=>{});
          }});
        return;
      }
      const im = e.target.closest("[data-img]"); if (im) { ctx.openDrawer(`<img class="ch-big" src="${files.get(im.dataset.img) || ""}" alt="">`); return; }
      const f = e.target.closest("[data-file]"); if (f) { e.preventDefault(); openFile(f.dataset.file, f.dataset.name); }
    };
    drawMsgs(true);
    pingPresence(ctx.Api); refreshPresence(true);
  }
  async function loadSound(roomId) {
    const b=$("#chSound"); if(!b)return;
    let silent;
    const draw=()=>{
      const label=silent?tr("Звук выключен","Звук вимкнено","Sound off"):tr("Звук включён","Звук увімкнено","Sound on");
      b.setAttribute("aria-label",label);b.setAttribute("aria-pressed",String(silent));
      b.title=label;b.classList.toggle("muted",silent);
      b.innerHTML=IC.bell+(silent?'<span class="ch-sound-slash" aria-hidden="true"></span>':'');
    };
    try { const result=await ctx.Api.rpc("chat_sound_get",{p_room:roomId});
      if(cur!==roomId||$("#chSound")!==b)return;
      if(typeof result!=="boolean")throw Error("bad_sound");
      silent=result;draw();b.disabled=false;const r=rooms.find(x=>x.id===roomId);if(r){r.silent=result;drawList();}
    } catch(_) { if($("#chSound")===b)b.title=tr("Настройка звука недоступна","Налаштування звуку недоступне","Sound setting unavailable");return; }
    b.onclick=async()=>{
      if(b.disabled||cur!==roomId)return;b.disabled=true;
      try {const result=await ctx.Api.rpc("chat_sound_set",{p_room:roomId,p_silent:!silent});
        if(cur!==roomId||$("#chSound")!==b)return;
        if(typeof result!=="boolean"||result===silent)throw Error("bad_sound");
        silent=result;draw();const r=rooms.find(x=>x.id===roomId);if(r){r.silent=result;drawList();}ctx.toast(silent?tr("Уведомления без звука","Сповіщення без звуку","Silent notifications"):tr("Звук включён","Звук увімкнено","Sound on"));
      }catch(_){if($("#chSound")===b)ctx.toast(tr("Не удалось изменить звук","Не вдалося змінити звук","Could not change sound"));}
      finally{if($("#chSound")===b)b.disabled=false;}
    };
  }
  function grow() { const i = $("#chIn"); if (!i) return; i.style.height = "auto"; i.style.height = Math.min(i.scrollHeight, 140) + "px"; const hint = $("#chMentionHint"); if (hint) hint.hidden = !/^\s*@(?:д(?:о(?:т)?)?|d(?:o(?:t)?)?|др(?:у(?:ж(?:о(?:к)?)?)?)?)?(?:[\s,:!.?]|$)/i.test(i.value); }

  function msgHtml(m, prev) { // prev — предыдущее сообщение: фото автора стоит у первого из идущих подряд
    const t = when(m.created_at), ai = !!m.ai, me = !ai && m.author_id === ctx.me();
    const newDay = !prev || when(prev.created_at).day !== t.day;
    const ava = ai || (!newDay && !prev.ai && prev.author_id === m.author_id) ? "" : face(m.author_id, m.author_name, "ch-mav");
    const day = newDay ? `<div class="ch-day">${t.day === today() ? tr("Сегодня", "Сьогодні", "Today") : t.day}</div>` : "";
    let body = "";
    if (m.kind === "photo") body = `<button class="ch-ph" data-img="${ctx.esc(m.file_path)}"><img alt="" data-src="${ctx.esc(m.file_path)}"></button>`;
    if (m.kind === "file") body = `<a class="ch-file" href="#" data-file="${ctx.esc(m.file_path)}" data-name="${ctx.esc(m.file_name)}">${IC.file}<span>${ctx.esc(m.file_name)}<i>${m.file_size ? size(m.file_size) : ""}</i></span></a>`;
    if (m.kind === "voice") body = `<div class="ch-voice" data-voice="${ctx.esc(m.file_path)}"><button type="button" class="ch-voice-play" aria-label="${tr("Прослушать голосовое","Прослухати голосове","Play voice message")}">▶</button><audio controls preload="metadata" hidden></audio><i>${secs(m.duration || 0)}</i><a class="ch-voice-save" href="#" data-file="${ctx.esc(m.file_path)}" data-name="${ctx.esc(m.file_name || "voice")}" title="${tr("Скачать запись","Завантажити запис","Download recording")}">↓</a><span class="ch-voice-error" role="status"></span></div>`;
    const text = m.text ? `<div class="ch-tx">${fmt(m.text)}</div>` : "";
    const who = ai ? `<div class="ch-who ch-aiw">${IC.spark}${ctx.esc(m.author_name === "Дот Оли" ? tr("Дот Оли", "Дот Олі", "Olha’s Dot") : m.author_name === "Дружок" && m.author_id === "00000000-0000-4000-8000-000000000002" ? tr("Дружок", "Дружок", "Buddy") : "Donai")}</div>`
      : !me && thread.kind !== "direct" ? `<div class="ch-who ch-k${color(m.author_name)}">${ctx.esc(m.author_name || "")}</div>` : "";
    const fmtd = ai ? ctx.esc(m.text || "").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>") : null;
    const text2 = ai ? (m.text ? `<div class="ch-tx">${fmtd}</div>` : "") : text;
    return `${day}<div class="ch-m${me ? " me" : ""}${ai ? " ch-ai-message" : ""}" data-id="${m.id}">${ava}${who}${body}${text2}<div class="ch-t">${t.time}${me ? ` <span class="ch-receipt" aria-label="${tr("Отправлено","Надіслано","Sent")}">✓</span>` : ""}${m.text ? ` <button type="button" class="msg-actions-btn" data-msg-actions="${ctx.esc(String(m.id))}" title="${tr("Действия с сообщением","Дії з повідомленням","Message actions")}" aria-label="${tr("Действия с сообщением","Дії з повідомленням","Message actions")}">···</button>` : ""}</div></div>`;
  }
  function drawMsgs(toEnd) {
    const box = $("#chMsgs"); if (!box || !thread) return;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    let prev = null;
    box.innerHTML = (thread.msgs.length ? thread.msgs.map((m) => { const h = msgHtml(m, prev); prev = m; return h; }).join("")
      : `<div class="ch-empty">${tr("Напишите первое сообщение", "Напишіть перше повідомлення", "Write the first message")}</div>`)
      + (aiBusy ? `<div class="ch-m ch-ai-message"><div class="ch-who ch-aiw">${IC.spark}${"Donai"}</div><div class="ch-tx"><i>${ctx.esc(tr("пишет…", "пише…", "typing…"))}</i></div></div>` : "");
    loadMedia(box);
    refreshReceipts();
    if (toEnd || near) box.scrollTop = box.scrollHeight;
  }
  function loadMedia(box) {
    box.querySelectorAll("img[data-src]").forEach(async (img) => {
      const p = img.dataset.src; img.removeAttribute("data-src");
      try { img.src = await fileUrl(p); img.onload = () => { const b = $("#chMsgs"); if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 400) b.scrollTop = b.scrollHeight; }; } catch (_) { img.alt = "×"; }
    });
    box.querySelectorAll(".ch-voice[data-voice]").forEach(v => {
      const button=v.querySelector("button"),a=v.querySelector("audio"),err=v.querySelector(".ch-voice-error");
      if(button.dataset.bound)return;button.dataset.bound="1";
      const error=()=>{err.textContent=tr("Не удалось воспроизвести. Скачайте запись.","Не вдалося відтворити. Завантажте запис.","Cannot play. Download the recording.");button.hidden=false;button.disabled=false;};
      a.addEventListener("error",error);
      button.onclick=async()=>{
        if(button.disabled)return;button.disabled=true;err.textContent="";
        try{
          // A native player with no source never fires play. Load via the user's authenticated storage session first.
          const u=await fileUrl(v.dataset.voice);
          if(!v.isConnected)return;
          a.src=u;a.hidden=false;button.hidden=true;
          try{await a.play();}catch(e){if(e.name!=="NotAllowedError")error();}
        }catch(_){error();}
        finally{button.disabled=false;}
      };
    });
  }
  async function refreshReceipts() {
    const t=thread, box=$("#chMsgs"), generation=++receiptGeneration;
    if(!t||!box||cur!==t.id||document.visibilityState!=="visible")return;
    const ids=t.msgs.filter(m=>!m.ai&&m.author_id===ctx.me()).slice(-200).map(m=>m.id);
    if(!ids.length)return;
    try{
      const rows=await ctx.Api.rpc("chat_read_receipts",{p_room:t.id,p_ids:ids});
      if(generation!==receiptGeneration||thread!==t||cur!==t.id||!Array.isArray(rows))return;
      for(const row of rows){
        if(!ids.includes(row.id)||!Number.isInteger(row.read_count)||!Number.isInteger(row.total)||row.read_count<0||row.total<row.read_count)continue;
        const el=box.querySelector(`[data-id="${row.id}"] .ch-receipt`);if(!el)continue;
        const label=row.total===0?tr("Отправлено","Надіслано","Sent"):row.read_count===0?tr("Не прочитано","Не прочитано","Unread"):row.read_count===row.total?tr("Прочитано","Прочитано","Read"):tr("Прочитано","Прочитано","Read")+" "+row.read_count+"/"+row.total;
        el.textContent=(row.read_count>0?"✓✓ ":"✓ ")+label;el.title=label;el.setAttribute("aria-label",label);el.classList.toggle("read",row.read_count>0);
      }
    }catch(_){/* unavailable is not a read receipt */}
  }
  function appendMsgs(add,toEnd){
    const box=$("#chMsgs");if(!box||!thread||!add.length)return;
    if(!thread.msgs.length||aiBusy){thread.msgs.push(...add);drawMsgs(toEnd);return;}
    const near=box.scrollHeight-box.scrollTop-box.clientHeight<120;let prev=thread.msgs[thread.msgs.length-1];
    for(const m of add){box.insertAdjacentHTML("beforeend",msgHtml(m,prev));prev=m;}
    thread.msgs.push(...add);loadMedia(box);refreshReceipts();if(toEnd||near)box.scrollTop=box.scrollHeight;
  }
  async function openFile(path, name) {
    try {
      const u = await fileUrl(path), a = document.createElement("a");
      a.href = u; a.download = name || "file"; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
    } catch (ex) { fail(ex); }
  }

  async function poll() {
    if (document.visibilityState !== "visible" || ctx.route() !== "chat") return;
    pingPresence(ctx.Api); refreshPresence();
    if (thread && cur === thread.id) {
      const t = thread, after = t.msgs.length ? t.msgs[t.msgs.length - 1].id : 0;
      try {
        const d = await ctx.Api.rpc("chat_thread", { p: { room: t.id, after } });
        if(thread!==t||cur!==t.id)return;
        const add = ((d && d.msgs) || []).filter((m) => !t.msgs.some((x) => x.id === m.id));
        if(add.length)appendMsgs(add,false);else refreshReceipts();
      } catch (_) { /* next time */ }
    }
  }

  /* ---------- sending ---------- */
  async function post(p,roomId=thread.id) {
    const m = await ctx.Api.rpc("chat_send", { p: { room: roomId, ...p } });
    if (m && thread && cur===roomId && thread.id === m.room_id && !thread.msgs.some((x) => x.id === m.id)) appendMsgs([m],true);
    ctx.Api.fn("chat-push", { msg: m.id }).catch(() => {});
    loadList().catch(() => {});
    return m;
  }
  async function sendText(ask) {
    const i = $("#chIn"); if (!i || busy) return;
    const text = i.value.trim(); if (!text) { if (ask) i.focus(); return; }
    busy = true; let sent = false;
    try { await post({ kind: "text", text }); i.value = ""; grow(); sent = true; } catch (ex) { fail(ex); }
    busy = false; i.focus();
    if (sent && ctx.ai && (ask === true || callsAi(text))) askAi();
  }
  // The assistant answers in the room; the server checks that the last message is the caller's and saves the answer.
  async function askAi() {
    if (aiBusy || !thread) return;
    const id = thread.id; aiBusy = true; drawMsgs(true);
    let d;
    try { d = await ctx.Api.fn("ai", { mode: "chat", room: id, lang: ctx.lang }); } catch (_) { d = { error: "net" }; }
    aiBusy = false;
    if (d && d.msg) { if (thread && thread.id === id && !thread.msgs.some((x) => x.id === d.msg.id)) thread.msgs.push(d.msg); loadList().catch(() => {}); }
    else ctx.toast(ctx.aiErr(d && d.error));
    if (thread && thread.id === id) drawMsgs(true);
  }
  async function upload(blob, ext, roomId=thread.id) {
    const path = `${roomId}/${ctx.me()}/${rnd()}.${ext}`;
    await ctx.Api.upload(BUCKET, path, blob);
    files.set(path, URL.createObjectURL(blob));
    return path;
  }
  function wait(on) { const b = $("#chBar"); if (b) b.classList.toggle("busy", on); busy = on; }
  // Одна кнопка (Оля, 21.12): «Сфотографировать» или «Выбрать файл»; картинка уходит фото с подписью из поля.
  async function attach(btn) {
    if (busy) return;
    const f = await ctx.attachPick(btn, FILE_TYPES.join(",") + ",.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"); if (!f) return;
    sendFile(f, true);
  }
  async function sendFile(f, caption) {
    if (busy || !f) return;
    let type = (f.type || "").toLowerCase();
    if (!type) { const e = (f.name.split(".").pop() || "").toLowerCase(); type = Object.keys(EXT).find((k) => EXT[k] === e) || ""; }
    if (!FILE_TYPES.includes(type) && !/^image\//.test(type)) { fail("bad_type"); return; } // любое фото (и HEIC с телефона) ужмём в JPEG
    wait(true);
    try {
      let blob = f, kind = "file";
      if (/^image\//.test(type)) { blob = await ctx.shrink(f); kind = "photo"; type = "image/jpeg"; }
      if (blob.size > MAX_FILE) throw new Error("too_big");
      const typed = blob.type === type ? blob : new Blob([blob], { type });
      const path = await upload(typed, EXT[type]);
      const i = $("#chIn"), text = caption && kind === "photo" && i ? i.value.trim() : "";
      await post({ kind, path, name: f.name.slice(0, 120), ...(text ? { text } : {}) });
      if (text) { i.value = ""; grow(); }
    } catch (ex) { fail(ex); }
    wait(false);
  }

  /* ---------- voice: tap to start, tap to send, cross to cancel; up to 2 minutes ---------- */
  function pickMime() {
    if (!window.MediaRecorder) return null;
    for (const m of ["audio/mp4", "audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"]) if (MediaRecorder.isTypeSupported(m)) return m;
    return "";
  }
  async function toggleRec() {
    if (rec) { stopRec(false); return; }
    const roomId=thread?.id; if(!roomId)return;
    const mime = pickMime();
    if (mime === null || !navigator.mediaDevices) { ctx.toast(tr("Этот браузер не записывает голос", "Цей браузер не записує голос", "This browser can't record voice")); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (_) { ctx.toast(tr("Разрешите микрофон для сайта в настройках браузера", "Дозвольте мікрофон для сайту в налаштуваннях браузера", "Allow the microphone for this site")); return; }
    if(cur!==roomId||thread?.id!==roomId){stream.getTracks().forEach(t=>t.stop());return;}
    const r = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 24000 } : { audioBitsPerSecond: 24000 });
    const parts = [], start = Date.now();
    const recording = { r, stream, parts, start, cancel: false, tick: null };rec=recording;
    r.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const me=recording; if(rec===me){rec=null;drawRec();}clearInterval(me.tick);
      if (me.cancel || cur!==roomId || thread?.id!==roomId) return;
      const dur = Math.round((Date.now() - me.start) / 1000);
      if (dur < 1) return;
      const type = (r.mimeType || mime || "audio/webm").split(";")[0];
      const blob = new Blob(parts, { type });
      wait(true);
      try { const path = await upload(blob, EXT[type] || "webm",roomId); if(cur!==roomId||thread?.id!==roomId)throw Error("room_changed"); await post({ kind: "voice", path, name: "voice." + (EXT[type] || "webm"), duration: dur },roomId); }
      catch (ex) { fail(ex); }
      wait(false);
    };
    r.start(1000);
    rec.tick = setInterval(() => { if (!rec) return; const s = Math.round((Date.now() - rec.start) / 1000); if (s >= MAX_VOICE) stopRec(false); else drawRec(s); }, 500);
    drawRec(0);
  }
  function stopRec(cancel) { if (!rec) return; rec.cancel = cancel; try { rec.r.stop(); } catch (_) { rec = null; } }
  function drawRec(s) {
    const bar = $("#chBar"); if (!bar) return;
    let box = bar.querySelector(".ch-rec");
    if (!rec) { if (box) box.remove(); bar.classList.remove("recording"); const mic = $("#chMic"); if (mic) mic.innerHTML = IC.mic; return; }
    bar.classList.add("recording");
    if (!box) {
      box = document.createElement("div"); box.className = "ch-rec";
      box.innerHTML = `<button class="ch-ic" data-cancel title="${tr("Отменить", "Скасувати", "Cancel")}">${IC.x}</button><span class="ch-dot"></span><b></b><span>${tr("Запись… нажмите ещё раз, чтобы отправить", "Запис… натисніть ще раз, щоб надіслати", "Recording… tap again to send")}</span>`;
      box.querySelector("[data-cancel]").onclick = (e) => { e.stopPropagation(); stopRec(true); };
      bar.insertBefore(box, $("#chMic"));
      $("#chMic").innerHTML = IC.send;
    }
    box.querySelector("b").textContent = secs(s || 0);
  }

  /* ---------- new chat ---------- */
  async function startNew() {
    try { people = people || (await ctx.Api.rpc("chat_people", { p: {} })) || []; } catch (ex) { fail(ex); return; }
    let mode = "direct", pick = new Set(), qq = "";
    const draw = () => {
      const list = people.filter((p) => !qq || p.name.toLowerCase().includes(qq));
      ctx.openDrawer(`<div class="ch-new">
        <h2>${tr("Новая переписка", "Нове листування", "New conversation")}</h2>
        <div class="seg"><button class="${mode === "direct" ? "on" : ""}" data-m="direct">${tr("Личная", "Особисте", "Private")}</button><button class="${mode === "group" ? "on" : ""}" data-m="group">${tr("Группа", "Група", "Group")}</button></div>
        ${mode === "group" ? `<input class="input" id="chGName" maxlength="60" placeholder="${tr("Название группы", "Назва групи", "Group name")}">` : ""}
        <input class="input" id="chPFind" type="search" autocomplete="off" placeholder="${tr("Начните вводить имя", "Почніть вводити ім'я", "Start typing a name")}" value="${ctx.esc(qq)}">
        <div class="ch-people">${list.map((p) => mode === "direct"
          ? `<button class="ch-row" data-p="${ctx.esc(p.id)}">${face(p.id, p.name)}<span class="ch-rt"><b>${ctx.esc(p.name)}</b></span></button>`
          : `<label class="ch-row"><input type="checkbox" data-g="${ctx.esc(p.id)}"${pick.has(p.id) ? " checked" : ""}>${face(p.id, p.name)}<span class="ch-rt"><b>${ctx.esc(p.name)}</b></span></label>`).join("") || `<div class="ch-none">${tr("Никого не нашлось", "Нікого не знайшлося", "No one found")}</div>`}</div>
        ${mode === "group" ? `<button class="btn btn-primary" id="chGMake">${tr("Создать группу", "Створити групу", "Create group")}</button>` : ""}
      </div>`);
      const body = document.querySelector(".ch-new");
      const gName = body.querySelector("#chGName"); if (gName && draw.name) gName.value = draw.name;
      body.querySelector("#chPFind").oninput = (e) => { qq = e.target.value.trim().toLowerCase(); if (gName) draw.name = gName.value; draw(); const f = document.querySelector("#chPFind"); f.focus(); f.setSelectionRange(f.value.length, f.value.length); };
      body.onclick = async (e) => {
        const m = e.target.closest("[data-m]"); if (m) { mode = m.dataset.m; draw(); return; }
        const p = e.target.closest("[data-p]");
        if (p) { try { const id = await ctx.Api.rpc("chat_direct", { p: { with: p.dataset.p } }); ctx.closeDrawer(); await loadList(); open(Number(id)); } catch (ex) { fail(ex); } return; }
        if (e.target.id === "chGMake") {
          const title = (body.querySelector("#chGName").value || "").trim();
          if (!pick.size) { ctx.toast(tr("Отметьте, кто будет в группе", "Позначте, хто буде в групі", "Pick the members")); return; }
          try { const id = await ctx.Api.rpc("chat_group", { p: { title, members: [...pick] } }); ctx.closeDrawer(); await loadList(); await loadFaces(); open(Number(id)); } catch (ex) { fail(ex); }
        }
      };
      body.onchange = (e) => { const g = e.target.closest("[data-g]"); if (g) { if (g.checked) pick.add(g.dataset.g); else pick.delete(g.dataset.g); } };
    };
    draw();
  }

  /* ---------- phone notifications ---------- */
  const pushOk = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const iosNeedsHome = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) && !(navigator.standalone || matchMedia("(display-mode: standalone)").matches);
  async function mySub() { if (!pushOk()) return null; const reg = await navigator.serviceWorker.getRegistration(); return reg ? reg.pushManager.getSubscription() : null; }
  async function drawPush() {
    const box = $("#chPush"); if (!box) return;
    if (iosNeedsHome()) {
      box.innerHTML = `${IC.bell}<span>${tr("Уведомления на iPhone: в Safari нажмите «Поделиться» → «На экран Домой» и откройте сайт оттуда", "Сповіщення на iPhone: у Safari натисніть «Поділитися» → «На екран Додому» й відкрийте сайт звідти", "iPhone notifications: in Safari tap Share → Add to Home Screen, then open the site from there")}</span>`;
      box.classList.remove("hidden"); return;
    }
    if (!pushOk()) { box.classList.add("hidden"); return; }
    let on = false; try { on = Notification.permission === "granted" && !!(await mySub()); } catch (_) {}
    if (on) { box.classList.add("hidden"); return; }
    box.innerHTML = Notification.permission === "denied"
      ? `${IC.bell}<span>${tr("Уведомления запрещены в настройках браузера для этого сайта", "Сповіщення заборонені в налаштуваннях браузера", "Notifications are blocked in the browser settings")}</span>`
      : `${IC.bell}<span>${tr("Уведомления на этот телефон", "Сповіщення на цей телефон", "Notifications on this device")}</span><button class="btn btn-sm btn-primary" id="chPushOn">${tr("Включить", "Увімкнути", "Turn on")}</button>`;
    box.classList.remove("hidden");
    const b = $("#chPushOn"); if (b) b.onclick = turnOn;
  }
  const keyBytes = (s) => { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  async function turnOn() {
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
      ctx.toast(tr("Уведомления включены", "Сповіщення увімкнено", "Notifications are on"));
    } catch (ex) { fail(ex); }
    drawPush();
  }

  /* ---------- entry ---------- */
  window.adonaiChat = async function (main, opts) {
    ctx = { main, ...opts, ai: null }; // No calls to Claude from a conversation; standalone assistant unaffected.
    clearInterval(timer); clearInterval(listTimer); stopRec(true);
    cur = null; thread = null; q = "";
    main.adFresh = { safe: true, run: async () => { await loadList(); if (cur && !thread) return open(cur); await poll(); }, dirty: () => !!rec || busy || window.AdonaiRefresh.typed(main) };
    shell();
    try { await loadList(); } catch (_) { $("#chRows").innerHTML = `<div class="ch-none">${tr("Не получилось загрузить", "Не вдалося завантажити", "Couldn't load")}</div>`; return; }
    ctx.Api.rpc("chat_people", { p: {} }).then((d) => { // чтобы узнать собеседника по имени
      people = d || []; drawList();
      drawHead();
      refreshPresence(true);
    }).catch(() => {});
    loadFaces(); let tick = 0;
    const want = Number((location.hash.match(/^#\/chat\/(\d+)/) || [])[1]);
    const wide = matchMedia("(min-width: 721px)").matches;
    if (want && rooms.some((r) => r.id === want)) open(want);
    else if (wide && rooms.length) open(rooms[0].id);
    timer = setInterval(() => { if (ctx.route() !== "chat") { clearInterval(timer); clearInterval(listTimer); stopRec(true); return; } poll(); }, 4000);
    listTimer = setInterval(() => { if (document.visibilityState === "visible" && ctx.route() === "chat") { loadList().catch(() => {}); if (++tick % 4 === 0) loadFaces(); } }, 15000);
  };
  /* Global floating chat launcher. Use the existing unread request; no new data access. */
  const FLOAT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H5l1.6-3.6A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 11.5h.01m4.5 0h.01m4.5 0h.01" stroke-width="2.5"/></svg>';
  const floatLang = (r,u,e) => document.documentElement.lang === "uk" ? u : document.documentElement.lang === "en" ? e : r;
  const chatRoute = () => /^#\/chat(?:\/|$)/.test(location.hash);
  function floatVisible() {
    const btn = document.getElementById("chFloat");
    if (btn) { btn.hidden = chatRoute(); if(!btn.hidden)btn._chatLayout?.(); }
  }
  window.addEventListener("hashchange", floatVisible);
  function setupFloat(btn, user) {
    const key = "adonai.chatFloat." + user;
    let drag = null, suppress = false, saved = null;
    const edge = 12;
    const bounds = () => {
      const v=window.visualViewport, w=v?.width || innerWidth, h=v?.height || innerHeight;
      const ox=v?.offsetLeft || 0, oy=v?.offsetTop || 0;
      return {l:ox+edge,t:oy+edge,r:Math.max(ox+edge,ox+w-btn.offsetWidth-edge),b:Math.max(oy+edge,oy+h-btn.offsetHeight-edge)};
    };
    const pos = (x,y,remember=false) => {
      const b=bounds();x=Math.min(b.r,Math.max(b.l,x));y=Math.min(b.b,Math.max(b.t,y));
      Object.assign(btn.style,{left:x+"px",top:y+"px",right:"auto",bottom:"auto"});
      if (remember) {
        saved={x:b.r>b.l?(x-b.l)/(b.r-b.l):0,y:b.b>b.t?(y-b.t)/(b.b-b.t):0};
        try {localStorage.setItem(key,JSON.stringify(saved));} catch (_) {}
      }
    };
    try {const v=JSON.parse(localStorage.getItem(key)||"null"); if(v&&Number.isFinite(v.x)&&Number.isFinite(v.y)) saved=v;}catch(_){}
    const layout=()=>{
      if(drag || !btn.isConnected || btn.hidden || !btn.offsetWidth) return;
      const b=bounds();pos(saved?b.l+(b.r-b.l)*saved.x:b.r,saved?b.t+(b.b-b.t)*saved.y:b.t+(b.b-b.t)*.42);
    };
    btn._chatLayout=layout;
    layout();
    const resize=()=>{if(!btn.isConnected){window.removeEventListener("resize",resize);window.visualViewport?.removeEventListener("resize",resize);return;}layout();};
    window.addEventListener("resize",resize);window.visualViewport?.addEventListener("resize",resize);
    btn.addEventListener("pointerdown",e=>{
      if(!e.isPrimary||e.button!==0)return;
      const r=btn.getBoundingClientRect();drag={id:e.pointerId,dx:e.clientX-r.left,dy:e.clientY-r.top,x:e.clientX,y:e.clientY,moved:false};suppress=false;
      try{btn.setPointerCapture(e.pointerId);}catch(_){}
    });
    btn.addEventListener("pointermove",e=>{
      if(!drag||drag.id!==e.pointerId)return;
      if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<7)return;
      drag.moved=true;suppress=true;btn.classList.add("dragging");pos(e.clientX-drag.dx,e.clientY-drag.dy);
    });
    const end=e=>{if(!drag||drag.id!==e.pointerId)return;const r=btn.getBoundingClientRect();if(drag.moved)pos(r.left,r.top,true);suppress=drag.moved;drag=null;btn.classList.remove("dragging");};
    btn.addEventListener("pointerup",end);btn.addEventListener("pointercancel",end);btn.addEventListener("lostpointercapture",end);
    btn.addEventListener("click",e=>{
      if(suppress&&e.detail!==0){suppress=false;e.preventDefault();return;}suppress=false;
      if(!chatRoute()) location.hash="#/chat";
    });
    btn.addEventListener("keydown",e=>{
      const dirs={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};const d=dirs[e.key];
      if(!d)return;e.preventDefault();const r=btn.getBoundingClientRect(),n=e.shiftKey?48:16;pos(r.left+d[0]*n,r.top+d[1]*n,true);
    });
  }
  let floatRequest=0;
  function updateFloat(Api,n,user) {
    const root=document.getElementById("root"),nav=root?.querySelector('a[data-nav="chat"]');
    let btn=document.getElementById("chFloat");
    if(!Api.signedIn||!user||Api.user?.id!==user||!nav) {if(btn)btn.remove();return;}
    if(btn&&btn.dataset.user!==user){btn.remove();btn=null;}
    if(!btn){
      btn=document.createElement("button");btn.id="chFloat";btn.type="button";btn.className="ch-float";btn.dataset.user=user;
      btn.innerHTML=FLOAT_ICON+'<span class="ch-float-badge" aria-hidden="true" hidden></span>';
      root.append(btn);setupFloat(btn,user);
    }
    const count=Number.isSafeInteger(n)&&n>=0?n:null,badge=btn.querySelector(".ch-float-badge");
    const label=floatLang("Открыть чат","Відкрити чат","Open chat");
    const suffix=count===null?floatLang("счётчик недоступен","лічильник недоступний","unread count unavailable"):floatLang("непрочитанных","непрочитаних","unread")+": "+count;
    btn.setAttribute("aria-label",label+". "+suffix);
    btn.title=label+" · "+suffix+" · "+floatLang("Перетащите, чтобы переместить","Перетягніть, щоб перемістити","Drag to move");
    badge.hidden=!count;badge.textContent=count>99?"99+":String(count||"");
    floatVisible();btn._chatLayout?.();
  }
  // Unread messages for both the menu badge and the launcher; the server is the only source of the count.
  window.adonaiChatUnread = async function (Api) {
    const user=Api.user?.id, seq=++floatRequest;
    pingPresence(Api);
    let n=null;try{const value=await Api.rpc("chat_unread");if(value!==null&&value!==undefined&&Number.isSafeInteger(Number(value))&&Number(value)>=0)n=Number(value);}catch(_){}
    if(seq===floatRequest&&Api.user?.id===user)updateFloat(Api,n,user);
    return n||0;
  };
})();
