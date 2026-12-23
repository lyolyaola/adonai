#!/usr/bin/env python3
"""Проверка прав через настоящий вход: локальный Supabase (GoTrue выдаёт сессию по паролю, PostgREST проверяет её),
устройство рабочей базы + миграции, данные выдуманные. Запросы идут тем же путём, что у сайта: /auth/v1/token и /rest/v1.
Любая ошибка -> код выхода 1. Перед запуском: ./sb_build.sh <миграции> (см. README)."""
import json, re, subprocess, sys, urllib.request, urllib.error

API = 'http://127.0.0.1:54321'
# ключи локального стенда (стандартные демонстрационные ключи Supabase CLI, не рабочие)
ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
SERVICE = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'
PW = 'Test12345'
U = {k: '00000000-0000-0000-0000-0000000000' + k for k in ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']}
MAIL = {'a1': 'owner', 'a2': 'admin', 'a3': 'cash', 'a4': 'dir', 'a5': 'empty', 'a6': 'blocked', 'a7': 'narrow', 'a8': 'admin2', 'a9': 'docs'}
C1, C2 = '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-00000000c002'
D1, D2 = '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002'
PERIOD = {'from': '2026-12-01', 'to': '2026-12-31'}
V, E = {'view': True}, {'view': True, 'edit': True}
FULL_IBAN = re.compile(r'UA\d{27}')
results = []


def ok(group, name, cond, detail=''):
    results.append((group, name, bool(cond), '' if cond else str(detail)[:300]))


def http(method, path, body=None, token=None, key=ANON, headers=None):
    h = {'apikey': key, 'Content-Type': 'application/json'}
    if token:
        h['Authorization'] = 'Bearer ' + token
    h.update(headers or {})
    req = urllib.request.Request(API + path, data=None if body is None else json.dumps(body).encode(), method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read().decode()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, raw


def psql_admin(sql_file):
    subprocess.run(['psql', '-q', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', '54322', '-U', 'supabase_admin', '-d', 'postgres', '-f', sql_file],
                   check=True, env={'PGPASSWORD': 'postgres', 'PATH': '/usr/bin:/bin'})


def txt(v):
    return json.dumps(v, ensure_ascii=False)


def err(st, body):
    return st >= 400


# ---------- пользователи через GoTrue (настоящие учётные записи с паролем) ----------
for k, uid in U.items():
    st, b = http('POST', '/auth/v1/admin/users', {'id': uid, 'email': MAIL[k] + '@test.local', 'password': PW, 'email_confirm': True},
                 token=SERVICE, key=SERVICE)
    if st >= 300:
        raise SystemExit(f'не создан пользователь {k}: {st} {b}')
psql_admin('/home/claude/acc/tests/seed_noauth.sql')
# в seed почты вида x@test; на стенде вход по x@test.local — поля почты в app_users на права не влияют

TOK = {}
for k in U:
    st, b = http('POST', '/auth/v1/token?grant_type=password', {'email': MAIL[k] + '@test.local', 'password': PW})
    if st != 200:
        raise SystemExit(f'не вошёл {k}: {st} {b}')
    TOK[k] = b['access_token']
G = '0. Вход'
ok(G, 'все 9 тестовых пользователей вошли по паролю и получили сессию', len(TOK) == 9)
claims = json.loads(__import__('base64').urlsafe_b64decode(TOK['a7'].split('.')[1] + '==='))
ok(G, 'сессия настоящая: в ней есть session_id и уровень входа', claims.get('session_id') and claims.get('aal') == 'aal1', claims)


def rpc(k, fn, p=None, plain=False):
    return http('POST', f'/rest/v1/rpc/{fn}', (p if plain else {'p': p if p is not None else {}}), token=TOK.get(k) if k else None)


def get(k, path):
    return http('GET', '/rest/v1/' + path, token=TOK.get(k) if k else None)


def owner_set(user, areas, scopes=None):
    p = {'user': user, 'areas': areas}
    if scopes is not None:
        p['scopes'] = scopes
    st, b = rpc('a1', 'access_set', p)
    if st >= 300:
        raise SystemExit(f'access_set {user}: {st} {b}')


# ---------- права выдаёт владелец через сайт (тот же вызов, что кнопка «Сохранить права») ----------
owner_set(U['a8'], {'sys.users': E, 'bank.journal': V, 'ref.cps': E}, {'company': [C1]})
owner_set(U['a3'], {'cash.journal': E}, {'company': [C1], 'desk': [D1]})
owner_set(U['a4'], {'bank.journal': V, 'cash.journal': E}, {'company': ['*'], 'desk': ['*']})
owner_set(U['a6'], {'bank.journal': V}, {'company': ['*']})
owner_set(U['a7'], {'bank.journal': V, 'spend.own': E}, {'company': [C1]})
owner_set(U['a9'], {'doc.receipt': V}, {'company': [C1], 'warehouse': ['W1']})
owner_set(U['a2'], {'sys.users': E, 'bank.journal': V, 'data.iban_full': V, 'data.free_text': V}, {'company': ['*']})
ok('0. Вход', 'владелец выдал права через запрос сайта', True)

G = '1. Без входа и без прав'
for k, who in ((None, 'без входа (только ключ сайта)'), ('a5', 'новый сотрудник без прав'), ('a6', 'заблокированный')):
    if k == 'a6':
        subprocess.run(['psql', '-q', '-h', '127.0.0.1', '-p', '54322', '-U', 'supabase_admin', '-d', 'postgres', '-c',
                        f"update public.app_users set status = 'disabled' where user_id = '{U['a6']}'"], check=True, env={'PGPASSWORD': 'postgres', 'PATH': '/usr/bin:/bin'})
    st, b = rpc(k, 'bank_journal', PERIOD)
    ok(G, f'{who}: журнал банка закрыт', err(st, b) or 'Постачальник' not in txt(b), (st, b))
    for t in ('bank_transactions', 'cash_ops', 'spend_requests', 'counterparty_accounts', 'site_operations', 'site_spend_requests', 'site_cp_accounts', 'onec_raw'):
        st, b = get(k, t + '?select=*')
        ok(G, f'{who}: прямой запрос к {t} ничего не отдаёт', err(st, b) or b == [], (st, txt(b)[:200]))

G = '2. Банк и организация'
st, b = rpc('a7', 'bank_journal', PERIOD)
ok(G, 'узкий видит операцию своей организации', st == 200 and 'Постачальник' in txt(b), (st, txt(b)[:200]))
ok(G, 'узкий не видит операцию чужой организации', 'Покупець' not in txt(b), txt(b)[:300])
ok(G, 'номер карты и счёт в назначении скрыты', '4149 4999' not in txt(b) and 'UA21 3052' not in txt(b), txt(b)[:300])
st, b = get('a7', 'bank_transactions?select=id')
ok(G, 'прямой запрос к таблице операций закрыт', err(st, b), (st, b))
st, b = get('a7', 'site_operations?select=*')
ok(G, 'вид операций: только своя организация, без полного счёта контрагента', st == 200 and 'Покупець' not in txt(b) and not FULL_IBAN.search(txt(b).replace('UA113052990000026001111111111', '')), (st, txt(b)[:300]))
st, b = rpc('a2', 'bank_journal', PERIOD)
ok(G, 'админ со всеми организациями и правом на текст видит обе и назначение целиком', 'Покупець' in txt(b) and '4149 4999 1234 5678' in txt(b), txt(b)[:200])

G = '3. Касса'
st, b = rpc('a3', 'cash_journal', dict(PERIOD, desk=D1))
ok(G, 'кассир видит свой документ и не видит чужую организацию в своей кассе', st == 200 and 'Чужа' not in txt(b), (st, txt(b)[:200]))
st, b = rpc('a3', 'cash_op_save', {'desk_id': D2, 'direction': 'in', 'amount': 5, 'kind': 'other_in', 'purpose': 'тест', 'op_at': '2026-12-10T10:00:00+02:00', 'company_id': C1})
ok(G, 'кассир не вносит документ в чужую кассу', err(st, b), (st, b))
st, b = rpc('a3', 'cash_op_save', {'desk_id': D1, 'direction': 'in', 'amount': 5, 'kind': 'other_in', 'purpose': 'тест', 'op_at': '2026-12-10T10:00:00+02:00', 'company_id': C2})
ok(G, 'кассир не вносит документ на чужую организацию', err(st, b), (st, b))

G = '4. Заявки'
st, b = get('a7', 'site_spend_requests?select=id,recipient_iban,purpose')
ok(G, 'автор видит только свою заявку, счёт получателя маской', st == 200 and [r['id'] for r in b] == [7001] and not FULL_IBAN.search(txt(b)), (st, b))
st, b = rpc('a7', 'spend_decide', {'p_id': 7001, 'p_approve': True, 'p_note': 'сам'}, plain=True)
ok(G, 'автор не одобряет свою заявку', err(st, b), (st, b))

G = '5. Документы один-эс'
st, b = rpc('a9', 'receipt_journal', dict(PERIOD, kind='main'))
s = txt(b)
ok(G, 'журнал: только своя организация и все склады документа свои', st == 200 and 'П-1' in s and 'П-4' in s and not any(x in s for x in ('П-2', 'П-3', 'П-5')), (st, s[:300]))
for doc, label in (('D2', 'чужой организации'), ('D3', 'чужого склада'), ('D5', 'со второй строкой на чужом складе')):
    st, b = rpc('a9', 'receipt_doc', {'kind': 'main', 'id': doc})
    ok(G, f'по ID: документ {label} — отказ или строка без сумм', err(st, b) or ('98765' not in txt(b) and not re.search(r'"(sum|price|amount)[^"]*":\s*[1-9]', txt(b))), (st, txt(b)[:300]))

G = '6. Запрет эскалации'
for name, p, code in (('делегированный админ не выдаёт банк', {'user': U['a5'], 'areas': {'bank.journal': V}}, 'owner_only_area'),
                      ('не выдаёт «все организации»', {'user': U['a5'], 'scopes': {'company': ['*']}}, 'owner_only_all'),
                      ('не меняет права себе', {'user': U['a8'], 'areas': {'cash.journal': E}}, 'not_allowed'),
                      ('не меняет права другого админа', {'user': U['a2'], 'areas': {}}, 'not_allowed')):
    st, b = rpc('a8', 'access_set', p)
    ok(G, name, err(st, b) and code in txt(b), (st, b))
st, b = http('POST', '/rest/v1/user_access', {'user_id': U['a5'], 'area': 'bank.journal', 'can_view': True}, token=TOK['a8'])
ok(G, 'прямая запись в таблицу прав закрыта', err(st, b), (st, b))
st, b = http('PATCH', f"/rest/v1/app_users?user_id=eq.{U['a5']}", {'sections': ['bank'], 'is_admin': True}, token=TOK['a8'], headers={'Prefer': 'return=representation'})
ok(G, 'старые галочки разделов и «Администратор» не меняются', err(st, b) or b == [], (st, b))

G = '7. Отзыв в открытой сессии'
st1, b1 = rpc('a7', 'bank_journal', PERIOD)
owner_set(U['a7'], {'spend.own': E}, {'company': [C1]})
st2, b2 = rpc('a7', 'bank_journal', PERIOD)
ok(G, 'та же сессия: до отзыва видит, сразу после отзыва — нет', 'Постачальник' in txt(b1) and (err(st2, b2) or 'Постачальник' not in txt(b2)), (st2, txt(b2)[:200]))

G = '8. Директор'
st, b = rpc('a4', 'cash_op_save', {'desk_id': D1, 'direction': 'in', 'amount': 5, 'kind': 'other_in', 'purpose': 'тест', 'op_at': '2026-12-10T10:00:00+02:00', 'company_id': C1})
ok(G, 'директор не проводит документ даже с «меняет»', err(st, b), (st, b))
st, b = http('PATCH', f"/rest/v1/cash_desks?id=eq.{D1}", {'name': 'x'}, token=TOK['a4'], headers={'Prefer': 'return=representation'})
ok(G, 'директор не меняет таблицы напрямую', err(st, b) or b == [], (st, b))

G = '9. Регистрация нового сотрудника'
st, b = http('POST', '/auth/v1/signup', {'email': 'new@test.local', 'password': PW, 'data': {'full_name': 'Новый', 'requested_sections': ['bank', 'cash']}})
new_tok = (b or {}).get('access_token') if isinstance(b, dict) else None
ok(G, 'человек зарегистрировался сам через страницу регистрации', st == 200 and new_tok, (st, b))
new_id = (b or {}).get('user', {}).get('id') if isinstance(b, dict) else None
st, b = http('POST', '/rest/v1/rpc/bank_journal', {'p': PERIOD}, token=new_tok)
ok(G, 'до одобрения ничего не видит', err(st, b) or 'Постачальник' not in txt(b), (st, b))
st, b = http('PATCH', f'/rest/v1/app_users?user_id=eq.{new_id}', {'status': 'active'}, token=TOK['a1'], headers={'Prefer': 'return=representation'})
ok(G, 'владелец одобрил вход', st == 200 and b and b[0]['status'] == 'active', (st, b))
st, b = http('POST', '/rest/v1/rpc/bank_journal', {'p': PERIOD}, token=new_tok)
ok(G, 'после одобрения прав нет: просил банк и кассу, но журнал банка закрыт', err(st, b) or 'Постачальник' not in txt(b), (st, b))
st, b = http('POST', '/rest/v1/rpc/access_get', {'p': {'user': new_id}}, token=TOK['a1'])
ok(G, 'в карточке прав пусто', st == 200 and b.get('areas') == {} and all(v == [] for v in b.get('scopes', {}).values()), (st, b))

G = '10. Виды с правами владельца: только чтение'
# фильтр по строке обязателен: запрос без него сам отклоняется (safeupdate) и ничего бы не проверил
VIEWS = (('site_spend_requests', 'id=eq.7001', {'id': 7099, 'status': 'approved', 'amount': 1}, {'status': 'paid'}),
         ('site_cp_accounts', 'counterparty_id=eq.9001', {'counterparty_id': 9001, 'iban': 'UA000000000000000000000000000'}, {'label': 'x'}),
         ('site_operations', 'counterparty_id=eq.9001', {'counterparty_id': 9001}, {'counterparty_id': 9002}))
for v, flt, row, patch in VIEWS:
    for k, who in ((None, 'без входа'), ('a7', 'сотрудник'), ('a1', 'владелец')):
        t = TOK.get(k) if k else None
        st, b = http('POST', f'/rest/v1/{v}', row, token=t)
        ok(G, f'{who}: запись через {v} закрыта', err(st, b), (st, b))
        st, b = http('PATCH', f'/rest/v1/{v}?{flt}', patch, token=t, headers={'Prefer': 'return=representation'})
        ok(G, f'{who}: правка через {v} закрыта', err(st, b) or b == [], (st, txt(b)[:200]))
        st, b = http('DELETE', f'/rest/v1/{v}?{flt}', token=t, headers={'Prefer': 'return=representation'})
        ok(G, f'{who}: удаление через {v} закрыто', err(st, b) or b == [], (st, txt(b)[:200]))
r = subprocess.run(['psql', '-At', '-h', '127.0.0.1', '-p', '54322', '-U', 'supabase_admin', '-d', 'postgres', '-c',
                    "select status from public.spend_requests where id = 7001"], capture_output=True, text=True, env={'PGPASSWORD': 'postgres', 'PATH': '/usr/bin:/bin'})
ok(G, 'заявка 7001 осталась «на согласовании»', r.stdout.strip() == 'pending', r.stdout)

G = '11. Аудит Дота 06efaf2 на настоящем входе'
for k, path in (('a2', 'employees?select=iban,note'), ('a2', 'counterparties?select=note'), ('a7', 'spend_requests?select=*'),
                ('a7', 'spend_request_events?select=*'), ('a7', 'bank_transactions?select=*'), ('a8', 'audit_log?select=new_data')):
    st, b = get(k, path)
    ok(G, f'прямое чтение {path.split("?")[0]} закрыто', err(st, b) or b == [], (st, txt(b)[:200]))
st, b = get('a7', 'site_counterparties?select=note')
ok(G, 'примечание контрагента без права скрыто', st == 200 and 'ТаємнаПримітка' not in txt(b), (st, txt(b)[:200]))
st, b = get('a7', 'site_spend_requests?select=decision_note,paid_note,bank_error')
ok(G, 'решение, оплата и ошибка банка в заявке без права скрыты', st == 200 and not any(m in txt(b) for m in ('РішенняТаємне', 'ОплатаТаємна', 'ПомилкаБанкуТаємна')), (st, txt(b)[:200]))
st, b = get('a7', 'site_spend_events?select=action,note')
ok(G, 'история заявки: чужое примечание скрыто', st == 200 and 'ПодіяТаємна' not in txt(b) and 'decide' in txt(b), (st, txt(b)[:200]))
st, b = http('POST', '/rest/v1/rpc/app_audit_list__raw', {'p': {}}, token=TOK['a1'], headers={'Content-Profile': 'app_private', 'Accept-Profile': 'app_private'})
ok(G, 'внутренние функции без маски через сайт не вызвать', err(st, b), (st, txt(b)[:200]))
st, b = http('POST', '/graphql/v1', {'query': '{ __schema { queryType { fields { name } } mutationType { fields { name } } } }'}, token=TOK['a7'])
names = re.findall(r'"name": "([^"]+)"', txt(b))
ok(G, 'graphql выключен, как в рабочей базе (pg_graphql не установлен): обходного пути к внутренним функциям нет', 'not enabled' in txt(b) or not any('raw' in n.lower() for n in names), (st, txt(b)[:200]))

# журнал регистрации через API (ревью Дота 23.12): касса не заменяет организацию, обе версии, свои действия, записи без таблицы
subprocess.run(['psql', '-q', '-h', '127.0.0.1', '-p', '54322', '-U', 'supabase_admin', '-d', 'postgres', '-c',
                f"update public.cash_desks set company_id = '{C2}' where id = '{D2}'"], check=True, env={'PGPASSWORD': 'postgres', 'PATH': '/usr/bin:/bin'})
owner_set(U['a8'], {'sys.users': E, 'sys.journal': V, 'bank.journal': V, 'cash.journal': V, 'sales.orders': V, 'milk.docs': V}, {'company': [C1], 'desk': [D1, D2]})
st, b = rpc('a8', 'app_audit_list', {'limit': 500})
for m, label in (('АудитЛишеКаса', 'касса без организации'), ('АудитКасаЧужоїОрг', 'касса чужой организации'), ('АудитСтараВерсія', 'старая версия о чужой организации'),
                 ('АудитСвоєЧуже', 'своё действие с чужими данными'), ('АудитКопія', 'данные записи без таблицы'), ('АудитЧужий', 'банк чужой организации'),
                 ('АудитПродажі', 'продажи без организации'), ('АудитМолоко', 'молоко без организации'), ('АудитСуперечить', 'противоречивые признаки'), ('АудитКривий', 'непонятная организация')):
    ok(G, f'журнал через API при одной организации: не видно — {label}', st == 200 and m not in txt(b), (st, txt(b)[:200]))
ok(G, 'журнал через API: своя касса своей организации и выпуск сайта видны', st == 200 and 'АудитКасаСвоя' in txt(b) and 'АудитВипуск' in txt(b), (st, txt(b)[:200]))
owner_set(U['a7'], {'bank.journal': V, 'spend.own': E}, {'company': [C1]})
st, b = rpc('a7', 'app_audit_list', {'limit': 500})
ok(G, 'журнал через API без права на журнал: свои действия только по текущим правам', st == 200 and 'АудитВласнеЧуже' not in txt(b) and 'АудитВласнеСвоє' in txt(b), (st, txt(b)[:200]))

# хранилище: файлы актов сверки через настоящий storage API
r = subprocess.run(['psql', '-At', '-h', '127.0.0.1', '-p', '54322', '-U', 'supabase_admin', '-d', 'postgres', '-c',
                    "select company_code || ' ' || id from public.reconciliation_acts order by company_code"], capture_output=True, text=True, env={'PGPASSWORD': 'postgres', 'PATH': '/usr/bin:/bin'})
ACT = dict(l.split(' ') for l in r.stdout.split('\n') if l.strip())


def up(token, key, path, data=b'%PDF-1.4 test'):
    req = urllib.request.Request(API + '/storage/v1/object/reconcile-files/' + path, data=data, method='POST',
                                 headers={'apikey': key, 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/pdf', 'x-upsert': 'true'})
    try:
        with urllib.request.urlopen(req, timeout=60) as x:
            return x.status
    except urllib.error.HTTPError as e:
        return e.code


http('POST', '/storage/v1/bucket', {'id': 'reconcile-files', 'name': 'reconcile-files', 'public': False}, token=SERVICE, key=SERVICE)
for code in ACT:
    up(SERVICE, SERVICE, f'{ACT[code]}/{code}_signed.pdf')
owner_set(U['a7'], {'bank.journal': V, 'spend.own': E, 'bank.recon': E}, {'company': [C1]})
st, b = http('POST', '/storage/v1/object/list/reconcile-files', {'prefix': ACT['22222222'], 'limit': 100}, token=TOK['a7'])
ok(G, 'хранилище: список файлов акта чужой организации пуст', st == 200 and b == [], (st, txt(b)[:200]))
st, b = http('POST', '/storage/v1/object/list/reconcile-files', {'prefix': ACT['11111111'], 'limit': 100}, token=TOK['a7'])
ok(G, 'хранилище: файл акта своей организации виден', st == 200 and len(b) == 1, (st, txt(b)[:200]))
st, b = http('GET', f"/storage/v1/object/authenticated/reconcile-files/{ACT['22222222']}/22222222_signed.pdf", token=TOK['a7'])
ok(G, 'хранилище: файл акта чужой организации не скачать', st >= 400, st)
st, b = http('POST', f"/storage/v1/object/sign/reconcile-files/{ACT['22222222']}/22222222_signed.pdf", {'expiresIn': 60}, token=TOK['a7'])
ok(G, 'хранилище: ссылку на файл чужой организации не получить', st >= 400, (st, txt(b)[:200]))
st, b = http('DELETE', '/storage/v1/object/reconcile-files', {'prefixes': [f"{ACT['22222222']}/22222222_signed.pdf"]}, token=TOK['a7'])
st2, b2 = http('POST', '/storage/v1/object/list/reconcile-files', {'prefix': ACT['22222222'], 'limit': 100}, token=SERVICE, key=SERVICE)
ok(G, 'хранилище: файл акта чужой организации не удалить', st2 == 200 and len(b2) == 1, (st, b, st2, txt(b2)[:200]))
ok(G, 'хранилище: в акт чужой организации файл не положить', up(TOK['a7'], ANON, f"{ACT['22222222']}/x.pdf") >= 400)
ok(G, 'хранилище: файл без акта не положить', up(TOK['a7'], ANON, 'not-an-act/x.pdf') >= 400)
ok(G, 'хранилище: в акт своей организации файл положить можно', up(TOK['a7'], ANON, f"{ACT['11111111']}/x.pdf") == 200)
st, b = http('DELETE', '/storage/v1/object/reconcile-files', {'prefixes': [f"{ACT['11111111']}/x.pdf"]}, token=TOK['a7'])
ok(G, 'хранилище: свой файл удалить можно', st == 200 and len(b) == 1, (st, txt(b)[:200]))

fails = [r for r in results if not r[2]]
g0 = None
for g, n, k, d in results:
    if g != g0:
        print(f'\n## {g}'); g0 = g
    print(f"- {'✓' if k else '✗'} {n}" + (f"\n    {d}" if d else ''))
print(f'\nИтого: {len(results) - len(fails)} из {len(results)} прошли, ошибок {len(fails)}')
sys.exit(1 if fails else 0)
