// Проверка кнопки А-Банка в настоящем браузере (Chromium): сайт из ветки, Supabase подменён (сеть перехвачена), в банк ничего не уходит.
// Запуск: npx http-server <корень сайта> -p 8089 &  node 30_ui_test.mjs
import { chromium } from "/opt/node22/lib/node_modules/playwright/index.mjs";
const SITE = "http://127.0.0.1:8089/index.html";
const SB = "https://vfsjrwdxrcvdwgfvktla.supabase.co";
const TOKEN = "tokUI1234567890ABCD";
const fails = []; const check = (c, n) => { if (!c) fails.push(n); console.log((c ? "ok   " : "FAIL ") + n); };

async function run(role, status = { stage: 1, companies: [{ tax_id: "45672673", name: "ТОВ АДОНАЙ 2026", status: "нет токена", enabled: true, accounts: 0, rejects: 0 }] }) {
  const browser = await chromium.launch({ executablePath: "/tmp/chromium", args: ["--no-sandbox", "--disable-gpu", "--single-process", "--no-zygote", "--disable-dev-shm-usage"] });
  const page = await browser.newPage();
  await page.clock.install();
  const fnCalls = [];
  await page.addInitScript(() => localStorage.setItem("adonai.session.v1", JSON.stringify({ access_token: "eyJ.test." + "x".repeat(60), refresh_token: "r", expires_at: 4102444800,
    user: { id: "202798ff-cf9a-4ca4-892a-9980a44dc9dd", email: "owner@test" } })));
  await page.route(SB + "/**", async (route) => {
    const u = new URL(route.request().url()), p = u.pathname;
    const json = (o, s = 200) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(o), headers: { "access-control-allow-origin": "*" } });
    if (p.startsWith("/auth/v1/user")) return json({ id: "202798ff-cf9a-4ca4-892a-9980a44dc9dd", email: "owner@test" });
    if (p === "/rest/v1/rpc/security_device_state") return json({ required: false });
    if (p === "/rest/v1/rpc/app_my_access") return json({ role, sections: ["bank"], admin: false, charts: [] });
    if (p === "/rest/v1/site_companies") return json([{ id: "c1", code: "45672673", name: "ТОВ АДОНАЙ 2026", token_status: "работает", accounts: 3, active: true, kind: "tov" }]);
    if (p === "/rest/v1/rpc/abank_status") return json(status);
    if (p === "/functions/v1/abank") {
      const b = JSON.parse(route.request().postData() || "{}"); fnCalls.push(b);
      if (role !== "owner") return json({ ok: false }, 403);
      if (b.action === "link") return json({ ok: true, company: "ТОВ АДОНАЙ 2026", link: "https://a-business.a-bank.com.ua/x", token: TOKEN, stored: "main" });
      return json({ ok: true, stage: 1, complete: false, companies: [{ state: "token_ok", saved: 0, rejected: 0, errors: [] }] });
    }
    if (p.startsWith("/rest/v1/rpc/")) return json(null);
    if (p.startsWith("/rest/v1/")) return json([]);
    return json({});
  });
  page.on("dialog", (d) => d.accept());
  await page.goto(SITE + "#/companies");
  await page.waitForSelector("[data-co]", { timeout: 15000 });
  await page.click("[data-co]");
  await page.waitForSelector(".co-card", { timeout: 5000 });
  await page.waitForTimeout(300);
  return { browser, page, fnCalls };
}

// владелец
{
  const { browser, page, fnCalls } = await run("owner");
  check(await page.locator("[data-ab-link]").count() === 1, "U1 владелец видит «Получить токен А-Банка»");
  await page.click("[data-ab-link]");
  await page.waitForSelector("[data-ab-tok]");
  const shown = await page.textContent("[data-ab-tok]");
  check(!shown.includes(TOKEN) && shown.endsWith(TOKEN.slice(-4)), "U2 токен замаскирован: " + shown);
  check(fnCalls.length === 1 && fnCalls[0].action === "link" && fnCalls[0].tax_id === "45672673", "U3 после подтверждения один запрос link");
  check(await page.locator("[data-ab-open][href^='https://a-business.a-bank.com.ua/']").count() === 1, "U4 ссылка A-Business");
  await page.click("[data-ab-show]");
  check((await page.textContent("[data-ab-tok]")) === TOKEN, "U5 «Показать» открывает токен");
  await page.clock.fastForward(31000);
  check(!(await page.textContent("[data-ab-tok]")).includes(TOKEN), "U6 через 30 с снова скрыт");
  const stored = await page.evaluate((tok) => JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + document.cookie, TOKEN);
  check(!stored.includes(TOKEN), "U7 токен не сохранён в браузере");
  await page.clock.fastForward(180000);
  const html = await page.content();
  check(!html.includes(TOKEN) && await page.locator("[data-ab-copy-tok]").isDisabled(), "U8 через 3 мин токена нет на странице");
  await browser.close();
}
// обычный пользователь
{
  const { browser, page, fnCalls } = await run("user");
  check(await page.locator(".co-ab").count() === 0 && await page.locator("[data-ab-link]").count() === 0, "U9 обычный пользователь раздела А-Банка не видит");
  // даже если вызвать функцию из консоли — сервер откажет (403), токен не выдаётся
  const r = await page.evaluate(() => Api.fn("abank", { action: "link", tax_id: "45672673" }));
  check(r.ok === false && r.error === "http_403" && fnCalls.length === 1, "U10 вызов в обход кнопки — 403");
  await browser.close();
}
// этап 1, токен есть: «Проверить токен», выписки не загружаются
{
  const { browser, page, fnCalls } = await run("owner", { stage: 1, companies: [{ tax_id: "45672673", name: "ТОВ АДОНАЙ 2026", status: "работает", enabled: true, accounts: 0, rejects: 0 }] });
  check((await page.textContent("[data-ab-sync]")).includes("Проверить токен") && (await page.textContent(".co-ab")).includes("этап 1"), "U11 этап 1: «Проверить токен», выписки не загружаются");
  await page.click("[data-ab-sync]"); await page.waitForTimeout(300);
  check(fnCalls.length === 1 && fnCalls[0].action === "sync" && (await page.content()).includes("Токен работает"), "U12 проверка токена — «Токен работает»");
  await browser.close();
}
// выключено (этап 0 или организация не включена): ни одной кнопки
{
  const { browser, page } = await run("owner", { stage: 0, companies: [{ tax_id: "45672673", name: "ТОВ АДОНАЙ 2026", status: "выключено", enabled: false, accounts: 0, rejects: 0 }] });
  check(await page.locator("[data-ab-link]").count() === 0 && await page.locator("[data-ab-sync]").count() === 0, "U13 выключено — кнопок нет");
  await browser.close();
}
console.log(fails.length ? `ПРОВАЛЕНО: ${fails.length}` : "ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ");
process.exit(fails.length ? 1 : 0);
