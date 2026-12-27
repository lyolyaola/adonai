#!/usr/bin/env python3
"""Три вида утренних писем в одной очереди: python3 run.py <новая база> [шаблон]. Шаблон: устройство базы с письмами заводу (20261227070000).
Люди, организации и вопросы выдуманы, почта — заглушка в памяти. FAIL -> код 1."""
import json, os, subprocess, sys
DB, TPL = sys.argv[1], (sys.argv + ['mnbase'])[2]; H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; bad = 0
def T(n, got, want=True):
    global bad; ok = got == want; bad += not ok; print(f"{'PASS' if ok else 'FAIL'} | {n}" + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
def sql(q, db=DB, f=None):
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db] + (['-f', f] if f else []), input=None if f else q, text=True, capture_output=True)
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip()
sig = "select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid) || (select string_agg(x::text, ',' order by x::text) from unnest(coalesce(p.proacl, acldefault('f', p.proowner))) x), '' order by p.oid::regprocedure::text collate \"C\")) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.prokind = 'f'"
con = "select string_agg(conname || pg_get_constraintdef(oid), '|' order by conname) from pg_constraint where conrelid = 'app_private.digest_outbox'::regclass"
T('новая база', sql(f'create database {DB} template {TPL}', 'postgres'), '')
if sql("select to_regclass('app_private.milk_note_settings') is null") == 't': T('установлены письма заводу', sql('', f=f'{R}/migrations/20261227070000_milk_notes.sql'), '')
if sql("select to_regprocedure('public.buh_audit_overview(jsonb)') is null") == 't': T('установлен аудит', sql('', f=f'{R}/migrations/20261227121500_buh_audit.sql'), '')
if sql("select to_regclass('public.buh_accountants') is null") == 't':
    for f in ('20261227161000_buh_accountants_digest', '20261227180000_buh_accountants_rights_scopes', '20261227182000_buh_remove_hardcoded_emails'): T('установлена ' + f, sql('', f=f'{R}/migrations/{f}.sql'), '')
