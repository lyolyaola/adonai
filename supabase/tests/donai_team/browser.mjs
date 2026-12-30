// Окно «Donai и сотрудники»: настоящий код сайта и настоящая donai_team в маленькой базе (base.sql), люди выдуманные.
// BR_LIB=<playwright-core> BR_EXE=<chromium> PG="psql -h … -U postgres" DB=dt node browser.mjs <папка снимков>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const ROOT = path.resolve(import.meta.dirname, '../../..'), OUT = process.argv[2] || '/tmp/dt'; fs.mkdirSync(OUT, { recursive: true });
let bad = 0, n = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${JSON.stringify(got)}`)); };
const sql = (q) => { const [c, ...a] = process.env.PG.split(' '); const r = spawnSync(c, [...a, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', process.env.DB], { input: q, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); };
const OWN = '00000000-0000-0000-0000-0000000000a1', K = '00000000-0000-0000-0000-0000000000b1'; let who = OWN;
const PAGE = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/assets/app.css"><link rel="stylesheet" href="/assets/workday.css"><link rel="stylesheet" href="/assets/donai-team.css"><body><main id="m" style="padding:12px"></main><aside id="dr" style="max-width:520px;padding:14px;background:var(--card)"></aside><script src="/assets/workday.js"></script><script src="/assets/donai-team.js"></script><script src="/t.js"></script></body></html>`;
const JS = `window.toasts=[];const esc=(s)=>String(s).replace(/[&<>"']/g,(c)=>'&#'+c.charCodeAt(0)+';');const Api={rpc:async(f,a)=>{const r=await fetch('/rpc/'+f,{method:'POST',body:JSON.stringify(a||{})});const j=await r.json();if(!r.ok)throw new Error(j.message);return j}};
window.go=(owner,lang)=>adonaiWorkday(document.getElementById('m'),{Api,esc,lang:lang||'ru',owner,toast:(t)=>toasts.push(t),openDrawer:(h)=>{document.getElementById('dr').innerHTML=h},closeDrawer(){}});`;
const srv = http.createServer((q, s) => { const u = new URL(q.url, 'http://x'); let b = ''; q.on('data', (d) => b += d); q.on('end', () => {
  if (u.pathname === '/') return s.writeHead(200, { 'content-type': 'text/html' }).end(PAGE); if (u.pathname === '/t.js') return s.writeHead(200, { 'content-type': 'text/javascript' }).end(JS);
  if (u.pathname === '/rpc/donai_team') { try { const p = JSON.stringify(JSON.parse(b).p || {}).replace(/'/g, "''"); const j = sql(`set t.uid = '${who}'; set role authenticated; select public.donai_team('${p}'::jsonb);`); return s.writeHead(200).end(j); } catch (e) { return s.writeHead(400).end(JSON.stringify({ message: String(e.message) })); } }
  if (u.pathname.startsWith('/rpc/')) return s.writeHead(400).end('{"message":"нет в копии"}');
  const f = path.join(ROOT, u.pathname); if (!f.startsWith(ROOT + '/assets/') || !fs.existsSync(f)) return s.writeHead(404).end(); s.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(fs.readFileSync(f)); }); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const U = 'http://127.0.0.1:' + srv.address().port + '/';
sql(`update app_private.donai_team_cfg set enabled = true; delete from app_private.donai_talk; delete from app_private.donai_team_people; delete from public.employee_work_profiles;`);
const { chromium } = (await import(process.env.BR_LIB)).default; const br = await chromium.launch({ executablePath: process.env.BR_EXE, args: ['--no-sandbox', '--headless=shell'] }), errs = [];
const tab = async (w, h) => { const p = await (await br.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 })).newPage(); p.on('pageerror', (e) => errs.push(String(e))); await p.goto(U); return p; };
const p = await tab(390, 844), W = (ms = 500) => p.waitForTimeout(ms);
await p.evaluate(() => go(false)); await W(); T('не владельцу полоски нет', await p.locator('.dt-strip').count(), 0);
who = K; await p.evaluate(() => go(true)); await W(); T('подделка признака на экране не помогает: база отказала', await p.locator('.dt-strip').count(), 0); who = OWN;
await p.evaluate(() => go(true)); await W(); T('владельцу полоска есть', await p.locator('.dt-strip').count(), 1);
await p.click('.dt-strip'); await W(); await p.click(`[data-u="${K}"]`); await p.click('[data-start]'); await W();
T('черновик наверху', (await p.inputValue('#dtText')).startsWith('Добрый день'), true); T('в чат ничего не ушло', sql(`select count(*) from app_private.donai_talk where status='sent'`), '0');
await p.screenshot({ path: OUT + '/черновик.png', fullPage: true });
await p.fill('#dtText', 'Добрый день! <b>Тест</b>'); await p.click('.dt-card .dt-seg label:nth-child(2)'); await p.click('#dtSend'); await W();
T('ушло одно, исправленное, в чат', sql(`select string_agg(body||'|'||channel,'#') from app_private.donai_talk where status='sent'`), 'Добрый день! <b>Тест</b>|chat'); T('подтверждение', await p.evaluate(() => toasts.at(-1)), 'Отправлено');
sql(`update app_private.donai_talk set sent_at=now()-interval '1 hour' where status='sent'; select app_private.donai_team_got('${K}','<img src=x onerror=alert(1)> Веду кассу. Удобнее в чате',901,null,now());`);
await p.evaluate(() => go(true)); await W(); T('полоска зовёт', /1/.test(await p.innerText('.dt-strip')), true); await p.click('.dt-strip'); await W();
T('виден прошлый ответ и следующий вопрос', [/Веду кассу/.test(await p.innerText('.dt-ans')), (await p.inputValue('#dtText')).startsWith('Спасибо!')], [true, true]); T('чужой текст остаётся текстом', await p.locator('#dtBox img').count(), 0);
if (!await p.locator('[data-duty]').count()) await p.click(`[data-u="${K}"]`); await p.screenshot({ path: OUT + '/ответ.png', fullPage: true });
await p.fill('#dtDuty', 'Каждый день: касса'); await p.click('[data-duty]'); await W(); T('обязанности записаны', sql('select duties from public.employee_work_profiles'), 'Каждый день: касса');
await p.click('#dtSkip'); await W(); T('«Не надо» убирает', sql(`select count(*) from app_private.donai_talk where status='draft'`), '0');
T('на телефоне не разъезжается', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); T('ошибок на странице нет', errs, []);
console.log(`${n - bad} из ${n}`); await br.close(); srv.close(); process.exit(bad ? 1 : 0);
