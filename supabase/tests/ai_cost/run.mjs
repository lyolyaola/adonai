// Расход на ИИ: настоящие миграция, функции ai, fb-ai, fleet-photo и настоящая библиотека Anthropic; сервер Anthropic и Supabase подставные на этом компьютере. Люди выдуманы, наружу ничего не уходит.
// PG="psql -h … -U postgres" MODS=<папка с node_modules: @anthropic-ai/sdk, @supabase/supabase-js> node --experimental-strip-types run.mjs
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { registerHooks, createRequire } from 'node:module'; import { pathToFileURL } from 'node:url';
const H = import.meta.dirname, R = path.resolve(H, '../..'), DB = 'ai_cost_t', req = createRequire(path.resolve(process.env.MODS) + '/x.js');
let n = 0, bad = 0; const J = JSON.stringify, T = (name, got, want = true) => { const ok = J(got) === J(want); n++; if (!ok) bad++; console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (ok ? '' : ` | ${J(got)} | ждали ${J(want)}`)); };
const raw = (q, db = DB) => { const [c, ...a] = process.env.PG.split(' '); return spawnSync(c, [...a, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db], { input: q, encoding: 'utf8' }); };
const sql = (q, db) => { const r = raw(q, db); if (r.status) throw new Error((/ERROR:\s*(.*)/.exec(r.stderr) || [0, r.stderr])[1]); return r.stdout.trim(); }, err = (q) => { try { sql(q); return 'прошло'; } catch (e) { return e.message; } };
const load = (f) => sql(fs.readFileSync(f, 'utf8')), MIG = R + '/migrations/20270102180000_ai_cost.sql', UAH = R + '/migrations/20270102210000_ai_cost_uah.sql', OWN = '00000000-0000-0000-0000-0000000000a1', MEM = '00000000-0000-0000-0000-0000000000b1', TGU = '00000000-0000-0000-0000-0000000000b2';
sql(`drop database if exists ${DB}`, 'postgres'); sql(`create database ${DB}`, 'postgres'); load(H + '/base.sql');
const objs = () => sql(`select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace where p.proname like 'ai\\_cost%' or p.proname = 'ai_rate' union all select count(*) from pg_class where relname like 'ai\\_%' and relkind = 'r' union all select md5(prosrc)::text from pg_proc where proname = 'donai_mem'`.replaceAll('count(*)', 'count(*)::text')), zero = objs();
load(MIG); load(MIG); const one = objs();
sql(`insert into app_private.ai_costs(at, src, model, calls, tin, tcw, tcr, tout, usd) values (now(), 'site', 'm', 1, 0, 0, 0, 0, 0.5); insert into app_private.donai_msgs(extra) values ('{"usd": 0.5}'), ('{"pics": 1}')`);
load(UAH); load(UAH); T('гривна: уже записанное получило последний известный курс', [sql('select rate from app_private.ai_costs'), sql(`select string_agg(coalesce(extra->>'uah', '-'), ' ' order by id) from app_private.donai_msgs`)], ['40.0000', '20.0000 -']); sql('delete from app_private.ai_costs');
T('миграция ставится и второй раз не ломает', sql('select count(*) from app_private.ai_prices'), '2');
const see = (u) => `set t.uid = '${u}'; set role authenticated; select public.ai_cost('{}')`, cost = (u = OWN) => JSON.parse(sql(see(u)));
const add = (src, calls, x = { who: OWN }) => sql(`set role service_role; select public.ai_cost_add($j$${J({ src, ...x, calls })}$j$::jsonb)`), lastRow = () => sql('select src, model, calls, tin, tcw, tcr, tout, usd from app_private.ai_costs order by id desc limit 1');

