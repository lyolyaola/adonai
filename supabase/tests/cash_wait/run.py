#!/usr/bin/env python3
"""Касса: ордера сайта ждут один-эс и сливаются с двойниками. python3 run.py <база>. Данные выдуманные, обмен настоящий (onec_cash_sync). FAIL -> код 1."""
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
def doc(id, kind='out', amt=100, who='Справочник.Контрагенты:p1', vo='ОплатаПоставщику', kassa='k2', dt=None, removed=False):
    """документ один-эс приходит (или исправляется) в загрузке"""
    m = 'Документ.ПриходныйКассовыйОрдер' if kind == 'in' else 'Документ.РасходныйКассовыйОрдер'
    d = {'Касса': f'Справочник.Кассы:{kassa}', 'СуммаДокумента': amt, 'Номер': id, 'ВидОперации': 'x:' + vo, 'Контрагент': who, 'Организация': ''}
    one(f"insert into public.onec_raw(meta,id,kind,data,doc_at,removed,at) values ('{m}','{id}','doc',$j${json.dumps(d, ensure_ascii=False)}$j$, ('{dt or Y1} 13:00')::timestamp at time zone 'Europe/Kyiv', {removed}, clock_timestamp()) on conflict (meta,id) do update set data=excluded.data, doc_at=excluded.doc_at, removed=excluded.removed, at=clock_timestamp()")
sync = lambda: json.loads(one('select app_private.onec_cash_sync()'))
pair = lambda w: one(f"select q.onec_no from app_private.cash_wait z join public.cash_ops q on q.id = z.op_id where z.id = {w}")
opid = lambda no: int(one(f"select id from public.cash_ops where onec_no = '{no}'"))
row = lambda w, u='a3', **p: next((x for x in W('list', u, **p)['rows'] if x['wait'] == w), None)
money = lambda: one(f"select jsonb_build_array((select app_private.cash_balance(id) from public.cash_desks where id='{D[2]}'), (select count(*) from public.cash_ops), (select md5(string_agg(q::text, '' order by id)) from public.cash_ops q))")
rep = lambda: (lambda j, b: json.dumps([j.get('closing'), j.get('totals'), b if isinstance(b, str) else b.get('closing')], sort_keys=True))(rpc('cash_journal', 'a1', desk=D[2]), rpc('cash_book', 'a1', desk=D[2], **{'from': Y5, 'to': T0}))

one(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}','data.free_text',true,false) on conflict do nothing")
# ---- внесённое на сайте ждёт и нигде не считается
m0, r0 = money(), rep()
a = site(out=100, cp=9001, kind='supplier', purp='За молоко', cmt='чек у меня')
T('касса в один-эс: строка с сайта принята и ждёт', isinstance(a, int), True)
T('ждущий ордер: в кассе, остатке, книге и журнале ничего не изменилось', (money() == m0, rep() == r0), (True, True))
x = row(a); T('ждущий ордер виден отдельно со всеми показателями', (x['amount'], x['counterparty'], x['desk_name'], x['purpose'], x['comment'], x['kind'], x['direction'], x['entered_by_name'], x['op'], x['ask'], x['near']), (100, 'Постачальник Синій', 'Каса Північ', 'За молоко', 'чек у меня', 'supplier', 'out', 'Касирка', None, False, 0))
T('в один-эс ничего не уходит', one("select count(*) from app_private.cash_1c"), '0')
d1 = draft(out=11, cp=9001, kind='supplier'); r1, r2 = post(d1), post(d1)
T('повтор той же строки второго ордера не создаёт', (r1['rows'][0]['wait'] == r2['rows'][0]['wait'], r2['rows'][0].get('again'), one("select count(*) from app_private.cash_wait where amount = 11")), (True, True, '1'))
T('вторая вкладка узнаёт, что строка уже записана', rpc('cash_fast', 'a3', action='save', rows=[d1])['posted'], [d1['id']])
T('черновик после записи не возвращается', [r for r in rpc('cash_fast', 'a3', action='refs')['rows']], [])

