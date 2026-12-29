/* Универсальный расход и амортизация (assets/expdoc.js):
   Одновременный документ «Кредит + Дебет» без подотчётника:
   - Вкладка 1: 💵 РКО / Касса (создаёт реальные расходные операции в Кассе прямо из документа)
   - Вкладка 2: 🧾 Затраты и услуги (подразделение/машина, статья, характер, номенкл. группа, проект)
   - Вкладка 3: 📦 Товары (номенклатура, склад, кол-во, цена, сумма)
   - Вкладка 4: 🤝 Оплата поставщику (поставщик, договор/документ, проект, сумма)
   - Вкладка 5: 🏭 Оборудование и амортизация (авто-расчёт амортизации и реестр ОС)
   - Вкладка 6: 👤 Физлица / Выплаты (грузчики, мастера, подмены, разовые выплаты)
   Плюс отдельная вкладка «🏭 Оборудование и амортизация» с расчётом по месяцам и подразделениям.
   Строгий CSP: без inline style="" и onclick="". */
(function () {
  const KYIV = "Europe/Kyiv";
  const MONTHS_RU = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
  const MONTHS_UK = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];
  const NATURES = ["Производственные расходы", "Общепроизводственные", "Административные", "Сбыт и логистика", "Прочие расходы"];

  const trOf = (lang) => (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const isoToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: KYIV }).format(new Date());
  const shiftMon = (ym, d) => { const [y, m] = ym.split("-").map(Number); const x = new Date(Date.UTC(y, m - 1 + d, 1)); return x.toISOString().slice(0, 7); };
  const fmtMon = (ym, lang) => { const [y, m] = ym.split("-").map(Number); return ((lang === "uk" ? MONTHS_UK : MONTHS_RU)[m - 1] || m) + " " + y; };
  const fmtDay = (iso) => iso ? String(iso).slice(0, 10).split("-").reverse().join(".") : "";
  const fmtMoney = (v) => Number(v || 0).toLocaleString("uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₴";
  const num = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };

  window.adonaiExpDoc = async function (main, ctx) {
    const tr = trOf(ctx.lang), esc = ctx.esc;
    const go = window.donaiGo && window.donaiGo("expdoc");   // Donai: «Открыть» нужную вкладку
    let view = go && go.tab === "assets" ? "assets" : "list";   // list | edit | assets
    let mon = isoToday().slice(0, 7);
    let showAll = false;
    let refs = null;
    let listData = null;
    let assetsData = null;
    let editTab = "rko"; // rko | cost | goods | supplier | asset | person
    let doc = null;
    let searchTimers = {};

    function errText(e) {
      const m = String(e && e.message || e || "");
      if (m.includes("bad_desk")) return tr("Выберите кассу в каждой строке РКО.", "Оберіть касу в кожному рядку РКО.", "Select a cash desk for every cash line.");
      if (m.includes("empty_doc")) return tr("Добавьте хотя бы одну строку с суммой.", "Додайте хоча б один рядок із сумою.", "Add at least one line with an amount.");
      if (m.includes("desk_1c")) return tr("Эту кассу сейчас ведёт один-эс: внесите ордер там, сюда он придёт сам.", "Цю касу зараз веде один-ес: внесіть ордер там, сюди він прийде сам.", "This desk is still kept in 1C: enter the order there.");
      if (m.includes("bad_time")) return tr("Проверьте дату: будущим днём провести нельзя.", "Перевірте дату: майбутнім днем провести не можна.", "Check the date: it cannot be in the future.");
      if (m.includes("cancelled")) return tr("Документ отменён. Создайте новый.", "Документ скасовано. Створіть новий.", "The document is cancelled. Create a new one.");
      if (m.includes("need_key")) return tr("Обновите страницу и внесите документ ещё раз.", "Оновіть сторінку і внесіть документ ще раз.", "Reload the page and enter the document again.");
      if (/\bdiff\b/.test(m)) return tr("Сумма РКО не равна сумме вкладок. Проверьте суммы и нажмите «Провести» ещё раз.", "Сума РКО не дорівнює сумі вкладок. Перевірте суми й натисніть «Провести» ще раз.", "Cash and tab totals differ. Check them and post again.");
      if (m.includes("bad_name")) return tr("Укажите название оборудования.", "Вкажіть назву обладнання.", "Enter equipment name.");
      if (m.includes("not_allowed")) return tr("Недостаточно прав для изменения.", "Недостатньо прав для змін.", "Not allowed.");
      return tr("Не получилось сохранить. Проверьте связь.", "Не вийшло зберегти. Перевірте зв'язок.", "Failed to save.");
    }

    function emptyDoc() {
      const firstDesk = refs && refs.desks && refs.desks.length
        ? (refs.desks.find((d) => /кременч/i.test(d.name)) || refs.desks[0]) : null;
      return {
        id: null,
        key: crypto.randomUUID(),   // повтор того же нажатия второй документ не создаёт
        doc_no: tr("Новый", "Новий", "New"),
        doc_day: isoToday(),
        org_name: (refs && refs.orgs && refs.orgs[0]) || "",
        default_dept: "",
        default_warehouse: "",
        default_project: "",
        comment: "",
        status: "draft",
        rko_lines: firstDesk ? [{ desk_id: firstDesk.id, desk_name: firstDesk.name, amount: 0, op_kind: "other_out", receiver: "", note: "" }] : [],
        cost_lines: [],
        goods_lines: [],
        supplier_lines: [],
        asset_lines: [],
        person_lines: []
      };
    }

    function calcSums(d) {
      const sum = (arr, k = "amount") => (arr || []).reduce((s, x) => s + Math.round(Math.max(0, num(x[k])) * 100), 0) / 100;   // копейки в каждой строке, как на сервере
      const rko = sum(d.rko_lines);
      const cost = sum(d.cost_lines);
      const goods = sum(d.goods_lines);
      const sup = sum(d.supplier_lines);
      const asset = sum(d.asset_lines, "cost");
      const pers = sum(d.person_lines);
      const debit = cost + goods + sup + asset + pers;
      return { rko, cost, goods, sup, asset, pers, debit, diff: Math.round((rko - debit) * 100) / 100 };
    }

    main.innerHTML = `<section class="ed">
      <div class="ed-head">
        <div>
          <h1 class="page-title">📑 ${esc(tr("Универсальный расход", "Універсальний видаток", "Universal Expense"))}</h1>
          <div class="ed-sub">${esc(tr("Один документ одновременно закрывает РКО из кассы (Кредит) и затраты, товары, поставщиков, оборудование с амортизацией и выплаты людям (Дебет)", "Один документ одночасно закриває РКО з каси (Кредит) і витрати, товари, постачальників, обладнання з амортизацією та виплати людям (Дебет)", "Single debit+credit expense document with cash RKO, costs, goods, suppliers, assets & payouts"))}</div>
        </div>
        <div class="ed-head-acts" id="edHeadActs"></div>
      </div>
      <div class="ed-tabs seg" id="edTopTabs"></div>
      <div id="edBody"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>
    </section>`;

    const headActs = main.querySelector("#edHeadActs");
    const topTabs = main.querySelector("#edTopTabs");
    const bodyEl = main.querySelector("#edBody");

    function renderTop() {
      topTabs.innerHTML = [
        ["list", "📄 " + tr("Журнал расходов", "Журнал видатків", "Expense log")],
        ["edit", doc && doc.id ? `✏️ ${doc.doc_no}` : "+ " + tr("Новый документ", "Новий документ", "New document")],
        ["assets", "🏭 " + tr("Оборудование и амортизация", "Обладнання та амортизація", "Equipment & Amortization")]
      ].map(([k, lbl]) => `<button type="button" class="${view === k ? "on" : ""}" data-ed-v="${k}">${esc(lbl)}</button>`).join("");
      topTabs.querySelectorAll("[data-ed-v]").forEach((b) => {
        b.onclick = () => {
          const v = b.dataset.edV;
          if (v === "edit" && !doc) { doc = emptyDoc(); editTab = "cost"; }
          view = v;
          load();
        };
      });

      if (view === "list" || view === "assets") {
        headActs.innerHTML = `<div class="wd-nav">
          <button type="button" id="edMPrev" aria-label="‹">‹</button>
          <span class="wd-mon-lbl">${esc(fmtMon(mon, ctx.lang))}</span>
          <button type="button" id="edMNext" aria-label="›">›</button>
        </div>
        ${refs && refs.can_edit ? `<button type="button" class="btn btn-primary" id="edNewBtn">+ ${esc(tr("Новый расход", "Новий видаток", "New expense"))}</button>` : ""}`;
        headActs.querySelector("#edMPrev").onclick = () => { mon = shiftMon(mon, -1); load(); };
        headActs.querySelector("#edMNext").onclick = () => { mon = shiftMon(mon, 1); load(); };
        const nb = headActs.querySelector("#edNewBtn");
        if (nb) nb.onclick = () => { doc = emptyDoc(); editTab = "cost"; view = "edit"; renderTop(); renderEditor(); };
      } else {
        headActs.innerHTML = `<button type="button" class="btn" id="edBackList">← ${esc(tr("К журналу", "До журналу", "Back to log"))}</button>`;
        headActs.querySelector("#edBackList").onclick = () => { view = "list"; load(); };
      }
    }

    function wireLiveSearch(inputEl, kind, listId) {
      if (!inputEl) return;
      inputEl.addEventListener("input", () => {
        const q = inputEl.value.trim();
        if (q.length < 2) return;
        clearTimeout(searchTimers[listId]);
        searchTimers[listId] = setTimeout(async () => {
          try {
            const arr = await ctx.Api.rpc("expense_doc_search", { p: { kind, q } });
            const dl = bodyEl.querySelector("#" + listId);
            if (dl && Array.isArray(arr)) dl.innerHTML = arr.map((x) => `<option value="${esc(x)}"></option>`).join("");
          } catch (_) {}
        }, 220);
      });
    }

    function renderList() {
      const d = listData || {}, tot = d.totals || {}, docs = d.docs || [];
      bodyEl.innerHTML = `
      <div class="ed-kpis">
        <div class="ed-kpi ok"><small>${esc(tr("Списано по РКО (Касса)", "Списано по РКО (Каса)", "Cash RKO total"))}</small><b class="num">${esc(fmtMoney(tot.rko_total || 0))}</b></div>
        <div class="ed-kpi"><small>${esc(tr("Затраты и услуги", "Витрати та послуги", "Costs & services"))}</small><b class="num">${esc(fmtMoney(tot.cost_total || 0))}</b></div>
        <div class="ed-kpi"><small>${esc(tr("Товары и поставщики", "Товари та постачальники", "Goods & suppliers"))}</small><b class="num">${esc(fmtMoney((Number(tot.goods_total) || 0) + (Number(tot.supplier_total) || 0)))}</b></div>
        <div class="ed-kpi acc"><small>${esc(tr("Оборудование и физлица", "Обладнання та фізособи", "Equipment & people"))}</small><b class="num">${esc(fmtMoney((Number(tot.asset_total) || 0) + (Number(tot.person_total) || 0)))}</b></div>
      </div>
      <div class="ed-lines-bar">
        <label class="check-row"><input type="checkbox" id="edShowAll"${showAll ? " checked" : ""}> ${esc(tr("Показать за все месяцы", "Показати за всі місяці", "Show all months"))}</label>
        <span class="ed-hint">${esc(tr("Проведено документов:", "Проведено документів:", "Posted docs:"))} <b>${tot.count || 0}</b></span>
      </div>
      <div class="ed-tbl-wrap">
        <table class="ed-tbl">
          <thead><tr>
            <th>${esc(tr("Номер", "Номер", "No."))}</th>
            <th>${esc(tr("Дата", "Дата", "Date"))}</th>
            <th>${esc(tr("Статус", "Статус", "Status"))}</th>
            <th>${esc(tr("Подразделение / Комментарий", "Підрозділ / Коментар", "Department / Note"))}</th>
            <th>${esc(tr("Вкладки", "Вкладки", "Tabs"))}</th>
            <th class="num">${esc(tr("РКО (Кредит)", "РКО (Кредит)", "Cash out"))}</th>
            <th class="num">${esc(tr("Дебет", "Дебет", "Allocated"))}</th>
          </tr></thead>
          <tbody>
            ${docs.map((x) => {
              const stLbl = x.status === "posted" ? tr("Проведён", "Проведено", "Posted") : x.status === "draft" ? tr("Черновик", "Чернетка", "Draft") : tr("Отменён", "Скасовано", "Cancelled");
              const pills = [
                x.rko_cnt ? `💵 РКО: ${x.rko_cnt}` : "",
                x.cost_cnt ? `🧾 Затраты: ${x.cost_cnt}` : "",
                x.goods_cnt ? `📦 Товары: ${x.goods_cnt}` : "",
                x.supplier_cnt ? `🤝 Поставщ.: ${x.supplier_cnt}` : "",
                x.asset_cnt ? `🏭 ОС: ${x.asset_cnt}` : "",
                x.person_cnt ? `👤 Люди: ${x.person_cnt}` : ""
              ].filter(Boolean);
              return `<tr class="click" data-open-doc="${x.id}">
                <td><b>${esc(x.doc_no)}</b></td>
                <td>${esc(fmtDay(x.doc_day))}</td>
                <td><span class="ed-badge ${esc(x.status)}">${esc(stLbl)}</span></td>
                <td><div><b>${esc(x.default_dept || x.org_name || "—")}</b>${x.default_project ? ` · ${esc(x.default_project)}` : ""}</div>${x.comment ? `<div class="ed-hint">${esc(x.comment)}</div>` : ""}</td>
                <td><div class="ed-pills">${pills.map((p) => `<span class="ed-pill">${esc(p)}</span>`).join("")}</div></td>
                <td class="num"><b>${esc(fmtMoney(x.rko_total))}</b></td>
                <td class="num">${esc(fmtMoney(x.debit_total))}</td>
              </tr>`;
            }).join("") || `<tr><td colspan="7" class="wd-empty">${esc(tr("За этот месяц универсальных расходов пока нет. Нажмите «+ Новый расход».", "За цей місяць універсальних видатків поки немає. Натисніть «+ Новий видаток».", "No expense documents yet."))}</td></tr>`}
          </tbody>
        </table>
      </div>`;

      bodyEl.querySelector("#edShowAll").onchange = (e) => { showAll = e.target.checked; load(); };
      bodyEl.querySelectorAll("[data-open-doc]").forEach((trEl) => {
        trEl.onclick = async () => {
          try {
            const loaded = await ctx.Api.rpc("expense_doc_get", { p: { id: Number(trEl.dataset.openDoc) } });
            if (loaded) {
              doc = {
                ...loaded,
                rko_lines: Array.isArray(loaded.rko_lines) ? loaded.rko_lines : [],
                cost_lines: Array.isArray(loaded.cost_lines) ? loaded.cost_lines : [],
                goods_lines: Array.isArray(loaded.goods_lines) ? loaded.goods_lines : [],
                supplier_lines: Array.isArray(loaded.supplier_lines) ? loaded.supplier_lines : [],
                asset_lines: Array.isArray(loaded.asset_lines) ? loaded.asset_lines : [],
                person_lines: Array.isArray(loaded.person_lines) ? loaded.person_lines : []
              };
              editTab = "rko";
              view = "edit";
              renderTop();
              renderEditor();
            }
          } catch (e) { ctx.toast(errText(e)); }
        };
      });
    }

    function renderEditor() {
      if (!doc) doc = emptyDoc();
      const r = refs || {};
      const canEdit = !!r.can_edit && doc.status !== "cancelled";
      const s = calcSums(doc);
      const desks = r.desks || [];

      const subtabs = [
        ["rko", "💵 " + tr("РКО / Касса", "РКО / Каса", "Cash RKO"), doc.rko_lines.length, s.rko, true],
        ["cost", "🧾 " + tr("Затраты и услуги", "Витрати і послуги", "Costs"), doc.cost_lines.length, s.cost, false],
        ["goods", "📦 " + tr("Товары", "Товари", "Goods"), doc.goods_lines.length, s.goods, false],
        ["supplier", "🤝 " + tr("Поставщику", "Постачальнику", "Suppliers"), doc.supplier_lines.length, s.sup, false],
        ["asset", "🏭 " + tr("Оборудование / ОС", "Обладнання / ОЗ", "Equipment"), doc.asset_lines.length, s.asset, false],
        ["person", "👤 " + tr("Физлица", "Фізособи", "People"), doc.person_lines.length, s.pers, false]
      ];

      let tabBody = "";
      if (editTab === "rko") {
        tabBody = `
        <div class="ed-lines-bar">
          <div class="ed-hint">${esc(tr("Прямо здесь создаются расходные кассовые ордера (РКО): при проведении сумма сразу спишется из выбранных касс без подотчётника.", "Прямо тут створюються видаткові касові ордери (РКО): при проведенні сума одразу спишеться з обраних кас без підзвітної особи.", "Create cash RKO outflows directly here; posting deducts from selected cash desks."))}</div>
          <div class="ed-head-acts">
            ${canEdit ? `<button type="button" class="btn" id="edMatchRko">= ${esc(tr("Сделать РКО на сумму вкладок", "Зробити РКО на суму вкладок", "Match debit total"))} (${esc(fmtMoney(s.debit))})</button>
            <button type="button" class="btn btn-primary" id="edAddLine">+ ${esc(tr("Добавить РКО", "Додати РКО", "Add RKO"))}</button>` : ""}
          </div>
        </div>
        <div class="ed-lines">
          ${doc.rko_lines.map((ln, i) => `<div class="ed-line" data-i="${i}">
            <div class="ed-line-top">
              <span><b>РКО #${i + 1}</b>${ln.cash_op_id ? ` · ✓ ${esc(tr("Проведено в Кассе", "Проведено в Касі", "In Cash"))} #${ln.cash_op_id}` : ""}</span>
              ${canEdit ? `<button type="button" class="link-btn" data-del="${i}">✕ ${esc(tr("Убрать", "Прибрати", "Remove"))}</button>` : ""}
            </div>
            <div class="ed-line-grid">
              <label class="ed-fld">${esc(tr("Касса *", "Каса *", "Cash desk *"))}
                <select class="select input" data-k="desk_id"${canEdit ? "" : " disabled"}>
                  <option value="">— ${esc(tr("выберите кассу", "оберіть касу", "select desk"))} —</option>
                  ${desks.map((dk) => `<option value="${esc(dk.id)}"${dk.id === ln.desk_id ? " selected" : ""}>${esc(dk.name)}</option>`).join("")}
                </select>
              </label>
              <label class="ed-fld">${esc(tr("Сумма расхода, ₴ *", "Сума видатку, ₴ *", "Amount, ₴ *"))}
                <input class="input num" type="number" step="0.01" min="0" data-k="amount" value="${esc(ln.amount || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Вид в Кассе", "Вид у Касі", "Cash type"))}
                <select class="select input" data-k="op_kind"${canEdit ? "" : " disabled"}>
                  <option value="other_out"${ln.op_kind === "other_out" ? " selected" : ""}>${esc(tr("Прочий расход (затраты)", "Інший видаток (витрати)", "Other expense"))}</option>
                  <option value="supplier"${ln.op_kind === "supplier" ? " selected" : ""}>${esc(tr("Оплата поставщику", "Оплата постачальнику", "Supplier payment"))}</option>
                  <option value="salary"${ln.op_kind === "salary" ? " selected" : ""}>${esc(tr("Выплата физлицу / ЗП", "Виплата фізособі / ЗП", "Person / Salary"))}</option>
                </select>
              </label>
              <label class="ed-fld">${esc(tr("Кому / Пояснение (необяз.)", "Кому / Пояснення (необов'яз.)", "Receiver / Note"))}
                <input class="input" type="text" maxlength="160" data-k="receiver" value="${esc(ln.receiver || "")}" placeholder="${esc(tr("Например: Касса / на запчасти…", "Наприклад: Каса / на запчастини…", "Optional…"))}"${canEdit ? "" : " disabled"}>
              </label>
            </div>
          </div>`).join("") || `<div class="ed-hint">${esc(tr("Строк РКО пока нет — нажмите «+ Добавить РКО» или «= Сделать РКО на сумму вкладок».", "Рядків РКО поки немає.", "No RKO lines yet."))}</div>`}
        </div>`;
      } else if (editTab === "cost") {
        tabBody = `
        <div class="ed-lines-bar">
          <div class="ed-hint">${esc(tr("Любые затраты и услуги (как вкладка «Прочее» в авансовом): подразделение или машина, статья затрат, аналитика, проект.", "Будь-які витрати та послуги: підрозділ або машина, стаття витрат, аналітика, проєкт.", "Direct costs & services by dept/vehicle, item, analytics & project."))}</div>
          ${canEdit ? `<button type="button" class="btn btn-primary" id="edAddLine">+ ${esc(tr("Добавить затрату", "Додати витрату", "Add cost"))}</button>` : ""}
        </div>
        <div class="ed-lines">
          ${doc.cost_lines.map((ln, i) => `<div class="ed-line" data-i="${i}">
            <div class="ed-line-top"><span><b>#${i + 1}</b></span>${canEdit ? `<button type="button" class="link-btn" data-del="${i}">✕</button>` : ""}</div>
            <div class="ed-line-grid">
              <label class="ed-fld">${esc(tr("Подразделение / Машина", "Підрозділ / Машина", "Dept / Vehicle"))}
                <input class="input" type="text" list="edDeptsDL" data-k="dept" value="${esc(ln.dept || "")}" placeholder="${esc(tr("Цех, точка или машина…", "Цех, точка або машина…", "Department…"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Статья затрат", "Стаття витрат", "Cost item"))}
                <input class="input" type="text" list="edCostItemsDL" data-k="item" value="${esc(ln.item || "")}" placeholder="${esc(tr("Запчасти, топливо, грузчики…", "Запчастини, пальне, вантажники…", "Cost item…"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Содержание / Услуга *", "Зміст / Послуга *", "Description *"))}
                <input class="input" type="text" data-k="content" value="${esc(ln.content || "")}" placeholder="${esc(tr("За что именно заплатили…", "За що саме заплатили…", "Details…"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Сумма, ₴ *", "Сума, ₴ *", "Amount, ₴ *"))}
                <input class="input num" type="number" step="0.01" min="0" data-k="amount" value="${esc(ln.amount || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Номенклатурная группа", "Номенклатурна група", "Analytics group"))}
                <input class="input" type="text" list="edNomGrpDL" data-k="analytics" value="${esc(ln.analytics || "")}" placeholder="${esc(tr("Транспорт, Малоцінні…", "Транспорт, Малоцінні…", "Group…"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Характер затрат", "Характер витрат", "Cost nature"))}
                <select class="select input" data-k="nature"${canEdit ? "" : " disabled"}>
                  <option value="">—</option>
                  ${NATURES.map((n) => `<option value="${esc(n)}"${ln.nature === n ? " selected" : ""}>${esc(n)}</option>`).join("")}
                </select>
              </label>
              <label class="ed-fld">${esc(tr("Проект", "Проєкт", "Project"))}
                <input class="input" type="text" list="edProjDL" data-k="project" value="${esc(ln.project || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Контрагент (необяз.)", "Контрагент (необов'яз.)", "Vendor (opt.)"))}
                <input class="input" type="text" list="edCpSearchDL" data-search="cp" data-k="counterparty" value="${esc(ln.counterparty || "")}" placeholder="${esc(tr("Если нужно знать, у кого…", "Якщо потрібно…", "Optional…"))}"${canEdit ? "" : " disabled"}>
              </label>
            </div>
          </div>`).join("") || `<div class="ed-hint">${esc(tr("Нажмите «+ Добавить затрату».", "Натисніть «+ Додати витрату».", "Click + Add cost."))}</div>`}
        </div>`;
      } else if (editTab === "goods") {
        tabBody = `
        <div class="ed-lines-bar">
          <div class="ed-hint">${esc(tr("Покупка товаров / материалов на склад (дрова, хозтовары, запчасти на склад).", "Купівля товарів / матеріалів на склад.", "Goods purchased to warehouse."))}</div>
          ${canEdit ? `<button type="button" class="btn btn-primary" id="edAddLine">+ ${esc(tr("Добавить товар", "Додати товар", "Add item"))}</button>` : ""}
        </div>
        <div class="ed-lines">
          ${doc.goods_lines.map((ln, i) => `<div class="ed-line" data-i="${i}">
            <div class="ed-line-top"><span><b>#${i + 1}</b></span>${canEdit ? `<button type="button" class="link-btn" data-del="${i}">✕</button>` : ""}</div>
            <div class="ed-line-grid">
              <label class="ed-fld">${esc(tr("Номенклатура (товар) *", "Номенклатура (товар) *", "Item *"))}
                <input class="input" type="text" list="edItemSearchDL" data-search="item" data-k="item" value="${esc(ln.item || "")}" placeholder="${esc(tr("Начните вводить название…", "Почніть вводити назву…", "Search item…"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Склад", "Склад", "Warehouse"))}
                <input class="input" type="text" list="edWhDL" data-k="warehouse" value="${esc(ln.warehouse || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Кол-во", "К-сть", "Qty"))}
                <input class="input num" type="number" step="0.001" min="0" data-k="qty" value="${esc(ln.qty ?? 1)}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Ед.", "Од.", "Unit"))}
                <input class="input" type="text" maxlength="30" data-k="unit" value="${esc(ln.unit || "шт")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Цена, ₴", "Ціна, ₴", "Price, ₴"))}
                <input class="input num" type="number" step="0.01" min="0" data-k="price" value="${esc(ln.price || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Сумма, ₴ *", "Сума, ₴ *", "Amount, ₴ *"))}
                <input class="input num" type="number" step="0.01" min="0" data-k="amount" value="${esc(ln.amount || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Поставщик (необяз.)", "Постачальник (необов'яз.)", "Supplier (opt.)"))}
                <input class="input" type="text" list="edCpSearchDL" data-search="cp" data-k="supplier" value="${esc(ln.supplier || "")}"${canEdit ? "" : " disabled"}>
              </label>
            </div>
          </div>`).join("") || `<div class="ed-hint">${esc(tr("Нажмите «+ Добавить товар».", "Натисніть «+ Додати товар».", "Click + Add item."))}</div>`}
        </div>`;
      } else if (editTab === "supplier") {
        tabBody = `
        <div class="ed-lines-bar">
          <div class="ed-hint">${esc(tr("Оплата поставщику за накладную, оборудование или услуги.", "Оплата постачальнику за накладну, обладнання чи послуги.", "Supplier payments."))}</div>
          ${canEdit ? `<button type="button" class="btn btn-primary" id="edAddLine">+ ${esc(tr("Добавить оплату поставщику", "Додати оплату постачальнику", "Add supplier payment"))}</button>` : ""}
        </div>
        <div class="ed-lines">
          ${doc.supplier_lines.map((ln, i) => `<div class="ed-line" data-i="${i}">
            <div class="ed-line-top"><span><b>#${i + 1}</b></span>${canEdit ? `<button type="button" class="link-btn" data-del="${i}">✕</button>` : ""}</div>
            <div class="ed-line-grid">
              <label class="ed-fld">${esc(tr("Поставщик *", "Постачальник *", "Supplier *"))}
                <input class="input" type="text" list="edCpSearchDL" data-search="cp" data-k="supplier" value="${esc(ln.supplier || "")}" placeholder="${esc(tr("Начните вводить название…", "Почніть вводити назву…", "Search supplier…"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Договор / Документ расчётов", "Договір / Документ розрахунків", "Contract / Invoice"))}
                <input class="input" type="text" data-k="doc_ref" value="${esc(ln.doc_ref || "")}" placeholder="${esc(tr("Поступление / договор…", "Надходження / договір…", "Reference…"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Проект", "Проєкт", "Project"))}
                <input class="input" type="text" list="edProjDL" data-k="project" value="${esc(ln.project || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Содержание", "Зміст", "Note"))}
                <input class="input" type="text" data-k="content" value="${esc(ln.content || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Сумма, ₴ *", "Сума, ₴ *", "Amount, ₴ *"))}
                <input class="input num" type="number" step="0.01" min="0" data-k="amount" value="${esc(ln.amount || "")}"${canEdit ? "" : " disabled"}>
              </label>
            </div>
          </div>`).join("") || `<div class="ed-hint">${esc(tr("Нажмите «+ Добавить оплату поставщику».", "Натисніть «+ Додати оплату постачальнику».", "Click + Add supplier payment."))}</div>`}
        </div>`;
      } else if (editTab === "asset") {
        tabBody = `
        <div class="ed-lines-bar">
          <div class="ed-hint">${esc(tr("Покупка оборудования / основных средств с автоматическим расчётом ежемесячной амортизации — при проведении само попадёт в Реестр ОС!", "Купівля обладнання / основних засобів з автоматичним розрахунком щомісячної амортизації!", "Equipment purchase with automatic monthly depreciation."))}</div>
          ${canEdit ? `<button type="button" class="btn btn-primary" id="edAddLine">+ ${esc(tr("Добавить оборудование", "Додати обладнання", "Add equipment"))}</button>` : ""}
        </div>
        <div class="ed-lines">
          ${doc.asset_lines.map((ln, i) => {
            const months = Math.max(1, Math.min(600, Math.round(num(ln.useful_months) || 36)));
            const mAmt = Math.round((num(ln.cost) / months) * 100) / 100;
            return `<div class="ed-line" data-i="${i}">
              <div class="ed-line-top">
                <span><b>🏭 #${i + 1}</b></span>
                <span class="ed-depr-live" data-depr-lbl="${i}">${esc(tr("Амортизация:", "Амортизація:", "Depreciation:"))} ${esc(fmtMoney(mAmt))} / ${esc(tr("мес.", "міс.", "mo"))}</span>
                ${canEdit ? `<button type="button" class="link-btn" data-del="${i}">✕</button>` : ""}
              </div>
              <div class="ed-line-grid">
                <label class="ed-fld">${esc(tr("Оборудование / Основное средство *", "Обладнання / Основний засіб *", "Equipment name *"))}
                  <input class="input" type="text" list="edAssets1cDL" data-k="name" value="${esc(ln.name || "")}" placeholder="${esc(tr("Станок, насос, холодильник, авто…", "Верстат, насос, холодильник, авто…", "Asset name…"))}"${canEdit ? "" : " disabled"}>
                </label>
                <label class="ed-fld">${esc(tr("Подразделение / Цех", "Підрозділ / Цех", "Department"))}
                  <input class="input" type="text" list="edDeptsDL" data-k="dept" value="${esc(ln.dept || "")}"${canEdit ? "" : " disabled"}>
                </label>
                <label class="ed-fld">${esc(tr("Проект", "Проєкт", "Project"))}
                  <input class="input" type="text" list="edProjDL" data-k="project" value="${esc(ln.project || "")}"${canEdit ? "" : " disabled"}>
                </label>
                <label class="ed-fld">${esc(tr("Стоимость покупки, ₴ *", "Вартість купівлі, ₴ *", "Cost, ₴ *"))}
                  <input class="input num" type="number" step="0.01" min="0" data-k="cost" value="${esc(ln.cost || "")}"${canEdit ? "" : " disabled"}>
                </label>
                <label class="ed-fld">${esc(tr("Срок службы (месяцев)", "Строк служби (місяців)", "Useful life (months)"))}
                  <input class="input num" type="number" step="1" min="1" max="600" data-k="useful_months" value="${esc(months)}"${canEdit ? "" : " disabled"}>
                </label>
                <label class="ed-fld">${esc(tr("Дата ввода", "Дата введення", "Start date"))}
                  <input class="input" type="date" data-k="start_date" value="${esc(ln.start_date || doc.doc_day)}"${canEdit ? "" : " disabled"}>
                </label>
                <label class="ed-fld">${esc(tr("Начисление с…", "Нарахування з…", "Start from…"))}
                  <select class="select input" data-k="start_mode"${canEdit ? "" : " disabled"}>
                    <option value="next_month"${(ln.start_mode || "next_month") === "next_month" ? " selected" : ""}>${esc(tr("Со следующего месяца", "З наступного місяця", "Next month"))}</option>
                    <option value="same_month"${ln.start_mode === "same_month" ? " selected" : ""}>${esc(tr("С месяца ввода", "З місяця введення", "Same month"))}</option>
                  </select>
                </label>
                <label class="ed-fld">${esc(tr("Примечание", "Примітка", "Note"))}
                  <input class="input" type="text" data-k="note" value="${esc(ln.note || "")}"${canEdit ? "" : " disabled"}>
                </label>
              </div>
            </div>`;
          }).join("") || `<div class="ed-hint">${esc(tr("Нажмите «+ Добавить оборудование», чтобы внести покупку ОС и сразу задать срок амортизации.", "Натисніть «+ Додати обладнання».", "Click + Add equipment."))}</div>`}
        </div>`;
      } else {
        tabBody = `
        <div class="ed-lines-bar">
          <div class="ed-hint">${esc(tr("Выплаты физлицам без заведения контрагента: грузчики, подмены, разовые мастера, премии.", "Виплати фізособам без контрагента: вантажники, підміни, майстри, премії.", "Direct payouts to individuals."))}</div>
          ${canEdit ? `<button type="button" class="btn btn-primary" id="edAddLine">+ ${esc(tr("Добавить физлицо", "Додати фізособу", "Add person"))}</button>` : ""}
        </div>
        <div class="ed-lines">
          ${doc.person_lines.map((ln, i) => `<div class="ed-line" data-i="${i}">
            <div class="ed-line-top"><span><b>👤 #${i + 1}</b></span>${canEdit ? `<button type="button" class="link-btn" data-del="${i}">✕</button>` : ""}</div>
            <div class="ed-line-grid">
              <label class="ed-fld">${esc(tr("Физлицо (ФИО) *", "Фізособа (ПІБ) *", "Person name *"))}
                <input class="input" type="text" list="edPersonsDL" data-k="person_name" value="${esc(ln.person_name || "")}" placeholder="${esc(tr("Выберите из 1С или впишите ФИО…", "Оберіть з 1С або впишіть ПІБ…", "Person full name…"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Подразделение", "Підрозділ", "Department"))}
                <input class="input" type="text" list="edDeptsDL" data-k="dept" value="${esc(ln.dept || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Маршрут (если есть)", "Маршрут (якщо є)", "Route (opt.)"))}
                <input class="input" type="text" list="edRoutesDL" data-k="route" value="${esc(ln.route || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Статья затрат", "Стаття витрат", "Cost item"))}
                <input class="input" type="text" list="edCostItemsDL" data-k="item" value="${esc(ln.item || "")}" placeholder="${esc(tr("Грузчики, ремонт, подмена…", "Вантажники, ремонт, підміна…", "Category…"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Комментарий", "Коментар", "Note"))}
                <input class="input" type="text" data-k="note" value="${esc(ln.note || "")}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Сумма, ₴ *", "Сума, ₴ *", "Amount, ₴ *"))}
                <input class="input num" type="number" step="0.01" min="0" data-k="amount" value="${esc(ln.amount || "")}"${canEdit ? "" : " disabled"}>
              </label>
            </div>
          </div>`).join("") || `<div class="ed-hint">${esc(tr("Нажмите «+ Добавить физлицо».", "Натисніть «+ Додати фізособу».", "Click + Add person."))}</div>`}
        </div>`;
      }

      const balOk = Math.abs(s.diff) < 0.005 && s.debit > 0;
      bodyEl.innerHTML = `
      <datalist id="edOrgsDL">${(r.orgs || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edDeptsDL">${(r.depts || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edCostItemsDL">${(r.cost_items || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edNomGrpDL">${(r.nom_groups || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edProjDL">${(r.projects || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edWhDL">${(r.warehouses || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edAssets1cDL">${(r.assets_1c || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edPersonsDL">${(r.persons || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edRoutesDL">${(r.routes || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edCpSearchDL"></datalist>
      <datalist id="edItemSearchDL"></datalist>
      <div class="ed-card">
        <div class="ed-hdr-grid">
          <label class="ed-fld">${esc(tr("Номер", "Номер", "Number"))}
            <input class="input" type="text" value="${esc(doc.doc_no || tr("Новый", "Новий", "New"))}" disabled>
          </label>
          <label class="ed-fld">${esc(tr("Дата *", "Дата *", "Date *"))}
            <input class="input" type="date" data-hdr="doc_day" value="${esc(doc.doc_day || isoToday())}"${canEdit ? "" : " disabled"}>
          </label>
          <label class="ed-fld">${esc(tr("Организация", "Організація", "Company"))}
            <input class="input" type="text" list="edOrgsDL" data-hdr="org_name" value="${esc(doc.org_name || "")}"${canEdit ? "" : " disabled"}>
          </label>
          <label class="ed-fld">${esc(tr("Подразделение (по умолчанию)", "Підрозділ (за замовч.)", "Default department"))}
            <input class="input" type="text" list="edDeptsDL" data-hdr="default_dept" value="${esc(doc.default_dept || "")}"${canEdit ? "" : " disabled"}>
          </label>
          <label class="ed-fld">${esc(tr("Склад (по умолчанию)", "Склад (за замовч.)", "Default warehouse"))}
            <input class="input" type="text" list="edWhDL" data-hdr="default_warehouse" value="${esc(doc.default_warehouse || "")}"${canEdit ? "" : " disabled"}>
          </label>
          <label class="ed-fld">${esc(tr("Проект (по умолчанию)", "Проєкт (за замовч.)", "Default project"))}
            <input class="input" type="text" list="edProjDL" data-hdr="default_project" value="${esc(doc.default_project || "")}"${canEdit ? "" : " disabled"}>
          </label>
          <label class="ed-fld">${esc(tr("Комментарий / Назначение", "Коментар / Призначення", "Comment"))}
            <input class="input" type="text" maxlength="400" data-hdr="comment" value="${esc(doc.comment || "")}" placeholder="${esc(tr("Общее пояснение по документу…", "Загальне пояснення…", "Optional…"))}"${canEdit ? "" : " disabled"}>
          </label>
        </div>

        <div class="ed-subtabs">
          ${subtabs.map(([k, lbl, cnt, sm, isCred]) => `<button type="button" class="ed-subtab${editTab === k ? " on" : ""}${isCred ? " credit" : ""}" data-st="${k}">${esc(lbl)} <span class="ed-cnt">(${cnt}${sm > 0 ? " · " + fmtMoney(sm) : ""})</span></button>`).join("")}
        </div>

        ${tabBody}

        <div class="ed-bal">
          <div class="ed-bal-nums">
            <div class="ed-bal-it"><small>${esc(tr("Списано по РКО (Кредит)", "Списано по РКО (Кредит)", "Cash RKO (Credit)"))}</small><b class="num" id="edBalRko">${esc(fmtMoney(s.rko))}</b></div>
            <div class="ed-bal-it"><small>${esc(tr("Распределено по вкладкам (Дебет)", "Розподілено по вкладках (Дебет)", "Allocated (Debit)"))}</small><b class="num" id="edBalDeb">${esc(fmtMoney(s.debit))}</b></div>
            <div class="ed-bal-it ${balOk ? "ok" : "warn"}" id="edBalDiffBox"><small>${esc(tr("Разница", "Різниця", "Difference"))}</small><b class="num" id="edBalDiff">${balOk ? "0,00 ₴ ✓" : esc(fmtMoney(s.diff))}</b></div>
          </div>
          <div class="ed-bal-acts">
            ${canEdit ? `<button type="button" class="btn" id="edSaveDraft">${esc(tr("Черновик", "Чернетка", "Save draft"))}</button>
            <button type="button" class="btn btn-primary" id="edPostBtn">✓ ${esc(doc.id && doc.status === "posted" ? tr("Перепровести", "Перепровести", "Re-post") : tr("Провести (РКО + Затраты)", "Провести (РКО + Витрати)", "Post document"))}</button>` : ""}
            ${r.can_edit && doc.id && doc.status === "posted" ? `<button type="button" class="btn btn-danger" id="edCancelBtn">${esc(tr("Отменить документ", "Скасувати документ", "Cancel doc"))}</button>` : ""}
          </div>
        </div>
      </div>`;

      function updateBalUI() {
        const cur = calcSums(doc);
        const ok = Math.abs(cur.diff) < 0.005 && cur.debit > 0;
        const rEl = bodyEl.querySelector("#edBalRko"), dEl = bodyEl.querySelector("#edBalDeb"), fEl = bodyEl.querySelector("#edBalDiff"), fb = bodyEl.querySelector("#edBalDiffBox");
        if (rEl) rEl.textContent = fmtMoney(cur.rko);
        if (dEl) dEl.textContent = fmtMoney(cur.debit);
        if (fEl) fEl.textContent = ok ? "0,00 ₴ ✓" : fmtMoney(cur.diff);
        if (fb) { fb.classList.toggle("ok", ok); fb.classList.toggle("warn", !ok); }
      }

      bodyEl.querySelectorAll("[data-hdr]").forEach((inp) => {
        inp.oninput = () => { doc[inp.dataset.hdr] = inp.value; };
      });
      bodyEl.querySelectorAll("[data-st]").forEach((b) => {
        b.onclick = () => { editTab = b.dataset.st; renderEditor(); };
      });

      const arrMap = { rko: "rko_lines", cost: "cost_lines", goods: "goods_lines", supplier: "supplier_lines", asset: "asset_lines", person: "person_lines" };
      const curArr = doc[arrMap[editTab]];

      const matchBtn = bodyEl.querySelector("#edMatchRko");
      if (matchBtn) matchBtn.onclick = () => {
        const cur = calcSums(doc);
        const firstDesk = desks.find((d) => /кременч/i.test(d.name)) || desks[0];
        if (!doc.rko_lines.length) {
          doc.rko_lines.push({ desk_id: firstDesk ? firstDesk.id : "", desk_name: firstDesk ? firstDesk.name : "", amount: cur.debit, op_kind: "other_out", receiver: "", note: "" });
        } else {
          doc.rko_lines[0].amount = Math.round(cur.debit * 100) / 100;
        }
        renderEditor();
      };

      const addBtn = bodyEl.querySelector("#edAddLine");
      if (addBtn) addBtn.onclick = () => {
        if (editTab === "rko") {
          const firstDesk = desks.find((d) => /кременч/i.test(d.name)) || desks[0];
          const cur = calcSums(doc);
          const rem = Math.max(0, Math.round((cur.debit - cur.rko) * 100) / 100);
          curArr.push({ desk_id: firstDesk ? firstDesk.id : "", desk_name: firstDesk ? firstDesk.name : "", amount: rem, op_kind: "other_out", receiver: "", note: "" });
        } else if (editTab === "cost") {
          curArr.push({ dept: doc.default_dept || "", item: "", nature: "Производственные расходы", analytics: "", project: doc.default_project || "", content: "", counterparty: "", doc_ref: "", amount: 0 });
        } else if (editTab === "goods") {
          curArr.push({ item: "", warehouse: doc.default_warehouse || "", qty: 1, unit: "шт", price: 0, amount: 0, supplier: "" });
        } else if (editTab === "supplier") {
          curArr.push({ supplier: "", contract: "", doc_ref: "", project: doc.default_project || "", content: "", amount: 0 });
        } else if (editTab === "asset") {
          curArr.push({ name: "", dept: doc.default_dept || "", project: doc.default_project || "", cost: 0, useful_months: 36, start_date: doc.doc_day || isoToday(), start_mode: "next_month", note: "" });
        } else {
          curArr.push({ person_name: "", dept: doc.default_dept || "", route: "", item: "", note: "", amount: 0 });
        }
        renderEditor();
      };

      bodyEl.querySelectorAll("[data-del]").forEach((b) => {
        b.onclick = () => { curArr.splice(Number(b.dataset.del), 1); renderEditor(); };
      });

      bodyEl.querySelectorAll(".ed-line").forEach((row) => {
        const idx = Number(row.dataset.i);
        row.querySelectorAll("[data-k]").forEach((inp) => {
          const k = inp.dataset.k;
          if (inp.dataset.search === "cp") wireLiveSearch(inp, "cp", "edCpSearchDL");
          if (inp.dataset.search === "item") wireLiveSearch(inp, "item", "edItemSearchDL");
          const onCh = () => {
            curArr[idx][k] = (inp.type === "number") ? num(inp.value) : inp.value;
            if (editTab === "goods" && (k === "qty" || k === "price")) {
              const autoAmt = Math.round(num(curArr[idx].qty) * num(curArr[idx].price) * 100) / 100;
              curArr[idx].amount = autoAmt;
              const aInp = row.querySelector('[data-k="amount"]');
              if (aInp) aInp.value = autoAmt || "";
            }
            if (editTab === "asset" && (k === "cost" || k === "useful_months")) {
              const m = Math.max(1, Math.min(600, Math.round(num(curArr[idx].useful_months) || 36)));
              const mAmt = Math.round((num(curArr[idx].cost) / m) * 100) / 100;
              const lbl = row.querySelector(`[data-depr-lbl="${idx}"]`);
              if (lbl) lbl.textContent = tr("Амортизация:", "Амортизація:", "Depreciation:") + " " + fmtMoney(mAmt) + " / " + tr("мес.", "міс.", "mo");
            }
            updateBalUI();
          };
          inp.oninput = onCh;
          inp.onchange = onCh;
        });
      });

      async function saveDoc(status) {
        const cur = calcSums(doc);
        if (status === "posted" && cur.debit > 0 && cur.rko === 0 && desks.length) {
          if (!confirm(tr("Вкладка «РКО / Касса» пустая — провести без списания с кассы? (Если нужно списать с кассы, нажмите Отмена и добавьте строку на вкладке «РКО / Касса».)", "Вкладка «РКО / Каса» порожня — провести без списання з каси?", "Cash RKO tab is empty. Post without cash deduction?"))) return;
        } else if (status === "posted" && Math.abs(cur.diff) >= 0.005) {
          if (!confirm(tr("Сумма РКО (", "Сума РКО (", "Cash RKO (") + fmtMoney(cur.rko) + tr(") отличается от суммы вкладок (", ") відрізняється від суми вкладок (", ") differs from debit (") + fmtMoney(cur.debit) + tr("). Всё равно провести?", "). Все одно провести?", "). Post anyway?"))) return;
        }
        const b1 = bodyEl.querySelector("#edPostBtn"), b2 = bodyEl.querySelector("#edSaveDraft");
        if (b1) b1.disabled = true; if (b2) b2.disabled = true;
        try {
          const res = await ctx.Api.rpc("expense_doc_save", { p: { ...doc, status, diff_ok: status === "posted" && Math.abs(cur.diff) >= 0.005 } });
          if (res && res.doc) doc = res.doc;
          ctx.toast(status === "posted"
            ? tr("Документ ", "Документ ", "Document ") + (res.doc_no || "") + tr(" проведён (РКО в Кассе и амортизация обновлены)!", " проведено!", " posted!")
            : tr("Черновик сохранён", "Чернетку збережено", "Draft saved"));
          renderTop();
          renderEditor();
        } catch (e) {
          ctx.toast(errText(e));
          if (b1) b1.disabled = false; if (b2) b2.disabled = false;
        }
      }

      const pd = bodyEl.querySelector("#edPostBtn"), sd = bodyEl.querySelector("#edSaveDraft"), cn = bodyEl.querySelector("#edCancelBtn");
      if (pd) pd.onclick = () => saveDoc("posted");
      if (sd) sd.onclick = () => saveDoc("draft");
      if (cn) cn.onclick = async () => {
        if (!confirm(tr("Отменить документ? Все созданные им РКО в Кассе и записи амортизации тоже будут отменены.", "Скасувати документ? Усі створені ним РКО в Касі й амортизація також будуть скасовані.", "Cancel document and void its RKO & depreciation?"))) return;
        cn.disabled = true;
        try {
          await ctx.Api.rpc("expense_doc_cancel", { p: { id: doc.id } });
          ctx.toast(tr("Документ отменён", "Документ скасовано", "Document cancelled"));
          view = "list";
          load();
        } catch (e) { ctx.toast(errText(e)); cn.disabled = false; }
      };
    }

    function renderAssets() {
      const a = assetsData || {}, tot = a.totals || {}, list = a.assets || [], byDept = a.by_dept || [];
      const r = refs || {};
      bodyEl.innerHTML = `
      <datalist id="edDeptsDL2">${(r.depts || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edProjDL2">${(r.projects || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <datalist id="edAssets1cDL2">${(r.assets_1c || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist>
      <div class="ed-kpis">
        <div class="ed-kpi"><small>${esc(tr("Объектов оборудования", "Об'єктів обладнання", "Active assets"))}</small><b>${tot.count || 0}</b></div>
        <div class="ed-kpi"><small>${esc(tr("Первоначальная стоимость", "Первісна вартість", "Initial cost"))}</small><b class="num">${esc(fmtMoney(tot.initial_cost || 0))}</b></div>
        <div class="ed-kpi acc"><small>${esc(tr("Амортизация за ", "Амортизація за ", "Depreciation for ") + fmtMon(mon, ctx.lang))}</small><b class="num">${esc(fmtMoney(tot.month_depr || 0))}</b></div>
        <div class="ed-kpi ok"><small>${esc(tr("Остаточная стоимость", "Залишкова вартість", "Residual value"))}</small><b class="num">${esc(fmtMoney(tot.residual || 0))}</b></div>
      </div>
      ${byDept.length ? `<div class="ed-dept-chips">${byDept.map((x) => `<span class="ed-dept-chip">${esc(x.dept)} (${x.count}): <b class="num">${esc(fmtMoney(x.month_depr))} / ${esc(tr("мес.", "міс.", "mo"))}</b></span>`).join("")}</div>` : ""}
      ${a.can_edit ? `<details class="ed-card">
        <summary><b>+ ${esc(tr("Внести уже имеющееся оборудование (для расчёта амортизации)", "Внести наявне обладнання (для розрахунку амортизації)", "Add existing equipment manually"))}</b></summary>
        <form class="ed-hdr-grid" id="edAssetAddForm">
          <label class="ed-fld">${esc(tr("Название оборудования *", "Назва обладнання *", "Equipment name *"))}
            <input class="input" type="text" name="name" list="edAssets1cDL2" required maxlength="200">
          </label>
          <label class="ed-fld">${esc(tr("Подразделение / Цех", "Підрозділ / Цех", "Department"))}
            <input class="input" type="text" name="dept" list="edDeptsDL2" maxlength="160">
          </label>
          <label class="ed-fld">${esc(tr("Проект", "Проєкт", "Project"))}
            <input class="input" type="text" name="project" list="edProjDL2" maxlength="160">
          </label>
          <label class="ed-fld">${esc(tr("Стоимость, ₴ *", "Вартість, ₴ *", "Cost, ₴ *"))}
            <input class="input num" type="number" step="0.01" min="0" name="initial_cost" required>
          </label>
          <label class="ed-fld">${esc(tr("Срок службы (мес.) *", "Строк служби (міс.) *", "Useful months *"))}
            <input class="input num" type="number" step="1" min="1" max="600" name="useful_months" value="36" required>
          </label>
          <label class="ed-fld">${esc(tr("Дата ввода", "Дата введення", "Start date"))}
            <input class="input" type="date" name="start_date" value="${esc(isoToday())}">
          </label>
          <label class="ed-fld">${esc(tr("Начисление с…", "Нарахування з…", "Start from…"))}
            <select class="select input" name="start_mode">
              <option value="next_month">${esc(tr("Со следующего месяца", "З наступного місяця", "Next month"))}</option>
              <option value="same_month">${esc(tr("С месяца ввода", "З місяця введення", "Same month"))}</option>
            </select>
          </label>
          <div class="ed-fld"><span>&nbsp;</span><button type="submit" class="btn btn-primary">+ ${esc(tr("Добавить в реестр", "Додати в реєстр", "Add asset"))}</button></div>
        </form>
      </details>` : ""}
      <div class="ed-tbl-wrap">
        <table class="ed-tbl">
          <thead><tr>
            <th>${esc(tr("Оборудование", "Обладнання", "Equipment"))}</th>
            <th>${esc(tr("Подразделение / Проект", "Підрозділ / Проєкт", "Dept / Project"))}</th>
            <th>${esc(tr("Ввод / Срок", "Введення / Строк", "Start / Life"))}</th>
            <th class="num">${esc(tr("Стоимость", "Вартість", "Cost"))}</th>
            <th class="num">${esc(tr("За этот мес.", "За цей міс.", "This month"))}</th>
            <th class="num">${esc(tr("Накоплено", "Накопичено", "Accumulated"))}</th>
            <th class="num">${esc(tr("Остаток", "Залишок", "Residual"))}</th>
          </tr></thead>
          <tbody>
            ${list.map((x) => `<tr>
              <td><b>${esc(x.name)}</b>${x.doc_no ? ` <span class="ed-pill">${esc(x.doc_no)}</span>` : ""}${x.note ? `<div class="ed-hint">${esc(x.note)}</div>` : ""}</td>
              <td>${esc(x.dept || "—")}${x.project ? `<div class="ed-hint">${esc(x.project)}</div>` : ""}</td>
              <td>${esc(fmtDay(x.start_date))} · ${x.useful_months} ${esc(tr("мес.", "міс.", "mo"))}<div class="ed-hint">${esc(tr("осталось", "залишилось", "left"))} ${x.months_left} ${esc(tr("мес.", "міс.", "mo"))}</div></td>
              <td class="num">${esc(fmtMoney(x.initial_cost))}</td>
              <td class="num"><b>${esc(fmtMoney(x.month_depr))}</b></td>
              <td class="num">${esc(fmtMoney(x.accum_depr))}</td>
              <td class="num">${esc(fmtMoney(x.residual))}</td>
            </tr>`).join("") || `<tr><td colspan="7" class="wd-empty">${esc(tr("В реестре пока нет оборудования. Добавьте его через вкладку «🏭 Оборудование / ОС» в Универсальном расходе или кнопкой выше.", "У реєстрі поки немає обладнання.", "No equipment yet."))}</td></tr>`}
          </tbody>
        </table>
      </div>`;

      const af = bodyEl.querySelector("#edAssetAddForm");
      if (af) af.onsubmit = async (ev) => {
        ev.preventDefault();
        const b = af.querySelector("button[type=submit]"); b.disabled = true;
        try {
          const r2 = await ctx.Api.rpc("fixed_asset_save", {
            p: {
              name: af.elements.name.value,
              dept: af.elements.dept.value,
              project: af.elements.project.value,
              initial_cost: num(af.elements.initial_cost.value),
              useful_months: Math.round(num(af.elements.useful_months.value)) || 36,
              start_date: af.elements.start_date.value,
              start_mode: af.elements.start_mode.value
            }
          });
          ctx.toast(tr("Оборудование добавлено · амортизация ", "Обладнання додано · амортизація ", "Asset added · ") + fmtMoney(r2.monthly_depr) + "/" + tr("мес.", "міс.", "mo"));
          load();
        } catch (e) { ctx.toast(errText(e)); b.disabled = false; }
      };
    }

    async function load() {
      if (!refs) {
        try { refs = await ctx.Api.rpc("expense_doc_refs"); } catch (_) { refs = {}; }
      }
      if (!bodyEl.isConnected) return;
      renderTop();
      if (view === "edit") {
        renderEditor();
        return;
      }
      const v0 = view, m0 = mon, late = () => !bodyEl.isConnected || view !== v0 || mon !== m0;   // пока грузилось, человек ушёл в документ или другой месяц
      bodyEl.innerHTML = `<div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
      try {
        if (view === "assets") {
          assetsData = await ctx.Api.rpc("fixed_assets_report", { p: { month: mon + "-01" } });
          if (late()) return;
          renderAssets();
        } else {
          listData = await ctx.Api.rpc("expense_docs_list", { p: { month: mon + "-01", all: showAll } });
          if (late()) return;
          renderList();
        }
      } catch (e) {
        if (late()) return;
        bodyEl.innerHTML = `<div class="card wd-empty">${esc(errText(e))}</div>`;
      }
    }

    main.adFresh = { run: () => load(), dirty: () => view === "edit" };
    return load();
  };
})();
