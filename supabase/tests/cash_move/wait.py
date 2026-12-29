#!/usr/bin/env python3
"""Касса в один-эс: выдача человеку находит перемещение в его кассу. python3 wait.py <база>. Данные выдуманные, обмен настоящий (onec_cash_sync). FAIL -> код 1."""
import os
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../cash_wait/run.py'), encoding='utf-8').read(); exec(src[:src.index('# ---- внесённое на сайте ждёт')])
NM = 'Юрась Касовий'
def give(amt, u='a3', kind='accountable', dir='out', nm=NM, dt=None, desk=2):
    r = W('add', u, key=str(uuid.uuid4()), desk_id=D[desk], direction=dir, kind=kind, amount=amt, counterparty_name=nm, op_at=(dt or Y1) + 'T15:00:00+02:00'); return r['wait'] if isinstance(r, dict) else r
def mv(id, amt, a='k2', b='k5', dt=None, removed=False): one(f"select public.t_move('{id}', ('{dt or Y1} 00:00')::timestamp at time zone 'Europe/Kyiv', '{a}', '{b}', {amt}, {removed})")
mop = lambda id, side='out': int(one(f"select id from public.cash_ops where onec_id = '{id}:{side}'") or 0)
cands = lambda w: [(c['op'], c['exact'], c.get('move')) for c in W('open', id=w)['cands']]
links = lambda: one("select coalesce(string_agg(src || '=' || dst || '=' || by_name, ';' order by src), '') from app_private.cash_1c_map where kind = 'move'")
paired = lambda w: int(one(f"select coalesce(op_id, 0) from app_private.cash_wait where id = {w}"))
debt = lambda: float(one(f"set role authenticated; select set_config('request.jwt.claims', '{json.dumps({'sub': U('a1'), 'role': 'authenticated'})}', false); reset role; select coalesce(sum(amount), 0) from app_private.cash_person_ops() q where q.kind = 'accountable' and q.name = '{NM}'"))

# ---- первый раз спрашивает человека
a = give(811); T('выдача записана и ждёт', isinstance(a, int), True); mv('П1', 811); sync(); m0 = money()
T('один-эс принесла перемещение: сама не сливается', paired(a), 0); T('видно, что есть похожее', (row(a)['ask'], row(a)['near']), (False, 1))
T('в карточке это перемещение', cands(a), [(mop('П1'), False, True)]); T('пока ждёт, числится за человеком', debt(), 811.0)
r = W('pick', 'a5', id=a, op=mop('П1')); T('кто только смотрит, выбрать не может', err(r), 'not_allowed')
T('«Это он» принято', W('pick', id=a, op=mop('П1')), {'ok': True}); T('слито с перемещением', paired(a), mop('П1')); T('запомнили, чья касса и кто показал', links(), 'юрась касовий=Справочник.Кассы:k5=Касирка')
T('деньги и ордера кассы не изменились', money() == m0, True); T('подотчёта за человеком нет: деньги в его кассе', debt(), 0.0); T('в списке ждущих строки нет', row(a), None)
T('у строки один-эс видно, кто внёс на сайте', [(z['wait'], z['by']) for z in W('list')['pairs'] if z['op'] == mop('П1')], [(a, 'Касирка')])

