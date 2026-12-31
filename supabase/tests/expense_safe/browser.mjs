// Универсальный расход в браузере: дата, обрыв связи и повтор, касса один-эс, копейка разницы; Главная: остаток прошлого дня. BR=<модуль launch, wait> node browser.mjs <корень> <база> <папка снимков>
import { site } from '../cash_fast/site.mjs';
const [root, db, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR); const br = await launch(), S = await site({ root, db, br }); let bad = 0;
const T = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ': ' + JSON.stringify(got))); };
const one = async (q) => (await S.psql(q)).o, until = async (f, ms = 9000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await f(); } catch { v = null; } if (v || Date.now() - t0 > ms) return v; await wait(80); } };
const D = (n) => '00000000-0000-0000-0000-00000000d00' + n, day = (n) => one(`select (app_private.kyiv_day(now()) - ${n})::text`);
const cnt = () => one("select (select count(*) from public.expense_docs) || ':' || (select count(*) from public.cash_ops where cancelled_at is null)"), Y9 = await day(9), Y1 = await day(1);
const saves = () => S.log.filter((x) => x.f === 'expense_doc_save');
let asked = [];
const page = async (u, o) => { const p = await S.open(u, o); p.on('dialog', (d) => { asked.push(d.message()); d.accept(); }); await until(() => p.evaluate(() => { const b = [...document.querySelectorAll('button')].find((e) => /просто посмотреть/.test(e.innerText)); if (b) b.click(); return !!b; }), 4000); return p; };   // окно «Начать рабочий день» закрывает собой страницу
const put = (p, s, v) => p.$eval(s, (e, v) => { e.value = v; for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); }, v);
const hit = (p, s) => p.$eval(s, (e) => e.click()), body = (p) => p.evaluate(() => document.body.innerText.replace(/[\s\u00a0\u202f]+/g, ' '));
const said = (p, re) => until(async () => re.test(await body(p)), 5000);
const fresh = async (p, { desk, sum, debit = sum, date }) => {   // новый документ: затраты и одна строка кассы
  await hit(p, '[data-ed-v="list"]'); await until(() => p.$('#edNewBtn')); await hit(p, '#edNewBtn'); await until(() => p.$('#edPostBtn'));
  if (date) await put(p, '[data-hdr="doc_day"]', date);
  await hit(p, '[data-st="cost"]'); await hit(p, '#edAddLine'); await put(p, '.ed-line [data-k="amount"]', String(debit));
  await hit(p, '[data-st="rko"]'); await put(p, '.ed-line [data-k="desk_id"]', D(desk)); await put(p, '.ed-line [data-k="amount"]', String(sum)); await wait(80);
};
const p = await page('a1', { hash: '#/expdoc' }); T('раздел открывается', await until(() => p.$('#edNewBtn'), 15000), await body(p));

let c = await cnt(); await fresh(p, { desk: 4, sum: 120, date: Y9 }); await hit(p, '#edPostBtn'); T('проведён прошлым днём', await said(p, /Документ РД-\d+ проведён/), await body(p));
T('РКО стоит датой документа', await one("select app_private.kyiv_day(op_at) || ':' || amount from public.cash_ops where purpose like 'РД-%' order by id desc limit 1") === `${Y9}:120.00`, 0); T('лишнего не спросил', !asked.length, asked); await p.screenshot({ path: `${out}/расход — 1 проведён.png` });

// ответ сервера потерялся: документ записан, а человек видит ошибку и жмёт ещё раз
await fresh(p, { desk: 4, sum: 130 }); c = await cnt(); S.net.dropReply = '"status":"posted"'; await hit(p, '#edPostBtn'); T('обрыв: сказано, что не получилось', await said(p, /Не получилось сохранить/), await body(p)); await until(() => p.$eval('#edPostBtn', (e) => !e.disabled));
await hit(p, '#edPostBtn'); await until(() => p.$('#edCancelBtn')); const [d0, o0] = c.split(':').map(Number); T('нажала ещё раз: один документ и один РКО', await cnt() === `${d0 + 1}:${o0 + 1}` && await one('select count(*) from public.cash_ops where amount = 130') === '1', [c, await cnt()]);
await hit(p, '#edPostBtn'); await wait(900); T('«Перепровести»: действует снова один РКО', await one('select count(*) filter (where cancelled_at is null) || \':\' || count(*) from public.cash_ops where amount = 130') === '1:2', 0);
await p.evaluate(() => { const b = document.querySelector('#edCancelBtn'); b.click(); }); await until(async () => await one('select count(*) from public.cash_ops where amount = 130 and cancelled_at is null') === '0'); T('отмена документа отменяет РКО', await one('select count(*) from public.cash_ops where amount = 130 and cancelled_at is null') === '0', 0);

