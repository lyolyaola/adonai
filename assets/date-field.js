// Поле даты (Оля, 28.12.2026: «нужно именно нажать на маленький календарик, но не вся ячейка реагирует… формат даты неудобный»; порядок: «Да, сначала день»).
// Браузер пишет дату по своему языку, поэтому на странице пишем сами: 28.12.2026, время 17:23. Календарь открывается от нажатия на любое место поля.
// Обычное поле <input type="date"> остаётся внутри и хранит дату: остальной код читает его value и слушает change, как раньше.
// На всём сайте поля меняются сами, как только появились на странице (низ файла; Оля, 28.12.2026: «Поставить»). Касса ставит поле сама, со своими условиями.
// field(e, { max, min, short, empty, hold, bad, box, guard }): short — год двумя цифрами; empty — можно стереть; hold — неверная дата остаётся красной, а не возвращается прежняя; bad — сказать, что дата не подошла; box — вид и ширину держит рамка с классом прежнего поля; guard — нажатие, перед которым набрали неверную дату, не проходит: иначе записалась бы прежняя.
window.adonaiDate = (() => {
  "use strict";
  const ORDER = ["d", "m", "y"];  // порядок частей даты: только здесь
  const T = (ru, uk, en) => ({ uk, en })[document.documentElement.lang] || ru, z2 = (n) => String(n).padStart(2, "0");
  const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());
  const parts = (iso) => ({ y: iso.slice(0, 4), m: iso.slice(5, 7), d: iso.slice(8, 10) }), ok = (iso) => /^\d{4}-\d\d-\d\d$/.test(iso || "");
  const show = (iso, short) => { if (!ok(iso)) return ""; const p = parts(iso); return ORDER.map((k) => (k === "y" && short ? p.y.slice(2) : p[k])).join("."); };
  const dm = (iso) => { const p = parts(iso); return ORDER.filter((k) => k !== "y").map((k) => p[k]).join("."); };
  const mk = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return y >= 1000 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${z2(m)}-${z2(d)}` : ""; };
  // 28.12.2026, 28.12.26, 28/12, 28122026, 281226, 2812. Без года — ближайшая такая дата не позже max. Не дата — пустая строка
  function parse(s, max) {
    s = String(s || "").trim(); if (ok(s)) { const p = parts(s); return mk(+p.y, +p.m, +p.d); } let L = s.split(/[\s.,/\\-]+/).filter(Boolean); if (L.some((x) => !/^\d+$/.test(x))) return "";
    const no = ORDER.filter((k) => k !== "y"), v = {}; let use = ORDER;
    if (L.length === 1) { const x = L[0]; if (![4, 6, 8].includes(x.length)) return ""; let i = 0; use = x.length === 4 ? no : ORDER; L = use.map((k) => { const n = k === "y" ? x.length - 4 : 2; i += n; return x.slice(i - n, i); }); } else if (L.length === 2) use = no; else if (L.length !== 3) return "";
    use.forEach((k, i) => { v[k] = L[i]; }); if (v.d.length > 2 || v.m.length > 2 || (v.y !== undefined && ![2, 4].includes(v.y.length))) return "";
    if (v.y !== undefined) return mk(v.y.length === 2 ? 2000 + +v.y : +v.y, +v.m, +v.d);
    const y = +(max || today()).slice(0, 4); for (let i = 0; i < 5; i++) { const r = mk(y - i, +v.m, +v.d); if (r && (!max || r <= max)) return r; } return "";
  }
  const time = (s) => { const x = /^(\d{1,2})(?:[\s:.,-]?(\d{2}))?$/.exec(String(s || "").trim()); return x && +x[1] < 24 && +(x[2] || 0) < 60 ? z2(+x[1]) + ":" + (x[2] || "00") : ""; };

  /* ---------- календарь ---------- */
  let pop = null, P = null, tip = null;
  const MN = () => T("Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь", "Січень Лютий Березень Квітень Травень Червень Липень Серпень Вересень Жовтень Листопад Грудень", "January February March April May June July August September October November December").split(" ");
  const add = (iso, n) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10), addM = (iso, n) => { const p = parts(iso), t = new Date(Date.UTC(+p.y, +p.m - 1 + n, 1)), last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); return mk(t.getUTCFullYear(), t.getUTCMonth() + 1, Math.min(+p.d, last)); };
  const can = (d) => (!P.max || d <= P.max) && (!P.min || d >= P.min);
  function close() { if (pop) { pop.remove(); pop = null; P = null; } }
  function place(e, a) { const r = a.getBoundingClientRect(), h = e.offsetHeight, up = r.bottom + h + 8 > innerHeight && r.top > h + 8; e.style.left = Math.max(6, Math.min(r.left, innerWidth - e.offsetWidth - 6)) + "px"; e.style.top = Math.max(6, up ? r.top - h - 4 : Math.min(r.bottom + 4, innerHeight - h - 6)) + "px"; }
  function draw() {
    const p = parts(P.cur), first = `${p.y}-${p.m}-01`, from = add(first, -((new Date(first + "T12:00:00Z").getUTCDay() + 6) % 7)), now = today(), b = (n, x, l) => `<button type="button" tabindex="-1" data-m="${n}" aria-label="${l}">${x}</button>`;
    pop.innerHTML = `<div class="ad-h">${b(-12, "«", T("Год назад", "Рік назад", "Previous year"))}${b(-1, "‹", T("Месяц назад", "Місяць назад", "Previous month"))}<b>${MN()[+p.m - 1]} ${p.y}</b>${b(1, "›", T("Месяц вперёд", "Місяць вперед", "Next month"))}${b(12, "»", T("Год вперёд", "Рік вперед", "Next year"))}</div><div class="ad-g">${T("Пн Вт Ср Чт Пт Сб Вс", "Пн Вт Ср Чт Пт Сб Нд", "Mo Tu We Th Fr Sa Su").split(" ").map((x) => `<i>${x}</i>`).join("")}${Array.from({ length: 42 }, (_, i) => add(from, i)).map((d) => `<button type="button" tabindex="-1" data-d="${d}" class="${[d.slice(0, 7) !== P.cur.slice(0, 7) ? "off" : "", d === P.value ? "on" : "", d === now ? "now" : "", d === P.cur && P.moved ? "cur" : ""].filter(Boolean).join(" ")}"${can(d) ? "" : " disabled"}>${+d.slice(8)}</button>`).join("")}</div>${can(now) ? `<button type="button" tabindex="-1" class="ad-now" data-d="${now}">${T("Сегодня", "Сьогодні", "Today")}</button>` : ""}`;
  }
  // a — у чего открыть; pick получает выбранный день
  function open(a, o) {
    if (tip) { tip.remove(); tip = null; } if (pop && P.a === a) return; close(); P = { ...o, a, cur: ok(o.value) ? o.value : o.max && o.max < today() ? o.max : today() };
    pop = document.createElement("div"); pop.className = "ad-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", T("Календарь", "Календар", "Calendar")); draw(); document.body.appendChild(pop); place(pop, a);
    pop.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
    pop.addEventListener("click", (e) => { e.stopPropagation(); const m = e.target.closest("[data-m]"), d = e.target.closest("[data-d]"); if (m) { P.cur = addM(P.cur, +m.dataset.m); P.moved = 0; return draw(); } if (d && !d.disabled) { const f = P.pick; close(); f(d.dataset.d); } });
  }
  const look = (iso) => { if (pop && ok(iso)) { P.value = P.cur = iso; P.moved = 0; draw(); } };
  // стрелки вверх и вниз ходят по дням, PageUp и PageDown — по месяцам; true — нажатие взяли
  function key(e) {
    if (!pop) return false; const n = { ArrowUp: -7, ArrowDown: 7 }[e.key], m = { PageUp: -1, PageDown: 1 }[e.key]; if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return true; }
    if (n || m) { e.preventDefault(); const d = n ? add(P.cur, n) : addM(P.cur, m); if (can(d)) { P.cur = d; P.moved = 1; draw(); } return true; }
    if (e.key === "Enter" && P.moved) { e.preventDefault(); e.stopPropagation(); const f = P.pick, d = P.cur; close(); f(d); return true; } return false;
  }
  document.addEventListener("pointerdown", (e) => { if (pop && !pop.contains(e.target) && !P.a.contains(e.target)) close(); }, true);
  addEventListener("scroll", (e) => { if (pop && !pop.contains(e.target)) { const r = P.a.getBoundingClientRect(); if (!P.a.isConnected || r.bottom < 0 || r.top > innerHeight) close(); else place(pop, P.a); } }, true); addEventListener("resize", close); addEventListener("hashchange", close);
  function say(a, x) { if (tip) tip.remove(); const e = tip = document.createElement("div"); e.className = "ad-tip"; e.setAttribute("role", "alert"); e.textContent = x; document.body.appendChild(e); place(e, a); setTimeout(() => { e.remove(); if (tip === e) tip = null; }, 6000); }
  // почему дата не подошла; пустая строка — подошла
  const why = (s, iso, min, max, see = show, ex) => !iso ? T("Такой даты нет", "Такої дати немає", "No such date") + (s ? ": " + s : "") + ". " + T("Пишите, например, {x}.", "Пишіть, наприклад, {x}.", "Write it like {x}.").replace("{x}", see(ex || today())) : max && iso > max ? T("Дата не может быть позже {x}.", "Дата не може бути пізніше {x}.", "The date cannot be after {x}.").replace("{x}", see(max)) : min && iso < min ? T("Дата не может быть раньше {x}.", "Дата не може бути раніше {x}.", "The date cannot be before {x}.").replace("{x}", see(min)) : "";

  /* ---------- поле ---------- */
  const V = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value"), touch = () => matchMedia("(pointer: coarse)").matches;
  function field(e, o = {}) {
    if (!e || e.adText && (!e.adOff || o.box)) return e; if (e.adOff) e.adOff();  // общее поле уже стоит, а раздел ставит своё
    const tm = e.type === "time", dt = e.type === "datetime-local", range = e.closest(".dr-f"), hand = touch(); if (range && hand) return e;  // «с … по …» на телефоне и так пишет сначала день
    const w = range || document.createElement("span"), x = document.createElement("input"), min = () => o.min || e.min || "", max = () => (typeof o.max === "function" ? o.max() : o.max) || e.max || "", see = (s, sh) => (dt ? (s ? show(s.slice(0, 10)) + " " + s.slice(11, 16) : "") : show(s, sh)), txt = () => (tm ? V.get.call(e) : see(V.get.call(e), o.short));
    x.type = "text"; x.className = (range ? "dr-v" : o.box ? "" : e.className) + " ad-t"; if (o.box && !range) w.className = e.className + " ad-box"; x.size = tm ? 5 : dt ? 16 : o.short ? 8 : 10; x.autocomplete = "off"; x.inputMode = "numeric"; x.maxLength = tm ? 5 : dt ? 16 : 10; x.placeholder = range ? "—" : tm ? "00:00" : T("дд.мм.гггг", "дд.мм.рррр", "dd.mm.yyyy") + (dt ? " 00:00" : ""); if (e.title) x.title = e.title; x.setAttribute("aria-label", e.getAttribute("aria-label") || T("Дата", "Дата", "Date")); w.classList.add("ad-f"); if (hand) { w.classList.add("ad-hand"); x.readOnly = true; x.tabIndex = -1; } if (tm) w.classList.add("ad-time"); if (dt) w.classList.add("ad-dt");
    if (range) { const old = w.querySelector(".dr-v"); if (old) old.replaceWith(x); } else { e.replaceWith(w); w.append(x, e); if (!tm) x.insertAdjacentHTML("afterend", '<svg class="ad-i" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M5 1.5v3M11 1.5v3"/></svg>'); }
    e.classList.add("ad-n"); e.adText = x; e.adBad = false; e.adOff = o.box ? () => { if (!range) w.replaceWith(e); e.classList.remove("ad-n"); delete e.value; delete e.focus; e.adText = e.adOff = null; } : null;
    e.adSync = () => { w.hidden = e.hidden; x.disabled = e.disabled; }; e.adSync();
    const paint = () => { x.value = x.defaultValue = txt(); x.classList.remove("ad-bad"); e.adBad = false; }; Object.defineProperty(e, "value", { configurable: true, get: () => V.get.call(e), set: (v) => { V.set.call(e, v); paint(); } }); paint();
    if (e.form) e.form.addEventListener("reset", () => setTimeout(paint, 0)); e.adPick = false;  // adPick — дату выбрал человек: наше событие браузер своим не считает
    const tell = () => { e.adPick = true; ["input", "change"].forEach((n) => e.dispatchEvent(new Event(n, { bubbles: true }))); };
    if (hand) { e.addEventListener("input", paint); e.addEventListener("change", paint); return e; }
    e.tabIndex = -1; e.setAttribute("aria-hidden", "true"); e.focus = (q) => { x.focus(q); x.select(); }; e.addEventListener("focus", () => e.focus());
    // дата со временем: 28.12 17:23; время не набрали — остаётся прежнее
    const read = (s) => { if (!dt) return parse(s, max()); const q = /^(.*\S)\s+(\d{1,2}[:.]\d{2})$/.exec(s), d = parse(q ? q[1] : s, max().slice(0, 10)), c = q ? time(q[2]) : V.get.call(e).slice(11, 16) || "00:00"; return d && c ? d + "T" + c : ""; };
    // взять набранное; false — не подошло
    const take = () => {
      const s = x.value.trim(); if (!e.adBad && s === txt()) return true; const iso = tm ? time(s) : read(s), bad = !s && o.empty ? "" : tm ? (iso ? "" : T("Такого времени нет. Пишите, например, 17:23.", "Такого часу немає. Пишіть, наприклад, 17:23.", "No such time. Write it like 17:23.")) : why(s, iso, min(), max(), see, dt && today() + "T17:23");
      if (!bad) { const was = V.get.call(e), again = e.adBad; e.value = s ? iso : ""; look(iso.slice(0, 10)); if (was !== e.value || again) tell(); return true; }
      if (o.hold) { V.set.call(e, ""); e.adBad = true; x.classList.add("ad-bad"); say(w, bad); tell(); } else { paint(); say(w, bad + (x.value ? " " + T("Осталась {x}.", "Лишилася {x}.", "Kept {x}.").replace("{x}", x.value) : "")); } if (o.bad) o.bad(bad); if (o.guard && down) stop = w; return false;
    };
    const cal = () => { if (!tm) open(w, { value: V.get.call(e).slice(0, 10), min: min().slice(0, 10), max: max().slice(0, 10), pick: (d) => { if (dt) d += "T" + (V.get.call(e).slice(11, 16) || "00:00"); const same = d === V.get.call(e) && !e.adBad; e.value = d; if (!same) tell(); if (x.isConnected) x.focus({ preventScroll: true }); } }); };
    let came = false; x.addEventListener("focus", () => { came = true; });
    w.addEventListener("click", () => { if (e.matches(":disabled")) return; const first = tm ? came : !(pop && P.a === w); came = false; if (document.activeElement !== x) x.focus({ preventScroll: true }); if (first) setTimeout(() => { if (document.activeElement === x) x.select(); }, 0); cal(); });  // первое нажатие выделяет дату: сразу набирают новую
    x.addEventListener("input", (q) => { q.stopPropagation(); x.classList.remove("ad-bad"); if (!tm) look(read(x.value).slice(0, 10)); }); x.addEventListener("change", (q) => q.stopPropagation()); x.addEventListener("blur", () => { close(); if (x.isConnected) take(); });
    x.addEventListener("keydown", (q) => {
      if (key(q)) return; if (!tm && (q.key === "ArrowDown" || q.key === "ArrowUp")) { q.preventDefault(); return cal(); }
      if (q.key === "Enter") { const new1 = e.adBad || x.value.trim() !== txt(); if (new1 || !x.form) { q.preventDefault(); q.stopPropagation(); } if (!new1 || take()) close(); x.select(); } else if (q.key === "Escape" && x.value !== txt()) { q.preventDefault(); q.stopPropagation(); paint(); x.select(); }
    });
    return e;
  }
  /* ---------- весь сайт ---------- */
  let down = false, stop = null;
  document.addEventListener("pointerdown", () => { down = true; stop = null; }, true); ["pointerup", "pointercancel"].forEach((n) => document.addEventListener(n, () => { down = false; }, true));
  document.addEventListener("click", (e) => { const w = stop; stop = null; if (w && !w.contains(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); } else if (e.target.type === "month" && e.target.showPicker && !e.target.matches(":disabled")) { try { e.target.showPicker(); } catch (_) { /* откроется значком */ } } }, true);
  const SEL = 'input[type="date"], input[type="time"], input[type="datetime-local"]', auto = (e) => { if (!e.adText && e.isConnected) field(e, { box: 1, empty: 1, guard: 1, short: !!e.closest(".dr-f") }); };
  const scan = (n) => { if (n.nodeType !== 1) return; if (n.matches(SEL)) auto(n); else n.querySelectorAll(SEL).forEach(auto); };
  new MutationObserver((L) => { for (const m of L) { if (m.type === "childList") m.addedNodes.forEach(scan); else if (m.target.adSync) m.target.adSync(); } if (pop && !P.a.isConnected) close(); }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "hidden"] });
  return { field, open, close, key, look, parse, why, show, dm };
})();
