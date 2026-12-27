// Экран «Аудит бухгалтерии»: настоящий buh-audit.js, запросы идут в копию базы (данные выдуманы, их кладёт run.py).
// DB=<база после run.py> BR=<модуль launch, wait> node browser.mjs <корень репозитория> <папка для снимков>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [root, out] = process.argv.slice(2), { launch, wait } = await import(process.env.BR), DB = process.env.DB, PORT = 8157; let bad = 0, n = 0; fs.mkdirSync(out, { recursive: true });
const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${JSON.stringify(got)?.slice(0, 500)}, ждали ${JSON.stringify(want)}`)); };
const psql = (q) => { const a = ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], r = process.env.PGUSER ? spawnSync('psql', a, { input: q, encoding: 'utf8' }) : spawnSync('su', ['postgres', '-c', 'psql ' + a.join(' ')], { input: q, encoding: 'utf8', cwd: '/' }); return r.status ? { err: r.stderr } : { ok: r.stdout.trim().split('\n').pop() }; };
const calls = [], rpc = (fn, p, u) => { calls.push(fn); const id = '00000000-0000-0000-0000-0000000000' + u, r = psql(`set role authenticated; select set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated"}',false), set_config('request.jwt.claim.sub','${id}',false); select public.${fn}($j$${JSON.stringify(p)}$j$::jsonb)`); return r.err ? r : { ok: JSON.parse(r.ok || 'null') }; };
const html = (u, lang) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/assets/app.css><link rel=stylesheet href=/assets/buh-audit.css><body style="overflow:auto"><main id=main style="padding:14px"></main><div id=dw hidden style="position:fixed;inset:0 0 0 auto;width:min(620px,100%);background:#fff;overflow:auto;padding:16px;z-index:9"><div id=drawerBody></div></div>
<script src=/assets/buh-audit.js></script><script>const Api={rpc:async(fn,{p}={})=>{const r=await(await fetch('/rpc/'+fn+'?u=${u}',{method:'POST',body:JSON.stringify(p||{})})).json();if(r.err)throw Error(r.err);return r.ok},fn:async()=>({ok:false})};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),money=v=>Number(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const openDrawer=h=>{drawerBody.innerHTML=h;dw.hidden=false},closeDrawer=()=>{dw.hidden=true},toast=(t)=>{window.lastToast=t};
window.adonaiBuhAudit(main,{Api,esc,money,lang:'${lang}',openDrawer,closeDrawer,toast,askAi:t=>{window.asked=t}});</script>`;
const srv = http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/rpc/')) { let b = ''; for await (const c of q) b += c; r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify(rpc(u.pathname.slice(5), JSON.parse(b), u.searchParams.get('u')))); }
  if (u.pathname.startsWith('/assets/')) { r.setHeader('content-type', u.pathname.endsWith('.css') ? 'text/css' : 'text/javascript'); return r.end(fs.readFileSync(path.join(root, 'assets', path.basename(u.pathname)))); }
  r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(html(u.searchParams.get('u'), u.searchParams.get('l') || 'ru'));
}).listen(PORT);
const br = await launch(), errs = [];
const open = async (u, w = 1280, h = 900, l = 'ru') => { const pg = await br.newPage(); pg.on('pageerror', (e) => errs.push(String(e))); await pg.setViewport({ width: w, height: h }); await pg.goto(`http://localhost:${PORT}/?u=${u}&l=${l}`); await pg.waitForSelector('.ba-hero, .empty', { timeout: 15000 }); await wait(150); return pg; };
const txt = (pg, s = '#main') => pg.$eval(s, (e) => e.innerText);
const tab = async (pg, k) => { await pg.click(`[data-ba-tab="${k}"]`); await wait(100); return txt(pg); };
const vis = (pg, s) => pg.$eval(s, (e) => e.offsetParent !== null);
const wide = (pg) => pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const shot = (pg, name) => pg.screenshot({ path: `${out}/аудит ${name}.png`, fullPage: true });

const gate = (how) => psql(fs.readFileSync(path.join(root, 'supabase/ops/buh_audit_gate', how + '.sql'), 'utf8'));
let pg = await open('b4'), t = await txt(pg); T('замок закрыт: сотруднику с полным обзором раздел не показан', [t.includes('Нет доступа к разделу'), /Своя|Чужа|\d+%/.test(t)], [true, false]); await pg.close();
pg = await open('a1'); t = await txt(pg); T('замок закрыт: у владельца всё на месте', /\d+%/.test(await txt(pg, '.ba-ring'))); await pg.close(); gate('open');
pg = await open('a1'); t = await txt(pg);
T('владелец: оценка есть, «неполный» нет', [/\d+%/.test(await txt(pg, '.ba-ring')), /неполный|Не проверено/.test(t)], [true, false]);
T('владелец: кнопка запуска видна', await vis(pg, '[data-ba-run]'));
const c0 = calls.length; await pg.click('[data-ba-run]'); await wait(1200);
T('владелец: запуск сохранён, сказано об этом', [calls.slice(c0), await pg.evaluate(() => lastToast)], [['buh_audit_run_save'], 'Полный аудит выполнен и сохранён в журнал']);
t = await tab(pg, 'taxes'); T('владелец: обе организации, «нет доступа» нигде нет', [t.includes('ФОП Своя'), t.includes('ФОП Чужа'), t.includes('нет доступа')], [true, true, false]);
t = await tab(pg, 'dps'); T('владелец: история запусков и общий ключ видны', [t.includes('История запусков'), t.includes('Безопасные сервисы аудита'), await pg.$$eval('[data-gkey-sync], [data-gkey-open]', (L) => L.length)], [true, true, 4]); await shot(pg, 'владелец'); await pg.close();

pg = await open('b1'); t = await txt(pg);
T('только банк: вместо оценки прочерк и «Аудит неполный»', [(await txt(pg, '.ba-ring b')).trim(), t.includes('Аудит неполный'), t.includes('Вам не открыто: другие организации, проводки, акты сверок, касса, зарплата')], ['—', true, true]);
T('только банк: кнопки запуска нет', await vis(pg, '[data-ba-run]'), false);
T('«не проверено» без «Поставить задачу» и «Спросить Donai»', await pg.$$eval('.ba-card.na', (L) => [L.length, L.filter((x) => x.querySelector('[data-ba-task],[data-ba-ask]')).length]), [3, 0]);
T('только банк: на экране нет «под контролем» и чужого', /Бухгалтерия под контролем|Чужа/.test(t), false); await shot(pg, 'только банк');
await pg.click('[data-ba-ai]'); const ask = await pg.evaluate(() => window.asked); T('вопрос помощнику говорит, что аудит неполный', [/не посчитан|неполный/.test(ask), /null|undefined/.test(ask)], [true, false]);
t = await tab(pg, 'taxes'); T('только банк: своя организация с оборотом, чужой нет', [t.includes('ФОП Своя'), t.includes('Чужа'), t.includes('100,00')], [true, false, true]);
t = await tab(pg, 'dps'); T('только банк: общего ключа и кнопок подключения нет', [t.includes('Безопасные сервисы аудита'), await pg.$$eval('[data-gkey-open], [data-dps-connect], [data-dps-sync-one], [data-dps-sync-all]', (L) => L.length)], [false, 0]); T('ДПС: истории запусков нет, внутренний учёт «проверено не всё»', [t.includes('История запусков'), t.includes('проверено не всё')], [false, true]); await pg.close();

pg = await open('b9'); t = await tab(pg, 'taxes');
T('без банка: обороты и налоги «нет доступа», а не ноль', [t.includes('Обороты, лимиты и уплата налогов: нет доступа'), /0,00 ₴/.test(t), /не найден/.test(t)], [true, false, false]); await shot(pg, 'без банка');
t = await tab(pg, 'dps'); T('без банка: календарь не говорит «0 из 0»', [/0 из/.test(t), t.includes('нет доступа')], [false, true]); await pg.close();
pg = await open('b2'); t = await tab(pg, 'taxes'); T('только зарплата: организаций нет', [t.includes('Своя'), t.includes('Чужа')], [false, false]); await pg.close();
pg = await open('b4'); T('полный обзор у сотрудника: оценка и запуск', [/\d+%/.test(await txt(pg, '.ba-ring')), await vis(pg, '[data-ba-run]')], [true, true]); await pg.close();
pg = await open('b5'); T('директор: оценка есть, запуска нет', [/\d+%/.test(await txt(pg, '.ba-ring')), await vis(pg, '[data-ba-run]')], [true, false]); await pg.close();
pg = await open('b3'); await tab(pg, 'dps'); T('все права, одна организация: личный кабинет своей можно, общего ключа нет', [await pg.$$eval('[data-gkey-open]', (L) => L.length), await pg.$$eval('[data-dps-connect], [data-dps-sync-one]', (L) => L.length)], [0, 1]); await pg.close();
psql("update public.tax_dps_checks set source='dps_open', tax_debt_uah=0, checked_at=now()");
pg = await open('a1'); t = await tab(pg, 'dps'); T('бесплатный токен: «долг не проверялся», а не ноль', [(t.match(/долг не проверялся/g) || []).length, t.includes('0,00 ₴')], [2, false]); await shot(pg, 'бесплатный токен'); await pg.close();
// «Контрагенты (риски)», v206
const has = (pg, x) => pg.$$eval(x, (L) => L.filter((e) => e.offsetParent !== null).length);
pg = await open('b3'); T('контрагенты: без права «Контрагенты» вкладки нет', await has(pg, '[data-ba-tab="partners"]'), 0); await pg.close();
psql("set session_replication_role=replica; insert into public.counterparties(code,name,kind) values ('99887766','Постачальник Тест','external') on conflict do nothing; insert into public.user_access(user_id,area,can_view,can_edit) values ('00000000-0000-0000-0000-0000000000b1','ref.cps',true,false) on conflict do nothing");
pg = await open('b1'); t = await tab(pg, 'partners'); T('контрагенты: только смотрит — список есть, проверить нечем, курсы не обновить', [t.includes('Постачальник Тест'), await has(pg, '[data-pt-check], [data-pt-check-any], [data-nbu-sync]')], [true, 0]); await pg.close();
pg = await open('a1'); t = await tab(pg, 'partners'); T('контрагенты: владелец проверяет', [t.includes('Постачальник Тест'), await has(pg, '[data-pt-check]') > 0, await has(pg, '[data-pt-check-any]'), await has(pg, '[data-nbu-sync]')], [true, true, 1, 1]); await shot(pg, 'контрагенты');
await tab(pg, 'dps'); T('YouControl: подключает тот же, кто и другие ключи', await has(pg, '[data-gkey-open]') >= 3); await pg.close();
pg = await open('c1'); T('без прав: раздел закрыт, кнопки запуска нет', [(await txt(pg)).includes('Нет доступа к разделу'), await vis(pg, '[data-ba-run]')], [true, false]); await pg.close();
pg = await open('b1', 390, 800); const w = [await wide(pg)]; await shot(pg, 'телефон');
for (const k of ['taxes', 'dps', 'partners']) { await tab(pg, k); w.push(await wide(pg)); } T('телефон: ничего не вылезает', w, [true, true, true, true]); await pg.close();
for (const [l, x] of [['uk', 'Аудит неповний'], ['en', 'Partial audit']]) { pg = await open('b1', 1280, 900, l); T(`язык ${l}`, (await txt(pg)).includes(x)); await pg.close(); }
T('ошибок страницы нет', errs, []); await br.close(); srv.close(); console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