// отказы: понятные слова, ничего не записано
c = await cnt(); await fresh(p, { desk: 2, sum: 77 }); await hit(p, '#edPostBtn'); T('касса один-эс: встал в «Ждёт 1С»', await said(p, /РКО встал в «Ждёт 1С»/), await body(p)); T('касса один-эс: ордера в кассе нет, строка ждёт', await cnt() === `${+c.split(':')[0] + 1}:${c.split(':')[1]}` && await one("select count(*) from app_private.cash_wait where amount = 77 and cancelled_at is null") === '1', await cnt()); await p.screenshot({ path: `${out}/расход — 2 касса один-эс.png` });
c = await cnt(); await fresh(p, { desk: 4, sum: 77, date: await day(-1) }); await hit(p, '#edPostBtn'); T('будущий день: просит проверить дату', await said(p, /Проверьте дату/), await body(p)); T('после отказов ничего не записано', await cnt() === c, [c, await cnt()]);
asked = []; await fresh(p, { desk: 4, sum: 100, debit: 99.99 }); await hit(p, '#edPostBtn'); T('копейка разницы: сказано исправить, ничего не записано', await said(p, /Сумма РКО не равна сумме вкладок/) && !asked.length && await cnt() === c, [asked, await cnt()]);
T('в расходе ошибок страницы нет', !p.errs.length, p.errs); await p.close();
const v = await page('a5', { hash: '#/expdoc' }); await until(() => v.$('[data-ed-v="list"]'), 15000); await wait(700); T('кто кассу только смотрит: кнопки «Новый расход» нет', !(await v.$('#edNewBtn')), 0); await v.close();

// Главная: прошлый день, а сервер остаток не отдал
await S.psql("update public.cash_desks set active = false where name in ('Каса Схід', 'Каса Захід')");
const h = await page('a1', { hash: '#/home' }); const chips = () => h.$eval('#ckChips', (e) => e.innerText.replace(/[\s\u00a0\u202f]+/g, ' ')); await until(() => h.$('#ckChips .ck-chip-tot'), 15000); await until(async () => !(await h.$('#ckBox.ck-busy'))); const now = await chips(); T('сегодня: остатки и «Всего»', /Всего в кассах: \d/.test(now) && !/—/.test(now), now);
const go = async (d) => { await h.evaluate((d) => { const e = document.querySelector('#ckDay'); e.value = d; e.dispatchEvent(new Event('change', { bubbles: true })); }, d); await wait(150); await until(async () => !(await h.$('#ckBox.ck-busy')), 12000); };
await go(Y1); const was = await chips(); T('вчера, сервер ответил: остатки и «Всего»', /Всего в кассах: \d/.test(was) && !/—/.test(was), was);
await S.psql(`alter function public.cash_book(jsonb) rename to cash_book_t; create function public.cash_book(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$ begin if p->>'desk' = '${D(4)}' then raise exception 'нет связи'; end if; return public.cash_book_t(p); end $f$`);
await go(Y9); const gap = await chips(); T('прошлый день, одна касса не ответила: у неё прочерк, «Всего» нет', /Каса нова: —/.test(gap) && !/Всего/.test(gap) && /Каса Центр: \d/.test(gap), gap); await h.screenshot({ path: `${out}/главная — остаток не пришёл.png` });
await go(await day(0)); const again = await chips(); T('сегодня без книги: текущий остаток годится', /Всего в кассах: \d/.test(again) && !/—/.test(again), again); T('на Главной ошибок страницы нет', !h.errs.length, h.errs);
console.log(bad ? `FAIL: не прошло ${bad}` : 'OK'); S.stop(); await br.close(); process.exit(bad ? 1 : 0);
