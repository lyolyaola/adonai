// Экраны «Мотивация продаж», «Прайсы и остатки» и блок кабинета: настоящий wholesale.js, запросы идут в копию базы (данные кладёт run.py).
// DB=<база после run.py> BR=<модуль launch, wait> node browser.mjs <корень репозитория> <папка для снимков>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [root, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR), DB = process.env.DB, PORT = 8158; let bad = 0, n = 0; fs.mkdirSync(out, { recursive: true });
const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${JSON.stringify(got)?.slice(0, 500)}, ждали ${JSON.stringify(want)}`)); };
const psql = (q) => { const a = ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], r = process.env.PGUSER ? spawnSync('psql', a, { input: q, encoding: 'utf8' }) : spawnSync('su', ['postgres', '-c', 'psql ' + a.join(' ')], { input: q, encoding: 'utf8', cwd: '/' }); return r.status ? { err: r.stderr } : { ok: r.stdout.trim().split('\n').pop() }; };
const id = (u) => '00000000-0000-0000-0000-0000000001' + u.replace('m', 'c').replace('n', 'd');
const rpc = (fn, p, u) => { const r = psql(`set role authenticated; select set_config('request.jwt.claims','{"sub":"${id(u)}","role":"authenticated"}',false), set_config('request.jwt.claim.sub','${id(u)}',false); select to_json(public.${fn}(${fn === 'stock_cache_refresh' ? '' : `'${JSON.stringify(p).replace(/'/g, "''")}'::jsonb`}))`); return r.err ? { err: r.err.split('\n')[0] } : { ok: JSON.parse(r.ok) }; };
const html = (u, v, l) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/assets/app.css><link rel=stylesheet href=/assets/wholesale.css><body style="overflow:auto;padding:14px"><div id=main></div><div id=dw hidden><div id=drawerBody></div></div>
<script src=/assets/wholesale.js></script><script>const Api={rpc:async(fn,{p}={})=>{const r=await(await fetch('/rpc/'+fn+'?u=${u}',{method:'POST',body:JSON.stringify(p||{})})).json();if(r.err)throw Error(r.err);return r.ok}};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),money=v=>Number(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const openDrawer=h=>{drawerBody.innerHTML=h;dw.hidden=false},closeDrawer=()=>{dw.hidden=true},toast=(t)=>{window.lastToast=t},x={Api,esc,money,lang:'${l}',openDrawer,closeDrawer,toast};
'${v}'==='kpi'?adonaiSalesKpi(main,x):'${v}'==='cab'?Api.rpc('sales_motivation_my',{p:{}}).then(r=>{main.innerHTML=adonaiCabinetMotivationHtml(r,x)}):adonaiWholesalePrices(main,{...x,mode:'stock'});</script>`;
const srv = http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/rpc/')) { let b = ''; for await (const c of q) b += c; r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify(rpc(u.pathname.slice(5), JSON.parse(b), u.searchParams.get('u')))); }
  if (u.pathname.startsWith('/assets/')) { r.setHeader('content-type', u.pathname.endsWith('.css') ? 'text/css' : 'text/javascript'); return r.end(fs.readFileSync(path.join(root, 'assets', path.basename(u.pathname)))); }
  r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html(u.searchParams.get('u'), u.searchParams.get('v'), u.searchParams.get('l') || 'ru'));
}).listen(PORT);
const br = await launch(), errs = [];
const open = async (u, v, w = 1280, h = 900, l = 'ru') => { const pg = await br.newPage(); pg.on('pageerror', (e) => errs.push(String(e))); await pg.setViewport({ width: w, height: h }); await pg.goto(`http://localhost:${PORT}/?u=${u}&v=${v}&l=${l}`); for (let i = 0; i < 40 && await pg.$('.skel'); i++) await wait(150); await wait(200); return pg; };
const txt = (pg, s = '#main') => pg.$eval(s, (e) => e.innerText), cnt = (pg, s) => pg.$$eval(s, (L) => L.length);
const wide = (pg) => pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), shot = (pg, name) => pg.screenshot({ path: `${out}/${name}.png`, fullPage: true });
const gate = (how) => psql(fs.readFileSync(path.join(root, 'supabase/ops/sales_motivation_gate', how + '.sql'), 'utf8'));
let pg = await open('m5', 'kpi'), t = await txt(pg); T('замок закрыт: сотруднику с ведомостью раздел не показан', [t.includes('Нет доступа'), t.includes('Торговий')], [true, false]); await pg.close();
pg = await open('a1', 'kpi'); t = await txt(pg); T('замок закрыт: у владельца всё на месте', [t.includes('Торговий Два'), await cnt(pg, '[data-kpi-edit-idx]') >= 2, await cnt(pg, '[data-kpi-edit-def]')], [true, true, 1]); await shot(pg, 'мотивация владелец');
await pg.click('[data-kpi-edit-def]'); await wait(200); await pg.click('#drawerBody [type=submit]'); await wait(900); T('владелец: правило сохраняется с экрана', await pg.evaluate(() => lastToast), 'Правило мотивации сохранено и пересчитано'); await pg.close(); gate('open');
pg = await open('m2', 'kpi'); t = await txt(pg); T('видит продажи, зарплаты нет: ни начислений, ни правил, ни кнопок, сказано почему', [t.includes('Торговий Два'), /к начислению|предварительно|Оклад|ТАЄМН|NaN|undefined/i.test(t.replace('Условия и начисления видит тот', '')), await cnt(pg, '[data-kpi-edit-idx], [data-kpi-edit-def]'), t.includes('Условия и начисления видит тот')], [true, false, 0, true]); await shot(pg, 'мотивация без зарплаты'); await pg.close();
pg = await open('m1', 'kpi'); t = await txt(pg); T('торговый: только сам, со своим начислением', [t.includes('Торговий Один'), t.includes('Торговий Два'), /предварительно к начислению/i.test(t), await cnt(pg, '[data-kpi-edit-idx]')], [true, false, true, 0]); await pg.close();
pg = await open('m5', 'kpi'); T('меняет ведомость: кнопки правил есть', await cnt(pg, '[data-kpi-edit-idx]') >= 2); await pg.close();
pg = await open('m9', 'kpi'); T('одна организация и склад: сказано, что показано не всё', (await txt(pg)).includes('только по вашим организациям и складам')); await pg.close();
pg = await open('m1', 'cab'); t = await txt(pg); T('кабинет торгового: обе его карточки, чужого нет', [await cnt(pg, '.kpi-cab'), /4\s?300|8\s?888/.test(t)], [2, false]); await pg.close();
pg = await open('n2', 'stock'); t = await txt(pg); T('остатки, один склад: сказано, что видно только своё', [t.includes('только по вашим складам и организациям'), t.includes('Чужий'), t.includes('5 555')], [true, false, false]);
await pg.click('[data-ws-item="99001"]'); await wait(700); t = await txt(pg, '#drawerBody'); T('карточка товара: только свой склад', [t.includes('Склад Свій'), t.includes('Склад Чужий')], [true, false]); await shot(pg, 'остатки один склад'); await pg.close();
pg = await open('n3', 'stock'); t = await txt(pg); T('остатки, все склады: пометки нет', t.includes('только по вашим складам'), false); await pg.close();
const w = []; for (const [u, v] of [['m2', 'kpi'], ['a1', 'kpi'], ['m1', 'cab'], ['n2', 'stock']]) { pg = await open(u, v, 390, 800); w.push(await wide(pg)); await pg.close(); } T('телефон: ничего не вылезает', w, [true, true, true, true]);
for (const [l, x] of [['uk', 'Умови й нарахування бачить'], ['en', 'Pay terms are visible']]) { pg = await open('m2', 'kpi', 1280, 900, l); T(`язык ${l}`, (await txt(pg)).includes(x)); await pg.close(); }
gate('close'); T('ошибок страницы нет', errs, []); await br.close(); srv.close(); console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
