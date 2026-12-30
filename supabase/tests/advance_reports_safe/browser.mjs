// Авансовые отчёты в браузере: подбор выдачи с остатком, отказ сверх остатка, закрытая выдача, обрыв связи, карточка ордера. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0;
const T = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got)?.slice(0, 500))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 8000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const D4 = '00000000-0000-0000-0000-00000000d004', IVAN = 'Перевіркін Іван';
const op = (amt, who = IVAN) => one(`insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_name, purpose) values ('${D4}', now() - interval '1 minute', 'out', 'accountable', ${amt}, '${who}', 'на господарчі ${amt}') returning id`);
const page = async (u, o) => { const p = await S.open(u, o); p.on('dialog', (d) => d.accept()); await until(() => p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((e) => /просто посмотреть/.test(e.innerText)); if (b) b.click(); return !!b; }), 4000); return p; };
const hit = (p, s) => p.$eval(s, (e) => e.click()), body = (p) => p.evaluate(() => document.body.innerText.replace(/[\s\u00a0\u202f]+/g, ' ')), said = (p, re, ms = 5000) => until(async () => re.test(await body(p)), ms);
const put = (p, s, v) => p.$eval(s, (e, v) => { e.value = v; for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); }, v);
const cnt = () => one("select count(*) || ':' || coalesce(sum(advances_total), 0) from public.advance_reports where status = 'posted'"), val = (p, k) => p.$$eval(`.ao-grid [data-k="${k}"]`, (e) => e.map((x) => Number(x.value)));
const fresh = async (p, sum) => {   // новый отчёт: человек, затраты на sum, вкладка «Авансы»
  await p.evaluate(() => { location.hash = '#/home'; }); await wait(300); await p.evaluate(() => { location.hash = '#/advdoc'; }); await until(() => p.$('#aoNewBtn')); await hit(p, '#aoNewBtn'); await until(() => p.$('#aoPickPerson')); await hit(p, '#aoPickPerson');
  await until(() => p.$('#aoLstQ')); await put(p, '#aoLstQ', IVAN); await until(() => p.$('#aoLstBody [data-li]')); await hit(p, '#aoLstBody [data-li="0"]');
  await until(() => p.$('[data-tab="other"]')); await hit(p, '[data-tab="other"]'); await until(() => p.$('#aoAddRow')); await hit(p, '#aoAddRow'); await until(() => p.$('.ao-grid [data-k="amount"], .ao-line [data-k="amount"], [data-k="amount"]')); await put(p, '[data-k="amount"]', String(sum)); await wait(100);
  await hit(p, '[data-tab="adv"]'); await until(() => p.$('#aoPickRko'));
};
const pick = async (p, sum, all) => { await hit(p, '#aoPickRko'); await until(() => p.$('#aoRkoBody [data-rp], #aoRkoBody .ao-empty-row')); if (all) { await p.$eval('#aoRkoAll', (e) => e.click()); await wait(500); }
  return until(() => p.evaluate((s) => { const b = [...document.querySelectorAll('#aoRkoBody [data-rp]')].find((e) => e.innerText.includes('господарчі ' + s)); if (!b) return null; const t = b.innerText.replace(/[\s\u00a0\u202f]+/g, ' '); b.click(); return t; }, sum)); };

const a = await op(101), b = await op(202), c = await op(303); const p = await page('a1', { hash: '#/advdoc', w: 1440, h: 860 });
T('раздел открывается', await until(() => p.$('#aoNewBtn'), 15000), await body(p));
await fresh(p, 61); await pick(p, 101); T('выдача подставилась на сумму отчёта', await until(async () => (await val(p, 'spent_amount'))[0] === 61), await val(p, 'spent_amount'));
await hit(p, '#aoPostBtn'); T('отчёт проведён', await said(p, /Авансовый отчёт АО-\d+ проведён/), await body(p));
await fresh(p, 90); const t = await pick(p, 101); T('в подборе виден остаток 40 и что закрыто 61', /уже закрыто: 61,00/.test(t || '') && /40,00/.test(t || ''), t); T('подставился остаток, а не вся выдача', await until(async () => (await val(p, 'spent_amount'))[0] === 40), await val(p, 'spent_amount'));
await hit(p, '#aoMatchAdv'); await wait(200); T('«Заполнить по сумме отчёта» не берёт больше остатка', (await val(p, 'spent_amount'))[0] === 40, await val(p, 'spent_amount'));
let n = await cnt(); await put(p, '.ao-grid [data-k="spent_amount"]', '90'); await hit(p, '#aoPostBtn'); T('больше остатка: понятный отказ, ничего не проведено', await said(p, /столько не осталось/) && await cnt() === n, [n, await cnt(), (await body(p)).slice(-300)]); await p.screenshot({ path: `${out}/аванс — 1 сверх остатка.png` });
await until(() => p.$eval('#aoPostBtn', (e) => !e.disabled)); await put(p, '.ao-grid [data-k="spent_amount"]', '40'); await hit(p, '#aoPostBtn'); T('исправила на остаток: проведён', await until(async () => await cnt() === '2:101.00'), await cnt());
await fresh(p, 10); const z = await pick(p, 101, true); T('закрытая выдача видна с остатком 0 и не добавляется', /0,00/.test(z || '') && await said(p, /уже отчитались полностью/) && !(await val(p, 'spent_amount')).length, [z, await val(p, 'spent_amount')]); await p.screenshot({ path: `${out}/аванс — 2 закрытая выдача.png` }); if (await p.$('#aoRkoX')) await hit(p, '#aoRkoX');