// 1. Права
T('отключённый, без входа: закрыто', ['00000000-0000-0000-0000-0000000000a9', ''].map((u) => err(see(u))), ['not_allowed', 'not_allowed']); T('вход закрыт безопасностью: закрыто', err(`set t.shut = '1'; ` + see(OWN)), 'session_ended');
T('гостю функция не дана', /permission denied/.test(err('set role anon; select public.ai_cost()')));
T('записать расход с сайта нельзя даже владельцу', ['anon', 'authenticated'].map((r) => /permission denied/.test(err(`set t.uid = '${OWN}'; set role ${r}; select public.ai_cost_add('{"src":"site","calls":[]}')`))), [true, true]);
T('новые входы для цены и курса: только серверу', ['anon', 'authenticated'].flatMap((r) => ['ai_cost_put', 'ai_cost_rate'].map((f) => /permission denied/.test(err(`set t.uid = '${OWN}'; set role ${r}; select public.${f}('{}')`)))), [true, true, true, true]);
T('таблицы напрямую закрыты всем', ['anon', 'authenticated', 'service_role'].map((r) => ['ai_costs', 'ai_prices', 'ai_credit', 'ai_rates'].every((t) => /permission denied/.test(err(`set role ${r}; select * from app_private.${t}`)))), [true, true, true]);
T('кредит включён: 100 долларов с 23-го', sql('select on_, usd, day from app_private.ai_credit'), 't|100|23'); sql('update app_private.ai_credit set on_ = false');
let c = cost(); T('пусто: нули, а не ошибка', [c.since, c.today, c.month.usd, c.days, c.last], [null, { n: 0, uah: 0, usd: 0 }, 0, [], []]);

