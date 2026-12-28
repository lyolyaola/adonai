// Касса на главной у директора (Оля, 28.12.2026): «такую форму как у кассира, он так привык видеть, и чтоб он отбирал сам кассу, чтоб это всё было очень компактно и не засорено».
// Только посмотреть: полей для сумм, галочек и «Провести» тут нет. Строки и суммы те же, что в «Черновиках дня» у кассира: их считает cash-grid.js (look).
// Маршрут — одна строка с итогом, нажатие открывает его точки. Невнесённое бледное, серым с «≈» стоит, сколько обычно в этот день.
window.adonaiCashHome = (ctx) => {
  "use strict";
  const { esc, money, isoToday } = ctx, T = (ru, uk, en) => (ctx.lang === "uk" ? uk : ctx.lang === "en" ? en : ru), $ = (s) => document.querySelector(s);
  const get = (k) => { try { return localStorage.getItem(k) || ""; } catch (_) { return ""; } }, put = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* забудет, не страшно */ } };
  const DESK = "adonai.ck.desk", ALL = "adonai.ck.all"; let desk = "", day = isoToday(), V = null, open = new Set(), all = get(ALL) === "1", seq = 0, at = 0;
  const N = (n) => (Number(n) ? esc(money(n)).replace(/([.,]\d\d)$/, "<i>$1</i>") : ""), cells = (x) => `<td class="s">${N(x.i)}</td><td class="s">${N(x.o)}</td><td class="s g">${N(x.g)}</td>`;
  const html = () => `<section class="card cg ck fade-in" id="ckBox"><div class="cg-top"><h2 class="cg-h"><a href="#/cash">${esc(T("Касса", "Каса", "Cash desk"))}</a></h2><select id="ckDesk" data-native aria-label="${esc(T("Касса", "Каса", "Desk"))}"></select><input type="date" id="ckDay" value="${day}" max="${isoToday()}" aria-label="${esc(T("Дата", "Дата", "Date"))}"><div class="c-bal" id="ckBal"></div></div>
    <table class="ck-t"><thead><tr><th class="n"><span>${esc(T("Кто", "Хто", "Who"))}</span><button type="button" class="ck-all" id="ckAll" hidden></button></th><th class="s">${esc(T("Получили", "Отримали", "Received"))}</th><th class="s">${esc(T("Расход", "Видаток", "Out"))}</th><th class="s g">${esc(T("Приход", "Надходження", "In"))}</th><th class="m">${esc(T("Внесено, на что", "Внесено, на що", "Entered, what for"))}</th></tr></thead><tbody id="ckBody"><tr><td class="all"><div class="sk sk-line"></div></td></tr></tbody><tfoot id="ckFoot"></tfoot></table></section>`;
  const shown = (g) => all || open.has(g.name);
  function group(g, i) {
    const on = shown(g), m = g.rows.length, full = g.n > 0 && g.n === m && !g.rest;
    const c = g.rest ? (g.n ? T("внесено {n}", "внесено {n}", "entered {n}") : "") : T("внесено {n} из {m}", "внесено {n} з {m}", "entered {n} of {m}");
    return `<tr class="ck-g${full ? " ck-full" : g.n ? "" : " ck-no"}" data-g="${i}"><td class="n"><button type="button" aria-expanded="${on}">${esc(g.name)}</button></td>${cells(g)}<td class="m">${esc(c.replace("{n}", g.n).replace("{m}", m))}</td></tr>`
      + (on ? g.rows.map((r) => `<tr class="ck-r${r.done ? " ck-done" : " ck-no"}"><td class="n" title="${esc(r.name)}">${esc(r.name)}</td>${!r.hint ? cells(r) : `<td class="s ck-h" title="${esc(T("Обычно в этот день", "Зазвичай цього дня", "Usual for this day"))}">≈ ${N(Math.round(r.hint))}</td><td class="s">${N(r.o)}</td><td class="s g">${N(r.g)}</td>`}<td class="m" title="${esc(r.note)}">${esc(r.note)}</td></tr>`).join("") : "");
  }
  function draw() {
    const b = $("#ckBody"), f = $("#ckFoot"), a = $("#ckAll"); if (!b || !V) return; const G = V.groups, S = (k) => Math.round(G.reduce((s, g) => s + g[k], 0) * 100) / 100, M = V.moves, w = V.left;
    b.innerHTML = G.length ? G.map(group).join("") : `<tr><td class="all">${esc(T("За этот день ничего нет.", "За цей день нічого немає.", "Nothing for this day."))}</td></tr>`;
    f.innerHTML = (M.n ? `<tr class="ck-mv"><td class="n">${esc(T("Перемещения и банк", "Переміщення і банк", "Transfers and bank"))}</td><td class="s"></td><td class="s">${N(M.o)}</td><td class="s g">${N(M.i)}</td><td class="m">${esc(T("не оборот", "не оборот", "not turnover"))}</td></tr>` : "")
      + `<tr class="ck-sum"><td class="n">${esc(T("Итого за день", "Разом за день", "Day total"))}</td><td class="s">${N(S("i")) || 0}</td><td class="s">${N(S("o")) || 0}</td><td class="s g">${N(S("g")) || 0}</td><td class="m">${w && w.n && w.sum > 0 ? esc(T("ждём ещё ≈ {s}", "чекаємо ще ≈ {s}", "≈ {s} still expected").replace("{s}", money(Math.round(w.sum)))) : ""}</td></tr>`;
    a.hidden = !G.length; a.textContent = all ? T("Свернуть", "Згорнути", "Collapse") : T("Все точки", "Усі точки", "All shops"); a.setAttribute("aria-pressed", String(all));
  }
  const fail = (e) => { const b = $("#ckBody"); if (b) { b.innerHTML = `<tr><td class="all">${esc(ctx.errText(e))}</td></tr>`; $("#ckFoot").innerHTML = ""; } };
  // одна касса, один день; пока грузится другая, прежние цифры бледнеют: чужие суммы за новую кассу не принять
  async function show() {
    const my = ++seq, box = $("#ckBox"); if (!box || !desk) return; box.classList.add("ck-busy"); let v = null;
    try { v = await ctx.look(desk, day); } catch (e) { if (my === seq) { V = null; box.classList.remove("ck-busy"); fail(e); } return; }
    if (my !== seq || !v) return; V = v; at = Date.now(); box.classList.remove("ck-busy"); draw();
  }
  const bal = () => { const b = $("#ckBal"); if (b) b.innerHTML = desk ? ctx.bal(desk) : ""; };
  async function load() { if (!$("#ckBox")) return; await Promise.all([ctx.fresh().then(bal, () => {}), show()]); }
  function wire() {
    $("#ckDesk").onchange = (e) => { desk = e.target.value; put(DESK, desk); open = new Set(); bal(); show(); };
    window.adonaiDate.field($("#ckDay"), { min: "2020-01-01" }); $("#ckDay").onchange = (e) => { const d = e.target.value; if (!/^\d{4}-\d\d-\d\d$/.test(d) || d > isoToday()) { e.target.value = day; return; } day = d; show(); };
    $("#ckAll").onclick = () => { all = !all; open = new Set(); put(ALL, all ? "1" : "0"); draw(); };
    $("#ckBody").onclick = (e) => {
      const tr = e.target.closest("tr[data-g]"), g = tr && V && V.groups[Number(tr.dataset.g)]; if (!g) return; const i = tr.dataset.g, key = e.target.tagName === "BUTTON";
      if (all) { all = false; put(ALL, "0"); open = new Set(V.groups.map((x) => x.name)); } if (open.has(g.name)) open.delete(g.name); else open.add(g.name);
      draw(); if (key) { const b = $(`#ckBody tr[data-g="${i}"] button`); if (b) b.focus({ preventScroll: true }); }
    };
  }
  async function mount(pane) {
    if (!pane) return; day = isoToday(); V = null; open = new Set(); pane.innerHTML = html(); wire(); const box = $("#ckBox");
    try { await ctx.fresh(); } catch (e) { return fail(e); } if (!box.isConnected) return;
    const L = ctx.desks().filter((d) => d.active), s = get(DESK); if (!L.length) { box.remove(); return; }
    desk = (L.find((d) => d.id === s) || L.find((d) => d.is_main) || L[0]).id; $("#ckDesk").innerHTML = L.map((d) => `<option value="${esc(d.id)}"${d.id === desk ? " selected" : ""}>${esc(d.name)}</option>`).join("");
    bal(); await show();
  }
  // вернулся на вкладку — цифры свежие сами
  document.addEventListener("visibilitychange", () => { if (!document.hidden && $("#ckBox") && Date.now() - at > 60000) load(); });
  return { mount, load };
};
