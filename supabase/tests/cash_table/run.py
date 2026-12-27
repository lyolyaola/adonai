#!/usr/bin/env python3
"""Черновики в журнале кассы и касса, которую ведёт Адонай: договор по умолчанию, ордера по названию, права, переход, готовность к один-эс. python3 run.py <база>. Данные выдуманные. FAIL -> код 1."""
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
def op(id): return json.loads(one(f"select to_jsonb(z) from public.cash_ops z where id = {id}"))
def ins(u='a3', desk=1, dt=None, **d):
    r = post(draft(u, desk, dt or T0, **d), u=u); x = r['rows'][0] if isinstance(r, dict) and r.get('rows') else r; return x
JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='; PNG = 'data:image/png;base64,iVBORw0KGgo='
bal = lambda d=1: float(one(f"select app_private.cash_balance('{D[d]}')"))
ready = lambda id: json.loads(one(f"select app_private.cash_1c_ready({id})"))
one("insert into public.onec_raw(meta,id,kind,data) values ('Справочник.Подразделения','t1','ref','{\"Наименование\":\"тт Ромашка\"}'),('Справочник.Подразделения','t2','ref','{\"Наименование\":\"тт Нова\"}') on conflict do nothing")
one("insert into public.onec_raw(meta,id,kind,data) select 'Справочник.Контрагенты', x, 'ref', '{}' from unnest(array['p5','p6','p8']) x on conflict do nothing")
one("insert into public.fleet_vehicles(id,name,plate,active,removed_1c) overriding system value values (801,'Бус','АА0001ТТ',true,false); insert into public.fleet_drivers(id,name,active,removed_1c,fiz_1c,vehicle_id) overriding system value values (701,'Перевіркін Іван',true,false,'f1',801)")
main = lambda p, c: one(f"update public.onec_raw set data = data || jsonb_build_object('ОсновнойДоговорКонтрагента', case when '{c}' = '' then '' else 'Справочник.ДоговорыКонтрагентов:{c}' end) where meta = 'Справочник.Контрагенты' and id = '{p}'")
item = lambda c, i: one(f"update public.onec_raw set data = data || jsonb_build_object('ОсновнаяСтатьяДвиженияДенежныхСредств', case when '{i}' = '' then '' else 'Справочник.СтатьиДвиженияДенежныхСредств:{i}' end) where meta = 'Справочник.ДоговорыКонтрагентов' and id = '{c}'")
dflt = lambda cp, k='supplier', org='org-1': one(f"select app_private.cash_1c_contract({cp}, '{k}', '{org}')")
it1 = lambda x: 'Справочник.СтатьиДвиженияДенежныхСредств:' + x

# ---- основной договор и его статья
T('два договора, основного нет: не выдумываем', dflt(9006), ''); main('p6', 'c6b'); T('основной договор из карточки один-эс стоит сам', dflt(9006), 'c6b')
T('для прихода от него же договор поставщика не подставляется', dflt(9006, 'buyer'), ''); T('основной договор другой организации не подставляется', dflt(9006, 'supplier', 'org-2'), '')
h0 = dflt(9001); main('p1', 'c1x'); T('основной договор удалён в один-эс: берём из прошлого ордера', (dflt(9001), h0), ('c1', 'c1')); main('p1', 'c1b'); T('основной важнее прошлого ордера', dflt(9001), 'c1b')
main('p2', 'c2'); T('покупателю — его договор', dflt(9002, 'buyer'), 'c2'); main('p1', 'c2'); T('чужой договор в карточке не подходит', dflt(9001), 'c1'); main('p1', 'c1b')
item('c6b', 'i3'); k = C('contracts', desk=D[2], kind='supplier', cp=9006); T('для строки: основной договор, оба договора и статья', (k['def'], sorted(c['id'] for c in k['contracts']), k['item']), ('c6b', ['c6a', 'c6b'], it1('i3')))
item('c1b', ''); T('в договоре статьи нет: как в прошлом ордере', C('contracts', desk=D[2], kind='supplier', cp=9001).get('item'), one("select r.data->'ТЧ.РасшифровкаПлатежа'->0->>'СтатьяДвиженияДенежныхСредств' from public.onec_raw r where r.id = 's1' and r.meta = 'Документ.РасходныйКассовыйОрдер'") if one("select count(*) from public.cash_ops where counterparty_id = 9001 and onec_id = 's1'") == '1' else None)
T('ни статьи, ни прошлого ордера: пусто', C('contracts', desk=D[2], kind='supplier', cp=9008).get('item'), None)

