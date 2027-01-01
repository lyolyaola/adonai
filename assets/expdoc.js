/* Универсальный расход и амортизация (assets/expdoc.js):
   Одновременный документ «Кредит + Дебет» без подотчётника:
   - Вкладка 1: 💵 РКО / Касса (создаёт реальные расходные операции в Кассе прямо из документа)
   - Вкладка 2: 🧾 Затраты и услуги (подразделение/машина, статья, характер, номенкл. группа, проект)
   - Вкладка 3: 📦 Товары (номенклатура, склад, кол-во, цена, сумма)
   - Вкладка 4: 🤝 Оплата поставщику (поставщик, договор/документ, проект, сумма)
   - Вкладка 5: 🏭 Оборудование и амортизация (авто-расчёт амортизации и реестр ОС)
   - Вкладка 6: 👤 Физлица / Выплаты (грузчики, мастера, подмены, разовые выплаты)
   Плюс отдельная вкладка «🏭 Оборудование и амортизация» с расчётом по месяцам, правкой ОС и печатной формой документа.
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
  function newUuid() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
    const b = new Uint8Array(16);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  window.adonaiExpDoc = async function (main, ctx) {
    const tr = trOf(ctx.lang), esc = ctx.esc;
    const go = window.donaiGo && window.donaiGo("expdoc");   // Donai: «Открыть» нужную вкладку
    let view = go && go.tab === "assets" ? "assets" : "list";   // list | edit | assets
    let mon = isoToday().slice(0, 7);
    let showAll = false;
    let refs = null;
    let listData = null;
    let assetsData = null;
    let onecCfg = null;
    let editTab = "rko"; // rko | cost | goods | supplier | asset | person
    let doc = null;
    let editAssetId = null;
    let searchTimers = {};

    const unclearText = () => tr("Касс несколько: впишите в каждой строке кассы, кому выданы деньги, или сделайте отдельный документ на каждую кассу.", "Кас кілька: впишіть у кожному рядку каси, кому видано гроші, або зробіть окремий документ на кожну касу.", "Several cash desks: enter the receiver in every cash line, or use a separate document per desk.");
    function errText(e) {
      const m = String(e && e.message || e || "");
      if (m.includes("bad_desk")) return tr("Выберите кассу в каждой строке РКО.", "Оберіть касу в кожному рядку РКО.", "Select a cash desk for every cash line.");
      if (m.includes("empty_doc")) return tr("Добавьте хотя бы одну строку с суммой.", "Додайте хоча б один рядок із сумою.", "Add at least one line with an amount.");
      if (m.includes("desk_1c")) return tr("Эту кассу сейчас ведёт один-эс: внесите ордер там, сюда он придёт сам.", "Цю касу зараз веде один-ес: внесіть ордер там, сюди він прийде сам.", "This desk is still kept in 1C: enter the order there.");
      if (m.includes("bad_time")) return tr("Проверьте дату: будущим днём провести нельзя.", "Перевірте дату: майбутнім днем провести не можна.", "Check the date: it cannot be in the future.");
      if (m.includes("cancelled")) return tr("Документ отменён. Создайте новый.", "Документ скасовано. Створіть новий.", "The document is cancelled. Create a new one.");
      if (m.includes("need_key")) return tr("Обновите страницу и внесите документ ещё раз.", "Оновіть сторінку і внесіть документ ще раз.", "Reload the page and enter the document again.");
      if (/\bdiff\b/.test(m)) return diffText();
      if (m.includes("unclear_receiver")) return unclearText();
      if (m.includes("need_receiver")) return tr("Впишите, кому выданы деньги: поставщика и человека в каждой строке.", "Впишіть, кому видано гроші: постачальника й людину в кожному рядку.", "Enter who received the money in every supplier and people line.");
      if (m.includes("bad_name")) return tr("Укажите название оборудования.", "Вкажіть назву обладнання.", "Enter equipment name.");
      if (m.includes("not_allowed")) return tr("Недостаточно прав для изменения.", "Недостатньо прав для змін.", "Not allowed.");
      return tr("Не получилось сохранить. Проверьте связь.", "Не вийшло зберегти. Перевірте зв'язок.", "Failed to save.");
    }

    const diffText = () => tr("Сумма РКО не равна сумме вкладок. Исправьте суммы или нажмите «Выровнять РКО».", "Сума РКО не дорівнює сумі вкладок. Виправте суми або натисніть «Вирівняти РКО».", "Cash and tab totals differ. Fix them or press “Match RKO”.");

    function pickDefaultDesk() {
      const ds = (refs && refs.desks) || [];
      if (!ds.length) return null;
      return ds.find((d) => d.ledger_mode === "adonai")
        || ds.find((d) => /кременч/i.test(d.name))
        || ds[0];
    }

    function emptyDoc() {
      const firstDesk = pickDefaultDesk();
      return {
        id: null,
        key: newUuid(),   // повтор того же нажатия второй документ не создаёт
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

    function cloneDocAsNew(src) {
      const strip = (arr, dropKeys) => (Array.isArray(arr) ? arr : []).map((x) => {
        const o = { ...x };
        dropKeys.forEach((k) => { delete o[k]; });
        return o;
      });
      return {
        id: null,
        key: newUuid(),
        doc_no: tr("Новый (копия)", "Новий (копія)", "New (copy)"),
        doc_day: isoToday(),
        org_name: src.org_name || "",
        default_dept: src.default_dept || "",
        default_warehouse: src.default_warehouse || "",
        default_project: src.default_project || "",
        comment: src.comment || "",
        status: "draft",
        rko_lines: strip(src.rko_lines, ["cash_op_id", "cash_wait_id", "cash_mode", "wait_status", "wait_op_id", "wait_onec_no", "wait_matched_at", "contract", "doc_ref", "dept"]),
        cost_lines: strip(src.cost_lines, []),
        goods_lines: strip(src.goods_lines, []),
        supplier_lines: strip(src.supplier_lines, []),
        asset_lines: strip(src.asset_lines, ["asset_id"]).map((a) => ({ ...a, start_date: isoToday() })),
        person_lines: strip(src.person_lines, [])
      };
    }

    // кому и сколько выдаст касса: одна выдача — один ордер. Те же правила, что на сервере (app_private.expdoc_cash_plan)
    function cashPlan(d) {
      const c = (v) => Math.round(Math.max(0, num(v)) * 100), t = (v) => String(v || "").trim(), lo = (v) => t(v).toLowerCase();
      const L = [], G = [], R = [];
      (d.rko_lines || []).forEach((x) => {
        const a = c(x.amount); if (!a) return;
        const auto = !!x.auto;
        L.push({ ...x, note: t(x.note), auto, own: t(x.receiver), own2: auto ? (x.op_kind || "") + "|" + t(x.op_kind === "salary" ? x.dept : x.contract) : null, receiver: t(auto ? x.via : x.receiver), op_kind: auto ? "other_out" : (x.op_kind || "other_out"), left: a });
      });
      const add = (kind, name, key2, contract, amount) => {
        const a = c(amount); if (!a) return;
        const k = JSON.stringify([kind, lo(name), lo(key2)]), g = G.find((o) => o.k === k);
        if (g) g.left += a; else G.push({ k, kind, name: t(name), key2: t(key2), contract: t(contract), left: a });
      };
      (d.supplier_lines || []).forEach((x) => add("supplier", x.supplier, x.contract, x.contract, x.amount));
      (d.person_lines || []).forEach((x) => add("salary", x.person_name, x.dept || d.default_dept, "", x.amount));
      const fit = [
        (l, g) => l.own && lo(l.own) === lo(g.name) && l.own2 !== null && lo(l.own2) === lo(g.kind + "|" + g.key2), (l, g) => l.own && lo(l.own) === lo(g.name),
        (l, g) => !l.receiver && l.op_kind === g.kind, (l) => !l.receiver && l.auto, (l, g) => !l.receiver && l.left === g.left, (l) => !l.receiver, () => true];
      fit.forEach((ok) => L.forEach((l, i) => G.forEach((g, j) => {
        if (!l.left || !g.left || !ok(l, g)) return;
        const a = Math.min(l.left, g.left); l.left -= a; g.left -= a;
        const was = R.find((o) => o.g === j && o.desk_id === l.desk_id);
        if (was) was.cents += a; else R.push({ ...l, i, g: j, cents: a, op_kind: g.kind, receiver: g.name, contract: g.contract });
      })));
      L.forEach((l, i) => {
        if (!l.left) return;
        const was = l.auto && R.find((o) => o.g === 1e6 && o.desk_id === l.desk_id && o.note === l.note && o.receiver === l.receiver && o.op_kind === "other_out");
        if (was) was.cents += l.left; else R.push({ ...l, i, g: 1e6, cents: l.left, contract: "" });
      });
      return R.sort((a, b) => a.i - b.i || a.g - b.g).map((x) => ({ ...x, amount: x.cents / 100 }));
    }

    // касс несколько, и по вписанному нельзя понять, из какой кому выдали; те же пять шагов, что app_private.expdoc_cash_unclear на сервере
    function cashUnclear(d) {
      const c = (v) => Math.round(Math.max(0, num(v)) * 100), lo = (v) => String(v || "").trim().toLowerCase(), key = (...a) => JSON.stringify(a);
      const L = (d.rko_lines || []).map((x) => {
        const nm = lo(x.receiver), free = !lo(x.auto ? x.via : x.receiver), kind = x.op_kind || "other_out";
        return { desk: x.desk_id, left: c(x.amount), k: [x.auto && nm ? key(nm, kind, lo(kind === "salary" ? x.dept : x.contract)) : null, nm || null, free && !x.auto ? kind : null, free ? "*" : null, "*"] };
      }), G = [];
      const add = (kind, name, key2, amount) => {
        const k = key(lo(name), kind, lo(key2)), g = G.find((o) => o.k[0] === k);
        if (g) g.left += c(amount); else G.push({ left: c(amount), k: [k, lo(name), kind, "*", "*"] });
      };
      (d.supplier_lines || []).forEach((x) => add("supplier", x.supplier, x.contract, x.amount));
      (d.person_lines || []).forEach((x) => add("salary", x.person_name, x.dept || d.default_dept, x.amount));
      const sum = (a) => a.reduce((t, o) => t + o.left, 0), desks = (a) => new Set(a.map((o) => o.desk)).size;
      for (let s = 0; s < 5; s++) {
        const l = L.filter((o) => o.left), g = G.filter((o) => o.left);
        if (desks(l) <= 1 || !g.length) return false;
        for (const k of new Set(l.map((o) => o.k[s]))) {
          const ll = l.filter((o) => o.k[s] === k), gg = k === null ? [] : g.filter((o) => o.k[s] === k); if (!gg.length) continue;
          const have = sum(ll), need = sum(gg);
          if (!(desks(ll) === 1 && (gg.length === 1 || have >= need)) && !(gg.length === 1 && have <= need)) return true;
          ll.forEach((x) => gg.forEach((y) => { const a = Math.min(x.left, y.left); x.left -= a; y.left -= a; }));
        }
      }
      return false;
    }

    function buildClientPacket(d, desks) {
      const s = calcSums(d);
      const out = [];
      const deskBy = (id) => (desks || []).find((k) => k.id === id);
      const unclear = cashUnclear(d);
      if (unclear) out.push({ title: tr("РКО: непонятно, из какой кассы кому выдали", "РКО: незрозуміло, з якої каси кому видали", "Cash RKO: unclear which desk paid whom"), summary: unclearText(), amount: s.rko });
      (unclear ? [] : cashPlan(d)).forEach((ln) => {
        const amt = ln.amount;
        const dk = deskBy(ln.desk_id), was = (d.rko_lines || []).find((x) => x.desk_id === ln.desk_id && x.receiver === ln.receiver && num(x.amount) === amt) || {};
        const mode = was.cash_mode || (dk && dk.ledger_mode === "1c" ? "wait_1c" : "adonai");
        out.push({
          title: ln.op_kind === "supplier" ? tr("РКО: оплата поставщику", "РКО: оплата постачальнику", "Cash RKO: supplier payment")
            : ln.op_kind === "salary" ? tr("РКО: выплата человеку", "РКО: виплата людині", "Cash RKO: payout to a person")
            : tr("Расходный кассовый ордер (РКО)", "Видатковий касовий ордер (РКО)", "Cash RKO"),
          summary: [dk ? dk.name : ln.desk_name, ln.receiver, ln.contract, mode === "wait_1c"
            ? (was.wait_status === "paired" ? tr("Слит с 1С", "Злитий з 1С", "Paired with 1C") : tr("Ждёт 1С (сольётся сам)", "Чекає 1С (зіллється сам)", "Waits for 1C"))
            : tr("Касса Адоная", "Каса Адоная", "Adonai Cash")].filter(Boolean).join(" · "),
          amount: amt
        });
      });
      const cCnt = (d.cost_lines || []).filter((x) => num(x.amount) > 0).length;
      const gCnt = (d.goods_lines || []).filter((x) => num(x.amount) > 0).length;
      if (cCnt > 0 || gCnt > 0) {
        out.push({
          title: cCnt > 0 && gCnt > 0
            ? tr("Поступление товаров и услуг", "Надходження товарів і послуг", "Goods & Services Receipt")
            : gCnt > 0 ? tr("Поступление товаров", "Надходження товарів", "Goods Receipt")
            : tr("Поступление услуг и затрат", "Надходження послуг і витрат", "Services & Costs Receipt"),
          summary: [cCnt ? tr("услуг/затрат: ", "послуг/витрат: ", "services: ") + cCnt : "", gCnt ? tr("товаров: ", "товарів: ", "goods: ") + gCnt : "", d.default_dept, d.default_project].filter(Boolean).join(" · "),
          amount: Math.round((s.cost + s.goods) * 100) / 100
        });
      }
      const aCnt = (d.asset_lines || []).filter((x) => num(x.cost) > 0).length;
      if (aCnt > 0) {
        out.push({
          title: tr("Поступление оборудования", "Надходження обладнання", "Equipment receipt"),
          summary: tr("позиций: ", "позицій: ", "items: ") + aCnt + (d.default_dept ? " · " + d.default_dept : ""),
          amount: s.asset
        });
        out.push({
          title: tr("Ввод в эксплуатацию ОС (амортизация)", "Введення в експлуатацію ОЗ (амортизація)", "Fixed asset put in use"),
          summary: tr("Линейная амортизация по ", "Лінійна амортизація по ", "Linear depreciation for ") + aCnt + tr(" поз.", " поз.", " items"),
          amount: s.asset
        });
      }
      return out;
    }

    function calcSums(d) {
      const sum = (arr, k = "amount") => (arr || []).reduce((s, x) => s + Math.round(Math.max(0, num(x[k])) * 100), 0) / 100;   // копейки в каждой строке, как на сервере
      const rko = sum(d.rko_lines);
      const cost = sum(d.cost_lines);
      const goods = sum(d.goods_lines);
      const sup = sum(d.supplier_lines);
      const asset = sum(d.asset_lines, "cost");
      const pers = sum(d.person_lines);
      const debit = Math.round((cost + goods + sup + asset + pers) * 100) / 100;
      return { rko, cost, goods, sup, asset, pers, debit, diff: Math.round((rko - debit) * 100) / 100 };
    }

    function matchRkoToDebit() {
      const cur = calcSums(doc);
      const firstDesk = pickDefaultDesk();
      if (!doc.rko_lines.length) {
        doc.rko_lines.push({ desk_id: firstDesk ? firstDesk.id : "", desk_name: firstDesk ? firstDesk.name : "", amount: cur.debit, op_kind: "other_out", receiver: "", note: "" });
      } else if (doc.rko_lines.length === 1) {
        doc.rko_lines[0].amount = cur.debit;
      } else {
        const last = doc.rko_lines.length - 1;
        const otherSum = doc.rko_lines.slice(0, last).reduce((s, x) => s + Math.round(Math.max(0, num(x.amount)) * 100), 0) / 100;
        const rem = Math.round((cur.debit - otherSum) * 100) / 100;
        if (rem >= 0) {
          doc.rko_lines[last].amount = rem;
        } else {
          doc.rko_lines[0].amount = cur.debit;
          for (let i = 1; i < doc.rko_lines.length; i++) doc.rko_lines[i].amount = 0;
        }
      }
      renderEditor();
    }

    async function openDocById(id) {
      try {
        const loaded = await ctx.Api.rpc("expense_doc_get", { p: { id: Number(id) } });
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
        ["assets", "🏭 " + tr("Оборудование и амортизация", "Обладнання та амортизація", "Equipment & Amortization")],
        ["onec", "🔄 " + tr("Обмен с 1С", "Обмін з 1С", "1C Sync")]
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
      } else if (view === "onec") {
        headActs.innerHTML = `<button type="button" class="btn" id="edBackList">← ${esc(tr("К журналу", "До журналу", "Back to log"))}</button>`;
        headActs.querySelector("#edBackList").onclick = () => { view = "list"; load(); };
      } else {
        headActs.innerHTML = `
          ${refs && refs.can_edit && doc && doc.id ? `<button type="button" class="btn" id="edCopyDoc">📋 ${esc(tr("Копировать", "Копіювати", "Copy"))}</button>` : ""}
          <button type="button" class="btn" id="edPrintDoc">🖨 ${esc(tr("Печать", "Друк", "Print"))}</button>
          <button type="button" class="btn" id="edBackList">← ${esc(tr("К журналу", "До журналу", "Back to log"))}</button>`;
        headActs.querySelector("#edBackList").onclick = () => { view = "list"; load(); };
        headActs.querySelector("#edPrintDoc").onclick = () => window.print();
        const cp = headActs.querySelector("#edCopyDoc");
        if (cp) cp.onclick = () => {
          doc = cloneDocAsNew(doc);
          ctx.toast(tr("Создана копия документа — проверьте дату и суммы", "Створено копію документа — перевірте дату й суми", "Copy created — review date & amounts"));
          renderTop();
          renderEditor();
        };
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

    function renderPrintHtml(d, s, desks) {
      const deskName = (id, fb) => { const x = (desks || []).find((k) => k.id === id); return (x && x.name) || fb || "—"; };
      const stLbl = d.status === "posted" ? tr("Проведён", "Проведено", "Posted") : d.status === "cancelled" ? tr("Отменён", "Скасовано", "Cancelled") : tr("Черновик", "Чернетка", "Draft");
      return `<div class="ed-print-only">
        <h2>${esc(tr("Универсальный расход", "Універсальний видаток", "Universal Expense"))} ${esc(d.doc_no || "")} ${esc(tr("от", "від", "of"))} ${esc(fmtDay(d.doc_day))} (${esc(stLbl)})</h2>
        <div class="ed-print-meta">
          ${d.org_name ? `<b>${esc(tr("Организация:", "Організація:", "Company:"))}</b> ${esc(d.org_name)} · ` : ""}
          ${d.default_dept ? `<b>${esc(tr("Подразделение:", "Підрозділ:", "Department:"))}</b> ${esc(d.default_dept)} · ` : ""}
          ${d.default_project ? `<b>${esc(tr("Проект:", "Проєкт:", "Project:"))}</b> ${esc(d.default_project)} · ` : ""}
          ${d.comment ? `<div><b>${esc(tr("Комментарий:", "Коментар:", "Comment:"))}</b> ${esc(d.comment)}</div>` : ""}
        </div>
        ${d.rko_lines.length ? `<div class="ed-print-sec"><h4>${esc(tr("1. Списано по РКО / Касса (Кредит)", "1. Списано по РКО / Каса (Кредит)", "1. Cash RKO (Credit)"))}</h4>
          <table class="ed-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Касса", "Каса", "Desk"))}</th><th>${esc(tr("Кому / Пояснение", "Кому / Пояснення", "Receiver"))}</th><th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th></tr></thead>
          <tbody>${d.rko_lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(deskName(x.desk_id, x.desk_name))}</td><td>${esc(x.receiver || x.note || "—")}</td><td class="num">${esc(fmtMoney(x.amount))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${d.cost_lines.length ? `<div class="ed-print-sec"><h4>${esc(tr("Затраты и услуги", "Витрати та послуги", "Costs & services"))}</h4>
          <table class="ed-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Подразделение", "Підрозділ", "Dept"))}</th><th>${esc(tr("Статья / Группа", "Стаття / Група", "Item"))}</th><th>${esc(tr("Содержание", "Зміст", "Details"))}</th><th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th></tr></thead>
          <tbody>${d.cost_lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.dept || d.default_dept || "—")}</td><td>${esc([x.item, x.analytics, x.project].filter(Boolean).join(" · ") || "—")}</td><td>${esc(x.content || "—")}${x.counterparty ? ` (${esc(x.counterparty)})` : ""}</td><td class="num">${esc(fmtMoney(x.amount))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${d.goods_lines.length ? `<div class="ed-print-sec"><h4>${esc(tr("Товары на склад", "Товари на склад", "Goods"))}</h4>
          <table class="ed-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Товар", "Товар", "Item"))}</th><th>${esc(tr("Склад", "Склад", "Warehouse"))}</th><th class="num">${esc(tr("Кол-во", "К-сть", "Qty"))}</th><th class="num">${esc(tr("Цена", "Ціна", "Price"))}</th><th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th></tr></thead>
          <tbody>${d.goods_lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.item || "—")}</td><td>${esc(x.warehouse || d.default_warehouse || "—")}</td><td class="num">${esc(x.qty)} ${esc(x.unit || "")}</td><td class="num">${esc(fmtMoney(x.price))}</td><td class="num">${esc(fmtMoney(x.amount))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${d.supplier_lines.length ? `<div class="ed-print-sec"><h4>${esc(tr("Оплата поставщикам", "Оплата постачальникам", "Supplier payments"))}</h4>
          <table class="ed-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Поставщик", "Постачальник", "Supplier"))}</th><th>${esc(tr("Документ / Содержание", "Документ / Зміст", "Reference"))}</th><th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th></tr></thead>
          <tbody>${d.supplier_lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.supplier || "—")}</td><td>${esc([x.contract, x.doc_ref, x.content, x.project].filter(Boolean).join(" · ") || "—")}</td><td class="num">${esc(fmtMoney(x.amount))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${d.asset_lines.length ? `<div class="ed-print-sec"><h4>${esc(tr("Оборудование и амортизация", "Обладнання та амортизація", "Equipment & depreciation"))}</h4>
          <table class="ed-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Оборудование", "Обладнання", "Asset"))}</th><th>${esc(tr("Подразделение", "Підрозділ", "Dept"))}</th><th>${esc(tr("Срок / Ввод", "Строк / Введення", "Life"))}</th><th class="num">${esc(tr("В мес.", "В міс.", "Monthly"))}</th><th class="num">${esc(tr("Стоимость", "Вартість", "Cost"))}</th></tr></thead>
          <tbody>${d.asset_lines.map((x, i) => {
            const mm = Math.max(1, Math.round(num(x.useful_months) || 36));
            return `<tr><td>${i + 1}</td><td>${esc(x.name || "—")}</td><td>${esc(x.dept || d.default_dept || "—")}</td><td>${mm} ${esc(tr("мес.", "міс.", "mo"))} · ${esc(fmtDay(x.start_date || d.doc_day))}</td><td class="num">${esc(fmtMoney(num(x.cost) / mm))}</td><td class="num">${esc(fmtMoney(x.cost))}</td></tr>`;
          }).join("")}</tbody></table></div>` : ""}
        ${d.person_lines.length ? `<div class="ed-print-sec"><h4>${esc(tr("Выплаты физлицам", "Виплати фізособам", "Person payouts"))}</h4>
          <table class="ed-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Физлицо", "Фізособа", "Person"))}</th><th>${esc(tr("Подразделение / Маршрут / Статья", "Підрозділ / Маршрут / Стаття", "Details"))}</th><th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th></tr></thead>
          <tbody>${d.person_lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.person_name || "—")}</td><td>${esc([x.dept || d.default_dept, x.route, x.item, x.note].filter(Boolean).join(" · ") || "—")}</td><td class="num">${esc(fmtMoney(x.amount))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        <div class="ed-print-sec"><b>${esc(tr("ИТОГО РКО (Кредит):", "РАЗОМ РКО (Кредит):", "Total Cash RKO:"))} ${esc(fmtMoney(s.rko))} · ${esc(tr("ИТОГО Дебет:", "РАЗОМ Дебет:", "Total Debit:"))} ${esc(fmtMoney(s.debit))} · ${esc(tr("Разница:", "Різниця:", "Diff:"))} ${esc(fmtMoney(s.diff))}</b></div>
        <div class="ed-print-signs">
          <div class="ed-print-sign">${esc(tr("Составил(а)", "Склав(ла)", "Prepared by"))}</div>
          <div class="ed-print-sign">${esc(tr("Кассир", "Касир", "Cashier"))}</div>
          <div class="ed-print-sign">${esc(tr("Утвердил(а)", "Затвердив(ла)", "Approved by"))}</div>
        </div>
      </div>`;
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
            <th>${esc(tr("Статус / 1С", "Статус / 1С", "Status / 1C"))}</th>
            <th>${esc(tr("Подразделение / Комментарий", "Підрозділ / Коментар", "Department / Note"))}</th>
            <th>${esc(tr("Вкладки", "Вкладки", "Tabs"))}</th>
            <th class="num">${esc(tr("РКО (Кредит)", "РКО (Кредит)", "Cash out"))}</th>
            <th class="num">${esc(tr("Дебет", "Дебет", "Allocated"))}</th>
          </tr></thead>
          <tbody>
            ${docs.map((x) => {
              const stLbl = x.status === "posted" ? tr("Проведён", "Проведено", "Posted") : x.status === "draft" ? tr("Черновик", "Чернетка", "Draft") : tr("Отменён", "Скасовано", "Cancelled");
              const extraSt = [];
              if (x.status === "posted") {
                if (x.wait_cnt > 0) extraSt.push(`<span class="ed-badge wait1c">⏳ ${esc(tr("Ждёт 1С", "Чекає 1С", "Waits 1C"))}</span>`);
                else if (x.paired_cnt > 0) extraSt.push(`<span class="ed-badge paired">🔗 ${esc(tr("Слит с 1С", "Злитий з 1С", "Paired 1C"))}</span>`);
                if (x.outbox_status === "ok" || x.outbox_status === "draft") {
                  extraSt.push(`<span class="ed-badge paired">✓ ${esc(x.outbox_status === "draft" ? tr("В 1С (черновик)", "У 1С (чернетка)", "In 1C draft") : tr("В 1С", "У 1С", "In 1C"))}</span>`);
                } else if (x.outbox_status === "err") {
                  extraSt.push(`<span class="ed-badge cancelled">! ${esc(tr("Ошибка 1С", "Помилка 1С", "1C error"))}</span>`);
                } else if (x.packet_count > 0) {
                  extraSt.push(`<span class="ed-badge pkt">📦 ${esc(tr("Пакет 1С:", "Пакет 1С:", "1C:"))} ${x.packet_count}</span>`);
                }
              }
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
                <td><div class="ed-st-stack"><span class="ed-badge ${esc(x.status)}">${esc(stLbl)}</span>${extraSt.join("")}</div></td>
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
        trEl.onclick = () => openDocById(trEl.dataset.openDoc);
      });
    }

    function renderEditor() {
      if (!doc) doc = emptyDoc();
      const r = refs || {};
      const canEdit = !!r.can_edit && doc.status !== "cancelled";
      const s = calcSums(doc);
      const desks = r.desks || [];
      const has1cRko = doc.rko_lines.some((ln) => {
        const dk = desks.find((d) => d.id === ln.desk_id);
        return dk && dk.ledger_mode === "1c" && num(ln.amount) > 0;
      });
      const allDesks1c = desks.length > 0 && desks.every((d) => d.ledger_mode === "1c");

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
        ${(has1cRko || allDesks1c) ? `<div class="ed-1c-warn">⏳ ${esc(tr("Режим «Ждёт 1С» включён: выбранная касса сейчас ведётся в 1С, поэтому при проведении РКО автоматически встанет в «Кассу» со статусом «Ждёт 1С» и сам сольётся с ордером из 1С — остаток кассы не задвоится. Когда переведёте кассу на Адонай, деньги начнут списываться сразу.", "Режим «Чекає 1С» увімкнено: обрана каса зараз ведеться в 1С, тому при проведенні РКО автоматично стане в «Касу» зі статусом «Чекає 1С» і сам зіллється з ордером із 1С — залишок каси не задвоїться.", "Wait 1C mode active: RKO for a 1C desk will wait in Cash and auto-merge with the 1C order without duplicating balance."))}</div>` : ""}
        <div class="ed-lines-bar">
          <div class="ed-hint">${esc(tr("Прямо здесь создаются расходные кассовые ордера (РКО): человек заполняет один документ, а касса и пакет для 1С обновляются сами.", "Прямо тут створюються видаткові касові ордери (РКО): людина заповнює один документ, а каса й пакет для 1С оновлюються самі.", "Create cash RKO outflows directly here; one document updates Cash and 1C packet automatically."))}</div>
          <div class="ed-head-acts">
            ${canEdit ? `<button type="button" class="btn" id="edMatchRko">= ${esc(tr("Сделать РКО на сумму вкладок", "Зробити РКО на суму вкладок", "Match debit total"))} (<span id="edMatchVal">${esc(fmtMoney(s.debit))}</span>)</button>
            <button type="button" class="btn btn-primary" id="edAddLine">+ ${esc(tr("Добавить РКО", "Додати РКО", "Add RKO"))}</button>` : ""}
          </div>
        </div>
        <div class="ed-lines">
          ${doc.rko_lines.map((ln, i) => {
            const lineSt = ln.wait_status === "paired"
              ? ` · <span class="ed-badge paired">🔗 ${esc(tr("Слит с 1С", "Злитий з 1С", "Paired 1C"))}${ln.wait_onec_no ? " · " + esc(ln.wait_onec_no) : ""}</span>`
              : ln.cash_wait_id
                ? ` · <span class="ed-badge wait1c">⏳ ${esc(tr("Ждёт 1С", "Чекає 1С", "Waits 1C"))} #${ln.cash_wait_id}</span>`
                : ln.cash_op_id
                  ? ` · <span class="ed-badge paired">✓ ${esc(tr("Проведено в Кассе", "Проведено в Касі", "In Cash"))} #${ln.cash_op_id}</span>`
                  : "";
            return `<div class="ed-line" data-i="${i}">
            <div class="ed-line-top">
              <span><b>РКО #${i + 1}</b>${lineSt}</span>
              ${canEdit ? `<button type="button" class="link-btn" data-del="${i}">✕ ${esc(tr("Убрать", "Прибрати", "Remove"))}</button>` : ""}
            </div>
            <div class="ed-line-grid">
              <label class="ed-fld">${esc(tr("Касса *", "Каса *", "Cash desk *"))}
                <select class="select input" data-k="desk_id"${canEdit ? "" : " disabled"}>
                  <option value="">— ${esc(tr("выберите кассу", "оберіть касу", "select desk"))} —</option>
                  ${desks.map((dk) => `<option value="${esc(dk.id)}"${dk.id === ln.desk_id ? " selected" : ""}>${esc(dk.name)}${dk.ledger_mode === "1c" ? ` (${esc(tr("Ждёт 1С", "Чекає 1С", "Wait 1C"))})` : ""}</option>`).join("")}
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
          </div>`;
          }).join("") || `<div class="ed-hint">${esc(tr("Строк РКО пока нет — нажмите «+ Добавить РКО» или «= Сделать РКО на сумму вкладок».", "Рядків РКО поки немає.", "No RKO lines yet."))}</div>`}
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
              <label class="ed-fld">${esc(tr("Договор", "Договір", "Contract"))}
                <input class="input" type="text" maxlength="160" data-k="contract" value="${esc(ln.contract || "")}" placeholder="${esc(tr("Пусто: как в прошлый раз", "Порожньо: як минулого разу", "Empty: same as last time"))}"${canEdit ? "" : " disabled"}>
              </label>
              <label class="ed-fld">${esc(tr("Накладная / документ", "Накладна / документ", "Invoice / document"))}
                <input class="input" type="text" data-k="doc_ref" value="${esc(ln.doc_ref || "")}" placeholder="${esc(tr("Номер накладной…", "Номер накладної…", "Reference…"))}"${canEdit ? "" : " disabled"}>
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
          ${subtabs.map(([k, lbl, cnt, sm, isCred]) => `<button type="button" class="ed-subtab${editTab === k ? " on" : ""}${isCred ? " credit" : ""}" data-st="${k}">${esc(lbl)} <span class="ed-cnt" data-st-cnt="${k}">(${cnt}${sm > 0 ? " · " + fmtMoney(sm) : ""})</span></button>`).join("")}
        </div>

        ${tabBody}

        <div class="ed-bal">
          <div class="ed-bal-nums">
            <div class="ed-bal-it"><small>${esc(tr("Списано по РКО (Кредит)", "Списано по РКО (Кредит)", "Cash RKO (Credit)"))}</small><b class="num" id="edBalRko">${esc(fmtMoney(s.rko))}</b></div>
            <div class="ed-bal-it"><small>${esc(tr("Распределено по вкладкам (Дебет)", "Розподілено по вкладках (Дебет)", "Allocated (Debit)"))}</small><b class="num" id="edBalDeb">${esc(fmtMoney(s.debit))}</b></div>
            <div class="ed-bal-it ${balOk ? "ok" : "warn"}" id="edBalDiffBox"><small>${esc(tr("Разница", "Різниця", "Difference"))}</small><b class="num" id="edBalDiff">${balOk ? "0,00 ₴ ✓" : esc(fmtMoney(s.diff))}</b></div>
          </div>
          <div class="ed-bal-acts">
            ${canEdit && Math.abs(s.diff) >= 0.005 && s.debit > 0 ? `<button type="button" class="btn" id="edBalMatch">= ${esc(tr("Выровнять РКО", "Вирівняти РКО", "Match RKO"))}</button>` : ""}
            ${canEdit ? `<button type="button" class="btn" id="edSaveDraft">${esc(tr("Черновик", "Чернетка", "Save draft"))}</button>
            <button type="button" class="btn btn-primary" id="edPostBtn">✓ ${esc(doc.id && doc.status === "posted" ? tr("Перепровести", "Перепровести", "Re-post") : tr("Провести (РКО + Затраты)", "Провести (РКО + Витрати)", "Post document"))}</button>` : ""}
            ${r.can_edit && doc.id && doc.status === "posted" ? `<button type="button" class="btn btn-danger" id="edCancelBtn">${esc(tr("Отменить документ", "Скасувати документ", "Cancel doc"))}</button>` : ""}
          </div>
        </div>

        ${(() => {
          const srv = doc.onec_1c || null;
          const pkt = (doc.status === "posted" && srv && Array.isArray(srv.packet) && srv.packet.length)
            ? buildClientPacket({ ...doc, cost_lines: [], goods_lines: [], asset_lines: [] }, desks).concat(srv.packet)
            : buildClientPacket(doc, desks);
          const cashChip = srv && doc.status === "posted"
            ? (srv.cash_mode === "paired"
                ? `<span class="ed-badge paired">🔗 ${esc(tr("РКО слит с 1С", "РКО злитий з 1С", "RKO paired 1C"))}</span>`
                : srv.cash_mode === "wait_1c"
                  ? `<span class="ed-badge wait1c">⏳ ${esc(tr("РКО ждёт 1С", "РКО чекає 1С", "RKO waits 1C"))}</span>`
                  : srv.cash_mode === "adonai"
                    ? `<span class="ed-badge paired">💵 ${esc(tr("Списано в кассе Адоная", "Списано в касі Адоная", "In Adonai Cash"))}</span>`
                    : "")
            : "";
          const outChip = srv && doc.status === "posted" && srv.outbox_status !== "none"
            ? (srv.outbox_status === "ok"
                ? `<span class="ed-badge paired">✓ ${esc(tr("Выгружен в 1С", "Вивантажено в 1С", "Exported 1C"))}${Array.isArray(srv.onec_nos) && srv.onec_nos.length ? ": " + esc(srv.onec_nos.join(", ")) : ""}</span>`
                : srv.outbox_status === "draft"
                  ? `<span class="ed-badge paired">✓ ${esc(tr("В 1С черновиками", "У 1С чернетками", "In 1C drafts"))}${Array.isArray(srv.onec_nos) && srv.onec_nos.length ? ": " + esc(srv.onec_nos.join(", ")) : ""}</span>`
                  : srv.outbox_status === "sent"
                    ? `<span class="ed-badge wait1c">📤 ${esc(tr("Передан в 1С…", "Передано в 1С…", "Sent to 1C…"))}</span>`
                    : srv.outbox_status === "err"
                      ? `<span class="ed-badge cancelled">! ${esc(tr("Ошибка 1С", "Помилка 1С", "1C error"))}</span>`
                      : `<span class="ed-badge pkt">📦 ${esc(srv.send_enabled ? tr("Ждёт забора 1С", "Чекає забору 1С", "Queued for 1C") : tr("Пакет 1С собран (выгрузка выкл.)", "Пакет 1С зібрано (вивантаження вимк.)", "1C packet ready (export off)"))}</span>`)
            : "";
          return `<details class="ed-1c-box"${doc.status === "posted" ? " open" : ""}>
            <summary>
              <span>🔄 ${esc(tr("Обмен с 1С — автоматическая раскладка в стандартные документы", "Обмін з 1С — автоматична розкладка в стандартні документи", "1C Sync — auto standard 1C documents"))} (<span id="edPktCnt">${pkt.length}</span>)</span>
              <span class="ed-row-acts">${cashChip}${outChip}</span>
            </summary>
            <div class="ed-hint">${esc(tr("Человеку ничего дополнительно создавать не нужно: вы заполняете один этот документ, а сайт сам раскладывает его в стандартные документы 1С.", "Людині нічого додатково створювати не потрібно: ви заповнюєте один цей документ, а сайт сам розкладає його в стандартні документи 1С.", "No manual splitting needed: one document automatically builds the standard 1C document packet."))}</div>
            <div class="ed-1c-list" id="edPktList">
              ${pkt.map((it, idx) => `<div class="ed-1c-row">
                <div class="ed-1c-row-l"><b>${idx + 1}. ${esc(it.title)}</b><span>${esc(it.summary || "—")}</span></div>
                <b class="num">${esc(fmtMoney(it.amount))}</b>
              </div>`).join("") || `<div class="ed-hint">${esc(tr("Заполните любую вкладку с суммой — здесь сразу покажется, какие документы соберутся для 1С.", "Заповніть будь-яку вкладку із сумою — тут одразу покажеться пакет для 1С.", "Fill any tab to preview the 1C packet."))}</div>`}
            </div>
            ${srv && srv.err ? `<div class="ed-1c-err">${esc(tr("Ответ 1С:", "Відповідь 1С:", "1C error:"))} ${esc(srv.err)}</div>` : ""}
          </details>`;
        })()}
      </div>
      ${renderPrintHtml(doc, s, desks)}`;

      function updateBalUI() {
        const cur = calcSums(doc);
        const ok = Math.abs(cur.diff) < 0.005 && cur.debit > 0;
        const rEl = bodyEl.querySelector("#edBalRko"), dEl = bodyEl.querySelector("#edBalDeb"), fEl = bodyEl.querySelector("#edBalDiff"), fb = bodyEl.querySelector("#edBalDiffBox");
        if (rEl) rEl.textContent = fmtMoney(cur.rko);
        if (dEl) dEl.textContent = fmtMoney(cur.debit);
        if (fEl) fEl.textContent = ok ? "0,00 ₴ ✓" : fmtMoney(cur.diff);
        if (fb) { fb.classList.toggle("ok", ok); fb.classList.toggle("warn", !ok); }
        const mv = bodyEl.querySelector("#edMatchVal");
        if (mv) mv.textContent = fmtMoney(cur.debit);
        const tabCounts = {
          rko: [doc.rko_lines.length, cur.rko],
          cost: [doc.cost_lines.length, cur.cost],
          goods: [doc.goods_lines.length, cur.goods],
          supplier: [doc.supplier_lines.length, cur.sup],
          asset: [doc.asset_lines.length, cur.asset],
          person: [doc.person_lines.length, cur.pers]
        };
        Object.entries(tabCounts).forEach(([k, [cnt, sm]]) => {
          const ce = bodyEl.querySelector(`[data-st-cnt="${k}"]`);
          if (ce) ce.textContent = `(${cnt}${sm > 0 ? " · " + fmtMoney(sm) : ""})`;
        });
        const pList = bodyEl.querySelector("#edPktList"), pCnt = bodyEl.querySelector("#edPktCnt");
        if (pList) {
          const pkt = buildClientPacket(doc, desks);
          if (pCnt) pCnt.textContent = String(pkt.length);
          pList.innerHTML = pkt.map((it, idx) => `<div class="ed-1c-row">
            <div class="ed-1c-row-l"><b>${idx + 1}. ${esc(it.title)}</b><span>${esc(it.summary || "—")}</span></div>
            <b class="num">${esc(fmtMoney(it.amount))}</b>
          </div>`).join("") || `<div class="ed-hint">${esc(tr("Заполните любую вкладку с суммой — здесь сразу покажется, какие документы соберутся для 1С.", "Заповніть будь-яку вкладку із сумою — тут одразу покажеться пакет для 1С.", "Fill any tab to preview the 1C packet."))}</div>`;
        }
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
      if (matchBtn) matchBtn.onclick = matchRkoToDebit;
      const balMatchBtn = bodyEl.querySelector("#edBalMatch");
      if (balMatchBtn) balMatchBtn.onclick = matchRkoToDebit;

      const addBtn = bodyEl.querySelector("#edAddLine");
      if (addBtn) addBtn.onclick = () => {
        if (editTab === "rko") {
          const firstDesk = pickDefaultDesk();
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
            if (editTab === "rko" && (k === "receiver" || k === "op_kind")) curArr[idx].auto = false;   // человек сам назвал получателя
            if (editTab === "goods") {
              const q = num(curArr[idx].qty), pr = num(curArr[idx].price), am = num(curArr[idx].amount);
              if (k === "price" || (k === "qty" && pr > 0)) {
                const autoAmt = Math.round(q * pr * 100) / 100;
                curArr[idx].amount = autoAmt;
                const aInp = row.querySelector('[data-k="amount"]');
                if (aInp) aInp.value = autoAmt || "";
              } else if ((k === "qty" || k === "amount") && q > 0 && am > 0 && (k === "amount" || pr === 0)) {
                const autoPr = Math.round((am / q) * 100) / 100;
                curArr[idx].price = autoPr;
                const pInp = row.querySelector('[data-k="price"]');
                if (pInp) pInp.value = autoPr || "";
              }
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
        const noCash = cur.rko === 0 && cur.sup === 0 && cur.pers === 0 && cur.debit > 0;   // без выдачи денег можно только затраты, товары и оборудование
        if (status === "posted" && noCash) {
          if (!confirm(tr("Вкладка «РКО / Касса» пустая — провести без списания с кассы? (Если нужно списать с кассы, нажмите Отмена и добавьте строку на вкладке «РКО / Касса».)", "Вкладка «РКО / Каса» порожня — провести без списання з каси?", "Cash RKO tab is empty. Post without cash deduction?"))) return;
        } else if (status === "posted" && Math.abs(cur.diff) >= 0.005) {
          return ctx.toast(diffText());
        }
        const b1 = bodyEl.querySelector("#edPostBtn"), b2 = bodyEl.querySelector("#edSaveDraft");
        if (b1) b1.disabled = true; if (b2) b2.disabled = true;
        try {
          const res = await ctx.Api.rpc("expense_doc_save", { p: { ...doc, status, diff_ok: status === "posted" && noCash } });
          if (res && res.doc) doc = res.doc;
          const waitMode = doc && doc.onec_1c && doc.onec_1c.cash_mode === "wait_1c";
          const pairedMode = doc && doc.onec_1c && doc.onec_1c.cash_mode === "paired";
          ctx.toast(status === "posted"
            ? tr("Документ ", "Документ ", "Document ") + (res.doc_no || "") + (
                pairedMode ? tr(" проведён! РКО сразу слился с ордером из 1С, пакет для 1С собран.", " проведено! РКО одразу злився з ордером 1С.", " posted and paired with 1C!")
                : waitMode ? tr(" проведён! РКО встал в «Ждёт 1С» (остаток не задвоится), пакет для 1С собран.", " проведено! РКО став у «Чекає 1С», пакет для 1С зібрано.", " posted! RKO queued in Wait 1C.")
                : tr(" проведён (РКО в Кассе, амортизация и пакет 1С обновлены)!", " проведено!", " posted!")
              )
            : tr("Черновик сохранён", "Чернетку збережено", "Draft saved"));
          renderTop();
          renderEditor();
        } catch (e) {
          ctx.toast(errText(e), 6000);
          if (b1) b1.disabled = false; if (b2) b2.disabled = false;
        }
      }

      const pd = bodyEl.querySelector("#edPostBtn"), sd = bodyEl.querySelector("#edSaveDraft"), cn = bodyEl.querySelector("#edCancelBtn");
      if (pd) pd.onclick = () => saveDoc("posted");
      if (sd) sd.onclick = () => saveDoc("draft");
      if (cn) cn.onclick = async () => {
        if (!confirm(tr("Отменить документ? Все созданные им РКО в Кассе, ожидания 1С и записи амортизации тоже будут отменены.", "Скасувати документ? Усі створені ним РКО в Касі, очікування 1С й амортизація також будуть скасовані.", "Cancel document and void its RKO, Wait 1C & depreciation?"))) return;
        cn.disabled = true;
        try {
          await ctx.Api.rpc("expense_doc_cancel", { p: { id: doc.id } });
          ctx.toast(tr("Документ отменён", "Документ скасовано", "Document cancelled"));
          view = "list";
          load();
        } catch (e) { ctx.toast(errText(e)); cn.disabled = false; }
      };
    }

    function renderOnecCfg() {
      const c = onecCfg || {}, st = c.stats || {};
      bodyEl.innerHTML = `
      <div class="ed-kpis">
        <div class="ed-kpi"><small>${esc(tr("РКО ждут 1С (в Кассе)", "РКО чекають 1С", "RKO waiting 1C"))}</small><b>${st.wait_1c || 0}</b></div>
        <div class="ed-kpi ok"><small>${esc(tr("РКО слились с 1С", "РКО злились з 1С", "RKO paired 1C"))}</small><b>${st.paired_1c || 0}</b></div>
        <div class="ed-kpi acc"><small>${esc(tr("Пакетов готово для 1С", "Пакетів готово для 1С", "Packets ready for 1C"))}</small><b>${st.ready || 0}</b></div>
        <div class="ed-kpi ok"><small>${esc(tr("Выгружено в 1С", "Вивантажено в 1С", "Exported to 1C"))}</small><b>${st.ok || 0}${st.err ? ` (ошибок: ${st.err})` : ""}</b></div>
      </div>
      <div class="ed-card">
        <h3 class="sec-h">🔄 ${esc(tr("Как работает «Ждёт 1С» + автоматическая раскладка в 1С", "Як працює «Чекає 1С» + автоматична розкладка в 1С", "How Wait 1C & auto 1C packets work"))}</h3>
        <div class="ed-hint">${esc(tr("1. Сотрудник на сайте заполняет ТОЛЬКО ОДИН документ — «Универсальный расход» — и нажимает «✓ Провести».", "1. Співробітник на сайті заповнює ЛИШЕ ОДИН документ — «Універсальний видаток» — і натискає «✓ Провести».", "1. Staff create only ONE Universal Expense document."))}</div>
        <div class="ed-hint">${esc(tr("2. Пока касса ведётся в 1С, строка РКО автоматически встаёт в «Кассу» со статусом «Ждёт 1С» и сама сливается с таким же ордером из 1С — остаток кассы не задваивается.", "2. Поки каса ведеться в 1С, рядок РКО автоматично стає в «Касу» зі статусом «Чекає 1С» і сам зливається з таким самим ордером із 1С.", "2. While desk is in 1C, RKO waits in Cash and auto-merges with 1C."))}</div>
        <div class="ed-hint">${esc(tr("3. Одновременно сайт сам раскладывает документ в готовый пакет стандартных документов 1С (Поступление услуг/товаров, Поступление оборудования + Ввод в эксплуатацию ОС). Расходные ордера в этот пакет не входят: их отправляет только «Касса», поэтому одна выдача не уйдёт дважды. По умолчанию документы в 1С ложатся ЧЕРНОВИКАМИ — чтобы бухгалтер проверил и нажал «Провести».", "3. Одночасно сайт сам розкладає документ у готовий пакет стандартних документів 1С (за замовчуванням — чернетками для перевірки бухгалтером). Видаткові ордери до цього пакета не входять: їх надсилає лише «Каса», тому одна видача не піде двічі.", "3. The site automatically prepares the standard 1C documents packet (as safe drafts by default). Cash orders are not in it: only Cash sends them, so one payout never goes twice."))}</div>
        ${c.is_owner ? `<form class="ed-cfg-form" id="edOnecForm">
          <label class="check-row"><input type="checkbox" name="send"${c.send ? " checked" : ""}> <span><b>${esc(tr("Отдавать пакеты «Универсального расхода» в 1С", "Віддавати пакети «Універсального видатку» в 1С", "Enable 1C packet export"))}</b></span></label>
          <label class="check-row"><input type="checkbox" name="as_draft"${c.as_draft !== false ? " checked" : ""}> <span>${esc(tr("Записывать в 1С как черновики (рекомендуется на первое время)", "Записувати в 1С як чернетки (рекомендовано спершу)", "Write as drafts in 1C (recommended)"))}</span></label>
          <div class="ed-cfg-grid">
            <label class="ed-fld">${esc(tr("Имя базы 1С, которой разрешено забирать пакеты", "Ім'я бази 1С, якій дозволено забирати пакети", "Allowed 1C database name"))}
              <input class="input" type="text" name="base" maxlength="200" value="${esc(c.base || "")}" placeholder="${esc(tr("Точно как в обработке обмена 1С…", "Точно як в обробці обміну 1С…", "Exact 1C base name…"))}">
            </label>
            <div class="ed-fld"><span>&nbsp;</span><button type="submit" class="btn btn-primary">${esc(tr("Сохранить настройки 1С", "Зберегти налаштування 1С", "Save 1C settings"))}</button></div>
          </div>
          <div class="ed-hint">${c.asked_at ? esc(tr("Последнее обращение 1С за пакетами: ", "Останній запит 1С по пакетах: ", "Last 1C poll: ") + c.asked_at) : esc(tr("Обработка 1С ещё ни разу не забирала пакеты «Универсального расхода».", "Обробка 1С ще жодного разу не забирала пакети.", "1C has not polled Universal Expense packets yet."))}</div>
        </form>` : `<div class="ed-hint">${esc(tr("Включать и настраивать отправку пакетов в 1С может только владелец.", "Вмикати й налаштовувати відправку пакетів у 1С може лише власник.", "Only the owner can configure 1C export."))}</div>`}
      </div>`;

      const f = bodyEl.querySelector("#edOnecForm");
      if (f) f.onsubmit = async (ev) => {
        ev.preventDefault();
        const b = f.querySelector("button[type=submit]"); b.disabled = true;
        try {
          onecCfg = await ctx.Api.rpc("expense_doc_1c_cfg", {
            p: {
              action: "set",
              send: !!f.elements.send.checked,
              as_draft: !!f.elements.as_draft.checked,
              base: f.elements.base.value
            }
          });
          ctx.toast(tr("Настройки обмена с 1С сохранены", "Налаштування обміну з 1С збережено", "1C settings saved"));
          renderOnecCfg();
        } catch (e) { ctx.toast(errText(e)); b.disabled = false; }
      };
    }

    function renderAssets() {
      const a = assetsData || {}, tot = a.totals || {}, list = a.assets || [], byDept = a.by_dept || [];
      const r = refs || {};
      const curA = editAssetId ? list.find((x) => x.id === editAssetId) : null;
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
      ${a.can_edit ? `<details class="ed-card"${curA ? " open" : ""}>
        <summary><b>${curA ? "✏️ " + esc(tr("Изменить оборудование: ", "Змінити обладнання: ", "Edit equipment: ") + curA.name) : "+ " + esc(tr("Внести уже имеющееся оборудование (для расчёта амортизации)", "Внести наявне обладнання (для розрахунку амортизації)", "Add existing equipment manually"))}</b></summary>
        <form class="ed-hdr-grid" id="edAssetAddForm">
          <label class="ed-fld">${esc(tr("Название оборудования *", "Назва обладнання *", "Equipment name *"))}
            <input class="input" type="text" name="name" list="edAssets1cDL2" required maxlength="200" value="${esc(curA ? curA.name : "")}">
          </label>
          <label class="ed-fld">${esc(tr("Подразделение / Цех", "Підрозділ / Цех", "Department"))}
            <input class="input" type="text" name="dept" list="edDeptsDL2" maxlength="160" value="${esc(curA ? curA.dept : "")}">
          </label>
          <label class="ed-fld">${esc(tr("Проект", "Проєкт", "Project"))}
            <input class="input" type="text" name="project" list="edProjDL2" maxlength="160" value="${esc(curA ? curA.project : "")}">
          </label>
          <label class="ed-fld">${esc(tr("Стоимость, ₴ *", "Вартість, ₴ *", "Cost, ₴ *"))}
            <input class="input num" type="number" step="0.01" min="0" name="initial_cost" required value="${esc(curA ? curA.initial_cost : "")}">
          </label>
          <label class="ed-fld">${esc(tr("Срок службы (мес.) *", "Строк служби (міс.) *", "Useful months *"))}
            <input class="input num" type="number" step="1" min="1" max="600" name="useful_months" value="${esc(curA ? curA.useful_months : 36)}" required>
          </label>
          <label class="ed-fld">${esc(tr("Дата ввода", "Дата введення", "Start date"))}
            <input class="input" type="date" name="start_date" value="${esc(curA ? curA.start_date : isoToday())}">
          </label>
          <label class="ed-fld">${esc(tr("Начисление с…", "Нарахування з…", "Start from…"))}
            <select class="select input" name="start_mode">
              <option value="next_month"${!curA || curA.start_mode === "next_month" ? " selected" : ""}>${esc(tr("Со следующего месяца", "З наступного місяця", "Next month"))}</option>
              <option value="same_month"${curA && curA.start_mode === "same_month" ? " selected" : ""}>${esc(tr("С месяца ввода", "З місяця введення", "Same month"))}</option>
            </select>
          </label>
          <label class="ed-fld">${esc(tr("Примечание", "Примітка", "Note"))}
            <input class="input" type="text" name="note" maxlength="240" value="${esc(curA ? curA.note : "")}">
          </label>
          <div class="ed-fld"><span>&nbsp;</span><div class="ed-row-acts">
            <button type="submit" class="btn btn-primary">${esc(curA ? tr("Сохранить", "Зберегти", "Save") : "+ " + tr("Добавить в реестр", "Додати в реєстр", "Add asset"))}</button>
            ${curA ? `<button type="button" class="btn" id="edAssetCancel">${esc(tr("Отмена", "Скасувати", "Cancel"))}</button>` : ""}
          </div></div>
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
            ${a.can_edit ? `<th></th>` : ""}
          </tr></thead>
          <tbody>
            ${list.map((x) => `<tr>
              <td><b>${esc(x.name)}</b>${x.doc_no && x.expense_doc_id ? ` <button type="button" class="ed-doc-link" data-jump-doc="${x.expense_doc_id}">${esc(x.doc_no)}</button>` : ""}${x.note ? `<div class="ed-hint">${esc(x.note)}</div>` : ""}</td>
              <td>${esc(x.dept || "—")}${x.project ? `<div class="ed-hint">${esc(x.project)}</div>` : ""}</td>
              <td>${esc(fmtDay(x.start_date))} · ${x.useful_months} ${esc(tr("мес.", "міс.", "mo"))}<div class="ed-hint">${esc(tr("осталось", "залишилось", "left"))} ${x.months_left} ${esc(tr("мес.", "міс.", "mo"))}</div></td>
              <td class="num">${esc(fmtMoney(x.initial_cost))}</td>
              <td class="num"><b>${esc(fmtMoney(x.month_depr))}</b></td>
              <td class="num">${esc(fmtMoney(x.accum_depr))}</td>
              <td class="num">${esc(fmtMoney(x.residual))}</td>
              ${a.can_edit ? `<td><div class="ed-row-acts">
                <button type="button" class="btn btn-sm" data-a-edit="${x.id}" title="${esc(tr("Изменить", "Змінити", "Edit"))}">✏️</button>
                <button type="button" class="btn btn-sm" data-a-del="${x.id}" title="${esc(tr("Убрать из реестра", "Прибрати з реєстру", "Archive"))}">🗑</button>
              </div></td>` : ""}
            </tr>`).join("") || `<tr><td colspan="${a.can_edit ? 8 : 7}" class="wd-empty">${esc(tr("В реестре пока нет оборудования. Добавьте его через вкладку «🏭 Оборудование / ОС» в Универсальном расходе или кнопкой выше.", "У реєстрі поки немає обладнання.", "No equipment yet."))}</td></tr>`}
          </tbody>
        </table>
      </div>`;

      bodyEl.querySelectorAll("[data-jump-doc]").forEach((b) => {
        b.onclick = () => openDocById(b.dataset.jumpDoc);
      });
      bodyEl.querySelectorAll("[data-a-edit]").forEach((b) => {
        b.onclick = () => { editAssetId = Number(b.dataset.aEdit); renderAssets(); };
      });
      bodyEl.querySelectorAll("[data-a-del]").forEach((b) => {
        b.onclick = async () => {
          const it = list.find((x) => x.id === Number(b.dataset.aDel));
          if (!it || !confirm(tr("Убрать оборудование «", "Прибрати обладнання «", "Archive «") + it.name + tr("» из реестра амортизации?", "» з реєстру амортизації?", "» from registry?"))) return;
          try {
            await ctx.Api.rpc("fixed_asset_save", { p: { ...it, active: false } });
            if (editAssetId === it.id) editAssetId = null;
            ctx.toast(tr("Оборудование убрано из реестра", "Обладнання прибрано з реєстру", "Asset archived"));
            load();
          } catch (e) { ctx.toast(errText(e)); }
        };
      });

      const ac = bodyEl.querySelector("#edAssetCancel");
      if (ac) ac.onclick = () => { editAssetId = null; renderAssets(); };

      const af = bodyEl.querySelector("#edAssetAddForm");
      if (af) af.onsubmit = async (ev) => {
        ev.preventDefault();
        const b = af.querySelector("button[type=submit]"); b.disabled = true;
        try {
          const r2 = await ctx.Api.rpc("fixed_asset_save", {
            p: {
              id: curA ? curA.id : null,
              name: af.elements.name.value,
              dept: af.elements.dept.value,
              project: af.elements.project.value,
              initial_cost: num(af.elements.initial_cost.value),
              useful_months: Math.round(num(af.elements.useful_months.value)) || 36,
              start_date: af.elements.start_date.value,
              start_mode: af.elements.start_mode.value,
              note: af.elements.note ? af.elements.note.value : ""
            }
          });
          editAssetId = null;
          ctx.toast((curA ? tr("Оборудование обновлено · ", "Обладнання оновлено · ", "Updated · ") : tr("Оборудование добавлено · ", "Обладнання додано · ", "Added · ")) + tr("амортизация ", "амортизація ", "depreciation ") + fmtMoney(r2.monthly_depr) + "/" + tr("мес.", "міс.", "mo"));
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
        } else if (view === "onec") {
          onecCfg = await ctx.Api.rpc("expense_doc_1c_cfg", { p: { action: "get" } });
          if (late()) return;
          renderOnecCfg();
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
