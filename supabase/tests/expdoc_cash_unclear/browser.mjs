// «Универсальный расход» на экране, несколько касс: вместо догадки просит вписать, кому выданы деньги. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0;
const T = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + String(JSON.stringify(got)).slice(0, 700))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 7000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const D = (n) => '00000000-0000-0000-0000-00000000d00' + n, SUP = 'Постачальник Синій', SUP2 = 'Постачальник Жовтий', ASK = /Касс несколько: впишите в каждой строке кассы, кому выданы деньги/;
const cnt = () => one("select (select count(*) from public.expense_docs) || ':' || (select count(*) from public.cash_ops where cancelled_at is null) || ':' || (select count(*) from app_private.cash_wait where cancelled_at is null)");
const asked = [];
const page = async (u, o) => { const p = await S.open(u, o); p.on('dialog', (d) => { asked.push(d.message()); d.accept(); }); await until(() => p.evaluate(() => { const b = document.querySelector('#wdGateSkip'); if (b) b.click(); return !!b; }), 4000); return p; };
const put = (p, s, v) => p.$eval(s, (e, v) => { e.value = v; for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); }, v);
const hit = (p, s) => p.$eval(s, (e) => e.click()), clean = (t) => t.replace(/[\s\u00a0\u202f]+/g, ' ').trim(), body = async (p) => clean(await p.evaluate(() => document.body.innerText));
const said = (p, re) => until(async () => re.test(await body(p)), 5000);
const pack = (p) => p.evaluate(() => [...document.querySelectorAll('#edPktList .ed-1c-row')].map((e) => e.textContent.replace(/[\s\u00a0\u202f]+/g, ' ').trim()));
const row = async (p, i, v) => { for (const [k, x] of Object.entries(v)) { const s = `.ed-line[data-i="${i}"] [data-k="${k}"]`; if (await p.$(s)) await put(p, s, String(x)); } };
const add = async (p, i, v) => { await hit(p, '#edAddLine'); await wait(60); await row(p, i, v); };
const fresh = async (p) => { await hit(p, '[data-ed-v="list"]'); await until(() => p.$('#edNewBtn')); await hit(p, '#edNewBtn'); await until(() => p.$('#edPostBtn')); };
const two = async (p) => {   // две кассы по 100, два поставщика по 100, получатели не вписаны
  await fresh(p); await hit(p, '[data-st="supplier"]'); await add(p, 0, { supplier: SUP, contract: 'Договір 1', amount: 100 }); await add(p, 1, { supplier: SUP2, amount: 100 });
  await hit(p, '[data-st="rko"]'); await row(p, 0, { desk_id: D(1), amount: 100 }); await add(p, 1, { desk_id: D(3), amount: 100 }); await wait(120);
};
const by = () => one("select string_agg(right(desk_id::text, 1) || ' ' || amount || ' ' || counterparty_name, '; ' order by desk_id) from public.cash_ops where cancelled_at is null and purpose like (select max(doc_no) from public.expense_docs) || ' %'");

const p = await page('a1', { hash: '#/expdoc' }); T('раздел открывается', await until(() => p.$('#edNewBtn'), 15000), await body(p));
let c = await cnt(); await two(p); let k = await pack(p); T('до проведения: вместо догадки просьба вписать получателя, одной строкой', k.length === 1 && /непонятно, из какой кассы кому выдали/.test(k[0]) && ASK.test(k[0]) && /200,00/.test(k[0]), k); await p.screenshot({ path: `${out}/расход две кассы — 1 просит вписать.png`, fullPage: true });
await hit(p, '#edPostBtn'); const told = await until(() => p.evaluate(() => (document.querySelector('.toast.show') || {}).textContent?.includes('Касс несколько: впишите')), 5000); await wait(3000); T('не проводится, сказано что сделать, и успеваешь прочитать', told && await p.evaluate(() => !!document.querySelector('.toast.show')) && await cnt() === c, [told, await cnt()]);
T('набранное не пропало', (await p.$$('.ed-line')).length === 2 && await p.$eval('.ed-line[data-i="1"] [data-k="amount"]', (e) => e.value) === '100', 0);
await hit(p, '#edSaveDraft'); T('черновиком сохраняется, ордеров нет', await until(async () => await cnt() === c.replace(/^\d+/, (n) => String(+n + 1))), [c, await cnt()]);

// вписали одного: второму осталась одна касса
await hit(p, '[data-st="rko"]'); await row(p, 1, { receiver: SUP }); await wait(120); k = await pack(p); T('вписан один получатель: сразу видно оба ордера, из какой кассы кому', k.length === 2 && /Каса Центр · Постачальник Жовтий.*100,00/.test(k[0]) && /Каса Захід · Постачальник Синій · Договір 1.*100,00/.test(k[1]), k); await p.screenshot({ path: `${out}/расход две кассы — 2 понятно.png`, fullPage: true });
const W = `1 100.00 ${SUP2}; 3 100.00 ${SUP}`; await hit(p, '#edPostBtn'); await said(p, /Документ РД-\d+ проведён/); T('проведён: каждому из своей кассы', await by() === W, await by());
c = await cnt(); await hit(p, '#edPostBtn'); await wait(1200); T('«Перепровести»: ордера те же, вопросов нет', await cnt() === c && await by() === W && !ASK.test((await pack(p)).join()), [await cnt(), await by()]);
await fresh(p); await hit(p, '[data-st="supplier"]'); await add(p, 0, { supplier: SUP, amount: 30 }); await hit(p, '[data-st="rko"]'); await row(p, 0, { desk_id: D(1), amount: 10 }); await add(p, 1, { desk_id: D(3), amount: 20 }); await wait(100); k = await pack(p); T('один поставщик из двух касс: не спрашивает', k.length === 2 && !ASK.test(k.join()), k);
T('лишних окон и ошибок страницы нет', !asked.length && !p.errs.length, [asked, p.errs]); await p.close();

await S.psql("update public.app_users set lang = 'uk' where user_id = '00000000-0000-0000-0000-0000000000a3'"); const v = await page('a3', { hash: '#/expdoc', lang: 'uk' }); await until(() => v.$('#edNewBtn'), 15000); await two(v); k = await pack(v); T('українською', k.length === 1 && /Кас кілька: впишіть у кожному рядку/.test(k[0]), k); T('українською помилок сторінки немає', !v.errs.length, v.errs);
await v.setViewport({ width: 390, height: 844 }); await wait(300); T('телефон: нічого не вилазить убік', await v.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 0); await v.screenshot({ path: `${out}/расход две кассы — 3 телефон.png`, fullPage: true });
console.log(bad ? `FAIL: не прошло ${bad}` : 'OK'); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
