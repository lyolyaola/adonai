#!/usr/bin/env python3
"""JOURNALS-FILTER-001: отбор и сортировка на сервере. python3 run.py <база>. FAIL -> код 1."""
import json, subprocess, sys
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; bad = 0
D = {k: '00000000-0000-0000-0000-00000000d00' + str(k) for k in (1, 2, 3)}; C = {k: '00000000-0000-0000-0000-00000000c00' + str(k) for k in (1, 2)}
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip().split('\n')[-1]
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
one = lambda q: sql(q, None, None)
def rpc(fn, u, p):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$::jsonb)", u); return o if o.startswith('ERR') else json.loads(o)
J = lambda u='a3', **p: rpc('cash_journal', u, p); F = lambda u='a3', **p: rpc('cash_flt', u, p)
def ids(r): return r if isinstance(r, str) else [x['id'] for x in r['rows']]
S = lambda r: sorted(ids(r)) if not isinstance(r, str) else r
c = lambda f, op, *v, **k: dict(f=f, op=op, **({'v': list(v)} if v else {}), **k)
Q = lambda *L, u='a3', **p: S(J(u, conds=list(L), **p))
ALL = S(J()); err = lambda x: isinstance(x, str) and x.split('ERROR:')[-1].strip()

T('кассир видит свои кассы без чужой организации', ALL, [5001, 5002, 6001, 6002, 6003, 6004, 6005, 6006, 6007, 6008, 6009])
T('порядок без сортировки прежний: новые сверху', ids(J()), sorted(ALL, key=lambda i: (one(f'select op_at from public.cash_ops where id={i}'), i), reverse=True))
# каждое поле
T('контрагент равно', Q(c('who', 'in', '9003')), [5001, 6001, 6002, 6006, 6007]); T('контрагент не равно: пустые остаются', Q(c('who', 'nin', '9003')), [5002, 6003, 6004, 6005, 6008, 6009])
T('несколько значений сразу', Q(c('who', 'in', '9003', '9001')), [5001, 5002, 6001, 6002, 6006, 6007]); T('контрагент содержит, без учёта букв', Q(c('who', 'has', a='азс')), [5001, 6001, 6002, 6006, 6007])
T('контрагент без карточки: по тексту', Q(c('who', 'in', 'n:Ящик')), [6003]); T('перемещение: по второй кассе', Q(c('who', 'in', 'n:Каса Північ')), [6004])
T('договор равно, по ключу', Q(c('contract', 'in', 'K1')), [6001, 6006, 6007]); T('договор не указан', Q(c('contract', 'empty')), [5001, 5002, 6003, 6004, 6005, 6008, 6009]); T('договор указан', Q(c('contract', 'filled')), [6001, 6002, 6006, 6007])
T('кому выдано', Q(c('pers', 'in', 'Водій Петро')), [6006]); T('касса', Q(c('desk', 'in', D[2])), [6005]); T('касса не равно', Q(c('desk', 'nin', D[1], D[3])), [6005])
T('организация МК', Q(c('co', 'in', 'none')), [5001, 6003, 6004, 6005, 6006, 6007, 6008, 6009]); T('организация', Q(c('co', 'in', C[1])), [5002, 6001, 6002])
T('вид документа', Q(c('doc', 'in', 'in')), [5002, 6003, 6005]); T('вид операции не равно', Q(c('kind', 'nin', 'supplier', 'other_out')), [5002, 6003, 6004, 6005])
T('номер: содержит', Q(c('no', 'has', a='-60')), [6001, 6002, 6003, 6004, 6005, 6008, 6009]); T('номер: равно', Q(c('no', 'in', 'РКО-602')), [6002]); T('номер по-украински и по-английски', (Q(c('no', 'has', a='ВКО-602')), Q(c('no', 'has', a='CP-602')), Q(c('no', 'has', a='CR-603'))), ([6002], [6002], [6003]))
T('номер один-эс', Q(c('no', 'in', 'ЦБ-6')), [6006]); T('дата от и до', Q(c('tm', 'btw', a='2026-12-03', b='2026-12-05')), [6003, 6004, 6005, 6006, 6007]); T('дата не равно', len(Q(c('tm', 'nbtw', a='2026-12-03', b='2026-12-03'))), 8)
T('сумма от и до', Q(c('sum', 'btw', a='100', b='200')), [6001, 6002, 6008]); T('сумма только от', Q(c('sum', 'btw', a='300')), [5001, 5002, 6003]); T('копейки точно', Q(c('sum', 'btw', a='100.50', b='100.5')), [6001, 6008])
T('статья', Q(c('item', 'in', 'Топливо')), [5001, 6001, 6006]); T('подразделение', Q(c('dept', 'in', 'Роздріб')), [6006]); T('ответственный', Q(c('whos', 'in', 'Власниця')), [6003]); T('учёт', Q(c('b', 'in', 'both')), [6001] if one("select acc from public.cash_ops where id=5002") != 'both' else [5002, 6001])
T('источник', Q(c('src', 'in', '1c')), [5001, 6006, 6007]); T('отменённые', Q(c('st', 'in', 'off')), [6009]); T('валюта', Q(c('cur', 'in', 'USD')), [])
T('несколько условий вместе', Q(c('who', 'in', '9003'), c('contract', 'in', 'K1'), c('sum', 'btw', b='99')), [6006, 6007]); T('условия вместе с прежними отборами и периодом', Q(c('contract', 'filled'), dir='out', desks=[D[1]], **{'from': '2026-12-02', 'to': '2026-12-31'}), [6002])
r = J(conds=[c('contract', 'in', 'K1')]); T('итоги считаются по отбору, а не по странице', (float(r['totals']['expense']), r['totals']['count'], r['filtered']), (200.5, 3, True)); T('без условий пометки «отобрано» нет', J()['filtered'], False)
# связанные
T('связанные: перемещение', Q(c('link', 'in', '6004')), [6004, 6005]); T('связанные: одна накладная', Q(c('link', 'in', '6006')), [6006, 6007]); T('связанные: без связей — только сам', Q(c('link', 'in', '6008')), [6008])
T('связанные с чужим ордером: пусто', Q(c('link', 'in', '6010')), []); T('связанные у второго кассира: только его касса', Q(c('link', 'in', '6005'), u='a7'), [6005])
# права
T('ордер чужой организации отбором не достать', (Q(c('sum', 'btw', a='999', b='999')), Q(c('contract', 'in', 'K9')), Q(c('co', 'in', C[2])), Q(c('no', 'in', 'РКО-610'))), ([], [], [], []))
T('владелец его видит', Q(c('no', 'in', 'РКО-610'), u='a1'), [6010]); T('назначение без права: отказ', err(J(conds=[c('purpose', 'has', a='Секрет')])), 'not_allowed'); T('порядок по назначению без права: отказ', err(J(sort=[{'f': 'purpose'}])), 'not_allowed')
T('поиск без права не подсказывает назначение', (S(J(q='Секретна')), S(J(q='UA213223130000026007233566001'))), ([], []))
T('поиск в книге без права тоже не подсказывает', '6003' in json.dumps(rpc('cash_book', 'a3', {'desk': D[1], 'from': '2026-12-01', 'to': '2026-12-10', 'q': 'Секретна'})), False)
T('сам текст тоже скрыт', all(x.get('purpose') is None for x in J()['rows']), True)
one(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}','data.free_text',true,false) returning area")
T('с правом: назначение отбирается и ищется', (Q(c('purpose', 'has', a='секрет')), S(J(q='Секретна')), Q(c('purpose', 'in', 'Секретна премія'))), ([6003], [6003], [6003])); T('назначение пустое', Q(c('purpose', 'empty')), [6002, 6004, 6005])
T('полный номер счёта без права: ни поиском, ни отбором', (S(J(q='0026007233566')), Q(c('purpose', 'has', a='0026007233566'))), ([], [])); m = [x['purpose'] for x in J()['rows'] if x['id'] == 6001][0]; T('по видимой части текста отбирается', ('…6001' in m, Q(c('purpose', 'in', m))), (True, [6001]))
T('без журнала кассы: отказ', (err(J('a6')), err(F('a6', action='values', field='who'))), ('not_allowed', 'not_allowed')); T('аноним: отказ', 'permission denied' in sql("select public.cash_flt('{}'::jsonb)", None, 'anon'), True)
T('внутренние функции закрыты', 'permission denied' in sql(f"select app_private.cash_flt_fn('{{}}'::jsonb)", 'a3'), True); T('таблица истории закрыта', 'permission denied' in sql("select count(*) from app_private.jr_hist", 'a3'), True)
# плохой запрос
for n, L in [('неизвестное поле', [c('amount; drop', 'in', '1')]), ('неизвестное сравнение', [c('who', 'like', 'x')]), ('сумма не число', [c('sum', 'btw', a='abc')]), ('дата не дата', [c('tm', 'btw', a='32.13')]), ('пустой список', [dict(f='who', op='in', v=[])]), ('не список', {'f': 'who'}), ('чужой тип', [c('sum', 'in', '1')]), ('связь по тексту', [c('link', 'in', "1' or 1")])]: T('отказ: ' + n, err(J(conds=L)), 'bad_filter')
T('отказ: порядок по неизвестному', (err(J(sort=[{'f': 'x'}])), err(J(sort=[{'f': 'who'}] * 4))), ('bad_sort', 'bad_sort')); T('символы % и _ — просто символы', Q(c('who', 'has', a='%')), [])
# порядок
o = lambda *L, **p: ids(J(sort=[dict(f=f, d=d) for f, d in L], **p))
T('сумма по убыванию, равные — новые сверху', o(('sum', 'd'))[:6], [5002, 5001, 6003, 6002, 6008, 6001]); T('сумма по возрастанию', o(('sum', 'a'))[:3], [6009, 6007, 6005])
T('два поля: касса, потом сумма', o(('desk', 'a'), ('sum', 'd')), [5001, 6006, 6007, 6005, 5002, 6003, 6002, 6008, 6001, 6004, 6009]); T('дата по возрастанию', o(('tm', 'a'))[0], 6001)
T('пустые в конце в обе стороны', (o(('dept', 'a'))[:3], o(('dept', 'd'))[:3]), ([5001, 6007, 6006], [6006, 5001, 6007])); T('номера ПКО по числу', o(('no', 'a'))[:3], [6003, 6005, 5002])
T('порядок повторяется', o(('co', 'a')) == o(('co', 'a')), True); T('порядок не меняет итоги', J(sort=[{'f': 'sum', 'd': 'd'}])['totals'], J()['totals'])
# значения для окна
V = lambda f, q='', u='a3': [x['v'] for x in F(u, action='values', field=f, q=q)]
T('значения договора: с названием', F(action='values', field='contract', q='поставки'), [{'v': 'K1', 'n': '000001 · Договір поставки', 'sub': None}]); T('чужой договор не предлагается', 'K9' in V('contract'), False); T('контрагенты только из видимых ордеров', (sorted(V('who')), V('who', 'мята')), (['9001', '9003', '9004', 'n:Каса Північ', 'n:Каса Центр', 'n:Ящик'], ['9004']))
T('подразделения, статьи, ответственные, кому', (sorted(V('dept')), V('item'), sorted(V('whos')), V('pers')), (['Виробництво', 'Роздріб'], V('item'), sorted(V('whos')), ['Водій Петро'])); T('назначение списком не выдаётся', err(F(action='values', field='purpose')), 'bad_action')
T('контрагенты: у перемещения предлагается вторая касса, и по ней отбирает', (F(action='values', field='who', q='північ'), Q(c('who', 'in', *V('who', 'північ')))), ([{'v': 'n:Каса Північ', 'n': 'Каса Північ', 'sub': None}], [6004]))
# история
H = lambda u='a3': [x['data'].get('label') for x in F(u, action='hist')]
F(action='hist_save', data={'label': 'один', 's': {'c': []}}); F(action='hist_save', data={'label': 'два', 's': {'c': []}}); F(action='hist_save', data={'label': 'один', 's': {'c': []}}); T('история: свежие сверху, без повторов', H(), ['один', 'два']); T('история у каждого своя', H('a7'), [])
for i in range(15): F(action='hist_save', data={'label': str(i), 's': {'c': []}})
T('история: не больше двенадцати', (len(H()), H()[0]), (12, '14')); T('история: большой мусор отклонён', err(F(action='hist_save', data={'x': 'я' * 7000})), 'bad_filter')
one(f"delete from public.user_scope where user_id='{U('a3')}' and ref='{D[2]}' returning ref"); T('права изменились: прежние отборы не показываются', H(), []); T('и отбор по закрытой кассе пуст', Q(c('desk', 'in', D[2])), [])
# кассовая книга
B = lambda **p: rpc('cash_book', 'a3', {'desk': D[1], 'from': '2026-12-01', 'to': '2026-12-10', **p}); bi = lambda r: r if isinstance(r, str) else sorted(x['id'] for d in r['days'] for x in d['rows'])
T('книга без отбора', (bi(B()), B()['filtered']), ([6001, 6002, 6003, 6004, 6008], False)); b = B(conds=[c('contract', 'in', 'K1')]); T('книга: те же условия', (bi(b), b['filtered']), ([6001], True)); T('книга: остатки прежние', b['closing'], B()['closing'])
T('книга: отбор по статье теперь работает', bi(B(items=['Топливо'])), [6001]); T('книга: связанные', bi(B(conds=[c('link', 'in', '6005')])), [])
T('книга: плохое условие отклонено', err(B(conds=[c('x', 'in', '1')])), 'bad_filter')
sys.exit(1 if bad else 0)
