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
async function site({ lang = 'ru', role = 'owner', hash = '#/bank', connFail = false, ls = {} } = {}) {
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
    if (f === 'rpc/app_my_access') return J({ role, admin: false, accountant: role !== 'owner', sections: ['bank'], edit_sections: [], areas: { 'bank.journal': 'v', 'bank.balances': 'v', 'bank.accounts': 'v' }, journal: false, director: role === 'director' });
    if (f === 'site_balances') return J(A.map(([c, account, account_name, currency, balance]) => ({ account, account_name, company_code: c, company: nameOf(c), currency, balance, balance_date: today, state: account === ib('305299', 3001) ? 't' : account === ib('305299', 2002) ? 'c' : 'a' })));
    if (f === 'site_account_stats') return J(A.map((a) => ({ account: a[1], last_op_date: a[5], last_op_at: a[5] + 'T08:15:00Z' })).concat({ account: PEND[0][1], last_op_date: today, last_op_at: today + 'T09:00:00Z' }));
    if (f === 'bank_connections') return connFail ? J({ message: 'x' }, 500) : J(A.map((a) => ({ account: a[1], name: a[2], provider: 'p', company_id: CO.find((x) => x.code === a[0]).id })).concat(PEND.map(([company_id, account]) => ({ account, name: 'Поточний', provider: 'a', company_id }))));
    if (f === 'rpc/site_account_period') return J(A.map((a) => ({ account: a[1], income: a[6], expense: a[7], ops: a[6] || a[7] ? 2 : 0, opening: p.p_from ? a[4] - a[6] + a[7] : null, closing: a[4] })));
    if (f === 'rpc/app_tax_limits') return J({ year: 2026, rows: [{ code: '1111111111', lim: 1000, v: 500, pct: 50 }] });
    if (f === 'rpc/bank_journal') return J({ rows: [], count: 0 });
    if (/compan/.test(f) && !/modules/.test(f)) return J(CO);
    return J(/^rpc\//.test(f) ? null : []); };
  for (const m of rd('index.html').matchAll(/<script src="(assets\/[^"?]+)/g)) try { w.eval(rd(m[1])); } catch (e) { errs.push(m[1] + ': ' + e.message); }
  const until = async (fn, ms = 9000) => { const t0 = Date.now(); for (;;) { let v; try { v = fn(); } catch {} if (v || Date.now() - t0 > ms) return v; await new Promise((r) => setTimeout(r, 25)); } };
  const $ = (s) => w.document.querySelector(s), $$ = (s) => [...w.document.querySelectorAll(s)], tx = (e) => (e ? e.textContent.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim() : '');
  const go = async (h, sel) => { w.location.hash = h; await until(() => $(sel)); await new Promise((r) => setTimeout(r, 120)); };
  await until(() => $('#accGroups .al-row') || $('#accGroups .empty') || $('#accTitle')); await new Promise((r) => setTimeout(r, 150));
  return { w, $, $$, tx, until, go, errs, log, row: (r) => ({ n: tx(r.querySelector('.al-name')), s: tx(r.querySelector('.al-sub')), b: tx(r.querySelector('.al-bk')), v: [...r.querySelectorAll(':scope > .al-num')].map(tx), h: r.getAttribute('href') }) };
}
{ const S = await site(), R = S.$$('#accGroups a.al-row').map(S.row);
  T('снаружи одна строка на владельца: сначала ТОВ, потом ФОП по алфавиту', R.map((r) => r.n), ['БЕЗ ЗАЛИШКУ', 'ТОВ ПРИКЛАД', 'ФОП Абрикосов Вигаданий', 'ФОП Яблунева Вигадана']);
  T('снаружи нет «Скрыть нулевые» и номеров счетов', [S.$$('[data-hide]').length, S.$$('.al-tail').length], [0, 0]);
  T('банки и число счетов владельца', R.map((r) => r.b), ['А-Банк 1', 'Приват 2 · А-Банк 1', 'Приват 2', 'Приват 4']);
  T('группы: сверху ТОВ, ниже ФОП, у каждой число, счета и сумма', S.$$('#accGroups .al-grp').map(S.row).map((r) => [r.n, r.b, r.v[3]]), [['ТОВ2', '4 счёта', '2 000,50₴'], ['ФОП2', '6 счетов', '107,00₴5,00$']]);
  T('на телефоне без «ФОП» и отчества', S.$$('#accGroups a .al-co').map((e) => { const c = e.cloneNode(true); c.querySelectorAll('.al-x').forEach((x) => x.remove()); return S.tx(c); }), ['БЕЗ ЗАЛИШКУ', 'ПРИКЛАД', 'Абрикосов Вигаданий', 'Яблунева Вигадана']);
  T('«Личной карты» в «Банке» нет', /Личная карта/.test(S.tx(S.$('#main'))), false);
  T('сумма владельца: все его счета, скрытые тоже; валюты отдельно', R[3].v, ['87,005,00', '+30,000', '−10,000', '107,00₴5,00$']);
  T('владелец без остатков: прочерки, а не нули', R[0].v, ['—', '—', '—', 'нет остатка']);
  T('ТОВ: на начало, пришло, ушло, на конец', R[1].v, ['2 500,50', '0', '−500,00', '2 000,50₴']);
  T('наверху: сумма всех счетов', S.$$('#curTotals .tb-sum').map(S.tx), ['2 107,50₴', '5,00$']);
  T('наверху: организаций столько же, сколько строк', /8 счетов · 4 организации · ?Без остатка: 2/.test(S.tx(S.$('#curTotals .tb-meta'))), true);
  T('строка ведёт к счетам владельца', R.map((r) => r.h), ['#/bank/co/22222222', '#/bank/co/11111111', '#/bank/co/2222222222', '#/bank/co/1111111111']);
  await S.go('#/bank/co/1111111111', '#accGroups [data-hide]'); let I = S.$$('#accGroups a.al-row').map(S.row);
  T('внутри заголовок — владелец, назад — «Банк»', [S.tx(S.$('#listTitle')), S.$('.back-link').getAttribute('href')], ['ФОП Яблунева Вигадана', '#/bank']);
  T('внутри счета, нулевой и неактивный скрыты', I.map((r) => r.n), ['Текущий счёт1001', 'Текущий счёт1004']);
  T('один банк: без строки банка, банк назван у счёта', [S.$$('.al-bank').length, I.map((r) => r.s)], [0, ['ПриватБанк', 'ПриватБанк · USD']]);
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
  T('два банка: у каждого своя строка с суммой', B.map((r) => [r.n, r.s, r.v[3]]), [['ПриватБанк', '2 счёта · скрыто 1', '2 000,50₴'], ['А-Банк', '1 счёт', '—']]);
  T('счета под своими банками, без остатка — с пометкой', I.map((r) => [r.n, r.s, r.v[3]]), [['Текущий счёт3001', '', '2 000,50₴'], ['Текущий счёт3009', 'Остаток не получен', '—']]);
  T('рабочий счёт с другой пометкой банка не «закрыт» и не спрятан', /Счёт закрыт/.test(S.tx(S.$('#accGroups'))), false);
  T('ошибок нет (два банка)', S.errs, []); S.w.close(); }
{ const S = await site({ hash: '#/bank/co/2222222222' });
  T('счёт с движением за период виден и с нулём', S.$$('#accGroups a.al-row').map(S.row).map((r) => r.n), ['Текущий счёт2001']); S.$('#showAllAcc').click(); T('пустой закрытый счёт назван закрытым', /Депозит2002.*Счёт закрыт/.test(S.tx(S.$('#accGroups')))); S.w.close(); }
{ const S = await site({ hash: '#/bank/co/22222222' }); T('только счета без остатка: видны, фильтра нет', [S.$$('#accGroups a.al-row').length, S.$$('[data-hide]').length, S.tx(S.$('#curTotals .tb-sum'))], [1, 0, '—']); S.w.close(); }
{ const S = await site(); S.$('[data-p="all"]').click(); await S.until(() => /все время|всё время/i.test(S.tx(S.$('#curTotals')))); T('«Всё время»: на начало прочерк', S.$$('#accGroups a.al-row').map(S.row)[1].v[0], '—'); S.w.close(); }
{ const S = await site({ hash: '#/bank/card' }); await S.until(() => S.$('#pcBody')); T('старая ссылка на «Личную карту» ведёт в «Кассы»', [S.w.location.hash, !!S.$('#pcBody'), S.$('.back-link').getAttribute('href')], ['#/desks/card', true, '#/desks']);
  S.w.location.hash = '#/desks'; await S.until(() => S.$('#dCard')); T('в «Кассах» строка «Личная карта»', [S.$('#dCard').getAttribute('href'), /Личная карта/.test(S.tx(S.$('#dCard')))], ['#/desks/card', true]); T('ошибок нет (карта)', S.errs, []); S.w.close(); }
for (const role of ['director', 'accountant']) { const S = await site({ role }); T(role + ': владельцы видны, ошибок нет', [S.$$('#accGroups a.al-row').length, S.errs], [4, []]); S.w.location.hash = '#/desks/card'; await new Promise((r) => setTimeout(r, 400)); T(role + ': «Личная карта» не открывается', [!!S.$('#pcBody'), !!S.$('#dCard')], [false, false]); S.w.close(); }
{ const S = await site({ connFail: true }); T('список подключений не ответил: владельцы с остатками на месте, сказано об этом', [S.$$('#accGroups a.al-row').length, /Не удалось проверить/.test(S.tx(S.$('#curTotals')))], [3, true]); S.w.close(); }
for (const [lang, a, b] of [['uk', 'Приховати нульові', 'приховано 1'], ['en', 'Hide zero balances', '1 hidden']]) { const S = await site({ lang, hash: '#/bank/co/11111111' }); T('язык ' + lang, [S.tx(S.$('#accGroups')).includes(a), S.tx(S.$('.al-bank')).includes(b)], [true, true]); S.w.close(); }
console.log(bad ? 'Ошибок: ' + bad : 'Всё прошло'); process.exit(bad ? 1 : 0);
