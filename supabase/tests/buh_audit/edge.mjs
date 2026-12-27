// Кабинет ДПС (функция dps-ecabinet) под разными людьми. База, вход и сайт налоговой заменены выдуманными ответами, наружу ничего не уходит.
// node --no-warnings --experimental-strip-types edge.mjs <корень репозитория>
import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = path.resolve(process.argv[2]), env = { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'srv' };
let handler, bad = 0, n = 0, log = []; globalThis.Deno = { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } };
const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${JSON.stringify(got)}, ждали ${JSON.stringify(want)}`)); };
const A = 'aaaaaaaa-0000-0000-0000-000000000001', B = 'bbbbbbbb-0000-0000-0000-000000000002';
const people = { owner: { acc: { role: 'owner', areas: {} }, can: { companies: [A, B], all: true } }, one: { acc: { role: 'member', areas: { 'bank.journal': 'e' } }, can: { companies: [A], all: false } }, view: { acc: { role: 'member', areas: { 'acc.ledger': 'v' } }, can: { companies: [], all: false } },
  dir: { acc: { role: 'member', director: true, areas: { 'bank.journal': 'e' } }, can: { companies: [], all: false } }, none: { acc: { role: 'member', areas: {} }, can: { companies: [], all: false } }, old: { acc: { role: 'member', areas: { 'bank.journal': 'e' } }, can: 'сбой' } };
let pdvDown = false, ys = () => J({ name: 'Тест' }), saved = null, provider = 'dps_open';
const J = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), who = people[(o.headers?.Authorization || '').replace('Bearer ', '')], b = o.body ? JSON.parse(o.body) : null;
  if (u.host === 'bank.gov.ua') { log.push('НБУ'); return J([{ cc: 'USD', rate: 1, exchangedate: '01.01.2026' }]); }
  if (u.host === 'api.youscore.com.ua') { log.push('YS'); return ys(u.pathname); }
  if (u.pathname.includes('/pdv_act/') && pdvDown) return J({}, 500);
  if (u.host === 'opendatabot.com') { log.push('ODB'); return J({ data: { taxDebt: 0 } }); }
  if (u.host === 'cabinet.tax.gov.ua' && u.pathname.includes('/registers/')) { log.push('реестр'); return J([]); }
  if (u.host === 'cabinet.tax.gov.ua') { log.push('ДПС ' + u.pathname); return J(u.pathname.includes('incoming') || u.pathname.includes('reg_doc') ? { content: [] } : []); }
  if (u.pathname === '/auth/v1/user') return who ? J({ id: 'u1' }) : J({}, 401);
  const fn = u.pathname.split('/').pop();
  if (fn === 'app_my_access') return J(who.acc);
  if (fn === 'dps_ecabinet_access') return who.can === 'сбой' ? J({ message: 'нет функции' }, 404) : J(who.can);
  if (o.headers?.apikey !== 'srv') return J({}, 403);
  if (fn === 'dps_srv_token_list') return J([A, B].filter((x) => !b.p_company_id || b.p_company_id === x).map((x) => ({ company_id: x, tax_id: '1', company_name: x === A ? 'Своя' : 'Чужа', auth_sig_b64: 'S' })));
  if (fn === 'dps_srv_companies_list') return J([A, B].map((x) => ({ id: x, name: x, tax_id: x === A ? '12345678' : '87654321', active: true })));
  if (fn === 'dps_srv_global_key_get') return J([{ provider, api_key: 'КЛЮЧ-ТАЄМНИЙ' }]);
  if (fn === 'dps_srv_partner_save' || fn === 'dps_srv_global_sync_save') saved = b.p;
  log.push(fn + ' ' + (b.p?.company_id || b.p_company_id)); return J({ ok: true });
};
await import(pathToFileURL(root + '/supabase/functions/dps-ecabinet/index.ts'));
const call = async (who, body) => { log = []; const r = await handler(new Request('https://f.test', { method: 'POST', headers: { authorization: 'Bearer ' + who, origin: 'https://lyolyaola.github.io' }, body: JSON.stringify(body) })), j = await r.json(); return { s: r.status, j, log: [...log] }; };
const tlv = (tag, ...b) => { const x = Buffer.concat(b.map((y) => Buffer.from(y))), n = x.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : [tag, 0x82, n >> 8, n & 255]), x]); };
const cms = (code) => tlv(0x30, tlv(6, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 1, 7, 2]), tlv(0xa0, tlv(0x30, tlv(2, [1]), tlv(0x31), tlv(0x30, tlv(6, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 1, 7, 1]), ...(code === null ? [] : [tlv(0xa0, tlv(4, Buffer.from(code)))])), tlv(0xa0, Buffer.alloc(200, 5)), tlv(0x31)))).toString('base64');
const sig = cms('12345678'), touched = (r, c) => r.log.filter((x) => x.includes(c)).length;
let r = await call('one', { mode: 'sync', company_id: B }); T('чужую организацию не обновить', [r.s, r.log], [403, []]);
r = await call('one', { mode: 'disconnect', company_id: B }); T('чужую организацию не отключить', [r.s, r.log], [403, []]);
r = await call('one', { mode: 'connect', company_id: B, sig_b64: sig }); T('к чужой организации подпись не подключить', [r.s, r.log], [403, []]);
r = await call('one', { mode: 'sync' }); T('«Обновить все»: только свои, чужих имён в ответе нет', [r.j.total, touched(r, B), JSON.stringify(r.j).includes('Чужа')], [1, 0, false]);
r = await call('one', { mode: 'sync', company_id: A }); T('своя обновляется', [r.s, r.j.ok, touched(r, A) > 0], [200, true, true]);
r = await call('one', { mode: 'connect', company_id: A, sig_b64: sig }); T('своя подключается', [r.s, r.j.ok, r.log.includes('dps_srv_token_save ' + A)], [200, true, true]);
for (const [name, s, code] of [['подписан код другой организации', cms('87654321'), 'other_company'], ['код другой организации внутри длинного текста', cms('12345678 87654321'), 'other_company'], ['пустой код', cms(''), 'other_company'], ['подпись отдельно от данных', cms(null), 'no_signed_code'], ['не подпись, а похожий файл', 'MIIB' + Buffer.alloc(200, 7).toString('base64'), 'no_signed_code']]) { r = await call('one', { mode: 'connect', company_id: A, sig_b64: s }); T(`${name}: не подключаем, в налоговую не идём`, [r.s, r.j.code, r.log], [400, code, []]); }
r = await call('one', { mode: 'connect', company_id: A, sig_b64: cms('\ufeff12345678\r\n') }); T('перенос строки и метка в начале файла не мешают', r.j.ok, true);
r = await call('one', { mode: 'disconnect', company_id: A }); T('своя отключается', [r.s, r.log], [200, ['dps_srv_token_delete ' + A]]);
r = await call('owner', { mode: 'sync' }); T('владелец обновляет обе', [r.j.total, touched(r, A) > 0, touched(r, B) > 0], [2, true, true]);
for (const [w, s] of [['view', 403], ['dir', 403], ['none', 403], ['old', 403], ['nobody', 401]]) { r = await call(w, { mode: 'sync' }); T(`${{ view: 'только смотрит', dir: 'директор', none: 'без прав', old: 'база не ответила о правах', nobody: 'без входа' }[w]}: отказ, в налоговую не обращались`, [r.s, r.log], [s, []]); }
for (const [m, x] of [['global_connect', { provider: 'dps_open', api_key: 'ключ-12345678' }], ['global_sync', { provider: 'dps_open' }], ['global_disconnect', { provider: 'dps_open' }]]) {
  for (const w of ['one', 'view', 'dir', 'none', 'old']) { r = await call(w, { mode: m, ...x }); T(`${m}: ${w} отказ, ключ и налоговая не тронуты`, [r.s, r.log], [403, []]); }
  r = await call('owner', { mode: m, ...x }); T(`${m}: владелец может, ключ в ответе не виден`, [r.s, r.j.ok, r.log.length > 0, /ТАЄМНИЙ|12345678"/.test(JSON.stringify(r.j))], [200, true, true, false]);
}
r = await call('one', { mode: 'global_connect', provider: 'opendatabot', api_key: 'ключ-12345678', company_id: A }); T('общий ключ: своя организация в запросе не помогает', [r.s, r.log], [403, []]);
// v206: курсы НБУ, проверка контрагентов, YouControl
for (const [m, x] of [['partner_check', { code: '12345678' }], ['global_connect', { provider: 'youscore', api_key: 'ключ-12345678' }]]) {
  for (const w of ['one', 'view', 'dir', 'none', 'old']) { r = await call(w, { mode: m, ...x }); T(`${m} (v206): ${w} отказ, ключ не тронут`, [r.s, r.log], [403, []]); }
  r = await call('owner', { mode: m, ...x }); T(`${m} (v206): владелец может, ключ в ответе не виден`, [r.s, r.j.ok, /ТАЄМНИЙ/.test(JSON.stringify(r.j))], [200, true, false]);
}
for (const w of ['view', 'dir', 'none', 'old']) { r = await call(w, { mode: 'nbu_rates' }); T(`курсы НБУ: ${w} не обновляет`, [r.s, r.log], [403, []]); }
r = await call('owner', { mode: 'nbu_rates' }); T('курсы НБУ: владелец обновляет', [r.j.ok, r.log[0]], [true, 'НБУ']);
pdvDown = true; r = await call('owner', { mode: 'global_sync' }); T('реестр ПДВ не ответил: статус не переписан на «Не платник»', saved.items.map((x) => x.vat_status), ['', '']);
r = await call('owner', { mode: 'partner_check', code: '12345678' }); T('контрагент, реестр ПДВ не ответил: «не проверено», а не «в норме»', [saved.vat_status, saved.risk_level], ['ПДВ не перевірено', 'warn']); pdvDown = false;
provider = 'youscore'; saved = null; ys = () => J({}, 500); r = await call('owner', { mode: 'partner_check', code: '12345678' }); T('YouControl не ответил: ошибка, «в норме» не записано', [r.j.ok, saved], [false, null]);
ys = (p) => p.includes('/usr/') ? J({ name: 'Тест' }) : J({}, 500); r = await call('owner', { mode: 'partner_check', code: '12345678' }); T('YouControl ответил частично: «проверить», ПДВ неизвестен', [saved.risk_level, saved.vat_status, saved.note.includes('не перевірено')], ['warn', '', true]);
console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
