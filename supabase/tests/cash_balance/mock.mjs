// Сайт из этой ветки в браузере, вместо сервера — выдуманные ответы. База не нужна, в интернет ничего не уходит.
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http';
export const D1 = '00000000-0000-0000-0000-00000000d001', D2 = '00000000-0000-0000-0000-00000000d002';
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const at = (n, h = 11, m = 5) => { const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date(Date.now() - n * 864e5)) + 'T00:00:00Z'); d.setUTCHours(h - 2, m, 0, 0); return d.toISOString(); };
const WHO = ['ТТ Ромашка (вул. Садова 17)', 'ТТ Нова (вул. Квіткова 33)', 'ТТ Лісова 21', 'Покупець Зелений', 'Постачальник Синій', 'ФОП Вигаданий Іван Петрович', 'ТОВ «Приклад-Сервіс Плюс»'];
export function ops(n = 70) {
  const L = [], bal = { [D1]: 100000, [D2]: 50000 };
  for (let i = n; i > 0; i--) {
    const d = i % 3 ? D1 : D2, inc = i % 4 !== 0, a = 300 + (i * 7919) % 24000 + (i % 5 ? 0 : 0.5); bal[d] += inc ? a : -a;
    L.push({ id: i, doc_no: null, onec_no: '0000' + (4100 + n - i), op_at: at(1 + i / 3, 8 + (i % 9), (i * 13) % 60), direction: inc ? 'in' : 'out', kind: inc ? (i % 2 ? 'retail' : 'buyer') : 'supplier', internal: false, amount: a, counterparty_id: null, counterparty: WHO[i % 7],
      company_id: null, company: null, purpose: inc ? 'Виручка' : 'Оплата за товар згідно накладної № ' + (900 + i) + ' від постачальника, доставка включена', desk_id: d, desk_name: d === D1 ? 'Перша каса' : 'Друга каса', item_name: inc ? 'Оплата від покупця' : 'Оплата постачальнику', onec_dept: 'тт ' + WHO[i % 3].slice(3), onec_who: null,
      acc: 'mgmt', comment: i % 9 ? '' : 'перерахувати', entered_at: at(1 + i / 3), entered_by_name: 'Касир Тестова', auto: false, cancelled_at: null, balance_after: Math.round(bal[d] * 100) / 100, contract: { code: 'К-' + i, name: 'Основний договір' }, pays: [], signs: [] });
  }
  return { rows: L.reverse(), bal };
}
export async function site({ root, br }) {
  const API = fs.readFileSync(path.join(root, 'assets/config.js'), 'utf8').match(/https:\/\/[a-z0-9]+\.supabase\.co/)[0], log = [];
  const S = { ledger: '1c', wait: [[D1, 'in', 25000], [D1, 'out', 600], [D2, 'in', 1000]], waitFail: false, day: [], sellers: [], spent: [], comments: [], docs: {}, ...ops(), posted: 0, lastAt: at(1.33) };
  const mine = (u) => (u.desks || [D1, D2]);
  // накладные покупателей: S.docs[ключ] = [{doc, contract, no, at, amt, debt, held?, held_no?}]
  const pays = (sp) => (sp || []).map((e) => { const d = Object.values(S.docs).flat().find((x) => x.doc === e.doc && x.contract === e.contract); return e.doc ? { kind: d.kind, no: d.no, at: d.at, doc: e.doc, contract: e.contract, sum: e.amt } : { adv: true, contract: e.contract, sum: e.amt }; });
  const deptN = (d) => (d ? /^t\d+$/.test(d) ? 'тт Вулиця ' + (Number(d.slice(1)) + 1) : ((S.depts || []).find((x) => x.id === d) || {}).name || d : '');
  const TD = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date()), when = (data) => (data && data.dt && data.dt !== TD() ? data.dt + 'T09:05:00.000Z' : at(0, 9)), dOf = (o) => (o.dt || TD());
  const waits = () => S.wait.map(([d, dir, amount, x, data], i) => ({ ...(data ? { counterparty_id: Number(data.cp) || null } : {}), pays: data && data.split ? pays(data.split) : null,  wait: i + 1, op_at: when(data), direction: dir, kind: data ? data.kind : dir === 'in' ? 'retail' : 'other_out', amount, desk_id: d, desk_name: d === D1 ? 'Перша каса' : 'Друга каса', counterparty: 'ТТ Лісова 21', purpose: '', onec_dept: 'тт Лісова 21', entered_at: at(0, 9), entered_by_name: 'Касир Тестова', cancelled_at: x ? at(0, 9) : null, signs: [] }));
  const tpl = Array.from({ length: 18 }, (_, i) => ({ side: 'in', key: 'n:ТТ ' + i, counterparty: 'ТТ Вулиця ' + (i + 1), kind: 'retail', item: 'i', dept: 't' + i, dept_name: 'тт Вулиця ' + (i + 1), days: [0, 1, 2, 3, 4, 5, 6] }));
  tpl.push({ side: 'in', key: '77', counterparty: 'Аптека Покупець', kind: 'buyer', item: 'i', dept: '', dept_name: '', days: [0, 1, 2, 3, 4, 5, 6] });
  const RPC = {
    app_my_access: (u) => ({ role: u.role, sections: ['cash'], edit_sections: u.areas && u.areas['cash.journal'] === 'e' ? ['cash'] : [], areas: u.areas || {}, journal: false, director: !!u.director }),
    cash_desks_list: (u) => [[D1, 'Перша каса', true], [D2, 'Друга каса', false]].map(([id, name, main]) => mine(u).includes(id) ? { id, name, currency: 'UAH', active: true, kind: 'cash', is_main: main, ledger: S.ledger, in_1c: true, unchecked: 0, rules: [], people: [], company_id: null, balance: S.bal[id], ops: 5, last_op_at: S.lastAt, mine: true } : { id, name, currency: 'UAH', active: true, kind: 'cash', mine: false }),
    cash_journal: (u, { p }) => { const ds = p.desk ? [p.desk] : p.desks || mine(u), r = S.rows.filter((o) => ds.includes(o.desk_id) && mine(u).includes(o.desk_id) && (!p.dir || o.direction === p.dir)), s = (d) => r.filter((o) => o.direction === d).reduce((a, o) => a + o.amount, 0); return { desk: null, pending: { n: 0, sum: 0 }, opening: 150000, closing: ds.filter((d) => mine(u).includes(d)).reduce((a, d) => a + S.bal[d], 0), filtered: !!(p.dir || p.q || p.conds || (p.desks || []).length), by_desk: [], companies: [], totals: { income: s('in'), expense: s('out'), moves_in: 0, moves_out: 0, count: r.length }, rows: r }; },
    cash_wait: (u, { p }) => { if (S.waitFail) throw Error('x'); if (p.action === 'open') { const w = waits()[p.id - 1], q = S.wait[p.id - 1][4]; if (S.openFail) throw Error('x'); return q ? { ...w, op: (S.paired || []).includes(p.id) ? 900 + p.id : null, counterparty: q.cpn || '', comment: q.cmt || '', purpose: q.purp || '', dept_1c: q.dept || null, onec_dept: deptN(q.dept), project_1c: q.pj || null, contract_1c: q.ct || null, item_id: q.item || null, point: !!q.pt, redo_of: q.redo_of || null, redo_to: S.wait[p.id - 1][5] || null } : w; } if (p.action === 'bills') { S.wait[p.id - 1][4].split = p.split; return { ok: true }; } if (p.action === 'add') { S.wait.push([p.desk_id, p.direction, p.amount, false, { kind: p.kind, cp: p.counterparty_id || '', cpn: p.counterparty_name || '', purp: p.purpose, dt: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date(p.op_at)) }]); return { wait: S.wait.length, op: null }; } if (p.action === 'cancel') { S.wait[p.id - 1][3] = true; return { ok: true }; } if (p.action !== 'list') return []; return { pairs: S.pairs || [], rows: waits().filter((w) => (!p.to || w.op_at.slice(0, 10) <= p.to) && (!w.cancelled_at || !p.from || w.op_at.slice(0, 10) >= p.from)).filter((w) => mine(u).includes(w.desk_id) && (!p.desks || !p.desks.length || p.desks.includes(w.desk_id))).sort((a, b) => (b.op_at > a.op_at) - (b.op_at < a.op_at)) }; },
    // ордера дня: проведённые в этой пробе (с пятого поля в S.wait лежит, что отправил сайт) и то, что проба положила в S.day сама
    cash_day: (u, { p }) => { const td = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date()); if (p.action === 'contracts') return { on: false }; return { tpl, people: S.people || [], sellers: S.sellers, spent: S.spent, projects: [], ops: [...S.day.filter((o) => (o.desk || D1) === p.desk && dOf(o) === (p.day || td)), ...S.wait.map(([d, dir, amount, x, data], i) => ({ d, x, data, i, dir, amount })).filter((w) => w.d === p.desk && w.data && dOf(w.data) === (p.day || td)).map((w) => ({ wait: w.i + 1, no: 'А-' + (w.i + 1), op_at: when(w.data), direction: w.dir, kind: w.data.kind, amount: w.amount, key: String(w.data.cp || '') || null, counterparty: w.data.cpn || '', dept: deptN(w.data.dept), purpose: w.data.purp || '', comment: w.data.cmt || '', bills: w.data.split ? pays(w.data.split) : null, point: !!w.data.pt, src: 'wait', cancelled_at: w.x ? at(0, 9) : null, signed: 0 }))] }; },
    cash_routes: () => { if (S.routeFail) throw Error('x'); return { rows: tpl.slice(0, 16).map((x, i) => ({ key: x.key, route: ['2) Берег', '13) Центр', '1) Молодіжний -Водій Тестовий', 'Полтава 1'][i % 4] })) }; },
    cash_comments: (u, { p }) => { if (S.commentFail) throw Error('x'); return { desk: p.desk, rows: p.desk === D1 ? S.comments : [] }; },
    home_issues: () => ({ day: at(0).slice(0, 10), can_assign: false, people: [], issues: [] }),
    cash_bills: (u, { p }) => { if (S.billFail) throw Error('x'); return { contracts: [{ id: 'c1', name: 'Основний' }], docs: S.docs[p.cp] || [], hidden: 0 }; },
    cash_expect: (u, { p }) => (S.expect && S.expect[p.desk]) || { rows: [], n: 0 },
    cash_fast: (u, { p }) => { if (p.action === 'post') { const k = S.wait.length; p.rows.forEach((r) => S.wait.push([r.data.desk, r.data.in ? 'in' : 'out', r.data.in || r.data.out, false, r.data])); S.posted++; return { rows: p.rows.map((r, j) => ({ id: r.id, ok: true, wait: k + j + 1 })), wait: p.rows.length, paired: 0 }; } return { depts: S.depts || [], desks: [], rows: [] }; },
    // исправить: прежние зачёркиваются только вместе с записью новых
    cash_redo: (u, { p }) => { S.redo = (S.redo || 0) + 1; const e = S.redoErr; if (e) { S.redoErr = e === 'net' ? null : e; if (e !== 'net') throw Error(e); } if (p.cancel.some((i) => (S.paired || []).includes(i))) throw Error('wait_paired'); if (p.cancel.some((i) => S.wait[i - 1][3]) && (p.rows || []).length) throw Error('cancelled'); const k = S.wait.length; p.cancel.forEach((i) => { S.wait[i - 1][3] = true; if ((p.rows || []).length) S.wait[i - 1][5] = p.rows.map((_, j) => k + j + 1); }); (p.rows || []).forEach((r) => S.wait.push([r.data.desk, r.data.in ? 'in' : 'out', r.data.in || r.data.out, false, { ...r.data, redo_of: p.cancel }])); return { ok: true, rows: (p.rows || []).map((r, j) => ({ id: r.id, wait: k + j + 1 })), wait: (p.rows || []).length, paired: 0 }; },
    cash_op_save: () => { throw Error(S.formErr || 'x'); },
    cash_points_list: () => ({ points: [] }), cash_bank_info: () => ({ accounts: [], pending: [] }), cash_flt: () => [], company_modules_get: () => null
  };
  const srv = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split(/[?#]/)[0])); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.statusCode = 404; return r.end(); } r.setHeader('content-type', TYPE[path.extname(f)] || 'application/octet-stream'); r.end(fs.readFileSync(f)); });
  await new Promise((k) => srv.listen(0, k)); const base = `http://localhost:${srv.address().port}`;
  async function open(u, { w = 1440, h = 860, mobile = false, hash = '#/cash', lang = 'ru', ls = {} } = {}) {
    const cx = await br.createBrowserContext(), pg = await cx.newPage(); pg.errs = []; pg.on('pageerror', (e) => pg.errs.push(e.message)); pg.on('dialog', (d) => d.accept());
    pg.on('console', (m) => { if (m.type() === 'error' && /Content Security|Refused/.test(m.text())) pg.errs.push(m.text()); });
    await pg.setViewport({ width: w, height: h, isMobile: mobile, hasTouch: mobile }); await pg.setRequestInterception(true);
    pg.on('request', (q) => {
      const x = new URL(q.url()); if (x.origin === base) return q.continue(); if (x.origin !== API) return q.abort();
      const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-type': 'application/json' }, send = (status, b) => q.respond({ status, headers: H, body: JSON.stringify(b === undefined ? null : b) }).catch(() => {});
      if (q.method() === 'OPTIONS') return q.respond({ status: 200, headers: H, body: '' }); if (x.pathname.startsWith('/auth/')) return send(200, { id: 'u', email: 'u@test', user_metadata: {} });
      const m = x.pathname.match(/\/rpc\/(\w+)$/); if (!m) return send(200, []); let a = {}; try { a = JSON.parse(q.postData() || '{}') || {}; } catch { a = {}; } log.push({ f: m[1], a });
      try { send(200, RPC[m[1]] ? RPC[m[1]](u, a) : null); } catch (e) { send(400, { message: String((e && e.message) || 'x') }); }
    });
    await pg.evaluateOnNewDocument((s, l, ls) => { localStorage.setItem('adonai.session.v1', s); localStorage.setItem('adonai.lang', l); for (const [k, v] of Object.entries(ls)) if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, JSON.stringify({ access_token: 'x', refresh_token: 'x', expires_at: 4e9, user: { id: 'u', email: 'u@test' } }), lang, ls);
    await pg.goto(base + '/index.html' + hash); return pg;
  }
  return { open, S, log, stop: () => srv.close() };
}
export const OWNER = { role: 'owner' }, CASHIER = { role: 'user', areas: { 'cash.journal': 'e', 'data.free_text': 'v' }, desks: [D1] }, VIEWER = { role: 'user', areas: { 'cash.journal': 'v', 'data.free_text': 'v' } };
export const DIRECTOR = { role: 'user', director: true, areas: { 'cash.journal': 'v', 'data.free_text': 'v' } };