# ---- пара находится сама
doc('А1', amt=100); sync()
T('из один-эс пришёл такой же: слились в одну строку', (pair(a), row(a)), ('А1', None))
T('деньги один раз: в кассе только ордер один-эс', one("select count(*) || ':' || sum(amount) from public.cash_ops where onec_no = 'А1' or (onec_id is null and amount = 100)"), '1:100.00')
p = [z for z in W('list')['pairs'] if z['wait'] == a][0]; T('у строки видно, кто внёс на сайте', (p['op'], p['by'], p['comment'], p['matched_by']), (opid('А1'), 'Касирка', 'чек у меня', None))
s1 = one("select md5(string_agg(z::text, '' order by id)) from app_private.cash_wait z"); sync(); sync(); T('повтор обмена ничего не меняет', one("select md5(string_agg(z::text, '' order by id)) from app_private.cash_wait z"), s1)
b = site(out=100, cp=9001, kind='supplier'); T('второй такой же ордер к занятой паре не цепляется', (pair(b), row(b)['ask']), ('', False))
doc('А2', amt=100); sync(); T('пришёл второй из один-эс: своя пара', pair(b), 'А2')

# ---- обратный порядок, день, сторона, касса, сумма
doc('Б1', amt=210); sync(); c = site(out=210, cp=9001, kind='supplier'); T('ордер один-эс пришёл раньше: сливается сразу при вводе', pair(c), 'Б1')
r = post(draft(out=210.5, cp=9001, kind='supplier'), draft(out=12, cp=9002, kind='buyer_refund')); T('ответ на ввод: сколько ждёт и сколько слилось', (r['wait'], r['paired']), (2, 0))
for n, k, dd in (('другая сумма', {'amt': 331}, {}), ('другой день', {'dt': Y2, 'amt': 330}, {}), ('другая касса', {'kassa': 'k5', 'amt': 330}, {}), ('приход вместо расхода', {'kind': 'in', 'vo': 'ВозвратДенежныхСредствПоставщиком', 'amt': 330}, {}), ('другой контрагент', {'who': 'Справочник.Контрагенты:p2', 'amt': 330}, {})):
    no = f'В{next(seq)}'; w = site(out=330, cp=9001, kind='supplier'); doc(no, **k); sync(); T(f'не сливается: {n}', pair(w), ''); W('cancel', id=w); one(f"update public.onec_raw set removed = true, at = clock_timestamp() where id = '{no}'"); sync()
one(f"insert into public.onec_raw(meta,id,kind,data,doc_at) values ('Документ.ПриходныйКассовыйОрдер','К1','doc',$j${json.dumps({'Касса': 'Справочник.Кассы:k2', 'СуммаДокумента': 77, 'Номер': 'К1', 'ВидОперации': 'x:ОплатаПокупателя', 'Контрагент': 'Справочник.Контрагенты:p2'}, ensure_ascii=False)}$j$, ('{Y1} 00:10')::timestamp at time zone 'Europe/Kyiv')"); sync()
w = site(**{'in': 77}, cp=9002, kind='buyer', dt=Y1); T('день считается по Киеву: 00:10 — тот же день', pair(w), 'К1')

