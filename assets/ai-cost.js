// Расход на ИИ (Оля 02.01.2027: «Да, сделай»): узкая строка в окне Donai, по нажатию — место, дни и последние вопросы. Видит только владелец: чужому база откажет.
(function () {
  "use strict";
  window.adonaiAiCost = function ({ Api, esc, lang }) {
    const t = (ru, uk, en) => (lang() === "uk" ? uk : lang() === "en" ? en : ru), loc = () => ({ uk: "uk-UA", en: "en-GB" })[lang()] || "ru-RU";
    let d = null, open = false, seq = 0;
    const usd = (v) => { const n = Number(v) || 0; return n > 0 && n < 0.001 ? "<$0" + (lang() === "en" ? "." : ",") + "001" : "$" + n.toFixed(n && n < 0.1 ? 3 : 2).replace(".", lang() === "en" ? "." : ","); };
    const q = (n) => { const a = n % 10, b = n % 100; return n + " " + (lang() === "en" ? (n === 1 ? "question" : "questions") : a === 1 && b !== 11 ? t("вопрос", "запитання") : a > 1 && a < 5 && (b < 12 || b > 14) ? t("вопроса", "запитання") : t("вопросов", "запитань")); };
    const mon = (s) => new Date(s + "T12:00:00Z").toLocaleDateString(loc(), { month: "long", timeZone: "UTC" });
    const dm = (s) => s.slice(8, 10) + "." + s.slice(5, 7);
    const at = (s) => new Date(s).toLocaleString("ru-RU", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "");
    const SRC = () => ({ site: t("Donai на сайте", "Donai на сайті", "Donai on the site"), chat: t("ИИ в чате", "ШІ в чаті", "AI in chat"), tg: "Telegram", photo: t("Фото счёта", "Фото рахунку", "Invoice photo"), fb: t("Замечания", "Зауваження", "Remarks"), fleet: t("Фото автопарка", "Фото автопарку", "Fleet photos") });
    function draw() {
      const el = document.getElementById("aiCost"); if (!el) return;
      el.classList.toggle("hidden", !d); if (!d) return;
      const row = (a, n, v) => `<tr><td>${esc(a)}</td><td>${esc(n)}</td><td>${esc(v)}</td></tr>`, s = SRC(), c = d.credit, part = (h, rows) => rows.length ? `<tr><th colspan="3">${esc(h)}</th></tr>${rows.join("")}` : "";
      el.innerHTML = `<button type="button" class="aic-line" data-ai-cost aria-expanded="${open}"><span>${esc(t("Расход на ИИ", "Витрати на ШІ", "AI cost"))}</span><b>${esc(t("сегодня", "сьогодні", "today"))} ${esc(usd(d.today.usd))}</b><b>${esc(c ? t("с ", "з ", "since ") + dm(c.from) + " " + usd(c.spent) + t(" из ", " з ", " of ") + "$" + Number(c.usd) : mon(d.day) + " " + usd(d.month.usd))}</b><i aria-hidden="true">${open ? "▾" : "▸"}</i></button>` + (!open ? "" : `<div class="aic-more"><table>${
        c ? part(t("Кредит API от подписки", "Кредит API від підписки", "API credit from the plan"), [row(dm(c.from) + "–" + dm(c.next), t("новый ", "новий ", "next ") + dm(c.next), usd(c.spent) + t(" из ", " з ", " of ") + "$" + Number(c.usd))]) : ""}${
        part(mon(d.day) + ": " + usd(d.month.usd), d.src.map((x) => row(s[x.k] || x.k, q(x.n), usd(x.usd))))}${
        part(t("По дням", "За днями", "By day"), d.days.map((x) => row(dm(x.d), q(x.n), usd(x.usd))))}${
        part(t("Прошлые месяцы", "Минулі місяці", "Earlier months"), d.months.map((x) => row(mon(x.m) + " " + x.m.slice(0, 4), q(x.n), usd(x.usd))))}${
        part(t("Последние вопросы", "Останні запитання", "Latest questions"), d.last.map((x) => row(at(x.at), s[x.k] || x.k, x.usd === null ? "?" : usd(x.usd))))}</table><p>${
        esc(d.since ? t("Считаем с ", "Рахуємо з ", "Counting since ") + dm(d.since) + "." + d.since.slice(0, 4) + ". " : t("Вопросов ещё не было. ", "Запитань ще не було. ", "No questions yet. "))}${
        d.month.nop ? esc(t("Без цены: ", "Без ціни: ", "No price: ") + q(d.month.nop) + ". ") : ""}${
        esc(t("Цены официальные, без налога. Остаток на счёте виден только в консоли Anthropic.", "Ціни офіційні, без податку. Залишок на рахунку видно лише в консолі Anthropic.", "Official prices, before tax. The account balance is only in the Anthropic console."))}</p></div>`);
    }
    async function load() { const my = ++seq; let r = null; try { r = await Api.rpc("ai_cost", { p: {} }); } catch (_) { return; } if (my !== seq || !r || !r.today) return; d = r; draw(); }   // нет в базе или не владелец: строки просто нет
    return {
      html: `<div class="ai-cost hidden" id="aiCost"></div>`, load: () => { open = false; draw(); load(); }, after: () => { setTimeout(load, 1500); },   // запись расхода идёт следом за ответом
      click: (e) => { if (!e.target.closest || !e.target.closest("[data-ai-cost]")) return false; open = !open; draw(); if (open) load(); return true; },
    };
  };
})();
