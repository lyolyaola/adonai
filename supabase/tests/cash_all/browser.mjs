// Стыки кассы в одной сборке: компактное окно, договор, статья и расшифровка вместе; отбор по статье. BR=... node browser.mjs <корень> <база> <снимки> <a|b>. Данные выдуманные.
import { site } from '../cash_fast/site.mjs';
const [root, db, out, part] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0, n = 0;
const T = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ' | ' + JSON.stringify(got))); };
const until = async (f, ms = 8000) => { const t0 = Date.now(); for (;;) { let v; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const one = async (q) => (await S.psql(q)).o, D1 = '00000000-0000-0000-0000-00000000d001', ART = 'Справочник.СтатьиДвиженияДенежныхСредств:';
const clk = (p, s) => p.evaluate((q) => { const e = document.querySelector(q); if (!e) throw Error('нет ' + q); e.click(); }, s);
const set = async (p, s, v) => { await p.evaluate(([q, x]) => { const e = document.querySelector(q); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [s, v]); await wait(150); };
const see = (p, s) => p.evaluate((q) => { const e = document.querySelector(q); return !!(e && e.offsetParent); }, s), val = (p, s) => p.evaluate((q) => (document.querySelector(q) || {}).value, s);
const over = (p) => p.evaluate(() => { const b = document.querySelector('#drawerBody'); return [Math.max(0, b.scrollHeight - b.clientHeight), Math.max(0, b.scrollWidth - b.clientWidth)]; });
const start = async (u, o) => { const p = await S.open(u, o); p.on('dialog', (d) => d.accept()); await p.waitForSelector('#cAddIn', { timeout: 20000 }); await wait(700); return p; };
const who = async (p, cp) => { await p.$eval('#cfWho', (e) => { e.value = ''; }); await p.focus('#cfWho'); await p.type('#cfWho', cp); await until(() => p.evaluate((c) => { const b = document.querySelector('#cfWhoBox .cp-sug-row'); return b && b.innerText.includes(c); }, cp)); await wait(150);
  await p.evaluate(() => { const b = document.querySelector('#cfWhoBox .cp-sug-row'); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); b.click(); }); await wait(300); };
const form = async (p, b, kind, amt, cp) => { await clk(p, b); await p.waitForSelector('#cForm'); await wait(450); if (await p.$('#cfDesk')) await set(p, '#cfDesk', D1); await set(p, '#cfKind', kind); await set(p, '#cfAmt', amt); if (cp) { await who(p, cp); await until(() => p.$('#cfCt')); } await wait(250); };
await S.psql(`update public.onec_raw set data = data || '{"ОсновнаяСтатьяДвиженияДенежныхСредств":"${ART}i2"}' where meta = 'Справочник.ДоговорыКонтрагентов' and id in ('c1','b1')`);
if (part === 'a') {
  const p = await start('a3', { w: 1366, h: 650 });
  await form(p, '#cAddOut', 'supplier', '51,5', 'Постачальник Синій'); T('РКО поставщику: договор и его статья рядом, старая «Статья затрат» спрятана', [await val(p, '#cfCt'), await val(p, '#cfArt'), await see(p, '#cfItemBox')].join() === `c1,${ART}i2,false`, [await val(p, '#cfCt'), await val(p, '#cfArt'), await see(p, '#cfItemBox')]);
  T('компьютер: РКО с договором и статьёй целиком на экране', (await over(p)).join() === '0,0', await over(p)); await p.screenshot({ path: out + '/касса — РКО поставщику.png' });
  await set(p, '#cfArt', ART + 'i3'); await set(p, '#cfPur', 'За товар'); await set(p, '#cfAmt', '52,5'); T('правка других полей выбранную статью не сбрасывает', await val(p, '#cfArt') === ART + 'i3', await val(p, '#cfArt'));
  await clk(p, '#cForm button[type=submit]'); await until(() => one("select 1 from public.cash_ops where amount = 52.5")); T('ордер записан со статьёй и ждёт отправки в один-эс', await one("select o.contract_1c || ' ' || o.item_1c || ' ' || (z.ver >= 1) from public.cash_ops o join app_private.cash_1c z on z.op_id = o.id where o.amount = 52.5") === `c1 ${ART}i3 true`, await one("select contract_1c || ' ' || item_1c from public.cash_ops where amount = 52.5"));
  await until(() => p.$('#opEdit')); T('в карточке видна статья', /Інші витрати/.test(await p.$eval('#drawerBody', (e) => e.innerText)), 0); await clk(p, '.drawer-head [data-act="close"]').catch(() => {}); await wait(500);
  // расшифровка вместе со статьёй
  await form(p, '#cAddIn', 'buyer', '6500', 'Кафе Мята'); T('ПКО покупателя: без разбивки договор и статья видны', [await see(p, '#cfCt'), await see(p, '#cf1c .combo, #cfArt')].join() === 'true,true', 0);
  await clk(p, '#cfSplit [data-m="list"]'); await wait(200); T('списком по накладным: договор спрятан, статья осталась', [await see(p, '#cf1c .cf-ctf'), await see(p, '#cf1c .cf-2')].join() === 'false,true', [await see(p, '#cf1c .cf-ctf'), await see(p, '#cf1c .cf-2')]);
  await set(p, '#cfArt', ART + 'i3'); await clk(p, '#cfSplit [data-cs="fill"]'); await wait(200); T('окно с накладными вбок не вылезает', (await over(p))[1] === 0, await over(p)); await p.screenshot({ path: out + '/касса — ПКО по накладным.png' });
  await clk(p, '#cForm button[type=submit]'); await until(() => one('select 1 from public.cash_ops where amount = 6500')); await wait(300);
  T('ПКО записан: статья и строки накладных вместе', await one("select o.item_1c || ' ' || count(*) || ' ' || sum(s.amt) from public.cash_ops o join app_private.cash_split s on s.op_id = o.id and s.off_at is null where o.amount = 6500 group by o.item_1c") === `${ART}i3 2 6500.00`, await one("select o.item_1c || ' ' || count(*) from public.cash_ops o left join app_private.cash_split s on s.op_id = o.id where o.amount = 6500 group by 1, o.item_1c"));
  await until(() => p.$('#opEdit')); await clk(p, '#opEdit'); await until(() => p.$('#cfSplit .cs-r')); await wait(600); T('открыли правку: статья и накладные на месте', [await val(p, '#cfArt'), await p.$$eval('#cfSplit .cs-r.on', (L) => L.length)].join() === ART + 'i3,2', [await val(p, '#cfArt'), await p.$$eval('#cfSplit .cs-r.on', (L) => L.length)]);
  await clk(p, '#cForm button[type=submit]'); await wait(1200); T('записали без изменений: один ордер, те же строки', await one("select count(distinct o.id) || ' ' || count(s.*) from public.cash_ops o join app_private.cash_split s on s.op_id = o.id and s.off_at is null where o.amount = 6500") === '1 2', 0);
  T('ошибок на странице нет', !p.errs.length, p.errs);
} else {
  const K = { '#cAddOut': ['supplier', 'salary', 'accountable', 'buyer_refund', 'to_bank', 'to_desk', 'loan_out', 'other_out'], '#cAddIn': ['retail', 'buyer', 'accountable_return', 'supplier_return', 'from_bank', 'loan_in', 'loan_return', 'other_in'] };
  for (const [nm, o] of [['компьютер', { w: 1366, h: 650 }], ['телефон', { w: 390, h: 780, mobile: true }]]) {
    const p = await start('a1', o), bads = []; for (const b of Object.keys(K)) { await clk(p, b); await p.waitForSelector('#cForm'); await wait(450); for (const k of K[b]) if (await p.$(`#cfKind option[value="${k}"]`)) { await set(p, '#cfKind', k); const x = await over(p); if (x[0] || x[1]) bads.push([k, ...x]); } await clk(p, '.drawer-head [data-act="close"]'); await wait(450); }
    T(nm + ': все виды ПКО и РКО в окне без прокрутки', !bads.length, bads);
    await form(p, '#cAddOut', 'supplier', '10', 'Постачальник Синій'); T(nm + ': РКО поставщику с договором и статьёй, вбок не вылезает', (await over(p))[1] === 0, await over(p)); await p.screenshot({ path: `${out}/касса — РКО, ${nm}.png` }); T(nm + ': ошибок нет', !p.errs.length, p.errs);
  }
  // «+ Расход» нажат сразу, пока кассы ещё грузятся
  const h = await S.open('a1'); await h.waitForSelector('#cAddOut', { timeout: 20000 }); await clk(h, '#cAddOut'); T('расход нажат до загрузки касс: форма открылась', !!(await until(() => h.$('#cForm'))), await h.evaluate(() => location.hash + ' ' + [...document.querySelectorAll('.toast')].map((x) => x.innerText).join())); await h.close();
  // ушли со страницы, не дождавшись ответа
  const g = await S.open('a1'); await g.waitForSelector('#cList', { timeout: 20000 }); await g.evaluate(() => { location.hash = '#/desks'; }); await wait(2500); T('ушли из кассы до ответа сервера: ошибки нет', !g.errs.length, g.errs); await g.close();
  // отбор по статье из договора
  await S.psql(`update public.cash_ops set item_1c = '${ART}i3' where id = (select max(id) from public.cash_ops where kind = 'supplier' and cancelled_at is null)`);
  const p = await start('a1'), id = await one('select max(id) from public.cash_ops where item_1c is not null'); await set(p, '#cPer', 'all'); await wait(1200);
  await clk(p, '#cAdd'); await until(() => p.$('#jfWin')); await wait(400); await clk(p, '#jfWin [data-f="item"] [data-on]'); await wait(150); if (!(await p.$('#jfWin [data-f="item"] [data-q]'))) await p.select('#jfWin [data-f="item"] [data-op]', 'in'); await wait(150); await p.focus('#jfWin [data-f="item"] [data-q]'); await p.type('#jfWin [data-f="item"] [data-q]', 'Інші');
  T('в подсказке отбора есть статья из договора', !!(await until(() => p.evaluate(() => { const b = [...document.querySelectorAll('#jfWin [data-f="item"] [data-p]')].find((x) => x.innerText.trim() === 'Інші витрати'); if (b) b.click(); return !!b; }))), 0); await wait(200); await clk(p, '#jfWin [data-go]'); await wait(1200);
  const L = await p.$$eval('#cGrid tr[data-op]', (x) => x.map((r) => r.dataset.op)), all = Number(await one('select count(*) from public.cash_ops where cancelled_at is null'));
  T('отбор «Статья»: журнал показал ордер со статьёй из договора, лишние скрыты', L.includes(id) && L.length < all, [L, id, all]); T('ошибок на странице нет', !p.errs.length, p.errs);
}
console.log(`Итог: ${n - bad} из ${n}`); await br.close(); S.stop(); process.exit(bad ? 1 : 0);
