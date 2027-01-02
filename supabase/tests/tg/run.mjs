// Telegram: настоящие миграция и handler.js, поддельный сервер Telegram на этом компьютере, выдуманные люди. Ничего наружу не уходит.
// PG="psql -h … -U postgres" DB=<база из donai_team/base.sql + 20261231_donai_team.sql> node run.mjs
import http from 'node:http'; import path from 'node:path'; import fs from 'node:fs'; import { spawnSync } from 'node:child_process';
import { bot, handle } from '../../functions/tg/handler.js';
const H = import.meta.dirname, R = path.resolve(H, '../..');
let bad = 0, n = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${JSON.stringify(got)}`)); };
const raw = (q) => { const [c, ...a] = process.env.PG.split(' '); return spawnSync(c, [...a, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', process.env.DB], { input: q, encoding: 'utf8' }); };
const sql = (q) => { const r = raw(q); if (r.status) throw new Error((/ERROR:\s*(.*)/.exec(r.stderr) || [0, r.stderr])[1]); return r.stdout.trim(); };
const J = (o) => `$j$${JSON.stringify(o)}$j$::jsonb`, err = (f) => { try { f(); return 'прошло'; } catch (e) { return e.message; } };
const fp = () => sql(`select string_agg(p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, ''), ',' order by p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private')`);
sql(fs.readFileSync(H + '/base.sql', 'utf8')); const before = fp(), load = (f) => sql(fs.readFileSync(R + f, 'utf8'));
load('/migrations/20270102090000_tg.sql'); load('/migrations/20270102090000_tg.sql'); const mid = fp(); load('/migrations/20270102120000_tg_chat.sql'); load('/migrations/20270102120000_tg_chat.sql');
const U = (x) => '00000000-0000-0000-0000-0000000000' + x, OWN = U('a1'), K = U('b1'), O = U('b2'), X = U('b3'), Z = U('b4');
const my = (u, p = {}) => JSON.parse(sql(`set t.uid = '${u || ''}'; set role authenticated; select public.tg_my(${J(p)})`));
const team = (p) => JSON.parse(sql(`set t.uid = '${OWN}'; set role authenticated; select public.donai_team(${J(p)})`));
const srv = async (d, p) => { const r = sql(`set role service_role; select public.tg_srv('${d}', ${J(p)})`); return r ? JSON.parse(r) : null; };
const asUser = async (jwt, fn, a) => { try { return my(jwt, a.p); } catch (_) { return null; } };
// поддельный Telegram
const TOKEN = '1:TEST'; let box = [], next = [], hook = null;
const tgs = http.createServer((q, s) => { let b = ''; q.on('data', (d) => b += d); q.on('end', () => { const m = q.url.split('/').pop(), a = JSON.parse(b || '{}'), say = (c, o) => s.writeHead(c, { 'content-type': 'application/json' }).end(JSON.stringify(o));
  if (!q.url.startsWith(`/bot${TOKEN}/`)) return say(401, { ok: false, error_code: 401, description: 'Unauthorized' });
  if (m === 'getMe') return say(200, { ok: true, result: { id: 1, username: 'firma_test_bot' } }); if (m === 'setWebhook') { hook = a; return say(200, { ok: true, result: true }); }
  const e = next.shift(); if (e === 'drop') return s.destroy(); if (e === 'hang') return; if (e) return say(e.error_code, { ok: false, ...e }); box.push(a); say(200, { ok: true, result: { message_id: box.length } }); }); });
