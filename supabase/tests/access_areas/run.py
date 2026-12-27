#!/usr/bin/env python3
"""Проверка прав доступа на копии базы Адоная.
Запуск: python3 tests/run.py [имя_базы]. Любая ошибка -> код выхода 1.
Данные выдуманные (tests/seed.sql)."""
import json, sys, re, psycopg2, psycopg2.extras

DB = sys.argv[1] if len(sys.argv) > 1 else 'adcopy'
import os
cx = psycopg2.connect(host=os.environ.get('PGHOST', 'localhost'), port=int(os.environ.get('PGPORT', 5432)), user=os.environ.get('PGUSER', 'postgres'), password=os.environ.get('PGPASSWORD', 'test'), dbname=DB)
cx.autocommit = False
cur = cx.cursor()

U = {k: '00000000-0000-0000-0000-0000000000' + k for k in ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']}
OWNER, ADMIN, CASHIER, DIRECTOR, EMPTY, BLOCKED, NARROW, ADMIN2, DOCS = (U[k] for k in sorted(U))
C1, C2 = '00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-00000000c002'
D1, D2 = '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d002'
PERIOD = {'from': '2026-12-01', 'to': '2026-12-31'}
# Что из тестовых данных никто без права не должен увидеть
MARKERS = ['Перша', 'Друга', 'Постачальник', 'Покупець', '3052990000026006', '6006016350003', '4149', '1234 5678',
           'П-1', 'П-2', 'П-3', 'Р-1', 'Виручка', 'Чужа', 'Інша каса', '33333333', '44444444', '11111111', '22222222',
           'Рахунок 1', 'Рахунок 2', 'Оплата']
FULL_IBAN = re.compile(r'UA\d{27}')
CARD = re.compile(r'\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b')

results = []  # (группа, название, ок, подробность)


def ok(group, name, cond, detail=''):
    results.append((group, name, bool(cond), '' if cond else str(detail)[:400]))


def claims(uid):
    return json.dumps({'sub': uid, 'role': 'authenticated'})  # без сеанса: живой ли он, проверяет tests/security_control


def as_user(uid, sql, args=None, keep=False):
    """Выполнить запрос от имени пользователя. Возвращает (строки, ошибка). keep=True оставляет изменения."""
    cur.execute('savepoint t')
    try:
        if uid:
            cur.execute("select set_config('request.jwt.claims', %s, true), set_config('role', 'authenticated', true)", (claims(uid),))
        else:
            cur.execute("select set_config('role', 'anon', true)")
        cur.execute(sql, args)
        rows = cur.fetchall() if cur.description else []
        cur.execute("reset role")
        cur.execute("select set_config('request.jwt.claims', '', true)")
        if keep:
            cur.execute('release savepoint t')
        else:
            cur.execute('rollback to savepoint t')
        return rows, None
    except psycopg2.Error as e:
        cur.execute('rollback to savepoint t')
        return None, (e.pgcode, (e.diag.message_primary or str(e)).strip())


def rpc(uid, fn, p=None, keep=False):
    rows, err = as_user(uid, f'select public.{fn}(%s::jsonb)', (json.dumps(p if p is not None else {}),), keep)
    return (rows[0][0] if rows else None), err


def txt(v):
    return json.dumps(v, ensure_ascii=False, default=str) if not isinstance(v, str) else v


UUID = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')


def card(v):
    return CARD.search(UUID.sub('', txt(v)))


def leaks(v):
    s = txt(v)
    return [m for m in MARKERS if m in s]


def denied(err):
    return err is not None


def owner_set(user, areas, scopes=None):
    p = {'user': user, 'areas': areas}
    if scopes is not None:
        p['scopes'] = scopes
    r, e = rpc(OWNER, 'access_set', p, keep=True)
    if e:
        raise SystemExit(f'access_set для {user} не прошёл: {e}')


V, E = {'view': True}, {'view': True, 'edit': True}

# ---------- 0. Выдача прав владельцем (явные строки) ----------
cur.execute("begin")
owner_set(ADMIN2, {'sys.users': E, 'bank.journal': V, 'ref.cps': E}, {'company': [C1]})
owner_set(CASHIER, {'cash.journal': E}, {'company': [C1], 'desk': [D1]})
owner_set(DIRECTOR, {'bank.journal': V, 'cash.journal': E}, {'company': ['*'], 'desk': ['*']})
owner_set(BLOCKED, {'bank.journal': V, 'cash.journal': V}, {'company': ['*'], 'desk': ['*']})
owner_set(NARROW, {'bank.journal': V, 'spend.own': E, 'acc.ledger': V, 'acc.reports': V}, {'company': [C1]})
owner_set(DOCS, {'doc.receipt': V}, {'company': [C1], 'warehouse': ['W1']})
owner_set(ADMIN, {'sys.users': E, 'bank.journal': V, 'cash.journal': E, 'spend.all': E, 'data.iban_full': V, 'data.free_text': V},
          {'company': ['*'], 'desk': ['*'], 'warehouse': ['*']})
cur.execute("savepoint base")

G = '1. Новый сотрудник и заблокированный'
# ---------- 1. Пустой и заблокированный: все функции и все таблицы ----------
cur.execute("""select p.oid, p.proname, coalesce(array_agg(format_type(t, null) order by o) filter (where t is not null), '{}')
  from pg_proc p left join lateral unnest(p.proargtypes::oid[]) with ordinality u(t, o) on true
 where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')
 group by p.oid, p.proname order by p.proname""")
funcs = cur.fetchall()
# свои настройки (имя, язык, фото, главная) — меняет только себе, в проверке «ничего не изменил» не участвуют
SELF_WRITE = {'app_set_title', 'app_set_lang', 'set_my_photo', 'app_home_save', 'app_home_charts_save', 'app_activity_ping', 'app_log_login', 'app_log_auth'}
SAMPLE = {'jsonb': json.dumps(dict(PERIOD, id=7001, desk=D1, company=C1, kind='main', user=NARROW)), 'json': '{}', 'bigint': '7001', 'integer': '2026',
          'uuid': D1, 'text': 'Перша', 'date': '2026-12-01', 'boolean': 'false', 'numeric': '1'}
SELF_OK = {'app_my_access', 'app_my_role', 'access_catalog', 'chat_people', 'chat_list', 'chat_unread', 'feedback_unread', 'feedback_list',
           'security_badge', 'security_devices_list', 'security_overview', 'app_home_usage', 'task_my_open', 'task_list', 'person_users'}


def rels_all():
    cur.execute("""select c.oid::regclass::text from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'public' and c.relkind in ('r', 'v', 'm') and has_table_privilege('authenticated', c.oid, 'select') order by 1""")
    return [r[0] for r in cur.fetchall()]


def snapshot():
    cur.execute("""select string_agg(n || ':' || c, ',' order by n) from (
      select format('%I.%I', schemaname, relname) n, n_live_tup::text c from pg_stat_user_tables where false) x""")
    cur.execute("""select c.oid::regclass::text from pg_class c join pg_namespace s on s.oid = c.relnamespace
       where c.relkind = 'r' and s.nspname in ('public', 'app_private') and c.relname not in
       ('audit_log', 'user_activity', 'user_home', 'login_log', 'sec_logins', 'sec_devices', 'sec_alerts', 'activity_log')""")
    tabs = [r[0] for r in cur.fetchall()]
    sig = {}
    for t in tabs:
        w = " where key <> 'hello_headers'" if t == 'app_private.sec_state' else ''
        cur.execute(f"select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from {t} x{w}")
        sig[t] = cur.fetchone()[0]
    return sig


for who, uid in (('пустой', EMPTY), ('заблокированный', BLOCKED), ('без входа', None)):
    before = snapshot()
    bad = []
    for oid, name, types in funcs:
        if name in SELF_WRITE:
            continue
        if uid is None and name not in ('app_my_access', 'bank_journal', 'cash_journal', 'receipt_journal', 'spend_overview'):
            continue
        args = ', '.join(f"%s::{t}" for t in types)
        vals = [SAMPLE.get(t.split('(')[0], None) for t in types]
        rows, err = as_user(uid, f'select public.{name}({args})', vals, keep=True)
        if rows and name not in SELF_OK:
            lk = leaks(rows[0][0])
            if lk:
                bad.append(f'{name}: {lk}')
    after = snapshot()
    changed = [t for t in before if before[t] != after.get(t)]
    cur.execute("rollback to savepoint base")
    ok(G, f'{who}: ни одна функция не отдаёт чужие данные ({len(funcs)} функций)', not bad, '; '.join(bad))
    ok(G, f'{who}: ни одна функция ничего не изменила', not changed, ', '.join(changed))

# чужая организация, касса, склад: прогон всех функций от имени сотрудников с узкими правами
# общие справочники, как в один-эс (контрагенты общие для всех организаций): названия видны всем, у кого есть журнал
COMMON_REFS = {'counterparties', 'site_counterparties'}
FOREIGN = ['Друга', 'Покупець', '22222222', '44444444', 'Рахунок 2', 'UA2230529', 'Чужа', 'П-2', 'Повернення']
for who, uid, extra in (('узкий (банк, ТОВ Перша)', NARROW, []), ('кассир (Каса 1, ТОВ Перша)', CASHIER, ['Інша каса']),
                        ('склад (ТОВ Перша, Склад 1)', DOCS, ['П-3', 'Склад 2']), ('делегированный админ (ТОВ Перша)', ADMIN2, [])):
    bad = []
    for oid, name, types in funcs:
        if name in SELF_WRITE:
            continue
        args = ', '.join(f"%s::{t}" for t in types)
        vals = [SAMPLE.get(t.split('(')[0], None) for t in types]
        rows, err = as_user(uid, f'select public.{name}({args})', vals)
        if rows:
            r0 = rows[0][0]
            if name == 'cash_who' and isinstance(r0, list):  # Оля, 24.12.2026: контрагенты общие; вписанные от руки, люди и точки чужих касс проверяются
                r0 = [x for x in r0 if x.get('t') != 'cp']
            sv = txt(r0)
            lk = [m for m in FOREIGN + extra if m in sv]
            if lk:
                bad.append(f'{name}: {lk}')
    for r in rels_all():
        if r in COMMON_REFS:
            continue
        rows, err = as_user(uid, f'select coalesce(json_agg(x), \'[]\') from (select * from {r} limit 200) x')
        if rows:
            lk = [m for m in FOREIGN + extra if m in txt(rows[0][0])]
            if lk:
                bad.append(f'{r}: {lk}')
    ok(G, f'{who}: ни функции, ни таблицы не показывают чужую организацию, кассу или склад', not bad, '; '.join(bad))

# прямые запросы к таблицам и видам
cur.execute("""select c.oid::regclass::text from pg_class c join pg_namespace s on s.oid = c.relnamespace
  where s.nspname = 'public' and c.relkind in ('r', 'v', 'm') and has_table_privilege('authenticated', c.oid, 'select') order by 1""")
rels = [r[0] for r in cur.fetchall()]
for who, uid in (('пустой', EMPTY), ('заблокированный', BLOCKED)):
    bad = []
    for r in rels:
        rows, err = as_user(uid, f'select coalesce(json_agg(x), \'[]\') from (select * from {r} limit 50) x')
        if rows and leaks(rows[0][0]):
            bad.append(f'{r}: {leaks(rows[0][0])}')
    ok(G, f'{who}: прямой запрос к {len(rels)} таблицам и видам не показывает чужое', not bad, '; '.join(bad))
for t in ('bank_transactions', 'cash_ops', 'spend_requests', 'counterparty_accounts', 'user_access', 'user_scope'):
    rows, err = as_user(NARROW, f'select count(*) from public.{t}')
    if t in ('user_access', 'user_scope'):
        ok(G, f'{t}: обычный сотрудник видит только свои строки', err or rows[0][0] <= 8, rows)
    else:
        ok(G, f'{t}: прямой запрос к таблице закрыт, данные только через журналы', denied(err), rows)

# ---------- 2. Банк: журнал и организация ----------
G = '2. Банк: журнал, организация, прямой запрос'
r, e = rpc(NARROW, 'bank_journal', PERIOD)
s = txt(r)
ok(G, 'узкий (банк, только ТОВ Перша) видит свою операцию', not e and 'R1' in s or '100' in s, e or s[:300])
ok(G, 'узкий не видит операцию ТОВ Друга', not e and 'Покупець' not in s and '200' not in s.replace('2026', ''), s[:400])
ok(G, 'полный счёт контрагента скрыт', not FULL_IBAN.search(s.replace('UA113052990000026001111111111', '')), s[:400])
ok(G, 'номер карты в назначении скрыт', not card(s) and '4149 4999' not in s, s[:400])
r, e = rpc(NARROW, 'bank_journal', dict(PERIOD, cos=[C2]))
ok(G, 'узкий, отбор по чужой организации: пусто', 'Покупець' not in txt(r), txt(r)[:300])
rows, e = as_user(NARROW, "select coalesce(json_agg(x), '[]') from public.site_operations x")
ok(G, 'вид site_operations: только своя организация', e is None and 'Покупець' not in txt(rows) and 'Постачальник' in txt(rows), e or txt(rows)[:300])
ok(G, 'вид site_operations: назначение без права на свободный текст пустое', '4149' not in txt(rows) and 'Оплата за товар' not in txt(rows), txt(rows)[:300])
r, e = rpc(OWNER, 'bank_journal', PERIOD)
ok(G, 'владелец видит обе организации и назначение целиком', 'Покупець' in txt(r) and '4149 4999 1234 5678' in txt(r), e or txt(r)[:300])
r, e = rpc(ADMIN, 'bank_journal', PERIOD)
ok(G, 'админ со всеми организациями и правом на реквизиты видит обе', 'Покупець' in txt(r) and 'Постачальник' in txt(r), e or txt(r)[:300])
r, e = rpc(CASHIER, 'bank_journal', PERIOD)
ok(G, 'кассир без банка: журнал банка закрыт', denied(e) or not leaks(r), txt(r)[:300])
rows, e = as_user(NARROW, "select public.bank_tx_item(%s::jsonb)", (json.dumps({'id': '00000000-0000-0000-0000-0000000000e2'}),))
ok(G, 'прямой запрос по ID чужой банковской операции: отказ или пусто', denied(e) or not leaks(rows), e or txt(rows)[:300])

# ---------- 3. Касса: касса и организация ----------
G = '3. Касса: касса и организация'
r, e = rpc(CASHIER, 'cash_journal', dict(PERIOD, desk=D1))
s = txt(r)
ok(G, 'кассир видит свой ПКО своей организации', not e and ('5001' in s or 'Виручка' in s or '50' in s), e or s[:300])
ok(G, 'кассир не видит расход чужой организации в своей кассе', 'Чужа' not in s, s[:300])
ok(G, 'кассир не видит другую кассу', 'Інша каса' not in s, s[:300])
r, e = rpc(CASHIER, 'cash_journal', dict(PERIOD, desk=D2))
ok(G, 'кассир, отбор по чужой кассе: пусто или отказ', denied(e) or 'Інша каса' not in txt(r), txt(r)[:300])
r, e = rpc(CASHIER, 'cash_op_save', {'desk_id': D2, 'direction': 'in', 'amount': 5, 'kind': 'other_in', 'purpose': 'тест', 'op_at': '2026-12-10T10:00:00+02:00', 'company_id': C1})
ok(G, 'кассир не может внести документ в чужую кассу', denied(e), r)
r, e = rpc(CASHIER, 'cash_op_save', {'desk_id': D1, 'direction': 'in', 'amount': 5, 'kind': 'other_in', 'purpose': 'тест', 'op_at': '2026-12-10T10:00:00+02:00', 'company_id': C2})
ok(G, 'кассир не может внести документ на чужую организацию', denied(e), r)
r, e = rpc(CASHIER, 'cash_op_save', {'desk_id': D1, 'direction': 'in', 'amount': 5, 'kind': 'other_in', 'purpose': 'тест', 'op_at': '2026-12-10T10:00:00+02:00', 'company_id': C1})
ok(G, 'кассир может внести документ в свою кассу и организацию', not e, e)
rows, e = as_user(CASHIER, "select public.cash_op_cancel(5002, 'тест')")
ok(G, 'кассир не может отменить документ чужой организации по ID', denied(e), rows)

# ---------- 4. Заявки на расходы ----------
G = '4. Заявки, реквизиты получателя'
rows, e = as_user(NARROW, "select coalesce(json_agg(x), '[]') from public.site_spend_requests x")
s = txt(rows)
ok(G, 'автор видит свою заявку', e is None and '7001' in s, e or s[:300])
ok(G, 'автор не видит чужую заявку', '7002' not in s and 'Повернення' not in s, s[:300])
ok(G, 'счёт получателя показан только последними 4 цифрами', 'UA213052990000026006016350003' not in s and '0003' in s, s[:300])
rows, e = as_user(NARROW, "select public.spend_decide(7001, true, 'сам себе')")
ok(G, 'автор не может одобрить заявку', denied(e), rows)
rows, e = as_user(ADMIN, "select public.spend_decide(7001, true, 'админ')")
ok(G, 'админ без права «Одобрять заявки» не может одобрить', denied(e), rows)
rows, e = as_user(ADMIN, "select public.spend_send_to_bank(7001)")
ok(G, 'админ без права «Отправлять в банк» не может отправить платёж', denied(e), rows)
r, e = rpc(NARROW, 'spend_save', {'id': 7001, 'company_id': C1, 'source_kind': 'bank', 'source_account': 'UA113052990000026001111111111', 'currency': 'UAH',
                                   'amount': 11, 'recipient_name': 'Постачальник', 'recipient_code': '33333333', 'recipient_iban': 'UA21 **** 0003', 'purpose': 'Оплата за товар', 'expense_item_id': 1})
cur.execute("select recipient_iban from public.spend_requests where id = 7001")
ok(G, 'правка заявки с маской счёта не портит настоящий счёт', cur.fetchone()[0] == 'UA213052990000026006016350003', e)
r, e = rpc(NARROW, 'spend_save', {'company_id': C2, 'source_kind': 'bank', 'source_account': 'UA223052990000026002222222222', 'currency': 'UAH',
                                   'amount': 1, 'recipient_name': 'X', 'purpose': 'чужая', 'expense_item_id': 1})
ok(G, 'нельзя создать заявку на чужую организацию', denied(e), r)

rows, e = as_user(ADMIN2, "select public.cp_set_main(9001, 'UA…0003')", keep=True)
cur.execute("select main_manual from public.counterparty_accounts where counterparty_id = 9001")
ok(G, 'основной счёт контрагента можно выбрать по маске (…0003), настоящий счёт не меняется', e is None and cur.fetchone()[0] is True, e)
rows, e = as_user(NARROW, "select public.cp_set_main(9001, 'UA…0003')")
ok(G, 'без «Контрагенты → меняет» основной счёт не выбрать', denied(e), rows)
rows, e = as_user(NARROW, "select public.app_my_access()")
r = rows[0][0] if rows else None
ok(G, 'сайт получает «смотрит» и «меняет» раздельно', not e and 'bank' in (r or {}).get('sections', []) and 'bank' not in (r or {}).get('edit_sections', []) and 'requests' in (r or {}).get('edit_sections', []), r)

# ---------- 5. Документы один-эс ----------
G = '5. Документы: вид, организация, склад'
r, e = rpc(DOCS, 'receipt_journal', dict(PERIOD, kind='main'))
s = txt(r)
ok(G, 'склад видит поступление своей организации и склада', not e and 'П-1' in s, e or s[:300])
ok(G, 'склад указан только в «СкладОрдер»: документ своего склада виден', 'П-4' in s, s[:300])
ok(G, 'вторая строка документа на чужом складе: документ не открывается в журнале', 'П-5' not in s and '98765' not in s and '98865' not in s, s[:300])
ok(G, 'чужой «СкладОрдер» или чужой склад в другой табличной части: документ не открывается в журнале', 'П-6' not in s and 'П-7' not in s and '77701' not in s and '66602' not in s, s[:300])
ok(G, 'не видит поступление чужой организации', 'П-2' not in s, s[:300])
ok(G, 'не видит поступление чужого склада', 'П-3' not in s, s[:300])
r, e = rpc(DOCS, 'receipt_journal', dict(PERIOD, kind='sale'))
ok(G, 'без права на реализации журнал реализаций закрыт', denied(e) or 'Р-1' not in txt(r), txt(r)[:300])
for doc, label in (('D2', 'чужой организации'), ('D3', 'чужого склада'), ('D5', 'со строкой на чужом складе (ревью Дота)'),
                   ('D6', 'с чужим «СкладОрдер» при своём «Склад»'), ('D7', 'с чужим складом в другой табличной части')):
    r, e = rpc(DOCS, 'receipt_doc', {'kind': 'main', 'id': doc})
    ok(G, f'прямой запрос по ID документа {label}: отказ или без сумм', denied(e) or not re.search(r'"(sum|total|amount|price)[^"]*":\s*[1-9]', txt(r)) and not any(x in txt(r) for x in ('98765', '77701', '66502', '66602')), txt(r)[:300])
for doc, want in (('D1', 'full'), ('D2', 'none'), ('D3', 'row'), ('D4', 'full'), ('D5', 'row'), ('D6', 'row'), ('D7', 'row')):
    cur.execute("select meta, data::text from public.onec_raw where id = %s", (doc,))
    meta, data = cur.fetchone()
    rows, e = as_user(DOCS, "select app_private.onec_raw_access(%s, %s::jsonb)", (meta, data))
    ok(G, f'проверка для связанного документа {doc}: {want}', rows and rows[0][0] == want, e or rows)
# ревью Дота 23.12, регрессия 2: связанные РКО (функции треда «Документы» settle_doc_links на наших проверках)
r, e = rpc(DOCS, 'receipt_doc', {'kind': 'main', 'id': 'D1'})
ok(G, 'связанный РКО без доступа к кассе: строка без суммы, РКО чужой организации не показан', e is None and 'РК-1' in txt(r) and '6969' not in txt(r) and 'РК-2' not in txt(r) and '5858' not in txt(r), e or txt(r)[:300])
cur.execute("savepoint rk")
owner_set(DOCS, {'doc.receipt': V, 'cash.journal': V}, {'company': [C1], 'warehouse': ['W1'], 'desk': [D2]})
r, e = rpc(DOCS, 'receipt_doc', {'kind': 'main', 'id': 'D1'})
ok(G, 'с доступом к кассе своей организации РКО виден с суммой, чужой организации — нет', e is None and '6969' in txt(r) and 'РК-2' not in txt(r) and '5858' not in txt(r), e or txt(r)[:300])
cur.execute("rollback to savepoint rk")
r, e = rpc(DOCS, 'receipt_doc', {'kind': 'main', 'id': 'D1'})
ok(G, 'свой документ: счёт в комментарии скрыт', not FULL_IBAN.search(txt(r)), txt(r)[:300])

# ---------- 6. Запрет эскалации ----------
G = '6. Запрет эскалации'
for name, p, code in (
        ('делегированный админ не может выдать банк (только Оля)', {'user': EMPTY, 'areas': {'bank.journal': V}}, 'owner_only_area'),
        ('не может выдать то, чего нет у него самого', {'user': EMPTY, 'areas': {'cash.journal': V}}, 'more_than_mine'),
        ('не может выдать «все организации»', {'user': EMPTY, 'scopes': {'company': ['*']}}, 'owner_only_all'),
        ('не может выдать чужую организацию', {'user': EMPTY, 'scopes': {'company': [C2]}}, 'more_than_mine'),
        ('не может менять права самому себе', {'user': ADMIN2, 'areas': {'ref.cps': E, 'sys.users': E, 'bank.journal': V, 'cash.journal': E}}, 'not_allowed'),
        ('не может менять права владельца', {'user': OWNER, 'areas': {}}, 'not_allowed'),
        ('не может менять права другого админа', {'user': ADMIN, 'areas': {}}, 'not_allowed'),
        ('не может выдать «смотреть все реквизиты»', {'user': EMPTY, 'areas': {'data.iban_full': V}}, 'owner_only_area'),
        ('не может выдать «себестоимость»', {'user': EMPTY, 'areas': {'data.cost': V}}, 'owner_only_area'),
        ('не может выдать «одобрять заявки»', {'user': EMPTY, 'areas': {'spend.approve': E}}, 'owner_only_area')):
    r, e = rpc(ADMIN2, 'access_set', p)
    ok(G, name, e is not None and code in e[1], e or r)
r, e = rpc(OWNER, 'access_set', {'user': NARROW, 'scopes': {'company': [C1]}})
ok(G, 'сохранение только организаций не стирает отметки журналов', not e and 'bank.journal' in txt(r), e or r)
r, e = rpc(ADMIN2, 'access_set', {'user': EMPTY, 'areas': {'ref.cps': V}, 'scopes': {'company': [C1]}})
ok(G, 'делегированный админ может выдать то, что есть у него', e is None, e)
for name, sql in (('прямая запись в таблицу прав закрыта', f"insert into public.user_access (user_id, area, can_view) values ('{EMPTY}', 'bank.journal', true)"),
                  ('прямая запись в организации закрыта', f"insert into public.user_scope (user_id, kind, ref) values ('{EMPTY}', 'company', '*')"),
                  ('старые галочки разделов менять нельзя', f"update public.app_users set sections = '{{bank}}' where user_id = '{EMPTY}'"),
                  ('галочку «Администратор» менять нельзя', f"update public.app_users set is_admin = true where user_id = '{EMPTY}'"),
                  ('роль владельца поставить нельзя', f"update public.app_users set role = 'owner' where user_id = '{ADMIN2}'")):
    rows, e = as_user(ADMIN2, sql + ' returning 1')
    ok(G, name, denied(e) or not rows, rows)
rows, e = as_user(ADMIN, "select public.access_set(%s::jsonb)", (json.dumps({'user': EMPTY, 'areas': {'bank.journal': V}}),))
ok(G, 'админ с полным банком всё равно не выдаёт банк (только Оля)', denied(e), rows)

# ---------- 7. Отзыв прав в открытой сессии ----------
G = '7. Отзыв прав в открытой сессии'
cur.execute("savepoint rev")
r1, e1 = rpc(NARROW, 'bank_journal', PERIOD)
owner_set(NARROW, {'spend.own': E, 'acc.ledger': V, 'acc.reports': V}, {'company': [C1]})
r2, e2 = rpc(NARROW, 'bank_journal', PERIOD)
ok(G, 'до отзыва видит операцию, сразу после отзыва банка не видит', 'Постачальник' in txt(r1) and (denied(e2) or 'Постачальник' not in txt(r2)), (txt(r1)[:100], e2, txt(r2)[:200]))
owner_set(NARROW, {'bank.journal': V, 'spend.own': E, 'acc.ledger': V, 'acc.reports': V}, {'company': []})
r3, e3 = rpc(NARROW, 'bank_journal', PERIOD)
ok(G, 'отзыв организации сразу закрывает её операции', denied(e3) or 'Постачальник' not in txt(r3), txt(r3)[:200])
cur.execute(f"update public.app_users set status = 'disabled' where user_id = '{CASHIER}'")
r4, e4 = rpc(CASHIER, 'cash_journal', dict(PERIOD, desk=D1))
ok(G, 'заблокированный сразу теряет доступ', denied(e4) or not leaks(r4), txt(r4)[:200])
cur.execute("rollback to savepoint rev")

# ---------- 8. Директор только смотрит ----------
G = '8. Директор только смотрит'
r, e = rpc(DIRECTOR, 'bank_journal', PERIOD)
ok(G, 'директор видит журнал, который ему открыт', 'Постачальник' in txt(r), e or txt(r)[:200])
r, e = rpc(DIRECTOR, 'cash_op_save', {'desk_id': D1, 'direction': 'in', 'amount': 5, 'kind': 'other_in', 'purpose': 'тест', 'op_at': '2026-12-10T10:00:00+02:00', 'company_id': C1})
ok(G, 'директор не может провести документ, даже с отметкой «меняет»', denied(e), r)
rows, e = as_user(DIRECTOR, "update public.cash_desks set name = 'x' where true returning 1")
ok(G, 'директор не может менять таблицы напрямую', denied(e) or not rows, rows)
r, e = rpc(DIRECTOR, 'access_set', {'user': EMPTY, 'areas': {'bank.journal': V}})
ok(G, 'директор не выдаёт права', denied(e), r)

# ---------- 9. Отчёты и выгрузка ----------
G = '9. Отчёты и выгрузка'
for fn in ('report_gl', 'report_gl_docs', 'ledger_review', 'report_costs'):
    r, e = rpc(NARROW, fn, PERIOD)
    ok(G, f'{fn}: нет данных чужой организации', denied(e) or 'Друга' not in txt(r) and '"200' not in txt(r), e or txt(r)[:300])
for fn in ('app_chart_data', 'app_chart_query'):
    r, e = rpc(NARROW, fn, {'source': 'bank', 'from': '2026-12-01', 'to': '2026-12-31'})
    ok(G, f'{fn}: график не показывает чужую организацию', denied(e) or 'Друга' not in txt(r) and 'Покупець' not in txt(r), e or txt(r)[:300])
rows, e = as_user(NARROW, "select coalesce(json_agg(x), '[]') from public.site_operations x")
ok(G, 'выгрузка операций (вид для Excel): ни полного счёта, ни карты', not FULL_IBAN.search(txt(rows).replace('UA113052990000026001111111111', '')) and not card(rows), txt(rows)[:300])
rows, e = as_user(NARROW, "select coalesce(json_agg(x), '[]') from public.site_cp_accounts x")
ok(G, 'счета контрагентов: только последние 4 цифры', not FULL_IBAN.search(txt(rows)), txt(rows)[:300])
rows, e = as_user(ADMIN, "select coalesce(json_agg(x), '[]') from public.site_cp_accounts x")
ok(G, 'с правом «все реквизиты» счёт виден полностью', 'UA213052990000026006016350003' in txt(rows), e or txt(rows)[:300])
rows, e = as_user(NARROW, "select app_private.see_cost()")
ok(G, 'себестоимость без отдельного права закрыта', denied(e) or rows[0][0] is False, rows)

# ---------- 11. Независимый аудит Дота 06efaf2 ----------
G = '11. Аудит Дота 06efaf2'
cur.execute("savepoint aud")
# п. 1: итог прав проверяется целиком, а не только изменённые галочки
owner_set(ADMIN2, {'sys.users': E, 'ref.cps': E}, {'company': [C1, C2]})
owner_set(EMPTY, {'bank.journal': V}, {'company': [C1]})
r, e = rpc(ADMIN2, 'access_set', {'user': EMPTY, 'scopes': {'company': [C1, C2]}})
ok(G, 'п.1: админ без банка не добавляет организацию человеку с банком', e is not None and e[1] in ('owner_only_area', 'more_than_mine'), e or r)
owner_set(EMPTY, {'bank.journal': V}, {'company': [C1, C2]})
r, e = rpc(ADMIN2, 'access_set', {'user': EMPTY, 'scopes': {'company': [C1]}})
ok(G, 'п.1: сузить организации человеку с банком админ может', e is None, e)
owner_set(ADMIN2, {'sys.users': E, 'ref.cps': E}, {'company': [C1]})
owner_set(EMPTY, {}, {'company': ['*']})
r, e = rpc(ADMIN2, 'access_set', {'user': EMPTY, 'areas': {'ref.cps': E}})
ok(G, 'п.1: админ с одной организацией не даёт «Контрагенты» человеку со всеми организациями', e is not None and e[1] in ('owner_only_area', 'more_than_mine'), e or r)
owner_set(EMPTY, {'ref.cps': V}, {'company': [C1]})
r, e = rpc(ADMIN2, 'access_set', {'user': EMPTY, 'areas': {}})
ok(G, 'п.1: снять права админ может', e is None, e)
cur.execute("rollback to savepoint aud")

# п. 2: сырые таблицы напрямую не читаются
for who, sql in ((ADMIN, "select iban, note from public.employees"), (ADMIN, "select note from public.counterparties"),
                 (NARROW, "select * from public.spend_requests"), (NARROW, "select * from public.spend_request_events"),
                 (NARROW, "select * from public.cash_ops"), (NARROW, "select * from public.bank_transactions")):
    rows, e = as_user(who, sql)
    ok(G, f'п.2: прямое чтение закрыто — {sql.split(" from ")[1]}', denied(e), rows)
rows, e = as_user(NARROW, "select coalesce(json_agg(x), '[]') from (select note from public.site_counterparties) x")
ok(G, 'п.2: примечание контрагента без права на свободный текст скрыто', 'ТаємнаПримітка' not in txt(rows), e or txt(rows)[:200])
rows, e = as_user(ADMIN, "select coalesce(json_agg(x), '[]') from (select note from public.site_counterparties) x")
ok(G, 'п.2: с правом на свободный текст примечание видно', 'ТаємнаПримітка' in txt(rows), e or txt(rows)[:200])
cur.execute("savepoint staff")
owner_set(NARROW, {'ref.staff': V, 'salary.sheet': V}, {'company': [C1]})
rows, e = as_user(NARROW, "select public.staff_list()")
ok(G, 'п.2: сотрудники — только своей организации', 'Працівник Один' in txt(rows) and 'Працівник Два' not in txt(rows) and 'UA663052990000026006666666666' not in txt(rows), e or txt(rows)[:300])
ok(G, 'п.2: полный счёт сотрудника без права на реквизиты скрыт', 'UA553052990000026005555555555' not in txt(rows), txt(rows)[:300])
r, e = rpc(NARROW, 'timesheet_month', {'month': '2026-12-01'})
ok(G, 'п.2: табель — без сотрудника чужой организации', denied(e) or 'Працівник Два' not in txt(r), e or txt(r)[:300])
cur.execute("rollback to savepoint staff")

# п. 3: файлы актов сверки — только своей организации
cur.execute("savepoint files")
owner_set(NARROW, {'bank.recon': E}, {'company': [C1]})
rows, e = as_user(NARROW, "select name from storage.objects where bucket_id = 'reconcile-files'")
ok(G, 'п.3: видит файл акта только своей организации', rows is not None and len(rows) == 1 and '11111111' in rows[0][0], e or rows)
rows, e = as_user(NARROW, "delete from storage.objects where bucket_id = 'reconcile-files' and name like '%22222222%' returning name")
ok(G, 'п.3: файл акта чужой организации удалить нельзя', denied(e) or not rows, rows)
rows, e = as_user(NARROW, "insert into storage.objects (bucket_id, name) select 'reconcile-files', a.id || '/x.pdf' from public.reconciliation_acts a where a.company_code = '22222222' returning name")
ok(G, 'п.3: в акт чужой организации файл не положить', denied(e) or not rows, rows)
rows, e = as_user(NARROW, "insert into storage.objects (bucket_id, name) values ('reconcile-files', 'not-an-act/x.pdf') returning name")
ok(G, 'п.3: файл без акта не положить', denied(e) or not rows, rows)
rows, e = as_user(NARROW, "insert into storage.objects (bucket_id, name) select 'reconcile-files', a.id || '/x.pdf' from public.reconciliation_acts a where a.company_code = '11111111' returning name")
ok(G, 'п.3: в акт своей организации файл положить можно', e is None and rows, e)
cur.execute("rollback to savepoint files")

# п. 4: журнал регистрации
cur.execute("savepoint jr")
owner_set(ADMIN2, {'sys.users': E, 'sys.journal': V, 'bank.journal': V}, {'company': [C1]})
rows, e = as_user(ADMIN2, "select count(*) from public.audit_log")
ok(G, 'п.4: делегированный админ не читает журнал напрямую', denied(e) or rows[0][0] == 0, rows)
r, e = rpc(ADMIN2, 'app_audit_list', {'limit': 500})
ok(G, 'п.4: в журнале нет строк о чужой организации и чужих сотрудниках', 'АудитЧужий' not in txt(r) and '"amount": 555' not in txt(r) and 'UA663052990000026006666666666' not in txt(r) and '"8102"' not in txt(r), e or txt(r)[:300])
ok(G, 'п.4: строка о своей организации в журнале есть', 'AUD1' in txt(r), e or txt(r)[:300])
# проверка Дота 23.12 (audit_row_ok): продажи и молоко без организации, противоречивые и кривые признаки организации в банке
owner_set(ADMIN2, {'sys.users': E, 'sys.journal': V, 'bank.journal': V, 'sales.orders': V, 'milk.docs': V}, {'company': [C1]})
r, e = rpc(ADMIN2, 'app_audit_list', {'limit': 500})
for m, label in (('АудитПродажі', 'продажи без организации — не видны при одной организации'), ('АудитМолоко', 'молоко без организации — не видно при одной организации'),
                 ('АудитСуперечить', 'банк: чужая company_id при своём коде — не видна'), ('АудитКривий', 'банк: непонятная company_id — не видна')):
    ok(G, 'п.4: ' + label, e is None and m not in txt(r), e or txt(r)[:300])
owner_set(ADMIN2, {'sys.users': E, 'sys.journal': V, 'sales.orders': V, 'milk.docs': V}, {'company': ['*']})
r, e = rpc(ADMIN2, 'app_audit_list', {'limit': 500})
ok(G, 'п.4: при «все организации» продажи и молоко в журнале видны', e is None and 'AUD3' in txt(r) and 'AUD4' in txt(r), e or txt(r)[:300])
# ревью Дота 23.12: касса не заменяет организацию, обе версии записи, свои действия по текущим правам, записи без таблицы без данных
cur.execute("update public.cash_desks set company_id = %s where id = %s", (C2, D2))
owner_set(ADMIN2, {'sys.users': E, 'sys.journal': V, 'bank.journal': V, 'cash.journal': V}, {'company': [C1], 'desk': [D1, D2]})
r, e = rpc(ADMIN2, 'app_audit_list', {'limit': 500})
for m, label in (('АудитЛишеКаса', 'касса без организации у записи и у кассы — не видна при одной организации'),
                 ('АудитКасаЧужоїОрг', 'своя организация в записи, но касса чужой организации — не видна'),
                 ('АудитСтараВерсія', 'старая версия записи о чужой организации — запись не видна'),
                 ('АудитСвоєЧуже', 'своё действие с данными чужой организации — не видно'),
                 ('АудитКопія', 'запись без таблицы: данные не показываются')):
    ok(G, 'п.4 (23.12): ' + label, e is None and m not in txt(r), e or txt(r)[:300])
ok(G, 'п.4 (23.12): своя касса своей организации видна, выпуск сайта виден с данными, запись о копии видна без данных',
   e is None and 'АудитКасаСвоя' in txt(r) and 'АудитВипуск' in txt(r) and 'AUD12' in txt(r), e or txt(r)[:300])
r, e = rpc(NARROW, 'app_audit_list', {'limit': 500})
ok(G, 'п.4 (23.12): без журнала свои действия — только по текущим правам', e is None and 'АудитВласнеЧуже' not in txt(r) and 'АудитВласнеСвоє' in txt(r), e or txt(r)[:300])
rows, e = as_user(OWNER, "select count(*) from public.audit_log")
ok(G, 'п.4: владелец читает журнал целиком', rows and rows[0][0] > 0, e)
cur.execute("rollback to savepoint jr")

# п. 5: заявки — свободный текст и ошибки банка
rows, e = as_user(NARROW, "select coalesce(json_agg(x), '[]') from (select decision_note, paid_note, bank_error, source_account from public.site_spend_requests) x")
ok(G, 'п.5: решение, отметка об оплате и ошибка банка без права скрыты', not any(m in txt(rows) for m in ('РішенняТаємне', 'ОплатаТаємна', 'ПомилкаБанкуТаємна')), e or txt(rows)[:300])
ok(G, 'п.5: с банком своей организации свой счёт списания виден', 'UA113052990000026001111111111' in txt(rows), txt(rows)[:300])
cur.execute("savepoint src")
owner_set(NARROW, {'spend.own': E}, {'company': [C1]})
rows, e = as_user(NARROW, "select coalesce(json_agg(x), '[]') from (select source_account from public.site_spend_requests) x")
ok(G, 'п.5: без права на банк счёт списания в заявке — без полного номера', not FULL_IBAN.search(txt(rows)), e or txt(rows)[:300])
cur.execute("rollback to savepoint src")
rows, e = as_user(ADMIN, "select coalesce(json_agg(x), '[]') from (select decision_note, bank_error from public.site_spend_requests) x")
ok(G, 'п.5: со свободным текстом решение видно, ошибка банка — только с правом банковской отправки', 'РішенняТаємне' in txt(rows) and 'ПомилкаБанкуТаємна' not in txt(rows), e or txt(rows)[:300])
rows, e = as_user(NARROW, "select coalesce(json_agg(x), '[]') from public.site_spend_events x")
ok(G, 'п.5: история заявки — примечание чужого человека скрыто', 'ПодіяТаємна' not in txt(rows) and 'decide' in txt(rows), e or txt(rows)[:300])
cur.execute("""select count(*) from pg_proc p where p.pronamespace = 'app_private'::regnamespace and p.proname like '%%\\_\\_raw'
               and has_function_privilege('anon', p.oid, 'execute')""")
ok(G, 'п.5: внутренние функции без маски недоступны без входа', cur.fetchone()[0] == 0)

# ---------- 10. Журнал изменений прав ----------
G = '10. Журнал изменений прав'
cur.execute("select count(*) from public.audit_log where section in ('access', 'users') or (old_data::text || new_data::text) like '%bank.journal%'")
ok(G, 'каждая выдача прав записана в журнал', cur.fetchone()[0] >= 7)

cx.rollback()

# ---------- итог ----------
fails = [r for r in results if not r[2]]
out = []
cur_g = None
for g, n, k, d in results:
    if g != cur_g:
        out.append(f'\n## {g}')
        cur_g = g
    out.append(f"- {'✓' if k else '✗'} {n}" + (f"\n    {d}" if d else ''))
print('\n'.join(out))
print(f'\nИтого: {len(results) - len(fails)} из {len(results)} прошли, ошибок {len(fails)}')
sys.exit(1 if fails else 0)
