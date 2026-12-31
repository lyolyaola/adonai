// Закрытие кассы в браузере: движение после пересчёта не выглядит недостачей на Главной, в Кассе и в истории; документ задним числом виден. BR=<модуль launch, wait> node browser.mjs <корень> <база> <снимки>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0;
const T = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got)?.slice(0, 500))); };
const one = async (q) => { const r = await S.psql(q); if (r.c) console.log('SQL: ' + r.e.slice(0, 300)); return r.o; }, until = async (f, ms = 8000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const D4 = '00000000-0000-0000-0000-00000000d004', D3 = '00000000-0000-0000-0000-00000000d003', flat = (s) => (s || '').replace(/[\s\u00a0\u202f]+/g, ' ');
const op = (d, amt, dir, ago) => one(`insert into public.cash_ops(desk_id, op_at, direction, kind, amount, purpose) values ('${d}', now() - interval '${ago}', '${dir}', '${dir === 'in' ? 'retail' : 'salary'}', ${amt}, 'проба') returning id`);
const fact = (d, amt, ago) => one(`insert into public.cash_counts(desk_id, counted_at, counted, book, entered_by_name) values ('${d}', now() - interval '${ago}', ${amt}, app_private.cash_balance('${d}', now() - interval '${ago}'), 'Касирка')`);
// касса 4: пересчитали и сошлось, потом выдали 700. Касса 3: настоящая недостача 100, потом пришло 100
await fact(D4, 100000, '3 minutes'); await op(D4, 700, 'out', '1 minute'); await fact(D3, 99900, '3 minutes'); await op(D3, 100, 'in', '1 minute');
const page = async (u, o) => { const p = await S.open(u, o); p.on('dialog', (d) => d.accept()); await until(() => p.evaluate(() => { const b = document.querySelector('#wdGateSkip'); if (b) b.click(); return !!b; }), 4000); return p; };
const txt = async (p, s) => flat(await p.$eval(s, (e) => e.innerText).catch(() => ''));
const badge = (d) => `[data-desk-card="${d}"] .ck-fact`, pill = (d) => `.cs-pill[data-open-count="${d}"]`, wide = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
for (const [n, o] of [['компьютер', { w: 1440, h: 860 }], ['телефон', { w: 390, h: 844 }]]) {
  const p = await page('a1', { hash: '#/home', ...o }); await until(async () => /Факт: 100/.test(await txt(p, badge(D4))), 20000);
  T(`${n}, Главная: выдача после закрытия, факт сходится`, /^Факт: 100 000 .*✓$/.test(await txt(p, badge(D4))), await txt(p, badge(D4)));
  T(`${n}, Главная: настоящая недостача 100 видна`, /недостача −100 /.test(await txt(p, badge(D3))), await txt(p, badge(D3))); T(`${n}, Главная: вбок не едет`, await wide(p)); await p.screenshot({ path: `${out}/cm_home_${o.w}.png` });
  await p.evaluate(() => { location.hash = '#/cash'; }); await until(() => p.$(pill(D4)), 20000);
  T(`${n}, Касса: «сходится», а не излишек`, /✓ сходится/.test(await txt(p, pill(D4))), await txt(p, pill(D4))); T(`${n}, Касса: недостача 100 на месте`, /недостача −100,00/.test(await txt(p, pill(D3))), await txt(p, pill(D3))); await p.screenshot({ path: `${out}/cm_cash_${o.w}.png` });
  await p.$eval(pill(D4), (e) => e.click()); await until(() => p.$('.cnt-row')); T(`${n}, история: сходится, строки про поздние документы нет`, /сходится/.test(await txt(p, '.cnt-row')) && !(await p.$('.cnt-drift')), await txt(p, '.cnt-row'));
  T(`${n}: ошибок страницы нет`, !p.errs.length, p.errs); await p.close();
}
// документ, забытый до пересчёта, внесли задним числом
const z = await op(D4, 120, 'out', '10 minutes'); const q = await page('a3', { hash: '#/cash', w: 1440, h: 860 }); await until(() => q.$(pill(D4)), 20000);
T('кассир: забытый расход задним числом, излишек 120', /излишек \+120,00/.test(await txt(q, pill(D4))), await txt(q, pill(D4)));
await q.$eval(pill(D4), (e) => e.click()); await until(() => q.$('.cnt-drift')); T('история: снимок прежний и пояснение понятными словами', /сходится/.test(await txt(q, '.cnt-row')) && /С учётом документов, внесённых позже за это же время: излишек \+120,00/.test(await txt(q, '.cnt-drift')), await txt(q, '.cnt-row'));
await q.screenshot({ path: `${out}/cm_drift.png` });
T('ошибок страницы у кассира нет', !q.errs.length, q.errs); await q.close();
for (const [l, re] of [['uk', /З урахуванням документів, внесених пізніше за цей самий час/], ['en', /Including documents added later for the same time/]]) {
  await one(`update public.app_users set lang = '${l}' where email = 'a3@test'`); const f = await page('a3', { hash: '#/cash', w: 1440, h: 860, lang: l }); await until(() => f.$(pill(D4)), 20000); await f.$eval(pill(D4), (e) => e.click()); await until(() => f.$('.cnt-drift'));
  T(`перевод ${l}`, re.test(await txt(f, '.cnt-drift')), await txt(f, '.cnt-drift')); await f.close();
}
console.log(bad ? `FAIL: не прошло ${bad}` : 'OK'); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
