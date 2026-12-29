// «Экипажи» в браузере: выдача, отмена, касса один-эс, запомненная чужая касса, обрыв связи. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0;
const T = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 9000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const D = (n) => '00000000-0000-0000-0000-00000000d00' + n, cnt = () => one('select count(*) from public.cash_ops where cancelled_at is null');
await S.psql("delete from public.crews; insert into public.crews(sort_order, driver_name, default_loader_name) values (1,'Водій Один','Вантажник Один'),(2,'Водій Два','Вантажник Два')");
const p = await S.open('a1', { hash: '#/crews' }); p.on('dialog', (d) => d.accept());
const body = () => p.evaluate(() => document.body.innerText.replace(/[\s\u00a0\u202f]+/g, ' ')), said = (re) => until(async () => re.test(await body()), 5000), hit = (s) => p.$eval(s, (e) => e.click());
const pick = async (n) => { await p.evaluate((v) => { const e = document.querySelector('#crDeskSel'); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, D(n)); await wait(100); };
const loaded = async () => { await until(async () => (await p.$$('[data-cr-pay], [data-cr-unpay]')).length >= 2, 15000); await wait(200); };
await loaded(); T('раздел открывается, касса выбрана', !!(await p.$('#crDeskSel')), await body());
let c = await cnt(); await pick(2); await hit('[data-cr-pay]'); T('касса один-эс: объяснено, куда внести', await said(/Эту кассу сейчас ведёт один-эс/), await body()); T('ордера нет, не выдано', await cnt() === c && await one('select count(*) from public.crew_days where paid_at is not null') === '0', 0); await p.screenshot({ path: `${out}/экипажи — 1 касса один-эс.png` });
await pick(4); S.net.dropReply = '"entry_id"'; await hit('[data-cr-pay]'); await said(/Не получилось сохранить/); await until(() => p.$eval('[data-cr-pay]', (e) => !e.disabled)); T('обрыв после записи: ордер один', await cnt() === String(+c + 1), await cnt());
await hit('[data-cr-pay]'); await until(() => p.$('[data-cr-unpay]')); await wait(500); T('нажала ещё раз: второй выдачи нет, на экране «Выдано»', await cnt() === String(+c + 1) && /Выдано 600/.test(await body()), [await cnt(), await body()]); await p.screenshot({ path: `${out}/экипажи — 2 выдано.png` });
await hit('[data-cr-unpay]'); await said(/Выдача отменена/); await until(async () => !(await p.$('[data-cr-unpay]'))); T('отмена: ордер отменён, снова «Выдать»', await cnt() === c && !(await p.$('[data-cr-unpay]')), await cnt());
// запомненная касса закрылась: на экране одна касса, а выдача шла бы из другой
await S.psql(`update public.cash_desks set active = false where id = '${D(4)}'`); await p.reload(); await loaded(); const shown = await p.$eval('#crDeskSel', (e) => e.value); await pick(3); await pick(1); await p.evaluate((v) => localStorage.setItem('adonai.crewDesk', v), D(4)); await p.reload(); await loaded();
const see = await p.$eval('#crDeskSel', (e) => e.value); await hit('[data-cr-pay]'); await until(() => S.log.at(-1).f && S.log.some((x) => x.f === 'crew_day_pay')); await wait(600); const last = S.log.filter((x) => x.f === 'crew_day_pay').at(-1); T('закрытая касса забыта: выдача из той, что на экране', last.a.p.desk_id === see && see !== D(4), [shown, see, last]);
T('ошибок страницы нет', !p.errs.length, p.errs); await p.close();
const v = await S.open('a5', { hash: '#/crews' }); await until(() => v.$('.cr'), 15000); await wait(1200); T('кто кассу только смотрит: кнопки «Выдать» нет', !(await v.$('[data-cr-pay]')) && !(await v.$('#crPayAll')), 0);
console.log(bad ? `FAIL: не прошло ${bad}` : 'OK'); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