// 2. Цена, посчитано руками по официальной странице
add('site', [{ m: 'claude-sonnet-5-5', in: 1000, cw: 20000, cr: 0, out: 500 }, { m: 'claude-sonnet-5-5', in: 3000, cw: 0, cr: 20000, out: 200 }]);   // .002+.05+.005 + .006+.002+.002
T('sonnet, два обращения в одном вопросе: $0,067', lastRow(), 'site|claude-sonnet-5-5|2|4000|20000|20000|700|0.067000');
add('photo', [{ m: 'claude-haiku-5-5', in: 2000, out: 100 }]); T('haiku: $0,00025', lastRow().split('|').pop(), '0.000250');
add('photo', [{ m: 'claude-haiku-5-5', in: 50000, cr: 50001, out: 100 }]); T('haiku длиннее 100 тысяч: впятеро дороже', lastRow().split('|').pop(), '0.027750');   // (.005+.00050001+.00005)*5
add('photo', [{ m: 'claude-haiku-5-5', in: 60000, out: 0 }, { m: 'claude-haiku-5-5', in: 60000, out: 0 }]); T('порог смотрим у каждого обращения, не у суммы', lastRow().split('|').pop(), '0.012000');
add('fb', [{ m: 'claude-sonnet-5-5-20261120', in: 1000, out: 0 }]); T('имя модели с датой: цена та же', lastRow().split('|').pop(), '0.002000');
add('fb', [{ m: 'claude-new-9', in: 1000, out: 5 }]); T('незнакомая модель: цена пустая, не ноль', lastRow(), 'fb|claude-new-9|1|1000|0|0|5|');
add('fb', [{ m: 'claude-sonnet-5-55', in: 1, out: 0 }]); T('похожее имя чужой цены не берёт', lastRow().split('|').pop(), '');
T('чужое место не записать', /check constraint/.test(err(`set role service_role; select public.ai_cost_add('{"src":"zzz","calls":[{"m":"claude-haiku-5-5","in":1}]}')`)));
T('пустой список: ничего не записано', (() => { const a = sql('select count(*) from app_private.ai_costs'); add('fb', []); return sql('select count(*) from app_private.ai_costs') === a; })());
c = cost(); T('сегодня и месяц: сумма всех строк, без цены посчитаны отдельно', [c.today, c.month.n, Number(c.month.usd), c.month.nop], [{ n: 7, uah: 4.36, usd: 0.109 }, 7, 0.109, 2]);
T('по местам: дорогое первым', c.src.map((x) => [x.k, x.n, Number(x.usd)]), [['site', 1, 0.067], ['photo', 3, 0.04], ['fb', 3, 0.002]]);
T('в строке обращения: когда, кто, откуда, сколько и больше ничего', [Object.keys(c.last[0]).sort(), c.last[0].who], [['at', 'k', 'uah', 'usd', 'who'], 'Власниця Тест']);
T('цена всего вопроса отдаётся сразу, у незнакомой модели пусто', [add('site', [{ m: 'claude-sonnet-5-5', in: 1000, out: 0 }, { m: 'claude-haiku-5-5', in: 1000, out: 0 }], { who: MEM }), add('site', [{ m: 'claude-new-9', in: 1 }, { m: 'claude-haiku-5-5', in: 1000 }], { who: MEM })], ['0.002100', '']);
add('tg', [{ m: 'claude-sonnet-5-5', in: 500, out: 0 }], { chat: 5, mid: 6 }); T('Telegram: чей вопрос, находит база по сообщению', sql('select user_id from app_private.ai_costs order by id desc limit 1'), TGU);
add('tg', [{ m: 'claude-haiku-5-5', in: 1, out: 0 }], { chat: 5, mid: 777 }); add('site', [{ m: 'claude-haiku-5-5', in: 1 }], { who: '00000000-0000-0000-0000-0000000000ff' }); T('человека нет: расход всё равно записан', sql('select count(*) from app_private.ai_costs where user_id is null'), '2');
let b = cost(MEM); T('сотрудник видит только своё: без имён, без списка людей, без кредита', [b.all, b.today.n, Number(b.today.usd), b.last.length, b.last.some((x) => 'who' in x), b.who, b.credit], [false, 4, 0.0022, 4, false, null, null]);
c = cost(); T('владелец видит всех, по людям', [c.all, c.who.map((x) => [x.k, x.n])], [true, [['Власниця Тест', 7], ['Касир Тест', 4], ['—', 1], ['—', 2]]]);
sql(`delete from app_private.ai_costs where user_id is distinct from '${OWN}'`);
// новая цена старых записей не трогает
sql(`insert into app_private.ai_prices values ('claude-sonnet-5-5', now(), 4, 5, 0.2, 20, null, 1)`); add('site', [{ m: 'claude-sonnet-5-5', in: 1000, out: 0 }]); T('новая цена с даты: новая запись дороже, старые те же', [lastRow().split('|').pop(), sql(`select usd from app_private.ai_costs order by id limit 1`)], ['0.004000', '0.067000']);
sql(`delete from app_private.ai_prices where tin = 4; delete from app_private.ai_costs`);
// границы дня и месяца по Киеву
const kd = (q) => sql(`select ${q}`), M0 = `(date_trunc('month', now() at time zone 'Europe/Kyiv') at time zone 'Europe/Kyiv')`, D0 = `(date_trunc('day', now() at time zone 'Europe/Kyiv') at time zone 'Europe/Kyiv')`;
sql(`insert into app_private.ai_costs(at, src, model, calls, tin, tcw, tcr, tout, usd) select t, 'tg', 'x', 1, 0, 0, 0, 0, u from (values (${M0} - interval '1 second', 1), (${M0}, 10), (${D0} - interval '1 second', 100), (${D0}, 1000)) v(t, u)`);
c = cost(); const first = kd(`extract(day from now() at time zone 'Europe/Kyiv')`) === '1'; T('секунда до полуночи по Киеву — вчера, до первого числа — прошлый месяц', [Number(c.today.usd), Number(c.month.usd), Number(c.months[0].usd)], first ? [1010, 1010, 101] : kd(`extract(day from now() at time zone 'Europe/Kyiv')`) === '2' ? [1000, 1110, 1] : [1000, 1110, 1]);
T('кредит выключен: его нет', c.credit, null);
sql(`update app_private.ai_credit set on_ = true, day = extract(day from least(now() at time zone 'Europe/Kyiv', date_trunc('month', now() at time zone 'Europe/Kyiv') + interval '27 days'))::int`); c = cost();
T('кредит: новый период начался сегодня, считаем только с сегодня', [Number(c.credit.spent), c.credit.from <= c.day && c.credit.next > c.day, c.credit.usd], [kd(`extract(day from now() at time zone 'Europe/Kyiv') > 28`) === 't' ? Number(c.credit.spent) : 1000, true, 100]);
sql(`update app_private.ai_credit set day = case when extract(day from now() at time zone 'Europe/Kyiv') < 28 then extract(day from now() at time zone 'Europe/Kyiv')::int + 1 else 28 end`); c = cost();
T('кредит: новый завтра, в периоде и прошлый месяц', kd(`extract(day from now() at time zone 'Europe/Kyiv') >= 28`) === 't' || [Number(c.credit.spent), (new Date(c.credit.next) - new Date(c.day)) / 864e5], kd(`extract(day from now() at time zone 'Europe/Kyiv') >= 28`) === 't' ? true : [1111, 1]);
sql('update app_private.ai_credit set on_ = false; delete from app_private.ai_costs');

