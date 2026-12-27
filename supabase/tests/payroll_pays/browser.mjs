// Ведомость завода в браузере стенда (выдуманные люди): владелец видит заявку, кассир «выдаёт», строка меняется сама.
import { T, OUT, login, text, done } from '/qa/tests/lib.mjs';
import { execFileSync } from 'node:child_process';
const psql = (...a) => execFileSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres', ...a], { encoding: 'utf8' }).trim();
psql('-f', new URL('./seed.sql', import.meta.url).pathname);
const nov = async (pg) => { await pg.waitForSelector('#prPrev', { timeout: 15000 }); for (let i = 0; i < 24 && !/ноябрь 2026/i.test(await pg.locator('#prMon').innerText()); i++) { await pg.click('#prPrev'); await pg.waitForTimeout(150); } await pg.waitForSelector('.lk-r a', { timeout: 15000 }).catch(() => {}); await pg.waitForTimeout(400); };
const rows = (pg) => pg.$$eval('.lk-r:not(.lk-h)', (l) => l.map((x) => x.innerText.replace(/[\s\u00a0\u202f]+/g, ' ').trim()));
let pg = await login('a1', '#/paysheet', { viewport: { width: 1280, height: 860 } });
await nov(pg); let r = await rows(pg);
T('две строки: аванс и зарплата', r.length, 2);
T('аванс: заявка, ордер, выплачено', /Аванс 300,00 З-АВ .*сошлось 300,00 .*РК-АВ .* 0,00 Выплачено$/.test(r[0]) || r[0], true);
T('зарплата: заявка сошлась, ждёт выплаты, осталось 1 000', /Зарплата 1 000,00 З-11 24\.12 ✓ сошлось 0,00 1 000,00 Ждёт выплаты$/.test(r[1]) || r[1], true);
T('строки узкие, в одну линию', await pg.$$eval('.lk-r:not(.lk-h)', (l) => l.every((x) => x.offsetHeight <= 36)), true);
T('колонки двух строк стоят ровно', await pg.$$eval('.lk-r', (l) => new Set(l.map((x) => [...x.children].map((c) => Math.round(getComputedStyle(x).gridTemplateColumns.split(' ').length)).join())).size === 1 && new Set(l.map((x) => getComputedStyle(x).gridTemplateColumns)).size === 1), true);
await pg.screenshot({ path: `${OUT}/payroll-pays-wait.png` });
await pg.locator('.lk-r a[data-rq="1:0"]').click(); await pg.waitForTimeout(500);
let d = await pg.locator('#drawerBody').innerText();
T('карточка заявки: номер, касса, договор, странная дата отмечена', ['Заявка З-11', 'каса Завод Тест', 'Договір Завод Тест', 'раньше самой заявки', 'Ещё не выдавали'].filter((x) => !d.includes(x)), []);
await pg.screenshot({ path: `${OUT}/payroll-pays-request.png` });
// кассир провёл два ордера по заявке
psql('-c', `select public.zz_rko('k-n1','РК-11','2026-12-25 10:00+02',400,'q-main')`);
await pg.reload(); await nov(pg); r = await rows(pg);
T('выдали 400: частично, осталось 600', /400,00 .*РК-11 .* 600,00 Выплачено частично$/.test(r[1]) || r[1], true);
psql('-c', `select public.zz_rko('k-n2','РК-12','2026-12-26 10:00+02',600,'q-main')`);
await pg.reload(); await nov(pg); r = await rows(pg);
T('выдали всё: два ордера, осталось 0', /1 000,00 ордеров: 2 0,00 Выплачено$/.test(r[1]) || r[1], true);
await pg.screenshot({ path: `${OUT}/payroll-pays-paid.png` });
await pg.locator('.lk-r a[data-all="1"]').click(); await pg.waitForTimeout(400); T('в карточке оба ордера', await pg.locator('#lkOps .rp-doc').count(), 2);
await pg.locator('#lkOps .rp-doc').first().click(); await pg.waitForFunction(() => location.hash === '#/cash' && /РК-11|400,00/.test(document.querySelector('#drawer.show #drawerBody')?.innerText || ''), null, { timeout: 15000 }).catch(() => {});
d = await pg.locator('#drawerBody').innerText().catch(() => '');
T('из карточки открылся сам ордер в кассе', [await pg.evaluate(() => location.hash), /400,00/.test(d)], ['#/cash', true]);
await pg.screenshot({ path: `${OUT}/payroll-pays-order.png` });
// вересень: заявки нет, у ордера совпала только сумма — это не «выплачено»
await pg.goto(pg.url().split('#')[0] + '#/paysheet'); await pg.reload(); await nov(pg); await pg.click('#prPrev'); await pg.waitForTimeout(500); await pg.click('#prPrev');
await pg.waitForFunction(() => /РК-9/.test(document.querySelector('#prPay')?.innerText || ''), null, { timeout: 15000 }).catch(() => {}); r = await rows(pg);
T('совпала только сумма: выдано 0, осталось всё, «Проверьте ордер»', /Зарплата 555,00 нет 0,00 .*РК-9 .* 555,00 Проверьте ордер$/.test(r[0]) || r[0], true);
await pg.screenshot({ path: `${OUT}/payroll-pays-maybe.png` });
T('ошибок страницы нет', pg.errs, []); await pg.context().close();
pg = await login('a1', '#/paysheet', { viewport: { width: 390, height: 800 } }); await nov(pg);
T('телефон: страница не шире экрана', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); T('телефон: шапка таблички спрятана', await pg.locator('.lk-h').isVisible(), false); await pg.screenshot({ path: `${OUT}/payroll-pays-phone.png` });
T('телефон: ошибок нет', pg.errs, []); await pg.context().close();
// видит зарплату всей фирмы, а журнала кассы у него нет
psql('-c', `insert into public.user_access(user_id,area,can_view) values ('00000000-0000-0000-0000-0000000000b1','salary.sheet',true) on conflict do nothing`);
pg = await login('b1', '#/paysheet', { viewport: { width: 1280, height: 860 } }); await nov(pg); r = await rows(pg);
T('без журнала кассы: заявка есть, вместо выдачи «нет доступа к кассе»', /Зарплата 1 000,00 З-11 24\.12 ✓ сошлось нет доступа к кассе — Заявка есть$/.test(r[1]) || r[1], true);
await pg.locator('.lk-r a[data-rq="1:0"]').click(); await pg.waitForTimeout(500); d = await pg.locator('#drawerBody').innerText();
T('без журнала кассы: в карточке заявки ордеров нет', [d.includes('Заявка З-11'), /РК-1/.test(d), d.includes('Ещё не выдавали'), d.includes('доступ к этой кассе')], [true, false, false, true]);
await pg.screenshot({ path: `${OUT}/payroll-pays-closed.png` });
T('без журнала кассы: ошибок нет', pg.errs, []); await done();
