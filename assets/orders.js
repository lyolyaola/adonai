/* Заказы торговых (Оля, 19.12.2026). Торговый входит на Адонай и делает заказ для клиента своего маршрута:
   ищет товар по части названия, видит цену, ставит количество. Менеджер и владелец видят все заказы,
   принимают и отгружают их, ведут торговых, маршруты и товары. Журнал открывается за сегодня. */
window.adonaiOrders = async function (main, { day, Api, esc, money, isoToday, lang, openDrawer, closeDrawer, toast, askRec, view = "orders", journal = "" }) {
  const t = (r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const ST = { new: t("Новый", "Новий", "New"), accepted: t("Принят", "Прийнято", "Accepted"), shipped: t("Отгружен", "Відвантажено", "Shipped"), cancelled: t("Отменён", "Скасовано", "Cancelled") };
  const ERR = {
    no_client: t("Выберите клиента", "Оберіть клієнта", "Choose a customer"),
    no_lines: t("Поставьте количество хотя бы одному товару", "Вкажіть кількість хоча б для одного товару", "Enter a quantity for at least one item"),
    not_your_client: t("Этот клиент не на вашем маршруте", "Цей клієнт не на вашому маршруті", "This customer is not on your route"),
    locked: t("Заказ уже принят, менять его нельзя", "Замовлення вже прийняте, змінювати не можна", "The order is already accepted"),
    bad_goods: t("Товар больше не продаётся, обновите страницу", "Товар більше не продається, оновіть сторінку", "An item is no longer sold, reload the page"),
    bad_name: t("Название слишком короткое", "Назва закоротка", "Name is too short"),
    weak_password: t("Нужны латинские буквы и цифры, от 10 символов", "Потрібні латинські літери й цифри, від 10 символів", "Use Latin letters and digits, 10+"),
    from_1c: t("Этот товар меняется в один-эс", "Цей товар змінюється в 1С", "Edit this item in 1C"),
    read_only: t("Директор только смотрит", "Директор лише переглядає", "Director can only view"),
    not_allowed: t("Нет прав", "Немає прав", "Not allowed")
  };
  const errText = (e) => { const m = String(e && e.message || e); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : t("Не сохранено. Проверьте связь.", "Не збережено. Перевірте зв’язок.", "Not saved. Check connection."); };
  const d = (s) => s ? String(s).slice(0, 10).split("-").reverse().join(".") : "—";
  const qtyF = (n) => Number(n).toLocaleString(lang === "en" ? "en" : "uk", { maximumFractionDigits: 3 });
  const norm = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[іїи]/g, "и").replace(/[єе]/g, "е").replace(/ґ/g, "г").replace(/\s+/g, " ").trim();
  const words = (q) => norm(q).split(" ").filter(Boolean);
  const hit = (txt, ws) => { const n = norm(txt); return ws.every((w) => n.includes(w)); };

  let catalog = null, clients = null;
  const loadCatalog = async (all) => (all ? await Api.rpc("sales_catalog", { p: { all: true } }) : (catalog = catalog || await Api.rpc("sales_catalog", { p: {} }))) || [];
  const loadClients = async () => (clients = clients || await Api.rpc("sales_clients", { p: {} }) || []);

  if (view === "items") return renderGoods();

  /* ---------------- журнал заказов ---------------- */
  const today = isoToday();
  const f = { from: day || today, to: day || today, status: "", q: "" };
  const go = window.donaiGo && donaiGo("sales"); if (go && go.from) { f.from = go.from; f.to = go.to; }
  let onSaved = null, mode = location.hash.includes("/agents") ? "agents" : "list", data = { rows: [] }, seq = 0;
  main.innerHTML = `<section class="so"><div class="page-head"><h1 class="page-title">${t("Заказы", "Замовлення", "Orders")}</h1>
    <div class="so-head"><span class="seg seg-sm so-mode hidden"><button data-mode="list">${t("Заказы", "Замовлення", "Orders")}</button><button data-mode="agents">${t("Торговые и маршруты", "Торгові й маршрути", "Agents and routes")}</button></span>
    <button class="btn btn-primary so-new" data-new>+ ${t("Новый заказ", "Нове замовлення", "New order")}</button></div></div>
    <div class="so-body"></div></section>`;
  const root = main.querySelector(".so"), body = root.querySelector(".so-body");
  if (view !== "hooks") main.adFresh = { dirty: () => false, run: () => (mode === "agents" ? renderAgents() : load()) };
  const setMode = (m) => { mode = m; root.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === m)); root.querySelector("[data-new]").classList.toggle("hidden", m !== "list"); if (m === "agents") root.querySelector(".so-mode").classList.remove("hidden"); m === "agents" ? renderAgents() : renderList(); };

  function renderList() {
    body.onclick = null;
    body.innerHTML = `<div class="so-flt"><input class="input so-d" type="date" name="from" value="${f.from}" aria-label="${t("С", "З", "From")}"><span>—</span><input class="input so-d" type="date" name="to" value="${f.to}" aria-label="${t("По", "По", "To")}">
      <span class="seg seg-sm so-st">${[["", t("Все", "Усі", "All")], ...Object.entries(ST)].map(([k, v]) => `<button data-st="${k}" class="${f.status === k ? "on" : ""}">${v}</button>`).join("")}</span>
      <input class="input so-q" type="search" name="q" value="${esc(f.q)}" placeholder="${t("Клиент или номер", "Клієнт або номер", "Customer or number")}"></div>
      <div class="so-sum"></div><div class="so-list" aria-live="polite">…</div>`;
    body.querySelectorAll(".so-flt input").forEach((i) => i.onchange = () => { f[i.name] = i.value; if (i.name === "from" && f.to < f.from) { f.to = f.from; body.querySelector("[name=to]").value = f.to; } load(); });
    body.querySelector(".so-q").oninput = (e) => { f.q = e.target.value; clearTimeout(body._t); body._t = setTimeout(load, 300); };
    body.querySelector(".so-st").onclick = (e) => { const b = e.target.closest("[data-st]"); if (!b) return; f.status = b.dataset.st; body.querySelectorAll("[data-st]").forEach((x) => x.classList.toggle("on", x === b)); load(); };
    load();
  }
  async function load() {
    const id = ++seq, list = body.querySelector(".so-list");
    try { data = await Api.rpc("sales_orders_list", { p: f }) || { rows: [] }; } catch (e) { if (id === seq && list) list.textContent = t("Не удалось загрузить заказы", "Не вдалося завантажити замовлення", "Could not load orders"); return; }
    if (id !== seq || !list || !list.isConnected) return;
    root.querySelector(".so-mode").classList.toggle("hidden", !data.manage);
    const rows = data.rows || [], live = rows.filter((r) => r.status !== "cancelled");
    body.querySelector(".so-sum").innerHTML = `<b>${rows.length}</b> ${t("заказов", "замовлень", "orders")} · <b>${money(live.reduce((s, r) => s + Number(r.total), 0))} ₴</b>`;
    list.innerHTML = rows.map((r) => `<button class="so-row st-${r.status}" data-id="${r.id}"><span class="so-no">${esc(r.no)}<small>${d(r.date)}</small></span>
      <span class="so-cp"><b>${esc(r.cp)}</b><small>${esc([data.me_agent ? "" : r.agent, r.route, r.ship ? t("отгрузка ", "відвантаження ", "ship ") + d(r.ship) : "", r.comment].filter(Boolean).join(" · "))}</small></span>
      <span class="so-amt">${money(r.total)} ₴<small>${r.lines} ${t("поз.", "поз.", "items")}</small></span><span class="so-badge">${ST[r.status]}</span></button>`).join("")
      || `<p class="so-empty">${t("За эти дни заказов нет", "За ці дні замовлень немає", "No orders for these days")}</p>`;
  }
  root.onclick = (e) => {
    const b = e.target.closest("button"); if (!b || !root.contains(b)) return;
    if (b.dataset.mode === "list" && journal) { location.hash = journal; return; }  // заказы живут в общем журнале
    if (b.dataset.mode) return setMode(b.dataset.mode);
    if (b.hasAttribute("data-new")) return orderForm(null);
    if (b.dataset.id && b.classList.contains("so-row")) return orderForm(+b.dataset.id);
  };

  /* ---------------- карточка заказа ---------------- */
  async function orderForm(id) {
    openDrawer(`<div class="so-card">…</div>`);
    const box = document.querySelector("#drawerBody .so-card");
    let o, goods, cls;
    try { [o, goods, cls] = await Promise.all([id ? Api.rpc("sales_order_get", { p_id: id }) : null, loadCatalog(), loadClients()]); }
    catch (e) { box.textContent = t("Не удалось открыть заказ", "Не вдалося відкрити замовлення", "Could not open the order"); return; }
    if (!box.isConnected) return;
    const edit = !o || o.can_edit, qty = new Map((o ? o.lines : []).map((l) => [l.goods_id, Number(l.qty)]));
    // Товар из заказа, которого уже нет в продаже, всё равно показываем строкой.
    (o ? o.lines : []).forEach((l) => { if (!goods.some((g) => g.id === l.goods_id)) goods = goods.concat([{ id: l.goods_id, name: l.name, unit: l.unit, price: l.price, gone: true }]); });
    goods = goods.map((x) => ({ ...x })); // цены ниже меняются под клиента, общий список не трогаем
    const price = new Map((o ? o.lines : []).map((l) => [l.goods_id, Number(l.price)]));
    const pr = (g) => o && price.has(g.id) && o.status !== "new" ? price.get(g.id) : Number(g.price);
    let only = !!o && !edit;
    const cpOpts = cls.map((c) => `<option value="${c.id}" data-route="${c.route_id || ""}"${o && o.cp_id === c.id ? " selected" : ""}>${esc(c.name)}${c.route ? " · " + esc(c.route) : ""}</option>`);
    if (o && !cls.some((c) => c.id === o.cp_id)) cpOpts.unshift(`<option value="${o.cp_id}" selected>${esc(o.cp)}</option>`);
    box.innerHTML = `<h2>${o ? esc(o.no) + ` <span class="so-badge st-${o.status}">${ST[o.status]}</span>` : t("Новый заказ", "Нове замовлення", "New order")}</h2>
      ${o ? `<p class="so-meta">${d(o.date)}${o.agent ? " · " + esc(o.agent) : ""}${o.route ? " · " + esc(o.route) : ""}</p>` : ""}
      <form class="so-form">
        <label>${t("Клиент", "Клієнт", "Customer")}<select class="input" name="cp" ${edit ? "" : "disabled"}><option value="">—</option>${cpOpts.join("")}</select></label>
        <div class="so-two"><label>${t("Отгрузить", "Відвантажити", "Ship on")}<input class="input" type="date" name="ship" value="${o && o.ship ? o.ship : ""}" ${edit ? "" : "disabled"}></label>
        <label>${t("Комментарий", "Коментар", "Comment")}<input class="input" name="comment" maxlength="300" value="${esc(o && o.comment || "")}" ${edit ? "" : "disabled"}></label></div>
        ${cls.length ? "" : `<p class="so-warn">${t("У вас пока нет клиентов на маршрутах. Их добавляет владелец или менеджер.", "У вас поки немає клієнтів на маршрутах. Їх додає власник або менеджер.", "No customers on your routes yet.")}</p>`}
        <div class="so-gtools"><input class="input" type="search" placeholder="${t("Товар: часть названия", "Товар: частина назви", "Item: part of the name")}" ${goods.length ? "" : "disabled"}>
          <label class="so-only"><input type="checkbox" ${only ? "checked" : ""}> ${t("Только выбранные", "Лише обрані", "Only chosen")}</label></div>
        <div class="so-goods">${goods.length ? "" : `<p class="so-warn">${t("Товаров пока нет: их перенесём из один-эс.", "Товарів поки немає: перенесемо з 1С.", "No items yet: they will come from 1C.")}</p>`}</div>
        <div class="so-foot"><b class="so-total"></b><div role="alert"></div>
          ${edit ? `<button class="btn btn-primary" type="submit">${o ? t("Сохранить", "Зберегти", "Save") : t("Отправить заказ", "Надіслати замовлення", "Send order")}</button>` : ""}
          <div class="so-acts"></div></div>
      </form>`;
    const form = box.querySelector("form"), list = box.querySelector(".so-goods"), msg = box.querySelector("[role=alert]"), search = box.querySelector(".so-gtools input[type=search]"), onlyBox = box.querySelector(".so-only input");
    const total = () => { let s = 0; qty.forEach((q, gid) => { const g = goods.find((x) => x.id === gid); if (g) s += Math.round(q * pr(g) * 100) / 100; }); box.querySelector(".so-total").textContent = `${t("Итого", "Разом", "Total")}: ${money(s)} ₴ · ${qty.size} ${t("поз.", "поз.", "items")}`; };
    const draw = () => {
      if (!goods.length) return;
      const ws = words(search.value);
      let rows = goods.filter((g) => (!only || qty.has(g.id)) && (!ws.length || hit([g.name, g.article, g.no, g.group, g.gno].filter(Boolean).join(" "), ws)));
      let grp = null;
      list.innerHTML = rows.slice(0, 300).map((g) => { const q = qty.get(g.id) || ""; const head = g.group && g.group !== grp && !only ? `<div class="so-grp">${esc(grp = g.group)}</div>` : ""; return `${head}<div class="so-g${q ? " on" : ""}${g.gone ? " gone" : ""}" data-g="${g.id}"><span class="so-gn">${esc(g.name)}<small>${g.no ? `№ ${esc(g.no)} · ` : ""}${money(pr(g))} ₴ / ${esc(g.unit)}</small></span>
        <input class="input so-qty" type="number" inputmode="decimal" min="0" step="any" value="${q}" ${edit && !g.gone ? "" : "disabled"} aria-label="${t("Количество", "Кількість", "Quantity")}"><span class="so-gs">${q ? money(Math.round(q * pr(g) * 100) / 100) : ""}</span></div>`; }).join("")
        || `<p class="so-empty">${t("Ничего не нашлось", "Нічого не знайшлося", "Nothing found")}</p>`;
      if (rows.length > 300) list.innerHTML += `<p class="so-empty">${t("Уточните поиск: показаны первые 300", "Уточніть пошук: показано перші 300", "Refine the search: first 300 shown")}</p>`;
    };
    list.oninput = (e) => { const i = e.target.closest(".so-qty"); if (!i) return; const row = i.closest("[data-g]"), gid = +row.dataset.g, v = Number(String(i.value).replace(",", ".")); if (v > 0) qty.set(gid, v); else qty.delete(gid); row.classList.toggle("on", v > 0); const g = goods.find((x) => x.id === gid); row.querySelector(".so-gs").textContent = v > 0 ? money(Math.round(v * pr(g) * 100) / 100) : ""; total(); };
    search.oninput = draw; onlyBox.onchange = () => { only = onlyBox.checked; draw(); };
    draw(); total();
    // Цена клиенту — по типу цен его договора в один-эс (Оля, 19.12): при выборе клиента перечитываем цены.
    const cpSel = form.elements.cp;
    const reprice = async () => {
      if (!cpSel.value) return;
      try { const pc = await Api.rpc("sales_catalog", { p: { client: +cpSel.value } }); const m = new Map((pc || []).map((x) => [x.id, x.price]));
        goods.forEach((g) => { if (m.has(g.id)) g.price = m.get(g.id); }); draw(); total(); } catch (_) { /* общие цены остаются */ }
    };
    if (edit) { cpSel.addEventListener("change", reprice); reprice(); }
    const acts = box.querySelector(".so-acts"), canMgr = !!(data && data.manage);
    const stBtn = (s, label, cls = "") => `<button type="button" class="btn ${cls}" data-to="${s}">${label}</button>`;
    if (o) acts.innerHTML = [
      canMgr && o.status === "new" ? stBtn("accepted", t("Принять", "Прийняти", "Accept")) : "",
      canMgr && o.status === "accepted" ? stBtn("shipped", t("Отгружен", "Відвантажено", "Shipped")) : "",
      canMgr && ["accepted", "shipped", "cancelled"].includes(o.status) ? stBtn("new", t("Вернуть в новые", "Повернути в нові", "Back to new")) : "",
      o.status === "new" || (canMgr && o.status === "accepted") ? stBtn("cancelled", t("Отменить заказ", "Скасувати замовлення", "Cancel order"), "so-danger") : ""
    ].join("");
    acts.onclick = async (e) => {
      const b = e.target.closest("[data-to]"); if (!b || b.disabled) return; b.disabled = true;
      try { await Api.rpc("sales_order_status", { p_id: o.id, p_status: b.dataset.to }); } catch (ex) { msg.textContent = errText(ex); b.disabled = false; return; }
      closeDrawer(); toast(ST[b.dataset.to]); if (root.isConnected && mode === "list") load(); if (onSaved) onSaved();
    };
    form.onsubmit = async (e) => {
      e.preventDefault(); const save = form.querySelector("[type=submit]"); if (!save || save.disabled) return;
      const sel = form.elements.cp, opt = sel.selectedOptions[0];
      if (!sel.value) { msg.textContent = ERR.no_client; return; }
      if (!qty.size) { msg.textContent = ERR.no_lines; return; }
      save.disabled = true; msg.textContent = "";
      const p = { id: o ? o.id : null, counterparty_id: +sel.value, route_id: opt && opt.dataset.route || null, ship: form.elements.ship.value || null, comment: form.elements.comment.value,
        lines: [...qty].map(([goods_id, q]) => ({ goods_id, qty: q })) };
      try { const r = await Api.rpc("sales_order_save", { p }); closeDrawer(); toast(`${t("Заказ", "Замовлення", "Order")} ${r.no} · ${money(r.total)} ₴`); }
      catch (ex) { msg.textContent = errText(ex); save.disabled = false; return; }
      if (root.isConnected && mode === "list") load(); if (onSaved) onSaved();
    };
  }

  /* ---------------- торговые и маршруты ---------------- */
  async function renderAgents() {
    body.innerHTML = `<div class="so-list">…</div>`;
    let s; try { s = await Api.rpc("sales_setup", { p: { action: "list" } }); } catch (e) { body.textContent = t("Не удалось загрузить", "Не вдалося завантажити", "Could not load"); return; }
    if (!body.isConnected || mode !== "agents") return;
    const ag = new Map(s.agents.map((a) => [a.id, a]));
    body.innerHTML = `<div class="so-cols"><div><div class="so-sub"><h3>${t("Торговые", "Торгові", "Agents")} · ${s.agents.length}</h3>${s.manage ? `<button class="btn" data-agent="">+ ${t("Торговый", "Торговий", "Agent")}</button>` : ""}</div>
      <div class="so-list">${s.agents.map((a) => `<button class="so-row so-r2${a.active ? "" : " off"}" data-agent="${a.id}"><span><b>${esc(a.name)}</b><small>${esc([a.user ? t("вход: ", "вхід: ", "login: ") + a.user : t("без входа", "без входу", "no login"), a.phone].filter(Boolean).join(" · "))}</small></span><span class="so-amt">${a.routes}<small>${t("маршр.", "маршр.", "routes")}</small></span></button>`).join("") || `<p class="so-empty">${t("Пока никого. Перенесём из один-эс.", "Поки нікого. Перенесемо з 1С.", "None yet.")}</p>`}</div></div>
      <div><div class="so-sub"><h3>${t("Маршруты", "Маршрути", "Routes")} · ${s.routes.length}</h3>${s.manage ? `<button class="btn" data-route="">+ ${t("Маршрут", "Маршрут", "Route")}</button>` : ""}</div>
      <div class="so-list">${s.routes.map((r) => `<button class="so-row so-r2${r.active ? "" : " off"}" data-route="${r.id}"><span><b>${esc(r.name)}</b><small>${esc(ag.get(r.agent_id) ? ag.get(r.agent_id).name : t("без торгового", "без торгового", "no agent"))}</small></span><span class="so-amt">${r.clients}<small>${t("клиент.", "клієнт.", "customers")}</small></span></button>`).join("") || `<p class="so-empty">${t("Пока нет", "Поки немає", "None yet")}</p>`}</div></div></div>`;
    body.onclick = (e) => {
      const b = e.target.closest("button"); if (!b || !s.manage) return;
      if (b.dataset.agent !== undefined) agentForm(s, b.dataset.agent ? ag.get(+b.dataset.agent) : null);
      if (b.dataset.route !== undefined) routeForm(s, b.dataset.route ? +b.dataset.route : null);
    };
  }
  function agentForm(s, a) {
    openDrawer(`<form class="so-card so-form"><h2>${a ? esc(a.name) : t("Новый торговый", "Новий торговий", "New agent")}</h2>
      <label>${t("ФИО", "ПІБ", "Name")}<input class="input" name="name" required maxlength="120" value="${esc(a ? a.name : "")}"></label>
      <label>${t("Телефон", "Телефон", "Phone")}<input class="input" name="phone" type="tel" maxlength="40" value="${esc(a && a.phone || "")}"></label>
      <label>${t("Вход на сайт", "Вхід на сайт", "Site login")}<select class="input" name="user_id"><option value="">${t("— без входа —", "— без входу —", "— none —")}</option>${s.users.map((u) => `<option value="${u.id}"${a && a.user_id === u.id ? " selected" : ""}>${esc(u.name)}</option>`).join("")}</select></label>
      <p class="so-meta">${t("Сначала человек регистрируется на сайте, вы одобряете его в «Пользователях», потом выбираете здесь. Торговый видит только свои заказы.", "Спочатку людина реєструється на сайті, ви схвалюєте її в «Користувачах», потім обираєте тут. Торговий бачить лише свої замовлення.", "The person registers first, you approve them in Users, then pick them here.")}</p>
      <label class="so-only"><input type="checkbox" name="active" ${!a || a.active ? "checked" : ""}> ${t("Работает", "Працює", "Active")}</label>
      <div role="alert"></div><button class="btn btn-primary" type="submit">${t("Сохранить", "Зберегти", "Save")}</button></form>`);
    const form = document.querySelector("#drawerBody .so-card");
    form.onsubmit = async (e) => { e.preventDefault(); const b = form.querySelector("[type=submit]"); if (b.disabled) return; b.disabled = true;
      try { await Api.rpc("sales_setup", { p: { action: "agent", id: a ? a.id : null, name: form.elements.name.value, phone: form.elements.phone.value, user_id: form.elements.user_id.value || null, active: form.elements.active.checked } }); }
      catch (ex) { form.querySelector("[role=alert]").textContent = errText(ex); b.disabled = false; return; }
      closeDrawer(); toast(t("Сохранено", "Збережено", "Saved")); renderAgents(); };
  }
  async function routeForm(s, id) {
    openDrawer(`<div class="so-card">…</div>`);
    const box = document.querySelector("#drawerBody .so-card");
    let r = { name: "", agent_id: null, active: true, clients: [] }, all;
    try { [r, all] = await Promise.all([id ? Api.rpc("sales_setup", { p: { action: "route_get", id } }) : r, loadClients()]); } catch (e) { box.textContent = t("Не удалось открыть", "Не вдалося відкрити", "Could not open"); return; }
    if (!box.isConnected) return;
    const chosen = new Map(r.clients.map((c) => [c.id, c]));
    box.innerHTML = `<form class="so-form"><h2>${id ? esc(r.name) : t("Новый маршрут", "Новий маршрут", "New route")}</h2>
      <label>${t("Название", "Назва", "Name")}<input class="input" name="name" required maxlength="120" value="${esc(r.name)}"></label>
      <label>${t("Торговый", "Торговий", "Agent")}<select class="input" name="agent"><option value="">—</option>${s.agents.map((a) => `<option value="${a.id}"${r.agent_id === a.id ? " selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
      <label class="so-only"><input type="checkbox" name="active" ${r.active ? "checked" : ""}> ${t("Работает", "Працює", "Active")}</label>
      <h3>${t("Клиенты на маршруте", "Клієнти на маршруті", "Customers on the route")} · <span class="so-cn"></span></h3>
      <div class="so-chosen"></div>
      <input class="input so-cq" type="search" placeholder="${t("Добавить клиента: часть названия или код", "Додати клієнта: частина назви або код", "Add customer: part of name or code")}">
      <div class="so-found"></div>
      <div role="alert"></div><button class="btn btn-primary" type="submit">${t("Сохранить", "Зберегти", "Save")}</button></form>`;
    const form = box.querySelector("form"), ch = box.querySelector(".so-chosen"), found = box.querySelector(".so-found"), q = box.querySelector(".so-cq");
    const drawChosen = () => { box.querySelector(".so-cn").textContent = chosen.size; ch.innerHTML = [...chosen.values()].map((c) => `<span class="chip">${esc(c.name)} <button type="button" data-rm="${c.id}" aria-label="${t("Убрать", "Прибрати", "Remove")}">×</button></span>`).join(""); };
    const drawFound = () => { const ws = words(q.value); found.innerHTML = ws.length ? all.filter((c) => !chosen.has(c.id) && hit(c.name + " " + (c.code || ""), ws)).slice(0, 12).map((c) => `<button type="button" class="so-row so-r2" data-add="${c.id}"><span><b>${esc(c.name)}</b><small>${esc([c.code, c.route].filter(Boolean).join(" · "))}</small></span></button>`).join("") : ""; };
    q.oninput = drawFound;
    box.onclick = (e) => { const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.rm) { chosen.delete(+b.dataset.rm); drawChosen(); drawFound(); }
      if (b.dataset.add) { const c = all.find((x) => x.id === +b.dataset.add); chosen.set(c.id, c); drawChosen(); q.value = ""; drawFound(); q.focus(); } };
    drawChosen();
    form.onsubmit = async (e) => { e.preventDefault(); const b = form.querySelector("[type=submit]"); if (b.disabled) return; b.disabled = true;
      try { const res = await Api.rpc("sales_setup", { p: { action: "route", id, name: form.elements.name.value, agent_id: form.elements.agent.value || null, active: form.elements.active.checked } });
        await Api.rpc("sales_setup", { p: { action: "route_clients", id: res.id, clients: [...chosen.keys()] } }); }
      catch (ex) { form.querySelector("[role=alert]").textContent = errText(ex); b.disabled = false; return; }
      clients = null; closeDrawer(); toast(t("Сохранено", "Збережено", "Saved")); renderAgents(); };
  }

  /* ---------------- номенклатура ---------------- */
  async function renderGoods() {
    main.innerHTML = `<section class="so"><div class="page-head"><h1 class="page-title">${t("Номенклатура", "Номенклатура", "Items")}</h1><div class="so-head"><button class="btn hidden" data-x1c>${t("Обмен с один-эс", "Обмін з 1С", "1C exchange")}</button><button class="btn" data-gnew>+ ${t("Товар", "Товар", "Item")}</button></div></div>
      <div class="so-flt"><input class="input so-q" type="search" placeholder="${t("Название, код один-эс, артикул или группа", "Назва, код 1С, артикул або група", "Name, 1C code, article or group")}"></div><div class="so-sum"></div><div class="so-list">…</div></section>`;
    const r = main.querySelector(".so"), list = r.querySelector(".so-list"), q = r.querySelector(".so-q");
    let g; try { g = await loadCatalog(true); } catch (e) { list.textContent = t("Не удалось загрузить", "Не вдалося завантажити", "Could not load"); return; }
    let manage = false; try { manage = !!(await Api.rpc("sales_setup", { p: { action: "list" } })).manage; } catch (_) { /* agent or no rights */ }
    r.querySelector("[data-gnew]").classList.toggle("hidden", !manage);
    let x1c = null; try { x1c = await Api.rpc("exchange_1c_status"); } catch (_) { /* not the owner */ }
    r.querySelector("[data-x1c]").classList.toggle("hidden", !x1c);
    const draw = () => { const ws = words(q.value), rows = g.filter((x) => !ws.length || hit([x.name, x.article, x.no, x.group, x.gno].filter(Boolean).join(" "), ws));
      r.querySelector(".so-sum").innerHTML = `<b>${rows.length}</b> ${t("товаров", "товарів", "items")}`;
      // По группам, как в один-эс: заголовок группы с её кодом, у товара — код один-эс первым.
      let grp;
      list.innerHTML = rows.slice(0, 500).map((x) => { const head = (x.gid || 0) !== grp ? `<div class="so-grp">${esc(x.group ? [x.gno ? "№ " + x.gno : "", x.group].filter(Boolean).join(" · ") : t("Без группы", "Без групи", "No group"))}</div>` : ""; grp = x.gid || 0;
        return `${head}<button class="so-row so-r2${x.active ? "" : " off"}" data-gid="${x.id}"><span><b>${esc(x.name)}</b><small>${esc([x.no ? "№ " + x.no : "", x.article, x.unit].filter(Boolean).join(" · "))}</small></span></button>`; }).join("")
        || `<p class="so-empty">${t("Товаров пока нет: перенесём их из один-эс.", "Товарів поки немає: перенесемо їх з 1С.", "No items yet: they will come from 1C.")}</p>`; };
    q.oninput = draw; draw();
    if (r.isConnected) main.adFresh = { dirty: () => false, run: async () => { g = await loadCatalog(true); draw(); } };
    // Карточку видят все, у кого есть «Номенклатура»; товар из один-эс меняется только в один-эс (обмен всё равно перепишет).
    r.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if (b.hasAttribute("data-x1c")) return exchangeForm();
      if (b.dataset.gid) return goodsCard(+b.dataset.gid); if (manage && b.hasAttribute("data-gnew")) goodsForm(null); };
    // Карточка как в один-эс (Оля, 21.12): реквизиты, единицы измерения с коэффициентами, цены по типам цен. Своей цены у товара нет.
    async function goodsCard(id) {
      openDrawer(`<div class="so-card so-gc">…</div>`);
      const box = document.querySelector("#drawerBody .so-gc");
      let c; try { c = await Api.rpc("goods_card", { p: { id } }); } catch (e) { box.textContent = t("Не удалось открыть", "Не вдалося відкрити", "Could not open"); return; }
      if (!box.isConnected || !c) return;
      if (askRec) askRec("goods", { name: c.name, no: c.no });
      const VAT = { НДС20: "20 %", НДС7: "7 %", НДС14: "14 %", НДС0: "0 %", БезНДС: t("Без НДС", "Без ПДВ", "No VAT"), НеНДС: t("Не НДС", "Не ПДВ", "Not VAT") };
      const kv = (k, v) => v ? `<span>${k}</span><b>${esc(v)}</b>` : "";
      const flags = [c.weighed ? t("весовой", "ваговий", "weighed") : "", c.service ? t("услуга", "послуга", "service") : "", c.active ? "" : t("помечен на удаление", "позначено на вилучення", "marked for deletion")].filter(Boolean).join(", ");
      const n3 = (v) => v == null ? "" : qtyF(v);
      box.innerHTML = `<h2>${esc(c.name)}</h2>
        <p class="so-meta">${c.from_1c ? t("Из один-эс. Меняется в один-эс, сюда приходит раз в сутки.", "З 1С. Змінюється в 1С, сюди надходить раз на добу.", "From 1C. Edit it in 1C; it syncs daily.") : t("Заведён на сайте", "Створено на сайті", "Created on the site")}</p>
        <div class="so-kv">${kv(t("Код", "Код", "Code"), c.no)}${kv(t("Артикул", "Артикул", "Article"), c.article)}
          ${c.full_name && c.full_name !== c.name ? kv(t("Полное наименование", "Повне найменування", "Full name"), c.full_name) : ""}
          ${kv(t("Группа", "Група", "Group"), c.group)}${kv(t("Вид номенклатуры", "Вид номенклатури", "Item type"), c.kind)}
          ${kv(t("Номенклатурная группа", "Номенклатурна група", "Item group"), c.nom_group)}${kv(t("Категория", "Категорія", "Category"), c.category)}
          ${kv(t("Базовая единица", "Базова одиниця", "Base unit"), c.base_unit)}${kv(t("Ставка НДС", "Ставка ПДВ", "VAT"), c.vat && (VAT[c.vat] || c.vat))}
          ${kv(t("Признаки", "Ознаки", "Flags"), flags)}${kv(t("Комментарий", "Коментар", "Comment"), c.comment)}</div>
        ${c.units.length ? `<h3>${t("Единицы измерения", "Одиниці виміру", "Units")}</h3>
          <table class="so-tbl"><thead><tr><th>${t("Единица", "Одиниця", "Unit")}</th><th>${t("Коэф.", "Коеф.", "Coef.")}</th><th>${t("Вес", "Вага", "Weight")}</th><th>${t("Объём", "Об’єм", "Volume")}</th></tr></thead>
          <tbody>${c.units.map((u) => `<tr><td><b>${esc(u.name)}</b>${u.stock ? ` <small>${t("остатки", "залишки", "stock")}</small>` : ""}${u.report ? ` <small>${t("отчёты", "звіти", "reports")}</small>` : ""}</td><td>${n3(u.coef)}</td><td>${n3(u.weight)}</td><td>${n3(u.volume)}</td></tr>`).join("")}</tbody></table>` : ""}
        <h3>${t("Цены по типам цен", "Ціни за типами цін", "Prices by price type")} · ${c.prices.length}</h3>
        ${c.prices.length ? `<input class="input so-pq" type="search" placeholder="${t("Тип цен: часть названия", "Тип цін: частина назви", "Price type: part of name")}">
          <table class="so-tbl"><tbody class="so-pl"></tbody></table>` : `<p class="so-empty">${t("Цен из один-эс пока нет", "Цін з 1С поки немає", "No prices from 1C yet")}</p>`}
        ${!c.from_1c && manage ? `<button class="btn" data-gedit>${t("Изменить", "Змінити", "Edit")}</button>` : ""}`;
      const pl = box.querySelector(".so-pl"), pq = box.querySelector(".so-pq");
      const drawP = () => { const ws = words(pq.value); pl.innerHTML = c.prices.filter((p) => hit(p.type, ws)).map((p) => `<tr><td>${esc(p.type.trim())}</td><td class="so-amt">${money(p.price)} ₴</td></tr>`).join(""); };
      if (pl) { pq.oninput = drawP; drawP(); }
      const ed = box.querySelector("[data-gedit]"); if (ed) ed.onclick = () => goodsForm(g.find((x) => x.id === id));
    }
    // Новый товар заводится без цены: цены задаются по типам цен (в один-эс — документом «Установка цен»).
    function goodsForm(x) {
      const groups = [...new Map(g.filter((y) => y.gid).map((y) => [y.gid, y.group])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
      openDrawer(`<form class="so-card so-form"><h2>${x ? esc(x.name) : t("Новый товар", "Новий товар", "New item")}</h2>
        <label>${t("Наименование", "Найменування", "Name")}<input class="input" name="name" required maxlength="200" value="${esc(x ? x.name : "")}"></label>
        <label>${t("Группа", "Група", "Group")}<select class="input" name="group"><option value="">—</option>${groups.map(([id, n]) => `<option value="${id}"${x && x.gid === id ? " selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
        <div class="so-two"><label>${t("Артикул", "Артикул", "Article")}<input class="input" name="article" maxlength="60" value="${esc(x && x.article || "")}"></label>
        <label>${t("Базовая единица", "Базова одиниця", "Base unit")}<input class="input" name="unit" maxlength="20" value="${esc(x ? x.unit : "шт")}"></label></div>
        <label class="so-only"><input type="checkbox" name="active" ${!x || x.active ? "checked" : ""}> ${t("Продаётся", "Продається", "On sale")}</label>
        <div role="alert"></div><button class="btn btn-primary" type="submit">${t("Сохранить", "Зберегти", "Save")}</button></form>`);
      const form = document.querySelector("#drawerBody .so-card");
      form.onsubmit = async (e) => { e.preventDefault(); const b = form.querySelector("[type=submit]"); if (b.disabled) return; b.disabled = true; const el = form.elements;
        try { await Api.rpc("sales_setup", { p: { action: "goods", id: x ? x.id : null, name: el.name.value, article: el.article.value, unit: el.unit.value, group_id: el.group.value || null, active: el.active.checked } }); g = await loadCatalog(true); catalog = null; }
        catch (ex) { form.querySelector("[role=alert]").textContent = errText(ex); b.disabled = false; return; }
        closeDrawer(); toast(t("Сохранено", "Збережено", "Saved")); draw(); };
    }
  }

  /* ---------------- обмен с один-эс ---------------- */
  // Один-эс сам отправляет сюда товары, цены и остатки. Пароль задаёт владелец; на сайте хранится только его отпечаток.
  async function exchangeForm() {
    openDrawer(`<div class="so-card">…</div>`);
    const box = document.querySelector("#drawerBody .so-card");
    let x; try { x = await Api.rpc("exchange_1c_status"); } catch (e) { box.textContent = t("Не удалось открыть", "Не вдалося відкрити", "Could not open"); return; }
    if (!box.isConnected || !x) return;
    const URL1C = "https://vfsjrwdxrcvdwgfvktla.supabase.co/functions/v1/exchange-1c";
    const tm = (s) => new Date(s).toLocaleString(lang === "en" ? "en-GB" : "uk-UA", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    box.innerHTML = `<h2>${t("Обмен с один-эс", "Обмін з 1С", "1C exchange")}</h2>
      <p class="so-meta">${t("Из один-эс сюда приходят товары и цены. Остатки и картинки не берём, обратно в один-эс ничего не уходит.", "З 1С сюди надходять товари й ціни. Залишки й картинки не беремо, назад у 1С нічого не йде.", "Items and prices come from 1C. No stock or pictures; nothing goes back.")}</p>
      <div class="so-kv"><span>${t("Адрес сайта", "Адреса сайту", "Site address")}</span><code>${URL1C}</code>
        <span>${t("Пользователь", "Користувач", "User")}</span><code>${esc(x.login)}</code>
        <span>${t("Пароль", "Пароль", "Password")}</span><b>${x.has_password ? t("задан", "задано", "set") : t("не задан", "не задано", "not set")}</b>
        <span>${t("Товаров из один-эс", "Товарів з 1С", "Items from 1C")}</span><b>${x.goods}</b></div>
      ${x.owner ? `<form class="so-form so-pw"><label>${x.has_password ? t("Новый пароль для один-эс", "Новий пароль для 1С", "New password for 1C") : t("Пароль для один-эс", "Пароль для 1С", "Password for 1C")}<span class="pw-wrap"><input class="input" name="pw" type="password" autocomplete="new-password" minlength="10" required placeholder="${t("Буквы и цифры, от 10 символов", "Літери й цифри, від 10 символів", "Letters and digits, 10+")}"><button type="button" class="pw-eye" data-pweye aria-label="${t("Показать пароль", "Показати пароль", "Show password")}"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button></span></label>
        <p class="so-meta">${t("Этот же пароль вы введёте в один-эс. Сайт его не показывает, только проверяет.", "Цей самий пароль ви введете в 1С. Сайт його не показує, лише перевіряє.", "Enter the same password in 1C. The site never shows it.")}</p>
        <div role="alert"></div><button class="btn btn-primary" type="submit">${t("Сохранить пароль", "Зберегти пароль", "Save password")}</button></form>` : ""}
      ${x.price_types.length ? `<label class="so-form">${t("Цена для торговых", "Ціна для торгових", "Price for agents")}<select class="input" name="pt" ${x.owner ? "" : "disabled"}>${x.price_types.map((p) => `<option value="${p.id}"${p.id === x.price_type_id ? " selected" : ""}>${esc(p.name)} · ${p.n}</option>`).join("")}</select></label>` : ""}
      <h3>${t("Последние обмены", "Останні обміни", "Recent exchanges")}</h3>
      <div class="so-list">${x.last.map((l) => `<div class="so-row so-r2 ${l.ok ? "" : "so-bad"}"><span><b>${esc(l.note || l.mode)}</b><small>${tm(l.at)} · ${esc([l.kind, l.mode, l.file].filter(Boolean).join(" · "))}</small></span><span class="so-amt">${l.ok ? "✓" : "✕"}</span></div>`).join("") || `<p class="so-empty">${t("Обменов ещё не было", "Обмінів ще не було", "No exchanges yet")}</p>`}</div>`;
    const pw = box.querySelector(".so-pw");
    // «Глазик» (Оля, 19.12): видно, что набрала, до сохранения. Сохранённый пароль сайт не показывает никогда.
    if (pw) pw.querySelector("[data-pweye]").onclick = () => { const i = pw.elements.pw; i.type = i.type === "password" ? "text" : "password"; i.focus(); };
    if (pw) pw.onsubmit = async (e) => { e.preventDefault(); const b = pw.querySelector("[type=submit]"), v = pw.elements.pw.value, m = pw.querySelector("[role=alert]");
      if (v.length < 10 || !/[A-Za-z]/.test(v) || !/\d/.test(v)) { m.textContent = t("Нужны латинские буквы и цифры, от 10 символов", "Потрібні латинські літери й цифри, від 10 символів", "Use Latin letters and digits, 10+"); return; }
      if (b.disabled) return; b.disabled = true;
      try { await Api.rpc("exchange_1c_set", { p: { password: v } }); } catch (ex) { m.textContent = errText(ex); b.disabled = false; return; }
      toast(t("Пароль для один-эс сохранён", "Пароль для 1С збережено", "Password saved")); exchangeForm(); };
    const pt = box.querySelector("[name=pt]");
    if (pt && x.owner) pt.onchange = async () => { try { await Api.rpc("exchange_1c_set", { p: { price_type_id: pt.value } }); catalog = null; toast(t("Цена для торговых изменена", "Ціну для торгових змінено", "Price changed")); } catch (ex) { toast(errText(ex)); } };
  }

  // общий журнал документов открывает карточку заказа отсюда (assets/docs-journal.js)
  if (view === "hooks") return { open: async (id, done) => { onSaved = done; try { data = (await Api.rpc("sales_orders_list", { p: f })) || data; } catch (_) { /* без прав менеджера карточка откроется для просмотра */ } return orderForm(id); } };
  if (journal) root.querySelector(".so-mode").classList.remove("hidden");
  setMode(mode);
};