// 3. Настоящие функции сайта
let nbu = { status: 500 }, nbuSeen = [], rateSent = []; let seen = [], down = false, script = [], auth = [], said = [], put = {}, sentAi = null;
const say = (s, c, o) => s.writeHead(c, { 'content-type': 'application/json' }).end(J(o));
const srv = http.createServer((q, s) => { let b = ''; q.on('data', (d) => b += d); q.on('end', () => { const u = q.url, a = b ? JSON.parse(b) : {};
  if (u === '/v1/messages') { sentAi = a; const m = script.shift(); if (m.fail) return say(s, m.fail, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } });
    const msg = { id: 'msg_1', type: 'message', role: 'assistant', model: a.model, stop_reason: m.content.some((x) => x.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null, content: m.content, usage: m.usage };
    if (!a.stream) return say(s, 200, msg); s.writeHead(200, { 'content-type': 'text/event-stream' }); const ev = (t, o) => s.write(`event: ${t}\ndata: ${J({ type: t, ...o })}\n\n`);
    ev('message_start', { message: { ...msg, content: [], stop_reason: null, usage: { ...m.usage, output_tokens: 1 } } });
    m.content.forEach((x, i) => { const tu = x.type === 'tool_use'; ev('content_block_start', { index: i, content_block: tu ? { ...x, input: {} } : { type: 'text', text: '' } }); ev('content_block_delta', { index: i, delta: tu ? { type: 'input_json_delta', partial_json: J(x.input) } : { type: 'text_delta', text: x.text } }); ev('content_block_stop', { index: i }); });
    ev('message_delta', { delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: { output_tokens: m.usage.output_tokens } }); ev('message_stop', {}); return s.end(); }
  if (u === '/auth/v1/user') return say(s, 200, { id: MEM, aud: 'authenticated', email: 'x@test.invalid' });
  if (u.startsWith('/rest/v1/feedback_msgs')) return say(s, 200, []); if (u.startsWith('/rest/v1/feedback')) return say(s, 200, { id: 5, doc_no: 5, author_name: 'Тест', section: 'bank', text: 'СЕКРЕТНОЕ', status: 'new', photos: [], created_at: new Date().toISOString() });
  const fn = (/^\/rest\/v1\/rpc\/(\w+)/.exec(u) || [])[1];
  if (u.startsWith('/NBUStatService')) { nbuSeen.push([u, J(q.headers)]); return say(s, nbu.status || 200, nbu.body ?? []); }
  if (fn === 'ai_cost_rate') { rateSent.push(a.p); const r = raw(`set role service_role; select public.ai_cost_rate($j$${b}$j$::jsonb->'p')`); return r.status ? say(s, 400, {}) : say(s, 200, r.stdout.trim() ? Number(r.stdout.trim()) : null); }
  if (fn === 'ai_cost_put') { seen.push(a); auth.push(q.headers.authorization); if (down) return say(s, 500, {}); const r = raw(`set role service_role; select public.ai_cost_put($j$${b}$j$::jsonb->'p')`); return r.status ? say(s, 400, { m: r.stderr }) : say(s, 200, JSON.parse(r.stdout.trim())); }
  const mem = (p) => p.op === 'ctx' ? { conv: 1, msgs: [], old: [], notes: [] } : (said.push(...p.msgs), { conv: 1, ids: [1, 2] }); put[fn] = a; if (fn === 'donai_mem') return say(s, 200, mem(a.p));
  if (fn === 'tg_ask') return say(s, 200, { d: a.p_fn === 'app_my_access' ? { sections: ['bank'], areas: {} } : a.p_fn === 'donai_mem' ? mem(a.p.p) : [] });
  say(s, 200, { app_my_access: { sections: ['bank', 'requests'], areas: {} }, chat_ai_scope: { ok: true, kind: 'direct', readers: 2, sections: ['bank'] }, chat_thread: { msgs: [{ id: 1, author_id: MEM, author_name: 'Тест', kind: 'text', text: 'ИИ, СЕКРЕТНОЕ', created_at: new Date().toISOString() }].concat([]) && [{ id: 1, author_id: MEM, kind: 'text', text: 'вопрос', created_at: new Date().toISOString() }, { id: 2, ai: true, text: 'прошлый ответ\n\nЦена: 3,61 ₴' }, { id: 3, author_id: MEM, author_name: 'Тест', kind: 'text', text: 'ИИ, СЕКРЕТНОЕ', created_at: new Date().toISOString() }] },
    chat_ai_msg: { id: 2 }, feedback_ai_msg: { id: 3 }, fleet_my_day: { driver: 1 }, tg_srv: { text: 'СЕКРЕТНОЕ', lang: 'uk' } }[fn] ?? null); }); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const BASE = 'http://127.0.0.1:' + srv.address().port; process.env.ANTHROPIC_BASE_URL = BASE;
registerHooks({ resolve: (s, c, nx) => { const m = /^npm:(@[^/]+\/[^@/]+)/.exec(s); return m ? nx(pathToFileURL(req.resolve(m[1])).href, c) : nx(s, c); } });
let F; globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: 'srv-key', SUPABASE_ANON_KEY: 'anon', ANTHROPIC_API_KEY: 'x', NBU_URL: BASE, DONAI_SITE: BASE + '/none/' })[k] }, serve: (h) => (F = h) };
const jobs = []; globalThis.EdgeRuntime = { waitUntil: (p) => jobs.push(p) }; console.error = () => {};
const FN = {}; for (const f of ['ai', 'fb-ai', 'fleet-photo']) { await import(R + `/functions/${f}/index.ts`); FN[f] = F; }
const call = async (f, body, h = {}) => { const r = await FN[f](new Request('http://x/', { method: 'POST', headers: { authorization: 'Bearer jwt', apikey: 'anon', 'content-type': 'application/json', ...h }, body: J(body) })); const t = await r.text(); await Promise.all(jobs.splice(0)); return t; };
const say1 = (text, usage) => ({ content: [{ type: 'text', text }], usage }), tool = (name, input, usage) => ({ content: [{ type: 'tool_use', id: 'tu1', name, input }], usage }), US = (i, w, r, o) => ({ input_tokens: i, cache_creation_input_tokens: w, cache_read_input_tokens: r, output_tokens: o });
const ask = (x = {}) => ({ messages: [{ role: 'user', text: 'СЕКРЕТНОЕ' }], lang: 'ru', ...x });

