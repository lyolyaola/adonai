#!/usr/bin/env python3
"""Ежедневная касса точек -> один-эс (Оля, 27.12.2026: «чтобы Надежда вносила ее в Адонай, и она выливалась четко в 1С»). python3 run.py <база: вся сборка + cash_to_1c/seed.sql + cash_point/seed.sql>.
Один-эс здесь ИМИТАЦИЯ: читает ту же очередь и отвечает так же, как обработка АдонайОрдера, в том числе создаёт оба документа расхода точки. Настоящую один-эс это не проверяет. Данные выдуманные."""
import os
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../cash_to_1c/run.py'), encoding='utf-8').read(); exec(src[:src.index('# ---------- 1. долги')])
settle(); F('a1', action='cfg', send=True, base='КОПИЯ')
P = lambda k, v: f'Справочник.{k}:{v}'; DEP = lambda d: P('Подразделения', d)
def day(i, point=False, via=None): one(f"insert into app_private.cash_op_day(op_id, point, via_name) values ({i}, {str(point).lower()}, {'null' if via is None else repr(via)}) on conflict (op_id) do update set point = excluded.point, via_name = excluded.via_name"); one(f"select app_private.cash_1c_touch({i})")  # так делает касса после записи строки
def dept(i, d): one(f"update public.cash_ops set dept_1c = {'null' if d is None else repr(d)} where id = {i}")
def cost(amount, d, what, **k): i = save(kind='other_out', counterparty_id=None, counterparty_name=None, amount=amount, purpose=what, **k); dept(i, d); day(i, True); return i
def pay(amount, d, name, **k): i = save(kind='salary', counterparty_id=None, counterparty_name=name, amount=amount, purpose='', **k); dept(i, d); return i
doc = lambda i: json.loads(one(f"select app_private.cash_1c_doc({i})")); why = lambda i: (mark(i) or {}).get('why'); left = lambda c: debt(c)

class Shop(Onec):
    """Та же имитация, но умеет второй документ и зарплату: оба документа или ни одного."""
    def __init__(s): super().__init__(); s.vn = {}
    def run(s, **k):
        got = super().run(**{**k, 'echo': False})
        for d in got:
            if d['uid'] in s.fail: continue
            if d['del'] == '1' and d.get('vn'): s.vn[d['vn']]['deleted'] = True
            if d['del'] != '1' and d.get('vn'): s.vn[d['vn']] = {**{x: d[x] for x in ('sum', 'dept', 'cp', 'contract', 'vn_sample', 'vn_line', 'vn_sklad', 'vn_text', 'date')}, 'deleted': False}
            if d.get('vn_off'): s.vn[d['vn_off']]['deleted'] = True
        if k.get('echo', True): s.echo([d['uid'] for d in got])
        return got
    def echo(s, ids=None):
        pay = [u for u in (ids if ids is not None else s.docs) if s.docs.get(u, {}).get('meta', '').endswith('Рознице')]
        super().echo([u for u in (ids if ids is not None else s.docs) if u not in pay])
        for u in pay: d = s.docs[u]; one(f"select public.t_pay('{u}', to_timestamp('{d['date']}','YYYYMMDDHH24MISS'), '{d['dept'].split(':')[1]}', '{d['person'].split(':')[1]}', '{d['name']}', {d['sum']}, '{d['osn'].split(':')[1]}', {str(d['deleted']).lower()})")
        for u, v in s.vn.items():
            nom, st_ = one(f"select (r.data->'ТЧ.Услуги'->0->>'Номенклатура') || '|' || (r.data->'ТЧ.Услуги'->0->>'СтатьяЗатрат') from public.onec_raw r where r.meta || ':' || r.id = '{v['vn_sample']}'").split('|')
            c = lambda x: x.split(':')[1]; one(f"select public.t_vn('{u}', to_timestamp('{v['date']}','YYYYMMDDHH24MISS'), '{c(v['dept'])}', '{c(v['vn_sklad'])}', '{c(v['contract'])}', '{c(v['cp'])}', '{c(nom)}', '{c(st_)}', $t${v['vn_text']}$t$, {v['sum']}, {str(v['deleted']).lower()})")
        for u in (ids if ids is not None else s.docs):  # проект и комментарий приходят обратно так же, как их кладёт обработка
            d = s.docs.get(u, {}); q = d.get('project', '')
            if d.get('meta', '').endswith('Ордер'): one(f"update public.onec_raw set data = data || jsonb_build_object('Комментарий', $t${d.get('comment', '')}$t$) || case when '{q}' = '' or meta not like '%Приходный%' then '{{}}'::jsonb else jsonb_build_object('Проект', '{q}') end || case when '{q}' = '' or jsonb_typeof(data->'ТЧ.РасшифровкаПлатежа') is distinct from 'array' then '{{}}'::jsonb else jsonb_build_object('ТЧ.РасшифровкаПлатежа', (select jsonb_agg(e || jsonb_build_object('Проект', '{q}')) from jsonb_array_elements(data->'ТЧ.РасшифровкаПлатежа') e)) end where id = '{u}'")
        # РКО точки обмен отдаёт с подразделением и статьёй, как настоящий