U = lambda x: f"'00000000-0000-0000-0000-0000000000{x}'"
A, B = "'00000000-0000-0000-0000-00000000ca01'", "'00000000-0000-0000-0000-00000000ca02'"; TO = 'zavod@test.invalid'
D0 = sql("select (now() at time zone 'Europe/Kyiv')::date")
def at(t='08:05', d=0): return sql(f"select (date '{D0}' + {d} + time '{t}') at time zone 'Europe/Kyiv'")
def day(d=0): return sql(f"select date '{D0}' + {d}")
P = ['a1', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9']   # a1 владелец; b1 бухгалтер со всеми организациями; b2 одна организация и только банк; остальные — кому письма нет
T('выдуманные люди, вопросы и молоко', sql(f"""set session_replication_role = replica;
insert into auth.users(id, email, email_confirmed_at) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, x || '@test.invalid', now() from unnest(array{P}) x;
insert into public.app_users(user_id, role, full_name, status, email, sections, lang) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, case x when 'a1' then 'owner' else 'member' end, 'Людина ' || x, case x when 'b3' then 'pending' when 'b4' then 'disabled' else 'active' end, x || '@test.invalid', '{{}}', 'ru' from unnest(array{P}) x;
update auth.users set email_confirmed_at = null where id = {U('b5')};
insert into public.user_access(user_id, area, can_view, can_edit) select {U('b1')}, a, true, false from unnest(array['acc.ledger','bank.journal','bank.recon','salary.sheet','cash.journal']) a;
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, 'bank.journal', true, false from unnest(array['b2','b3','b4','b5','b6','b7','b9']) x;
insert into public.user_scope(user_id, kind, ref) values ({U('b1')},'company','*'),({U('b1')},'desk','*'),({U('b2')},'company',{A});
insert into public.user_scope(user_id, kind, ref) select ('00000000-0000-0000-0000-0000000000' || x)::uuid, 'company', '*' from unnest(array['b3','b4','b5','b6','b7','b8','b9']) x;
insert into public.bank_companies(id, tax_id, name, active, token_secret_name, token_status, tax_group, accountant_email) values ({A},'44444441','ТОВ Альфа',true,'t1','нет токена',null,'b1@test.invalid'),({B},'44444442','ТОВ Бета',true,'t2','нет токена',null,'b1@test.invalid');
insert into public.buh_accountants(email, full_name, scope_label, user_id, digest_enabled) select x || '@test.invalid', 'Людина ' || x, 'ТОВ', ('00000000-0000-0000-0000-0000000000' || x)::uuid, x <> 'b7' from unnest(array['b1','b2','b3','b4','b5','b6','b7','b8','b9']) x;
insert into public.buh_accountants(email, full_name, scope_label) values ('nologin@test.invalid', 'Без входа', 'ФОП');
update public.app_users set email = 'inshyi@test.invalid' where user_id = {U('b6')};
insert into app_private.digest_prefs(user_id, enabled) values ({U('b9')}, false);
insert into public.employees(full_name, dept) values ('ТАЄМНИЙ Працівник','т');
insert into public.buh_audit_issues(issue_key, month, company_id, company_name, category, title, detail, assignee_email, auto_detected) select 'fop_tax:т:' || x || y.n, to_char(now(),'YYYY-MM'), y.c::uuid, y.n, 'Налоги', 'Питання ' || x || ' ' || y.n, '', x || '@test.invalid', false
  from unnest(array['b2','b3','b4','b5','b6','b7','b8','b9','nologin']) x, (values ({A},'Альфа'),({B},'Бета')) y(c, n);
insert into public.buh_audit_issues(issue_key, month, category, title, assignee_email, auto_detected) values ('payroll_4df:т', to_char(now(),'YYYY-MM'), 'Кадры', 'Зарплата b2', 'b2@test.invalid', false);
update app_private.digest_settings set mail_user = 'firma@test.invalid', site = 'https://site.invalid/adonai/', send_url = 'http://127.0.0.1:9/digest', enabled = true, only_users = null where id = 1;
insert into app_private.milk_check_state(id, ran_at, onec_docs, onec_last_at, onec_last_day, src_rows, src_last_day, entry_rows, skipped, incomplete) values (1, now(), 5, now(), '{D0}', 5, '{D0}', 0, false, 0) on conflict (id) do update set ran_at = now(), onec_last_at = now(), skipped = false;
update app_private.milk_sync set mode = 'auto', err = null, seen_at = now(); update app_private.milk_sync_tab set hold = null, live_digest = ok_digest;
insert into app_private.milk_check(key, partner_name, day, docs, c_kg, c_sum, t_kg, t_sum, t_src, kind, sig, status, updated_at) values ('k1','Постачальник',date '{D0}' - 3,'Т-1',100,1100,100,1000,'таблица','вес','s1','open', now() - interval '40 hours');
update app_private.milk_note_settings set enabled = true, mail_to = '{TO}', from_day = date '{D0}' - 30 where id = 1"""), '')
prep = lambda t='08:05', d=0: sql(f"select app_private.digest_prepare('{at(t, d)}')")
box = lambda w="true": sql(f"select coalesce(string_agg(kind || ':' || coalesce(right(user_id::text, 2), '-') || ':' || status || coalesce(':' || reason, ''), ' ' order by kind, user_id), '') from app_private.digest_outbox where {w}")
def send(t='08:06', d=0, mode=''):
    r = subprocess.run(['node', R + '/tests/digest/send.mjs', DB, at(t, d), mode], capture_output=True, text=True)
    return json.loads(r.stdout) if r.returncode == 0 and r.stdout else {'code': r.returncode, 'err': r.stderr[-300:], 'box': []}
def clean(): sql("truncate app_private.digest_outbox cascade; update app_private.digest_settings set enabled = true, only_users = null, daily_limit = 50; update app_private.milk_note_settings set enabled = true, last_err = null where id = 1; update public.buh_accountants set last_digest_at = null, last_digest_status = ''"); sql("truncate app_private.digest_faults")
claim = lambda e: json.loads(sql(f"set role service_role; select public.buh_srv_digest_claim('{e}@test.invalid')").split('\n')[-1])
mails = lambda s: {m['to'][:2] + ('A' if 'аудит' in m['subject'] else ''): m for m in s['box']}

# 0. Как было в v213: одна запись аудита останавливает все три вида
e = prep(); T('до исправления: очередь отвергает письмо аудита, и не готовится ничего', ['digest_outbox_kind' in e, box()], [True, ''])
sql(f"insert into app_private.digest_outbox(user_id, day, addr_hash, rights_hash, status) values ({U('a1')}, '2026-12-01', 'x', 'x', 'sent'); insert into app_private.digest_outbox(kind, day, addr_hash, rights_hash, status) values ('milk', '2026-12-01', 'x', '', 'sent')")
was, cwas, rows = sql(sig), sql(con), sql('select md5(string_agg(o::text, chr(10) order by id)) from app_private.digest_outbox o'); M = f'{R}/migrations/20261227190000_digest_three_kinds.sql'
T('миграция дважды, прежние строки очереди те же', [sql('', f=M), sql('', f=M), sql('select md5(string_agg(o::text, chr(10) order by id)) from app_private.digest_outbox o') == rows], ['', '', True])
T('миграция не ставит писем и не меняет рассылку, права и назначения', [box("day > '2026-12-01'"), sql('select enabled from app_private.digest_settings'), sql('select count(*) from public.user_access'), sql('select count(*) from public.buh_accountants where digest_enabled')], ['', 't', '12', '9'])

# 1. Все три вида сразу
clean(); n = prep(); ex = 'buh_audit:b1:queued buh_audit:b2:queued'
T('аудит: в очереди только двое с входом и правами', box("kind = 'buh_audit'"), ex)
T('рядом стоят замечания заводу и сводки', [box("kind = 'milk'"), sql("select count(*) > 0 from app_private.digest_outbox where kind = 'digest'")], ['milk:-:queued', 't'])
T('повтор подготовки ничего не удваивает', [prep('08:15'), prep('09:05'), sql('select count(*) = count(distinct (kind, user_id, day)) + 0 from app_private.digest_outbox')], ['0', '0', 't'])
s = send(); L = mails(s); T('отправитель разобрал все три вида, каждому одно письмо', [TO in [m['to'] for m in s['box']], 'b1A' in L, 'b2A' in L, s['out']['failed'], len(s['box']) == len({(m['to'], m['subject']) for m in s['box']})], [True, True, True, 0, True])
T('кому письма аудита нет: без входа, ожидает, отключён, почта не подтверждена, другая почта, рассылка выключена, без прав, отписан', [k for k in L if k.endswith('A') and k not in ('b1A', 'b2A')] + [m['to'] for m in s['box'] if m['to'][:2] in ('no', 'in')], [])
T('причина у каждого своя', [sql(f'select app_private.buh_audit_block({U(x)})') for x in ('b1', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8', 'b9')] + [sql('select app_private.buh_audit_block(null)')], ['', 'not_active', 'not_active', 'email_unconfirmed', 'email_mismatch', 'unsubscribed', 'no_rights', 'unsubscribed', 'not_active'])
T('бухгалтер всех организаций видит обе и зарплату', [x in L['b1A']['text'] for x in ('ТОВ Альфа', 'ТОВ Бета', 'ІПН')], [True] * 3)
T('бухгалтер одной организации: своя есть, чужой и общей зарплаты нет', [x in L['b2A']['text'] for x in ('Питання b2 Альфа', 'Бета', 'Зарплата')], [True, False, False])
T('статус дошёл до назначения', sql("select last_digest_status from public.buh_accountants where email = 'b1@test.invalid'"), 'sent')
T('повторный отправитель: ни одного второго письма', send('08:20')['box'], [])
T('в очереди и журнале нет адресов', [w for w in ('@', 'Питання', 'zavod') if w in sql('select string_agg(o::text, chr(10)) from app_private.digest_outbox o') + sql('select string_agg(e::text, chr(10)) from app_private.digest_events e')], [])
prep('08:05', 1); T('на другой день сводка за сегодня не вытеснена вчерашним письмом аудита', sql(f"select string_agg(kind || day, ' ' order by day, kind) from app_private.digest_outbox where user_id = {U('b1')}"), f'digest{day(-1)} buh_audit{day()} digest{day()} buh_audit{day(1)}')

# 2. Перемены между подготовкой и отправкой
def change(q, back):
    clean(); prep(); sql(q); s = send(); sql(back); return mails(s)
v = change(f"update public.app_users set status = 'disabled' where user_id = {U('b1')}", f"update public.app_users set status = 'active' where user_id = {U('b1')}"); T('доступ отключили: письма нет', ['b1A' in v, 'b2A' in v, box("kind = 'buh_audit' and user_id = " + U('b1'))], [False, True, 'buh_audit:b1:skipped:not_active'])
v = change(f"delete from public.user_scope where user_id = {U('b1')} and kind = 'company'; insert into public.user_scope(user_id, kind, ref) values ({U('b1')}, 'company', {A})", f"update public.user_scope set ref = '*' where user_id = {U('b1')} and kind = 'company'")
T('оставили одну организацию: письмо пересчитано, вторая и общие вопросы исчезли', [x in v['b1A']['text'] for x in ('ТОВ Альфа', 'ТОВ Бета', 'ІПН')] + [sql(f"select count(*) from app_private.digest_events e join app_private.digest_outbox o on o.id = e.outbox_id where o.kind = 'buh_audit' and o.user_id = {U('b1')} and ev = 'rights_changed'")], [True, False, False, '1'])
v = change(f"delete from public.user_access where user_id = {U('b2')}", f"insert into public.user_access(user_id, area, can_view, can_edit) values ({U('b2')}, 'bank.journal', true, false)"); T('права забрали совсем: письма нет', ['b2A' in v, box("kind = 'buh_audit' and user_id = " + U('b2'))], [False, 'buh_audit:b2:skipped:no_rights'])
v = change(f"update public.app_users set email = 'new@test.invalid' where user_id = {U('b1')}; update auth.users set email = 'new@test.invalid' where id = {U('b1')}; update public.buh_accountants set email = 'new@test.invalid' where email = 'b1@test.invalid'",
  f"update public.app_users set email = 'b1@test.invalid' where user_id = {U('b1')}; update auth.users set email = 'b1@test.invalid' where id = {U('b1')}; update public.buh_accountants set email = 'b1@test.invalid' where email = 'new@test.invalid'")
T('почта сменилась после подготовки: ни на старую, ни на новую', [k for k in v if k[:2] in ('b1', 'ne')] + [box("kind = 'buh_audit' and user_id = " + U('b1'))], ['buh_audit:b1:skipped:address_changed'])
v = change("update public.buh_audit_issues set status = 'verified' where assignee_email = 'b2@test.invalid'", "update public.buh_audit_issues set status = 'open' where assignee_email = 'b2@test.invalid'"); T('вопросы закрыли: пустое письмо не уходит', ['b2A' in v, box("kind = 'buh_audit' and user_id = " + U('b2'))], [False, 'buh_audit:b2:skipped:empty'])
clean(); sql(f"update app_private.digest_settings set only_users = array[{U('a1')}]::uuid[]"); prep(); T('пробный круг: бухгалтеров в списке нет — писем аудита нет', [box("kind = 'buh_audit'"), sql(f"select app_private.buh_audit_block({U('b1')})")], ['', 'not_in_pilot'])
clean(); sql('update app_private.digest_settings set enabled = false'); prep(); T('рассылка выключена: аудит и сводка молчат, замечания заводу идут своим выключателем', box(), 'milk:-:queued')
clean(); prep('07:55'); a = box(); prep('12:01'); T('вне времени 08:00–12:00 очередь не создаётся', [a, box()], ['', ''])
clean(); prep(); send('12:05'); T('не успели до 12:00: не догоняем', sql("select count(*) from app_private.digest_outbox where status = 'queued'"), '0')

# 3. Сбой одного вида не мешает другим
BR = {'milk': ('app_private.milk_note_prepare(timestamptz)', 'app_private.milk_note_next(timestamptz)'), 'buh_audit': ('app_private.buh_audit_issues_sync(text)', 'app_private.buh_audit_mail_make(text,timestamptz,uuid)'), 'digest': ('app_private.dg_rights_hash(uuid)', 'app_private.digest_data(uuid,date,timestamptz)')}
def broken(f, act):
    d = sql(f"select pg_get_functiondef('{f}'::regprocedure)"); h, _, _ = d.partition('AS $function$'); lang = 'LANGUAGE sql' in h
    sql(h.replace('LANGUAGE sql', 'LANGUAGE plpgsql') + "AS $function$ begin raise exception 'сбой b1@test.invalid'; end $function$"); r = act(); x = sql(d); assert not x.startswith('ERR'), x; return r
for k in ('milk', 'buh_audit'):
    clean(); r = broken(BR[k][0], prep); T(f'{k}: сбой подготовки — остальные два вида готовы', [r.startswith('ERR'), sorted(set(sql('select distinct kind from app_private.digest_outbox').split())), sql('select kind || step || n from app_private.digest_faults')], [False, sorted({'milk', 'buh_audit', 'digest'} - {k}), f'{k}prepare1'])
    prep('08:15'); T(f'{k}: сбой прошёл — письмо встаёт в очередь в то же утро', sql(f"select count(*) > 0 from app_private.digest_outbox where kind = '{k}'"), 't')
clean(); r = broken('app_private.digest_block(uuid)', prep); T('сбой общей проверки прав: замечания заводу всё равно готовы, ошибки наружу нет', [r.startswith('ERR'), box()], [False, 'milk:-:queued'])
for k in ('milk', 'buh_audit', 'digest'):
    clean(); prep(); s = broken(BR[k][1], send); got = {'milk' if m['to'] == TO else 'buh_audit' if 'аудит' in m['subject'] else 'digest' for m in s['box']}
    T(f'{k}: сбой при сборке письма — остальные ушли', [got, sql('select distinct kind || step from app_private.digest_faults')], [{'milk', 'buh_audit', 'digest'} - {k}, k + 'letter'])
T('в записи о сбое нет ни адреса, ни текста ошибки', [w for w in ('@', 'сбой') if w in sql('select string_agg(f::text, chr(10)) from app_private.digest_faults f')], [])
def rpc(u, q): return sql(f"set role authenticated; select set_config('request.jwt.claims', json_build_object('sub', {U(u)}, 'role', 'authenticated')::text, false), set_config('request.jwt.claim.sub', {U(u)}, false); {q}").split('\n')[-1]
st = json.loads(rpc('a1', 'select public.digest_status()')); T('владелец видит, какой вид сегодня сбоил; сотруднику закрыто', [st['faults'], 'not_allowed' in rpc('b1', 'select public.digest_status()')], [['digest'], True])
clean(); prep(); sql("update public.buh_accountants set last_digest_status = 'x'"); st = json.loads(rpc('a1', 'select public.digest_status()')); T('статус сводки не путается с письмом аудита', next(r['day'] for r in st['rows'] if r['id'] == U('b1').strip("'")), day(-1))

# 4. Итоги отправки
clean(); prep(); s = send(mode='temp'); T('временный отказ почты: письма ждут повтора', sql("select count(*) from app_private.digest_outbox where kind = 'buh_audit' and status = 'queued' and tries = 1"), '2'); s = send('08:40'); T('повтор: по одному письму', sorted(k for k in mails(s) if k.endswith('A')), ['b1A', 'b2A'])
i = sql(f"select id from app_private.digest_outbox where kind = 'buh_audit' and user_id = {U('b1')}"); pid = sql(f"select provider_id from app_private.digest_outbox where id = {i}")
T('письмо бухгалтеру вернулось: завод не выключен, на этот адрес больше не пишем', [sql(f"select app_private.digest_delivery('{pid}', 'bounced')"), sql('select enabled from app_private.milk_note_settings'), sql(f"select app_private.buh_audit_block({U('b1')})"), sql("select last_digest_status from public.buh_accountants where email = 'b1@test.invalid'")], ['bounced', 't', 'bounced', 'bounced'])
sql(f"update app_private.digest_prefs set bad_addr = null where user_id = {U('b1')}"); pid = sql("select provider_id from app_private.digest_outbox where kind = 'milk'"); T('письмо заводу вернулось: выключены только письма заводу', [sql(f"select app_private.digest_delivery('{pid}', 'bounced')"), sql('select enabled from app_private.milk_note_settings'), sql('select enabled from app_private.digest_settings')], ['bounced', 'f', 't'])
clean(); prep(); ps = [subprocess.Popen(['node', R + '/tests/digest/send.mjs', DB, at('08:06')], stdout=subprocess.PIPE, text=True) for _ in range(3)]; bx = sum((json.loads(p.communicate()[0])['box'] for p in ps), []); T('три отправителя сразу: дублей нет', [len(bx) == len({(m['to'], m['subject']) for m in bx}), sum('аудит' in m['subject'] for m in bx)], [True, 2])

# 5. Кнопка «Отправить на почту сейчас»
clean(); c = claim('b1'); T('кнопка: письмо выдано один раз, второе нажатие — «уже»', [c['to'], 'ТОВ Бета' in c['mail']['text'], claim('b1')], ['b1@test.invalid', True, {'skip': 'already'}])
sql(f"set role service_role; select public.digest_send_result({c['id']}, 'sent', 'p')"); prep(); T('после кнопки утренняя рассылка второго не ставит', box(f"kind = 'buh_audit' and user_id = {U('b1')}"), 'buh_audit:b1:sent')
T('кнопка не обходит проверки: без входа, ожидает, без прав, чужой адрес', [claim(x) for x in ('nologin', 'b3', 'b8', 'nikto')], [{'skip': x} for x in ('not_active', 'not_active', 'no_rights', 'not_active')])
clean(); c = claim('b2'); sql(f"set role service_role; select public.digest_send_result({c['id']}, 'wait', null, 'login')"); T('пароль не подошёл: попытка не потрачена, позже можно ещё раз', [sql('select status || tries from app_private.digest_outbox'), claim('b2')['to']], ['queued0', 'b2@test.invalid'])
clean(); sql('update app_private.digest_settings set enabled = false'); T('рассылка выключена: кнопка не шлёт', [claim('b1'), sql("set role service_role; select public.buh_srv_mail_build('b1@test.invalid') is null")], [{'skip': 'off'}, 't']); sql('update app_private.digest_settings set enabled = true')
T('прежний способ кнопки тоже закрыт для тех, кому нельзя', [sql("set role service_role; select public.buh_srv_digest_targets()"), sql("set role service_role; select public.buh_srv_mail_build('nologin@test.invalid') is null"), sql("set role service_role; select public.buh_srv_mail_build('b8@test.invalid') is null")], ['["b1@test.invalid", "b2@test.invalid"]', 't', 't'])
pv = json.loads(rpc('a1', "select public.buh_audit_mail_preview('{\"email\":\"nologin@test.invalid\"}')")); T('предпросмотр на сайте у владельца прежний', [pv['n'], 'Питання nologin Бета' in pv['text']], [2, True])
fs = ["public.buh_srv_digest_claim('b1@test.invalid')", "public.buh_srv_digest_targets()", "public.buh_srv_mail_build('b1@test.invalid')", f"app_private.buh_audit_block({U('b1')})", "app_private.buh_audit_take(1, now())", "app_private.buh_audit_mail_make('b1@test.invalid', now(), null)", "app_private.digest_fault('a','b','c', now())", 'app_private.digest_prepare()']
T('служебные функции закрыты вошедшим и без входа', [rpc(u, 'select ' + f).startswith('ERR') for u in ('a1', 'b1') for f in fs] + [sql('set role anon; select ' + f).startswith('ERR') for f in fs], [True] * 24)

# 6. Кнопка: сама функция buh-team против выдуманной почты
r = subprocess.run(['node', '--no-warnings', '--experimental-strip-types', H + '/edge.mjs', DB], capture_output=True, text=True); print(r.stdout.strip()); bad += r.stdout.count('FAIL |') + (r.returncode != 0 or 'PASS |' not in r.stdout)
if r.returncode: print('FAIL | функция buh-team | ' + r.stderr[-600:])

# 7. Откат
RB = f'{R}/ops/digest_kinds/rollback.sql'; clean(); prep(); T('откат не идёт при включённой рассылке и при письмах аудита в очереди', ['выключить' in sql('', f=RB), sql('update app_private.digest_settings set enabled = false'), 'письма аудита' in sql('', f=RB)], [True, '', True])
clean(); sql('update app_private.digest_settings set enabled = false'); T('откат: функции, права и правила очереди ровно прежние', [sql('', f=RB), sql(sig) == was, sql(con) == cwas], ['', True, True])
T('после отката ставится снова', [sql('', f=M), sql('update app_private.digest_settings set enabled = true'), prep().startswith('ERR'), box("kind = 'buh_audit'")], ['', '', False, ex])
sys.exit(1 if bad else 0)
