// Молоко в Donai против настоящих функций базы. DB=<копия с миграциями milk_docs_journal, milk_sync, milk_pair*, milk_health_words, затем donai_reports/seed.sql и seed.sql> node run.mjs. Люди и цифры выдуманные, ИИ-модель не вызывается.
import { spawnSync } from 'node:child_process'; import { readFileSync } from 'node:fs'; import { REPORT_TOOLS } from '../../functions/ai/reports.ts'; import { SITE_TOOLS } from '../../functions/ai/site_tools.ts';
const DB = process.env.DB, ALL = [...REPORT_TOOLS, ...SITE_TOOLS]; let bad = 0, n = 0;
const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${(JSON.stringify(got) || '').slice(0, 900)}, ждали ${JSON.stringify(want)}`)); };
const lit = (v) => v == null ? 'null' : `$q$${typeof v === 'object' ? JSON.stringify(v) : v}$q$`, tail = (x) => '00000000-0000-0000-0000-0000000000' + x; let down = false;
const db = (u) => ({ rpc: async (fn, a = {}) => { if (down) return { data: null, error: { message: 'fetch failed' } }; const cl = JSON.stringify({ sub: tail(u), role: 'authenticated', session_id: tail(u), aal: 'aal1', amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] });
  const q = `select to_json(public.${fn}(${Object.entries(a).map(([k, v]) => `${k} => ${lit(v)}${typeof v === 'object' ? '::jsonb' : ''}`).join(', ')}))`;
  const r = spawnSync('su', ['postgres', '-c', `psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d ${DB}`], { cwd: '/', encoding: 'utf8', input: `begin; set local role authenticated; select set_config('request.jwt.claims', ${lit(cl)}, true) \\g /dev/null\n select set_config('request.jwt.claim.sub', '${tail(u)}', true) \\g /dev/null\n ${q};\n rollback;` });
  if (r.status) { const m = /ERROR:\s+(\w{5}): (.*)/.exec(r.stderr) || [, '', r.stderr.slice(0, 200)]; return { data: null, error: { code: m[1], message: m[2] } }; } return { data: r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null, error: null }; } });
const WHO = { b1: ['milk.docs', 'milk.check', 'milk.report'], c1: ['milk.docs'], c2: ['milk.docs', 'milk.report'], b3: ['milk.docs', 'milk.check', 'milk.report'] }; // c2 и b3: сайт прав не даёт, проверяем вторую стену
const go = async (u, name, i = {}) => { const t = ALL.find((x) => x.tool.name === name); try { return await t.run({ db: db(u), areas: Object.fromEntries(WHO[u].map((x) => [x, 'view'])), today: '2026-12-29' }, i); } catch (e) { return { thrown: String(e.message) }; } };
const D = { from: '2026-12-01', to: '2026-12-29' }; let r;
r = await go('b1', 'milk_day', { day: '2026-12-20' }); const day = r;
T('баланс дня: принято, текст с запятой читается', r.received, { kg: 1500.5, deliveries: 2, sum: 16178 });
T('баланс дня: молоко', r.milk_kg, { morning: 400, received: 1500.5, sold_or_shipped: 300, production: -1000, calculated_end: 600.5, next_morning: 590, difference: 10.5 });
T('баланс дня: обрат', r.skim_kg, { morning: 50, received: 200, sold_or_shipped: 150, production: 350, calculated_end: 450, next_morning: 440, difference: 10 });
T('баланс дня: выпуск', [r.made_kg, r.made?.map((x) => x.product)], [690, ['Кефір 2,5%', 'Сметана 15%']]);
T('баланс дня: страница названа', r.page, 'Молочное сырьё → Баланс дня');
{ // те же цифры, что считает сама страница: берём balance() из assets/milk.js
  const src = readFileSync(new URL('../../../assets/milk.js', import.meta.url), 'utf8'), i = src.indexOf(' function balance(r){'), body = src.slice(i, src.indexOf('\n }\n', i) + 3), rows = (await db('b1').rpc('milk_register', { p: { action: 'day', day: '2026-12-20' } })).data;
  const html = new Function('r', 'day', `const num=v=>Number(String(v??'').replace(',','.'))||0,fmt=x=>x==null?'—':String(Math.round(x*100)/100),date=String,meta={last:day,tabs:Array(6).fill({name:''})},btn=()=>'',cell=String,esc=String;${body};return balance(r)`)(rows, '2026-12-20');
  const cards = [...html.matchAll(/<section><h3>(.*?)<\/h3>(.*?)<\/section>/g)].map((m) => [...m[2].matchAll(/<b>(.*?)<\/b>/g)].map((x) => x[1] === '—' ? 'unknown' : Number(x[1])));
  T('баланс дня: три карточки как на странице', [day.milk_kg, day.fat_units, day.skim_kg].map((x) => Object.values(x)), cards.slice(0, 3)); }
r = await go('b1', 'milk_day', { day: '2026-12-19' }); T('баланс дня: выпуска нет — неизвестно, а не ноль', [r.received?.kg, r.milk_kg?.production, r.milk_kg?.calculated_end, r.milk_kg?.difference], [700, 'unknown', 'unknown', 'unknown']);
r = await go('b1', 'milk_day', { day: '2026-12-27' }); T('баланс дня: дня в таблице нет — пусто и почему', [r.state, /^NOT connected/.test(r.table?.how || ''), /not zero/.test(r.tell || '')], ['empty', true, true]);
r = await go('b1', 'milk_day', { day: '2027-01-10' }); T('баланс дня: будущий день', /not come/.test(r.error || ''));
r = await go('b1', 'milk_journal', { kind: 'skim', ...D }); T('обрат: пришло и ушло отдельно', [r.by_operation, r.total, r.page], [[{ operation: 'shipped', kg: 150, sum: 450, records: 1 }, { operation: 'received', kg: 200, sum: 400, records: 1 }].sort((a, b) => 0), undefined, 'Молочное сырьё → «ОБРАТ»'].map((x, k) => k === 0 && r.by_operation?.[0]?.operation === 'received' ? [...x].reverse() : x));
r = await go('b1', 'milk_journal', { kind: 'sold', ...D }); T('реализация молока: итог, покупатели, до какого дня', [r.total, r.rows?.map((x) => [x.name, x.kg]), r.last_day, /2026-12-20/.test(r.warning || '')], [{ kg: 400, sum: 5064, records: 2 }, [['Покупець Один', 300], ['Покупець Два', 100]], '2026-12-20', true]);
r = await go('b1', 'milk_journal', { kind: 'sold', from: '2026-12-01', to: '2026-12-18' }); T('реализация: таблица за эти дни есть, продаж не было — без предупреждения', [r.state, r.warning], ['empty', undefined]);
r = await go('b1', 'milk_journal', { kind: 'sold', ...D, q: 'два' }); T('реализация молока: один покупатель', [r.total?.kg, r.rows?.length], [100, 1]);
r = await go('b1', 'milk_journal', { kind: 'production', ...D }); T('выпуск: продукты и сколько молока ушло', [r.total, r.rows?.map((x) => [x.name, x.kg])], [{ kg: 690, milk_used_kg: 1000, records: 2 }, [['Кефір 2,5%', 600], ['Сметана 15%', 90]]]);
r = await go('b1', 'milk_journal', { kind: 'production', from: '2026-12-24', to: '2026-12-29' }); T('выпуск: дней ещё нет — пусто и почему', [r.state, r.last_day, /^NOT connected/.test(r.table?.how || '')], ['empty', '2026-12-20', true]);
r = await go('b1', 'milk_intake', D); T('приёмка: вес текстом тоже считается', [r.total?.kg, r.no_weight], [2201, undefined]); T('приёмка: предупреждает, что таблица не подключена', [/2026-12-20/.test(r.warning || ''), /^NOT connected/.test(r.table?.how || '')], [true, true]);
r = await go('c1', 'milk_day', { day: '2026-12-20' }); T('приёмщица без сверки: баланс видит, состояние таблицы нет', [r.received?.deliveries, r.table], [2, undefined]);
for (const u of ['c2', 'b3']) for (const [t, a] of [['milk_day', { day: '2026-12-20' }], ['milk_journal', { kind: 'sold', ...D }]]) { r = await go(u, t, a); T(`${u}: ${t} закрыт базой`, /no access/.test(r.thrown || r.error || '')); }
down = true; r = await go('b1', 'milk_day', { day: '2026-12-20' }); T('связь пропала — сбой, а не пусто', [r.state, /fetch failed/.test(r.thrown || '')], [undefined, true]); down = false;
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