X = Shop()

# ---------- выручка точки ----------
r1 = save(direction='in', kind='retail', counterparty_id=None, shop_1c='w1', amount=5000); dept(r1, 'd1'); f = doc(r1)['f']
T('ВЫРУЧКА: ПКО на склад точки, её подразделение, статья прошлой выручки', (f['meta'].split('.')[1], f['vid'], f['cp'], f['dept'], f['sum']), ('ПриходныйКассовыйОрдер', 'ПриходДенежныхСредствРозничнаяВыручка', P('Склады', 'w1'), DEP('d1'), '5000.00'))
X.run(); sync(); T('ВЫРУЧКА: ушла, вернулась, в кассе одна', (st(r1), one("select count(*) from public.cash_ops where amount = 5000")), ('ok', '1'))

# ---------- расход точки ----------
d0 = left('cz'); b0 = bal(1); a = cost(210, 'd1', 'Помощница'); f = doc(a)['f']; l = doc(a)['lines']
T('РАСХОД ТОЧКИ: РКО «Оплата поставщику» на того же подставного и договор, что и раньше', (f['meta'].split('.')[1], f['vid'], f['cp'], f['contract'], f['dept'], f['item'], f['name']), ('РасходныйКассовыйОрдер', 'ОплатаПоставщику', P('Контрагенты', 'pz'), P('ДоговорыКонтрагентов', 'cz'), DEP('d1'), P('СтатьиДвиженияДенежныхСредств', 'i3'), 'Витрати Марія'))
T('РАСХОД ТОЧКИ: второй документ — услуга из прошлого такого же расхода, склад точки, что написал кассир', (f['vn_sample'], f['vn_line'], f['vn_sklad'], f['vn_text']), ('Документ.ПоступлениеТоваровУслугВНТТ:ve2', '1', P('Склады', 'w1'), 'Помощница'))
T('РАСХОД ТОЧКИ: РКО закрывает именно этот второй документ', (l, z(a)['uid2'] == f['vn'], len(f['vn'])), ([{'sum': '210.00', 'doc': 'Документ.ПоступлениеТоваровУслугВНТТ:' + f['vn']}], True, 36))
T('РАСХОД ТОЧКИ: введён на основании выручки этого дня', f['pko'], 'Документ.ПриходныйКассовыйОрдер:' + z(r1)['uid'])
n = X.created; X.run(); sync(); settle(); T('РАСХОД ТОЧКИ: ушёл двумя документами, вернулся, касса уменьшилась один раз, долг подставного прежний', (st(a), X.created - n, len(X.vn), bal(1) - b0, left('cz') - d0), ('ok', 1, 1, -210.0, 0.0))
T('РАСХОД ТОЧКИ: второй раз не берётся', [len(X.run()) for _ in range(3)], [0, 0, 0])
k = z(a); save(id=a, desk_id=None, kind='other_out', counterparty_id=None, amount=215, purpose='Помощница'); T('правка: ждёт повторной отправки', st(a), 'wait'); X.run(); sync(); settle()
T('правка: поменялись те же два документа', (st(a), X.docs[k['uid']]['sum'], X.vn[k['uid2']]['sum'], len(X.vn), left('cz') - d0), ('ok', '215.00', '215.00', 1, 0.0))
cancel(a); X.run(); sync(); settle(); T('удалили на сайте: помечены оба, касса и долг как до ордера', (X.docs[k['uid']]['deleted'], X.vn[k['uid2']]['deleted'], bal(1) - b0, left('cz') - d0), (True, True, 0.0, 0.0))

