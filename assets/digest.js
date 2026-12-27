// Утренняя сводка на почту: переключатель в профиле и статус доставки в «Пользователях». Содержимого писем здесь нет.
(function () {
  "use strict";
  const trOf = (lang) => (ru, uk, en) => (lang === "uk" ? uk : lang === "en" ? en : ru);
  const why = (t) => ({
    no_email: t("нет почты", "немає пошти", "no email"), email_unconfirmed: t("почта не подтверждена", "пошту не підтверджено", "email not confirmed"),
    email_mismatch: t("новая почта ещё не подтверждена", "нову пошту ще не підтверджено", "new email not confirmed yet"), bounced: t("письма на эту почту не доходят", "листи на цю пошту не доходять", "emails to this address bounce"),
    unsubscribed: t("отключил сам", "вимкнув сам", "turned off by the user"), not_in_pilot: t("пока не в рассылке", "поки не в розсилці", "not in the mailing yet"), fired: t("уволен", "звільнений", "no longer employed"),
    not_active: t("нет доступа", "немає доступу", "no access"), address_changed: t("почта изменилась, письмо завтра", "пошта змінилася, лист завтра", "email changed, next letter tomorrow"),
    empty: t("событий не было", "подій не було", "no events"), too_late: t("не успели до обеда", "не встигли до обіду", "missed the morning window"), no_answer: t("служба не ответила", "служба не відповіла", "no answer from the mail service"),
    error: t("сбой при подготовке письма", "збій під час підготовки листа", "failed to prepare the letter"),
    provider: t("отказ почтовой службы", "відмова поштової служби", "mail service refused")
  });
  const stat = (t) => ({
    queued: t("в очереди", "у черзі", "queued"), sending: t("отправляется", "надсилається", "sending"), sent: t("отправлено", "надіслано", "sent"), delivered: t("доставлено", "доставлено", "delivered"),
    bounced: t("вернулось", "повернулося", "bounced"), failed: t("не отправлено", "не надіслано", "failed"), skipped: t("не отправлялось", "не надсилалося", "skipped"), unknown: t("неизвестно", "невідомо", "unknown")
  });

  const stop = (t) => ({
    login: t("почта не пустила: нужен новый пароль приложения", "пошта не пустила: потрібен новий пароль програми", "mailbox sign-in refused: a new app password is needed"),
    not_configured: t("пароль почты ещё не вписан", "пароль пошти ще не вписано", "mailbox password is not set yet"), limit: t("дневной лимит почты исчерпан", "денний ліміт пошти вичерпано", "mailbox daily limit reached"),
    daily_limit: t("наш дневной лимит писем исчерпан", "наш денний ліміт листів вичерпано", "our daily letter limit reached"), refused: t("почта отказалась отправлять", "пошта відмовилася надсилати", "mailbox refused to send"),
    other: t("почта не отвечает, попробую позже", "пошта не відповідає, спробую пізніше", "mailbox is not answering, will retry") });

  // профиль: включить или отключить себе письма; пока рассылка не запущена, строки нет
  async function profileRow(host, { Api, esc, lang, toast }) {
    const t = trOf(lang); if (!host) return;
    let d; try { d = await Api.rpc("digest_my", { p: {} }); } catch (_) { return; }
    if (!d || !d.live || !host.isConnected) return;
    const draw = () => {
      host.innerHTML = `<div class="prof-row"><span>${esc(t("Утренняя сводка на почту", "Ранкове зведення на пошту", "Morning summary by email"))}${d.why ? `<br><small class="muted">${esc(why(t)[d.why] || "")}</small>` : ""}</span>
        <div class="seg lang-sw" role="group"><button type="button" data-dg="1" class="${d.enabled ? "on" : ""}" aria-pressed="${d.enabled}">${esc(t("Да", "Так", "On"))}</button><button type="button" data-dg="0" class="${d.enabled ? "" : "on"}" aria-pressed="${!d.enabled}">${esc(t("Нет", "Ні", "Off"))}</button></div></div>`;
      host.querySelectorAll("[data-dg]").forEach((b) => { b.onclick = async () => {
        try { d = await Api.rpc("digest_my", { p: { enabled: b.dataset.dg === "1" } }); draw(); toast(d.enabled ? t("Сводка включена", "Зведення увімкнено", "Summary is on") : t("Сводка отключена", "Зведення вимкнено", "Summary is off")); }
        catch (_) { toast(t("Не сохранено. Попробуйте ещё раз.", "Не збережено. Спробуйте ще раз.", "Not saved. Try again.")); }
      }; });
    };
    draw();
  }

  // «Пользователи»: кому ушло последнее письмо. Только статус.
  async function statusBox(host, { Api, esc, lang }) {
    const t = trOf(lang); if (!host) return;
    let d; try { d = await Api.rpc("digest_status"); } catch (_) { return; }
    if (!d || !host.isConnected) return;
    const day = (s) => s ? s.slice(8, 10) + "." + s.slice(5, 7) : "", bad = (r) => ["bounced", "failed", "unknown"].includes(r.status) || ["bounced", "email_unconfirmed", "email_mismatch", "no_email"].includes(r.why);
    const txt = (r) => [r.status ? `${t("за", "за", "for")} ${day(r.day)}: ${stat(t)[r.status]}${r.reason && why(t)[r.reason] ? " (" + why(t)[r.reason] + ")" : ""}` : "", r.why && r.why !== r.reason ? why(t)[r.why] || "" : ""].filter(Boolean).join(" · ") || t("ещё не отправлялось", "ще не надсилалося", "nothing sent yet");
    // сбой одного вида писем остальным не мешает, но виден здесь
    const kinds = { digest: t("утренняя сводка", "ранкове зведення", "morning summary"), milk: t("замечания заводу", "зауваження заводу", "notes to the dairy"), buh_audit: t("аудит бухгалтерии", "аудит бухгалтерії", "accounting audit") };
    const flt = (d.faults || []).map((k) => kinds[k]).filter(Boolean).join(", ");
    const st = [d.live && d.stop ? stop(t)[d.stop] || stop(t).other : "", flt ? t("сбой при подготовке писем сегодня: ", "збій під час підготовки листів сьогодні: ", "letters failed to prepare today: ") + flt : ""].filter(Boolean).join(" · ");
    host.innerHTML = `<details class="card fade-in dg-box"${st ? " open" : ""}><summary><b>${esc(t("Утренняя сводка: доставка", "Ранкове зведення: доставка", "Morning summary: delivery"))}</b> <span class="muted">${esc(d.live ? t("включена", "увімкнено", "on") : t("рассылка выключена", "розсилку вимкнено", "mailing is off"))}</span></summary>${st ? `<div class="prof-row dg-bad">${esc(st)}</div>` : ""}
      ${(d.rows || []).map((r) => `<div class="prof-row"><span>${esc(r.name)}</span><span class="${bad(r) ? "dg-bad" : "muted"}">${esc(txt(r))}</span></div>`).join("")}</details>`;
  }
  window.AdonaiDigest = { profileRow, statusBox };
})();
