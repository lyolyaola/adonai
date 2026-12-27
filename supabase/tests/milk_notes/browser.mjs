// Замечания заводу в «Сверке с один-эс»: настоящий milk.js, запросы идут в копию базы (данные выдуманные).
// Запуск: DB=<база с тремя миграциями и milk_sync/seed.sql> BR=<модуль запуска браузера: launch, wait> node browser.mjs <корень репозитория> <папка для снимков>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [root, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR), DB = process.env.DB, PORT = 8142; let fail = 0;
const T = (n, ok, got) => { console.log((ok ? 'PASS' : 'FAIL') + ' | ' + n + (ok ? '' : ': ' + JSON.stringify(got))); if (!ok) fail++; };
const psql = (q) => { const r = spawnSync('su', ['postgres', '-c', 'psql -X -q -At -v ON_ERROR_STOP=1 -d ' + DB], { input: q, encoding: 'utf8', cwd: '/' }); return r.status ? { err: r.stderr } : { ok: r.stdout.trim().split('\n').pop() }; };
let dead = false;
const rpc = (fn, p, u) => {
    const id = '00000000-0000-0000-0000-0000000000' + u;
  const r = psql(`set role authenticated; select set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated"}',false), set_config('request.jwt.claim.sub','${id}',false); select public.${fn}($j$${JSON.stringify(p)}$j$::jsonb)`);
  return r.err ? r : { ok: JSON.parse(r.ok || 'null') };
};
// политика страницы — как на сайте: код скрипта должен загрузиться при настоящих запретах
const csp = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1]
  .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace('connect-src', 'connect-src http://localhost:' + PORT + '/rpc/').replace("style-src 'self'", "style-src 'self' 'unsafe-inline'").replace('upgrade-insecure-requests', '');
