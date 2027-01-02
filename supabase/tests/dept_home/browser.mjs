// Затраты подразделения на Главной настоящего сайта стенда. Запускает adonai-qa. Люди и данные выдуманы.
import { spawnSync } from "node:child_process"; import { devices } from "/opt/runner/node_modules/playwright/index.mjs"; import { T, OUT, login, hosts, done } from "/qa/tests/lib.mjs"; import { u, seed } from "./data.mjs";
const sql = (q) => { const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", "postgres"], { input: q, encoding: "utf8" }); if (r.status) throw Error(r.stderr); return r.stdout.trim(); };
const [cur, prev] = sql("select to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM') || '|' || to_char((now() at time zone 'Europe/Kyiv') - interval '1 month', 'YYYY-MM')").split("|");
sql(`set session_replication_role = replica; update public.app_users set shift_prompt_exempt = true, lang = 'ru'; update public.app_users set is_director = true where user_id = '${u("c2")}'; delete from public.user_scope where user_id = '${u("c2")}';
 insert into public.user_scope(user_id, kind, ref) values ('${u("c2")}', 'company', '*'), ('${u("c2")}', 'desk', '*'), ('${u("c2")}', 'warehouse', '*');
 insert into public.user_access(user_id, area, can_view, can_edit) values ('${u("c2")}', 'acc.reports', true, false), ('${u("c2")}', 'doc.receipt', true, false), ('${u("c2")}', 'data.free_text', true, false), ('${u("b1")}', 'acc.reports', true, false) on conflict (user_id, area) do update set can_view = true;
 delete from app_private.dept_home;`);
const calls = [], patch = (r, q) => { if (/\/rpc\/dept_costs/.test(q) && r.request().method() === "POST") calls.push(r.request().postData()); return false; }, clean = (s) => String(s).replace(/[\s\u00a0\u202f]+/g, " ").trim();
const PC = { viewport: { width: 1366, height: 900 } }, big = (pg) => pg.locator(".dpt-big").innerText().then(clean);
{ const pg = await login("a1", "#/home", PC, { patch }); await pg.waitForSelector("#hiDepts", { state: "attached" }); await pg.waitForTimeout(3000); T("ничего не выбрано: блока нет", [await pg.locator(".dpt").count(), calls.length], [0, 1]); await pg.context().close(); }
sql(seed({ cur, prev })); calls.length = 0;
{ // директор
  const pg = await login("c2", "#/home", PC, { patch }); await pg.waitForSelector(".dpt-big", { timeout: 20000 });
  T("директор: главная цифра, всего с начала года", [await big(pg), /с начала 2025 года/.test(await pg.locator(".dpt-m").innerText())], ["1 960 ₴", true]);
  T("ниже: этот месяц, прошлый, последний день", (await pg.locator(".dpt-c .num").allInnerTexts()).map(clean), ["180 ₴", "1 780 ₴", "180 ₴"]);
  await pg.locator(".dpt").screenshot({ path: OUT + "/подразделение — компьютер.png" });
  await pg.click("[data-dpt-w]"); T("«Кому» раскрывается, чужая разметка текстом", [(await pg.locator(".dpt-r").allInnerTexts()).map(clean), await pg.locator(".dpt-r b").count()], [["ТОВ Приклад 1 680 ₴", "ФОП Зразок <b> 250 ₴", "Людина Тест 30 ₴"], 0]);
  await pg.locator(".dpt").screenshot({ path: OUT + "/подразделение — кому.png" }); await pg.screenshot({ path: OUT + "/подразделение — главная.png", fullPage: true });
  await pg.click(".dpt-big"); await pg.waitForSelector(".rc-doc"); T("цифра открывает документы, сумма та же", [await pg.locator(".rc-doc").count(), clean(await pg.locator(".rc-dsum b").innerText())], [6, "1 960 ₴"]);
  await pg.screenshot({ path: OUT + "/подразделение — документы.png" }); await pg.locator('.rc-doc:has-text("Т-r1") a').click(); await pg.waitForFunction(() => /Т-r1/.test(document.querySelector("#drawerBody .od-doc")?.textContent || ""), null, { timeout: 15000 }); T("документ открывается", true, true);
  await pg.keyboard.press("Escape"); await pg.keyboard.press("Escape"); await pg.waitForTimeout(500); await pg.click("[data-dpt-q]"); await pg.waitForSelector(".dpt-p"); T("«?» объясняет", /посчитан один раз/.test((await pg.locator(".dpt-p").allInnerTexts()).join(" ")), true);
  T("страница не шире экрана", await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); T("ошибок нет, директор", pg.errs, []); await pg.context().close();
}
for (const w of ["b1", "c1"]) { calls.length = 0; const pg = await login(w, "#/home", PC, { patch }); await pg.waitForSelector("#hiList", { timeout: 20000 }); await pg.waitForTimeout(2000); T(`${w}: блока и запроса нет`, [await pg.locator("#hiDepts, .dpt").count(), calls.length], [0, 0]); await pg.context().close(); }
{ // главная цифра — месяц; телефон; языки
  sql("update app_private.dept_home set main = 'month'"); const pg = await login("a1", "#/home", { ...devices["Pixel 7"] }, { patch }); await pg.waitForSelector(".dpt-big", { timeout: 20000 });
  T("главной можно поставить месяц", [await big(pg), (await pg.locator(".dpt-c .num").allInnerTexts()).map(clean)], ["180 ₴", ["1 960 ₴", "1 780 ₴", "180 ₴"]]);
  T("телефон: вбок не вылезает", await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); await pg.locator(".dpt").screenshot({ path: OUT + "/подразделение — телефон.png" }); T("ошибок нет, телефон", pg.errs, []); await pg.context().close();
}
T("только адреса стенда", [...hosts.keys()].filter((h) => h && !h.startsWith("gateway:")).filter((h) => !/fonts\./.test(h)), []);
await done();
