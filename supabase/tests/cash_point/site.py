#!/usr/bin/env python3
"""День целиком так, как его внесёт кассир: черновики в журнале → «Провести» → имитация один-эс → обратно. python3 site.py <база: вся касса + cash_table + cash_z_point_1c + сиды>. Данные выдуманные."""
import os, uuid
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'run.py'), encoding='utf-8').read(); exec(src[:src.index('# ---------- выручка точки')])
one("insert into public.onec_raw(meta,id,kind,data) values ('Справочник.Подразделения','d1','ref','{\"Наименование\":\"тт Ромашка\"}') on conflict do nothing")
one("insert into public.fleet_vehicles(id,name,plate,active,removed_1c) overriding system value values (801,'Бус','АА0001ТТ',true,false); insert into public.fleet_drivers(id,name,active,removed_1c,fiz_1c,vehicle_id) overriding system value values (701,'Перевіркін Іван',true,false,'f1',801)")
T0 = one("select app_private.kyiv_day(now())::text"); Y3 = one("select (app_private.kyiv_day(now()) - 3)::text")
def fast(*rows):
    o = sql(f"select public.cash_fast($j${json.dumps({'action': 'post', 'rows': [{'id': str(uuid.uuid4()), 'data': {'dt': T0, 'desk': D[1], 'co': 'none', **r}} for r in rows]}, ensure_ascii=False)}$j$)", 'a3')
    return json.loads(o) if o.startswith('{') else o
b0 = bal(1); n0 = int(one('select count(*) from public.cash_ops'))
kinds = [('выручка точки', {'in': 5000, 'kind': 'retail', 'cp': 'n:ТТ Ромашка', 'dept': 'd1'}, 5000), ('расход точки', {'out': 210, 'kind': 'other_out', 'pt': 1, 'dept': 'd1', 'purp': 'Помощница'}, -210),
  ('зарплата продавцу', {'out': 400, 'kind': 'salary', 'cp': 'n:Козак Т.В.', 'dept': 'd1'}, -400), ('водитель взял', {'out': 100, 'kind': 'accountable', 'cp': 'n:Перевіркін Іван'}, -100),
  ('водитель вернул', {'in': 20, 'kind': 'accountable_return', 'cp': 'n:Перевіркін Іван'}, 20), ('поставщик через водителя', {'out': 70, 'kind': 'supplier', 'cp': 9001, 'via': 'Перевіркін Іван'}, -70)]
