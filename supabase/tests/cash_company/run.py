#!/usr/bin/env python3
"""Касса по организациям у помощника и в графиках: python3 run.py <новая база> [шаблон]. Шаблон без 20261231_cash_z_ai (её ставит сам набор). Данные выдуманы. FAIL -> код 1."""
import json, os, subprocess, sys
DB, TPL = sys.argv[1], (sys.argv + ['cashtpl'])[2]; H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; bad = n = 0
def T(name, got, want=True):
    global bad, n; n += 1; ok = got == want; bad += not ok; print(f"{'PASS' if ok else 'FAIL'} | {name}" + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
def sql(q, db=DB, f=None):
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db] + (['-f', f] if f else []), input=None if f else q, text=True, capture_output=True)
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip()
sig = "select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid) || (select string_agg(x::text, ',' order by x::text) from unnest(coalesce(p.proacl, acldefault('f', p.proowner))) x), '' order by p.oid::regprocedure::text collate \"C\")) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.prokind = 'f'"
T('новая база', sql(f'create database {DB} template {TPL}', 'postgres'), '')
if sql("select to_regprocedure('app_private.cash_chart_rows(date,date,text)') is null") == 't': T('установлена v226', sql('', f=f'{R}/migrations/20261231_cash_z_ai.sql'), '')
u = lambda x: f'00000000-0000-0000-0000-0000000000{x}'
A, C, K1, K2 = '00000000-0000-0000-0000-00000000ca01', '00000000-0000-0000-0000-00000000ca02', u('d1'), u('d2')
# a1 владелец; d9 директор; b2 бухгалтер одной организации; c1 кассир одной кассы; f1 без кассы; e1 отключён
P = {'a1': ('owner', 'active', 0), 'd9': ('member', 'active', 1), 'b2': ('member', 'active', 0), 'c1': ('member', 'active', 0), 'f1': ('member', 'active', 0), 'e1': ('member', 'disabled', 0)}
AR = {'d9': 'cash.journal', 'b2': 'cash.journal', 'c1': 'cash.journal', 'f1': 'bank.journal', 'e1': 'cash.journal'}
SC = {'d9': [('company', '*'), ('desk', '*')], 'b2': [('company', A), ('desk', '*')], 'c1': [('company', '*'), ('desk', K1)], 'f1': [('company', '*'), ('desk', '*')], 'e1': [('company', '*'), ('desk', '*')]}
s = ['set session_replication_role = replica']
for k, (role, st, d) in P.items():
    s.append(f"insert into auth.users(id, email, email_confirmed_at) values ('{u(k)}', '{k}@test.invalid', now())")
    s.append(f"insert into public.app_users(user_id, role, full_name, status, email, sections, lang, is_director) values ('{u(k)}', '{role}', 'Людина {k}', '{st}', '{k}@test.invalid', '{{}}', 'ru', {str(bool(d)).lower()})")
