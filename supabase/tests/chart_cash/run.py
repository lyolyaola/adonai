#!/usr/bin/env python3
"""Касса в графиках и Donai: python3 run.py <новая база> [шаблон]. Люди, организации, кассы и суммы выдуманы. FAIL -> код 1."""
import json, os, subprocess, sys
DB, TPL = sys.argv[1], (sys.argv + ['dkbase'])[2]; H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; bad = n = 0
def T(name, got, want=True):
    global bad, n; n += 1; ok = got == want; bad += not ok; print(f"{'PASS' if ok else 'FAIL'} | {name}" + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
def sql(q, db=DB, f=None):
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db] + (['-f', f] if f else []), input=None if f else q, text=True, capture_output=True)
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip()
sig = "select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid) || (select string_agg(x::text, ',' order by x::text) from unnest(coalesce(p.proacl, acldefault('f', p.proowner))) x), '' order by p.oid::regprocedure::text collate \"C\")) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.prokind = 'f'"
M, B = f'{R}/migrations/20261231_chart_cash.sql', f'{R}/ops/chart_cash/rollback.sql'
T('новая база', sql(f'create database {DB} template {TPL}', 'postgres'), '')
u = lambda x: f'00000000-0000-0000-0000-0000000000{x}'
A, C, K1, K2 = u('ca').replace('0000000000ca', '00000000ca01'), u('ca').replace('0000000000ca', '00000000ca02'), u('d1'), u('d2')
# a1 владелец; d9 директор: всё видит, ничего не меняет; d8 директор одной организации; c1 кассир одной кассы; c2 без права на тексты; c3 без номеров счетов; f1 без кассы; e1 отключён
P = {'a1': ('owner', 'active'), 'd9': ('member', 'active'), 'd8': ('member', 'active'), 'c1': ('member', 'active'), 'c2': ('member', 'active'), 'c3': ('member', 'active'), 'f1': ('member', 'active'), 'e1': ('member', 'disabled')}
AR = {'d9': "select a from unnest(array['cash.journal','bank.journal','spend.all','data.free_text','data.iban_full','acc.reports']) a", 'd8': "select a from unnest(array['cash.journal','data.free_text','data.iban_full']) a", 'c1': "select a from unnest(array['cash.journal','data.free_text','data.iban_full']) a",
      'c2': "select 'cash.journal' a", 'c3': "select a from unnest(array['cash.journal','data.free_text']) a", 'f1': "select 'bank.journal' a", 'e1': "select 'cash.journal' a"}
SC = {'d9': [('company', '*'), ('desk', '*'), ('warehouse', '*')], 'd8': [('company', A), ('desk', '*')], 'c1': [('company', '*'), ('desk', K1)], 'c2': [('company', '*'), ('desk', '*')], 'c3': [('company', '*'), ('desk', '*')], 'f1': [('company', '*'), ('desk', '*')], 'e1': [('company', '*'), ('desk', '*')]}
seed = ["set session_replication_role = replica"]
for k, (role, st) in P.items():
    seed.append(f"insert into auth.users(id, email, email_confirmed_at) values ('{u(k)}', '{k}@test.invalid', now())")
    seed.append(f"insert into public.app_users(user_id, role, full_name, status, email, sections, lang, is_director) values ('{u(k)}', '{role}', 'Людина {k}', '{st}', '{k}@test.invalid', '{{}}', 'ru', {str(k in ('d9', 'd8')).lower()})")