# ---- контрагент без карточки: магазины и люди из один-эс
doc('М0', 'in', 5, 'Справочник.Склады:w1', 'РозничнаяВыручка', dt=Y5); doc('М9', 'out', 5, 'Справочник.ФизическиеЛица:f1', 'ВыдачаПодотчетнику', dt=Y5); sync()
T('магазины один-эс находятся по буквам', W('who', q='ромаш'), [{'name': 'ТТ Ромашка', 'kind': 'retail'}])
h = rpc('cash_fast', 'a3', action='hint', cp='n:ТТ Ромашка'); T('подсказка вида операции по магазину', h['in'].get('kind'), 'retail')
w = site(**{'in': 640}, cp='n:ТТ Ромашка', kind='retail'); doc('М1', 'in', 640, 'Справочник.Склады:w1', 'РозничнаяВыручка'); sync(); T('выручка магазина сливается по названию', pair(w), 'М1')
w = site(**{'in': 641}, cp='n:ТТ Ромашка', kind='retail'); doc('М2', 'in', 641, 'Справочник.Склады:w2', 'РозничнаяВыручка'); sync(); T('другой магазин не сливается', pair(w), '')
w = site(out=50, cp=9004, kind='accountable'); doc('М3', 'out', 50, 'Справочник.ФизическиеЛица:f1', 'ВыдачаПодотчетнику'); sync(); T('человек: на сайте карточка, в один-эс физлицо с тем же именем', pair(w), 'М3')
T('в кассе Адоная такого контрагента выбрать нельзя', post(draft(desk=4, **{'in': 5}, cp='n:ТТ Ромашка', kind='retail'))['rows'][0]['err'], 'need_cp')

# ---- похожих несколько: сайт сам не выбирает
doc('П1', amt=400); doc('П2', amt=400); sync(); w = site(out=400, cp=9001, kind='supplier'); x = row(w)
T('два одинаковых в один-эс: не слито, сайт спрашивает', (pair(w), x['ask']), ('', True))
o = W('open', id=w); T('показаны оба', sorted((k['no'], k['exact']) for k in o['cands']), [('П1', True), ('П2', True)])
T('выбор человека: пара с тем, кого показали', (W('pick', id=w, op=opid('П2')), pair(w), one(f"select matched_by_name from app_private.cash_wait where id={w}")), ({'ok': True}, 'П2', 'Касирка'))
sync(); T('обмен выбор человека не меняет', pair(w), 'П2')
T('сами ордера один-эс между собой не слились', one("select count(*) from public.cash_ops where onec_no in ('П1','П2') and cancelled_at is null"), '2')
w1, w2 = (z['wait'] for z in post(draft(out=410, cp=9001, kind='supplier'), draft(out=410, cp=9001, kind='supplier'))['rows']); doc('П3', amt=410); sync()
T('на сайте два, в один-эс один: спрашивает у обоих', (pair(w1), pair(w2), row(w1)['ask'], row(w2)['ask']), ('', '', True, True))
W('pick', id=w1, op=opid('П3')); T('выбрали одному: второй ждёт дальше без вопроса', (pair(w1), pair(w2), row(w2)['ask']), ('П3', '', False))
T('занятый ордер второй раз не выбрать', err(W('pick', id=w2, op=opid('П3'))), 'wait_not_same')
T('чужой ордер выбрать нельзя', err(W('pick', id=w2, op=opid('А1'))), 'wait_not_same')
doc('П4', amt=420); doc('П5', amt=420); sync(); w = site(out=420, cp=9001, kind='supplier'); W('none', id=w); T('«ни один из них»: ждёт дальше и больше не спрашивает', (pair(w), row(w)['ask'], W('open', id=w)['cands']), ('', False, []))
doc('П6', amt=420); sync(); T('пришёл новый: пара с новым', pair(w), 'П6')
w = site(out=430, cp=9001, kind='supplier'); doc('П7', amt=430, who='Справочник.Контрагенты:p2'); doc('П8', amt=430, dt=Y2); sync()
T('похожие с другим контрагентом или днём показаны, но не слиты', (pair(w), row(w)['ask'], row(w)['near'], sorted((k['no'], k['exact']) for k in W('open', id=w)['cands'])), ('', False, 2, [('П7', False), ('П8', False)]))
W('pick', id=w, op=opid('П8')); sync(); T('человек может показать на соседний день: пара держится', pair(w), 'П8')

