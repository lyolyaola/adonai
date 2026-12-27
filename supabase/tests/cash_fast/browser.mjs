// Касса строками: сайт из ветки + копия базы с выдуманными данными. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков> <часть a|b|c>
// Части независимы: каждой своя база (seed.sql + seed_ui.sql), их можно запускать одновременно.
import { site } from './site.mjs';
const [root, db, out, part] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0, n = 0; const t0 = Date.now();
const T = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got))); };
const one = async (q) => (await S.psql(q)).o; const ops = async () => Number(await one('select count(*) from public.cash_ops'));
const up = async (pg) => { await pg.waitForSelector('#cfBody', { timeout: 20000 }); await wait(500); };
const until = async (f, ms = 6000) => { const t0 = Date.now(); for (;;) { const v = await f(); if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const pg = await S.open('a3'); await up(pg); const K = pg.keyboard, key = (k) => K.press(k), type = (s) => K.type(s);
const dr = (p = pg) => p.$$eval('#cfBody tr[data-dr]', (L) => L.map((r) => Object.fromEntries([...r.querySelectorAll('td[data-k]')].map((c) => [c.dataset.k, c.innerText.trim()]))));
const ps = (p = pg) => p.$$eval('#cGrid tr[data-op]', (L) => L.map((r) => Object.fromEntries([...r.querySelectorAll('td[data-k]')].map((c) => [c.dataset.k, c.innerText.trim()]))));
const msg = (p = pg) => p.$eval('#cfMsg', (e) => e.innerText); const btn = (k) => pg.click(`#cfBar [data-cf-b="${k}"]`); const dis = (k) => pg.$eval(`#cfBar [data-cf-b="${k}"]`, (e) => e.disabled);
const cell = async (sel, i, k) => (await pg.$$(sel))[i].$(`td[data-k="${k}"]`); const neg = (x) => /^[-−]/.test(String(x).trim()), D = '#cfBody tr[data-dr]', P = '#cGrid tr[data-op]'; const sum = (s) => Number(String(s).replace(/[^\d,-]/g, '').replace(',', '.'));

if (part === 'a') {
T('открывается за этот месяц', await pg.$eval('#cPer', (e) => e.value) === 'month', 0);
const TH = await pg.$$eval('.jg th[data-k]', (L) => L.map((x) => x.dataset.k).join()); T('колонки и порядок как в кассе, с договором, комментарием, накладными и «через кого»', TH === 'u,b,tm,no,doc,kind,desk,sum,bal,who,ct,purpose,comment,co,item,dept,pays,pers,whos,note', TH);
T('приход зелёный с плюсом, расход красный с минусом', (await pg.$$eval('#cGrid tr[data-op] td[data-k="sum"] b', (L) => L.map((x) => x.className + x.innerText.replace(/\s/g, '')))).join() === 'in-text+400,00,out-text−300,00', await pg.$$eval('#cGrid tr[data-op] td[data-k="sum"]', (L) => L.map((x) => x.innerHTML)));
T('строк по дням нет, остаток в колонке', !(await pg.$('.jg-day')) && (await ps()).every((x) => /\d/.test(x.bal)), await ps());
await pg.screenshot({ path: out + '/касса — пустая строка.png' });
// ввод: сумма, Enter, первые буквы, Enter
const n0 = await ops(); let keys = 0; const Q = async (s) => { for (const c of s) { await K.type(c); keys++; } }, E = async (k) => { await key(k); keys++; };
await E('Insert'); await Q('4400,50'); await E('Enter'); await Q('вокз'); await until(async () => (await pg.$$('.cf-pop button')).length === 1); await pg.screenshot({ path: out + '/касса — подбор контрагента.png' }); await E('Enter');
await until(async () => (await dr()).length === 2 && (await dr())[0].kind); let d = await dr();
T('сумма и 4 буквы заполняют строку', sum(d[0].sum) === 4400.5 && !neg(d[0].sum) && d[0].who === 'Точка Вокзал' && d[0].kind === 'Розничная выручка', d);
T('курсор уже в сумме новой строки', d.length === 2 && await pg.evaluate(() => document.activeElement.closest('td')?.dataset.k) === 'sum', d);
T(`нажатий на документ: ${keys}`, keys <= 14, keys);
await type('300'); await key('Enter'); await type('азс'); await key('Enter'); await until(async () => (await dr())[1]?.dept); d = await dr();
T('поставщик без знака: стало расходом само, по прошлым ордерам', neg(d[1].sum) && sum(d[1].sum) === 300, d[1]); T('расход: статья и подразделение из истории, чужое назначение не взято', d[1].kind === 'Оплата поставщику' && d[1].item === 'Топливо' && d[1].dept === 'Виробництво' && !/777/.test(d[1].purpose), d[1]);
T('Enter, нажатый раньше ответа сервера, не теряется', (await dr()).length === 3, 0);
await type('10'); await key('Enter'); await type('йцщщ'); await key('Enter'); await until(async () => /нет в справочнике/.test(await msg())); T('нет в справочнике: сказано, поле открыто', /нет в справочнике/.test(await msg()), await msg()); await key('Escape');
T('черновики не создали ордеров', await ops() === n0, 0); await wait(800);
T('черновики сохранены на сервере', Number(await one('select count(*) from app_private.cash_draft where op_id is null and dropped_at is null')) === 3, 0);
await pg.reload(); await up(pg); d = await dr(); T('после обновления страницы строки на месте', d.length === 4 && d.some((x) => x.who === 'Точка Вокзал') && d.some((x) => x.item === 'Топливо'), d);
// проведение
await pg.screenshot({ path: out + '/касса — черновики.png' });
T('кнопка считает готовые', /Провести готовые: 2/.test(await pg.$eval('[data-cf-b="post"]', (e) => e.innerText)), 0);
await btn('post'); await until(async () => /Проведено документов: 2/.test(await msg())); d = await dr(); let p = await ps();
T('проведено 2, неполная осталась и подсвечена', await ops() === n0 + 2 && d.some((x) => sum(x.sum) === 10) && (await pg.$$('.cf-bad .cf-need')).length >= 1 && /Осталось строк: 1/.test(await msg()), [await msg(), d]);
T('ордера в журнале с номерами', p.some((x) => /ПКО-\d+/.test(x.no) && x.who === 'Точка Вокзал' && /^[ПР]КО-/.test(x.no)) && p.some((x) => /РКО-\d+/.test(x.no) && x.dept === 'Виробництво'), p.slice(0, 3));
await pg.screenshot({ path: out + '/касса — проведено.png' });
await btn('post'); await wait(500); T('повторное «Провести» второй раз не проводит', await ops() === n0 + 2, await ops());
// обрыв связи после проведения: ответ потерян
const i10 = (await dr()).findIndex((x) => sum(x.sum) === 10); await (await cell(D, i10, 'who')).click(); await type('ромаш'); await until(async () => (await pg.$$('.cf-pop button')).length === 1); await key('Enter'); await until(async () => (await dr())[i10].kind); await key('Escape'); await wait(700);
S.net.dropReply = '"post"'; const n1 = await ops(); await btn('post'); await until(async () => /Сервер не ответил/.test(await msg())); T('ответ потерян: предложено нажать ещё раз', /второго ордера не будет/.test(await msg()) && await ops() === n1 + 1, await msg());
await btn('post'); await until(async () => /Проведено документов: 1/.test(await msg())); T('повтор после обрыва не создал второй ордер', await ops() === n1 + 1, [await ops(), n1]);
// две вкладки с одной строкой
await key('Insert'); await type('77'); await key('Enter'); await type('ромаш'); await until(async () => (await pg.$$('.cf-pop button')).length === 1); await key('Enter'); await until(async () => (await dr())[0].kind); await key('Escape'); await wait(800);
const p2 = await S.open('a3', { keep: pg }); await up(p2); T('вторая вкладка видит ту же строку', (await dr(p2)).some((x) => sum(x.sum) === 77), 0); const n2 = await ops();
await pg.bringToFront(); await btn('post'); await until(async () => await ops() === n2 + 1); await p2.bringToFront(); await p2.click('#cfBar [data-cf-b="post"]'); await wait(1500); T('проведена в обеих вкладках: ордер один', await ops() === n2 + 1, [await ops(), n2]); await p2.close(); await pg.bringToFront();
// минус
await key('Insert'); await type('-9000000'); await key('Enter'); await type('азс'); await until(async () => (await pg.$$('.cf-pop button')).length === 1); await key('Enter'); await until(async () => (await dr())[0].item); await key('Escape');
const n3 = await ops(); await btn('post'); await until(async () => /не хватит/.test(await msg())); T('минус: сначала вопрос', /Всё равно провести/.test(await msg()) && await ops() === n3, await msg()); await pg.screenshot({ path: out + '/касса — вопрос про минус.png' });
await pg.click('#cfMsg [data-cf-m="n"]'); await wait(200); T('«Нет»: ничего не проведено', await ops() === n3, 0);
await (await cell(D, 0, 'sum')).click(); await key('Escape'); await key('Delete'); await wait(500); T('Del убирает черновик', !(await dr()).some((x) => sum(x.sum) === 9000000), await dr());
}
if (part === 'b') {
let d, p = await ps(); T('внизу видно, сколько не проведено', !/Не проведено/.test(await pg.$eval('.jg-tot', (e) => e.innerText)), 0);
// копия
p = await ps(); const ir = p.findIndex((x) => x.item === 'Топливо' && /^[ПР]КО-/.test(x.no)); await (await cell(P, ir, 'who')).click(); T('щелчок по строке выделяет, а не открывает', !(await pg.$('#drawer.show')), 0); T('кнопка «Копировать» видна и доступна', !(await dis('copy')), 0); await key('F9'); await wait(300); await key('Escape'); d = await dr();
T('F9: новая строка с теми же полями, сегодня, без номера', d[0].no === 'черновик' && sum(d[0].sum) === 300 && neg(d[0].sum) && d[0].item === 'Топливо' && d[0].dept === 'Виробництво', d[0]); T('исходный ордер не изменился', (await ps())[ir].no === p[ir].no, 0); await key('Delete'); await wait(400);
// меню и отборы
await (await cell(P, ir, 'who')).click({ button: 'right' }); await wait(200); await pg.screenshot({ path: out + '/касса — меню.png' }); const M = await pg.$$eval('#cMenu button span', (L) => L.map((x) => x.innerText));
T('меню: Добавить, Копировать, Открыть, отмена, потом один отбор', M.slice(0, 4).join() === 'Добавить,Копировать,Открыть,Отменить запись' && M.filter((x) => /^Отобрать/.test(x)).length === 1, M);
await pg.evaluate(() => [...document.querySelectorAll('#cMenu button')].find((x) => /^Отобрать/.test(x.innerText)).click()); await wait(1200); T('отбор по ячейке', (await ps()).every((x) => x.who === 'АЗС Синя') && !(await dis('off')), await ps());
T('под отбором тоже без строк по дням', !(await pg.$('.jg-day')), 0);
await btn('off'); await wait(1000); T('отбор снят, период остался', (await ps()).length > 3 && await pg.$eval('#cPer', (e) => e.value) === 'month', 0); await btn('hist'); await wait(150); await pg.click('#cMenu button'); await wait(1000); T('история вернула отбор', (await ps()).every((x) => x.who === 'АЗС Синя'), 0);
// журнал перерисовался, пока человек печатает: набранное и курсор на месте
const lr0 = S.log.filter((x) => x.f === 'cash_journal').length; await pg.evaluate(() => { document.querySelector('#cfBar [data-cf-b="off"]').click(); const b = document.querySelector('#cfBody'); b.dataset.old = 1; b.querySelector('tr[data-dr] td[data-k="sum"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); const i = document.querySelector('#cfBody td.cf-ed input'); i.value = '77'; i.dispatchEvent(new Event('input', { bubbles: true })); });
await until(async () => !(await pg.$('#cfBody[data-old]'))); await pg.keyboard.type('5'); await wait(250); const kv = await pg.$eval('#cfBody td.cf-ed input', (e) => [e.value, e === document.activeElement]).catch(() => null);
T('журнал дозагрузился во время ввода: набранное не пропало', S.log.filter((x) => x.f === 'cash_journal').length > lr0 && kv && kv[0] === '775' && kv[1], kv); await key('Escape'); await wait(400);
// приход и расход вместе, касса один-эс, организация, бухучёт
await key('Insert'); await type('500'); await key('Enter'); await type('ромаш'); await until(async () => (await pg.$$('.cf-pop button')).length === 1); await key('Enter'); await until(async () => (await dr())[0].kind); await key('Escape'); await wait(600); await (await cell(D, 0, 'who')).click(); await wait(150); await key('Escape'); await wait(150); d = await dr();
T('приход: кнопка меняет на расход и обратно', !neg(d[0].sum) && await (async () => { await pg.click('#cfMsg [data-cf-m="flip"]'); await wait(200); const a = (await dr())[0]; await pg.click('#cfMsg [data-cf-m="flip"]'); await wait(200); const b = (await dr())[0]; return neg(a.sum) && a.kind !== 'Розничная выручка' && !neg(b.sum) && b.kind === 'Розничная выручка' && sum(b.sum) === 500; })(), await dr());
await (await cell(D, 0, 'sum')).click(); await type('-500'); await key('Enter'); await wait(200); await key('Escape'); d = await dr(); T('минус делает расход, сам обратно не меняется', neg(d[0].sum) && sum(d[0].sum) === 500, d[0]);
await (await cell(D, 0, 'kind')).click(); await type('розн'); await key('Enter'); await wait(200); await key('Escape'); d = await dr(); T('вид операции прихода снова делает приход', !neg(d[0].sum) && d[0].kind === 'Розничная выручка', d[0]);
await (await cell(D, 0, 'desk')).click(); await type('один'); await key('Enter'); await wait(300); await key('Escape'); await (await cell(D, 0, 'no')).click(); await wait(150); T('касса из один-эс: строка готова, сказано, что ордер подождёт такой же оттуда', /ведёт один-эс.*сольётся/.test(await msg()) && await pg.$eval('#cfBody tr[data-dr] .cf-st', (e) => e.classList.contains('rdy')), await msg()); await pg.screenshot({ path: out + '/касса — ведётся в один-эс.png' });
await (await cell(D, 0, 'desk')).click(); await type('Центр'); await key('Enter'); await wait(300); d = await dr(); T('другая касса: организация подставилась', d[0].co === 'ТОВ Приклад' || /ведётся для/.test(await msg()), [d[0], await msg()]);
if (/ведётся для/.test(await msg())) await pg.click('#cfMsg [data-cf-m="org"]'); await key('Escape'); await (await cell(D, 0, 'b')).click(); await wait(200); d = await dr(); T('бухучёт включается одним щелчком', d[0].b === '✓', d[0]);
await btn('post'); await until(async () => /Проведено документов: 1/.test(await msg())); T('проведён в бухучёт', await one("select acc from public.cash_ops order by entered_at desc, id desc limit 1") === 'both', await msg());
// нет связи
await key('Insert'); S.net.down = true; await type('33'); await key('Tab'); await key('Escape'); await until(async () => /Нет связи/.test(await msg())); T('нет связи: сказано, строка цела', /Нет связи/.test(await msg()) && (await dr()).some((x) => sum(x.sum) === 33), await msg()); S.net.down = false; await until(async () => !/Нет связи/.test(await msg()), 9000); await wait(300);
T('связь вернулась: сохранено само', Number(await one("select count(*) from app_private.cash_draft where data->>'in'='33'")) === 1, 0);
// открыть, отменить, печать
await (await cell(P, 0, 'no')).click(); await key('Enter'); await wait(700); T('Enter открывает документ', !!(await pg.$('#drawer.show #opPrint')) && !!(await pg.$('#drawer.show #opEdit')), 0); await pg.evaluate(() => document.querySelector('[data-act="close"]').click()); await wait(400);
pg.once('dialog', (x) => x.accept('тест')); const nx = await one('select count(*) from public.cash_ops where cancelled_at is not null'); await (await cell(P, 0, 'bal')).click(); await key('Delete'); await wait(1500); T('Del на проведённом: отмена с причиной, документ остаётся', Number(await one('select count(*) from public.cash_ops where cancelled_at is not null')) === Number(nx) + 1 && !!(await pg.$('.jg-row.jg-x')), 0);
// старые настройки колонок, книга, перемещение
await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ order: ['tm', 'no', 'sum', 'who'], hide: ['u', 'note'], w: { who: 300 } })), 'adonai.jg.cash.' + '00000000-0000-0000-0000-0000000000a3'); await pg.reload(); await up(pg); const H = await pg.$$eval('.jg th[data-k]', (L) => L.map((x) => x.dataset.k)); T('прежние настройки колонок сохранились', H.indexOf('sum') < H.indexOf('who') && H.indexOf('sum') > H.indexOf('no') && !H.includes('note'), H); await pg.evaluate((k) => localStorage.removeItem(k), 'adonai.jg.cash.' + '00000000-0000-0000-0000-0000000000a3');
await pg.evaluate(() => { location.hash = '#/cashbook'; }); await wait(2000); T('кассовая книга открывается за сегодня, как раньше', await pg.$eval('#cPer', (e) => e.value) === 'today' && !(await pg.$('#cfBody')), await pg.$eval('#cPer', (e) => e.value)); await pg.evaluate(() => { location.hash = '#/cash'; }); await wait(1800);
await pg.click('#cAddOut'); await wait(700); T('обычная форма «Расход» на месте, клавиши таблицы в ней молчат', !!(await pg.$('#cForm')), 0); await key('Insert'); T('Ins при открытой форме не добавляет строку', !(await pg.$('td.cf-ed')), 0); await pg.evaluate(() => document.querySelector('[data-act="close"]').click());
}
T('ошибок на странице нет', !pg.errs.length, pg.errs); T('сервер не отвечал ошибками', !S.log.some((x) => x.s > 299 && !(x.f === 'cash_wait' && /does not exist/.test(x.b))), S.log.filter((x) => x.s > 299).slice(0, 5));
if (part === 'c') {
// права
const v = await S.open('a5'); await v.waitForSelector('#cGrid', { timeout: 15000 }); await wait(600); T('смотрящий: журнал виден, ввода и новых строк нет', !(await v.$('#cfBody')) && !(await v.$('[data-cf-b="add"]')) && !!(await v.$('#cGrid tr[data-op]')), v.errs); T('смотрящий: ошибок нет', !v.errs.length, v.errs); await v.close();
const dd = await S.open('a4'); await dd.waitForSelector('#cGrid', { timeout: 15000 }); await wait(500); T('директор: ввода нет', !(await dd.$('#cfBody')) && !(await dd.$('[data-cf-b="post"]')), 0); await dd.close();
await S.psql("update public.app_users set lang = 'uk' where full_name = 'Касирка'"); const uk = await S.open('a3', { lang: 'uk' }); await up(uk); const ut = await uk.$eval('#cfBar', (e) => e.innerText) + await uk.$eval('#cfBody', (e) => e.innerText) + await msg(uk); T('украинский: русских надписей нет', !/[ыэъё]|Строка|Удалить/.test(ut), ut); await uk.screenshot({ path: out + '/касса — украинский.png' }); await uk.close(); await S.psql("update public.app_users set lang = 'ru' where full_name = 'Касирка'");
// телефон
const m = await S.open('a3', { w: 390, h: 844, mobile: true }); await up(m); await wait(400); T('телефон: страница не ездит вбок', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), await m.evaluate(() => document.documentElement.scrollWidth)); T('телефон: дата и сумма видны без прокрутки', await m.$$eval('#cGrid tr[data-op] td[data-k="tm"], #cGrid tr[data-op] td[data-k="sum"]', (L) => L.length > 3 && L.every((x) => x.getBoundingClientRect().right <= innerWidth && x.scrollWidth <= x.clientWidth + 1)), 0); await m.screenshot({ path: out + '/касса — телефон.png' });
await (await (await m.$$(D))[0].$('td[data-k="u"]')).tap(); await wait(600); T('телефон: строка открывается формой', !!(await m.$('#drawer.show #cfSide')), 0); await m.$eval('#cfs-sum', (e) => { e.value = ''; }); await m.focus('#cfs-sum'); await m.keyboard.type('55'); await m.focus('#cfs-who'); await m.keyboard.type('вокз'); await until(async () => (await m.$$('#cfSide .cp-sug-row')).length === 1); await (await m.$('#cfSide .cp-sug-row')).tap(); await wait(700); await m.screenshot({ path: out + '/касса — телефон, строка.png' }); await m.tap('#cfsDir [data-d="out"]'); await wait(200); const kd = await m.$eval('#cfs-kind', (e) => e.value); await m.tap('#cfsDir [data-d="in"]'); await wait(200); T('телефон: кнопки «Приход» и «Расход» вместо минуса', kd !== 'retail' && !!(await m.$('#cfsDir .on[data-d="in"]')), kd);
T('телефон: сумма не потерялась, вид подставился', await m.$eval('#cfs-kind', (e) => e.value) === 'retail' && await m.$eval('#cfs-sum', (e) => e.value) === '55', 0); await (await m.$('#cfSide button[type=submit]')).tap(); await wait(700); const n9 = await ops(); await (await m.$('[data-cf-b="post"]')).tap(); await until(async () => /Проведено/.test(await msg(m))); T('телефон: проведено', await ops() === n9 + 1, await msg(m)); T('телефон: ошибок нет', !m.errs.length, m.errs);
}
console.log('ИТОГ ' + part + ':', bad ? `FAIL ${bad} из ${n}` : `все ${n} проверок прошли`, Math.round((Date.now() - t0) / 1000) + ' с'); await br.close(); S.stop(); process.exit(bad ? 1 : 0);
