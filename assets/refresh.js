/* Кнопка «Обновить» в шапке, одна на все разделы (Оля, 28.12.2026: «мне еще не хватает кнопки «Обновить» на сайте Адонай»).
   Одно нажатие показывает свежие данные открытого раздела на месте: вкладка, отборы и вписанное остаются.
   Раздел, который умеет обновиться сам, сразу при открытии ставит main.adFresh = { run, dirty, safe }:
     run   — перечитать данные; вернул false — раздел открывается заново, как из меню;
     dirty — есть ли вписанное и не записанное (нет dirty — смотрим на поля формы);
     safe  — обновление на месте вписанное не трогает, спрашивать не о чем.
   Без adFresh раздел открывается заново: отборы таких разделов живут в самом разделе и остаются.
   Вышла новая версия сайта или наступил новый день — страница перезагружается целиком, но только если терять нечего. */
window.AdonaiRefresh = (() => {
  "use strict";
  const DAY = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date()), openedOn = DAY(), FLAG = "adonai.refreshed";
  const kept = [], touched = new WeakSet();   // kept — черновики, которые живут в памяти страницы и вне открытого раздела (касса)
  let busy = false;
  const mark = (e) => { if ((e.isTrusted || e.target && e.target.adPick) && e.target && e.target.nodeType === 1) touched.add(e.target); };
  document.addEventListener("input", mark, true); document.addEventListener("change", mark, true);

  // вписано рукой и не записано: поля поиска, дат и отборов не считаются
  function typed(root) {
    return [...root.querySelectorAll("input, textarea")].some((i) => {
      if (/^(search|date|month|hidden|button|submit)$/.test(i.type) || i.closest(".r-flt, .filters, .search")) return false;
      if (i.type === "file") return !!(i.files && i.files.length);
      if (i.type === "checkbox" || i.type === "radio") return i.checked !== i.defaultChecked && (!!i.closest("[data-acc-panel]") || touched.has(i) && !!i.closest("form"));
      return touched.has(i) && i.value !== i.defaultValue;
    });
  }

  // Связь видно по ответу сайта, а не по navigator.onLine: Safari иногда говорит «нет сети», когда она есть.
  // Какие файлы у сайта сейчас и какие открыты. "new" — вышла новая версия, "off" — нет связи, "" — всё то же или ответа не дождались.
  async function version() {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 4000);
    try {
      const r = await fetch("index.html?" + Date.now(), { cache: "no-store", signal: stop.signal }); if (!r.ok) return "";
      const now = new Map([...(await r.text()).matchAll(/(?:src|href)="(assets\/[^"?]+)\?v=(\d+)"/g)].map((m) => [m[1], m[2]])); if (!now.has("assets/app.js")) return "";
      const mine = new Map([...document.querySelectorAll('script[src*="?v="], link[href*="?v="]')].map((x) => (x.getAttribute("src") || x.getAttribute("href")).split("?v=")));
      return [...now].some(([f, v]) => mine.get(f) !== v) ? "new" : "";
    } catch (e) { return e && e.name === "AbortError" && navigator.onLine !== false ? "" : "off"; } finally { clearTimeout(timer); }
  }
  const T = (lang) => (ru, uk, en) => (lang === "uk" ? uk : lang === "en" ? en : ru);
  const later = (ms) => new Promise((r) => setTimeout(r, ms));

  // ctx: main, lang, toast(text, мс), idle(мс) — дождаться начатых запросов, lost() — сколько запросов пропало, counts() — счётчики меню, reopen() — открыть раздел заново
  async function run(btn, ctx) {
    if (busy) return; busy = true; const t = T(ctx.lang), t0 = performance.now(); let leaving = false;
    btn.classList.add("busy"); btn.setAttribute("aria-busy", "true");
    try {
      const a = document.activeElement; if (a && ctx.main.contains(a)) a.blur();   // поле, которое пишется само, записывается сейчас
      const [v] = await Promise.all([version(), ctx.idle(5000)]);
      if (v === "off") { ctx.toast(t("Нет связи. На экране прежние данные.", "Немає зв'язку. На екрані попередні дані.", "No connection. Showing earlier data."), 3500); return; }
      const F = ctx.main.adFresh || {}, lost = F.dirty ? !!F.dirty() : typed(ctx.main), mem = kept.some((f) => f()), old = v === "new" || DAY() !== openedOn;
      if (lost && (!F.safe) && !confirm(t("Вы вписали и ещё не записали. Обновить? Вписанное пропадёт.", "Ви вписали й ще не записали. Оновити? Вписане зникне.", "You have unsaved entries. Refresh and lose them?"))) return;
      if (old && !mem && !(lost && F.safe)) {
        try { sessionStorage.setItem(FLAG, v); } catch (_) { /* без отметки просто не будет сообщения */ }
        leaving = true; location.reload(); return;
      }
      const y = window.scrollY, was = ctx.lost(), side = ctx.counts(); let r = F.run ? F.run() : false; if (r === false) r = ctx.reopen();
      const done = await Promise.race([Promise.allSettled([r, side]), later(20000)]);
      await ctx.idle(8000);
      if (y && !window.scrollY) window.scrollTo(0, y);   // раздел открылся заново — вернуть туда, где человек читал
      await later(Math.max(0, 500 - (performance.now() - t0)));
      if (!done || done[0].status === "rejected" || ctx.lost() > was) ctx.toast(t("Обновить не получилось. Попробуйте ещё раз.", "Оновити не вийшло. Спробуйте ще раз.", "Could not refresh. Please try again."), 3500);
      else if (v === "new") ctx.toast(t("Обновлено. Вышла новая версия сайта: запишите начатое и нажмите ещё раз.", "Оновлено. Вийшла нова версія сайту: запишіть розпочате й натисніть ще раз.", "Refreshed. A new version is out: save your work and press again."), 5000);
      else ctx.toast(t("Обновлено", "Оновлено", "Refreshed"));
    } finally { if (!leaving) { busy = false; btn.classList.remove("busy"); btn.removeAttribute("aria-busy"); } }
  }
  // после полной перезагрузки: сказать, что произошло
  function hello(ctx) {
    let v = null; try { v = sessionStorage.getItem(FLAG); sessionStorage.removeItem(FLAG); } catch (_) { /* нет памяти вкладки */ }
    if (v === null) return; const t = T(ctx.lang);
    ctx.toast(v === "new" ? t("Открыта новая версия сайта", "Відкрито нову версію сайту", "The new version is open") : t("Обновлено", "Оновлено", "Refreshed"), 2500);
  }
  return { run, hello, typed, keep: (f) => kept.push(f) };
})();
