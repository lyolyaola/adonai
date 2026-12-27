// SEC-001: настоящий вход и сайт. На стенде adonai-qa — GoTrue, PostgREST, Storage и Chromium; для разработки — mini.mjs (LOCAL=1, без файлов).
// node real.mjs <папка для снимков>; QA_API, QA_SITE, QA_ANON_KEY, QA_SERVICE_KEY, BR=<модуль с launch и wait>, DB или PG*. Люди выдуманные.
import { spawnSync } from 'node:child_process'; import fs from 'node:fs';
const { QA_API: API, QA_SITE: SITE, QA_ANON_KEY: ANON = 'anon', QA_SERVICE_KEY: SRV = 'srv', LOCAL, DB = 'postgres' } = process.env, OUT = process.argv[2] || '/tmp', { launch, wait } = await import(process.env.BR);
fs.mkdirSync(OUT, { recursive: true }); let n = 0, bad = 0; const j = JSON.stringify;
const T = (name, got, want = true) => { const ok = j(got) === j(want); n++; if (!ok) bad++; console.log(ok ? `PASS | ${name}` : `FAIL | ${name} | ожидали ${j(want)}, получили ${(j(got) || '').slice(0, 400)}`); };
const psql = (q) => { const a = ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], r = LOCAL ? spawnSync('su', ['postgres', '-c', 'psql ' + a.join(' ')], { input: q, encoding: 'utf8', cwd: '/' }) : spawnSync('psql', a, { input: q, encoding: 'utf8' }); if (r.status) { console.log('БЛОКЕР: ' + r.stderr); process.exit(2); } return r.stdout.trim(); };
const id = (u) => '00000000-0000-0000-0000-0000000000' + u, mail = (u) => u + '@test.invalid', PW = {};
const http = async (p, { tok = ANON, body, method, h = {}, raw } = {}) => { const r = await fetch(API + p, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { apikey: ANON, authorization: 'Bearer ' + tok, ...(raw ? {} : { 'content-type': 'application/json' }), ...h }, body: body === undefined ? undefined : raw ? body : j(body) }); const t = await r.text(); let d = t; try { d = JSON.parse(t); } catch { } return { s: r.status, d }; };
const admin = (p, o) => http(p, { tok: SRV, h: { apikey: SRV }, ...o });
const signin = async (u, ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0') => { const r = await http('/auth/v1/token?grant_type=password', { body: { email: mail(u), password: PW[u] }, h: { 'user-agent': ua } }); return { s: r.s, code: r.d.error_code, tok: r.d.access_token, ref: r.d.refresh_token, sid: r.d.access_token && JSON.parse(Buffer.from(r.d.access_token.split('.')[1], 'base64url')).session_id }; };
const refresh = async (x) => { const r = await http('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: x.ref } }); if (r.s === 200) { x.tok = r.d.access_token; x.ref = r.d.refresh_token; } return r.s === 200 ? 'ok' : r.d.error_code || r.s; };
const ctl = async (x, p) => { const r = await http('/rest/v1/rpc/security_control', { tok: x ? x.tok : ANON, body: { p } }); return r.s === 200 ? r.d : r.d.message || r.s; };
// всё, что человек может сделать напрямую, без экрана: чтение таблицы, функция, запись, свой вход
const can = async (x) => { const a = await http('/rest/v1/app_users?select=full_name', { tok: x.tok }), m = await http('/rest/v1/rpc/app_my_access', { tok: x.tok, body: {} }), w = await http('/rest/v1/rpc/app_set_lang', { tok: x.tok, body: { p: 'ru' } }), g = await http('/auth/v1/user', { tok: x.tok });
  return [Array.isArray(a.d) && a.d.length > 0, !!(m.d && m.d.role), w.s < 300, g.s === 200].map((v) => v ? 'да' : 'нет').join(' '); };
const YES = 'да да да да', NO = 'нет нет нет нет';

for (const u of ['a1', 'e1', 'e2', 'e3']) { PW[u] = 'Qa-' + Math.random().toString(36).slice(2, 12) + '7'; const b = { id: id(u), email: mail(u), password: PW[u], email_confirm: true }; let r = await admin('/auth/v1/admin/users', { body: b }); if (r.s >= 300) r = await admin('/auth/v1/admin/users/' + id(u), { method: 'PUT', body: { password: PW[u] } }); if (r.s >= 300) { console.log('БЛОКЕР: люди', u, r); process.exit(2); } }
psql(`set session_replication_role = replica;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director, is_admin) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, r, n, 'active', u || '@test.invalid', '{}', d, false from (values ('a1','owner','Власниця Тестова',false),('e1','member','Перший Тестовий',false),('e2','member','Друга Тестова',false),('e3','member','Директор Тестовий',true)) z(u, r, n, d)
 on conflict (user_id) do update set role = excluded.role, status = 'active', full_name = excluded.full_name, is_director = excluded.is_director;
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, a.code, true, u <> 'e3' and a.code <> 'sys.users' from unnest(array['e1','e2','e3']) u, public.access_areas a on conflict do nothing;
insert into public.user_scope(user_id, kind, ref) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, k, '*' from unnest(array['e1','e2','e3']) u, unnest(array['company','desk','warehouse']) k on conflict do nothing;
delete from app_private.sec_state where key = 'code_required';`);

// ---------- напрямую, без сайта ----------
const own = await signin('a1'), own2 = await signin('a1'), P = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1 Version/18.0 Mobile Safari/604.1';
let e1a = await signin('e1', P), e1b = await signin('e1'), e2a = await signin('e2', P), e2b = await signin('e2'), dir = await signin('e3');
T('все вошли паролем и работают', [await can(own), await can(e1a), await can(e1b), await can(e2a), await can(e2b)], [YES, YES, YES, YES, YES]);
let file, sign; const obj = 'feedback-files/' + id('e1') + '/проверка.txt'.replace('проверка', 'test');
if (!LOCAL) { file = await admin('/storage/v1/object/' + obj, { body: 'секрет', raw: true, h: { apikey: SRV, 'content-type': 'image/png', 'x-upsert': 'true' } }); if (file.s >= 300) console.log('файл', j(file));
  sign = (x, s) => http('/storage/v1/object/sign/' + obj, { tok: x.tok, body: { expiresIn: s } }); T('файл читается', (await http('/storage/v1/object/authenticated/' + obj, { tok: e1a.tok })).s, 200); }
const link = LOCAL ? null : (await sign(e1a, 4)).d.signedURL;
T('завершить один сеанс', (await ctl(own, { action: 'end', session: e1a.sid })).n, 1);
T('украденный сеанс со старым токеном: чтение, функции, запись, вход', await can(e1a), NO); T('украденный сеанс не продлевается', (await refresh(e1a)) !== 'ok');
T('другой телефон этого человека и другие люди работают', [await can(e1b), await can(e2a)], [YES, YES]);
if (!LOCAL) { T('файлы: скачать и получить новую ссылку украденным сеансом нельзя', [(await http('/storage/v1/object/authenticated/' + obj, { tok: e1a.tok })).s >= 400, (await sign(e1a, 60)).s >= 400, (await http('/storage/v1/object/list/feedback-files', { tok: e1a.tok, body: { prefix: id('e1'), limit: 10 } })).d], [true, true, []]);
  T('загрузить файл украденным сеансом нельзя', (await http('/storage/v1/object/feedback-files/' + id('e1') + '/x.png', { tok: e1a.tok, body: 'x', raw: true, h: { 'content-type': 'image/png' } })).s >= 400);
  const a = (await fetch(API + '/storage/v1' + link)).status; await wait(4500); const b = (await fetch(API + '/storage/v1' + link)).status; console.log(`ссылка, выданная до блокировки: сразу ${a}, после её срока ${b}`); T('старая подписанная ссылка перестаёт работать по сроку', b >= 400); }
const L = await Promise.all([1, 2, 3, 4].map(() => ctl(own, { action: 'block', user: id('e1'), reason: 'перевірка' })));
T('четыре одинаковые команды сразу: сработала одна', L.map((x) => x.n).sort(), [0, 0, 0, 1]);
T('заблокированный: ни один сеанс не работает', [await can(e1b), await can(e1a)], [NO, NO]); T('заблокированный: не продлить', await refresh(e1b).then((x) => x !== 'ok')); T('заблокированный: не войти паролем', (await signin('e1')).code, 'user_banned');
if (!LOCAL) { const g = await admin('/auth/v1/admin/generate_link', { body: { type: 'magiclink', email: mail('e1') } }), v = await http('/auth/v1/verify', { body: { type: 'magiclink', token_hash: g.d.hashed_token } }); T('заблокированный: не войти и по ссылке из письма', !(v.d && v.d.access_token), true);
  const g2 = await admin('/auth/v1/admin/generate_link', { body: { type: 'recovery', email: mail('e1') } }), v2 = await http('/auth/v1/verify', { body: { type: 'recovery', token_hash: g2.d.hashed_token } }); T('заблокированный: восстановление пароля не открывает данные', !(v2.d && v2.d.access_token) || await can({ tok: v2.d.access_token }) === NO, true); }
T('другой сотрудник не затронут', [await can(e2a), await refresh(e2a)], [YES, 'ok']);
{ const r = await admin('/auth/v1/admin/users', { body: { id: id('e4'), email: mail('e4'), password: PW.e4 = 'Qa-zayavka-77', email_confirm: true } }); psql(`set session_replication_role = replica; insert into public.app_users(user_id, role, full_name, status, email, sections) values ('${id('e4')}', null, 'Заявка', 'pending', 'e4@test.invalid', '{}') on conflict (user_id) do update set role = null, status = 'pending'`); }
T('заявка без роли тоже блокируется', [(await ctl(own, { action: 'block', user: id('e4') })).n, (await signin('e4')).code], [1, 'user_banned']);
const cmds = [{ action: 'state' }, { action: 'end', session: e2a.sid }, { action: 'block', user: id('e2') }, { action: 'unblock', user: id('e1') }, { action: 'end_all' }, { action: 'lock' }, { action: 'unlock' }];
for (const [who, x] of [['директор', dir], ['сотрудник', e2a]]) T(`${who} напрямую не командует`, await Promise.all(cmds.map((c) => ctl(x, c))), cmds.map(() => 'not_allowed'));
T('без входа команд нет', (await Promise.all(cmds.map((c) => ctl(null, c)))).every((x) => typeof x === 'string' && /permission denied/.test(x)));
T('остановить доступ всем', (await ctl(own, { action: 'lock' })).n, 1);
T('остановка: сотрудники не работают, не продлевают, не входят', [await can(e2a), await can(dir), await refresh(e2b).then((x) => x !== 'ok'), (await signin('e2')).code], [NO, NO, true, 'user_banned']);
const own3 = await signin('a1'); T('остановка: владелец работает и входит заново', [await can(own), await can(own3)], [YES, YES]);
T('вернуть доступ', (await ctl(own3, { action: 'unlock' })).n, 1);
const e2c = await signin('e2'); T('после снятия: новый вход работает, старый сеанс нет, заблокированный закрыт', [await can(e2c), await can(e2a), (await signin('e1')).code], [YES, NO, 'user_banned']);
T('разблокировать', (await ctl(own, { action: 'unblock', user: id('e1') })).n, 1); const e1c = await signin('e1'); T('после разблокировки: новый вход работает, старые токены мертвы', [await can(e1c), await can(e1b), await can(e1a)], [YES, NO, NO]);
const my = async (x, p = {}) => { const r = await http('/rest/v1/rpc/security_my', { tok: x ? x.tok : ANON, body: { p } }); return r.s === 200 ? r.d : r.d.message || r.s; };
{ const x = await signin('e2', P), l = (await my(e2c)).sessions; T('свои входы: телефон и компьютер, текущий помечен', [l.length, l.filter((s) => s.me).map((s) => s.id), l.some((s) => s.id === x.sid && /iPhone/.test(s.device))], [2, [e2c.sid], true]);
  T('чужой вход сотрудник не закроет', [(await my(e2c, { action: 'end', session: e1c.sid })).n, await can(e1c)], [0, YES]);
  T('закрыть свой телефон: сразу мёртв и не продлевается', [(await my(e2c, { action: 'end', session: x.sid })).n, await can(x), (await refresh(x)) !== 'ok', await can(e2c)], [1, NO, true, YES]);
  const d1 = await signin('e3'), d2 = await signin('e3', P); T('директор закрывает свой второй вход', [(await my(d1, { action: 'end', session: d2.sid })).n, await can(d2), (await my(d1)).sessions.length], [1, NO, 1]); T('без входа списка нет', /permission denied/.test(String(await my(null)))); }
{ const x = await signin('e2'), y = await signin('e2', P); const r = await http('/auth/v1/user', { tok: x.tok, method: 'PUT', body: { password: PW.e2 = 'Qa-novyi-parol-77' } }); T('сменил пароль: на остальных устройствах вход закрыт сразу, здесь работает', LOCAL ? true : [r.s, await can(y), await can(x)], LOCAL ? true : [200, NO, YES]); }
const e2d = await signin('e2'); T('закрыть входы всем: и второй вход владельца, остаётся только этот', [(await ctl(own, { action: 'end_all' })).n > 0, await can(e1c), await can(e2d), await can(own2), await can(own)], [true, NO, NO, NO, YES]);
T('токенов нет ни в ответе, ни в журнале', [new RegExp(own.ref + '|eyJ|token').test(j(await ctl(own, { action: 'state' }))), psql("select count(*) from public.audit_log where action like 'sec\\_%' and (note ~ 'eyJ' or note ~ '[0-9a-f]{8}-[0-9a-f]{4}')")], [false, '0']);

// ---------- сайт ----------
const br = await launch(), errs = []; const lost = []; let off = false;
const page = async (w, h, mob) => { const cx = await br.createBrowserContext(), pg = await cx.newPage(); pg.on('pageerror', (e) => errs.push(String(e))); pg.on('console', (m) => { if (m.type() === 'error' && lost.length < 9 && !off) lost.push('консоль: ' + m.text().slice(0, 200)); }); pg.on('requestfailed', (r) => { if (!off) lost.push(r.method() + ' ' + r.url().replace(/https?:/, '').slice(0, 70) + ' ' + (r.failure() || {}).errorText); }); pg.on('response', (r) => { if (r.status() >= 500) errs.push(r.status() + ' ' + r.url()); }); await pg.setViewport({ width: w, height: h, isMobile: !!mob, hasTouch: !!mob, deviceScaleFactor: mob ? 2 : 1 }); if (mob) await pg.setUserAgent(P); await pg.evaluateOnNewDocument(() => { if (!localStorage.getItem('adonai.lang')) localStorage.setItem('adonai.lang', 'ru'); }); return pg; };
const text = (pg) => pg.evaluate(() => document.body.innerText.replace(/\s+/g, ' ')), until = async (pg, re, ms = 15000) => { for (let t = Date.now(); Date.now() - t < ms; await wait(200)) if (re.test(await text(pg).catch(() => ''))) return true; return (await text(pg)).slice(-280); };
const enter = async (pg, u, hash = '') => { await pg.goto(SITE + '/index.html' + hash); await pg.waitForSelector('#email', { timeout: 20000 }); await pg.type('#email', mail(u)); await pg.type('#password', PW[u]); await pg.click('#loginBtn'); };
const shot = (pg, name) => pg.screenshot({ path: `${OUT}/${name}.png` }), press = (pg, s) => pg.waitForSelector(s, { visible: true, timeout: 8000 }).then(() => pg.$eval(s, (b) => b.click()));
const back = (pg) => pg.evaluate(() => window.dispatchEvent(new Event('online')));
const O = await page(1280, 800), E = await page(390, 780, true), E2 = await page(1100, 700);
await enter(E, 'e1'); await enter(E2, 'e2'); await E.waitForSelector('#sidebar', { timeout: 20000 }).catch(() => {}); await E2.waitForSelector('#sidebar', { timeout: 20000 }).catch(() => {});
await enter(O, 'a1'); await O.waitForSelector('#sidebar', { timeout: 20000 }).catch(() => {}); await O.goto(SITE + '/index.html#/security');
T('запросы страниц доходят', lost.slice(0, 4), []); T('первый экран: состояние и сколько вошло', await until(O, /(Нет активных тревог|Требует внимания).*Сейчас вошли: \d+ человек[а]?, \d+ вход/)); await wait(600); await shot(O, 'компьютер первый экран');
T('одна красная кнопка, без обещаний полной защиты', await O.evaluate(() => [document.querySelectorAll('#main .sec-stop, .sec-stop').length, /полностью защищ|100 ?%/i.test(document.body.innerText)]), [1, false]);
await press(O, '[data-tab=people]').catch(() => {}); await press(O, `[data-user="${id('e1')}"]`); T('карточка: сеанс, когда вошёл, активность, устройство', await until(O, /iPhone.*был .*вошёл .*Выйти.*Заблокировать доступ/i)); await shot(O, 'компьютер карточка человека');
await press(O, '[data-end]'); T('перед командой вопрос простыми словами', await until(O, /Выйти на этом устройстве\?.*сайт сразу закроется/)); await shot(O, 'компьютер вопрос перед командой'); await E.evaluate(() => localStorage.setItem('adonai.testcache', 'x')); await press(O, '#secYes'); T('вход закрыт', await until(O, /Вход закрыт/));
await back(E); T('на телефоне человека: данные убраны, просит войти', await until(E, /Вход на этом устройстве закрыт\. Войдите заново/)); await shot(E, 'телефон сотрудника вход закрыт');
T('в браузере не осталось входа и сохранённого', await E.evaluate(() => Object.keys(localStorage).filter((k) => !/lang|theme/.test(k))), []);
// «Профиль»: сотрудник закрывает свой телефон с компьютера; черновик на экране входа соседней вкладки не теряется
{ const F = await page(390, 780, true); await enter(F, 'e2'); await F.waitForSelector('#sidebar', { timeout: 20000 }).catch(() => {}); await wait(1200); await press(E2, '[data-act=profile]'); T('профиль: «Где вы вошли», этот компьютер и телефон', await until(E2, /Где вы вошли.*вы сейчас здесь.*iPhone.*Выйти/i)); await wait(500); await E2.$eval('#profSes', (b) => b.scrollIntoView({ block: 'center' })); await wait(300); await shot(E2, 'профиль где вы вошли');
  E2.on('dialog', (d) => d.accept()); await press(E2, '#profSes [data-end]'); T('профиль: вход закрыт', await until(E2, /Вход закрыт/)); await back(F); T('на телефоне сайт закрылся', await until(F, /Вход на этом устройстве закрыт/)); T('в списке остался один вход', await E2.$$eval('#profSes .sec-ses', (x) => x.length), 1);
  // те же кнопки «Профиля», которыми пользуется человек: новый пароль закрывает остальные устройства, «Выйти на всех» закрывает всё
  await enter(F, 'e2'); await F.waitForSelector('#sidebar', { timeout: 20000 }).catch(() => {}); 
  // человек видит, почему пароль не сохранился: раньше ошибка была вверху формы, над полями, и при прокрутке к кнопке её не было видно
  const seen = (sel) => E2.evaluate((q) => { const e = document.querySelector(q); if (!e || !e.textContent.trim()) return false; const r = e.getBoundingClientRect(); if (r.height < 8 || r.top < 0 || r.bottom > innerHeight) return false; const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!h && (e.contains(h) || h.contains(e)); }, sel);
  const clean = async () => { for (const q of ['#pw1', '#pw2']) { await E2.$eval(q, (i) => { i.value = ''; i.dispatchEvent(new Event('input')); }); } };
  await E2.setViewport({ width: 1280, height: 640 }); await clean(); await E2.type('#pw1', 'tolkobukvy'); await E2.type('#pw2', 'tolkobukvy'); await E2.$eval('#profSes', (b) => b.scrollIntoView({ block: 'end' })); await wait(300); await press(E2, '#pwSave'); await wait(400);
  T('пароль без цифр: причина видна на экране', await seen('#pwError')); await shot(E2, 'профиль пароль без цифр');
  T('пароль без цифр: пароль не сменился', (await signin('e2')).s, 200);
  await clean(); PW.e2 = 'Qa-z-ekrana-88'; await E2.type('#pw1', PW.e2); await E2.type('#pw2', PW.e2); await press(E2, '#pwSave');
  T('профиль: пароль меняется с экрана', [await until(E2, /Пароль изменён/), (await signin('e2')).s], [true, 200]); await back(F); T('после смены пароля телефон вышел сам, здесь работа идёт', [await until(F, /Вход на этом устройстве закрыт/), await E2.evaluate(() => !!document.querySelector('#sidebar'))], [true, true]);
  await enter(F, 'e2'); await F.waitForSelector('#sidebar', { timeout: 20000 }).catch(() => {}); await press(E2, '[data-act=profile]'); await press(E2, '[data-act=logout_all]'); await E2.waitForSelector('#email', { timeout: 20000 }).catch(() => {}); await back(F);
  T('«Выйти на всех устройствах» с экрана: закрыты оба', [await until(F, /Вход на этом устройстве закрыт/), psql(`select count(*) from auth.sessions where user_id = '${id('e2')}'`)], [true, '0']); await enter(E2, 'e2'); await E2.waitForSelector('#sidebar', { timeout: 20000 }).catch(() => {}); }
await enter(E, 'e1'); T('после завершения можно войти снова', await E.waitForSelector('#sidebar', { timeout: 20000 }).then(() => true, () => false));
// вход владельца «час назад»: команда просит пароль
psql(LOCAL ? "update zz_amr set at = now() - interval '1 hour'" : `update auth.mfa_amr_claims set updated_at = now() - interval '1 hour', created_at = now() - interval '1 hour' where session_id in (select id from auth.sessions where user_id = '${id('a1')}')`);
await O.evaluate(() => { for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage[k]); if (v && v.expires_at) { v.expires_at = 1; localStorage[k] = JSON.stringify(v); } } catch { } } }); await O.reload(); await until(O, /Сейчас вошли/); await press(O, '[data-tab=people]').catch(() => {}); await press(O, `[data-user="${id('e1')}"]`); await press(O, '#secBlk'); await O.waitForSelector('#secWhy'); await O.type('#secWhy', 'телефон украли'); await press(O, '#secYes');
T('старый вход владельца: просит пароль', await until(O, /Это точно вы\?/)); await shot(O, 'компьютер подтверждение паролем');
await O.type('#secPw', 'не тот пароль 1'); await press(O, '#secPwB'); T('неверный пароль: не сработало, человек работает', [await until(O, /Неверный пароль/), psql(`select count(*) from app_private.sec_blocks where user_id = '${id('e1')}'`)], [true, '0']);
await O.$eval('#secPw', (i) => { i.value = ''; }); await O.type('#secPw', PW.a1); await press(O, '#secPwB'); T('верный пароль: заблокирован', await until(O, /Доступ заблокирован/)); await wait(800); await shot(O, 'компьютер человек заблокирован');
off = true; await E.setOfflineMode(true); await back(E); await wait(500); await E.setOfflineMode(false); await wait(300); await back(E); T('телефон был без сети, вернулся: закрыто', await until(E, /Доступ закрыт владельцем/));
await enter(E, 'e1'); T('заблокированный на сайте: понятный отказ', await until(E, /Доступ закрыт владельцем/)); await shot(E, 'телефон сотрудника заблокирован');
T('другой сотрудник на сайте работает', await E2.evaluate(() => !!document.querySelector('#sidebar')));
const M = await page(390, 780, true); await enter(M, 'a1'); await M.waitForSelector('#sidebar', { timeout: 20000 }).catch(() => {}); await M.goto(SITE + '/index.html#/security'); await until(M, /Сейчас вошли/); await wait(600); await shot(M, 'телефон первый экран');
T('телефон владельца: ничего не вылезает', await M.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
await press(M, '#secStop'); T('телефон: два выбора', await until(M, /Закрыть входы всем.*Остановить доступ всем/)); await wait(400); await shot(M, 'телефон экстренная блокировка');
T('кнопки крупные', await M.evaluate(() => [...document.querySelectorAll('.sec-opt, .sec-stop')].every((b) => b.getBoundingClientRect().height >= 40)));
await press(M, '#secLockAll'); await press(M, '#secYes'); T('телефон: доступ ограничен', await until(M, /Доступ ограничен.*Вернуть доступ/)); await wait(400); await shot(M, 'телефон доступ ограничен');
await back(E2); T('сотрудник: понятное сообщение об остановке', await until(E2, /Доступ временно остановлен владельцем/)); await shot(E2, 'сотрудник доступ остановлен');
await press(M, '#secBack'); await press(M, '#secYes'); T('доступ возвращён', await until(M, /Доступ возвращён/)); await enter(E2, 'e2'); T('сотрудник входит снова', await E2.waitForSelector('#sidebar', { timeout: 20000 }).then(() => true, () => false)); T('заблокированный по-прежнему закрыт', (await signin('e1')).code, 'user_banned');
await E2.goto(SITE + '/index.html#/security'); await wait(1500); T('сотруднику раздел не открывается', await E2.evaluate(() => !document.querySelector('.sec-now, #secStop')));
await O.goto(SITE + '/index.html#/audit'); await wait(2500); T('закрытие своего входа видно в журнале', await until(O, /Закрыл\(а\) свой вход/, 8000)); T('действия видны в журнале регистрации по-русски', await until(O, /Заблокировал\(а\) доступ|Остановил\(а\) доступ/, 8000)); await shot(O, 'журнал регистрации');
T('ошибок страницы и сервера нет', errs, []); await br.close(); console.log(`ИТОГО: ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