// ответ сервера потерялся: отчёт записан, человек видит ошибку и жмёт ещё раз
await fresh(p, 202); await pick(p, 202); await until(async () => (await val(p, 'spent_amount'))[0] === 202); n = await cnt(); S.net.dropReply = '"status":"posted"'; await hit(p, '#aoPostBtn'); T('обрыв: сказано, что не получилось', await said(p, /Не получилось сохранить/), (await body(p)).slice(-300)); await until(() => p.$eval('#aoPostBtn', (e) => !e.disabled));
await hit(p, '#aoPostBtn'); await said(p, /проведён и учтён/); T('нажала ещё раз: отчёт один', await cnt() === '3:303.00', [n, await cnt()]);
// другой человек в шапке
await fresh(p, 5); await pick(p, 303); await until(async () => (await val(p, 'spent_amount')).length); await hit(p, '#aoPickPerson'); await until(() => p.$('#aoLstQ')); await put(p, '#aoLstQ', 'Інший Петро'); await until(() => p.$('#aoLstBody [data-li]')); await hit(p, '#aoLstBody [data-li="0"]'); await wait(200);
if (await until(() => p.$('#aoPostBtn'))) await hit(p, '#aoPostBtn'); T('поменяла человека, а выдача чужая: понятный отказ', await said(p, /выдан другому человеку/) && await cnt() === '3:303.00', [await cnt(), (await body(p)).slice(-300)]);
T('в разделе ошибок страницы нет', !p.errs.length, p.errs); await p.close();

// карточка расходного ордера в кассе
const q = await page('a1', { hash: '#/cash', w: 1440, h: 860 }); await until(() => q.$('#cPer'), 20000); await wait(800); await put(q, '#cPer', 'all'); await wait(400);
const card = async (id) => { if (!await until(() => q.$(`#cGrid tr[data-op="${id}"]`))) { console.log('строки нет: ' + (await body(q)).slice(0, 900)); return null; } for (let i = 0; i < 4 && !(await q.$('#opAdvBox')); i++) { const td = await q.$(`#cGrid tr[data-op="${id}"] td[data-k="who"]`); await td.evaluate((e) => e.scrollIntoView({ block: 'center' })); await td.click({ count: 2 }); await until(() => q.$('#opAdvBox'), 1500); } return until(() => q.$('#opAdvFull')); };
const opened = await card(a); T('карточка закрытой выдачи: «закрыт», оба отчёта', opened && await said(q, /Авансовый отчёт закрыт/) && /АО-00001.*АО-00002/.test(await body(q)), (await body(q)).slice(-700)); await q.screenshot({ path: `${out}/аванс — 3 карточка ордера.png` });
if (opened) { await hit(q, '#opAdvFull'); T('«Создать отчёт» по закрытой выдаче: сказано, что закрыта, карточка на месте', await said(q, /уже отчитались полностью/) && !!(await q.$('#opAdvBox')), (await body(q)).slice(-300)); }
await q.evaluate(() => { const x = document.querySelector('#drawerClose, .drawer [aria-label="Закрыть"], #drawerX'); if (x) x.click(); }); await q.keyboard.press('Escape'); await until(async () => !(await q.$('#opAdvBox')) || !(await q.$eval('#opAdvBox', (e) => e.offsetParent)), 3000); await q.evaluate(() => { const e = document.querySelector('#opAdvBox'); if (e) e.remove(); });
T('карточка открытой выдачи: долг и обе кнопки', await card(c) && await said(q, /долг 303,00/) && !!(await q.$('#opAdv')), (await body(q)).slice(-500));
await hit(q, '#opAdvFull'); await until(() => q.$('[data-tab="adv"]')); if (await q.$('[data-tab="adv"]')) await hit(q, '[data-tab="adv"]'); T('«Создать отчёт» из карточки: выдача уже в отчёте', await until(async () => (await val(q, 'spent_amount'))[0] === 303), (await body(q)).slice(-400));
T('в кассе ошибок страницы нет', !q.errs.length, q.errs); await q.close();
console.log(bad ? `FAIL: не прошло ${bad}` : 'OK'); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
