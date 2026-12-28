/* Помощник для «Итога рабочего дня» (Оля, 28.12.2026: «научи его, чтобы он помогал пользователям… сдавать итоги дня»; «пускай подготовленное вставляет в эти ячейки, но не отправляет. И напишет, что можно использовать этот текст»).
   Кнопка «Помочь написать» зовёт Donai; его текст попадает в поля формы «Мой день». Сдаёт только сам человек кнопкой формы: здесь нет ни одного обращения к базе.
   Правило полей: пустое поле и свой прежний текст Donai меняет сам; написанное человеком не трогает, а кладёт свой вариант под полем с кнопками «Заменить» и «Добавить».
   Несданный текст держится в этой вкладке отдельно по человеку и дню, поэтому не пропадает, когда форма перерисовывается. */
(() => {
  "use strict";
  const KYIV = "Europe/Kyiv", F = ["done", "next", "help"], MAX = { done: 2000, next: 1000, help: 1000 }, mem = new Map();
  let cur = null, wired = null, wantDay = "";
  const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: KYIV }).format(new Date());
  const show = (iso) => String(iso || "").split("-").reverse().join("."), okDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d || "");
  const uid = () => (wired && wired.uid && wired.uid()) || "anon", key = (day) => `adonai.wd.${uid()}.${day}`;
  function read(day) { let d = null; try { d = JSON.parse(sessionStorage.getItem(key(day)) || "null"); } catch (_) { d = mem.get(key(day)); } d = d && typeof d === "object" ? d : {}; return { v: d.v || {}, ai: d.ai || {}, pend: d.pend || {}, offer: d.offer || {}, pendOff: Array.isArray(d.pendOff) ? d.pendOff : null }; }
  function write(day, d) { mem.set(key(day), d); try { sessionStorage.setItem(key(day), JSON.stringify(d)); } catch (_) { /* останется в памяти страницы */ } }
  function clear(day) { mem.delete(key(day)); try { sessionStorage.removeItem(key(day)); } catch (_) { /* нечего убирать */ } }
  const live = () => cur && cur.form.isConnected ? cur : null;
  const tidy = (f, s) => { s = String(s == null ? "" : s).replace(/\r/g, "").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim(); if (f !== "done") s = s.replace(/\s*\n+\s*/g, "; "); return s.slice(0, MAX[f]); };
  const grow = (el) => { if (el.tagName !== "TEXTAREA") return; el.style.height = "auto"; if (el.scrollHeight) el.style.height = Math.min(300, el.scrollHeight + 4) + "px"; };

  // текст Donai -> поля открытой формы; own — написано человеком (или уже сдано) и не совпадает с последним текстом Donai
  const own = (d, f, v) => !!v.trim() && v !== d.ai[f];
  function apply(c) {
    const d = read(c.day);
    for (const f of F) {
      if (!(f in d.pend)) continue; const x = d.pend[f], el = c.form.elements[f], v = el.value;
      if (!own(d, f, v) || v.trim() === x) { el.value = x; d.ai[f] = x; d.v[f] = x; delete d.offer[f]; } else if (x) d.offer[f] = x;
      delete d.pend[f];
    }
    if (d.pendOff && d.pendOff.length && typeof c.setOffsite === "function") {
      c.setOffsite(d.pendOff);
      d.pendOff = null;
    }
    write(c.day, d); draw(c);
  }
  function fill(t) {
    if (!t || !okDay(t.day)) return null; const d = read(t.day);
    for (const f of F) if (typeof t[f] === "string") d.pend[f] = tidy(f, t[f]);
    if (Array.isArray(t.offsite_items) && t.offsite_items.length) d.pendOff = t.offsite_items.slice(0, 10);
    write(t.day, d); const c = live(); if (c && c.day === t.day) apply(c); return { day: t.day };
  }
  function state() {
    const c = live(); if (!c) return null; const d = read(c.day), o = { day: c.day, saved: !!c.report };
    for (const f of F) { const v = c.form.elements[f].value; o[f] = { text: v, own: own(d, f, v) }; } return o;
  }

  function draw(c) {
    const { form, tr, esc } = c, d = read(c.day), vals = F.map((f) => form.elements[f].value), mine = F.some((f, i) => d.ai[f] && vals[i] === d.ai[f]);
    c.note.innerHTML = mine ? `✦ ${esc(tr(`Текст за ${show(c.day)} подготовил Donai, его можно использовать. Проверьте, поправьте и сдайте сами.`, `Текст за ${show(c.day)} підготував Donai, його можна використати. Перевірте, виправте й здайте самі.`, `Donai prepared this text for ${show(c.day)}, you can use it. Check it, edit it and submit it yourself.`))}` : "";
    c.note.hidden = !mine;
    form.querySelectorAll(".wdh-of").forEach((e) => e.remove());
    for (const f of F) {
      const el = form.elements[f]; grow(el); const x = d.offer[f]; if (!x) continue;
      const b = document.createElement("div"); b.className = "wdh-of"; b.dataset.wdhF = f;
      b.innerHTML = `<div><b>${esc(tr("Вариант Donai", "Варіант Donai", "Donai's version"))}:</b> <span></span></div><div class="wdh-acts"><button type="button" class="btn btn-sm" data-wdh="set">${esc(tr("Заменить", "Замінити", "Replace"))}</button><button type="button" class="btn btn-sm" data-wdh="add">${esc(tr("Добавить", "Додати", "Add"))}</button><button type="button" class="btn btn-sm" data-wdh="no">${esc(tr("Не нужно", "Не потрібно", "Dismiss"))}</button></div>`;
      b.querySelector("span").textContent = x; el.closest("label").after(b);
    }
  }
  function pick(c, f, how) {
    const d = read(c.day), el = c.form.elements[f], x = d.offer[f]; if (!x) return;
    if (how !== "no") { const v = el.value.trim(); el.value = tidy(f, how === "add" && v ? v + (f === "done" ? "\n" : "; ") + x : x); d.v[f] = el.value; if (how === "set") d.ai[f] = el.value; }
    delete d.offer[f]; write(c.day, d); draw(c); if (how !== "no") el.focus({ preventScroll: true });
  }

  // o: { box, form, day, report, tr, esc, goDay } — зовёт workday.js каждый раз, когда нарисовал форму
  function mount(o) {
    const { form, day, report, tr, esc } = o, now = today(), other = day !== now; if (!form) return;
    const bar = document.createElement("div"); bar.className = "wdh";
    bar.innerHTML = `${other ? `<div class="wdh-day" role="status"><span>${esc(tr(`Вы пишете за ${show(day)}, а сегодня ${show(now)}.`, `Ви пишете за ${show(day)}, а сьогодні ${show(now)}.`, `You are writing for ${show(day)}, today is ${show(now)}.`))}</span> <button type="button" class="btn btn-sm" data-wdh="today">${esc(tr("Перейти на сегодня", "Перейти на сьогодні", "Go to today"))}</button></div>` : ""}
      <button type="button" class="btn btn-sm wdh-ask" data-wdh="ask">✦ ${esc(tr("Помочь написать", "Допомогти написати", "Help me write"))}</button><div class="wdh-note" role="status" hidden></div>`;
    form.prepend(bar); const c = cur = { ...o, note: bar.querySelector(".wdh-note") };
    const ask = bar.querySelector(".wdh-ask"); ask.hidden = !(wired && wired.ask);
    if (other) { const s = form.querySelector("button[type=submit]"); if (s) s.textContent = report ? tr(`Обновить итог за ${show(day)}`, `Оновити підсумок за ${show(day)}`, `Update wrap-up for ${show(day)}`) : tr(`Сдать итог за ${show(day)}`, `Здати підсумок за ${show(day)}`, `Submit wrap-up for ${show(day)}`); }
    const nx = o.box.querySelector("#wdMyNext"); if (nx) nx.disabled = day >= now;   // за завтра итога не бывает
    const d = read(day); F.forEach((f) => { if (typeof d.v[f] === "string") form.elements[f].value = d.v[f]; });
    form.addEventListener("input", (e) => { const f = e.target.name; if (!F.includes(f)) return; const x = read(day); x.v[f] = e.target.value; write(day, x); grow(e.target); });
    form.addEventListener("click", (e) => {
      const b = e.target.closest("[data-wdh]"); if (!b) return; const a = b.dataset.wdh;
      if (a === "today") return o.goDay(today());
      if (a === "ask") return wired.ask(tr(`Помоги написать итог дня за ${show(day)}`, `Допоможи написати підсумок дня за ${show(day)}`, `Help me write my daily wrap-up for ${show(day)}`));
      const w = b.closest(".wdh-of"); if (w) pick(c, w.dataset.wdhF, a);
    });
    apply(c);
  }

  window.adonaiWorkdayHelp = {
    mount, fill, state, clear,
    // app.js: ask(вопрос) — открыть Donai и спросить; uid() — чей это черновик
    wire(o) { wired = o; },
    isOpen: (day) => { const c = live(); return !!c && c.day === day; },
    // «Открыть «Мой день»»: день для формы, один раз
    go(day) { if (!okDay(day)) return false; const c = live(); if (c) { if (c.day !== day) c.goDay(day); return true; } wantDay = day; return false; },
    takeDay() { const d = wantDay; wantDay = ""; return okDay(d) && d <= today() ? d : ""; }
  };
})();
