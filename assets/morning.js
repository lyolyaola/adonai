// Адонай — Утренний экран, «Требует решения» и быстрый поиск (⌘K).
// Read-only module: calls public.app_morning_brief() and existing app navigation/cards.
(function () {
  "use strict";

  function trOf(lang) {
    return (ru, uk, en) => (lang === "uk" ? uk : lang === "en" ? en : ru);
  }

  function greeting(tr) {
    const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: "Europe/Kyiv" }).format(new Date()));
    if (h >= 5 && h < 12) return tr("Доброе утро", "Доброго ранку", "Good morning");
    if (h >= 12 && h < 18) return tr("Добрый день", "Доброго дня", "Good afternoon");
    if (h >= 18 && h < 23) return tr("Добрый вечер", "Доброго вечора", "Good evening");
    return tr("Спокойной ночи", "Доброї ночі", "Quiet night");
  }

  function shortMoney(n, lang) {
    const loc = lang === "uk" ? "uk-UA" : lang === "en" ? "en-US" : "ru-RU";
    return new Intl.NumberFormat(loc, { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0));
  }

  function formatDate(iso, lang) {
    if (!iso) return "";
    const loc = lang === "uk" ? "uk-UA" : lang === "en" ? "en-US" : "ru-RU";
    return new Date(iso + "T12:00:00Z").toLocaleDateString(loc, { day: "numeric", month: "long", timeZone: "UTC" });
  }

  /* ================= 1. MORNING SCREEN + ACTION INBOX ================= */
  function render(host, ctx) {
    if (!host) return;
    const { Api, esc, money, ago, lang, I } = ctx;
    const tr = trOf(lang);
    let seq = 0;

    async function load() {
      const tick = ++seq;
      const btn = host.querySelector(".am-ref");
      if (btn) btn.classList.add("spin");
      if (!host.dataset.ready) {
        host.innerHTML = `<section class="am-wrap fade-in">
          <div class="am-kpis">
            <div class="am-kpi"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>
            <div class="am-kpi"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>
            <div class="am-kpi"><div class="sk sk-line"></div><div class="sk sk-line"></div></div>
          </div>
        </section>`;
      }
      try {
        const d = await Api.rpc("app_morning_brief");
        if (!host.isConnected || tick !== seq || !d) return;
        host.dataset.ready = "1";
        draw(d);
      } catch (_) {
        if (!host.isConnected || tick !== seq) return;
        host.innerHTML = "";
      }
    }

    function buildItems(d) {
      const a = d.attention || {};
      const items = [];

      if (a.token_problems > 0) {
        items.push({
          sev: "bad",
          title: tr("Нужен токен банка", "Потрібен токен банку", "Bank token required"),
          sub: tr("У активной организации остановилась загрузка выписок", "В активної організації зупинилося завантаження виписок", "Statement sync paused for an active company"),
          meta: String(a.token_problems),
          href: "#/companies"
        });
      }
      if (a.ledger_issues > 0) {
        items.push({
          sev: "bad",
          title: tr("Расхождения по утренней сверке", "Розбіжності ранкової звірки", "Morning ledger discrepancies"),
          sub: tr("Проверьте остатки, пропуски или проводки в Главной книге", "Перевірте залишки, пропуски або проводки в Головній книзі", "Check balances, gaps, or GL postings"),
          meta: String(a.ledger_issues),
          href: "#/ledger"
        });
      }
      if (a.spend_pending_n > 0) {
        items.push({
          sev: "warn",
          title: tr("Заявки на согласовании", "Заявки на погодженні", "Spend requests awaiting approval"),
          sub: tr("Ожидают решения владельца", "Очікують рішення власника", "Waiting for owner decision"),
          meta: `${a.spend_pending_n} · ${shortMoney(a.spend_pending_sum, lang)} ₴`,
          href: "#/spend"
        });
      }
      if (a.spend_approved_n > 0) {
        items.push({
          sev: "info",
          title: tr("Одобренные заявки к оплате", "Схвалені заявки до оплати", "Approved requests ready to pay"),
          sub: tr("Можно отправить в банк или выдать из кассы", "Можна відправити в банк або видати з каси", "Ready to send to bank or pay from cash"),
          meta: `${a.spend_approved_n} · ${shortMoney(a.spend_approved_sum, lang)} ₴`,
          href: "#/spend"
        });
      }
      const userReq = (a.users_pending_n || 0) + (a.pw_resets_n || 0);
      if (userReq > 0) {
        items.push({
          sev: "warn",
          title: tr("Запросы доступа и паролей", "Запити доступу й паролів", "Access & password requests"),
          sub: tr("Новые пользователи или сброс пароля ждут подтверждения", "Нові користувачі або скидання пароля чекають підтвердження", "Pending approvals or password resets"),
          meta: String(userReq),
          href: "#/users"
        });
      }
      if (a.cash_unchecked_n > 0) {
        items.push({
          sev: "warn",
          title: tr("Непроверенные автооперации в кассе", "Неперевірені автооперації в касі", "Unchecked automatic cash entries"),
          sub: tr("Снятия и зачисления из банка ждут подтверждения", "Зняття й зарахування з банку чекають підтвердження", "Bank-linked cash entries need confirmation"),
          meta: String(a.cash_unchecked_n),
          href: "#/cash"
        });
      }
      if (a.handovers_pending_n > 0) {
        items.push({
          sev: "warn",
          title: tr("Непринятые сдачи выручки", "Неприйняті здачі виручки", "Pending cash handovers"),
          sub: tr("Точки сдали наличные — нужно принять в кассу", "Точки здали готівку — потрібно прийняти в касу", "Store cash handovers waiting for receipt"),
          meta: String(a.handovers_pending_n),
          href: "#/handover"
        });
      }
      if (a.recon_mismatch_n > 0) {
        items.push({
          sev: "warn",
          title: tr("Несогласованные акты сверок", "Непогоджені акти звірок", "Unagreed reconciliation acts"),
          sub: tr("Есть расхождения с контрагентами", "Є розбіжності з контрагентами", "Discrepancies found with counterparties"),
          meta: String(a.recon_mismatch_n),
          href: "#/reconcile"
        });
      }
      if (a.crm_due_n > 0) {
        items.push({
          sev: "info",
          title: tr("Клиенты CRM — пора связаться", "Клієнти CRM — час зв'язатися", "CRM clients due for follow-up"),
          sub: tr("Запланированные контакты на сегодня и ранее", "Заплановані контакти на сьогодні й раніше", "Scheduled follow-ups due today or overdue"),
          meta: String(a.crm_due_n),
          href: "#/crm/due"
        });
      }
      if (a.tasks_my_n > 0) {
        items.push({
          sev: "info",
          title: tr("Открытые задания", "Відкриті завдання", "Open tasks assigned to you"),
          sub: tr("Назначенные на вас задачи", "Призначені на вас задачі", "Your active tasks"),
          meta: String(a.tasks_my_n),
          href: "#/tasks"
        });
      }
      if (a.feedback_unread_n > 0) {
        items.push({
          sev: "info",
          title: tr("Новые сообщения в «Замечаниях»", "Нові повідомлення в «Зауваженнях»", "Unread messages in Feedback"),
          sub: tr("Непрочитанные обсуждения команды", "Непрочитані обговорення команди", "Unread team discussions"),
          meta: String(a.feedback_unread_n),
          href: "#/feedback"
        });
      }
      return items;
    }

    function buildDigest(d, items, lims) {
      const parts = [];
      if (d.yesterday_flow) {
        const yIn = shortMoney(d.yesterday_flow.in_uah, lang);
        const yOut = shortMoney(d.yesterday_flow.out_uah, lang);
        parts.push(tr(
          `За вчера (${formatDate(d.yesterday, lang)}) по банку поступило <strong>+${yIn} ₴</strong>, списано <strong>${yOut} ₴</strong>.`,
          `За вчора (${formatDate(d.yesterday, lang)}) по банку надійшло <strong>+${yIn} ₴</strong>, списано <strong>${yOut} ₴</strong>.`,
          `Yesterday (${formatDate(d.yesterday, lang)}): bank inflows <strong>+${yIn} ₴</strong>, outflows <strong>${yOut} ₴</strong>.`
        ));
      }
      if (d.health) {
        if (d.health.token_problems === 0 && d.health.ledger_issues === 0) {
          parts.push(tr(
            "Банк и утренняя сверка прошли без ошибок.",
            "Банк і ранкова звірка пройшли без помилок.",
            "Bank sync and morning reconciliation passed cleanly."
          ));
        } else {
          parts.push(tr(
            "Есть замечания по банку или сверке — они вынесены ниже.",
            "Є зауваження по банку чи звірці — вони винесені нижче.",
            "Bank or ledger issues detected — see below."
          ));
        }
      }
      const over = lims.filter((x) => Number(x.pct) >= 95).length;
      if (over > 0) {
        parts.push(tr(
          `По <strong>${over} ФОП</strong> годовой лимит почти исчерпан или превышен (95%+).`,
          `По <strong>${over} ФОП</strong> річний ліміт майже вичерпано або перевищено (95%+).`,
          `<strong>${over} FOP(s)</strong> are at or above 95% of their annual tax limit.`
        ));
      } else if (!items.length && !lims.length) {
        parts.push(tr(
          "Все текущие дела разобраны.",
          "Усі поточні справи розібрано.",
          "Everything is up to date."
        ));
      }
      return parts.join(" ");
    }

    function draw(d) {
      const items = buildItems(d);
      const lims = Array.isArray(d.attention && d.attention.tax_limits) ? d.attention.tax_limits : [];
      const over95 = lims.filter((x) => Number(x.pct) >= 95).length;
      const totalAttention = items.length + (lims.length ? 1 : 0);
      const hasBad = items.some((x) => x.sev === "bad") || lims.some((x) => Number(x.pct) >= 100);
      const hasWarn = items.some((x) => x.sev === "warn") || lims.length > 0;
      const attCls = !totalAttention ? "is-clear" : hasBad ? "is-bad" : hasWarn ? "is-warn" : "";

      // Health pill
      let healthHtml = "";
      if (d.health) {
        const hBad = d.health.token_problems > 0 || d.health.ledger_issues > 0;
        const hCls = hBad ? "bad" : "ok";
        const hTxt = hBad
          ? tr("Есть замечания по банку", "Є зауваження по банку", "Bank attention needed")
          : tr("Банк и сверка в норме", "Банк і звірка в нормі", "Bank & ledger healthy")
            + (d.health.last_sync_at ? " · " + ago(d.health.last_sync_at) : "");
        healthHtml = `<span class="am-pill ${hCls}"><i class="am-dot"></i>${esc(hTxt)}</span>`;
      }

      // KPI 1: Liquidity
      let kpi1 = "";
      if (d.liquidity) {
        const l = d.liquidity;
        const parts = [];
        if (l.bank_uah != null) parts.push(`${tr("Банк", "Банк", "Bank")} ${shortMoney(l.bank_uah, lang)} ₴`);
        if (l.cash_uah != null) parts.push(`${tr("Кассы", "Каси", "Cash")} ${shortMoney(l.cash_uah, lang)} ₴`);
        if (Array.isArray(l.other) && l.other.length) {
          parts.push(l.other.map((o) => `${shortMoney(o.amount, lang)} ${o.cur}`).join(" · "));
        }
        kpi1 = `<a class="am-kpi" href="${d.can && d.can.bank ? "#/bank" : "#/cash"}">
          <div class="am-kpi-l"><span>${tr("Живые деньги", "Живі гроші", "Total cash")}</span><span>${d.can && d.can.bank ? `${l.bank_companies} ${tr("орг.", "орг.", "ent.")}` : ""}</span></div>
          <div class="am-kpi-v num">${esc(money(l.total_uah))}<span class="cur">₴</span></div>
          <div class="am-kpi-sub num">${esc(parts.join(" · "))}</div>
        </a>`;
      }

      // KPI 2: Yesterday bank flow
      let kpi2 = "";
      if (d.yesterday_flow) {
        const y = d.yesterday_flow;
        kpi2 = `<a class="am-kpi" href="#/bank">
          <div class="am-kpi-l"><span>${tr("Вчера по банку", "Вчора по банку", "Yesterday bank")}</span><span>${esc(formatDate(d.yesterday, lang))}</span></div>
          <div class="am-flow">
            <span class="am-flow-in num">+${esc(shortMoney(y.in_uah, lang))} ₴</span>
            <span class="am-flow-out num">−${esc(shortMoney(y.out_uah, lang))} ₴</span>
          </div>
          <div class="am-kpi-sub">${y.ops} ${tr("операций без внутренних переводов", "операцій без внутрішніх переказів", "external operations")}</div>
        </a>`;
      }

      // KPI 3: Attention counter
      const kpi3 = `<button type="button" class="am-kpi am-kpi-att ${attCls}" data-am-jump>
        <div class="am-kpi-l"><span>${tr("Требует решения", "Потребує рішення", "Needs attention")}</span></div>
        <div class="am-kpi-v num">${totalAttention === 0 ? "0" : totalAttention}</div>
        <div class="am-kpi-sub">${totalAttention === 0
          ? tr("Срочных дел нет", "Термінових справ немає", "All clear")
          : tr("Открыть список ниже", "Відкрити список нижче", "Jump to action inbox")}</div>
      </button>`;

      // Tax limits expandable row
      let limRow = "";
      if (lims.length) {
        const limSev = lims.some((x) => Number(x.pct) >= 100) ? "bad" : "warn";
        const limSub = over95 > 0
          ? tr(`Из них ${over95} на границе или выше 95% — нажмите, чтобы посмотреть остаток`, `З них ${over95} на межі або вище 95% — натисніть, щоб переглянути залишок`, `${over95} at or above 95% — click to expand`)
          : tr("Приближаются к годовому лимиту — нажмите для деталей", "Наближаються до річного ліміту — натисніть для деталей", "Approaching annual limit — click to expand");
        limRow = `<details class="am-lim">
          <summary>
            <i class="am-row-dot ${limSev}"></i>
            <div class="am-row-main">
              <b>${tr("Налоговые лимиты ФОП (≥ 85%)", "Податкові ліміти ФОП (≥ 85%)", "FOP tax limits (≥ 85%)")}</b>
              <span>${esc(limSub)}</span>
            </div>
            <span class="am-row-meta num">${lims.length} ФОП</span>
            <span class="am-row-go" aria-hidden="true">›</span>
          </summary>
          <div class="am-lim-body">
            ${lims.map((x) => {
              const pct = Number(x.pct) || 0;
              const over = pct >= 100;
              const left = Number(x.left) || 0;
              const leftTxt = left < 0
                ? tr(`превыш. ${shortMoney(-left, lang)} ₴`, `перевищ. ${shortMoney(-left, lang)} ₴`, `over ${shortMoney(-left, lang)} ₴`)
                : tr(`ост. ${shortMoney(left, lang)} ₴`, `зал. ${shortMoney(left, lang)} ₴`, `left ${shortMoney(left, lang)} ₴`);
              return `<div class="am-lim-row">
                <span class="am-lim-name" title="${esc(x.name)}">${esc(x.name)}</span>
                <span class="am-lim-bar"><i class="${over ? "over" : ""}" data-w="${Math.min(100, Math.max(4, pct))}"></i></span>
                <span class="am-lim-val"><b class="${over ? "over" : ""}">${pct.toFixed(1)}%</b>${esc(leftTxt)}</span>
              </div>`;
            }).join("")}
          </div>
        </details>`;
      }

      const rowsHtml = items.map((it) => `
        <a class="am-row" href="${esc(it.href)}">
          <i class="am-row-dot ${esc(it.sev)}"></i>
          <div class="am-row-main">
            <b>${esc(it.title)}</b>
            <span>${esc(it.sub)}</span>
          </div>
          <span class="am-row-meta num">${esc(it.meta)}</span>
          <span class="am-row-go" aria-hidden="true">→</span>
        </a>`).join("") + limRow;

      const digest = buildDigest(d, items, lims);
      const cntCls = !totalAttention ? "ok" : hasBad ? "bad" : hasWarn ? "warn" : "";

      const mOnly = !!ctx.metricsOnly;
      const kpiBlock = (kpi1 || kpi2) ? `<div class="am-kpis">${kpi1}${kpi2}${mOnly ? "" : kpi3}</div>` : "";
      const inboxBlock = mOnly
        ? (limRow ? `<div class="am-inbox"><div class="am-in-list">${limRow}</div></div>` : "")
        : `<div class="am-inbox" id="amInbox">
          <div class="am-in-head">
            <b>${tr("Требует решения", "Потребує рішення", "Needs attention")}</b>
            <span class="am-in-cnt ${cntCls}">${totalAttention === 0 ? tr("Всё чисто", "Усе чисто", "Clear") : totalAttention}</span>
          </div>
          <div class="am-in-list">
            ${totalAttention ? rowsHtml : `<div class="am-clear"><span class="am-clear-ico">${I.check}</span><span>${tr("Срочных дел нет — банк, кассы, заявки и сверки в порядке.", "Термінових справ немає — банк, каси, заявки й звірки в порядку.", "No urgent items — bank, cash, requests, and ledger are clear.")}</span></div>`}
          </div>
        </div>`;

      host.innerHTML = `<section class="am-wrap fade-in" aria-label="${esc(tr("Утренний экран", "Ранковий екран", "Morning screen"))}">
        <div class="am-top">
          <span class="am-greet">${esc(greeting(tr))} · ${esc(formatDate(d.day, lang))}</span>
          <div class="am-right">
            ${healthHtml}
            <button type="button" class="am-ref" title="${esc(tr("Обновить сводку", "Оновити зведення", "Refresh brief"))}" aria-label="${esc(tr("Обновить", "Оновити", "Refresh"))}">${I.sync}</button>
          </div>
        </div>
        ${kpiBlock}
        ${digest ? `<div class="am-digest">${I.sparkle}<div>${digest}</div></div>` : ""}
        ${inboxBlock}
      </section>`;

      // Apply bar widths via DOM (strict CSP compliance — zero inline style attributes)
      host.querySelectorAll(".am-lim-bar i[data-w]").forEach((el) => {
        el.style.width = el.dataset.w + "%";
      });

      const refBtn = host.querySelector(".am-ref");
      if (refBtn) refBtn.onclick = () => load();
      const jumpBtn = host.querySelector("[data-am-jump]");
      if (jumpBtn) jumpBtn.onclick = () => {
        const box = host.querySelector("#amInbox");
        if (box && box.scrollIntoView) box.scrollIntoView({ behavior: "smooth", block: "center" });
      };
    }

    load();
  }

  /* ================= 2. GLOBAL QUICK SEARCH (⌘K / Ctrl+K) ================= */
  let searchWired = false;
  let searchCtx = null;
  let modal = null;
  let cache = { loaded: false, desks: [], points: [], cps: [] };
  let activeIdx = 0;
  let shown = [];

  function closeSearch() {
    if (!modal) return;
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  }

  function isSearchOpen() {
    return !!(modal && modal.classList.contains("open"));
  }

  async function ensureData() {
    if (cache.loaded || !searchCtx) return;
    cache.loaded = true;
    const { Api, canSee, getCps } = searchCtx;
    const jobs = [];
    if (canSee("cash")) {
      jobs.push(Api.rpc("cash_desks_list").then((r) => { cache.desks = Array.isArray(r) ? r : []; }).catch(() => {}));
      jobs.push(Api.rpc("cash_points_list").then((r) => { cache.points = Array.isArray(r) ? r : []; }).catch(() => {}));
    }
    if (canSee("counterparties") && getCps) {
      jobs.push(getCps().then((r) => { cache.cps = Array.isArray(r) ? r : []; }).catch(() => {}));
    }
    await Promise.all(jobs);
  }

  function openSearch() {
    if (!searchCtx) return;
    const { esc, lang, I } = searchCtx;
    const tr = trOf(lang());
    if (!modal) {
      modal = document.createElement("div");
      modal.className = "qk-ov";
      modal.id = "qkModal";
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.setAttribute("aria-hidden", "true");
      document.body.appendChild(modal);
    }
    modal.innerHTML = `<div class="qk-card">
      <div class="qk-head">
        ${I.search}
        <input type="search" class="qk-in" id="qkIn" autocomplete="off" spellcheck="false" placeholder="${esc(tr("Поиск: раздел, ФОП, точка, касса или контрагент…", "Пошук: розділ, ФОП, точка, каса або контрагент…", "Search sections, companies, stores, cash desks, counterparties…"))}">
        <button type="button" class="qk-esc" data-qk-close>Esc</button>
      </div>
      <div class="qk-list" id="qkList"></div>
      <div class="qk-foot">
        <span>↑↓ ${tr("выбор", "вибір", "navigate")} · Enter ${tr("открыть", "відкрити", "open")}</span>
        <span>⌘K</span>
      </div>
    </div>`;

    modal.classList.add("open");
    modal.setAttribute("aria-hidden", "false");

    const inp = modal.querySelector("#qkIn");
    const listEl = modal.querySelector("#qkList");

    const draw = () => {
      const { refNorm, refLoose, sections, companies, openCompany, openCp, openDesk, closeMenu } = searchCtx;
      const q = inp.value.trim();
      const words = refNorm(q).split(" ").filter(Boolean);
      const loose = refLoose(q).split(" ").filter(Boolean);
      const match = (hay) => {
        if (!words.length) return true;
        const n = refNorm(hay);
        if (words.every((w) => n.includes(w))) return true;
        const l = refLoose(hay);
        return loose.every((w) => l.includes(w));
      };

      const groups = [];
      const secs = (sections() || []).filter((s) => match(s.name + " " + s.id)).slice(0, words.length ? 8 : 10);
      if (secs.length) {
        groups.push({
          title: tr("Разделы", "Розділи", "Sections"),
          rows: secs.map((s) => ({
            icon: I[s.icon] || I.layers,
            title: s.name,
            sub: "",
            tag: tr("Раздел", "Розділ", "Section"),
            go: () => { closeMenu(); location.hash = "#/" + s.id; }
          }))
        });
      }

      const cos = (companies() || []).filter((c) => match((c.name || "") + " " + (c.code || ""))).slice(0, words.length ? 8 : 5);
      if (cos.length) {
        groups.push({
          title: tr("Организации", "Організації", "Companies"),
          rows: cos.map((c) => ({
            icon: I.building,
            title: c.name,
            sub: [c.code, c.accounts ? `${c.accounts} ${tr("сч.", "рах.", "acc.")}` : ""].filter(Boolean).join(" · "),
            tag: tr("ФОП / ТОВ", "ФОП / ТОВ", "Entity"),
            go: () => { closeMenu(); if (c.id && openCompany) openCompany(c.id); else location.hash = "#/companies"; }
          }))
        });
      }

      const desks = (cache.desks || []).filter((d) => d.active !== false && match((d.name || "") + " " + (d.company || ""))).slice(0, 6);
      const pts = (cache.points || []).filter((p) => p.active !== false && match((p.name || "") + " " + (p.city || "") + " " + (p.terminal || ""))).slice(0, 6);
      if (words.length && (desks.length || pts.length)) {
        groups.push({
          title: tr("Кассы и торговые точки", "Каси та торгові точки", "Cash desks & stores"),
          rows: [
            ...desks.map((d) => ({
              icon: I.cash,
              title: d.name,
              sub: d.company || "",
              tag: tr("Касса", "Каса", "Cash desk"),
              go: () => { closeMenu(); if (openDesk) openDesk(d.id); else location.hash = "#/desks"; }
            })),
            ...pts.map((p) => ({
              icon: I.store,
              title: p.name,
              sub: [p.city, p.terminal].filter(Boolean).join(" · "),
              tag: tr("Точка", "Точка", "Store"),
              go: () => { closeMenu(); location.hash = "#/handover"; }
            }))
          ]
        });
      }

      if (words.length && cache.cps.length) {
        const cps = cache.cps.filter((c) => c.kind !== "own" && match((c.name || "") + " " + (c.code || "") + " " + (c.alias || ""))).slice(0, 8);
        if (cps.length) {
          groups.push({
            title: tr("Контрагенты", "Контрагенти", "Counterparties"),
            rows: cps.map((c) => ({
              icon: I.handshake,
              title: c.name,
              sub: c.code || "",
              tag: tr("Карточка", "Картка", "Card"),
              go: () => { closeMenu(); if (openCp) openCp(c.id); else location.hash = "#/counterparties"; }
            }))
          });
        }
      }

      shown = [];
      let html = "";
      for (const g of groups) {
        html += `<div class="qk-grp">${esc(g.title)}</div>`;
        for (const r of g.rows) {
          const idx = shown.length;
          shown.push(r);
          html += `<button type="button" class="qk-item${idx === activeIdx ? " on" : ""}" data-qk-i="${idx}">
            <span class="qk-ico">${r.icon}</span>
            <span class="qk-txt"><b>${esc(r.title)}</b>${r.sub ? `<span>${esc(r.sub)}</span>` : ""}</span>
            <span class="qk-tag">${esc(r.tag)}</span>
          </button>`;
        }
      }
      if (!shown.length) {
        html = `<div class="qk-empty">${esc(tr("Ничего не найдено", "Нічого не знайдено", "Nothing found"))}</div>`;
      }
      listEl.innerHTML = html;
      const onEl = listEl.querySelector(".qk-item.on");
      if (onEl && onEl.scrollIntoView) onEl.scrollIntoView({ block: "nearest" });
    };

    const pick = (idx) => {
      const r = shown[idx];
      if (!r) return;
      closeSearch();
      r.go();
    };

    activeIdx = 0;
    draw();
    ensureData().then(() => { if (isSearchOpen()) draw(); });

    inp.oninput = () => { activeIdx = 0; draw(); };
    inp.onkeydown = (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); if (shown.length) { activeIdx = (activeIdx + 1) % shown.length; draw(); } }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (shown.length) { activeIdx = (activeIdx - 1 + shown.length) % shown.length; draw(); } }
      else if (e.key === "Enter") { e.preventDefault(); pick(activeIdx); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSearch(); }
    };
    modal.onclick = (e) => {
      if (e.target === modal || e.target.closest("[data-qk-close]")) { closeSearch(); return; }
      const b = e.target.closest("[data-qk-i]");
      if (b) pick(Number(b.dataset.qkI));
    };
    setTimeout(() => inp.focus(), 20);
  }

  function initSearch(ctx) {
    searchCtx = ctx;
    if (searchWired) return;
    searchWired = true;
    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K" || e.key === "л" || e.key === "Л")) {
        e.preventDefault();
        if (isSearchOpen()) closeSearch(); else openSearch();
      }
    });
  }

  window.AdonaiMorning = {
    render,
    initSearch,
    openSearch,
    closeSearch,
    isSearchOpen
  };
})();
