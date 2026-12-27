// Сайт из этой ветки + копия базы с миграцией и выдуманными данными (seed.sql). BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from './site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR), br = await launch(), S = await site({ root, db, br }); let bad = 0, n = 0;
const T = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got))); };
const until = async (f, ms = 9000) => { const t0 = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const U = { w1: 'b1', w2: 'b2', f1: 'c1', f2: 'c2', d1: 'e1' }, day = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
const milk = async (u, see) => {
  const pg = await S.open(U[u], { hash: '#/milk' }), who = see ? 'с правом' : 'без права', txt = (s) => pg.$eval(s, (e) => e.innerText);
  await pg.waitForSelector('#mk-tab', { timeout: 20000 }); await pg.select('#mk-tab', '-2'); await until(async () => /ПМ-000002/.test(await txt('#mk-view')));
  const v = await txt('#mk-view'); T(`молоко, ${who}: в списке «аннулирована»`, /аннулирована/.test(v), v); T(`молоко, ${who}: причины в списке нет (она в карточке)`, !/причина секрет/.test(v), v);
  T(`молоко, ${who}: в итоге только действующая накладная`, /100,000? кг|100 кг/.test(v.split('\n')[0]) && /1[\s\u00a0]000/.test(v.split('\n')[0]) && !/8[\s\u00a0]000/.test(v.split('\n')[0]), v.split('\n')[0]);
  await pg.screenshot({ path: `${out}/молоко — ${who}.png` });
  await pg.evaluate(() => [...document.querySelectorAll('#mk-view [data-doc]')].find((e) => /ПМ-000002/.test(e.innerText)).click()); await until(async () => /Аннулирована/.test(await txt('#drawer')));
  const c = await txt('#drawer'); T(`молоко, ${who}: в карточке «Аннулирована», ${see ? 'причина есть' : 'причины нет, без «null»'}`, /Аннулирована/.test(c) && /причина секрет/.test(c) === see && !/null|undefined|true/.test(c), c); T(`молоко, ${who}: второй раз аннулировать нельзя`, !(await pg.$('#drawer [data-do=dvoid]')), 0);
  T(`молоко, ${who}: ошибок на странице нет`, !pg.errs.length, pg.errs); await pg.close();
};
const load = async (u, who, chk) => {
  const pg = await S.open(U[u], { hash: '#/fleet' }), txt = () => pg.$eval('.fl-ldbody', (e) => e.innerText);
  if (!(await until(async () => pg.evaluate(() => { const b = [...document.querySelectorAll('.fl-tabs button')].find((x) => /Погрузка/.test(x.innerText)); if (b) b.click(); return !!b; }), 25000))) { T(`погрузка, ${who}: вкладка есть`, false, await pg.$eval('body', (e) => e.innerText.slice(0, 400))); return; }
  await pg.waitForSelector('[data-ld=day]'); await pg.$eval('[data-ld=day]', (e) => { e.value = '2026-12-23'; e.dispatchEvent(new Event('change', { bubbles: true })); }); await until(async () => /В-1/.test(await txt()));
  await chk(await txt(), pg); await pg.screenshot({ path: `${out}/погрузка — ${who}.png` }); T(`погрузка, ${who}: ошибок на странице нет`, !pg.errs.length, pg.errs);
  await pg.select('[data-ld=route]', '2'); await until(async () => /Е-1|нет/.test(await txt())); const e = await txt(); await pg.close(); return e;
};
// молоко, «Сверка с один-эс»: «Расхождений нет» — только когда сверка действительно прошла
const check = async (h, name, want) => {
  const pg = await S.open('b1', { hash: '#/milk' }), R = { rows: [], open: 0, checked_at: null }; if (h) R.health = h; pg.patch = { milk_check: R };
  await pg.waitForSelector('#mk-tab option[value="-4"]', { timeout: 20000 }); await pg.select('#mk-tab', '-4'); await until(async () => !/Загрузка/.test(await pg.$eval('#mk-view', (e) => e.innerText))); await wait(200);
  const v = await pg.$eval('#mk-view', (e) => e.innerText); T(`молоко, сверка: ${name}`, /Расхождений с один-эс нет/.test(v) === want && /нельзя считать пройденной/.test(v) === !want, v);
  if (!h) await pg.screenshot({ path: `${out}/молоко — сверка не ответила.png` }); T(`молоко, сверка (${name}): ошибок на странице нет`, !pg.errs.length, pg.errs); await pg.close();
};
// касса, отбор «Контрагент»
const cash = async () => {
  const pg = await S.open('a2', { hash: '#/cash' }); await pg.waitForSelector('#cFlt [data-fq="cp"]', { timeout: 20000 }); await until(async () => pg.evaluate(() => { if (!document.querySelector('.fpick-list')) document.querySelector('#cFlt [data-fq="cp"]').click(); return /Свій постачальник/.test((document.querySelector('.fpick-list') || {}).innerText || ''); }));
  const L = () => pg.$eval('.fpick-list', (e) => e.innerText); const v = await L();
  const all = !!(await S.psql("select to_regprocedure('app_private.cash_pur_text(bigint,text)')")).o;  // касса одной версией: контрагенты общие (Оля, 24.12.2026)
  T('касса, кассир: в отборе свои', /Свій постачальник/.test(v) && /Отримувач свій/.test(v) && /Точка своя/.test(v), v);
  if (all) T('касса, кассир: контрагенты все, чужих получателей и точек нет', /Чужий постачальник/.test(v) && !/Отримувач чужий|Точка чужа/.test(v), v); else T('касса, кассир: чужих в отборе нет', !/уж(ий|а)|44444444/.test(v), v);
  await pg.screenshot({ path: `${out}/касса — отбор контрагента.png` });
  await pg.type('#cPickQ', all ? 'Отримувач чуж' : 'чуж'); await until(async () => /Ничего не найдено/.test(await L())); T('касса, кассир: чужой получатель не находится', /Ничего не найдено/.test(await L()), await L());
  await pg.$eval('#cPickQ', (e) => { e.value = ''; }); await pg.type('#cPickQ', 'Свій'); await until(async () => (await pg.$$('.fpick-list [data-i]')).length === 1); await pg.click('.fpick-list [data-i]');
  T('касса, кассир: отбор по своему ставится', !!(await until(async () => /Свій постачальник/.test(await pg.$eval('#cFlt', (e) => e.innerText))))); T('касса, кассир: ошибок на странице нет', !pg.errs.length, pg.errs); await pg.close();
};
// путевой лист с накладной без суммы: смену открывает водитель. База свежая (только seed.sql), не та, где шёл run.py
const trip = async () => {
  const st = await S.psql(`begin; set local role authenticated; select set_config('request.jwt.claims','{"sub":"${'00000000-0000-0000-0000-0000000000e1'}","role":"authenticated"}',true), set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true); select public.fleet_shift_start('{"route_id":3}'::jsonb)->>'no'; commit;`); T('рейсы: водитель открыл смену', !st.c, st.e);
  const pg = await S.open('c1', { hash: '#/trips' }); await pg.waitForSelector('[data-sh]', { timeout: 20000 }); await pg.$eval('[data-sh]', (e) => e.click()); await pg.waitForSelector('#drawerBody .tr-load', { timeout: 9000 });
  await pg.$eval('#drawerBody .tr-load', (e) => { e.open = true; }); const v = await pg.$eval('#drawerBody .tr-load', (e) => e.innerText);
  T('рейсы: накладная без суммы показана знаком «?»', /Т-1[\s\S]*?\?[\s\S]*?Т-2/.test(v) && /250/.test(v) && !/NaN/.test(v), v); T('рейсы: все три накладные видны', ['Т-1', 'Т-2', 'Т-3'].every((x) => v.includes(x)), v);
  await pg.screenshot({ path: `${out}/рейс — накладная без суммы.png` }); T('рейсы: ошибок на странице нет', !pg.errs.length, pg.errs); await pg.close();
};
await Promise.all([
  check(null, 'нет ответа о сверке — «Расхождений нет» не пишем', false), check({ state: 'ok' }, 'сверка прошла — «Расхождений нет»', true), check({ state: 'stale', reasons: ['давно'] }, 'сверка устарела — предупреждение', false), cash(), trip(),
  milk('w1', true), milk('w2', false),
  load('f1', 'все права', async (t) => { T('погрузка, все права: пять документов, без строки о закрытых', ['Р-1', 'Р-2', 'П-1', 'П-2', 'В-1'].every((x) => t.includes(x)) && !/нет доступа/.test(t), t); }).then((e) => T('погрузка: пустая сумма документа показана «?», лист открылся', /Е-1/.test(e) && /\?/.test(e) && !/NaN|null/.test(e), e)),
  load('f2', 'узкие права', async (t, pg) => {
    T('погрузка, узкие права: закрытых нет, есть их число', !/Р-1|Р-2|П-2/.test(t) && /П-1/.test(t) && /нет доступа: 3\. Их товаров и веса здесь нет/.test(t), t);
    const pr = await pg.evaluate(() => { let h = ''; window.open = () => ({ document: { write: (x) => { h = x; }, close() {} } }); document.querySelector('.fl-print').click(); return h; }); T('погрузка: предупреждение попадает и в печать', /нет доступа: 3/.test(pr), pr.slice(0, 300));
  })]);
const errs = S.log.filter((x) => x.s > 299 && /^(milk|fleet|cash)/.test(x.f) && !/forbidden/.test(x.b) && !(x.f === 'cash_wait' && /does not exist/.test(x.b))); T('сервер не отвечал ошибками', !errs.length, errs.slice(0, 3));
console.log('ИТОГ: ' + (bad ? `FAIL ${bad} из ${n}` : `все ${n} проверок прошли`)); await br.close(); S.stop(); process.exit(bad ? 1 : 0);