const html = (u) => `<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/assets/app.css><link rel=stylesheet href=/assets/milk.css>
<body style="overflow:auto"><main id=main style="padding:14px"></main><div id=dw hidden style="position:fixed;inset:0 0 0 auto;width:min(620px,100%);background:#fff;overflow:auto;padding:16px;box-shadow:0 0 40px #0004;z-index:9"><div id=drawerBody></div></div>
<script>window.ADONAI_CONFIG={supabaseUrl:'https://test.example'}</script><script src=/assets/milk.js></script><script>
const Api={rpc:async(fn,{p}={})=>{const r=await(await fetch('/rpc/'+fn+'?u=${u}',{method:'POST',body:JSON.stringify(p||{})})).json();if(r.err)throw Error(r.err);return r.ok}};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const openDrawer=h=>{drawerBody.innerHTML=h;dw.hidden=false},closeDrawer=()=>{dw.hidden=true},toast=t=>{window.lastToast=t};const isoToday=()=>new Date().toISOString().slice(0,10);
window.confirm=()=>true;window.copied=[];navigator.clipboard.writeText=async t=>{copied.push(t)};
sessionStorage.setItem('mk-tab','-4');window.milkPage(main,{Api,esc,isoToday,edit:true,openDrawer,closeDrawer,toast});</script>`;
const srv = http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/rpc/')) { let b = ''; for await (const c of q) b += c; r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify(rpc(u.pathname.slice(5), JSON.parse(b), u.searchParams.get('u')))); }
  if (u.pathname.startsWith('/assets/')) { r.setHeader('content-type', u.pathname.endsWith('.css') ? 'text/css' : 'text/javascript'); return r.end(fs.readFileSync(path.join(root, 'assets', path.basename(u.pathname)))); }
  r.setHeader('content-type', 'text/html'); r.end(html(u.searchParams.get('u')));
}).listen(PORT);
psql(`update app_private.digest_settings set mail_user='firma@test.invalid', send_url='https://x.invalid/f', site='https://x.invalid/';
insert into app_private.milk_check_state(id, ran_at, onec_docs, onec_last_at, onec_last_day, src_rows, src_last_day, entry_rows, skipped, incomplete) values (1, now(), 5, now(), current_date, 5, current_date, 0, false, 0) on conflict (id) do update set ran_at=now(), onec_last_at=now(), skipped=false;
update app_private.milk_sync set mode='auto', seen_at=now(), err=null where id=1; update app_private.milk_sync_tab set hold=null, live_digest=ok_digest where true; delete from app_private.milk_check;
insert into app_private.milk_check(key, partner_name, day, docs, c_kg, c_sum, t_kg, t_sum, t_src, kind, sig, status, updated_at) select 'P1|'||d, 'Ферма Тестова', current_date-d, 'Т-'||d, 1000, 21000, 1000, 20000, 'таблица', 'цена', 's'||d, 'open', now()-interval '2 days' from generate_series(1,3) d;
insert into app_private.milk_check(key, partner_name, day, docs, c_kg, c_sum, t_kg, t_sum, t_src, kind, sig, status, updated_at) values ('P2|1','Маршрут Зразок',current_date-1,'Т-9',1007.5,10075,1000,10000,'таблица','вес','z','open',now()-interval '2 days')`);
const br = await launch(), errs = [];
const open = async (u, w = 1280, h = 860) => { const pg = await br.newPage(); pg.on('pageerror', (x) => errs.push(String(x))); await pg.setViewport({ width: w, height: h }); await pg.goto(`http://localhost:${PORT}/?u=${u}`); await pg.waitForSelector('#mk-sheet > *', { timeout: 15000 }); await wait(700); return pg; };
const txt = (pg, s) => pg.$eval(s, (e) => e.innerText);
const pg = await open('a1'); T('владелец: по умолчанию выключены', /письмом: выключены/.test(await txt(pg, '#mk-notes')), await txt(pg, '#mk-notes'));
await pg.click('[data-chk="0"]'); await wait(300); T('карточка: цена за кг у обеих сторон', (await txt(pg, '#drawerBody')).match(/₴ за кг/g)?.length === 2, await txt(pg, '#drawerBody')); await pg.screenshot({ path: out + '/карточка расхождения.png' });
await pg.evaluate(() => { dw.hidden = true; }); await pg.click('[data-do=notes]'); await wait(300); await pg.$eval('[name=from]', (e) => { const d = new Date(); d.setDate(d.getDate() - 30); e.value = d.toISOString().slice(0, 10); }); await pg.click('[name=on]'); await pg.click('#drawerBody form button'); await wait(700);
T('без адреса не включается', /Впишите одну почту/.test(await txt(pg, '#drawerBody')), 0);
await pg.type('[name=to]', 'zavod@test.invalid'); await pg.click('#drawerBody form button'); await wait(1200); T('включено, видно сколько расхождений', /включены[\s\S]*Новых расхождений для письма: 4/.test(await txt(pg, '#mk-notes')), await txt(pg, '#mk-notes')); await pg.screenshot({ path: out + '/строка о письмах.png' });
await pg.click('[data-do=notes]'); await wait(400); const t = await txt(pg, '#drawerBody'); T('следующее письмо видно целиком, с подписью', /Ціна за кг у середньому: у таблиці 20,00/.test(t) && /Лист підготував ШІ-агент Claude/.test(t), t); await pg.screenshot({ path: out + '/настройка и письмо.png' });
const p2 = await open('b1'); T('сотрудник настройку не видит', (await txt(p2, '#mk-notes')) === '', 0);
const p3 = await open('a1', 390, 780); await p3.click('[data-do=notes]'); await wait(400); T('телефон: ничего не вылезает', await p3.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && dw.scrollWidth <= dw.clientWidth + 1), 0); await p3.screenshot({ path: out + '/телефон письмо.png' });
T('ошибок страницы нет', !errs.length, errs); await br.close(); srv.close(); process.exit(fail ? 1 : 0);
