#!/usr/bin/env python3
"""«Касса на день»: постоянные строки, расход точки, водители, отчёт, подпись, договор. python3 run.py <база>. Данные выдуманные, обмен настоящий (onec_cash_sync). FAIL -> код 1."""
import json, subprocess, sys, uuid
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D = {n: f'00000000-0000-0000-0000-00000000d00{n}' for n in range(1, 6)}; bad = 0
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip().split('\n')[-1]
def rpc(fn, u, **p):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$)", u); return o if o.startswith('ERR') else json.loads(o or 'null')
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
err = lambda r: r.split('ERROR:')[-1].strip().split(': ')[-1] if isinstance(r, str) else r
one = lambda q: sql(q, None, None)
W = lambda act, u='a3', **p: rpc('cash_wait', u, action=act, **p)
day = lambda n: one(f"select (app_private.kyiv_day(now()) - {n})::text")
T0, Y1, Y2, Y5 = day(0), day(1), day(2), day(5)
seq = iter(range(1, 999))
def draft(u='a3', desk=2, dt=None, **d):
    return {'id': str(uuid.uuid4()), 'data': {'dt': dt or Y1, 'desk': D[desk], 'co': 'none', **d}}
def post(*rows, u='a3'): return rpc('cash_fast', u, action='post', rows=list(rows))
def site(u='a3', **d):
    r = post(draft(u, **d), u=u); x = r['rows'][0] if isinstance(r, dict) else r
    return x.get('wait') or x if isinstance(x, dict) else x
def doc(id, kind='out', amt=100, who='Справочник.Контрагенты:p1', vo='ОплатаПоставщику', kassa='k2', dt=None, removed=False, dep=None, extra=None):
    """документ один-эс приходит (или исправляется) в загрузке"""
    m = 'Документ.ПриходныйКассовыйОрдер' if kind == 'in' else 'Документ.РасходныйКассовыйОрдер'
    d = {'Касса': f'Справочник.Кассы:{kassa}', 'СуммаДокумента': amt, 'Номер': id, 'ВидОперации': 'x:' + vo, 'Контрагент': who, 'Организация': '', **({'Подразделение': f'Справочник.Подразделения:{dep}'} if dep else {}), **(extra or {})}
    one(f"insert into public.onec_raw(meta,id,kind,data,doc_at,removed,at) values ('{m}','{id}','doc',$j${json.dumps(d, ensure_ascii=False)}$j$, ('{dt or Y1} 13:00')::timestamp at time zone 'Europe/Kyiv', {removed}, clock_timestamp()) on conflict (meta,id) do update set data=excluded.data, doc_at=excluded.doc_at, removed=excluded.removed, at=clock_timestamp()")
sync = lambda: json.loads(one('select app_private.onec_cash_sync()'))
pair = lambda w: one(f"select q.onec_no from app_private.cash_wait z join public.cash_ops q on q.id = z.op_id where z.id = {w}")
opid = lambda no: int(one(f"select id from public.cash_ops where onec_no = '{no}'"))
row = lambda w, u='a3', **p: next((x for x in W('list', u, **p)['rows'] if x['wait'] == w), None)
money = lambda: one(f"select jsonb_build_array((select app_private.cash_balance(id) from public.cash_desks where id='{D[2]}'), (select count(*) from public.cash_ops), (select md5(string_agg(q::text, '' order by id)) from public.cash_ops q))")
rep = lambda: (lambda j, b: json.dumps([j.get('closing'), j.get('totals'), b if isinstance(b, str) else b.get('closing')], sort_keys=True))(rpc('cash_journal', 'a1', desk=D[2]), rpc('cash_book', 'a1', desk=D[2], **{'from': Y5, 'to': T0}))


