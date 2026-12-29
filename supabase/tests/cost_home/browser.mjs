// «Затраты фирмы» на Главной настоящего сайта стенда: вход людей настоящий, база настоящая. Запускает adonai-qa. Люди и данные выдуманы.
import { spawnSync } from "node:child_process"; import { devices } from "/opt/runner/node_modules/playwright/index.mjs"; import { T, OUT, login, hosts, done } from "/qa/tests/lib.mjs"; import { u, seed, seedAcq } from "./data.mjs";
const sql = (q) => { const r = spawnSync("psql", ["-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", "postgres"], { input: q, encoding: "utf8" }); if (r.status) throw Error(r.stderr); return r.stdout.trim(); };
const today = sql("select (now() at time zone 'Europe/Kyiv')::date"), cur = today.slice(0, 7), prev = sql(`select to_char(date '${cur}-01' - 1, 'YYYY-MM')`), prevEnd = sql(`select date '${cur}-01' - 1`);
const whole = sql(`select (date '${today}' = (date_trunc('month', date '${today}') + interval '1 month - 1 day')::date or extract(day from date '${today}') >= extract(day from date '${prevEnd}'))`) === "t";
sql(seed({ cur, prev, late: prevEnd }));
sql(`set session_replication_role = replica; update public.app_users set shift_prompt_exempt = true, lang = 'ru'; update public.app_users set is_director = true where user_id = '${u("c2")}'; delete from public.user_scope where user_id = '${u("c2")}';
 insert into public.user_scope(user_id, kind, ref) values ('${u("c2")}', 'company', '*'), ('${u("c2")}', 'desk', '*');
 insert into public.user_access(user_id, area, can_view, can_edit) values ('${u("c2")}', 'acc.reports', true, false), ('${u("c2")}', 'data.free_text', true, false), ('${u("b1")}', 'acc.reports', true, false) on conflict (user_id, area) do update set can_view = true;`);
