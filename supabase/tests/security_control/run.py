#!/usr/bin/env python3
"""SEC-001: проверки в базе на копии устройства рабочей базы, люди и сеансы выдуманные. python3 run.py <база>. FAIL -> код 1.
Настоящий вход (GoTrue, PostgREST, Storage) — rest.py на стенде adonai-qa."""
import json, subprocess, sys, threading, time
DB = sys.argv[1]
U = lambda x: '00000000-0000-0000-0000-0000000000' + x
S = lambda n: '00000000-0000-0000-0000-00000000f0' + n
bad = 0
def T(name, got, want=True):
    global bad
    ok = got == want; bad += not ok
    print(('PASS' if ok else 'FAIL') + ' | ' + name + ('' if ok else f' | «{got}», ждали «{want}»'), flush=True)
def psql(q):
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB] if __import__('os').environ.get('PGHOST') else ['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip()
def pre(uid, sid, fresh=True, role='authenticated'):
    c = {'role': role}
    if uid: c.update(sub=U(uid), session_id=S(sid), amr=[{'method': 'password', 'timestamp': int(time.time()) - (30 if fresh else 3600)}])
    return f"set role {role}; select set_config('request.jwt.claims', '{json.dumps(c)}', false), set_config('request.jwt.claim.sub', '{U(uid) if uid else ''}', false);\n"
def q(uid, sid, sql, **k):
    o = psql(pre(uid, sid, **k) + sql)
    return o if o.startswith('ERR') else o.split('\n')[-1]
def ctl(uid, sid, **p):
    k = {x: p.pop(x) for x in ('fresh', 'role') if x in p}
    o = q(uid, sid, f"select public.security_control('{json.dumps(p, ensure_ascii=False)}')", **k)
    return o if o.startswith('ERR') else json.loads(o)
def sees(uid, sid):
    """Что человек реально читает: контрагенты, организации, кассовый журнал, свои права."""
    t = q(uid, sid, "select concat_ws(',', (select count(*) from public.site_counterparties), (select count(*) from public.bank_companies), (select coalesce(public.app_my_access()->>'role', '-')))")
    return t + (',касса' if 'Виручка' in q(uid, sid, """select public.cash_journal('{"range":"all","from":"2026-01-01","to":"2100-01-01"}')""") else ',-')
NO = '0,0,-,-'
SEED = f"""
set session_replication_role = replica;
insert into auth.users(id, email) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test.invalid' from unnest(array['a1','b1','b2','b5','b7','b8']) x;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director, is_admin) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, r, n, s, u || '@test.invalid', '{{}}', d, a from (values
 ('a1','owner','Владелец','active',false,false),('b1','member','Перший','active',false,false),('b2','member','Друга','active',false,false),('b5','member','Директор','active',true,false),('b7','member','Адмін','active',false,true),('b8','member','Звільнений','disabled',false,false)) z(u, r, n, s, d, a);
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, a.code, true, u <> 'b5' from unnest(array['b1','b2','b5','b7']) u, public.access_areas a;
insert into public.user_scope(user_id, kind, ref) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, k, '*' from unnest(array['b1','b2','b5','b7']) u, unnest(array['company','desk','warehouse']) k on conflict do nothing;
insert into public.bank_companies(id, tax_id, name, active, token_secret_name) values ('{U('c1')}','11111111','ТОВ Перша',true,'t1');
insert into public.counterparties(id, code, name, kind) overriding system value values (9001,'33333333','Постачальник','supplier');
insert into public.cash_desks(id, name, currency, balance, active) values ('{U('d1')}','Каса 1','UAH',0,true);
insert into public.cash_ops(id, desk_id, op_at, direction, amount, company_id, purpose, kind, doc_no) overriding system value values (5001,'{U('d1')}',now(),'in',50,'{U('c1')}','Виручка','other_in',901);
insert into public.audit_log(at, user_id, user_name, section, action) values (now() - interval '1 day', '{U('b1')}', 'Перший', 'login', 'login');
insert into auth.users(id, email) values ('{U('bb')}', 'bb@test.invalid'); insert into public.app_users(user_id, role, full_name, status, email, sections) values ('{U('bb')}',null,'Заявка','pending','bb@test.invalid','{{}}');
insert into auth.users(id, email, banned_until) values ('{U('b9')}', 'b9@test.invalid', '2027-05-05');
insert into public.app_users(user_id, role, full_name, status, email, sections) values ('{U('b9')}','member','Раніше закритий','active','b9@test.invalid','{{}}');
set session_replication_role = origin;
"""
SESS = {'01': 'a1', '02': 'a1', '11': 'b1', '12': 'b1', '21': 'b2', '22': 'b2', '51': 'b5', '71': 'b7', '81': 'b8'}
def sessions():
    psql("delete from auth.sessions; delete from app_private.sec_trusted_devices; delete from app_private.sec_trusted_sessions;" + ''.join(
        f"insert into auth.sessions(id, user_id, created_at, user_agent, ip, aal) values ('{S(s)}','{U(u)}', now() - interval '2 days', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Version/18.0 Mobile Safari/604', '10.0.0.1', 'aal1');"
        f"insert into app_private.sec_trusted_devices(id, user_id, token_hash, name) overriding system value values ({int(s)}, '{U(u)}', encode(sha256('dev{s}'), 'hex'), 'Телефон {s}');"
        f"insert into app_private.sec_trusted_sessions(session_id, user_id, device_id) values ('{S(s)}','{U(u)}',{int(s)});" for s, u in SESS.items()))
o = psql(SEED)
if o.startswith('ERR'): print('FAIL | данные |', o); sys.exit(1)
psql("insert into app_private.sec_state(key, val) values ('code_required', 'true') on conflict (key) do update set val = 'true'"); sessions()
full = sees('b1', '11')
T('до блокировки сотрудник работает', full, '1,1,member,касса')
# 1. один сеанс
T('старый сеанс владельца без свежего пароля: команды закрыты', 'need_password' in str(ctl('a1', '01', action='end', session=S('11'), fresh=False)))
T('а состояние видно', ctl('a1', '01', fresh=False)['fresh'], False)
T('завершить один сеанс', ctl('a1', '01', action='end', session=S('11')), {'ok': True, 'n': 1})
T('украденный сеанс: ни одной строки, хотя токен ещё живой', sees('b1', '11'), NO)
T('украденный сеанс: причина понятна', q('b1', '11', 'select public.security_session()'), '{"why": "ended"}')
T('другой телефон того же человека работает', sees('b1', '12'), full)
T('другой сотрудник не затронут', sees('b2', '21'), full)
T('украденное устройство больше не знакомое, второе осталось', psql(f"select string_agg(id::text, ',' order by id) from app_private.sec_trusted_devices where user_id = '{U('b1')}'"), '12')
T('закрытый сеанс не может снова стать доверенным', [('session_ended' in q('b1', '11', f"select public.{f}('{p}')")) for f, p in (('security_device_state', '{"device":"dev11"}'), ('security_device_trust', '{}'), ('security_hello', '{}'))], [True] * 3)
W = {'касса': "insert into public.cash_ops(desk_id, op_at, direction, amount, kind) values ('%s', now(), 'in', 1, 'other_in')" % U('d1'), 'контрагент': "update public.counterparties set name = 'x' where id = 9001 ", 'касса функцией': "select public.cash_op_save('{}')",
     'язык': "select public.app_set_lang('uk')", 'фото': "select public.set_my_photo('')", 'главная': "select public.app_home_save('{}')", 'имя': "select public.app_set_title('x')", 'замечание': "select public.feedback_add('{\"text\":\"x\"}')", 'чат': "select public.chat_send('{\"room\":1,\"text\":\"x\"}')"}
r = {k: q('b1', '11', v) for k, v in W.items()}
T('украденный сеанс ничего не пишет', {k: v for k, v in r.items() if not (v.startswith('ERR') or v in ('', '{}'))} , {})
T('повтор команды ничего не ломает', ctl('a1', '01', action='end', session=S('11')), {'ok': True, 'n': 0})
T('свой текущий сеанс так не закрыть', 'own_session' in str(ctl('a1', '01', action='end', session=S('01'))))
T('другое своё устройство владелец закрыть может', [ctl('a1', '01', action='end', session=S('02'))['n'], sees('a1', '02')], [1, NO])
T('сеанс другого человека под своим именем не подходит', sees('b2', '12'), NO)
# 2. все сеансы человека
sessions(); T('завершить все сеансы человека', ctl('a1', '01', action='end_user', user=U('b1'))['n'], 2)
T('оба телефона закрыты, другой человек работает', [sees('b1', '11'), sees('b1', '12'), sees('b2', '21')], [NO, NO, full])
T('войти заново можно: запрета входа нет', psql(f"select banned_until is null from auth.users where id = '{U('b1')}'"), 't')
psql(f"insert into auth.sessions(id, user_id) values ('{S('13')}','{U('b1')}'); insert into app_private.sec_trusted_sessions(session_id, user_id) values ('{S('13')}','{U('b1')}')")
T('новый вход работает', sees('b1', '13'), full)
T('владелец закрывает все свои другие сеансы, текущий остаётся', [ctl('a1', '01', action='end_user', user=U('a1'))['n'], sees('a1', '01').split(',')[0]], [1, '1'])
# 3. блокировка
sessions(); T('заблокировать', ctl('a1', '01', action='block', user=U('b1'), reason='телефон украли'), {'ok': True, 'n': 1})
T('заблокированный не читает ни с одного телефона', [sees('b1', '11'), sees('b1', '12')], [NO, NO])
psql(f"insert into auth.sessions(id, user_id) values ('{S('14')}','{U('b1')}'); insert into app_private.sec_trusted_sessions(session_id, user_id) values ('{S('14')}','{U('b1')}')")
T('даже новый сеанс заблокированному ничего не даёт', [sees('b1', '14'), q('b1', '14', 'select public.security_session()')], [NO, '{"why": "blocked"}'])
T('вход и продление запрещены в Supabase Auth', psql(f"select banned_until > now() + interval '10 years' from auth.users where id = '{U('b1')}'"), 't')
T('устройства заблокированного забыты', psql(f"select count(*) from app_private.sec_trusted_devices where user_id = '{U('b1')}'"), '0')
T('права, документы и человек на месте', psql(f"select (select status from public.app_users where user_id = '{U('b1')}') || (select count(*) > 0 from public.user_access where user_id = '{U('b1')}')::text || (select count(*) from public.cash_ops)"), 'activetrue1')
T('повторная блокировка не меняет первую запись', [ctl('a1', '01', action='block', user=U('b1'), reason='друге')['n'], [u for u in ctl('a1', '01')['users'] if u['id'] == U('b1')][0]['blocked']['reason']], [0, 'телефон украли'])
T('владельца заблокировать нельзя', 'owner_protected' in str(ctl('a1', '01', action='block', user=U('a1'))))
T('неизвестный человек', 'no_user' in str(ctl('a1', '01', action='block', user=U('ff'))))
psql(f"""set session_replication_role = replica; insert into public.chat_rooms(id, kind, title) overriding system value values (77, 'group', 'Т'); insert into public.chat_members(room_id, user_id) values (77,'{U('a1')}'),(77,'{U('b1')}'),(77,'{U('b2')}');
 insert into public.chat_push_subs(user_id, endpoint, p256dh, auth) values ('{U('b1')}','https://push.invalid/1','a','b'),('{U('b2')}','https://push.invalid/2','a','b');
 insert into public.chat_msgs(id, room_id, author_id, author_name, kind, text) overriding system value values (770, 77, '{U('a1')}', 'Владелец', 'text', 'секрет')""")
push = lambda: sorted(x['endpoint'][-1] for x in json.loads(q(None, None, f"select public.chat_push_targets(770, '{U('a1')}')", role='service_role'))['subs'])
T('уведомления чата заблокированному не идут', push(), ['2'])
T('разблокировать', [ctl('a1', '01', action='unblock', user=U('b1'))['n'], psql(f"select banned_until is null from auth.users where id = '{U('b1')}'")], [1, 't'])
T('после разблокировки старые сеансы не ожили', [sees('b1', '11'), sees('b1', '12')], [NO, NO])
# 4. все сотрудники
sessions(); T('закрыть входы всем', ctl('a1', '01', action='end_all')['n'], 8)
T('вышли все, и чужой вход под именем владельца тоже; текущий вход владельца работает', [sees(u, s) for u, s in (('b1', '12'), ('b2', '21'), ('b5', '51'), ('b7', '71'), ('a1', '02'))] + [sees('a1', '01').split(',')[0]], [NO] * 5 + ['1'])
# 5. экстренная остановка
sessions(); ctl('a1', '01', action='block', user=U('b2')); T('остановить доступ всем', ctl('a1', '01', action='lock', reason='проверка'), {'ok': True, 'n': 1})
psql(f"insert into auth.sessions(id, user_id) values ('{S('15')}','{U('b1')}'); insert into app_private.sec_trusted_sessions(session_id, user_id) values ('{S('15')}','{U('b1')}')")
T('никто из сотрудников не читает, новый сеанс тоже', [sees('b1', '15'), sees('b5', '51'), sees('b7', '71')], [NO] * 3)
T('причина — общая остановка', q('b1', '15', 'select public.security_session()'), '{"why": "lock"}')
T('вход запрещён всем, кроме владельца', psql(f"select count(*) filter (where banned_until > now() + interval '10 years') || '/' || count(*) || ' ' || bool_or(id = '{U('a1')}' and banned_until is not null) from auth.users"), '7/8 false')
T('владелец работает', sees('a1', '01').split(',')[0], '1'); T('уведомления чата не идут никому из сотрудников', push(), [])
T('банк, обмен и расписание (без человека) не тронуты', psql("select app_private.sec_live() and app_private.aal_ok()"), 't')
T('снять без свежего пароля нельзя', 'need_password' in str(ctl('a1', '01', action='unlock', fresh=False)))
T('снять остановку', ctl('a1', '01', action='unlock'), {'ok': True, 'n': 1})
T('заблокированный остался заблокированным, остальным вход открыт', psql(f"select string_agg(right(id::text, 2), ',' order by id) from auth.users where banned_until > now() + interval '10 years'"), 'b2')
T('запрет, который стоял до нас, вернулся как был', psql(f"select banned_until::date from auth.users where id = '{U('b9')}'"), '2027-05-05')
T('старые сеансы после снятия не ожили', [sees('b5', '51'), sees('b7', '71')], [NO, NO])
T('отключённый раньше сотрудник доступа не получил', sees('b8', '81'), NO); ctl('a1', '01', action='unblock', user=U('b2'))
# 5а. пометка «Claude, проверка»
sessions(); UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-Agent/1.0) Chrome/158.0.0.0 Safari/537.36'; CH = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36'
def login(sid, ua, ago='1 minute', alert='null'): return psql(f"insert into auth.sessions(id, user_id, user_agent, created_at) values ('{S(sid)}','{U('a1')}','{ua}', now() - interval '{ago}') on conflict (id) do update set user_agent = excluded.user_agent, created_at = excluded.created_at; delete from app_private.sec_logins where session_id = '{S(sid)}'; insert into app_private.sec_logins(session_id, user_id, at, user_agent, device, source, evaluated, new_device, alert_id) values ('{S(sid)}','{U('a1')}', now() - interval '{ago}', '{ua}', app_private.sec_ua('{ua}')->>'browser' || ' · Linux', 'site', true, true, {alert})")
mk = lambda sid, task='Фото в кабинете', at="now() - interval '1 minute'": psql(f"select app_private.sec_mark_claude('{S(sid)}', '{task}', {at})")
row = lambda sid: next((x for x in ctl('a1', '01', action='state')['users'][0]['sessions'] if x['id'] == S(sid)), None)
AL = lambda kind, key: psql(f"insert into app_private.sec_alerts(kind, ref_key, level, title, body) values ('{kind}', '{U('a1')}|{key}', 'red', 'Т {kind}', 'проверка') returning id"); al, al2 = AL('login_bot', 'Claude · Linux'), AL('login_country', 'US')
T('подготовка входов', [login('91', UA, alert=al2), login('92', UA), login('93', CH), login('94', UA, '2 days'), login('95', UA), psql(f"update app_private.sec_logins set evaluated = false where session_id = '{S('95')}'")], [''] * 6)
psql(f"update app_private.sec_logins set country = 'US' where session_id = '{S('91')}'")
T('до пометки: браузер зовёт себя Claude, сайт говорит «не подтверждено»', [(row(x)['claude'], row(x)['claims']) for x in ('91', '93')], [(None, True), (None, False)])
for who, k in (('владелец', dict(uid='a1', sid='01')), ('сотрудник', dict(uid='b1', sid='11')), ('без входа', dict(uid=None, sid=None, role='anon')), ('сервисный ключ', dict(uid=None, sid=None, role='service_role'))):
    T(f'{who}: пометить вход нельзя, таблица закрыта', ['permission denied' in q(k['uid'], k['sid'], x, role=k.get('role', 'authenticated')) for x in (f"select app_private.sec_mark_claude('{S('91')}', 'чужой', now())", f"insert into app_private.sec_marks values ('{S('91')}','{U('a1')}','чужой', now())", 'select * from app_private.sec_marks')], [True] * 3)
