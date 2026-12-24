// Журнал накладных в браузере: настоящие milk.js и receipts.js, запросы идут в копию базы (данные выдуманные).
// Запуск: DB=<база> BR=<модуль запуска браузера: launch, wait> node browser.mjs <корень репозитория> <папка для снимков>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [root, out] = process.argv.slice(2); const { launch, wait } = await import(process.env.BR); const DB = process.env.DB;
const uidOf = (x) => '00000000-0000-0000-0000-0000000000' + x; let fail = 0;
const T = (n, ok, got) => { console.log((ok ? 'PASS' : 'FAIL') + ' | ' + n + (ok ? '' : ': ' + JSON.stringify(got))); if (!ok) fail++; };
const rpc = (fn, p, u) => {
  if (fn === 'milk_register') return { ok: { last: null, names: [], tabs: ['Приёмка', 'Обрат', 'Реализация', 'Производство', 'Жиробаланс', 'Баланс обрата'].map((name, id) => ({ id, name, headers: [[]] })) } }; // архив таблицы на копии пуст
  const q = `set role authenticated; select set_config('request.jwt.claims','{"sub":"${uidOf(u)}","role":"authenticated"}',false), set_config('request.jwt.claim.sub','${uidOf(u)}',false); select public.${fn}($j$${JSON.stringify(p)}$j$::jsonb);`;
  const r = spawnSync('su', ['postgres', '-c', 'psql -X -q -At -v ON_ERROR_STOP=1 -d ' + DB], { input: q, encoding: 'utf8', cwd: '/' });
  return r.status ? { err: r.stderr } : { ok: JSON.parse(r.stdout.trim().split('\n').pop() || 'null') };
};
const html = (u, edit) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/assets/app.css><link rel=stylesheet href=/assets/milk.css><link rel=stylesheet href=/assets/receipts.css>
<body style="overflow:auto"><main id=main style="padding:14px"></main><div id=dw hidden style="position:fixed;inset:0 0 0 auto;width:min(760px,100%);background:#fff;overflow:auto;padding:16px;box-shadow:0 0 40px #0004;z-index:9;box-sizing:border-box"><div id=drawerBody></div></div>
<script src=/assets/milk.js></script><script src=/assets/receipts.js></script><script>
const Api={rpc:async(fn,{p}={})=>{const r=await(await fetch('/rpc/'+fn+'?u=${u}',{method:'POST',body:JSON.stringify(p||{})})).json();if(r.err)throw Error(r.err);return r.ok}};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const openDrawer=h=>{drawerBody.innerHTML=h;dw.hidden=false},closeDrawer=()=>{dw.hidden=true},toast=t=>{window.lastToast=t};const isoToday=()=>'2026-12-24';
const ctx={Api,esc,isoToday,toast,openDrawer,pushDrawer:openDrawer,closeDrawer,cpPeek(){},coPeek(){}};
sessionStorage.setItem('mk-tab','-2');window.milkPage(main,{Api,esc,isoToday,edit:${edit},openDrawer,closeDrawer,toast,openOnec:id=>window.adonaiReceipts.openDoc(ctx,'main',id,{tab:'milk'})});
</script>`;
const srv = http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/rpc/')) { let b = ''; for await (const c of q) b += c; r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify(rpc(u.pathname.slice(5), JSON.parse(b), u.searchParams.get('u')))); }
  if (u.pathname.startsWith('/assets/')) { r.setHeader('content-type', u.pathname.endsWith('.css') ? 'text/css' : 'text/javascript'); return r.end(fs.readFileSync(path.join(root, 'assets', path.basename(u.pathname)))); }
  r.setHeader('content-type', 'text/html'); r.end(html(u.searchParams.get('u') || 'b1', u.searchParams.get('e') !== '0'));
}).listen(8123);
const br = await launch(); const errs = [];
const open = async (u, w, h, e = 1) => {
  const pg = await br.newPage(); pg.on('pageerror', (x) => errs.push(String(x))); await pg.setViewport({ width: w, height: h });
  await pg.goto(`http://localhost:8123/?u=${u}&e=${e}`); await pg.waitForSelector('.mj, #mk-view p', { timeout: 15000 }); await wait(300); return pg;
};
const txt = (pg, s) => pg.$eval(s, (e) => e.innerText);
const rowOf = async (pg, re) => (await pg.evaluateHandle((x) => [...document.querySelectorAll('.mj-r:not(.mj-h)')].find((e) => new RegExp(x).test(e.innerText)), re)).asElement();
const rowsN = async (pg) => (await pg.$$('.mj-r:not(.mj-h)')).length;
const set = (pg, n, v) => pg.$eval(`[name=${n}]`, (e, x) => { e.value = x; }, v);

