// Расход на ИИ (Оля 02.01.2027: «сколько стоит каждое сообщение», «Пускай видят все, не только я»): цена под каждым ответом Donai и узкая строка в его окне.
// По нажатию — люди, места, дни и обращения. Что показать, решает база (ai_cost): человеку только свои обращения, владельцу все. Текста вопросов здесь нет.
(function () {
  "use strict";
  window.adonaiAiCost = function ({ Api, esc, lang }) {
    const t = (ru, uk, en) => (lang() === "uk" ? uk : lang() === "en" ? en : ru), loc = () => ({ uk: "uk-UA", en: "en-GB" })[lang()] || "ru-RU", dot = (s) => lang() === "en" ? s : s.replace(".", ",");
    let d = null, open = false, seq = 0;
    const usd = (v) => { const n = Number(v) || 0; return n > 0 && n < 0.001 ? dot("<$0.001") : dot("$" + n.toFixed(n && n < 0.1 ? 3 : 2)); };
    const uah = (v) => { const n = Number(v) || 0; if (n > 0 && n < 0.01) return dot("<0.01") + " ₴"; const [a, b] = n.toFixed(2).split("."); return a.replace(/\B(?=(\d{3})+$)/g, " ") + dot("." + b) + " ₴"; };
    const cash = (x) => x.uah === null || x.uah === undefined ? usd(x.usd) : uah(x.uah);   // гривна по курсу НБУ на день вопроса; курса нет — доллары
    const q = (n) => { const a = n % 10, b = n % 100; return n + " " + (lang() === "en" ? (n === 1 ? "request" : "requests") : a === 1 && b !== 11 ? t("обращение", "звернення") : a > 1 && a < 5 && (b < 12 || b > 14) ? t("обращения", "звернення") : t("обращений", "звернень")); };
    const mon = (s) => new Date(s + "T12:00:00Z").toLocaleDateString(loc(), { month: "long", timeZone: "UTC" });
    const dm = (s) => s.slice(8, 10) + "." + s.slice(5, 7);
    const at = (s) => new Date(s).toLocaleString("ru-RU", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "");
    const SRC = () => ({ site: t("Сайт", "Сайт", "Site"), chat: t("Чат", "Чат", "Chat"), tg: "Telegram", photo: t("Фото счёта", "Фото рахунку", "Invoice photo"), fb: t("Замечания", "Зауваження", "Remarks"), fleet: t("Фото автопарка", "Фото автопарку", "Fleet photos") });
    function draw() {
      const el = document.getElementById("aiCost"); if (!el) return;
      el.classList.toggle("hidden", !d); el.classList.toggle("open", !!d && open); if (!d) return;
      const row = (a, n, v) => `<tr><td>${esc(a)}</td><td>${esc(n)}</td><td>${esc(v)}</td></tr>`, s = SRC(), c = d.credit, part = (h, rows) => rows.length ? `<tr><th colspan="3">${esc(h)}</th></tr>${rows.join("")}` : "", of = t(" из ", " з ", " of ");
      const sum = cash, price = (x) => x.usd === null ? "?" : cash(x);
      el.innerHTML = `<button type="button" class="aic-line" data-ai-cost aria-expanded="${open}"><span>${esc(d.all ? t("Расход на ИИ", "Витрати на ШІ", "AI cost") : t("Мои вопросы к ИИ", "Мої запитання до ШІ", "My AI requests"))}</span><b>${esc(t("сегодня", "сьогодні", "today"))} ${esc(sum(d.today))}</b><b>${esc(c ? t("с ", "з ", "since ") + dm(c.from) + " " + usd(c.spent) + of + "$" + Number(c.usd) : mon(d.day) + " " + sum(d.month))}</b><i aria-hidden="true">${open ? "▾" : "▸"}</i></button>` + (!open ? "" : `<div class="aic-more"><table>${
        c ? part(t("Кредит API от подписки", "Кредит API від підписки", "API credit from the plan"), [row(dm(c.from) + "–" + dm(c.next), t("новый ", "новий ", "next ") + dm(c.next), usd(c.spent) + of + "$" + Number(c.usd))]) : ""}${
        part(mon(d.day) + ": " + sum(d.month), (d.who || []).map((x) => row(x.k, q(x.n), sum(x))))}${
        part(d.who ? t("Откуда", "Звідки", "Where from") : mon(d.day) + ": " + sum(d.month), d.src.map((x) => row(s[x.k] || x.k, q(x.n), sum(x))))}${
        part(t("По дням", "За днями", "By day"), d.days.map((x) => row(dm(x.d), q(x.n), sum(x))))}${
        part(t("Прошлые месяцы", "Минулі місяці", "Earlier months"), d.months.map((x) => row(mon(x.m) + " " + x.m.slice(0, 4), q(x.n), sum(x))))}${
        part(t("Обращения", "Звернення", "Requests"), d.last.map((x) => row(at(x.at), (x.who ? x.who + " · " : "") + (s[x.k] || x.k), price(x))))}</table><p>${
        esc(d.since ? t("Считаем с ", "Рахуємо з ", "Counting since ") + dm(d.since) + "." + d.since.slice(0, 4) + ". " : t("Обращений ещё не было. ", "Звернень ще не було. ", "No requests yet. "))}${
        d.month.nop ? esc(t("Без цены: ", "Без ціни: ", "No price: ") + q(d.month.nop) + ". ") : ""}${
        esc(d.all ? t("Это расход сайта по официальным ценам, гривны по курсу НБУ на день вопроса. Точный остаток — в консоли Anthropic.", "Це витрати сайту за офіційними цінами, гривні за курсом НБУ на день запитання. Точний залишок — у консолі Anthropic.", "This is the site's cost at official prices, in hryvnias at the NBU rate of the day. The exact balance is in the Anthropic console.")
          : t("Здесь только ваши обращения, по курсу НБУ на день вопроса. Платит фирма.", "Тут лише ваші звернення, за курсом НБУ на день запитання. Платить фірма.", "Only your own requests, at the NBU rate of the day. The company pays."))}</p></div>`);
    }
    async function load() { const my = ++seq; let r = null; try { r = await Api.rpc("ai_cost", { p: {} }); } catch (_) { return; } if (my !== seq || !r || !r.today) return; d = r; draw(); }   // нет в базе или доступ закрыт: строки просто нет
    const shut = () => { if (open) { open = false; draw(); } };
    return {
      html: `<div class="ai-cost hidden" id="aiCost"></div>`, shut, load: () => { open = false; d = null; draw(); load(); }, after: () => load(),
      price: (m) => m && m.role === "assistant" && typeof m.usd === "number" ? `<small class="ai-usd">${esc(t("Цена", "Ціна", "Price"))}: ${esc(cash(m))}</small>` : "",
      click: (e) => { const x = e.target.closest; if (!x) return false; if (!e.target.closest("[data-ai-cost]")) { if (e.target.closest("[data-ai],[data-dm]")) shut(); return false; } open = !open; draw(); if (open) load(); return true; },
    };
  };
})();
