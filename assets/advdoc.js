/* Авансовый отчёт 1-в-1 как в 1С (assets/advdoc.js).
   5 вкладок как в 1С (Авансы, Товары, Оплата, Прочее, Дополнительно) — без пустых бухгалтерских колонок.
   Светлое иерархическое дерево подразделений по реальным папкам из 1С, подбор выданных РКО подотчётника,
   полное удаление черновиков, просмотр и копирование всех авансовых отчётов из 1С.
   Строгий CSP: без inline style="" и onclick="". */
(function () {
  "use strict";

  const NATURES = [
    "Производственные расходы",
    "Административные расходы",
    "Расходы на сбыт",
    "Общепроизводственные расходы",
    "Прочие расходы"
  ];

  function isoToday() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const g = (t) => (parts.find((p) => p.type === t) || {}).value || "";
    return `${g("year")}-${g("month")}-${g("day")}`;
  }

  function newUuid() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
    if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
      const b = new Uint8Array(16); crypto.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
      const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function shiftMon(ym, delta) {
    const [y, m] = ym.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  }

  function fmtMon(ym, lang) {
    const [y, m] = ym.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1, 15));
    const s = new Intl.DateTimeFormat(lang === "uk" ? "uk-UA" : lang === "en" ? "en-US" : "ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(d);
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function fmtDay(d) {
    if (!d) return "—";
    const p = String(d).slice(0, 10).split("-");
    return p.length === 3 ? `${p[2]}.${p[1]}.${p[0]}` : String(d);
  }

  function num(v) {
    const x = Number(String(v == null ? "" : v).replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(x) ? x : 0;
  }

  function fmtMoney(v) {
    return (Math.round(num(v) * 100) / 100).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₴";
  }

  /* ---------- Переиспользуемое светлое дерево подразделений 1С (по реальным папкам!) ---------- */
  function buildDeptTree(rawList) {
    const byId = new Map();
    const list = (rawList || []).map((x) => {
      const node = { id: x.id, name: x.name, parent_id: x.parent_id || null, children: [] };
      byId.set(node.id, node);
      return node;
    });
    const roots = [];
    list.forEach((n) => {
      if (n.parent_id && byId.has(n.parent_id) && n.parent_id !== n.id) {
        byId.get(n.parent_id).children.push(n);
      } else {
        roots.push(n);
      }
    });
    const sortRec = (arr) => {
      arr.sort((a, b) => (b.children.length > 0) - (a.children.length > 0) || a.name.localeCompare(b.name, "ru", { numeric: true }));
      arr.forEach((n) => sortRec(n.children));
    };
    sortRec(roots);
    return { roots, byId };
  }

  function openDeptTreeModal(rawList, esc, tr, onPick) {
    const { roots, byId } = buildDeptTree(rawList);
    const expanded = new Set();
    // По умолчанию раскрываем верхний уровень, если папок немного
    const bg = document.createElement("div");
    bg.className = "ao-modal-bg";
    bg.innerHTML = `<div class="ao-modal">
      <div class="ao-modal-h">
        <span>📁 ${esc(tr("Выбор подразделения (как в 1С)", "Вибір підрозділу (як у 1С)", "Select department (1C tree)"))}</span>
        <button type="button" class="ao-xbtn" id="aoTreeX" aria-label="✕">✕</button>
      </div>
      <div class="ao-modal-s">
        <input type="text" class="input" id="aoTreeQ" placeholder="${esc(tr("Поиск по названию, точке или номеру машины…", "Пошук за назвою, точкою чи номером авто…", "Search department…"))}">
        <button type="button" class="btn btn-sm" id="aoTreeClr">${esc(tr("Очистить", "Очистити", "Clear"))}</button>
      </div>
      <div class="ao-modal-b" id="aoTreeBody"></div>
    </div>`;
    document.body.appendChild(bg);

    const close = () => { bg.remove(); };
    bg.onclick = (e) => { if (e.target === bg) close(); };
    bg.querySelector("#aoTreeX").onclick = close;
    bg.querySelector("#aoTreeClr").onclick = () => { onPick({ id: "", name: "" }); close(); };

    const qInp = bg.querySelector("#aoTreeQ");
    const body = bg.querySelector("#aoTreeBody");

    function pathOf(node) {
      const parts = [];
      let p = node.parent_id ? byId.get(node.parent_id) : null;
      let guard = 0;
      while (p && guard++ < 8) { parts.unshift(p.name); p = p.parent_id ? byId.get(p.parent_id) : null; }
      return parts.join(" / ");
    }

    function renderTree() {
      const q = qInp.value.trim().toLowerCase();
      if (q) {
        const hits = [];
        byId.forEach((n) => {
          const p = pathOf(n);
          if (n.name.toLowerCase().includes(q) || p.toLowerCase().includes(q)) hits.push({ n, p });
        });
        hits.sort((a, b) => a.n.name.localeCompare(b.n.name, "ru", { numeric: true }));
        body.innerHTML = hits.slice(0, 80).map(({ n, p }) => `<button type="button" class="ao-list-item" data-pick-id="${esc(n.id)}">
          <span><b>${esc(n.name)}</b>${p ? `<span class="ao-tree-path">📁 ${esc(p)}</span>` : ""}</span>
          <span class="ao-tree-cnt">${n.children.length ? `📁 ${n.children.length}` : ""}</span>
        </button>`).join("") || `<div class="ao-empty-row">${esc(tr("Ничего не найдено", "Нічого не знайдено", "Nothing found"))}</div>`;
        body.querySelectorAll("[data-pick-id]").forEach((b) => {
          b.onclick = () => {
            const node = byId.get(b.dataset.pickId);
            if (node) onPick({ id: node.id, name: node.name });
            close();
          };
        });
        return;
      }

      const rows = [];
      function walk(arr, depth) {
        const dCls = depth >= 3 ? "ao-tree-d3" : depth === 2 ? "ao-tree-d2" : depth === 1 ? "ao-tree-d1" : "";
        arr.forEach((n) => {
          const hasKids = n.children.length > 0;
          const isOpen = expanded.has(n.id);
          rows.push(`<div class="ao-tree-node ${dCls}">
            <div class="ao-tree-l" data-row-act="${hasKids ? "tog" : "pick"}" data-nid="${esc(n.id)}">
              <button type="button" class="ao-tree-tog" data-tog="${esc(n.id)}">${hasKids ? (isOpen ? "▾" : "▸") : "•"}</button>
              <span class="ao-tree-name${hasKids ? " ao-tree-folder" : ""}">${hasKids ? (isOpen ? "📂 " : "📁 ") : ""}${esc(n.name)}</span>
              ${hasKids ? `<span class="ao-tree-cnt">(${n.children.length})</span>` : ""}
            </div>
            <button type="button" class="ao-tree-pick" data-pick="${esc(n.id)}">${esc(tr("Выбрать", "Обрати", "Pick"))}</button>
          </div>`);
          if (hasKids && isOpen) walk(n.children, depth + 1);
        });
      }
      walk(roots, 0);
      body.innerHTML = rows.join("") || `<div class="ao-empty-row">${esc(tr("Список подразделений пуст", "Список підрозділів порожній", "No departments"))}</div>`;

      body.querySelectorAll("[data-tog]").forEach((b) => {
        b.onclick = (ev) => {
          ev.stopPropagation();
          const id = b.dataset.tog;
          if (!byId.get(id)?.children.length) { onPick({ id, name: byId.get(id).name }); close(); return; }
          if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
          renderTree();
        };
      });
      body.querySelectorAll("[data-row-act]").forEach((el) => {
        el.onclick = () => {
          const id = el.dataset.nid;
          if (el.dataset.rowAct === "tog") {
            if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
            renderTree();
          } else {
            const node = byId.get(id);
            if (node) onPick({ id: node.id, name: node.name });
            close();
          }
        };
      });
      body.querySelectorAll("[data-pick]").forEach((b) => {
        b.onclick = (ev) => {
          ev.stopPropagation();
          const node = byId.get(b.dataset.pick);
          if (node) onPick({ id: node.id, name: node.name });
          close();
        };
      });
    }

    qInp.oninput = renderTree;
    renderTree();
    qInp.focus();
  }

  /* ---------- Светлое окно выбора из списка / живого поиска (вместо тёмных datalist) ---------- */
  function openListModal({ title, items, initial = "", esc, tr, remoteKind, Api, onPick }) {
    const bg = document.createElement("div");
    bg.className = "ao-modal-bg";
    bg.innerHTML = `<div class="ao-modal">
      <div class="ao-modal-h">
        <span>${esc(title)}</span>
        <button type="button" class="ao-xbtn" id="aoLstX" aria-label="✕">✕</button>
      </div>
      <div class="ao-modal-s">
        <input type="text" class="input" id="aoLstQ" value="${esc(initial)}" placeholder="${esc(tr("Начните вводить для поиска…", "Почніть вводити для пошуку…", "Type to search…"))}">
        <button type="button" class="btn btn-sm btn-primary" id="aoLstUse">${esc(tr("Вставить текст", "Вставити текст", "Use text"))}</button>
      </div>
      <div class="ao-modal-b" id="aoLstBody"></div>
    </div>`;
    document.body.appendChild(bg);

    const close = () => { bg.remove(); };
    bg.onclick = (e) => { if (e.target === bg) close(); };
    bg.querySelector("#aoLstX").onclick = close;

    const qInp = bg.querySelector("#aoLstQ");
    const body = bg.querySelector("#aoLstBody");
    bg.querySelector("#aoLstUse").onclick = () => { onPick({ name: qInp.value.trim(), code_1c: "" }); close(); };

    let timer = null;
    let curItems = (items || []).map((x) => (typeof x === "string" ? { name: x, code_1c: "" } : x));

    function draw(list) {
      const q = qInp.value.trim().toLowerCase();
      const flt = remoteKind ? list : list.filter((x) => !q || x.name.toLowerCase().includes(q));
      body.innerHTML = flt.slice(0, 80).map((x, i) => `<button type="button" class="ao-list-item" data-li="${i}">
        <span>${esc(x.name)}</span>
      </button>`).join("") || `<div class="ao-empty-row">${esc(remoteKind && q.length < 2
        ? tr("Введите минимум 2 буквы для поиска в базе 1С…", "Введіть мінімум 2 літери для пошуку…", "Type at least 2 characters…")
        : tr("Ничего не найдено — нажмите «Вставить текст», чтобы вписать вручную", "Нічого не знайдено", "Nothing found"))}</div>`;
      body.querySelectorAll("[data-li]").forEach((b) => {
        b.onclick = () => { onPick(flt[Number(b.dataset.li)]); close(); };
      });
    }

    qInp.oninput = () => {
      if (remoteKind && Api) {
        const q = qInp.value.trim();
        if (q.length < 2) { draw([]); return; }
        clearTimeout(timer);
        timer = setTimeout(async () => {
          try {
            const arr = await Api.rpc("expense_doc_search", { p: { kind: remoteKind, q } });
            draw((arr || []).map((s) => ({ name: s, code_1c: "" })));
          } catch (_) {}
        }, 200);
      } else {
        draw(curItems);
      }
    };

    qInp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); onPick({ name: qInp.value.trim(), code_1c: "" }); close(); } };
    draw(curItems);
    qInp.focus();
    qInp.select();
  }

  // Экспортируем светлое дерево подразделений для переиспользования в других разделах
  window.adonaiOpenDeptTree = openDeptTreeModal;

  // Хранилище для быстрого перехода «Создать авансовый отчёт» прямо из РКО в Кассе
  let pendingRkoPrefill = null;
  window.adonaiAdvDocFromRko = function (info) {
    pendingRkoPrefill = info || null;
    if (location.hash === "#/advdoc") {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    } else {
      location.hash = "#/advdoc";
    }
  };

  window.adonaiAdvDoc = function (main, ctx) {
    const esc = ctx.esc || ((s) => String(s == null ? "" : s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[m])));
    const tr = (ru, uk, en) => (ctx.lang === "uk" ? (uk || ru) : ctx.lang === "en" ? (en || ru) : ru);

    let view = "list"; // list | doc
    let mon = isoToday().slice(0, 7);
    let showAll = false;
    let srcFlt = "all"; // all | site | 1c
    let qFlt = "";
    let refs = null;
    let listData = null;
    let doc = null;
    let tab = "adv"; // adv | goods | pay | other | extra

    function errText(e) {
      const m = String(e && e.message || e || "");
      if (m.includes("need_person")) return tr("Укажите физ. лицо (подотчётника) в шапке документа.", "Вкажіть фіз. особу (підзвітну особу).", "Select accountable person.");
      if (m.includes("empty_doc")) return tr("Добавьте хотя бы одну строку расхода (Товары, Оплата или Прочее).", "Додайте хоча б один рядок витрат.", "Add at least one expense line.");
      if (m.includes("bad_time")) return tr("Проверьте дату: будущим днём провести нельзя.", "Перевірте дату: майбутнім днем провести не можна.", "Date cannot be in the future.");
      if (m.includes("advance_over")) return tr("По этому РКО столько не осталось: часть уже закрыта другим отчётом. Проверьте вкладку «Авансы».", "За цим РКО стільки не залишилось: частину вже закрито іншим звітом. Перевірте вкладку «Аванси».", "This cash order has less left: part of it is already closed by another report. Check the Advances tab.");
      if (m.includes("advance_person")) return tr("РКО во вкладке «Авансы» выдан другому человеку.", "РКО у вкладці «Аванси» видано іншій людині.", "The cash order in Advances was issued to another person.");
      if (m.includes("advance_bad")) return tr("РКО во вкладке «Авансы» отменён или не найден. Подберите его заново.", "РКО у вкладці «Аванси» скасовано або не знайдено. Підберіть його знову.", "The cash order in Advances is cancelled or not found. Pick it again.");
      if (m.includes("cancelled")) return tr("Документ отменён. Создайте новый.", "Документ скасовано. Створіть новий.", "Document is cancelled.");
      if (m.includes("need_key")) return tr("Обновите страницу и повторите сохранение.", "Оновіть сторінку й повторіть.", "Reload and try again.");
      if (m.includes("not_allowed")) return tr("Недостаточно прав для изменения.", "Недостатньо прав для змін.", "Not allowed.");
      return tr("Не получилось сохранить. Проверьте связь.", "Не вийшло зберегти.", "Failed to save.");
    }

    function emptyDoc() {
      return {
        source: "site",
        id: null,
        key: newUuid(),
        doc_no: tr("Новый", "Новий", "New"),
        doc_day: isoToday(),
        status: "draft",
        org_name: (refs && refs.orgs && refs.orgs[0]) || "МК",
        person_name: "",
        person_1c: "",
        warehouse_name: "",
        purpose: "",
        reflect_mgmt: true,
        reflect_bux: false,
        default_dept: "",
        default_dept_1c: "",
        responsible_name: (refs && refs.me_name) || "",
        default_project: "",
        docs_count: 0,
        comment: "",
        advance_lines: [],
        goods_lines: [],
        payment_lines: [],
        other_lines: []
      };
    }

    function cloneAsNew(src) {
      const cp = (a) => (Array.isArray(a) ? a : []).map((x) => ({ ...x }));
      return {
        source: "site",
        id: null,
        key: newUuid(),
        doc_no: tr("Новый (копия)", "Новий (копія)", "New (copy)"),
        doc_day: isoToday(),
        status: "draft",
        org_name: src.org_name || "МК",
        person_name: src.person_name || "",
        person_1c: src.person_1c || "",
        warehouse_name: src.warehouse_name || "",
        purpose: src.purpose || "",
        reflect_mgmt: src.reflect_mgmt !== false,
        reflect_bux: !!src.reflect_bux,
        default_dept: src.default_dept || "",
        default_dept_1c: src.default_dept_1c || "",
        responsible_name: (refs && refs.me_name) || src.responsible_name || "",
        default_project: src.default_project || "",
        docs_count: Number(src.docs_count) || 0,
        comment: src.comment || "",
        advance_lines: [], // авансы в копии не переносим, чтобы не закрыть старый РКО дважды!
        goods_lines: cp(src.goods_lines),
        payment_lines: cp(src.payment_lines),
        other_lines: cp(src.other_lines)
      };
    }

    function calcSums(d) {
      const sum = (arr, k = "amount") => (arr || []).reduce((s, x) => s + Math.round(Math.max(0, num(x[k])) * 100), 0) / 100;
      const adv = sum(d.advance_lines, "spent_amount");
      const gds = sum(d.goods_lines, "amount");
      const pay = sum(d.payment_lines, "amount");
      const oth = sum(d.other_lines, "amount");
      const rep = Math.round((gds + pay + oth) * 100) / 100;
      const diff = Math.round((adv - rep) * 100) / 100;
      return { adv, gds, pay, oth, rep, diff };
    }

    main.innerHTML = `<section class="ao"><div id="aoRoot"><div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div></section>`;
    const root = main.querySelector("#aoRoot");

    async function openDoc(params) {
      try {
        const loaded = await ctx.Api.rpc("advance_report_get", { p: params });
        if (!loaded) { ctx.toast(tr("Документ не найден", "Документ не знайдено", "Not found")); return; }
        doc = {
          ...loaded,
          advance_lines: Array.isArray(loaded.advance_lines) ? loaded.advance_lines : [],
          goods_lines: Array.isArray(loaded.goods_lines) ? loaded.goods_lines : [],
          payment_lines: Array.isArray(loaded.payment_lines) ? loaded.payment_lines : [],
          other_lines: Array.isArray(loaded.other_lines) ? loaded.other_lines : []
        };
        tab = doc.other_lines.length ? "other" : doc.payment_lines.length ? "pay" : doc.goods_lines.length ? "goods" : "adv";
        view = "doc";
        renderDoc();
      } catch (e) { ctx.toast(errText(e)); }
    }

    async function deleteOrCancel(id, status, docNo) {
      const isDraft = status === "draft";
      const msg = isDraft
        ? tr("Удалить черновик ", "Видалити чернетку ", "Delete draft ") + docNo + tr(" навсегда?", " назавжди?", " permanently?")
        : tr("Отменить проведённый авансовый отчёт ", "Скасувати проведений авансовий звіт ", "Cancel posted advance report ") + docNo + tr("? Он перестанет учитываться в «Подотчётных лицах».", "?", "?");
      if (!confirm(msg)) return false;
      try {
        const r = await ctx.Api.rpc("advance_report_delete", { p: { id: Number(id) } });
        ctx.toast(r && r.mode === "deleted"
          ? tr("Черновик удалён", "Чернетку видалено", "Draft deleted")
          : tr("Авансовый отчёт отменён", "Авансовий звіт скасовано", "Advance report cancelled"));
        return true;
      } catch (e) { ctx.toast(errText(e)); return false; }
    }

    /* ---------- Подбор выданных РКО подотчётнику ---------- */
    async function openRkoPicker() {
      if (!doc.person_name && !doc.person_1c) {
        ctx.toast(tr("Сначала выберите «Физ. лицо» в шапке документа.", "Спочатку оберіть «Фіз. особу» в шапці.", "Select person first."));
        return;
      }
      const bg = document.createElement("div");
      bg.className = "ao-modal-bg";
      bg.innerHTML = `<div class="ao-modal wide">
        <div class="ao-modal-h">
          <span>💵 ${esc(tr("Выданные авансы (РКО): ", "Видані аванси (РКО): ", "Issued RKO advances: ") + doc.person_name)}</span>
          <button type="button" class="ao-xbtn" id="aoRkoX">✕</button>
        </div>
        <div class="ao-modal-s">
          <label class="check-row"><input type="checkbox" id="aoRkoAll"> ${esc(tr("Показать также уже закрытые РКО", "Показати також вже закриті РКО", "Include already closed RKOs"))}</label>
        </div>
        <div class="ao-modal-b" id="aoRkoBody"><div class="ao-empty-row">${esc(tr("Загружаю выдачи подотчётнику…", "Завантажую видачі…", "Loading…"))}</div></div>
      </div>`;
      document.body.appendChild(bg);
      const close = () => bg.remove();
      bg.onclick = (e) => { if (e.target === bg) close(); };
      bg.querySelector("#aoRkoX").onclick = close;
      const body = bg.querySelector("#aoRkoBody");
      const chkAll = bg.querySelector("#aoRkoAll");

      let turn = 0; // галочку переключили до ответа: показываем только последний список
      async function loadOpen() {
        const my = ++turn;
        body.innerHTML = `<div class="ao-empty-row">${esc(tr("Загрузка…", "Завантаження…", "Loading…"))}</div>`;
        try {
          const rows = await ctx.Api.rpc("advance_report_open_advances", {
            p: { person_1c: doc.person_1c || "", person_name: doc.person_name || "", exclude_doc_id: doc.id, all: !!chkAll.checked }
          }) || [];
          if (my !== turn) return;
          body.innerHTML = rows.map((r, i) => `<button type="button" class="ao-rko-pick" data-rp="${i}">
            <div>
              <div><b>${esc(r.doc_label)}</b> · ${esc(r.desk_name)}</div>
              <div class="ao-hint">${esc(r.purpose || "—")} · ${esc(tr("Выдано:", "Видано:", "Issued:"))} ${esc(fmtMoney(r.doc_amount))}${Number(r.already_reported) > 0 ? ` · ${esc(tr("уже закрыто:", "вже закрито:", "closed:"))} ${esc(fmtMoney(r.already_reported))}` : ""}</div>
            </div>
            <div class="num"><b>${esc(fmtMoney(r.remaining))}</b><div class="ao-hint">${esc(tr("остаток", "залишок", "left"))}</div></div>
          </button>`).join("") || `<div class="ao-empty-row">${esc(tr("Открытых выдач РКО для этого физлица не найдено. Включите галочку выше или добавьте строку вручную.", "Відкритих видач РКО не знайдено.", "No open RKOs found."))}</div>`;
          body.querySelectorAll("[data-rp]").forEach((b) => {
            b.onclick = () => {
              const r = rows[Number(b.dataset.rp)];
              const dup = doc.advance_lines.some((x) => (r.op_id && x.op_id === r.op_id) || (r.wait_id && x.wait_id === r.wait_id) || (r.onec_id && x.onec_id === r.onec_id));
              if (dup) { ctx.toast(tr("Этот РКО уже добавлен в таблицу", "Цей РКО вже додано", "Already added")); return; }
              if (!(r.remaining > 0)) { ctx.toast(tr("По этому РКО уже отчитались полностью.", "За цим РКО вже відзвітували повністю.", "This cash order is already fully reported.")); return; }
              const s = calcSums(doc);
              const need = Math.max(0, Math.round((s.rep - s.adv) * 100) / 100);
              const avail = r.remaining;
              const spent = need > 0 ? Math.min(avail, need) : avail;
              doc.advance_lines.push({
                op_id: r.op_id,
                wait_id: r.wait_id,
                onec_id: r.onec_id || "",
                doc_label: r.doc_label,
                doc_day: r.doc_day || "",
                desk_name: r.desk_name || "",
                currency: r.currency || "UAH",
                doc_amount: r.doc_amount,
                issued_amount: avail,
                spent_amount: spent
              });
              close();
              renderDoc();
            };
          });
        } catch (e) {
          body.innerHTML = `<div class="ao-empty-row">${esc(errText(e))}</div>`;
        }
      }
      chkAll.onchange = loadOpen;
      loadOpen();
    }

    /* ---------- Печатная форма Авансового отчёта ---------- */
    function renderPrintHtml(d, s) {
      const stLbl = d.status === "posted" ? tr("Проведён", "Проведено", "Posted") : d.status === "cancelled" ? tr("Отменён", "Скасовано", "Cancelled") : tr("Черновик", "Чернетка", "Draft");
      return `<div class="ao-print-only">
        <h2>${esc(tr("Авансовый отчёт", "Авансовий звіт", "Advance Report"))} № ${esc(d.doc_no || "")} ${esc(tr("от", "від", "of"))} ${esc(fmtDay(d.doc_day))} (${esc(stLbl)})</h2>
        <div class="ao-print-meta">
          <b>${esc(tr("Организация:", "Організація:", "Company:"))}</b> ${esc(d.org_name || "—")} ·
          <b>${esc(tr("Физ. лицо (подотчётник):", "Фіз. особа:", "Person:"))}</b> ${esc(d.person_name || "—")}
          ${d.warehouse_name ? ` · <b>${esc(tr("Склад:", "Склад:", "Warehouse:"))}</b> ${esc(d.warehouse_name)}` : ""}
          ${d.purpose ? ` · <b>${esc(tr("Назначение:", "Призначення:", "Purpose:"))}</b> ${esc(d.purpose)}` : ""}
          ${d.default_dept ? `<div><b>${esc(tr("Подразделение:", "Підрозділ:", "Department:"))}</b> ${esc(d.default_dept)}${d.responsible_name ? ` · <b>${esc(tr("Ответственный:", "Відповідальний:", "Responsible:"))}</b> ${esc(d.responsible_name)}` : ""}</div>` : ""}
          ${d.comment ? `<div><b>${esc(tr("Комментарий:", "Коментар:", "Comment:"))}</b> ${esc(d.comment)}</div>` : ""}
        </div>
        ${d.advance_lines.length ? `<div class="ao-print-sec"><h4>1. ${esc(tr("Выданные авансы", "Видані аванси", "Issued advances"))}</h4>
          <table class="ao-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Документ аванса", "Документ авансу", "Document"))}</th><th class="num">${esc(tr("Выдано", "Видано", "Issued"))}</th><th class="num">${esc(tr("Израсходовано", "Витрачено", "Spent"))}</th></tr></thead>
          <tbody>${d.advance_lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.doc_label || "—")}</td><td class="num">${esc(fmtMoney(x.issued_amount || x.doc_amount))}</td><td class="num">${esc(fmtMoney(x.spent_amount))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${d.goods_lines.length ? `<div class="ao-print-sec"><h4>${esc(tr("Товары", "Товари", "Goods"))}</h4>
          <table class="ao-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Поставщик", "Постачальник", "Supplier"))}</th><th>${esc(tr("Номенклатура", "Номенклатура", "Item"))}</th><th>${esc(tr("Склад", "Склад", "Warehouse"))}</th><th class="num">${esc(tr("Кол-во", "К-сть", "Qty"))}</th><th class="num">${esc(tr("Цена", "Ціна", "Price"))}</th><th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th></tr></thead>
          <tbody>${d.goods_lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.supplier || "—")}</td><td>${esc(x.item || "—")}</td><td>${esc(x.warehouse || d.warehouse_name || "—")}</td><td class="num">${esc(x.qty)} ${esc(x.unit || "")}</td><td class="num">${esc(fmtMoney(x.price))}</td><td class="num">${esc(fmtMoney(x.amount))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${d.payment_lines.length ? `<div class="ao-print-sec"><h4>${esc(tr("Оплата поставщикам", "Оплата постачальникам", "Supplier payments"))}</h4>
          <table class="ao-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Контрагент / Договор", "Контрагент / Договір", "Counterparty"))}</th><th>${esc(tr("Документ расчётов", "Документ розрахунків", "Document"))}</th><th>${esc(tr("Содержание", "Зміст", "Note"))}</th><th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th></tr></thead>
          <tbody>${d.payment_lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc([x.counterparty, x.contract].filter(Boolean).join(" / ") || "—")}</td><td>${esc(x.settle_doc || "—")}</td><td>${esc(x.content || "—")}</td><td class="num">${esc(fmtMoney(x.amount))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${d.other_lines.length ? `<div class="ao-print-sec"><h4>${esc(tr("Прочее (затраты и услуги)", "Інше (витрати та послуги)", "Other costs"))}</h4>
          <table class="ao-print-tbl"><thead><tr><th>№</th><th>${esc(tr("Подразделение", "Підрозділ", "Dept"))}</th><th>${esc(tr("Контрагент", "Контрагент", "Vendor"))}</th><th>${esc(tr("Номенклатура / Содержание", "Номенклатура / Зміст", "Details"))}</th><th>${esc(tr("Статья / Аналитика", "Стаття / Аналітика", "Item"))}</th><th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th></tr></thead>
          <tbody>${d.other_lines.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.dept || d.default_dept || "—")}</td><td>${esc(x.counterparty || "—")}</td><td>${esc([x.item, x.content].filter(Boolean).join(" · ") || "—")}</td><td>${esc([x.cost_item, x.analytics, x.project].filter(Boolean).join(" · ") || "—")}</td><td class="num">${esc(fmtMoney(x.amount))}</td></tr>`).join("")}</tbody></table></div>` : ""}
        <div class="ao-print-sec"><b>${esc(tr("Израсходовано авансов:", "Витрачено авансів:", "Advances:"))} ${esc(fmtMoney(s.adv))} · ${esc(tr("По отчёту:", "За звітом:", "Reported:"))} ${esc(fmtMoney(s.rep))} · ${esc(tr("Приложение:", "Додаток:", "Attachments:"))} ${Number(d.docs_count) || 0} ${esc(tr("док.", "док.", "docs"))}</b></div>
        <div class="ao-print-signs">
          <div class="ao-print-sign">${esc(tr("Подотчётное лицо", "Підзвітна особа", "Accountable person"))}</div>
          <div class="ao-print-sign">${esc(tr("Бухгалтер", "Бухгалтер", "Accountant"))}</div>
          <div class="ao-print-sign">${esc(tr("Утвердил(а)", "Затвердив(ла)", "Approved by"))}</div>
        </div>
      </div>`;
    }

    /* ---------- ЖУРНАЛ АВАНСОВЫХ ОТЧЁТОВ ---------- */
    function renderList() {
      const d = listData || {}, tot = d.totals || {}, docs = d.docs || [];
      const canEdit = !!(refs && refs.can_edit);
      root.innerHTML = `
      <div class="ao-top">
        <h1 class="page-title">📋 ${esc(tr("Авансовые отчёты", "Авансові звіти", "Advance Reports"))}</h1>
        <div class="ao-top-acts">
          <div class="wd-nav">
            <button type="button" id="aoMPrev" aria-label="‹">‹</button>
            <span class="wd-mon-lbl">${esc(fmtMon(mon, ctx.lang))}</span>
            <button type="button" id="aoMNext" aria-label="›">›</button>
          </div>
          ${canEdit ? `<button type="button" class="btn btn-primary" id="aoNewBtn">+ ${esc(tr("Новый авансовый отчёт", "Новий авансовий звіт", "New advance report"))}</button>` : ""}
        </div>
      </div>
      <div class="ao-kpis">
        <div class="ao-kpi"><small>${esc(tr("Отчётов на сайте", "Звітів на сайті", "Site reports"))}</small><b>${tot.site_count || 0}</b></div>
        <div class="ao-kpi"><small>${esc(tr("Отчётов из 1С", "Звітів з 1С", "1C reports"))}</small><b>${tot.onec_count || 0}</b></div>
        <div class="ao-kpi ok"><small>${esc(tr("Закрыто авансов", "Закрито авансів", "Advances closed"))}</small><b class="num">${esc(fmtMoney(tot.advances_total || 0))}</b></div>
        <div class="ao-kpi acc"><small>${esc(tr("Всего по отчётам", "Всього за звітами", "Total reported"))}</small><b class="num">${esc(fmtMoney(tot.report_total || 0))}</b></div>
      </div>
      <div class="ao-bar">
        <div class="ao-bar-l">
          <div class="seg" id="aoSrcSeg">
            <button type="button" class="${srcFlt === "all" ? "on" : ""}" data-src="all">${esc(tr("Все", "Усі", "All"))}</button>
            <button type="button" class="${srcFlt === "site" ? "on" : ""}" data-src="site">${esc(tr("Сайт", "Сайт", "Site"))}</button>
            <button type="button" class="${srcFlt === "1c" ? "on" : ""}" data-src="1c">1С</button>
          </div>
          <label class="check-row"><input type="checkbox" id="aoShowAll"${showAll ? " checked" : ""}> ${esc(tr("За все месяцы", "За всі місяці", "All months"))}</label>
        </div>
        <div class="ao-bar-r">
          <input type="search" class="input ao-search" id="aoQ" value="${esc(qFlt)}" placeholder="${esc(tr("Поиск по физлицу, номеру, подразделению…", "Пошук за фізособою, номером…", "Search…"))}">
        </div>
      </div>
      <div class="ao-tbl-wrap">
        <table class="ao-tbl">
          <thead><tr>
            <th>${esc(tr("Номер", "Номер", "No."))}</th>
            <th>${esc(tr("Дата", "Дата", "Date"))}</th>
            <th>${esc(tr("Статус", "Статус", "Status"))}</th>
            <th>${esc(tr("Физ. лицо (подотчётник)", "Фіз. особа", "Person"))}</th>
            <th>${esc(tr("Подразделение / Комментарий", "Підрозділ / Коментар", "Dept / Note"))}</th>
            <th class="num">${esc(tr("Авансы", "Аванси", "Advances"))}</th>
            <th class="num">${esc(tr("По отчёту", "За звітом", "Reported"))}</th>
            <th>${esc(tr("Действия", "Дії", "Actions"))}</th>
          </tr></thead>
          <tbody>
            ${docs.map((x) => {
              const isSite = x.source === "site";
              const stLbl = x.status === "posted" ? tr("Проведён", "Проведено", "Posted") : x.status === "draft" ? tr("Черновик", "Чернетка", "Draft") : tr("Отменён", "Скасовано", "Cancelled");
              const openAttr = isSite ? `data-open-site="${x.id}"` : `data-open-onec="${esc(x.onec_id)}"`;
              const tabsHint = [
                x.adv_cnt ? `Ав:${x.adv_cnt}` : "",
                x.goods_cnt ? `Тов:${x.goods_cnt}` : "",
                x.pay_cnt ? `Опл:${x.pay_cnt}` : "",
                x.other_cnt ? `Проч:${x.other_cnt}` : ""
              ].filter(Boolean).join(" · ");
              return `<tr class="click" ${openAttr}>
                <td><b>${esc(x.doc_no || "—")}</b></td>
                <td>${esc(fmtDay(x.doc_day))}</td>
                <td><div class="ao-st-col">
                  <span class="ao-badge ${esc(x.status)}">${esc(stLbl)}</span>
                  ${!isSite ? `<span class="ao-badge src1c">1С</span>` : ""}
                </div></td>
                <td><b>${esc(x.person_name || "—")}</b>${tabsHint ? `<div class="ao-hint">${esc(tabsHint)}</div>` : ""}</td>
                <td><div>${esc(x.default_dept || x.warehouse_name || x.org_name || "—")}</div>${x.comment || x.purpose ? `<div class="ao-hint">${esc(x.comment || x.purpose)}</div>` : ""}</td>
                <td class="num">${esc(fmtMoney(x.advances_total))}</td>
                <td class="num"><b>${esc(fmtMoney(x.report_total))}</b></td>
                <td><div class="ao-row-acts">
                  <button type="button" class="btn btn-sm" ${openAttr} title="${esc(isSite ? tr("Открыть / Изменить", "Відкрити / Змінити", "Open / Edit") : tr("Открыть просмотр", "Відкрити", "View"))}">${isSite ? "✏️" : "👁"}</button>
                  ${isSite && canEdit && x.status !== "cancelled" ? `<button type="button" class="btn btn-sm" data-del-id="${x.id}" data-del-st="${esc(x.status)}" data-del-no="${esc(x.doc_no)}" title="${esc(x.status === "draft" ? tr("Удалить черновик", "Видалити чернетку", "Delete draft") : tr("Отменить документ", "Скасувати", "Cancel"))}">🗑</button>` : ""}
                </div></td>
              </tr>`;
            }).join("") || `<tr><td colspan="8" class="ao-empty-row">${esc(tr("За этот период авансовых отчётов нет.", "За цей період авансових звітів немає.", "No advance reports in this period."))}</td></tr>`}
          </tbody>
        </table>
      </div>`;

      root.querySelector("#aoMPrev").onclick = () => { mon = shiftMon(mon, -1); load(); };
      root.querySelector("#aoMNext").onclick = () => { mon = shiftMon(mon, 1); load(); };
      const nb = root.querySelector("#aoNewBtn");
      if (nb) nb.onclick = () => { doc = emptyDoc(); tab = "adv"; view = "doc"; renderDoc(); };
      root.querySelectorAll("#aoSrcSeg [data-src]").forEach((b) => {
        b.onclick = () => { srcFlt = b.dataset.src; load(); };
      });
      root.querySelector("#aoShowAll").onchange = (e) => { showAll = e.target.checked; load(); };
      let qt = null;
      root.querySelector("#aoQ").oninput = (e) => {
        qFlt = e.target.value;
        clearTimeout(qt);
        qt = setTimeout(() => load(), 260);
      };
      root.querySelectorAll("[data-open-site]").forEach((el) => {
        el.onclick = (ev) => {
          if (ev.target.closest("[data-del-id]")) return;
          if (el.tagName === "BUTTON") ev.stopPropagation();
          openDoc({ id: Number(el.dataset.openSite) });
        };
      });
      root.querySelectorAll("[data-open-onec]").forEach((el) => {
        el.onclick = (ev) => {
          if (el.tagName === "BUTTON") ev.stopPropagation();
          openDoc({ onec_id: el.dataset.openOnec });
        };
      });
      root.querySelectorAll("[data-del-id]").forEach((b) => {
        b.onclick = async (ev) => {
          ev.stopPropagation();
          if (await deleteOrCancel(b.dataset.delId, b.dataset.delSt, b.dataset.delNo)) load();
        };
      });
    }

    /* ---------- ОКНО ДОКУМЕНТА «АВАНСОВЫЙ ОТЧЁТ» (1-в-1 КАК В 1С) ---------- */
    function renderDoc() {
      if (!doc) doc = emptyDoc();
      const r = refs || {};
      const is1c = doc.source === "1c";
      const canEdit = !is1c && !!r.can_edit && doc.status !== "cancelled";
      const s = calcSums(doc);
      const stLbl = is1c
        ? tr("Из 1С (только просмотр)", "З 1С (лише перегляд)", "From 1C (read-only)")
        : doc.status === "posted" ? tr("Проведён", "Проведено", "Posted")
        : doc.status === "cancelled" ? tr("Отменён", "Скасовано", "Cancelled")
        : tr("Черновик", "Чернетка", "Draft");

      const tabs = [
        ["adv", tr("Авансы", "Аванси", "Advances"), doc.advance_lines.length, s.adv],
        ["goods", tr("Товары", "Товари", "Goods"), doc.goods_lines.length, s.gds],
        ["pay", tr("Оплата", "Оплата", "Payments"), doc.payment_lines.length, s.pay],
        ["other", tr("Прочее", "Інше", "Other"), doc.other_lines.length, s.oth],
        ["extra", tr("Дополнительно", "Додатково", "Extra"), null, 0]
      ];

      let tabContent = "";
      if (tab === "adv") {
        tabContent = `
        <div class="ao-tbar">
          <div class="ao-tbar-l">
            ${canEdit ? `<button type="button" class="btn btn-primary" id="aoPickRko">+ ${esc(tr("Подобрать РКО подотчётника", "Підібрати РКО підзвітної особи", "Pick issued RKO"))}</button>
            <button type="button" class="btn" id="aoAddRow">+ ${esc(tr("Добавить вручную", "Додати вручну", "Add row"))}</button>
            ${doc.advance_lines.length && s.rep > 0 ? `<button type="button" class="btn" id="aoMatchAdv">= ${esc(tr("Заполнить по сумме отчёта", "Заповнити за сумою звіту", "Match report sum"))}</button>` : ""}` : ""}
          </div>
          <span class="ao-hint">${esc(tr("РКО, по которым подотчётнику были выданы деньги", "РКО, за якими підзвітній особі видали гроші", "Cash RKOs issued to this person"))}</span>
        </div>
        <div class="ao-grid-wrap">
          <table class="ao-grid">
            <thead><tr>
              <th class="ao-num-col">№</th>
              <th>${esc(tr("Документ аванса", "Документ авансу", "Advance document"))}</th>
              <th>${esc(tr("Касса", "Каса", "Desk"))}</th>
              <th class="num">${esc(tr("Сумма документа", "Сума документа", "Doc sum"))}</th>
              <th class="num">${esc(tr("Выдано / Остаток", "Видано / Залишок", "Issued"))}</th>
              <th class="num">${esc(tr("Израсходовано", "Витрачено", "Spent"))}</th>
              ${canEdit ? `<th class="ao-del-col"></th>` : ""}
            </tr></thead>
            <tbody>
              ${doc.advance_lines.map((ln, i) => `<tr data-ri="${i}">
                <td class="ao-num-col">${i + 1}</td>
                <td><input class="ao-cinp" type="text" data-k="doc_label" value="${esc(ln.doc_label || "")}" placeholder="${esc(tr("Расходный кассовый ордер…", "Видатковий касовий ордер…", "RKO document…"))}"${canEdit ? "" : " disabled"}></td>
                <td class="ao-cell-sm"><input class="ao-cinp" type="text" data-k="desk_name" value="${esc(ln.desk_name || "")}"${canEdit ? "" : " disabled"}></td>
                <td class="ao-cell-amt"><input class="ao-cinp num" type="number" step="0.01" min="0" data-k="doc_amount" value="${esc(ln.doc_amount || "")}"${canEdit ? "" : " disabled"}></td>
                <td class="ao-cell-amt"><input class="ao-cinp num" type="number" step="0.01" min="0" data-k="issued_amount" value="${esc(ln.issued_amount || "")}"${canEdit ? "" : " disabled"}></td>
                <td class="ao-cell-amt"><input class="ao-cinp num" type="number" step="0.01" min="0" data-k="spent_amount" value="${esc(ln.spent_amount || "")}"${canEdit ? "" : " disabled"}></td>
                ${canEdit ? `<td class="ao-del-col"><button type="button" class="ao-xbtn" data-del="${i}">✕</button></td>` : ""}
              </tr>`).join("") || `<tr><td colspan="${canEdit ? 7 : 6}" class="ao-empty-row">${esc(tr("Авансы не выбраны. Нажмите «+ Подобрать РКО подотчётника», чтобы подтянуть выданные деньги.", "Аванси не обрано. Натисніть «+ Підібрати РКО».", "No advances selected."))}</td></tr>`}
            </tbody>
          </table>
        </div>`;
      } else if (tab === "goods") {
        tabContent = `
        <div class="ao-tbar">
          <div class="ao-tbar-l">${canEdit ? `<button type="button" class="btn btn-primary" id="aoAddRow">+ ${esc(tr("Добавить товар", "Додати товар", "Add item"))}</button>` : ""}</div>
          <span class="ao-hint">${esc(tr("ТМЦ, материалы и товары, купленные подотчётником на склад", "ТМЦ, матеріали й товари, куплені підзвітною особою на склад", "Goods purchased to warehouse"))}</span>
        </div>
        <div class="ao-grid-wrap">
          <table class="ao-grid">
            <thead><tr>
              <th class="ao-num-col">№</th>
              <th>${esc(tr("Поставщик / Договор", "Постачальник / Договір", "Supplier / Contract"))}</th>
              <th>${esc(tr("Номенклатура", "Номенклатура", "Item"))}</th>
              <th>${esc(tr("Склад", "Склад", "Warehouse"))}</th>
              <th class="num">${esc(tr("Кол-во", "К-сть", "Qty"))}</th>
              <th>${esc(tr("Ед.", "Од.", "Unit"))}</th>
              <th class="num">${esc(tr("Цена", "Ціна", "Price"))}</th>
              <th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th>
              <th>${esc(tr("Вход. документ", "Вхід. документ", "Incoming doc"))}</th>
              ${canEdit ? `<th class="ao-del-col"></th>` : ""}
            </tr></thead>
            <tbody>
              ${doc.goods_lines.map((ln, i) => `<tr data-ri="${i}">
                <td class="ao-num-col">${i + 1}</td>
                <td><div class="ao-cell-stack">
                  <button type="button" class="ao-cpick" data-pick-cp="${i}" data-pick-f="supplier"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.supplier ? "" : " ao-pick-ph"}">${esc(ln.supplier || tr("Поставщик…", "Постачальник…", "Supplier…"))}</span><span class="ao-pick-ic">▾</span></button>
                  <input class="ao-cinp" type="text" data-k="contract" value="${esc(ln.contract || "")}" placeholder="${esc(tr("Договор…", "Договір…", "Contract…"))}"${canEdit ? "" : " disabled"}>
                </div></td>
                <td><button type="button" class="ao-cpick" data-pick-item="${i}" data-pick-f="item"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.item ? "" : " ao-pick-ph"}">${esc(ln.item || tr("Номенклатура…", "Номенклатура…", "Item…"))}</span><span class="ao-pick-ic">▾</span></button></td>
                <td><button type="button" class="ao-cpick" data-pick-wh="${i}"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.warehouse ? "" : " ao-pick-ph"}">${esc(ln.warehouse || tr("Склад…", "Склад…", "Warehouse…"))}</span><span class="ao-pick-ic">▾</span></button></td>
                <td class="ao-cell-sm"><input class="ao-cinp num" type="number" step="0.001" min="0" data-k="qty" value="${esc(ln.qty || "")}"${canEdit ? "" : " disabled"}></td>
                <td class="ao-cell-sm"><input class="ao-cinp" type="text" data-k="unit" value="${esc(ln.unit || "шт")}"${canEdit ? "" : " disabled"}></td>
                <td class="ao-cell-amt"><input class="ao-cinp num" type="number" step="0.01" min="0" data-k="price" value="${esc(ln.price || "")}"${canEdit ? "" : " disabled"}></td>
                <td class="ao-cell-amt"><input class="ao-cinp num" type="number" step="0.01" min="0" data-k="amount" value="${esc(ln.amount || "")}"${canEdit ? "" : " disabled"}></td>
                <td><div class="ao-cell-stack">
                  <input class="ao-cinp" type="text" data-k="in_doc_no" value="${esc(ln.in_doc_no || "")}" placeholder="${esc(tr("№ чека/накл.", "№ чека/накл.", "Doc no."))}"${canEdit ? "" : " disabled"}>
                  <input class="ao-cinp" type="date" data-k="in_doc_date" value="${esc((ln.in_doc_date || "").slice(0, 10))}"${canEdit ? "" : " disabled"}>
                </div></td>
                ${canEdit ? `<td class="ao-del-col"><button type="button" class="ao-xbtn" data-del="${i}">✕</button></td>` : ""}
              </tr>`).join("") || `<tr><td colspan="${canEdit ? 10 : 9}" class="ao-empty-row">${esc(tr("Строк товаров пока нет.", "Рядків товарів поки немає.", "No goods rows yet."))}</td></tr>`}
            </tbody>
          </table>
        </div>`;
      } else if (tab === "pay") {
        tabContent = `
        <div class="ao-tbar">
          <div class="ao-tbar-l">${canEdit ? `<button type="button" class="btn btn-primary" id="aoAddRow">+ ${esc(tr("Добавить оплату поставщику", "Додати оплату постачальнику", "Add payment"))}</button>` : ""}</div>
          <span class="ao-hint">${esc(tr("Оплата поставщикам за поступившие товары и услуги (закрытие долга)", "Оплата постачальникам за товари та послуги", "Supplier debt payments"))}</span>
        </div>
        <div class="ao-grid-wrap">
          <table class="ao-grid">
            <thead><tr>
              <th class="ao-num-col">№</th>
              <th>${esc(tr("Контрагент / Договор", "Контрагент / Договір", "Counterparty / Contract"))}</th>
              <th>${esc(tr("Документ расчётов", "Документ розрахунків", "Settlement doc"))}</th>
              <th>${esc(tr("Проект", "Проєкт", "Project"))}</th>
              <th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th>
              <th>${esc(tr("Содержание", "Зміст", "Description"))}</th>
              ${canEdit ? `<th class="ao-del-col"></th>` : ""}
            </tr></thead>
            <tbody>
              ${doc.payment_lines.map((ln, i) => `<tr data-ri="${i}">
                <td class="ao-num-col">${i + 1}</td>
                <td><div class="ao-cell-stack">
                  <button type="button" class="ao-cpick" data-pick-cp="${i}" data-pick-f="counterparty"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.counterparty ? "" : " ao-pick-ph"}">${esc(ln.counterparty || tr("Контрагент…", "Контрагент…", "Counterparty…"))}</span><span class="ao-pick-ic">▾</span></button>
                  <input class="ao-cinp" type="text" data-k="contract" value="${esc(ln.contract || "")}" placeholder="${esc(tr("Договор контрагента…", "Договір контрагента…", "Contract…"))}"${canEdit ? "" : " disabled"}>
                </div></td>
                <td><input class="ao-cinp" type="text" data-k="settle_doc" value="${esc(ln.settle_doc || "")}" placeholder="${esc(tr("Поступление товаров и услуг №…", "Надходження товарів і послуг №…", "Receipt doc…"))}"${canEdit ? "" : " disabled"}></td>
                <td><button type="button" class="ao-cpick" data-pick-proj="${i}"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.project ? "" : " ao-pick-ph"}">${esc(ln.project || tr("Проект…", "Проєкт…", "Project…"))}</span><span class="ao-pick-ic">▾</span></button></td>
                <td class="ao-cell-amt"><input class="ao-cinp num" type="number" step="0.01" min="0" data-k="amount" value="${esc(ln.amount || "")}"${canEdit ? "" : " disabled"}></td>
                <td><input class="ao-cinp" type="text" data-k="content" value="${esc(ln.content || "")}" placeholder="${esc(tr("Пояснение…", "Пояснення…", "Note…"))}"${canEdit ? "" : " disabled"}></td>
                ${canEdit ? `<td class="ao-del-col"><button type="button" class="ao-xbtn" data-del="${i}">✕</button></td>` : ""}
              </tr>`).join("") || `<tr><td colspan="${canEdit ? 7 : 6}" class="ao-empty-row">${esc(tr("Оплат поставщикам пока нет.", "Оплат постачальникам поки немає.", "No supplier payments yet."))}</td></tr>`}
            </tbody>
          </table>
        </div>`;
      } else if (tab === "other") {
        tabContent = `
        <div class="ao-tbar">
          <div class="ao-tbar-l">${canEdit ? `<button type="button" class="btn btn-primary" id="aoAddRow">+ ${esc(tr("Добавить затрату", "Додати витрату", "Add cost row"))}</button>` : ""}</div>
          <span class="ao-hint">${esc(tr("Затраты и услуги: нажмите на «Подразделение» — откроется светлое дерево папок из 1С", "Витрати і послуги: натисніть на «Підрозділ» — відкриється дерево папок із 1С", "Costs & services with 1C department folder tree"))}</span>
        </div>
        <div class="ao-grid-wrap">
          <table class="ao-grid">
            <thead><tr>
              <th class="ao-num-col">№</th>
              <th>${esc(tr("Подразделение (📁 папки 1С)", "Підрозділ (📁 папки 1С)", "Department"))}</th>
              <th>${esc(tr("Контрагент / Договор", "Контрагент / Договір", "Vendor / Contract"))}</th>
              <th>${esc(tr("Номенклатура / Содержание", "Номенклатура / Зміст", "Item / Details"))}</th>
              <th class="num">${esc(tr("Сумма", "Сума", "Amount"))}</th>
              <th>${esc(tr("Статья / Характер затрат", "Стаття / Характер витрат", "Cost item / Nature"))}</th>
              <th>${esc(tr("Аналитика / Проект", "Аналітика / Проєкт", "Analytics / Project"))}</th>
              ${canEdit ? `<th class="ao-del-col"></th>` : ""}
            </tr></thead>
            <tbody>
              ${doc.other_lines.map((ln, i) => `<tr data-ri="${i}">
                <td class="ao-num-col">${i + 1}</td>
                <td><button type="button" class="ao-cpick" data-pick-dept="${i}"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.dept ? "" : " ao-pick-ph"}">📁 ${esc(ln.dept || tr("Выбрать папку…", "Обрати папку…", "Pick folder…"))}</span><span class="ao-pick-ic">▾</span></button></td>
                <td><div class="ao-cell-stack">
                  <button type="button" class="ao-cpick" data-pick-cp="${i}" data-pick-f="counterparty"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.counterparty ? "" : " ao-pick-ph"}">${esc(ln.counterparty || tr("Контрагент…", "Контрагент…", "Vendor…"))}</span><span class="ao-pick-ic">▾</span></button>
                  <input class="ao-cinp" type="text" data-k="contract" value="${esc(ln.contract || "")}" placeholder="${esc(tr("Договор…", "Договір…", "Contract…"))}"${canEdit ? "" : " disabled"}>
                </div></td>
                <td><div class="ao-cell-stack">
                  <button type="button" class="ao-cpick" data-pick-item="${i}" data-pick-f="item"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.item ? "" : " ao-pick-ph"}">${esc(ln.item || tr("Услуга / номенклатура…", "Послуга / номенклатура…", "Service…"))}</span><span class="ao-pick-ic">▾</span></button>
                  <input class="ao-cinp" type="text" data-k="content" value="${esc(ln.content || "")}" placeholder="${esc(tr("Содержание…", "Зміст…", "Description…"))}"${canEdit ? "" : " disabled"}>
                </div></td>
                <td class="ao-cell-amt"><input class="ao-cinp num" type="number" step="0.01" min="0" data-k="amount" value="${esc(ln.amount || "")}"${canEdit ? "" : " disabled"}></td>
                <td><div class="ao-cell-stack">
                  <button type="button" class="ao-cpick" data-pick-ci="${i}"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.cost_item ? "" : " ao-pick-ph"}">${esc(ln.cost_item || tr("Статья затрат…", "Стаття витрат…", "Cost item…"))}</span><span class="ao-pick-ic">▾</span></button>
                  <select class="ao-csel" data-k="nature"${canEdit ? "" : " disabled"}>
                    <option value="">— ${esc(tr("Характер затрат", "Характер витрат", "Nature"))} —</option>
                    ${NATURES.map((n) => `<option value="${esc(n)}"${ln.nature === n ? " selected" : ""}>${esc(n)}</option>`).join("")}
                  </select>
                </div></td>
                <td><div class="ao-cell-stack">
                  <button type="button" class="ao-cpick" data-pick-ng="${i}"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.analytics ? "" : " ao-pick-ph"}">${esc(ln.analytics || tr("Аналитика (группа)…", "Аналітика…", "Analytics…"))}</span><span class="ao-pick-ic">▾</span></button>
                  <button type="button" class="ao-cpick" data-pick-proj="${i}"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${ln.project ? "" : " ao-pick-ph"}">${esc(ln.project || tr("Проект…", "Проєкт…", "Project…"))}</span><span class="ao-pick-ic">▾</span></button>
                </div></td>
                ${canEdit ? `<td class="ao-del-col"><button type="button" class="ao-xbtn" data-del="${i}">✕</button></td>` : ""}
              </tr>`).join("") || `<tr><td colspan="${canEdit ? 8 : 7}" class="ao-empty-row">${esc(tr("Строк прочих затрат пока нет. Нажмите «+ Добавить затрату».", "Рядків інших витрат поки немає.", "No other cost rows yet."))}</td></tr>`}
            </tbody>
          </table>
        </div>`;
      } else {
        tabContent = `<div class="ao-extra">
          <div class="ao-row">
            <span class="ao-row-lbl">${esc(tr("Подразделение:", "Підрозділ:", "Department:"))}</span>
            <div class="ao-row-val">
              <button type="button" class="ao-pick" id="aoHdrDept"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${doc.default_dept ? "" : " ao-pick-ph"}">📁 ${esc(doc.default_dept || tr("Выбрать из дерева 1С…", "Обрати з дерева 1С…", "Pick from 1C tree…"))}</span><span class="ao-pick-ic">▾</span></button>
            </div>
          </div>
          <div class="ao-row">
            <span class="ao-row-lbl">${esc(tr("Ответственный:", "Відповідальний:", "Responsible:"))}</span>
            <div class="ao-row-val"><input class="input" type="text" data-hdr="responsible_name" value="${esc(doc.responsible_name || "")}"${canEdit ? "" : " disabled"}></div>
          </div>
          <div class="ao-row">
            <span class="ao-row-lbl">${esc(tr("Проект (ТМЦ):", "Проєкт (ТМЦ):", "Project:"))}</span>
            <div class="ao-row-val">
              <button type="button" class="ao-pick" id="aoHdrProj"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${doc.default_project ? "" : " ao-pick-ph"}">${esc(doc.default_project || tr("Выбрать проект…", "Обрати проєкт…", "Pick project…"))}</span><span class="ao-pick-ic">▾</span></button>
            </div>
          </div>
        </div>`;
      }

      const diffCls = Math.abs(s.diff) < 0.005 ? "ok" : s.diff < 0 ? "over" : "warn";
      const diffTxt = Math.abs(s.diff) < 0.005
        ? "0,00 ₴ ✓"
        : s.diff < 0
          ? tr("Перерасход ", "Перевитрата ", "Overspent ") + fmtMoney(Math.abs(s.diff))
          : tr("Остаток аванса ", "Залишок авансу ", "Remaining ") + fmtMoney(s.diff);

      root.innerHTML = `
      <div class="ao-win">
        <div class="ao-win-bar">
          <div class="ao-win-title">
            <button type="button" class="btn btn-sm" id="aoBack">← ${esc(tr("Журнал", "Журнал", "Log"))}</button>
            <span>${esc(tr("Авансовый отчёт", "Авансовий звіт", "Advance Report"))} ${esc(doc.doc_no || "")}</span>
            <span class="ao-badge ${is1c ? "src1c" : esc(doc.status)}">${esc(stLbl)}</span>
          </div>
          <div class="ao-win-acts">
            ${canEdit ? `<button type="button" class="btn" id="aoSaveDraft">${esc(tr("Записать", "Записати", "Save draft"))}</button>
            <button type="button" class="btn btn-primary" id="aoPostBtn">✓ ${esc(doc.status === "posted" ? tr("Перепровести", "Перепровести", "Re-post") : tr("Провести", "Провести", "Post"))}</button>` : ""}
            ${r.can_edit && (doc.id || is1c) ? `<button type="button" class="btn" id="aoCopyBtn">📋 ${esc(is1c ? tr("Копия на сайте", "Копія на сайті", "Copy to site") : tr("Копировать", "Копіювати", "Copy"))}</button>` : ""}
            <button type="button" class="btn" id="aoPrintBtn">🖨 ${esc(tr("Печать", "Друк", "Print"))}</button>
            ${!is1c && r.can_edit && doc.id && doc.status !== "cancelled" ? `<button type="button" class="btn btn-danger" id="aoDelBtn">🗑 ${esc(doc.status === "draft" ? tr("Удалить", "Видалити", "Delete") : tr("Отменить", "Скасувати", "Cancel"))}</button>` : ""}
          </div>
        </div>

        <div class="ao-hdr">
          <div class="ao-hdr-col">
            <div class="ao-row">
              <span class="ao-row-lbl">${esc(tr("Номер:", "Номер:", "Number:"))}</span>
              <div class="ao-date-pair">
                <input class="input ao-no" type="text" value="${esc(doc.doc_no || "")}" disabled>
                <span class="ao-row-lbl">${esc(tr("от:", "від:", "date:"))}</span>
                <input class="input" type="date" data-hdr="doc_day" value="${esc(doc.doc_day || isoToday())}"${canEdit ? "" : " disabled"}>
              </div>
            </div>
            <div class="ao-row">
              <span class="ao-row-lbl">${esc(tr("Организация:", "Організація:", "Company:"))}</span>
              <div class="ao-row-val">
                <button type="button" class="ao-pick" id="aoPickOrg"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${doc.org_name ? "" : " ao-pick-ph"}">${esc(doc.org_name || tr("Выберите организацию…", "Оберіть організацію…", "Select company…"))}</span><span class="ao-pick-ic">▾</span></button>
              </div>
            </div>
            <div class="ao-row">
              <span class="ao-row-lbl">${esc(tr("Физ. лицо *:", "Фіз. особа *:", "Person *:"))}</span>
              <div class="ao-row-val">
                <button type="button" class="ao-pick" id="aoPickPerson"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${doc.person_name ? "" : " ao-pick-ph"}">${esc(doc.person_name || tr("Выберите подотчётника…", "Оберіть підзвітну особу…", "Select person…"))}</span><span class="ao-pick-ic">▾</span></button>
              </div>
            </div>
          </div>

          <div class="ao-hdr-col">
            <div class="ao-row">
              <span class="ao-row-lbl">${esc(tr("Отразить в:", "Відобразити в:", "Reflect in:"))}</span>
              <div class="ao-inline-checks">
                <label class="check-row"><input type="checkbox" id="aoChkMgmt"${doc.reflect_mgmt ? " checked" : ""}${canEdit ? "" : " disabled"}> ${esc(tr("упр. учёте", "упр. обліку", "mgmt"))}</label>
                <label class="check-row"><input type="checkbox" id="aoChkBux"${doc.reflect_bux ? " checked" : ""}${canEdit ? "" : " disabled"}> ${esc(tr("бух. учёте", "бух. обліку", "acct"))}</label>
              </div>
            </div>
            <div class="ao-row">
              <span class="ao-row-lbl">${esc(tr("На склад:", "На склад:", "Warehouse:"))}</span>
              <div class="ao-row-val">
                <button type="button" class="ao-pick" id="aoPickWh"${canEdit ? "" : " disabled"}><span class="ao-pick-txt${doc.warehouse_name ? "" : " ao-pick-ph"}">${esc(doc.warehouse_name || tr("Склад (если есть товары)…", "Склад…", "Warehouse…"))}</span><span class="ao-pick-ic">▾</span></button>
              </div>
            </div>
            <div class="ao-row">
              <span class="ao-row-lbl">${esc(tr("Назначение:", "Призначення:", "Purpose:"))}</span>
              <div class="ao-row-val"><input class="input" type="text" data-hdr="purpose" value="${esc(doc.purpose || "")}" placeholder="${esc(tr("На что выдавался аванс…", "На що видавався аванс…", "Purpose…"))}"${canEdit ? "" : " disabled"}></div>
            </div>
          </div>
        </div>

        <div class="ao-tabs">
          ${tabs.map(([k, lbl, cnt, sm]) => `<button type="button" class="ao-tab${tab === k ? " on" : ""}" data-tab="${k}">${esc(lbl)}${cnt !== null ? ` <span class="ao-tab-cnt" data-tcnt="${k}">(${cnt}${sm > 0 ? " · " + fmtMoney(sm) : ""})</span>` : ""}</button>`).join("")}
        </div>

        ${tabContent}

        <div class="ao-foot">
          <div class="ao-foot-l">
            <div class="ao-docs-line">
              <span>${esc(tr("Приложение:", "Додаток:", "Attachments:"))}</span>
              <input class="input" type="number" min="0" max="9999" data-hdr="docs_count" value="${esc(doc.docs_count || 0)}"${canEdit ? "" : " disabled"}>
              <span>${esc(tr("документов", "документів", "documents"))}</span>
            </div>
            <div class="ao-row">
              <span class="ao-row-lbl">${esc(tr("Комментарий:", "Коментар:", "Comment:"))}</span>
              <div class="ao-row-val"><input class="input" type="text" data-hdr="comment" value="${esc(doc.comment || "")}" placeholder="${esc(tr("Общий комментарий к отчёту…", "Загальний коментар…", "Comment…"))}"${canEdit ? "" : " disabled"}></div>
            </div>
          </div>
          <div class="ao-foot-r">
            <div class="ao-sum-line"><span>${esc(tr("Израсходовано авансов, грн:", "Витрачено авансів, грн:", "Advances spent:"))}</span><b id="aoSumAdv">${esc(fmtMoney(s.adv))}</b></div>
            <div class="ao-sum-line"><span>${esc(tr("По отчёту, грн:", "За звітом, грн:", "Total reported:"))}</span><b id="aoSumRep">${esc(fmtMoney(s.rep))}</b></div>
            <div class="ao-sum-line ${diffCls}" id="aoSumDiffRow"><span>${esc(tr("Баланс:", "Баланс:", "Balance:"))}</span><b id="aoSumDiff">${esc(diffTxt)}</b></div>
          </div>
        </div>
      </div>
      ${renderPrintHtml(doc, s)}`;

      function refreshTotalsUI() {
        const c = calcSums(doc);
        const aEl = root.querySelector("#aoSumAdv"), rEl = root.querySelector("#aoSumRep"), dEl = root.querySelector("#aoSumDiff"), dRow = root.querySelector("#aoSumDiffRow");
        if (aEl) aEl.textContent = fmtMoney(c.adv);
        if (rEl) rEl.textContent = fmtMoney(c.rep);
        if (dEl) {
          dEl.textContent = Math.abs(c.diff) < 0.005 ? "0,00 ₴ ✓"
            : c.diff < 0 ? tr("Перерасход ", "Перевитрата ", "Overspent ") + fmtMoney(Math.abs(c.diff))
            : tr("Остаток аванса ", "Залишок авансу ", "Remaining ") + fmtMoney(c.diff);
        }
        if (dRow) {
          dRow.classList.remove("ok", "warn", "over");
          dRow.classList.add(Math.abs(c.diff) < 0.005 ? "ok" : c.diff < 0 ? "over" : "warn");
        }
        const mp = { adv: [doc.advance_lines.length, c.adv], goods: [doc.goods_lines.length, c.gds], pay: [doc.payment_lines.length, c.pay], other: [doc.other_lines.length, c.oth] };
        Object.entries(mp).forEach(([k, [cnt, sm]]) => {
          const el = root.querySelector(`[data-tcnt="${k}"]`);
          if (el) el.textContent = `(${cnt}${sm > 0 ? " · " + fmtMoney(sm) : ""})`;
        });
      }

      // Навигация и кнопки окна
      root.querySelector("#aoBack").onclick = () => { view = "list"; load(); };
      root.querySelector("#aoPrintBtn").onclick = () => window.print();
      const cpBtn = root.querySelector("#aoCopyBtn");
      if (cpBtn) cpBtn.onclick = () => {
        doc = cloneAsNew(doc);
        ctx.toast(tr("Создана копия — проверьте дату и подберите аванс (РКО)", "Створено копію — перевірте дату й підберіть аванс", "Copy created"));
        renderDoc();
      };
      const delBtn = root.querySelector("#aoDelBtn");
      if (delBtn) delBtn.onclick = async () => {
        if (await deleteOrCancel(doc.id, doc.status, doc.doc_no)) { view = "list"; load(); }
      };

      // Шапка
      root.querySelectorAll("[data-hdr]").forEach((inp) => {
        inp.oninput = () => { doc[inp.dataset.hdr] = inp.type === "number" ? Math.max(0, Math.round(num(inp.value))) : inp.value; };
      });
      const cm = root.querySelector("#aoChkMgmt"), cb = root.querySelector("#aoChkBux");
      if (cm) cm.onchange = () => { doc.reflect_mgmt = !!cm.checked; };
      if (cb) cb.onchange = () => { doc.reflect_bux = !!cb.checked; };

      // Светлые пикеры шапки
      const pOrg = root.querySelector("#aoPickOrg");
      if (pOrg && canEdit) pOrg.onclick = () => openListModal({
        title: tr("Организация", "Організація", "Company"), items: r.orgs || [], initial: doc.org_name, esc, tr,
        onPick: (x) => { doc.org_name = x.name; renderDoc(); }
      });
      const pPer = root.querySelector("#aoPickPerson");
      if (pPer && canEdit) pPer.onclick = () => openListModal({
        title: tr("Физ. лицо (подотчётник)", "Фіз. особа (підзвітна особа)", "Accountable person"), items: r.persons || [], initial: doc.person_name, esc, tr,
        onPick: (x) => { doc.person_name = x.name; doc.person_1c = x.code_1c || ""; renderDoc(); }
      });
      const pWh = root.querySelector("#aoPickWh");
      if (pWh && canEdit) pWh.onclick = () => openListModal({
        title: tr("На склад", "На склад", "Warehouse"), items: r.warehouses || [], initial: doc.warehouse_name, esc, tr,
        onPick: (x) => { doc.warehouse_name = x.name; renderDoc(); }
      });
      const hDept = root.querySelector("#aoHdrDept");
      if (hDept && canEdit) hDept.onclick = () => openDeptTreeModal(r.dept_tree || [], esc, tr, (x) => { doc.default_dept = x.name; doc.default_dept_1c = x.id; renderDoc(); });
      const hProj = root.querySelector("#aoHdrProj");
      if (hProj && canEdit) hProj.onclick = () => openListModal({
        title: tr("Проект", "Проєкт", "Project"), items: r.projects || [], initial: doc.default_project, esc, tr,
        onPick: (x) => { doc.default_project = x.name; renderDoc(); }
      });

      // Переключение вкладок
      root.querySelectorAll("[data-tab]").forEach((b) => {
        b.onclick = () => { tab = b.dataset.tab; renderDoc(); };
      });

      // Команды табличных частей
      const prko = root.querySelector("#aoPickRko");
      if (prko) prko.onclick = openRkoPicker;
      const mAdv = root.querySelector("#aoMatchAdv");
      if (mAdv) mAdv.onclick = () => {
        let rest = calcSums(doc).rep;
        doc.advance_lines.forEach((ln, idx) => {
          const cap = num(ln.issued_amount) || num(ln.doc_amount) || rest;
          const linked = ln.op_id || ln.wait_id || ln.onec_id; // по выданному РКО больше остатка не закрываем, перерасход остаётся в разнице
          if (idx === doc.advance_lines.length - 1 && !linked) {
            ln.spent_amount = Math.max(0, Math.round(rest * 100) / 100);
          } else {
            const take = Math.min(cap, Math.max(0, rest));
            ln.spent_amount = Math.round(take * 100) / 100;
            rest = Math.round((rest - ln.spent_amount) * 100) / 100;
          }
        });
        renderDoc();
      };

      const arrMap = { adv: "advance_lines", goods: "goods_lines", pay: "payment_lines", other: "other_lines" };
      const curArr = arrMap[tab] ? doc[arrMap[tab]] : null;

      const addBtn = root.querySelector("#aoAddRow");
      if (addBtn && curArr) addBtn.onclick = () => {
        if (tab === "adv") {
          curArr.push({ op_id: null, wait_id: null, onec_id: "", doc_label: "", doc_day: doc.doc_day, desk_name: "", currency: "UAH", doc_amount: 0, issued_amount: 0, spent_amount: 0 });
        } else if (tab === "goods") {
          curArr.push({ supplier: "", contract: "", item: "", warehouse: doc.warehouse_name || "", qty: 1, unit: "шт", price: 0, amount: 0, in_doc_type: "", in_doc_date: doc.doc_day, in_doc_no: "" });
        } else if (tab === "pay") {
          curArr.push({ counterparty: "", contract: "", settle_doc: "", project: doc.default_project || "", amount: 0, content: "", in_doc_type: "", in_doc_date: "", in_doc_no: "" });
        } else if (tab === "other") {
          curArr.push({ dept: doc.default_dept || "", dept_1c: doc.default_dept_1c || "", doc_name: "", doc_no: "", doc_date: "", counterparty: "", contract: "", item: "", content: "", amount: 0, cost_item: "", nature: "Производственные расходы", analytics_kind: "Номенклатурная группа", analytics: "", project: doc.default_project || "" });
        }
        renderDoc();
      };

      root.querySelectorAll("[data-del]").forEach((b) => {
        b.onclick = () => { if (curArr) { curArr.splice(Number(b.dataset.del), 1); renderDoc(); } };
      });

      // Инпуты и светлые пикеры в строках таблицы
      if (curArr) {
        root.querySelectorAll("tr[data-ri]").forEach((trEl) => {
          const i = Number(trEl.dataset.ri);
          trEl.querySelectorAll("[data-k]").forEach((inp) => {
            const k = inp.dataset.k;
            const onCh = () => {
              curArr[i][k] = inp.type === "number" ? num(inp.value) : inp.value;
              if (tab === "goods") {
                const q = num(curArr[i].qty), pr = num(curArr[i].price), am = num(curArr[i].amount);
                if (k === "price" || (k === "qty" && pr > 0)) {
                  const a2 = Math.round(q * pr * 100) / 100;
                  curArr[i].amount = a2;
                  const aInp = trEl.querySelector('[data-k="amount"]');
                  if (aInp) aInp.value = a2 || "";
                } else if ((k === "qty" || k === "amount") && q > 0 && am > 0 && (k === "amount" || pr === 0)) {
                  const p2 = Math.round((am / q) * 100) / 100;
                  curArr[i].price = p2;
                  const pInp = trEl.querySelector('[data-k="price"]');
                  if (pInp) pInp.value = p2 || "";
                }
              }
              refreshTotalsUI();
            };
            inp.oninput = onCh;
            inp.onchange = onCh;
          });
        });

        if (canEdit) {
          root.querySelectorAll("[data-pick-dept]").forEach((b) => {
            b.onclick = () => openDeptTreeModal(r.dept_tree || [], esc, tr, (x) => { curArr[Number(b.dataset.pickDept)].dept = x.name; curArr[Number(b.dataset.pickDept)].dept_1c = x.id; renderDoc(); });
          });
          root.querySelectorAll("[data-pick-cp]").forEach((b) => {
            const i = Number(b.dataset.pickCp), f = b.dataset.pickF;
            b.onclick = () => openListModal({
              title: tr("Контрагент / Поставщик", "Контрагент / Постачальник", "Counterparty"), initial: curArr[i][f] || "", esc, tr, remoteKind: "cp", Api: ctx.Api,
              onPick: (x) => { curArr[i][f] = x.name; renderDoc(); }
            });
          });
          root.querySelectorAll("[data-pick-item]").forEach((b) => {
            const i = Number(b.dataset.pickItem), f = b.dataset.pickF;
            b.onclick = () => openListModal({
              title: tr("Номенклатура / Услуга", "Номенклатура / Послуга", "Item / Service"), initial: curArr[i][f] || "", esc, tr, remoteKind: "item", Api: ctx.Api,
              onPick: (x) => { curArr[i][f] = x.name; renderDoc(); }
            });
          });
          root.querySelectorAll("[data-pick-wh]").forEach((b) => {
            const i = Number(b.dataset.pickWh);
            b.onclick = () => openListModal({
              title: tr("Склад", "Склад", "Warehouse"), items: r.warehouses || [], initial: curArr[i].warehouse || "", esc, tr,
              onPick: (x) => { curArr[i].warehouse = x.name; renderDoc(); }
            });
          });
          root.querySelectorAll("[data-pick-ci]").forEach((b) => {
            const i = Number(b.dataset.pickCi);
            b.onclick = () => openListModal({
              title: tr("Статья затрат", "Стаття витрат", "Cost item"), items: r.cost_items || [], initial: curArr[i].cost_item || "", esc, tr,
              onPick: (x) => { curArr[i].cost_item = x.name; renderDoc(); }
            });
          });
          root.querySelectorAll("[data-pick-ng]").forEach((b) => {
            const i = Number(b.dataset.pickNg);
            b.onclick = () => openListModal({
              title: tr("Аналитика (Номенклатурная группа)", "Аналітика (Номенклатурна група)", "Analytics"), items: r.nom_groups || [], initial: curArr[i].analytics || "", esc, tr,
              onPick: (x) => { curArr[i].analytics = x.name; renderDoc(); }
            });
          });
          root.querySelectorAll("[data-pick-proj]").forEach((b) => {
            const i = Number(b.dataset.pickProj);
            b.onclick = () => openListModal({
              title: tr("Проект", "Проєкт", "Project"), items: r.projects || [], initial: curArr[i].project || "", esc, tr,
              onPick: (x) => { curArr[i].project = x.name; renderDoc(); }
            });
          });
        }
      }

      // Сохранение / проведение
      async function saveDoc(status) {
        const b1 = root.querySelector("#aoPostBtn"), b2 = root.querySelector("#aoSaveDraft");
        if (b1) b1.disabled = true; if (b2) b2.disabled = true;
        try {
          const res = await ctx.Api.rpc("advance_report_save", { p: { ...doc, status } });
          if (res && res.doc) doc = res.doc;
          ctx.toast(status === "posted"
            ? tr("Авансовый отчёт ", "Авансовий звіт ", "Advance report ") + (res.doc_no || "") + tr(" проведён и учтён в «Подотчётных лицах»!", " проведено!", " posted!")
            : tr("Черновик записан", "Чернетку записано", "Draft saved"));
          renderDoc();
        } catch (e) {
          ctx.toast(errText(e));
          if (b1) b1.disabled = false; if (b2) b2.disabled = false;
        }
      }
      const pd = root.querySelector("#aoPostBtn"), sd = root.querySelector("#aoSaveDraft");
      if (pd) pd.onclick = () => saveDoc("posted");
      if (sd) sd.onclick = () => saveDoc("draft");
    }

    async function load() {
      if (!refs) {
        try { refs = await ctx.Api.rpc("advance_report_refs"); } catch (_) { refs = {}; }
      }
      if (!root.isConnected) return;

      // Если перешли из карточки РКО в Кассе — сразу открываем новый отчёт с подтянутым РКО!
      if (pendingRkoPrefill) {
        const pf = pendingRkoPrefill;
        pendingRkoPrefill = null;
        doc = emptyDoc();
        doc.person_name = pf.person_name || "";
        doc.person_1c = pf.person_1c || "";
        doc.purpose = pf.purpose || "";
        if (pf.doc_label || pf.op_id) {
          doc.advance_lines.push({
            op_id: pf.op_id || null,
            wait_id: pf.wait_id || null,
            onec_id: pf.onec_id || "",
            doc_label: pf.doc_label || ("РКО #" + pf.op_id),
            doc_day: pf.doc_day || isoToday(),
            desk_name: pf.desk_name || "",
            currency: pf.currency || "UAH",
            doc_amount: num(pf.doc_amount),
            issued_amount: num(pf.remaining != null ? pf.remaining : pf.doc_amount),
            spent_amount: num(pf.remaining != null ? pf.remaining : pf.doc_amount)
          });
        }
        tab = "other";
        view = "doc";
        renderDoc();
        return;
      }

      if (view === "doc") { renderDoc(); return; }

      const v0 = view, m0 = mon, late = () => !root.isConnected || view !== v0 || mon !== m0;
      root.innerHTML = `<div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>`;
      try {
        listData = await ctx.Api.rpc("advance_reports_list", { p: { month: mon + "-01", all: showAll, source: srcFlt, q: qFlt } });
        if (late()) return;
        renderList();
      } catch (e) {
        if (late()) return;
        root.innerHTML = `<div class="card ao-empty-row">${esc(errText(e))}</div>`;
      }
    }

    main.adFresh = { run: () => load(), dirty: () => view === "doc" };
    return load();
  };
})();
