/* Кого привязать (DONAI-001, часть 3): подбор человека для логина один-эс или входа на сайт.
   Список — «Физические лица» из один-эс вместе с карточками сайта (public.staff_link): видно организацию, должность, статус и почему человека нет в списке.
   Связь ставит только человек: сначала просмотр «что изменится», потом кнопка. То же окно открывает Donai. CSP: без inline style и onclick. */
(function () {
  "use strict";
  const WHY = {
    in_list: ["карточка есть", "картка є", "has a card"], card_fired: ["карточка закрыта", "картка закрита", "card closed"], card_hidden: ["карточка другой организации, вам не открыта", "картка іншої організації, вам не відкрита", "card of another company, not open to you"],
    card_not_joined: ["есть похожая карточка", "є схожа картка", "a similar card exists"], no_card: ["нет карточки на сайте", "немає картки на сайті", "no card on the site"],
  };
  const WARN = {
    relink: ["Уже связан с другим человеком: {x}. Связь заменится.", "Уже зв’язаний з іншою людиною: {x}. Зв’язок заміниться.", "Already linked to someone else: {x}. The link will be replaced."],
    same_name: ["Есть однофамилец. Проверьте организацию и должность.", "Є однофамілець. Перевірте організацію й посаду.", "Someone else has the same name. Check the company and the position."],
    by_name: ["Карточка найдена по имени, с 1С она не связана.", "Картку знайдено за іменем, з 1С вона не зв’язана.", "The card was found by name; it isn’t joined to 1C."],
    fired: ["В 1С этот человек уволен.", "В 1С ця людина звільнена.", "This person has left, according to 1C."], no_job: ["В 1С у него нет трудоустройства.", "В 1С немає працевлаштування.", "No employment record in 1C."],
    card_fired: ["Карточка сотрудника закрыта.", "Картка співробітника закрита.", "The employee card is closed."], many_jobs: ["Работает в нескольких местах. Они остаются отдельными.", "Працює в кількох місцях. Вони лишаються окремими.", "Has several jobs. They stay separate."],
    other_user: ["У этого человека уже есть другой вход: {x}.", "У цієї людини вже є інший вхід: {x}.", "This person already has another sign-in: {x}."],
    cabinet: ["Этот вход увидит в «Моём кабинете» зарплату и документы этого человека.", "Цей вхід побачить у «Моєму кабінеті» зарплату й документи цієї людини.", "This sign-in will see this person’s pay and documents in «My cabinet»."],
  };
  const BLOCK = {
    already: ["Уже связан с этим человеком.", "Уже зв’язаний із цією людиною.", "Already linked to this person."], card_hidden: ["Карточка этого человека в организации, которая вам не открыта.", "Картка цієї людини в організації, яка вам не відкрита.", "This card is in a company that isn’t open to you."],
    no_card: ["На сайте у него нет карточки сотрудника, поэтому его и нет в списке. Сначала заведите карточку, потом привяжите.", "На сайті немає його картки співробітника, тому його й немає у списку. Спершу заведіть картку, потім прив’яжіть.", "There is no employee card on the site, so the person isn’t in the list. Add a card first, then link."],
    pick_card: ["Карточка с таким именем есть, но с 1С не связана. Это он? Выберите:", "Картка з таким іменем є, але з 1С не зв’язана. Це він? Виберіть:", "A card with this name exists but isn’t joined to 1C. Is it the same person? Choose:"],
    no_right: ["Вход на сайт связывает тот, кто меняет пользователей.", "Вхід на сайт зв’язує той, хто змінює користувачів.", "Only someone who manages users can link a sign-in."], read_only: ["Вы только смотрите.", "Ви лише переглядаєте.", "You can only view."],
  };
  window.adonaiStaffLink = function (o) {
    const { Api, esc, toast, openDrawer, closeDrawer } = o, li = o.lang === "uk" ? 1 : o.lang === "en" ? 2 : 0, tr = (...a) => a[li], pick = (T, k, x) => ((T[k] || [k, k, k])[li]).replace("{x}", x || "");
    let sub = o.subject || null, q = String(o.q || "").trim(), seq = 0, view = null, last = null, timer = 0;
    const day = (d) => d ? String(d).split("-").reverse().join(".") : "";
    openDrawer(`<h2 class="d-title">${esc(tr("Кого привязать", "Кого прив’язати", "Who to link"))}</h2><div class="sl" id="slBox"></div>`);
    const box = document.getElementById("slBox"), $ = (s) => box.querySelector(s), alive = () => box.isConnected;
    const wait = (el) => { el.innerHTML = `<div class="sk sk-line"></div>`; };
    const fail = (e) => { const m = String((e && e.message) || ""); return /not_allowed/.test(m) ? tr("Нужен доступ «Сотрудники».", "Потрібен доступ «Співробітники».", "You need access to «Employees».") : /changed/.test(m) ? tr("Данные успели измениться. Посмотрите ещё раз.", "Дані встигли змінитися. Перегляньте ще раз.", "The data has changed. Look again.") : tr("Не получилось. Попробуйте ещё раз.", "Не вдалося. Спробуйте ще раз.", "Didn’t work. Try again."); };
    const p4 = () => sub.kind === "user" ? { user: sub.id } : { login: sub.id };
    const who = () => `<div class="sl-sub"><small>${esc(sub.kind === "user" ? tr("Вход на сайт", "Вхід на сайт", "Site sign-in") : tr("Логин 1С", "Логін 1С", "1C login"))}</small><b>${esc(sub.name || "")}</b>${o.subject ? "" : `<button type="button" class="link-btn" data-sl="sub">${esc(tr("другой", "інший", "another"))}</button>`}</div>`;
    const jobs = (r) => (r.jobs || []).length ? r.jobs.map((j) => `<li class="${j.works ? "" : "off"}">${esc([j.org, j.position, j.dept].filter(Boolean).join(" · "))}${j.works ? "" : ` <i>${esc(tr("уволен", "звільнено", "left"))} ${esc(day(j.fired))}</i>`}</li>`).join("") : r.src === "1c" ? `<li class="off">${esc(tr("трудоустройства в 1С нет", "працевлаштування в 1С немає", "no employment in 1C"))}</li>` : `<li>${esc([r.card && r.card.org, r.card && r.card.position].filter(Boolean).join(" · "))} <i>${esc(tr("только на сайте", "лише на сайті", "only on the site"))}</i></li>`;

    async function subjects() {
      box.innerHTML = `<input class="input" id="slQ" placeholder="${esc(tr("Логин 1С или вход на сайт…", "Логін 1С або вхід на сайт…", "1C login or site sign-in…"))}"><div class="sl-list" id="slL"></div>`;
      const go = async () => { const my = ++seq, L = $("#slL"); wait(L); let r; try { r = await Api.rpc("staff_link", { p: { op: "subjects", q: $("#slQ").value } }); } catch (e) { if (my === seq && alive()) L.innerHTML = `<p class="sl-note">${esc(fail(e))}</p>`; return; }
        if (my !== seq || !alive()) return; const row = (k, id, x) => `<button type="button" class="sl-row" data-sl-sub="${esc(k)}" data-id="${esc(id)}" data-name="${esc(x.name)}"><b>${esc(x.name)}</b><small>${esc(k === "user" ? tr("вход на сайт", "вхід на сайт", "sign-in") : tr("логин 1С", "логін 1С", "1C login"))}${x.linked ? " · " + esc(x.linked) : ""}</small></button>`;
        L.innerHTML = r.logins.map((x) => row("login", x.login, x)).concat(r.users.map((x) => row("user", x.user, x))).join("") || `<p class="sl-note">${esc(tr("Никого не нашлось.", "Нікого не знайдено.", "Nobody found."))}</p>`; };
      $("#slQ").oninput = () => { clearTimeout(timer); timer = setTimeout(go, 250); }; go();
    }
    function search(near) {
      box.innerHTML = `${who()}<input class="input" id="slQ" value="${esc(q)}" placeholder="${esc(tr("Фамилия, имя или код 1С…", "Прізвище, ім’я або код 1С…", "Surname, name or 1C code…"))}"><div class="sl-list" id="slL"></div>`;
      const i = $("#slQ"); i.oninput = () => { q = i.value; clearTimeout(timer); timer = setTimeout(() => find(false), 250); };
      if (!(window.matchMedia && matchMedia("(pointer: coarse)").matches)) i.focus();
      find(near);
    }
    async function find(near) {
      const my = ++seq, L = $("#slL"); if (!L) return; const s = q.trim();
      if (s.replace(/\s/g, "").length < 2) { L.innerHTML = `<p class="sl-note">${esc(tr("Начните с фамилии. Ищу по справочнику «Физические лица».", "Почніть із прізвища. Шукаю в довіднику «Фізичні особи».", "Start with the surname. The search covers «Persons» in 1C."))}</p>`; return; }
      wait(L); let r; try { r = await Api.rpc("staff_link", { p: { op: "find", q: s, near: !!near } }); } catch (e) { if (my === seq && alive()) L.innerHTML = `<p class="sl-note">${esc(/short/.test(String(e && e.message)) ? tr("Введите фамилию.", "Введіть прізвище.", "Enter a surname.") : fail(e))}</p>`; return; }
      if (my !== seq || !alive()) return;
      L.innerHTML = r.rows.map((x) => `<button type="button" class="sl-row" data-sl-key="${esc(x.key)}"><b>${esc(x.name)}</b>${x.code ? `<code>${esc(x.code)}</code>` : ""}<span class="sl-tag ${x.why === "in_list" ? "ok" : x.why === "no_card" ? "no" : ""}">${esc(pick(WHY, x.why))}</span>${x.same ? `<span class="sl-tag">${esc(tr("есть однофамилец", "є однофамілець", "same name"))}</span>` : ""}${x.twins && x.twins.length ? `<span class="sl-tag">${esc(tr("ещё запись", "ще запис", "also"))} ${esc(x.twins.join(", "))}</span>` : ""}<ul>${jobs(x)}</ul></button>`).join("")
        + (r.total > r.rows.length ? `<p class="sl-note">${esc(tr("Показаны первые", "Показано перші", "First"))} ${r.rows.length} / ${r.total}</p>` : "") || `<p class="sl-note">${esc(tr("В справочнике 1С и среди карточек сайта такого человека нет.", "У довіднику 1С і серед карток сайту такої людини немає.", "No such person in 1C or among the site’s cards."))}</p>`;
    }
    async function show(key, card) {
      const my = ++seq; view = { key, card }; wait(box); let r;
      try { r = await Api.rpc("staff_link", { p: { op: "preview", ...p4(), to: key, ...(card ? { card } : {}) } }); } catch (e) { if (my === seq && alive()) { box.innerHTML = `${who()}<p class="sl-note">${esc(fail(e))}</p><button type="button" class="btn" data-sl="back">${esc(tr("К списку", "До списку", "Back"))}</button>`; } return; }
      if (my !== seq || !alive()) return; last = r; const now = r.subject.now, re = r.warn.includes("relink"), W = r.warn.map((w) => `<li>${esc(pick(WARN, w, w === "relink" ? now && now.name : r.other_user))}</li>`).join("");
      box.innerHTML = `${who()}<div class="sl-card"><b>${esc(r.name)}</b>${r.code ? `<code>${esc(r.code)}</code>` : ""}<ul>${jobs(r)}</ul>
        ${r.card ? `<p>${esc(tr("Карточка сотрудника", "Картка співробітника", "Employee card"))}: <b>${esc(r.card.name)}</b> <small>${esc([r.card.org, r.card.position].filter(Boolean).join(" · "))}</small></p>` : ""}</div>
        ${r.block ? `<p class="sl-stop">${esc(pick(BLOCK, r.block))}</p>` : ""}
        ${r.block === "pick_card" ? (r.maybe || []).map((m) => `<button type="button" class="sl-row" data-sl-card="${esc(m.id)}"><b>${esc(m.name)}</b><small>${esc([m.org, m.position].filter(Boolean).join(" · "))}</small></button>`).join("") : ""}
        ${W ? `<ul class="sl-warn">${W}</ul>` : ""}
        ${r.can ? `<p class="sl-note">${esc(tr("Зарплата, табель и права не меняются.", "Зарплата, табель і права не змінюються.", "Pay, timesheet and access don’t change."))}</p>` : ""}
        <div class="sl-foot"><button type="button" class="btn" data-sl="back">${esc(tr("К списку", "До списку", "Back"))}</button>${r.block === "no_card" && o.newCard ? `<button type="button" class="btn btn-primary" data-sl="card">${esc(tr("Завести карточку", "Завести картку", "Add a card"))}</button>` : ""}
        ${r.can ? `<button type="button" class="btn btn-primary" data-sl="link">${esc(re ? tr("Заменить связь", "Замінити зв’язок", "Replace the link") : tr("Привязать", "Прив’язати", "Link"))}</button>` : ""}</div>`;
    }
    box.onclick = async (e) => {
      const s = e.target.closest("[data-sl-sub]"); if (s) { sub = { kind: s.dataset.slSub, id: s.dataset.id, name: s.dataset.name }; if (!q) q = sub.name; return o.to ? show(o.to) : search(true); }
      const k = e.target.closest("[data-sl-key]"); if (k) return show(k.dataset.slKey);
      const c = e.target.closest("[data-sl-card]"); if (c) return show(view.key, c.dataset.slCard);
      const b = e.target.closest("[data-sl]"); if (!b) return;
      if (b.dataset.sl === "sub") { o.to = null; return subjects(); }
      if (b.dataset.sl === "back") return search(false);
      if (b.dataset.sl === "card") { const j = (last.jobs || []).find((x) => x.works); return o.newCard({ name: last.name, position: (j && j.position) || "" }); }
      if (b.dataset.sl === "link") {
        b.disabled = true;
        try { const r = await Api.rpc("staff_link", { p: { op: "link", ...p4(), to: view.key, ...(view.card ? { card: view.card } : {}), token: last.token, ...(last.warn.includes("relink") ? { replace: true } : {}) } });
          toast(`${tr("Привязано", "Прив’язано", "Linked")}: ${r.name}`); closeDrawer(); if (o.done) o.done(r); }
        catch (er) { toast(fail(er)); if (alive()) show(view.key, view.card); }
      }
    };
    if (!sub) subjects(); else if (o.to) show(o.to); else { if (!q) q = sub.name || ""; search(true); }
  };
})();