r = fast(*[k[1] for k in kinds]); rows = r.get('rows', []) if isinstance(r, dict) else []
T('день проведён одной кнопкой: шесть черновиков, шесть ордеров, никто не ждёт', [('op' in x, 'wait' in x, x.get('err')) for x in rows], [(True, False, None)] * 6)
ids = [x.get('op') for x in rows]; settle(); T('касса сошлась', bal(1) - b0, float(sum(k[2] for k in kinds)))
for (nm, _, _), i in zip(kinds, ids): T(f'{nm}: готово к отправке', (json.loads(one(f'select app_private.cash_1c_ready({i})')).get('err'), st(i)), (None, 'wait'))
n = X.created; X.run(); sync(); settle()
for (nm, _, a), i in zip(kinds, ids): d = X.docs.get(z(i)['uid'], {}); T(f'{nm}: в один-эс лежит, сайт отметил «выгружен»', (st(i), float(d.get('sum', 0))), ('ok', float(abs(a))))
T('в один-эс шесть ордеров и одно поступление услуг, лишнего нет', (X.created - n, len(X.vn)), (6, 1))
T('после обратной загрузки в кассе те же шесть и тот же остаток', (int(one('select count(*) from public.cash_ops')) - n0, bal(1) - b0), (6, float(sum(k[2] for k in kinds))))
T('второй раз не уходит ничего', [len(X.run()) for _ in range(3)], [0, 0, 0])
e = fast({'kind': 'other_out', 'pt': 1, 'dept': 'd1', 'purp': 'Помощница'}, {'kind': 'retail', 'cp': 'n:ТТ Ромашка', 'dept': 'd1'}); T('пустые строки ордером не становятся', int(one('select count(*) from public.cash_ops')) - n0, 6)
v = X.docs[z(ids[5])['uid']]; T('кто повёз деньги поставщику, в документе видно', 'Перевіркін' in v.get('name', '') + v.get('comment', ''), True)
one("insert into public.onec_raw(meta,id,kind,data) values ('Справочник.Проекты','j1','ref','{\"Наименование\":\"Ремонт\"}') on conflict do nothing"); pj = [q['op'] for q in fast({'out': 71, 'kind': 'supplier', 'cp': 9001, 'pj': 'j1'}, {'in': 72, 'kind': 'retail', 'cp': 'n:ТТ Ромашка', 'dept': 'd1', 'pj': 'j1'}, {'out': 73, 'kind': 'salary', 'cp': 'n:Козак Т.В.', 'dept': 'd1', 'pj': 'j1'})['rows']]; X.run(); sync(); settle()
T('проект из таблицы черновиков доехал: в поле, а у зарплаты в комментарии', ([X.docs[z(i)['uid']].get('project') for i in pj], 'Проект: Ремонт' in X.docs[z(pj[2])['uid']]['comment'], [st(i) for i in pj]), (['Справочник.Проекты:j1'] * 2 + [None], True, ['ok'] * 3))
for i in pj: sql(f"select public.cash_op_cancel({i}, 'проверка')", 'a3')
X.run(); sync(); settle()
x = fast({'out': 33, 'kind': 'salary', 'cp': 'n:Козак Т.В.', 'dept': 'd1', 'dt': T0})['rows'][0]; T('вторая выплата по той же заявке тоже обычный ордер', ('op' in x, bal(1) - b0), (True, float(sum(k[2] for k in kinds)) - 33))
y = fast({'out': 30, 'kind': 'other_out', 'pt': 1, 'dept': 'd1', 'purp': 'Вивіз снігу'})['rows'][0]; T('новый вид расхода: записан, но в один-эс не ушёл, спрашивает', (st(y['op']), why(y['op']), len(X.run())), ('bad', 'cost', 1))
j = json.loads(sql(f"select public.cash_1c('{{\"action\":\"list\"}}')", 'a1')); T('он один в списке «Что поправить»', [q['op'] for q in j['rows']], [y['op']])
sql(f"select public.cash_op_cancel({ids[1]}, 'ошибка')", 'a3'); X.run(); sync(); settle(); T('удалили расход точки: в один-эс помечены оба документа', (X.docs[z(ids[1])['uid']]['deleted'], [q['deleted'] for q in X.vn.values()]), (True, [True]))

# ---------- у точки много расходов за день (Оля, 27.12: «Приход» = получили + все расходы) ----------
one("select public.t_req('qm', now() - interval '1 hour', 'd1', 's1', 5000)")
b1 = bal(1); n1 = int(one('select count(*) from public.cash_ops')); nx = X.created; vn0 = set(X.vn)
pt = lambda amt, dep, what: {'out': amt, 'kind': 'other_out', 'pt': 1, 'dept': dep, 'purp': what}
many = [{'in': 6000, 'kind': 'retail', 'cp': 'n:ТТ Ромашка', 'dept': 'd1'}, pt(210, 'd1', 'Помощница'), pt(210, 'd1', 'Помощница'), pt(210, 'd1', 'Хоз. нужди'), pt(45, 'd1', 'Проездные'), pt(12.5, 'd1', 'Хоз. нужди'),
  {'out': 210, 'kind': 'salary', 'cp': 'n:Козак Т.В.', 'dept': 'd1'}, pt(210, 'd2', 'Помощница')]
