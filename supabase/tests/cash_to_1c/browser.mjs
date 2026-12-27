// Касса и один-эс в браузере: сайт из ветки + копия базы с выдуманными данными. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from './site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0, n = 0;
const T = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ' | ' + JSON.stringify(got))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 8000) => { const t0 = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t0 > ms) return v; await wait(80); } };
// страница дорисовывается по ответам: элемент мог смениться под мышкой — ждём и щёлкаем настоящей мышью ещё раз
const open0 = S.open; S.open = async (...a) => { const p = await open0(...a), c = p.click.bind(p); p.click = async (s, o) => { for (let i = 0; ; i++) { try { await p.waitForSelector(s, { timeout: 5000 }); return await c(s, o); } catch (e) { if (i > 5) throw e; await wait(200); } } }; return p; };
const pg = await S.open('a3'); let ans = true, asked = []; pg.on('dialog', (d) => { asked.push(d.message()); ans ? d.accept() : d.dismiss(); });
const D = (k) => '00000000-0000-0000-0000-00000000d00' + k, tx = (s, p = pg) => p.$eval(s, (e) => e.innerText).catch(() => ''), up = async (p) => { await p.waitForFunction(() => { const l = document.querySelector('#cList'); return l && !l.querySelector('.sk') && !l.classList.contains('jg-busy'); }, { timeout: 20000, polling: 150 }); await wait(300); };
const pick = async (name) => { await pg.click('#cfWho', { clickCount: 3 }); await pg.type('#cfWho', name, { delay: 15 }); await until(async () => (await pg.$$('.cp-sug button, .cp-list button, .cp-drop button')).length > 1); await pg.evaluate((nm) => { const b = [...document.querySelectorAll('#cForm button, .cp-sug *, .cp-list *')].find((x) => x.matches('button,[data-i],li') && x.innerText.includes(nm)); if (b) { b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.click(); } }, name); };
const setSel = (id, v) => pg.$eval(id, (e, x) => { e.value = x; e.dispatchEvent(new Event('change', { bubbles: true })); }, v), sum = (v) => pg.$eval('#cfAmt', (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const form = async (b) => { await pg.click(b); await pg.waitForSelector('#cForm', { timeout: 6000 }).catch(() => { throw Error('форма не открылась: ' + JSON.stringify(pg.errs)); }); await wait(400); }, submit = () => pg.click('#cForm button[type=submit]'), shut = async () => { await pg.keyboard.press('Escape'); await wait(400); };
await up(pg); T('журнал открылся без ошибок', !pg.errs.length, pg.errs);

// форма: договор
await form('#cAddOut'); await setSel('#cfDesk', D(1)); await sum('123,45'); await pick('Постачальник Синій');
const ct = await until(() => pg.$eval('#cfCt', (e) => ({ v: e.value, n: e.options.length })));
T('договор подставлен, другие можно выбрать', ct && ct.v === 'c1' && ct.n === 3, ct); await pg.screenshot({ path: out + '/один-эс — договор в ордере.png' });
await submit(); await until(async () => /Ждёт отправки в один-эс/.test(await tx('#drawerBody'))); const card = await tx('#drawerBody');
T('карточка: договор и «ждёт отправки»', /Ждёт отправки в один-эс/.test(card) && /Договір 1/.test(card), card.slice(0, 400)); await pg.screenshot({ path: out + '/один-эс — карточка ордера.png' });
T('в базе договор и долг', await one("select o.contract_1c || ' ' || m.amt from public.cash_ops o join app_private.settle_mov m on m.doc = 'Касса:' || o.id where o.amount = 123.45") === 'c1 123.45', 0); await shut();
T('отметка в журнале', /Ждёт отправки в один-эс/.test(await tx('#cList')), await tx('#cList'));

// касса в один-эс
await form('#cAddOut'); await setSel('#cfDesk', D(2)); T('касса в один-эс: форма предупреждает', await until(async () => /Кассу ведёт один-эс/.test(await tx('#cf1c'))), await tx('#cf1c'));
await sum('5'); await pick('Постачальник Синій'); const k0 = await one('select count(*) from public.cash_ops'); await submit(); await until(async () => /пока ведётся в один-эс/.test(await tx('body'))); T('и не записывает', await one('select count(*) from public.cash_ops') === k0, 0); await shut();

// без договора
await form('#cAddOut'); await setSel('#cfDesk', D(1)); await sum('77'); await pick('Два договори'); await until(() => pg.$('#cfCt')); T('два договора: сам не выбрал', await pg.$eval('#cfCt', (e) => e.value) === '', 0);
ans = false; asked = []; await submit(); await wait(500); T('без договора переспрашивает', asked.some((x) => /Договор не выбран/.test(x)) && await one('select count(*) from public.cash_ops') === k0, asked); ans = true; await submit();
await until(async () => /Не ушёл в один-эс/.test(await tx('#drawerBody'))); T('карточка говорит, почему не ушёл', /не выбран договор/.test(await tx('#drawerBody')), await tx('#drawerBody'));
await pg.$eval('[data-x1-list]', (e) => e.click()); await until(() => pg.$('#x1Body .x1-it')); T('список: что поправить', /Поправить · 1/i.test(await tx('#x1Body')) && !(await pg.$('#x1Cfg')), await tx('#x1Body')); await shut(); await shut();
// магазин
await form('#cAddIn'); await setSel('#cfDesk', D(1)); await setSel('#cfKind', 'retail'); await until(() => pg.$('#cfShop')); await sum('900'); await setSel('#cfShop', 'w1'); await pg.screenshot({ path: out + '/один-эс — магазин в выручке.png' }); await submit();
await until(async () => await one("select count(*) from public.cash_ops where shop_1c = 'w1'") === '1'); T('выручка с магазином', await one("select counterparty_name from public.cash_ops where shop_1c = 'w1'") === 'ТТ Ромашка', 0); await wait(600);
T('записанный ордер: «Изменить» нет', !(await pg.$('#opEdit')), 0); await shut();
// подотчёт: подсказка по имени
await one("update public.cash_ops set counterparty_name = 'Інша Особа' where kind like 'accountable%' and onec_id is not null");  // раньше на это имя не выдавали, иначе сайт узнаёт человека сам
await one("insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name) values ('" + D(1) + "', now(), 'out', 'accountable', 60, 9004, 'Перевіркін Іван')");
await one("select public.t_cash(false, 'x1', now(), 'ОплатаПоставщику', 'k1', 'Справочник.Контрагенты:p1', 'c1', 123.45)"); await one("select public.t_move('hm2', now(), 'k2', 'k1', 88), app_private.onec_cash_sync(3000)");
await pg.reload(); await up(pg); await until(() => pg.$('#c1c')); T('над журналом видно, сколько поправить и сколько лишнего', /Поправить: 3/.test(await tx('#c1c')) && /лишнее в один-эс: 1/.test(await tx('#c1c')), await tx('#c1c'));
await pg.screenshot({ path: out + '/один-эс — журнал.png' }); await pg.click('#c1c'); await until(() => pg.$('[data-sug]')); await pg.screenshot({ path: out + '/один-эс — что поправить.png' });
await pg.click('[data-sug]'); await until(async () => await one("select count(*) from app_private.cash_1c_map where kind = 'person'") === '1'); T('подотчётное лицо подтвердили одной кнопкой', await one("select dst from app_private.cash_1c_map where kind = 'person'") === 'f1', 0);
await until(() => pg.$('[data-link]')); T('лишний документ: сайт нашёл свой ордер на ту же сумму', /Это он: РКО-/.test(await tx('#x1Body')), await tx('#x1Body')); await pg.click('[data-link]'); await until(async () => await one("select count(*) from app_private.cash_1c where uid = 'x1'") === '1'); T('связали', await one("select count(*) from app_private.cash_1c where uid = 'x1' and acked = ver") === '1', 0); await shut();
// перемещение, которое уже пришло
await form('#cAddOut'); await setSel('#cfDesk', D(2)); await setSel('#cfKind', 'to_desk'); await setSel('#cfTo', D(1)); await sum('88'); ans = false; asked = []; const k1 = await one('select count(*) from public.cash_ops'); await submit(); await until(async () => asked.some((x) => /уже пришла из один-эс/.test(x)));
T('такая же передача уже пришла: спрашивает, не пишет', asked.some((x) => /уже пришла из один-эс/.test(x)) && await one('select count(*) from public.cash_ops') === k1, asked); ans = true; await shut();
T('у кассира ошибок страницы нет', !pg.errs.length, pg.errs); const badRpc = S.log.filter((x) => x.s > 299 && !/desk_1c|transfer_in_1c/.test(x.b) && !(/^cash_(wait|day)$/.test(x.f) && /does not exist/.test(x.b))); T('ни один запрос не упал', !badRpc.length, badRpc.slice(0, 5));
// владелец, телефон, украинский
const ow = await S.open('a1'); await up(ow); ow.on('dialog', (d) => d.accept()); await until(() => ow.$('#c1c')); T('владелец видит, что отправка выключена', /отправка выключена/.test(await tx('#c1c', ow)), await tx('#c1c', ow));
await ow.click('#c1c'); await ow.waitForSelector('#x1Cfg'); await ow.type('#x1Cfg [name=base]', 'КОПИЯ'); await ow.click('#x1Cfg [name=send]'); await ow.click('#x1Cfg button'); await until(async () => await one('select send from app_private.cash_1c_cfg') === 't'); T('владелец включает отправку для названной базы', await one("select send || ' ' || base from app_private.cash_1c_cfg") === 'true КОПИЯ', 0); await wait(500); await ow.screenshot({ path: out + '/один-эс — у владельца.png' });
await one("update public.app_users set lang = 'uk' where user_id::text like '%a3'"); const ph = await S.open('a3', { w: 390, h: 780, mobile: true, lang: 'uk' }); await ph.bringToFront(); await up(ph); await until(() => ph.$('#c1c')); T('телефон, украинский: страница не шире экрана', await ph.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && /Один-ес/.test(await tx('#c1c', ph)), await tx('#c1c', ph)); await ph.click('#c1c'); await until(() => ph.$('#x1Body .x1-it')); await wait(400); await ph.screenshot({ path: out + '/один-эс — телефон.png' });
T('в списке нет русских слов сайта', !/Поправить|Открыть ордер|Принять в кассу/.test(await tx('#x1Body', ph)), await tx('#x1Body', ph)); T('ошибок страницы нет', !ow.errs.length && !ph.errs.length, [ow.errs, ph.errs]);
console.log(`Итог: ${n - bad} из ${n}`); await br.close(); S.stop(); process.exit(bad ? 1 : 0);
