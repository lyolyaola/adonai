/* Бухгалтерия и отчёты -> Аудит: автоматический контроль всей бухгалтерии, налогов, лимитов ФОП и ДПС */
window.adonaiBuhAudit = async function (main, { Api, esc, money, lang, openDrawer, closeDrawer, toast, askAi }) {
  const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const now = new Date();
  let month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  let tab = location.hash.includes("/taxes") ? "taxes" : location.hash.includes("/dps") ? "dps" : "summary";
  let coFilter = "all";
  let data = null;
  let taskPeople = null;

  const fmtM = (v) => `${money(Number(v || 0))} ₴`;
  const fmtD = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "—";
  const fmtDT = (s) => {
    if (!s) return "—";
    const d = new Date(s);
    return isNaN(d) ? fmtD(s) : d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  };

  // BUH-AUDIT-001: сервер отдаёт только то, на что есть право; здесь честно говорим, чего человек не видит
  const noAcc = () => t("нет доступа", "немає доступу", "no access");
  const MISS = {
    companies: ["другие организации", "інші організації", "other companies"],
    acc: ["проводки", "проводки", "ledger"],
    bank: ["банк и лимиты", "банк і ліміти", "bank and limits"],
    recon: ["акты сверок", "акти звірок", "reconciliations"],
    cash: ["касса", "каса", "cash"],
    desks: ["другие кассы", "інші каси", "other cash desks"],
    salary: ["зарплата", "зарплата", "payroll"]
  };
  const missing = () => ((data && data.missing) || []).map((k) => MISS[k] ? t(...MISS[k]) : k);
  const lacks = (k) => ((data && data.missing) || []).includes(k);

  main.innerHTML = `<div class="ba-head">
      <div>
        <h1 class="page-title">${t("Аудит бухгалтерии", "Аудит бухгалтерії", "Accounting audit")}</h1>
        <p class="page-sub">${t("Автоматический контроль лимитов ФОП, уплаты налогов в Казначейство (МФО 899998), проводок, сверок, кассы, зарплаты и статуса в ДПС.", "Автоматичний контроль лімітів ФОП, сплати податків до Казначейства (МФО 899998), проводок, звірок, каси, зарплати та статусу в ДПС.", "Automated control of FOP tax limits, Treasury tax payments, ledger sequences, reconciliations, payroll, and DPS status.")}</p>
      </div>
      <div class="ba-head-acts">
        <button type="button" class="btn" data-ba-prev aria-label="${t("Предыдущий месяц", "Попередній місяць", "Previous month")}">‹</button>
        <input type="month" class="input" data-ba-month value="${month}">
        <button type="button" class="btn" data-ba-next aria-label="${t("Следующий месяц", "Наступний місяць", "Next month")}">›</button>
        <button type="button" class="btn btn-primary" data-ba-run hidden>↻ ${t("Проверить всё сейчас", "Перевірити все зараз", "Run full audit")}</button>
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

  const aiBtn = main.querySelector("[data-ba-ai]");
  if (aiBtn && askAi) {
    aiBtn.onclick = () => {
      if (!data) return;
      const issues = (data.checks || []).filter((c) => c.sev !== "ok" && c.sev !== "na").map((c) => `- [${c.sev === "crit" ? "КРИТИЧНО" : "ВНИМАНИЕ"}] ${c.title}: ${c.detail}`).join("\n");
      const prompt = issues
        ? t("Проведи разбор результатов аудита бухгалтерии за {m} (индекс {s}%) и предложи пошаговый план, что исправить в первую очередь:\n{i}",
            "Проведи розбір результатів аудиту бухгалтерії за {m} (індекс {s}%) і запропонуй покроковий план:\n{i}",
            "Review accounting audit for {m} (score {s}%) and suggest an action plan:\n{i}")
            .replace("{m}", data.month).replace("{s}%", data.full ? `${data.score}%` : t("не посчитан, проверено не всё", "не пораховано, перевірено не все", "not scored, partial")).replace("{i}", issues)
        : !data.full ? t("Аудит бухгалтерии за {m} неполный, не проверено: {x}. В проверенной части замечаний нет. Что стоит посмотреть самому?",
            "Аудит бухгалтерії за {m} неповний, не перевірено: {x}. У перевіреній частині зауважень немає. Що варто подивитися самому?",
            "The accounting audit for {m} is partial, not checked: {x}. No issues in the checked part. What should I look at?").replace("{m}", data.month).replace("{x}", missing().join(", "))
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
            <div class="ba-title">${c.sev === "crit" ? "🔴 " : c.sev === "warn" ? "🟡 " : c.sev === "na" ? "⚪ " : "🟢 "}${esc(c.title)}</div>
          </div>
        </div>
        <div class="ba-detail">${esc(c.detail)}</div>
        ${c.hint ? `<div class="ba-hint"><b>${t("Что сделать:", "Що зробити:", "Recommended action:")}</b> ${esc(c.hint)}</div>` : ""}
        <div class="ba-acts">
          ${c.href === "#/buhaudit/taxes" ? `<button type="button" class="btn btn-sm" data-go-tab="taxes">${t("Открыть налоги по компаниям", "Відкрити податки по компаніях", "Open company taxes")}</button>`
            : c.href === "#/buhaudit/dps" ? `<button type="button" class="btn btn-sm" data-go-tab="dps">${t("Открыть контроль ДПС", "Відкрити контроль ДПС", "Open DPS control")}</button>`
            : c.href ? `<a class="btn btn-sm" href="${esc(c.href)}">${t("Открыть раздел", "Відкрити розділ", "Open section")}</a>` : ""}
          ${c.action === "gl_seq_restore" && data.can_edit ? `<button type="button" class="btn btn-sm btn-primary" data-ba-seq>⚡ ${t("Восстановить последовательность", "Відновити послідовність", "Restore sequence")}</button>` : ""}
          ${c.sev === "crit" || c.sev === "warn" ? `<button type="button" class="btn btn-sm" data-ba-task="${idx}">${t("Поставить задачу", "Поставити завдання", "Assign task")}</button>` : ""}
          ${(c.sev === "crit" || c.sev === "warn") && askAi ? `<button type="button" class="btn btn-sm" data-ba-ask="${idx}">✨ ${t("Спросить Donai", "Запитати Donai", "Ask Donai")}</button>` : ""}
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
        ${lacks("bank") ? `<span class="muted">${t("Обороты, лимиты и уплата налогов:", "Обороти, ліміти та сплата податків:", "Turnover, limits and tax payments:")} ${noAcc()}</span>` : `<span class="muted">${t("Всего уплачено в Казначейство (МФО 899998):", "Усього сплачено до Казначейства:", "Total Treasury payments:")} <b>ЄП ${esc(fmtM(totEp))} · ВЗ ${esc(fmtM(totVz))} · ЄСВ ${esc(fmtM(totEsv))} · ПДФО ${esc(fmtM(totPdfo))}</b></span>`}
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
              <div class="ba-lim-t"><b>${lp}%</b> · ${esc(fmtM(c.year_inc))}</div>` : `<span class="muted">${c.year_inc === null ? noAcc() : esc(fmtM(c.year_inc))}</span>`}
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

  function renderDpsTab() {
    const cos = data.companies || [];
    const activeFops = cos.filter((c) => c.active && c.tax_group && (Number(c.month_inc) > 0 || Number(c.year_inc) > 0));
    const paidEp = activeFops.filter((c) => Number(c.ep_sum) > 0).length;
    const paidVz = activeFops.filter((c) => Number(c.vz_sum) > 0).length;
    const paidEsv = activeFops.filter((c) => Number(c.esv_sum) > 0).length;
    const connCnt = Number(data.dps_connected_cnt || cos.filter((c) => c.dps_connected).length);
    const runs = data.runs || [];

    return `<div class="ba-dps-grid">
      <div class="ba-box">
        <h3>📅 ${t("Налоговый календарь Украины", "Податковий календар України", "Ukraine tax calendar")} (${esc(data.month)})</h3>
        <div class="ba-cal-row">
          <span class="ba-cal-dt">${t("До 20 числа", "До 20 числа", "By 20th")}</span>
          <div><b>${t("Єдиний податок (ФОП 2 гр. — 1 729,40 ₴)", "Єдиний податок (ФОП 2 гр. — 1 729,40 ₴)", "Single tax (FOP Grp 2)")}</b><div class="muted">${t("Найдено в выписке МФО 899998:", "Знайдено у виписці:", "Paid in bank:")} <b>${lacks("bank") ? noAcc() : `${paidEp} из ${activeFops.length} ФОП`}</b></div></div>
        </div>
        <div class="ba-cal-row">
          <span class="ba-cal-dt">${t("До 20 числа", "До 20 числа", "By 20th")}</span>
          <div><b>${t("Військовий збір ФОП (864,70 ₴ / мес.)", "Військовий збір ФОП (864,70 ₴ / міс.)", "Military tax (FOP)")}</b><div class="muted">${t("Найдено в выписке МФО 899998:", "Знайдено у виписці:", "Paid in bank:")} <b>${lacks("bank") ? noAcc() : `${paidVz} из ${activeFops.length} ФОП`}</b></div></div>
        </div>
        <div class="ba-cal-row">
          <span class="ba-cal-dt">${t("До 19 числа", "До 19 числа", "By 19th")}</span>
          <div><b>${t("ЄСВ за ФОП за квартал (5 707,02 ₴) и ЄСВ по зарплате", "ЄСВ за ФОП за квартал (5 707,02 ₴) та ЄСВ із зарплати", "Quarterly FOP ESV & payroll ESV")}</b><div class="muted">${t("Оплаты ЄСВ в выбранном месяце:", "Сплати ЄСВ у цьому місяці:", "ESV payments this month:")} <b>${lacks("bank") ? noAcc() : `${paidEsv} ФОП`}</b></div></div>
        </div>
        <div class="ba-cal-row">
          <span class="ba-cal-dt">${t("До 20 / 30", "До 20 / 30", "By 20th/30th")}</span>
          <div><b>${t("Отчётность 4ДФ / ЄСВ и Декларация ПДВ (ТОВ)", "Звітність 4ДФ / ЄСВ та Декларація ПДВ (ТОВ)", "4DF/ESV & VAT return (LLCs)")}</b><div class="muted">${t("Подача до 20-го, уплата ПДВ до 30-го числа", "Подання до 20-го, сплата ПДВ до 30-го числа", "File by 20th, pay VAT by 30th")}</div></div>
        </div>
      </div>

      <div class="ba-box">
        <h3>🏛 ${t("Подключение Приватного Електронного кабінету ДПС", "Підключення Приватного Електронного кабінету ДПС", "Private DPS E-Cabinet integration")}</h3>
        <div class="ba-conn-row">
          <div><b>${t("Приватний Електронний кабінет ДПС (только чтение)", "Приватний Електронний кабінет ДПС (тільки читання)", "Private DPS E-Cabinet (read-only)")}</b><div class="muted">${t("«Стан розрахунків з бюджетом», квитанции №2, входящие письма и облікові дані. Ключи КЭП НЕ хранятся — используется только безопасный файл подписи .p7s.", "«Стан розрахунків з бюджетом», квитанції №2, вхідні листи та облікові дані. Ключі КЕП НЕ зберігаються — лише файл підпису .p7s.", "Budget balances, receipts, incoming DPS letters. Zero private keys stored — read-only .p7s signature only.")}</div></div>
          <span class="ba-st on">✓ ${t("Подключено:", "Підключено:", "Connected:")} ${connCnt}/${cos.length}</span>
        </div>
        <div class="ba-conn-row">
          <div><b>${t("Выписки банков (Казначейство МФО 899998)", "Виписки банків (Казначейство МФО 899998)", "Bank statements (Treasury MFO 899998)")}</b><div class="muted">${t("Автоматический контроль оплат ЄП, ВЗ, ЄСВ, ПДФО, ПДВ и годовых лимитов 24/7", "Автоматичний контроль оплат ЄП, ВЗ, ЄСВ, ПДФО, ПДВ і лімітів 24/7", "Automatic tax payment & annual limit monitoring")}</div></div>
          ${lacks("bank") ? `<span class="muted">${noAcc()}</span>` : `<span class="ba-st on">✓ ${t("Работает", "Працює", "Active")}</span>`}
        </div>
        <div class="ba-conn-row">
          <div><b>${t("1С, Проводки, Касса, Акты сверок, Кадры", "1С, Проводки, Каса, Акти звірок, Кадри", "1C, Ledger, Cash, Reconciliations, HR")}</b><div class="muted">${t("Автоматический поиск сбитых последовательностей, расхождений и недостающих ІПН", "Автоматичний пошук збитих послідовностей, розбіжностей і відсутніх ІПН", "Continuous internal accounting audit")}</div></div>
          ${["acc", "recon", "cash", "salary"].some(lacks) ? `<span class="muted">${t("проверено не всё", "перевірено не все", "partly checked")}</span>` : `<span class="ba-st on">✓ ${t("Работает", "Працює", "Active")}</span>`}
        </div>
        ${data.can_edit && connCnt > 0 ? `<div class="ba-acts"><button type="button" class="btn btn-sm btn-primary" data-dps-sync-all>↻ ${t("Обновить все подключённые из ДПС", "Оновити всі підключені з ДПС", "Sync all connected from DPS")} (${connCnt})</button></div>` : ""}
      </div>
    </div>

    <div class="ba-box">
      <h3>📋 ${t("Организации в Електронному кабінеті ДПС", "Організації в Електронному кабінеті ДПС", "Organizations in DPS E-Cabinet")}</h3>
      <div class="ba-tbl-wrap"><table class="ba-tbl">
        <thead><tr>
          <th>${t("Организация", "Організація", "Company")}</th>
          <th>${t("Статус ЕК ДПС", "Статус ЕК ДПС", "E-Cabinet status")}</th>
          <th>${t("Долг ДПС", "Борг ДПС", "DPS debt")}</th>
          <th>${t("ЕН / ПДВ / ПРРО", "ЄП / ПДВ / ПРРО", "EP / VAT / RRO")}</th>
          <th></th>
        </tr></thead>
        <tbody>${cos.map((c) => `<tr>
          <td><b>${esc(c.name)}</b><div class="ba-co-sub">${esc(c.tax_id)}</div></td>
          <td>${c.dps_connected
            ? `<span class="ba-st on">✓ ${t("ЕК ДПС подключён", "ЕК ДПС підключено", "Connected")}</span>${c.dps_unread > 0 ? ` <span class="ba-tx-miss">${t("Писем:", "Листів:", "Unread:")} ${c.dps_unread}</span>` : ""}<div class="ba-co-sub">${c.dps_sync_at ? esc(fmtDT(c.dps_sync_at)) : ""}</div>`
            : `<span class="muted">${t("не подключён", "не підключено", "not connected")}</span>`}</td>
          <td>${c.dps_checked_at ? (Number(c.dps_debt || 0) > 0 ? `<span class="ba-pill crit">${esc(fmtM(c.dps_debt))}</span>` : `<span class="ba-tx-ok">0,00 ₴</span>`) : `<span class="muted">—</span>`}</td>
          <td>${esc([c.dps_ep_status, c.dps_vat_status, c.dps_rro_status].filter(Boolean).join(" · ") || "—")}</td>
          <td><div class="ba-row-acts">
            ${c.dps_connected ? `<button type="button" class="btn btn-sm btn-primary" data-dps-live="${esc(c.id)}">${t("Данные ДПС", "Дані ДПС", "View DPS")}</button>` : ""}
            ${c.dps_connected && data.can_edit ? `<button type="button" class="btn btn-sm" data-dps-sync-one="${esc(c.id)}" title="${t("Обновить из ДПС", "Оновити з ДПС", "Sync")}">↻</button>` : ""}
            ${!c.dps_connected && data.can_edit ? `<button type="button" class="btn btn-sm btn-primary" data-dps-connect="${esc(c.id)}">🔐 ${t("Подключить ЕК ДПС", "Підключити ЕК ДПС", "Connect DPS")}</button>` : ""}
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

  function draw() {
    if (!data || !bodyEl.isConnected) return;
    const sc = Number(data.score || 0);
    main.querySelector("[data-ba-run]").hidden = !data.can_run;
    const ringCls = !data.full ? "na" : sc >= 85 ? "ok" : sc >= 60 ? "warn" : "crit";
    const cnt = data.counts || { crit: 0, warn: 0, ok: 0 };

    bodyEl.innerHTML = `
      <div class="ba-hero">
        <div class="ba-score-wrap">
          <div class="ba-ring ${ringCls}"><b>${data.full ? `${sc}%` : "—"}</b><small>${t("индекс", "індекс", "score")}</small></div>
          <div>
            <div class="ba-hero-t">${!data.full ? t("Аудит неполный", "Аудит неповний", "Partial audit") : sc >= 85 ? t("Бухгалтерия под контролем", "Бухгалтерія під контролем", "Accounting is healthy") : sc >= 60 ? t("Есть вопросы для бухгалтера", "Є питання для бухгалтера", "Items need review") : t("Есть критические риски — проверьте сразу", "Є критичні ризики — перевірте одразу", "Critical risks detected")}</div>
            <div class="ba-hero-s">${!data.full ? `${t("Общей оценки нет. Вам не открыто:", "Загальної оцінки немає. Вам не відкрито:", "No overall score. Not open to you:")} ${esc(missing().join(", "))}` : t("Проверено 6 контуров учёта и {n} организаций за {m}", "Перевірено 6 контурів обліку та {n} організацій за {m}", "Checked 6 accounting areas and {n} entities for {m}").replace("{n}", String((data.companies || []).length)).replace("{m}", data.month)}</div>
          </div>
        </div>
        <div class="ba-pills">
          <span class="ba-pill crit">🔴 ${t("Критично:", "Критично:", "Critical:")} ${cnt.crit}</span>
          <span class="ba-pill warn">🟡 ${t("Проверить:", "Перевірити:", "Warnings:")} ${cnt.warn}</span>
          <span class="ba-pill ok">🟢 ${t("В норме:", "У нормі:", "OK:")} ${cnt.ok}</span>
          ${cnt.na ? `<span class="ba-pill na">⚪ ${t("Не проверено:", "Не перевірено:", "Not checked:")} ${cnt.na}</span>` : ""}
        </div>
      </div>
      <div class="ba-tabs">
        <button type="button" class="ba-tab${tab === "summary" ? " on" : ""}" data-ba-tab="summary">${t("Сводка контроля", "Зведення контролю", "Audit summary")}</button>
        <button type="button" class="ba-tab${tab === "taxes" ? " on" : ""}" data-ba-tab="taxes">${t("Налоги по компаниям", "Податки по компаніях", "Company taxes")} (${(data.companies || []).length})</button>
        <button type="button" class="ba-tab${tab === "dps" ? " on" : ""}" data-ba-tab="dps">${t("Налоговая (ДПС) и календарь", "Податкова (ДПС) і календар", "Tax Office (DPS) & calendar")}</button>
      </div>
      <div data-ba-panel>${tab === "taxes" ? renderTaxesTab() : tab === "dps" ? renderDpsTab() : renderSummaryTab()}</div>`;
  }

  bodyEl.onclick = async (e) => {
    const tBtn = e.target.closest("[data-ba-tab], [data-go-tab]");
    if (tBtn) {
      tab = tBtn.dataset.baTab || tBtn.dataset.goTab;
      draw();
      return;
    }
    const flt = e.target.closest("[data-co-flt]");
    if (flt) {
      coFilter = flt.dataset.coFlt;
      draw();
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
      data = await Api.rpc("buh_audit_overview", { p: { month } });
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
