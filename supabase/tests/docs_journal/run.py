#!/usr/bin/env python3
"""JOURNALS-001: общий журнал документов. python3 run.py <база>. FAIL -> код 1."""
import json, subprocess, sys
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; bad = 0
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.strip().split('\n')[-1]
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
one = lambda q: sql(q, None, None)
def rpc(fn, u, p):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$::jsonb)", u); return o if o.startswith('ERR') else json.loads(o)
J = lambda u, k, **p: rpc('docs_journal', u, dict(kind=k, **p)); ids = lambda r: r if isinstance(r, str) else [x['id'] for x in r['rows']]
c = lambda f, op, *v, **k: dict(f=f, op=op, **({'v': list(v)} if v else {}), **k); Q = lambda u, k, *L, **p: sorted(ids(J(u, k, conds=list(L), **p)))
NO = 'ERR not_allowed'
# источники
r = J('a1', 'order'); T('заказы: один-эс и сайт вместе, новые сверху', ids(r), ['803', '802', 'Z2', '801', 'Z1']); T('метка источника у каждой строки', {x['id']: x['src'] for x in r['rows']}, {'803': 'site', '802': 'site', 'Z2': '1c', '801': 'site', 'Z1': '1c'})
T('итог без отменённых', (float(r['total']['sum']), r['total']['n'], r['total']['off'], r['total']['site']), (1633.0, 5, 1, 3)); T('отбор «только сайт»', Q('a1', 'order', c('src', 'in', 'site')), ['801', '802', '803']); T('отбор «только один-эс»', Q('a1', 'order', c('src', 'in', '1c')), ['Z1', 'Z2'])
T('один клиент из двух источников — один отбор', Q('a1', 'order', c('cp', 'in', '9201')), ['801', 'Z1'])
r = J('a1', 'sale'); T('реализации: снятый с обмена не виден, помеченный виден', ids(r), ['S6', 'S4', 'S3', 'S2', 'S1']); T('помеченный на удаление не входит в сумму', (float(r['total']['sum']), r['total']['off']), (1950.5, 1)); T('одинаковый номер у разных организаций — две строки', Q('a1', 'sale', c('no', 'in', 'РН-1')), ['S1', 'S3'])
T('возвраты, перемещения, поступления открываются', [ids(J('a1', k)) for k in ('ret', 'move', 'main', 'retsup', 'proc')], [['B1'], ['T2', 'T1'], ['M1'], [], []])
x = J('a1', 'move')['rows'][1]; T('перемещение: откуда и куда', (x['wh'], x['wh2']), ('Склад Центр', 'Склад Магазин')); T('контрагент помечен на удаление', J('a1', 'main')['rows'][0]['cp_del'], True)
# отборы и порядок
T('период', ids(J('a1', 'sale', **{'from': '2026-12-20', 'to': '2026-12-20'})), ['S1']); T('клиент содержит', Q('a1', 'sale', c('cp', 'has', a='верб')), ['S2']); T('склад', Q('a1', 'sale', c('wh', 'in', 'Справочник.Склады:W2')), ['S2'])
T('сумма от и до', Q('a1', 'sale', c('sum', 'btw', a='100', b='800')), ['S2', 'S3', 'S6']); T('агент и маршрут', Q('a1', 'sale', c('agent', 'in', 'Агент Тарас'), c('route', 'has', a='маршрут')), ['S1']); T('подразделение не указано', len(Q('a1', 'sale', c('dept', 'empty'))), 5)
T('оплачено частично', Q('a1', 'sale', c('paid', 'in', 'part')), ['S1']); T('оплачено', Q('a1', 'sale', c('paid', 'in', 'yes')), ['S2']); T('не оплаченные', Q('a1', 'sale', unpaid=True), ['S1']); T('договор', Q('a1', 'sale', c('contract', 'in', 'K1')), ['S1']); T('бухгалтерский учёт', Q('a1', 'sale', c('b', 'in', 'mgmt')), ['S3'])
T('состояние', Q('a1', 'sale', c('st', 'in', 'del')), ['S6']); T('порядок по сумме', ids(J('a1', 'sale', sort=[dict(f='sum', d='d')])), ['S1', 'S3', 'S6', 'S2', 'S4']); T('порядок по клиенту, потом по сумме', ids(J('a1', 'sale', sort=[dict(f='cp', d='d'), dict(f='sum', d='a')])), ['S2', 'S4', 'S6', 'S3', 'S1'])
T('порядок по складу по названию', ids(J('a1', 'move', sort=[dict(f='wh2', d='a')])), ['T1', 'T2']); r = J('a1', 'sale', lim=2); T('страницы: первая', (ids(r), r['has_more'], r['total']['n']), (['S6', 'S4'], True, 5)); T('страницы: дальше', ids(J('a1', 'sale', lim=2, off=2)), ['S3', 'S2'])
T('поиск по номеру, коду и ЕДРПОУ', [sorted(ids(J('a1', 'sale', q=q))) for q in ('рн-2', '00-2', '40000002')], [['S2']] * 3); T('знак % в поиске — просто знак', ids(J('a1', 'sale', q='%')), []); T('неизвестное поле — отказ', J('a1', 'sale', conds=[c('пароль', 'in', 'x')]), 'ERR bad_filter'); T('неизвестный вид — отказ', J('a1', 'все'), 'ERR bad_kind')
# права
T('склад: только документы, где все склады его', ids(J('b1', 'sale')), ['S6', 'S1']); T('чужая организация не видна', 'S3' in ids(J('b1', 'sale')), False); T('перемещение на чужой склад не видно', ids(J('b1', 'move')), ['T2'])
T('нет права на вид документа', [J('b1', k) for k in ('order', 'ret', 'main')], [NO] * 3); T('директор без прав, без прав и без входа', [J('b4', 'sale'), J('a6', 'sale'), sql("select public.docs_journal('{\"kind\":\"sale\"}')", None, 'anon')[:22]], [NO, NO, 'ERR permission denied fo'[:22]])
T('торговый видит только свои заказы с сайта', ids(J('b3', 'order')), ['801']); T('торговый не откроет заказ один-эс по ключу', rpc('receipt_doc', 'b3', dict(kind='order', id='Z1')), NO); T('менеджер видит все заказы', len(ids(J('b2', 'order'))), 5)
T('чужой документ по ключу: своя организация, чужой склад — без сумм', rpc('receipt_doc', 'b1', dict(kind='sale', id='S2')).get('locked'), True); T('чужая организация по ключу — отказ', rpc('receipt_doc', 'b1', dict(kind='sale', id='S3')), NO); T('карточка заказа и перемещения', [rpc('receipt_doc', 'b2', dict(kind=k, id=i))['wh'] for k, i in (('order', 'Z1'), ('move', 'T1'))], ['Склад Центр'] * 2)
s1 = lambda u: next(x for x in J(u, 'sale')['rows'] if x['id'] == 'S1'); T('комментарий без права скрыт', s1('b1').get('comment'), None); T('счёт в комментарии закрыт маской', 'UA213223130000026007233566001' in json.dumps(J('b2', 'sale')), False); T('владелец видит комментарий целиком', 'UA213223130000026007233566001' in s1('a1')['comment'], True)
T('поиск по скрытому комментарию ничего не находит', ids(J('b1', 'sale', q='таємний')), []); T('прежний журнал тоже не находит', ids(rpc('receipt_journal', 'b1', dict(kind='sale', q='таємний'))), []); T('отбор по скрытому комментарию — отказ', J('b1', 'sale', conds=[c('comment', 'has', a='таєм')]), NO); T('поиск по полному счёту без права', ids(J('b2', 'sale', q='UA213223130000026007233566001')), [])
# окно отбора и история
F = lambda u, **p: rpc('docs_flt', u, p); T('виды по правам', [F(u, action='kinds') for u in ('b1', 'b3', 'b4')], [['sale', 'move'], ['order'], []]); T('значения клиентов по правам', [x['n'] for x in F('b1', action='values', kind='sale', field='cp')], ['Кафе Клен'])
T('организации по правам', [x['name'] for x in F('b1', action='orgs', kind='sale')], ['ТОВ Приклад']); T('значения закрытого вида — отказ', F('b1', action='values', kind='ret', field='cp'), NO)
F('b2', action='hist_save', kind='sale', data=dict(c=[c('wh', 'in', 'W1')])); T('история своя и у каждого вида своя', [len(F(u, action='hist', kind=k)) for u, k in (('b2', 'sale'), ('b2', 'ret'), ('b1', 'sale'))], [1, 0, 0])
# указатель
chk = lambda: json.loads(one('select app_private.onec_docs_check(0)')); T('указатель сходится с источником', (chk()['missing'], chk()['extra']), (0, 0))
one("update public.onec_raw set data = data || '{\"СуммаДокумента\": 1500, \"Склад\": \"Справочник.Склады:W2\"}' where id = 'S1'"); T('документ изменился в один-эс — журнал сразу новый', [(float(x['sum']), x['wh']) for x in J('a1', 'sale')['rows'] if x['id'] == 'S1'], [(1500.0, 'Склад Магазин')]); T('и права по новому складу', ids(J('b1', 'sale')), ['S6'])
one("update public.onec_raw set removed = true where id = 'S2'"); T('снят в один-эс — ушёл из журнала', 'S2' in ids(J('a1', 'sale')), False); one("update public.onec_raw set removed = false where id = 'S2'"); T('вернулся — снова виден один раз', ids(J('a1', 'sale')).count('S2'), 1)
one("delete from public.onec_raw where id = 'S4'"); T('удалён', 'S4' in ids(J('a1', 'sale')), False); T('повторная выгрузка не удваивает', one("insert into public.onec_raw(meta,id,kind,doc_at,removed,data) select meta,id,kind,doc_at,removed,data from public.onec_raw where id='S1' on conflict (meta,id) do update set data = excluded.data; select count(*) from app_private.onec_docs where id = 'S1'"), '1')
# странные данные из один-эс не останавливают обмен
for i, v in (('E1', '""'), ('E2', '"много"'), ('E3', 'null')): T(f'сумма {v}: документ принят, сумма неизвестна, не ноль', (one(f"insert into public.onec_raw(meta,id,kind,doc_at,removed,data) values ('Документ.ВозвратТоваровПоставщику','{i}','doc','2026-12-23 09:00+02',false,'{{\"Номер\":\"{i}\",\"Организация\":\"Справочник.Организации:O1\",\"Проведен\":\"\",\"СуммаДокумента\":{v}}}') returning 1"), next((x.get('sum') for x in J('a1', 'retsup')['rows'] if x['id'] == i), 'нет строки')), ('1', None))
one("alter table app_private.onec_docs add constraint t_bad check (no <> 'СЛОМ')"); T('указатель сломался — обмен идёт дальше, сверка видит пропуск', (one("insert into public.onec_raw(meta,id,kind,doc_at,removed,data) values ('Документ.ВозвратТоваровПоставщику','E9','doc',now(),false,'{\"Номер\":\"СЛОМ\"}') returning 1"), chk()['missing']), ('1', 1)); one("alter table app_private.onec_docs drop constraint t_bad"); one('select app_private.onec_docs_check(10)'); T('после починки добирается', chk()['missing'], 0)
one("delete from app_private.onec_docs where id = 'S1'"); T('потерянную строку указателя сверка находит и добирает', (chk()['missing'], json.loads(one('select app_private.onec_docs_check(10)'))['added'], chk()['missing']), (1, 1, 0)); T('указатель напрямую закрыт', sql('select count(*) from app_private.onec_docs', 'b2')[:21], 'ERR permission denied')
print('ИТОГ:', 'все проверки прошли' if not bad else f'не прошло {bad}'); sys.exit(bad > 0)
