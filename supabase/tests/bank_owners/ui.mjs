// «Банк»: снаружи владельцы, внутри счета. Настоящие файлы сайта в jsdom, вместо сервера выдуманные ответы; в интернет ничего не уходит.
// JSD=<путь к jsdom> node ui.mjs <корень>
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const { JSDOM, VirtualConsole } = createRequire(import.meta.url)(process.env.JSD || 'jsdom');
const root = path.resolve(process.argv[2] || '.'), rd = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let bad = 0; const T = (n, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + n + (ok ? '' : '\n   есть  ' + JSON.stringify(got) + '\n   нужно ' + JSON.stringify(want))); };
const kyiv = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date(Date.now() - n * 864e5));
const today = kyiv(0), old = kyiv(400), ib = (mfo, n) => 'UA00' + mfo + String(n).padStart(19, '0');
const CO = [['1111111111', 'ФОП Яблунева Вигадана'], ['2222222222', 'ФОП Абрикосов Вигаданий'], ['11111111', 'ТОВ ПРИКЛАД'], ['22222222', 'БЕЗ ЗАЛИШКУ']].map(([code, name], i) => ({ id: 'c' + i, code, name, token_status: 'работает', last_success_at: new Date().toISOString(), accounts: 1, active: true }));
// счёт: код, IBAN, название, валюта, остаток, последняя операция, приход, расход за период
const A = [['1111111111', ib('305299', 1001), 'Поточний', 'UAH', 100, today, 30, 10], ['1111111111', ib('305299', 1002), 'РКО ЗП', 'UAH', 0, old, 0, 0], ['1111111111', ib('305299', 1003), 'Поточний', 'UAH', 7, old, 0, 0], ['1111111111', ib('305299', 1004), 'Поточний', 'USD', 5, today, 0, 0],
  ['2222222222', ib('305299', 2001), 'Поточний', 'UAH', 0, today, 40, 40], ['2222222222', ib('305299', 2002), 'Депозит', 'UAH', 0, old, 0, 0],
  ['11111111', ib('305299', 3001), 'Поточний', 'UAH', 2000.5, today, 0, 500], ['11111111', ib('305299', 3002), 'Поточний', 'UAH', 0, old, 0, 0]];
