// Сверка молока, когда ответа о ней нет: сайт говорит об этом, а не молчит и не пишет «расхождений нет».
// BR=<модуль launch, wait> node supabase/tests/milk_unknown/ui_unknown.mjs [корень сайта]. Настоящий браузер, сервер подменён, данные выдуманы.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = process.argv[2] || '.', { launch } = await import(process.env.BR);
const srv = http.createServer((q, s) => {
  const js = q.url === '/milk.js';
  s.setHeader('content-type', js ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
  s.end(js ? fs.readFileSync(path.join(root, 'assets/milk.js')) : '<!doctype html><main></main><script src="/milk.js"></script>');
}).listen(0);
await new Promise((r) => srv.on('listening', r));
const br = await launch(), pg = await br.newPage(), url = `http://localhost:${srv.address().port}/`;
const ok = { state: 'ok', reasons: [] }, stale = { state: 'stale', reasons: ['таблица отстала'] }, FAIL = { err: 'Failed to fetch' }, NO = { err: 'forbidden' };
// list и count — что ответил сервер на список и на счётчик; {err} — запрос не прошёл
async function show(where, list, count) {
  await pg.goto(url);
  return pg.evaluate(async (where, list, count) => {
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const Api = { rpc: async (name, { p }) => {
      if (name === 'milk_register') return { last: '2026-12-01', tabs: [] };
      if (name === 'milk_report') return { months: [{ m: '2026-11-01', in_kg: 10, in_sum: 5 }], products: [], archive_to: '2026-12-01' };
      if (name !== 'milk_check') return {};
      const a = p.action === 'count' ? count : list; if (a && a.err) throw new Error(a.err); return a;
    } };
    const main = document.querySelector('main'); sessionStorage.setItem('mk-tab', '-4');
    if (where === 'home') { main.innerHTML = '<div></div>'; await window.milkHome(main.firstChild, { Api, esc }); }
    else await window.milkPage(main, { Api, esc, isoToday: () => '2026-12-01', edit: false, openDrawer() {}, closeDrawer() {}, toast() {} });
    await new Promise((r) => setTimeout(r, 60));
    const t = (s) => (main.querySelector(s)?.innerText || '').replace(/\s+/g, ' ').trim();
    return where === 'home' ? { bar: [...main.querySelectorAll('[data-mkchk]')].map((e) => e.innerText.replace(/\s+/g, ' ')).join(' | '), all: main.innerText } : { bar: t('#mk-alarm'), list: t('#mk-view') };
  }, where, list, count);
}
let n = 0, bad = 0;
const T = (name, good, got) => { n++; if (!good) bad++; console.log((good ? 'PASS' : 'FAIL') + ' | ' + name + (good ? '' : ' | ' + JSON.stringify(got).slice(0, 300))); };
const L = (health) => ({ rows: [], checked_at: '2026-12-01T06:00:00Z', ...(health ? { health } : {}) }), C = (health) => ({ open: 0, mine: 0, ...(health ? { health } : {}) });
const none = /Расхождений с один-эс нет/, warn = /нельзя считать пройденной|ответа нет|не выполнена|не запускалась|Не удалось|Не получилось/i;
let r = await show('page', L(ok), C(ok)); T('раздел: всё сошлось — «расхождений нет», полоски нет', none.test(r.list) && !r.bar, r);
r = await show('page', L(stale), C(stale)); T('раздел: устарела — предупреждение в списке и полоске', !none.test(r.list) && /нельзя считать/.test(r.list) && /устарела/.test(r.bar), r);
r = await show('page', L(), C()); T('список: состояния нет — не «сошлось»', !none.test(r.list) && warn.test(r.list), r); T('полоска: состояния нет — «ответа нет»', /ответа нет/.test(r.bar), r);
r = await show('page', L({ state: 'новое', reasons: [] }), C({ state: 'новое', reasons: [] })); T('незнакомое состояние — не «сошлось»', !none.test(r.list) && warn.test(r.list) && !!r.bar, r);
r = await show('page', { health: ok, checked_at: null }, C(ok)); T('ответ без списка строк — не «сошлось»', !none.test(r.list) && warn.test(r.list), r);
r = await show('page', null, null); T('список: пустой ответ — предупреждение', !none.test(r.list) && warn.test(r.list), r); T('полоска: пустой ответ — «ответа нет»', /ответа нет/.test(r.bar), r);
r = await show('page', FAIL, FAIL); T('список: сбой связи — не «сошлось» и не пусто', !none.test(r.list) && !!r.list && !/Загрузка…/.test(r.list), r); T('полоска: сбой связи — «ответа нет»', /ответа нет/.test(r.bar), r);
r = await show('page', NO, NO); T('нет права на сверку — полоска молчит', !r.bar, r);
r = await show('home', L(ok), C(ok)); T('Главная: сошлось — тихо', !r.bar && /анализ по годам/.test(r.all), r);
r = await show('home', L(stale), C(stale)); T('Главная: устарела — предупреждение', /устарела/.test(r.bar), r);
r = await show('home', L(), C()); T('Главная: состояния нет — «ответа нет»', /ответа нет/.test(r.bar), r);
r = await show('home', FAIL, FAIL); T('Главная: сбой связи — «ответа нет», анализ на месте', /ответа нет/.test(r.bar) && /анализ по годам/.test(r.all), r);
r = await show('home', NO, NO); T('Главная: нет права — тихо', !r.bar, r);
console.log(`${n - bad}/${n}`); await br.close(); srv.close(); process.exit(bad ? 1 : 0);
