#!/usr/bin/env python3
"""CASH-FAST-001: ввод строками. python3 run.py <база>. FAIL -> код 1."""
import json, subprocess, sys, threading, datetime
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; bad = 0
D = {k: '00000000-0000-0000-0000-00000000d00' + str(k) for k in (1, 2, 3)}; C = {k: '00000000-0000-0000-0000-00000000c00' + str(k) for k in (1, 2)}
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip().split('\n')[-1]
def f(u, **p):
    o = sql(f"select public.cash_fast($j${json.dumps(p, ensure_ascii=False)}$j$)", u); return o if o.startswith('ERR') else json.loads(o)
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
one = lambda q: sql(q, None, None)
TD = one("select (now() at time zone 'Europe/Kyiv')::date"); I = lambda n: f'10000000-0000-0000-0000-{n:012d}'
def row(n, **k):
    d = dict(dt=TD, desk=D[1], cp=9001, kind='retail', co=C[1], purp='Выручка'); d.update(k); d = {a: b for a, b in d.items() if b is not None}; return {'id': I(n), 'data': d}
ops = lambda: int(one('select count(*) from public.cash_ops')); err = lambda r, i=0: r['rows'][i].get('err')
bal = lambda k: float(one(f"select app_private.cash_balance('{D[k]}')"))
# подсказка до любых новых ордеров: в истории только посев
T('подсказка по истории один-эс: вид, статья, подразделение; чужой номер накладной не берётся', f('a3', action='hint', cp=9003), {'in': {}, 'out': {'kind': 'supplier', 'item': 5, 'dept': 'G2'}})
T('подсказка не выдаёт чужую организацию', (f('a3', action='hint', cp=9004), f('a1', action='hint', cp=9004)['in'].get('purpose')), ({'in': {}, 'out': {}}, 'Чужа організація'))
# назначение платежа в подсказке: только с правом «Видит комментарии и назначения платежей» (Дот, 24.12.2026)
acc = lambda area: one(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}','{area}',true,false) returning area")
H = lambda: f('a3', action='hint', cp=9001)
T('подсказка без права: вид операции есть, назначения нет', (H()['in'].get('kind'), 'Выручка за день' in json.dumps(H(), ensure_ascii=False)), ('retail', False))
acc('data.free_text'); T('подсказка с правом: назначение есть', H()['in'].get('purpose'), 'Выручка за день')
one("update public.cash_ops set purpose='За товар UA213223130000026007233566001' where id=5002 returning id")
T('подсказка: назначение с полным номером счёта без права на номера не подставляется', ('purpose' in H()['in'], '26007233566001' in json.dumps(H())), (False, False))
acc('data.iban_full'); T('подсказка: с правом на номера подставляется целиком', H()['in'].get('purpose'), 'За товар UA213223130000026007233566001')
one("update public.cash_ops set purpose='Выручка за день' where id=5002 returning id"); one(f"delete from public.user_access where user_id='{U('a3')}' and area like 'data.%' returning area")
# черновики
b0, n0 = bal(1), ops()
T('черновик сохраняется', f('a3', action='save', rows=[row(1, **{'in': 100})]), {'posted': []})
T('черновик не меняет остаток и журнал', (bal(1), ops()), (b0, n0))
r = f('a3', action='refs')
T('черновик возвращается после обновления страницы, с именем контрагента', [(x['id'], x['data']['in'], x['data']['cpn']) for x in r['rows']], [(I(1), 100, 'Точка Ромашка')])
T('подразделения из один-эс, удалённых нет', [x['name'] for x in r['depts']], ['Виробництво', 'Роздріб'])
T('видно, какая касса ведётся в один-эс', sorted((x['id'][-1], x['ledger']) for x in r['desks']), [('1', 'adonai'), ('2', 'adonai'), ('3', '1c')])
T('чужие черновики не видны', f('a1', action='refs')['rows'], [])
f('a1', action='save', rows=[row(1, **{'in': 999})]); T('чужой черновик не переписать', f('a3', action='refs')['rows'][0]['data']['in'], 100)
T('чужой черновик не провести', err(f('a1', action='post', rows=[row(1, **{'in': 999})])), 'not_allowed')
f('a3', action='save', rows=[{'id': I(2), 'data': {'in': 5, 'evil': 'x', 'purp': 'я' * 900, 'auto': {'kind': 1}}}])
z = [x for x in f('a3', action='refs')['rows'] if x['id'] == I(2)][0]['data']
T('лишние поля не хранятся, длинный текст обрезан', (sorted(z), len(z['purp'])), (['auto', 'in', 'purp'], 500))
T('удаление черновика', (f('a3', action='drop', id=I(2)), len(f('a3', action='refs')['rows'])), ({'ok': True}, 1))
T('удалённая строка из второй вкладки не проводится', err(f('a3', action='post', rows=[row(2, **{'in': 5})])), 'draft_gone')
# проведение
r = f('a3', action='post', rows=[row(1, **{'in': 100}, dept='G1')]); o1 = r['rows'][0]
T('проведение: ПКО с номером', (o1['dir'], o1['no'] > 950, bal(1), ops()), ('in', True, b0 + 100, n0 + 1))
T('повтор той же строки: тот же ордер, второго нет', (f('a3', action='post', rows=[row(1, **{'in': 100})])['rows'][0]['op'], ops()), (o1['op'], n0 + 1))
T('повтор с другой суммой ничего не меняет', (f('a3', action='post', rows=[row(1, **{'in': 777})])['rows'][0]['op'], float(one(f"select amount from public.cash_ops where id={o1['op']}"))), (o1['op'], 100.0))
T('сохранение проведённой строки сообщает, что она проведена', f('a3', action='save', rows=[row(1, **{'in': 1})]), {'posted': [I(1)]})
T('проведённая строка ушла из черновиков', f('a3', action='refs')['rows'], [])
j = json.loads(sql(f"select public.cash_journal('{{\"from\":\"{TD}\",\"to\":\"{TD}\"}}')", 'a3')); jr = j['rows'][0]
T('ордер в обычном журнале: вид, подразделение, автор', (jr['kind'], jr['onec_dept'], jr['entered_by_name'], jr['counterparty']), ('retail', 'Роздріб', 'Касирка', 'Точка Ромашка'))
T('подразделение ордеров один-эс как было', json.loads(sql('select public.cash_journal(\'{"from":"2026-12-20","to":"2026-12-20"}\')', 'a3'))['rows'][0]['onec_dept'], 'Виробництво')
T('запись в журнале регистрации есть', int(one(f"select count(*) from public.audit_log where tbl='cash_ops' and row_id='{o1['op']}'")) > 0, True)
# две одновременные отправки
rs = []; th = [threading.Thread(target=lambda: rs.append(f('a3', action='post', rows=[row(3, **{'in': 10}), row(4, **{'in': 20})]))) for _ in range(6)]
n1 = ops(); [t.start() for t in th]; [t.join() for t in th]
T('6 одновременных отправок двух строк: 2 ордера', (ops() - n1, len({x['op'] for r in rs for x in r['rows']})), (2, 2))
# ошибки по строкам
n1 = ops(); g = f('a3', action='post', rows=[row(10, **{'in': 11}), row(11, **{'in': 12}, kind=None), row(12, **{'in': 13}, cp=9004, kind='buyer')])
T('одна ошибка не мешает остальным', ([x.get('err') for x in g['rows']], ops() - n1), ([None, 'bad_kind', None], 2))
T('строка с ошибкой осталась черновиком', [x['id'] for x in f('a3', action='refs')['rows']], [I(11)])
f('a3', action='drop', id=I(11))
E = lambda n, name, want, **k: T(name, err(f('a3', action='post', force=True, rows=[row(n, **k)])), want)
E(20, 'и приход, и расход в одной строке', 'bad_amount', **{'in': 5, 'out': 5}); E(21, 'нет суммы', 'bad_amount'); E(22, 'отрицательная сумма', 'bad_amount', **{'in': -5})
E(23, 'не число', 'bad_row', **{'in': 'абв'}); E(24, 'будущая дата', 'bad_time', **{'in': 5}, dt=str(datetime.date.fromisoformat(TD) + datetime.timedelta(1)))
E(25, 'нет контрагента', 'need_cp', out=5, cp=None, kind='supplier'); E(26, 'вид не той стороны', 'bad_kind', **{'in': 5}, kind='supplier')
E(27, 'банк и перемещение только через форму', 'use_form', out=5, kind='to_bank'); E(28, 'чужая организация', 'not_allowed', **{'in': 5}, co=C[2])
E(29, 'нет такого контрагента', 'bad_counterparty', **{'in': 5}, cp=123456); E(30, 'нет такого подразделения', 'bad_dept', **{'in': 5}, dept='ZZ')
E(31, 'касса ведётся в один-эс: второго ордера не будет', 'desk_1c', **{'in': 5}, desk=D[3], co=None)
E(32, 'бухучёт в кассе без организации', 'desk_no_company', **{'in': 5}, desk=D[2], b=1); E(33, 'бухучёт без организации', 'need_company', **{'in': 5}, co='none', b=1)
E(34, 'неизвестная касса', 'not_allowed', **{'in': 5}, desk='00000000-0000-0000-0000-00000000dfff')
T('после ошибок лишних ордеров нет', ops() - n1, 2)
# минус
b, n1 = bal(1), ops(); rr = [row(40, out=b - 10, cp=9003, kind='supplier'), row(41, out=50, cp=9003, kind='supplier')]
r = f('a3', action='post', rows=rr)
T('минус: сначала вопрос, ничего не проведено', (r['low'][0]['id'], r['low'][0]['short'], r['rows'], ops() - n1), (I(41), 40, [], 0))
r = f('a3', action='post', rows=rr, force=True); T('после «да» проведено', ([x.get('err') for x in r['rows']], bal(1)), ([None, None], -40))
r = f('a3', action='post', rows=[row(42, out=5, cp=9003, kind='supplier', b=1)], force=True); T('бухучёт в минус не проводится и после «да»', (err(r), 'desk' in (r['rows'][0].get('detail') or '')), ('gl_no_desk', True))
r = f('a3', action='post', rows=[row(43, **{'in': 500}), row(44, out=100, cp=9003, kind='supplier')]); T('приход выше по списку закрывает расход: вопроса нет', 'low' in r, False)
y = str(datetime.date.fromisoformat(TD) - datetime.timedelta(1)); r = f('a3', action='post', rows=[row(45, **{'in': 7}, dt=y)])
T('вчерашняя дата остаётся вчерашней', one(f"select (op_at at time zone 'Europe/Kyiv')::date from public.cash_ops where id={r['rows'][0]['op']}"), y)
# подсказки
h = f('a1', action='hint', cp=9001)['in']; T('подсказка по истории сайта', (h['kind'], bool(h['purpose'])), ('retail', True))
T('нового контрагента подсказка не выдумывает', f('a3', action='hint', cp=9006), {'in': {}, 'out': {}})
# права
T('смотрящий: справочники да, запись нет', ('rows' in f('a5', action='refs'), 'not_allowed' in f('a5', action='save', rows=[row(60, **{'in': 5})]), 'not_allowed' in f('a5', action='post', rows=[row(60, **{'in': 5})])), (True, True, True))
T('директор только смотрит', 'not_allowed' in f('a4', action='post', rows=[row(61, **{'in': 5})]), True)
T('без права на журнал: отказ', 'not_allowed' in f('a6', action='refs'), True)
T('чужая касса: отказ в строке', err(f('a7', action='post', rows=[row(62, **{'in': 5})])), 'not_allowed')
T('без входа: отказ', ('permission denied' in sql("select public.cash_fast('{}')", None, 'anon'), 'permission denied' in sql("select app_private.cash_fast_fn('{}')", None, 'anon')), (True, True))
T('таблица черновиков напрямую закрыта', 'permission denied' in sql('select * from app_private.cash_draft', 'a1'), True)
one(f"update public.user_access set can_edit=false where user_id='{U('a3')}' and area='cash.journal'")
T('право отозвали: сразу нельзя', 'not_allowed' in f('a3', action='post', rows=[row(63, **{'in': 5})]), True)
one(f"update public.user_access set can_edit=true where user_id='{U('a3')}' and area='cash.journal'")
T('больше 100 строк за раз: отказ', 'bad_lines' in f('a3', action='save', rows=[row(100 + i, **{'in': 1}) for i in range(101)]), True)
T('неизвестное действие: отказ', 'unknown_action' in f('a3', action='zzz'), True)
# остаток после каждой операции: по нему виден и остаток на конец дня, отдельных строк по дням нет
J = lambda u, **p: json.loads(sql(f"select public.cash_journal($j${json.dumps(p)}$j$)", u))
q = J('a1', **{'from': '2026-12-20', 'to': TD, 'desk': D[1]}); r = q['rows']; T('по одной кассе остаток верхней строки = «На конец»', abs(float(r[0]['balance_after']) - float(q['closing'])) < .01, True)
T('остаток складывается строка за строкой', all(abs(float(b['balance_after']) + (float(a['amount']) if a['direction'] == 'in' else -float(a['amount'])) - float(a['balance_after'])) < .01 for a, b in zip(r, r[1:])) and len(r) > 1, True)
# итоги внизу: у владельца сходятся до копейки; у кассира расходятся ровно на ордер закрытой для него организации (250 в посеве)
def gap(u):
    q = J(u, **{'from': '2026-12-01', 'to': TD}); z = q['totals']; g = lambda k: float(z.get(k) or 0)
    return round(float(q['opening']) + g('income') - g('expense') + g('moves_in') - g('moves_out') - float(q['closing']), 2)
T('итоги внизу у владельца сходятся: на начало + приход − расход = на конец', gap('a1'), 0.0)
T('у кассира разница итогов = ордер закрытой организации, другой разницы нет', gap('a3'), -250.0)
# прежний путь
o = sql(f"select public.cash_op_save('{json.dumps(dict(desk_id=D[2], direction='in', kind='other_in', amount=3))}')", 'a3'); T('обычная форма работает как раньше', o.isdigit(), True)
sql(f"select public.cash_op_cancel({o1['op']}, 'тест')", 'a3'); T('отменённый ордер по той же строке снова не создаётся', f('a3', action='post', rows=[row(1, **{'in': 100})])['rows'][0]['op'], o1['op'])
print('ИТОГ:', 'все проверки прошли' if not bad else f'FAIL {bad}'); sys.exit(bool(bad))