e = cost(30, 'd1', 'хоз. нужды'); T('слова сошлись не целиком («нужды» и «нужди»): берётся хозяйственное этой точки', (st(e), doc(e)['f']['vn_sample'][-3:]), ('wait', 've1')); cancel(e)
e = cost(31, 'd1', 'хоз товары'); f = doc(e)['f']; T('такого у этой точки не было, у другой было: услуга оттуда, а контрагент, договор и склад этой точки', (f['vn_sample'][-3:], f['cp'][-2:], f['contract'][-2:], f['vn_sklad'][-2:], f['dept'][-2:]), ('ve4', 'pz', 'cz', 'w1', 'd1')); cancel(e)
e = cost(30, 'd1', 'Хоз. нужды, соль для дорожки'); T('названа услуга и уточнение, которого раньше не было: это та же услуга, уточнение уходит словами', (st(e), doc(e)['f']['vn_sample'][-3:], doc(e)['f']['vn_text']), ('wait', 've1', 'Хоз. нужды, соль для дорожки')); cancel(e)
e = cost(32, 'd3', 'проезд'); f = doc(e)['f']; T('новая точка, расходов ещё не было: склад взят из её выручки', (st(e), f['vn_sklad'][-2:], f['dept'][-2:], f['vn_sample'][-3:]), ('wait', 'w2', 'd3', 've3')); cancel(e)
e = cost(33, 'd4', 'проезд'); T('у точки нет ни расходов, ни выручки: не уходит, склад не выдуман', (st(e), why(e)), ('bad', 'shop')); cancel(e)
e = cost(34, None, 'проезд'); T('точка не указана: не уходит', why(e), 'dept'); cancel(e); e = cost(35, 'd1', ' 12 '); T('не написано за что: не уходит', why(e), 'cost_txt'); cancel(e)
e = cost(36, 'd1', 'Вывоз снега'); T('такого расхода не было: не уходит, не угадывает', (st(e), why(e)), ('bad', 'cost')); o = F(action='options', kind='cost', op=e)
T('на выбор — что по точкам уже проводили', sorted(x['name'] for x in o), ['ЗП общая · Інші витрати', 'Проездные · Інші витрати', 'Хоз. нужди · Інші витрати', 'Хоз. нужди · Хоз нужды'])
T('кто только смотрит, выбрать не может; чужого варианта нет', (F('a5', action='map', op=e, kind='cost', dst=o[0]['id']), F(action='map', op=e, kind='cost', dst='нет|нет'), F('a7', action='options', kind='cost', op=e)), ('ERR not_allowed', 'ERR bad_choice', 'ERR not_allowed'))
F(action='map', op=e, kind='cost', dst=[x['id'] for x in o if x['name'] == 'Хоз. нужди · Хоз нужды'][0]); T('показали один раз: уходит', (st(e), doc(e)['f']['vn_sample'][-3:], doc(e)['f']['vn_text']), ('wait', 've1', 'Вывоз снега')); cancel(e)
e = cost(37, 'd2', 'вывоз СНЕГА!'); T('в следующий раз само, и у другой точки тоже, на её контрагента', (st(e), doc(e)['f']['cp'][-2:], doc(e)['f']['vn_sklad'][-2:]), ('wait', 'pf', 'w3')); cancel(e)

