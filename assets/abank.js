/* А-Банк в карточке организации (только просмотр выписок).
   Раздел видит только владелец; сервер (функция abank) ещё раз проверяет владельца по базе.
   Новый токен: показывается замаскированным, полностью — только по кнопке и на 30 секунд,
   через 3 минуты стирается со страницы. В браузере не сохраняется. Передавать его — только ответом на письмо А-Банка. */
(function () {
  const TEXT = { "нет токена": "нет токена", "ждёт активации": "ждёт включения банком", "работает": "работает", "ошибка": "ошибка", "выключено": "выключено" };
  const cls = (s) => s === "работает" ? "ok" : s === "ошибка" ? "bad" : "warn";
  const mask = (tok) => "•".repeat(12) + String(tok).slice(-4);
  async function fill(box, c, x) {
    const { Api, t, esc, toast, copyText, I, locale, tz } = x;
    const el = box.querySelector(".co-ab"); if (!el) return;
    let st = null, stage = 0;
    try { const d = await Api.rpc("abank_status", {}); stage = Number((d && d.stage) || 0); st = ((d && d.companies) || []).find((r) => r.tax_id === c.code) || null; } catch (_) { return; }
    if (!st) return;
    const when = (ts) => ts ? new Date(ts).toLocaleString(locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: tz }) : "—";
    const day = (d) => d ? new Date(d + "T12:00:00Z").toLocaleDateString(locale, { day: "numeric", month: "long", timeZone: "UTC" }) : "";
    const off = st.status === "выключено" || st.enabled === false;   // общий выключатель или организация не включена на этом этапе
    el.innerHTML = `<div class="d-section">${t("А-Банк")} · ${t("только выписки")}</div>
      <dl class="kv"><dt>${t("Состояние")}</dt><dd><div class="co-v"><span class="status ${cls(st.status)}" data-ab-st>${esc(t(TEXT[st.status] || st.status))}</span>${st.last_error ? ` <span class="muted num">${esc(st.last_error)}</span>` : ""}${st.new_token_waiting ? ` <span class="muted">· ${t("новый токен ждёт включения")}</span>` : ""}</div></dd></dl>
      ${stage < 2 ? `<dl class="kv"><dt>${t("Загрузка")}</dt><dd><div class="co-v muted">${t("этап 1: только токен, выписки не загружаются")}</div></dd></dl>` : `<dl class="kv"><dt>${t("Загрузка")}</dt><dd><div class="co-v">${stage > 2 && !st.pilot_tail ? t("каждый день, сама") : st.pilot_tail ? `${t("счёт")} ··${esc(st.pilot_tail)} · ${esc(day(st.load_from))}${st.load_to && st.load_to !== st.load_from ? "–" + esc(day(st.load_to)) : ""}` : t("пилот не задан, выписки не загружаются")} · ${t("последняя")} ${esc(when(st.last_payments_at))}</div></dd></dl>`}
      ${st.rejects ? `<dl class="kv"><dt>${t("На проверке")}</dt><dd><div class="co-v"><span class="status warn">${esc(st.rejects)}</span> ${t("строк не пошли в учёт")}</div></dd></dl>` : ""}
      ${off ? "" : `<div class="co-ab-acts">
        <button type="button" class="btn" data-ab-link>${I.key}${st.status === "нет токена" ? t("Получить токен А-Банка") : t("Получить новый токен")}</button>
        ${st.status !== "нет токена" ? `<button type="button" class="btn" data-ab-sync>${stage < 2 ? t("Проверить токен") : t("Обновить выписки")}</button>` : ""}
      </div>`}
      <div class="co-ab-out"></div>`;
    const out = el.querySelector(".co-ab-out");
    const lb = el.querySelector("[data-ab-link]");
    if (lb) lb.onclick = async () => {
      if (!confirm(t("Отправить в А-Банк запрос на токен для «{n}»? Токен только на просмотр выписок.", { n: c.name }))) return;
      lb.disabled = true;
      let d; try { d = await Api.fn("abank", { action: "link", tax_id: c.code }); } catch (_) { d = { ok: false, error: "network" }; }
      if (!d || !d.ok) { out.innerHTML = `<div class="hint" data-ab-err>${t("Не получилось получить токен")}: <span class="num">${esc((d && d.error) || "—")}</span></div>`; lb.disabled = false; return; }
      let tok = d.token; const link = d.link; d.token = null;
      out.innerHTML = `<div class="co-ab-steps">
        <div><b>1.</b> ${t("На телефоне откройте ссылку в приложении A-Business и подтвердите.")}</div>
        ${link ? `<div class="co-ab-row"><a class="btn btn-primary" data-ab-open href="${esc(link)}" target="_blank" rel="noopener noreferrer">${t("Открыть в A-Business")}</a><button type="button" class="btn" data-ab-copy-link>${I.copy}${t("Скопировать ссылку")}</button></div>` : `<div class="muted">${t("Банк не прислал ссылку")}</div>`}
        <div><b>2.</b> ${t("Ответьте на письмо А-Банка с адреса организации и вставьте токен. Больше никуда его не отправляйте: ни в мессенджеры, ни в чат.")}</div>
        <div class="co-ab-row"><code class="co-ab-tok num" data-ab-tok>${esc(mask(tok))}</code>
          <button type="button" class="btn" data-ab-show>${t("Показать")}</button>
          <button type="button" class="btn" data-ab-copy-tok>${I.copy}${t("Скопировать токен")}</button></div>
        <div class="muted" data-ab-note>${d.stored === "new" ? t("Старый токен работает, пока банк не включит новый.") : t("Токен уже сохранён в Адонае.")} ${t("Через 3 минуты он исчезнет с экрана.")}</div>
      </div>`;
      const box2 = out.querySelector("[data-ab-tok]");
      let hideT = null;
      const hide = () => { if (tok) box2.textContent = mask(tok); };
      out.querySelector("[data-ab-show]").onclick = () => { if (!tok) return; box2.textContent = tok; clearTimeout(hideT); hideT = setTimeout(hide, 30000); };
      out.querySelector("[data-ab-copy-tok]").onclick = () => { if (tok) copyText(tok); };
      const cl = out.querySelector("[data-ab-copy-link]"); if (cl) cl.onclick = () => copyText(link);
      setTimeout(() => { tok = null; box2.textContent = t("токен скрыт"); out.querySelector("[data-ab-show]").disabled = true; out.querySelector("[data-ab-copy-tok]").disabled = true;
        out.querySelector("[data-ab-note]").textContent = t("Если не успели скопировать — получите новый токен."); }, x.forgetMs || 180000);
    };
    const sb = el.querySelector("[data-ab-sync]");
    if (sb) sb.onclick = async () => {
      sb.disabled = true;
      let d; try { d = await Api.fn("abank", { action: "sync", tax_id: c.code }); } catch (_) { d = { ok: false, error: "network" }; }
      const r = d && d.companies && d.companies[0];
      if (!d || !d.ok) toast(t("Не загружено") + ": " + ((d && d.error) || "—"));
      else if (!r) toast(t("Нет ответа по организации"));
      else if (r.state === "token_ok") toast(t("Токен работает"));
      else if (r.state === "no_accounts" || r.state === "no_own_accounts") toast(t("Банк ещё не включил токен или не показал счета этой организации"));
      else if (r.state === "foreign_accounts") toast(t("В ответе банка есть чужие счета — проверьте"));
      else if (r.state === "no_pilot") toast(t("Пилот не задан, выписки не загружаются"));
      else if (r.state === "pilot_done") toast(t("Пилот уже загружен"));
      else if (d.complete) toast(t("Загружено полностью, новых операций: {n}", { n: r.saved }));
      else toast(t("Загружено не всё: новых {n}, на проверке {r}", { n: r.saved, r: r.rejected }) + (r.errors.length ? " · " + r.errors.join(", ") : ""));
      sb.disabled = false;
      fill(box, c, x);
    };
  }
  window.ABank = { fill, mask };
})();
