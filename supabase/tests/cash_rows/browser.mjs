// Новый ордер строкой и правка в ячейке: сайт из ветки + копия базы с выдуманными данными. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0;
const T = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got))); };
const one = async (q) => (await S.psql(q)).o, up = async (p) => { await p.waitForSelector('#cfBody', { timeout: 20000 }); await wait(600); };
const until = async (f, ms = 7000) => { const t0 = Date.now(); for (;;) { const v = await f(); if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const pg = await S.open('a3', { w: 1900, h: 800 }); await up(pg); const K = pg.keyboard, msg = (p = pg) => p.$eval('#cfMsg', (e) => e.innerText);
const td = (id, k) => pg.$(`#cGrid tr[data-op="${id}"] td[data-k="${k}"]`), txt = async (id, k) => (await td(id, k)) ? (await td(id, k)).evaluate((e) => e.innerText.trim()) : null;
const hit = async (find, how = 'click', o) => { for (let i = 0; ; i++) { try { return await (await find())[how](o); } catch (e) { if (i > 5) throw e; await wait(120); } } }; // строка могла перерисоваться между поиском и щелчком
const ed = () => pg.$('#cGrid td.cf-ed input'), pop = (n) => until(async () => (await pg.$$('.cf-pop button')).length === n), saved = () => until(async () => /записано/.test(await msg()));
const shot = (n, p = pg) => p.screenshot({ path: `${out}/строки — ${n}.png` });
// новый ордер строкой, без окна
await shot('1 журнал и пустая строка');
await K.press('Insert'); await K.type('650'); await K.press('Enter'); await K.type('мят'); await pop(1); await shot('2 ввод, подбор контрагента'); await K.press('Enter');
await until(() => pg.$eval('#cfBody tr td[data-k="kind"]', (e) => e.innerText.trim())); await K.press('Escape'); await wait(150);
await hit(() => pg.$('#cfBody tr[data-dr] td[data-k="comment"]')); await K.type('аванс за январь'); await K.press('Enter'); await K.press('Escape'); await wait(700); await shot('3 строка заполнена');
T('большое окно не открывалось', !(await pg.$('#drawer.show')), 0);
const n0 = Number(await one('select count(*) from public.cash_ops')); await pg.click('#cfBar [data-cf-b="post"]'); await until(async () => /Проведено документов: 1/.test(await msg()));
T('ордер создан строкой, с комментарием', Number(await one('select count(*) from public.cash_ops')) === n0 + 1 && await one("select amount || comment || counterparty_id from public.cash_ops order by entered_at desc limit 1") === '650.00аванс за январь9004', await one('select row_to_json(o) from public.cash_ops o order by entered_at desc limit 1')); await shot('4 проведено');
// правка в ячейке
await hit(() => td(5202, 'purpose')); await wait(150); T('щелчок по ячейке открывает её, а не ордер', !!(await ed()) && !(await pg.$('#drawer.show')), await msg());
await K.press('Escape'); await wait(150); T('Esc: как было', await txt(5202, 'purpose') === 'За топливо' && !(await ed()), await txt(5202, 'purpose'));
await hit(() => td(5202, 'purpose')); await wait(100); await K.type('Дизель, 25 л'); await K.press('Enter'); await saved();
T('назначение записано, ордер помечен', await txt(5202, 'purpose') === 'Дизель, 25 л' && /изменён .*Касирка/.test(await txt(5202, 'note')) && /✎/.test(await txt(5202, 'no')), [await txt(5202, 'purpose'), await txt(5202, 'note'), await msg()]);
await hit(() => td(5203, 'who')); await K.type('ромаш'); await pop(1); await shot('5 правка контрагента в ячейке'); await K.press('Enter'); await saved(); T('контрагент выбран из справочника', await txt(5203, 'who') === 'Точка Ромашка', await txt(5203, 'who'));
await hit(() => td(5204, 'co')); await K.type('прикл'); await wait(200); await K.press('Enter'); await saved(); T('организация', await txt(5204, 'co') === 'ТОВ Приклад', await msg());
await hit(() => td(5204, 'comment')); await K.type('без чека'); await pg.click('.jg-tot'); await saved(); T('щелчок мимо тоже записывает', await one('select comment from public.cash_ops where id=5204') === 'без чека', await msg());
await hit(() => td(5202, 'sum')); await wait(150); T('сумма: не меняется, сказано где', !(await ed()) && /в самом ордере/.test(await msg()), await msg()); await shot('6 журнал с пометками');
await pg.$eval('#cList', (e) => e.scrollIntoView()); await pg.evaluate(() => { const s = document.querySelector('#cPer'); s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await until(() => td(5001, 'who')); await wait(400);
await hit(() => td(5001, 'who')); await wait(150); T('ордер из один-эс закрыт, сказано почему', !(await ed()) && /один-эс/.test(await msg()), await msg()); await shot('7 ордер из один-эс');
// подпись
await hit(() => td(5102, 'purpose')); await wait(100); await K.type('За дизель'); await K.press('Enter'); await wait(300); T('подписанный: сначала вопрос', /подписан/.test(await msg()) && await one('select purpose from public.cash_ops where id=5102') === 'За топливо', await msg());
await pg.click('#cfMsg [data-cf-m="n"]'); await wait(200); T('«Нет»: ничего не изменилось', await one('select purpose from public.cash_ops where id=5102') === 'За топливо' && await txt(5102, 'purpose') === 'За топливо', await txt(5102, 'purpose'));
// чужая правка
await hit(() => td(5101, 'purpose')); await wait(100); await S.psql("update public.cash_ops set purpose='Поменяли рядом' where id=5101"); await K.type('моё'); await K.press('Enter'); await until(async () => /в другом окне/.test(await msg()));
T('чужая правка не затёрта, показано новое', await txt(5101, 'purpose') === 'Поменяли рядом', [await msg(), await txt(5101, 'purpose')]);
// история в ордере
await hit(() => td(5202, 'no'), 'click', { clickCount: 2 }); await until(() => pg.$('#opHist .op-h')); const h = await pg.$eval('#opHist', (e) => e.innerText); T('в ордере видно, что было и что стало', /За топливо/.test(h) && /Дизель, 25 л/.test(h) && /Касирка/.test(h), h); await wait(400); await shot('8 что меняли'); await pg.evaluate(() => document.querySelector('[data-act="close"]').click());
T('ошибок на странице нет', !pg.errs.length, pg.errs); const se = S.log.filter((x) => x.s > 299 && !/cell_changed/.test(x.b)); T('сервер не отвечал ошибками', !se.length, se.slice(0, 3));
// смотрящий и телефон
const v = await S.open('a5'); await v.waitForSelector('#cGrid tr[data-op]', { timeout: 15000 }); await wait(400); await hit(() => v.$('#cGrid tr[data-op="5203"] td[data-k="purpose"]')); await wait(200); T('смотрящий: ячейка не открывается', !(await v.$('td.cf-ed')) && !v.errs.length, v.errs); await v.close();
const m = await S.open('a3', { w: 390, h: 844, mobile: true }); await up(m); await shot('9 телефон, журнал', m); await hit(() => m.$('#cfBody tr[data-dr] td[data-k="u"]'), 'tap'); await m.waitForSelector('#cfSide', { timeout: 6000 }); await wait(500);
T('телефон: строка открывается короткой формой, комментарий в ней есть', !!(await m.$('#cfs-comment')), 0); await shot('10 телефон, новая строка', m); T('телефон: страница не ездит вбок', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 0);
await m.evaluate(() => document.querySelector('[data-act="close"]').click()); await wait(400); await hit(() => m.$('#cGrid tr[data-op="5203"] td[data-k="who"]'), 'tap'); await wait(700); T('телефон: касание открывает ордер, случайно не поменять', !!(await m.$('#drawer.show #opEdit')) && !(await m.$('td.cf-ed')), m.errs); await m.close();
console.log(bad ? 'ИТОГ: FAIL ' + bad : 'ИТОГ: все проверки прошли'); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