T('обычный браузер, старый вход, другое время, несуществующий, без задачи: отказ', [x in mk(*a) for x, a in (('не браузер Claude', ('93',)), ('старые входы', ('94', 'задача', "now() - interval '2 days'")), ('не совпало', ('92', 'задача', "now() - interval '9 minutes'")), ('ещё не проверен', ('95',)), ('такого входа нет', ('99',)), ('нужна задача', ('92', ' ')))], [True] * 6)
psql(f"update app_private.sec_logins set evaluated = true where session_id = '{S('95')}'")
T('пометка ставится один раз', [mk('91'), mk('91', 'другая задача')], ['помечен', 'уже помечен'])
T('помечен только этот вход, с задачей и без «новое»', [(row(x)['claude'], row(x)['new']) for x in ('91', '92', '93')], [('Фото в кабинете', False), (None, True), (None, True)])
T('в истории входов тоже', json.loads(q('a1', '01', "select json_agg(x->>'claude') filter (where x->>'claude' is not null) from json_array_elements(public.security_overview('{\"days\":30}')->'logins') x")), ['Фото в кабинете'])
T('рядом был такой же вход без пометки: тревога остаётся красной и непрочитанной', psql(f"select title || '|' || (seen_at is null) from app_private.sec_alerts where id = {al}"), 'Т login_bot|true')
T('тревога только из-за этого входа объяснена и прочитана', psql(f"select title || '|' || (body like '%Задача: Фото в кабинете%') || '|' || (seen_at is not null) from app_private.sec_alerts where id = {al2}"), 'Claude, проверка: Т login_country|true|true')
T('следующий чужой вход из той же страны снова поднимает тревогу', psql(f"select app_private.sec_alert('login_country', '{U('a1')}|US', 'red', 'Т login_country', 'ещё один') > {al2}"), 't')
T('в журнале одна строка от имени Claude', psql("select count(*) || ' ' || min(user_name) || ' ' || bool_and(user_id is null) from public.audit_log where action = 'sec_claude'"), '1 Claude true')
T('помеченный вход закрывается как любой другой', [ctl('a1', '01', action='end', session=S('91'))['n'], row('91')], [1, None])
psql(f"delete from app_private.sec_logins where session_id in ('{S('91')}','{S('92')}','{S('93')}','{S('94')}','{S('95')}'); delete from auth.sessions where id in ('{S('92')}','{S('93')}','{S('94')}','{S('95')}'); delete from app_private.sec_alerts where id >= {al}")
# 6. кто может командовать
sessions(); ACT = [dict(action='state'), dict(action='end', session=S('21')), dict(action='end_user', user=U('b2')), dict(action='block', user=U('b2')), dict(action='unblock', user=U('b2')), dict(action='end_all'), dict(action='lock'), dict(action='unlock')]
for u, s, n in (('b5', '51', 'директор'), ('b7', '71', 'администратор'), ('b1', '11', 'сотрудник')): T(f'{n}: все команды и состояние закрыты', ['not_allowed' in str(ctl(u, s, **dict(a))) for a in ACT], [True] * 8)
T('без входа: закрыто', ['permission denied' in str(ctl(None, None, role='anon', **dict(a))) for a in ACT], [True] * 8)
T('сервисный ключ тоже не командует', 'ERR' in str(ctl(None, None, role='service_role', action='lock')))
T('таблицы напрямую закрыты', ['permission denied' in q('a1', '01', f'select * from app_private.{t}') for t in ('sec_blocks', 'sec_lock', 'sec_bans')], [True] * 3)
T('номера сеансов сотруднику не видны', 'permission denied' in q('b1', '11', 'select id from auth.sessions'))
T('неизвестная команда', 'bad_action' in str(ctl('a1', '01', action='drop')))
st = ctl('a1', '01'); b1 = [u for u in st['users'] if u['id'] == U('b1')][0]
T('состояние: человек, сеансы, устройство, вход', [b1['who'], len(b1['sessions']), 'iOS' in b1['sessions'][0]['device'] or 'iPhone' in b1['sessions'][0]['device'], b1['sessions'][0]['ip'], [s['me'] for u in st['users'] if u['owner'] for s in u['sessions']].count(True)], ['Перший', 2, True, '10.0.0.1', 1])
T('в состоянии нет токенов и адресов почты', any(x in json.dumps(st) for x in ('@test', 'token', 'dev11')), False)
T('истёкший сеанс не считается действующим', [psql(f"update auth.sessions set not_after = now() - interval '1 minute' where id = '{S('22')}'"), sees('b2', '22'), len([u for u in ctl('a1', '01')['users'] if u['id'] == U('b2')][0]['sessions'])], ['', NO, 1])
# 6а. свои входы: видит и закрывает сам человек
def my(uid, sid, **p):
    k = {x: p.pop(x) for x in ('fresh', 'role') if x in p}
    o = q(uid, sid, f"select public.security_my('{json.dumps(p)}')", **k)
    return o if o.startswith('ERR') else json.loads(o)
