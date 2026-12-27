// Обход всей кассы на выдуманных данных: карточка ордера, печать, фото, подпись, отмена, правка, перемещение, книга, отчёты, права, телефон.
// BR=<модуль launch, wait> node walk.mjs <корень> <база> <папка снимков>
import fs from 'node:fs'; import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0, n = 0;
const T = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 9000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch { /* ещё рисуется */ } if (v || Date.now() - t0 > ms) return v; await wait(100); } };
const shot = (nm, p) => p.screenshot({ path: `${out}/обход — ${nm}.png` }).catch(() => {});
const text = (p, s) => p.$eval(s, (e) => e.innerText).catch(() => ''), body = (p) => text(p, '#drawerBody'), shown = (p) => p.$('#drawer.show');
const close = async (p) => { for (let i = 0; i < 4 && await shown(p); i++) { await p.evaluate(() => { const b = document.querySelector('[data-act="close"]'); if (b) b.click(); }); await wait(350); } };  // из карточки «провалились» глубже: закрываем по одной
const go = async (p, h) => { await p.evaluate((x) => { location.hash = x; }, h); await wait(500); };
const all = (p) => p.evaluate(() => { const s = document.querySelector('#cPer'); s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true })); });
const openOp = async (p, id) => { await until(() => p.$(`#cGrid tr[data-op="${id}"]`)); for (let i = 0; i < 4 && !(await shown(p)); i++) { await p.click(`#cGrid tr[data-op="${id}"] td[data-k="no"]`).catch(() => {}); await until(() => shown(p), 1500); } await wait(350); };
// печать: окно настоящее, само окошко печати подменяем счётчиком
const prn = (p) => p.evaluate(() => { const o = window.open; window.__pr = 0; window.open = (...a) => { const w = o.apply(window, a); if (w) { w.print = () => { window.__pr++; }; window.__pw = w; } return w; }; });
const paper = (p) => p.evaluate(() => { const w = window.__pw; if (!w || !w.document.body) return null; const td = w.document.querySelector('td'), cs = td && w.getComputedStyle(td); return { n: window.__pr, txt: w.document.body.textContent, bd: cs && cs.borderTopWidth, font: w.getComputedStyle(w.document.body).fontSize }; });
const dlg = []; const say = (p) => p.on('dialog', (d) => { dlg.push(d.message()); d.accept(d.type() === 'prompt' ? 'проверка отмены' : undefined).catch(() => {}); });
const PNG = '/tmp/walk_photo.png'; fs.writeFileSync(PNG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CABzGMSjNgCRYAt8pjnQuW8k4AAAAASUVORK5CYII=', 'base64'));

const p = await S.open('a1', { w: 1440, h: 813 }); say(p); await p.waitForSelector('#cfBody', { timeout: 20000 }); await wait(500); await prn(p); await all(p); await until(() => p.$('#cGrid tr[data-op="5301"]'));
const real = await p.evaluate(() => document.body.offsetWidth > 0);
// карточка ордера из один-эс
await openOp(p, 5301); await until(async () => /АО-1/.test(await body(p))); await shot('1 ордер один-эс, отчёт закрыт', p); { const b = await body(p);
  T('подотчёт один-эс закрыт отчётом один-эс', /АО-1/.test(b) && /Запчасти к машинам/.test(b) && /закрыт/.test(b) && !/не закрыто|долг/.test(b), b.slice(0, 600)); T('второй отчёт вносить не предлагаем', !(await p.$('#opAdv')), 0); }
T('у ордера один-эс нет кнопки «Изменить», которая ведёт в тупик', !(await p.$('#opEdit')) && !!(await p.$('#opCells')), 0);
if (real) { const h = await p.$eval('.d-acts', (e) => e.getBoundingClientRect().height); T('кнопки карточки занимают мало места', h < 130, h); }
await p.click('#opCells'); T('«Изменить в таблице»: карточка закрыта, ячейка открыта', !!(await until(async () => !(await shown(p)) && await p.$('#cGrid tr[data-op="5301"] td.cf-ed input'))), 0); await shot('2 изменить в таблице', p); await p.keyboard.press('Escape'); await wait(300);
await openOp(p, 5302); await until(async () => /АО-2/.test(await body(p))); T('отчёт закрывает часть: видно, сколько осталось', /не закрыто 200/.test((await body(p)).replace(/\s/g, ' ')), (await body(p)).slice(0, 600)); await close(p);
await openOp(p, 5303); await until(async () => /нет отчёта/.test(await body(p))); T('отчёта нет: сказано, где общий долг', /Подотчётные лица/.test(await body(p)), 0);
// печать ордера
if (real) await p.click('#opPrint'); if (real) { await until(async () => ((await paper(p)) || {}).n); { const x = await paper(p) || {}; T('печать ордера: лист с номером, окно печати открывается', x.n === 1 && /ЦБ-303/.test(x.txt || ''), x); T('лист оформлен: рамки и шрифт', x.bd === '1px' && x.font === '12px', x); } }
await p.evaluate(() => window.__pw && window.__pw.close()); await p.bringToFront(); await close(p);
// «провалиться» в карточки
await openOp(p, 5001); await p.click('[data-kvgo^="desk:"]'); T('из ордера открывается касса', !!(await until(async () => /Каса один-ес/.test(await body(p)) && !(await p.$('#opPrint')))), (await body(p)).slice(0, 200)); await close(p);
await openOp(p, 5202); await p.click('[data-kvgo^="cp:"]'); T('из ордера открывается контрагент', !!(await until(async () => /АЗС Синя/.test(await body(p)) && !(await p.$('#opPrint')))), [(await body(p)).slice(0, 200), S.log.filter((x) => x.s > 299).slice(-3), await text(p, '#toast')]); await shot('3 контрагент из ордера', p); await close(p);
// подпись и фото
await openOp(p, 5203); if (real) {
  await p.$eval('[data-sign="party"]', (e) => e.scrollIntoView({ block: 'center' })); await wait(200); await p.click('[data-sign="party"]'); await p.waitForSelector('.sig-pad canvas'); const c = await p.$eval('.sig-pad canvas', (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
  await p.mouse.move(c[0] + 30, c[1] + 40); await p.mouse.down(); await p.mouse.move(c[0] + 160, c[1] + 90, { steps: 8 }); await p.mouse.up(); await shot('4 подпись', p); await p.click('.sig-pad [data-k="ok"]');
  T('подпись сохранена и видна', (await until(async () => (await one('select count(*) from public.cash_op_signatures where op_id=5203 and voided_at is null')) === '1')) && !!(await until(() => p.$('#opSigns img'))), 0);
  const [fc] = await Promise.all([p.waitForFileChooser(), p.click('#opPhotos [data-pa]:not([data-pa="shot"])')]); await fc.accept([PNG]); T('фото добавлено и видно', !!(await until(async () => (await one('select count(*) from public.cash_op_photos where op_id=5203')) === '1' && await p.$('#opPhotos img'))), await text(p, '#opPhotos'));
  await shot('5 фото', p); await p.click('#opPhotos [data-pd]'); T('фото удаляется после вопроса', !!(await until(async () => !(await p.$('#opPhotos img')))) && dlg.some((x) => /Удалить это фото/.test(x)), dlg);
}
// правка ордера сайта через окно
await p.click('#opEdit'); await p.waitForSelector('#drawerBody form'); await wait(400); await shot('6 правка ордера', p);
{ const sel = await p.evaluate(() => { const L = [...document.querySelectorAll('#drawerBody form input')].filter((e) => /2.?750/.test(e.value)); if (L[0]) L[0].id = L[0].id || 'wAmt'; return L[0] ? '#' + L[0].id : ''; });
  if (sel) { await p.click(sel, { clickCount: 3 }); await p.evaluate((s) => { document.querySelector(s).value = ''; }, sel); await p.keyboard.type('2760'); } await p.click('#drawerBody form button[type="submit"]');
  T('правка суммы через окно записана', !!(await until(async () => (await one('select amount from public.cash_ops where id=5203')) === '2760.00')), [sel, dlg, (await body(p)).slice(0, 300), await text(p, '#toast')]); }
await wait(900); if (await shown(p)) await close(p);  // после записи открывается сам ордер
// отмена из карточки
await openOp(p, 5204); if (!real) p.once('dialog', (d) => d.accept('проверка отмены')); await p.click('#opCancel'); T('отмена из карточки: спросили причину, ордер зачёркнут', !!(await until(async () => (await one("select cancelled_at is not null and cancel_reason='проверка отмены' from public.cash_ops where id=5204")) === 't')), [dlg, S.log.filter((x) => x.f === 'cash_op_cancel'), await one('select cancelled_at, cancel_reason, op_at from public.cash_ops where id=5204')]); await wait(500); if (await shown(p)) await close(p);
// копия и перемещение
await openOp(p, 5202); await p.click('#opCopy'); T('«Копировать» заполняет новый ордер', !!(await until(async () => await p.$('#cfBody tr.cf-on, #cfBody tr[data-dr]') && /АЗС|1.?300/.test(await text(p, '#cfBody') + await body(p)))), [await text(p, '#cfBody')]); if (await shown(p)) await close(p);
await openOp(p, 5103); T('перемещение: видна вторая касса', /Каса Північ/.test(await body(p)), (await body(p)).slice(0, 300)); await p.click('#opEdit'); await p.waitForSelector('#drawerBody form'); await wait(300); await shot('7 перемещение', p); await close(p);
// кассовая книга
await go(p, '#/cashbook'); await p.waitForSelector('#bPrint'); await p.evaluate(() => { const s = document.querySelector('#cPer'); s.value = 'month'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await wait(700); await shot('8 книга', p);
T('кассовая книга открылась', /Остаток на начало/.test(await text(p, '#bList')), (await text(p, '#bList')).slice(0, 200));
await go(p, '#/cash'); await p.waitForSelector('#cfBody'); await go(p, '#/cashbook'); await p.waitForSelector('#bList');
{ const r = JSON.parse(await one(`begin; select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}',true) is null; set local role authenticated; select public.cash_book('{"desk":"00000000-0000-0000-0000-00000000d003","desk_id":"00000000-0000-0000-0000-00000000d003","from":"2026-01-15","to":"2026-01-15"}'); rollback;`).then((x) => x.slice(x.indexOf('{')))); const o = (r.days || []).flatMap((d) => d.rows || [])[0] || {}; T('книга знает номер ордера один-эс', o.onec_no === 'ЦБ-400', r); }
// отчёты
await go(p, '#/reports'); await until(async () => /Водій Тарас/.test(await text(p, '#rBody'))); await shot('9 подотчётные лица', p);
{ const b = (await text(p, '#rBody')).replace(/\s+/g, ' '); T('«Подотчётные лица»: люди из один-эс с долгом', /Водій Тарас/.test(b) && /310/.test(b) && /1.350/.test(b), b); T('отчитался больше, чем получил: минус', /Экспедитор Мария.*[-−–]100/.test(b), b); T('честно сказано, с какой даты данные', /01\.01\.(20)?26/.test(b) && /прошлые годы/.test(b), b); }
await p.click('[data-p="f:F1"]'); await until(async () => /АО-2/.test(await text(p, '#rpDocs'))); T('внутри человека: ордера и отчёты', /ЦБ-303/.test(await text(p, '#rpDocs')) && /АО-1/.test(await text(p, '#rpDocs')) && !(await p.$('#rpCard')), await text(p, '#rpDocs')); await shot('10 один человек', p);
await p.click('#rpDocs [data-doc="5303"]'); T('из отчёта открывается ордер', !!(await until(async () => /ЦБ-303/.test(await body(p)) && await p.$('#opPrint'))), [await p.evaluate(() => location.hash), (await body(p)).slice(0, 200)]); await close(p);
// старый ордер, которого нет в последних 500
await go(p, '#/reports'); await p.waitForSelector('#rTab'); await wait(500); await p.click('#rTab [data-k="cost"]'); await until(() => p.$('#rBody .rc-c[data-k]')); await shot('11 затраты', p);
await p.click('#rBody .rc-tot .rc-t'); await until(() => p.$('#rcDocs [data-open]')); { const L = await p.$$eval('#rcDocs [data-open]', (e) => e.map((x) => x.innerText)); T('«Затраты»: у ордеров один-эс есть номер', L.some((x) => /ЦБ-/.test(x)) && !L.some((x) => /·\s*$/.test(x)), L); const i = L.findIndex((x) => /ЦБ-400/.test(x));
  if (i >= 0) { await (await p.$$('#rcDocs [data-open]'))[i].click(); T('старый ордер один-эс открывается из отчёта', !!(await until(async () => /ЦБ-400/.test(await body(p)) && await p.$('#opPrint'))), (await body(p)).slice(0, 200)); await close(p); } else T('старый ордер есть в «Затратах»', false, L); }
await go(p, '#/reports'); await wait(400); await p.click('#rTab [data-k="gl"]').catch(() => {}); await wait(1500); T('оборотная ведомость открывается без ошибки', !/Не получилось/.test(await text(p, '#rBody')), await text(p, '#rBody'));
for (const [h, s] of [['#/desks', /Каса Центр/], ['#/handover', /./], ['#/spend', /./], ['#/cash', /Журнал/]]) { await go(p, h); T(`раздел ${h} открывается`, !!(await until(async () => s.test(await text(p, 'main')) && !/Не получилось/.test(await text(p, 'main')))), (await text(p, 'main')).slice(0, 200)); }
T('ошибок на странице нет', !p.errs.length, p.errs);
// кассир и просмотр
{ const q = await S.open('a3', { w: 1280, h: 640 }); say(q); await q.waitForSelector('#cfBody', { timeout: 20000 }); await all(q); await openOp(q, 5202); T('кассир: у ордера сайта есть «Изменить» и «Отменить»', !!(await q.$('#opEdit')) && !!(await q.$('#opCancel')), 0); await close(q); T('кассир: ошибок нет', !q.errs.length, q.errs);
  const v = await S.open('a5', { w: 1280, h: 640 }); await v.waitForSelector('#cGrid', { timeout: 20000 }); await all(v); await openOp(v, 5202); T('просмотр: кнопок правки и отмены нет', !!(await shown(v)) && !(await v.$('#opEdit')) && !(await v.$('#opCells')) && !(await v.$('#opCancel')) && !(await v.$('[data-sign]')), 0); T('просмотр: карточек без права нет', !(await v.$('[data-kvgo]')), 0); }
// телефон и большой экран
if (real) for (const [w, h, m] of [[390, 780, true], [2560, 1300, false]]) { const q = await S.open('a1', { w, h, mobile: m }); await q.waitForSelector('#cfBody', { timeout: 20000 }); await all(q); await until(() => q.$('#cGrid tr[data-op="5301"]')); await q.$eval('#cGrid tr[data-op="5301"] td[data-k="no"]', (e) => e.scrollIntoView({ block: 'center' })); await wait(300);
  const c = await q.$('#cGrid tr[data-op="5301"] td[data-k="no"]'); if (m) await c.tap(); else await c.click(); T(`${w}: ордер открывается`, !!(await until(() => shown(q))), 0); await until(async () => /АО-1/.test(await body(q))); await wait(400); await shot(`12 ордер ${w}`, q);
  const z = await q.evaluate(() => ({ page: document.documentElement.scrollWidth - innerWidth, dr: (() => { const d = document.querySelector('#drawerBody'); return d.scrollWidth - d.clientWidth; })(), acts: document.querySelector('.d-acts').getBoundingClientRect().height })); T(`${w}: ничего не уезжает вбок, кнопки компактные`, z.page <= 1 && z.dr <= 1 && z.acts < 200, z); T(`${w}: ошибок нет`, !q.errs.length, q.errs); }
console.log(`обход: ${n - bad}/${n}`); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
