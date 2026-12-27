// Сводка на сайте: ссылка из письма открывает журнал за тот день, отписка в профиле, статус доставки у владельца. Выдуманные люди стенда, настоящий вход.
import { execFileSync } from 'node:child_process'; import { devices } from '/opt/runner/node_modules/playwright/index.mjs';
import { T, OUT, login, text, hosts, done } from '/qa/tests/lib.mjs';
const q = (s) => execFileSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'postgres', '-c', s], { encoding: 'utf8' }).trim(), U = (x) => `'00000000-0000-0000-0000-0000000000${x}'`;
let k = 0; const open = (pg, hash) => pg.goto(`${process.env.QA_SITE}/index.html?r=${++k}${hash}`);   // новая загрузка, как по ссылке из письма
const opt = { viewport: { width: 1280, height: 860 } };
q('update app_private.digest_settings set enabled = false');
let p = await login('c1', '#/profile', opt); await p.waitForSelector('#pwForm'); await p.waitForTimeout(1200);
T('рассылка выключена: в профиле строки нет', await p.locator('[data-dg]').count(), 0);
q('update app_private.digest_settings set enabled = true, only_users = null');
await open(p, '#/profile'); await p.waitForSelector('[data-dg="0"]');
T('ссылка «Отключить письма» открывает профиль с переключателем, сводка включена', await p.locator('[data-dg="1"]').getAttribute('aria-pressed'), 'true');
await p.click('[data-dg="0"]'); await p.waitForFunction(() => document.querySelector('[data-dg="0"]').getAttribute('aria-pressed') === 'true'); await p.screenshot({ path: `${OUT}/digest-profile.png` });
T('отписка сохранилась в базе только у этого человека', q(`select string_agg(right(user_id::text, 2) || ':' || enabled, ',') from app_private.digest_prefs`), 'c1:false');
await open(p, '#/cash?d=2026-12-21'); await p.waitForSelector('#cList [data-op]');
T('ссылка из письма: касса открыта за 21.12 и показывает свой ордер', [/400,00/.test(await text(p)), await p.locator('#cFlt input[type=date]').first().inputValue()], [true, '2026-12-21']);
await open(p, '#/bank/all?d=2026-12-21'); await p.waitForTimeout(1500);
T('ссылка на закрытый раздел его не открывает', [/^#\/bank/.test(await p.evaluate(() => location.hash)), /Журнал банковских/.test(await text(p))], [false, false]);
T('ошибок страницы нет', p.errs, []);
q(`insert into app_private.digest_outbox(user_id, day, status, addr_hash, rights_hash, tries) values (${U('c2')}, '2026-12-21', 'bounced', 'x', 'x', 1) on conflict do nothing`);
const a = await login('a1', '#/users', opt); await a.waitForSelector('.dg-box'); await a.click('.dg-box summary'); await a.screenshot({ path: `${OUT}/digest-status.png` });
const box = await a.locator('.dg-box').innerText(); T('владелец видит статусы: вернулось, отключил сам; содержимого писем нет', [/вернулось/.test(box), /отключил сам/.test(box), /приход|расход|Требует/i.test(box)], [true, true, false]);
T('почта работает: строки о сбое нет', await a.locator('.dg-box > .dg-bad').count(), 0);
q(`update app_private.digest_settings set last_stop = 'login'`); await open(a, '#/users'); await a.waitForSelector('.dg-box > .dg-bad'); await a.screenshot({ path: `${OUT}/digest-stop.png` });
T('пароль почты не подошёл: владелец видит причину сразу, без нажатий', [await a.locator('.dg-box > .dg-bad').isVisible(), await a.locator('.dg-box > .dg-bad').innerText()], [true, 'почта не пустила: нужен новый пароль приложения']); q('update app_private.digest_settings set last_stop = null');
if (q("select to_regclass('app_private.digest_faults') is not null") === 't') {   // сбой одного вида писем: остальные идут, владелец видит, какой
  q("insert into app_private.digest_faults(day, kind, step, code) values ((now() at time zone 'Europe/Kyiv')::date, 'buh_audit', 'prepare', '23514')"); await open(a, '#/users'); await a.waitForSelector('.dg-box > .dg-bad');
  T('сбой одного вида писем виден владельцу словами', await a.locator('.dg-box > .dg-bad').innerText(), 'сбой при подготовке писем сегодня: аудит бухгалтерии'); await a.screenshot({ path: `${OUT}/digest-fault.png` }); q('delete from app_private.digest_faults'); }
for (const [h, name] of [['#/receipts?d=2026-12-20&k=ntt', 'Поступление в НТТ'], ['#/sales?d=2026-12-20&k=sale', 'Реализация']]) { await open(a, h); await a.waitForSelector('#djA');
  T(`ссылка на документы: ${name}, нужный день`, [await a.locator('#djA').inputValue(), await a.locator('#djB').inputValue(), await a.locator('.dj-kinds [aria-selected=true]').innerText()], ['2026-12-20', '2026-12-20', name]); }
await open(a, '#/trips?d=2026-12-20'); await a.waitForSelector('.fl-bar input[type=date]'); T('ссылка на путевые листы: день', await a.locator('.fl-bar input[type=date]').inputValue(), '2026-12-20');
await open(a, '#/cash'); await a.waitForSelector('#cPer'); T('без дня в ссылке касса открывается как обычно', await a.locator('#cPer').inputValue(), 'month');
T('у владельца ошибок страницы нет', a.errs, []);
const m = await login('c2', '#/profile', devices['iPhone 13']); await m.waitForSelector('[data-dg]'); await m.screenshot({ path: `${OUT}/digest-profile-phone.png` });
T('телефон: переключатель виден, страница не ездит вбок', [await m.locator('[data-dg="1"]').isVisible(), await m.evaluate(() => document.documentElement.scrollWidth - innerWidth <= 1)], [true, true]);
T('браузер обращался только к стенду', [...hosts.keys()].filter((h) => h && !h.startsWith('gateway:')), []);
q('update app_private.digest_settings set enabled = false; truncate app_private.digest_outbox cascade; truncate app_private.digest_prefs'); await done();