sessions(); m = my('b1', '11', fresh=False)['sessions']
T('свои входы: только свои, текущий первым и помечен', [[s['id'] for s in m], [s['me'] for s in m]], [[S('11'), S('12')], [True, False]])
T('свои входы: видно устройство, адрес, время; токенов нет', [m[0]['device'], m[0]['ip'], bool(m[0]['at'] and m[0]['seen']), sorted(m[0])], ['Safari · iPhone', '10.0.0.1', True, ['at', 'claims', 'claude', 'code', 'country', 'device', 'id', 'ip', 'me', 'new', 'seen']])
T('чужой вход закрыть нельзя, даже зная его номер', [my('b1', '11', action='end', session=S('21')), sees('b2', '21')], [{'ok': True, 'n': 0}, full])
T('вход владельца сотруднику тоже не закрыть', [my('b1', '11', action='end', session=S('02'))['n'], sees('a1', '02').split(',')[0]], [0, '1'])
T('текущий вход так не закрыть, для этого есть «Выйти»', 'own_session' in str(my('b1', '11', action='end', session=S('11'))))
T('закрыть свой телефон, пароль не нужен', [my('b1', '11', action='end', session=S('12'), fresh=False), sees('b1', '12'), sees('b1', '11')], [{'ok': True, 'n': 1}, NO, full])
T('закрытый вход сам ничего не закрывает и не видит', ['ERR' in str(my('b1', '12', **a)) for a in ({}, dict(action='end', session=S('11')), dict(action='end_others'))], [True] * 3)
T('устройство закрытого входа забыто, второе осталось', psql(f"select string_agg(id::text, ',') from app_private.sec_trusted_devices where user_id = '{U('b1')}'"), '11')
sessions(); T('закрыть все свои, кроме этого', [my('b2', '21', action='end_others')['n'], sees('b2', '21'), sees('b2', '22'), sees('b1', '11')], [1, full, NO, full])
psql(f"insert into auth.sessions(id, user_id) values ('{S('52')}','{U('b5')}')")
T('директор свои входы видит и закрывает, данные по-прежнему только смотрит', [len(my('b5', '51')['sessions']), my('b5', '51', action='end', session=S('52')), 'ERR' in q('b5', '51', "insert into public.counterparties(name) values ('x')")], [2, {'ok': True, 'n': 1}, True])
T('без входа и отключённому закрыто', ['ERR' in str(my(None, None, role='anon')), 'not_allowed' in str(my('b8', '81'))], [True, True])
T('неизвестная команда своих входов', 'bad_action' in str(my('b1', '11', action='drop')))
T('в журнале: кто и какое устройство', psql("select user_name || '|' || note from public.audit_log where action = 'sec_my_end' order by id limit 1"), 'Перший|Safari · iPhone')
# 6б. уведомления привязаны к входу
sessions(); sub = lambda u, s, e: q(u, s, "select public.chat_push_save('%s')" % json.dumps({'endpoint': 'https://push.invalid/' + e, 'keys': {'p256dh': 'a', 'auth': 'b'}}))
psql("delete from public.chat_push_subs"); [sub(*x) for x in (('b1', '11', '1'), ('b1', '12', '3'), ('b2', '21', '2'))]; psql("update public.chat_msgs set created_at = now() where id = 770")
T('уведомления: всем открытым устройствам', push(), ['1', '2', '3'])
ctl('a1', '01', action='end', session=S('12')); T('закрыли телефон: на него уведомления не идут, на второй идут', push(), ['1', '2'])
psql(f"insert into public.chat_push_subs(user_id, endpoint, p256dh, auth) values ('{U('b1')}','https://push.invalid/9','a','b')"); T('старая подписка без входа пока работает', push(), ['1', '2', '9'])
my('b1', '11', action='end_others'); T('«закрыть все, кроме этого»: старая подписка снята', push(), ['1', '2'])
sub('b1', '11', '9'); T('сайт открыли снова: подписка привязана к входу', psql("select session_id from public.chat_push_subs where endpoint like '%/9'"), S('11'))
psql(f"select vault.create_secret('{'a' * 64}', 'adonai_sec_push_key') where not exists (select 1 from vault.secrets where name = 'adonai_sec_push_key')")
own = lambda: json.loads(psql(f"select public.security_push_take((select decrypted_secret from vault.decrypted_secrets where name = 'adonai_sec_push_key'))") or 'null')
sub('a1', '01', '5'); sub('a1', '02', '6'); has_vault = isinstance(own(), dict)
if has_vault: ctl('a1', '01', action='end', session=S('02')); T('тревоги владельца: на закрытое устройство не идут', [x['endpoint'][-1] for x in own()['subs']], ['5'])
else: print('INFO | тревоги владельца: хранилища ключей в этой базе нет, проверяется текст функции'); T('тревоги владельца: вход проверяется', 'auth.sessions' in psql("select prosrc from pg_proc where proname = 'security_push_take'"))
# 7. операция, начатая до блокировки
sessions(); out = {}
def slow(): out['r'] = psql(pre('b1', '11') + f"begin; insert into public.cash_ops(desk_id, op_at, direction, amount, kind) values ('{U('d1')}', now(), 'in', 7, 'other_in'); select pg_sleep(3); commit;")
psql(f"grant insert on public.cash_ops to authenticated; create policy test_ins on public.cash_ops for insert to authenticated with check (true)")
th = threading.Thread(target=slow); th.start(); time.sleep(1.2); ctl('a1', '01', action='block', user=U('b1')); th.join()
T('деньги: начатое до блокировки не записалось', ['session_ended' in out['r'], psql("select count(*) from public.cash_ops where amount = 7")], [True, '0'])
ctl('a1', '01', action='unblock', user=U('b1')); sessions(); th = threading.Thread(target=slow); th.start(); th.join()
T('без блокировки та же операция проходит', [out['r'].startswith('ERR'), psql("select count(*) from public.cash_ops where amount = 7")], [False, '1'])
res = []; L = [threading.Thread(target=lambda: res.append(ctl('a1', '01', action='lock'))) for _ in range(4)]; [t.start() for t in L]; [t.join() for t in L]
T('четыре одинаковых нажатия сразу: сработало одно', sorted(x['n'] if isinstance(x, dict) else 9 for x in res), [0, 0, 0, 1]); ctl('a1', '01', action='unlock')
# 8. журнал и восстановление владельца
j = psql("select string_agg(distinct action, ',' order by action) from public.audit_log where action like 'sec\\_%'")
T('все действия в журнале регистрации', j, 'sec_block,sec_claude,sec_end,sec_end_all,sec_end_user,sec_lock,sec_my_end,sec_my_end_others,sec_unblock,sec_unlock')
T('в журнале кто, над кем, основание; без номеров сеансов', [psql("select user_name || '|' || note from public.audit_log where action = 'sec_block' order by id limit 1"), psql("select count(*) from public.audit_log where action like 'sec\\_%' and (note like '%f0%' or old_data is not null or new_data is not null)")], ['Владелец|Перший · телефон украли', '0'])
sessions(); rec = open(sys.argv[2]).read(); T('взломан вход владельца: восстановление без сайта', [psql(rec).startswith('ERR'), sees('a1', '01'), sees('a1', '02'), sees('b1', '11'), psql(f"select banned_until is null from auth.users where id = '{U('a1')}'")], [False, NO, NO, sees('b1', '11'), 't'])
# 9. ни одна функция сайта не обходит проверку
import re
rows = json.loads(psql("select json_agg(json_build_object('n', n.nspname || '.' || p.proname, 's', p.prosrc, 'e', n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute') and p.prorettype <> 'trigger'::regtype)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.prokind = 'f'"))
calls = {}
for x in rows: calls.setdefault(x['n'], set()).update(re.findall(r'\b((?:public|app_private)\.[a-z_][a-z0-9_]*)\s*\(', x['s']))
good = {'app_private.aal_ok', 'app_private.sec_gate'}
while True:
    add = {n for n in calls if n not in good and calls[n] & good}
    if not add: break
    good |= add
