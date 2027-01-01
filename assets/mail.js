/* Почта фирмы (Оля, 28.12.2026: «почту фирмы нужно добавить в Adonai… и это Adonai должен все проверять»).
   Письма забирает сервер (функция firm-mail, только чтение): заказы, возвраты, документы и письма людей впереди, рассылки отдельно.
   Видит только владелец, право проверяет база. Письмо — чужие слова: ссылки из него не нажимаются, оформление и картинки не показываются.
   Заказ из вложения виден таблицей сразу; сам он в учёт не попадает. */
(function () {
  let ctx = null, tab = "main", q = "", rows = [], more = false, st = {}, n = {}, load_ = 0, opened = 0;
  const tr = (r, u, e) => ctx.lang === "uk" ? u : ctx.lang === "en" ? e : r;
  const esc = (s) => ctx.esc(s == null ? "" : String(s));
  const $ = (s) => ctx.main.querySelector(s);
  const ic = (p) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
  const CLIP = ic('<path d="M21 11l-8.5 8.5a5 5 0 01-7-7L14 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 7"/>'), WARN = ic('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>');
  const KF = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const when = (ts) => { const p = {}; KF.formatToParts(new Date(ts)).forEach((x) => { p[x.type] = x.value; }); return { day: `${p.day}.${p.month}.${p.year}`, time: `${p.hour}:${p.minute}` }; };
  const size = (b) => !b ? "" : b > 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " " + tr("МБ", "МБ", "MB") : Math.max(1, Math.round(b / 1024)) + " " + tr("КБ", "КБ", "KB");
  const TABS = () => [["main", tr("Важные", "Важливі", "Important")], ["order", tr("Заказы и возвраты", "Замовлення й повернення", "Orders and returns")], ["doc", tr("Документы", "Документи", "Documents")], ["tender", tr("Торги", "Торги", "Tenders")],
    ["letter", tr("Письма", "Листи", "Letters")], ["sent", tr("Отправленные", "Надіслані", "Sent")], ["rest", tr("Предложения и отчёты", "Пропозиції та звіти", "Offers and reports")], ["news", tr("Рассылки", "Розсилки", "Newsletters")]];
  const KIND = (k) => ({ order: ["in", tr("Заказ", "Замовлення", "Order")], ret: ["out", tr("Возврат", "Повернення", "Return")], doc: ["vio", tr("Документ", "Документ", "Document")], tender: ["warn", tr("Торги", "Торги", "Tender")], letter: ["", tr("Письмо", "Лист", "Letter")],
    safe: ["warn", tr("Вход", "Вхід", "Sign-in")], offer: ["", tr("Предложение", "Пропозиція", "Offer")], auto: ["", tr("Отчёт", "Звіт", "Report")], news: ["", tr("Рассылка", "Розсилка", "Newsletter")] })[k] || ["", k];
  const ST = () => ({ in_progress: tr("В работе", "У роботі", "In progress"), ordered: tr("Заказ создан", "Замовлення створено", "Order created"), replied: tr("Ответили", "Відповіли", "Replied"), done: tr("Готово", "Готово", "Done") });
  const fmtMoney = (v) => Number(v || 0).toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₴";
  const fmtShip = (s) => s ? String(s).slice(0, 10).split("-").reverse().slice(0, 2).join(".") : "";
  const WHY = (w) => ({ req: tr("В письме просят учесть новые реквизиты. Прежде чем платить, позвоните контрагенту по номеру, который знаете сами, не из письма.", "У листі просять врахувати нові реквізити. Перш ніж платити, зателефонуйте контрагенту за номером, який знаєте самі, не з листа.", "The letter asks to use new bank details. Before paying, call the counterparty on a number you already know, not one from the letter."),
    iban: tr("В письме счёт, которого у этого контрагента в Адонае нет. Проверьте перед оплатой.", "У листі рахунок, якого в цього контрагента в Адонаї немає. Перевірте перед оплатою.", "The letter has a bank account this counterparty does not have in Adonai. Check before paying."),
    forged: tr("Почта не подтвердила, что письмо действительно от этого отправителя.", "Пошта не підтвердила, що лист справді від цього відправника.", "The mail service could not confirm this sender.") })[w];
  const WSHORT = (w) => ({ req: tr("новые реквизиты", "нові реквізити", "new bank details"), iban: tr("незнакомый счёт", "незнайомий рахунок", "unknown account"), forged: tr("отправитель не подтверждён", "відправника не підтверджено", "sender not confirmed") })[w];
  // в узкой строке «ТОВАРИСТВО З ОБМЕЖЕНОЮ ВІДПОВІДАЛЬНІСТЮ» съедает само название: пишем коротко, полное — в подсказке и в карточке
  const short = (s) => [[/ТОВАРИСТВО З ОБМЕЖЕНОЮ В[ІI]ДПОВ[ІI]ДАЛЬН[ІI]СТЮ/gi, "ТОВ"], [/ПРИВАТНЕ АКЦ[ІI]ОНЕРНЕ ТОВАРИСТВО/gi, "ПрАТ"], [/АКЦ[ІI]ОНЕРНЕ ТОВАРИСТВО/gi, "АТ"], [/ПРИВАТНЕ П[ІI]ДПРИ[ЄE]МСТВО/gi, "ПП"], [/Ф[ІI]ЗИЧНА ОСОБА\s*[-–]?\s*П[ІI]ДПРИ[ЄE]МЕЦЬ/gi, "ФОП"], [/ВИРОБНИЧО-ТОРГОВА КОМПАН[ІI]Я/gi, "ВТК"], [/АТ "АТ "/g, 'АТ "']].reduce((x, [a, b]) => x.replace(a, b), String(s || ""));
  const who = (m) => m.out ? (tr("Кому: ", "Кому: ", "To: ") + (m.cp ? short(m.cp.name) : (m.to && m.to[0]) || tr("Без получателя", "Без отримувача", "No recipient"))) : (m.cp ? short(m.cp.name) : m.name || m.from || tr("Без отправителя", "Без відправника", "No sender"));

  function state() {
    const ok = st.ok ? when(st.ok) : null, td = when(Date.now()).day, at = ok ? (ok.day === td ? ok.time : ok.day.slice(0, 5) + " " + ok.time) : "";
    const bad = { login: tr("Почта не принимает пароль приложения. Его нужно создать заново", "Пошта не приймає пароль застосунку. Його треба створити заново", "The mail refuses the app password; create a new one"),
      not_configured: tr("Ждёт пароль почты. Новые письма появятся сами, как только его впишут", "Чекає на пароль пошти. Нові листи з'являться самі, щойно його впишуть", "Waiting for the mail password; new letters will appear by themselves") }[st.stop];
    if (!st.on) return ["warn", tr("Проверка почты выключена", "Перевірку пошти вимкнено", "Mail check is off")];
    if (bad) return ["warn", bad];
    if (st.stop) return ["warn", tr("Почта сейчас не отвечает, пробую снова каждые 10 минут", "Пошта зараз не відповідає, пробую знову кожні 10 хвилин", "The mail does not answer; trying every 10 minutes") + (at ? ". " + tr("Последняя проверка: ", "Остання перевірка: ", "Last check: ") + at : "")];
    return ["", at ? tr("Проверено в ", "Перевірено о ", "Checked at ") + at + tr(", дальше каждые 10 минут", ", далі кожні 10 хвилин", ", every 10 minutes") : tr("Первая проверка скоро", "Перша перевірка скоро", "First check soon")];
  }
  const SITE = () => `<span class="ml-st done">${esc(tr("с сайта", "з сайту", "from the site"))}</span>`;   // акт ушёл кнопкой из Адоная
  const stPill = (m) => {
    const ords = m.orders || [], lbl = ST();
    if (ords.length) return `<span class="ml-st ordered" title="${esc(ords.map((o) => o.no + " · " + (o.org || "")).join("\n"))}">✓ ${esc(ords.length === 1 ? ords[0].no : tr("Заказов: ", "Замовлень: ", "Orders: ") + ords.length)}</span>`;
    if (m.status && m.status !== "new" && lbl[m.status]) return `<span class="ml-st ${esc(m.status)}" title="${esc(m.status_by || "")}">${esc(lbl[m.status])}</span>`;
    return "";
  };
  const row = (m) => { const k = m.out ? ["vio", tr("Отправлено", "Надіслано", "Sent")] : KIND(m.kind), w = when(m.at); return `<button type="button" class="ml-row${m.new ? " new" : ""}" data-ml="${m.id}">
      <span class="ml-t num">${w.time}</span><span class="ml-k ${k[0]}">${esc(k[1])}</span><span class="ml-w" title="${esc((m.cp ? m.cp.name + ", " : "") + (m.out ? (m.to || []).join(", ") : m.from))}">${esc(who(m))}</span>
      <span class="ml-s"><b>${esc(short(m.subject) || tr("Без темы", "Без теми", "No subject"))}</b>${m.text ? ` <i>${esc(m.text)}</i>` : ""}</span>
      <span class="ml-f">${m.site ? SITE() : ""}${stPill(m)}${m.notes_cnt ? `<span class="ml-nc" title="${esc(tr("Заметок: ", "Нотаток: ", "Notes: ") + m.notes_cnt)}">💬 ${m.notes_cnt}</span>` : ""}${(m.warn || []).length ? `<em class="ml-warn">${WARN}${esc(WSHORT(m.warn[0]))}</em>` : ""}${m.files.length ? `<em title="${esc(m.files.map((f) => f.n).join("\n"))}">${CLIP}<span>${esc(m.files[0].n)}</span>${m.files.length > 1 ? " +" + (m.files.length - 1) : ""}</em>` : ""}</span></button>`; };
  function draw() {
    const s = state(), box = $(".ml-list"); if (!box) return;
    $(".ml-state").className = "ml-state " + s[0]; $(".ml-state").textContent = s[1];
    $(".ml-tabs").innerHTML = TABS().map(([k, name]) => `<button type="button" class="chip${k === tab && !q ? " on" : ""}" data-tab="${k}">${esc(name)}${n[k] ? `<span class="chip-n">${n[k]}</span>` : ""}</button>`).join("");
    let day = "", h = ""; const td = when(Date.now()).day, yd = when(Date.now() - 864e5).day;
    for (const m of rows) { const d = when(m.at).day; if (d !== day) { day = d; h += `<div class="ml-day">${d === td ? tr("Сегодня", "Сьогодні", "Today") : d === yd ? tr("Вчера", "Вчора", "Yesterday") : d}</div>`; } h += row(m); }
    box.innerHTML = h ? h + (more ? `<button type="button" class="btn btn-sm ml-more">${esc(tr("Показать ещё", "Показати ще", "Show more"))}</button>` : "")
      : `<div class="ml-none">${esc(q ? tr("Ничего не найдено", "Нічого не знайдено", "Nothing found") : tr("Здесь пока пусто", "Тут поки порожньо", "Nothing here yet"))}</div>`;
  }
  const badge = (x) => document.querySelectorAll("[data-mail-badge]").forEach((b) => { b.textContent = x || 0; b.classList.toggle("hidden", !x); });
  async function load(add) {
    const my = ++load_, last = add && rows[rows.length - 1];
    try {
      const d = await ctx.Api.rpc("mail_list", { p: { tab, q: q || null, lim: 50, ...(last ? { before: last.at, before_id: last.id } : {}) } });
      if (my !== load_ || !$(".ml-list")) return; rows = add ? rows.concat(d.rows) : d.rows; more = d.more; n = d.n || {}; st = d.state || {}; badge(n.main); draw();
    } catch (_) { if (my === load_ && $(".ml-list") && !add) $(".ml-list").innerHTML = `<div class="ml-none">${esc(tr("Не получилось открыть почту. Попробуйте ещё раз.", "Не вдалося відкрити пошту. Спробуйте ще раз.", "Could not open the mail. Try again."))}</div>`; else if (add) ctx.toast(tr("Не получилось. Попробуйте ещё раз.", "Не вийшло. Спробуйте ще раз.", "Did not work. Try again.")); }
  }
  async function refresh(b) {
    b.disabled = true;
    try {
      const a = await ctx.Api.rpc("mail_refresh"), was = st.run; if (a === "off" || a === "no_key") { ctx.toast(state()[1]); return; }
      for (let i = 0; i < 12 && b.isConnected; i++) { await new Promise((r) => setTimeout(r, 2000)); await load(); if (st.run !== was && !st.busy) break; }
      if (b.isConnected) ctx.toast(st.stop ? state()[1] : tr("Почта проверена", "Пошту перевірено", "Mail checked"));
    } catch (_) { ctx.toast(tr("Не получилось. Попробуйте ещё раз.", "Не вийшло. Спробуйте ще раз.", "Did not work. Try again.")); } finally { b.disabled = false; }
  }

  /* ---------- письмо ---------- */
  const isTab = (f) => /\.xlsx?$/i.test(f.n) || /ms-excel|spreadsheetml/.test(f.t || ""), isImg = (f) => /^image\/(png|jpe?g|webp|gif)$/i.test(f.t || ""), isTxt = (f) => /\.(txt|csv)$/i.test(f.n) || /^text\/(plain|csv)$/.test(f.t || "");
  const FERR = (e) => ({ not_configured: tr("Файл откроется, когда впишут пароль почты.", "Файл відкриється, коли впишуть пароль пошти.", "The file will open once the mail password is entered."), login: tr("Почта не принимает пароль приложения.", "Пошта не приймає пароль застосунку.", "The mail refuses the app password."),
    too_big: tr("Файл больше 12 МБ, откройте его в самой почте.", "Файл більший за 12 МБ, відкрийте його в самій пошті.", "The file is over 12 MB; open it in the mail itself."), gone: tr("Этого письма в почте уже нет.", "Цього листа в пошті вже немає.", "This letter is no longer in the mail.") })[e] || tr("Почта не отдала файл. Попробуйте ещё раз.", "Пошта не віддала файл. Спробуйте ще раз.", "The mail did not return the file. Try again.");
  const got = new Map();   // открытые файлы живут, пока открыто письмо
  async function bytes(id, i) {
    const k = id + ":" + i; if (!got.has(k)) got.set(k, ctx.Api.fn("firm-mail", { id, n: i }).then((d) => { if (!d || !d.b64) throw new Error((d && d.error) || "failed"); return Uint8Array.from(atob(d.b64), (c) => c.charCodeAt(0)); }));
    try { return await got.get(k); } catch (e) { got.delete(k); throw e; }
  }
  // накладная в Excel: длинные строки шапки — текстом, строки товара — таблицей
  function sheet(s) {
    const w = s.rows.reduce((a, r) => Math.max(a, r.length), 0), full = s.rows.map((r) => r.filter(Boolean).length), body = full.filter((x) => x > 3).length > 0;
    // столбцы, пустые во всех строках таблицы, не показываем
    const keep = []; for (let c = 0; c < w; c++) if (!body || s.rows.some((r, i) => full[i] > 3 && r[c])) keep.push(c);
    let h = "", first = true;
    s.rows.forEach((r, i) => {
      const cells = r.filter(Boolean), sum = cells.length <= 3 && cells.length > 1 && /^[\d\s.,-]+$/.test(cells[cells.length - 1]);
      if (body && full[i] <= 3 && !sum) { h += `<tr class="ml-line"><td colspan="${keep.length}">${esc(cells.join(" "))}</td></tr>`; return; }
      if (body && sum) { h += `<tr class="ml-sum"><td colspan="${Math.max(1, keep.length - 1)}">${esc(cells.slice(0, -1).join(" "))}</td><td class="num">${esc(cells[cells.length - 1])}</td></tr>`; return; }
      const tag = body && first ? "th" : "td"; first = false; h += `<tr>${keep.map((c) => { const v = r[c] || ""; return `<${tag}${/^-?\d+([.,]\d+)?$/.test(v) ? ' class="num"' : ""}>${esc(v)}</${tag}>`; }).join("")}</tr>`;
    });
    return `<div class="ml-sheet"><table>${h}</table></div>${s.cut ? `<div class="field-note">${esc(tr("Показаны первые 600 строк, целиком — в скачанном файле.", "Показано перші 600 рядків, повністю — у завантаженому файлі.", "First 600 rows shown; download for the rest."))}</div>` : ""}`;
  }
  async function show(id, i, f, box) {
    box.innerHTML = `<div class="skel ml-sk"></div>`; let h;
    try {
      const b = await bytes(id, i); if (!box.isConnected) return;
      if (isTab(f)) { const s = await window.MailSheet.read(b).catch(() => null); h = s && s.length ? s.map((x) => (s.length > 1 ? `<div class="ml-sn">${esc(x.name)}</div>` : "") + sheet(x)).join("") : `<div class="field-note">${esc(tr("Таблицу не удалось прочитать, скачайте файл.", "Таблицю не вдалося прочитати, завантажте файл.", "Could not read the table; download the file."))}</div>`; }
      else if (isImg(f)) { const u = URL.createObjectURL(new Blob([b], { type: f.t })); if (!box.isConnected) return; box.innerHTML = `<img class="ml-img" alt="">`; const im = box.firstChild; im.onload = im.onerror = () => URL.revokeObjectURL(u); im.src = u; return; }
      else { let s = new TextDecoder().decode(b.subarray(0, 60000)); if (s.includes("\uFFFD")) s = new TextDecoder("windows-1251").decode(b.subarray(0, 60000)); h = `<pre class="ml-pre">${esc(s)}</pre>`; }
    } catch (e) { h = `<div class="field-note">${esc(FERR(e.message))}</div>`; }
    if (box.isConnected) box.innerHTML = h;
  }
  async function save(id, i, f, b) {
    b.disabled = true;
    try { const u = URL.createObjectURL(new Blob([await bytes(id, i)], { type: "application/octet-stream" })), a = document.createElement("a"); a.href = u; a.download = f.n || "file"; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
    catch (e) { ctx.toast(FERR(e.message)); } finally { b.disabled = false; }
  }
  function ordersBox(m) {
    const ords = m.orders || [];
    if (ords.length) {
      const whoSt = m.status_by ? `${m.status_by}${m.status_at ? " · " + when(m.status_at).day.slice(0, 5) + " " + when(m.status_at).time : ""}` : "";
      return `<div class="ml-ord-box ok"><div class="ml-ord-head"><b>✓ ${esc(tr("Заказ создан в Адонай", "Замовлення створено в Адонай", "Order created in Adonai"))}</b>${whoSt ? `<span class="ml-ord-who">${esc(whoSt)}</span>` : ""}</div>
        <div class="ml-ord-list">${ords.map((o) => `<div class="ml-ord-item"><div><b>${esc(o.no)}</b> <span class="ml-ord-meta">${esc([o.org, o.ship ? tr("на ", "на ", "for ") + fmtShip(o.ship) : ""].filter(Boolean).join(" · "))}</span></div><span class="ml-ord-sum num">${esc(fmtMoney(o.total))}</span></div>`).join("")}</div>
        <div class="ml-acts"><button type="button" class="btn btn-sm ml-ord-btn" data-ml-go-sales>${esc(tr("Открыть раздел «Заказы» →", "Відкрити розділ «Замовлення» →", "Open Orders →"))}</button></div></div>`;
    }
    if (!m.out && m.kind === "order" && m.has_sheets && m.cp) {
      return `<div class="ml-ord-box"><div class="ml-ord-head"><b>${esc(tr("Заказ из письма ещё не создан в Адонай", "Замовлення з листа ще не створено в Адонай", "Order not yet created in Adonai"))}</b>
        <button type="button" class="btn btn-sm btn-primary ml-ord-btn" data-ml-make-ord>${esc(tr("Создать заказы в Адонай", "Створити замовлення в Адонай", "Create orders in Adonai"))}</button></div></div>`;
    }
    return "";
  }
  function repliesBox(m) {
    const reps = m.replies || [];
    if (!reps.length) return "";
    return `<div class="ml-rep-box"><div class="ml-rep-title">${esc(tr("Ответы из почты фирмы", "Відповіді з пошти фірми", "Replies from company mail"))} (${reps.length})</div>
      ${reps.map((r) => { const rw = when(r.at); return `<button type="button" class="ml-rep-item" data-ml-jump="${r.id}"><div class="ml-rep-top"><b>${esc(r.subject || tr("Без темы", "Без теми", "No subject"))}</b><span class="num">${rw.day.slice(0, 5)} ${rw.time}</span></div>${r.text ? `<div>${esc(r.text)}</div>` : ""}${r.files && r.files.length ? `<div class="ml-ord-meta">📎 ${esc(r.files.join(", "))}</div>` : ""}</button>`; }).join("")}</div>`;
  }
  function notesBox(m) {
    const lbl = ST(), notes = m.notes || [], whoSt = m.status_by ? `${m.status_by}${m.status_at ? " · " + when(m.status_at).day.slice(0, 5) + " " + when(m.status_at).time : ""}` : "";
    return `<div class="ml-notes-box"><div class="ml-notes-head"><b>${esc(tr("Реакция и заметки по письму", "Реакція та нотатки по листу", "Reaction and notes"))}</b>${whoSt ? `<span class="ml-ord-who">${esc(whoSt)}</span>` : ""}</div>
      <div class="ml-st-row">${Object.entries(lbl).map(([k, v]) => `<button type="button" class="ml-st-btn${m.status === k ? " on" : ""}" data-ml-st="${k}">${esc(v)}</button>`).join("")}</div>
      <form class="ml-note-form" data-ml-nform><input class="input ml-note-in" type="text" maxlength="1000" placeholder="${esc(tr("Написать заметку (например: заказ проверен, созвонились)…", "Написати нотатку (наприклад: замовлення перевірено, зателефонували)…", "Add a note…"))}" autocomplete="off"><button type="submit" class="btn btn-sm ml-note-send">${esc(tr("Сохранить", "Зберегти", "Save"))}</button></form>
      ${notes.length ? `<div class="ml-note-list">${notes.map((x) => { const nw = when(x.at); return `<div class="ml-note${x.kind === "auto_order" ? " auto" : ""}"><div class="ml-note-top"><b>${esc(x.by || tr("Сотрудник", "Співробітник", "User"))}</b><span class="num">${nw.day.slice(0, 5)} ${nw.time}</span></div><div>${esc(x.body)}</div></div>`; }).join("")}</div>` : `<div class="field-note">${esc(tr("Заметок пока нет.", "Нотаток поки немає.", "No notes yet."))}</div>`}</div>`;
  }
  function card(m) {
    const k = m.out ? ["vio", tr("Отправлено", "Надіслано", "Sent")] : KIND(m.kind), w = when(m.at), ads = m.kind === "news";
    return `<div class="ml-doc"><div class="ml-top"><span class="ml-k ${k[0]}">${esc(k[1])}</span><span class="ml-dt num">${w.day} ${w.time}</span>${m.site ? SITE() : ""}</div>
      <h2 class="ml-h">${esc(m.subject || tr("Без темы", "Без теми", "No subject"))}</h2>
      ${(m.warn || []).map((x) => `<div class="ml-alert">${WARN}<span>${esc(WHY(x))}</span></div>`).join("")}
      <div class="ml-from">${m.out ? `<span>${esc(tr("Кому:", "Кому:", "To:"))}</span> ` : ""}${m.cp ? `<button type="button" class="link" data-ml-cp="${m.cp.id}" title="${esc(m.cp.name)}">${esc(short(m.cp.name))}</button>` : `<b>${esc(m.out ? ((m.to || [])[0] || "") : (m.name || m.from))}</b>`} <span>${esc(m.out ? (m.to || []).join(", ") : ((m.cp && m.name ? m.name + ", " : "") + m.from))}</span>
        ${m.out ? "" : `<button type="button" class="link ml-bind" data-ml-bind>${esc(m.cp ? tr("другой контрагент", "інший контрагент", "another counterparty") : tr("привязать контрагента", "прив'язати контрагента", "link a counterparty"))}</button>`}</div>
      ${m.reply ? `<div class="field-note">${esc(tr("Ответ просят слать на другой адрес: ", "Відповідь просять слати на іншу адресу: ", "Replies are asked to go to another address: ") + m.reply)}</div>` : ""}
      ${m.cp && m.kind !== "news" ? `<div data-ml-act></div>` : ""}
      ${ordersBox(m)}
      ${m.files.map((f, i) => `<div class="ml-file">${CLIP}<button type="button" class="link" data-ml-open="${i}">${esc(f.n)}</button><i>${size(f.s)}</i>${isTab(f) || isImg(f) || isTxt(f) ? `<button type="button" class="btn btn-sm" data-ml-save="${i}">${esc(tr("Скачать", "Завантажити", "Download"))}</button>` : ""}</div><div data-ml-view="${i}"></div>`).join("")}
      ${m.body ? `<div class="ml-body">${esc(m.body.replace(/\[(?:image|cid):[^\]]*\]|!\[[^\]]*\]\([^)]*\)/g, "").replace(/\n\s*\n\s*\n+/g, "\n\n").trim())}</div>` : m.files.length ? "" : `<div class="field-note">${esc(tr("В письме нет текста.", "У листі немає тексту.", "The letter has no text."))}</div>`}
      ${repliesBox(m)}
      ${notesBox(m)}
      ${m.out ? "" : `<div class="ml-acts"><button type="button" class="btn btn-sm" data-ml-force="${ads || m.kind === "auto" || m.kind === "offer" ? "keep" : "news"}">${esc(ads || m.kind === "auto" || m.kind === "offer" ? tr("Это важное", "Це важливе", "This is important") : tr("Это реклама", "Це реклама", "This is an ad"))}</button>
        <span>${esc(tr("Запомню для всех писем с этого адреса", "Запам'ятаю для всіх листів із цієї адреси", "Remembered for every letter from this address"))}</span></div>`}</div>`;
  }
  function wire(m) {
    const d = document.getElementById("drawerBody"), on = (s, f) => d.querySelectorAll(s).forEach((b) => { b.onclick = () => f(b); });
    const redraw = (x) => { if (opened === m.id && d.querySelector(".ml-doc")) { d.innerHTML = card(x); wire(x); } load(); };
    const set = async (p, text) => { try { const x = await ctx.Api.rpc("mail_rule_set", { p: { id: m.id, ...p } }); if (!x) throw 0; ctx.toast(text); redraw(x); } catch (_) { ctx.toast(tr("Не получилось. Попробуйте ещё раз.", "Не вийшло. Спробуйте ще раз.", "Did not work. Try again.")); } };
    on("[data-ml-cp]", (b) => ctx.cpPeek(Number(b.dataset.mlCp)));
    if (window.adonaiActMail && ctx.pushDrawer && d.querySelector("[data-ml-act]")) window.adonaiActMail.letter(d.querySelector("[data-ml-act]"), m.cp, m.out ? (m.to || [])[0] || "" : m.from, ctx);   // акт сверки ответом на письмо
    on("[data-ml-bind]", () => ctx.pickCp(m.cp && m.cp.id, (c) => set({ cp: c.id }, tr("Контрагент привязан", "Контрагента прив'язано", "Counterparty linked"))));
    on("[data-ml-force]", (b) => set({ force: b.dataset.mlForce }, b.dataset.mlForce === "news" ? tr("Письма с этого адреса уйдут в «Рассылки»", "Листи з цієї адреси підуть у «Розсилки»", "Letters from this address go to Newsletters") : tr("Письма с этого адреса будут среди важных", "Листи з цієї адреси будуть серед важливих", "Letters from this address stay important")));
    on("[data-ml-save]", (b) => save(m.id, Number(b.dataset.mlSave), m.files[b.dataset.mlSave], b));
    on("[data-ml-open]", (b) => { const i = Number(b.dataset.mlOpen), f = m.files[i], v = d.querySelector(`[data-ml-view="${i}"]`); if (!(isTab(f) || isImg(f) || isTxt(f))) return save(m.id, i, f, b); if (v.innerHTML) v.innerHTML = ""; else show(m.id, i, f, v); });
    on("[data-ml-go-sales]", () => { if (ctx.closeDrawer) ctx.closeDrawer(); location.hash = "#/sales"; });
    on("[data-ml-jump]", (b) => open(Number(b.dataset.mlJump)));
    on("[data-ml-make-ord]", async (b) => {
      b.disabled = true;
      try {
        const r = await ctx.Api.rpc("mail_make_orders", { p: { id: m.id } });
        if (!r || !r.msg) throw 0;
        const cnt = ((r.res && r.res.created) || []).length;
        ctx.toast(cnt ? tr("Заказы созданы в Адонай: ", "Замовлення створено в Адонай: ", "Orders created: ") + cnt : tr("Не удалось распознать товары из файла", "Не вдалося розпізнати товари з файлу", "Could not match items"));
        redraw(r.msg);
      } catch (_) { ctx.toast(tr("Не получилось создать заказ.", "Не вдалося створити замовлення.", "Could not create order.")); b.disabled = false; }
    });
    on("[data-ml-st]", async (b) => {
      b.disabled = true;
      try {
        const x = await ctx.Api.rpc("mail_note_add", { p: { id: m.id, status: b.dataset.mlSt } });
        if (!x) throw 0; ctx.toast(tr("Статус обновлён", "Статус оновлено", "Status updated")); redraw(x);
      } catch (_) { ctx.toast(tr("Не получилось. Попробуйте ещё раз.", "Не вийшло. Спробуйте ще раз.", "Did not work. Try again.")); b.disabled = false; }
    });
    const nf = d.querySelector("[data-ml-nform]");
    if (nf) nf.onsubmit = async (ev) => {
      ev.preventDefault();
      const inp = nf.querySelector(".ml-note-in"), btn = nf.querySelector(".ml-note-send"), body = (inp.value || "").trim();
      if (!body) return;
      btn.disabled = true;
      try {
        const x = await ctx.Api.rpc("mail_note_add", { p: { id: m.id, body } });
        if (!x) throw 0; ctx.toast(tr("Заметка сохранена", "Нотатку збережено", "Note saved")); redraw(x);
      } catch (_) { ctx.toast(tr("Не получилось сохранить заметку.", "Не вдалося зберегти нотатку.", "Could not save note.")); btn.disabled = false; }
    };
    if (!m.out && (m.kind === "order" || m.kind === "ret")) m.files.forEach((f, i) => { if (isTab(f) && (f.s || 0) < 3e6 && i < 4) show(m.id, i, f, d.querySelector(`[data-ml-view="${i}"]`)); });   // заказ виден сразу, без лишнего нажатия
  }
  async function open(id) {
    opened = id; got.clear(); ctx.openDrawer(`<div class="ml-doc"><div class="skel ml-sk"></div></div>`);
    try {
      const m = await ctx.Api.rpc("mail_get", { p: { id } }), d = document.getElementById("drawerBody"); if (opened !== id || !d.querySelector(".ml-doc")) return; if (!m) throw 0;
      d.innerHTML = card(m); wire(m); const r = rows.find((x) => x.id === id); if (r && r.new) { r.new = false; const e = $(`[data-ml="${id}"]`); if (e) e.classList.remove("new"); count(ctx.Api); }
    } catch (_) { const d = document.getElementById("drawerBody"); if (opened === id && d.querySelector(".ml-doc")) d.innerHTML = `<div class="ml-doc">${esc(tr("Не получилось открыть письмо.", "Не вдалося відкрити лист.", "Could not open the letter."))}</div>`; }
  }
  async function count(Api) { try { badge(await Api.rpc("mail_new")); } catch (_) { /* значок не важнее страницы */ } }

  window.adonaiMailCount = count;
  window.adonaiMail = function (main, c) {
    ctx = { ...c, main }; tab = "main"; q = ""; rows = []; more = false; st = {}; n = {};
    main.innerHTML = `<div class="ml"><div class="ml-head"><h1 class="page-title">${esc(tr("Почта фирмы", "Пошта фірми", "Company mail"))}</h1><span class="ml-state"></span>
      <input class="input ml-q" type="search" maxlength="100" placeholder="${esc(tr("Найти письмо", "Знайти лист", "Find a letter"))}" aria-label="${esc(tr("Найти письмо", "Знайти лист", "Find a letter"))}"><button type="button" class="btn btn-sm ml-re">${esc(tr("Проверить сейчас", "Перевірити зараз", "Check now"))}</button></div>
      <div class="chips ml-tabs"></div><div class="ml-list"><div class="skel ml-sk"></div></div></div>`;
    let tm; $(".ml-q").oninput = (e) => { clearTimeout(tm); tm = setTimeout(() => { q = e.target.value.trim(); load(); }, 300); };
    $(".ml-re").onclick = (e) => refresh(e.currentTarget);
    $(".ml").onclick = (e) => { const t = e.target.closest("[data-tab]"), r = e.target.closest("[data-ml]"); if (t) { tab = t.dataset.tab; q = ""; $(".ml-q").value = ""; load(); } else if (r) open(Number(r.dataset.ml)); else if (e.target.closest(".ml-more")) load(true); };
    main.adFresh = { run: () => load(), dirty: () => false };
    return load();
  };
})();