s += [f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{u(k)}', '{a}', true, false)" for k, a in AR.items()]
s += [f"insert into public.user_scope(user_id, kind, ref) values ('{u(k)}', '{a}', '{b}')" for k, l in SC.items() for a, b in l]
s.append(f"insert into public.bank_companies(id, tax_id, name, active, token_secret_name, token_status) values ('{A}', '44444441', 'ТОВ Альфа', true, 't1', 'нет токена'), ('{C}', '44444442', 'ТОВ Бета', true, 't2', 'нет токена')")
s.append(f"insert into public.cash_desks(id, name, currency, balance, balance_at, active, created_at, kind, is_main) values ('{K1}', 'Каса Перша', 'UAH', 0, now() - interval '100 days', true, now(), 'main', false), ('{K2}', 'Каса Друга', 'UAH', 0, now() - interval '100 days', true, now(), 'main', false)")
OPS = [(K1, 'in', 'buyer', 100, A, 0), (K1, 'in', 'buyer', 200, C, 0), (K2, 'in', 'retail', 400, A, 0), (K2, 'out', 'supplier', 50, C, 0), (K1, 'in', 'buyer', 30, None, 0), (K1, 'in', 'buyer', 7777, A, 1), (K1, 'out', 'to_desk', 1000, A, 0)]
for i, (k, dr, kd, am, co, x) in enumerate(OPS, 1):
    s.append(f"insert into public.cash_ops(id, doc_no, desk_id, op_at, direction, kind, amount, counterparty_name, company_id, entered_by_name, cancelled_at, purpose) overriding system value values ({i}, {i}, '{k}', now() - interval '1 day', '{dr}', '{kd}', {am}, 'Хтось {i}', {'null' if not co else repr(co)}, 'Касир', {'now()' if x else 'null'}, '')")
T('выдуманные люди, кассы и ордера', sql(';\n'.join(s)), '')
def q(k, **a):
    a = {'dataset': 'cash', 'period': '7d', 'measures': ['income', 'expense'], **a}
    r = sql((f"set request.jwt.claims = '{{\"sub\":\"{u(k)}\",\"role\":\"authenticated\",\"aal\":\"aal2\"}}'; set request.jwt.claim.sub = '{u(k)}'; set role authenticated;\n" if k != 'anon' else 'set role anon;\n') + "select public.app_chart_query($q$" + json.dumps(a, ensure_ascii=False) + "$q$::jsonb)")
    return r if r.startswith('ERR') else json.loads(r.split('\n')[-1])
v = lambda r: r['rows'][0]['v'] if isinstance(r, dict) and r['rows'] else r
rows = lambda r: {x['k']: x['v'] for x in r['rows'] or []} if isinstance(r, dict) else r
co = lambda x: {'company': x}
T('до исправления: отбор по организации молча даёт всё', [v(q('a1')), v(q('a1', filters=co('Бета'))), v(q('a1', filters=co('Немає такої')))], [[730, 50]] * 3)
was = sql(sig); plain = [q(k, x=x) for k in ('a1', 'd9', 'b2', 'c1') for x in (None, 'desk', 'day', 'counterparty', 'internal')]; M = f'{R}/migrations/20261231_cash_z_company.sql'
T('миграция ставится дважды', [sql('', f=M), sql('', f=M)], ['', '']); now = sql(sig)
T('без отбора по организации все ответы прежние', [q(k, x=x) for k in ('a1', 'd9', 'b2', 'c1') for x in (None, 'desk', 'day', 'counterparty', 'internal')] == plain)
T('отбор: часть названия, код, несуществующая', [v(q('a1', filters=co(x))) for x in ('Альфа', 'Бета', '44444442', 'Немає такої')], [[500, 0], [200, 50], [200, 50], [0, 0]])
T('разрез по организациям, ордер без организации строкой «—»', rows(q('d9', x='company')), {'ТОВ Альфа': [500, 0], 'ТОВ Бета': [200, 50], '—': [30, 0]})
T('сумма организаций равна итогу', [sum(r[i] for r in rows(q('d9', x='company')).values()) for i in (0, 1)], v(q('d9')))
T('вместе с кассой и перемещениями', [v(q('a1', filters={'company': 'Альфа', 'desk': 'Перша'})), v(q('a1', filters={'company': 'Альфа', 'internal': 'include'}))], [[100, 0], [500, 1000]])
T('столбики: дни с разбивкой по организациям', q('a1', x='day', split='company', measures=['income'])['series'], ['ТОВ Альфа', 'ТОВ Бета', '—'])
T('бухгалтер одной организации: чужой нет ни в разрезе, ни отбором', [rows(q('b2', x='company')), v(q('b2', filters=co('Бета')))], [{'ТОВ Альфа': [500, 0], '—': [30, 0]}, [0, 0]])
T('кассир одной кассы: только она', rows(q('c1', x='company', measures=['income'])), {'ТОВ Альфа': [100], 'ТОВ Бета': [200], '—': [30]})
T('без кассы, отключённый, без входа: отказ', ['not_allowed' in str(q('f1', x='company')), 'not_allowed' in str(q('e1', x='company')), 'permission denied' in str(q('anon', x='company'))], [True] * 3)
T('подстановка остаётся текстом', v(q('a1', filters=co("x' or 1=1 --"))), [0, 0])
T('ожидаемое с отбором по организации: понятная ошибка, а не сумма по всем', 'no company filter' in str(q('a1', dataset='cash_plan', measures=['plan'], period='today', filters=co('Альфа'))))
B = f'{R}/ops/cash_company/rollback.sql'; T('откат возвращает прежние функции, второй откат отказывается', [sql('', f=B), sql(sig) == was, 'нет снимка' in sql('', f=B)], ['', True, True])
T('после отката ставится снова', [sql('', f=M), sql(sig) == now], ['', True])
print(f'\nИтого: {n - bad} из {n}'); sys.exit(bool(bad))
