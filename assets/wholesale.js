/* Оптовая торговля: Прайсы и остатки (без себестоимости) + Мотивация отдела продаж */
(function () {
  const fmtMoney = (money, v) => `${money(Number(v || 0))} ₴`;
  const fmtQty = (lang, v) => Number(v || 0).toLocaleString(lang === "en" ? "en" : "uk", { maximumFractionDigits: 3 });
  const fmtDate = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "—";
  const fmtDateTime = (s) => {
    if (!s) return "—";
    const d = new Date(s);
    if (isNaN(d)) return fmtDate(s);
    return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  };

  /* ==================== 1. ПРАЙСЫ И ОСТАТКИ ==================== */
  window.adonaiWholesalePrices = async function (main, { Api, esc, money, lang, openDrawer, toast, mode = "wholesale" }) {
    const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
    const isStockMode = mode === "stock";
    const state = { price_type_id: "", wh: "", q: "", only_priced: !isStockMode, only_mov: isStockMode };
    let seq = 0, lastData = null;

    main.innerHTML = `<div class="page-head">
        <div>
          <h1 class="page-title">${isStockMode ? t("Остатки и цены", "Залишки й ціни", "Stock & prices") : t("Прайсы и остатки", "Прайси й залишки", "Prices & stock")}</h1>
          <p class="page-sub">${t("Продажные типы цен и движение товара по складам из один-эс. Нажмите на товар, чтобы увидеть все его цены и раскладку по складам.", "Продажні типи цін і рух товару по складах з 1С. Натисніть на товар, щоб побачити всі його ціни та склади.", "Selling price tiers and warehouse turnover from 1C. Click any item for all selling prices and warehouse breakdown.")}</p>
        </div>
        <button type="button" class="btn" data-ws-refresh>↻ ${t("Обновить остатки", "Оновити залишки", "Refresh stock")}</button>
      </div>
      <div class="ws-meta" data-ws-meta></div>
      <div class="ws-bar">
        <select class="input ws-sel" data-ws-pt aria-label="${t("Тип цен", "Тип цін", "Price tier")}"></select>
        <select class="input ws-sel" data-ws-wh aria-label="${t("Склад", "Склад", "Warehouse")}"></select>
        <input class="input ws-q" type="search" data-ws-q placeholder="${t("Поиск по названию, коду или группе…", "Пошук за назвою, кодом чи групою…", "Search name, code or group…")}">
        <label class="ws-chk"><input type="checkbox" data-ws-priced${state.only_priced ? " checked" : ""}>${t("Только с ценой", "Лише з ціною", "Priced only")}</label>
        <label class="ws-chk"><input type="checkbox" data-ws-mov${state.only_mov ? " checked" : ""}>${t("В движении за 30 дн.", "У русі за 30 дн.", "Active 30d")}</label>
      </div>
      <div class="ws-tbl-wrap" data-ws-body><div class="skel"></div></div>`;

    const metaEl = main.querySelector("[data-ws-meta]");
    const ptSel = main.querySelector("[data-ws-pt]");
    const whSel = main.querySelector("[data-ws-wh]");
    const qInp = main.querySelector("[data-ws-q]");
    const pricedChk = main.querySelector("[data-ws-priced]");
    const movChk = main.querySelector("[data-ws-mov]");
    const bodyEl = main.querySelector("[data-ws-body]");
    const refBtn = main.querySelector("[data-ws-refresh]");

    async function load() {
      const id = ++seq;
      bodyEl.innerHTML = `<div class="skel"></div>`;
      let d;
      try {
        d = await Api.rpc("wholesale_catalog", { p: state });
      } catch (e) {
        if (id === seq && bodyEl.isConnected) {
          bodyEl.innerHTML = `<div class="empty">${t("Нет доступа или не удалось загрузить прайс.", "Немає доступу або не вдалося завантажити прайс.", "Could not load catalog.")}</div>`;
        }
        return;
      }
      if (id !== seq || !bodyEl.isConnected) return;
      lastData = d;
      if (!state.price_type_id && d.price_type_id) state.price_type_id = String(d.price_type_id);

      const pts = d.price_types || [];
      ptSel.innerHTML = pts.map((x) => `<option value="${x.id}"${String(x.id) === String(d.price_type_id) ? " selected" : ""}>${esc(x.name)} (${x.cnt})</option>`).join("")
        || `<option value="">${t("Нет типов цен", "Немає типів цін", "No price types")}</option>`;

      const whs = d.warehouses || [];
      whSel.innerHTML = `<option value="">${d.partial ? t("Все мои склады", "Усі мої склади", "All my warehouses") : t("Все склады и НТТ", "Усі склади й НТТ", "All warehouses")}</option>` +
        whs.map((w) => `<option value="${esc(w.code)}"${state.wh === w.code ? " selected" : ""}>${esc(w.name)}${w.kind ? ` (${esc(w.kind)})` : ""} · ${w.items}</option>`).join("");

      const rows = d.rows || [];
      const shield = d.can_cost
        ? `<span class="ws-shield all">${t("Режим владельца: видны все типы цен", "Режим власника: видно всі типи цін", "Owner mode: all price tiers visible")}</span>`
        : `<span class="ws-shield">🛡 ${t("Себестоимость и закупочные цены скрыты", "Собівартість і закупівельні ціни приховані", "Cost and purchase prices are hidden")}</span>`;

      const part = d.partial ? `<span class="ws-shield">${t("Остатки и движение только по вашим складам и организациям", "Залишки й рух лише по ваших складах і організаціях", "Stock for your warehouses and companies only")}</span>` : "";
      metaEl.innerHTML = `${shield}${part}<span>${t("Показано позиций: {n}", "Показано позицій: {n}", "Items shown: {n}").replace("{n}", String(rows.length))}${d.refreshed_at ? ` · ${t("Остатки обновлены", "Залишки оновлено", "Stock updated")}: ${esc(fmtDateTime(d.refreshed_at))}` : ""}</span>`;

      if (!rows.length) {
        bodyEl.innerHTML = `<div class="empty">${t("По выбранным фильтрам товаров не нашлось. Попробуйте снять галочку или изменить поиск.", "За обраними фільтрами товарів не знайдено.", "No matching items found.")}</div>`;
        return;
      }

      bodyEl.innerHTML = `<table class="ws-tbl">
        <thead><tr>
          <th>${t("Товар", "Товар", "Product")}</th>
          <th class="ws-num">${t("Продажная цена", "Продажна ціна", "Selling price")}</th>
          <th class="ws-num">${t("Инвентаризация / 1С", "Інвентаризація / 1С", "Inventory / 1C")}</th>
          <th class="ws-num">${t("Движение за 30 дн.", "Рух за 30 дн.", "30-day turnover")}</th>
        </tr></thead>
        <tbody>${rows.map((r) => {
          const stockHtml = r.stock_1c !== null && r.stock_1c !== undefined
            ? `<div class="ws-inv">${esc(fmtQty(lang, r.stock_1c))} ${esc(r.unit || "")}</div><div class="ws-mov">1С · ${esc(fmtDate(r.stock_1c_at))}</div>`
            : (r.inv_qty !== null && r.inv_qty !== undefined
              ? `<div class="ws-inv">${t("инв.", "інв.", "inv.")} ${esc(fmtQty(lang, r.inv_qty))} ${esc(r.unit || "")}</div><div class="ws-mov">${esc(fmtDate(r.inv_at))}</div>`
              : `<span class="ws-mov">—</span>`);
          const movHtml = (Number(r.in_30d) > 0 || Number(r.out_30d) > 0)
            ? `<div class="ws-mov"><span class="ws-mov-in">+${esc(fmtQty(lang, r.in_30d))}</span> / <span class="ws-mov-out">−${esc(fmtQty(lang, r.out_30d))}</span> ${esc(r.unit || "")}</div>`
            : `<span class="ws-mov">${t("без движения", "без руху", "no movement")}</span>`;
          return `<tr data-ws-item="${r.id}">
            <td>
              <div class="ws-gname">${esc(r.name)}</div>
              <div class="ws-gsub">${esc([r.group, r.no ? "№ " + r.no : "", r.article].filter(Boolean).join(" · "))}</div>
            </td>
            <td class="ws-num">
              <div class="ws-price">${r.price !== null && r.price !== undefined ? esc(fmtMoney(money, r.price)) : "—"}</div>
              ${r.pt_cnt > 1 ? `<div class="ws-pt-cnt">${t("всего типов цен: {n}", "всього типів цін: {n}", "{n} price tiers").replace("{n}", String(r.pt_cnt))}</div>` : ""}
            </td>
            <td class="ws-num">${stockHtml}</td>
            <td class="ws-num">${movHtml}</td>
          </tr>`;
        }).join("")}</tbody>
      </table>`;
    }

    async function openProduct(gid) {
      const row = (lastData && lastData.rows || []).find((x) => Number(x.id) === Number(gid));
      openDrawer(`<div class="skel"></div>`);
      const dBody = document.querySelector("#drawerBody");
      let card = null;
      try {
        card = await Api.rpc("goods_card", { p: { id: gid } });
      } catch (_) {}
      if (!dBody || !dBody.isConnected) return;
      const title = (card && card.name) || (row && row.name) || t("Товар", "Товар", "Item");
      const prices = (card && card.prices) || [];
      const whs = (row && row.whs) || [];
      dBody.innerHTML = `
        <h2>${esc(title)}</h2>
        <p class="muted">${esc([card && card.group, card && card.no ? "Код 1С: " + card.no : "", card && card.base_unit].filter(Boolean).join(" · "))}</p>
        ${card && card.can_cost === false ? `<div class="ws-shield">🛡 ${t("Показаны только продажные цены (себестоимость скрыта)", "Показано лише продажні ціни (собівартість прихована)", "Selling prices only (cost hidden)")}</div>` : ""}
        <div class="ws-d-sec">
          <h3>${t("Продажные типы цен", "Продажні типи цін", "Selling price tiers")} (${prices.length})</h3>
          ${prices.length ? `<div class="ws-d-list">${prices.map((p) => `<div class="ws-d-row"><span>${esc(p.type)}</span><b>${esc(fmtMoney(money, p.price))}</b></div>`).join("")}</div>`
            : `<p class="muted">${t("Цены для этого товара ещё не заданы.", "Ціни для цього товару ще не задані.", "No prices set yet.")}</p>`}
        </div>
        <div class="ws-d-sec">
          <h3>${t("Склады и движение за 30 дней", "Склади та рух за 30 днів", "Warehouses & 30-day turnover")}</h3>
          ${whs.length ? `<div class="ws-d-list">${whs.map((w) => `<div class="ws-d-row">
            <span>${esc(w.wh)}${w.kind ? ` <small class="muted">(${esc(w.kind)})</small>` : ""}${w.inv !== null && w.inv !== undefined ? `<br><small class="muted">${t("инв.", "інв.", "inv.")} ${esc(fmtQty(lang, w.inv))} (${esc(fmtDate(w.inv_at))})</small>` : ""}</span>
            <b><span class="ws-mov-in">+${esc(fmtQty(lang, w.in30))}</span> / <span class="ws-mov-out">−${esc(fmtQty(lang, w.out30))}</span></b>
          </div>`).join("")}</div>`
            : `<p class="muted">${t("За последние 30 дней движения по складам не было.", "За останні 30 днів руху по складах не було.", "No warehouse movement in the last 30 days.")}</p>`}
        </div>`;
    }

    ptSel.onchange = () => { state.price_type_id = ptSel.value; load(); };
    whSel.onchange = () => { state.wh = whSel.value; load(); };
    pricedChk.onchange = () => { state.only_priced = pricedChk.checked; load(); };
    movChk.onchange = () => { state.only_mov = movChk.checked; load(); };
    qInp.oninput = () => { state.q = qInp.value; clearTimeout(qInp._t); qInp._t = setTimeout(load, 260); };
    bodyEl.onclick = (e) => {
      const tr = e.target.closest("[data-ws-item]");
      if (tr) openProduct(Number(tr.dataset.wsItem));
    };
    refBtn.onclick = async () => {
      refBtn.disabled = true;
      try {
        await Api.rpc("stock_cache_refresh");
        toast(t("Остатки и движение по складам обновлены", "Залишки та рух по складах оновлено", "Stock cache updated"));
        await load();
      } catch (e) {
        toast(t("Не удалось обновить остатки", "Не вдалося оновити залишки", "Failed to refresh stock"), true);
      } finally {
        refBtn.disabled = false;
      }
    };

    load();
  };

  /* ==================== 2. МОТИВАЦИЯ ОТДЕЛА ПРОДАЖ ==================== */
  function ruleFormulaText(r, money, t) {
    if (!r) return "";
    const parts = [];
    if (Number(r.base_salary) > 0) parts.push(`${t("Оклад", "Оклад", "Base")} ${money(r.base_salary)} ₴`);
    if (Number(r.sales_pct) > 0) parts.push(`${r.sales_pct}% ${t("от чистых продаж", "від чистих продажів", "of net sales")}`);
    if (Number(r.plan_amount) > 0) {
      const pb = [];
      if (Number(r.plan_bonus) > 0) pb.push(`+${money(r.plan_bonus)} ₴`);
      if (Number(r.over_plan_pct) > 0) pb.push(`+${r.over_plan_pct}% ${t("сверх плана", "понад план", "above target")}`);
      parts.push(`${t("План", "План", "Target")} ${money(r.plan_amount)} ₴${pb.length ? ` (${pb.join(", ")})` : ""}`);
    }
    if (Number(r.client_bonus) > 0) parts.push(`+${money(r.client_bonus)} ₴ ${t("за клиента", "за клієнта", "per active client")}`);
    if (Number(r.return_penalty_pct) > 0) parts.push(`${t("штраф", "штраф", "penalty")} ${r.return_penalty_pct}% ${t("с возвратов выше", "з повернень вище", "on returns above")} ${r.max_return_pct}%`);
    return parts.join(" · ") || t("Правило не задано", "Правило не задано", "No rule set");
  }

  window.adonaiSalesKpi = async function (main, { Api, esc, money, lang, openDrawer, closeDrawer, toast }) {
    const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
    const now = new Date();
    let month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    let data = null;

    main.innerHTML = `<div class="kpi-head">
        <div>
          <h1 class="page-title">${t("Мотивация отдела продаж", "Мотивація відділу продажів", "Sales motivation")}</h1>
          <p class="page-sub">${t("Живой расчёт начислений менеджерам и торговым агентам по реальным реализациям и возвратам из один-эс.", "Живий розрахунок нарахувань менеджерам і торговим агентам за реальними реалізаціями та поверненнями з 1С.", "Live sales commissions calculated from 1C shipments and returns.")}</p>
        </div>
        <div class="kpi-month">
          <button type="button" class="btn" data-km-prev aria-label="${t("Предыдущий месяц", "Попередній місяць", "Previous month")}">‹</button>
          <input type="month" class="input" data-km-inp value="${month}">
          <button type="button" class="btn" data-km-next aria-label="${t("Следующий месяц", "Наступний місяць", "Next month")}">›</button>
        </div>
      </div>
      <div data-kpi-body><div class="skel"></div></div>`;

    const bodyEl = main.querySelector("[data-kpi-body]");
    const mInp = main.querySelector("[data-km-inp]");

    function shiftMonth(delta) {
      const [y, m] = month.split("-").map(Number);
      const d = new Date(y, m - 1 + delta, 1);
      month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      mInp.value = month;
      load();
    }

    main.querySelector("[data-km-prev]").onclick = () => shiftMonth(-1);
    main.querySelector("[data-km-next]").onclick = () => shiftMonth(1);
    mInp.onchange = () => { if (mInp.value) { month = mInp.value; load(); } };

    function openRuleEditor(agentCode, agentName, rule, isCustom) {
      const isDef = !agentCode;
      openDrawer(`
        <h2>${isDef ? t("Общее правило отдела продаж", "Загальне правило відділу продажів", "Department default rule") : esc(agentName)}</h2>
        <p class="muted">${isDef
          ? t("Действует для всех менеджеров и торговых агентов, у кого не задано индивидуальное правило.", "Діє для всіх менеджерів і торгових агентів без індивідуального правила.", "Applies to all sales reps without a custom override.")
          : t("Индивидуальное правило только для этого сотрудника.", "Індивідуальне правило лише для цього співробітника.", "Individual motivation rule for this rep.")}</p>
        <form class="kpi-form" data-kpi-form>
          <div class="kpi-fgrid">
            <label class="kpi-field">${t("Оклад в месяц, ₴", "Оклад за місяць, ₴", "Monthly base, ₴")}<input class="input" type="number" step="any" min="0" name="base_salary" value="${Number(rule.base_salary || 0)}"></label>
            <label class="kpi-field">${t("% от чистых продаж", "% від чистих продажів", "% of net sales")}<input class="input" type="number" step="any" min="0" max="100" name="sales_pct" value="${Number(rule.sales_pct || 0)}"></label>
            <label class="kpi-field">${t("План продаж на месяц, ₴", "План продажів на місяць, ₴", "Monthly target, ₴")}<input class="input" type="number" step="any" min="0" name="plan_amount" value="${Number(rule.plan_amount || 0)}"></label>
            <label class="kpi-field">${t("Премия за выполнение плана, ₴", "Премія за виконання плану, ₴", "Target bonus, ₴")}<input class="input" type="number" step="any" min="0" name="plan_bonus" value="${Number(rule.plan_bonus || 0)}"></label>
            <label class="kpi-field">${t("Доп. % сверх плана", "Дод. % понад план", "Extra % above target")}<input class="input" type="number" step="any" min="0" max="100" name="over_plan_pct" value="${Number(rule.over_plan_pct || 0)}"></label>
            <label class="kpi-field">${t("Бонус за активного клиента, ₴", "Бонус за активного клієнта, ₴", "Active client bonus, ₴")}<input class="input" type="number" step="any" min="0" name="client_bonus" value="${Number(rule.client_bonus || 0)}"></label>
            <label class="kpi-field">${t("Допустимые возвраты, %", "Допустимі повернення, %", "Allowed returns, %")}<input class="input" type="number" step="any" min="0" max="100" name="max_return_pct" value="${Number(rule.max_return_pct ?? 5)}"></label>
            <label class="kpi-field">${t("Штраф % с возвратов сверх нормы", "Штраф % з повернень понад норму", "Penalty % on excess returns")}<input class="input" type="number" step="any" min="0" max="100" name="return_penalty_pct" value="${Number(rule.return_penalty_pct || 0)}"></label>
          </div>
          <label class="kpi-field">${t("Пояснение правила для сотрудника", "Пояснення правила для співробітника", "Rule note for employee")}
            <small>${t("Этот текст сотрудник увидит в своём «Личном кабинете», чтобы понимать, как считается его зарплата.", "Цей текст співробітник побачить у своєму «Особистому кабінеті».", "Shown to the rep in their Personal Cabinet.")}</small>
            <textarea class="input" rows="3" maxlength="500" name="note">${esc(rule.note || "")}</textarea>
          </label>
          <div class="kpi-factions">
            ${!isDef && isCustom ? `<button type="button" class="btn" data-kpi-reset>${t("Сбросить к общему правилу", "Скинути до загального правила", "Reset to default")}</button>` : `<span></span>`}
            <button type="submit" class="btn btn-primary">${t("Сохранить правило", "Зберегти правило", "Save rule")}</button>
          </div>
        </form>`);

      const form = document.querySelector("#drawerBody [data-kpi-form]");
      const resetBtn = document.querySelector("#drawerBody [data-kpi-reset]");
      if (resetBtn) {
        resetBtn.onclick = async () => {
          resetBtn.disabled = true;
          try {
            await Api.rpc("sales_motivation_rule_save", { p: { agent_code: agentCode, delete: true } });
            closeDrawer();
            toast(t("Возвращено общее правило отдела", "Повернуто загальне правило відділу", "Reset to default rule"));
            load();
          } catch (_) {
            toast(t("Не получилось сбросить правило", "Не вдалося скинути правило", "Could not reset rule"), true);
            resetBtn.disabled = false;
          }
        };
      }
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(form);
        const btn = form.querySelector("[type=submit]");
        btn.disabled = true;
        try {
          await Api.rpc("sales_motivation_rule_save", {
            p: {
              agent_code: agentCode || "",
              agent_name: agentName || "",
              base_salary: Number(fd.get("base_salary") || 0),
              sales_pct: Number(fd.get("sales_pct") || 0),
              plan_amount: Number(fd.get("plan_amount") || 0),
              plan_bonus: Number(fd.get("plan_bonus") || 0),
              over_plan_pct: Number(fd.get("over_plan_pct") || 0),
              client_bonus: Number(fd.get("client_bonus") || 0),
              max_return_pct: Number(fd.get("max_return_pct") || 5),
              return_penalty_pct: Number(fd.get("return_penalty_pct") || 0),
              note: String(fd.get("note") || "")
            }
          });
          closeDrawer();
          toast(t("Правило мотивации сохранено и пересчитано", "Правило мотивації збережено й перераховано", "Motivation rule saved"));
          load();
        } catch (_) {
          toast(t("Не удалось сохранить правило", "Не вдалося зберегти правило", "Could not save rule"), true);
          btn.disabled = false;
        }
      };
    }

    async function load() {
      bodyEl.innerHTML = `<div class="skel"></div>`;
      try {
        data = await Api.rpc("sales_motivation_board", { p: { month } });
      } catch (e) {
        if (bodyEl.isConnected) bodyEl.innerHTML = `<div class="empty">${t("Нет доступа к разделу мотивации продаж.", "Немає доступу до розділу мотивації продажів.", "No access to sales motivation.")}</div>`;
        return;
      }
      if (!bodyEl.isConnected) return;

      const rows = data.rows || [];
      const totNet = rows.reduce((s, r) => s + Number(r.net_sales || 0), 0);
      const totSales = rows.reduce((s, r) => s + Number(r.sales_sum || 0), 0);
      const totRet = rows.reduce((s, r) => s + Number(r.ret_sum || 0), 0);
      const canPay = data.can_pay !== false;
      const totPay = rows.reduce((s, r) => s + Number(r.total_pay || 0), 0);
      const retPct = totSales > 0 ? Math.round(totRet * 1000 / totSales) / 10 : 0;

      bodyEl.innerHTML = `
        <div class="kpi-sum">
          <div class="kpi-stat"><div class="kpi-stat-l">${t("Чистые продажи", "Чисті продажі", "Net sales")}</div><div class="kpi-stat-v">${esc(fmtMoney(money, totNet))}</div><div class="kpi-stat-s">${t("Отгрузки минус возвраты", "Відвантаження мінус повернення", "Shipments minus returns")}</div></div>
          <div class="kpi-stat"><div class="kpi-stat-l">${t("Возвраты", "Повернення", "Returns")}</div><div class="kpi-stat-v">${esc(fmtMoney(money, totRet))}</div><div class="kpi-stat-s">${retPct}% ${t("от отгрузок", "від відвантажень", "of shipments")}</div></div>
          ${canPay || data.my_only ? `<div class="kpi-stat"><div class="kpi-stat-l">${t("К начислению (предварительно)", "До нарахування (попередньо)", "Estimated payout")}</div><div class="kpi-stat-v">${esc(fmtMoney(money, totPay))}</div><div class="kpi-stat-s">${t("По действующим правилам", "За чинними правилами", "By active rules")}</div></div>` : ""}
          <div class="kpi-stat"><div class="kpi-stat-l">${t("Активных менеджеров", "Активних менеджерів", "Active reps")}</div><div class="kpi-stat-v">${rows.length}</div><div class="kpi-stat-s">${rows.reduce((s, r) => s + Number(r.sales_cnt || 0), 0)} ${t("накладных", "накладних", "invoices")}</div></div>
        </div>
        ${data.default_rule ? `<div class="kpi-def">
          <div class="kpi-def-txt">
            <div class="kpi-def-t">${t("Общее правило отдела продаж", "Загальне правило відділу продажів", "Default department rule")}</div>
            <div class="kpi-def-f">${esc(ruleFormulaText(data.default_rule, money, t))}</div>
            ${data.default_rule && data.default_rule.note ? `<div class="kpi-def-n">${esc(data.default_rule.note)}</div>` : ""}
          </div>
          ${data.can_manage ? `<button type="button" class="btn btn-primary" data-kpi-edit-def>⚙ ${t("Изменить общее правило", "Змінити загальне правило", "Edit default rule")}</button>` : ""}
        </div>` : data.my_only ? "" : `<div class="kpi-def"><div class="kpi-def-txt"><div class="kpi-def-n">${t("Условия и начисления видит тот, у кого есть «Зарплатная ведомость» по всем организациям и складам.", "Умови й нарахування бачить той, у кого є «Зарплатна відомість» за всіма організаціями і складами.", "Pay terms are visible to people with full payroll access.")}${data.partial ? " " + t("Продажи показаны только по вашим организациям и складам.", "Продажі показано лише за вашими організаціями і складами.", "Sales are shown for your companies and warehouses only.") : ""}</div></div></div>`}
        ${rows.length ? `<div class="kpi-cards">${rows.map((r, idx) => {
          const planPct = r.plan_pct !== null && r.plan_pct !== undefined ? Number(r.plan_pct) : null;
          const highRet = r.rule && Number(r.return_pct) > Number(r.rule.max_return_pct);
          const parts = [];
          if (Number(r.base_part) > 0) parts.push(`<span>${t("Оклад", "Оклад", "Base")}: <b>${esc(fmtMoney(money, r.base_part))}</b></span>`);
          if (Number(r.pct_part) > 0) parts.push(`<span>${r.rule.sales_pct}% ${t("от продаж", "від продажів", "of sales")}: <b>${esc(fmtMoney(money, r.pct_part))}</b></span>`);
          if (Number(r.plan_bonus_part) > 0) parts.push(`<span>${t("Премия за план", "Премія за план", "Target bonus")}: <b>+${esc(fmtMoney(money, r.plan_bonus_part))}</b></span>`);
          if (Number(r.over_plan_part) > 0) parts.push(`<span>${t("Сверх плана", "Понад план", "Over target")}: <b>+${esc(fmtMoney(money, r.over_plan_part))}</b></span>`);
          if (Number(r.client_bonus_part) > 0) parts.push(`<span>${t("За клиентов", "За клієнтів", "Clients")}: <b>+${esc(fmtMoney(money, r.client_bonus_part))}</b></span>`);
          if (Number(r.penalty_part) > 0) parts.push(`<span class="pen">${t("Штраф за возвраты", "Штраф за повернення", "Return penalty")}: <b>−${esc(fmtMoney(money, r.penalty_part))}</b></span>`);

          return `<div class="kpi-card">
            <div class="kpi-card-top">
              <div class="kpi-agent">
                <div class="kpi-agent-n">
                  <span>${esc(r.agent_name)}</span>
                  ${r.has_custom_rule ? `<span class="kpi-tag">${t("Своё правило", "Своє правило", "Custom rule")}</span>` : ""}
                  ${planPct !== null && planPct >= 100 ? `<span class="kpi-tag ok">✓ ${t("План выполнен", "План виконано", "Target met")}</span>` : ""}
                  ${highRet ? `<span class="kpi-tag warn">${t("Возвраты", "Повернення", "Returns")} ${r.return_pct}%</span>` : ""}
                </div>
                <div class="kpi-agent-m">
                  <span>${t("Чистые продажи", "Чисті продажі", "Net")}: <b>${esc(fmtMoney(money, r.net_sales))}</b></span>
                  <span>${t("Отгружено", "Відвантажено", "Shipped")}: ${esc(fmtMoney(money, r.sales_sum))} (${r.sales_cnt})</span>
                  <span>${t("Возвраты", "Повернення", "Returns")}: ${esc(fmtMoney(money, r.ret_sum))} (${r.return_pct}%)</span>
                  <span>${t("Клиентов", "Клієнтів", "Clients")}: ${r.clients_cnt}</span>
                </div>
              </div>
              ${r.pay === false ? "" : `<div class="kpi-pay">
                <div class="kpi-pay-v">${esc(fmtMoney(money, r.total_pay))}</div>
                <div class="kpi-pay-l">${t("предварительно к начислению", "попередньо до нарахування", "estimated payout")}</div>
              </div>`}
            </div>
            ${planPct !== null ? `<div class="kpi-prog">
              <progress class="kpi-bar${planPct >= 100 ? " done" : ""}" max="100" value="${Math.min(100, Math.max(0, Math.round(planPct)))}"></progress>
              <span class="kpi-prog-t">${planPct}% ${t("от плана", "від плану", "of target")} (${esc(fmtMoney(money, r.rule.plan_amount))})</span>
            </div>` : ""}
            ${r.pay === false ? "" : `<div class="kpi-break">
              <div class="kpi-parts">${parts.join("") || `<span>${t("Начисления по правилу: 0 ₴", "Нарахування за правилом: 0 ₴", "0 ₴")}</span>`}</div>
              ${data.can_manage ? `<button type="button" class="btn btn-sm" data-kpi-edit-idx="${idx}">${t("Настроить правило", "Налаштувати правило", "Configure rule")}</button>` : ""}
            </div>`}
          </div>`;
        }).join("")}</div>`
        : `<div class="empty">${t("За выбранный месяц нет проведённых реализаций по торговым агентам.", "За обраний місяць немає проведених реалізацій по торгових агентах.", "No sales found for this month.")}</div>`}`;
    }

    bodyEl.onclick = (e) => {
      if (e.target.closest("[data-kpi-edit-def]")) {
        openRuleEditor("", "", data.default_rule || {}, false);
        return;
      }
      const btn = e.target.closest("[data-kpi-edit-idx]");
      if (btn && data && data.rows) {
        const r = data.rows[Number(btn.dataset.kpiEditIdx)];
        if (r) openRuleEditor(r.agent_code, r.agent_name, r.rule || {}, !!r.has_custom_rule);
      }
    };

    load();
  };

  /* ==================== 3. ВИДЖЕТ МОТИВАЦИИ ДЛЯ «МОЕГО КАБИНЕТА» ==================== */
  window.adonaiCabinetMotivationHtml = function (res, { esc, money, lang }) {
    if (!res || !res.has_sales || !res.row) return "";
    if (Array.isArray(res.rows) && res.rows.length > 1) return res.rows.map((row) => window.adonaiCabinetMotivationHtml({ has_sales: true, row }, { esc, money, lang })).join("");
    const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
    const r = res.row;
    const planPct = r.plan_pct !== null && r.plan_pct !== undefined ? Number(r.plan_pct) : null;
    const parts = [];
    if (Number(r.base_part) > 0) parts.push(`<span>${t("Оклад", "Оклад", "Base")}: <b>${esc(fmtMoney(money, r.base_part))}</b></span>`);
    if (Number(r.pct_part) > 0) parts.push(`<span>${r.rule.sales_pct}% ${t("от продаж", "від продажів", "of sales")}: <b>${esc(fmtMoney(money, r.pct_part))}</b></span>`);
    if (Number(r.plan_bonus_part) > 0) parts.push(`<span>${t("Премия за план", "Премія за план", "Target bonus")}: <b>+${esc(fmtMoney(money, r.plan_bonus_part))}</b></span>`);
    if (Number(r.over_plan_part) > 0) parts.push(`<span>${t("Сверх плана", "Понад план", "Over target")}: <b>+${esc(fmtMoney(money, r.over_plan_part))}</b></span>`);
    if (Number(r.client_bonus_part) > 0) parts.push(`<span>${t("За клиентов", "За клієнтів", "Clients")}: <b>+${esc(fmtMoney(money, r.client_bonus_part))}</b></span>`);
    if (Number(r.penalty_part) > 0) parts.push(`<span class="pen">${t("Штраф за возвраты", "Штраф за повернення", "Return penalty")}: <b>−${esc(fmtMoney(money, r.penalty_part))}</b></span>`);
    return `<div class="kpi-cab">
      <div class="kpi-cab-h">
        <div>
          <div class="kpi-cab-t">${t("Мотивация отдела продаж (предварительно)", "Мотивація відділу продажів (попередньо)", "Sales motivation (preliminary)")}</div>
          <div class="kpi-agent-m">
            <span>${t("Чистые продажи", "Чисті продажі", "Net")}: <b>${esc(fmtMoney(money, r.net_sales))}</b></span>
            <span>${t("Возвраты", "Повернення", "Returns")}: ${r.return_pct}%</span>
            <span>${t("Клиентов", "Клієнтів", "Clients")}: ${r.clients_cnt}</span>
          </div>
        </div>
        <div class="kpi-pay"><div class="kpi-pay-v">${esc(fmtMoney(money, r.total_pay))}</div></div>
      </div>
      ${planPct !== null ? `<div class="kpi-prog">
        <progress class="kpi-bar${planPct >= 100 ? " done" : ""}" max="100" value="${Math.min(100, Math.max(0, Math.round(planPct)))}"></progress>
        <span class="kpi-prog-t">${planPct}% ${t("от плана", "від плану", "of target")}</span>
      </div>` : ""}
      <div class="kpi-break"><div class="kpi-parts">${parts.join("")}</div></div>
      ${r.rule && r.rule.note ? `<div class="kpi-def-n">${esc(r.rule.note)}</div>` : ""}
    </div>`;
  };
})();
