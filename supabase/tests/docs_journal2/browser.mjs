// Вторая часть журналов в браузере. BR=... node browser.mjs <корень> <база <имя>_ui из run.sh> <снимки>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR), br = await launch(), S = await site({ root, db, br });
let bad = 0, n = 0;
const T = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got ?? null).slice(0, 700))); };
const until = async (f, ms = 8000) => { const t0 = Date.now(); for (;;) { let v; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const txt = (p, s) => p.$eval(s, (e) => e.innerText).catch(() => ''), clk = (p, s) => p.evaluate((q) => { const e = document.querySelector(q); if (!e) throw Error('нет ' + q); e.click(); }, s);
const ids = (p) => p.$$eval('#djG tr[data-id]', (L) => L.map((e) => e.dataset.id.split(':')[1]).join());
const still = async (p) => { await wait(150); await until(() => p.evaluate(() => { const l = document.querySelector('#djList'); return l && !l.classList.contains('dj-busy') && l.querySelector('#djG'); })); await wait(120); };
const start = async (u, h, o) => { const p = await S.open(u, o); await until(() => p.$('.nav-item, .tabbar, #main > *'), 15000); await wait(500); await p.evaluate((x) => { location.hash = x; }, h); await until(() => p.$('#djT')); await still(p); await p.select('#djPer', 'month'); await still(p); return p; };
const kind = async (p, k) => { await clk(p, `.dj-kinds [data-k="${k}"]`); await still(p); };
const open = async (p, id, no) => { await p.evaluate((i) => document.querySelector(`#djG tr[data-id$=":${i}"] td[data-k="no"]`).click(), id); await clk(p, '#djBar [data-b="open"]'); await until(async () => (await txt(p, '#drawerBody')).includes(no)); return txt(p, '#drawerBody'); };
const shut = async (p) => { await clk(p, '[data-act="close"]'); await wait(400); };

const p = await start('a1', '#/spend/docs');
T('«Заявки на расходы»: вкладка «Из один-эс»', /Из один-эс/.test(await txt(p, '#rView')) && await ids(p) === 'Q03,Q02,Q01', [await txt(p, '#rView'), await ids(p)]);
let v = await txt(p, '#djG'); T('в строке: дата расхода, подразделение, получатель', /28\.12/.test(v) && /ГП/.test(v) && /Водій Степан/.test(v) && !/0001|null/.test(v), v);
await p.screenshot({ path: out + '/заявки один-эс.png' });
let d = await open(p, 'Q01', 'ЗР-1'); T('карточка заявки: без долга, складов и учёта', /Дата расхода/.test(d) && /28\.12\.2026/.test(d) && /Подготовлен/.test(d) && !/Расчёты по договору|Склад:|Отразить|undefined|null/.test(d), d); await p.screenshot({ path: out + '/заявка один-эс.png' }); await shut(p);
await kind(p, 'advance'); T('авансовые отчёты', await ids(p) === 'V01' && /Подотчётное лицо/.test(await txt(p, '#djG')), await txt(p, '#djG')); d = await open(p, 'V01', 'АО-1'); T('отчёт: человек и на что потрачено', /Водій Степан/.test(d) && /паливо/.test(d) && !/undefined|null/.test(d), d); await shut(p);
await p.evaluate(() => [...document.querySelectorAll('#rView button')].find((b) => /^Заявки$/.test(b.innerText.trim())).click()); await until(() => p.$('#rTabs button')); T('назад к заявкам сайта', !(await p.$('#djT')) && !!(await p.$('#rTabs')));
await p.evaluate(() => { location.hash = '#/transfers'; }); await until(() => p.$('.dj-kinds [data-k="writeoff"]')); await still(p); await p.select('#djPer', 'month'); await still(p);
T('перемещения прежние: откуда и куда', /Откуда[\s\S]*Куда/.test(await txt(p, '#djG')), await txt(p, '#djG'));
for (const [k, id, no, re] of [['writeoff', 'W01', 'СП-1', /Списание товаров/], ['gain', 'G01', 'ОП-1', /Оприходование товаров/], ['count', 'I01', 'ИН-1', /Инвентаризация товаров/], ['prod', 'P01', 'ВП-1', /Выпуск продукции за смену/]]) {
  await kind(p, k); const L = await ids(p), h = await txt(p, '#djT'), g = await txt(p, '#djG'); T(`${k}: журнал`, L.split(',').includes(id) && re.test(h) && !/Откуда/.test(g), [L, h]);
  d = await open(p, id, no); T(`${k}: карточка`, re.test(d) && !/Расчёты по договору|Контрагент|Договор:|undefined|null/.test(d) && !(k === 'count' && /Не проведен/.test(d)) && (k === 'gain' || /Сир тестовий/.test(d)), d); if (k === 'writeoff' || k === 'prod') await p.screenshot({ path: `${out}/${no}.png` }); await shut(p);
}
await kind(p, 'writeoff'); await p.screenshot({ path: out + '/списания.png' });
await p.evaluate(() => { location.hash = '#/sales'; }); await until(() => p.$('.dj-kinds [data-k="invoice"]')); await kind(p, 'invoice'); await p.select('#djPer', 'month'); await still(p); T('счета покупателям', await ids(p) === 'C01' && !/Не проведён/.test(await p.$eval('#djG', (e) => e.innerHTML)), await ids(p));
T('ошибок на странице нет', !p.errs.length, p.errs);
const w = await start('e1', '#/transfers'); T('кладовщик: только его виды и склад', (await txt(w, '.dj-kinds')).replace(/\s+/g, ' ').trim() === 'Списания Инвентаризации Выпуск продукции' && await ids(w) === 'W01', [await txt(w, '.dj-kinds'), await ids(w)]);
T('цен и сумм кладовщик не видит', !/386|77,31/.test(await txt(w, '#djG')) && !/386|77,31|Всего/.test(await open(w, 'W01', 'СП-1')), await txt(w, '#drawerBody')); await w.screenshot({ path: out + '/кладовщик, списание.png' }); T('ошибок у кладовщика нет', !w.errs.length, w.errs);
const m = await start('a1', '#/spend/docs', { w: 390, h: 844, mobile: true }); T('телефон: страница не шире экрана', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await m.screenshot({ path: out + '/заявки один-эс, телефон.png' });
console.log(bad ? `ИТОГ: FAIL ${bad} из ${n}` : `ИТОГ: все ${n} проверок прошли`); await br.close(); S.stop(); process.exit(bad ? 1 : 0);
