// «Подразделения» в «Кто сколько работает» на настоящем сайте стенда. Запускает adonai-qa. Люди и данные выдуманы.
import { spawnSync } from "node:child_process"; import { devices } from "/opt/runner/node_modules/playwright/index.mjs"; import { T, OUT, login, hosts, done } from "/qa/tests/lib.mjs"; import { u, seed } from "./data.mjs";
const sql = (q) => { const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", "postgres"], { input: q, encoding: "utf8" }); if (r.status) throw Error(r.stderr); return r.stdout.trim(); };
const d = sql("select (now() at time zone 'Europe/Kyiv')::date"), prev = sql(`select date_trunc('month', date '${d}')::date - 3`);
sql(`set session_replication_role = replica; delete from public.timesheet; delete from public.onec_raw where meta in ('Документ.НачислениеЗарплатыВРознице'); delete from public.onec_raw where id in ('wp1','wp2','wg','ws1','ws2'); delete from public.employees where id between 9601 and 9604; update public.app_users set shift_prompt_exempt = true;
 insert into public.user_access(user_id, area, can_view, can_edit) values ('${u("b1")}', 'salary.sheet', true, true) on conflict (user_id, area) do update set can_view = true; delete from public.user_access where user_id = '${u("f1")}' and area = 'salary.sheet';`);
sql(seed({ d, prev }));
sql(`set session_replication_role = replica; ${Array.from({ length: 12 }, (_, i) => `insert into public.onec_raw(meta, id, kind, data, removed, at) values ('Справочник.ФизическиеЛица', 'wq${i}', 'cat', '{"Наименование":"Продавчиня ${i + 1}"}', false, now()) on conflict do nothing; insert into public.onec_raw(meta, id, kind, data, doc_at, removed, at) values ('Документ.НачислениеЗарплатыВРознице', 'wqd${i}', 'doc', '{"Сотрудник":"Справочник.ФизическиеЛица:wq${i}","Склад":"Справочник.Склады:ws1","ДатаНачала":"${d}T00:00:00","ДатаОкончания":"${d}T00:00:00","Проведен":true}', now(), false, now());`).join("\n")}`);
const calls = [], patch = (r, q) => { const m = /\/rpc\/(workday_\w+)/.exec(q); if (m && r.request().method() === "POST") calls.push(m[1]); return false; };
const PC = { viewport: { width: 1366, height: 900 } }, w = (pg, ms = 400) => pg.waitForTimeout(ms), txt = async (pg, s) => (await pg.locator(s).first().innerText()).replace(/[\s\u00a0\u202f]+/g, " ").trim(), wide = (pg) => pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
{
  const pg = await login("a1", "#/home", PC, { patch }); await pg.waitForSelector(".tbf-r", { timeout: 20000 });
  T("первым открыты «Подразделения»", [await txt(pg, "[data-tb-v].on"), await txt(pg, "[data-tb-p].on")], ["Подразделения", "Месяц"]);
  T("сверху больше людей", await txt(pg, ".tbf-r b"), "Магазины, продавцы"); T("магазины: дни на точках", /^\d+ дн\. на точках$/.test(await txt(pg, '[data-tb-d="shops"] .tbf-w b')), true);
  T("розница: люди, часы, чем заняты, где", [await txt(pg, '[data-tb-d="retail"] .tbf-n'), /^\d+ ч$/.test(await txt(pg, '[data-tb-d="retail"] .tbf-w b')), /Экспедитор 3/.test(await txt(pg, '[data-tb-d="retail"]')), /Маршрут А 2/.test(await txt(pg, '[data-tb-d="retail"]'))], ["4 чел.", true, true, true]);
  T("склад в сменах, бухгалтерия без отметок", [await txt(pg, '[data-tb-d="sales"] .tbf-w b'), await txt(pg, '[data-tb-d="accounting"] .tbf-w b')], ["1 смена", "часы не отмечают"]);
  T("пустой завод не ноль, а последний месяц", /Завод .*ещё не заполнено\. Последнее, .*: 2 чел\., 20 ч/.test(await txt(pg, ".tbf-r.off")), true);
  T("всего и без кого", /^Всего: 21 чел\., без: Завод$/.test(await txt(pg, ".tb-as")), true);
  T("источники названы", /завод из Табеля, магазины из начислений в 1С, остальные из таблицы табеля, прочитана/.test(await txt(pg, ".tb-note")), true);
  await pg.click('[data-tb-d="shops"]'); T("раскрывается до людей, десять и «Показать всех»", [await pg.locator(".tbf-p").count(), await txt(pg, "[data-tb-full]")], [10, "Показать всех (14)"]); await pg.click("[data-tb-full]"); T("все люди", await pg.locator(".tbf-p").count(), 14); await pg.click('[data-tb-d="shops"]');
  await pg.click('[data-tb-d="retail"]'); T("внутри: первый тот, кто отработал больше, и его место", [await txt(pg, ".tbf-p b"), /Экспедитор · Маршрут А/.test(await txt(pg, ".tbf-p small")), await pg.locator(".tbf-v.none").count()], ["Водій Тестовий", true, 2].map((x, i) => i === 0 && d.slice(8) === "01" ? x : x));
  await pg.locator(".tb").scrollIntoViewIfNeeded(); await pg.locator(".tb").screenshot({ path: OUT + "/подразделения — компьютер.png" }); T("страница не шире экрана", await wide(pg), true);
  await pg.click('[data-tb-d="admin"]'); await pg.click('[data-tb-e="9604"]'); await pg.waitForSelector("#stForm", { timeout: 20000 }); T("человек с карточкой открывает её", await txt(pg, ".d-title"), "Нова Назва"); await pg.keyboard.press("Escape"); await w(pg);
  await pg.reload(); await pg.waitForSelector(".tbf-r"); await pg.click('[data-tb-go="-1"]'); await pg.waitForSelector('[data-tb-d="plant"]'); T("прошлый месяц: завод с часами", [await txt(pg, '[data-tb-d="plant"] .tbf-w b'), /с месяца:/.test(await txt(pg, ".tb-note"))], ["20 ч", true]);
  await pg.click('[data-tb-v="ppl"]'); await pg.waitForSelector(".tb-h"); await pg.reload(); await pg.waitForSelector(".tb-h", { timeout: 20000 }); T("выбор вида запомнен", await txt(pg, "[data-tb-v].on"), "Люди в программе");
  T("ошибок страницы нет, владелец", pg.errs, []); await pg.context().close();
}
{ calls.length = 0; const pg = await login("b1", "#/home", PC, { patch }); await pg.waitForSelector(".tbf-r", { timeout: 20000 }); T("«Зарплата» видит подразделения", await pg.locator('[data-tb-d="retail"]').count(), 1); T("ошибок страницы нет, зарплата", pg.errs, []); await pg.context().close(); }
{ calls.length = 0; const pg = await login("c1", "#/home", PC, { patch }); await pg.waitForSelector("#hiList", { timeout: 20000 }); await w(pg, 2000); T("кассир: ни блока, ни запроса", [await pg.locator(".tb").count(), calls.includes("workday_firm")], [0, false]); await pg.context().close(); }
{ // отказ сервера: остаётся прежний вид, а не ошибка
  const pg = await login("a1", "#/home", PC, { patch: (r, q) => { if (/\/rpc\/workday_firm/.test(q)) { r.fulfill({ status: 403, contentType: "application/json", body: '{"code":"42501","message":"not_allowed"}' }); return true; } return false; } }).catch(() => null);
  if (pg) { await pg.waitForSelector(".tb-h", { timeout: 20000 }); T("без права на «Зарплату» — прежний вид без кнопки", await pg.locator("[data-tb-v]").count(), 0); await pg.context().close(); }
}
{
  const pg = await login("a1", "#/home", { ...devices["Pixel 7"] }, { patch }); await pg.waitForSelector(".tbf-r", { timeout: 20000 }); await pg.click('[data-tb-d="retail"]'); await pg.locator(".tb").scrollIntoViewIfNeeded(); T("телефон: вбок не вылезает", await wide(pg), true); T("телефон: имена видны целиком", await pg.evaluate(() => [...document.querySelectorAll(".tbf-p > b")].every((b) => b.scrollWidth <= b.clientWidth + 1 && b.clientWidth > 80)), true); await pg.locator(".tb").screenshot({ path: OUT + "/подразделения — телефон.png" });
  for (const [l, a, b] of [["uk", "Підрозділи", "Магазини, продавці"], ["en", "Departments", "Shops, sellers"]]) { sql(`update public.app_users set lang = '${l}' where user_id = '${u("a1")}'`); await pg.addInitScript((x) => localStorage.setItem("adonai.lang", x), l); await pg.reload(); await pg.waitForSelector(".tbf-r", { timeout: 20000 }); T(`язык ${l}`, [await txt(pg, "[data-tb-v].on"), await txt(pg, ".tbf-r b"), await wide(pg)], [a, b, true]); }
  sql(`update public.app_users set lang = 'ru' where user_id = '${u("a1")}'`); T("ошибок страницы нет, телефон", pg.errs, []); await pg.context().close();
}
T("браузер обращался только к стенду", [...hosts.keys()].filter((h) => h && !h.startsWith("gateway:")), []); await done();