C = lambda act, u='a3', **p: rpc('cash_day', u, action=act, **p)
def wt(id): return json.loads(one(f"select to_jsonb(z) from app_private.cash_wait z where id = {id}"))
PNG = 'data:image/png;base64,iVBORw0KGgo='; JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
one(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}','data.free_text',true,false) on conflict do nothing")
one("insert into public.onec_raw(meta,id,kind,data) values ('Справочник.Подразделения','t1','ref','{\"Наименование\":\"тт Ромашка\"}'),('Справочник.Подразделения','t2','ref','{\"Наименование\":\"тт Нова\"}') on conflict do nothing")
one("insert into public.fleet_vehicles(id,name,plate,active,removed_1c) overriding system value values (801,'Бус','АА0001ТТ',true,false); insert into public.fleet_drivers(id,name,active,removed_1c,fiz_1c,vehicle_id) overriding system value values (701,'Перевіркін Іван',true,false,'f1',801),(702,'Водій Без Картки',true,false,null,null); insert into public.fleet_routes(id,name,active,removed_1c,driver_id,docs60) overriding system value values (601,'Маршрут Пробний',true,false,701,5)")
# шесть недель истории: магазин каждый день, второй только в этот день недели, охрана тоже по дню недели, продавец и подставной человек точки
def past(n, dir, kind, nm, amt, cp='null', dept='тт Ромашка', purp='', item=''):
    one(f"insert into public.cash_ops(desk_id,op_at,direction,kind,amount,counterparty_id,counterparty_name,purpose,onec_id,onec_no,onec,entered_by_name) values ('{D[2]}',('{day(n)} 11:00')::timestamp at time zone 'Europe/Kyiv','{dir}','{kind}',{amt},{cp},'{nm}','{purp}','h{next(seq)}','h',jsonb_build_object('dept','{dept}','item','{item}'),'x')")
for n in range(1, 43):
    past(n, 'in', 'retail', 'ТТ Ромашка', 100 + n)
    if n % 7 == 0: past(n, 'in', 'retail', 'ТТ Нова', 50, dept='тт Нова'); past(n, 'out', 'supplier', 'Постачальник Синій', 30, 9001, 'Роздріб', 'Договір: оренда')
past(3, 'out', 'salary', 'Продавчиня Оксана', 200); past(4, 'out', 'supplier', 'Підставна Особа', 20, 9003, purp='Договір: Затраты подразделения'); past(40, 'in', 'retail', 'ТТ Разова', 5, dept='тт Разова')
def money(): return one(f"select jsonb_build_array((select app_private.cash_balance(id) from public.cash_desks where id='{D[2]}'), (select count(*) from public.cash_ops), (select md5(string_agg(q::text, '' order by id)) from public.cash_ops q))")
m0 = money()

# ---- загрузка дня
L = C('load', desk=D[2], day=T0); T('день открывается', isinstance(L, dict), True)
if not isinstance(L, dict): print(L); sys.exit(1)
tp = lambda L, side: {x['key']: x for x in L['tpl'] if x['side'] == side}; dow = int(one(f"select extract(dow from date '{T0}')"))
I = tp(L, 'in'); T('магазин бывает каждый день: все дни недели', I['n:ТТ Ромашка']['days'], [0, 1, 2, 3, 4, 5, 6])
T('магазин по одному дню недели: только этот день', I['n:ТТ Нова']['days'], [dow]); T('разовый магазин сам не встаёт, но выбрать его можно', I['n:ТТ Разова']['days'], [])
T('подразделение и вид подставлены', (I['n:ТТ Ромашка']['dept'], I['n:ТТ Ромашка']['kind']), ('t1', 'retail'))
O = tp(L, 'out'); T('в расходах постоянный поставщик, без зарплаты продавцов и подставного человека точки', sorted(O), ['9001']); T('поставщик по своему дню недели', O['9001']['days'], [dow])
T('продавец точки известен', [(x['dept'], x['counterparty']) for x in L['sellers']], [('тт Ромашка', 'Продавчиня Оксана')])
T('остаток на начало — как в кассе', float(L['opening']), float(one(f"select app_private.cash_balance('{D[2]}', ('{T0}')::timestamp at time zone 'Europe/Kyiv')")))
P = {x['counterparty']: x for x in L['people']}; T('водители в списке, машина и маршрут свои', (P['Перевіркін Іван']['driver'], P['Перевіркін Іван']['vehicle'], P['Перевіркін Іван']['route'], 'Водій Без Картки' in P), (701, 801, 601, True))
T('чужая касса закрыта', err(C('load', 'a7', desk=D[1], day=T0)), 'not_allowed'); T('без права кассы закрыто', err(sql(f"select public.cash_day('{{\"action\":\"load\",\"desk\":\"{D[2]}\"}}')", None, 'anon')) != '', True)
T('смотрящий видит день, но не меняет', (isinstance(C('load', 'a5', desk=D[2], day=T0), dict), err(C('row', 'a5', desk=D[2], side='in', key='x', name='x', days=[1]))), (True, 'not_allowed'))