for k, a in AR.items(): seed.append(f"insert into public.user_access(user_id, area, can_view, can_edit) select '{u(k)}', a, true, false from ({a}) z")
for k, l in SC.items(): seed += [f"insert into public.user_scope(user_id, kind, ref) values ('{u(k)}', '{a}', '{b}')" for a, b in l]
seed.append(f"insert into public.bank_companies(id, tax_id, name, active, token_secret_name, token_status) values ('{A}', '44444441', 'ТОВ Альфа', true, 't1', 'нет токена'), ('{C}', '44444442', 'ТОВ Бета', true, 't2', 'нет токена')")
seed.append(f"insert into public.cash_desks(id, name, currency, balance, balance_at, active, created_at, kind, is_main) select x.id::uuid, x.nm, x.cur, 0, now() - interval '100 days', true, now(), 'main', false from (values ('{K1}', 'Каса Перша', 'UAH'), ('{K2}', 'Каса Друга', 'UAH'), ('{u('d3')}', 'Каса Валютна', 'EUR')) x(id, nm, cur)")
OPS = [  # касса, дней назад, час, направление, вид, сумма, контрагент, организация, кто внёс, отменён, назначение
 (K1, 0, 12, 'in', 'buyer', 100, 'Покупець Один', A, 'Касир А', 0, 'за молоко'), (K1, 1, 12, 'in', 'buyer', 200, 'Покупець Два', C, 'Касир А', 0, 'рахунок UA213223130000026007233566001'),
 (K2, 1, 12, 'in', 'retail', 400, 'Точка', A, 'Касир Б', 0, 'виручка'), (K2, 2, 12, 'out', 'supplier', 50, 'Постачальник', C, 'Касир Б', 0, 'оплата'),
 (K1, 2, 12, 'out', 'to_desk', 1000, 'Каса Друга', None, 'Касир А', 0, 'переміщення'), (K2, 2, 12, 'in', 'from_desk', 1000, 'Каса Перша', None, 'Касир Б', 0, 'переміщення'),
 (K1, 1, 12, 'in', 'buyer', 7777, 'Скасований', A, 'Касир А', 1, 'помилка'), (u('d3'), 1, 12, 'in', 'buyer', 9, 'Євро', A, 'Касир А', 0, 'євро'),
 (K1, 20, 0.5, 'in', 'buyer', 30, 'Опівночі', None, 'Касир А', 0, 'без організації'), (K1, 6, 23.9, 'in', 'buyer', 3, 'Край', A, 'Касир А', 0, 'край періоду'), (K1, 7, 23.9, 'in', 'buyer', 5, 'За краєм', A, 'Касир А', 0, 'за краєм')]
for i, (k, dd, h, dr, kd, am, cp, co, who, x, pu) in enumerate(OPS, 1):
    seed.append(f"insert into public.cash_ops(id, doc_no, desk_id, op_at, direction, kind, amount, counterparty_name, company_id, entered_by_name, cancelled_at, purpose) overriding system value values ({i}, {i}, '{k}', ((now() at time zone 'Europe/Kyiv')::date - {dd} + make_interval(mins => {int(h * 60)})) at time zone 'Europe/Kyiv', '{dr}', '{kd}', {am}, '{cp}', {'null' if not co else repr(co)}, '{who}', {'now()' if x else 'null'}, '{pu}')")
r = sql(';\n'.join(seed)); 
T('выдуманные люди, кассы и ордера', r, '')
def as_(k, q): return sql((f"set request.jwt.claims = '{{\"sub\":\"{u(k)}\",\"role\":\"authenticated\",\"aal\":\"aal2\"}}'; set request.jwt.claim.sub = '{u(k)}'; set role authenticated;\n" if k != 'anon' else 'set role anon;\n') + q)
def qry(k, **q):
    r = as_(k, "select public.app_chart_query($q$" + json.dumps(q, ensure_ascii=False) + "$q$::jsonb)"); return r if r.startswith('ERR') else json.loads(r.split('\n')[-1])
def cash(k, **q): return qry(k, **{'dataset': 'cash', 'period': '7d', 'measures': ['income', 'expense', 'net'], **q})
v = lambda r: r['rows'][0]['v'] if isinstance(r, dict) and r.get('rows') else r
rows = lambda r: {x['k']: x['v'] for x in r['rows'] or []} if isinstance(r, dict) else r
DENY = lambda r: isinstance(r, str) and 'not_allowed' in r
def jr(k, fr=6, **p):
    q = {'from': sql(f"select (now() at time zone 'Europe/Kyiv')::date - {fr}"), 'to': sql("select (now() at time zone 'Europe/Kyiv')::date"), **p}
    r = as_(k, "select (public.cash_journal($q$" + json.dumps(q) + "$q$::jsonb))->'totals'"); return r if r.startswith('ERR') else json.loads(r.split('\n')[-1])