q = fast(*many); m = [x.get('op') for x in q['rows']]; T('МНОГО РАСХОДОВ: один приход на всю сумму и семь выдач, каждая своим ордером', (len(set(m)), None in m), (8, False)); cost_ = [m[i] for i in (1, 2, 3, 4, 5, 7)]
T('все готовы к отправке', [json.loads(one(f'select app_private.cash_1c_ready({i})')).get('err') for i in m], [None] * 8)
bad_ = z(m[3])['uid']; X.fail[bad_] = 'Период закрыт'; X.lose_ack = True; X.run(); X.lose_ack = False; X.run(); T('связь оборвалась, один расход один-эс не приняла: у него нет ни одного документа, остальные ушли', (bad_ in X.docs, z(m[3])['uid2'] in X.vn, [st(i) for i in m]), (False, False, ['ok'] * 3 + ['bad'] + ['ok'] * 4))
X.fail.clear(); F('a1', action='again', op=m[3]); X.run(); sync(); settle(); sync()
T('потом ушёл и он; каждый ордер в один-эс один раз', (X.created - nx, [st(i) for i in m]), (8, ['ok'] * 8))
u = [z(i) for i in cost_]; T('у каждого расхода свой РКО и своё поступление услуг, у одинаковых сумм тоже', (len({k['uid'] for k in u}), len({k['uid2'] for k in u}), len(set(X.vn) - vn0)), (6, 6, 6))
T('каждый РКО закрывает именно своё поступление, суммы те же', [(X.docs[k['uid']]['vn'] == k['uid2'], X.docs[k['uid']]['sum'] == X.vn[k['uid2']]['sum']) for k in u], [(True, True)] * 6)
T('поступление стоит на своей точке', [X.vn[k['uid2']]['dept'][-2:] for k in u], ['d1'] * 5 + ['d2'])
T('касса: приход на всю сумму минус все выдачи, после обратной загрузки то же', (bal(1) - b1, int(one('select count(*) from public.cash_ops')) - n1), (6000 - 210 * 5 - 45 - 12.5, 8)); T('больше не уходит ничего', [len(X.run()) for _ in range(3)], [0, 0, 0])
sql(f"select public.cash_op_cancel({m[2]}, 'лишний')", 'a3'); X.run(); sync(); settle()
T('один из двух одинаковых удалили: помечены только его два документа, у второго ничего', ([X.docs[z(m[i])['uid']]['deleted'] for i in (1, 2, 3)], [X.vn[z(m[i])['uid2']]['deleted'] for i in (1, 2, 3)], bal(1) - b1), ([False, True, False], [False, True, False], 6000 - 210 * 4 - 45 - 12.5))
save(id=m[1], desk_id=None, kind='other_out', counterparty_id=None, amount=220, purpose='Помощница'); X.run(); sync(); settle(); T('другому поправили сумму: изменились только его два документа', ([X.docs[z(m[i])['uid']]['sum'] for i in (1, 3)], [X.vn[z(m[i])['uid2']]['sum'] for i in (1, 3)], X.created - nx), (['220.00', '210.00'], ['220.00', '210.00'], 8))
w = fast(*[pt(7, 'd1', 'Проездные') for _ in range(12)]); w = [x['op'] for x in w['rows']]; X.run(); sync(); settle(); T('двенадцать одинаковых мелких расходов одной точки: двенадцать пар, ни одна не склеилась', (len({z(i)['uid'] for i in w}), len({z(i)['uid2'] for i in w}), {st(i) for i in w}, X.created - nx), (12, 12, {'ok'}, 20))
one("select public.t_cost('hh', now(), 'd1', 'w1', 'cz', 'pz', 'n1x', 'z1', 'Хоз', 88)"); w = [x['op'] for x in fast(pt(88, 'd1', 'Хоз. нужди'), pt(88, 'd1', 'Хоз. нужди'))['rows']]; T('такой же расход уже набрали в один-эс, а на сайте их два: оба ждут человека, сами не уходят', [why(i) for i in w], ['twin'] * 2)
F('a1', action='link', op=w[0], doc='hh'); F('a1', action='apart', op=w[1]); X.run(); sync(); settle(); T('про один сказали «Это он», про другой «Это другой»: в один-эс два расхода, а не три', (z(w[0])['uid'], [st(i) for i in w], X.created - nx), ('hh', ['ok', 'ok'], 21))
sys.exit(1 if bad else 0)