# ошибка второго документа, потерянный ответ, такой же уже набран
e = cost(41, 'd1', 'хоз нужды'); u = z(e)['uid']; X.fail[u] = 'Документ услуг записался не так'; X.run(); T('один-эс не приняла: нет ни одного из двух, причина видна', (st(e), why(e), u in X.docs, z(e)['uid2'] in X.vn), ('bad', '1c', False, False)); del X.fail[u]; F(action='again', op=e); X.run(); T('отправили ещё раз: оба на месте', (st(e), u in X.docs, z(e)['uid2'] in X.vn), ('ok', True, True))
e = cost(42, 'd1', 'хоз нужды'); n, m = X.created, len(X.vn); X.lose_ack = True; X.run(); X.lose_ack = False; X.run(); T('ответ потерялся: в повторе те же два документа', (st(e), X.created - n, len(X.vn) - m), ('ok', 1, 1))
one("select public.t_cost('h1', now(), 'd1', 'w1', 'cz', 'pz', 'n1x', 'z1', 'хоз', 43)"); e = cost(43, 'd1', 'хоз нужды'); T('такой же расход этой точки уже набрали в один-эс: не уходит, спрашивает', (st(e), why(e)), ('bad', 'twin')); g = cost(43, 'd2', 'хоз товары'); T('у другой точки та же сумма и тот же день: это не двойник', st(g), 'wait'); cancel(g)
F(action='link', op=e, doc='h1'); T('«Это он»: взяты ключи обоих его документов', (st(e), z(e)['uid'], z(e)['uid2']), ('ok', 'h1', 'vh1')); sync(); settle(); T('и долг подставного не поехал', left('cz') - d0, 0.0)
one(f"select public.t_vn('vh1', now(), 'd1', 'w1', 'cz', 'pz', 'n1x', 'z1', 'хоз', 43, true)"); T('второй документ в один-эс удалили: видно на сайте и в списке', (st(e), why(e), e in [r['op'] for r in F(action='list')['rows']]), ('changed', 'vn', True))
e = cost(44, 'd1', 'хоз нужды'); X.run(); k = z(e)['uid2']; day(e, False); one(f"update public.cash_ops set kind = 'supplier', counterparty_id = 9001, contract_1c = 'c1', purpose = 'Оплата' where id = {e}"); X.run(); T('расход точки переделали в оплату поставщику: лишний второй документ помечен', (st(e), X.vn[k]['deleted'], X.docs[z(e)['uid']]['contract'][-2:]), ('ok', True, 'c1')); cancel(e)
s0 = [cost(45, 'd1', 'хоз нужды'), cost(45, 'd1', 'хоз нужды')]; n = X.created; X.run(); T('два одинаковых расхода одной точки уходят оба, у каждого свой второй документ', (X.created - n, z(s0[0])['uid2'] != z(s0[1])['uid2'], [st(i) for i in s0]), (2, True, ['ok', 'ok']))

