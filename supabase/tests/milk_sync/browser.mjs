// Строка свежести таблицы в «Сверке с один-эс»: настоящий milk.js, запросы идут в копию базы (данные выдуманные).
// Запуск: DB=<база после run.sh> BR=<модуль запуска браузера: launch, wait> node browser.mjs <корень репозитория> <папка для снимков>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [root, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR), DB = process.env.DB, PORT = 8141; let fail = 0;
const T = (n, ok, got) => { console.log((ok ? 'PASS' : 'FAIL') + ' | ' + n + (ok ? '' : ': ' + JSON.stringify(got))); if (!ok) fail++; };
const psql = (q) => { const r = spawnSync('su', ['postgres', '-c', 'psql -X -q -At -v ON_ERROR_STOP=1 -d ' + DB], { input: q, encoding: 'utf8', cwd: '/' }); return r.status ? { err: r.stderr } : { ok: r.stdout.trim().split('\n').pop() }; };
let dead = false;
const rpc = (fn, p, u) => {
  if (dead && fn === 'milk_sync') return { err: 'x' };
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
const br = await launch(), errs = [];
const ready = async (pg, s = '#mk-sheet > *') => { await pg.waitForSelector(s, { timeout: 15000 }).catch(async (e) => { console.log('FAIL | страница не открылась', errs, await pg.evaluate(() => document.body.innerText.slice(0, 400))); process.exit(1); }); await wait(400); };
const open = async (u, w = 1280, h = 800) => { const pg = await br.newPage(); pg.on('pageerror', (x) => errs.push(String(x))); await pg.setViewport({ width: w, height: h }); await pg.goto(`http://localhost:${PORT}/?u=${u}`); await ready(pg); return pg; };
const txt = (pg, s) => pg.$eval(s, (e) => e.innerText);

psql("update app_private.milk_sync set mode='auto', seen_at=now(), err=null where id=1; update app_private.milk_sync_tab set hold=null, live_digest=ok_digest, live_day=ok_day where true");
const pg = await open('a1'); let t = await txt(pg, '#mk-sheet');
T('свежая таблица: когда прочитана, сколько строк, по какой день', /свежая: прочитана \d\d\.\d\d/.test(t) && /строк, по \d\d\.\d\d\.\d{4}/.test(t) && /добавлено \d+, исправлено \d+, удалено \d+/.test(t), t);
await pg.screenshot({ path: out + '/таблица свежая.png' });
psql(`update app_private.milk_sync_tab set live_digest='новая', live_day=ok_day+1 where tab=0;
insert into app_private.milk_entry(id, token, tab, day, author, fields, cells, doc) overriding system value
 select 50, gen_random_uuid(), 0, day, '00000000-0000-0000-0000-0000000000b1', '{}', jsonb_set(jsonb_set(cells, '{5}', to_jsonb((cells->>5)::numeric + 7)), '{15}', '9000'), 'ПМ-000050' from app_private.milk_source where tab=0 and day <= current_date order by rn desc limit 1`);
await pg.reload(); await ready(pg); t = await txt(pg, '#mk-view');
T('копия отстала: видно в строке и в тревоге', /Копия таблицы отстаёт/.test(t) && /живая таблица новее копии/.test(t) && !/Расхождений с один-эс нет/.test(t), t);
T('возможный повтор: обе стороны, считаем обе, сверка не «ок»', /Одна поставка или две: 1\. Пока считаем обе/.test(t) && /ПМ-000050/.test(t) && /итог не окончательный/.test(t), t);
const press = async (p, v) => { await p.click(`[data-pair="${v}"]`); await wait(1200); return txt(p, '#mk-view'); };
await pg.screenshot({ path: out + '/возможный повтор.png' });
t = await press(pg, 'same'); T('«Одна поставка»: цифры разные, считаем сайт, можно вернуть', /Одна поставка, цифры разные: 1\. Считаем сайт/.test(t) && !/одна поставка или две/i.test(t), t);
await pg.screenshot({ path: out + '/одна поставка.png' });
t = await press(pg, 'undo'); T('«Вернуть»: снова вопрос', /Одна поставка или две: 1/.test(t), t);
t = await press(pg, 'other'); T('«Разные»: вопроса нет, решение в списке', !/Одна поставка или две/.test(t) && /Уже решено: 1/.test(t), t);
await pg.$$eval('details', (L) => L.forEach((x) => { x.open = true; })); t = await press(pg, 'undo'); T('и его можно вернуть', /Одна поставка или две: 1/.test(t), t);
// Дот 27.12: отметили «одна», в таблице исправили цену. Старая отметка видна как недействующая, новую можно поставить
await press(pg, 'same'); psql("update app_private.milk_source m set cells = jsonb_set(jsonb_set(m.cells, '{14}', '99'), '{15}', '99000') from app_private.milk_overlap o where o.tab = m.tab and o.rn = m.rn; select app_private.milk_overlap_refresh()");
await pg.reload(); await ready(pg); await pg.$$eval('details', (L) => L.forEach((x) => { x.open = true; })); t = await txt(pg, '#mk-view');
T('цену исправили: вопрос снова, старая отметка не действует', /Одна поставка или две: 1/.test(t) && /строка изменилась, отметка не действует/.test(t) && /Строку исправили/.test(t) && /Убрать/.test(t), t); await pg.screenshot({ path: out + '/отметка устарела.png' });
t = await press(pg, 'same'); T('отметка ставится заново', /Одна поставка, цифры разные: 1/.test(t) && !/отметка не действует/.test(t) && !/Одна поставка или две/.test(t), t);
t = await press(pg, 'undo'); T('и возвращается', /Одна поставка или две: 1/.test(t), t);
const dayBox = async (p, d) => { await p.select('#mk-tab', '-1'); await wait(700); await p.$eval('#mk-day', (e, v) => { e.value = v; e.dispatchEvent(new Event('change')); }, d); await wait(900); return txt(p, '#mk-view'); };
const D1 = psql("select max(s.day) from app_private.milk_overlap o join app_private.milk_source s on s.tab=o.tab and s.rn=o.rn").ok;
t = await dayBox(pg, D1); T('баланс дня: итог не окончательный', /Итог не окончательный: возможен повтор, поставок 1, до [\d\s.,]+ кг/.test(t), t); await pg.screenshot({ path: out + '/день.png' });
await pg.evaluate(() => { sessionStorage.setItem('mk-tab', '-4'); const b = document.createElement('div'); b.id = 'home'; document.body.append(b); return window.milkHome(b, { Api, esc }); });
t = await txt(pg, '#home'); T('«Главная», анализ по годам: итог не окончательный', /Итог не окончательный: возможен повтор, поставок 1/.test(t), t.slice(0, 400));
await pg.evaluate(() => sessionStorage.setItem('mk-tab', '-4')); await pg.reload(); await ready(pg);

psql("update app_private.milk_sync_tab set hold='из таблицы пропало строк: 53, изменено: 0' where tab=0"); await pg.reload(); await ready(pg, '[data-accept]'); await pg.click('[data-accept]'); await wait(700);
T('владелец принимает спорную версию', psql('select accept from app_private.milk_sync_tab where tab=0').ok === 't' && /Примем/.test(await pg.evaluate(() => window.lastToast)), 0);
await pg.click('[data-do=sheet]'); await wait(300);
T('пока код не подготовлен, копировать нечего', await pg.$$eval('[data-copy]', (L) => L.length === 2 && L.every((x) => x.disabled)), 0);
await pg.click('[data-do=mkey]'); await wait(1200); await pg.click('[data-copy="0"]'); await pg.click('[data-copy="1"]'); await wait(300);
const [c0 = '', c1 = ''] = await pg.evaluate(() => copied);
T('скопирован готовый код с ключом, без заготовок', /KEY = '[a-f0-9]{48}'/.test(c0) && /test\.example\/functions\/v1\/milk-sheet/.test(c0) && !/__[A-Z]+__/.test(c0) && /spreadsheets\.readonly/.test(c1), c0.slice(0, 200));
const key = (c0.match(/KEY = '([a-f0-9]{48})'/) || [])[1] || 'нет ключа';
T('сам ключ на странице не показан', !(await pg.evaluate(() => document.body.innerText)).includes(key), 0);
await pg.screenshot({ path: out + '/подключение таблицы.png' });
const p2 = await open('b1');
T('сотруднику: состояние видно, настройки нет', /таблиц/i.test(await txt(p2, '#mk-sheet')) && !(await p2.$('[data-do=sheet]')) && !(await p2.$('[data-accept]')), 0);
await p2.select('#mk-tab', '0'); await wait(900); t = await txt(p2, '#mk-view');
T('в журнале листа подписан повтор', /Возможен повтор: похожая есть на сайте/.test(t), t);
dead = true; const p3 = await open('a1'); T('нет ответа: «неизвестна», а не молчание', /Свежесть таблицы неизвестна/.test(await txt(p3, '#mk-sheet')), 0); dead = false;
const p4 = await open('a1', 390, 780); T('телефон: ничего не вылезает', await p4.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 0); await p4.screenshot({ path: out + '/телефон.png' });
T('ошибок страницы нет', !errs.length, errs); await br.close(); srv.close(); process.exit(fail ? 1 : 0);
