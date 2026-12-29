// «Восстановить последовательность» в браузере: Главная, «Аудит бухгалтерии», ОСВ. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0;
const T = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got).slice(0, 600))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 9000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
let asked = [], yes = true;
const page = async (u, o) => { const p = await S.open(u, o); p.on('dialog', (d) => { asked.push(d.message()); yes ? d.accept() : d.dismiss(); }); await until(() => p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((e) => /просто посмотреть/.test(e.innerText)); if (b) b.click(); return !!b; }), 3000); return p; };
const body = (p) => p.evaluate(() => document.body.innerText.replace(/[\s\u00a0\u202f]+/g, ' ')), said = (p, re, ms = 6000) => until(async () => re.test(await body(p)), ms), hit = (p, s) => p.$eval(s, (e) => e.click()), txt = (p, s) => p.$eval(s, (e) => e.innerText);
const starts = () => S.log.filter((x) => x.f === 'gl_seq_restore'), state = () => one("select (pos is not null)::text || ':' || coalesce(seq_from::text, '-') || ':' || coalesce(run_from::text, '-') from app_private.gl_state");
const MIN = await one('select min(d) from app_private.gl_lines'), RU = MIN.split('-').reverse().join('.');
const broken = () => one(`update app_private.gl_state set pos = null, op_pos = null, run_from = null, seq_from = '${MIN}' where one`), finish = () => one('call app_private.gl_seq_run()');
const half = () => one("update app_private.gl_state set pos = '80000000-0000-0000-0000-000000000000' where one");

// Аудит
await broken(); let p = await page('a1', { hash: '#/buhaudit' }); T('Аудит: кнопка есть', await until(() => p.$('[data-ba-seq]'), 20000), await body(p));
yes = false; await hit(p, '[data-ba-seq]'); await until(() => asked.length); await wait(400); T('Аудит: спросил с датой, «нет» ничего не запускает', asked.length === 1 && asked[0].includes(RU) && !starts().length && !(await p.$eval('[data-ba-seq]', (e) => e.disabled)), [asked, starts()]);
yes = true; await hit(p, '[data-ba-seq]'); T('Аудит: запуск с датой нарушения, сервер принял', await until(() => starts().length === 1 && starts()[0].s === 200 && starts()[0].a.p.from === MIN), starts()); T('Аудит: сказано, что запущено', await said(p, /последовательности проводок запущено/), await body(p));
T('Аудит: кнопка закрыта и показывает долю', await until(() => p.$eval('[data-ba-seq]', (e) => e.disabled && /Восстанавливается… \d+%/.test(e.innerText))), await txt(p, '[data-ba-seq]').catch(() => '')); await p.screenshot({ path: `${out}/книга — 1 аудит идёт.png` });
await hit(p, '[data-ba-tab="team"]'); await hit(p, '[data-ba-tab="summary"]'); T('Аудит: после перехода по вкладкам кнопка снова закрыта', await until(() => p.$eval('[data-ba-seq]', (e) => e.disabled)), 0);
await finish(); T('Аудит: закончилось, замечание само ушло', await until(async () => !(await p.$('[data-ba-seq]')), 22000), await body(p)); T('Аудит: ошибок страницы нет', !p.errs.length, p.errs);
await broken(); await hit(p, '[data-ba-tab="team"]'); await p.reload(); await until(() => p.$('[data-ba-seq]'), 20000); await one(`update app_private.gl_state set pos = '40000000-0000-0000-0000-000000000000', run_from = '${MIN}' where one`); let n = starts().length; await hit(p, '[data-ba-seq]'); T('Аудит: уже идёт из другого места: сказано, второй раз не запущено', await said(p, /Восстановление последовательности уже идёт/) && starts().length === n, [starts(), await body(p)]); await p.close();

// Главная
await one('select app_private.ledger_capture()'); await broken(); asked = []; n = starts().length; p = await page('a1', { hash: '#/home' }); T('Главная: кнопка есть', await until(() => p.$('[data-run-action="seq_restore"]'), 20000), await body(p));
await hit(p, '[data-run-action="seq_restore"]'); T('Главная: запуск с датой, сервер принял', await until(() => starts().length === n + 1 && starts().at(-1).s === 200 && starts().at(-1).a.p.from === MIN) && asked[0].includes(RU), [asked, starts().at(-1)]);
T('Главная: кнопка закрыта, пока идёт', await until(() => p.$eval('[data-run-action="seq_restore"]', (e) => e.disabled && /Восстанавливается/.test(e.innerText))), 0); await p.screenshot({ path: `${out}/книга — 2 главная идёт.png` });
await finish(); T('Главная: закончилось, через полминуты строка сама обновилась', await until(() => p.evaluate(() => { const b = document.querySelector('[data-run-action="seq_restore"]'); return !b || !b.disabled; }), 36000), 0); T('Главная: ошибок страницы нет', !p.errs.length, p.errs); await p.close();

// ОСВ
await broken(); n = starts().length; p = await page('a1', { hash: '#/reports/gl' }); if (!(await until(() => p.$('#seqGo'), 8000))) { await p.evaluate(() => { const b = [...document.querySelectorAll('button,a')].find((e) => /Оборотно-сальдовая|ОСВ/.test(e.innerText)); if (b) b.click(); }); }
T('ОСВ: кнопка есть', await until(() => p.$('#seqGo'), 15000), await body(p)); await hit(p, '#seqGo'); T('ОСВ: запуск с датой, сервер принял', await until(() => starts().length === n + 1 && starts().at(-1).s === 200 && starts().at(-1).a.p.from === MIN), starts().at(-1));
await half(); T('ОСВ: видно, с какой даты и сколько пройдено', await said(p, new RegExp(`Восстанавливаю последовательность с ${RU.slice(0, 6).replace(/\./g, "\\.")}\\d+… ?\\d+%`)), await body(p)); await p.screenshot({ path: `${out}/книга — 3 ОСВ идёт.png` });
await finish(); T('ОСВ: закончилось, предупреждение само ушло', await until(async () => !/Восстанавливаю|нарушена с/.test(await body(p)), 22000), await body(p)); T('ОСВ: ошибок страницы нет', !p.errs.length, p.errs); await p.close();

p = await page('a1', { hash: '#/journal' }); await p.close(); T('книга цела, отметки нет', await state() === 'false:-:-', await state());
console.log(bad ? `FAIL: не прошло ${bad}` : 'OK'); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
