// «Универсальный расход» на экране: одна выдача — один ордер, видно до проведения и после. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0;
const T = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + String(JSON.stringify(got)).slice(0, 700))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 7000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const D = (n) => '00000000-0000-0000-0000-00000000d00' + n, SUP = 'Постачальник Синій', PER = 'Перевіркін Іван';
const cnt = () => one("select (select count(*) from public.expense_docs) || ':' || (select count(*) from public.cash_ops where cancelled_at is null) || ':' || (select count(*) from app_private.cash_wait where cancelled_at is null)");
let asked = [];
const page = async (u, o) => { const p = await S.open(u, o); p.on('dialog', (d) => { asked.push(d.message()); d.accept(); }); await until(() => p.evaluate(() => { const b = document.querySelector('#wdGateSkip'); if (b) b.click(); return !!b; }), 4000); return p; };
const put = (p, s, v) => p.$eval(s, (e, v) => { e.value = v; for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); }, v);
const hit = (p, s) => p.$eval(s, (e) => e.click()), clean = (t) => t.replace(/[\s\u00a0\u202f]+/g, ' ').trim(), body = async (p) => clean(await p.evaluate(() => document.body.innerText));
const said = (p, re) => until(async () => re.test(await body(p)), 5000);
const pack = (p) => p.evaluate(() => [...document.querySelectorAll('#edPktList .ed-1c-row')].map((e) => e.textContent.replace(/[\s\u00a0\u202f]+/g, ' ').trim()));
const tab = async (p, t, vals, i = 0) => { await hit(p, `[data-st="${t}"]`); if (vals) { await hit(p, '#edAddLine'); await wait(60); for (const [k, v] of Object.entries(vals)) { const s = `.ed-line[data-i="${i}"] [data-k="${k}"]`; if (await p.$(s)) await put(p, s, String(v)); } } };
const fresh = async (p, desk = 1) => { await hit(p, '[data-ed-v="list"]'); await until(() => p.$('#edNewBtn')); await hit(p, '#edNewBtn'); await until(() => p.$('#edPostBtn')); await hit(p, '[data-st="rko"]'); await put(p, '.ed-line [data-k="desk_id"]', D(desk)); };
const ops = () => one("select string_agg(amount || ' ' || kind || ' ' || counterparty_name, '; ' order by id) from public.cash_ops where cancelled_at is null and purpose like (select max(doc_no) from public.expense_docs) || ' %'");
const p = await page('a1', { hash: '#/expdoc' }); T('раздел открывается', await until(() => p.$('#edNewBtn'), 15000), await body(p));

// поставщик, человек и затраты одной выдачей
await fresh(p); await tab(p, 'supplier', { supplier: SUP, contract: 'Договір 1', amount: 100 }); await tab(p, 'person', { person_name: PER, dept: 'Роздріб', amount: 40 }); await tab(p, 'cost', { item: 'Ремонт', content: 'Ремонт вагів', amount: 20 }); await tab(p, 'rko'); await hit(p, '#edMatchRko'); await wait(120);
const WANT = [/оплата поставщику.*Каса Центр · Постачальник Синій · Договір 1.*100,00/, /выплата человеку.*Перевіркін Іван.*40,00/, /Расходный кассовый ордер.*20,00/, /Поступление услуг.*20,00/];
let k = await pack(p); T('до проведения видно: три ордера и поступление, поставщик второй раз не показан', k.length === 4 && WANT.every((r, i) => r.test(k[i])), k); await p.screenshot({ path: `${out}/расход один ордер — 1 до проведения.png`, fullPage: true });
await hit(p, '#edPostBtn'); T('проведён', await said(p, /Документ РД-\d+ проведён/), await body(p)); T('в кассе ровно эти три ордера', await ops() === `100.00 supplier ${SUP}; 40.00 salary ${PER}; 20.00 other_out Прямой расход ${await one('select max(doc_no) from public.expense_docs')}`, await ops());
const k2 = await pack(p); T('после проведения список тот же', k2.length === 4 && WANT.every((r, i) => r.test(k2[i])), k2); T('строки кассы показаны с получателями', (await p.$$('.ed-line')).length === 3 && await p.$eval('.ed-line[data-i="0"] [data-k="receiver"]', (e) => e.value) === SUP, 0); T('лишнего не спросил', !asked.length, asked); await p.screenshot({ path: `${out}/расход один ордер — 2 проведён.png`, fullPage: true });
let c = await cnt(), was = await ops(); await hit(p, '#edPostBtn'); await wait(1200); T('«Перепровести»: ордера те же, новых нет', await cnt() === c && await ops() === was, [await cnt(), await ops()]);

