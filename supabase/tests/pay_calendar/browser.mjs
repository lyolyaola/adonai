// Календарь на настоящем сайте. Перед ним — run.py на той же базе: он кладёт выдуманные данные.
// QA_API=… QA_SITE=… BR=… [LOCAL=1 DB=…] node browser.mjs <папка для снимков>
import fs from 'node:fs';
const { QA_API: API, QA_SITE: SITE, QA_SERVICE_KEY: SRV = 'srv' } = process.env, OUT = process.argv[2] || '/tmp', { launch, wait } = await import(process.env.BR);
fs.mkdirSync(OUT, { recursive: true });
let bad = 0, n = 0;
const T = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ' | ' + JSON.stringify(got ?? null).slice(0, 700))); };
const id = (u) => '00000000-0000-0000-0000-0000000000' + u, PW = {}, h = { apikey: SRV, authorization: 'Bearer ' + SRV, 'content-type': 'application/json' };
for (const u of ['a1', 'b1', 'b2', 'b3']) {
  PW[u] = 'Qa-' + Math.random().toString(36).slice(2, 12) + '7';
  const b = { id: id(u), email: u + '@test.invalid', password: PW[u], email_confirm: true };
  let r = await fetch(API + '/auth/v1/admin/users', { method: 'POST', headers: h, body: JSON.stringify(b) });
  if (!r.ok) r = await fetch(API + '/auth/v1/admin/users/' + id(u), { method: 'PUT', headers: h, body: JSON.stringify(b) });
  if (!r.ok) { console.log('БЛОКЕР: ' + await r.text()); process.exit(2); }
}
if (process.env.USERS_ONLY) { console.log('люди созданы'); process.exit(0); } // на стенде: сначала вход, потом run.py
const br = await launch(), errs = [];
const page = async (u, w = 1280, hh = 900, mob = false) => {
  const cx = await br.createBrowserContext(), pg = await cx.newPage();
  pg.on('pageerror', (e) => errs.push(String(e)));
  await pg.setViewport({ width: w, height: hh, isMobile: mob, hasTouch: mob, deviceScaleFactor: mob ? 2 : 1 });
  await pg.evaluateOnNewDocument(() => { if (!localStorage.getItem('adonai.lang')) localStorage.setItem('adonai.lang', 'ru'); });
  await pg.goto(SITE + '/index.html');
  await pg.waitForSelector('#email', { timeout: 20000 });
  await pg.type('#email', u + '@test.invalid');
  await pg.type('#password', PW[u]);
  await pg.click('#loginBtn');
  await pg.waitForSelector('#sidebar', { timeout: 20000 });
  await wait(500);
  return pg;
};
const txt = (pg, s) => pg.$eval(s, (e) => e.innerText.replace(/\u00a0|\u202f/g, ' '));
const until = async (f, ms = 10000) => { const t0 = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t0 > ms) return v; await wait(100); } };
const click = (pg, s, t) => pg.evaluate((s, t) => { const e = [...document.querySelectorAll(s)].find((x) => !t || x.innerText.includes(t)); if (!e) throw Error('нет ' + s + ' ' + t); e.click(); }, s, t);

