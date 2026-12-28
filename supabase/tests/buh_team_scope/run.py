#!/usr/bin/env python3
"""«Бухгалтеры и решения»: каждый видит своё. python3 run.py <новая база> [шаблон]. Шаблон: устройство базы рабочей базы: сначала digest_three_kinds, потом buh_coach_checklist.
Люди, организации и вопросы выдуманы. FAIL -> код 1."""
import json, os, subprocess, sys
DB, TPL = sys.argv[1], (sys.argv + ['tsbase2'])[2]; H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; bad = n = 0
def T(name, got, want=True):
    global bad, n; n += 1; ok = got == want; bad += not ok; print(f"{'PASS' if ok else 'FAIL'} | {name}" + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
def sql(q, db=DB, f=None):
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db] + (['-f', f] if f else []), input=None if f else q, text=True, capture_output=True)
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip()
sig = "select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid) || (select string_agg(x::text, ',' order by x::text) from unnest(coalesce(p.proacl, acldefault('f', p.proowner))) x), '' order by p.oid::regprocedure::text collate \"C\")) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.prokind = 'f'"
M, B = f'{R}/migrations/20261228120000_buh_team_scope.sql', f'{R}/ops/buh_team_scope/rollback.sql'
T('новая база', sql(f'create database {DB} template {TPL}', 'postgres'), '')
if sql("select position('v_hint' in pg_get_functiondef('app_private.buh_audit_mail_build(text,timestamptz)'::regprocedure)) = 0") == 't' or sql("select position('checklist_done' in pg_get_functiondef('public.buh_audit_team_get(jsonb)'::regprocedure)) = 0") == 't': T('установлены подсказки (v212)', sql('', f=f'{R}/migrations/20261227210000_buh_coach_checklist.sql'), '')
u = lambda x: f'00000000-0000-0000-0000-0000000000{x}'
A, C = '00000000-0000-0000-0000-00000000ca01', '00000000-0000-0000-0000-00000000ca02'
# a1 владелец; a2 администратор; b1 только банк, все организации; b2 бухгалтер одной организации; b3 бухгалтер двух; r1 правит правила, одна организация; d1 директор; d2 директор с отметкой «пользователи»; e1 отключён; f1 без прав; g1 бухгалтерия без организаций
P = {'a1': ('owner', 'active', 0), 'a2': ('member', 'active', 0), 'b1': ('member', 'active', 0), 'b2': ('member', 'active', 0), 'b3': ('member', 'active', 0), 'c1': ('member', 'active', 0), 'd1': ('member', 'active', 1), 'd2': ('member', 'active', 1), 'e1': ('member', 'disabled', 0), 'f1': ('member', 'active', 0), 'f2': ('member', 'active', 0)}
AR = {'a2': [('sys.users', 1), ('acc.ledger', 0)], 'b1': [('bank.journal', 0)], 'b2': [('acc.ledger', 0), ('acc.reports', 0)], 'b3': [('acc.ledger', 0)], 'c1': [('acc.rules', 1)], 'd1': [('acc.ledger', 0), ('acc.reports', 0)], 'd2': [('acc.ledger', 0), ('sys.users', 1)], 'e1': [('acc.ledger', 0)], 'f1': [('cash.journal', 0)], 'f2': [('acc.ledger', 0)]}
SC = {'a2': ['*'], 'b1': ['*'], 'b2': [A], 'b3': [A, C], 'c1': [A], 'd1': ['*'], 'd2': [A], 'e1': ['*'], 'f1': ['*']}
seed = ['set session_replication_role = replica']
for k, (role, st, d) in P.items():
    seed.append(f"insert into auth.users(id, email, email_confirmed_at) values ('{u(k)}', '{k}@test.invalid', now())")
    seed.append(f"insert into public.app_users(user_id, role, full_name, status, email, sections, lang, is_director) values ('{u(k)}', '{role}', 'Людина {k}', '{st}', '{k}@test.invalid', '{{}}', 'ru', {str(bool(d)).lower()})")