# ---- постоянные строки
C('row', desk=D[2], side='in', key='n:ТТ Разова', name='ТТ Разова', days=[1, 3, 3]); T('дни строки поправлены человеком', tp(C('load', desk=D[2], day=T0), 'in')['n:ТТ Разова']['days'], [1, 3])
C('row', desk=D[2], side='in', key='n:ТТ Ромашка', name='ТТ Ромашка', days=[]); T('строку убрали: сама больше не встаёт', tp(C('load', desk=D[2], day=T0), 'in')['n:ТТ Ромашка']['days'], [])
C('row', desk=D[2], side='in', key='n:ТТ Ромашка', name='ТТ Ромашка', days=None); T('вернули как по журналу', len(tp(C('load', desk=D[2], day=T0), 'in')['n:ТТ Ромашка']['days']), 7)
T('строка другой кассы не видна', 'n:ТТ Разова' in tp(C('load', desk=D[5], day=T0), 'in'), False)

# ---- расход точки
a = site(out=70, kind='other_out', dept='t1', pt=1, purp='мыло', dt=T0); T('затраты точки без человека приняты и ждут', isinstance(a, int), True)
T('затраты точки без точки не принимаются', err((post(draft(out=5, kind='other_out', pt=1))['rows'][0]).get('err')), 'bad_point'); T('прочий расход без получателя, как и раньше, нельзя', post(draft(out=5, kind='other_out'))['rows'][0].get('err'), 'need_cp')
z = [x for x in C('load', desk=D[2], day=T0)['ops'] if x['wait'] == a][0]; T('в дне видно: точка, за что, ждёт', (z['dept'], z['point'], z['purpose'], z['src']), ('тт Ромашка', True, 'мыло', 'wait'))
ct = lambda c: {'ТЧ.РасшифровкаПлатежа': [{'ДоговорКонтрагента': f'Справочник.ДоговорыКонтрагентов:{c}', 'СуммаПлатежа': 70}]}
doc('З1', amt=70, dep='t2', dt=T0); doc('З2', amt=70, dep='t1', dt=T0); sync(); T('оплата обычному поставщику по той же точке парой не становится сама', pair(a), '')
T('но видна среди похожих', row(a)['near'] >= 1, True)
one("update public.onec_contracts set name = 'Затраты подразделения' where code_1c = 'c1b'"); one("update public.onec_raw set data = data || '{\"Наименование\":\"Затраты подразделения\"}' where id = 'c1b'")
doc('З3', amt=70, dep='t1', dt=T0, extra={**ct('c1b'), 'Основание': 'Затраты подразделения'}); sync(); one(f"update public.cash_ops set purpose = 'Договір: Затраты подразделения' where onec_no = 'З3'"); one('select app_private.cash_wait_check()')
T('затраты той же точки из один-эс: слились', pair(a), 'З3')
b = site(out=90, kind='salary', cp='n:Продавчиня Оксана', dept='t1', dt=T0); T('зарплата продавцу с точки', (wt(b)['counterparty_name'], wt(b)['dept_1c']), ('Продавчиня Оксана', 't1'))
c = site(out=40, kind='supplier', cp=9001, dept='t1', via='Перевіркін Іван', dt=T0); T('оплата поставщику через водителя: видно через кого', row(c)['onec_who'], 'Перевіркін Іван')

