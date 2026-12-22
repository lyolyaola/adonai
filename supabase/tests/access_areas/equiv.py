#!/usr/bin/env python3
"""Сравнение «было/станет» для настоящих 4 пользователей (поля прав как в рабочей базе, данные выдуманные):
каждая функция сайта и каждая таблица/вид — до миграции (adeq_old) и после неё с переносом fill_users.sql (adeq_new).
Ошибка (код 1), если после переноса кто-то получает больше, чем было."""
import json, sys, psycopg2
# кто сравнивается: id и короткое имя — в real_users.json рядом (закрытая папка проекта, не в открытом репозитории)
import os
USERS = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'real_users.json')))
SAMPLE = {'jsonb': json.dumps({'from': '2026-12-01', 'to': '2026-12-31', 'id': 7001, 'desk': '00000000-0000-0000-0000-00000000d001', 'kind': 'main'}),
          'json': '{}', 'bigint': '7001', 'integer': '2026', 'uuid': '00000000-0000-0000-0000-00000000d001', 'text': 'zzz', 'date': '2026-12-01', 'boolean': 'false', 'numeric': '1'}
SKIP = {'app_set_title', 'app_set_lang', 'set_my_photo', 'app_home_save', 'app_home_charts_save', 'app_activity_ping', 'app_log_login', 'app_log_auth'}

def run(db, uids=None):
    cx = psycopg2.connect(host='localhost', user='postgres', password='test', dbname=db); cur = cx.cursor()
    print('база', db, flush=True)
    cur.execute("""select p.proname, coalesce(array_agg(format_type(t, null) order by o) filter (where t is not null), '{}')
      from pg_proc p left join lateral unnest(p.proargtypes::oid[]) with ordinality u(t, o) on true
      where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute') group by p.oid, p.proname""")
    funcs = cur.fetchall()
    cur.execute("""select c.oid::regclass::text from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'public' and c.relkind in ('r','v','m') and has_table_privilege('authenticated', c.oid, 'select')""")
    rels = [r[0] for r in cur.fetchall()]
    res = {}
    for uid in (uids or USERS):
        for name, types in funcs:
            if name in SKIP or name.startswith('access_'):
                continue
            cur.execute('begin')
            cur.execute("set local statement_timeout = '3s'")
            cur.execute("select set_config('request.jwt.claims', %s, true), set_config('role', 'authenticated', true)", (json.dumps({'sub': uid, 'role': 'authenticated'}),))
            try:
                cur.execute(f"select public.{name}({', '.join(f'%s::{t}' for t in types)})", [SAMPLE.get(t, None) for t in types])
                res[(uid, 'f:' + name)] = 'ok'
            except psycopg2.Error as e:
                res[(uid, 'f:' + name)] = 'denied' if e.pgcode == '42501' or 'not_allowed' in str(e) or 'owner_only' in str(e) else 'err'
            cx.rollback()
        for r in rels:
            cur.execute('begin')
            cur.execute("set local statement_timeout = '3s'")
            cur.execute("select set_config('request.jwt.claims', %s, true), set_config('role', 'authenticated', true)", (json.dumps({'sub': uid, 'role': 'authenticated'}),))
            try:
                cur.execute(f"select count(*) from {r}"); res[(uid, 't:' + r)] = cur.fetchone()[0]
            except psycopg2.Error:
                res[(uid, 't:' + r)] = -1
            cx.rollback()
    return res

from concurrent.futures import ProcessPoolExecutor
with ProcessPoolExecutor(8) as ex:
    jobs = {(db, u): ex.submit(run, db, [u]) for db in ('adeq_old', 'adeq_new') for u in USERS}
    old, new = {}, {}
    for (db, u), f in jobs.items():
        (old if db == 'adeq_old' else new).update(f.result())
# новые виды заменяют закрытые таблицы: сравниваем с тем, что человек видел в таблице раньше
REPLACED = {'t:public.site_cp_accounts': 't:public.counterparty_accounts', 't:public.site_spend_requests': 't:public.spend_requests',
            't:site_cp_accounts': 't:counterparty_accounts', 't:site_spend_requests': 't:spend_requests'}
# таблицы самой карточки прав: в старой схеме их нет; что в них видно, проверяет run.py (свои строки или «Пользователи»)
NEW_ONLY = {'t:access_areas', 't:user_access', 't:user_scope', 't:public.access_areas', 't:public.user_access', 't:public.user_scope'}
for (u, w) in list(new):
    if w in REPLACED:
        old[(u, w)] = old.get((u, REPLACED[w]), -1)
    if w in NEW_ONLY:
        new.pop((u, w)); old.pop((u, w), None)
wider, narrower = [], []
for k in sorted(set(old) | set(new)):
    o, n = old.get(k), new.get(k)
    if k[1].startswith('f:'):
        if o in ('denied', None) and n == 'ok': wider.append((k, o, n))
        elif o == 'ok' and n == 'denied': narrower.append((k, o, n))
    else:
        o = -1 if o is None else o; n = -1 if n is None else n
        if n > o: wider.append((k, o, n))
        elif n < o: narrower.append((k, o, n))
print('Стало шире (не должно быть):')
for (u, w), o, n in wider: print(f'  ✗ {USERS[u]}: {w[2:]} было {o}, стало {n}')
print('Стало уже:')
for (u, w), o, n in narrower: print(f'  - {USERS[u]}: {w[2:]} было {o}, стало {n}')
print(f'\nИтого: шире {len(wider)}, уже {len(narrower)}')
sys.exit(1 if wider else 0)