# ---------- зарплата продавцу ----------
b0 = bal(1); p = pay(600, 'd1', 'Козак Т.В.'); f = doc(p)['f']; T('ЗАРПЛАТА: «Выплата зарплаты в рознице» по заявке этого человека и этой точки', (f['meta'].split('.')[1], f['person'], f['dept'], f['osn'], f['item'], f['kassa'], f['name']), ('ВыплатаЗарплатыВРознице', P('ФизическиеЛица', 's1'), DEP('d1'), 'Документ.ЗаявкаНаРасходованиеСредств:q1', P('СтатьиДвиженияДенежныхСредств', 'i2'), P('Кассы', 'k1'), 'Козак Т.В.'))
p2 = pay(500, 'd1', 'Козак Т.В.'); X.run(); T('вторая выплата больше остатка заявки: не уходит', (st(p), st(p2), why(p2)), ('ok', 'bad', 'pay_more')); n = ALL(); sync(); T('вернулась: в кассе одна, в остатке один раз', (ALL() - n, bal(1) - b0), (0, -1100.0))
save(id=p2, desk_id=None, kind='salary', counterparty_id=None, counterparty_name='Козак Т.В.', amount=400, purpose=''); X.run(); T('ровно остаток: ушла по той же заявке', (st(p2), X.docs[z(p2)['uid']]['osn'][-2:]), ('ok', 'q1')); p3 = pay(1, 'd1', 'Козак Т.В.'); T('заявка закончилась: не уходит', why(p3), 'pay_req'); cancel(p3)
cancel(p2); X.run(); sync(); T('выплату удалили: помечена, деньги вернулись, заявка снова открыта', (X.docs[z(p2)['uid']]['deleted'], bal(1) - b0, doc(pay(300, 'd1', 'Козак Т.В.'))['f']['osn'][-2:]), (True, -600.0, 'q1'))
e = pay(100, 'd1', 'Мельник Оля'); T('имя как в справочнике, раньше ей не платили: заявка её', (st(e), doc(e)['f']['person'][-2:], doc(e)['f']['osn'][-2:]), ('wait', 's2', 'q8')); cancel(e)
e = pay(100, 'd2', 'Козак Таня'); T('в справочнике двое с таким именем: не угадывает', why(e), 'person'); F(action='map', op=e, kind='person', dst='s1'); T('показали кто: заявка этой точки', (st(e), doc(e)['f']['osn'][-2:]), ('wait', 'q9')); cancel(e)
e = pay(100, 'd3', 'Козак Т.В.'); T('на этой точке ему не платили: не уходит', why(e), 'person'); cancel(e)
one("select public.t_pay('hz', now(), 'd1', 's1', 'Козак Т.В.', 77, 'q1')"); e = pay(77, 'd1', 'Козак Т.В.'); T('такую же выплату уже набрали в один-эс: спрашивает', why(e), 'twin'); sync(); T('сама она в кассу не вошла, видна в «Лишнем»', ([x['name'] for x in F(action='list')['extra'] if x['id'] == 'hz'], one("select count(*) from public.cash_ops where onec_id = 'hz'")), (['Козак Т.В.'], '0'))
F(action='link', op=e, doc='hz'); T('«Это он»: одна запись', (st(e), z(e)['req'][-2:]), ('ok', 'q1'))

# ---------- водители и поставщик через водителя ----------
one("insert into app_private.cash_1c_map(kind, src, dst) values ('person', '9004', 'f1') on conflict do nothing"); w = save(kind='accountable', counterparty_id=9004, amount=800, purpose='На маршрут'); f = doc(w)['f']; T('ВОДИТЕЛЬ взял: РКО «Выдача подотчётнику» на его физлицо', (f['vid'], f['cp']), ('ВыдачаДенежныхСредствПодотчетнику', P('ФизическиеЛица', 'f1'))); X.run(); sync()
w2 = save(direction='in', kind='accountable_return', counterparty_id=9004, amount=100, purpose=''); f = doc(w2)['f']; T('ВОДИТЕЛЬ вернул: ПКО закрывает его выдачу', (f['vid'], f['raschet'].split(':')[1] == z(w)['uid']), ('ВозвратДенежныхСредствПодотчетником', True)); X.run(); T('оба ушли', (st(w), st(w2)), ('ok', 'ok'))
v = save(amount=90); day(v, False, 'Перевіркін Іван'); T('ПОСТАВЩИКУ заплатил водитель: в «Выдать» водитель, контрагент и договор поставщика', (doc(v)['f']['name'], doc(v)['f']['cp'][-2:], doc(v)['f']['contract'][-2:]), ('Перевіркін Іван', 'p1', 'c1')); X.run(); h = z(v)['ver']; day(v, False, 'Інший Петро'); T('сменили, кто повёз: ждёт повторной отправки', (st(v), z(v)['ver'] - h), ('wait', 1)); X.run()
x = save(amount=91); h = z(x)['hash']; one(f"select app_private.cash_1c_touch({x})"); T('у обычного ордера без признаков ничего не меняется', z(x)['hash'] == h, True)

