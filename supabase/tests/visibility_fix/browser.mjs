// Сайт из этой ветки + копия базы с выдуманными данными (seed.sql). BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from './site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR), br = await launch(), S = await site({ root, db, br }); let bad = 0, n = 0;
const T = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got))); };
const until = async (f, ms = 9000) => { const t0 = Date.now(); for (;;) { const v = await f().catch(() => null); if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const U = { w1: 'b1', w2: 'b2', f1: 'c1', f2: 'c2', d1: 'e1' }, day = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
const milk = async (u, see) => {
  const pg = await S.open(U[u], { hash: '#/milk' }), who = see ? 'с правом' : 'без права', txt = (s) => pg.$eval(s, (e) => e.innerText);
  await pg.waitForSelector('#mk-tab', { timeout: 20000 }); await pg.select('#mk-tab', '-2'); await until(async () => /ПМ-000002/.test(await txt('#mk-view')));
  const v = await txt('#mk-view'); T(`молоко, ${who}: в списке «Аннулировано»`, /Аннулировано/.test(v), v); T(`молоко, ${who}: причина в списке`, /причина секрет/.test(v) === see, v);
  T(`молоко, ${who}: в итоге только действующая накладная`, /100,000? кг|100 кг/.test(v.split('\n')[0]) && /1[\s\u00a0]000/.test(v.split('\n')[0]) && !/8[\s\u00a0]000/.test(v.split('\n')[0]), v.split('\n')[0]);
  await pg.screenshot({ path: `${out}/молоко — ${who}.png` });
  await pg.evaluate(() => [...document.querySelectorAll('#mk-view .mk-row')].find((e) => /ПМ-000002/.test(e.innerText)).click()); await until(async () => /Аннулирована/.test(await txt('#drawer')));
  const c = await txt('#drawer'); T(`молоко, ${who}: в карточке «Аннулирована», ${see ? 'причина есть' : 'причины нет, без «null»'}`, /Аннулирована/.test(c) && /причина секрет/.test(c) === see && !/null|undefined|true/.test(c), c); T(`молоко, ${who}: второй раз аннулировать нельзя`, !(await pg.$('#drawer [data-do=dvoid]')), 0);
  T(`молоко, ${who}: ошибок на странице нет`, !pg.errs.length, pg.errs); await pg.close();
};
const load = async (u, who, chk) => {
  const pg = await S.open(U[u], { hash: '#/fleet' }), txt = () => pg.$eval('.fl-ldbody', (e) => e.innerText);
  if (!(await until(async () => pg.evaluate(() => { const b = [...document.querySelectorAll('.fl-tabs button')].find((x) => /Погрузка/.test(x.innerText)); if (b) b.click(); return !!b; })))) { T(`погрузка, ${who}: вкладка есть`, false, await pg.$eval('body', (e) => e.innerText.slice(0, 400))); return; }
  await pg.waitForSelector('[data-ld=day]'); await pg.$eval('[data-ld=day]', (e) => { e.value = '2026-12-23'; e.dispatchEvent(new Event('change', { bubbles: true })); }); await until(async () => /В-1/.test(await txt()));
  await chk(await txt(), pg); await pg.screenshot({ path: `${out}/погрузка — ${who}.png` }); T(`погрузка, ${who}: ошибок на странице нет`, !pg.errs.length, pg.errs);
  await pg.select('[data-ld=route]', '2'); await until(async () => /Е-1|нет/.test(await txt())); const e = await txt(); await pg.close(); return e;
};
await Promise.all([
  milk('w1', true), milk('w2', false),
  load('f1', 'все права', async (t) => { T('погрузка, все права: пять документов, без строки о закрытых', ['Р-1', 'Р-2', 'П-1', 'П-2', 'В-1'].every((x) => t.includes(x)) && !/нет доступа/.test(t), t); }).then((e) => T('погрузка: пустая сумма документа показана «?», лист открылся', /Е-1/.test(e) && /\?/.test(e) && !/NaN|null/.test(e), e)),
  load('f2', 'узкие права', async (t, pg) => {
    T('погрузка, узкие права: закрытых нет, есть их число', !/Р-1|Р-2|П-2/.test(t) && /П-1/.test(t) && /нет доступа: 3\. Их товаров и веса здесь нет/.test(t), t);
    const pr = await pg.evaluate(() => { let h = ''; window.open = () => ({ document: { write: (x) => { h = x; }, close() {} } }); document.querySelector('.fl-print').click(); return h; }); T('погрузка: предупреждение попадает и в печать', /нет доступа: 3/.test(pr), pr.slice(0, 300));
  })]);
const errs = S.log.filter((x) => x.s > 299 && /^(milk|fleet)/.test(x.f) && !/forbidden/.test(x.b)); T('сервер не отвечал ошибками', !errs.length, errs.slice(0, 3));
console.log('ИТОГ: ' + (bad ? `FAIL ${bad} из ${n}` : `все ${n} проверок прошли`)); await br.close(); S.stop(); process.exit(bad ? 1 : 0);
