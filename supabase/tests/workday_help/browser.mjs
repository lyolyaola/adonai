// «Помочь написать» у формы «Мой день» на настоящем сайте стенда: вход людей настоящий, база настоящая, вместо модели заглушка (видно, что ушло помощнику).
// Запускает стенд adonai-qa после seed.sql: QA_API, QA_SITE, QA_SERVICE_KEY. Люди и данные выдуманы.
import { spawnSync } from "node:child_process"; import { devices } from "/opt/runner/node_modules/playwright/index.mjs"; import { T, OUT, login, hosts, done } from "/qa/tests/lib.mjs";
const sql = (q) => { const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", "postgres"], { input: q, encoding: "utf8" }); if (r.status) throw Error(r.stderr); return r.stdout.trim(); };
const u = (x) => `00000000-0000-0000-0000-0000000000${x}`, today = sql("select (now() at time zone 'Europe/Kyiv')::date"), yest = sql("select (now() at time zone 'Europe/Kyiv')::date - 1"), ru = (d) => d.split("-").reverse().join(".");
let next = null; const sent = [], saves = [], H = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const patch = (r, q) => { if (/\/rpc\/workday_report_save/.test(q) && r.request().method() === "POST") saves.push(r.request().postDataJSON().p); if (!/\/functions\/v1\/ai(\?|$)/.test(q)) return false;
  if (r.request().method() === "OPTIONS") { r.fulfill({ status: 204, headers: H }); return true; } sent.push(r.request().postDataJSON());
  const ev = [...(next ? [{ t: "status", s: "Собираю дела за день…" }, { t: "workday", fill: next }] : []), { t: "done", text: "Итог готов, текст можно использовать.", ...(next ? { workday: next } : {}) }];
  r.fulfill({ status: 200, contentType: "text/event-stream; charset=utf-8", headers: H, body: ev.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") }); return true; };
const w = (pg, ms = 500) => pg.waitForTimeout(ms), f = (pg, n) => pg.inputValue(`#wdMyForm [name=${n}]`), vals = async (pg) => [await f(pg, "done"), await f(pg, "next"), await f(pg, "help")], vis = (pg, s) => pg.locator(s).first().isVisible(), txt = (pg, s) => pg.locator(s).first().innerText();
const tab = async (pg) => { await pg.click('.cab-tab[data-tab="myday"]'); await pg.waitForSelector("#wdMyForm"); await w(pg, 300); }, ask = async (pg, x) => { next = x; await pg.click('[data-wdh="ask"]'); await w(pg, 700); }, shut = (pg) => pg.click('#aiBox [data-ai="close"]');
const say = async (pg, x, q = "Ещё был звонок") => { next = x; if (!(await pg.locator("#aiBox").count())) { await pg.click("#aiFloat"); await w(pg, 300); } await pg.fill("#aiIn", q); await pg.press("#aiIn", "Enter"); await w(pg, 700); };
const PC = { viewport: { width: 1366, height: 900 } };

{ // сотрудник за компьютером
  const pg = await login("c1", "#/cabinet", PC, { patch }); await pg.waitForSelector(".cab-tabs", { timeout: 20000 }); await tab(pg);
  T("кнопка у формы, предупреждения и текста помощника ещё нет", [await txt(pg, '[data-wdh="ask"]'), await vis(pg, ".wdh-day"), await vis(pg, ".wdh-note")], ["✦ Помочь написать", false, false]); T("за завтра не уйти", await pg.isDisabled("#wdMyNext"), true); await pg.screenshot({ path: OUT + "/итог дня — форма.png" });
  await ask(pg, { day: today, done: "1. Внесено 62 ордера\n2. Сверена касса", next: "Звонок поставщику" });
  T("кнопка сама спросила Donai и назвала дату", [sent.at(-1).messages.at(-1).text, sent.at(-1).workday], [`Помоги написать итог дня за ${ru(today)}`, { day: today, saved: false, done: { text: "", own: false }, next: { text: "", own: false }, help: { text: "", own: false } }]);
  T("текст в ячейках", await vals(pg), ["1. Внесено 62 ордера\n2. Сверена касса", "Звонок поставщику", ""]); T("сказано, что текст можно использовать, и за какой день", new RegExp(`Текст за ${ru(today).replaceAll(".", "\\.")} подготовил Donai, его можно использовать`).test(await txt(pg, ".wdh-note")), true);
  T("ничего не отправлено", [saves.length, sql(`select count(*) from public.workday_reports where user_id = '${u("c1")}'`)], [0, "0"]); T("форма видна: лишней кнопки в ответе нет", await pg.locator("[data-wdh-go]").count(), 0); await pg.screenshot({ path: OUT + "/итог дня — текст вставлен.png" });
  await pg.fill("#wdMyForm [name=help]", "Моя просьба"); await say(pg, { day: today, done: "1. Внесено 62 ордера\n2. Сверена касса\n3. Звонок в банк", help: "Нужен чек" });
  T("помощник знает, что написал сам человек", [sent.at(-1).workday.done.own, sent.at(-1).workday.help], [false, { text: "Моя просьба", own: true }]);
  T("свой прежний текст заменён, написанное человеком цело", await vals(pg), ["1. Внесено 62 ордера\n2. Сверена касса\n3. Звонок в банк", "Звонок поставщику", "Моя просьба"]); T("вариант рядом с кнопками", (await txt(pg, ".wdh-of")).replace(/\s+/g, " "), "Вариант Donai: Нужен чек Заменить Добавить Не нужно"); await pg.screenshot({ path: OUT + "/итог дня — вариант рядом.png" });
  await pg.click('.wdh-of [data-wdh="add"]'); T("«Добавить» дописывает", [await f(pg, "help"), await pg.locator(".wdh-of").count()], ["Моя просьба; Нужен чек", 0]);
  await pg.fill("#wdMyForm [name=done]", "Написано руками"); await say(pg, { day: today, done: "Другой текст" }); T("правка человека цела", await f(pg, "done"), "Написано руками"); await pg.click('.wdh-of [data-wdh="no"]'); T("«Не нужно» убирает вариант", [await f(pg, "done"), await pg.locator(".wdh-of").count()], ["Написано руками", 0]);
  await say(pg, { day: today, done: "Другой текст" }); await pg.click('.wdh-of [data-wdh="set"]'); T("«Заменить» — только по нажатию человека", await f(pg, "done"), "Другой текст");
  await pg.click('.cab-tab[data-tab="salary"]'); await w(pg, 900); await tab(pg); T("ушли на другую вкладку и вернулись: несданное на месте", await vals(pg), ["Другой текст", "Звонок поставщику", "Моя просьба; Нужен чек"]);
  await pg.click("#wdMyPrev"); await pg.waitForFunction((d) => document.querySelector("#wdMyDate")?.value === d, yest); await w(pg);
  T("вчерашний день: видно, за какой день пишут", [(await txt(pg, ".wdh-day span")), await txt(pg, "#wdMyForm button[type=submit]"), await pg.isDisabled("#wdMyNext")], [`Вы пишете за ${ru(yest)}, а сегодня ${ru(today)}.`, `Сдать итог за ${ru(yest)}`, false]); T("тексты дней не смешиваются", await vals(pg), ["", "", ""]); await pg.screenshot({ path: OUT + "/итог дня — не сегодня.png" });
  await say(pg, { day: today, done: "Сегодняшнее" }); T("открыт вчерашний день, а текст за сегодня: в чужой день не попал, есть кнопка", [await vals(pg), await pg.locator("[data-wdh-go]").count()], [["", "", ""], 1]);
  await pg.locator("[data-wdh-go]").last().click(); await pg.waitForFunction((d) => document.querySelector("#wdMyDate")?.value === d, today); await w(pg); T("кнопка ведёт на нужный день", await f(pg, "done"), "Сегодняшнее"); await shut(pg);
  await pg.click("#wdMyPrev"); await pg.waitForSelector(".wdh-day"); await pg.click('[data-wdh="today"]'); await pg.waitForSelector(".wdh-day", { state: "detached" }); await w(pg); T("«Перейти на сегодня»", [await pg.inputValue("#wdMyDate"), await f(pg, "done")], [today, "Сегодняшнее"]);
  T("до нажатия человека запросов на сдачу не было", saves.length, 0); await pg.click("#wdMyForm button[type=submit]"); await w(pg, 1200);
  T("сдал сам человек, за сегодня", [saves.length, saves[0]?.day, sql(`select day || '|' || done_text || '|' || next_text from public.workday_reports where user_id = '${u("c1")}'`)], [1, today, `${today}|Сегодняшнее|Звонок поставщику`]); T("сданное — уже не черновик", [await vis(pg, ".wdh-note"), await f(pg, "done")], [false, "Сегодняшнее"]);
  await say(pg, { day: today, done: "После сдачи" }); T("сданный текст помощник сам не меняет", [await f(pg, "done"), await pg.locator(".wdh-of").count(), sent.at(-1).workday.saved, sent.at(-1).workday.done.own], ["Сегодняшнее", 1, true, true]);
  T("черновик записан на этого человека", await pg.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("adonai.wd.")).every((k) => k.includes("0000000000c1"))), true); T("ошибок страницы нет", pg.errs, []); await pg.context().close();
}
{ // спросили с другой страницы
  const pg = await login("c1", "#/home", PC, { patch }); await pg.waitForSelector("#aiFloat"); await w(pg, 900); await say(pg, { day: today, next: "План на завтра" }, "Помоги сдать итог дня"); T("слова «сдать итог дня» уходят помощнику, а не справочнику", sent.at(-1).messages.at(-1).text, "Помоги сдать итог дня"); T("формы нет — помощник это видит", "workday" in sent.at(-1), false);
  await pg.locator("[data-wdh-go]").click(); await pg.waitForSelector("#wdMyForm"); await w(pg, 600); T("кнопка открывает «Мой день», вариант рядом со сданным", [await pg.locator(".cab-tab.active").innerText(), await f(pg, "next"), await pg.locator('.wdh-of[data-wdh-f="next"]').count()], ["Мой день", "Звонок поставщику", 1]); T("ошибок страницы нет, другая страница", pg.errs, []); await pg.context().close();
}
{ // директор: только смотрит, но свой итог пишет; чужой кабинет без «Моего дня»
  sql(`set session_replication_role = replica; update public.app_users set is_director = true where user_id = '${u("b1")}'`); const pg = await login("b1", "#/cabinet", PC, { patch }); await pg.waitForSelector(".cab-tabs", { timeout: 20000 }); await tab(pg); T("директору вкладка и кнопка доступны, поля пустые", [await vis(pg, '[data-wdh="ask"]'), await vals(pg)], [true, ["", "", ""]]);
  await ask(pg, { day: today, done: "Просмотр: касса, банк" }); T("директор: текст вставлен, не сдан", [await f(pg, "done"), saves.length], ["Просмотр: касса, банк", 1]); await shut(pg); T("ошибок страницы нет, директор", pg.errs, []); await pg.context().close();
}
{ // владелец смотрит чужой кабинет
  const pg = await login("a1", "#/cabinet/" + sql(`select person_id from public.app_users where user_id = '${u("c1")}'`), PC, { patch }); await pg.waitForSelector(".cab-tabs", { timeout: 20000 }); T("чужой кабинет: «Моего дня» и кнопки нет", [await pg.locator('.cab-tab[data-tab="myday"]').count(), await pg.locator('[data-wdh="ask"]').count()], [0, 0]); await pg.context().close();
}
{ // телефон и языки
  const pg = await login("b2", "#/cabinet", { ...devices["Pixel 7"] }, { patch }); await pg.waitForSelector(".cab-tabs", { timeout: 20000 }); await tab(pg); await ask(pg, { day: today, done: "1. Раз\n2. Два" }); T("телефон: помощник закрывает форму, поэтому есть кнопка к ней", await pg.locator("[data-wdh-go]").count(), 1); await pg.locator("[data-wdh-go]").tap(); await w(pg);
  T("телефон: форма видна, текст в ней, вбок не вылезает", [await pg.locator("#aiBox").count(), await f(pg, "done"), await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth)], [0, "1. Раз\n2. Два", true]); await pg.locator("#wdMyForm").scrollIntoViewIfNeeded(); await pg.screenshot({ path: OUT + "/итог дня — телефон.png" });
  for (const [l, a, b] of [["uk", "✦ Допомогти написати", /підготував Donai, його можна використати/], ["en", "✦ Help me write", /you can use it/]]) { await pg.evaluate((x) => localStorage.setItem("adonai.lang", x), l); await pg.reload(); await pg.waitForSelector(".cab-tabs", { timeout: 20000 }); await tab(pg); T(`язык ${l}`, [await txt(pg, '[data-wdh="ask"]'), b.test(await txt(pg, ".wdh-note"))], [a, true]); }
  T("ошибок страницы нет, телефон", pg.errs, []); await pg.context().close();
}
T("сдано ровно один раз, человеком", saves.length, 1); T("браузер обращался только к стенду", [...hosts.keys()].filter((h) => h && !h.startsWith("gateway:")), []); await done();