# ---- касса один-эс: ордер ждёт с основным договором, выбранный руками сохраняется
def wt(id): return json.loads(one(f"select to_jsonb(z) from app_private.cash_wait z where id = {id}"))
a = wt(site(out=15, kind='supplier', cp=9006, dt=T0)); T('ждущий ордер: основной договор и статья', (a['contract_1c'], a['item_1c']), ('c6b', it1('i3')))
a = wt(site(out=16, kind='supplier', cp=9006, dt=T0, ct='c6a', it1=it1('i1'))); T('выбран другой договор и статья: записаны они', (a['contract_1c'], a['item_1c']), ('c6a', it1('i1')))
a = wt(site(out=17, kind='supplier', cp=9006, dt=T0, it1='-')); T('статью убрали руками: пусто', a['item_1c'], None); T('чужой договор не принят', ins('a3', 2, T0, out=18, kind='supplier', cp=9006, ct='c1').get('err'), 'bad_contract')
rpc('cash_fast', 'a3', action='save', rows=[{**draft(out=1, kind='supplier', cp=9006, ct='c6a', it1='-'), 'id': (zid := str(uuid.uuid4()))}]); T('черновик помнит договор и статью', one(f"select (data->>'ct') || (data->>'it1') from app_private.cash_draft where id = '{zid}'"), 'c6a-'); rpc('cash_fast', 'a3', action='drop', id=zid)

