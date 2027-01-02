// Сотрудникам по-украински и напоминание про Telegram в письмах. Настоящие миграции, настоящий сборщик писем, выдуманные люди, наружу ничего не уходит.
// PG="psql …" DB=<база: donai_team/base.sql, 20261231_donai_team.sql, tg/base.sql, 20270102090000_tg.sql, 20270102120000_tg_chat.sql> node run.mjs [папка для писем]
import { spawnSync } from 'node:child_process'; import { readFileSync, writeFileSync } from 'node:fs'; import { run, stub } from '../../functions/digest/run.js';
let bad = 0, n = 0; const T = (name, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${JSON.stringify(got)}`)); };
const sql = (q) => { const [c, ...a] = process.env.PG.split(' '); const r = spawnSync(c, [...a, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', process.env.DB], { input: q, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); };
const R = new URL('../../', import.meta.url), file = (f) => readFileSync(new URL(f, R), 'utf8'), U = (x) => '00000000-0000-0000-0000-0000000000' + x, OWN = U('a1'), K = U('b1'), O = U('b2'), X = U('b3');
const defs = () => sql(`select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and p.prokind = 'f'`);
sql(file('tests/staff_uk/base.sql')); sql(file('migrations/20261227190000_digest_three_kinds.sql').match(/CREATE OR REPLACE FUNCTION app_private\.digest_next[\s\S]*?\n(?:end )?\$function\$;/i)[0]);
sql(`update app_private.tg_cfg set bot = 'firma_test_bot', enabled = true, everyone = true; update app_private.donai_team_cfg set mail_from = '00:00', mail_to = '24:00';
  select app_private.donai_team_draft('${K}', 'intro'); update app_private.donai_team_people set hello = 'Надежда' where user_id = '${K}';
  insert into public.chat_rooms(kind, title) values ('group', 'Донай: мои дела'); insert into app_private.donai_note_rooms select '${K}', max(id) from public.chat_rooms; insert into public.chat_members select max(id), '${K}' from public.chat_rooms`);
T('до правки черновик русский', sql(`select lang || left(body, 11) from app_private.donai_talk`), 'ruДобрый день');
const before = defs(), M = file('migrations/20270102130000_staff_uk.sql'); sql(M); const after = defs();

// 1. Язык
T('язык: владелец на своём, сотрудник с русским сайтом — украинский, чужой — украинский', sql(`select concat_ws(',', app_private.staff_lang('${OWN}'), app_private.staff_lang('${K}'), app_private.staff_lang('${O}'), app_private.staff_lang(null))`), 'ru,uk,uk,uk');
T('язык сайта у людей не тронут', sql(`select string_agg(lang, ',' order by user_id) from public.app_users`), 'ru,ru,uk,ru,ru');
const d = JSON.parse(sql(`select row_to_json(t) from app_private.donai_talk t`));
T('знакомство переведено, осталось черновиком, с тем же именем', [d.status, d.lang, d.subject, d.body.startsWith('Добрий день, Надежда!'), /[ыэъё]/i.test(d.body.replace('Надежда', '')), d.mail_status, d.sent_at], ['draft', 'uk', 'Donai: познайомимося', true, false, null, null]);
T('комнаты: у сотрудника по-украински, у владельца прежняя', sql(`select string_agg(r.title, ',' order by r.id) from public.chat_rooms r join app_private.donai_note_rooms g on g.room_id = r.id`), 'Донай: мои дела,Донай: мої справи');
T('напоминание: сотрудникам без Telegram; владельцу и закрытому нет', sql(`select string_agg(user_id::text, ',' order by user_id) from public.app_users where app_private.staff_tip(user_id)`), [K, O, X].join());
sql(`insert into app_private.tg_links(user_id, chat_id) values ('${O}', 701), ('${OWN}', 501)`); T('подключил Telegram: напоминания нет', sql(`select app_private.staff_tip('${O}')`), 'f');
sql(`update app_private.tg_cfg set everyone = false`); T('кнопка закрыта сотрудникам: напоминания нет', sql(`select app_private.staff_tip('${K}')`), 'f'); sql(`update app_private.tg_cfg set everyone = true`);

// 2. Письма: настоящая очередь, настоящий сборщик
const box = stub(), S = 'https://site.invalid/adonai/', next = async () => JSON.parse(sql('select public.digest_send_next()') || 'null'), result = async (id, how) => id < 0 ? sql(`select public.digest_send_result(${id}, '${how}')`) : (sql(`update app_private.digest_outbox set status = '${how}' where id = ${id}`), how);
sql(`insert into app_private.digest_outbox(user_id, day) select user_id, (now() at time zone 'Europe/Kyiv')::date - 1 from public.app_users where status = 'active' order by user_id;
  select app_private.donai_team_post(id) from app_private.donai_talk; select app_private.donai_team_post(app_private.donai_team_draft('${X}', 'free', 'Запитання?'))`);
T('отправлено всё: 2 письма Donai и 4 сводки', (await run({ next, result, send: box.send, site: S })).sent, 6);
const by = (to, s) => box.box.find((m) => m.to === to && m.subject.includes(s)), TIP = 'Фото службових і чеків прикріплюйте на сайті, у Telegram поки лише текстові повідомлення. Підключити Telegram: «Профіль»';
const dk = by('kasa@test.invalid', 'Donai'), sk = by('kasa@test.invalid', 'Адонай'), so = by('oper@test.invalid', 'Адонай'), sw = by('own@test.invalid', 'Адонай'), dx = by('nocard@test.invalid', 'Donai');
T('письмо Donai: справа внизу мелко сайт и Telegram, один раз', [dk.html.split(TIP).length, /text-align:right;font-size:11px[^]*Сайт Адонай[^]*Telegram/.test(dk.html), dk.text.endsWith(`Сайт Адонай: ${S}\n${TIP}: ${S}#/profile`), dk.text.split('Сайт Адонай').length], [2, true, true, 2]);
T('письмо Donai подписано как программа, по-украински', [dk.text.includes('Donai, ШІ-помічник фірми «Адонай»\nЛист підготувала програма, не людина.'), /[ыэъё]/i.test(dk.text.replace('Надежда', '')), dx.subject], [true, false, 'Donai: запитання про роботу']);
T('сводка сотруднику по-украински, с напоминанием', [/^Адонай: зведення за /.test(sk.subject), sk.html.includes(TIP), sk.text.includes(TIP), sk.html.includes('Новина'), /[ыэъё]/i.test(sk.text)], [true, true, true, true, false]);
T('у кого Telegram подключён: сводка без напоминания', [so.subject.includes('зведення'), (so.html + so.text).includes('Telegram')], [true, false]); T('владельцу по-русски и без напоминания', [sw.subject.includes('сводка за'), (sw.html + sw.text).includes('Telegram')], [true, false]);
const milk = stub(); let once = [{ id: 1, to: 'zavod@test.invalid', key: 'm', lang: 'uk', mail: { subject: 'Молоко', text: 'Лист' } }]; await run({ next: async () => once.pop() || null, result: async () => 'sent', send: milk.send, site: S });
T('чужим людям (завод) ни сайта, ни Telegram', [milk.box[0].text, /Telegram|site\.invalid/.test(milk.box[0].html)], ['Лист', false]);
if (process.argv[2]) { writeFileSync(process.argv[2] + '/donai.html', dk.html); writeFileSync(process.argv[2] + '/digest.html', sk.html); }

// 3. Чат и бот
sql(`delete from app_private.donai_note_rooms where user_id = '${X}'; select app_private.donai_note_send()`);
T('утреннее сообщение: сотрудникам по-украински, владельцу по-русски', sql(`select string_agg(left(m.text, 11), ',' order by g.user_id) from app_private.donai_note_rooms g join lateral (select text from public.chat_msgs where room_id = g.room_id order by id desc limit 1) m on true`), 'Доброе утро,Доброго ран,Доброго ран,Доброго ран');
T('новая комната сотрудника с русским сайтом — по-украински', sql(`select r.title from app_private.donai_note_rooms g join public.chat_rooms r on r.id = g.room_id where g.user_id = '${X}'`), 'Донай: мої справи');
sql(`update app_private.tg_chat_out set status = 'sent'; insert into app_private.tg_links(user_id, chat_id) values ('${K}', 601); select app_private.donai_team_post(app_private.donai_team_draft('${K}', 'hours'))`);
T('Telegram: подпись Donai по-украински сотруднику с русским сайтом', /ШІ-помічник фірми «Адонай» \(програма, не людина\)/.test(JSON.parse(sql('select app_private.tg_next()')).text));
const srv = (x, o) => JSON.parse(sql(`select public.tg_srv('${x}', '${JSON.stringify(o)}')`)); T('бот отвечает: сотруднику и чужому по-украински, владельцу по-русски', [srv('take', { chat: 601, mid: 1, media: true }).lang, srv('take', { chat: 999, mid: 1, text: 'x' }).lang, srv('take', { chat: 501, mid: 1, media: true }).lang, srv('pick', { chat: 601, mid: 77, room: 1 }).lang, srv('pick', { chat: 501, mid: 77, room: 1 }).lang, srv('start', { chat: 998, code: 'x' }).lang, srv('start', { chat: 501, code: 'x' }).lang], ['uk', 'uk', 'ru', 'uk', 'ru', 'uk', 'ru']);

// 4. Доступ и откат
T('новые функции закрыты снаружи', sql(`select bool_or(has_function_privilege(r, f, 'execute')) from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['app_private.staff_lang(uuid)', 'app_private.staff_tip(uuid)']) f`), 'f');
let twice = ''; try { sql('begin;' + M + 'commit;'); } catch (e) { twice = e.message; } T('второй раз поверх себя не ложится и ничего не портит', [/место правки найдено 0 раз/.test(twice), defs() === after], [true, true]);
sql(file('ops/staff_uk/rollback.sql')); T('откат возвращает прежние функции точно', defs(), before);
console.log(`${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