script = [tool('companies', {}, US(100, 20000, 0, 50)), say1('Ответ', US(300, 0, 20000, 40))]; let r = await call('ai', ask({ stream: true, ask: { text: 'СЕКРЕТНОЕ', conv: 1 } }));
T('НБУ не ответил: цена по последнему известному курсу, ответ на месте', [nbuSeen.length, /"uah":2.148\b/.test(r), rateSent.length], [1, true, 0]);
T('сайт, поток: ответ пришёл, один вопрос — одна строка, оба обращения', [/"text":"Ответ"/.test(r), lastRow()], [true, 'site|claude-sonnet-5-5|2|400|20000|20000|90|0.053700']);
T('сайт: цена всего ответа пришла вместе с ним', /"usd":0.0537\b/.test(r)); T('сайт: цена легла в память рядом с ответом', [said.at(-1)?.usd, said.at(-1)?.uah], ['0.053700', '2.1480']);
script = [say1('Да', US(100, 0, 20000, 10))]; r = await call('ai', ask()); T('сайт без потока: цена отдельно от текста', [JSON.parse(r).text, JSON.parse(r).usd, lastRow()], ['Да', 0.0023, 'site|claude-sonnet-5-5|1|100|0|20000|10|0.002300']);
T('чей вопрос: вошедшего', sql('select distinct user_id from app_private.ai_costs'), MEM);
script = [say1('Так', US(10, 0, 0, 1))]; r = await call('ai', { mode: 'tg', chat: 5, mid: 6 }, { apikey: 'srv-key' }); T('Telegram: цена мелкой строкой по-украински, в память без неё', [JSON.parse(r).text, lastRow().split('|')[0], said.at(-1)?.text, sql('select user_id from app_private.ai_costs order by id desc limit 1')], ['Так\n\nЦіна: <0,01 ₴', 'tg', 'Так', TGU]);
script = [say1('В чате', US(10, 0, 0, 1))]; r = await call('ai', { mode: 'chat', room: 3 }); T('чат сотрудников', [JSON.parse(r).msg, lastRow().split('|')[0], put.chat_ai_msg.p.text, J(sentAi).includes('Цена')], [{ id: 2 }, 'chat', 'В чате\n\nЦена: <0,01 ₴', false]);
script = [tool('fill_request', { amount: 100, recipient_name: 'Тест' }, { input_tokens: 1500, output_tokens: 90 })]; r = await call('ai', { mode: 'photo', file: { media_type: 'image/png', data: 'AAAA' } }); T('фото счёта: haiku', [JSON.parse(r).fill.recipient_name, lastRow()], ['Тест', 'photo|claude-haiku-5-5|1|1500|0|0|90|0.000195']);
script = [say1('Замечание понял', US(10, 900, 0, 5))]; r = await call('fb-ai', { fb: 5, lang: 'ru' }); T('замечания', [JSON.parse(r).msg, lastRow().split('|')[0], put.feedback_ai_msg.p.text], [{ id: 3 }, 'fb', 'Замечание понял\n\nЦена: 0,09 ₴']);
script = [tool('odometer', { km: 123456, sure: true }, US(900, 0, 0, 30))]; r = await call('fleet-photo', { what: 'odometer', media_type: 'image/png', data: 'AAAA' }); T('фото автопарка', [JSON.parse(r).km, lastRow()], [123456, 'fleet|claude-haiku-5-5|1|900|0|0|30|0.000105']);
// ошибки
let k0 = sql('select count(*) from app_private.ai_costs'); script = [tool('companies', {}, US(7, 0, 0, 1)), { fail: 400 }]; r = await call('ai', ask({ stream: true })); T('сломалось на втором обращении: первое уже оплачено и записано', [/no_balance/.test(r), lastRow().split('|').slice(0, 4)], [true, ['site', 'claude-sonnet-5-5', '1', '7']]);
k0 = sql('select count(*) from app_private.ai_costs'); script = [{ fail: 400 }]; r = await call('ai', ask()); T('Anthropic отказал сразу: расхода нет', [JSON.parse(r).error, sql('select count(*) from app_private.ai_costs')], ['no_balance', k0]);
down = true; script = [say1('Ответ есть', US(5, 0, 0, 1))]; r = await call('ai', ask()); T('счётчик не работает: человек всё равно получает ответ, без цены', [JSON.parse(r).text, 'usd' in JSON.parse(r) || 'uah' in JSON.parse(r), sql('select count(*) from app_private.ai_costs')], ['Ответ есть', false, k0]); down = false;
T('в счётчик не уходят ни вопрос, ни ответ', /СЕКРЕТ|Ответ|Тест/.test(J(seen)), false); T('пишет только служебный ключ', [...new Set(auth)], ['Bearer srv-key']);