const PEND = [['c2', ib('307770', 3009)], ['c3', ib('307770', 4001)]];
const nameOf = (c) => CO.find((x) => x.code === c).name;
async function site({ lang = 'ru', role = 'owner', hash = '#/bank', connFail = false, ls = {}, co = {}, ab = {}, errAcc = '', abal = null } = {}) {
  const errs = [], vc = new VirtualConsole(); vc.on('jsdomError', (e) => { if (!/Not implemented|Could not parse CSS/.test(e.message)) errs.push(e.message); });
  const html = rd('index.html').replace(/<script[^>]*><\/script>/g, '').replace(/<link[^>]*>/g, '').replace(/<meta http-equiv[^>]*>/g, '');
  const dom = new JSDOM(html, { url: 'https://stand.invalid/' + hash, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc }), w = dom.window;
  w.localStorage.setItem('adonai.session.v1', JSON.stringify({ access_token: 'x', refresh_token: 'y', expires_at: 4e9, user: { id: 'u1', email: 'a@stand.invalid' } })); w.localStorage.setItem('adonai.lang', lang);
  for (const [k, v] of Object.entries(ls)) w.localStorage.setItem(k, v);
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} }); w.scrollTo = () => {};
  w.ResizeObserver = w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.addEventListener('unhandledrejection', (e) => errs.push(String(e.reason)));
  const log = [];
  const J = (b, s = 200) => ({ ok: s < 400, status: s, headers: { get: () => (Array.isArray(b) ? '0-0/' + b.length : null) }, text: async () => JSON.stringify(b), json: async () => b, blob: async () => ({}) });
  w.fetch = async (u, o = {}) => { u = String(u); const f = u.replace(/^.*\/rest\/v1\//, '').split('?')[0], p = o.body ? JSON.parse(o.body) : {}; log.push(f);
    if (f === 'rpc/app_my_access') return J({ role, admin: false, accountant: role !== 'owner', sections: ['bank', 'companies'], edit_sections: [], areas: { 'bank.journal': 'v', 'bank.balances': 'v', 'bank.accounts': 'v', 'ref.companies': 'v' }, journal: false, director: role === 'director' });
    if (f === 'site_balances') return J(A.map(([c, account, account_name, currency, balance]) => ({ account, account_name, company_code: c, company: nameOf(c), currency, balance, balance_date: today, state: account === ib('305299', 3001) ? 't' : account === ib('305299', 2002) ? 'c' : 'a' })).concat(abal ? [[PEND[0][1], '11111111', -500, 999500], [PEND[1][1], '22222222', 70, 70]].map(([account, company_code, balance, available]) => ({ account, account_name: 'Поточний', company_code, company: nameOf(company_code), currency: 'UAH', balance, available, balance_date: today, fetched_at: today + 'T01:20:00Z', history_from: abal, state: 'a' })) : []));
    if (f === 'site_account_stats') return J(A.map((a) => ({ account: a[1], last_op_date: a[5], last_op_at: a[5] + 'T08:15:00Z' })).concat({ account: PEND[0][1], last_op_date: today, last_op_at: today + 'T09:00:00Z' }));
    if (f === 'bank_connections') return connFail ? J({ message: 'x' }, 500) : J(A.map((a) => ({ account: a[1], name: a[2], provider: 'p', company_id: CO.find((x) => x.code === a[0]).id, last_ok_at: old + 'T01:00:00Z', ...(a[1] === errAcc ? { last_error: 'HTTP 500', last_error_at: today + 'T01:00:00Z' } : {}) })).concat(PEND.map(([company_id, account]) => ({ account, name: 'Поточний', provider: 'a', company_id }))));
    if (f === 'rpc/site_account_period') return J(A.map((a) => ({ account: a[1], income: a[6], expense: a[7], ops: a[6] || a[7] ? 2 : 0, opening: p.p_from ? a[4] - a[6] + a[7] : null, closing: a[4] })).concat(abal ? PEND.map(([, account], i) => ({ account, income: i ? 0 : 20, expense: 0, ops: i ? 0 : 1, opening: p.p_from && p.p_from >= abal ? (i ? 70 : -520) : null, closing: i ? 70 : -500 })) : []));
    if (f === 'rpc/abank_status') return J({ stage: 3, companies: ['11111111', '22222222'].map((tax_id) => ({ tax_id, status: 'работает', enabled: true, last_ok_at: today + 'T05:00:00Z', last_payments_at: today + 'T01:00:00Z', ...ab[tax_id] })) });
    if (f === 'rpc/app_tax_limits') return J({ year: 2026, rows: [{ code: '1111111111', lim: 1000, v: 500, pct: 50 }] });
    if (f === 'rpc/bank_journal') return J({ rows: [], count: 0 });
    if (/compan/.test(f) && !/modules/.test(f)) return J(CO.map((c) => ({ ...c, ...(c.code === '22222222' ? { token_status: 'нет токена', active: false, last_success_at: null } : {}), ...co[c.code] })));
    return J(/^rpc\//.test(f) ? null : []); };
  for (const m of rd('index.html').matchAll(/<script src="(assets\/[^"?]+)/g)) try { w.eval(rd(m[1])); } catch (e) { errs.push(m[1] + ': ' + e.message); }
  const until = async (fn, ms = 9000) => { const t0 = Date.now(); for (;;) { let v; try { v = fn(); } catch {} if (v || Date.now() - t0 > ms) return v; await new Promise((r) => setTimeout(r, 25)); } };
  const $ = (s) => w.document.querySelector(s), $$ = (s) => [...w.document.querySelectorAll(s)], tx = (e) => (e ? e.textContent.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim() : '');
  const go = async (h, sel) => { w.location.hash = h; await until(() => $(sel)); await new Promise((r) => setTimeout(r, 120)); };
  await until(() => $('#accGroups .al-row') || $('#accGroups .empty') || $('#accTitle')); await new Promise((r) => setTimeout(r, 150));
  return { w, $, $$, tx, until, go, errs, log, row: (r) => ({ n: tx(r.querySelector('.al-name')), s: tx(r.querySelector('.al-sub')), b: tx(r.querySelector('.al-bk')), v: [...r.querySelectorAll(':scope > .al-num')].map(tx), h: r.getAttribute('href') }) };
}
{ const S = await site(), R = S.$$('#accGroups a.al-owner').map(S.row);
  T('снаружи одна строка на владельца: сначала ТОВ, потом ФОП по алфавиту', R.map((r) => r.n), ['БЕЗ ЗАЛИШКУ', 'ТОВ ПРИКЛАД', 'ФОП Абрикосов Вигаданий', 'ФОП Яблунева Вигадана']);
  T('снаружи нет «Скрыть нулевые» и номеров счетов', [S.$$('[data-hide]').length, S.$$('.al-tail').length], [0, 0]);
  T('банки и число счетов владельца', R.map((r) => r.b), ['А-Банк 1', '3 счёта', 'Приват 2', 'Приват 4']);
  T('банков два: под организацией строка каждого банка со своим остатком', S.$$('#accGroups .al-sb').map(S.row).map((r) => [r.n, r.b, r.v[3], r.h]), [['Приват', '2 счёта', '2 000,50₴', '#/bank/co/11111111'], ['А-Банк', '1 счёт', 'банк не прислал', '#/bank/co/11111111']]);
  T('нет «общего» без оговорки: где А-Банка нет в сумме, это сказано', [S.$$('#accGroups .al-only').map(S.tx), S.tx(S.$('#curTotals .tb-label'))], [['без А-Банка', 'без А-Банка'], 'Всего на счетах · без А-Банка']);
  T('группы: сверху ТОВ, ниже ФОП, у каждой число, счета и сумма', S.$$('#accGroups .al-grp').map(S.row).map((r) => [r.n, r.b, r.v[3]]), [['ТОВ2', '4 счёта', '2 000,50₴без А-Банка'], ['ФОП2', '6 счетов', '107,00₴5,00$']]);
  T('на телефоне без «ФОП» и отчества', S.$$('#accGroups a.al-owner .al-co').map((e) => { const c = e.cloneNode(true); c.querySelectorAll('.al-x').forEach((x) => x.remove()); return S.tx(c); }), ['БЕЗ ЗАЛИШКУ', 'ПРИКЛАД', 'Абрикосов Вигаданий', 'Яблунева Вигадана']);
  T('«Личной карты» в «Банке» нет', /Личная карта/.test(S.tx(S.$('#main'))), false);
  T('сумма владельца: все его счета, скрытые тоже; валюты отдельно', R[3].v, ['87,005,00', '+30,000', '−10,000', '107,00₴5,00$']);
  T('владелец без остатков: прочерки, а не нули', R[0].v, ['—', '—', '—', 'банк не прислал']);
  T('ТОВ: на начало, пришло, ушло, на конец', R[1].v, ['2 500,50', '0', '−500,00', '2 000,50₴без А-Банка']);
  T('наверху: сумма всех счетов', S.$$('#curTotals .tb-sum').map(S.tx), ['2 107,50₴', '5,00$']);
  T('наверху: организаций столько же, сколько строк', /10 счетов · 4 организации · ?А-Банк не прислал остаток: 2 счёта/.test(S.tx(S.$('#curTotals .tb-meta'))), true);
  T('строка ведёт к счетам владельца', R.map((r) => r.h), ['#/bank/co/22222222', '#/bank/co/11111111', '#/bank/co/2222222222', '#/bank/co/1111111111']);
  await S.go('#/bank/co/1111111111', '#accGroups [data-hide]'); let I = S.$$('#accGroups a.al-row').map(S.row);
  T('внутри заголовок — владелец, назад — «Банк»', [S.tx(S.$('#listTitle')), S.$('.back-link').getAttribute('href')], ['ФОП Яблунева Вигадана', '#/bank']);
  T('внутри счета, нулевой и неактивный скрыты', I.map((r) => r.n), ['Приват1001', 'Приват1004']);
  T('один банк: строка банка с токеном, числом счетов и суммой', S.$$('.al-bank').map(S.row).map((r) => [r.n, r.s, r.v[3]]), [['ПриватБанк', 'токен работает4 счёта · скрыто 2', '107,00₴5,00$']]); T('у счёта банк, цифры, название', I.map((r) => r.s), ['Текущий счёт', 'Текущий счёт · USD']);
  T('«Скрыто 2 · показать»', S.tx(S.$('#showAllAcc')), 'Скрыто 2 · показать');
  T('итого внутри: все счета владельца, скрытые названы', S.$$('.al-total').map((r) => S.tx(r.querySelector('.al-sub')) + ' = ' + S.tx(r.querySelector('.al-close'))), ['3 счёта · скрыто 2 = 107,00₴']);
  T('справка о лимите под счетами', !!(S.$('#accGroups').compareDocumentPosition(S.$('#coReport')) & 4) && /Годовой лимит/.test(S.tx(S.$('#coReport'))), true);
  S.$('[data-hide="zero"]').click(); T('без «Скрыть нулевые» неактивные всё ещё скрыты', [S.$$('#accGroups a.al-row').length, S.tx(S.$('#showAllAcc'))], [2, 'Скрыто 2 · показать']);
  S.$('#showAllAcc').click(); T('«показать» открывает все счета', [S.$$('#accGroups a.al-row').length, !!S.$('#showAllAcc')], [4, false]);
  T('выбор запомнен', JSON.parse(S.w.localStorage.getItem('adonai.bank.hide')), { zero: false, idle: false });
  await S.go('#/bank/' + ib('305299', 1001), '#accTitle'); await S.until(() => /co/.test(S.$('#accBack').getAttribute('href')));
  T('со счёта назад — к счетам владельца', [S.$('#accBack').getAttribute('href'), S.tx(S.$('#accBack'))], ['#/bank/co/1111111111', 'Все счета организации']);
  T('ошибок нет', S.errs, []); S.w.close(); }
{ const S = await site({ hash: '#/bank/co/11111111' }), B = S.$$('.al-bank').map(S.row), I = S.$$('#accGroups a.al-row').map(S.row);
  T('два банка: у каждого своя строка с суммой', B.map((r) => [r.n, r.s, r.v[3]]), [['ПриватБанк', 'токен работает2 счёта · скрыто 1', '2 000,50₴'], ['А-Банк', 'токен работает1 счёт', 'банк не прислал']]);
  T('счета под своими банками, без остатка — с пометкой', I.map((r) => [r.n, r.s, r.v[3]]), [['Приват3001', 'Текущий счёт', '2 000,50₴'], ['А-Банк3009', 'Текущий счёт', 'банк не прислал']]);
  T('итого внутри двух банков: сказано, чего в нём нет', S.$$('.al-total').map(S.row).map((r) => [r.s, r.v[3]]), [['2 счёта · скрыто 1', '2 000,50₴без А-Банка']]);
  T('рабочий счёт с другой пометкой банка не «закрыт» и не спрятан', /Счёт закрыт/.test(S.tx(S.$('#accGroups'))), false);
  T('ошибок нет (два банка)', S.errs, []); S.w.close(); }
{ const S = await site({ hash: '#/bank/co/2222222222' });
  T('счёт с движением за период виден и с нулём', S.$$('#accGroups a.al-row').map(S.row).map((r) => r.n), ['Приват2001']); S.$('#showAllAcc').click(); T('пустой закрытый счёт назван закрытым', /Приват2002.*Депозит.*Счёт закрыт/.test(S.tx(S.$('#accGroups')))); S.w.close(); }
{ const S = await site({ hash: '#/bank/co/22222222' }); T('только счета без остатка: видны, фильтра нет', [S.$$('#accGroups a.al-row').length, S.$$('[data-hide]').length, S.tx(S.$('#curTotals .tb-sum'))], [1, 0, '—']); S.w.close(); }
{ const S = await site(); S.$('[data-p="all"]').click(); await S.until(() => /все время|всё время/i.test(S.tx(S.$('#curTotals')))); T('«Всё время»: на начало прочерк', S.$$('#accGroups a.al-row').filter((r) => r.matches('.al-owner')).map(S.row)[1].v[0], '—'); S.w.close(); }
{ const S = await site({ hash: '#/bank/card' }); await S.until(() => S.$('#pcBody')); T('старая ссылка на «Личную карту» ведёт в «Кассы»', [S.w.location.hash, !!S.$('#pcBody'), S.$('.back-link').getAttribute('href')], ['#/desks/card', true, '#/desks']);
  S.w.location.hash = '#/desks'; await S.until(() => S.$('#dCard')); T('в «Кассах» строка «Личная карта»', [S.$('#dCard').getAttribute('href'), /Личная карта/.test(S.tx(S.$('#dCard')))], ['#/desks/card', true]); T('ошибок нет (карта)', S.errs, []); S.w.close(); }
{ const S = await site({ hash: '#/bank/co/22222222' }); T('Приват не подключён: его строки нет, «нет токена» не пишется', [S.$$('.al-bank').map(S.row).map((r) => r.n), /нет токена/i.test(S.tx(S.$('#main')))], [['А-Банк'], false]); S.w.close(); }
{ const S = await site({ ab: { 22222222: { status: 'нет токена' } }, co: { 1111111111: { token_status: 'нужен новый токен' } }, errAcc: ib('305299', 3001) }), F = (n) => S.tx(S.$$('#accGroups a.al-owner')[n]);
  T('снаружи беда названа вместе с банком', [/А-Банк: нет токена/.test(F(0)), /Приват: нужен новый токен/.test(F(3)), /токен/.test(F(1) + F(2))], [true, true, false]);
  T('снаружи беда одного счёта', /Счёт не загружается/.test(F(1)), true);
  await S.go('#/bank/co/22222222', '.al-bank'); T('внутри токен в строке банка', S.row(S.$('.al-bank')).s, 'нет токена1 счёт');
  await S.go('#/bank/co/11111111', '.al-bank'); await S.until(() => S.$$('.al-bank').length === 2); T('ошибка одного счёта — у этого счёта, токен банка в порядке', [S.row(S.$('.al-bank')).s, S.$$('#accGroups a.al-row').map(S.row).map((r) => r.s)], ['токен работает2 счёта · скрыто 1', ['Текущий счётСчёт не загружается', 'Текущий счёт']]); T('ошибок нет (токены)', S.errs, []); S.w.close(); }
{ const S = await site({ hash: '#/companies' }); await S.until(() => S.$$('.co-st').length === 4); T('«Организации»: у каждой её банки со своим состоянием', S.$$('.co-st').map(S.tx), ['Приваттокен работает', 'Приваттокен работает', 'Приваттокен работаетА-Банктокен работает', 'А-Банктокен работает']);
  T('«Организации»: красной точки в меню нет', S.$$('[data-token-dot]').every((d) => d.classList.contains('hidden')), true);
  S.$$('[data-co]')[3].click(); await S.until(() => S.$('.co-card')); T('карточка без Привата: раздела Привата нет, счёт А-Банка виден', [/ПриватБанк|Счетов пока нет|Нет токена/.test(S.tx(S.$('.co-card'))), /банк не прислал/.test(S.tx(S.$('.co-accs')))], [false, true]); await S.until(() => /каждый день/.test(S.tx(S.$('.co-ab')))); T('А-Банк в карточке: загрузка каждый день', /каждый день, сама/.test(S.tx(S.$('.co-ab'))), true); T('ошибок нет (организации)', S.errs, []); S.w.close(); }
{ const S = await site({ abal: today }), R = S.$$('#accGroups a.al-owner').map(S.row);
  T('остаток А-Банка пришёл: оговорок «без А-Банка» и «банк не прислал» нет нигде', [S.$$('.al-only').length, S.$$('.al-none').length, S.tx(S.$('#curTotals .tb-label')), /не прислал/.test(S.tx(S.$('#curTotals')))], [0, 0, 'Всего на счетах', false]);
  T('сумма ТОВ с двумя банками и общая — вместе с А-Банком, минус остаётся минусом', [R[1].v[3], S.tx(S.$('#curTotals .tb-sum'))], ['1 500,50₴', '1 677,50₴']);
  const sb = S.$$('#accGroups .al-sb').map(S.row);
  T('у А-Банка рядом час остатка и доступное с лимитом', /^-500,00₴на \d\d\.\d\d, 03:20доступно 999 500,00$/.test(sb[1].v[3]) || sb[1].v[3]); T('лимита нет: только час', /^70,00₴на \d\d\.\d\d, 03:20$/.test(R[0].v[3]) || R[0].v[3]); T('у Привата часа нет', sb[0].v[3], '2 000,50₴');
  T('снаружи подписан кредит: лимит — доступное минус остаток, только у А-Банка с лимитом', S.$$('.al-cr').map((e) => [S.tx(e), S.tx(e.closest('.al-row').querySelector('.al-co'))]), [['взят кредит, лимит 1 000 000', 'А-Банк']]);
  await S.go('#/bank/co/11111111', '.al-total'); T('итого внутри — оба банка', S.$$('.al-total').map(S.row).map((r) => r.v[3]), ['1 500,50₴']); T('внутри кредит подписан у самого счёта', S.$$('.al-cr').map(S.tx), ['взят кредит, лимит 1 000 000']); T('ошибок нет (остаток А-Банка)', S.errs, []); S.w.close(); }
{ const S = await site({ abal: today }); S.$('[data-p="all"]').click(); await S.until(() => /с \d\d\.\d\d/.test(S.tx(S.$('#curTotals')))); T('период раньше загрузки: сказано, с какого дня операции А-Банка', /А-Банк с \d\d\.\d\d/.test(S.tx(S.$('#curTotals .tb-flow')))); S.w.close(); }
for (const role of ['director', 'accountant']) { const S = await site({ role }); T(role + ': владельцы видны, ошибок нет', [S.$$('#accGroups a.al-owner').length, S.errs], [4, []]); S.w.location.hash = '#/desks/card'; await new Promise((r) => setTimeout(r, 400)); T(role + ': «Личная карта» не открывается', [!!S.$('#pcBody'), !!S.$('#dCard')], [false, false]); S.w.close(); }
{ const S = await site({ connFail: true }); T('список подключений не ответил: владельцы с остатками на месте, сказано об этом', [S.$$('#accGroups a.al-owner').length, /Не удалось проверить/.test(S.tx(S.$('#curTotals')))], [3, true]); S.w.close(); }
for (const [lang, a, b] of [['uk', 'без А-Банку', 'банк не надіслав'], ['en', 'without A-Bank', 'not sent by bank']]) { const S = await site({ lang, hash: '#/bank/co/11111111' }); T('язык ' + lang, [S.tx(S.$('#accGroups')).includes(a), S.tx(S.$('#accGroups')).includes(b)], [true, true]); S.w.close(); }
console.log(bad ? 'Ошибок: ' + bad : 'Всё прошло'); process.exit(bad ? 1 : 0);