# 0. Как сейчас на сайте
T('до исправления: отказ у директора и даже у владельца', ['permission denied' in str(cash(k)) for k in ('a1', 'd9', 'c1')], [True] * 3)
was = sql(sig); acl = sql("select string_agg(relname || relacl::text, ' ' order by relname) from pg_class where relname in ('cash_ops','cash_desks','counterparties','bank_companies')"); data = "select md5(string_agg(o::text, '|' order by id)) from public.cash_ops o"; d0 = sql(data)
other = lambda: [qry('d9', dataset=x, period='30d') for x in ('ops', 'requests', 'balances', 'kpi', 'waterfall', 'forecast', 'limits')]
o0 = other()
T('миграция ставится дважды', [sql('', f=M), sql('', f=M)], ['', ''])
T('таблицы закрыты, как были; права и данные те же', [sql("select string_agg(relname || relacl::text, ' ' order by relname) from pg_class where relname in ('cash_ops','cash_desks','counterparties','bank_companies')") == acl, sql(data) == d0, 'permission denied' in as_('d9', 'select count(*) from public.cash_ops')], [True] * 3)
T('остальные наборы Donai отвечают как раньше и без отказа', [other() == o0, [x for x in o0 if isinstance(x, str)]], [True, []])

# 1. Кто что видит. Сверка с журналом кассы
for k, w in {'a1': [703, 50, 653], 'd9': [703, 50, 653], 'd8': [503, 0, 503], 'c1': [303, 0, 303], 'c2': [703, 50, 653], 'c3': [703, 50, 653]}.items():
    T(f'{k}: приход, расход, разница', v(cash(k)), w)
    j = jr(k); eur = 0 if k == 'c1' else 9; T(f'{k}: то же, что в журнале кассы (валютная касса отдельно)', [j['income'] - eur, j['expense']], w[:2])
T('директор и владелец видят одно и то же', cash('a1', x='desk') == cash('d9', x='desk'))
T('без права на кассу, отключённый, без входа: отказ, а не ноль', [DENY(cash('f1')), DENY(cash('e1')), 'permission denied' in str(cash('anon'))], [True] * 3)
sql(f"set session_replication_role = replica; delete from public.user_access where user_id = '{u('c2')}' and area = 'cash.journal'")
T('право забрали: отказ сразу', DENY(cash('c2'))); sql(f"set session_replication_role = replica; insert into public.user_access(user_id, area, can_view, can_edit) values ('{u('c2')}', 'cash.journal', true, false)")
sql(f"set session_replication_role = replica; delete from public.user_scope where user_id = '{u('c1')}' and kind = 'desk'")
T('кассу забрали: записей нет', [cash('c1')['found'], v(cash('c1'))], [0, [0, 0, 0]]); sql(f"set session_replication_role = replica; insert into public.user_scope(user_id, kind, ref) values ('{u('c1')}', 'desk', '{K1}')")
T('прямой вызов внутренней функции даёт только свою кассу', as_('c1', f"select string_agg(distinct desk, ',') from app_private.chart_cash_rows(current_date - 30, current_date + 1)").split('\n')[-1], 'Каса Перша')
T('прямой вызов без права и без входа', [DENY(as_('f1', "select count(*) from app_private.chart_cash_rows(current_date - 30, current_date)")), 'permission denied' in as_('anon', "select count(*) from app_private.chart_cash_rows(current_date - 30, current_date)")], [True, True])