T('каждая функция, доступная сайту, проходит через проверку сеанса', sorted({x['n'] for x in rows if x['e'] and x['n'] not in good}), ['public.security_session', 'public.site_account_period'])
sessions()
psql(f"delete from auth.sessions where id = '{S('11')}'")
T('site_account_period читает только закрытые виды', q('b1', '11', 'select count(*) from public.site_account_period()'), '0')
rel = psql("select string_agg(c.relname, ',') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','v','m') and has_table_privilege('authenticated', c.oid, 'select')").split(',')
psql("set session_replication_role = replica; " + ' '.join(f"do $$ begin insert into public.{t} default values; exception when others then null; end $$;" for t in rel))
leak = [t for t in rel if q('b1', '11', f'select count(*) from public.{t}') not in ('0',) and not q('b1', '11', f'select count(*) from public.{t}').startswith('ERR')]
T(f'таблиц и видов {len(rel)}: закрытый сеанс не читает ни одной', leak, [])
psql(f"insert into auth.sessions(id, user_id) values ('{S('05')}', '{U('a1')}'); insert into app_private.sec_trusted_sessions(session_id, user_id) values ('{S('05')}', '{U('a1')}')"); T('оставляем одного заблокированным для проверки отката', ctl('a1', '05', action='block', user=U('b2'))['n'], 1)
print(f'Итог: не прошло {bad}'); sys.exit(1 if bad else 0)
