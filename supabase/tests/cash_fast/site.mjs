// Весь сайт из этой ветки в браузере; вместо сервера — копия базы (psql от имени вошедшего). В интернет ничего не уходит.
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import { spawn } from 'node:child_process';
export const uid = (x) => '00000000-0000-0000-0000-0000000000' + x;
export async function site({ root, db, br }) {
  const cfg = fs.readFileSync(path.join(root, 'assets/config.js'), 'utf8'), API = cfg.match(/https:\/\/[a-z0-9]+\.supabase\.co/)[0]; const log = [], ret = new Map();
  const psql = (q) => new Promise((ok) => {
    const p = spawn('su', ['postgres', '-c', `psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d ${db}`], { cwd: '/' }); let o = '', e = '';
    p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { e += d; }); p.on('close', (c) => ok({ c, o: o.trim(), e })); p.stdin.end(q);
  });
  const L = (v) => v === null || v === undefined ? 'null' : `$lit$${typeof v === 'object' ? JSON.stringify(v) : String(v)}$lit$`;
  const id = (s) => { if (!/^[a-z0-9_]+$/i.test(s)) throw Error('bad name ' + s); return s; };
  const as = (u, q) => `begin; set local role authenticated; do $x$ begin perform set_config('request.jwt.claims','{"sub":"${uid(u)}","role":"authenticated"}',true), set_config('request.jwt.claim.sub','${uid(u)}',true); end $x$;\n${q}; commit;`;
  const out = (r) => {
    if (!r.c) return { status: 200, body: r.o || 'null' }; const m = r.e.match(/ERROR:\s+(\w{5}): (.*)/) || [], d = r.e.match(/DETAIL:\s+(.*)/);
    return { status: m[1] === '42501' ? 403 : 400, body: JSON.stringify({ code: m[1] || '', message: m[2] || r.e, details: d ? d[1] : null }) };
  };
  async function api(u, method, url, body) {
    const p = url.pathname;
    if (p.startsWith('/auth/')) return { status: 200, body: JSON.stringify({ id: uid(u), email: u + '@test', user_metadata: {} }) };
    if (p.startsWith('/rest/v1/rpc/')) {
      const f = id(p.slice(13)); let a = {}; try { a = JSON.parse(body || '{}') || {}; } catch { a = {}; }
      if (!ret.has(f)) ret.set(f, (await psql(`select bool_or(proretset) from pg_proc where proname='${f}' and pronamespace='public'::regnamespace`)).o === 't');
      const call = `public.${f}(${Object.entries(a).map(([k, v]) => `${id(k)} => ${L(v)}`).join(', ')})`;
      const r = out(await psql(as(u, ret.get(f) ? `select coalesce(json_agg(x),'[]') from ${call} x` : `select to_json(${call})`)));
      log.push({ f, a, s: r.status, b: r.status > 299 ? r.body : '' }); return r;
    }
    if (p.startsWith('/rest/v1/') && method === 'GET') {
      const tb = id(p.slice(9)), w = [], o = [];
      for (const [k, v] of url.searchParams) { if (k === 'order') v.split(',').forEach((x) => { const [c, d] = x.split('.'); o.push(id(c) + (d === 'desc' ? ' desc' : '')); }); else if (/^eq\./.test(v)) w.push(`${id(k)}::text = ${L(v.slice(3))}`); else if (/^gt\.\d+$/.test(v)) w.push(`${id(k)} > ${v.slice(3)}`); }
      const r = out(await psql(as(u, `select coalesce(json_agg(z),'[]') from (select * from public.${tb}${w.length ? ' where ' + w.join(' and ') : ''}${o.length ? ' order by ' + o.join(',') : ''} limit 500) z`))); try { const n = JSON.parse(r.body).length; if (r.status === 200) r.range = `${n ? '0-' + (n - 1) : '*'}/${n}`; } catch { /* ошибка сервера */ } return r;
    }
    return { status: 200, body: '[]' };
  }
  const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
  const srv = http.createServer((q, r) => {
    const f = path.join(root, decodeURIComponent(q.url.split(/[?#]/)[0]));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.statusCode = 404; return r.end(); }
    r.setHeader('content-type', TYPE[path.extname(f)] || 'application/octet-stream'); r.end(fs.readFileSync(f));
  });
  await new Promise((k) => srv.listen(0, k)); const base = `http://localhost:${srv.address().port}`;
  const net = { down: false, dropReply: '' };
  async function open(u, { w = 1440, h = 860, mobile = false, hash = '#/cash', keep = null, lang = 'ru' } = {}) {
    const cx = keep ? keep.cx : await br.createBrowserContext(), pg = await cx.newPage(); pg.cx = cx; pg.errs = [];
    pg.on('pageerror', (e) => pg.errs.push(e.message + ' ' + String(e.stack || '').split('\n').slice(1, 4).join(' '))); pg.on('console', (m) => { if (m.type() === 'error' && /Content Security|Refused/.test(m.text())) pg.errs.push(m.text()); });
    await pg.setViewport({ width: w, height: h, isMobile: mobile, hasTouch: mobile }); await pg.setRequestInterception(true);
    pg.on('request', async (q) => {
      const x = new URL(q.url()); if (x.origin === base) return q.continue(); if (x.origin !== API) return q.abort();
      const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-type': 'application/json' };
      if (q.method() === 'OPTIONS') return q.respond({ status: 200, headers: H, body: '' });
      if (net.down) return q.abort('connectionfailed');
      const r = await api(u, q.method(), x, q.postData());
      if (net.dropReply && (q.postData() || '').includes(net.dropReply)) { net.dropReply = ''; return q.abort('connectionreset'); }
      q.respond({ status: r.status, headers: r.range ? { ...H, 'content-range': r.range, 'access-control-expose-headers': 'content-range' } : H, body: r.body }).catch(() => {});
    });
    await pg.evaluateOnNewDocument((s, l) => { localStorage.setItem('adonai.session.v1', s); localStorage.setItem('adonai.lang', l); }, JSON.stringify({ access_token: 'x', refresh_token: 'x', expires_at: 4e9, user: { id: uid(u), email: u + '@test' } }), lang);
    await pg.goto(base + '/index.html' + hash); return pg;
  }
  return { open, psql, log, net, stop: () => srv.close() };
}
