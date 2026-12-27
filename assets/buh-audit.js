/* Бухгалтерия и отчёты -> Аудит: автоматический контроль всей бухгалтерии, налогов, лимитов ФОП и ДПС */
window.adonaiBuhAudit = async function (main, { Api, esc, money, lang, openDrawer, closeDrawer, toast, askAi }) {
  const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const now = new Date();
  let month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  let tab = location.hash.includes("/taxes") ? "taxes" : location.hash.includes("/dps") ? "dps" : location.hash.includes("/partners") ? "partners" : location.hash.includes("/team") ? "team" : "summary";
  let coFilter = "all";
  let data = null;
  let partnerData = null;
  let partnerQ = "";
  let partnerFlt = "all";
  let teamData = null;
  let teamFlt = "all";
  let nbuRates = [];
  let taskPeople = null;

  const fmtM = (v) => `${money(Number(v || 0))} ₴`;
  const fmtD = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "—";
  const fmtDT = (s) => {
    if (!s) return "—";
    const d = new Date(s);
    return isNaN(d) ? fmtD(s) : d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  };

  main.innerHTML = `<div class="ba-head">
      <div>
        <h1 class="page-title">${t("Аудит бухгалтерии", "Аудит бухгалтерії", "Accounting audit")}</h1>
        <p class="page-sub">${t("Автоматический контроль лимитов ФОП, уплаты налогов в Казначейство (МФО 899998), проводок, сверок, кассы, зарплаты и статуса в ДПС.", "Автоматичний контроль лімітів ФОП, сплати податків до Казначейства (МФО 899998), проводок, звірок, каси, зарплати та статусу в ДПС.", "Automated control of FOP tax limits, Treasury tax payments, ledger sequences, reconciliations, payroll, and DPS status.")}</p>
      </div>
      <div class="ba-head-acts">
        <button type="button" class="btn" data-ba-prev aria-label="${t("Предыдущий месяц", "Попередній місяць", "Previous month")}">‹</button>
        <input type="month" class="input" data-ba-month value="${month}">
        <button type="button" class="btn" data-ba-next aria-label="${t("Следующий месяц", "Наступний місяць", "Next month")}">›</button>
        <button type="button" class="btn btn-primary" data-ba-run>↻ ${t("Проверить всё сейчас", "Перевірити все зараз", "Run full audit")}</button>
        <button type="button" class="btn" data-ba-guide>📖 ${t("Справка и риски", "Довідка і ризики", "Safety guide")}</button>
        ${askAi ? `<button type="button" class="btn" data-ba-ai>✨ ${t("Разбор с Donai", "Розбір із Donai", "Ask Donai")}</button>` : ""}
      </div>
    </div>
    <div data-ba-body><div class="skel"></div></div>`;

  const bodyEl = main.querySelector("[data-ba-body]");
  const mInp = main.querySelector("[data-ba-month]");

  function shiftMonth(delta) {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    mInp.value = month;
    load(false);
  }

  main.querySelector("[data-ba-prev]").onclick = () => shiftMonth(-1);
  main.querySelector("[data-ba-next]").onclick = () => shiftMonth(1);
  mInp.onchange = () => { if (mInp.value) { month = mInp.value; load(false); } };

  main.querySelector("[data-ba-run]").onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      data = await Api.rpc("buh_audit_run_save", { p: { month } });
      toast(t("Полный аудит выполнен и сохранён в журнал", "Повний аудит виконано й збережено в журнал", "Audit snapshot saved"));
      draw();
    } catch (_) {
      toast(t("Не удалось выполнить аудит", "Не вдалося виконати аудит", "Audit failed"), true);
    } finally {
      btn.disabled = false;
    }
  };

  const guideHeadBtn = main.querySelector("[data-ba-guide]");
  if (guideHeadBtn) guideHeadBtn.onclick = () => openDpsSafetyGuide();

  const aiBtn = main.querySelector("[data-ba-ai]");
  if (aiBtn && askAi) {
    aiBtn.onclick = () => {
      if (!data) return;
      const issues = (data.checks || []).filter((c) => c.sev !== "ok").map((c) => `- [${c.sev === "crit" ? "КРИТИЧНО" : "ВНИМАНИЕ"}] ${c.title}: ${c.detail}`).join("\n");
      const prompt = issues
        ? t("Проведи разбор результатов аудита бухгалтерии за {m} (индекс {s}%) и предложи пошаговый план, что исправить в первую очередь:\n{i}",
            "Проведи розбір результатів аудиту бухгалтерії за {m} (індекс {s}%) і запропонуй покроковий план:\n{i}",
            "Review accounting audit for {m} (score {s}%) and suggest an action plan:\n{i}")
            .replace("{m}", data.month).replace("{s}", String(data.score)).replace("{i}", issues)
        : t("Аудит бухгалтерии за {m} показал 100% — что ещё стоит перепроверить перед сдачей отчётности в ДПС?",
            "Аудит бухгалтерії за {m} показав 100% — що ще варто перевірити перед здачею звітності до ДПС?",
            "Accounting audit for {m} is 100% — what else should we verify before tax filing?").replace("{m}", data.month);
      askAi(prompt);
    };
  }

  async function ensurePeople() {
    if (taskPeople) return taskPeople;
    try {
      const r = await Api.rpc("task_list", { p: { days: 7 } });
      taskPeople = (r && r.people) || [];
    } catch (_) {
      taskPeople = [];
    }
    return taskPeople;
  }

  async function openTaskModal(title, detail) {
    const people = await ensurePeople();
    const defDue = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    openDrawer(`
      <h2>${t("Поставить задачу по аудиту", "Поставити завдання з аудиту", "Assign audit task")}</h2>
      <p class="muted">${t("Задание сразу появится у выбранного сотрудника в разделе «Задания».", "Завдання одразу з’явиться у вибраного співробітника в розділі «Завдання».", "The task will appear in the assignee's Tasks list.")}</p>
      <form class="ba-form" data-ba-tform>
        <label class="ba-field">${t("Что сделать", "Що зробити", "Task title")}
          <input class="input" name="title" required maxlength="200" value="${esc(title)}">
        </label>
        <label class="ba-field">${t("Ответственный", "Відповідальний", "Assignee")}
          <select class="input" name="assignee" required>
            <option value="">${t("— выберите сотрудника —", "— оберіть співробітника —", "— choose person —")}</option>
            ${people.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("")}
          </select>
        </label>
        <label class="ba-field">${t("Срок", "Термін", "Due date")}
          <input class="input" type="date" name="due" value="${defDue}">
        </label>
        <label class="ba-field">${t("Подробности из аудита", "Деталі з аудиту", "Audit details")}
          <textarea class="input" rows="3" name="note" maxlength="600">${esc(detail || "")}</textarea>
        </label>
        <button type="submit" class="btn btn-primary">${t("Поставить задачу", "Поставити завдання", "Create task")}</button>
      </form>`);
    const form = document.querySelector("#drawerBody [data-ba-tform]");
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const btn = form.querySelector("[type=submit]");
      btn.disabled = true;
      try {
        await Api.rpc("task_save", {
          p: {
            id: null,
            title: String(fd.get("title") || "").trim(),
            assignee: String(fd.get("assignee") || ""),
            due: String(fd.get("due") || "") || null,
            note: String(fd.get("note") || "").trim() || null
          }
        });
        closeDrawer();
        toast(t("Задача поставлена сотруднику", "Завдання поставлено співробітнику", "Task assigned"));
      } catch (_) {
        toast(t("Не удалось поставить задачу", "Не вдалося поставити завдання", "Could not assign task"), true);
        btn.disabled = false;
      }
    };
  }

  function openDpsDrawer(co) {
    openDrawer(`
      <h2>${t("Сверка с ДПС", "Звірка з ДПС", "Tax Office (DPS) check")}</h2>
      <p class="muted"><b>${esc(co.name)}</b> · ${t("ІПН / ЄДРПОУ", "ІПН / ЄДРПОУ", "Tax ID")}: <b>${esc(co.tax_id)}</b></p>
      <div class="ba-acts">
        <button type="button" class="btn btn-sm" data-copy-tin="${esc(co.tax_id)}">📋 ${t("Скопировать код", "Скопіювати код", "Copy Tax ID")}</button>
        <a class="btn btn-sm" href="https://cabinet.tax.gov.ua/registers" target="_blank" rel="noopener noreferrer">🏛 ${t("Открыть реестры ДПС", "Відкрити реєстри ДПС", "Open DPS registries")} ↗</a>
        <a class="btn btn-sm" href="https://cabinet.tax.gov.ua/" target="_blank" rel="noopener noreferrer">🔐 ${t("Електронний кабінет", "Електронний кабінет", "E-Cabinet")} ↗</a>
      </div>
      <form class="ba-form" data-dps-form>
        <label class="ba-field">${t("Налоговый долг по Електронному кабінету ДПС, ₴", "Податковий борг за Електронним кабінетом ДПС, ₴", "Tax debt in DPS, ₴")}
          <input class="input" type="number" step="0.01" min="0" name="tax_debt_uah" value="${Number(co.dps_debt || 0)}">
        </label>
        <label class="ba-field">${t("Статус в Реестре плательщиков ЕН", "Статус у Реєстрі платників ЄП", "Single tax status")}
          <input class="input" name="ep_status" placeholder="${t("напр. 2 группа, активен / Общая система", "напр. 2 група, активний / Загальна система", "e.g. Group 2 active")}" value="${esc(co.dps_ep_status || (co.tax_group ? co.tax_group + " группа" : ""))}">
        </label>
        <label class="ba-field">${t("Статус в Реестре плательщиков ПДВ", "Статус у Реєстрі платників ПДВ", "VAT registry status")}
          <input class="input" name="vat_status" placeholder="${t("напр. Не плательщик ПДВ / Плательщик ПДВ активен", "напр. Не платник ПДВ / Платник ПДВ активний", "e.g. Non-VAT / Active VAT")}" value="${esc(co.dps_vat_status || (co.vat_payer === true ? "Плательщик ПДВ" : co.vat_payer === false ? "Не плательщик ПДВ" : ""))}">
        </label>
        <label class="ba-field">${t("РРО / ПРРО", "РРО / ПРРО", "Fiscal registers (RRO/PRRO)")}
          <input class="input" name="rro_status" placeholder="${t("напр. 2 ПРРО активны / не требуется", "напр. 2 ПРРО активні / не потрібно", "e.g. PRRO active")}" value="${esc(co.dps_rro_status || "")}">
        </label>
        <label class="ba-field">${t("Заметка после сверки с ДПС", "Примітка після звірки з ДПС", "Notes")}
          <textarea class="input" rows="3" name="note" maxlength="500">${esc(co.dps_note || "")}</textarea>
        </label>
        <button type="submit" class="btn btn-primary">${t("Сохранить сверку с ДПС", "Зберегти звірку з ДПС", "Save DPS check")}</button>
      </form>`);
    const copyBtn = document.querySelector("#drawerBody [data-copy-tin]");
    if (copyBtn) {
      copyBtn.onclick = async () => {
        try { await navigator.clipboard.writeText(co.tax_id); toast(t("Код скопирован: ", "Код скопійовано: ", "Copied: ") + co.tax_id); } catch (_) {}
      };
    }
    const form = document.querySelector("#drawerBody [data-dps-form]");
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const btn = form.querySelector("[type=submit]");
      btn.disabled = true;
      try {
        await Api.rpc("tax_dps_check_save", {
          p: {
            company_id: co.id,
            source: "manual",
            tax_debt_uah: Number(fd.get("tax_debt_uah") || 0),
            ep_status: String(fd.get("ep_status") || ""),
            vat_status: String(fd.get("vat_status") || ""),
            rro_status: String(fd.get("rro_status") || ""),
            note: String(fd.get("note") || "")
          }
        });
        closeDrawer();
        toast(t("Сверка с ДПС сохранена", "Звірку з ДПС збережено", "DPS check saved"));
        load(false);
      } catch (_) {
        toast(t("Не удалось сохранить сверку с ДПС", "Не вдалося зберегти звірку з ДПС", "Could not save DPS check"), true);
        btn.disabled = false;
      }
    };
  }

  function renderSummaryTab() {
    const checks = data.checks || [];
    const order = { crit: 0, warn: 1, ok: 2 };
    const sorted = [...checks].sort((a, b) => (order[a.sev] ?? 9) - (order[b.sev] ?? 9));
    return `<div class="ba-list">${sorted.map((c, idx) => `
      <div class="ba-card ${c.sev}">
        <div class="ba-card-top">
          <div>
            <div class="ba-cat">${esc(c.cat)}</div>
            <div class="ba-title">${c.sev === "crit" ? "🔴 " : c.sev === "warn" ? "🟡 " : "🟢 "}${esc(c.title)}</div>
          </div>
        </div>
        <div class="ba-detail">${esc(c.detail)}</div>
        ${c.hint ? `<div class="ba-hint"><b>${t("Что сделать:", "Що зробити:", "Recommended action:")}</b> ${esc(c.hint)}</div>` : ""}
        <div class="ba-acts">
          ${c.href === "#/buhaudit/taxes" ? `<button type="button" class="btn btn-sm" data-go-tab="taxes">${t("Открыть налоги по компаниям", "Відкрити податки по компаніях", "Open company taxes")}</button>`
            : c.href === "#/buhaudit/dps" ? `<button type="button" class="btn btn-sm" data-go-tab="dps">${t("Открыть контроль ДПС", "Відкрити контроль ДПС", "Open DPS control")}</button>`
            : c.href ? `<a class="btn btn-sm" href="${esc(c.href)}">${t("Открыть раздел", "Відкрити розділ", "Open section")}</a>` : ""}
          ${c.action === "gl_seq_restore" && data.can_edit ? `<button type="button" class="btn btn-sm btn-primary" data-ba-seq>⚡ ${t("Восстановить последовательность", "Відновити послідовність", "Restore sequence")}</button>` : ""}
          ${c.sev !== "ok" ? `<button type="button" class="btn btn-sm" data-ba-task="${idx}">${t("Поставить задачу", "Поставити завдання", "Assign task")}</button>` : ""}
          ${c.sev !== "ok" && askAi ? `<button type="button" class="btn btn-sm" data-ba-ask="${idx}">✨ ${t("Спросить Donai", "Запитати Donai", "Ask Donai")}</button>` : ""}
        </div>
      </div>`).join("")}</div>`;
  }

  function renderTaxesTab() {
    const all = data.companies || [];
    const rows = all.filter((c) => {
      if (coFilter === "fop") return !!c.tax_group;
      if (coFilter === "tov") return !c.tax_group;
      if (coFilter === "warn") {
        const limWarn = Number(c.limit_pct || 0) >= 85;
        const taxMiss = c.active && c.tax_group && (Number(c.month_inc) > 0 || Number(c.year_inc) > 0) && (Number(c.ep_sum) === 0 || Number(c.vz_sum) === 0);
        const dpsDebt = Number(c.dps_debt || 0) > 0;
        return limWarn || taxMiss || dpsDebt;
      }
      return true;
    });
    const totEp = rows.reduce((s, c) => s + Number(c.ep_sum || 0), 0);
    const totVz = rows.reduce((s, c) => s + Number(c.vz_sum || 0), 0);
    const totEsv = rows.reduce((s, c) => s + Number(c.esv_sum || 0), 0);
    const totPdfo = rows.reduce((s, c) => s + Number(c.pdfo_sum || 0), 0);

    return `<div class="ba-flt">
        <button type="button" class="ba-chip${coFilter === "all" ? " on" : ""}" data-co-flt="all">${t("Все", "Усі", "All")} (${all.length})</button>
        <button type="button" class="ba-chip${coFilter === "warn" ? " on" : ""}" data-co-flt="warn">${t("Требуют внимания", "Потребують уваги", "Needs attention")}</button>
        <button type="button" class="ba-chip${coFilter === "fop" ? " on" : ""}" data-co-flt="fop">${t("ФОП", "ФОП", "FOPs")}</button>
        <button type="button" class="ba-chip${coFilter === "tov" ? " on" : ""}" data-co-flt="tov">${t("ТОВ", "ТОВ", "LLCs")}</button>
        <span class="muted">${t("Всего уплачено в Казначейство (МФО 899998):", "Усього сплачено до Казначейства:", "Total Treasury payments:")} <b>ЄП ${esc(fmtM(totEp))} · ВЗ ${esc(fmtM(totVz))} · ЄСВ ${esc(fmtM(totEsv))} · ПДФО ${esc(fmtM(totPdfo))}</b></span>
      </div>
      <div class="ba-tbl-wrap"><table class="ba-tbl">
        <thead><tr>
          <th>${t("Организация", "Організація", "Company")}</th>
          <th>${t("Годовой лимит", "Річний ліміт", "Annual limit")}</th>
          <th class="ba-num">${t("ЄП (МФО 899998)", "ЄП", "Single tax")}</th>
          <th class="ba-num">${t("ВЗ", "ВЗ", "Mil. tax")}</th>
          <th class="ba-num">${t("ЄСВ", "ЄСВ", "ESV")}</th>
          <th class="ba-num">${t("ПДФО / ПДВ", "ПДФО / ПДВ", "PDFO / VAT")}</th>
          <th>${t("ДПС", "ДПС", "DPS")}</th>
        </tr></thead>
        <tbody>${rows.map((c) => {
          const lp = c.limit_pct !== null && c.limit_pct !== undefined ? Number(c.limit_pct) : null;
          const limCls = lp >= 100 ? " crit" : lp >= 85 ? " warn" : "";
          const fopActive = c.active && c.tax_group && (Number(c.month_inc) > 0 || Number(c.year_inc) > 0);
          const epHtml = Number(c.ep_sum) > 0
            ? `<span class="ba-tx-ok">${esc(fmtM(c.ep_sum))}</span><span class="ba-tx-dt">${esc(fmtD(c.ep_dt))}</span>`
            : (fopActive ? `<span class="ba-tx-miss">${t("не найден", "не знайдено", "missing")}</span>` : `<span class="muted">—</span>`);
          const vzHtml = Number(c.vz_sum) > 0
            ? `<span class="ba-tx-ok">${esc(fmtM(c.vz_sum))}</span><span class="ba-tx-dt">${esc(fmtD(c.vz_dt))}</span>`
            : (fopActive ? `<span class="ba-tx-miss">${t("не найден", "не знайдено", "missing")}</span>` : `<span class="muted">—</span>`);
          const esvHtml = Number(c.esv_sum) > 0
            ? `<span class="ba-tx-ok">${esc(fmtM(c.esv_sum))}</span><span class="ba-tx-dt">${esc(fmtD(c.esv_dt))}</span>`
            : `<span class="muted">—</span>`;
          const ppHtml = (Number(c.pdfo_sum) > 0 || Number(c.pdv_sum) > 0)
            ? `${Number(c.pdfo_sum) > 0 ? `<div>ПДФО: <b>${esc(fmtM(c.pdfo_sum))}</b></div>` : ""}${Number(c.pdv_sum) > 0 ? `<div>ПДВ: <b>${esc(fmtM(c.pdv_sum))}</b></div>` : ""}`
            : `<span class="muted">—</span>`;
          const dpsHtml = c.dps_checked_at
            ? (Number(c.dps_debt || 0) > 0
              ? `<span class="ba-pill crit">${t("Долг", "Борг", "Debt")} ${esc(fmtM(c.dps_debt))}</span>`
              : `<span class="ba-tx-ok">✓ ${t("Без долга", "Без боргу", "No debt")}</span><span class="ba-tx-dt">${esc(fmtD(c.dps_checked_at))}</span>`)
            : `<span class="muted">${t("не сверено", "не звірено", "unchecked")}</span>`;
          return `<tr>
            <td>
              <a class="ba-co-a" href="#/bank/co/${esc(c.tax_id)}">${esc(c.name)}</a>
              <div class="ba-co-sub">${esc(c.tax_id)} · ${c.tax_group ? `${c.tax_group} ${t("гр. ЕН", "гр. ЄП", "grp")}` : t("ТОВ / общ.", "ТОВ / заг.", "LLC")}</div>
            </td>
            <td class="ba-lim">${lp !== null ? `
              <progress class="ba-lim-bar${limCls}" max="100" value="${Math.min(100, Math.round(lp))}"></progress>
              <div class="ba-lim-t"><b>${lp}%</b> · ${esc(fmtM(c.year_inc))}</div>` : `<span class="muted">${esc(fmtM(c.year_inc))}</span>`}
            </td>
            <td class="ba-num">${epHtml}</td>
            <td class="ba-num">${vzHtml}</td>
            <td class="ba-num">${esvHtml}</td>
            <td class="ba-num">${ppHtml}</td>
            <td>${dpsHtml} ${data.can_edit ? `<button type="button" class="btn btn-sm" data-dps-cid="${esc(c.id)}">${t("ДПС", "ДПС", "DPS")}</button>` : ""}</td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>`;
  }

  function downloadTinFile(taxId) {
    const blob = new Blob([String(taxId || "").trim()], { type: "text/plain;charset=ascii" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${String(taxId || "tin").trim()}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = () => reject(new Error("read_error"));
      fr.onload = () => {
        const res = String(fr.result || "");
        const idx = res.indexOf(",");
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      fr.readAsDataURL(file);
    });
  }

  function openDpsConnectDrawer(co) {
    openDrawer(`
      <h2>🔐 ${t("Подключить Електронний кабінет ДПС", "Підключити Електронний кабінет ДПС", "Connect Private DPS E-Cabinet")}</h2>
      <p class="muted"><b>${esc(co.name)}</b> · ${t("Код ІПН / ЄДРПОУ:", "Код ІПН / ЄДРПОУ:", "Tax ID:")} <b>${esc(co.tax_id)}</b></p>
      <div class="ba-safe">
        🛡 <b>${t("Максимальная безопасность:", "Максимальна безпека:", "Zero-private-key security:")}</b>
        ${t("Ваш секретный файл ключа КЭП и пароль НИКОГДА не загружаются на сайт. Вы подписываете только 10-значный код компании на официальном сайте ЦЗО (czo.gov.ua), и Адонай получает доступ строго на ЧТЕНИЕ («Стан розрахунків з бюджетом», отчётность и письма от ДПС) — ничего нельзя отправить или подписать.", "Ваш секретний файл ключа КЕП і пароль НІКОЛИ не завантажуються на сайт. Ви підписуєте лише код компанії на офіційному сайті ЦЗО (czo.gov.ua), і Адонай отримує доступ суворо на ЧИТАННЯ.", "Your private QES key and password are NEVER uploaded. You sign only the company Tax ID on czo.gov.ua/sign, giving strictly read-only GET access.")}
      </div>
      <div class="ba-step">
        <div class="ba-step-h"><span class="ba-step-n">1</span><span>${t("Скачайте файл с кодом компании", "Завантажте файл із кодом компанії", "Download Tax ID file")}</span></div>
        <p>${t("Внутри файла только цифры {id} без пробелов и лишних символов.", "Усередині файлу лише цифри {id} без пробілів.", "Contains only {id} with no spaces or newlines.").replace("{id}", esc(co.tax_id))}</p>
        <div class="ba-acts">
          <button type="button" class="btn btn-sm" data-dl-tin="${esc(co.tax_id)}">⬇ ${t("Скачать", "Завантажити", "Download")} ${esc(co.tax_id)}.txt</button>
          <button type="button" class="btn btn-sm" data-copy-tin="${esc(co.tax_id)}">📋 ${t("Скопировать код", "Скопіювати код", "Copy code")}</button>
        </div>
      </div>
      <div class="ba-step">
        <div class="ba-step-h"><span class="ba-step-n">2</span><span>${t("Подпишите этот файл ключом КЭП на официальном портале ЦЗО", "Підпишіть цей файл ключем КЕП на офіційному порталі ЦЗО", "Sign it on official czo.gov.ua/sign")}</span></div>
        <p>${t("Выберите ключ КЭП именно этого ФОП или руководителя ТОВ (ПриватБанк, ДПС, Дія и др.), режим «Дані та підпис в одному файлі (внутрішній підпис, .p7s)» и сохраните подписанный файл .p7s.", "Оберіть ключ КЕП саме цього ФОП або керівника ТОВ, режим «Дані та підпис в одному файлі (внутрішній підпис, .p7s)» та збережіть файл .p7s.", "Select the company/FOP QES key, choose internal signature (.p7s with data & cert attached), and download the signed .p7s file.")}</p>
        <div class="ba-acts">
          <a class="btn btn-sm" href="https://czo.gov.ua/sign" target="_blank" rel="noopener noreferrer">🏛 ${t("Открыть czo.gov.ua/sign", "Відкрити czo.gov.ua/sign", "Open czo.gov.ua/sign")} ↗</a>
        </div>
      </div>
      <div class="ba-step">
        <div class="ba-step-h"><span class="ba-step-n">3</span><span>${t("Загрузите подписанный файл .p7s сюда", "Завантажте підписаний файл .p7s сюди", "Upload signed .p7s file")}</span></div>
        <form class="ba-form" data-dps-conn-form>
          <label class="ba-field">${t("Файл подписи (.p7s)", "Файл підпису (.p7s)", "Signature file (.p7s)")}
            <input class="input" type="file" name="p7s" accept=".p7s,.sig,.txt">
          </label>
          <details>
            <summary class="muted">${t("Или вставить подпись текстом (Base64)", "Або вставити підпис текстом (Base64)", "Or paste Base64 signature")}</summary>
            <textarea class="input" rows="3" name="b64" placeholder="MII..."></textarea>
          </details>
          <div data-dps-conn-err></div>
          <button type="submit" class="btn btn-primary">✓ ${t("Проверить в ДПС и подключить", "Перевірити в ДПС і підключити", "Verify with DPS & connect")}</button>
        </form>
      </div>`);

    const dlBtn = document.querySelector("#drawerBody [data-dl-tin]");
    if (dlBtn) dlBtn.onclick = () => downloadTinFile(co.tax_id);
    const cpBtn = document.querySelector("#drawerBody [data-copy-tin]");
    if (cpBtn) cpBtn.onclick = async () => { try { await navigator.clipboard.writeText(co.tax_id); toast(t("Код скопирован: ", "Код скопійовано: ", "Copied: ") + co.tax_id); } catch (_) {} };

    const form = document.querySelector("#drawerBody [data-dps-conn-form]");
    const errBox = document.querySelector("#drawerBody [data-dps-conn-err]");
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      errBox.innerHTML = "";
      const fileInp = form.querySelector('[name="p7s"]');
      const b64Inp = form.querySelector('[name="b64"]');
      const btn = form.querySelector("[type=submit]");
      let sigB64 = String(b64Inp.value || "").trim();
      if (!sigB64 && fileInp.files && fileInp.files[0]) {
        try {
          const f = fileInp.files[0];
          const txt = await f.text();
          // If user uploaded a plain base64 text file, use it directly; otherwise read raw binary as base64
          if (/^[A-Za-z0-9+/=\s-]{120,}$/.test(txt) && txt.includes("MII")) sigB64 = txt;
          else sigB64 = await fileToBase64(f);
        } catch (_) {
          errBox.innerHTML = `<div class="ba-err">${t("Не удалось прочитать выбранный файл.", "Не вдалося прочитати файл.", "Could not read file.")}</div>`;
          return;
        }
      }
      if (!sigB64) {
        errBox.innerHTML = `<div class="ba-err">${t("Выберите файл .p7s (или вставьте Base64).", "Оберіть файл .p7s (або вставте Base64).", "Choose a .p7s file first.")}</div>`;
        return;
      }
      btn.disabled = true;
      btn.textContent = t("Проверяем в Електронному кабінеті ДПС…", "Перевіряємо в Електронному кабінеті ДПС…", "Verifying with DPS…");
      try {
        const res = await Api.fn("dps-ecabinet", { mode: "connect", company_id: co.id, sig_b64: sigB64 });
        if (!res || !res.ok) {
          errBox.innerHTML = `<div class="ba-err">${esc((res && res.error) || t("ДПС не приняла подпись. Проверьте ключ и формат .p7s.", "ДПС не прийняла підпис.", "DPS rejected the signature."))}</div>`;
          btn.disabled = false;
          btn.textContent = "✓ " + t("Проверить в ДПС и подключить", "Перевірити в ДПС і підключити", "Verify with DPS & connect");
          return;
        }
        toast(t("Електронний кабінет ДПС подключён! Данные загружены.", "Електронний кабінет ДПС підключено! Дані завантажено.", "DPS E-Cabinet connected!"));
        await load(false);
        openDpsLiveDrawer(co);
      } catch (err) {
        errBox.innerHTML = `<div class="ba-err">${esc((err && err.message) || t("Ошибка связи с сервером ДПС.", "Помилка зв’язку із сервером ДПС.", "Connection error."))}</div>`;
        btn.disabled = false;
        btn.textContent = "✓ " + t("Проверить в ДПС и подключить", "Перевірити в ДПС і підключити", "Verify with DPS & connect");
      }
    };
  }

  async function syncDps(companyId, triggerBtn) {
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const res = await Api.fn("dps-ecabinet", { mode: "sync", company_id: companyId || null });
      if (!res || !res.ok) {
        toast((res && res.error) || t("Не удалось обновить данные из ДПС", "Не вдалося оновити дані з ДПС", "DPS sync failed"), true);
      } else {
        toast(t("Обновлено из ЕК ДПС: {s} из {n}", "Оновлено з ЕК ДПС: {s} з {n}", "Synced from DPS: {s} of {n}").replace("{s}", String(res.synced)).replace("{n}", String(res.total)));
        await load(false);
      }
    } catch (_) {
      toast(t("Не удалось связаться с ЕК ДПС", "Не вдалося зв’язатися з ЕК ДПС", "Could not reach DPS"), true);
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  async function openDpsLiveDrawer(co) {
    openDrawer(`<div class="skel"></div>`);
    const dBody = document.querySelector("#drawerBody");
    let d;
    try {
      d = await Api.rpc("dps_ecabinet_data", { p: { company_id: co.id, year: data ? data.year : new Date().getFullYear() } });
    } catch (_) {
      if (dBody && dBody.isConnected) dBody.innerHTML = `<div class="empty">${t("Не удалось загрузить данные ДПС.", "Не вдалося завантажити дані ДПС.", "Failed to load DPS data.")}</div>`;
      return;
    }
    if (!dBody || !dBody.isConnected) return;
    const conn = d.connection || {};
    const card = d.card || {};
    const budget = d.budget || [];
    const reports = d.reports || [];
    const incoming = d.incoming || [];

    dBody.innerHTML = `
      <h2>🏛 ${esc(co.name)}</h2>
      <p class="muted">${t("Електронний кабінет ДПС (только чтение)", "Електронний кабінет ДПС (тільки читання)", "DPS E-Cabinet (read-only)")} · ${esc(co.tax_id)}${conn.last_sync_at ? ` · ${t("обновлено", "оновлено", "synced")} ${esc(fmtDT(conn.last_sync_at))}` : ""}</p>
      ${conn.last_error ? `<div class="ba-err">${esc(conn.last_error)}</div>` : ""}
      <div class="ba-acts">
        ${data && data.can_edit ? `<button type="button" class="btn btn-sm btn-primary" data-live-sync>↻ ${t("Обновить из ДПС сейчас", "Оновити з ДПС зараз", "Sync from DPS now")}</button>` : ""}
        ${data && data.can_edit ? `<button type="button" class="btn btn-sm" data-live-reconn>🔐 ${t("Обновить подпись .p7s", "Оновити підпис .p7s", "Replace .p7s")}</button>` : ""}
        ${data && data.can_edit && conn.connected ? `<button type="button" class="btn btn-sm" data-live-disconn>${t("Отключить ДПС", "Відключити ДПС", "Disconnect")}</button>` : ""}
      </div>

      <div class="ba-d-sec">
        <h3>${t("Облікові дані платника (ДПС)", "Облікові дані платника (ДПС)", "Taxpayer registration")}</h3>
        <div class="ba-d-kv">
          <div class="ba-d-k"><small>${t("Единый налог", "Єдиний податок", "Single tax")}</small><b>${esc(card.ep_text || "—")}</b></div>
          <div class="ba-d-k"><small>${t("Статус ПДВ", "Статус ПДВ", "VAT status")}</small><b>${esc(card.vat_text || "—")}</b></div>
          <div class="ba-d-k"><small>${t("РРО / ПРРО", "РРО / ПРРО", "RRO / PRRO")}</small><b>${esc(card.rro_text || "—")}</b></div>
          <div class="ba-d-k"><small>${t("Счетов в ДПС", "Рахунків у ДПС", "Bank accounts in DPS")}</small><b>${card.bank_accounts_cnt ? String(card.bank_accounts_cnt) : "—"}</b></div>
        </div>
      </div>

      <div class="ba-d-sec">
        <h3>${t("Стан розрахунків з бюджетом", "Стан розрахунків з бюджетом", "Budget tax accounts")} (${budget.length})</h3>
        ${budget.length ? `<div class="ba-tbl-wrap"><table class="ba-mini-tbl">
          <thead><tr><th>${t("Налог / IBAN", "Податок / IBAN", "Tax / IBAN")}</th><th class="ba-num">${t("Начисл.", "Нарах.", "Assessed")}</th><th class="ba-num">${t("Уплач.", "Сплач.", "Paid")}</th><th class="ba-num">${t("Долг / Перепл.", "Борг / Перепл.", "Debt / Overpay")}</th></tr></thead>
          <tbody>${budget.map((b) => {
            const debt = Number(b.nedoim || 0) + Number(b.penia || 0);
            const over = Number(b.perepl || 0);
            return `<tr>
              <td><b>${esc(b.name_plt || b.plat1)}</b>${b.budget_iban ? `<div class="ba-co-sub">${esc(b.budget_iban)}</div>` : ""}</td>
              <td class="ba-num">${esc(fmtM(b.narah))}</td>
              <td class="ba-num">${esc(fmtM(b.splbd))}</td>
              <td class="ba-num">${debt > 0 ? `<span class="ba-debt-red">${t("Долг", "Борг", "Debt")} ${esc(fmtM(debt))}</span>` : over > 0 ? `<span class="ba-tx-ok">+${esc(fmtM(over))}</span>` : "0,00 ₴"}</td>
            </tr>`;
          }).join("")}</tbody>
        </table></div>` : `<p class="muted">${t("Лицевых счетов за этот год не найдено.", "Особових рахунків за цей рік не знайдено.", "No budget accounts found.")}</p>`}
      </div>

      <div class="ba-d-sec">
        <h3>${t("Подана звітність і квитанції №2", "Подана звітність і квитанції №2", "Submitted reports & receipts")} (${reports.length})</h3>
        ${reports.length ? `<table class="ba-mini-tbl">
          <thead><tr><th>${t("Отчёт / Период", "Звіт / Період", "Report / Period")}</th><th>${t("Статус", "Статус", "Status")}</th></tr></thead>
          <tbody>${reports.slice(0, 12).map((r) => `<tr>
            <td><b>${esc(r.doc_name || r.doc_code)}</b><div class="ba-co-sub">${esc([r.period, r.dget].filter(Boolean).join(" · "))}</div></td>
            <td>${esc(r.flag_name || "—")}</td>
          </tr>`).join("")}</tbody>
        </table>` : `<p class="muted">${t("Отчётов за последние 2 месяца нет.", "Звітів за останні 2 місяці немає.", "No recent reports.")}</p>`}
      </div>

      <div class="ba-d-sec">
        <h3>${t("Вхідні листи та повідомлення від ДПС", "Вхідні листи та повідомлення від ДПС", "Incoming DPS letters")} (${incoming.length})</h3>
        ${incoming.length ? `<table class="ba-mini-tbl">
          <thead><tr><th>${t("Документ", "Документ", "Document")}</th><th>${t("Дата", "Дата", "Date")}</th></tr></thead>
          <tbody>${incoming.slice(0, 10).map((m) => `<tr>
            <td>${Number(m.is_read) === 0 ? `<span class="ba-tx-miss">${t("Новое", "Нове", "Unread")}</span> ` : ""}<b>${esc(m.name || m.cdoc)}</b></td>
            <td class="ba-num">${esc(m.date_in || "—")}</td>
          </tr>`).join("")}</tbody>
        </table>` : `<p class="muted">${t("Входящих писем от ДПС нет.", "Вхідних листів від ДПС немає.", "No incoming letters.")}</p>`}
      </div>`;

    const sBtn = dBody.querySelector("[data-live-sync]");
    if (sBtn) sBtn.onclick = async () => { await syncDps(co.id, sBtn); openDpsLiveDrawer(co); };
    const rBtn = dBody.querySelector("[data-live-reconn]");
    if (rBtn) rBtn.onclick = () => openDpsConnectDrawer(co);
    const dBtn = dBody.querySelector("[data-live-disconn]");
    if (dBtn) dBtn.onclick = async () => {
      dBtn.disabled = true;
      try {
        await Api.fn("dps-ecabinet", { mode: "disconnect", company_id: co.id });
        closeDrawer();
        toast(t("ЕК ДПС отключён для этой организации", "ЕК ДПС відключено", "DPS disconnected"));
        await load(false);
      } catch (_) {
        toast(t("Не удалось отключить ЕК ДПС", "Не вдалося відключити ЕК ДПС", "Failed to disconnect"), true);
        dBtn.disabled = false;
      }
    };
  }

  function openDpsSafetyGuide() {
    const plainMemo = [
      "ПАМЯТКА ДЛЯ РУКОВОДИТЕЛЯ: КАК В АДОНАЕ РАБОТАЕТ ПРОВЕРКА НАЛОГОВОЙ И КАКИЕ ЕСТЬ РИСКИ",
      "",
      "ГЛАВНОЕ ПРАВИЛО:",
      "• Ни одна цифра из Адоная (выручка, касса, остатки, зарплаты, клиенты, наценки) в налоговую НЕ отправляется.",
      "• Приватные ключи КЭП (Key-6.dat / .jks) и пароли от них в Адонай НЕ загружаются никогда.",
      "• Программа работает строго на чтение: сдать отчёт, подписать документ или отправить платёж она физически не может.",
      "",
      "4 СПОСОБА КОНТРОЛЯ (ОТ САМОГО СПОКОЙНОГО К ГЛУБОКОМУ):",
      "",
      "1) Внутренний аудит Адоная — УЖЕ РАБОТАЕТ БЕЗ КЛЮЧЕЙ (0 рисков)",
      "   Проверяет оплаты налогов по выпискам банков (Казначейство МФО 899998), годовые лимиты ФОП, проводки, кассу, акты сверок и ІПН сотрудников. Наружу вообще ничего не отправляется.",
      "",
      "2) 1 ключ OpenDataBot на все компании — ЛУЧШИЙ ВЫБОР ДЛЯ ГРУППЫ ИЗ 20+ ФОП И ТОВ",
      "   Как работает: Адонай по коду ЄДРПОУ/ІПН спрашивает независимый сервис OpenDataBot (им пользуются банки и 1С). Прямых запросов в налоговую от вашего имени НЕТ.",
      "   Что показывает: налоговый долг, группу ЕН, статус ПДВ, ЕГР, суды, исполнительные производства.",
      "   Риски: в логах ДПС связи между вашими ФОПами не видно вообще. Единственный минус — платная подписка OpenDataBot и задержка обновления открытого реестра на несколько дней.",
      "",
      "3) Бесплатный 1 токен открытых реестров ДПС (cabinet.tax.gov.ua → Токени відкритої частини)",
      "   Как работает: пропуск на чтение публичных справочников ДПС (ПДВ, постановка на учёт, РРО/ПРРО, остановленные ПН/РК). Уходят только коды ЄДРПОУ/ІПН.",
      "   Честный риск: токен выпускается в кабинете одного конкретного ФОПа/ТОВ. Технически в журнале ДПС видно, что владелец этого токена запрашивал список 26 кодов. Проверять контрагентов через ДПС законно и стандартно (так делают 1С и банки), но если не хотите, чтобы с одного ФОПа в ДПС уходили запросы по всем остальным ФОПам — выберите OpenDataBot.",
      "   Отключение: токен можно удалить в кабинете ДПС за 1 секунду.",
      "",
      "4) Личный кабинет ДПС по отдельной компании (файл подписи .p7s)",
      "   Как работает: вы сами на официальном сайте Минцифры (czo.gov.ua/sign) подписываете файл с одним числом (кодом ЄДРПОУ/ІПН) и загружаете в Адонай только подпись .p7s. Сам ключ КЭП остаётся у вас.",
      "   Что показывает: точный «Стан розрахунків з бюджетом» до копейки, бюджетные IBAN, квитанции №2 и входящие письма от ДПС.",
      "   Честный риск: сдать отчёт этой подписью невозможно, но она даёт право читать кабинет именно этой компании, пока действует сертификат КЭП. Хранится на защищённом сервере (сотрудникам не видна), отключается в 1 клик. Рекомендуется только для 1–2 главных ТОВ."
    ].join("\n");

    openDrawer(`
      <h2>📖 ${t("Как работает проверка ДПС и чем мы рискуем", "Як працює перевірка ДПС і чим ми ризикуємо", "How DPS checks work & real risks")}</h2>
      <p class="muted">${t("Честная памятка простыми словами — для владельца, директоров и главного бухгалтера.", "Чесна пам’ятка простими словами — для власника, директорів і головного бухгалтера.", "Plain-language guide for owners, directors, and chief accountants.")}</p>

      <div class="ba-safe">
        🛡 <b>${t("Главное, что нужно знать сразу:", "Головне, що потрібно знати одразу:", "Core safety guarantee:")}</b><br>
        • ${t("Из Адоная в налоговую <b>никогда не уходит ни одна ваша цифра</b> (выручка, касса, остатки, зарплаты, клиенты, наценки).", "З Адонаю до податкової <b>ніколи не йде жодна ваша цифра</b> (виторг, каса, залишки, зарплати, клієнти).", "Zero internal business figures ever leave Adonai.")}<br>
        • ${t("Приватные ключи КЭП (<code>Key-6.dat</code>, <code>.jks</code>) и пароли от них сюда <b>не загружаются никогда</b>.", "Приватні ключі КЕП (<code>Key-6.dat</code>, <code>.jks</code>) і паролі від них сюди <b>не завантажуються ніколи</b>.", "Private KEP keys and passwords are never uploaded.")}<br>
        • ${t("Подключить проверку и удалить ключ в 1 клик может только <b>владелец или главный бухгалтер</b>.", "Підключити перевірку й видалити ключ в 1 клік може лише <b>власник або головний бухгалтер</b>.", "Only the owner or chief accountant can connect or disconnect keys.")}
      </div>

      <div class="ba-guide-sec">
        <h3>${t("Сравнение всех 4 способов контроля", "Порівняння всіх 4 способів контролю", "Comparison of all 4 options")}</h3>

        <div class="ba-g-card">
          <div class="ba-g-card-h">
            <b>0. ${t("Внутренний аудит Адоная + курсы НБУ (уже работает сейчас)", "Внутрішній аудит Адонаю + курси НБУ (уже працює)", "Internal audit + official NBU rates (active)")}</b>
            <span class="ba-st on">0 ${t("рисков", "ризиків", "risks")}</span>
          </div>
          <div class="ba-g-row"><b>${t("Что делает:", "Що робить:", "What it checks:")}</b> ${t("Контролирует оплаты налогов по выпискам банков (МФО 899998), годовые лимиты ФОП, проводки, кассу, акты сверок, ІПН сотрудников и официальные курсы НБУ (USD/EUR/PLN).", "Контролює сплати податків за виписками банків (МФО 899998), ліміти ФОП, проводки, касу, акти звірок, ІПН та офіційні курси НБУ.", "Bank tax payments, FOP limits, ledger sequences, cash, reconciliations, payroll TINs & official NBU exchange rates.")}</div>
          <div class="ba-g-row"><b>${t("Что уходит наружу:", "Що йде назовні:", "External requests:")}</b> ${t("Ни одного кода компании — всё считается внутри Адоная, а курсы НБУ берутся анонимно с bank.gov.ua.", "Жодного коду компанії — усе всередині Адонаю, а курси НБУ беруться анонімно з bank.gov.ua.", "Zero company data leaves Adonai; NBU rates are public.")}</div>
        </div>

        <div class="ba-g-card best">
          <div class="ba-g-card-h">
            <b>1. ${t("OpenDataBot или YouControl (1 ключ на все компании + контрагенты)", "OpenDataBot або YouControl (1 ключ на всі компанії та контрагентів)", "OpenDataBot or YouControl (1 key for all)")}</b>
            <span class="ba-st on">⭐ ${t("Лучший выбор для группы ФОП", "Найкращий вибір для групи ФОП", "Best for FOP groups")}</span>
          </div>
          <div class="ba-g-row"><b>${t("Как работает:", "Як працює:", "How it works:")}</b> ${t("Адонай отправляет только код ЄДРПОУ/ІПН в независимый украинский сервис (OpenDataBot или YouControl / YouScore — ими пользуются банки и 1С). <b>Прямых обращений в налоговую от вашего имени нет вообще.</b>", "Адонай надсилає лише код ЄДРПОУ/ІПН до незалежного сервісу OpenDataBot або YouControl. <b>Прямих запитів до податкової від вашого імені немає взагалі.</b>", "Queries independent OpenDataBot or YouControl registry — zero direct requests to DPS.")}</div>
          <div class="ba-g-row"><b>${t("Что проверяет:", "Що перевіряє:", "Checks:")}</b> ${t("Все ваши ФОП и ТОВ, а также <b>всех поставщиков и покупателей</b> (налоговый долг, группа ЕН, статус и анулювання ПДВ, ЕГР, 400+ риск-факторов YouControl, суды и исполнительные производства).", "Усі ваші ФОП і ТОВ, а також <b>усіх постачальників і покупців</b> (податковий борг, група ЄП, ПДВ, ЄДР, суди, виконавчі, 400+ факторів ризику YouControl).", "Both your own entities and all suppliers/buyers (tax debt, EP, VAT, EDR, courts, enforcement & 400+ risk factors).")}</div>
          <div class="ba-g-row"><b>${t("Честные риски и минусы:", "Чесні ризики й мінуси:", "Honest trade-offs:")}</b> ${t("В логах ДПС связи между вашими ФОПами не видно. Минусы: платная подписка (у YouScore есть бесплатный тестовый ключ) и задержка обновления открытого реестра на несколько дней. Подписать или испортить что-то этим ключом невозможно.", "У логах ДПС зв’язку між вашими ФОПами не видно. Мінуси: платна підписка (у YouScore є тестовий ключ) і затримка оновлення на кілька днів.", "Zero DPS cross-linking logs. Paid subscription (YouScore offers a free test key); open registries update every few days.")}</div>
        </div>

        <div class="ba-g-card">
          <div class="ba-g-card-h">
            <b>2. ${t("Бесплатный 1 токен ДПС (открытые реестры)", "Безкоштовний 1 токен ДПС (відкриті реєстри)", "Free 1 DPS Open Token")}</b>
            <span class="ba-st ready">${t("Бесплатно · есть нюанс", "Безкоштовно · є нюанс", "Free · note below")}</span>
          </div>
          <div class="ba-g-row"><b>${t("Как работает:", "Як працює:", "How it works:")}</b> ${t("Вы создаёте в настройках одного кабинета ДПС бесплатный «Токен відкритої частини». Адонай отправляет в публичные справочники ДПС только коды ЄДРПОУ/ІПН и читает статус ПДВ, постановку на учёт, РРО/ПРРО и остановленные ПН/РК.", "Ви створюєте в налаштуваннях одного кабінету ДПС безкоштовний «Токен відкритої частини». Адонай читає публічні реєстри ДПС за ЄДРПОУ/ІПН.", "Uses 1 free token from DPS settings to read public VAT/registration/RRO registries.")}</div>
          <div class="ba-g-row"><b>${t("Честный риск (о чём спросят директора):", "Чесний ризик (про що спитають директори):", "Honest nuance for directors:")}</b> ${t("Токен привязан к одному конкретному ФОПу/ТОВ. Технически в журнале сервера ДПС видно, что владелец этого токена запрашивал данные по 26 кодам. Само по себе проверять контрагентов через ДПС законно и обычно (так каждый день делают 1С, Medoc и банки). <b>Но если вы не хотите, чтобы с одного вашего ФОПа в ДПС уходили запросы по остальным 25 ФОПам — лучше используйте OpenDataBot.</b>", "Токен прив’язаний до одного конкретного ФОП/ТОВ. Технічно у логах ДПС видно, що цей токен перевіряв 26 кодів. Перевіряти контрагентів законно, але <b>якщо не хочете запитів по всіх ФОПах із одного токена ДПС — оберіть OpenDataBot.</b>", "The token belongs to 1 entity, so DPS logs see that entity querying 26 TINs (like checking counterparties). For full isolation of a FOP group, prefer OpenDataBot.")}</div>
          <div class="ba-g-row"><b>${t("Безопасность:", "Безпека:", "Safety:")}</b> ${t("Сдать отчёт или увидеть закрытые данные этим токеном невозможно. Удаляется в кабинете ДПС за 1 секунду.", "Подати звіт чи побачити закриті дані неможливо. Видаляється в кабінеті ДПС за 1 секунду.", "Read-only public registries only; revocable in 1 second.")}</div>
        </div>

        <div class="ba-g-card">
          <div class="ba-g-card-h">
            <b>3. ${t("Личный кабинет ДПС по отдельной компании (файл .p7s)", "Особистий кабінет ДПС по окремій компанії (файл .p7s)", "Private DPS E-Cabinet (.p7s)")}</b>
            <span class="ba-st ready">${t("Для 1–2 главных ТОВ", "Для 1–2 головних ТОВ", "For 1–2 main LLCs")}</span>
          </div>
          <div class="ba-g-row"><b>${t("Как работает:", "Як працює:", "How it works:")}</b> ${t("Вы сами на сайте Минцифры (<code>czo.gov.ua/sign</code>) подписываете файл с одним числом — ЄДРПОУ компании, и загружаете только подпись <code>.p7s</code>. Сам ключ КЭП и пароль остаются у вас. Другие компании этот файл не запрашивает.", "Ви самі на <code>czo.gov.ua/sign</code> підписуєте файл із кодом компанії та завантажуєте лише підпис <code>.p7s</code>. Сам КЕП і пароль залишаються у вас.", "Signed TIN .p7s created on czo.gov.ua/sign — read-only for that single entity.")}</div>
          <div class="ba-g-row"><b>${t("Что даёт:", "Що дає:", "What it shows:")}</b> ${t("«Стан розрахунків з бюджетом» до копейки, точные бюджетные IBAN, сданные отчёты с квитанциями №2 и входящие письма от ДПС.", "«Стан розрахунків з бюджетом» до копійки, бюджетні IBAN, квитанції №2 та вхідні листи від ДПС.", "Exact budget balances, IBANs, filing receipts #2, incoming DPS letters.")}</div>
          <div class="ba-g-row"><b>${t("Честный риск:", "Чесний ризик:", "Honest risk:")}</b> ${t("Отправить отчёт или платёж файлом <code>.p7s</code> невозможно. Но он даёт право <b>читать</b> налоговый кабинет именно этой компании, пока действует сертификат КЭП. Хранится строго на закрытом сервере (сотрудникам и браузеру недоступен), удаляется кнопкой «Отключить».", "Подати звіт файлом <code>.p7s</code> неможливо, але він дає право <b>читати</b> кабінет цієї компанії, поки діє сертифікат КЕП. Видаляється в 1 клік.", "Cannot file or pay, but grants read access to that company's E-Cabinet until cert expiry. Stored server-side only; removable in 1 click.")}</div>
        </div>
      </div>

      <div class="ba-guide-sec">
        <h3>${t("Частые вопросы директоров (готовые ответы)", "Часті питання директорів (готові відповіді)", "Director FAQ")}</h3>

        <details class="ba-faq" open>
          <summary>${t("1. Утечёт ли наша внутренняя база, чёрная касса или обороты в налоговую?", "1. Чи можуть наші внутрішні дані, каса або обороти потрапити до податкової?", "1. Can any internal Adonai data leak to the tax office?")}</summary>
          <p>${t("Нет, это технически исключено. При проверке наружу уходит только 8- или 10-значный код ЄДРПОУ/ІПН. Никаких выписок, продаж, остатков, зарплат или списков клиентов в запросе нет.", "Ні, це технічно неможливо. Назовні йде лише код ЄДРПОУ/ІПН. Жодних виписок, продажів, залишків чи зарплат у запиті немає.", "No. Only the public 8/10-digit tax ID is sent in registry queries.")}</p>
        </details>

        <details class="ba-faq">
          <summary>${t("2. Не свяжет ли налоговая все наши 26 ФОПов и ТОВ между собой?", "2. Чи не пов’яже податкова всі наші 26 ФОПів і ТОВ між собою?", "2. Could DPS link all 26 FOPs/LLCs together?")}</summary>
          <p>${t("Если подключить <b>OpenDataBot</b> — прямых обращений в налоговую нет вообще, поэтому связать компании через ДПС невозможно. Если использовать бесплатный <b>1 токен ДПС</b>, то в логах ДПС будет видно, что один токен проверял 26 кодов (как проверку контрагентов). Поэтому для максимального спокойствия по группе ФОП мы рекомендуем OpenDataBot.", "Якщо підключити <b>OpenDataBot</b> — прямих запитів до ДПС немає взагалі. З безкоштовним <b>1 токеном ДПС</b> у логах ДПС видно перевірку 26 кодів з одного токена. Для максимального спокою по групі ФОП краще OpenDataBot.", "With OpenDataBot, zero requests go to DPS. With 1 DPS token, DPS logs see 1 token querying 26 TINs. For group isolation, choose OpenDataBot.")}</p>
        </details>

        <details class="ba-faq">
          <summary>${t("3. Может ли Адонай случайно сдать отчёт, подписать накладную или списать деньги?", "3. Чи може Адонай випадково подати звіт або списати гроші?", "3. Can Adonai accidentally file a return or move money?")}</summary>
          <p>${t("Нет. Ни один из этих способов не имеет права подписи и не хранит ваш КЭП. Для сдачи отчёта или платежа всегда нужен ваш живой ключ КЭП и пароль.", "Ні. Жоден із цих способів не має права підпису і не зберігає ваш КЕП.", "No. None of these methods can sign, submit filings, or initiate payments.")}</p>
        </details>

        <details class="ba-faq">
          <summary>${t("4. Кто из сотрудников видит эти ключи и как всё отключить?", "4. Хто зі співробітників бачить ці ключі та як усе відключити?", "4. Who can see the keys and how do we revoke access?")}</summary>
          <p>${t("Ни один сотрудник (и даже владелец в браузере) не видит сохранённый ключ — он лежит в закрытом серверном хранилище. Управлять подключением может только владелец и главный бухгалтер. Отключить любой ключ можно одной кнопкой за 2 секунды, а токен ДПС дополнительно удаляется в самом кабинете ДПС.", "Жоден співробітник не бачить збережений ключ — він зберігається у закритому серверному сховищі. Відключити можна в 1 клік за 2 секунди.", "Keys are stored strictly server-side and never sent back to browsers. Owner/chief accountant can revoke in 1 click.")}</p>
        </details>

        <details class="ba-faq">
          <summary>${t("5. А можно вообще ничего не подключать?", "5. А можна взагалі нічого не підключати?", "5. Can we skip external connections entirely?")}</summary>
          <p>${t("Да! Внутренний аудит Адоная (оплаты налогов по выпискам МФО 899998, годовые лимиты ФОП, проводки, касса, акты сверок, ІПН сотрудников) уже работает сам по себе без единого внешнего ключа. А статус сверки с налоговой бухгалтер при желании может отмечать кнопкой «Вручную».", "Так! Внутрішній аудит Адонаю вже працює без жодного зовнішнього ключа. А звірку з податковою бухгалтер може відмічати кнопкою «Вручну».", "Yes! Internal audit works completely offline from DPS, and manual check notes are always available.")}</p>
        </details>
      </div>

      <div class="ba-acts">
        <button type="button" class="btn btn-primary" data-guide-copy>📋 ${t("Скопировать памятку для директора", "Скопіювати пам’ятку для директора", "Copy memo for directors")}</button>
        <button type="button" class="btn" data-guide-close>${t("Понятно, закрыть", "Зрозуміло, закрити", "Got it, close")}</button>
      </div>
    `);

    const dBody = document.querySelector("#drawerBody");
    const cpBtn = dBody.querySelector("[data-guide-copy]");
    if (cpBtn) {
      cpBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(plainMemo);
          toast(t("Памятка скопирована — можно вставить в чат директору", "Пам’ятку скопійовано — можна надіслати директору", "Memo copied to clipboard"));
        } catch (_) {
          toast(t("Не удалось скопировать автоматически", "Не вдалося скопіювати автоматично", "Copy failed"), true);
        }
      };
    }
    const clBtn = dBody.querySelector("[data-guide-close]");
    if (clBtn) clBtn.onclick = () => closeDrawer();
  }

  function openGlobalKeyDrawer(provider) {
    const isDps = provider === "dps_open";
    const isYs = provider === "youscore";
    const gKeys = (data && data.dps_global_keys) || [];
    const cur = gKeys.find((g) => g.provider === provider) || null;
    const totalCos = (data && data.companies || []).filter((c) => c.active).length;

    const title = isDps
      ? t("Бесплатный 1 токен ДПС на все компании", "Безкоштовний 1 токен ДПС на всі компанії", "Free 1 DPS Open Registry Token")
      : isYs
        ? t("Единый ключ YouControl (YouScore)", "Єдиний ключ YouControl (YouScore)", "YouControl (YouScore) API Key")
        : t("Единый ключ OpenDataBot на все компании", "Єдиний ключ OpenDataBot на всі компанії", "OpenDataBot API Key");

    openDrawer(`
      <h2>🔑 ${title}</h2>
      <p class="muted">${t("Один раз вставили ключ — Адонай сам проверяет сразу все {n} активных ФОП и ТОВ, а также всех поставщиков и покупателей на вкладке «Контрагенты».", "Один раз вставили ключ — Адонай сам перевіряє одразу всі {n} активних ФОП і ТОВ та всіх контрагентів.", "Paste one key once — Adonai checks all {n} companies plus all counterparties.").replace("{n}", String(totalCos))}</p>

      <div class="ba-safe">
        🔒 <b>${t("100% безопасно (строго на чтение):", "100% безпечно (тільки читання):", "100% safe (read-only):")}</b>
        ${isDps
          ? t("Ни одна цифра из Адоная в налоговую НЕ отправляется и ключи КЭП сюда загружать НЕ нужно. Мы только читаем официальные реестры по кодам ЄДРПОУ/ІПН.", "Жодна цифра з Адонаю до податкової НЕ надсилається і ключі КЕП сюди завантажувати НЕ потрібно.", "Zero internal data leaves Adonai and no KEP private keys are uploaded.")
          : t("Прямых обращений в налоговую (ДПС) от вашего имени НЕТ вообще — проверка идёт через независимый украинский сервис. Внутренние цифры Адоная и ключи КЭП никуда не передаются.", "Прямих звернень до податкової (ДПС) від вашого імені НЕМАЄ взагалі — перевірка йде через незалежний сервіс. Внутрішні дані Адонаю нікуди не передаються.", "Zero direct requests to DPS — queries go through an independent registry service. No internal data or KEP keys ever leave Adonai.")}
      </div>

      ${isDps ? `<div class="ba-warn-box">
        ⚠ <b>${t("Честный нюанс для группы ФОП:", "Чесний нюанс для групи ФОП:", "Honest note for FOP groups:")}</b>
        ${t("Этот токен привязан к одному вашему ФОПу/ТОВ, поэтому в журнале ДПС видно, что он запрашивает 26 кодов (как проверку контрагентов). Если вы хотите, чтобы прямых запросов в ДПС вообще не было — выберите <b>OpenDataBot</b> или <b>YouControl</b>.", "Цей токен прив’язаний до одного вашого ФОП/ТОВ, тому в логах ДПС видно перевірку 26 кодів. Для повної ізоляції оберіть <b>OpenDataBot</b> або <b>YouControl</b>.", "This token belongs to 1 entity, so DPS logs see it querying 26 TINs. For zero direct DPS calls, use OpenDataBot or YouControl.")}
      </div>` : ""}

      <div class="ba-acts">
        <button type="button" class="btn btn-sm" data-gk-guide>📖 ${t("Подробнее: как это работает и какие риски", "Детальніше: як це працює і які ризики", "Read full safety & risk guide")}</button>
      </div>

      ${isDps ? `
        <div class="ba-step">
          <div class="ba-step-h"><span class="ba-step-n">1</span> ${t("Зайдите в любой один ваш кабинет ДПС", "Зайдіть у будь-який один ваш кабінет ДПС", "Open any 1 of your DPS E-Cabinets")}</div>
          <p>${t("Откройте настройки Електронного кабінету (подойдёт вход под любым одним вашим ФОПом или ТОВ — токен будет проверять ВСЕ компании):", "Відкрийте налаштування Електронного кабінету (підійде вхід під будь-яким одним ФОП або ТОВ):", "Open E-Cabinet settings under any single company:")}</p>
          <div class="ba-acts">
            <a class="btn btn-sm" href="https://cabinet.tax.gov.ua/user/settings" target="_blank" rel="noopener">🌐 ${t("Открыть Налаштування ДПС", "Відкрити Налаштування ДПС", "Open DPS Settings")} ↗</a>
          </div>
        </div>
        <div class="ba-step">
          <div class="ba-step-h"><span class="ba-step-n">2</span> ${t("Скопируйте «Токен відкритої частини»", "Скопіюйте «Токен відкритої частини»", "Copy Open Registry Token")}</div>
          <p>${t("В разделе Налаштування перейдите на вкладку «Токени відкритої частини», нажмите «Створити токен» (бесплатно, лимит 1000 проверок в день) и скопируйте его.", "У Налаштуваннях відкрийте вкладку «Токени відкритої частини», натисніть «Створити токен» і скопіюйте його.", "Go to «Токени відкритої частини», generate a free token (1,000 req/day), and copy it.")}</p>
        </div>
      ` : isYs ? `
        <div class="ba-step">
          <div class="ba-step-h"><span class="ba-step-n">1</span> ${t("Получите 1 API-ключ в YouControl (YouScore)", "Отримайте 1 API-ключ у YouControl (YouScore)", "Get 1 YouScore API key")}</div>
          <p>${t("YouScore — официальный сервис YouControl (можно запросить бесплатный тестовый ключ на их сайте). Проверяет сразу все компании и контрагентов по 400+ риск-факторам ExpressAnalysis, ЕГР, ПДВ, анулюванню ПДВ, группе ЕН и исполнительным производствам — без прямых обращений в ДПС.", "YouScore — офіційний API YouControl (є безкоштовний тестовий ключ). Перевіряє 400+ факторів ризику ExpressAnalysis, ЄДР, ПДВ, ЄП та виконавчі провадження без звернень до ДПС.", "Checks 400+ ExpressAnalysis risk factors, EDR, VAT, EP & enforcement — zero direct DPS calls.")}</p>
          <div class="ba-acts">
            <a class="btn btn-sm" href="https://youscore.com.ua/" target="_blank" rel="noopener">🌐 ${t("Открыть YouScore (YouControl)", "Відкрити YouScore (YouControl)", "Open YouScore")} ↗</a>
          </div>
        </div>
      ` : `
        <div class="ba-step">
          <div class="ba-step-h"><span class="ba-step-n">1</span> ${t("Получите 1 API-ключ в OpenDataBot", "Отримайте 1 API-ключ в OpenDataBot", "Get 1 OpenDataBot API key")}</div>
          <p>${t("Вставьте ваш API-ключ от OpenDataBot — он проверит сразу все ФОП и ТОВ (а также поставщиков и покупателей) по налоговому долгу, группе единого налога, ПДВ, статусу в ЕГР, судам и исполнительным производствам — без прямых обращений в ДПС.", "Вставте ваш API-ключ OpenDataBot — він перевірить одразу всі ФОП, ТОВ та контрагентів щодо податкового боргу, групи ЄП, ПДВ, ЄДР і судів.", "Checks tax debt, EP group, VAT, EDR status, courts & enforcement across all companies & partners.")}</p>
          <div class="ba-acts">
            <a class="btn btn-sm" href="https://opendatabot.ua/open/api" target="_blank" rel="noopener">🌐 ${t("Открыть OpenDataBot API", "Відкрити OpenDataBot API", "Open OpenDataBot API")} ↗</a>
          </div>
        </div>
      `}

      <div class="ba-step">
        <div class="ba-step-h"><span class="ba-step-n">${isDps ? "3" : "2"}</span> ${t("Вставьте ключ ниже и нажмите «Проверить»", "Вставте ключ нижче та натисніть «Перевірити»", "Paste key below & verify")}</div>
        <label class="ba-field">
          <span>${isDps ? t("Токен відкритої частини ДПС", "Токен відкритої частини ДПС", "DPS Open Registry Token") : isYs ? t("API-ключ YouScore (YouControl)", "API-ключ YouScore (YouControl)", "YouScore API key") : t("API-ключ OpenDataBot", "API-ключ OpenDataBot", "OpenDataBot API key")}</span>
          <input class="input" type="text" autocomplete="off" spellcheck="false" data-gk-input placeholder="${isDps ? t("Вставьте токен из cabinet.tax.gov.ua...", "Вставте токен з cabinet.tax.gov.ua...", "Paste DPS token...") : isYs ? t("Вставьте apiKey из YouScore...", "Вставте apiKey з YouScore...", "Paste YouScore apiKey...") : t("Вставьте apiKey из OpenDataBot...", "Вставте apiKey з OpenDataBot...", "Paste OpenDataBot apiKey...")}">
        </label>
        <div data-gk-err></div>
        <div class="ba-acts">
          <button type="button" class="btn btn-primary" data-gk-submit>✓ ${t("Проверить ключ и все компании", "Перевірити ключ і всі компанії", "Verify key & scan all")}</button>
          ${cur ? `<button type="button" class="btn" data-gk-del>${t("Отключить ключ", "Відключити ключ", "Disconnect key")}</button>` : ""}
        </div>
      </div>
    `);

    const dBody = document.querySelector("#drawerBody");
    const inp = dBody.querySelector("[data-gk-input]");
    const errBox = dBody.querySelector("[data-gk-err]");
    const btn = dBody.querySelector("[data-gk-submit]");
    const delBtn = dBody.querySelector("[data-gk-del]");
    const gBtn = dBody.querySelector("[data-gk-guide]");
    if (gBtn) gBtn.onclick = () => openDpsSafetyGuide();

    btn.onclick = async () => {
      errBox.innerHTML = "";
      const key = String(inp.value || "").trim();
      if (key.length < 8) {
        errBox.innerHTML = `<div class="ba-err">${t("Вставьте ключ целиком.", "Вставте ключ повністю.", "Please paste the full key.")}</div>`;
        return;
      }
      btn.disabled = true;
      btn.textContent = "⏳ " + t("Проверяем ключ и все компании...", "Перевіряємо ключ і всі компанії...", "Verifying & scanning all companies...");
      try {
        const res = await Api.fn("dps-ecabinet", { mode: "global_connect", provider, api_key: key });
        if (!res || !res.ok) {
          errBox.innerHTML = `<div class="ba-err">${esc((res && res.error) || t("Ключ не подошёл.", "Ключ не підійшов.", "Key rejected."))}</div>`;
          btn.disabled = false;
          btn.textContent = "✓ " + t("Проверить ключ и все компании", "Перевірити ключ і всі компанії", "Verify key & scan all");
          return;
        }
        closeDrawer();
        toast(t("Готово! Проверено компаний: {n}", "Готово! Перевірено компаній: {n}", "Done! Checked {n} companies").replace("{n}", String(res.synced || 0)));
        await load(false);
      } catch (err) {
        errBox.innerHTML = `<div class="ba-err">${esc((err && err.message) || t("Ошибка связи с сервером.", "Помилка зв’язку із сервером.", "Connection error."))}</div>`;
        btn.disabled = false;
        btn.textContent = "✓ " + t("Проверить ключ и все компании", "Перевірити ключ і всі компанії", "Verify key & scan all");
      }
    };

    if (delBtn) {
      delBtn.onclick = async () => {
        delBtn.disabled = true;
        try {
          await Api.fn("dps-ecabinet", { mode: "global_disconnect", provider });
          closeDrawer();
          toast(t("Ключ отключён", "Ключ відключено", "Key disconnected"));
          await load(false);
        } catch (_) {
          toast(t("Не удалось отключить ключ", "Не вдалося відключити ключ", "Failed to disconnect"), true);
          delBtn.disabled = false;
        }
      };
    }
  }

  async function syncGlobalKey(provider, triggerBtn) {
    if (triggerBtn) triggerBtn.disabled = true;
    const prevTxt = triggerBtn ? triggerBtn.textContent : "";
    if (triggerBtn) triggerBtn.textContent = "⏳ " + t("Проверяем все компании...", "Перевіряємо всі компанії...", "Checking all...");
    try {
      const res = await Api.fn("dps-ecabinet", { mode: "global_sync", provider });
      if (!res || !res.ok) {
        toast((res && res.error) || t("Не удалось проверить компании", "Не вдалося перевірити компанії", "Check failed"), true);
      } else {
        toast(t("Проверено компаний: {n}", "Перевірено компаній: {n}", "Checked {n} companies").replace("{n}", String(res.synced || 0)));
        await load(false);
      }
    } catch (_) {
      toast(t("Ошибка связи при проверке", "Помилка зв’язку при перевірці", "Connection error"), true);
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = prevTxt;
      }
    }
  }

  async function syncNbu(triggerBtn) {
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const res = await Api.fn("dps-ecabinet", { mode: "nbu_rates" });
      if (res && res.ok && Array.isArray(res.rates)) {
        nbuRates = res.rates;
        if (partnerData) partnerData.nbu = res.rates;
        toast(t("Официальные курсы НБУ обновлены", "Офіційні курси НБУ оновлено", "Official NBU rates updated"));
        draw();
      } else {
        toast((res && res.error) || t("Не удалось загрузить курсы НБУ", "Не вдалося завантажити курси НБУ", "Failed to load NBU rates"), true);
      }
    } catch (_) {
      toast(t("Ошибка связи с сервером НБУ", "Помилка зв’язку з НБУ", "NBU connection error"), true);
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  async function loadPartners(redraw = true) {
    try {
      partnerData = await Api.rpc("buh_audit_partners", { p: { q: partnerQ, filter: partnerFlt } });
      if (partnerData && Array.isArray(partnerData.nbu) && partnerData.nbu.length) {
        nbuRates = partnerData.nbu;
      }
      if (redraw) draw();
    } catch (_) {
      /* ignore */
    }
  }

  async function checkPartner(code, name, triggerBtn) {
    const clean = String(code || "").replace(/\D+/g, "");
    if (clean.length !== 8 && clean.length !== 10) {
      toast(t("Введите 8-значный ЄДРПОУ (ТОВ) или 10-значный ІПН (ФОП)", "Введіть 8-значний ЄДРПОУ або 10-значний ІПН", "Enter 8-digit EDRPOU or 10-digit INN"), true);
      return;
    }
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const res = await Api.fn("dps-ecabinet", { mode: "partner_check", code: clean, name: name || "" });
      if (!res || !res.ok) {
        toast((res && res.error) || t("Не удалось проверить контрагента", "Не вдалося перевірити контрагента", "Counterparty check failed"), true);
      } else {
        const p = res.partner || {};
        toast(t("Проверено: {n} ({s})", "Перевірено: {n} ({s})", "Checked: {n} ({s})").replace("{n}", p.name || clean).replace("{s}", p.risk_level === "crit" ? "⚠ КРИТИЧНО" : p.risk_level === "warn" ? "проверить" : "в норме"));
        await loadPartners(true);
      }
    } catch (_) {
      toast(t("Ошибка при проверке контрагента", "Помилка при перевірці контрагента", "Check error"), true);
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  function renderNbuBar() {
    const rates = (nbuRates && nbuRates.length ? nbuRates : (partnerData && partnerData.nbu) || []);
    const dt = rates[0] && rates[0].rate_date ? rates[0].rate_date : "";
    return `<div class="ba-nbu-bar">
      <div class="ba-nbu-items">
        <span>🏦 <b>${t("Официальные курсы НБУ", "Офіційні курси НБУ", "Official NBU rates")}</b>${dt ? ` <span class="muted">(${esc(dt)})</span>` : ""}</span>
        ${rates.length
          ? rates.map((r) => `<span class="ba-nbu-chip">${esc(r.cc)} <b>${Number(r.rate || 0).toFixed(2)} ₴</b></span>`).join("")
          : `<span class="muted">${t("Бесплатный официальный справочник НБУ (без ключей) — нажмите «Обновить»", "Безкоштовний довідник НБУ — натисніть «Оновити»", "Free NBU rates — click Refresh")}</span>`}
      </div>
      <button type="button" class="btn btn-sm" data-nbu-sync>↻ ${t("Обновить курсы НБУ", "Оновити курси НБУ", "Refresh NBU")}</button>
    </div>`;
  }

  function renderPartnersTab() {
    const pd = partnerData || { stats: { total: 0, checked: 0, risky: 0, crit: 0 }, partners: [] };
    const st = pd.stats || { total: 0, checked: 0, risky: 0, crit: 0 };
    const rows = pd.partners || [];
    const gKeys = (data && data.dps_global_keys) || [];
    const hasKey = gKeys.length > 0;

    const riskBadge = (r) => {
      if (!r.checked_at) return `<span class="muted">${t("не проверялся", "не перевірявся", "not checked")}</span>`;
      if (r.risk_level === "crit") return `<span class="ba-pill crit">🔴 ${t("Риск", "Ризик", "Risk")}</span>`;
      if (r.risk_level === "warn") return `<span class="ba-pill warn">🟡 ${t("Проверить", "Перевірити", "Review")}</span>`;
      return `<span class="ba-st on">🟢 ${t("В норме", "У нормі", "OK")}</span>`;
    };

    return `${renderNbuBar()}
      <div class="ba-pt-top">
        <div class="ba-pt-form">
          <input type="text" class="input" data-pt-q value="${esc(partnerQ)}" placeholder="${t("Поиск поставщика/клиента по названию или ЄДРПОУ/ІПН...", "Пошук постачальника/клієнта за назвою чи ЄДРПОУ/ІПН...", "Search supplier/buyer by name or EDRPOU/INN...")}">
          <button type="button" class="btn btn-sm" data-pt-search>🔎 ${t("Найти", "Знайти", "Search")}</button>
        </div>
        <div class="ba-pt-form">
          <input type="text" class="input" data-pt-any placeholder="${t("Проверить любой новый ЄДРПОУ / ІПН...", "Перевірити будь-який ЄДРПОУ / ІПН...", "Check any new EDRPOU / INN...")}">
          <button type="button" class="btn btn-sm btn-primary" data-pt-check-any>🔍 ${t("Проверить код", "Перевірити код", "Check code")}</button>
        </div>
      </div>

      ${!hasKey ? `<div class="ba-warn-box">
        💡 <b>${t("Автопроверка внутри Адоная ждёт 1 ключ:", "Автоперевірка всередині Адонаю чекає 1 ключ:", "In-app screening uses your 1 key:")}</b>
        ${t("Подключите OpenDataBot или YouControl на вкладке «Налоговая и сервисы» — и кнопка «🔍 Проверить» заработает для всех ваших поставщиков и клиентов прямо здесь. А ссылки <b>ODB ↗</b> и <b>YC ↗</b> справа уже работают бесплатно прямо сейчас!", "Підключіть OpenDataBot або YouControl на вкладці «Податкова і сервіси» — і кнопка «🔍 Перевірити» запрацює прямо тут. Посилання <b>ODB ↗</b> і <b>YC ↗</b> вже працюють безкоштовно!", "Connect OpenDataBot or YouControl on the Tax & Services tab for 1-click checks. ODB ↗ and YC ↗ links already work for free right now!")}
      </div>` : ""}

      <div class="ba-flt">
        <button type="button" class="ba-chip${partnerFlt === "all" ? " on" : ""}" data-pt-flt="all">${t("Все с кодом", "Усі з кодом", "All")} (${st.total})</button>
        <button type="button" class="ba-chip${partnerFlt === "risky" ? " on" : ""}" data-pt-flt="risky">⚠ ${t("С рисками", "З ризиками", "Risky")} (${st.risky})</button>
        <button type="button" class="ba-chip${partnerFlt === "checked" ? " on" : ""}" data-pt-flt="checked">✓ ${t("Проверенные", "Перевірені", "Checked")} (${st.checked})</button>
        <button type="button" class="ba-chip${partnerFlt === "unchecked" ? " on" : ""}" data-pt-flt="unchecked">${t("Ещё не проверялись", "Ще не перевірялись", "Unchecked")}</button>
      </div>

      <div class="ba-tbl-wrap"><table class="ba-tbl">
        <thead><tr>
          <th>${t("Контрагент / ЄДРПОУ", "Контрагент / ЄДРПОУ", "Counterparty / Code")}</th>
          <th>${t("Статус риска", "Статус ризику", "Risk status")}</th>
          <th>${t("ЕГР / ПДВ / Долг / Суды", "ЄДР / ПДВ / Борг / Суди", "EDR / VAT / Debt / Courts")}</th>
          <th>${t("Последняя оп.", "Остання оп.", "Last op")}</th>
          <th></th>
        </tr></thead>
        <tbody>${rows.length ? rows.map((r) => `<tr>
          <td><b>${esc(r.name)}</b><div class="ba-co-sub">${esc(r.code)}${r.code.length === 8 ? " · ТОВ/юр." : " · ФОП"}</div></td>
          <td>${riskBadge(r)}${r.checked_at ? `<div class="ba-co-sub">${esc(fmtDT(r.checked_at))}</div>` : ""}</td>
          <td>${r.checked_at
            ? `<div>${esc([r.reg_status, r.vat_status, r.ep_status, Number(r.tax_debt_uah || 0) > 0 ? ("Долг " + fmtM(r.tax_debt_uah)) : "", r.risk_score].filter(Boolean).join(" · ") || "—")}</div>${r.note ? `<div class="ba-co-sub">${esc(r.note)}</div>` : ""}`
            : `<span class="muted">${t("Нажмите «Проверить» или откройте в ODB / YC", "Натисніть «Перевірити» або відкрийте ODB / YC", "Click Check or open ODB / YC")}</span>`}</td>
          <td class="ba-num">${esc(fmtD(r.last_op))}</td>
          <td><div class="ba-row-acts">
            ${data && data.can_edit ? `<button type="button" class="btn btn-sm${hasKey ? " btn-primary" : ""}" data-pt-check="${esc(r.code)}" data-pt-name="${esc(r.name)}">🔍 ${t("Проверить", "Перевірити", "Check")}</button>` : ""}
            ${(r.risk_level === "crit" || r.risk_level === "warn") ? `<button type="button" class="btn btn-sm" data-pt-task="${esc(r.code)}" data-pt-name="${esc(r.name)}" data-pt-note="${esc(r.note || r.reg_status || "")}">${t("Дать задачу", "Дати задачу", "Assign")}</button>` : ""}
            <span class="ba-pt-ext">
              <a href="https://opendatabot.ua/c/${esc(r.code)}" target="_blank" rel="noopener" title="Открыть в OpenDataBot">ODB ↗</a>
              <a href="https://youcontrol.com.ua/catalog/company_details/${esc(r.code)}/" target="_blank" rel="noopener" title="Открыть в YouControl">YC ↗</a>
            </span>
          </div></td>
        </tr>`).join("") : `<tr><td colspan="5" class="muted">${t("По фильтру контрагентов не найдено.", "За фільтром контрагентів не знайдено.", "No counterparties found.")}</td></tr>`}</tbody>
      </table></div>`;
  }

  function renderDpsTab() {
    const cos = data.companies || [];
    const activeCos = cos.filter((c) => c.active);
    const activeFops = activeCos.filter((c) => c.tax_group && (Number(c.month_inc) > 0 || Number(c.year_inc) > 0));
    const paidEp = activeFops.filter((c) => Number(c.ep_sum) > 0).length;
    const paidVz = activeFops.filter((c) => Number(c.vz_sum) > 0).length;
    const paidEsv = activeFops.filter((c) => Number(c.esv_sum) > 0).length;
    const connCnt = Number(data.dps_connected_cnt || cos.filter((c) => c.dps_connected).length);
    const gKeys = data.dps_global_keys || [];
    const dpsOpenKey = gKeys.find((g) => g.provider === "dps_open") || null;
    const odbKey = gKeys.find((g) => g.provider === "opendatabot") || null;
    const ysKey = gKeys.find((g) => g.provider === "youscore") || null;
    const runs = data.runs || [];

    const srcBadge = (c) => {
      if (c.dps_connected) {
        return `<span class="ba-st on">✓ ${t("ЕК ДПС", "ЕК ДПС", "E-Cabinet")}</span>${c.dps_unread > 0 ? ` <span class="ba-tx-miss">${t("Писем:", "Листів:", "Unread:")} ${c.dps_unread}</span>` : ""}<div class="ba-co-sub">${c.dps_sync_at ? esc(fmtDT(c.dps_sync_at)) : ""}</div>`;
      }
      if (c.dps_source === "youscore") {
        return `<span class="ba-src-tag ok">✓ YouControl</span><div class="ba-co-sub">${c.dps_checked_at ? esc(fmtDT(c.dps_checked_at)) : ""}</div>`;
      }
      if (c.dps_source === "opendatabot") {
        return `<span class="ba-src-tag ok">✓ OpenDataBot</span><div class="ba-co-sub">${c.dps_checked_at ? esc(fmtDT(c.dps_checked_at)) : ""}</div>`;
      }
      if (c.dps_source === "dps_open") {
        return `<span class="ba-src-tag ok">✓ ${t("ДПС (1 токен)", "ДПС (1 токен)", "DPS (1 token)")}</span><div class="ba-co-sub">${c.dps_checked_at ? esc(fmtDT(c.dps_checked_at)) : ""}</div>`;
      }
      if (c.dps_checked_at) {
        return `<span class="ba-src-tag">${t("Вручную", "Вручну", "Manual")}</span><div class="ba-co-sub">${esc(fmtDT(c.dps_checked_at))}</div>`;
      }
      return `<span class="muted">${t("не проверялась", "не перевірялась", "not checked")}</span>`;
    };

    return `${renderNbuBar()}
    <div class="ba-onekey">
      <div class="ba-onekey-h">
        <h3>🔑 ${t("Безопасные сервисы аудита — 1 ключ сразу на все {n} компаний и контрагентов", "Безпечні сервіси аудиту — 1 ключ одразу на всі {n} компаній і контрагентів", "Safe audit services — 1 key for all {n} companies & partners").replace("{n}", String(activeCos.length))}</h3>
        <span class="ba-st on">🔒 ${t("Только чтение · без КЭП", "Тільки читання · без КЕП", "Read-only · no KEP")}</span>
      </div>
      <p class="ba-onekey-sub">${t("Подключите любой один или сразу несколько сервисов ниже: они работают строго на чтение, не просят КЭП и проверяют как все ваши ФОП/ТОВ, так и ваших поставщиков с покупателями.", "Підключіть будь-який один або одразу кілька сервісів нижче: працюють тільки на читання, без КЕП, перевіряють ваші компанії та контрагентів.", "Connect one or more read-only services below to screen both your entities and counterparties with zero KEP keys.")}</p>

      <div class="ba-onekey-grid">
        <div class="ba-ok-card">
          <div>
            <div class="ba-ok-top">
              <div class="ba-ok-title">📊 ${t("OpenDataBot", "OpenDataBot", "OpenDataBot")}</div>
              <span class="ba-st on">${odbKey ? "✓ " + t("Подключён", "Підключено", "Connected") : "⭐ " + t("Без запросов в ДПС", "Без запитів у ДПС", "Zero DPS calls")}</span>
            </div>
            <div class="ba-ok-desc">${t("1 ключ на все компании и контрагентов через независимый сервис (прямых обращений в ДПС нет). Проверяет налоговый долг, группу ЕН, ПДВ, ЕГР, суды и исполнительные производства.", "1 ключ через незалежний сервіс (без звернень до ДПС). Податковий борг, група ЄП, ПДВ, ЄДР, суди та виконавчі.", "Independent registry (zero DPS calls): tax debt, EP group, VAT, EDR, courts & enforcement.")}</div>
            ${odbKey && odbKey.last_sync_at ? `<div class="ba-co-sub">${t("Последняя проверка:", "Остання перевірка:", "Last scan:")} ${esc(fmtDT(odbKey.last_sync_at))} · ${t("компаний:", "компаній:", "entities:")} ${odbKey.synced_count}</div>` : ""}
            ${odbKey && odbKey.last_error ? `<div class="ba-err">${esc(odbKey.last_error)}</div>` : ""}
          </div>
          ${data.can_edit ? `<div class="ba-acts">
            ${odbKey
              ? `<button type="button" class="btn btn-sm btn-primary" data-gkey-sync="opendatabot">↻ ${t("Проверить всех", "Перевірити всіх", "Check all")}</button>
                 <button type="button" class="btn btn-sm" data-gkey-open="opendatabot">${t("Настроить", "Налаштувати", "Manage")}</button>`
              : `<button type="button" class="btn btn-sm btn-primary" data-gkey-open="opendatabot">🔑 ${t("Подключить OpenDataBot", "Підключити OpenDataBot", "Connect OpenDataBot")}</button>`}
          </div>` : ""}
        </div>

        <div class="ba-ok-card">
          <div>
            <div class="ba-ok-top">
              <div class="ba-ok-title">🛡 ${t("YouControl (YouScore)", "YouControl (YouScore)", "YouControl (YouScore)")}</div>
              <span class="ba-st on">${ysKey ? "✓ " + t("Подключён", "Підключено", "Connected") : "⭐ " + t("Без запросов в ДПС", "Без запитів у ДПС", "Zero DPS calls")}</span>
            </div>
            <div class="ba-ok-desc">${t("1 ключ YouControl — глубокий аудит по 400+ риск-факторам ExpressAnalysis, ЕГР, ПДВ и анулюванню ПДВ, группе ЕН и исполнительным. Есть бесплатный тестовый ключ.", "1 ключ YouControl — 400+ факторів ризику ExpressAnalysis, ЄДР, ПДВ, ЄП та виконавчі. Є тестовий ключ.", "400+ ExpressAnalysis risk factors, EDR, VAT & cancellation, EP group & enforcement. Free trial key available.")}</div>
            ${ysKey && ysKey.last_sync_at ? `<div class="ba-co-sub">${t("Последняя проверка:", "Остання перевірка:", "Last scan:")} ${esc(fmtDT(ysKey.last_sync_at))} · ${t("компаний:", "компаній:", "entities:")} ${ysKey.synced_count}</div>` : ""}
            ${ysKey && ysKey.last_error ? `<div class="ba-err">${esc(ysKey.last_error)}</div>` : ""}
          </div>
          ${data.can_edit ? `<div class="ba-acts">
            ${ysKey
              ? `<button type="button" class="btn btn-sm btn-primary" data-gkey-sync="youscore">↻ ${t("Проверить всех", "Перевірити всіх", "Check all")}</button>
                 <button type="button" class="btn btn-sm" data-gkey-open="youscore">${t("Настроить", "Налаштувати", "Manage")}</button>`
              : `<button type="button" class="btn btn-sm btn-primary" data-gkey-open="youscore">🔑 ${t("Подключить YouControl", "Підключити YouControl", "Connect YouControl")}</button>`}
          </div>` : ""}
        </div>

        <div class="ba-ok-card">
          <div>
            <div class="ba-ok-top">
              <div class="ba-ok-title">🏛 ${t("Открытые реестры ДПС", "Відкриті реєстри ДПС", "DPS Open Registries")}</div>
              <span class="ba-st ${dpsOpenKey ? "on" : "ready"}">${dpsOpenKey ? "✓ " + t("Подключён", "Підключено", "Connected") : t("Бесплатно", "Безкоштовно", "Free")}</span>
            </div>
            <div class="ba-ok-desc">${t("1 бесплатный токен из любого кабинета ДПС (Токени відкритої частини). Проверяет ПДВ, учёт в ДПС, РРО/ПРРО и остановленные ПН/РК. Запросы идут в ДПС от выбранного кабинета.", "1 безкоштовний токен ДПС (Токени відкритої частини): ПДВ, облік, РРО/ПРРО та зупинені ПН/РК.", "1 free token from any DPS E-Cabinet: VAT, registration, RRO/PRRO & stopped tax invoices.")}</div>
            ${dpsOpenKey && dpsOpenKey.last_sync_at ? `<div class="ba-co-sub">${t("Последняя проверка:", "Остання перевірка:", "Last scan:")} ${esc(fmtDT(dpsOpenKey.last_sync_at))} · ${t("компаний:", "компаній:", "entities:")} ${dpsOpenKey.synced_count}</div>` : ""}
            ${dpsOpenKey && dpsOpenKey.last_error ? `<div class="ba-err">${esc(dpsOpenKey.last_error)}</div>` : ""}
          </div>
          ${data.can_edit ? `<div class="ba-acts">
            ${dpsOpenKey
              ? `<button type="button" class="btn btn-sm btn-primary" data-gkey-sync="dps_open">↻ ${t("Проверить всех", "Перевірити всіх", "Check all")}</button>
                 <button type="button" class="btn btn-sm" data-gkey-open="dps_open">${t("Настроить", "Налаштувати", "Manage")}</button>`
              : `<button type="button" class="btn btn-sm" data-gkey-open="dps_open">🔑 ${t("Подключить 1 токен ДПС", "Підключити 1 токен ДПС", "Connect 1 DPS token")}</button>`}
          </div>` : ""}
        </div>
      </div>

      <div class="ba-guide-bar">
        <p>❓ <b>${t("Боитесь подключать или директора задают вопросы?", "Боїтесь підключати або директори ставлять питання?", "Questions from directors about safety & risks?")}</b> ${t("Откройте честную памятку: что именно уходит наружу, видит ли ДПС связь между ФОПами и чем мы рискуем.", "Відкрийте чесну пам’ятку: що саме йде назовні, чи бачить ДПС зв’язок між ФОПами та чим ми ризикуємо.", "Open the plain-language guide covering data privacy, FOP isolation, and all risks.")}</p>
        <button type="button" class="btn btn-sm" data-ba-guide>📖 ${t("Справка для владельца и директоров", "Довідка для власника і директорів", "Guide for owners & directors")}</button>
      </div>
    </div>

    <div class="ba-dps-grid">
      <div class="ba-box">
        <h3>📅 ${t("Налоговый календарь Украины", "Податковий календар України", "Ukraine tax calendar")} (${esc(data.month)})</h3>
        <div class="ba-cal-row">
          <span class="ba-cal-dt">${t("До 20 числа", "До 20 числа", "By 20th")}</span>
          <div><b>${t("Єдиний податок (ФОП 2 гр. — 1 729,40 ₴)", "Єдиний податок (ФОП 2 гр. — 1 729,40 ₴)", "Single tax (FOP Grp 2)")}</b><div class="muted">${t("Найдено в выписке МФО 899998:", "Знайдено у виписці:", "Paid in bank:")} <b>${paidEp} из ${activeFops.length} ФОП</b></div></div>
        </div>
        <div class="ba-cal-row">
          <span class="ba-cal-dt">${t("До 20 числа", "До 20 числа", "By 20th")}</span>
          <div><b>${t("Військовий збір ФОП (864,70 ₴ / мес.)", "Військовий збір ФОП (864,70 ₴ / міс.)", "Military tax (FOP)")}</b><div class="muted">${t("Найдено в выписке МФО 899998:", "Знайдено у виписці:", "Paid in bank:")} <b>${paidVz} из ${activeFops.length} ФОП</b></div></div>
        </div>
        <div class="ba-cal-row">
          <span class="ba-cal-dt">${t("До 19 числа", "До 19 числа", "By 19th")}</span>
          <div><b>${t("ЄСВ за ФОП за квартал (5 707,02 ₴) и ЄСВ по зарплате", "ЄСВ за ФОП за квартал (5 707,02 ₴) та ЄСВ із зарплати", "Quarterly FOP ESV & payroll ESV")}</b><div class="muted">${t("Оплаты ЄСВ в выбранном месяце:", "Сплати ЄСВ у цьому місяці:", "ESV payments this month:")} <b>${paidEsv} ФОП</b></div></div>
        </div>
        <div class="ba-cal-row">
          <span class="ba-cal-dt">${t("До 20 / 30", "До 20 / 30", "By 20th/30th")}</span>
          <div><b>${t("Отчётность 4ДФ / ЄСВ и Декларация ПДВ (ТОВ)", "Звітність 4ДФ / ЄСВ та Декларація ПДВ (ТОВ)", "4DF/ESV & VAT return (LLCs)")}</b><div class="muted">${t("Подача до 20-го, уплата ПДВ до 30-го числа", "Подання до 20-го, сплата ПДВ до 30-го числа", "File by 20th, pay VAT by 30th")}</div></div>
        </div>
      </div>

      <div class="ba-box">
        <h3>🛡 ${t("Что контролируется автоматически", "Що контролюється автоматично", "Active audit channels")}</h3>
        <div class="ba-conn-row">
          <div><b>${t("Выписки банков (Казначейство МФО 899998)", "Виписки банків (Казначейство МФО 899998)", "Bank statements (Treasury MFO 899998)")}</b><div class="muted">${t("Автоматический контроль оплат ЄП, ВЗ, ЄСВ, ПДФО, ПДВ и годовых лимитов 24/7", "Автоматичний контроль оплат ЄП, ВЗ, ЄСВ, ПДФО, ПДВ і лімітів 24/7", "Automatic tax payment & annual limit monitoring")}</div></div>
          <span class="ba-st on">✓ ${t("Работает", "Працює", "Active")}</span>
        </div>
        <div class="ba-conn-row">
          <div><b>${t("1С, Проводки, Касса, Акты сверок, Кадры", "1С, Проводки, Каса, Акти звірок, Кадри", "1C, Ledger, Cash, Reconciliations, HR")}</b><div class="muted">${t("Автоматический поиск сбитых последовательностей, расхождений и недостающих ІПН", "Автоматичний пошук збитих послідовностей, розбіжностей і відсутніх ІПН", "Continuous internal accounting audit")}</div></div>
          <span class="ba-st on">✓ ${t("Работает", "Працює", "Active")}</span>
        </div>
        <div class="ba-conn-row">
          <div><b>${t("Дополнительно: личный ЕК ДПС по конкретной компании", "Додатково: особистий ЕК ДПС по конкретній компанії", "Optional: Private E-Cabinet per company")}</b><div class="muted">${t("Если по главным ТОВ нужны ещё и письма от ДПС, квитанции №2 и точные бюджетные IBAN — можно подключить отдельно файлом .p7s в таблице ниже.", "Якщо по головних ТОВ потрібні ще й листи від ДПС, квитанції №2 та бюджетні IBAN — підключається окремо файлом .p7s у таблиці нижче.", "Optional deeper mode via read-only .p7s signature per company.")}</div></div>
          <span class="ba-st ${connCnt > 0 ? "on" : "ready"}">${connCnt}/${cos.length}</span>
        </div>
        ${data.can_edit && connCnt > 0 ? `<div class="ba-acts"><button type="button" class="btn btn-sm btn-primary" data-dps-sync-all>↻ ${t("Обновить личные кабинеты ДПС", "Оновити особисті кабінети ДПС", "Sync private E-Cabinets")} (${connCnt})</button></div>` : ""}
      </div>
    </div>

    <div class="ba-box">
      <h3>📋 ${t("Результаты проверки организаций в ДПС", "Результати перевірки організацій у ДПС", "Company tax office checks")}</h3>
      <div class="ba-tbl-wrap"><table class="ba-tbl">
        <thead><tr>
          <th>${t("Организация", "Організація", "Company")}</th>
          <th>${t("Источник проверки", "Джерело перевірки", "Check source")}</th>
          <th>${t("Долг ДПС", "Борг ДПС", "DPS debt")}</th>
          <th>${t("Учёт / ПДВ / ПРРО", "Облік / ПДВ / ПРРО", "Status / VAT / RRO")}</th>
          <th></th>
        </tr></thead>
        <tbody>${cos.map((c) => `<tr>
          <td><b>${esc(c.name)}</b><div class="ba-co-sub">${esc(c.tax_id)}</div></td>
          <td>${srcBadge(c)}</td>
          <td>${c.dps_checked_at ? (Number(c.dps_debt || 0) > 0 ? `<span class="ba-pill crit">${esc(fmtM(c.dps_debt))}</span>` : `<span class="ba-tx-ok">0,00 ₴</span>`) : `<span class="muted">—</span>`}</td>
          <td>${esc([c.dps_ep_status, c.dps_vat_status, c.dps_rro_status].filter(Boolean).join(" · ") || "—")}${c.dps_note ? `<div class="ba-co-sub">${esc(c.dps_note)}</div>` : ""}</td>
          <td><div class="ba-row-acts">
            ${c.dps_connected ? `<button type="button" class="btn btn-sm btn-primary" data-dps-live="${esc(c.id)}">${t("Данные ЕК", "Дані ЕК", "E-Cabinet")}</button>` : ""}
            ${c.dps_connected && data.can_edit ? `<button type="button" class="btn btn-sm" data-dps-sync-one="${esc(c.id)}" title="${t("Обновить из ДПС", "Оновити з ДПС", "Sync")}">↻</button>` : ""}
            ${!c.dps_connected && data.can_edit ? `<button type="button" class="btn btn-sm" data-dps-connect="${esc(c.id)}">🔐 ${t("Личный ЕК (.p7s)", "Особистий ЕК (.p7s)", "Private (.p7s)")}</button>` : ""}
            ${data.can_edit ? `<button type="button" class="btn btn-sm" data-dps-cid="${esc(c.id)}">${t("Вручную", "Вручну", "Manual")}</button>` : ""}
          </div></td>
        </tr>`).join("")}</tbody>
      </table></div>
    </div>

    ${runs.length ? `<div class="ba-box ba-runs">
      <h3>🕒 ${t("История запусков аудита", "Історія запусків аудиту", "Audit run history")}</h3>
      ${runs.map((r) => `<div class="ba-run-row">
        <span><b>${esc(fmtDT(r.run_at))}</b> · ${esc(r.run_by || "")} · ${t("месяц", "місяць", "month")} ${esc(r.month)}</span>
        <span>${t("Индекс:", "Індекс:", "Score:")} <b>${r.score}%</b> · 🔴 ${r.crit} · 🟡 ${r.warn} · 🟢 ${r.ok}</span>
      </div>`).join("")}
    </div>` : ""}`;
  }

  async function loadTeam(redraw = true) {
    try {
      teamData = await Api.rpc("buh_audit_team_get", { p: { month } });
      if (redraw) draw();
    } catch (_) {
      /* ignore */
    }
  }

  async function inviteAccountant(acc, triggerBtn) {
    if (triggerBtn) triggerBtn.disabled = true;
    const prev = triggerBtn ? triggerBtn.textContent : "";
    if (triggerBtn) triggerBtn.textContent = "⏳ " + t("Отправляем приглашение...", "Надсилаємо запрошення...", "Sending invite...");
    try {
      const res = await Api.fn("buh-team", {
        mode: "invite_accountant",
        email: acc.email,
        full_name: acc.full_name,
        scope_label: acc.scope_label || ""
      });
      if (!res || !res.ok) {
        toast((res && res.error) || t("Не удалось отправить приглашение", "Не вдалося надіслати запрошення", "Invite failed"), true);
      } else {
        toast(t("Приглашение отправлено на {e} и доступ бухгалтера открыт!", "Запрошення надіслано на {e} і доступ відкрито!", "Invitation sent to {e} & access enabled!").replace("{e}", acc.email));
        await loadTeam(true);
      }
    } catch (_) {
      toast(t("Ошибка при отправке приглашения", "Помилка при надсиланні запрошення", "Invite error"), true);
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = prev;
      }
    }
  }

  async function openMailPreviewDrawer(acc) {
    openDrawer(`<div class="skel"></div>`);
    const dBody = document.querySelector("#drawerBody");
    let m;
    try {
      m = await Api.rpc("buh_audit_mail_preview", { p: { email: acc.email } });
    } catch (_) {
      if (dBody && dBody.isConnected) dBody.innerHTML = `<div class="empty">${t("Не удалось собрать письмо.", "Не вдалося зібрати лист.", "Failed to build email.")}</div>`;
      return;
    }
    if (!dBody || !dBody.isConnected) return;
    const mailCfg = (teamData && teamData.mail_cfg) || {};
    const needPass = mailCfg.last_stop === "not_configured";

    dBody.innerHTML = `
      <h2>📧 ${t("Утренняя сводка для", "Ранкове зведення для", "Morning digest for")} ${esc(acc.full_name)}</h2>
      <p class="muted">${t("Получатель:", "Отримувач:", "To:")} <b>${esc(acc.email)}</b> · ${t("Автоотправка каждое утро:", "Автовідправка щоранку:", "Auto-send every morning:")} ${esc(mailCfg.send_from || "08:00")}–${esc(mailCfg.send_to || "12:00")}</p>
      <div class="ba-field"><span>${t("Тема письма:", "Тема листа:", "Subject:")}</span><div><b>${esc(m.subject || "")}</b></div></div>
      <div class="ba-mail-pre">${esc(m.text || "")}</div>
      ${needPass ? `<div class="ba-warn-box">
        ⚙ <b>${t("Автоотправка писем ждёт пароль почты:", "Автовідправка чекає пароль пошти:", "Auto-email needs mailbox app password:")}</b>
        ${t("Приглашения на сайт уже уходят, а для ежедневных сводок нужно один раз сохранить пароль приложения Gmail от почты <b>adonaytov@gmail.com</b>. Пока можно скопировать текст ниже и отправить бухгалтеру в Telegram/Viber за 1 секунду.", "Запрошення на сайт уже працюють, а для щоденних зведень потрібен пароль програми Gmail від <b>adonaytov@gmail.com</b>. Поки можна скопіювати текст у месенджер.", "Site invites already work; daily digests need the Gmail App Password for adonaytov@gmail.com.")}
      </div>` : ""}
      <div class="ba-acts">
        <button type="button" class="btn btn-primary" data-mp-copy>📋 ${t("Скопировать текст в чат", "Скопіювати текст у чат", "Copy for chat")}</button>
        ${teamData && teamData.can_manage ? `<button type="button" class="btn" data-mp-send>📨 ${t("Отправить на почту сейчас", "Надіслати на пошту зараз", "Send email now")}</button>` : ""}
      </div>
    `;

    const cpBtn = dBody.querySelector("[data-mp-copy]");
    if (cpBtn) {
      cpBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(`${m.subject || ""}\n\n${m.text || ""}`);
          toast(t("Сводка скопирована — можно вставить бухгалтеру в чат", "Зведення скопійовано", "Copied to clipboard"));
        } catch (_) {
          toast(t("Не удалось скопировать", "Не вдалося скопіювати", "Copy failed"), true);
        }
      };
    }
    const sndBtn = dBody.querySelector("[data-mp-send]");
    if (sndBtn) {
      sndBtn.onclick = async () => {
        sndBtn.disabled = true;
        try {
          const res = await Api.fn("buh-team", { mode: "send_digest_now", email: acc.email });
          if (!res || !res.ok) {
            toast((res && res.error) || t("Не удалось отправить письмо", "Не вдалося надіслати лист", "Send failed"), true);
          } else {
            toast(t("Утренняя сводка отправлена на {e}!", "Зведення надіслано на {e}!", "Email sent to {e}!").replace("{e}", acc.email));
            await loadTeam(true);
          }
        } catch (_) {
          toast(t("Ошибка при отправке письма", "Помилка при надсиланні", "Send error"), true);
        } finally {
          sndBtn.disabled = false;
        }
      };
    }
  }

  function openIssueAnswerDrawer(iss) {
    const isOwner = Boolean(teamData && teamData.is_owner);
    openDrawer(`
      <h2>✍️ ${t("Решение проблемы и срок", "Рішення проблеми та термін", "Issue solution & due date")}</h2>
      <p class="muted">${esc(iss.category)} · ${esc(iss.company_name || "")} · ${t("Ответственный:", "Відповідальний:", "Assignee:")} <b>${esc(iss.assignee_name)}</b></p>
      <div class="ba-card ${esc(iss.sev)}">
        <div class="ba-title">${esc(iss.title)}</div>
        <div class="ba-detail">${esc(iss.detail)}</div>
      </div>
      <form class="ba-form" data-iss-form>
        <label class="ba-field">
          <span>${t("Решение проблемы (что делаем или уже исправили)", "Рішення проблеми (що робимо або вже виправили)", "Solution / action taken")}</span>
          <textarea class="input" name="solution_text" rows="4" placeholder="${t("Например: оплатили ЄП с другого счёта, квитанция №..., или переводим терминал на другой ФОП до пятницы...", "Наприклад: сплатили ЄП, квитанція №..., або виправляємо до п’ятниці...", "Describe how this will be fixed...")}">${esc(iss.solution_text || "")}</textarea>
        </label>
        <label class="ba-field">
          <span>${t("Срок исправления", "Термін виправлення", "Due date")}</span>
          <input class="input" type="date" name="due_date" value="${esc(iss.due_date || "")}">
        </label>
        <label class="ba-field">
          <span>${t("Статус", "Статус", "Status")}</span>
          <select class="input" name="status">
            <option value="open"${iss.status === "open" ? " selected" : ""}>${t("Открыта (ждёт ответа)", "Відкрита (чекає відповіді)", "Open")}</option>
            <option value="in_progress"${iss.status === "in_progress" ? " selected" : ""}>${t("В работе (есть план и срок)", "У роботі (є план і термін)", "In progress")}</option>
            <option value="resolved"${iss.status === "resolved" ? " selected" : ""}>${t("Исправлено (на проверку владельцу)", "Виправлено (на перевірку власнику)", "Fixed (for owner review)")}</option>
            ${isOwner ? `<option value="verified"${iss.status === "verified" ? " selected" : ""}>✓ ${t("Проверено и закрыто владельцем", "Перевірено й закрито власником", "Verified & closed")}</option>` : ""}
          </select>
        </label>
        <button type="submit" class="btn btn-primary">${t("Сохранить решение и срок", "Зберегти рішення і термін", "Save solution & due date")}</button>
      </form>
    `);

    const form = document.querySelector("#drawerBody [data-iss-form]");
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const sol = String(fd.get("solution_text") || "").trim();
      const due = String(fd.get("due_date") || "").trim();
      let st = String(fd.get("status") || "in_progress");
      if (st === "open" && (sol || due)) st = "in_progress";
      try {
        await Api.rpc("buh_audit_issue_save", {
          p: { id: iss.id, solution_text: sol, due_date: due || null, status: st }
        });
        closeDrawer();
        toast(t("Решение и срок сохранены", "Рішення та термін збережено", "Solution saved"));
        await loadTeam(true);
      } catch (_) {
        toast(t("Не удалось сохранить ответ", "Не вдалося зберегти відповідь", "Save failed"), true);
      }
    };
  }

  function renderTeamTab() {
    const td = teamData || { accountants: [], issues: [], companies: [], mail_cfg: {} };
    const accs = td.accountants || [];
    const allIss = td.issues || [];
    const cos = td.companies || [];
    const mailCfg = td.mail_cfg || {};

    const filteredIss = allIss.filter((i) => {
      if (teamFlt === "all") return i.status !== "verified";
      if (teamFlt === "no_answer") return i.status !== "verified" && (!i.solution_text || !i.due_date);
      if (teamFlt === "overdue") return Boolean(i.overdue);
      if (teamFlt === "resolved") return i.status === "resolved";
      if (teamFlt === "verified") return i.status === "verified";
      return (i.assignee_email || "").toLowerCase() === teamFlt.toLowerCase() && i.status !== "verified";
    });

    const stLabel = (s) => ({
      open: `<span class="ba-pill warn">${t("Ждёт ответа", "Чекає відповіді", "Needs answer")}</span>`,
      in_progress: `<span class="ba-src-tag">${t("В работе", "У роботі", "In progress")}</span>`,
      resolved: `<span class="ba-st on">${t("Исправлено (на проверке)", "Виправлено (на перевірці)", "Ready for review")}</span>`,
      verified: `<span class="ba-st on">✓ ${t("Закрыто", "Закрито", "Closed")}</span>`
    }[s] || esc(s));

    const accStatusBadge = (a) => {
      if (a.last_sign_in) return `<span class="ba-st on">✓ ${t("Работает на сайте", "Працює на сайті", "Active on site")}</span>`;
      if (a.invited_at || a.user_status === "active") return `<span class="ba-src-tag">✉️ ${t("Приглашена", "Запрошена", "Invited")}</span>`;
      return `<span class="ba-tx-miss">${t("Ещё не приглашена", "Ще не запрошена", "Not invited yet")}</span>`;
    };

    const needPass = mailCfg.last_stop === "not_configured";

    return `
      <div class="ba-team-grid">
        ${accs.map((a) => `<div class="ba-acc-card">
          <div class="ba-acc-top">
            <div>
              <div class="ba-acc-name">👩‍💻 ${esc(a.full_name)} <span class="muted">· ${esc(a.scope_label || "")}</span></div>
              <div class="ba-acc-mail">${esc(a.email)} · ${t("организаций:", "організацій:", "entities:")} <b>${a.companies_cnt}</b></div>
              <div class="ba-acc-mail">${a.access_preset === "full_view"
                ? t("👁️ Права: видит весь сайт и все организации · бухгалтер", "👁️ Права: бачить весь сайт і всі організації · бухгалтер", "👁️ Access: full-site view & all entities · accountant")
                : t("📒 Права: бухгалтер · видит все организации", "📒 Права: бухгалтер · бачить всі організації", "📒 Access: accountant · all entities")}</div>
            </div>
            ${accStatusBadge(a)}
          </div>
          <div class="ba-acc-stats">
            <span class="ba-acc-stat${a.crit_cnt > 0 ? " crit" : ""}">${t("Вопросов:", "Питань:", "Open:")} ${a.open_cnt}${a.crit_cnt > 0 ? ` (🔴 ${a.crit_cnt})` : ""}</span>
            <span class="ba-acc-stat${a.no_answer_cnt > 0 ? " warn" : " ok"}">${t("Без решения/срока:", "Без рішення/терміну:", "No plan:")} ${a.no_answer_cnt}</span>
            ${a.overdue_cnt > 0 ? `<span class="ba-acc-stat crit">⏰ ${t("Просрочено:", "Прострочено:", "Overdue:")} ${a.overdue_cnt}</span>` : ""}
            ${a.resolved_cnt > 0 ? `<span class="ba-acc-stat ok">✓ ${t("На проверке:", "На перевірці:", "To verify:")} ${a.resolved_cnt}</span>` : ""}
          </div>
          <div class="ba-acts">
            ${td.can_manage ? `<button type="button" class="btn btn-sm${!a.invited_at && !a.last_sign_in ? " btn-primary" : ""}" data-tm-invite="${esc(a.email)}">✉️ ${a.invited_at || a.last_sign_in ? t("Выслать вход повторно", "Надіслати вхід ще раз", "Resend invite") : t("Выслать приглашение на сайт", "Надіслати запрошення на сайт", "Send site invite")}</button>` : ""}
            <button type="button" class="btn btn-sm" data-tm-mail="${esc(a.email)}">📧 ${t("Утреннее письмо", "Ранковий лист", "Morning email")}</button>
            ${td.can_manage ? `<button type="button" class="btn btn-sm" data-tm-digest="${esc(a.email)}" data-tm-on="${a.digest_enabled ? "0" : "1"}">${a.digest_enabled ? "🔔 " + t("Рассылка: Вкл", "Розсилка: Увімк", "Digest: On") : "🔕 " + t("Рассылка: Выкл", "Розсилка: Вимк", "Digest: Off")}</button>` : ""}
          </div>
        </div>`).join("")}
      </div>

      ${needPass ? `<div class="ba-warn-box">
        📧 <b>${t("Утренние письма в 08:00 уже настроены в базе, нужен 1 шаг для отправки:", "Ранкові листи о 08:00 уже налаштовані, потрібен 1 крок:", "Daily 08:00 emails are queued — 1 step needed:")}</b>
        ${t("Приглашения на сайт уже работают прямо сейчас (кнопка «✉️ Выслать приглашение на сайт» выше). А чтобы автоматические утренние сводки сами уходили на почту с <b>adonaytov@gmail.com</b>, нужно один раз добавить пароль приложения Gmail. Пока можно смотреть и копировать утреннее письмо кнопкой «📧 Утреннее письмо».", "Запрошення на сайт уже працюють! А для автоматичних ранкових зведень з <b>adonaytov@gmail.com</b> потрібно один раз додати пароль програми Gmail.", "Site invites already work! For automated morning digests from adonaytov@gmail.com, add the Gmail App Password once.")}
      </div>` : `<div class="ba-safe">
        📧 <b>${t("Автоматическая утренняя сводка включена:", "Автоматичне ранкове зведення увімкнено:", "Daily morning digest active:")}</b>
        ${t("Каждое утро с {f} до {t} с почты {m} каждый ответственный бухгалтер получает список проблем только по своим организациям.", "Щоранку з {f} до {t} з пошти {m} кожен бухгалтер отримує список питань по своїх організаціях.", "Every morning {f}–{t} from {m} each accountant receives their own action list.").replace("{f}", mailCfg.send_from || "08:00").replace("{t}", mailCfg.send_to || "12:00").replace("{m}", mailCfg.mail_user || "adonaytov@gmail.com")}
      </div>`}

      <div class="ba-flt">
        <button type="button" class="ba-chip${teamFlt === "all" ? " on" : ""}" data-tm-flt="all">${t("Все открытые", "Усі відкриті", "All open")} (${allIss.filter((x) => x.status !== "verified").length})</button>
        ${accs.map((a) => `<button type="button" class="ba-chip${teamFlt === a.email ? " on" : ""}" data-tm-flt="${esc(a.email)}">👩‍💻 ${esc(a.full_name)} (${a.open_cnt})</button>`).join("")}
        <button type="button" class="ba-chip${teamFlt === "no_answer" ? " on" : ""}" data-tm-flt="no_answer">⚠ ${t("Без ответа/срока", "Без відповіді/терміну", "Needs plan")} (${allIss.filter((x) => x.status !== "verified" && (!x.solution_text || !x.due_date)).length})</button>
        <button type="button" class="ba-chip${teamFlt === "overdue" ? " on" : ""}" data-tm-flt="overdue">⏰ ${t("Просрочены", "Прострочені", "Overdue")} (${allIss.filter((x) => x.overdue).length})</button>
        <button type="button" class="ba-chip${teamFlt === "resolved" ? " on" : ""}" data-tm-flt="resolved">🟢 ${t("На проверке", "На перевірці", "To verify")} (${allIss.filter((x) => x.status === "resolved").length})</button>
      </div>

      <div class="ba-list">
        ${filteredIss.length ? filteredIss.map((iss) => `<div class="ba-card ${esc(iss.sev)}">
          <div class="ba-card-top">
            <div>
              <div class="ba-cat">${esc(iss.category)} · ${esc(iss.company_name || "")} · 👩‍💻 ${esc(iss.assignee_name)}</div>
              <div class="ba-title">${esc(iss.title)}</div>
            </div>
            ${stLabel(iss.status)}
          </div>
          ${iss.detail ? `<div class="ba-detail">${esc(iss.detail)}</div>` : ""}
          ${iss.solution_text || iss.due_date
            ? `<div class="ba-ans-box">
                <div><b>${t("Решение бухгалтера:", "Рішення бухгалтера:", "Accountant solution:")}</b> ${esc(iss.solution_text || t("текст решения не указан", "текст не вказано", "no text yet"))}</div>
                <div class="ba-ans-meta">
                  ${iss.due_date ? `<span class="ba-due${iss.overdue ? " over" : ""}">${iss.overdue ? "⏰ " + t("Просрочено:", "Прострочено:", "Overdue:") : "📅 " + t("Срок:", "Термін:", "Due:")} ${esc(fmtD(iss.due_date))}</span>` : `<span class="ba-tx-miss">${t("Срок не указан", "Термін не вказано", "No due date")}</span>`}
                  ${iss.answered_by_name ? `<span>${esc(iss.answered_by_name)}${iss.answered_at ? " · " + esc(fmtDT(iss.answered_at)) : ""}</span>` : ""}
                </div>
              </div>`
            : `<div class="ba-ans-box miss">⚠ ${t("Бухгалтер ещё не написал решение проблемы и срок исправления.", "Бухгалтер ще не написав рішення та термін виправлення.", "Waiting for accountant's solution and due date.")}</div>`}
          <div class="ba-acts">
            <button type="button" class="btn btn-sm btn-primary" data-iss-edit="${iss.id}">✍️ ${iss.solution_text ? t("Изменить решение / срок", "Змінити рішення / термін", "Edit solution") : t("Написать решение и срок", "Написати рішення і термін", "Add solution & due date")}</button>
            ${td.is_owner && iss.status !== "verified" ? `<button type="button" class="btn btn-sm" data-iss-verify="${iss.id}">✓ ${t("Подтвердить закрытие", "Підтвердити закриття", "Verify & close")}</button>` : ""}
          </div>
        </div>`).join("") : `<div class="ba-box"><p class="muted">${t("В этом фильтре открытых вопросов нет — всё чисто!", "У цьому фільтрі відкритих питань немає!", "No open items in this filter!")}</p></div>`}
      </div>

      <details class="ba-details-box">
        <summary>🏢 ${t("Ответственные бухгалтеры по организациям", "Відповідальні бухгалтери по організаціях", "Responsible accountants by company")} (${cos.length})</summary>
        <div class="ba-details-body">
          <div class="ba-tbl-wrap"><table class="ba-tbl">
            <thead><tr>
              <th>${t("Организация", "Організація", "Company")}</th>
              <th>${t("Тип", "Тип", "Type")}</th>
              <th>${t("Ответственный бухгалтер", "Відповідальний бухгалтер", "Responsible accountant")}</th>
            </tr></thead>
            <tbody>${cos.map((c) => `<tr>
              <td><b>${esc(c.name)}</b><div class="ba-co-sub">${esc(c.tax_id)}${c.active ? "" : " · " + t("неактивна", "неактивна", "inactive")}</div></td>
              <td>${c.tax_group ? `ФОП ${c.tax_group} гр.` : "ТОВ"}</td>
              <td>${td.can_manage
                ? `<select class="input ba-assign-sel" data-co-acc="${esc(c.id)}">
                    ${accs.map((a) => `<option value="${esc(a.email)}"${(c.accountant_email || "").toLowerCase() === a.email.toLowerCase() ? " selected" : ""}>${esc(a.full_name)} (${esc(a.email)})</option>`).join("")}
                  </select>`
                : `<b>${esc(c.accountant_name || "—")}</b> <span class="muted">${esc(c.accountant_email || "")}</span>`}</td>
            </tr>`).join("")}</tbody>
          </table></div>
        </div>
      </details>
    `;
  }

  function draw() {
    if (!data || !bodyEl.isConnected) return;
    const sc = Number(data.score || 0);
    const ringCls = sc >= 85 ? "ok" : sc >= 60 ? "warn" : "crit";
    const cnt = data.counts || { crit: 0, warn: 0, ok: 0 };
    const openTeamCnt = teamData && Array.isArray(teamData.issues) ? teamData.issues.filter((x) => x.status !== "verified").length : 0;

    bodyEl.innerHTML = `
      <div class="ba-hero">
        <div class="ba-score-wrap">
          <div class="ba-ring ${ringCls}"><b>${sc}%</b><small>${t("индекс", "індекс", "score")}</small></div>
          <div>
            <div class="ba-hero-t">${sc >= 85 ? t("Бухгалтерия под контролем", "Бухгалтерія під контролем", "Accounting is healthy") : sc >= 60 ? t("Есть вопросы для бухгалтера", "Є питання для бухгалтера", "Items need review") : t("Есть критические риски — проверьте сразу", "Є критичні ризики — перевірте одразу", "Critical risks detected")}</div>
            <div class="ba-hero-s">${t("Проверено 6 контуров учёта и {n} организаций за {m}", "Перевірено 6 контурів обліку та {n} організацій за {m}", "Checked 6 accounting areas and {n} entities for {m}").replace("{n}", String((data.companies || []).length)).replace("{m}", data.month)}</div>
          </div>
        </div>
        <div class="ba-pills">
          <span class="ba-pill crit">🔴 ${t("Критично:", "Критично:", "Critical:")} ${cnt.crit}</span>
          <span class="ba-pill warn">🟡 ${t("Проверить:", "Перевірити:", "Warnings:")} ${cnt.warn}</span>
          <span class="ba-pill ok">🟢 ${t("В норме:", "У нормі:", "OK:")} ${cnt.ok}</span>
        </div>
      </div>
      <div class="ba-tabs">
        <button type="button" class="ba-tab${tab === "summary" ? " on" : ""}" data-ba-tab="summary">${t("Сводка контроля", "Зведення контролю", "Audit summary")}</button>
        <button type="button" class="ba-tab${tab === "team" ? " on" : ""}" data-ba-tab="team">👩‍💻 ${t("Бухгалтеры и решения", "Бухгалтери та рішення", "Accountants & plans")}${openTeamCnt ? ` (${openTeamCnt})` : ""}</button>
        <button type="button" class="ba-tab${tab === "taxes" ? " on" : ""}" data-ba-tab="taxes">${t("Налоги по компаниям", "Податки по компаніях", "Company taxes")} (${(data.companies || []).length})</button>
        <button type="button" class="ba-tab${tab === "dps" ? " on" : ""}" data-ba-tab="dps">${t("Налоговая и сервисы", "Податкова і сервіси", "Tax & services")}</button>
        <button type="button" class="ba-tab${tab === "partners" ? " on" : ""}" data-ba-tab="partners">🤝 ${t("Контрагенты (риски)", "Контрагенти (ризики)", "Counterparties")}${partnerData && partnerData.stats ? ` (${partnerData.stats.total})` : ""}</button>
      </div>
      <div data-ba-panel>${tab === "team" ? renderTeamTab() : tab === "taxes" ? renderTaxesTab() : tab === "dps" ? renderDpsTab() : tab === "partners" ? renderPartnersTab() : renderSummaryTab()}</div>`;
  }

  bodyEl.onkeydown = (e) => {
    if (e.key !== "Enter") return;
    if (e.target.matches("[data-pt-q]")) {
      partnerQ = String(e.target.value || "").trim();
      loadPartners(true);
    } else if (e.target.matches("[data-pt-any]")) {
      checkPartner(e.target.value, "", bodyEl.querySelector("[data-pt-check-any]"));
    }
  };

  bodyEl.onchange = async (e) => {
    const sel = e.target.closest("[data-co-acc]");
    if (sel) {
      sel.disabled = true;
      try {
        await Api.rpc("buh_company_accountant_set", { p: { company_id: sel.dataset.coAcc, accountant_email: sel.value } });
        toast(t("Ответственный бухгалтер обновлён", "Відповідального бухгалтера оновлено", "Accountant updated"));
        await loadTeam(true);
      } catch (_) {
        toast(t("Не удалось сменить ответственного", "Не вдалося змінити відповідального", "Update failed"), true);
        sel.disabled = false;
      }
    }
  };

  bodyEl.onclick = async (e) => {
    const tBtn = e.target.closest("[data-ba-tab], [data-go-tab]");
    if (tBtn) {
      tab = tBtn.dataset.baTab || tBtn.dataset.goTab;
      if (tab === "partners" && !partnerData) await loadPartners(false);
      if (tab === "team" && !teamData) await loadTeam(false);
      draw();
      return;
    }
    const tmFlt = e.target.closest("[data-tm-flt]");
    if (tmFlt) {
      teamFlt = tmFlt.dataset.tmFlt;
      draw();
      return;
    }
    const tmInv = e.target.closest("[data-tm-invite]");
    if (tmInv && teamData) {
      const acc = (teamData.accountants || []).find((a) => a.email === tmInv.dataset.tmInvite);
      if (acc) inviteAccountant(acc, tmInv);
      return;
    }
    const tmMail = e.target.closest("[data-tm-mail]");
    if (tmMail && teamData) {
      const acc = (teamData.accountants || []).find((a) => a.email === tmMail.dataset.tmMail);
      if (acc) openMailPreviewDrawer(acc);
      return;
    }
    const tmDig = e.target.closest("[data-tm-digest]");
    if (tmDig) {
      tmDig.disabled = true;
      try {
        await Api.rpc("buh_accountant_digest_toggle", { p: { email: tmDig.dataset.tmDigest, enabled: tmDig.dataset.tmOn === "1" } });
        toast(tmDig.dataset.tmOn === "1" ? t("Утренняя рассылка включена", "Ранкову розсилку увімкнено", "Digest enabled") : t("Утренняя рассылка выключена", "Ранкову розсилку вимкнено", "Digest paused"));
        await loadTeam(true);
      } catch (_) {
        toast(t("Не удалось изменить настройку рассылки", "Не вдалося змінити налаштування", "Toggle failed"), true);
        tmDig.disabled = false;
      }
      return;
    }
    const issEdit = e.target.closest("[data-iss-edit]");
    if (issEdit && teamData) {
      const iss = (teamData.issues || []).find((x) => String(x.id) === String(issEdit.dataset.issEdit));
      if (iss) openIssueAnswerDrawer(iss);
      return;
    }
    const issVer = e.target.closest("[data-iss-verify]");
    if (issVer && teamData) {
      const iss = (teamData.issues || []).find((x) => String(x.id) === String(issVer.dataset.issVerify));
      if (!iss) return;
      issVer.disabled = true;
      try {
        await Api.rpc("buh_audit_issue_save", { p: { id: iss.id, solution_text: iss.solution_text || "Проверено владельцем", due_date: iss.due_date || null, status: "verified" } });
        toast(t("Проблема подтверждена и закрыта", "Проблему підтверджено й закрито", "Issue verified & closed"));
        await loadTeam(true);
      } catch (_) {
        toast(t("Не удалось закрыть проблему", "Не вдалося закрити", "Failed"), true);
        issVer.disabled = false;
      }
      return;
    }
    const flt = e.target.closest("[data-co-flt]");
    if (flt) {
      coFilter = flt.dataset.coFlt;
      draw();
      return;
    }
    const nbuBtn = e.target.closest("[data-nbu-sync]");
    if (nbuBtn) {
      syncNbu(nbuBtn);
      return;
    }
    const ptFlt = e.target.closest("[data-pt-flt]");
    if (ptFlt) {
      partnerFlt = ptFlt.dataset.ptFlt;
      await loadPartners(true);
      return;
    }
    const ptSearch = e.target.closest("[data-pt-search]");
    if (ptSearch) {
      const qInp = bodyEl.querySelector("[data-pt-q]");
      partnerQ = qInp ? String(qInp.value || "").trim() : "";
      await loadPartners(true);
      return;
    }
    const ptAny = e.target.closest("[data-pt-check-any]");
    if (ptAny) {
      const aInp = bodyEl.querySelector("[data-pt-any]");
      checkPartner(aInp ? aInp.value : "", "", ptAny);
      return;
    }
    const ptChk = e.target.closest("[data-pt-check]");
    if (ptChk) {
      checkPartner(ptChk.dataset.ptCheck, ptChk.dataset.ptName, ptChk);
      return;
    }
    const ptTask = e.target.closest("[data-pt-task]");
    if (ptTask) {
      openTaskModal(
        `${t("Проверить рискового контрагента:", "Перевірити ризикового контрагента:", "Review risky counterparty:")} ${ptTask.dataset.ptName} (${ptTask.dataset.ptTask})`,
        ptTask.dataset.ptNote || ""
      );
      return;
    }
    const guideBtn = e.target.closest("[data-ba-guide]");
    if (guideBtn) {
      openDpsSafetyGuide();
      return;
    }
    const gkOpen = e.target.closest("[data-gkey-open]");
    if (gkOpen) {
      openGlobalKeyDrawer(gkOpen.dataset.gkeyOpen);
      return;
    }
    const gkSync = e.target.closest("[data-gkey-sync]");
    if (gkSync) {
      syncGlobalKey(gkSync.dataset.gkeySync, gkSync);
      return;
    }
    const connBtn = e.target.closest("[data-dps-connect]");
    if (connBtn && data) {
      const co = (data.companies || []).find((x) => x.id === connBtn.dataset.dpsConnect);
      if (co) openDpsConnectDrawer(co);
      return;
    }
    const liveBtn = e.target.closest("[data-dps-live]");
    if (liveBtn && data) {
      const co = (data.companies || []).find((x) => x.id === liveBtn.dataset.dpsLive);
      if (co) openDpsLiveDrawer(co);
      return;
    }
    const syncOne = e.target.closest("[data-dps-sync-one]");
    if (syncOne) {
      syncDps(syncOne.dataset.dpsSyncOne, syncOne);
      return;
    }
    const syncAll = e.target.closest("[data-dps-sync-all]");
    if (syncAll) {
      syncDps(null, syncAll);
      return;
    }
    const dpsBtn = e.target.closest("[data-dps-cid]");
    if (dpsBtn && data) {
      const co = (data.companies || []).find((x) => x.id === dpsBtn.dataset.dpsCid);
      if (co) openDpsDrawer(co);
      return;
    }
    const seqBtn = e.target.closest("[data-ba-seq]");
    if (seqBtn) {
      seqBtn.disabled = true;
      try {
        await Api.rpc("gl_seq_restore");
        toast(t("Восстановление последовательности проводок запущено", "Відновлення послідовності проводок запущено", "Ledger sequence restore started"));
        await load(false);
      } catch (_) {
        toast(t("Не удалось запустить восстановление", "Не вдалося запустити відновлення", "Failed to restore sequence"), true);
        seqBtn.disabled = false;
      }
      return;
    }
    const tkBtn = e.target.closest("[data-ba-task]");
    if (tkBtn && data) {
      const order = { crit: 0, warn: 1, ok: 2 };
      const sorted = [...(data.checks || [])].sort((a, b) => (order[a.sev] ?? 9) - (order[b.sev] ?? 9));
      const c = sorted[Number(tkBtn.dataset.baTask)];
      if (c) openTaskModal(c.title, [c.detail, c.hint].filter(Boolean).join("\n"));
      return;
    }
    const askBtn = e.target.closest("[data-ba-ask]");
    if (askBtn && data && askAi) {
      const order = { crit: 0, warn: 1, ok: 2 };
      const sorted = [...(data.checks || [])].sort((a, b) => (order[a.sev] ?? 9) - (order[b.sev] ?? 9));
      const c = sorted[Number(askBtn.dataset.baAsk)];
      if (c) askAi(`${t("Разбери проблему из аудита бухгалтерии:", "Розбери проблему з аудиту бухгалтерії:", "Analyze this accounting audit finding:")} ${c.title}. ${c.detail}`);
    }
  };

  async function load(showSkel = true) {
    if (showSkel) bodyEl.innerHTML = `<div class="skel"></div>`;
    try {
      const [ov, pd, td] = await Promise.all([
        Api.rpc("buh_audit_overview", { p: { month } }),
        Api.rpc("buh_audit_partners", { p: { q: partnerQ, filter: partnerFlt } }).catch(() => null),
        Api.rpc("buh_audit_team_get", { p: { month } }).catch(() => null)
      ]);
      data = ov;
      if (pd) {
        partnerData = pd;
        if (Array.isArray(pd.nbu) && pd.nbu.length) nbuRates = pd.nbu;
      }
      if (td) teamData = td;
    } catch (e) {
      if (bodyEl.isConnected) {
        bodyEl.innerHTML = `<div class="empty">${t("Нет доступа к разделу «Аудит бухгалтерии».", "Немає доступу до розділу «Аудит бухгалтерії».", "No access to Accounting Audit.")}</div>`;
      }
      return;
    }
    draw();
  }

  load(true);
};
