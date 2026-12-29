#!/usr/bin/env python3
"""Касса на сайте: выдача человеку, у которого в один-эс своя касса, не уходит вторым документом. python3 send.py <база>. Данные выдуманные, один-эс имитируется. FAIL -> код 1."""
import os, sys
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../cash_to_1c/run.py'), encoding='utf-8').read(); exec(src[:src.index('# ---------- 1. долги')])
settle(); F('a1', action='cfg', send=True, base='КОПИЯ'); NM = 'Юрась Касовий'
row = lambda i: ([r for r in F(action='list')['rows'] if r['op'] == i] or [{}])[0]
give = lambda amt, **k: save(kind=k.pop('kind', 'accountable'), counterparty_id=9010, amount=amt, **k)
mv = lambda id, amt, a='k1', b='k5': one(f"select public.t_move('{id}', date_trunc('day', now()) + interval '9 hours', '{a}', '{b}', {amt})")
bal = lambda n: num(f"select app_private.cash_balance('{D[n]}')"); live = lambda amt, n: int(one(f"select count(*) from public.cash_ops where amount = {amt} and desk_id = '{D[n]}' and cancelled_at is null"))
one("insert into public.onec_persons(code_1c, code, name) values ('f8','8','Юрась Касовий') on conflict do nothing"); one("insert into public.onec_raw(meta, id, kind, data) values ('Справочник.ФизическиеЛица','f8','ref','{\"Наименование\":\"Юрась Касовий\"}') on conflict do nothing"); one("insert into public.counterparties(id, name, kind) overriding system value values (9010,'Юрась Касовий','person')")
b1, b5 = bal(1), bal(5)

# ---- перемещение уже есть в один-эс
a = give(811); mv('П1', 811); sync(); F(action='list'); m = mark(a)
T('в один-эс такое перемещение уже есть: подотчётом не уходит', (st(a), m.get('why'), m.get('info')), ('bad', 'move', 'МП-П1 «Каса 5»')); T('обработка его не получает', [d for d in X.run() if d['uid'] == z(a)['uid']], [])
T('в списке названо перемещение', [(t['id'], t['no'], t['desk']) for t in row(a)['moves']], [('П1', 'МП-П1', 'Каса 5')]); T('кто только смотрит, решить не может', F('a5', action='move', op=a, doc='П1'), 'ERR not_allowed')
T('чужой документ не подставить', F(action='move', op=a, doc='s1'), 'ERR not_same'); T('без документа и без памяти тоже', F(action='move', op=a), 'ERR not_same'); T('ничего не изменилось', (op(a)['cancelled_at'], live(811, 1)), (None, 2))
F(action='move', op=a, doc='П1'); n = X.created; X.run(); sync(); T('«Это оно»: осталось одно перемещение, наш ордер удалён с причиной', (live(811, 1), live(811, 5), op(a)['cancelled_at'] is not None, op(a)['cancel_reason']), (1, 1, True, 'Это перемещение МП-П1 из один-эс'))
T('деньги ушли один раз', (b1 - bal(1), bal(5) - b5), (811.0, 811.0)); T('в один-эс ничего нового', (X.created - n, row(a)), (0, {})); T('второй раз не нажать', F(action='move', op=a, doc='П1')[:3], 'ERR')

# ---- этот человек уже известен
b = give(702); m = mark(b); T('следующая выдача ему: спрашивает до отправки', (st(b), m.get('why'), m.get('info')), ('bad', 'move_ask', 'Каса Схід')); T('пока не ответили, не уходит', [d for d in X.run() if d['uid'] == z(b)['uid']], [])
n = X.created; r = F(action='move', op=b); s = X.run(); sync(); t = int(one("select id from public.cash_ops where amount = 702 and kind = 'to_desk' and cancelled_at is null")); T('«Передача»: ушло одно перемещение', (r, X.created - n, [d['meta'] for d in s], st(t)), ({'ok': True}, 1, ['Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств'], 'ok'))
T('в каждой кассе по одному разу', (live(702, 1), live(702, 5), b1 - bal(1), bal(5) - b5), (1, 1, 1513.0, 1513.0)); T('подотчётного ордера нет', op(b)['cancel_reason'], 'Вместо него передача в другую кассу')
n = X.created; T('обмен ещё три раза: ничего нового', ([len(X.run()) for _ in range(3)], X.created - n), ([0] * 3, 0))
c = give(60); T('настоящий подотчёт ему же: сначала вопрос', mark(c)['why'], 'move_ask'); F(action='apart', op=c); T('«Подотчёт»: дальше обычный путь', mark(c).get('why'), 'person'); F(action='map', op=c, kind='person', dst='f8'); n = X.created; X.run(); T('и уходит расходным ордером', (st(c), X.created - n, X.docs[z(c)['uid']]['meta']), ('ok', 1, 'Документ.РасходныйКассовыйОрдер'))
d = give(16, kind='accountable_return', direction='in'); T('возврат от него: тоже спрашивает', mark(d)['why'], 'move_ask'); F(action='move', op=d); X.run(); T('передача обратно', (live(16, 1), live(16, 5), bal(5) - b5), (1, 1, 1497.0))
e = give(90); mv('П2', 90); sync(); F(action='list'); T('перемещение набрали в один-эс, пока ордер ждал ответа', mark(e)['why'], 'move'); F(action='apart', op=e); T('«Это другой»: дальше уходит сам', st(e), 'wait'); X.run(); T('ушёл', st(e), 'ok')

one(f"delete from public.user_access where user_id = '{U('a3')}' and area = 'cash.transfer'"); v = give(33); T('нет права на передачи: отказ, выдача на месте', (F(action='move', op=v), op(v)['cancelled_at'], live(33, 1)), ('ERR not_allowed', None, 1)); one(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}', 'cash.transfer', true, true)")

# ---- остальных не трогает
one("insert into public.onec_persons(code_1c, code, name) values ('f7','7','Інша Людина') on conflict do nothing"); g = save(kind='accountable', counterparty_id=9004, amount=77); F(action='map', op=g, kind='person', dst='f1'); T('другой человек: уходит без вопросов', st(g), 'wait'); X.run(); T('ушёл', st(g), 'ok')
h = save(amount=78); mv('П3', 78); sync(); F(action='list'); T('оплата поставщику на ту же сумму: не спрашивает', st(h), 'wait'); X.run(); T('ушла', st(h), 'ok')
k = move(amount=79); X.run(); T('обычная передача на сайте уходит как раньше', st(k), 'ok')
settle(); T('в конце: у каждого ордера свой ключ', one('select count(*) = count(distinct uid) from app_private.cash_1c'), 't')
print(f'Итог: {cnt - bad} из {cnt}'); sys.exit(1 if bad else 0)
