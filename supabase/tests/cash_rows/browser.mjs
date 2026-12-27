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
await hit(() => td(5202, 'sum')); await K.type('1350,5'); await K.press('Enter'); await saved(); T('сумма', /1.350,50/.test(await txt(5202, 'sum')), await msg());
await hit(() => td(5204, 'kind')); await K.type('опл'); await wait(200); await K.press('Enter'); await saved(); T('вид операции: только своё направление', await txt(5204, 'kind') === 'Оплата поставщику', [await txt(5204, 'kind'), await msg()]);
await hit(() => td(5203, 'tm')); await wait(100); T('дата: открывается календарь', await pg.$eval('#cGrid td.cf-ed input', (e) => e.type) === 'date', 0); await K.press('Escape');
await hit(() => td(5202, 'purpose'), 'click', { clickCount: 2 }); await wait(250); T('двойной щелчок по ячейке ордер не открывает', !(await pg.$('#drawer.show')), 0); await K.press('Escape');
await hit(() => td(5202, 'desk')); await wait(120); T('касса закрыта, сказано почему', !(await ed()) && /Касса у проведённого/.test(await msg()), await msg()); await shot('6 журнал с пометками');
await pg.$eval('#cList', (e) => e.scrollIntoView()); await pg.evaluate(() => { const s = document.querySelector('#cPer'); s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await until(() => td(5001, 'who')); await wait(400);
await hit(() => td(5001, 'sum')); await wait(150); T('сумма ордера из один-эс закрыта, сказано почему', !(await ed()) && /один-эс/.test(await msg()), await msg()); await shot('7 ордер из один-эс');
T('ордер не открылся', !(await pg.$('#drawer.show')), 0); await hit(() => td(5001, 'comment')); await K.type('проверить'); await K.press('Enter'); await saved(); T('ордер из один-эс: комментарий меняется в ячейке', await txt(5001, 'comment') === 'проверить' && await one('select comment from public.cash_ops where id=5001') === 'проверить', await msg());
T('подсвечено ровно то, что можно менять', JSON.stringify(await pg.$$eval('#cGrid tr[data-op="5001"] td.cf-can', (L) => L.map((e) => e.dataset.k))) === '["who","purpose","comment","co"]', await pg.$$eval('#cGrid tr[data-op="5001"] td.cf-can', (L) => L.map((e) => e.dataset.k)));
// поверх один-эс
await hit(() => td(5001, 'who')); await wait(120); T('один-эс: сказано, что меняется только на сайте', /только на сайте/.test(await msg()), await msg()); await K.type('мят'); await pop(1); await K.press('Enter'); await saved();
T('один-эс: контрагент записан, про договор и долги сказано', await txt(5001, 'who') === 'Кафе Мята' && /долги остаются/.test(await msg()), [await txt(5001, 'who'), await msg()]);
const cls = () => pg.$$eval('#cGrid tr[data-op="5001"] td.cf-own', (L) => L.map((e) => e.dataset.k + '|' + e.title)); T('уголок и прежнее значение в подсказке', JSON.stringify(await cls()) === '["who|Кафе Мята · в один-эс: АЗС Синя"]', await cls());
await hit(() => td(5001, 'purpose')); await K.type('За солярку'); await K.press('Enter'); await saved(); await hit(() => td(5001, 'co')); await K.type('прикл'); await wait(200); await K.press('Enter'); await saved(); T('один-эс: назначение и организация', await txt(5001, 'purpose') === 'За солярку' && await txt(5001, 'co') === 'ТОВ Приклад' && (await cls()).length === 3, [await cls(), await msg()]); await shot('7а поверх один-эс');
await pg.click('#cfBar [data-cf-b="own"]'); await until(async () => (await pg.$$('#cGrid tr[data-op]')).length === 1); T('отбор «Отличия от один-эс»', !!(await td(5001, 'who')) && (await pg.$$('#cGrid tr[data-op]')).length === 1 && /Отличия от один-эс/.test(await pg.$eval('#cFlt', (e) => e.innerText)), await pg.$eval('#cFlt', (e) => e.innerText));
await hit(() => td(5001, 'no'), 'click', { clickCount: 2 }); await until(() => pg.$('#opOwn [data-own="who"]')); T('в ордере видно, что в один-эс', /АЗС Синя/.test(await pg.$eval('#opOwn', (e) => e.innerText)) && /накладной 777/.test(await pg.$eval('#opOwn', (e) => e.innerText)), 0); await wait(300); await shot('7б ордер, что в один-эс');
await pg.click('#opOwn [data-own="who"]'); await until(async () => (await one('select counterparty_id from public.cash_ops where id=5001')) === '9003'); await until(async () => !(await pg.$('#opOwn [data-own="who"]'))); T('«Вернуть как в один-эс»', await one('select counterparty_id from public.cash_ops where id=5001') === '9003' && await txt(5001, 'who') === 'АЗС Синя', await txt(5001, 'who'));
await pg.evaluate(() => document.querySelector('[data-act="close"]').click()); await wait(400); await pg.click('#cfBar [data-cf-b="off"]'); await until(async () => (await pg.$$('#cGrid tr[data-op]')).length > 5); await wait(300);
{ const w = await pg.evaluate(() => [document.querySelector('#cGrid').scrollWidth, document.querySelector('#cGrid').clientWidth]); console.log('ширина строки', w.join(' / ')); }
// подпись
await hit(() => td(5102, 'purpose')); await wait(100); await K.type('За дизель'); await K.press('Enter'); await wait(300); T('подписанный: сначала вопрос', /подписан/.test(await msg()) && await one('select purpose from public.cash_ops where id=5102') === 'За топливо', await msg());
await pg.click('#cfMsg [data-cf-m="n"]'); await wait(200); T('«Нет»: ничего не изменилось', await one('select purpose from public.cash_ops where id=5102') === 'За топливо' && await txt(5102, 'purpose') === 'За топливо', await txt(5102, 'purpose'));
// чужая правка
await hit(() => td(5101, 'purpose')); await wait(100); await S.psql("update public.cash_ops set purpose='Поменяли рядом' where id=5101"); await K.type('моё'); await K.press('Enter'); await until(async () => /в другом окне/.test(await msg()));
T('чужая правка не затёрта, показано новое', await txt(5101, 'purpose') === 'Поменяли рядом', [await msg(), await txt(5101, 'purpose')]);
// история в ордере
await hit(() => td(5202, 'no'), 'click', { clickCount: 2 }); await until(() => pg.$('#opHist .op-h')); const h = await pg.$eval('#opHist', (e) => e.innerText); T('в ордере видно, что было и что стало', /За топливо/.test(h) && /Дизель, 25 л/.test(h) && /Касирка/.test(h), h); await wait(400); await shot('8 что меняли'); await pg.evaluate(() => document.querySelector('[data-act="close"]').click());
T('ошибок на странице нет', !pg.errs.length, pg.errs); const se = S.log.filter((x) => x.s > 299 && !/cell_changed/.test(x.b) && !/^chat_/.test(x.f)); T('сервер не отвечал ошибками', !se.length, se.slice(0, 3));
// смотрящий и телефон
const v = await S.open('a5'); await v.waitForSelector('#cGrid tr[data-op]', { timeout: 15000 }); await wait(400); await hit(() => v.$('#cGrid tr[data-op="5203"] td[data-k="purpose"]')); await wait(200); T('смотрящий: ячейка не открывается', !(await v.$('td.cf-ed')) && !v.errs.length, v.errs); await v.close();
const m = await S.open('a3', { w: 390, h: 844, mobile: true }); await up(m); await shot('9 телефон, журнал', m); await hit(() => m.$('#cfBody tr[data-dr] td[data-k="u"]'), 'tap'); await m.waitForSelector('#cfSide', { timeout: 6000 }); await wait(500);
T('телефон: строка открывается короткой формой, комментарий в ней есть', !!(await m.$('#cfs-comment')), 0); await shot('10 телефон, новая строка', m); T('телефон: страница не ездит вбок', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 0);
await m.evaluate(() => document.querySelector('[data-act="close"]').click()); await wait(400); await hit(() => m.$('#cGrid tr[data-op="5203"] td[data-k="who"]'), 'tap'); await wait(700); T('телефон: касание ячейки меняет её, ордер не открывается', !(await m.$('#drawer.show')) && !!(await m.$('td.cf-ed')), m.errs); T('телефон: поле не крупнит страницу', await m.$eval('td.cf-ed input', (e) => parseFloat(getComputedStyle(e).fontSize) >= 16), 0); await shot('11 телефон, правка', m); await m.keyboard.press('Escape');
await hit(() => m.$('#cGrid tr[data-op="5203"] td[data-k="no"]'), 'tap'); await wait(700); T('телефон: касание номера открывает ордер', !!(await m.$('#drawer.show #opEdit')), m.errs); await m.close();
console.log(bad ? 'ИТОГ: FAIL ' + bad : 'ИТОГ: все проверки прошли'); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
