// Ордера из двух мест: ввод в кассу один-эс, ожидание, слияние, вопрос, разъединение, удаление. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0;
const T = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 9000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const D2 = '00000000-0000-0000-0000-00000000d002';
const doc = (no, kind, amt, who, vo) => one(`insert into public.onec_raw(meta,id,kind,data,doc_at) values ('Документ.${kind === 'in' ? 'Приходный' : 'Расходный'}КассовыйОрдер','${no}','doc','${JSON.stringify({ 'Касса': 'Справочник.Кассы:k2', 'СуммаДокумента': amt, 'Номер': no, 'ВидОперации': 'x:' + vo, 'Контрагент': who })}', now() - interval '3 minutes'); select app_private.onec_cash_sync()`);
await doc('М0', 'in', 5, 'Справочник.Склады:w1', 'РозничнаяВыручка');
const pg = await S.open('a3', { w: 1600, h: 860 }), K = pg.keyboard; pg.on('dialog', (d) => d.accept()); await until(() => pg.$('#cGrid tr[data-op]'), 15000); await wait(500);
const msg = () => pg.$eval('#cfMsg', (e) => e.innerText), txt = (s) => pg.$eval(s, (e) => e.innerText.replace(/\s+/g, ' ').trim()), shot = (n, p = pg) => p.screenshot({ path: `${out}/два места — ${n}.png` });
const list = (s) => pg.$$eval(s, (L) => L.map((e) => e.innerText.replace(/\s+/g, ' ').trim())), close = async () => { await pg.evaluate(() => { const b = document.querySelector('[data-act="close"]'); if (b) b.click(); }); await wait(350); };
const put = (s, v) => pg.evaluate((s, v) => { const e = document.querySelector(s); e.value = v; for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); }, s, v);
const reload = async () => { await pg.evaluate(() => { const s = document.querySelector('#cPer'); s.dispatchEvent(new Event('change', { bubbles: true })); }); await wait(900); };
T('колонка «Источник» видна рядом с номером', (await pg.$$eval('#cGrid th', (L) => L.map((e) => e.dataset.k))).join().includes('no,src'), 0);
T('ордер из один-эс помечен «1С»', (await list('#cGrid tr[data-op] td[data-k="src"]')).includes('1С'), await list('#cGrid tr[data-op] td[data-k="src"]'));
// строка в кассу, которую ведёт один-эс
const line = async (sum, q, pick) => {
  await K.press('Insert'); await wait(150); await K.press('Escape'); await wait(100); const cell = async (k) => { await tap(`#cfBody tr[data-dr]:last-child td[data-k="${k}"]`); await wait(150); };
  await cell('desk'); await K.type('Північ'); await wait(200); await K.press('Enter'); await wait(150); await K.press('Escape'); await wait(100);
  await cell('sum'); await K.type(String(sum)); await K.press('Enter'); await wait(200); if (!(await pg.$('.cf-pop'))) { await K.press('Escape'); await cell('who'); }
  await K.type(q); await until(async () => (await pg.$eval('.cf-pop', (e) => e.innerText)).includes(pick)); await K.press('Enter'); await wait(500); await K.press('Escape'); await wait(150);
};
const tap = async (s) => { for (let i = 0; ; i++) { try { return await (await pg.$(s)).click(); } catch (e) { if (i > 4) throw e; await wait(200); } } };  // строка могла перерисоваться между поиском и щелчком
const bal0 = await one(`select app_private.cash_balance('${D2}')`), n0 = await one('select count(*) from public.cash_ops');
await line(640, 'ромаш', 'ТТ Ромашка'); await tap('#cfBody tr[data-dr] td[data-k="no"]'); await wait(150); T('сказано, что ордер будет ждать один-эс', /ведёт один-эс.*сольётся/.test(await msg()), [await msg(), await list('#cfBody tr td')]); await shot('1 строка в кассу один-эс');
await pg.click('#cfBar [data-cf-b="post"]'); await until(async () => /Записано: 1/.test(await msg())); T('записано и ждёт', /Ждут один-эс: 1, уже слились с такими же: 0/.test(await msg()), await msg());
await until(() => pg.$('#cwBody tr[data-wt]')); T('ждущий ордер отдельно, с пометкой «Адонай» и «ждёт 1С»', /Адонай/.test(await txt('#cwBody tr[data-wt] td[data-k="src"]')) && /ждёт 1С/.test(await txt('#cwBody tr[data-wt] td[data-k="bal"]')) && /Ждут один-эс: 1.*640,00.*в остаток не входят/.test(await txt('#cwBody .cw-h')), await list('#cwBody tr'));
T('остаток и журнал не изменились', await one(`select app_private.cash_balance('${D2}')`) === bal0 && await one('select count(*) from public.cash_ops') === n0, 0); await shot('2 ждёт один-эс');
await doc('М1', 'in', 640, 'Справочник.Склады:w1', 'РозничнаяВыручка'); await reload(); await until(async () => !(await pg.$('#cwBody')));
const op = await one("select id from public.cash_ops where onec_no='М1'"); T('пришёл из один-эс: строка одна, «1С + Адонай»', !(await pg.$('#cwBody')) && await txt(`#cGrid tr[data-op="${op}"] td[data-k="src"]`) === '1С + Адонай', await list('#cGrid td[data-k="src"]')); await shot('3 слились');
await tap(`#cGrid tr[data-op="${op}"] td[data-k="no"]`); await until(() => pg.$('#cwPair')); T('в ордере видно, кто внёс на сайте', /Внесён в двух местах.*Касирка/.test(await txt('#cwPair')), 0); await shot('4 карточка слитого');
await pg.click('#cwSplit'); await until(() => pg.$('#cwBody tr[data-wt]')); T('«Разъединить»: ордер один-эс на месте, наш снова ждёт', await txt(`#cGrid tr[data-op="${op}"] td[data-k="src"]`) === '1С' && !!(await pg.$('#cwBody tr[data-wt]')), await list('#cGrid td[data-k="src"]'));
// удалить: зачёркнуто
await wait(400); await tap('#cwBody tr[data-wt] td[data-k="who"]'); await until(() => pg.$('#cwDel')); await shot('5 карточка ждущего'); await pg.click('#cwDel'); await until(() => pg.$('#cwBody tr.cw-x')); T('удалённая строка осталась, видно кто удалил', /удалена .*Касирка/.test(await txt('#cwBody tr.cw-x td[data-k="note"]')) && (await pg.$eval('#cwBody tr.cw-x td[data-k="who"]', (e) => e.offsetWidth ? getComputedStyle(e).textDecorationLine : 'нет вида')) !== 'none', await list('#cwBody tr')); await shot('6 удалена');
// похожих несколько
await doc('П1', 'out', 400, 'Справочник.Контрагенты:p1', 'ОплатаПоставщику'); await doc('П2', 'out', 400, 'Справочник.Контрагенты:p1', 'ОплатаПоставщику');
await line(-400, 'синій', 'Синій'); await pg.click('#cfBar [data-cf-b="post"]'); await until(() => pg.$('#cwBody tr.cw-ask')); T('одинаковых два: сайт просит выбрать', /нужен выбор: 1/.test(await txt('#cwBody .cw-h')) && /выберите свой/.test(await txt('#cwBody tr.cw-ask td[data-k="note"]')), await list('#cwBody tr'));
await wait(300); await tap('#cwBody tr.cw-ask td[data-k="who"]'); await until(() => pg.$('[data-pick]')); T('показаны оба ордера и «Ни один из них»', (await pg.$$('[data-pick]')).length === 2 && /Ни один из них/.test(await txt('#cwNone')), 0); await shot('7 какой из них');
await tap('[data-pick]'); await until(async () => !(await pg.$('#cwBody tr.cw-ask'))); T('выбран один, второй остался просто «1С»', (await list('#cGrid tr[data-op] td[data-k="src"]')).filter((x) => x === '1С + Адонай').length === 1 && await one("select count(*) from public.cash_ops where onec_no in ('П1','П2') and cancelled_at is null") === '2', await list('#cGrid td[data-k="src"]'));
// копировать ордер один-эс с магазином без карточки
await wait(300); await tap(`#cGrid tr[data-op="${op}"] td[data-k="no"]`); await until(() => pg.$('#opCopy')); await wait(700); await pg.click('#opCopy'); await wait(500); await K.press('Escape'); await wait(200);
T('копия ордера один-эс: магазин и касса подставились', await txt('#cfBody tr[data-dr] td[data-k="who"]') === 'ТТ Ромашка' && await txt('#cfBody tr[data-dr] td[data-k="desk"]') === 'Каса Північ', await list('#cfBody tr td')); await pg.click('#cfBar [data-cf-b="post"]'); await until(async () => /Записано: 1/.test(await msg())); await wait(500);
T('копия ждёт свой ордер, со своим образцом не сливается', !!(await pg.$('#cwBody tr[data-wt]:not(.cw-x)')), await list('#cwBody tr'));
// большое окно «+ Расход»
await pg.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Расход$/.test(b.innerText.trim())).click()); await until(() => pg.$('#cForm')); await wait(400);
await pg.evaluate((d) => { const e = document.querySelector('#cfDesk'); if (e) { e.value = d; e.dispatchEvent(new Event('change', { bubbles: true })); } }, D2); await pg.evaluate(() => { const k = document.querySelector('#cfKind'); k.value = 'supplier'; k.dispatchEvent(new Event('change', { bubbles: true })); });
await put('#cfAmt', '77'); await put('#cfWho', 'Дворник'); await wait(300); await pg.evaluate(() => document.querySelector('#cForm').requestSubmit()); await until(async () => (await one("select count(*) from app_private.cash_wait where amount = 77")) === '1');
T('окно «+ Расход» в кассу один-эс: тоже ждёт', await one("select counterparty_name || direction from app_private.cash_wait where amount = 77") === 'Дворникout', await txt('body').then((x) => x.slice(-300))); await wait(500); await close();
// отбор, просмотр, телефон, язык
await put('#cQ', 'Синій'); await until(async () => /снимите отбор/.test(await txt('#cwBody .cw-h'))); T('при отборе строки ожидания свёрнуты, счёт виден', /снимите отбор/.test(await txt('#cwBody .cw-h')) && !(await pg.$('#cwBody tr[data-wt]')), await list('#cwBody tr'));
const v = await S.open('a5', { w: 1440, h: 800 }); await until(() => v.$('#cwBody tr[data-wt]')); await v.click('#cwBody tr[data-wt]:not(.cw-x) td[data-k="who"]'); await until(() => v.$('#cwBox')); T('смотрящий: видит, кнопок изменения нет', !(await v.$('#cwDel')) && !(await v.$('[data-pick]')) && !(await v.$('#cwNone')), 0);
const m = await S.open('a3', { w: 390, h: 844, mobile: true }); await until(() => m.$('#cwBody tr[data-wt]')); await wait(400); await shot('8 телефон', m); await m.evaluate(() => document.querySelector('#cwBody tr[data-wt]:not(.cw-x) td[data-k="who"]').click()); await until(() => m.$('#cwBox')); await wait(400); T('телефон: карточка открывается', !!(await m.$('#cwCopy')), 0); await shot('9 телефон, карточка', m);
T('телефон: страница не шире экрана', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 0);
await one("update public.app_users set lang = 'uk' where user_id::text like '%a3'"); const uk = await S.open('a3', { w: 1440, h: 800, lang: 'uk' }); const ukT = () => uk.$eval('#cwBody', (e) => e.innerText).catch(() => ''); await until(async () => /Чекають на один-ес/.test(await ukT())); T('украинский', /Чекають на один-ес/.test(await ukT()), [await ukT(), uk.errs]); await one("update public.app_users set lang = 'ru' where user_id::text like '%a3'");
// список ожидания не ответил — журнал всё равно работает
await one('alter function public.cash_wait(jsonb) rename to cash_wait_off'); const f = await S.open('a3', { w: 1440, h: 800 }); await until(() => f.$('#cGrid tr[data-op]')); T('без списка ожидания журнал работает', !!(await f.$('#cGrid tr[data-op]')), 0); await one('alter function public.cash_wait_off(jsonb) rename to cash_wait');
const E = [pg, v, m, uk, f].flatMap((p) => p.errs || []); T('ошибок на страницах нет', !E.length, E.slice(0, 4));
console.log('ИТОГО', bad ? 'FAIL ' + bad : 'PASS'); await br.close(); S.stop(); process.exit(bad ? 1 : 0);
