/* Контакты контрагента и акт сверки из один-эс письмом с почты фирмы (замечание № 6, Оля: «отправлять акт сверки контрагенту прямо с сайта, чтобы было видно, что он отправлен именно отсюда»).
   Только владелец, право проверяет база (cp_mail_card). Акт — документ один-эс, сайт его не меняет. Письмо уходит только после «Отправить»: получатель, текст и акт видны до нажатия. */
(function () {
  let C = null;
  const tr = (r, u, e) => C.lang === "uk" ? u : C.lang === "en" ? e : r, esc = (s) => C.esc(s == null ? "" : String(s));
  const day = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "";
  const KF = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }), when = (ts) => KF.format(new Date(ts)).replace(",", "");
  const nf = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const debt = (v) => Math.abs(v) < 0.005 ? tr("долгов нет", "боргів немає", "no debt") : v > 0 ? tr("должны нам ", "винні нам ", "they owe ") + nf.format(v) + " ₴" : tr("должны мы ", "винні ми ", "we owe ") + nf.format(-v) + " ₴";
  const load = (cp) => C.Api.rpc("cp_mail_card", { p: { cp } });
  const SRC = (h) => h.src === "mail" ? tr("из писем", "з листів", "from letters") + (h.at ? " " + when(h.at).slice(0, 5) : "") : h.src === "person" ? tr("карточка физлица", "картка фізособи", "person card") : tr("из 1С", "з 1С", "from 1C");
  const FROM = (s) => ({ mail: tr("из писем", "з листів", "from letters"), onec: tr("из 1С", "з 1С", "from 1C"), person: tr("карточка физлица", "картка фізособи", "person card"), act: tr("сюда отправляли акт", "сюди надсилали акт", "an act was sent here"), manual: tr("вручную", "вручну", "by hand") })[s] || s;
  const sentText = (s) => s.status === "sent" ? tr("Отправлен с сайта ", "Надіслано з сайту ", "Sent from the site ") + when(s.at) + tr(" на ", " на ", " to ") + s.to
    : s.status === "sending" ? tr("Отправляется на ", "Надсилається на ", "Sending to ") + s.to
    : s.status === "unknown" ? tr("Почта не ответила ", "Пошта не відповіла ", "No answer from the mail ") + when(s.at) + tr(", проверьте «Отправленные» в «Почте»: ", ", перевірте «Надіслані» в «Пошті»: ", ", check Sent in Mail: ") + s.to
    : tr("Не ушёл ", "Не надіслано ", "Not sent ") + when(s.at) + (s.code === "address" ? tr(", почта не принимает адрес ", ", пошта не приймає адресу ", ", the address was refused: ") : tr(", почта отказала: ", ", пошта відмовила: ", ", the mail refused: ")) + s.to;
  const cls = (s) => s.status === "sent" ? "ok" : s.status === "sending" ? "" : "bad";
  const fail = () => C.toast(tr("Не получилось. Попробуйте ещё раз.", "Не вийшло. Спробуйте ще раз.", "Did not work. Try again."));

  // одна строка про последний акт: есть ли он в 1С, на какое время это известно, что было после него, отправлен ли
  function actLine(d) {
    const at = d.at_1c ? tr("данные 1С на ", "дані 1С на ", "1C data as of ") + when(d.at_1c) : "", a = d.acts[0];
    if (!a) return `<div class="am-act"><span>${esc(d.in_1c ? tr("Акта сверки в 1С нет", "Акта звірки в 1С немає", "No reconciliation act in 1C") : tr("Этого контрагента в 1С нет", "Цього контрагента в 1С немає", "Not in 1C"))}<small>${esc(at)}</small></span></div>`;
    const more = [at, a.upr ? tr("по упр. учёту", "за упр. обліком", "management accounting") : "", a.later ? tr("после акта документов: ", "після акта документів: ", "documents after the act: ") + a.later + tr(", сейчас ", ", зараз ", ", now ") + debt(Number(a.bal)) : ""].filter(Boolean).join(" · "), s = a.sends[0];
    return `<div class="am-act"><span><b>${esc(tr("Акт в 1С № ", "Акт в 1С № ", "1C act no. ") + a.no)}</b> ${esc(tr("на ", "на ", "as of ") + day(a.to))} · <em class="${a.agreed ? "ok" : "warn"}">${esc(a.agreed ? tr("сверен", "звірено", "agreed") : tr("не сверен", "не звірено", "not agreed"))}</em><small>${esc(more)}</small>${s ? `<small class="am-s ${cls(s)}">${esc(sentText(s))}</small>` : ""}</span>
      <button type="button" class="btn btn-sm" data-am-send="${esc(a.id)}">${esc(s && s.status === "sent" ? tr("Отправить ещё раз", "Надіслати ще раз", "Send again") : tr("Отправить", "Надіслати", "Send"))}</button></div>`;
  }

  /* ---------- карточка контрагента ---------- */
  async function card(el, cp, ctx) {
    C = ctx; if (!el) return; let d; try { d = await load(cp.id); } catch (_) { el.innerHTML = ""; return; }
    if (!d) return; el._am = d;   // карточка может лежать под окном отправки: обновляем и её
    const one = (c) => `<div class="ps-ct"><span class="flag idle">${c.kind === "email" ? "@" : "☎"}</span><span class="num ps-val">${esc(c.value)}</span><span class="muted ps-src">${esc([c.who, FROM(c.source)].filter(Boolean).join(" · "))}</span><button type="button" class="link-btn ps-x" data-am-del="${c.id}" title="${esc(tr("Убрать", "Прибрати", "Remove"))}">×</button></div>`;
    el.innerHTML = `<div class="d-section">${esc(tr("Контакты и акт сверки", "Контакти та акт звірки", "Contacts and reconciliation act"))}</div><div class="am">
      ${d.contacts.length ? `<div class="am-cts">${d.contacts.map(one).join("")}</div>` : ""}
      ${d.hints.length ? `<div class="am-hints"><span>${esc(tr("Сохранить в карточку?", "Зберегти в картку?", "Save to the card?"))}</span>${d.hints.map((h, i) => `<button type="button" class="chip" data-am-hint="${i}" title="${esc(h.who || "")}">+ ${esc(h.value)} <i>${esc(SRC(h))}</i></button>`).join("")}</div>` : ""}
      <form class="ps-add am-add" novalidate><input class="input input-sm" name="v" autocomplete="off" maxlength="254" placeholder="${esc(tr("Почта или телефон", "Пошта або телефон", "Email or phone"))}"><input class="input input-sm" name="w" autocomplete="off" maxlength="120" placeholder="${esc(tr("Чей (необязательно)", "Чий (необов'язково)", "Whose (optional)"))}"><button class="btn btn-sm" type="submit">${esc(tr("Добавить", "Додати", "Add"))}</button></form>
      ${actLine(d)}</div>`;
    const again = () => card(el, cp, ctx), save = async (p, b) => { b.disabled = true; try { await ctx.Api.rpc("cp_contact_save", { p: { cp: cp.id, ...p } }); ctx.toast(tr("Контакт сохранён", "Контакт збережено", "Contact saved")); again(); }
      catch (e) { b.disabled = false; const m = String(e && e.message); /bad_email/.test(m) ? ctx.toast(tr("Проверьте почту", "Перевірте пошту", "Check the email")) : /bad_phone/.test(m) ? ctx.toast(tr("Проверьте номер телефона", "Перевірте номер телефону", "Check the phone")) : fail(); } };
    el.querySelectorAll("[data-am-hint]").forEach((b) => { b.onclick = () => { const h = d.hints[b.dataset.amHint]; save({ value: h.value, who: h.who, source: h.src }, b); }; });
    el.querySelectorAll("[data-am-del]").forEach((b) => { b.onclick = async () => { if (!confirm(tr("Убрать этот контакт из карточки?", "Прибрати цей контакт із картки?", "Remove this contact?"))) return; b.disabled = true; try { await ctx.Api.rpc("cp_contact_del", { p: { id: Number(b.dataset.amDel) } }); again(); } catch (_) { b.disabled = false; fail(); } }; });
    const f = el.querySelector("form"); f.onsubmit = (e) => { e.preventDefault(); if (!f.elements.v.value.trim()) return f.elements.v.focus(); save({ value: f.elements.v.value, who: f.elements.w.value, source: "manual" }, f.querySelector("button")); };
    const s = el.querySelector("[data-am-send]"); if (s) s.onclick = () => open(cp, s.dataset.amSend, d, "", again);
    mark(el._acts, el, cp, ctx);
  }
  // список актов из один-эс ниже в той же карточке: «Отправить» и отметка у каждого
  function mark(list, el, cp, ctx) {
    if (!el) return; el._acts = list || el._acts; const d = el._am; if (!d || !el._acts) return;
    el._acts.querySelectorAll("[data-act]").forEach((r) => {
      const a = d.acts.find((x) => x.id === r.dataset.act); r.querySelectorAll(".am-row").forEach((x) => x.remove()); if (!a) return;
      const x = document.createElement("span"), s = a.sends[0]; x.className = "am-row"; x.innerHTML = `${s ? `<small class="am-s ${cls(s)}">${esc(sentText(s))}</small>` : ""}<button type="button" class="link-btn">${esc(tr("Отправить контрагенту", "Надіслати контрагенту", "Send to the counterparty"))}</button>`;
      x.querySelector("button").onclick = () => open(cp, a.id, d, "", () => card(el, cp, ctx)); r.appendChild(x);
    });
  }

  /* ---------- письмо в «Почте» ---------- */
  async function letter(el, cp, addr, ctx) {
    C = ctx; if (!el) return; let d; try { d = await load(cp.id); } catch (_) { return; }
    if (!d) return; const h = d.hints.find((x) => x.kind === "email" && x.value === addr), again = () => letter(el, cp, addr, ctx);
    el.innerHTML = `<div class="am am-in">${actLine(d)}${h ? `<div class="am-hints"><button type="button" class="chip" data-am-keep>+ ${esc(tr("Сохранить ", "Зберегти ", "Save ") + addr + tr(" в карточку контрагента", " у картку контрагента", " to the counterparty card"))}</button></div>` : ""}</div>`;
    const k = el.querySelector("[data-am-keep]"); if (k) k.onclick = async () => { k.disabled = true; try { await ctx.Api.rpc("cp_contact_save", { p: { cp: cp.id, value: h.value, who: h.who, source: "mail" } }); ctx.toast(tr("Контакт сохранён", "Контакт збережено", "Contact saved")); again(); } catch (_) { k.disabled = false; fail(); } };
    const s = el.querySelector("[data-am-send]"); if (s) s.onclick = () => open(cp, s.dataset.amSend, d, addr, again);
  }

  /* ---------- окно отправки ---------- */
  const ERR = (e) => ({ not_configured: tr("Почта фирмы не подключена: нет пароля приложения.", "Пошту фірми не підключено: немає пароля застосунку.", "The company mail is not connected."), login: tr("Почта не принимает пароль приложения. Письмо не ушло.", "Пошта не приймає пароль застосунку. Лист не надіслано.", "The mail refuses the app password. Nothing was sent."),
    busy: tr("Почта сейчас не отвечает. Письмо не ушло, попробуйте позже.", "Пошта зараз не відповідає. Лист не надіслано, спробуйте пізніше.", "The mail does not answer. Nothing was sent."), bad_email: tr("Проверьте адрес получателя.", "Перевірте адресу отримувача.", "Check the address."), bad_text: tr("Заполните тему и текст.", "Заповніть тему й текст.", "Fill in the subject and text."),
    act_changed: tr("Акт в 1С изменился, пока окно было открыто. Письмо не ушло. Закройте окно и откройте акт заново.", "Акт у 1С змінився, поки вікно було відкрите. Лист не надіслано. Закрийте вікно і відкрийте акт знову.", "The act changed in 1C while this window was open. Nothing was sent. Close the window and open the act again."),
    no_act: tr("Этого акта в 1С уже нет.", "Цього акта в 1С вже немає.", "This act is no longer in 1C.") })[e] || tr("Не получилось. Проверьте отметку у акта, прежде чем пробовать ещё раз.", "Не вийшло. Перевірте позначку біля акта, перш ніж пробувати ще раз.", "Did not work. Check the mark by the act before trying again.");
  const num = (c) => nf.format(c / 100), cell = (v, t = "td", k = "") => v && typeof v === "object" ? `<${t} class="num">${num(v.n)}</${t}>` : `<${t}${k}>${esc(v)}</${t}>`;
  const table = (R) => `<div class="am-sheet"><table>${R.filter((r) => r.kind !== "gap" && r.kind !== "sign").map((r) => r.kind === "side" ? `<tr><th colspan="4">${esc(r.c[0])}</th><th colspan="4">${esc(r.c[4])}</th></tr>` : ["title", "sub", "text"].includes(r.kind) ? `<tr class="am-${r.kind}"><td colspan="8">${esc(r.c[0])}</td></tr>` : `<tr${r.kind === "bold" ? ' class="am-b"' : ""}>${r.c.map((v) => cell(v, r.kind === "head" ? "th" : "td")).join("")}</tr>`).join("")}</table></div>`;
  async function open(cp, act, d, addr, done) {
    const ctx = C, a = d.acts.find((x) => x.id === act), mails = [...d.contacts, ...d.hints].filter((x) => x.kind === "email"), to = addr || (mails[0] && mails[0].value) || ""; let key = crypto.randomUUID();
    ctx.pushDrawer(`<div class="am-win"><div class="skel ml-sk"></div></div>`); const w = document.querySelector("#drawerBody .am-win");
    const f = await ctx.Api.fn("act-mail", { action: "file", cp: cp.id, act }).catch(() => ({})); if (!w.isConnected) return;
    if (!f.rows) { w.innerHTML = `<p>${esc(f.error === "no_act" ? ERR("no_act") : tr("Не получилось собрать акт. Закройте окно и попробуйте ещё раз.", "Не вдалося зібрати акт. Закрийте вікно і спробуйте ще раз.", "Could not build the act. Try again."))}</p>`; return; }
    const warn = [a.upr && tr("Это акт по управленческому учёту. Проверьте, что его можно показывать контрагенту.", "Це акт за управлінським обліком. Перевірте, що його можна показувати контрагенту.", "This act is from management accounting. Check it may be shown."),
      a.later && tr("После даты акта в 1С ещё документов: ", "Після дати акта в 1С ще документів: ", "Documents in 1C after the act date: ") + a.later + tr(". Сейчас ", ". Зараз ", ". Now ") + debt(Number(a.bal)) + ".", !a.agreed && tr("В 1С акт ещё не отмечен как сверенный.", "У 1С акт ще не позначено як звірений.", "In 1C the act is not marked agreed.")].filter(Boolean);
    w.innerHTML = `<h2 class="d-title">${esc(tr("Акт сверки № ", "Акт звірки № ", "Act no. ") + a.no + tr(" на ", " на ", " as of ") + day(a.to))}</h2><div class="am-cp">${esc(cp.name)}</div>${warn.map((x) => `<div class="am-warn">${esc(x)}</div>`).join("")}<div class="am-prev"></div>
      <form novalidate><label class="am-f"><span>${esc(tr("Кому", "Кому", "To"))}</span><input class="input input-sm" name="to" type="email" autocomplete="off" maxlength="254" value="${esc(to)}" placeholder="${esc(tr("почта контрагента", "пошта контрагента", "counterparty email"))}"></label>${mails.length > 1 ? `<div class="am-hints am-to">${mails.map((x) => `<button type="button" class="chip" data-am-to="${esc(x.value)}" title="${esc(x.who || "")}">${esc(x.value)}</button>`).join("")}</div>` : ""}
      <label class="am-f"><span>${esc(tr("Тема", "Тема", "Subject"))}</span><input class="input input-sm" name="subject" maxlength="200" value="${esc(f.subject)}"></label><textarea class="input am-body" name="body" maxlength="5000" rows="12" aria-label="${esc(tr("Текст письма", "Текст листа", "Letter text"))}">${esc(f.body)}</textarea>
      <div class="am-file"><span>${esc(f.name)}</span><button type="button" class="link-btn" data-am-save>${esc(tr("Скачать", "Завантажити", "Download"))}</button></div>${table(f.rows)}
      <div class="am-err hidden" role="alert"></div><div class="am-go"><button type="submit" class="btn btn-primary">${esc(tr("Отправить контрагенту", "Надіслати контрагенту", "Send to the counterparty"))}</button><small>${esc(tr("Уйдёт с почты фирмы. Ответ придёт в «Почту».", "Піде з пошти фірми. Відповідь прийде в «Пошту».", "Goes from the company mail; the reply comes to Mail."))}</small></div></form>`;
    const fm = w.querySelector("form"), el = fm.elements, err = w.querySelector(".am-err"), say = (t) => { err.textContent = t; err.classList.toggle("hidden", !t); };
    const prev = () => { const v = el.to.value.trim().toLowerCase(), s = a.sends.find((x) => x.to === v && x.status !== "failed"); w.querySelector(".am-prev").innerHTML = s ? `<div class="am-warn">${esc(sentText(s))}</div>` : ""; }; el.to.oninput = prev; prev();
    w.querySelectorAll("[data-am-to]").forEach((b) => { b.onclick = () => { el.to.value = b.dataset.amTo; prev(); }; });
    w.querySelector("[data-am-save]").onclick = () => { const u = URL.createObjectURL(new Blob([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], { type: "application/octet-stream" })), l = document.createElement("a"); l.href = u; l.download = f.name; l.rel = "noopener"; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); };
    fm.onsubmit = async (e) => {
      e.preventDefault(); say(""); const v = el.to.value.trim(), b = fm.querySelector("[type=submit]"); if (!/^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$/.test(v)) { say(ERR("bad_email")); el.to.focus(); return; }
      b.disabled = true; b.textContent = tr("Отправляю…", "Надсилаю…", "Sending…"); let r; try { r = await ctx.Api.fn("act-mail", { action: "send", key, cp: cp.id, act, ver: f.ver, to: v, subject: el.subject.value, body: el.body.value }); } catch (_) { r = {}; }
      const s = r.send; done(); if (!w.isConnected) { ctx.toast(s ? sentText(s) : ERR(r.error)); return; }
      if (s && s.status !== "failed") { w.innerHTML = `<h2 class="d-title">${esc(tr("Акт сверки № ", "Акт звірки № ", "Act no. ") + a.no)}</h2><div class="am-done ${cls(s)}">${esc(sentText(s))}</div>`; return; }
      b.disabled = false; b.textContent = tr("Отправить контрагенту", "Надіслати контрагенту", "Send to the counterparty"); if (s) key = crypto.randomUUID();   // отказ записан: следующая попытка — новая строка
      say(s ? sentText(s) : ERR(r.error));
    };
  }
  window.adonaiActMail = { card, mark, letter };
})();