# ---- разъединить
w = site(out=500, cp=9001, kind='supplier'); doc('Р1', amt=500); sync(); m1 = one("select amount || ':' || (cancelled_at is null) from public.cash_ops where onec_no='Р1'")
W('split', id=w); sync(); T('разъединили: снова ждёт, сам не склеивается', (pair(w), row(w)['ask'], W('open', id=w)['cands']), ('', False, []))
T('ордер один-эс при этом не тронут', one("select amount || ':' || (cancelled_at is null) from public.cash_ops where onec_no='Р1'"), m1)
doc('Р2', amt=500); sync(); T('после разъединения новый похожий только по слову человека', (pair(w), row(w)['ask']), ('', True))

doc('С1', amt=520); sync(); w = site(out=520, cp=9001, kind='supplier', src=opid('С1')); T('копия ордера один-эс со своим образцом не сливается', (pair(w), row(w)['ask']), ('', False)); doc('С2', amt=520); sync(); T('а со своим новым сливается', pair(w), 'С2')

# ---- документ в один-эс исправили или удалили
w = site(out=600, cp=9001, kind='supplier'); doc('И1', amt=600); sync(); T('пара есть', pair(w), 'И1')
doc('И1', amt=660); sync(); x = row(w); T('в один-эс исправили сумму: пара снята, видно с кем была', (pair(w), x['lost']['no'], x['lost']['why'], [k['no'] for k in W('open', id=w)['cands']]), ('', 'И1', 'changed', ['И1']))
T('с другой суммой слить нельзя', err(W('pick', id=w, op=opid('И1'))), 'wait_not_same')
doc('И1', amt=600); sync(); T('исправили обратно: пара снова есть', pair(w), 'И1')
doc('И1', amt=600, removed=True); sync(); T('в один-эс удалили: снова ждёт', (pair(w), row(w)['lost']['why']), ('', 'gone'))
doc('И1', amt=600); sync(); T('вернули в один-эс: пара снова есть', pair(w), 'И1')
rpc('cash_cell', 'a1', action='set', id=opid('И1'), field='who', value='9008', was='9001'); sync(); T('на сайте поменяли контрагента поверх один-эс: пара держится', pair(w), 'И1')

# ---- удалить строку: остаётся зачёркнутой
w = site(out=700, cp=9001, kind='supplier'); W('cancel', id=w); x = row(w); T('удалённая строка видна с именем и временем', (x['cancelled_by_name'], x['cancelled_at'] is not None, x['ask']), ('Касирка', True, False))
doc('У1', amt=700); sync(); T('удалённая не сливается', pair(w), ''); T('слитую удалить нельзя', err(W('cancel', id=a)), 'wait_paired')
T('совсем стереть нельзя', err(one(f"delete from app_private.cash_wait where id={w}")), 'no_delete')

# ---- перемещения, банк, проверки
E = lambda n, want, **d: T(n, post(draft(**d))['rows'][0].get('err'), want)
E('перемещение строкой не вносится', 'use_form', out=5, kind='to_desk', cp=9001); E('без контрагента', 'need_cp', out=5, kind='supplier'); E('вид не той стороны', 'bad_kind', out=5, kind='buyer', cp=9001)
E('завтрашней датой нельзя', 'bad_time', out=5, kind='supplier', cp=9001, dt=day(-1)); E('нет такого контрагента', 'bad_counterparty', out=5, kind='supplier', cp=77777)
T('перемещение формой', err(W('add', desk_id=D[2], direction='out', kind='to_desk', amount=5, counterparty_id=9001)), 'wait_move')
k = str(uuid.uuid4()); f = dict(key=k, desk_id=D[2], direction='out', kind='other_out', amount=808, counterparty_name='Дворник', purpose='Уборка', op_at=Y1 + 'T10:00:00Z')
q1, q2 = W('add', **f), W('add', **f); T('форма ордера: ждёт, повтор второго не создаёт', (q1 == q2, q1['op']), (True, None))
T('касса Адоная: через ожидание не вносится', err(W('add', **{**f, 'key': None, 'desk_id': D[4]})), 'desk_adonai')
r = post(draft(desk=4, out=5, cp=9001, kind='supplier'), u='a1'); T('касса Адоная: обычный ордер, как раньше', ('op' in r['rows'][0] or 'low' in r, 'wait' in r), (True, False))
one("insert into public.onec_raw(meta,id,kind,data,doc_at) values ('Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств','Т1','doc','{\"Касса\":\"Справочник.Кассы:k2\",\"КассаПолучатель\":\"Справочник.Кассы:k5\",\"СуммаДокумента\":90,\"Номер\":\"Т1\"}', now() - interval '1 day')")
w = site(out=90, cp=9001, kind='supplier'); sync(); T('перемещение один-эс с ордером сайта не сливается', (pair(w), row(w)['near']), ('', 0))