seed += [f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{u(k)}', '{a}', true, {str(bool(e)).lower()})" for k, l in AR.items() for a, e in l]
seed += [f"insert into public.user_scope(user_id, kind, ref) values ('{u(k)}', 'company', '{r}')" for k, l in SC.items() for r in l]
seed.append(f"insert into public.bank_companies(id, tax_id, name, active, token_secret_name, token_status, accountant_email) values ('{A}', '44444441', 'ТОВ Альфа', true, 't1', 'нет токена', 'b2@test.invalid'), ('{C}', '44444442', 'ТОВ Бета', true, 't2', 'нет токена', 'b3@test.invalid')")
seed.append("delete from public.buh_accountants")
seed.append(f"insert into public.buh_accountants(email, full_name, scope_label, user_id, digest_enabled) values ('b2@test.invalid', 'Людина b2', 'ТОВ', '{u('b2')}', true), ('b3@test.invalid', 'Людина b3', 'ФОП', '{u('b3')}', true)")
seed.append("insert into public.buh_audit_issues(issue_key, month, company_id, company_name, category, title, assignee_email, auto_detected) values " + ', '.join(f"('fop_tax:т:{i}', to_char(now(), 'YYYY-MM'), {repr(c) if c else 'null'}, '{nm}', 'Налоги', '{t}', '{e}@test.invalid', false)" for i, (c, nm, t, e) in enumerate([(A, 'ТОВ Альфа', 'Альфа b2', 'b2'), (C, 'ТОВ Бета', 'Бета b3', 'b3'), (A, 'ТОВ Альфа', 'Альфа b3', 'b3'), (None, '', 'Общий b3', 'b3')])))
seed.append("update app_private.digest_settings set mail_user = 'firma@test.invalid' where id = 1")
T('выдуманные люди, организации и вопросы', sql(';\n'.join(seed)), '')
def as_(k, q): return sql((f"set request.jwt.claims = '{{\"sub\":\"{u(k)}\",\"role\":\"authenticated\",\"aal\":\"aal2\"}}'; set request.jwt.claim.sub = '{u(k)}'; set role authenticated;\n" if k != 'anon' else 'set role anon;\n') + q)
def team(k):
    r = as_(k, "select public.buh_audit_team_get('{}'::jsonb)"); return r if r.startswith('ERR') else json.loads(r.split('\n')[-1])
def mail(k, e): 
    r = as_(k, f"select public.buh_audit_mail_preview('{{\"email\":\"{e}@test.invalid\"}}'::jsonb)"); return r if r.startswith('ERR') else json.loads(r.split('\n')[-1])
MINE = ('Альфа b2', 'Бета b3', 'Альфа b3', 'Общий b3')
def see(k):   # бухгалтеры, организации, вопросы (только выдуманные выше), видны ли настройки почты
    r = team(k)
    return r if isinstance(r, str) else [''.join(sorted(a['email'][:2] for a in r['accountants'])), ''.join(sorted({'ТОВ Альфа': 'А', 'ТОВ Бета': 'Б'}.get(c['name'], '?') for c in r['companies'])), sorted(i['title'] for i in r['issues'] if i['title'] in MINE), r['mail_cfg'] is not None]
DENY = lambda r: isinstance(r, str) and 'not_allowed' in r
stamp = lambda: sql("select md5(coalesce(string_agg(i::text, '|' order by id), '')) from public.buh_audit_issues i")
ALL = ['b2b3', 'АБ', sorted(MINE), True]
rights = "select md5((select string_agg(a::text, '|' order by a::text) from public.user_access a) || (select string_agg(s::text, '|' order by s::text) from public.user_scope s))"

T('до исправления: человек с одним банком видит всех и настройки почты, бухгалтер открывает чужое письмо', [see('b1')[0], see('b1')[1], see('b1')[3], mail('b2', 'b3').get('email')], ['b2b3', 'АБ', True, 'b3@test.invalid'])
s0 = stamp(); team('b1'); T('до исправления: просмотр записывает вопросы', stamp() != s0)
sql("delete from public.buh_audit_issues where title not in ('" + "','".join(MINE) + "')"); was, acc = sql(sig), sql(rights); acl = sql("select string_agg(proacl::text, ' ' order by proname) from pg_proc where proname in ('buh_audit_team_get','buh_audit_mail_preview')")
T('миграция ставится', sql('', f=M), ''); now = sql(sig); T('повторный запуск ничего не меняет', [sql('', f=M), sql(sig) == now, now != was], ['', True, True])
T('права людей и права на вызов прежние', [sql(rights) == acc, sql("select string_agg(proacl::text, ' ' order by proname) from pg_proc where proname in ('buh_audit_team_get','buh_audit_mail_preview')") == acl], [True, True])

s1 = stamp()
for k, w in {'b1': ['', 'АБ', [], False], 'b2': ['b2', 'А', ['Альфа b2'], False], 'b3': ['b3', 'АБ', ['Альфа b3', 'Бета b3', 'Общий b3'], False], 'c1': ['', 'А', ['Альфа b2', 'Альфа b3'], False], 'd1': ['', 'АБ', [], False], 'd2': ['', 'А', [], False], 'f2': ['', '', [], False]}.items():
    T({'b1': 'только банк', 'b2': 'бухгалтер одной организации', 'b3': 'бухгалтер двух организаций', 'c1': 'правит правила одной организации', 'd1': 'директор', 'd2': 'директор с отметкой «пользователи», одна организация', 'f2': 'бухгалтерия без организаций'}[k] + ': только своё', see(k), w)
T('просмотр этих людей ничего не записал', stamp() == s1)
T('без прав и отключённый: отказ', [DENY(team('f1')), DENY(team('e1'))], [True, True]); T('без входа: вызов закрыт', 'permission denied' in str(team('anon')))
T('владелец видит всё', see('a1'), ALL); T('администратор видит всё', see('a2'), ALL); T('у владельца вопросы обновляются, как раньше', stamp() != s1)
T('чужое письмо не открыть', [DENY(mail(k, e)) for k, e in (('b2', 'b3'), ('b3', 'b2'), ('c1', 'b2'), ('d1', 'b2'), ('d2', 'b2'), ('f2', 'b2'), ('e1', 'b2'), ('f1', 'b2'), ('b1', 'b2'))], [True] * 9)
T('своё письмо открывается', [mail('b2', 'b2').get('email'), mail('b3', 'B3').get('email')], ['b2@test.invalid', 'b3@test.invalid'])
T('владелец и администратор открывают любое', [mail(k, e).get('email') for k in ('a1', 'a2') for e in ('b2', 'b3')], ['b2@test.invalid', 'b3@test.invalid'] * 2)
T('несуществующий адрес у владельца: не найдено; у бухгалтера: отказ', [mail('a1', 'zz'), DENY(mail('b2', 'zz'))], [{'error': 'not_found'}, True]); T('письмо без входа закрыто', 'permission denied' in str(mail('anon', 'b2')))
sql(f"set session_replication_role = replica; delete from public.user_scope where user_id = '{u('b2')}'"); T('организацию забрали: её нет сразу', see('b2')[1], '')
T('откат возвращает прежние функции', [sql('', f=B), sql(sig) == was], ['', True]); T('второй откат отказывается, а не портит', 'нет снимка' in sql('', f=B)); T('после отката можно поставить снова', [sql('', f=M), sql(sig) == now], ['', True])
sql("do $$ begin execute replace(pg_get_functiondef('public.buh_audit_team_get(jsonb)'::regprocedure), 'where s.id = 1 and v_can_manage;', 'where s.id = 1 ;'); end $$"); sql("delete from app_private.fn_snapshot where tag = 'buh_team_scope_20261228'"); x = sql(sig)
T('незнакомый текст функции: миграция останавливается и ничего не меняет', ['нужно ровно одно' in sql('', f=M), sql(sig) == x], [True, True])
# база остаётся исправленной: по ней идёт browser.mjs
sql("do $$ begin execute replace(pg_get_functiondef('public.buh_audit_team_get(jsonb)'::regprocedure), 'where s.id = 1 ;', 'where s.id = 1 and v_can_manage;'); end $$")
sql(f"set session_replication_role = replica; insert into public.user_scope(user_id, kind, ref) values ('{u('b2')}', 'company', '{A}')")
T('для браузера: миграция на месте', [sql('', f=M), sql(sig) == now, see('b2')], ['', True, ['b2', 'А', ['Альфа b2'], False]])
print(f'\nИтого: {n - bad} из {n}'); sys.exit(bool(bad))