await new Promise((r) => tgs.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + tgs.address().port, tg = bot(TOKEN, base, 700);
const go = (q, t = tg) => handle({ method: 'POST', hook: null, key: null, jwt: '', body: null, ...q }, { srv, asUser, tg: t, self: 'https://self.invalid/functions/v1/tg' });
let MID = 1000; const CRON = 'a'.repeat(64), send = (t) => go({ key: CRON }, t), press = (code, id, x = {}) => go({ hook: hook.secret_token, body: { message: { message_id: ++MID, chat: { id, type: 'private' }, from: { id, first_name: 'Ім’я', username: 'nick' }, text: '/start ' + code, ...x } } });
const code = (u) => my(u, { action: 'link' }).url.split('start=')[1], day = (d = '12:00') => `2030-01-02 ${d}+02`;
const row = (u) => sql(`select topic || ':' || coalesce(tg_status, '-') || ':' || coalesce(mail_status, '-') from app_private.donai_talk where user_id = '${u}' and dir = 'out' order by id desc limit 1`);

// 1. До подключения бота
T('сотрудник ничего не видит', my(K), { show: false }); T('сотрудник код не получит', my(K, { action: 'link' }), { show: false }); T('владелец видит: бота нет', [my(OWN).show, my(OWN).bot, my(OWN).link], [true, null, null]);
T('без бота кода нет', err(() => my(OWN, { action: 'link' })), 'no_bot'); T('без входа и закрытому нельзя', [err(() => my('')), err(() => my(Z))], ['no_access', 'no_access']);
T('служебные функции и таблицы человеку закрыты', sql(`select has_function_privilege('authenticated','public.tg_srv(text,jsonb)','execute') or has_function_privilege('anon','public.tg_my(jsonb)','execute') or has_function_privilege('authenticated','app_private.tg_next(timestamptz)','execute') or has_table_privilege('authenticated','app_private.tg_links','select') or has_table_privilege('service_role','app_private.tg_codes','select')`), 'f');
T('подключить бота: сотрудник', await go({ jwt: K, body: { action: 'setup' } }), [403, { error: 'owner_only' }]); T('подключить бота: чужой', await go({ jwt: 'zz', body: { action: 'setup' } }), [403, { error: 'owner_only' }]);
T('ключа ещё нет', await go({ jwt: OWN, body: { action: 'setup' } }, null), [200, { error: 'no_token' }]); T('ключ неверный, сам ключ не показан', await go({ jwt: OWN, body: { action: 'setup' } }, bot('bad', base)), [200, { error: 'bad_token' }]); T('бот не включён', sql('select enabled from app_private.tg_cfg'), 'f');
T('бот подключён', await go({ jwt: OWN, body: { action: 'setup' } }), [200, { bot: 'firma_test_bot' }]); T('Telegram знает адрес и пропуск, берём сообщения и нажатия', [hook.url, /^[a-f0-9]{64}$/.test(hook.secret_token), hook.allowed_updates, hook.drop_pending_updates], ['https://self.invalid/functions/v1/tg', true, ['message', 'callback_query'], true]);

// 2. Привязка
T('чужой без пропуска', [(await go({ hook: 'x', body: {} }))[0], (await go({ hook: '', body: {} }))[0], (await go({ key: 'b'.repeat(64) }))[0], (await go({}))[0], (await handle({ method: 'GET' }, {}))[0]], [401, 401, 401, 401, 405]);
let c = code(OWN); T('код: только отпечаток в базе', [c.length, sql(`select count(*) from app_private.tg_codes where hash = '${c}'`)], [48, '0']);
await press('0'.repeat(48), 501); T('придуманный код', [/уже не действует/.test(box.pop().text), sql('select count(*) from app_private.tg_links')], [true, '0']);
box = []; await press(c, -77, { chat: { id: -77, type: 'group' } }); await press(c, 502, { from: { id: 9 } }); T('группа и чужой отправитель: молчим', [box.length, sql('select count(*) from app_private.tg_links')], [0, '0']);
const c0 = c; c = code(OWN); await press(c0, 501); T('новый код отменяет прежний', /уже не действует/.test(box.pop().text), true);
sql(`update app_private.tg_codes set expires_at = now() - interval '1 second'`); await press(c, 501); T('через 10 минут код не действует', /уже не действует/.test(box.pop().text), true);
c = code(OWN); await press(c, 501); T('подключён', [/^Готово/.test(box[0].text), box[0].chat_id, my(OWN).link.name], [true, 501, 'Ім’я (@nick)']); await press(c, 501); T('повтор того же нажатия не ошибка', /^Готово/.test(box.at(-1).text), true);
await press(c, 666); T('чужой с тем же кодом не подключится', [/уже не действует/.test(box.at(-1).text), sql('select string_agg(chat_id::text, \',\') from app_private.tg_links')], [true, '501']);
box = []; await go({ hook: hook.secret_token, body: { message: { message_id: ++MID, chat: { id: 501, type: 'private' }, from: { id: 501 }, text: 'личный текст' } } }); await press('', 501, { text: '/start' }); await go({ hook: hook.secret_token, body: { edited_message: {} } }); await go({ hook: hook.secret_token, body: null });
T('переписок нет: сказано прямо, на «/start» подсказка, текст нигде не записан', [box.map((x) => /^Не передано: у вас ещё нет/.test(x.text)).join(),  sql(`select count(*) from public.chat_msgs where text ~ 'личный'`), sql(`select count(*) from app_private.donai_talk where body ~ 'личный'`)], ['true,false', '0', '0']);

// 3. Пробное владельцу
box = []; T('пробное сотруднику не даётся', my(K, { action: 'test' }), { show: false }); T('пробное в очереди', my(OWN, { action: 'test' }).test, 'queued'); T('второе сразу нельзя', err(() => my(OWN, { action: 'test' })), 'too_often');
T('задание будит отправителя', [sql('select app_private.tg_tick()'), sql('select url from net.calls order by ctid desc limit 1')], ['sent', 'http://127.0.0.1:1/tg']); T('ушло одно', await send(), [200, { sent: 1, failed: 0, later: 0, stop: null }]);
T('текст пробного, только владельцу', [/^Пробное/.test(box[0].text), box[0].chat_id, box.length, my(OWN).test], [true, 501, 1, 'sent']); T('очередь пуста', [await send(), sql('select app_private.tg_tick()')], [[200, { sent: 0, failed: 0, later: 0, stop: null }], 'empty']);

// 4. Сотрудники, пока закрыто: всё как раньше
sql(`insert into app_private.tg_codes values ('${K}', encode(extensions.digest('${'k'.repeat(48)}', 'sha256'), 'hex'), now() + interval '5 minutes')`); await press('k'.repeat(48), 601); T('пока закрыто, сотрудник не подключится и с кодом', sql('select count(*) from app_private.tg_links'), '1');
team({ action: 'ask', user: K, text: 'Вопрос 1', channel: 'mail' }); T('без Telegram уходит письмо', row(K), 'free:-:queued'); T('и копии в чат нет, как раньше', sql(`select count(*) from public.chat_msgs`), '0');
sql(`update app_private.tg_cfg set everyone = true`); await press(code(K), 601); await press(code(O), 601); T('один Telegram на двоих нельзя', [/другому человеку|іншої людини/.test(box.at(-1).text), sql(`select count(*) from app_private.tg_links`)], [true, '2']);
T('окно владельца знает, у кого Telegram', team({}).people.map((p) => p.tg).sort(), [false, false, true]);

// 5. Доставка сотруднику
const ask = (u, text, channel = 'mail') => team({ action: 'ask', user: u, text, channel }), at = (u, d) => sql(`update app_private.donai_talk set tg_next = '${day('00:00')}', sent_at = '${d}' where user_id = '${u}' and tg_status = 'queued'`);
const sendAt = (d) => handle({ method: 'POST', key: CRON }, { tg, asUser, srv: async (a, p) => a === 'next' ? JSON.parse(sql(`select coalesce(app_private.tg_next('${d}'), 'null')`)) : a === 'result' ? sql(`select app_private.tg_result(${+p.id}, '${p.result}', ${p.wait === null ? 'null' : +p.wait}, '${d}')`) : srv(a, p) });
ask(K, 'Вопрос 2'); T('Telegram вместо письма, копия в чате сайта', [row(K), sql('select text from public.chat_msgs')], ['free:queued:-', 'Вопрос 2']); at(K, day('11:59')); box = [];
T('ночью ждёт', [(await sendAt(day('23:00')))[1].sent, (await sendAt(day('07:59')))[1].sent], [0, 0]); await sendAt(day()); T('днём ушло: текст, подпись программы, ссылка в его чат', [box.length, box[0].chat_id, /^Вопрос 2\n\nDonai.*программа, не человек.*https:\/\/site\.invalid\/adonai\/#\/chat\/\d+$/s.test(box[0].text), row(K)], [1, 601, true, 'free:sent:-']);
ask(K, 'Вопрос 3', 'chat'); T('выбран только чат: Telegram молчит', row(K), 'free:-:-');
const one = async (e, d = day()) => { next = [e]; ask(K, 'Проверка'); at(K, day('11:59')); const r = (await sendAt(d))[1]; return [row(K), r.stop]; };
T('Telegram не принял: письмо', await one({ error_code: 400, description: 'Bad Request: message text is empty' }), ['free:failed:queued', null]); T('соединение порвалось: повтор', await one('drop'), ['free:queued:-', null]); await sendAt('2030-01-02 12:05+02'); T('повтор ушёл', row(K), 'free:sent:-');
T('ответа нет: второй раз не слать', await one('hang'), ['free:unknown:-', null]); T('лимит Telegram: подождать', await one({ error_code: 429, description: 'Too Many', parameters: { retry_after: 30 } }), ['free:queued:-', '429']);
T('раньше срока не повторяет', (await sendAt('2030-01-02 12:00:20+02'))[1].sent, 0); next = [{ error_code: 401, description: 'Unauthorized' }]; T('ключ отозван: остановка', (await sendAt('2030-01-02 12:01+02'))[1].stop, '401'); await sendAt('2030-01-02 14:30+02'); T('бот не работает больше двух часов: письмом', row(K), 'free:failed:queued');
next = [{ error_code: 500 }, { error_code: 500 }, { error_code: 500 }]; ask(K, 'Сбой'); at(K, day('11:59')); for (const d of ['12:00', '12:10', '12:20']) await sendAt(day(d)); T('три сбоя: письмом', row(K), 'free:failed:queued');
ask(K, 'Пропал сервер'); at(K, day('11:59')); sql(`select app_private.tg_next('${day()}')`); sql(`select app_private.tg_next('${day('12:11')}')`); T('сервер пропал посреди отправки: «неизвестно»', row(K), 'free:unknown:-');
T('человек заблокировал бота: письмо, и следующее сразу письмом', [(await one({ error_code: 403, description: 'Forbidden: bot was blocked by the user' }))[0], my(K).link.broken, (ask(K, 'Ещё'), row(K))], ['free:failed:queued', true, 'free:-:queued']);
await press(code(K), 601); T('подключил снова', my(K).link.broken, false); ask(K, 'Отключил в пути'); my(K, { action: 'unlink' }); at(K, day('11:59')); box = []; await sendAt(day()); T('отключил до отправки: письмом', [box.length, row(K), my(K).link], [0, 'free:failed:queued', null]);
await press(code(K), 601); ask(K, 'Бот выключен'); sql('update app_private.tg_cfg set enabled = false'); sql('select app_private.tg_tick()'); T('бота выключили: ничего не застряло', row(K), 'free:failed:queued'); T('и письмо действительно выйдет', JSON.parse(sql(`select app_private.donai_team_mail_next('${day()}') `)).to, 'kasa@test.invalid'); sql('update app_private.tg_cfg set enabled = true');
sql(`update public.app_users set status = 'blocked' where user_id = '${K}'`); T('уволенному не пишем', sql(`select app_private.tg_chat('${K}') is null`), 't'); sql(`update public.app_users set status = 'active' where user_id = '${K}'`);
T('журнал: кто подключил и отключил, без имени Telegram', sql(`select bool_and(note not like '%nick%') and count(*) filter (where action = 'tg_link') >= 3 and count(*) filter (where action = 'tg_unlink') = 1 from public.audit_log where tbl = 'tg_links'`), 't');
// 6. Откат
load('/ops/tg_chat/rollback.sql'); load('/migrations/20270102090000_tg.sql'); T('откат связи с чатом: функции как в v324', fp() === mid, true); load('/ops/tg/rollback.sql'); T('откат: функции как были', fp() === before, true); T('таблиц нет', sql(`select to_regclass('app_private.tg_links') is null`), 't');
console.log(`${n - bad} из ${n}`); tgs.close(); tgs.closeAllConnections(); process.exit(bad ? 1 : 0);