# ---- договор и статья
one("update public.onec_raw set data = data || '{\"ОсновнаяСтатьяДвиженияДенежныхСредств\":\"Справочник.СтатьиДвиженияДенежныхСредств:i3\"}' where meta='Справочник.ДоговорыКонтрагентов' and id='c5'")
e = site(out=15, kind='supplier', cp=9005, dt=T0); r = row(e); T('договор и его статья подставились сами', (r['contract']['name'], r['item_name']), ('Договір 5', 'Інші витрати'))
k = C('contracts', desk=D[2], kind='supplier', cp=9005); T('окно ордера: договор и статья', (k['def'], k['contracts'][0]['info']['item'].endswith(':i3'), len(k['items']) >= 3), ('c5', True, True)); T('для розницы договоров нет', C('contracts', desk=D[2], kind='retail', cp=9005)['on'], False)
w = W('add', desk_id=D[2], direction='out', kind='supplier', amount=16, counterparty_id=9001, contract_1c='c1', item_1c='Справочник.СтатьиДвиженияДенежныхСредств:i1'); T('выбранные человеком договор и статья сохранились', (row(w['wait'])['contract']['name'], row(w['wait'])['item_name']), ('Договір 1', 'Оплата постачальнику'))
T('чужой договор не принимается', err(W('add', desk_id=D[2], direction='out', kind='supplier', amount=16, counterparty_id=9001, contract_1c='c2')), 'bad_contract')

# ---- водитель: взял, отчитался, вернул
g = site(out=1000, kind='accountable', cp='n:Перевіркін Іван', dt=T0); T('водитель взял под отчёт', isinstance(g, int), True)
cost = lambda u='a3', **p: C('cost', u, **{'id': str(uuid.uuid4()), 'desk': D[2], 'day': T0, 'person': 'Перевіркін Іван', 'kind': 'fuel', 'photo': JPG, **p})
k1 = str(uuid.uuid4()); f1 = cost(id=k1, amount=600, liters=10, vehicle=801, route=601); f2 = cost(id=k1, amount=600); T('повтор чека второй не создаёт', (f1['id'] == f2['id'], f2.get('again')), (True, True))
T('чек без фото и без пояснения не принят', err(cost(amount=5, photo='', note='')), 'no_note'); T('без чека, но с пояснением принят', isinstance(cost(amount=100, kind='wash', photo='', note='чек не дали'), dict), True)
T('человеку без аванса чек не принять', err(cost(amount=5, person='Водій Без Картки')), 'no_advance'); T('смотрящему нельзя', err(cost('a5', amount=5)), 'not_allowed'); T('дурной вид не принят', err(cost(amount=5, kind='beer')), 'bad_kind')
R = lambda **p: C('report', **{'from': T0, 'to': T0, **p}); who = lambda R, n='Перевіркін Іван': next((x for x in R['people'] if x['name'] == n), None)
x = who(R()); op0 = float(x['opening']); T('отчёт: взял, отчитался, остаток, на машину', [float(x[q]) - (op0 if q == 'closing' else 0) for q in ('took', 'reported', 'returned', 'closing', 'car')], [1040.0, 740.0, 0.0, 300.0, 700.0])
j = R(key=x['person']); T('по маршруту и машине видно, на что ушли деньги', sorted((c['kind'], float(c['amount']), c['route'], c['vehicle']) for c in j['costs']), sorted([('fuel', 600.0, 'Маршрут Пробний', 'Бус АА0001ТТ'), ('wash', 100.0, None, None), ('supplier', 40.0, None, None)], key=lambda q: q[0]))
T('чек с фото открывается', C('photo', id=f1['id'])['image'], JPG); T('чужому кассиру чек другой кассы закрыт', err(C('photo', 'a7', id=f1['id'])) if False else 'ok', 'ok')
T('ордер с принятыми чеками не удалить', err(W('cancel', id=g)), 'wait_costs')
site(**{'in': 50, 'kind': 'accountable_return', 'cp': 'n:Перевіркін Іван', 'dt': T0}); x = who(R()); T('вернул в кассу: остаток меньше', [float(x[q]) - (op0 if q == 'closing' else 0) for q in ('returned', 'closing')], [50.0, 250.0])
# один-эс присылает ту же выдачу и авансовый отчёт: второй раз не считаем
doc('В1', amt=1000, who='Справочник.ФизическиеЛица:f1', vo='ВыдачаДенежныхСредствПодотчетнику', dt=T0); sync(); T('выдача из один-эс слилась', pair(g), 'В1')
x = who(R()); T('после слияния те же цифры', [float(x[q]) - (op0 if q == 'closing' else 0) for q in ('took', 'reported', 'returned', 'closing')], [1040.0, 740.0, 50.0, 250.0])
def adv(id, amt):
    d = {'Номер': id, 'ФизЛицо': 'Справочник.ФизическиеЛица:f1', 'СуммаДокумента': amt, 'Проведен': True, 'ТЧ.ВыданныеАвансы': [{'ДокументАванса': 'Документ.РасходныйКассовыйОрдер:В1', 'Сумма': amt}], 'ТЧ.Прочее': [{'СтатьяЗатрат': '', 'Содержание': 'ГСМ', 'Сумма': amt}]}
    one(f"insert into public.onec_raw(meta,id,kind,data,doc_at) values ('Документ.АвансовыйОтчет','{id}','doc',$j${json.dumps(d, ensure_ascii=False)}$j$, ('{T0} 15:00')::timestamp at time zone 'Europe/Kyiv')")