# ---------- проект и комментарий из черновика ----------
def proj(i, v): one(f"insert into app_private.cash_op_day(op_id, project_1c) values ({i}, {'null' if v is None else repr(v)}) on conflict (op_id) do update set project_1c = excluded.project_1c"); one(f"select app_private.cash_1c_touch({i})")
one("insert into public.onec_raw(meta,id,kind,data) values ('Справочник.Проекты','j1','ref','{\"Наименование\":\"Ремонт\"}'),('Справочник.Проекты','j2','ref','{\"Наименование\":\"Ярмарка\"}') on conflict do nothing"); J1 = P('Проекты', 'j1')
one("select public.t_req('qj', now() - interval '1 hour', 'd1', 's1', 5000)"); gi = save(direction='in', kind='retail', counterparty_id=None, shop_1c='w1', amount=5111); go = save(amount=112); gp = cost(113, 'd1', 'хоз нужды'); gs = pay(51, 'd1', 'Козак Т.В.')
for i in (gi, go, gp, gs): proj(i, 'j1')
one(f"update public.cash_ops set comment = 'срочно' where id = {go}")
T('ПРОЕКТ: едет у прихода, расхода поставщику и расхода точки', [doc(i)['f'].get('project') for i in (gi, go, gp)], [J1] * 3); f = doc(gs)['f']; T('ПРОЕКТ у зарплаты: поля в один-эс нет, стоит в комментарии', ('project' in f, 'Проект: Ремонт' in f['comment']), (False, True))
CM = one("select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'cash_ops' and column_name = 'comment'") == '1'  # столбец появился с вводом строками
if CM: T('КОММЕНТАРИЙ с сайта едет', doc(go)['f']['comment'].endswith('; срочно'), True)
X.run(); sync(); settle(); T('с проектом ушли и сошлись все четыре', [st(i) for i in (gi, go, gp, gs)], ['ok'] * 4)
v0 = z(go)['ver']; proj(go, 'j2'); T('проект поменяли на сайте: уйдёт ещё раз', (st(go), z(go)['ver'] - v0), ('wait', 1)); X.run(); sync(); T('ушёл новый проект', (st(go), X.docs[z(go)['uid']]['project']), ('ok', P('Проекты', 'j2')))
if CM: one(f"update public.cash_ops set comment = 'не срочно' where id = {go}"); T('комментарий поменяли: уйдёт ещё раз', st(go), 'wait'); X.run(); sync()
X.docs[z(go)['uid']]['project'] = ''; X.echo([z(go)['uid']]); T('в один-эс проекта не оказалось: сайт это показывает, а не молчит', (st(go), (mark(go) or {}).get('why')), ('changed', 'project')); F(action='again', op=go); X.run(); sync(); T('отправили ещё раз: сошлось', st(go), 'ok')
proj(go, None); X.run(); T('проект сняли: уходит без него', ('project' in X.docs[z(go)['uid']], st(go)), (False, 'ok'))

# ---------- зарплата не считается дважды ----------
b1 = bal(1); n = ALL(); g1 = pay(52, 'd1', 'Козак Т.В.'); T('зарплата с сайта: касса уменьшилась один раз', (bal(1) - b1, ALL() - n), (-52.0, 1)); X.run(); sync(); sync(); T('её же документ вернулся из один-эс: второй записи нет', (bal(1) - b1, ALL() - n, st(g1)), (-52.0, 1, 'ok'))
one("select public.t_pay('hx', now(), 'd1', 's1', 'Козак Т.В.', 52, 'q1')"); sync(); sync(); T('ту же выплату по привычке набрали ещё и в один-эс: в кассу не вошла, видна в «Лишнем»', (bal(1) - b1, ALL() - n, 'hx' in [e['id'] for e in F(action='list')['extra']]), (-52.0, 1, True))
VED = lambda i, amt: one(f"select public.t_cash(false, '{i}', now(), 'ВыплатаЗаработнойПлатыПоВедомостям', 'k1', null, null, {amt})")
b1 = bal(1); VED('vd0', 801); sync(); T('ведомость бухгалтера без пары на сайте приходит в кассу сама, как раньше', bal(1) - b1, -801.0)
b1 = bal(1); g2 = pay(802, 'd1', 'Невідома Особа'); VED('vd1', 802); sync(); sync(); T('ту же ведомость внесли и на сайте: в кассе один раз, документ один-эс виден в «Лишнем»', (bal(1) - b1, 'vd1' in [e['id'] for e in F(action='list')['extra']]), (-802.0, True))
cancel(g2); sync(); T('на сайте лишнюю удалили: ведомость вошла сама, касса уменьшилась один раз', bal(1) - b1, -802.0)
b1 = bal(1); VED('vd2', 803); sync(); g3 = pay(803, 'd1', 'Невідома Особа'); T('сначала пришла ведомость, потом то же внесли на сайте: сайт говорит, что ордер лишний, и не отправляет', (why(g3), len(X.run())), ('pay_dup', 0)); cancel(g3); T('лишний удалили: касса уменьшилась один раз', bal(1) - b1, -803.0)
T('и в ожидающие она не попала', one("select count(*) from app_private.cash_wait where kind = 'salary' and cancelled_at is null and op_id is null") if one("select to_regclass('app_private.cash_wait') is not null") == 't' else '0', '0')

