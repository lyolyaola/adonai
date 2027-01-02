/* Donai и сотрудники (Оля, 30.12.2026: «задавать вопросы по работе, спрашивать, какие обязанности входят в его работу… в сообщение и на почту»; «Сначала мне»).
   Полоска в «Фотографии дня» и окно владельца: сверху одно сообщение, ждущее решения (поправить, отправить, не надо), ниже люди и их ответы.
   Видит и нажимает только владелец, право проверяет база (donai_team). */
(function () {
  let ctx = null, st = null, bar = null, busy = false, openUser = "";
  const tr = (r, u, e) => ctx.lang === "uk" ? u : ctx.lang === "en" ? e : r, esc = (s) => ctx.esc(s == null ? "" : String(s)), body = () => document.getElementById("dtBox");
  const TOPIC = { intro: ["Знакомство", "Знайомство", "Introduction"], period: ["Работа не каждый день", "Робота не щодня", "Periodic work"], offsite: ["Вне 1С и сайта", "Поза 1С і сайтом", "Outside 1C"], hours: ["Дни и часы", "Дні та години", "Days and hours"], links: ["С кем связана работа", "З ким пов'язана робота", "Who depends on whom"], help: ["Чем помочь", "Чим допомогти", "How to help"], docs: ["Вопросы по документам", "Запитання щодо документів", "Document questions"], evening: ["Итог дня", "Підсумок дня", "Day summary"], free: ["Вопрос от вас", "Запитання від вас", "Your question"] };
  const topic = (k) => { const t = TOPIC[k]; return t ? tr(...t) : ""; };
  const CH = (tg) => tg ? { both: tr("Чат и Telegram", "Чат і Telegram", "Chat and Telegram"), chat: tr("Чат", "Чат", "Chat") } : { both: tr("Чат и почта", "Чат і пошта", "Chat and email"), chat: tr("Чат", "Чат", "Chat"), mail: tr("Почта", "Пошта", "Email") };
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString("ru-RU", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
  const mailSt = (m) => ({ queued: tr("письмо в очереди", "лист у черзі", "email queued"), sending: tr("письмо в очереди", "лист у черзі", "email queued"), sent: tr("письмо ушло", "лист надіслано", "email sent"), failed: tr("письмо не дошло", "лист не дійшов", "email failed"), unknown: tr("ушло ли письмо, неизвестно", "чи пішов лист, невідомо", "email status unknown") })[m] || "";
  const tgSt = (m) => ({ queued: tr("Telegram в очереди", "Telegram у черзі", "Telegram queued"), sending: tr("Telegram в очереди", "Telegram у черзі", "Telegram queued"), sent: tr("ушло в Telegram", "надіслано в Telegram", "sent to Telegram"), failed: tr("Telegram не принял", "Telegram не прийняв", "Telegram failed"), unknown: tr("дошло ли в Telegram, неизвестно", "чи дійшло в Telegram, невідомо", "Telegram status unknown") })[m] || "";
  const ERR = { text_required: ["Напишите текст", "Напишіть текст", "Write the text"], not_draft: ["Это сообщение уже отправлено или убрано", "Це повідомлення вже надіслано або прибрано", "Already handled"], no_card: ["У человека нет карточки сотрудника", "У людини немає картки співробітника", "No employee card"], text_too_long: ["Текст слишком длинный", "Текст задовгий", "Text is too long"] };

  async function call(p, ok) {
    if (busy) return false; busy = true; const b = body(); if (b) b.classList.add("dt-busy");
    try { st = await ctx.Api.rpc("donai_team", { p }); if (ok) ctx.toast(ok); return true; }
    catch (e) { const k = Object.keys(ERR).find((x) => String(e && e.message || "").includes(x)); ctx.toast(k ? tr(...ERR[k]) : tr("Не получилось. Попробуйте ещё раз.", "Не вийшло. Спробуйте ще раз.", "It didn't work. Try again.")); return false; }
    finally { busy = false; const x = body(); if (x) x.classList.remove("dt-busy"); strip(); }
  }
  function strip() {
    if (!bar || !bar.isConnected || !st) return;
    const n = st.drafts.length;
    bar.innerHTML = `<button type="button" class="dt-strip${n ? " on" : ""}"><b>✦ ${esc(tr("Donai и сотрудники", "Donai і співробітники", "Donai and staff"))}</b><span>${esc(n ? tr("ждут вашей проверки: ", "чекають вашої перевірки: ", "waiting for you: ") + n : tr("вопросы людям и их ответы", "запитання людям та їхні відповіді", "questions and answers"))}</span><i>›</i></button>`;
    bar.firstChild.onclick = open;
  }
  const seg = (v, name, tg) => `<div class="dt-seg" role="radiogroup" aria-label="${esc(tr("Куда отправить", "Куди надіслати", "Send to"))}">${Object.entries(CH(tg)).map(([k, t]) => `<label><input type="radio" name="${name}" value="${k}"${k === (tg && v === "mail" ? "both" : v) ? " checked" : ""}><span>${esc(t)}</span></label>`).join("")}</div>`;

  function draftHtml() {
    const d = st.drafts[0]; if (!d) return `<div class="dt-none">${esc(tr("Сейчас проверять нечего.", "Зараз перевіряти нічого.", "Nothing to review."))}</div>`;
    return `<section class="dt-card" data-id="${+d.id}"><div class="dt-h"><b>${esc(d.name)}</b><span>${esc(topic(d.topic))}</span>${st.drafts.length > 1 ? `<i>${esc(tr("ещё ", "ще ", "more: ") + (st.drafts.length - 1))}</i>` : ""}</div>
      ${d.answer ? `<div class="dt-ans"><i>${esc(tr("Прошлый ответ", "Минула відповідь", "Last answer"))}</i>${esc(d.answer)}</div>` : ""}
      <textarea class="input" id="dtText" maxlength="3500" aria-label="${esc(tr("Текст сообщения", "Текст повідомлення", "Message text"))}">${esc(d.body)}</textarea>
      ${seg(d.channel, "dtCh", d.tg)}
      <div class="dt-acts"><button type="button" class="btn btn-primary" id="dtSend">${esc(tr("Отправить", "Надіслати", "Send"))}</button><button type="button" class="btn" id="dtSkip">${esc(tr("Не надо", "Не треба", "Skip"))}</button></div></section>`;
  }
  function personHtml(p) {
    const on = openUser === p.user, last = p.log.filter((x) => x.dir === "in").at(-1), fresh = p.sum && p.sum !== p.duties;
    return `<div class="dt-p${on ? " on" : ""}"><button type="button" class="dt-row" data-u="${esc(p.user)}" aria-expanded="${on}"><b>${esc(p.name)}</b><span>${esc(!p.asked ? tr("ещё не спрашивал", "ще не питав", "not asked yet") : last ? last.body : tr("ответа ещё нет", "відповіді ще немає", "no answer yet"))}</span><i>${p.step}/${p.steps}</i></button>
      ${on ? `<div class="dt-in">
        ${p.log.length ? `<div class="dt-log">${p.log.map((x) => `<div class="dt-m ${x.dir === "in" ? "in" : "out"}"><p>${esc(x.body)}</p><i>${esc([x.dir === "in" ? tr("ответ", "відповідь", "answer") : "Donai", CH(x.tg)[x.channel] || CH(x.tg).both, when(x.at), tgSt(x.tg), mailSt(x.mail)].filter(Boolean).join(" · "))}</i></div>`).join("")}</div>` : ""}
        ${!p.asked ? `<button type="button" class="btn btn-sm" data-start>${esc(tr("Подготовить знакомство", "Підготувати знайомство", "Prepare introduction"))}</button>` : ""}
        ${p.sum || p.duties ? `<label class="dt-l">${esc(tr("Обязанности со слов человека", "Обов'язки зі слів людини", "Duties in their words"))}<textarea class="input" id="dtDuty" maxlength="1500">${esc(fresh ? p.sum : p.duties)}</textarea></label><button type="button" class="btn btn-sm" data-duty>${esc(tr("Записать в профиль должности", "Записати в профіль посади", "Save to role profile"))}</button>` : ""}
        <label class="dt-l">${esc(tr("Спросить самой", "Запитати самій", "Ask yourself"))}<textarea class="input dt-ask" id="dtAsk" maxlength="3500" placeholder="${esc(tr("Уйдёт сразу от имени Donai", "Піде одразу від імені Donai", "Sent right away as Donai"))}"></textarea></label><button type="button" class="btn btn-sm" data-ask>${esc(tr("Отправить вопрос", "Надіслати запитання", "Send question"))}</button>
        <div class="dt-l">${esc(tr("Где общаться", "Де спілкуватися", "Where to talk") + (p.by === "self" ? tr(" (так выбрал сам человек)", " (так вибрала сама людина)", " (their own choice)") : ""))}${seg(p.channel, "dtPc", p.tg)}</div>
        <label class="dt-ev"><input type="checkbox" id="dtEv"${p.evening ? " checked" : ""}> ${esc(tr("Спрашивать каждый вечер в 17:00, что сделано за день. Уходит без проверки, ответ попадает в «Итог дня».", "Питати щовечора о 17:00, що зроблено за день. Надсилається без перевірки, відповідь потрапляє в «Підсумок дня».", "Ask every evening at 17:00 what was done. Sent without review; the answer goes to the day summary."))}</label></div>` : ""}</div>`;
  }
  function draw() {
    const b = body(); if (!b || !st) return;
    b.innerHTML = `<h2>${esc(tr("Donai и сотрудники", "Donai і співробітники", "Donai and staff"))}</h2>${st.enabled ? "" : `<div class="dt-none">${esc(tr("Donai пока выключен: ответы не читает.", "Donai поки вимкнений: відповіді не читає.", "Donai is off for now."))}</div>`}${draftHtml()}<h3>${esc(tr("Люди", "Люди", "People"))}</h3>${st.people.map(personHtml).join("")}`;
    const fit = (x) => { x.style.height = "auto"; x.style.height = Math.min(x.scrollHeight + 4, 460) + "px"; };
    b.querySelectorAll("textarea").forEach((x) => { fit(x); x.oninput = () => fit(x); });
    const d = st.drafts[0], val = (n) => (b.querySelector(`input[name=${n}]:checked`) || {}).value, run = async (p, ok) => { if (await call(p, ok)) draw(); };
    if (d) {
      b.querySelector("#dtSend").onclick = () => run({ action: "send", id: d.id, text: b.querySelector("#dtText").value, channel: val("dtCh") }, tr("Отправлено", "Надіслано", "Sent"));
      b.querySelector("#dtSkip").onclick = () => run({ action: "skip", id: d.id }, tr("Не отправляю", "Не надсилаю", "Skipped"));
    }
    b.querySelectorAll("[data-u]").forEach((x) => x.onclick = () => { openUser = openUser === x.dataset.u ? "" : x.dataset.u; draw(); });
    const u = openUser, on = (s, ev, f) => { const x = b.querySelector(s); if (x) x[ev] = f; };
    on("[data-start]", "onclick", () => run({ action: "start", user: u }, tr("Сообщение ждёт вашей проверки сверху", "Повідомлення чекає вашої перевірки вгорі", "Draft is ready above")));
    on("[data-duty]", "onclick", () => run({ action: "profile", user: u, text: b.querySelector("#dtDuty").value }, tr("Записано в профиль", "Записано в профіль", "Saved")));
    on("[data-ask]", "onclick", () => run({ action: "ask", user: u, text: b.querySelector("#dtAsk").value, channel: val("dtPc") }, tr("Отправлено", "Надіслано", "Sent")));
    on("#dtEv", "onchange", (e) => run({ action: "evening", user: u, on: e.target.checked }, tr("Сохранено", "Збережено", "Saved")));
    b.querySelectorAll("input[name=dtPc]").forEach((x) => x.onchange = () => run({ action: "channel", user: u, channel: x.value }, tr("Сохранено", "Збережено", "Saved")));
  }
  async function open() {
    ctx.openDrawer(`<div id="dtBox" class="dt"></div>`); draw();
    if (await call({ action: "state" })) draw();
  }
  window.adonaiDonaiTeam = async function (el, c) {
    ctx = c; bar = el; st = null;
    try { st = await ctx.Api.rpc("donai_team", { p: {} }); } catch (_) { return; }        // нет права или ещё нет в базе: полоски просто нет
    if (!el.isConnected) return; strip();
    if (/[?&]donai=1/.test(location.hash)) open();
  };
})();
