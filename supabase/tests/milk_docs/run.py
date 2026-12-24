#!/usr/bin/env python3
"""MILK-DOCS-001: проверки на копии устройства рабочей базы (PostgreSQL 16), данные выдуманные. python3 run.py <база>. FAIL -> код 1."""
import json, subprocess, sys
DB = sys.argv[1] if len(sys.argv) > 1 else 'admilk'
U = lambda x: '00000000-0000-0000-0000-0000000000' + x
bad = 0
def sql(q, uid=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(uid), 'role': role}) if uid else '{}'}', false), set_config('request.jwt.claim.sub', '{U(uid) if uid else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True)
    if r.returncode: return 'ERR ' + r.stderr.strip().split('\n')[0]
    return r.stdout.strip().split('\n')[-1]
def j(uid, **p):
    o = sql(f"select public.milk_docs('{json.dumps(p, ensure_ascii=False)}'::jsonb)", uid)
    return o if o.startswith('ERR') else json.loads(o)
def T(name, got, want):
    global bad
    ok = got == want; bad += not ok
    print(('PASS' if ok else 'FAIL') + ' | ' + name + ('' if ok else f': «{got}», ждали «{want}»'))
P = dict(a='2026-12-14', b='2026-12-24')
ids = lambda r: [x['id'] for x in r['rows']]
by = lambda r, i: next(x for x in r['rows'] if x['id'] == i)
r = j('a1', **P)
T('сайт пуст, накладные один-эс видны (раньше список был пуст)', sorted(ids(r)), ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M9'])
T('поступление без молока и исчезнувшее из один-эс не показаны', [x for x in ids(r) if x in ('MB', 'M8')], [])
T('все строки помечены источником', {x['src'] for x in r['rows']}, {'1c'})
T('несколько строк молока сложены', (by(r, 'M1')['kg'], by(r, 'M1')['sum'], by(r, 'M1')['fat'], by(r, 'M1')['lines']), (400, 5000, 3.7, 2))
T('склад берётся из «Склад (ордер)»', by(r, 'M1')['wh'], 'Склад 1')
T('подразделение, организация, договор', (by(r, 'M1')['dept'], by(r, 'M1')['org'], by(r, 'M1')['contract']), ('ГП тест', 'ТОВ Перша', 'Молоко'))
T('нет суммы: поля нет, а не ноль', ('sum' in by(r, 'M4'), by(r, 'M4')['miss']), (False, True))
T('пустые поля текстом не роняют журнал и не ноль', ('kg' in by(r, 'M5'), 'sum' in by(r, 'M5')), (False, False))
T('статусы удалён / не проведён', (by(r, 'M6')['status'], by(r, 'M7')['status']), ('deleted', 'unposted'))
t = r['totals']['1c']
T('итог: только проведённые, неполные посчитаны отдельно', (t['n'], t['off'], t['kg'], t['sum'], t['miss']), (6, 2, 610, 6700, 2))
T('конец суток попадает в свой день', ids(j('a1', a='2026-12-18', b='2026-12-18')), ['M9'])
T('конец суток не попадает в следующий день', ids(j('a1', a='2026-12-19', b='2026-12-19')), [])
T('контрагент на удалении подписан, итог документа виден', (by(r, 'M9')['cp_del'], by(r, 'M9')['doc_sum']), (True, 250))
T('одинаковый номер двух организаций — две строки', sorted(x['id'] for x in j('a1', q='Т-1', **P)['rows'] if x['no'] == 'Т-1'), ['M1', 'M2'])
T('старый период', ids(j('a1', a='2026-03-01', b='2026-03-31')), ['MA'])
T('период больше года — отказ', 'bad_period' in j('a1', a='2025-01-01', b='2026-12-24'), True)
T('конец раньше начала — отказ', 'bad_period' in j('a1', a='2026-12-24', b='2026-12-01'), True)
p1, p2, p3 = (j('a1', a='2026-07-01', b='2026-07-31', off=o, lim=100) for o in (0, 100, 200))
T('страницы: всего 230, без повторов', (p1['n'], len(set(ids(p1) + ids(p2) + ids(p3)))), (230, 230))
T('итог считается по всем страницам', p1['totals']['1c']['n'], 230)
T('фильтр источника «Адонай»', ids(j('a1', src='site', **P)), [])
T('фильтр поставщика по названию', sorted(ids(j('a1', q='маршрут', **P))), ['M2', 'M3'])
T('фильтры организация, склад, подразделение', (sorted(ids(j('a1', org='ORG2', **P))), ids(j('a1', wh='W2', **P)), len(ids(j('a1', dept='G1', **P)))), (['M2'], ['M3'], 8))
T('знак % в поиске — просто знак', ids(j('a1', q='%', **P)), [])
T('списки для отборов', ([x['name'] for x in r['facets']['org']], [x['name'] for x in r['facets']['dept']], len(r['facets']['wh'])), (['ТОВ Перша', 'ТОВ Друга'], ['ГП тест'], 2))
# права
T('узкий: чужая организация и чужой склад не видны', sorted(ids(j('b2', **P))), ['M1', 'M4', 'M5', 'M6', 'M7', 'M9'])
T('узкий: и в списках отборов их нет', [x['id'] for x in j('b2', **P)['facets']['org'] + j('b2', **P)['facets']['wh']], ['ORG1', 'W1'])
r3 = j('b3', **P)
T('без права на поступления: только номер и дата', {tuple(sorted(x)) for x in r3['rows']}, {('at', 'id', 'locked', 'no', 'src')})
T('без права: суммы нет и в итогах, и в отборах', (r3['totals']['1c'], r3['facets']), ({'n': 8, 'locked': True}, None))
T('без права: отбором поставщика не узнать, чья накладная', ids(j('b3', q='Ферма', **P)) + ids(j('b3', cp='P1', **P)), [])
T('без журнала молока — отказ', 'not_allowed' in j('b6', **P), True)
T('отключённый — отказ', 'not_allowed' in j('b7', **P), True)
T('без входа — отказ', 'permission denied' in sql("select public.milk_docs('{}')", None, 'anon'), True)
T('внутренняя функция без входа — отказ', 'permission denied' in sql("select app_private.milk_docs_fn('{}')", None, 'anon'), True)
T('таблица связей напрямую закрыта', 'permission denied' in sql("select * from app_private.milk_doc_link", 'a1'), True)
T('форма один-эс: чужая организация — отказ по прямому номеру', 'not_allowed' in sql("""select public.receipt_doc('{"kind":"main","id":"M2"}')""", 'b2'), True)
T('форма один-эс: чужой склад — только строка', json.loads(sql("""select public.receipt_doc('{"kind":"main","id":"M3"}')""", 'b2')).get('locked'), True)
T('форма один-эс открывается обычному сотруднику', len(json.loads(sql("""select public.receipt_doc('{"kind":"main","id":"M1"}')""", 'b1'))['tabs']['Молоко']), 2)
# накладная сайта: прежнее создание не сломано
def save(uid, tok, cp='P1', ct='K1', kg=400):
    q = {'action': 'save', 'token': '00000000-0000-0000-0000-00000000f0' + tok, 'at': '2026-12-15T09:30:00+02:00', 'partner': cp, 'contract': ct, 'warehouse': 'Склад 1', 'tariff': 'ЗаНатуру', 'grade': 'I сорт', 'form': 'Первая', 'comment': '', 'lines': [{'kg': kg, 'fat': 3.7, 'protein': 3, 'price': 12.5}]}
    return sql(f"select public.milk_doc('{json.dumps(q, ensure_ascii=False)}')", uid)
s1 = json.loads(save('b1', '01')); S = str(s1['id'])
T('повтор сохранения не создаёт вторую накладную', json.loads(save('b1', '01'))['id'], s1['id'])
r = j('b1', **P)
T('рядом две системы, ничего не склеено', (S in ids(r), 'M1' in ids(r), r['totals']['site']['n'], r['totals']['1c']['n']), (True, True, 1, 6))
T('подсказка «та же поставка?» есть, связи нет', ([x['id'] for x in by(r, S)['maybe']], 'link' in by(r, S)), (['M1'], False))
T('подсказка узкому показывает только доступное', [x['id'] for x in by(j('b2', **P), S).get('maybe', [])], ['M1'])
T('без права на поступления подсказки нет', 'maybe' in by(j('b3', **P), S), False)
T('связать с другим поставщиком нельзя', 'milk_partner' in j('b1', action='link', doc=int(S), onec='M2'), True)
T('связать с помеченной на удаление нельзя', 'milk_onec_state' in j('b1', action='link', doc=int(S), onec='M6'), True)
T('связать с непроведённой нельзя', 'milk_onec_state' in j('b1', action='link', doc=int(S), onec='M7'), True)
T('смотрящий связать не может', 'read_only' in j('b4', action='link', doc=int(S), onec='M1'), True)
T('директор связать не может', 'read_only' in j('b5', action='link', doc=int(S), onec='M1'), True)
T('без права на поступления связать не может', 'not_allowed' in j('b3', action='link', doc=int(S), onec='M1'), True)
T('связь ставится', j('b1', action='link', doc=int(S), onec='M1'), {'ok': True})
r = j('b1', **P)
T('связь видна с обеих сторон, числа обеих', (by(r, S)['link']['no'], by(r, S)['link']['kg'], by(r, 'M1')['link']['no'], r['linked']), ('Т-1', 400, s1['no'], 1))
T('после связи подсказки нет', 'maybe' in by(r, S), False)
s2 = json.loads(save('b1', '02', kg=300))
T('вторую накладную к той же не привязать', 'milk_linked' in j('b1', action='link', doc=s2['id'], onec='M1'), True)
sql("update public.onec_raw set data = data || '{\"ПометкаУдаления\": true}' where id = 'M1' and meta like 'Документ.%'", None, None)
T('отмена в один-эс видна в связи', by(j('b1', **P), S)['link']['status'], 'deleted')
sql("update public.onec_raw set removed = true where id = 'M1' and meta like 'Документ.%'", None, None)
T('пропажа из один-эс видна в связи', by(j('b1', **P), S)['link'], {'src': '1c', 'gone': True})
sql("update public.onec_raw set removed = false, data = data || '{\"ПометкаУдаления\": false}' where id = 'M1' and meta like 'Документ.%'", None, None)
T('связь снимается', j('b1', action='unlink', doc=int(S)), {'ok': True})
T('история связи осталась', sql("select count(*) from app_private.milk_doc_link where off_at is not null", None, None), '1')
sql("update public.user_access set can_view = false, can_edit = false where area = 'milk.docs' and user_id = '%s'" % U('b1'), None, None)
T('отзыв права действует сразу', 'not_allowed' in j('b1', **P), True)
sql("update public.user_access set can_view = true, can_edit = true where area = 'milk.docs' and user_id = '%s'" % U('b1'), None, None)
void = sql("select public.milk_doc('%s')" % json.dumps({'action': 'void', 'id': int(S), 'reason': 'тест'}, ensure_ascii=False), 'b1')
r = j('b1', **P)
T('аннулированная накладная сайта: видна, в итог не входит', (by(r, S)['status'], r['totals']['site']['n'], r['totals']['site']['off']), ('void', 1, 1))
T('аннулировать накладную один-эс через сайт нельзя', sql("select public.milk_doc('{\"action\":\"void\",\"id\":\"M1\",\"reason\":\"x\"}')", 'a1').startswith('ERR'), True)
T('документы один-эс не менялись и не копировались', sql("select (select count(*) from app_private.milk_doc) || '/' || (select count(*) from public.onec_raw where meta like 'Документ.%')", None, None), '2/241')
T('прежний список сайта работает как раньше', len(json.loads(sql("""select public.milk_doc('{"action":"list","a":"2026-12-14","b":"2026-12-24"}')""", 'b1'))), 2)
print('ИТОГ:', 'все проверки прошли' if not bad else f'FAIL {bad}'); sys.exit(bool(bad))