// сменили получателя руками: строка больше не «поделена сайтом»
await tab(p, 'supplier'); await put(p, '.ed-line [data-k="supplier"]', 'Постачальник Жовтий'); if (await p.$('.ed-line [data-k="contract"]')) await put(p, '.ed-line [data-k="contract"]', ''); k = await pack(p); T('другой поставщик: ордер сразу на него', k.length === 4 && /Постачальник Жовтий/.test(k.join()) && !/Постачальник Синій/.test(k.join()), k);

// суммы не сходятся
c = await cnt(); asked = []; await fresh(p); await tab(p, 'supplier', { supplier: SUP, amount: 100 }); await tab(p, 'rko'); await put(p, '.ed-line [data-k="amount"]', '90'); await hit(p, '#edPostBtn'); T('суммы не сошлись: сказано исправить, «всё равно провести» не предлагает', await said(p, /Сумма РКО не равна сумме вкладок\. Исправьте/) && !asked.length && await cnt() === c, [asked, await cnt()]);
await put(p, '.ed-line [data-k="amount"]', '0'); await hit(p, '#edPostBtn'); await wait(500); T('поставщику без кассы: тоже не проводится', !asked.length && await cnt() === c, [asked, await cnt()]);
await tab(p, 'supplier'); await put(p, '.ed-line [data-k="supplier"]', ''); await tab(p, 'rko'); await hit(p, '#edMatchRko'); await wait(80); await hit(p, '#edPostBtn'); T('поставщик не вписан: понятные слова', await said(p, /Впишите, кому выданы деньги/) && await cnt() === c, [await body(p), await cnt()]);
await fresh(p); await tab(p, 'cost', { content: 'Без кассы', amount: 15 }); await hit(p, '#edPostBtn'); await said(p, /Документ РД-\d+ проведён/); k = await pack(p); T('затраты без кассы: переспросил, провёл, ордера нет', asked.length === 1 && /без списания с кассы/.test(asked[0]) && k.length === 1 && /Поступление услуг/.test(k[0]), [asked, k]);

// касса, которую ведёт один-эс
await fresh(p, 2); await tab(p, 'supplier', { supplier: SUP, contract: 'Д1', amount: 55 }); await tab(p, 'rko'); await hit(p, '#edMatchRko'); await wait(80); k = await pack(p); T('касса один-эс: один ордер, «Ждёт 1С»', k.length === 1 && /оплата поставщику.*Ждёт 1С.*55,00/.test(k[0]), k); await hit(p, '#edPostBtn'); await said(p, /РКО встал в «Ждёт 1С»/); T('в «Ждёт 1С» одна строка на поставщика с договором', await one("select string_agg(amount || kind || counterparty_name || contract_1c, ';') from app_private.cash_wait where cancelled_at is null") === `55.00supplier${SUP}c1`, await cnt()); await p.screenshot({ path: `${out}/расход один ордер — 3 ждёт один-эс.png`, fullPage: true });
await hit(p, '[data-ed-v="list"]'); await until(() => p.$('[data-open-doc]')); const rows = await p.$$eval('[data-open-doc]', (e) => e.map((x) => x.innerText.replace(/\s+/g, ' '))); T('в списке у документа из одной выдачи нет «пакета» и «черновика 1С»', rows.length === 3 && !/Пакет 1С|черновик/.test(rows[0]), rows); await p.screenshot({ path: `${out}/расход один ордер — 4 список.png` });
T('ошибок страницы нет', !p.errs.length, p.errs); await p.close();

await S.psql("update public.app_users set lang = 'uk' where user_id = '00000000-0000-0000-0000-0000000000a3'"); const v = await page('a3', { hash: '#/expdoc', lang: 'uk' }); await until(() => v.$('#edNewBtn'), 15000); c = await cnt(); await fresh(v); await tab(v, 'supplier', { supplier: SUP, amount: 10 }); await hit(v, '#edPostBtn'); T('українською: сказано виправити суми', await said(v, /Сума РКО не дорівнює сумі вкладок/) && await cnt() === c, [await body(v)]); T('українською помилок сторінки немає', !v.errs.length, v.errs);
console.log(bad ? `FAIL: не прошло ${bad}` : 'OK'); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