const pg = await open('b1', 1360, 820); let t = await txt(pg, '#mk-view');
T('накладные один-эс видны в журнале', /Т-1\b/.test(t) && /Ферма Тестова/.test(t), t);
T('у каждой строки есть источник', await pg.$$eval('.mj-r:not(.mj-h)', (L) => L.length > 5 && L.every((x) => x.querySelector('.mj-s'))), 0);
T('пустая сумма подписана «нет», не 0', /нет/.test(await (await rowOf(pg, 'Т-4')).evaluate((e) => e.lastElementChild.innerText)), 0);
T('итоги двух источников отдельно', (await pg.$$('.mj-tot > span')).length === 2 && /Итоги отдельно/.test(t), t);
T('отмеченная на удаление подписана', /на удалении/.test(await (await rowOf(pg, 'Т-6')).evaluate((e) => e.innerText)), 0);
await pg.screenshot({ path: out + '/журнал молока — компьютер.png' });
await (await rowOf(pg, 'Т-1\\b(?!\\d)[\\s\\S]*ТОВ Перша')).click(); await wait(900); t = await txt(pg, '#drawerBody');
T('накладная один-эс открывается своей формой', /Т-1/.test(t) && /Молоко/.test(t) && !/Не получилось|Нет доступа/.test(t), t);
await pg.screenshot({ path: out + '/накладная один-эс.png' }); await pg.evaluate(() => closeDrawer());
await (await rowOf(pg, 'похожа на накладную')).click(); await wait(900); t = await txt(pg, '#drawerBody');
T('в накладной сайта предложена та же поставка', /Это одна поставка/.test(t), t);
await pg.screenshot({ path: out + '/накладная сайта — та же поставка.png' });
await pg.click('[data-link]'); await wait(1200); t = await txt(pg, '#mk-view');
T('после отметки строки связаны', /= Т-1 \(один-эс\)/.test(t) && /Связанных пар: 1/.test(t), t);
await (await rowOf(pg, '= Т-1')).click(); await wait(800); await pg.click('[data-do=unlink]'); await wait(1200);
T('связь снимается', !/Связанных пар/.test(await txt(pg, '#mk-view')), 0);
await pg.select('[name=src]', '1c'); await wait(900);
T('отбор «Из один-эс»', (await pg.$$('.mj-tot > span')).length === 1 && !(await pg.$('.mj-r .mj-site')), 0);
await pg.select('[name=org]', 'ORG2'); await wait(900); T('отбор организации', await rowsN(pg) === 1, await txt(pg, '#mk-view'));
await pg.select('[name=org]', ''); await wait(700); await set(pg, 'q', 'Маршрут'); await pg.click('.mj-f .btn'); await wait(900);
T('поиск поставщика', await rowsN(pg) === 2, await txt(pg, '#mk-view'));
await set(pg, 'q', ''); await set(pg, 'a', '2026-07-01'); await set(pg, 'b', '2026-07-31'); await pg.click('.mj-f .btn'); await wait(1200);
T('старый период и страницы', /1–100 из 230/.test(await txt(pg, '#mk-view')), 0);
await pg.click('[data-do=jmore]'); await wait(1000); await pg.click('[data-do=jmore]'); await wait(1000);
T('последняя страница', /201–230 из 230/.test(await txt(pg, '#mk-view')) && !(await pg.$('[data-do=jmore]')), 0);
await set(pg, 'a', '2024-01-01'); await pg.click('.mj-f .btn'); await wait(800);
T('слишком длинный период объяснён', /не больше года/.test(await txt(pg, '#mk-view')), 0);
const p3 = await open('b3', 1360, 820); t = await txt(p3, '#mk-view');
T('без права на поступления: замок и ни одной суммы один-эс', /Нет доступа/.test(t) && /суммы закрыты/.test(t) && await p3.$$eval('.mj-lock', (L) => L.length === 8 && L.every((x) => !/₴|\d,\d\d|Ферма|Маршрут/.test(x.innerText))), t);
T('без права строки не нажимаются', !(await p3.$('.mj-lock[data-doc]')), 0);
const p5 = await open('b5', 1360, 820, 0); await (await rowOf(p5, 'похожа на накладную')).click(); await wait(800);
T('директор видит подсказку без кнопок', /Та же поставка/.test(await txt(p5, '#drawerBody')) && !(await p5.$('[data-link]')) && !(await p5.$('[data-do=dvoid]')), 0);
const m = await open('b1', 390, 844);
T('телефон: ничего не вылезает вбок', await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), await m.evaluate(() => document.documentElement.scrollWidth));
await m.screenshot({ path: out + '/журнал молока — телефон.png' });
T('ошибок на странице нет', !errs.length, errs);
console.log('ИТОГ:', fail ? 'FAIL ' + fail : 'все проверки прошли'); await br.close(); srv.close(); process.exit(fail ? 1 : 0);