// курс НБУ
const KD = kd(`(now() at time zone 'Europe/Kyiv')::date`), dmy = (d) => d.split('-').reverse().join('.'), good = (rate, d = KD) => ({ body: [{ r030: 840, txt: 'Долар США', rate, cc: 'USD', exchangedate: dmy(d) }] }), q1 = async () => { script = [say1('Ок', US(100, 20000, 0, 0))]; const x = JSON.parse(await call('ai', ask())); return [x.usd, x.uah]; };   // $0,0502
sql('delete from app_private.ai_costs'); nbuSeen = []; rateSent = [];
nbu = good(4482); T('странный курс база не берёт: цена по последнему известному', [await q1(), rateSent.length, sql('select count(*) from app_private.ai_rates')], [[0.0502, 2.008], 1, '0']);
nbu = good(44, kd(`(now() at time zone 'Europe/Kyiv')::date + 1`)); T('курс на завтра сегодняшним не считаем', [await q1(), rateSent.length], [[0.0502, 2.008], 1]);
for (const [name, b] of [['пусто', { body: [] }], ['не список', { body: { message: 'x' } }], ['чужая валюта', { body: [{ cc: 'EUR', rate: 50, exchangedate: dmy(KD) }] }], ['ноль', good(0)]]) { nbu = b; T('НБУ прислал ' + name + ': последний известный курс', [await q1(), rateSent.length], [[0.0502, 2.008], 1]); }
nbu = good(50, kd(`(now() at time zone 'Europe/Kyiv')::date - 2`)); T('первый вопрос дня принёс курс (в выходной он с прошлой даты): цена уже по нему', await q1(), [0.0502, 2.51]);
T('спросили только дату и доллар, ключей и людей в запросе нет', [new Set(nbuSeen.map((x) => x[0])).size, nbuSeen[0][0], /srv-key|jwt|СЕКРЕТ/.test(J(nbuSeen))], [1, `/NBUStatService/v1/statdirectory/exchangenew?valcode=USD&date=${KD.replaceAll('-', '')}&json`, false]);
T('сегодняшние до этого пересчитаны на курс дня', sql('select distinct rate from app_private.ai_costs'), '50.0000');
const was = nbuSeen.length; nbu = good(60); T('второй вопрос дня НБУ не беспокоит, курс дня не меняется', [await q1(), nbuSeen.length], [[0.0502, 2.51], was]);
sql(`update app_private.ai_rates set day = day - 1; update app_private.ai_costs set at = at - interval '1 day'`); nbu = good(60); T('новый день, новый курс: вчерашние цены прежние', [await q1(), sql(`select string_agg(distinct rate::text, ' ') from app_private.ai_costs`)], [[0.0502, 3.012], '50.0000 60.0000']);
c = cost(MEM); T('сводка: каждая запись по своему курсу', [c.today, c.last[0].uah, c.last[1].uah], [{ n: 1, uah: 3.012, usd: 0.0502 }, 3.012, 2.51]);
T('чужой день курсом не поправить', err(`set role service_role; select public.ai_cost_rate('{"day":"2026-01-01","rate":45,"ids":[]}')`), 'bad_rate');
sql(`delete from app_private.ai_rates; delete from public.audit_nbu_rates; delete from app_private.ai_costs`); nbu = { status: 500 };
T('курса нет совсем: доллары, а не ноль', [await q1(), cost(MEM).today, cost(MEM).last[0].uah], [[0.0502, null], { n: 1, uah: null, usd: 0.0502 }, null]);
script = [say1('Так', US(1000, 0, 0, 1))]; r = await call('ai', { mode: 'tg', chat: 5, mid: 6 }, { apikey: 'srv-key' }); T('Telegram без курса: доллары', JSON.parse(r).text, 'Так\n\nЦіна: $0,002');
nbu = good(44.8204); T('совсем первый курс', await q1(), [0.0502, 2.25]); T('появился курс: сегодняшнее всё в гривне', cost(MEM).last.every((x) => x.uah > 0));
sql(`insert into app_private.ai_costs(src, model, calls, tin, tcw, tcr, tout, usd) values ('tg', 'x', 1, 0, 0, 0, 0, 1)`); c = cost(); T('в сумме есть запись без курса: вся сумма в долларах', [c.today.uah, c.today.usd > 1, c.src.map((x) => x.uah === null)], [null, true, [true, false]]); sql('delete from app_private.ai_costs');

