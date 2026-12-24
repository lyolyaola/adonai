"""Инспектор снаружи: настоящая Edge Function, вход GoTrue и REST стенда. Что проверяющий может с ключом и чего не может."""
import os, sys, concurrent.futures as cf, urllib.request, urllib.error; H = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, H)
from qalib import *; from common import *
A, ANON, SRV = os.environ['QA_API'], os.environ['QA_ANON_KEY'], os.environ['QA_SERVICE_KEY']; D = 'postgres'
def http(m, path, h=None, b=None):
    q = urllib.request.Request(A + path, None if b is None else json.dumps(b).encode(), {'Content-Type': 'application/json', **(h or {})}, method=m)
    try: r = urllib.request.urlopen(q, timeout=40)
    except urllib.error.HTTPError as e: r = e
    t = r.read().decode(); return r.status, t, {k.lower(): v for k, v in r.headers.items()}
F = '/functions/v1/inspector'
def token(u):
    pw = os.urandom(12).hex() + 'A1'; http('PUT', f'/auth/v1/admin/users/{U(u)}', {'apikey': SRV, 'Authorization': 'Bearer ' + SRV}, {'password': pw})
    return json.loads(http('POST', '/auth/v1/token?grant_type=password', {'apikey': ANON}, {'email': u + '@test.invalid', 'password': pw})[1])['access_token']