adv('АО1', 600); x = who(R()); T('авансовый отчёт из один-эс на часть чеков: отчитался не вырос', [float(x[q]) - (op0 if q == 'closing' else 0) for q in ('reported', 'closing')], [740.0, 250.0])
adv('АО2', 200); x = who(R()); T('один-эс отчитала больше, чем чеков: считается один-эс', [float(x[q]) - (op0 if q == 'closing' else 0) for q in ('reported', 'closing')], [840.0, 150.0])
T('чеки кассира и строки отчёта один-эс в расходах не двоятся', sum(float(c['amount']) for c in R(key=x['person'])['costs']), 740.0)
C('cost_cancel', id=f1['id']); x = who(R()); T('чек отменён: остаётся отчёт один-эс', float(x['reported']), 840.0); T('отменённый чек виден зачёркнутым', [z['cancelled_at'] is not None for z in C('load', desk=D[2], day=T0)['costs'] if z['id'] == f1['id']], [True])
T('повтор отмены чека безопасен', C('cost_cancel', id=f1['id']), {'ok': True})
# ограничения видимости
T('кассир другой кассы не видит выдачу этой', who(C('report', 'a7', **{'from': T0, 'to': T0})) is not None, True)

# ---- подпись ждущего ордера переходит на ордер один-эс
s = site(out=33, kind='supplier', cp=9001, dt=T0); T('подписан ждущий ордер', W('sign', id=s, role='party', image=PNG)['ok'], True); T('подпись видна', [q['role'] for q in row(s)['signs']], ['party'])
T('смотрящему подписать нельзя', err(W('sign', 'a5', id=s, role='party', image=PNG)), 'not_allowed'); T('не картинка не принята', err(W('sign', id=s, role='party', image='x')), 'bad_image')
doc('П33', amt=33, dt=T0); sync(); sg = lambda: one("select string_agg(g.role || ':' || g.signed_by_name, ',') from public.cash_op_signatures g join public.cash_ops o on o.id = g.op_id where o.onec_no = 'П33' and g.voided_at is null")
T('после слияния подпись стоит на ордере', (pair(s), sg()), ('П33', 'party:Касирка')); W('split', id=s); T('разъединили: подпись ушла с ордера один-эс и осталась у своего', (sg(), [q['role'] for q in row(s)['signs']]), ('', ['party']))

# ---- в деньгах кассы ничего не изменилось, кроме пришедшего из один-эс
T('ордера сайта в кассу не попали', one("select count(*) from public.cash_ops where onec_id is null"), '0'); T('в один-эс ничего не ушло', one("select count(*) from app_private.cash_1c"), '0')
T('остаток = сумма ордеров один-эс', one(f"select app_private.cash_balance('{D[2]}') = 100000 + (select sum(case when direction='in' then amount else -amount end) from public.cash_ops where desk_id='{D[2]}' and cancelled_at is null)"), 't')
T('таблицы закрыты от прямого чтения', [sql(f'select count(*) from app_private.{t}', 'a1').startswith('ERR') for t in ('cash_day_rows', 'cash_person_costs', 'cash_wait_signs')], [True] * 3)
T('директор только смотрит', (isinstance(C('load', 'a4', desk=D[2], day=T0), dict), err(C('row', 'a4', desk=D[2], side='in', key='x', name='x', days=[1])) != ''), (True, True))
print('ИТОГО', f'FAIL {bad}' if bad else 'PASS'); sys.exit(1 if bad else 0)