# ---- ордер один-эс с сайта не удаляется, ордер сайта удаляется и остаётся в базе
h = opid('А2'); T('ордер из один-эс удалить с сайта нельзя', (err(sql(f"select public.cash_op_cancel({h}, '')", 'a1')), one(f"select cancelled_at is null from public.cash_ops where id={h}")), ('del_1c', 't'))
one(f"insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, purpose) overriding system value values (99001,'{D[4]}', now(), 'in', 'other_in', 15, 'x')"); q0 = float(one(f"select app_private.cash_balance('{D[4]}')")); sql("select public.cash_op_cancel(99001, '')", 'a3')
T('ордер сайта: удалён, строка в базе с именем, в остатке его нет', (one("select cancelled_by_name from public.cash_ops where id=99001"), q0 - float(one(f"select app_private.cash_balance('{D[4]}')"))), ('Касирка', 15.0))
# ---- права
w = site(out=900, cp=9001, kind='supplier', purp='секрет')
T('смотрит: видит, менять не может', (row(w, 'a5') is not None, err(W('cancel', 'a5', id=w)), err(W('split', 'a5', id=a)), err(W('pick', 'a5', id=w, op=1))), (True, 'not_allowed', 'not_allowed', 'not_allowed'))
T('директор только смотрит', err(W('cancel', 'a4', id=w)), 'not_allowed' if err(W('cancel', 'a4', id=w)) == 'not_allowed' else 'read_only')
T('назначение без права на текст закрыто', row(w, 'a5')['purpose'] != 'секрет', True)
one(f"delete from public.user_scope where user_id='{U('a7')}' and kind='desk'; insert into public.user_scope(user_id,kind,ref) values ('{U('a7')}','desk','{D[4]}')")
T('чужая касса не видна и не открывается', (W('list', 'a7')['rows'], err(W('open', 'a7', id=w)), site('a7', out=5, cp=9001, kind='supplier')['err']), ([], 'not_allowed', 'not_allowed'))
T('без входа закрыто', 'ERR' in str(sql("select public.cash_wait('{\"action\":\"list\"}')", None, 'anon')), True)
T('прямо в таблицу не попасть', 'permission denied' in sql('select * from app_private.cash_wait', 'a1'), True)
T('журнал регистрации знает, кто внёс и удалил', one(f"select string_agg(distinct action || ':' || user_name, ',' order by action || ':' || user_name) from public.audit_log where tbl='cash_wait' and row_id='{w}'"), 'insert:Касирка')
T('чужой период: ждущие прошлых дней не теряются', row(w, **{'from': T0, 'to': T0}) is not None, True)
# ---- ошибка в подборе пар обмену не мешает
one("create or replace function app_private.cash_wait_cands(w app_private.cash_wait) returns table (op bigint, exact boolean) language plpgsql stable as $$ begin raise exception 'boom'; end $$"); doc('Я1', amt=1); T('сбой подбора пар не останавливает обмен', sync()['new'], 1)
print('ИТОГО', 'FAIL' if bad else 'PASS', bad); sys.exit(1 if bad else 0)