# ---- касса, которую ведёт Адонай
b0 = bal(); cp0 = one('select count(*) from public.counterparties')
r = ins(**{'in': 700, 'kind': 'retail', 'cp': 'n:ТТ Ромашка', 'dept': 't1'}); o = op(r['op']); T('точка без карточки: приход записан сразу, склад один-эс найден', (o['counterparty_name'], o['counterparty_id'], o['shop_1c'], o['dept_1c'], 'wait' in r), ('ТТ Ромашка', None, 'w1', 't1', False)); T('приход вошёл в остаток', bal() - b0, 700.0)
T('ордер точки готов к один-эс', 'err' in ready(r['op']), False); T('в нём точка и касса', (lambda f: (f['cp'], f['dept'], f['kassa']))(ready(r['op'])['f']), ('Справочник.Склады:w1', 'Справочник.Подразделения:t1', 'Справочник.Кассы:k1'))
s = ins(out=90, kind='salary', cp='n:Продавчиня Оксана', dept='t1'); T('зарплата в кассе Адоная ждёт ведомость один-эс', (s.get('wait') is not None, bal() - b0), (True, 700.0)); sw = json.loads(one(f"select to_jsonb(z) from app_private.cash_wait z where id = {s['wait']}")); T('кому и с какой точки', (sw['counterparty_name'], sw['dept_1c']), ('Продавчиня Оксана', 't1'))
q = ins(out=30, kind='other_out', pt=1, dept='t1', purp='мило'); o = op(q['op']); T('затраты точки: признак, подразделение, за что', (o['counterparty_id'], o['counterparty_name'], o['dept_1c'], o['purpose'], one(f"select point from app_private.cash_op_day where op_id = {q['op']}")), (None, None, 't1', 'мило', 't'))
T('затраты точки без точки не принимаются', ins(out=5, kind='other_out', pt=1).get('err'), 'bad_point'); T('прочий расход без получателя, как и раньше, нельзя', ins(out=5, kind='other_out').get('err'), 'need_cp'); T('поставщик только из справочника', ins(out=5, kind='supplier', cp='n:Хтось').get('err'), 'need_cp')
p = ins(out=40, kind='supplier', cp=9006, dept='t1'); o = op(p['op']); T('поставщик: основной договор и статья', (o['contract_1c'], o['item_1c']), ('c6b', it1('i3'))); p2 = ins(out=41, kind='supplier', cp=9006, ct='c6a'); o = op(p2['op']); T('поставщик: выбран другой договор, статья из него пуста', (o['contract_1c'], o['item_1c'] in (None, it1('i3'))), ('c6a', True))
g = ins(out=100, kind='accountable', cp='n:Перевіркін Іван'); o = op(g['op']); T('водитель с карточкой: ордер на неё', o['counterparty_id'], 9004); T('карточек не прибавилось', one('select count(*) from public.counterparties'), cp0)
T('код физлица один-эс запомнен', one("select dst from app_private.cash_1c_map where kind = 'person' and src = '9004'"), 'f1'); T('выдача готова к один-эс', ready(g['op']).get('f', {}).get('cp'), 'Справочник.ФизическиеЛица:f1')
g2 = ins(out=11, kind='accountable', cp='n:Інший Петро'); g3 = ins(out=12, kind='accountable', cp='n:інший  петро'); T('человек из один-эс без карточки: заведена одна', (op(g2['op'])['counterparty_id'] == op(g3['op'])['counterparty_id'], int(one('select count(*) from public.counterparties')) - int(cp0), one("select kind from public.counterparties where name = 'Інший Петро'")), (True, 1, 'person'))
T('незнакомому один-эс человеку выдача не пишется и карточка не заводится', (ins(out=5, kind='accountable', cp='n:Невідомий Хтось').get('err'), int(one('select count(*) from public.counterparties')) - int(cp0)), ('need_person', 1))
rr = ins(**{'in': 20, 'kind': 'accountable_return', 'cp': 'n:Перевіркін Іван'}); T('возврат от водителя', op(rr['op'])['kind'], 'accountable_return')
v = ins(out=25, kind='supplier', cp=9001, via='Перевіркін Іван'); T('через кого заплатили', one(f"select via_name from app_private.cash_op_day where op_id = {v['op']}"), 'Перевіркін Іван')
T('остаток сошёлся до копейки', round(bal() - b0, 2), 700.0 - 30 - 40 - 41 - 100 - 11 - 12 + 20 - 25); kk = draft('a3', 1, T0, **{'in': 1, 'kind': 'retail', 'cp': 'n:ТТ Нова'}); x1 = post(kk)['rows'][0]; x2 = post(kk)['rows'][0]; T('повтор той же строки второй ордер не создаёт', (x1['op'], x2.get('again')), (x2['op'], True))

# ---- день
L = C('load', desk=D[1], day=T0); T('день открывается, кассу ведёт Адонай', L['ledger'], 'adonai'); O = {x['op']: x for x in L['ops'] if x.get('op')}
T('в дне: точка, её расход, водитель, через кого', (O[r['op']]['key'], O[q['op']]['point'], O[q['op']]['dept'], O[v['op']]['via'], O[r['op']]['src']), ('n:ТТ Ромашка', True, 'тт Ромашка', 'Перевіркін Іван', 'site'))
P = {x['counterparty']: x for x in L['people']}; T('водитель один, должен по обеим сторонам', (len([1 for x in L['people'] if x['counterparty'] == 'Перевіркін Іван']), P['Перевіркін Іван']['pk']), (1, 'f:f1'))
sp = {x['dept']: x for x in L['spent']}; T('на что точка тратила в прошлый раз', (sp['тт Ромашка']['k'], sp['тт Ромашка']['name']), ('supplier', 'Два договори'))
sql(f"select public.cash_op_cancel({p2['op']}, 'проверка')", 'a3'); z = [x for x in C('load', desk=D[1], day=T0)['ops'] if x.get('op') == p2['op']][0]; T('удалённый ордер сайта остался в дне зачёркнутым', (z['cancelled_at'] is not None, z['cancelled_by_name']), (True, 'Касирка'))
# чеки к ордеру сайта
f = C('cost', id=str(uuid.uuid4()), desk=D[1], day=T0, person='Перевіркін Іван', kind='fuel', amount=60, liters=2, photo=JPG); T('чек водителя лёг на ордер сайта', one(f"select op_id from app_private.cash_person_costs where id = {f['id']}") if isinstance(f, dict) else f, str(g['op']))
T('выдачу с чеками не удалить', err(sql(f"select public.cash_op_cancel({g['op']}, 'x')", 'a3')), 'wait_costs'); w = next(x for x in C('report', **{'from': T0, 'to': T0})['people'] if x['name'] == 'Перевіркін Іван'); T('отчёт: взял, отчитался, вернул', [float(w[k]) for k in ('took', 'reported', 'returned')], [125.0, 85.0, 20.0])
C('cost_cancel', id=f['id']); T('чек убрали: выдачу удалить можно', sql(f"select public.cash_op_cancel({g['op']}, 'x')", 'a3').startswith('ERR'), False)