# ---------- признаки, которые сайт называет сам (20261231_cash_1c_flags) ----------
if one("select to_regprocedure('app_private.cash_1c_bux(uuid,text,text,jsonb)') is not null") == 't':
    B = lambda i: doc(i)['f'].get('bux'); bx = lambda r, v: one(f"update public.onec_raw set data = data || jsonb_build_object('ОтражатьВБухгалтерскомУчете', {str(v).lower()}) where id = '{r}'")
    smp = lambda i: doc(i)['f']['sample'].split(':')[1]
    q = save(amount=61); s1 = smp(q); bx(s1, False); T('УЧЁТ: как в прошлом ордере этого договора в этой кассе', B(q), '0'); bx(s1, True); T('УЧЁТ: поменялся образец, поменялся признак', B(q), '1'); cancel(q)
    hist = [f'bx{i}' for i in range(32)]
    for i, h in enumerate(hist): one(f"select public.t_cash(false, '{h}', now() - interval '15 days {i + 1} hours', 'ОплатаПоставщику', 'k1', 'Справочник.Контрагенты:pf', 'cf', {900 + i})"); bx(h, False)
    one(f"update public.onec_raw set data = data || '{{\"ОтражатьВБухгалтерскомУчете\":false}}' where kind = 'doc' and meta like '%РасходныйКассовыйОрдер'"); sync(); q = save(amount=62); one(f"update public.cash_ops set op_at = op_at - interval '100 days' where contract_1c = 'c1' and kind = 'supplier' and id <> {q}"); own = smp(q); bx(own, True); T('УЧЁТ: касса давно проводит только в Упр, а у договора образец старый: признак кассы главнее', (B(q), smp(q).startswith('bx')), ('0', False)); bx('bx3', True); T('УЧЁТ: в кассе бывает по-разному: решает образец договора', B(q), '1'); bx('bx3', False); bx(smp(q), False)
    T('УЧЁТ: доходит до один-эс в очереди', 'bux=0' in one("select public.exchange_cash_queue('КОПИЯ')"), True); X.run(); sync()
    e = cost(63, 'd1', 'хоз нужды'); bx(doc(e)['f']['vn_sample'].split(':')[1], True); f = doc(e)['f']; T('УЧЁТ у расхода точки: у РКО и у документа услуг признаки свои', (f.get('bux'), f.get('vn_bux')), ('0', '1')); cancel(e)
    T('у зарплаты и перемещения признака нет', 'bux' in doc(pay(20, 'd1', 'Козак Т.В.')).get('f', {}), False)
    # подотчётный без соответствия: имя уже встречалось
    one("insert into public.counterparties(id, code, name, kind) overriding system value values (9030,'30000030','Водій Новий','external'),(9031,'30000031','Водій Невідомий','external')")
    one("select public.t_cash(false, 'acc7', now() - interval '15 days', 'ВыдачаДенежныхСредствПодотчетнику', 'k1', 'Справочник.ФизическиеЛица:s2', null, 70, '{\"Выдать\":\"Водій Новий\"}')"); sync()
    one("update public.cash_ops set counterparty_name = 'Водій Новий' where onec_id = 'acc7'"); q = save(kind='accountable', counterparty_id=9030, amount=71, purpose='На маршрут'); f = doc(q)
    T('ПОДОТЧЁТНЫЙ: на это имя всегда выдавали одному человеку: узнан сам', f.get('f', f).get('cp'), 'Справочник.ФизическиеЛица:s2')
    q2 = save(kind='accountable', counterparty_id=9031, amount=72, purpose=''); T('ПОДОТЧЁТНЫЙ: имя новое: спрашивает', why(q2), 'person'); cancel(q2)
    one("select public.t_cash(false, 'acc8', now(), 'ВыдачаДенежныхСредствПодотчетнику', 'k1', 'Справочник.ФизическиеЛица:s2', null, 73, '{}')"); q3 = save(kind='accountable', counterparty_id=9030, amount=73, purpose=''); T('ПОДОТЧЁТНЫЙ: такая же выдача уже набрана в один-эс: спрашивает, а не шлёт вторую', why(q3), 'twin'); cancel(q3); cancel(q)
    # подразделение: у договора бывает разное
    q = save(amount=64); T('ПОДРАЗДЕЛЕНИЕ: у договора всегда одно: берётся само', st(q), 'wait')
    ids = one("select string_agg(r.id, ',') from (select r.id from public.cash_ops o join app_private.cash_1c z on z.op_id = o.id and z.acked > 0 join public.onec_raw r on r.id = z.uid where o.contract_1c = 'c1' and o.kind = 'supplier' and o.cancelled_at is null order by o.op_at desc limit 1) r"); keep = one(f"select data->>'Подразделение' from public.onec_raw where id = '{ids}'")
    one(f"update public.onec_raw set data = data || '{{\"Подразделение\":\"Справочник.Подразделения:d2\"}}' where id = '{ids}'"); T('ПОДРАЗДЕЛЕНИЕ: в прошлых ордерах договора разные: не угадывает, просит выбрать', doc(q).get('err'), 'dept')
    dept(q, 'd1'); T('выбрали: уходит с выбранным', (st(q), doc(q)['f']['dept'][-2:]), ('wait', 'd1')); cancel(q); one(f"update public.onec_raw set data = data || jsonb_build_object('Подразделение', nullif('{keep}', '')) where id = '{ids}'")
    T('новые функции снаружи закрыты', [sql(f'select app_private.{f}', 'a1')[:3] for f in (f"cash_1c_bux('{D[1]}', '', '', '{{}}')", f"cash_1c_vn_bux('{D[1]}', '')", 'cash_1c_dept_mixed(null)', 'cash_1c_person(null)')], ['ERR'] * 4)

