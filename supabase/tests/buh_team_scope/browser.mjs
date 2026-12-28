// «Бухгалтеры и решения»: настоящий buh-audit.js, список и письмо — из копии базы (данные кладёт run.py), сводка аудита пустая.
// DB=<база после run.py> BR=<модуль launch, wait> node browser.mjs <корень репозитория> <папка снимков>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [root, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR), DB = process.env.DB; let bad = 0, n = 0; fs.mkdirSync(out, { recursive: true });
const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${JSON.stringify(got)?.slice(0, 600)}, ждали ${JSON.stringify(want)}`)); };
const LIVE = ['buh_audit_team_get', 'buh_audit_mail_preview'], EMPTY = { month: '2026-12', today: '2026-12-28', score: 100, checks: [], companies: [], runs: [], history: [], accounts: [] };
const rpc = (fn, p, u) => {
  if (!LIVE.includes(fn)) return { ok: fn === 'buh_audit_overview' ? EMPTY : null }; const id = '00000000-0000-0000-0000-0000000000' + u;
  const r = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], { input: `set role authenticated; select set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated"}',false), set_config('request.jwt.claim.sub','${id}',false); select public.${fn}($j$${JSON.stringify(p)}$j$::jsonb)`, encoding: 'utf8' });
  return r.status ? { err: r.stderr } : { ok: JSON.parse(r.stdout.trim().split('\n').pop() || 'null') };
};
const html = (u) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/assets/app.css><link rel=stylesheet href=/assets/buh-audit.css><body style="overflow:auto"><main id=main style="padding:14px"></main><div id=dw hidden style="position:fixed;inset:0 0 0 auto;width:min(620px,100%);background:#fff;overflow:auto;padding:16px;z-index:9"><div id=drawerBody></div></div>
<script src=/assets/buh-audit.js></script><script>const Api={rpc:async(fn,{p}={})=>{const r=await(await fetch('/rpc/'+fn+'?u=${u}',{method:'POST',body:JSON.stringify(p||{})})).json();if(r.err)throw Error(r.err);return r.ok},fn:async()=>({ok:false})};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),money=v=>Number(v).toFixed(2);
const openDrawer=h=>{drawerBody.innerHTML=h;dw.hidden=false},closeDrawer=()=>{dw.hidden=true},toast=()=>{};
window.adonaiBuhAudit(main,{Api,esc,money,lang:'ru',openDrawer,closeDrawer,toast,askAi:()=>{}});</script>`;
const srv = http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/rpc/')) { let b = ''; for await (const c of q) b += c; r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify(rpc(u.pathname.slice(5), JSON.parse(b), u.searchParams.get('u')))); }
  if (u.pathname.startsWith('/assets/')) { const f = path.join(root, 'assets', path.basename(u.pathname)); r.setHeader('content-type', f.endsWith('.css') ? 'text/css' : 'text/javascript'); return r.end(fs.readFileSync(f)); }
  r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html(u.searchParams.get('u')));
});
await new Promise((k) => srv.listen(0, k)); const br = await launch(), errs = [];
const txt = (pg, s) => pg.$eval(s, (e) => e.textContent), AB = ['ТОВ Альфа', 'ТОВ Бета'], A = ['ТОВ Альфа'];
const CASES = [['владелец', 'a1', 1280, 2, AB, true], ['бухгалтер одной организации', 'b2', 1280, 1, A, false], ['бухгалтер, телефон', 'b2', 390, 1, A, false], ['правит правила', 'c1', 1280, 0, A, false]];
for (const [who, u, w, cards, cos, full] of CASES) {
  const pg = await br.newPage(); pg.on('pageerror', (e) => errs.push(String(e))); await pg.setViewport({ width: w, height: 900 }); await pg.goto(`http://localhost:${srv.address().port}/?u=${u}#/buhaudit/team`);
  await pg.waitForSelector('[data-tm-flt]', { timeout: 15000 }); await wait(400); const all = await txt(pg, '#main');
  T(who + ': карточки и организации', [await pg.$$eval('.ba-acc-card', (l) => l.length), await pg.$$eval('.ba-details-box tbody td:first-child b', (l) => l.map((e) => e.textContent))], [cards, cos]);
  T(who + ': слова про почту фирмы и рассылку только у владельца', /утренняя сводка включена|Утренние письма в 08:00/.test(all), full);
  T(who + ': кнопка приглашения только у владельца', (await pg.$('[data-tm-invite]')) !== null, full);
  T(who + ': чужая организация', /Бета/.test(all), full);
  T(who + ': не шире экрана', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (cards) {
    await pg.$eval('[data-tm-mail="b2@test.invalid"]', (e) => e.click()); await pg.waitForSelector('.ba-mail-pre', { timeout: 15000 }); const d = await txt(pg, '#drawerBody');
    T(who + ': письмо открывается, время рассылки только у владельца', [/Людина b2/.test(d), /Автоотправка каждое утро/.test(d)], [true, full]);
  }
  await pg.screenshot({ path: `${out}/бухгалтеры — ${who}.png` }); await pg.close();
}
T('ошибок страницы нет', errs, []); console.log(`Итог: ${n - bad} из ${n}`); await br.close(); srv.close(); process.exit(bad ? 1 : 0);