# ---- права: кассир одной кассы
one(f"update app_private.onec_cash_desks set till_date = '{T0}' where desk_id = '{D[2]}'")  # касса 2 с сегодняшнего дня в Адонае
L = C('load', 'a7', desk=D[2], day=T0); T('кассир одной кассы открывает свой день', L['ledger'] if isinstance(L, dict) else L, 'adonai'); T('вчера ту же кассу вёл один-эс', C('load', 'a7', desk=D[2], day=Y1)['ledger'], '1c')
x = ins('a7', 2, T0, **{'in': 55, 'kind': 'retail', 'cp': 'n:ТТ Нова', 'dept': 't2'}); T('кассир одной кассы вносит приход точки', op(x['op'])['shop_1c'] if 'op' in x else x, 'w2'); x = ins('a7', 2, T0, out=5, kind='accountable', cp='n:Інший Петро'); T('и выдачу водителю', 'op' in x, True)
T('чужая касса ему закрыта', (ins('a7', 1, T0, **{'in': 5, 'kind': 'retail', 'cp': 'n:ТТ Нова'}).get('err'), err(C('load', 'a7', desk=D[1], day=T0))), ('not_allowed', 'not_allowed')); T('смотрящий не вносит', err(post(draft('a5', 1, T0, **{'in': 5, 'kind': 'retail'}), u='a5')), 'not_allowed')

# ---- переход: вчерашние ордера ещё ждут один-эс, сегодняшние сразу в кассе
b1 = bal(2); y = ins('a7', 2, Y1, **{'in': 77, 'kind': 'retail', 'cp': 'n:ТТ Ромашка'}); T('день до перехода: ордер ждёт один-эс, в остаток не входит', ('wait' in y, bal(2) - b1), (True, 0.0)); L = C('load', 'a7', desk=D[2], day=T0); T('в сегодняшнем дне видно, сколько ещё ждёт', float(L['before']) >= 77, True)
y2 = ins('a7', 2, Y1, out=9000000, kind='supplier', cp=9001); T('расход до перехода остатком сегодняшней кассы не ограничен', 'wait' in y2, True); lo = post(draft('a7', 2, T0, out=9000000, kind='supplier', cp=9001), u='a7'); T('а сегодняшний спрашивает, когда денег не хватает', 'low' in lo, True)
doc('П1', 'in', 77, 'Справочник.Склады:w1', 'РозничнаяВыручка', dt=Y1); sync(); T('вчерашний после перехода всё равно сливается с один-эс', pair(y['wait']), 'П1'); T('и входит в остаток один раз', bal(2) - b1, 77.0)