# ---------- касса, которую ведёт один-эс ----------
sql0 = one("select count(*) from app_private.cash_1c"); T('касса ведётся в один-эс: зарплату и расходы точек там и вносят', (save(desk_id=D[5], kind='salary', counterparty_id=None, counterparty_name='Козак Т.В.'), save(desk_id=D[5], kind='other_out', counterparty_id=None, purpose='хоз')), ('ERR desk_1c', 'ERR desk_1c'))
one("select public.t_doc('ВыплатаЗарплатыВРознице', 'z5', now(), '{\"Номер\":\"З-5\",\"БанковскийСчетКасса\":\"Справочник.Кассы:k5\",\"Организация\":\"Справочник.Организации:org-1\",\"СуммаДокумента\":70}')"); sync(); T('и зарплата оттуда приходит сама, как раньше', (one("select kind from public.cash_ops where onec_id = 'z5'"), one("select count(*) from app_private.cash_1c") == sql0), ('salary', True))
F('a1', action='cfg', send=False, base='КОПИЯ'); e = cost(50, 'd1', 'хоз нужды'); T('отправка выключена: не отдаётся ничего', (one("select public.exchange_cash_queue('КОПИЯ')"), z(e)['sent_at']), ('off=1', None))
T('новые служебные функции снаружи закрыты', [sql(f'select app_private.{f}', 'a1')[:21] for f in ('cash_1c_point(1)', "cash_1c_words('а')", f"cash_1c_costs('{D[1]}')", 'cash_1c_costs_pull()', "cash_1c_point_doc(1, '{}')", "cash_1c_salary_doc(1, '{}')", 'cash_1c_cost_options(1)')], ['ERR permission denied'] * 7)
print(f'Итог: {cnt - bad} из {cnt}'); sys.exit(1 if bad else 0)
