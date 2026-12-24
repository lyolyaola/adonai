// Табель по сменам в браузере стенда (выдуманные люди): продавец жмёт кнопки, бухгалтер закрывает забытую смену.
// Запуск только на стенде adonai-qa: node browser.mjs (lib.mjs стенда, база с входом — postgres)
import { T, OUT, login, text, done } from '/qa/tests/lib.mjs';
import { execFileSync } from 'node:child_process';
const sql = (q) => execFileSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres', '-c', q], { encoding: 'utf8' }).trim();
const C3 = '00000000-0000-0000-0000-0000000000c3';
sql(`insert into public.cash_points(id, name, active) values ('00000000-0000-0000-0000-0000000005c1', 'Точка Зміни', true) on conflict do nothing;
     update public.app_users set point_id = '00000000-0000-0000-0000-0000000005c1' where user_id = '${C3}';
     insert into public.user_access(user_id, area, can_view, can_edit) values ('${C3}', 'sales.handover', true, true) on conflict do nothing;`);

// продавец
let pg = await login('c3', '#/handover', { viewport: { width: 390, height: 800 } });
await pg.waitForSelector('#shBtn', { timeout: 15000 }).catch(() => {});
T('продавец: на «Сдаче выручки» есть кнопка «Начать смену» и его точка', [await pg.locator('#shBtn').innerText().catch(() => ''), /Точка Зміни/.test(await text(pg))], ['Начать смену', true]);
await pg.click('#shBtn'); await pg.waitForFunction(() => /Закончить смену/.test(document.querySelector('#shBtn')?.innerText || ''), null, { timeout: 10000 }).catch(() => {});
T('продавец: после нажатия кнопка стала «Закончить смену»', await pg.locator('#shBtn').innerText().catch(() => ''), 'Закончить смену');
await pg.screenshot({ path: `${OUT}/shift-seller-on.png` });
T('в базе одна открытая смена продавца', sql(`select count(*) from public.shop_shifts where user_id = '${C3}' and ended_at is null`), '1');
const emp = sql(`select employee_id from public.shop_shifts where user_id = '${C3}' limit 1`);
T('карточка сотрудника продавца создалась сама', sql(`select position || '|' || dept from public.employees where id = ${emp}`), 'Продавець|Магазины');
// смена шла 9 часов: переносим начало назад и закрываем кнопкой
sql(`update public.shop_shifts set started_at = now() - interval '9 hours' where user_id = '${C3}' and ended_at is null`);
await pg.reload(); await pg.waitForSelector('#shBtn', { timeout: 15000 }).catch(() => {});
await pg.click('#shBtn'); await pg.waitForFunction(() => /Начать смену/.test(document.querySelector('#shBtn')?.innerText || ''), null, { timeout: 10000 }).catch(() => {});
T('продавец: смена закрыта, снова «Начать смену» и видна прошлая смена', [await pg.locator('#shBtn').innerText().catch(() => ''), /Прошлая смена/.test(await text(pg))], ['Начать смену', true]);
T('часы смены сами встали в табель (9 ч)', sql(`select round(sum(hours + night), 1) || '|' || string_agg(distinct src, ',') from public.timesheet where employee_id = ${emp}`), '9.0|auto');
T('продавец: ошибок страницы нет', pg.errs, []);
await pg.context().close();

// забытая смена позавчера с 08:00 по Киеву
const day = sql(`select to_char((now() at time zone 'Europe/Kyiv')::date - 2, 'YYYY-MM-DD')`), dd = Number(day.slice(8, 10));
sql(`insert into public.shop_shifts(user_id, employee_id, point_id, started_at, lost) values ('${C3}', ${emp}, '00000000-0000-0000-0000-0000000005c1', ('${day} 08:00')::timestamp at time zone 'Europe/Kyiv', true)`);

// бухгалтер (владелец) в табеле
pg = await login('a1', '#/payroll', { viewport: { width: 1280, height: 860 } });
if (day.slice(0, 7) !== sql(`select to_char(now() at time zone 'Europe/Kyiv', 'YYYY-MM')`)) { await pg.waitForSelector('#tsPrev', { timeout: 15000 }); await pg.click('#tsPrev'); }
const cell = pg.locator(`td.ts-c[data-e="${emp}"][data-d="${dd}"]`);
await cell.waitFor({ timeout: 15000 }).catch(() => {});
T('табель: забытая смена подсвечена', await cell.getAttribute('class').then((c) => /\blost\b/.test(c || '')).catch(() => false), true);
T('табель: клетки, поставленные сами, помечены', await pg.locator(`td.ts-c.auto[data-e="${emp}"]`).count().then((n) => n >= 1), true);
await cell.click(); await pg.waitForSelector('#tpFix', { timeout: 5000 }).catch(() => {});
await pg.screenshot({ path: `${OUT}/shift-timesheet-lost.png` });
T('табель: время конца по умолчанию через 8 часов', await pg.inputValue('#tpEnd').catch(() => ''), '16:00'); await pg.fill('#tpEnd', '17:00'); await pg.click('#tpFix'); await pg.waitForTimeout(2500);
T('бухгалтер закрыл забытую смену: 9 часов в табеле за тот день', sql(`select hours::numeric(5,2) || '|' || src from public.timesheet where employee_id = ${emp} and day = '${day}'`), '9.00|auto');
T('табель: после закрытия подсветки забытой смены нет', await cell.getAttribute('class').then((c) => /\blost\b/.test(c || '')).catch(() => true), false);
await pg.screenshot({ path: `${OUT}/shift-timesheet-fixed.png` });
T('табель: ошибок страницы нет', pg.errs, []);
await done();
