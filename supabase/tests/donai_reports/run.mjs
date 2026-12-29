// Отчёты Donai (reports.ts) против настоящих функций базы, входом разных людей. DB=<копия с seed.sql> node run.mjs. Люди и цифры выдуманные, ИИ-модель не вызывается.
import { spawnSync } from 'node:child_process'; import { REPORT_TOOLS } from '../../functions/ai/reports.ts';
const DB = process.env.DB; let bad = 0, n = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${(JSON.stringify(got) || '').slice(0, 700)}, ждали ${JSON.stringify(want)}`)); };
const lit = (v) => v == null ? 'null' : `$q$${typeof v === 'object' ? JSON.stringify(v) : v}$q$`, tail = (x) => '00000000-0000-0000-0000-0000000000' + x;
const sql = (u, q) => { const cl = JSON.stringify({ sub: tail(u), role: 'authenticated', session_id: tail(u), aal: 'aal1', amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] });
  const r = spawnSync('su', ['postgres', '-c', `psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d ${DB}`], { cwd: '/', encoding: 'utf8', input: `begin; set local role authenticated; select set_config('request.jwt.claims', ${lit(cl)}, true) \\g /dev/null\n select set_config('request.jwt.claim.sub', '${tail(u)}', true) \\g /dev/null\n set local statement_timeout = '20s';\n${q};\nrollback;` });
  if (r.status) { const m = /ERROR:\s+(\w{5}): (.*)/.exec(r.stderr) || [, '', r.stderr.slice(0, 200)]; return { data: null, error: { code: m[1], message: m[2] } }; } return { data: r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null, error: null }; };
let down = false;
const db = (u) => ({ rpc: async (fn, a = {}) => down ? { data: null, error: { message: 'fetch failed' } } : sql(u, `select to_json(public.${fn}(${Object.entries(a).map(([k, v]) => `${k} => ${lit(v)}${typeof v === 'object' ? '::jsonb' : ''}`).join(', ')}))`),
  from: (t) => { const w = []; let ord = '', c = '*'; const o = { select: (x) => { c = x; return o; }, ilike: (k, v) => { w.push(`${k} ilike ${lit(v)}`); return o; }, neq: (k, v) => { w.push(`${k} <> ${v}`); return o; }, order: (k) => { ord = ` order by ${k} desc`; return o; }, limit: async (l) => { const r = sql(u, `select coalesce(json_agg(x), '[]') from (select ${c} from public.${t}${w.length ? ' where ' + w.join(' and ') : ''}${ord} limit ${l}) x`); return { ...r, count: r.data?.length }; } }; return o; } });
const ALL = [...new Set(REPORT_TOOLS.flatMap((t) => t.areas))].filter((x) => x !== '*'), areas = (l) => Object.fromEntries(l.map((x) => [x, 'view']));
const WHO = { b1: [...ALL, 'data.cost'], b2: ['doc.move'], b3: ALL, b5: ['doc.writeoff'], b4: ['acc.ledger', 'acc.reports', 'salary.sheet', 'salary.bank', 'spend.all'] }; // b3: права в списке есть, а база не пускает — проверяем вторую стену
const go = async (u, name, i = {}) => { const t = REPORT_TOOLS.find((x) => x.tool.name === name); try { return await t.run({ db: db(u), areas: areas(WHO[u]), today: process.env.TODAY || '2026-12-29' }, i); } catch (e) { return { thrown: String(e.message) }; } };
const D = { from: '2026-12-01', to: '2026-12-29' }; let r;
r = await go('b1', 'payment_calendar'); T('календарь: в срок и просрочено отдельно', [r.to_pay_in_period, r.overdue?.sum, r.rows?.map((x) => x.whom)], [{ n: 1, sum: { UAH: 900 } }, { UAH: 8000 }, ['Постачальник А', 'Постачальник Б']]);
r = await go('b1', 'payment_calendar', { company: 'Другий' }); T('календарь: отбор по организации', [r.organization, r.to_pay_in_period?.n, r.overdue?.n], ['ТОВ Другий', 0, 1]);
r = await go('b4', 'payment_calendar'); T('календарь: чужая организация не видна', [r.rows?.map((x) => x.whom), /bank/.test(r.balances_closed)], [['Постачальник А'], true]);
r = await go('b1', 'accountable', D); T('подотчёт: сколько должны', [r.still_owe, r.given, r.returned, r.page_total], [{ n: 2, sum: 650 }, 1050, 400, 650]);
r = await go('b1', 'accountable', { ...D, person: 'дубова' }); T('подотчёт: документы человека', [r.person?.balance, r.documents?.map((x) => x.what)], [600, ['returned', 'given']]);
r = await go('b1', 'accountable', { ...D, person: 'Невідома' }); T('подотчёт: нет такого — пусто, а не ошибка', r.state, 'empty');
r = await go('b1', 'ledger', D); T('ОСВ: счета и знаки', r.rows?.map((x) => [x.account, x.start, x.debit, x.credit, x.end]), [['311', 500, 100, 7300, -6700], ['301', 0, 0, 100, -100], ['631', -500, 7300, 0, 6800]]);
r = await go('b1', 'ledger', { ...D, account: '311', company: 'Перший', entries: true }); T('счёт: обороты, с чем и проводки', [r.end, r.with_accounts, r.entries?.n], [300, [{ account: '631', name: 'Поставщики', debit: 0, credit: 300 }, { account: '301', name: 'Касса', debit: 100, credit: 0 }], 2]);
r = await go('b4', 'ledger', { ...D, account: '311' }); T('бухгалтер одной организации: только её цифры', [r.debit, r.credit], [100, 300]);
r = await go('b4', 'ledger', { ...D, company: 'Другий' }); T('бухгалтер одной организации: чужую не назвать', /not found or not open/.test(r.error || ''));
r = await go('b1', 'stock_docs', { kind: 'production', ...D }); T('выпуск: в один-эс нет суммы — так и сказано', [r.documents, r.sum], [1, '1C sends no sum for these documents']);
r = await go('b5', 'stock_docs', { kind: 'writeoff', ...D }); T('списания: себестоимость закрыта — сказано, что закрыта', [r.documents, r.sum], [1, 'hidden from this person']);
r = await go('b1', 'stock_docs', { kind: 'transfer', ...D }); T('перемещения: сколько и какие', [r.documents, r.rows?.map((x) => x.no), r.sum], [2, ['П-2', 'П-1'], 150]);
r = await go('b2', 'stock_docs', { kind: 'writeoff', ...D }); T('списания закрыты тому, у кого только перемещения', /^no access/.test(r.error || ''));
r = await go('b2', 'stock_docs', { kind: 'transfer', from: '2026-10-01', to: '2026-10-05' }); T('перемещения: за пустой период пусто', [r.state, r.documents], ['empty', undefined]);
r = await go('b1', 'payroll_sheet', { month: '2026-12' }); T('ведомость: часы, люди, без ставки', [r.status, r.people, r.without_rate, r.totals?.hours], ['draft', 2, 1, 23]);
r = await go('b1', 'payroll_sheet', { month: '2026-12', person: 'лісова' }); T('ведомость: один человек', [r.rows?.length, r.rows?.[0]?.hours], [1, 18]);
r = await go('b1', 'bank_payroll', { month: '2026-12' }); T('выплаты Привата: сумма и сбои', [r.sum, r.people, r.failed?.n], [3999, 3, 1]);
r = await go('b4', 'bank_payroll', { month: '2026-12' }); T('выплаты Привата: чужая организация не видна', [r.sum, r.people], [3000, 2]);
r = await go('b1', 'expense_docs', { what: 'docs', month: '2026-12' }); T('универсальный расход', [r.documents, r.posted?.costs], [1, 250]);
r = await go('b1', 'expense_docs', { what: 'assets', month: '2026-12' }); T('амортизация', [r.wear_this_month, r.wear_total, r.left_value], [100, 200, 3400]);
r = await go('b1', 'crews', { day: '2026-12-28' }); T('экипажи за день: выдано и нет', [r.loaders_pay, r.rows?.map((x) => x.handed_out)], [{ total: 1300, handed_out: 600 }, [true, false]]);
r = await go('b1', 'crews', { month: '2026-12' }); T('экипажи за месяц', [r.loaders_pay, r.drivers?.map((x) => x.days)], [{ total: 1300, handed_out: 600 }, [1, 2]]);
r = await go('b1', 'crews', { day: '2026-12-01' }); T('экипажи: день не заполнен', r.state, 'empty');
r = await go('b1', 'trips', { ...D, car: 'біла' }); T('рейсы и затраты машины', [r.trips, r.km, r.costs?.total, r.costs?.litres, r.costs?.per_km], [1, 80, 400, 8, 5]);
r = await go('b1', 'trips', { ...D, car: 'машина' }); T('рейсы: машин две — переспросить', r.several_cars?.length, 2);
r = await go('b1', 'reconciliation_acts', { only_differences: true }); T('акты сверок в гривнах', [r.acts, r.rows?.some((x) => x.difference === 10)], [2, true]);
r = await go('b1', 'reconciliation_acts', { limit: 1 }); T('акты сверок: расхождения по всем, а не по показанным', [r.acts, r.with_difference, r.not_agreed, r.rows?.length], [3, 2, 2, 1]);
r = await go('b1', 'accounting_audit', { month: '2026-12' }); T('аудит: есть проверки', !!r.counts && Array.isArray(r.problems), true);
{ const g = r.problems.find((x) => /последовательность/.test(x.what)), o = await go('b1', 'ledger', D); T('пересчёт проводок: не советует ни аудит, ни ОСВ', [/^do NOT advise/.test(g?.what_to_do || ''), g?.detail, /^do NOT advise/.test(o.recalculation || ''), /preliminary/.test(o.warning || '')], [true, undefined, true, true]); }
r = await go('b1', 'milk_lab', D); T('лаборатория: снимков нет — пусто', r.state, 'empty');
r = await go('b1', 'sales_motivation', { month: '2026-12' }); T('мотивация: продаж нет — пусто', r.state, 'empty');
// человек без доступа: каждую страницу закрывает сама база
const args = { milk_day: { day: '2026-12-20' }, milk_journal: { kind: 'sold' }, stock_docs: { kind: 'transfer', ...D }, expense_docs: { what: 'docs' }, crews: { day: '2026-12-28' } };
const open = []; for (const t of REPORT_TOOLS) { const x = await go('b3', t.tool.name, args[t.tool.name] || {}); if (!/no access/.test(x.thrown || x.error || '')) open.push(t.tool.name + ': ' + JSON.stringify(x).slice(0, 160)); } T('без доступа: все отчёты отвечают «нет доступа»', open.filter((x) => !/^reconciliation_acts: \{"state":"empty"/.test(x)), []);
down = true; r = await go('b1', 'ledger', D); T('связь пропала — это сбой, а не пусто', [r.state, /fetch failed/.test(r.thrown || '')], [undefined, true]);
r = await go('b1', 'ledger', { from: '2026-12-10', to: '2026-12-01' }); T('даты наоборот', /later/.test(r.error || '')); down = false;
T('инструменты только читают', REPORT_TOOLS.filter((t) => /"(save|set|del|add|post|grant|review|begin|finish|receive)"/.test(t.run.toString())).map((t) => t.tool.name), []);
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
