// Главная Адоная — Компактный центр нерешённых вопросов с 1-клик назначением ответственных
// + вызываемая по кнопке панель «Живые показатели и графики» (Оля, 27.12.2026).
// Строгий CSP: без inline style="" и onclick="".
(function () {
  "use strict";

  function makeT(lang) {
    const i = lang === "uk" ? 1 : lang === "en" ? 2 : 0;
    const loc = lang === "uk" ? "uk-UA" : lang === "en" ? "en-GB" : "ru-RU";
    const tr = (ru, uk, en, vars) => {
      let s = i === 1 ? (uk || ru) : i === 2 ? (en || ru) : ru;
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll("{" + k + "}", String(v));
      return s;
    };
    return { tr, loc };
  }

  function greeting(tr) {
    const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Kyiv" }).format(new Date()));
    if (h >= 5 && h < 12) return tr("Доброе утро", "Доброго ранку", "Good morning");
    if (h >= 12 && h < 18) return tr("Добрый день", "Доброго дня", "Good afternoon");
    if (h >= 18 && h < 23) return tr("Добрый вечер", "Доброго вечора", "Good evening");
    return tr("Спокойной ночи", "Доброї ночі", "Quiet night");
  }

  function fmtDay(iso, loc) {
    if (!iso) return "";
    return new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString(loc, { day: "numeric", month: "long", timeZone: "UTC" });
  }

  function fmtShortDue(iso) {
    if (!iso) return "";
    const p = String(iso).slice(0, 10).split("-");
    return p.length === 3 ? `${p[2]}.${p[1]}` : String(iso);
  }

  window.adonaiHomeCockpit = function adonaiHomeCockpit(main, ctx) {
    const { Api, esc, toast, openDrawer, closeDrawer, I, lang, me, onTaskChanged, metrics } = ctx;
    const { tr, loc } = makeT(lang || "ru");

    let data = { day: new Date().toISOString().slice(0, 10), can_assign: false, people: [], issues: [] };
    let filter = "all"; // all | unassigned | assigned | urgent
    let openAssignKey = null;
    const pickedPerson = new Map();
    let metricsOpen = false;
    let metricsTab = "money";
    const mountedTabs = new Set();
    let seq = 0, seqT = 0;

    function buildMetricsTabs() {
      const list = [];
      if (metrics && metrics.hasMoney) list.push(["money", tr("Живые деньги и банк", "Живі гроші й банк", "Live cash & bank")]);
      if (metrics && metrics.hasCharts) list.push(["charts", tr("Графики", "Графіки", "Charts")]);
      if (metrics && metrics.hasMilk) list.push(["milk", tr("Анализ молока", "Аналіз молока", "Milk analysis")]);
      if (metrics && metrics.hasReview) list.push(["review", tr("Контроль платежей", "Контроль платежів", "Payment review")]);
      if (metrics && metrics.hasCash) list.push(["cash", tr("Касса, как у директора", "Каса, як у директора", "Cash, director's view")]);
      return list;
    }

    const mTabs = buildMetricsTabs();
    if (mTabs.length) metricsTab = mTabs[0][0];

    function renderShell() {
      main.innerHTML = `<div class="hi-wrap fade-in" id="hiWrap">
        <div class="hi-head">
          <div class="hi-head-left">
            <h1>${esc(tr("Главная", "Головна", "Home"))}</h1>
            <div class="hi-sub" id="hiSub">${esc(greeting(tr))}</div>
          </div>
          <div class="hi-head-acts">
            <button type="button" class="btn hidden hi-wn-pill" id="hiWnBtn">✨ <span>${esc(tr("Что нового", "Що нового", "What’s new"))}</span></button>
            ${mTabs.length ? `<button type="button" class="btn hi-metrics-btn" id="hiMetricsToggle">${I.chart}<span>${esc(tr("Показатели и графики", "Показники й графіки", "Metrics & charts"))}</span></button>` : ""}
            <button type="button" class="btn btn-primary hidden" id="hiNewBtn">${I.plus}<span>${esc(tr("Вопрос", "Питання", "Issue"))}</span></button>
            <button type="button" class="icon-btn" id="hiRefresh" title="${esc(tr("Обновить", "Оновити", "Refresh"))}" aria-label="${esc(tr("Обновить", "Оновити", "Refresh"))}">${I.sync}</button>
          </div>
        </div>

        <section class="hi-wn" id="hiWhatsNew" hidden></section>

        ${ctx.cash ? `<div id="hiCash"></div>` : ""}

        ${ctx.costs ? `<div id="hiCosts"></div>` : ""}

        ${ctx.depts ? `<div id="hiDepts"></div>` : ""}

        ${mTabs.length ? `<section class="hi-metrics-panel" id="hiMetricsPanel" hidden>
          <div class="hi-mp-top">
            <div class="hi-mp-tabs" id="hiMpTabs">
              ${mTabs.map(([id, label]) => `<button type="button" class="hi-mp-tab${id === metricsTab ? " active" : ""}" data-mtab="${id}">${esc(label)}</button>`).join("")}
            </div>
            <button type="button" class="btn btn-sm" id="hiMetricsClose">${esc(tr("Скрыть", "Сховати", "Hide"))}</button>
          </div>
          ${mTabs.map(([id]) => `<div class="hi-mp-pane" id="hiPane-${id}"${id === metricsTab ? "" : " hidden"}></div>`).join("")}
        </section>` : ""}

        ${ctx.team ? `<div id="hiTeam"></div>` : ""}

        <div class="hi-bar" id="hiBar"></div>
        <div class="hi-list" id="hiList">
          <div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>
        </div>
        ${ctx.limitsChart ? `<div id="hiLimits"></div>` : ""}
      </div>`;

      const refBtn = document.getElementById("hiRefresh");
      if (refBtn) refBtn.onclick = () => { if (ctx.cash) ctx.cash.refresh(); if (ctx.limitsChart) ctx.limitsChart.render(document.getElementById("hiLimits")); loadWhatsNew(); load().then(() => { drawCosts(true); drawDepts(true); drawTeam(true); }); };

      const mBtn = document.getElementById("hiMetricsToggle");
      const mClose = document.getElementById("hiMetricsClose");
      const toggleMetrics = (force) => {
        metricsOpen = typeof force === "boolean" ? force : !metricsOpen;
        const panel = document.getElementById("hiMetricsPanel");
        if (panel) panel.hidden = !metricsOpen;
        if (mBtn) mBtn.classList.toggle("active", metricsOpen);
        if (metricsOpen) mountMetricsTab(metricsTab);
      };
      if (mBtn) mBtn.onclick = () => toggleMetrics();
      if (mClose) mClose.onclick = () => toggleMetrics(false);

      const mpTabs = document.getElementById("hiMpTabs");
      if (mpTabs) {
        mpTabs.onclick = (e) => {
          const b = e.target.closest("[data-mtab]");
          if (!b) return;
          metricsTab = b.dataset.mtab;
          mpTabs.querySelectorAll("[data-mtab]").forEach((x) => x.classList.toggle("active", x.dataset.mtab === metricsTab));
          mTabs.forEach(([id]) => {
            const p = document.getElementById("hiPane-" + id);
            if (p) p.hidden = id !== metricsTab;
          });
          mountMetricsTab(metricsTab);
        };
      }

      const newBtn = document.getElementById("hiNewBtn");
      if (newBtn) newBtn.onclick = openCustomIssueDrawer;
    }

    // Затраты фирмы (assets/cost-home.js): после вопросов, Главная от них не ждёт
    function drawCosts(force) {
      const el = document.getElementById("hiCosts");
      if (ctx.costs && el && main.isConnected) ctx.costs.render(el, force);
    }

    // Затраты подразделений (assets/dept-home.js): какие показывать, решает база
    function drawDepts(force) {
      const el = document.getElementById("hiDepts");
      if (ctx.depts && el && main.isConnected) ctx.depts.render(el, force);
    }

    // Люди и их работа считаются последними, после вопросов: Главная от этого не ждёт
    function drawTeam(force) {
      const el = document.getElementById("hiTeam");
      if (ctx.team && el && main.isConnected) ctx.team.render(el, force);
    }

    function mountMetricsTab(id) {
      if (mountedTabs.has(id) || !metrics) return;
      const pane = document.getElementById("hiPane-" + id);
      if (!pane) return;
      mountedTabs.add(id);
      if (id === "money" && metrics.renderMoney) metrics.renderMoney(pane);
      else if (id === "charts" && metrics.renderCharts) metrics.renderCharts(pane);
      else if (id === "milk" && metrics.renderMilk) metrics.renderMilk(pane);
      else if (id === "review" && metrics.renderReview) metrics.renderReview(pane);
      else if (id === "cash" && metrics.renderCash) metrics.renderCash(pane);
    }

    async function load() {
      const tick = ++seq;
      const refBtn = document.getElementById("hiRefresh");
      if (refBtn) refBtn.classList.add("spin");
      try {
        const r = await Api.rpc("home_issues");
        if (!main.isConnected || tick !== seq) return;
        data = r || data;
        draw();
        clearTimeout(seqT);   // идёт восстановление последовательности: раз в 30 секунд смотрим, не закончилось ли
        if ((data.issues || []).some((it) => it.action && it.action.running)) seqT = setTimeout(function again() { if (!main.isConnected) return; if (openAssignKey) seqT = setTimeout(again, 30000); else load(); }, 30000);
      } catch (_) {
        if (!main.isConnected || tick !== seq) return;
        const box = document.getElementById("hiList");
        if (box) box.innerHTML = `<div class="card empty"><p>${esc(tr("Не удалось загрузить список вопросов. Обновите страницу.", "Не вдалося завантажити список питань. Оновіть сторінку.", "Could not load issues. Please refresh."))}</p></div>`;
      } finally {
        if (refBtn) refBtn.classList.remove("spin");
      }
    }

    function renderAssignPanel(it, people) {
      const tk = it.task || null;
      const selId = pickedPerson.has(it.key) ? pickedPerson.get(it.key) : (tk ? tk.assignee : "");
      const useChips = people.length > 0 && people.length <= 12;
      const whoPicker = useChips
        ? `<div class="hi-people">
            <span class="hi-people-lbl">${esc(tr("Кому:", "Кому:", "Assign to:"))}</span>
            ${people.map((p) => `<button type="button" class="hi-pchip${selId === p.id ? " on" : ""}" data-pick-person="${esc(p.id)}" data-pick-key="${esc(it.key)}">${esc(p.name)}</button>`).join("")}
          </div>`
        : "";
      const selectFallback = !useChips
        ? `<select class="hi-sel" name="assignee" data-native="1" aria-label="${esc(tr("Ответственный", "Відповідальний", "Assignee"))}">
            <option value="">${esc(tr("Выбрать ответственного…", "Обрати відповідального…", "Choose responsible…"))}</option>
            ${people.map((p) => `<option value="${esc(p.id)}"${selId === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}
          </select>`
        : `<input type="hidden" name="assignee" value="${esc(selId)}">`;

      return `<div class="hi-assign"><form data-assign-form="${esc(it.key)}">
        ${whoPicker}
        <div class="hi-assign-controls">
          ${selectFallback}
          <input class="hi-due" type="date" name="due" value="${esc((tk && tk.due) || "")}" title="${esc(tr("Срок (необязательно)", "Термін (необов'язково)", "Due date (optional)"))}" aria-label="${esc(tr("Срок", "Термін", "Due"))}">
          <input class="hi-note" type="text" name="note" maxlength="300" value="${esc((tk && tk.note) || "")}" placeholder="${esc(tr("Комментарий (необязательно)…", "Коментар (необов'язково)…", "Optional note…"))}">
          <button type="submit" class="btn btn-primary hi-go-btn">${esc(tk ? tr("Сохранить", "Зберегти", "Save") : tr("Дать задание", "Дати завдання", "Assign"))}</button>
          <button type="button" class="hi-btn" data-close-assign="${esc(it.key)}">${esc(tr("Отмена", "Скасувати", "Cancel"))}</button>
        </div>
      </form></div>`;
    }

    function draw() {
      const rawIssues = Array.isArray(data.issues) ? data.issues : [];
      // По каждому ФОП карточки перелимита на Главной не дублируем — вместо них ниже стоит классический график лимитов ФОП.
      const issues = rawIssues.filter((x) => !String(x.key || "").startsWith("tax_limit:"));
      const unassigned = issues.filter((x) => !x.task);
      const assigned = issues.filter((x) => !!x.task);
      const urgent = issues.filter((x) => x.sev === "bad" || (x.task && x.task.overdue));

      const sub = document.getElementById("hiSub");
      if (sub) {
        const parts = [greeting(tr), fmtDay(data.day, loc)];
        if (issues.length) {
          parts.push(tr("Вопросов: {n}", "Питань: {n}", "Issues: {n}", { n: issues.length }));
          if (unassigned.length) parts.push(tr("без ответственного: {n}", "без відповідального: {n}", "unassigned: {n}", { n: unassigned.length }));
        } else {
          parts.push(tr("Все вопросы решены", "Усі питання вирішені", "All issues resolved"));
        }
        sub.textContent = parts.filter(Boolean).join(" · ");
      }

      const newBtn = document.getElementById("hiNewBtn");
      if (newBtn) newBtn.classList.toggle("hidden", !data.can_assign);

      const bar = document.getElementById("hiBar");
      if (bar) {
        const flts = [
          ["all", tr("Все", "Усі", "All"), issues.length, ""],
          ["unassigned", tr("Без ответственного", "Без відповідального", "Unassigned"), unassigned.length, "warn-pill"],
          ["assigned", tr("В работе", "У роботі", "Assigned"), assigned.length, ""],
          ["urgent", tr("Срочные", "Термінові", "Urgent"), urgent.length, "bad-pill"]
        ];
        bar.innerHTML = `<div class="hi-filters">${flts.map(([k, lbl, cnt, cls]) => `<button type="button" class="hi-flt ${cls}${filter === k ? " active" : ""}" data-flt="${k}"><span>${esc(lbl)}</span><span class="hi-cnt num">${cnt}</span></button>`).join("")}</div>`;
        bar.onclick = (e) => {
          const b = e.target.closest("[data-flt]");
          if (!b) return;
          filter = b.dataset.flt;
          draw();
        };
      }

      const shown = filter === "unassigned" ? unassigned
        : filter === "assigned" ? assigned
        : filter === "urgent" ? urgent
        : issues;

      const box = document.getElementById("hiList");
      if (!box) return;
      if (!shown.length) {
        box.innerHTML = `<div class="hi-clear">
          <span class="hi-clear-ico">${I.check}</span>
          <b>${esc(issues.length ? tr("В этом фильтре пусто", "У цьому фільтрі порожньо", "Nothing in this filter") : tr("Незаконченных вопросов нет!", "Незакінчених питань немає!", "All clear!"))}</b>
          <p>${esc(issues.length ? tr("Переключите фильтр выше, чтобы увидеть остальные вопросы.", "Перемкніть фільтр вище, щоб побачити інші питання.", "Switch filter above to see other issues.") : tr("Банк, кассы, сверки, зарплата и документы в порядке.", "Банк, каси, звірки, зарплата та документи в порядку.", "Everything is clear."))}</p>
        </div>`;
        return;
      }

      const myUid = me && me();
      const people = data.people || [];
      box.innerHTML = shown.map((it) => {
        const tk = it.task || null;
        const isOpen = openAssignKey === it.key;
        const sevTag = it.sev === "bad" ? `<span class="hi-sev bad">${esc(tr("Срочно", "Терміново", "Urgent"))}</span>` : "";

        const rightBtns = [];
        if (tk) {
          const canDone = tk.assignee === myUid || tk.created_by === myUid || data.can_assign;
          rightBtns.push(`<span class="hi-who-pill${tk.overdue ? " late" : ""}" title="${esc(tk.note || "")}">👤 ${esc(tk.assignee_name || "")}${tk.due ? ` · ${esc(fmtShortDue(tk.due))}` : ""}</span>`);
          if (canDone) rightBtns.push(`<button type="button" class="hi-btn ok" data-done-task="${tk.id}" title="${esc(tr("Отметить решённым", "Позначити вирішеним", "Mark done"))}">✓ ${esc(tr("Решено", "Вирішено", "Done"))}</button>`);
          if (data.can_assign) rightBtns.push(`<button type="button" class="hi-btn" data-open-assign="${esc(it.key)}" title="${esc(tr("Сменить ответственного", "Змінити відповідального", "Reassign"))}">${esc(tr("Сменить", "Змінити", "Change"))}</button>`);
        } else if (data.can_assign) {
          rightBtns.push(`<button type="button" class="hi-btn primary" data-open-assign="${esc(it.key)}">+ ${esc(tr("Назначить", "Призначити", "Assign"))}</button>`);
        }
        if (it.action && it.action.kind === "seq_restore") {
          const act = it.action;
          rightBtns.push(`<button type="button" class="hi-btn act"${act.running ? " disabled" : ""} data-run-action="seq_restore" data-act-from="${esc(act.from || "")}" data-act-label="${esc(act.from_label || act.from || "")}" title="${esc(tr("Запустить восстановление последовательности проводок", "Запустити відновлення послідовності проведень", "Run ledger sequence restoration"))}">⚡ ${esc(act.label || tr("Восстановить последовательность", "Відновити послідовність", "Restore sequence"))}</button>`);
        }
        if (it.href) rightBtns.push(`<a class="hi-btn" href="${esc(it.href)}">${esc(it.open_label || tr("Открыть", "Відкрити", "Open"))} →</a>`);

        return `<article class="hi-card sev-${esc(it.sev || "info")}${tk ? " assigned" : ""}">
          <div class="hi-row">
            <div class="hi-row-main">
              <div class="hi-row-line">
                <span class="hi-area">${esc(it.area || "")}</span>
                ${sevTag}
                <span class="hi-title">${esc(it.title || "")}</span>
                ${it.meta ? `<span class="hi-meta num">${esc(it.meta)}</span>` : ""}
              </div>
              ${it.sub || (tk && tk.note) ? `<div class="hi-desc">${esc(it.sub || "")}${tk && tk.note ? (it.sub ? " · " : "") + esc(tr("Задание: ", "Завдання: ", "Note: ")) + esc(tk.note) : ""}</div>` : ""}
              ${it.hint ? `<div class="hi-hint"><span>${esc(tr("Что сделать:", "Що зробити:", "Suggested:"))}</span> ${esc(it.hint)}</div>` : ""}
            </div>
            <div class="hi-row-right">${rightBtns.join("")}</div>
          </div>
          ${isOpen && data.can_assign ? renderAssignPanel(it, people) : ""}
        </article>`;
      }).join("");

      bindListEvents(box, issues);
    }

    function bindListEvents(box, issues) {
      box.onclick = async (e) => {
        const ra = e.target.closest("[data-run-action]");
        if (ra) {
          const kind = ra.dataset.runAction;
          if (kind === "seq_restore") {
            const from = ra.dataset.actFrom || "";
            const lbl = ra.dataset.actLabel || from;
            if (!from) return;
            if (!confirm(tr("Запустить восстановление последовательности проводок с {d}?", "Запустити відновлення послідовності проведень з {d}?", "Start ledger sequence restoration from {d}?", { d: lbl }))) return;
            ra.disabled = true;
            ra.textContent = "⚡ " + tr("Запускаю…", "Запускаю…", "Starting…");
            try {
              await Api.rpc("gl_seq_restore", { p: { from } });
              toast(tr("Восстановление последовательности начато с {d}", "Відновлення послідовності розпочато з {d}", "Sequence restore started from {d}", { d: lbl }));
              await load();
            } catch (ex) {
              ra.disabled = false;
              const msg = String((ex && ex.message) || "");
              toast(msg.includes("seq_busy")
                ? tr("Восстановление последовательности уже идёт", "Відновлення послідовності вже триває", "Sequence restore is already running")
                : msg.includes("forbidden") ? tr("Нет прав на это действие", "Немає прав на цю дію", "You have no rights for this")
                : tr("Не удалось запустить восстановление", "Не вдалося запустити відновлення", "Could not start restore"));
              await load();
            }
          }
          return;
        }

        const op = e.target.closest("[data-open-assign]");
        if (op) {
          const k = op.dataset.openAssign;
          openAssignKey = openAssignKey === k ? null : k;
          draw();
          return;
        }
        const cl = e.target.closest("[data-close-assign]");
        if (cl) { openAssignKey = null; draw(); return; }

        const pk = e.target.closest("[data-pick-person]");
        if (pk) {
          const k = pk.dataset.pickKey, pid = pk.dataset.pickPerson;
          pickedPerson.set(k, pid);
          const form = box.querySelector(`[data-assign-form="${CSS.escape(k)}"]`);
          if (form) {
            const h = form.elements.assignee;
            if (h) h.value = pid;
            form.querySelectorAll("[data-pick-person]").forEach((b) => b.classList.toggle("on", b.dataset.pickPerson === pid));
          }
          return;
        }

        const dn = e.target.closest("[data-done-task]");
        if (dn) {
          dn.disabled = true;
          try {
            await Api.rpc("task_set_status", { p: { id: Number(dn.dataset.doneTask), status: "done", note: null } });
            toast(tr("Отмечено: решено", "Позначено: вирішено", "Marked done"));
            if (onTaskChanged) onTaskChanged();
            await load();
          } catch (ex) {
            dn.disabled = false;
            toast((ex && ex.message) || tr("Не получилось сохранить", "Не вдалося зберегти", "Could not save"));
          }
        }
      };

      box.querySelectorAll("[data-assign-form]").forEach((form) => {
        form.onsubmit = async (e) => {
          e.preventDefault();
          const key = form.dataset.assignForm;
          const it = issues.find((x) => x.key === key);
          if (!it) return;
          const assignee = (form.elements.assignee && form.elements.assignee.value) || pickedPerson.get(key) || "";
          if (!assignee) { toast(tr("Нажмите на имя ответственного", "Натисніть на ім'я відповідального", "Tap a responsible person")); return; }
          const btn = form.querySelector("button[type=submit]");
          if (btn) btn.disabled = true;
          try {
            const res = await Api.rpc("home_issue_assign", {
              p: {
                key: it.key,
                task_id: it.task ? it.task.id : null,
                title: it.title,
                assignee,
                due: form.elements.due.value || null,
                note: form.elements.note.value.trim() || null
              }
            });
            openAssignKey = null;
            pickedPerson.delete(key);
            toast(tr("Назначен ответственный: {n}", "Призначено відповідального: {n}", "Assigned to: {n}", { n: (res && res.assignee_name) || "" }));
            if (onTaskChanged) onTaskChanged();
            await load();
          } catch (ex) {
            if (btn) btn.disabled = false;
            toast((ex && ex.message) || tr("Не удалось назначить задание", "Не вдалося призначити завдання", "Could not assign task"));
          }
        };
      });
    }

    function openCustomIssueDrawer() {
      const people = data.people || [];
      let chosen = "";
      openDrawer(`<form class="tk-form" id="hiNewForm" novalidate>
        <h2>${esc(tr("Новый вопрос / задание", "Нове питання / завдання", "New issue / task"))}</h2>
        <div class="field"><label for="hiNT">${esc(tr("Что нужно решить", "Що потрібно вирішити", "What needs to be resolved"))}</label>
          <input class="input" id="hiNT" maxlength="200" required placeholder="${esc(tr("Например: сверить остаток по контрагенту…", "Наприклад: звірити залишок по контрагенту…", "Describe the issue…"))}"></div>
        <div class="field"><label>${esc(tr("Ответственный", "Відповідальний", "Responsible"))}</label>
          ${people.length <= 12
            ? `<div class="hi-people" id="hiNewPpl">${people.map((p) => `<button type="button" class="hi-pchip" data-np="${esc(p.id)}">${esc(p.name)}</button>`).join("")}</div>`
            : `<select class="select" id="hiNW" data-native="1"><option value="">${esc(tr("Выберите", "Оберіть", "Choose"))}</option>${people.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select>`}
        </div>
        <div class="field"><label for="hiND">${esc(tr("Срок (необязательно)", "Термін (необов'язково)", "Due date (optional)"))}</label><input class="input" id="hiND" type="date"></div>
        <div class="field"><label for="hiNN">${esc(tr("Подробности", "Подробиці", "Details"))}</label>
          <textarea class="input" id="hiNN" rows="3" maxlength="2000"></textarea></div>
        <div class="d-actions"><button type="submit" class="btn btn-primary" id="hiNSave">${I.send}${esc(tr("Дать задание", "Дати завдання", "Assign task"))}</button></div>
      </form>`);
      const pplBox = document.getElementById("hiNewPpl");
      if (pplBox) {
        pplBox.onclick = (e) => {
          const b = e.target.closest("[data-np]"); if (!b) return;
          chosen = b.dataset.np;
          pplBox.querySelectorAll("[data-np]").forEach((x) => x.classList.toggle("on", x.dataset.np === chosen));
        };
      }
      const f = document.getElementById("hiNewForm");
      f.onsubmit = async (e) => {
        e.preventDefault();
        const title = document.getElementById("hiNT").value.trim();
        const sel = document.getElementById("hiNW");
        const who = sel ? sel.value : chosen;
        if (!title) { toast(tr("Напишите, что нужно решить", "Напишіть, що потрібно вирішити", "Enter issue description")); return; }
        if (!who) { toast(tr("Выберите ответственного", "Оберіть відповідального", "Choose responsible person")); return; }
        const btn = document.getElementById("hiNSave"); btn.disabled = true;
        try {
          await Api.rpc("home_issue_assign", {
            p: { title, assignee: who, due: document.getElementById("hiND").value || null, note: document.getElementById("hiNN").value.trim() || null }
          });
          closeDrawer();
          toast(tr("Вопрос добавлен и назначен", "Питання додано й призначено", "Issue created and assigned"));
          if (onTaskChanged) onTaskChanged();
          await load();
        } catch (ex) {
          btn.disabled = false;
          toast((ex && ex.message) || tr("Не удалось создать задание", "Не вдалося створити завдання", "Could not create task"));
        }
      };
    }

    const WN_SEEN = "adonai.wn.seen";
    let wnList = [];
    let wnStale = false;

    const wnGetSeen = () => { try { return localStorage.getItem(WN_SEEN) || ""; } catch (_) { return ""; } };
    const wnSetSeen = (v) => { try { localStorage.setItem(WN_SEEN, String(v)); } catch (_) { /* ignore */ } };
    const trimLine = (s, max = 140) => {
      const x = String(s || "").trim();
      return x.length > max ? x.slice(0, max - 1).trimEnd() + "…" : x;
    };
    const relBullets = (r) => [...(Array.isArray(r.added) ? r.added : []), ...(Array.isArray(r.changed) ? r.changed : [])].map((s) => String(s || "").trim()).filter(Boolean);

    function openReleasesDrawer() {
      const recent = wnList.slice(-10).reverse();
      openDrawer(`<div class="hi-wn-drw">
        <div class="hi-wn-top">
          <h2>✨ ${esc(tr("Обновления сайта", "Оновлення сайту", "Site updates"))}</h2>
          <button type="button" class="btn btn-primary btn-sm" id="hiWnDrwReload">↻ ${esc(tr("Обновить интерфейс", "Оновити інтерфейс", "Refresh interface"))}</button>
        </div>
        <div class="hi-wn-tip">${esc(tr("Если после обновления что-то выглядит по-старому, нажмите «Обновить интерфейс» (или Ctrl+F5 на компьютере / потяните экран вниз на телефоне).", "Якщо після оновлення щось виглядає по-старому, натисніть «Оновити інтерфейс» (або Ctrl+F5 / потягніть екран вниз на телефоні).", "If anything looks outdated after an update, click Refresh interface (or Ctrl+F5 / pull down on mobile)."))}</div>
        ${recent.map((r) => {
          const pts = relBullets(r);
          return `<div class="hi-wn-item">
            <div class="hi-wn-ih"><b>v${esc(String(r.v))}</b><span>${esc(fmtDay(String(r.at || "").slice(0, 10), loc))}</span></div>
            ${pts.length ? `<ul class="hi-wn-list">${pts.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
            ${r.how ? `<div class="hi-wn-how"><b>${esc(tr("Как пользоваться:", "Як користуватись:", "How to use:"))}</b> ${esc(r.how)}</div>` : ""}
          </div>`;
        }).join("")}
      </div>`);
      const rb = document.getElementById("hiWnDrwReload");
      if (rb) rb.onclick = () => location.reload();
    }

    function renderWhatsNew() {
      const box = document.getElementById("hiWhatsNew");
      const pill = document.getElementById("hiWnBtn");
      if (!box || !wnList.length) return;

      const latest = wnList[wnList.length - 1];
      const latestV = String(latest.v || "");
      const seen = wnGetSeen();
      const hidden = !wnStale && seen === latestV;

      if (pill) {
        pill.classList.toggle("hidden", !hidden);
        pill.onclick = () => openReleasesDrawer();
      }
      if (hidden) { box.hidden = true; box.innerHTML = ""; return; }

      // Collect up to 3 crisp highlights from the most recent release(s) + latest "how to use" tip
      const points = [];
      let howTip = "";
      for (let i = wnList.length - 1; i >= Math.max(0, wnList.length - 3); i--) {
        const r = wnList[i];
        if (!howTip && r.how) howTip = String(r.how).trim();
        for (const p of relBullets(r)) {
          if (points.length < 3) points.push(trimLine(p, 150));
        }
        if (points.length >= 3 && howTip) break;
      }

      const dayStr = fmtDay(String(latest.at || "").slice(0, 10), loc);
      box.hidden = false;
      box.classList.toggle("stale", wnStale);
      box.innerHTML = `
        <div class="hi-wn-top">
          <div class="hi-wn-title">
            <span>${wnStale ? "🔄 " + esc(tr("Вышла новая версия сайта — обновите интерфейс", "Вийшла нова версія сайту — оновіть інтерфейс", "A new version is available — refresh interface")) : "✨ " + esc(tr("Что нового на сайте", "Що нового на сайті", "What’s new on the site"))}</span>
            <span class="hi-wn-ver">v${esc(latestV)}${dayStr ? ` · ${esc(dayStr)}` : ""}</span>
          </div>
          <div class="hi-wn-acts">
            <button type="button" class="hi-btn primary" data-wn-reload>↻ ${esc(tr("Обновить интерфейс", "Оновити інтерфейс", "Refresh interface"))}</button>
            <button type="button" class="hi-btn" data-wn-all>${esc(tr("Все обновления", "Усі оновлення", "All updates"))}</button>
            ${wnStale ? "" : `<button type="button" class="hi-btn" data-wn-hide title="${esc(tr("Скрыть до следующего обновления", "Сховати до наступного оновлення", "Hide until next update"))}">${esc(tr("Понятно", "Зрозуміло", "Got it"))}</button>`}
          </div>
        </div>
        ${points.length ? `<ul class="hi-wn-list">${points.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
        ${howTip ? `<div class="hi-wn-how"><b>${esc(tr("Как пользоваться:", "Як користуватись:", "How to use:"))}</b> ${esc(howTip)}</div>` : ""}
        <div class="hi-wn-tip">💡 ${esc(tr("Напоминалка: после обновлений нажимайте «↻ Обновить интерфейс» (или Ctrl+F5 на компьютере / потяните экран вниз на телефоне), чтобы все новые кнопки работали без сбоев.", "Нагадування: після оновлень натискайте «↻ Оновити інтерфейс» (або Ctrl+F5 / потягніть екран вниз на телефоні), щоб нові кнопки працювали коректно.", "Tip: click Refresh interface (or Ctrl+F5 / pull down on mobile) after updates so new features load cleanly."))}</div>`;

      box.onclick = (e) => {
        if (e.target.closest("[data-wn-reload]")) { location.reload(); return; }
        if (e.target.closest("[data-wn-all]")) { openReleasesDrawer(); return; }
        if (e.target.closest("[data-wn-hide]")) { wnSetSeen(latestV); renderWhatsNew(); }
      };
    }

    async function loadWhatsNew() {
      try {
        const [rRel, rIdx] = await Promise.all([
          fetch("releases.json?" + Date.now(), { cache: "no-store" }),
          fetch("index.html?" + Date.now(), { cache: "no-store" }).catch(() => null)
        ]);
        if (!main.isConnected || !rRel || !rRel.ok) return;
        const arr = await rRel.json();
        if (!Array.isArray(arr) || !arr.length) return;
        wnList = arr;

        wnStale = false;
        if (rIdx && rIdx.ok) {
          const txt = await rIdx.text();
          const nowMap = new Map([...txt.matchAll(/(?:src|href)="(assets\/[^"?]+)\?v=(\d+)"/g)].map((m) => [m[1], m[2]]));
          if (nowMap.has("assets/app.js")) {
            const mine = new Map([...document.querySelectorAll('script[src*="?v="], link[href*="?v="]')].map((x) => (x.getAttribute("src") || x.getAttribute("href")).split("?v=")));
            wnStale = [...nowMap].some(([f, v]) => mine.get(f) !== v);
          }
        }
        renderWhatsNew();
      } catch (_) { /* silent: optional banner */ }
    }

    main.adFresh = { run: () => { mountedTabs.clear(); if (metricsOpen) mountMetricsTab(metricsTab); if (ctx.limitsChart) ctx.limitsChart.render(document.getElementById("hiLimits")); return Promise.all([ctx.cash ? ctx.cash.refresh() : null, loadWhatsNew(), load().then(() => { drawCosts(true); drawDepts(true); drawTeam(true); })]); } };
    renderShell();
    if (ctx.cash) ctx.cash.render(document.getElementById("hiCash"));
    if (ctx.limitsChart) ctx.limitsChart.render(document.getElementById("hiLimits"));
    loadWhatsNew();
    load().then(() => { drawCosts(false); drawDepts(false); drawTeam(false); });
  };
})();
