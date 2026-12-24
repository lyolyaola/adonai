// Черновой сервер для разработки: отвечает как Supabase Auth и PostgREST ровно настолько, сколько нужно real.mjs, данные — локальная копия устройства базы.
// Доказательством не считается: настоящие GoTrue, PostgREST и Storage — на стенде adonai-qa.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process'; import crypto from 'node:crypto';
const [root] = process.argv.slice(2), DB = process.env.DB, PORT = +process.env.PORT || 8151, API = 'http://localhost:' + PORT, pw = new Map(), amr = new Map(), rt = new Map();
export const psql = (q) => new Promise((ok) => { const c = spawn('su', ['postgres', '-c', 'psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d ' + DB], { cwd: '/' }); let o = '', e = ''; c.stdout.on('data', (d) => o += d); c.stderr.on('data', (d) => e += d); c.on('close', (r) => ok(r ? { err: e } : { ok: o.trim() })); c.stdin.end(q); });
const lit = (s) => "'" + String(s).replace(/'/g, "''") + "'", b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const claims = (q) => { try { return JSON.parse(Buffer.from(String(q.headers.authorization).split('.')[1], 'base64url')); } catch { return null; } };
const send = (r, code, d) => { r.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-expose-headers': '*', 'access-control-allow-methods': '*' }); r.end(d === undefined ? '' : JSON.stringify(d)); };
const issue = async (id, email, sid) => { const now = Math.floor(Date.now() / 1000), t = crypto.randomUUID(); rt.set(t, { id, email, sid });
  const a = await psql(`select coalesce((select extract(epoch from at)::bigint from zz_amr where sid = ${lit(sid)}), 0)`);
  return { access_token: b64({}) + '.' + b64({ sub: id, email, role: 'authenticated', session_id: sid, exp: now + 3600, amr: [{ method: 'password', timestamp: +a.ok }] }) + '.x', refresh_token: t, expires_in: 3600, user: { id, email } }; };
const banned = async (id) => (await psql(`select coalesce(banned_until > now(), false) from auth.users where id = ${lit(id)}`)).ok === 't';
const body = async (q) => { let b = ''; for await (const c of q) b += c; try { return JSON.parse(b || '{}'); } catch { return {}; } };
await psql('create table if not exists zz_amr(sid uuid primary key, at timestamptz)');
http.createServer(async (q, r) => {
  const u = new URL(q.url, API), p = u.pathname; if (q.method === 'OPTIONS') return send(r, 200, {});
  if (p.startsWith('/auth/v1/admin/users')) { const b = await body(q), id = b.id || p.split('/').pop(); if (b.id) await psql(`set session_replication_role = replica; insert into auth.users(id, email) values (${lit(id)}, ${lit(b.email)}) on conflict do nothing`); pw.set(id, b.password); return send(r, 200, { id }); }
  if (p === '/auth/v1/token') { const b = await body(q);
    if (u.searchParams.get('grant_type') === 'password') { const id = (await psql(`select id from auth.users where email = ${lit(b.email)}`)).ok; if (!id || pw.get(id) !== b.password) return send(r, 400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      if (await banned(id)) return send(r, 400, { error_code: 'user_banned', msg: 'User is banned' });
      const sid = crypto.randomUUID(); await psql(`insert into auth.sessions(id, user_id, user_agent, ip, aal, refreshed_at) values (${lit(sid)}, ${lit(id)}, ${lit(q.headers['user-agent'] || '')}, '127.0.0.1', 'aal1', now()); insert into zz_amr values (${lit(sid)}, now())`); return send(r, 200, await issue(id, b.email, sid)); }
    const x = rt.get(b.refresh_token); if (!x || (await psql(`select count(*) from auth.sessions where id = ${lit(x.sid)}`)).ok !== '1') return send(r, 400, { error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' });
    if (await banned(x.id)) return send(r, 400, { error_code: 'user_banned', msg: 'User is banned' }); return send(r, 200, await issue(x.id, x.email, x.sid)); }
  const c = claims(q);
  if (p === '/auth/v1/logout') { await body(q); if (c) await psql(`delete from auth.sessions where id = ${lit(c.session_id)}`); return send(r, 204); }
  if (p === '/auth/v1/user') return (await psql(`select count(*) from auth.sessions where id = ${lit(c && c.session_id || '00000000-0000-0000-0000-000000000000')}`)).ok === '1' ? send(r, 200, { id: c.sub }) : send(r, 403, { error_code: 'session_not_found' });
  if (p.startsWith('/rest/v1/')) { const b = await body(q), role = c ? c.role : 'anon', n = p.slice(9);
    const pre = `set role ${role}; select set_config('request.jwt.claims', ${lit(JSON.stringify(c || { role }))}, false), set_config('request.jwt.claim.sub', ${lit(c && c.sub || '')}, false);\n`;
    let sql; if (n.startsWith('rpc/')) { const f = n.slice(4).replace(/\W/g, ''); sql = `select to_json(z) from public.${f}(${Object.entries(b).map(([k, v]) => `${k.replace(/\W/g, '')} => ${v && typeof v === 'object' ? lit(JSON.stringify(v)) : v === null ? 'null' : typeof v === 'string' ? lit(v) : v}`).join(', ')}) z`; }
    else if (q.method === 'GET') { const w = [...u.searchParams].filter(([k, v]) => !['select', 'order', 'limit', 'offset'].includes(k) && /^eq\./.test(v)).map(([k, v]) => `${k.replace(/\W/g, '')} = ${lit(v.slice(3))}`); sql = `select coalesce(json_agg(t), '[]') from (select * from public.${n.replace(/\W/g, '')}${w.length ? ' where ' + w.join(' and ') : ''} limit 200) t`; }
    else if (q.method === 'PATCH') sql = `update public.${n.replace(/\W/g, '')} set ${Object.entries(b).map(([k, v]) => `${k.replace(/\W/g, '')} = ${lit(v)}`).join(', ')} where ${[...u.searchParams].map(([k, v]) => `${k.replace(/\W/g, '')} = ${lit(v.slice(3))}`).join(' and ')} returning '[1]'`;
    else return send(r, 405, {});
    const d = await psql(pre + sql); if (d.err) { const m = d.err.match(/ERROR: +(\w{5}): (.*)/) || []; return send(r, m[1] === '42501' ? (role === 'anon' ? 401 : 403) : 400, { code: m[1], message: m[2] }); }
    const t = d.ok.split('\n').slice(1).join('\n'); r.setHeader('content-range', '0-0/1'); return send(r, 200, t ? JSON.parse(t) : (q.method === 'PATCH' ? [] : null)); }
  const f = path.join(root, p === '/' ? 'index.html' : p); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(r, 404, {});
  const txt = /\.(html|js|css|json|webmanifest)$/.test(f); r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'application/octet-stream', 'cache-control': 'no-store' });
  r.end(txt ? fs.readFileSync(f, 'utf8').replace(/https:\/\/[a-z0-9]+\.supabase\.co/g, API).replace(/sb_publishable_[\w-]+/g, 'anon').replace(/; upgrade-insecure-requests|upgrade-insecure-requests;?/g, '').replace(/<link[^>]+fonts\.(?:googleapis|gstatic)\.com[^>]*>/g, '') : fs.readFileSync(f));
}).listen(PORT, () => console.log('готов ' + API));