const calls = [], patch = (r, q) => { if (/\/rpc\/(report_costs|home_issues)/.test(q) && r.request().method() === "POST") calls.push([q.match(/rpc\/(\w+)/)[1], r.request().postData()]); return false; };
const PC = { viewport: { width: 1366, height: 900 } }, clean = (s) => String(s).replace(/[\s\u00a0\u202f]+/g, " ").trim(), txt = async (pg, s) => clean(await pg.locator(s).first().innerText());
const rows = (pg, i) => pg.locator(".cst-tb").nth(i).locator(".cst-r:not(.cst-h)").evaluateAll((L) => L.map((r) => [...r.children].map((c) => c.textContent.replace(/[\s\u00a0\u202f]+/g, " ").trim().replace(/^[▸▾]\s*/, ""))));
const ready = (pg) => pg.waitForSelector(".cst .cst-r.cst-t", { timeout: 20000 }), late = whole ? 100000 : 0, N = (v) => v.toLocaleString("uk-UA").replace(/[\s\u00a0\u202f]+/g, " "), D = (v) => (v > 0 ? "+" : "−") + N(Math.abs(v));
{ // владелец, компьютер
  const pg = await login("a1", "#/home", PC, { patch }); await ready(pg);
  T("блок грузится после вопросов, два запроса", [calls.map((x) => x[0]).indexOf("report_costs") > calls.map((x) => x[0]).indexOf("home_issues"), calls.filter((x) => x[0] === "report_costs").length], [true, 2]);
  const L = await rows(pg, 0), R = await rows(pg, 1), g = (n) => (L.find((r) => r[0] === n) || []).slice(1);
  const staff = [33700, 57400 + late];
  T("персонал и налоги: месяц, прошлый, разница", g("Персонал и налоги"), [N(staff[0]), N(staff[1]), D(staff[0] - staff[1])]);
  T("без статьи отдельной строкой", g("Без статьи"), ["4 811", "9 622", "−4 811"]);
  const all = [staff[0] + 300 + 227 + 4811, staff[1] + 600 + 454 + 9622];
  T("всего затрат: товары не в сумме", g("Всего затрат"), [N(all[0]), N(all[1]), D(all[0] - all[1])]);
  T("из них ФОП", R, [["Налоги за самих ФОП", "1 000", N(2000 + late), D(-1000 - late)], ["Банк их счетов", "100", "200", "−100"], ["Плата людям из кассы", "13 500", "17 000", "−3 500"], ["Плата через табель 11 чел.", "55 000", "55 000", "—"], ["ФОП, всего", "69 600", N(74200 + late), D(69600 - 74200 - late)]]);
  T("подпись: внутри зарплаты и за какой месяц табель", /^Уже внутри зарплаты\. Табель за этот месяц ещё не прочитан, взят \S+/.test(await pg.locator('.cst-n:has-text("Плата через табель")').getAttribute("title")), true);
  await pg.click('[data-cst-g="Персонал и налоги"]'); T("группа раскрывается в статьи", (await rows(pg, 0)).slice(1, 4).map((r) => r.slice(0, 2)), [["Зарплата", "17 500"], ["Налоги и сборы", "4 200"], ["Плата за ФОП", "12 000"]]);
  await pg.locator(".cst").scrollIntoViewIfNeeded(); await pg.locator(".cst").screenshot({ path: OUT + "/затраты фирмы — компьютер.png" }); await pg.screenshot({ path: OUT + "/затраты фирмы — главная.png", fullPage: true });
  T("страница не шире экрана", await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await pg.click('[data-cst="f:all"][data-s="a"]'); await pg.waitForSelector(".rc-doc"); T("нажал сумму: документы", [await txt(pg, ".d-title"), await pg.locator(".rc-doc").count(), await pg.locator(".rc-dsum").allInnerTexts().then((x) => x.map(clean))], ["Из них ФОП", 6, ["6 документов 14 600,00", "Плата через табель, уже внутри зарплаты: 11 чел. 55 000,00"]]);
  await pg.keyboard.press("Escape"); await pg.click('[data-cst="none"][data-s="a"]'); await pg.waitForSelector('.rc-doc:has-text("Інше списання")'); const c0 = calls.length;
  await pg.uncheck('.rc-doc:has-text("Хліб") [data-rem]'); await pg.selectOption('.rc-doc:has-text("Хліб") [data-as]', "16", { force: true }); await pg.waitForFunction(() => /4.011/.test(document.querySelector(".cst-no")?.textContent || "")); T("поставил статью на Главной: блок пересчитан", [(await rows(pg, 0)).find((r) => r[0] === "Без статьи")[1], (await rows(pg, 0)).at(-1)[1], calls.length - c0], ["4 011", N(all[0]), 2]);
  await pg.keyboard.press("Escape"); await pg.click("[data-cst-q]"); await pg.waitForSelector(".cst-p"); T("«?» объясняет цифры", /второй раз они не прибавляются/.test(await pg.locator(".cst-p").allInnerTexts().then((x) => x.join(" "))), true); await pg.keyboard.press("Escape");
  await pg.click('[data-cst-m="-1"]'); await pg.waitForFunction((x) => document.querySelector(".cst-t .num")?.textContent.replace(/\s/g, "") === x, String(staff[1] - late + 100000 + 600 + 454 + 9622)); T("прошлый месяц целиком, дальше вперёд можно", [await pg.isDisabled('[data-cst-m="1"]'), /, 1–/.test(await txt(pg, ".cst-h"))], [false, false]);
  await pg.click('[data-cst-m="1"]'); await ready(pg); T("вперёд текущего нельзя", await pg.isDisabled('[data-cst-m="1"]'), true);
  await pg.click("[data-cst-rep]"); await pg.waitForSelector(".rc-tot", { timeout: 20000 }); const rep = clean(await pg.locator(`.rc-tot .rc-c[data-m="${cur}"]`).innerText()); T("итог блока равен отчёту «Затраты»", rep, N(all[0]));
  T("в отчёте есть «Из них ФОП»", clean(await pg.locator(`.rc-c[data-k="f:all"][data-m="${cur}"]`).innerText()), "69 600"); await pg.screenshot({ path: OUT + "/затраты — отчёт.png" });
  await pg.locator(`.rc-c[data-k="f:all"][data-m="${cur}"]`).click(); await pg.waitForSelector(".rc-doc"); T("и его документы", await pg.locator(".rc-doc").count(), 6);
  T("ошибок страницы нет, владелец", pg.errs, []); await pg.context().close();
}
{ // директор видит, менять не может сервер
  const pg = await login("c2", "#/home", PC, { patch }); await ready(pg); T("директор видит блок", (await rows(pg, 1)).at(-1).slice(0, 2), ["ФОП, всего", "69 600"]); T("ошибок страницы нет, директор", pg.errs, []); await pg.context().close();
}
for (const w of ["b1", "c1"]) { // с отчётами, но не директор; кассир
  calls.length = 0; const pg = await login(w, "#/home", PC, { patch }); await pg.waitForSelector("#hiList", { timeout: 20000 }); await pg.waitForTimeout(2000); T(`${w}: блока и запроса нет`, [await pg.locator("#hiCosts, .cst").count(), calls.filter((x) => x[0] === "report_costs").length], [0, 0]); await pg.context().close();
}
{ // телефон и языки
  const pg = await login("a1", "#/home", { ...devices["Pixel 7"] }, { patch }); await ready(pg); await pg.locator(".cst").scrollIntoViewIfNeeded(); T("телефон: вбок не вылезает", await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  T("телефон: цифры не наползают", await pg.$$eval(".cst-r > *:not(.cst-n)", (L) => L.filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent)), []); await pg.locator(".cst").screenshot({ path: OUT + "/затраты фирмы — телефон.png" });
  for (const [l, a, b] of [["uk", "Витрати фірми", "ФОП, усього"], ["en", "Company costs", "Total"]]) { sql(`update public.app_users set lang = '${l}' where user_id = '${u("a1")}'`); await pg.addInitScript((x) => localStorage.setItem("adonai.lang", x), l); await pg.reload(); await ready(pg); T(`язык ${l}`, [await txt(pg, ".cst-tt"), (await rows(pg, 1)).at(-1)[0]], [a, b]); }
  sql(`update public.app_users set lang = 'ru' where user_id = '${u("a1")}'`); T("ошибок страницы нет, телефон", pg.errs, []); await pg.context().close();
}
{ // комиссия банка за оплату картой: своя статья, документы по организациям, итог равен отчёту
  sql(seedAcq({ cur, prev })); const pg = await login("a1", "#/home", PC, { patch }); await ready(pg); await pg.click('[data-cst-g="Прочие расходы"]');
  const L = await rows(pg, 0), v = (n) => (L.find((r) => r[0] === n) || [])[1]; T("комиссия отдельной статьёй в «Прочих расходах»", [v("Прочие расходы"), v("Комиссия за оплату картой"), v("Банковские услуги")], ["1 048", "21", "150"]);
  await pg.locator(".cst").scrollIntoViewIfNeeded(); await pg.locator(".cst").screenshot({ path: OUT + "/затраты фирмы — комиссия.png" });
  await pg.locator('.cst-r:has-text("Комиссия за оплату картой") [data-s="a"]').click(); await pg.waitForSelector(".rc-doc"); T("комиссия: строки организаций, статью не меняют", [(await pg.locator(".rc-doc").allInnerTexts()).map((x) => clean(x).replace(/^\S+ \S+ /, "")).sort(), await pg.locator(".rc-doc select, .rc-doc a").count()], [["Банк удержал с оплат картой ТОВ Приклад Зачислений: 1 6,70", "Банк удержал с оплат картой ФОП Зразок Зачислений: 2 14,30"], 0]); await pg.screenshot({ path: OUT + "/затраты — комиссия, строки.png" });
  await pg.keyboard.press("Escape"); await pg.click("[data-cst-q]"); await pg.waitForSelector(".cst-p"); T("«?» объясняет комиссию", /Банк берёт её с каждой оплаты картой/.test((await pg.locator(".cst-p").allInnerTexts()).join(" ")), true); await pg.keyboard.press("Escape");
  const all = L.at(-1)[1]; await pg.click("[data-cst-rep]"); await pg.waitForSelector(".rc-tot", { timeout: 20000 }); T("с комиссией блок равен отчёту", clean(await pg.locator(`.rc-tot .rc-c[data-m="${cur}"]`).innerText()), all); T("ошибок страницы нет, комиссия", pg.errs, []); await pg.context().close();
}
{ // месяц только начался: документов нет, показан прошлый
  sql(`set session_replication_role = replica; delete from public.cash_ops where id < 7100; delete from public.bank_transactions where doc_no < 100 or doc_no > 5000;`); const pg = await login("a1", "#/home", PC, { patch }); await ready(pg);
  T("пустой месяц: показан прошлый целиком", [await pg.isDisabled('[data-cst-m="1"]'), (await rows(pg, 0)).at(-1)[1]], [false, N(57400 + 100000 + 600 + 454 + 9622)]); await pg.context().close();
}
T("браузер обращался только к стенду", [...hosts.keys()].filter((h) => h && !h.startsWith("gateway:")), []); await done();
