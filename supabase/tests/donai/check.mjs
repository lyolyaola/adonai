// Сверка справочника Donai с настоящим сайтом: каждая ссылка открывается в браузере, каждый раздел меню и каждая вкладка есть в справочнике.
// QA_API=… QA_SITE=… BR=… [LOCAL=1 DB=…] node check.mjs <папка для снимков>. Люди и данные выдуманные. Гонять при каждом выпуске.
import fs from 'node:fs'; import { spawnSync } from 'node:child_process';
const { QA_API: API, QA_SITE: SITE, QA_SERVICE_KEY: SRV = 'srv', LOCAL, DB = 'postgres' } = process.env, OUT = process.argv[2] || '/tmp', { launch, wait } = await import(process.env.BR); fs.mkdirSync(OUT, { recursive: true });
let bad = 0, n = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${(JSON.stringify(got) || '').slice(0, 500)}, ждали ${JSON.stringify(want)}`)); };
const psql = (q) => { const a = ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], r = LOCAL ? spawnSync('su', ['postgres', '-c', 'psql ' + a.join(' ')], { input: q, encoding: 'utf8', cwd: '/' }) : spawnSync('psql', a, { input: q, encoding: 'utf8' }); if (r.status) { console.log('БЛОКЕР: ' + r.stderr); process.exit(2); } };
const id = (u) => '00000000-0000-0000-0000-0000000000' + u, PW = {};
for (const u of ['a1', 'd7']) { PW[u] = 'Qa-' + Math.random().toString(36).slice(2, 12) + '7'; const h = { apikey: SRV, authorization: 'Bearer ' + SRV, 'content-type': 'application/json' }, b = { id: id(u), email: u + '@test.invalid', password: PW[u], email_confirm: true };
  let r = await fetch(API + '/auth/v1/admin/users', { method: 'POST', headers: h, body: JSON.stringify(b) }); if (!r.ok) r = await fetch(API + '/auth/v1/admin/users/' + id(u), { method: 'PUT', headers: h, body: JSON.stringify({ password: PW[u] }) }); if (!r.ok) { console.log('БЛОКЕР: люди', r.status); process.exit(2); } }
psql(`set session_replication_role = replica; insert into public.app_users(user_id, role, full_name, status, email, sections) values ('${id('a1')}','owner','Власниця Тестова','active','a1@test.invalid','{}'),('${id('d7')}','member','Касир Тестовий','active','d7@test.invalid','{}')
 on conflict (user_id) do update set role = excluded.role, status = 'active'; insert into public.user_access(user_id, area, can_view, can_edit) values ('${id('d7')}','cash.journal',true,true) on conflict do nothing; insert into public.user_scope(user_id, kind, ref) values ('${id('d7')}','company','*'),('${id('d7')}','desk','*') on conflict do nothing;
 insert into app_private.milk_sheet(tab, source_file, source_gid, source_at, title, formulas, expected, verified) select g, 'ТЕСТ', 1, now(), (array['Молоко','ОБРАТ','Реализация молока','Производство','Жиробаланс','Обрат баланс'])[g + 1], '[]', 0, false from generate_series(0, 5) g on conflict do nothing;
 insert into public.gl_accounts(code, name_uk, name_ru, name_en, kind, sort) values ('311','Рахунок','Счёт','Account','A',1),('301','Каса','Касса','Cash','A',2) on conflict do nothing;
 delete from app_private.sec_state where key = 'code_required';`);
const br = await launch(), errs = [], ai = [];
const page = async (u, w = 1280, h = 820, mob = false) => { const cx = await br.createBrowserContext(), pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(String(e))); pg.on('request', (r) => { if (r.method() === 'POST' && /functions\/v1\/ai/.test(r.url())) ai.push(r.url()); }); await pg.setViewport({ width: w, height: h, isMobile: mob, hasTouch: mob, deviceScaleFactor: mob ? 2 : 1 });
  await pg.evaluateOnNewDocument(() => { if (!localStorage.getItem('adonai.lang')) localStorage.setItem('adonai.lang', 'ru'); }); await pg.goto(SITE + '/index.html'); await pg.waitForSelector('#email', { timeout: 20000 }); await pg.type('#email', u + '@test.invalid'); await pg.type('#password', PW[u]); await pg.click('#loginBtn'); await pg.waitForSelector('#sidebar', { timeout: 20000 }); await wait(600); return pg; };
const pg = await page('a1'), V = await pg.evaluate(() => Donai.v);
// меню сайта = разделы справочника
const menu = await pg.$$eval('.nav-item[data-nav]', (L) => [...new Set(L.map((x) => x.dataset.nav))]), secs = await pg.evaluate(() => [...new Set(Donai.items.filter((x) => !x.no).map((x) => x.s))]);
T('каждый раздел меню есть в справочнике', menu.filter((x) => !secs.includes(x)), []); T('в справочнике нет разделов, которых нет в меню', secs.filter((x) => !menu.includes(x)), []);
// где искать выбранную вкладку на каждой странице
const ON = { receipts: '#rcKinds .btn-lit', reports: '#rTab .on', ledger: '.ldtabs .ldon', fleet: '.fl-tabs .on', milk: '#mk-tab', sales: '.so-mode .on' };
const items = await pg.evaluate(() => Donai.items.map((x) => ({ id: x.id, s: x.s, no: x.no, tab: x.tab, d: x.d, hash: x.hash, name: x.name && x.name[0] }))), wrong = [];
for (const x of items.filter((y) => !y.no)) {
  await pg.evaluate((g) => Donai.go(g), { id: x.id, from: '2026-12-01', to: '2026-12-02' }); await wait(450);
  let r; for (let i = 0; i < 25; i++) { r = await pg.evaluate((s, sel) => { const e = sel && document.querySelector(sel); return { hash: location.hash, on: document.querySelector('.nav-item.active')?.dataset.nav, title: document.querySelector('#main h1')?.innerText || '', tab: e ? (e.tagName === 'SELECT' ? e.selectedOptions[0]?.innerText : e.textContent.replace(/\s*\d+$/, '')) : null, dates: [...document.querySelectorAll('#main input[type=date]')].slice(0, 2).map((d) => d.value), text: document.querySelector('#main')?.innerText.slice(0, 1500) || '' }; }, x.s, ON[x.s]); if (r.title && (!(x.tab || x.id === 'sales.agents') || (r.tab || '').trim() === x.name)) break; await wait(200); }
  if (r.on !== x.s) wrong.push(`${x.id}: открылся «${r.on}»`); else if (!r.title) wrong.push(x.id + ': нет заголовка');
  else if ((x.tab || x.id === 'sales.agents') && (r.tab || '').trim() !== x.name) wrong.push(`${x.id}: вкладка «${r.tab}», ждали «${x.name}»`);
  else if (x.name && !x.tab && !(r.text + r.title).includes(x.name) && !['cash'].includes(x.id)) wrong.push(`${x.id}: на странице нет слов «${x.name}»`);
  if (x.d && r.dates.length && r.dates.join() !== '2026-12-01,2026-12-02') wrong.push(`${x.id}: период ${r.dates}`);
}
T(`каждая ссылка открывает своё место (${items.filter((y) => !y.no).length})`, wrong, []);
// вкладки страниц, которых нет в справочнике
const tabsOf = async (go, sel) => { await pg.evaluate((g) => Donai.go({ id: g }), go); await wait(1500); return pg.$$eval(sel, (L) => L.map((x) => x.innerText.replace(/\s*\d+$/, '').trim())); }, lost = [];
for (const [g, s, sel, skip] of [['receipts.main', 'receipts', '#rcKinds button', []], ['reports.acc', 'reports', '#rTab button', []], ['ledger.osv', 'ledger', '.ldtabs button', ['Анализ счёта', 'Карточка счёта', 'Журнал проверок']], ['fleet.routes', 'fleet', '.fl-tabs button', []]]) { const L = await tabsOf(g, sel); if (!L.length) lost.push(s + ': вкладки не найдены'); for (const t of L) if (!skip.includes(t) && !items.some((x) => x.s === s && x.name === t)) lost.push(`${s}: «${t}»`); }
T('у каждой вкладки сайта есть пункт справочника', lost, []);
// разговор: ответ сразу, без обращения к ИИ, кнопка открывает
await pg.evaluate(() => { location.hash = '#/home'; }); await wait(500); await pg.click('.ai-float, [data-act=ai]').catch(() => pg.$eval('[data-act=ai]', (b) => b.click())); await pg.waitForSelector('#aiIn'); const was = ai.length;
T('имя в окне помощника', /Donai/.test(await pg.$eval('.ai-head', (e) => e.innerText)) && !/ИИ-помощник/.test(await pg.evaluate(() => document.body.innerText)));
await pg.type('#aiIn', 'Где мои накладные за вчера?'); await pg.keyboard.press('Enter'); await pg.waitForSelector('[data-go]', { timeout: 3000 }); await wait(200); await pg.screenshot({ path: OUT + '/ответ со ссылкой.png' });
T('ответ из справочника без ИИ', ai.length, was); await pg.click('[data-go]'); await wait(1200); const y = await pg.evaluate(() => { const d = new Date(Date.now() - 864e5); return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' }); });
T('«Открыть»: нужный журнал за вчера', await pg.evaluate(() => [location.hash, document.querySelector('#rcTitle').innerText, ...[...document.querySelectorAll('#rcFlt input[type=date]')].map((i) => i.value)]), ['#/receipts', 'Поступление товаров и услуг', y, y]); await pg.screenshot({ path: OUT + '/открылся журнал.png' });
await pg.type('#aiIn', 'Сколько денег на счетах?'); await pg.keyboard.press('Enter'); await wait(800); T('вопрос о цифрах уходит к ИИ', ai.length, was + 1);
T('разговор пережил перезагрузку, кнопка на месте', await (async () => { await pg.reload(); await pg.waitForSelector('#sidebar', { timeout: 15000 }); await wait(500); await pg.$eval('[data-act=ai]', (b) => b.click()); await wait(400); return (await pg.$$('[data-go]')).length > 0; })());
// кассир на телефоне: чужого не предлагает
const m = await page('d7', 390, 780, true); await m.$eval('[data-act=ai]', (b) => b.click()); await m.waitForSelector('#aiIn');
const ask = async (q) => { await m.$eval('#aiIn', (i) => { i.value = ''; }); await m.type('#aiIn', q); await m.keyboard.press('Enter'); await wait(500); return m.evaluate(() => { const L = [...document.querySelectorAll('.ai-msg:not(.me)')].at(-1), g = L.nextElementSibling; return [L.innerText, g && g.classList.contains('ai-go') ? g.querySelectorAll('button').length : 0]; }); };
const a1 = await ask('где касса'); T('кассир: своя касса — с кнопкой', a1[1], 1); const a2 = await ask('где зарплатная ведомость'); T('кассир: закрытый раздел без названия и кнопки', [a2[1], /Среди открытых вам/.test(a2[0]), /Зарплат/.test(a2[0])], [0, true, false]);
T('телефон: ничего не вылезает, кнопка крупная', await m.evaluate(() => [document.documentElement.scrollWidth <= innerWidth + 1, [...document.querySelectorAll('.ai-go .btn')].every((b) => b.getBoundingClientRect().height >= 40)]), [true, true]); await m.screenshot({ path: OUT + '/телефон.png' });
await m.click('[data-go]'); await wait(900); T('телефон: открылась касса, окно закрылось', await m.evaluate(() => [location.hash, !document.querySelector('#aiBox')]), ['#/cash', true]);
const no = await m.evaluate(() => { sessionStorage.setItem('adonai.go', JSON.stringify({ s: 'reports', tab: 'cost' })); location.hash = '#/reports/cost'; return new Promise((r) => setTimeout(() => r(location.hash), 600)); }); T('прямая ссылка на закрытое не открывает', /reports/.test(no), false);
T('ошибок страницы нет', errs, []); await br.close(); console.log(`ИТОГО: ${n - bad} из ${n}, справочник ${V}`); process.exit(bad ? 1 : 0);