const pg = await page('a1');
await pg.evaluate(() => { location.hash = '#/spend'; });
await until(() => pg.$('#rView'));
T('в «Заявках» есть вкладка «Календарь»', !!(await pg.$('#rView')));
await click(pg, '#rView button', 'Календарь');
await until(async () => /К выплате/.test(await txt(pg, '#pcBody')));
let v = await txt(pg, '#pcBody');
T('первая строка — ближайшая нехватка: где и сколько', /Не хватит \d\d\.\d\d: (ТОВ Друге|Каса 2)/.test(v.split('\n')[0]), v.split('\n')[0]);
T('просроченные и без даты отдельно', /Срок прошёл, оплаты нет: 22 ₴/.test(v) && /без даты: 1/.test(v), v.slice(0, 500));
T('сказано, что приход не считается и чего не хватает', /Приход не считается/.test(v) && /остаток неизвестен: 1/.test(v) && /без суммы: 1/.test(v), v.slice(0, 700));
T('безнал, касса и евро отдельно', /Безнал, ₴/.test(v) && /Касса, ₴/.test(v) && /Безнал, EUR/.test(v), v);
T('нехватка на счёте видна', /на счёте …2222 только 50/.test(v), v);
T('неизвестный остаток не показан нулём', /ФОП Без банку остаток неизвестен\s*— ₴/.test(v.replace(/\n/g, ' ')), v);
T('выплаты без известного остатка названы в дне', /42 \+33 без остатка/.test(v), v);
T('в тексте нет «null», «undefined», «NaN»', !/null|undefined|NaN/.test(v), v);
await pg.screenshot({ path: OUT + '/календарь.png', fullPage: true });
await pg.evaluate(() => document.querySelectorAll('.pc-r[data-d]')[1].click());
await wait(150);
T('день раскрывается до заявок', (await pg.$$('.pc-l .pc-i')).length > 0);
T('мелкие остатки отдельной строкой, не в просроченных', /мелкие остатки: 99,06 ₴/.test(v), v.slice(0, 400)); await click(pg, '[data-s=late]');
await wait(100);
v = await txt(pg, '#pcBody');
T('просроченные раскрываются, странная дата отмечена', /Постачальник/.test(v) && /дата раньше самой заявки/.test(v), v.slice(0, 400));
await pg.screenshot({ path: OUT + '/календарь день раскрыт.png', fullPage: true });
await click(pg, '.pc-i', 'один-эс');
await until(async () => /только просмотр/.test(await txt(pg, '#drawer')));
v = await txt(pg, '#drawer');
T('карточка заявки: осталось, дата, подразделение', /Осталось оплатить/i.test(v) && /Подразделение/i.test(v) && /ГП/.test(v) && !/null|undefined/.test(v), v);
await wait(300);
await pg.screenshot({ path: OUT + '/карточка заявки.png' });
await pg.keyboard.press('Escape');
await wait(300);
const before = await txt(pg, '#pcBody');
await pg.click('#pcOver');
await until(async () => (await txt(pg, '#pcBody')) !== before);
T('просроченные можно посчитать сегодняшними', (await txt(pg, '#pcBody')) !== before);
await click(pg, '[data-g=days] button', '90 дн.');
await until(async () => /за 90 дн/.test(await txt(pg, '#pcBody')));
T('90 дней', /за 90 дн/.test(await txt(pg, '#pcBody')));
await pg.evaluate(() => { const s = document.querySelector('#pcCo'); s.value = [...s.options].find((o) => /Друге/.test(o.text)).value; s.dispatchEvent(new Event('change', { bubbles: true })); });
await until(async () => !/ФОП Перший/.test(await txt(pg, '#pcBody')));
T('отбор по организации', !/ФОП Перший/.test(await txt(pg, '#pcBody')));
await click(pg, '#rView button', 'Заявки');
await until(async () => !(await pg.$('#pcRoot')));
T('назад к списку заявок', !(await pg.$('#pcRoot')));
await pg.goto(SITE + '/index.html#/spend/calendar');
await pg.reload();
await until(async () => /К выплате/.test(await txt(pg, '#pcBody')));
T('прямая ссылка открывает календарь', /К выплате/.test(await txt(pg, '#pcBody')));

const m = await page('b2', 390, 780, true);
await m.evaluate(() => { location.hash = '#/spend/calendar'; });
await wait(1500);
const mv = (await until(() => txt(m, '#pcBody'), 5000)) || await txt(m, '#main');
T('телефон, только просмотр заявок: остатки закрыты или календаря нет', /остаток вам закрыт/.test(mv) || !/Календарь/.test(await txt(m, '#main')), mv);
T('телефон: ничего не вылезает вбок', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
await pg.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await wait(400);
T('телефон владельца: ничего не вылезает вбок', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
await pg.screenshot({ path: OUT + '/телефон.png' });
T('ошибок на страницах нет', !errs.length, errs);
console.log(bad ? `ИТОГ: FAIL ${bad} из ${n}` : `ИТОГ: все ${n} проверок прошли`);
await br.close();
process.exit(bad ? 1 : 0);
