/* Donai видит, где человек сейчас (DONAI-001, 29.12.2026): раздел, вкладка, открытое окно или документ, период, отборы и кнопки.
   Это короткая подпись к вопросу, а не снимок экрана: таблицы, суммы и строки списков не уходят, имена, счета, телефоны и почта закрываются
   здесь же, до отправки. Прав это не добавляет: данные помощник по-прежнему берёт только входом самого человека. */
"use strict";
window.adonaiDonaiPage = ({ route, name, rec }) => {
  const HID = "•••";   // на месте имени, счёта, телефона
  const cut = (v, n = 60) => String(v == null ? "" : v).replace(/[\u0000-\u001f\[\]<>{}]/g, " ")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, HID).replace(/\bUA[\d\s]{20,}/g, HID).replace(/\+?\d[\d\s()-]{8,}\d/g, (x) => x.replace(/\D/g, "").length > 8 ? HID : x)
    .replace(/(^|[^\p{L}])(ФОП|ТОВ|ТзОВ|ПП|ПрАТ|АТ)\s+[«"“]?\p{L}[^,;:·]*/gu, `$1$2 ${HID}`)
    .replace(/(^|[^\p{L}])\p{Lu}[\p{Ll}'’-]+\s+\p{Lu}\.(\s*\p{Lu}\.)?/gu, `$1${HID}`)
    .replace(/(^|[^\p{L}])\p{Lu}[\p{Ll}'’-]+(\s+\p{Lu}[\p{Ll}'’-]+){1,3}/gu, `$1${HID}`).replace(/(^|[^\p{L}])\p{Lu}{3,}(\s+\p{Lu}{3,}){1,3}/gu, `$1${HID}`)
    .replace(/\s+/g, " ").trim().slice(0, n);
  const seen = (e) => !!(e && (e.offsetParent || e.getClientRects().length) && getComputedStyle(e).visibility !== "hidden");
  const txt = (e) => (e.innerText || e.textContent || "").replace(/^[^\p{L}\p{N}«+№]+/u, "").trim();
  const uniq = (L, n) => [...new Set(L.filter((x) => x && x !== HID))].slice(0, n);
  const own = (e) => !e.closest("#aiBox, .toast, .ad-pop, .combo-list");
  // верхнее открытое окно: диалог, накладка или боковая карточка
  function win() {
    const L = [...document.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"], .qk-ov, .sig-pad, .wd-gate-bg')].filter((e) => own(e) && seen(e));
    const d = document.querySelector("#drawer.show"); return L[L.length - 1] || (d && d.querySelector("#drawerBody")) || null;
  }
  const headOf = (w) => { const h = w.querySelector("h1, h2, h3, .d-title, .sig-t"); return (h && seen(h) ? txt(h) : "") || w.getAttribute("aria-label") || ""; };
  const TAB = '[role="tab"][aria-selected="true"], .seg > .on, .seg > .active, [class*="tabs"] > .on, [class*="tabs"] > .active, .ldtabs .ldon, .dj-kinds .on, .so-mode .on, .cab-tab.active, #rTab .on, #rView .on';
  function tabs(box) {
    const L = [...box.querySelectorAll(TAB)].filter(seen).map(txt), mk = box.querySelector("#mk-tab"); if (mk && mk.selectedOptions && mk.selectedOptions[0]) L.unshift(mk.selectedOptions[0].text);
    return uniq(L.map((x) => cut(x.split("\n")[0].replace(/\s*\d+$/, ""), 40)), 4);
  }
  const labelOf = (e) => { const f = e.closest(".field"), l = (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)) || (f && f.querySelector("label")) || e.closest("label");
    return cut((l && txt(l).split("\n")[0]) || e.getAttribute("aria-label") || e.placeholder || "", 40); };
  const secret = (e) => e.type === "password" || /pass|token|парол|токен|ключ/i.test((e.id || "") + (e.name || "") + (e.placeholder || "") + (e.getAttribute("aria-label") || ""));
  // кнопки и списки действий; строки таблиц и списков не берём: там чужие данные
  // фамилия отдельным словом на кнопке («Радченко») видна только рядом с полным именем на той же странице: такие кнопки не берём
  const FIO = /\p{Lu}[\p{Ll}'’-]+(?:[ \t]+\p{Lu}[\p{Ll}'’-]+){1,3}/gu;
  const people = (box) => new Set([box.innerText || "", ...[...box.querySelectorAll("input:not([type=password]), option")].map((e) => e.value + " \n" + (e.text || ""))].join("\n").match(FIO)?.flatMap((x) => x.split(/\s+/)) || []);
  function acts(box) {
    const names = people(box), one = (x) => { const w = x.replace(/[^\p{L}'’ -]/gu, "").trim(); return !/ /.test(w) && names.has(w); };
    const B = [...box.querySelectorAll("button, a.btn, [role=button]")].filter((e) => own(e) && seen(e) && !e.closest("table, tbody, li, label, .cp-row, [data-cp], [data-line]")).map((e) => txt(e).split("\n")[0]);
    const S = [...box.querySelectorAll("select")].filter((e) => !secret(e) && e.options[0] && !e.options[0].value && /…$/.test(e.options[0].text)).map((e) => e.options[0].text.replace(/^\+\s*/, ""));
    return uniq([...S, ...B].filter((x) => x.length > 2 && x.length <= 48 && !/^(Показать список|Показати список|Show list)$/.test(x) && !one(x)).map((x) => cut(x.replace(/\d[\d\s\u00a0\u202f.,]*(?=\s*(₴|грн))/g, "сумма "), 48)).filter((x) => !x.includes(HID) && !/\d{3}/.test(x)), 18);
  }
  function filters(box) {
    return uniq([...box.querySelectorAll("select")].filter((e) => own(e) && !secret(e) && e.id !== "mk-tab" && e.value && e.selectedIndex > 0 && !e.closest("table")).map((e) => { const l = labelOf(e), v = cut(e.selectedOptions[0].text, 40); return l && v && v !== HID ? l + ": " + v : ""; }), 6);
  }
  const days = (box) => [...box.querySelectorAll('input[type="date"]')].filter((e) => own(e) && !e.closest("table") && /^\d{4}-\d{2}-\d{2}$/.test(e.value)).map((e) => e.value).slice(0, 2);
  // последнее поле, в котором человек был до вопроса
  let last = null;
  document.addEventListener("focusin", (e) => { const f = e.target; if (f && f.matches && f.matches("input, select, textarea") && own(f)) last = f; });
  function look() {
    const main = document.querySelector("#main"), id = String(route() || "").slice(0, 24); if (!main) return null;
    const w = win(), T = tabs(main), D = window.Donai, norm = D ? D.norm : (x) => x;
    const it = D && (D.items.find((x) => x.s === id && x.name && x.name.some((n) => T.some((t) => norm(t) === norm(n)))) || D.find(id) || D.items.find((x) => x.s === id));
    const r = w && rec ? rec() : null, f = last && last.isConnected && seen(last) && !secret(last) ? labelOf(last) : "", d = days(main);
    const o = { id, at: it ? it.id : "", name: cut(name(), 60), tabs: T, days: d, filters: filters(main), acts: acts(w || main), field: f === HID ? "" : f };
    if (w) { o.win = cut(headOf(w), 80); o.wtabs = tabs(w); if (r) o.rec = { kind: String(r.kind).slice(0, 40), name: String(r.name).slice(0, 100), tool: String(r.tool).slice(0, 120) }; }
    return o;
  }
  // есть ли эти слова на кнопках, полях и вкладках открытой страницы
  const has = (words) => { const o = look(), D = window.Donai; if (!o || !D) return false; const s = " " + D.norm([o.win, o.field, ...o.tabs, ...(o.wtabs || []), ...o.acts, ...o.filters].join(" ")); return words.every((w) => s.includes(" " + w.slice(0, Math.max(4, w.length - 2)))); };
  return { look, has };
};
