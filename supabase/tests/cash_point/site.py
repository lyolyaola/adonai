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
sys.exit(1 if bad else 0)