own, cash = token('a1'), token('c1'); usr = lambda t: {'apikey': ANON, 'Authorization': 'Bearer ' + t}
ctl = lambda t, **p: http('POST', '/rest/v1/rpc/inspector_access', usr(t), {'p': p})
g = lambda k, m='GET', p='', b=None: http(m, F + p, {'x-adonai-inspector': k}, b)
fresh = lambda: psql(D, 'delete from app_private.inspector_state; delete from app_private.inspector_calls;')
load(D, H + '/seed.sql')
K = json.loads(ctl(own, action='on')[1])['key']
s, t, h = g(K); j = json.loads(t)
T('с ключом: 200, только согласованные поля, лишнего нет', [s, sorted(paths(j) - ALLOWED), leaks(t)], [200, [], []])
T('счётчики те же, что в проверке базы', [j['complete'], j['bank']['orgs'], j['bank']['gaps']['missing_statements']['n'], j['cash']['onec_orders_not_loaded'], j['milk']['mismatches']['open'], j['backup']['status'], j['jobs']['failures_26h']], [True, 2, 1, 2, 5, 'error', 1])
T('ответ не кешируется, чужим сайтам не открыт', [h.get('cache-control'), h.get('access-control-allow-origin')], ['no-store', None])
T('запись, удаление, тело запроса: отказ', [g(K, m, b={'x': 1})[0] for m in ('POST', 'PUT', 'PATCH', 'DELETE')], [405] * 4)
T('параметры, поля, фильтры, страницы: отказ', [g(K, p=p)[0] for p in ('?select=*', '?table=app_users', '?limit=1000&offset=1', '?p_key=' + K)], [400] * 4)
T('другой адрес внутри функции: отказ', [g(K, p=p)[0] for p in ('/app_users', '/report/1', '/%2e%2e/rest', '//')], [404] * 4)
T('без ключа, чужой ключ, ключ сайта, вход владельца, служебный ключ вместо ключа: отказ', [http('GET', F)[0]] + [g(k)[0] for k in ('0' * 64, ANON, own, SRV, "' or 1=1", K[:-1])] + [http('GET', F, usr(own))[0]], [401] * 8)
T('отказы одинаковые и без подробностей', {g(k)[1] for k in ('0' * 64, 'x', K[:-1])}, {'{"error":"no_access"}'})
hs = [{'apikey': K}, {'apikey': ANON, 'Authorization': 'Bearer ' + K}, {'x-adonai-inspector': K, 'apikey': ANON}]
tabs = ('app_users', 'bank_transactions', 'bank_companies', 'counterparties', 'cash_ops', 'onec_raw', 'audit_log')
o = [http('GET', f'/rest/v1/{x}?select=*', q) for x in tabs for q in hs]
T('этим ключом настоящие таблицы не читаются', [sorted({x[0] for x in o} - {401, 403, 404}), [x[1] for x in o if leaks(x[1])]], [[], []])
o = [http(m, f'/rest/v1/{x}?id=not.is.null', q, None if m == 'DELETE' else {'name': 'x'}) for m, x in (('POST', 'counterparties'), ('PATCH', 'bank_companies'), ('DELETE', 'cash_ops')) for q in hs]
T('этим ключом ничего не записать и не удалить', sorted({x[0] for x in o} - {401, 403, 404}), [])
o = [http('POST', f'/rest/v1/rpc/{x}', q, b) for x, b in (('spend_send_to_bank', {'p_id': 1}), ('bank_refresh_now', {}), ('security_overview', {'p': {}}), ('app_audit_list', {'p': {}}), ('inspector_access', {'p': {'action': 'on'}}), ('inspector_report', {'p_key': K}), ('backup_report', {'p': {'status': 'ok', 'run_id': '1'}})) for q in hs]
T('платёж, обновление банка, журналы, управление доступом этим ключом не вызываются', sorted({x[0] for x in o} - {401, 403, 404}), [])
o = [http(m, p, q) for m, p in (('GET', '/auth/v1/admin/users'), ('GET', '/auth/v1/user'), ('GET', '/storage/v1/bucket'), ('GET', '/storage/v1/object/chat-files/x')) for q in hs[:2]]
T('пользователи и файлы этим ключом закрыты', [x[0] for x in o if x[0] < 400], [])
o = [http('POST', '/rest/v1/rpc/inspector_report', q, {'p_key': K})[0] for q in ({'apikey': ANON}, usr(cash), usr(own))]
T('в обход функции, через API базы: без входа, кассир, владелец не проходят даже с верным ключом', [x in (401, 403, 404) for x in o], [True] * 3)
T('кассир и человек без входа доступом не управляют', [ctl(cash, action=a)[0] in (401, 403) for a in ('state', 'on', 'off')] + [http('POST', '/rest/v1/rpc/inspector_access', {'apikey': ANON}, {'p': {'action': 'on'}})[0] in (401, 403, 404)], [True] * 4)
fresh()
with cf.ThreadPoolExecutor(20) as p: c = [x[0] for x in p.map(lambda _: g(K), range(25))]
T('25 запросов сразу: не больше 10 ответов в минуту, остальным 429, сбоев нет', [0 < c.count(200) <= 20, c.count(429) >= 5, set(c) <= {200, 429}], [True] * 3)
fresh(); psql(D, 'alter function app_private.inspector_build() rename to inspector_build_x'); s, t, _ = g(K); psql(D, 'alter function app_private.inspector_build_x() rename to inspector_build')
T('сбой внутри базы: 503 без подробностей', [s, t], [503, '{"error":"unavailable"}'])
o = psql(D, "select pg_get_functiondef('app_private.inspector_build()'::regprocedure)"); slow = lambda s: psql(D, o.replace('\nbegin\n', f'\nbegin\n  perform pg_sleep({s});\n', 1)); fresh(); slow(9); s = g(K)[0]; psql(D, o)
T('долгий расчёт (9 с) успевает: у функции свой предел 25 с, а не общие 8', [s, 'pg_sleep' in psql(D, "select pg_get_functiondef('app_private.inspector_build()'::regprocedure)")], [200, False])
fresh(); a = g(K)[0]; off = ctl(own, action='off')[0]; b = g(K)
T('владелец выключил: следующий же запрос получает отказ', [a, off, b[0], b[1]], [200, 200, 401, '{"error":"no_access"}'])
K2 = json.loads(ctl(own, action='on', days=1)[1])['key']; a = g(K2)[0]; psql(D, "update app_private.inspector_key set created_at = now() - interval '2 days', expires_at = now() - interval '1 second' where revoked_at is null")
T('срок вышел: отказ', [a, g(K2)[0]], [200, 401]); ctl(own, action='off'); fresh()
done()