# ---- дальше само
b = give(700); mv('П2', 700); sync(); T('следующая выдача нашла перемещение сама', paired(b), mop('П2'))
mv('П3', 650); sync(); c = give(650, nm='  юрась   КАСОВИЙ '); T('перемещение пришло раньше: слилось при вводе, пробелы и буквы не мешают', paired(c), mop('П3'))
s1 = one("select md5(string_agg(z::text, '' order by id)) from app_private.cash_wait z"); sync(); sync(); T('повтор обмена ничего не меняет', one("select md5(string_agg(z::text, '' order by id)) from app_private.cash_wait z"), s1)
d1, d2 = give(500), give(500); mv('П4', 500); sync(); T('две одинаковые выдачи, перемещение одно: сайт не выбирает', (paired(d1), paired(d2), row(d1)['ask'], row(d2)['ask']), (0, 0, True, True))
W('pick', id=d1, op=mop('П4')); T('показали одну: вторая ждёт дальше и занятое не видит', (paired(d1), cands(d2)), (mop('П4'), [])); mv('П4б', 500); sync(); T('пришло второе: нашлось само', paired(d2), mop('П4б'))
e = give(16, kind='accountable_return', dir='in'); mv('П5', 16, a='k5', b='k2'); sync(); T('обратно: вернул из своей кассы', paired(e), mop('П5', 'in'))

# ---- чужое не берёт
f = give(300); mv('П6', 300, a='k2', b='k1'); sync(); T('перемещение в другую кассу само не берётся', (paired(f), cands(f)), (0, [(mop('П6'), False, True)])); W('none', id=f); T('«Это другой ордер»: больше не предлагает', cands(f), [])
g = give(310); mv('П7', 310.5); sync(); T('другая сумма', (paired(g), cands(g)), (0, []))
h = give(320); mv('П8', 320, dt=Y2); sync(); T('другой день: только подсказка', (paired(h), cands(h)), (0, [(mop('П8'), False, True)]))
i = give(330, nm='Інший Петро'); mv('П9', 330); sync(); T('другой человек: сам не сливается', (paired(i), cands(i)), (0, [(mop('П9'), False, True)]))
j = give(340, kind='supplier', nm='Хтось'); mv('П10', 340); sync(); T('оплата поставщику с перемещением не путается', cands(j), [])
k = give(5000); doc('Р1', amt=5000, who='Справочник.ФизическиеЛица:f9', vo='ВыдачаДенежныхСредствПодотчетнику'); one("insert into public.onec_raw(meta,id,kind,data) values ('Справочник.ФизическиеЛица','f9','ref','{\"Наименование\":\"Юрась Касовий\"}') on conflict do nothing"); one("update public.onec_raw set at = clock_timestamp() where id = 'Р1'"); sync()
T('настоящий подотчёт этому же человеку: свой расходный ордер', pair(k), 'Р1')
one(f"insert into app_private.cash_person_costs(key, desk_id, day, person, kind, amount, note, wait_id) select gen_random_uuid(), '{D[2]}', '{Y1}', '{NM}', 'fuel', 10, 'x', {h}"); T('за выдачу уже отчитались чеками: перемещение не предлагается', cands(h), [])

# ---- исправили и удалили в один-эс, разъединили
mv('П2', 701); sync(); T('сумму в один-эс исправили: снова ждёт, сказано почему', (paired(b), row(b)['lost']['why']), (0, 'changed')); mv('П2', 700); sync(); T('вернули сумму: снова пара', paired(b), mop('П2'))
mv('П3', 650, removed=True); sync(); T('перемещение удалили: снова ждёт', (paired(c), row(c)['lost']['why']), (0, 'gone'))
W('split', id=a); T('разъединили одну: остальные пары и память на месте', (paired(a), paired(b), links() != ''), (0, mop('П2'), True)); T('само назад не сливается', (sync() and paired(a)), 0)
for w in (b, d1, d2, e): W('split', id=w)
T('разъединили все: забыли', links(), ''); l = give(900); mv('П11', 900); sync(); T('и снова спрашивает', (paired(l), cands(l)), (0, [(mop('П11'), False, True)]))
T('служебные функции снаружи закрыты', [sql(f'select app_private.{x}', 'a1')[:20] for x in ("cash_move_kind('x')", 'cash_1c_moves(1)', 'cash_1c_move_desk(1)')], ['ERR ERROR:  permissi'] * 3)
T('в один-эс ничего не ушло', one("select count(*) from app_private.cash_1c"), '0')
sys.exit(1 if bad else 0)