// память: цену хранит только у ответа и только числом
const mm = (x) => JSON.parse(sql(`select public.donai_mem($j$${J(x)}$j$::jsonb)`)); T('память: цена только у ответа, мусор не берёт', [mm({ role: 'assistant', usd: '0.053700' }), mm({ role: 'user', usd: '1' }), mm({ role: 'assistant', usd: '1e9' }), mm({ role: 'assistant', usd: null, pics: '2' }), mm({ role: 'assistant', usd: '0.1', uah: '4.4820' }), mm({ role: 'user', uah: '4' }), mm({ role: 'assistant', uah: 'x' })], [{ usd: 0.0537 }, {}, {}, { pics: 2 }, { uah: 4.482, usd: 0.1 }, {}, {}]);

// 4. Откат
load(R + '/ops/ai_cost_uah/rollback.sql'); T('откат гривны: функции прежние, прежний вход пишет', [objs().replace(/^(\d+)\n\d+/, '$1'), add('site', [{ m: 'claude-haiku-5-5', in: 1000 }]), cost().today], [one.replace(/^(\d+)\n\d+/, '$1'), '0.000100', { n: 1, usd: 0.0001 }]); sql('delete from app_private.ai_costs');
load(R + '/ops/ai_cost/rollback.sql'); T('откат убирает всё своё', objs(), zero); load(MIG); load(UAH); T('после отката ставится снова', cost().today.n, 0);
srv.close(); console.log(`ИТОГ ${n - bad} из ${n}`); process.exit(bad ? 1 : 0);