# 2. Отборы и разрезы
T('по кассам', rows(cash('d9', x='desk')), {'Каса Друга': [400, 50, 350], 'Каса Перша': [303, 0, 303]})
T('по дням: сумма дней равна итогу, дней 7', [len(cash('d9', x='day')['rows']), sum(r['v'][0] for r in cash('d9', x='day')['rows'])], [7, 703])
T('по организациям', rows(cash('d9', x='company', measures=['income'])), {'ТОВ Альфа': [503], 'ТОВ Бета': [200]})
T('ордер без организации виден строкой «—»', rows(cash('d9', x='company', measures=['income'], period='30d')).get('—'), [30])
T('отбор по организации: название и код', [v(cash('d9', filters={'company': 'Бета'})), v(cash('d9', filters={'company': '44444442'}))], [[200, 50, 150]] * 2)
T('отборы: касса, кто внёс, контрагент, приход, от суммы', [v(cash('d9', filters=f))[0] for f in ({'desk': 'Перша'}, {'person': 'Касир Б'}, {'counterparty': 'Два'}, {'direction': 'in'}, {'min_amount': 200})], [303, 400, 200, 703, 600])
T('переводы между кассами: по умолчанию нет, вместе, только они', [v(cash('d9')), v(cash('d9', filters={'internal': 'include'})), v(cash('d9', filters={'internal': 'only'}))], [[703, 50, 653], [1703, 1050, 653], [1000, 1000, 0]])
T('отменённый ордер и валютная касса не входят', [x in json.dumps(cash('d9', x='counterparty', top=50), ensure_ascii=False) for x in ('Скасований', 'Євро')], [False, False])
T('полночь по Киеву: крайний день входит, предыдущий нет', [x in json.dumps(cash('d9', x='counterparty', top=50), ensure_ascii=False) for x in ('Край', 'За краєм')], [True, False])
T('сравнение с прошлым периодом', cash('d9', x='desk', compare=True, measures=['income'])['prev']['v'], {'Каса Перша': 5})
T('линии по кассам', cash('d9', x='day', split='desk', measures=['income'])['series'], ['Каса Друга', 'Каса Перша'])
e = cash('d9', **{'from': '2020-01-01', 'to': '2020-01-07', 'x': 'day'}); T('пустой период: found = 0, видно, что записей нет', [e['found'], cash('d9')['found'], cash('d9', filters={'desk': 'немає такої'})['found']], [0, 5, 0])
T('период в ответе', [cash('d9')[x] for x in ('from', 'to')], [sql("select (now() at time zone 'Europe/Kyiv')::date - 6"), sql("select (now() at time zone 'Europe/Kyiv')::date")])

# 3. Тексты назначений и номера счетов
T('поиск по назначению: с правом находит, без права отказ', [v(cash('d9', filters={'purpose': 'молоко'}))[0], DENY(cash('c2', filters={'purpose': 'молоко'}))], [100, True])
T('полный номер счёта не угадать поиском без права на номера', [v(cash('d9', filters={'purpose': '26007233566001'}))[0], cash('c3', filters={'purpose': '26007233566001'})['found']], [200, 0])
T('назначение без права пустое, с маской без номера', [as_('c2', "select count(purpose) from app_private.chart_cash_rows(current_date - 30, current_date + 1)").split('\n')[-1], '26007233' in as_('c3', "select string_agg(purpose, ' ') from app_private.chart_cash_rows(current_date - 30, current_date + 1)")], ['0', False])
T('подстановка в отборе остаётся текстом', cash('d9', filters={'desk': "x' or 1=1 --"})['found'], 0)
T('неизвестный разрез и показатель отклоняются', ['bad x' in cash('d9', x='amount'), 'bad measure' in cash('d9', measures=['drop'])], [True, True])
T('чтение данных не меняет', sql(data) == d0)

# 4. Скорость на 65 тысячах ордеров и откат
T('много ордеров внесено', sql(f"set session_replication_role = replica; insert into public.cash_ops(id, doc_no, desk_id, op_at, direction, kind, amount, counterparty_name, company_id, entered_by_name, purpose) overriding system value select 1000 + g, 1000 + g, (case g % 2 when 0 then '{K1}' else '{K2}' end)::uuid, now() - interval '400 days' + g * interval '8 minutes', case g % 3 when 0 then 'out' else 'in' end, case g % 3 when 0 then 'supplier' else 'buyer' end, 10, 'Покупець ' || g % 300, '{A}', 'Касир', 'оплата ' || g from generate_series(1, 65000) g; analyze public.cash_ops"), '')
import time; t = time.time(); r = cash('d9', x='month', period='12m'); s = time.time() - t; T('год по месяцам быстрее 3 секунд', [s < 3, r['found'] > 50000], [True, True]); print(f'     год: {s:.2f} с', flush=True)
T('откат возвращает прежние функции', [sql('', f=B), sql(sig) == was], ['', True])
T('после отката таблицы закрыты', 'permission denied' in as_('d9', 'select count(*) from public.cash_ops'))
print(f'\nИтого: {n - bad} из {n}'); sys.exit(bool(bad))
