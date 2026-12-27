// Главная Адоная — Центр нерешённых вопросов с назначением ответственных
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
    let editingKeys = new Set();
    let metricsOpen = false;
    let metricsTab = "money";
    const mountedTabs = new Set();
    let seq = 0;

    function buildMetricsTabs() {
      const list = [];
      if (metrics && metrics.hasMoney) list.push(["money", tr("Живые деньги и банк", "Живі гроші й банк", "Live cash & bank")]);
      if (metrics && metrics.hasCharts) list.push(["charts", tr("Графики", "Графіки", "Charts")]);
      if (metrics && metrics.hasMilk) list.push(["milk", tr("Анализ молока", "Аналіз молока", "Milk analysis")]);
      if (metrics && metrics.hasReview) list.push(["review", tr("Контроль платежей", "Контроль платежів", "Payment review")]);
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
            ${mTabs.length ? `<button type="button" class="btn hi-metrics-btn" id="hiMetricsToggle">${I.chart}<span>${esc(tr("Живые показатели и графики", "Живі показники й графіки", "Live metrics & charts"))}</span></button>` : ""}
            <button type="button" class="btn btn-primary hidden" id="hiNewBtn">${I.plus}<span>${esc(tr("Новый вопрос", "Нове питання", "New issue"))}</span></button>
            <button type="button" class="icon-btn" id="hiRefresh" title="${esc(tr("Обновить", "Оновити", "Refresh"))}" aria-label="${esc(tr("Обновить", "Оновити", "Refresh"))}">${I.sync}</button>
          </div>
        </div>

        ${mTabs.length ? `<section class="hi-metrics-panel" id="hiMetricsPanel" hidden>
          <div class="hi-mp-top">
            <div class="hi-mp-tabs" id="hiMpTabs">
              ${mTabs.map(([id, label]) => `<button type="button" class="hi-mp-tab${id === metricsTab ? " active" : ""}" data-mtab="${id}">${esc(label)}</button>`).join("")}
            </div>
            <button type="button" class="btn btn-sm" id="hiMetricsClose">${esc(tr("Скрыть показатели", "Сховати показники", "Hide metrics"))}</button>
          </div>
          ${mTabs.map(([id]) => `<div class="hi-mp-pane" id="hiPane-${id}"${id === metricsTab ? "" : " hidden"}></div>`).join("")}
        </section>` : ""}

        <div class="hi-bar" id="hiBar"></div>
        <div class="hi-list" id="hiList">
          <div class="card"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div>
        </div>
      </div>`;

      const refBtn = document.getElementById("hiRefresh");
      if (refBtn) refBtn.onclick = () => load();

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

    function mountMetricsTab(id) {
      if (mountedTabs.has(id) || !metrics) return;
      const pane = document.getElementById("hiPane-" + id);
      if (!pane) return;
      mountedTabs.add(id);
      if (id === "money" && metrics.renderMoney) metrics.renderMoney(pane);
      else if (id === "charts" && metrics.renderCharts) metrics.renderCharts(pane);
      else if (id === "milk" && metrics.renderMilk) metrics.renderMilk(pane);
      else if (id === "review" && metrics.renderReview) metrics.renderReview(pane);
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
      } catch (ex) {
        if (!main.isConnected || tick !== seq) return;
        const box = document.getElementById("hiList");
        if (box) box.innerHTML = `<div class="card empty"><p>${esc(tr("Не удалось загрузить список вопросов. Обновите страницу.", "Не вдалося завантажити список питань. Оновіть сторінку.", "Could not load issues. Please refresh."))}</p></div>`;
      } finally {
        if (refBtn) refBtn.classList.remove("spin");
      }
    }

    function draw() {
      const issues = Array.isArray(data.issues) ? data.issues : [];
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
          ["all", tr("Все вопросы", "Усі питання", "All issues"), issues.length, ""],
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
          <p>${esc(issues.length ? tr("Переключите фильтр выше, чтобы увидеть остальные вопросы.", "Перемкніть фільтр вище, щоб побачити інші питання.", "Switch filter above to view other issues.") : tr("Банк, кассы, сверки, зарплата и документы в порядке. Нажмите «Живые показатели и графики» сверху, если хотите посмотреть цифры.", "Банк, каси, звірки, зарплата та документи в порядку. Натисніть «Живі показники й графіки» зверху, якщо хочете переглянути цифри.", "Everything is resolved. Click «Live metrics & charts» above whenever you want to inspect numbers."))}</p>
        </div>`;
        return;
      }

      const myUid = me && me();
      const people = data.people || [];
      box.innerHTML = shown.map((it) => {
        const tk = it.task || null;
        const isEditing = !tk || editingKeys.has(it.key);
        const sevLbl = it.sev === "bad" ? `<span class="hi-sev bad">${esc(tr("Срочно", "Терміново", "Urgent"))}</span>`
          : it.sev === "warn" ? `<span class="hi-sev warn">${esc(tr("Требует решения", "Потребує рішення", "Needs action"))}</span>` : "";

        let bottom = "";
        if (tk && !isEditing) {
          const canDone = tk.assignee === myUid || tk.created_by === myUid || data.can_assign;
          bottom = `<div class="hi-assign"><div class="hi-assigned-row">
            <div class="hi-who-info">
              <span class="hi-who-pill${tk.overdue ? " late" : ""}">👤 ${esc(tr("Ответственный:", "Відповідальний:", "Owner:"))} ${esc(tk.assignee_name || "")}</span>
              ${tk.due ? `<span class="${tk.overdue ? "out-text" : "muted"} num">${tk.overdue ? esc(tr("Просрочено · до", "Прострочено · до", "Overdue · due")) : esc(tr("до", "до", "due"))} ${esc(fmtShortDue(tk.due))}</span>` : ""}
              ${tk.note ? `<span class="muted">· ${esc(tk.note)}</span>` : ""}
            </div>
            <div class="hi-who-acts">
              ${canDone ? `<button type="button" class="btn btn-sm" data-done-task="${tk.id}">${I.check}${esc(tr("Решено", "Вирішено", "Done"))}</button>` : ""}
              ${data.can_assign ? `<button type="button" class="btn btn-sm" data-edit-key="${esc(it.key)}">${esc(tr("Сменить", "Змінити", "Reassign"))}</button>` : ""}
            </div>
          </div></div>`;
        } else if (data.can_assign) {
          const opts = `<option value="">${esc(tr("Выбрать ответственного…", "Обрати відповідального…", "Choose responsible person…"))}</option>`
            + people.map((p) => `<option value="${esc(p.id)}"${tk && tk.assignee === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("");
          bottom = `<div class="hi-assign"><form class="hi-assign-form" data-assign-form="${esc(it.key)}">
            <select class="hi-sel" name="assignee" aria-label="${esc(tr("Ответственный", "Відповідальний", "Assignee"))}">${opts}</select>
            <input class="hi-due" type="date" name="due" value="${esc((tk && tk.due) || "")}" aria-label="${esc(tr("Срок", "Термін", "Due date"))}">
            <input class="hi-note" type="text" name="note" maxlength="300" value="${esc((tk && tk.note) || "")}" placeholder="${esc(tr("Что сделать (необязательно)…", "Що зробити (необов'язково)…", "Optional note…"))}">
            <button type="submit" class="btn btn-primary hi-go-btn">${esc(tk ? tr("Сохранить", "Зберегти", "Save") : tr("Дать задание", "Дати завдання", "Assign task"))}</button>
            ${tk ? `<button type="button" class="btn btn-sm" data-cancel-edit="${esc(it.key)}">${esc(tr("Отмена", "Скасувати", "Cancel"))}</button>` : ""}
          </form></div>`;
        }

        return `<article class="hi-card sev-${esc(it.sev || "info")}${tk ? " assigned" : ""}">
          <div class="hi-card-top">
            <div class="hi-card-main">
              <div class="hi-card-tags">
                <span class="hi-area">${esc(it.area || "")}</span>
                ${sevLbl}
                ${it.meta ? `<span class="hi-meta num">${esc(it.meta)}</span>` : ""}
              </div>
              <div class="hi-title">${esc(it.title || "")}</div>
              ${it.sub ? `<div class="hi-desc">${esc(it.sub)}</div>` : ""}
            </div>
            ${it.href ? `<a class="hi-open" href="${esc(it.href)}">${esc(tr("Открыть", "Відкрити", "Open"))} →</a>` : ""}
          </div>
          ${bottom}
        </article>`;
      }).join("");

      bindListEvents(box, issues);
    }

    function bindListEvents(box, issues) {
      box.onclick = async (e) => {
        const ed = e.target.closest("[data-edit-key]");
        if (ed) { editingKeys.add(ed.dataset.editKey); draw(); return; }
        const cx = e.target.closest("[data-cancel-edit]");
        if (cx) { editingKeys.delete(cx.dataset.cancelEdit); draw(); return; }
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
          const assignee = form.elements.assignee.value;
          if (!assignee) { toast(tr("Выберите ответственного", "Оберіть відповідального", "Choose a responsible person")); form.elements.assignee.focus(); return; }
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
            editingKeys.delete(key);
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
      openDrawer(`<form class="tk-form" id="hiNewForm" novalidate>
        <h2>${esc(tr("Новый вопрос / задание", "Нове питання / завдання", "New issue / task"))}</h2>
        <div class="field"><label for="hiNT">${esc(tr("Что нужно решить", "Що потрібно вирішити", "What needs to be resolved"))}</label>
          <input class="input" id="hiNT" maxlength="200" required placeholder="${esc(tr("Например: сверить остаток по контрагенту…", "Наприклад: звірити залишок по контрагенту…", "Describe the issue…"))}"></div>
        <div class="tk-row">
          <div class="field"><label for="hiNW">${esc(tr("Ответственный", "Відповідальний", "Responsible"))}</label>
            <select class="select" id="hiNW"><option value="">${esc(tr("Выберите", "Оберіть", "Choose"))}</option>${people.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select></div>
          <div class="field"><label for="hiND">${esc(tr("Срок", "Термін", "Due"))}</label><input class="input" id="hiND" type="date"></div>
        </div>
        <div class="field"><label for="hiNN">${esc(tr("Подробности", "Подробиці", "Details"))}</label>
          <textarea class="input" id="hiNN" rows="3" maxlength="2000"></textarea></div>
        <div class="d-actions"><button type="submit" class="btn btn-primary" id="hiNSave">${I.send}${esc(tr("Дать задание", "Дати завдання", "Assign task"))}</button></div>
      </form>`);
      const f = document.getElementById("hiNewForm");
      f.onsubmit = async (e) => {
        e.preventDefault();
        const title = document.getElementById("hiNT").value.trim();
        const who = document.getElementById("hiNW").value;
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

    renderShell();
    load();
  };
})();
