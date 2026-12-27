// Кабинет ДПС (функция dps-ecabinet) под разными людьми. База, вход и сайт налоговой заменены выдуманными ответами, наружу ничего не уходит.
// node --no-warnings --experimental-strip-types edge.mjs <корень репозитория>
import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = path.resolve(process.argv[2]), env = { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'srv' };
let handler, bad = 0, n = 0, log = []; globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } };
const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`)); };
const A = 'aaaaaaaa-0000-0000-0000-000000000001', B = 'bbbbbbbb-0000-0000-0000-000000000002';
const people = { owner: { acc: { role: 'owner', areas: {} }, can: { companies: [A, B], all: true } }, one: { acc: { role: 'member', areas: { 'bank.journal': 'e' } }, can: { companies: [A], all: false } }, view: { acc: { role: 'member', areas: { 'acc.ledger': 'v' } }, can: { companies: [], all: false } },
  dir: { acc: { role: 'member', director: true, areas: { 'bank.journal': 'e' } }, can: { companies: [], all: false } }, none: { acc: { role: 'member', areas: {} }, can: { companies: [], all: false } }, old: { acc: { role: 'member', areas: { 'bank.journal': 'e' } }, can: 'сбой' } };
const J = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), who = people[(o.headers?.Authorization || '').replace('Bearer ', '')], b = o.body ? JSON.parse(o.body) : null;
  if (u.host === 'opendatabot.com') { log.push('ODB'); return J({ data: { taxDebt: 0 } }); }
  if (u.host === 'cabinet.tax.gov.ua' && u.pathname.includes('/registers/')) { log.push('реестр'); return J([]); }
  if (u.host === 'cabinet.tax.gov.ua') { log.push('ДПС ' + u.pathname); return J(u.pathname.includes('incoming') || u.pathname.includes('reg_doc') ? { content: [] } : []); }
  if (u.pathname === '/auth/v1/user') return who ? J({ id: 'u1' }) : J({}, 401);
  const fn = u.pathname.split('/').pop();
  if (fn === 'app_my_access') return J(who.acc);
  if (fn === 'dps_ecabinet_access') return who.can === 'сбой' ? J({ message: 'нет функции' }, 404) : J(who.can);
  if (o.headers?.apikey !== 'srv') return J({}, 403);
  if (fn === 'dps_srv_token_list') return J([A, B].filter((x) => !b.p_company_id || b.p_company_id === x).map((x) => ({ company_id: x, tax_id: '1', company_name: x === A ? 'Своя' : 'Чужа', auth_sig_b64: 'S' })));
  if (fn === 'dps_srv_companies_list') return J([A, B].map((x) => ({ id: x, name: x, tax_id: '12345678', active: true })));
  if (fn === 'dps_srv_global_key_get') return J([{ provider: 'dps_open', api_key: 'КЛЮЧ-ТАЄМНИЙ' }]);
  log.push(fn + ' ' + (b.p?.company_id || b.p_company_id)); return J({ ok: true });
};
await import(pathToFileURL(root + '/supabase/functions/dps-ecabinet/index.ts'));
const call = async (who, body) => { log = []; const r = await handler(new Request('https://f.test', { method: 'POST', headers: { authorization: 'Bearer ' + who, origin: 'https://lyolyaola.github.io' }, body: JSON.stringify(body) })), j = await r.json(); return { s: r.status, j, log: [...log] }; };
const sig = 'M' + 'I'.repeat(3) + Buffer.from(Array(200).fill(7)).toString('base64'), touched = (r, c) => r.log.filter((x) => x.includes(c)).length;
let r = await call('one', { mode: 'sync', company_id: B }); T('чужую организацию не обновить', [r.s, r.log], [403, []]);
r = await call('one', { mode: 'disconnect', company_id: B }); T('чужую организацию не отключить', [r.s, r.log], [403, []]);
r = await call('one', { mode: 'connect', company_id: B, sig_b64: sig }); T('к чужой организации подпись не подключить', [r.s, r.log], [403, []]);
r = await call('one', { mode: 'sync' }); T('«Обновить все»: только свои, чужих имён в ответе нет', [r.j.total, touched(r, B), JSON.stringify(r.j).includes('Чужа')], [1, 0, false]);
r = await call('one', { mode: 'sync', company_id: A }); T('своя обновляется', [r.s, r.j.ok, touched(r, A) > 0], [200, true, true]);
r = await call('one', { mode: 'connect', company_id: A, sig_b64: sig }); T('своя подключается', [r.s, r.j.ok, r.log.includes('dps_srv_token_save ' + A)], [200, true, true]);
r = await call('one', { mode: 'disconnect', company_id: A }); T('своя отключается', [r.s, r.log], [200, ['dps_srv_token_delete ' + A]]);
r = await call('owner', { mode: 'sync' }); T('владелец обновляет обе', [r.j.total, touched(r, A) > 0, touched(r, B) > 0], [2, true, true]);
for (const [w, s] of [['view', 403], ['dir', 403], ['none', 403], ['old', 403], ['nobody', 401]]) { r = await call(w, { mode: 'sync' }); T(`${{ view: 'только смотрит', dir: 'директор', none: 'без прав', old: 'база не ответила о правах', nobody: 'без входа' }[w]}: отказ, в налоговую не обращались`, [r.s, r.log], [s, []]); }
for (const [m, x] of [['global_connect', { provider: 'dps_open', api_key: 'ключ-12345678' }], ['global_sync', { provider: 'dps_open' }], ['global_disconnect', { provider: 'dps_open' }]]) {
  for (const w of ['one', 'view', 'dir', 'none', 'old']) { r = await call(w, { mode: m, ...x }); T(`${m}: ${w} отказ, ключ и налоговая не тронуты`, [r.s, r.log], [403, []]); }
  r = await call('owner', { mode: m, ...x }); T(`${m}: владелец может, ключ в ответе не виден`, [r.s, r.j.ok, r.log.length > 0, /ТАЄМНИЙ|12345678"/.test(JSON.stringify(r.j))], [200, true, true, false]);
}
r = await call('one', { mode: 'global_connect', provider: 'opendatabot', api_key: 'ключ-12345678', company_id: A }); T('общий ключ: своя организация в запросе не помогает', [r.s, r.log], [403, []]);
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