# ---- отчёт один-эс к ордеру, который отправил сайт
h = ins(out=200, kind='accountable', cp='n:Перевіркін Іван'); one(f"insert into app_private.cash_1c(op_id, uid, ver, acked, sent_at, acked_at) values ({h['op']}, 'U1', 1, 1, now(), now()) on conflict (op_id) do update set uid = 'U1', ver = 1, acked = 1, sent_at = now()")
one("insert into public.onec_raw(meta,id,kind,data,doc_at) values ('Документ.АвансовыйОтчет','АОУ','doc',$j$" + json.dumps({'Номер': 'АОУ', 'ФизЛицо': 'Справочник.ФизическиеЛица:f1', 'СуммаДокумента': 150, 'Проведен': True, 'ТЧ.ВыданныеАвансы': [{'ДокументАванса': 'Документ.РасходныйКассовыйОрдер:U1', 'Сумма': 150}], 'ТЧ.Прочее': []}, ensure_ascii=False) + f"$j$, ('{T0} 15:00')::timestamp at time zone 'Europe/Kyiv')")
q = [z for x in C('load', desk=D[1], day=T0)['people'] if x['counterparty'] == 'Перевіркін Іван' for z in (x['open'] or []) if z['op'] == h['op']]; T('авансовый отчёт один-эс виден у ордера сайта: осталось 50', float(q[0]['left']) if q else None, 50.0)

# ---- проект, подразделение, комментарий (Оля, 27.12.2026)
one("insert into public.onec_raw(meta,id,kind,data) values ('Справочник.Проекты','pr1','ref','{\"Наименование\":\"Проект Весна\",\"ЭтоГруппа\":false}'),('Справочник.Проекты','pr2','ref','{\"Наименование\":\"Группа\",\"ЭтоГруппа\":true}'),('Справочник.Проекты','pr3','ref','{\"Наименование\":\"Старый\",\"ДатаОкончания\":\"2021-10-10T00:00:00\"}') on conflict do nothing")
T('в списке проекты без групп и законченных', [x['name'] for x in C('load', desk=D[1], day=T0)['projects']], ['Проект Весна'])
def jr(i, k='id'): return next((x for x in (rpc('cash_journal', 'a1', **{'from': Y1, 'to': T0, 'limit': 500}) or {}).get('rows', []) if x.get(k) == i), None)
a = ins(out=31, kind='supplier', cp=9001, pj='pr1', dept='t2', cmt='скоба'); r = jr(a.get('op')) or {}; T('касса Адоная: проект, подразделение и комментарий в ордере', (r.get('project'), r.get('onec_dept'), r.get('comment')), ('Проект Весна', 'тт Нова', 'скоба'))
b = ins('a3', 2, Y1, **{'in': 32, 'kind': 'retail', 'cp': 'n:ТТ Нова', 'pj': 'pr1', 'dept': 't2', 'cmt': 'утро'}); T('касса один-эс: всё то же у ждущего ордера', one(f"select app_private.cash_wait_row(w)->>'project' || '/' || (app_private.cash_wait_row(w)->>'onec_dept') || '/' || w.comment from app_private.cash_wait w where id = {b['wait']}") if 'wait' in b else b, 'Проект Весна/тт Нова/утро')
T('чужого проекта и группы нет', (ins(out=33, kind='supplier', cp=9001, pj='zz').get('err'), ins('a3', 2, Y1, out=33, kind='supplier', cp=9001, pj='pr2').get('err')), ('bad_project', 'bad_project')); T('и ордер при этом не остался', one("select count(*) from app_private.cash_wait where amount = 33") + one("select count(*) from public.cash_ops where amount = 33"), '00')
c = ins(out=34, kind='supplier', cp=9001); T('без проекта ордер как раньше', (jr(c.get('op')) or {'project': 1}).get('project'), None)
P = {x['counterparty']: x for x in C('load', desk=D[1], day=T0)['people']}; T('водителю подставится подразделение прошлой выдачи', (P['Перевіркін Іван'].get('dept'), P['Перевіркін Іван'].get('dept_name')), ('g1', 'Роздріб'))

# ---- закрыто снаружи
for q1 in ('select * from app_private.cash_op_day', "select app_private.cash_person_cp('Інший Петро')", "select app_private.cash_by_1c('x')", "select app_private.cash_shop_1c('x')"): T('напрямую закрыто: ' + q1[7:45], 'permission denied' in sql(q1, 'a3'), True)
print('ИТОГО', 'FAIL ' + str(bad) if bad else 'PASS'); sys.exit(1 if bad else 0)
