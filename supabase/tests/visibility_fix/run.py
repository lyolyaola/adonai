#!/usr/bin/env python3
"""Лишняя видимость (три замечания Дота 24.12.2026): копия устройства рабочей базы, данные выдуманные. python3 run.py <база>. FAIL -> код 1."""
import json, re, subprocess, sys
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x.translate(str.maketrans('wfd', 'bce')); bad = n = 0
def rpc(u, fn, **p):
    q = f"set role authenticated; select set_config('request.jwt.claims','{json.dumps({'sub': U(u), 'role': 'authenticated'})}',false), set_config('request.jwt.claim.sub','{U(u)}',false); select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$::jsonb);"
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=q, text=True, capture_output=True)
    return {'err': r.stderr.strip().split('\n')[0]} if r.returncode else json.loads(r.stdout.strip().split('\n')[-1])
def T(name, got, want=True):
    global bad, n
    ok = got == want; bad += not ok; n += 1; print(('PASS' if ok else 'FAIL') + ' | ' + name + ('' if ok else f': «{str(got)[:300]}», ждали «{want}»'))
has = lambda o, s: s in json.dumps(o, ensure_ascii=False)
G = lambda f: (lambda: f())  # чтобы ошибка одной проверки не остановила остальные
def sql(q):
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=q, text=True, capture_output=True); return r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip()
def safe(f):
    try: return f()
    except Exception as e: return 'ошибка: ' + repr(e)
# ---- молоко
for u, see, who in (('a1', 1, 'владелец'), ('w1', 1, 'с правом'), ('w3', 1, 'с правом, без полных номеров'), ('w2', 0, 'без права')):
    L = rpc(u, 'milk_doc', action='list'); g = rpc(u, 'milk_doc', action='get', id=2); pg = rpc(u, 'milk_register', action='page', tab=0)
    for nm, o in (('список накладных', L), ('карточка накладной', g), ('строки приёмки', pg)): T(f'молоко, {who}, {nm}: причина {"видна" if see else "не видна"}', has(o, 'причина секрет'), bool(see))
    if u in ('w2', 'w3'): T(f'молоко, {who}: номер счёта из причины не виден', any(has(o, 'UA213223130000026007233566001') for o in (L, g, pg)), False)
    T(f'молоко, {who}: признак «аннулирована» есть у нужной накладной и только у неё', safe(lambda: {x['no']: x['void'] for x in L}), {'ПМ-000001': False, 'ПМ-000002': True})
    T(f'молоко, {who}: признак в строках приёмки', safe(lambda: {x['doc']: x['void'] for x in pg['rows']}), {'ПМ-000001': False, 'ПМ-000002': True})
    T(f'молоко, {who}: итог без аннулированной', safe(lambda: sum(x['total'] for x in L if not x['void'])), 1000)
    T(f'молоко, {who}: в карточке видно, что аннулирована', bool(g.get('void_at')))
    T(f'молоко, {who}: сводка дня без аннулированной', safe(lambda: [x['cells'][5] for x in rpc(u, 'milk_register', action='day', day=L[0]['at'][:10])]), [100])
T('молоко, без права: комментарий накладной и примечание строки тоже закрыты', has([rpc('w2', 'milk_doc', action='get', id=1), rpc('w2', 'milk_register', action='page', tab=0)], 'коментар секрет') or has(rpc('w2', 'milk_register', action='page', tab=0), 'нотатка секрет'), False)
T('молоко: аннулирование по-прежнему работает', isinstance(rpc('w1', 'milk_doc', action='void', id=1, reason='перевірка'), int)); T('молоко: после аннулирования признак встал', safe(lambda: [x['void'] for x in rpc('w2', 'milk_doc', action='list')]), [True, True])
# ---- погрузка
S = lambda u, r=1: rpc(u, 'fleet_load_sheet', route_id=r, day='2026-12-23'); nos = lambda s: safe(lambda: sorted(x['no'] for x in s['docs'])); SEC = ('Секрет', 'Секретна')
a = S('a1'); T('погрузка, владелец: все пять документов', (nos(a), a.get('hidden_docs')), (['В-1', 'П-1', 'П-2', 'Р-1', 'Р-2'], 0))
f = S('f1'); T('погрузка, диспетчер со всеми правами: то же, перемещения на месте', (nos(f), f.get('hidden_docs')), (['В-1', 'П-1', 'П-2', 'Р-1', 'Р-2'], 0))
T('погрузка, диспетчер: сумма, клиент, адрес видны', safe(lambda: [(x['sum_doc'], x['cp'], x['addr'], x['rows'][0]['sum']) for x in f['docs'] if x['no'] == 'Р-1']), [(600, 'Магазин Секрет', 'вул. Секретна 1', 600)])
T('погрузка: цены перемещения не отдаются никому', any(has(x.get('docs', x), '777') or has(x.get('docs', x), '888') for x in (a, f, S('d1'))), False)
g = S('f2'); T('погрузка, реализации закрыты, склад один: только возврат и перемещение своего склада', nos(g), ['В-1', 'П-1'])
T('погрузка, узкие права: закрытых документов три, сказано числом', g.get('hidden_docs'), 3)
T('погрузка, узкие права: закрытой реализации нет ни номера, ни товаров, ни суммы', any(has(g, s) for s in ('Р-1', 'Р-2', '"sum": 600', 'П-2')), False)
o = S('f3'); T('погрузка, одна организация: чужая накладная не видна, посчитана', (nos(o), o.get('hidden_docs')), (['В-1', 'П-1', 'П-2', 'Р-1'], 1))
d = S('d1'); T('погрузка, водитель своей смены: клиент, адрес и товары есть, сумм нет', safe(lambda: (d['driver_view'], len(d['docs']), {x['sum_mode'] for x in d['docs'] if x['kind'] != 'move'}, {x['sum_doc'] for x in d['docs']}, any('sum' in r for x in d['docs'] for r in x['rows']), all(x['rows'] for x in d['docs']), d['hidden_docs'])), (True, 5, {'hidden'}, {None}, False, True, 0))
T('погрузка, водитель: чужой маршрут закрыт', 'not_allowed' in S('d1', 2).get('err', '')); T('погрузка, молоко без автопарка: закрыто', 'not_allowed' in S('w1').get('err', ''))
e = S('a1', 2); E = safe(lambda: {x['no']: x for x in e['docs']}); T('пустые поля один-эс: лист открывается, накладные на месте', nos(e), ['Е-1', 'Е-2', 'Е-3'])
T('пустая сумма документа: «неизвестно», а не ноль', safe(lambda: (E['Е-1']['sum_doc'], E['Е-1']['rows'][0]['places'], E['Е-1']['rows'][0]['weight'])), (None, 2, 10))
T('пустое количество: «неизвестно», а не ноль', safe(lambda: (E['Е-2']['rows'][0]['qty'], E['Е-2']['rows'][0]['weight'], E['Е-2']['rows'][0]['sum'], E['Е-2']['sum_doc'])), (None, None, None, 300))
T('пробел в числе мест: места по упаковке', safe(lambda: E['Е-3']['rows'][0]['places']), 1)
# ---- касса: подсказка отбора «Контрагент» не шире того, что человек видит в журнале
W = lambda u, **p: safe(lambda: sorted(x['name'] for x in rpc(u, 'cash_who', **p))); ALIEN = ('Чужий постачальник', 'Чужа організація своя каса', 'Отримувач чужий', 'Точка чужа', 'Головний чужий', '44444444')
CP_ALL = bool(sql("select to_regprocedure('app_private.cash_pur_hidden(bigint,text)')"))  # касса одной версией: справочник контрагентов общий (Оля, 24.12.2026), остальное закрыто
if CP_ALL: ALIEN = ('Отримувач чужий', 'Точка чужа')
w = rpc('a2', 'cash_who', q=''); T('касса, кассир: чужих названий и кодов в подсказке нет', [x for x in ALIEN if has(w, x)], [])
if CP_ALL:
    T('касса, кассир: контрагенты видны все, как в форме ордера', [x for x in ('Свій постачальник', 'Чужий постачальник') if has(w, x)], ['Свій постачальник', 'Чужий постачальник'])
    T('касса, кассир: чужие получатели, точки и люди не находятся', [x for x in ALIEN if has(rpc('a2', 'cash_who', q=x[:6]), x)], []); T('касса, кассир: головной контрагент — любой из справочника', has(rpc('a2', 'cash_who', q='', only='head'), 'Головний чужий'))
else:
  T('касса, кассир: свои контрагент, получатель и точка есть', W('a2', q=''), ['Отримувач свій', 'Свій постачальник', 'Точка своя'])
  T('касса, кассир: чужого не найти ни по названию, ни по коду', (W('a2', q='Чуж'), W('a2', q='44444444'), W('a2', q='Чуж', only='head')), ([], [], []))
  T('касса, кассир: головной контрагент — только у своих', W('a2', q='', only='head'), ['Головний свій'])
T('касса, кассир: всё, что в подсказке, есть и в журнале', safe(lambda: {x['counterparty'] for x in rpc('a2', 'cash_journal', **{'from': '2026-12-01', 'to': '2026-12-31'})['rows']}), {'Свій постачальник', 'Отримувач свій'})
T('касса, открыт справочник: контрагенты как раньше, чужих получателей из ордеров нет', (has(rpc('a3', 'cash_who', q=''), 'Чужий постачальник'), W('a3', q='Отримувач')), (True, ['Отримувач свій']))
T('касса, владелец: видит всех', (W('a1', q='Чуж'), W('a1', q='Отримувач')), (['Головний чужий', 'Отримувач чужий', 'Точка чужа', 'Чужа організація своя каса', 'Чужий постачальник'], ['Отримувач свій', 'Отримувач чужий']))
T('касса, без кассы: закрыто', 'not_allowed' in rpc('w1', 'cash_who', q='').get('err', ''))
# ---- рейсы: пустая сумма накладной не роняет открытие смены и путевой лист
st = rpc('d1', 'fleet_shift_start', route_id=3); T('рейсы: смена открывается, хотя у накладной пустая сумма', st.get('err'), None)
SH = 'select max(id) from public.fleet_shifts where route_id = 3'; DOCS = f"select string_agg(no || '=' || coalesce(sum_doc::text, '?'), ' ' order by no) from public.fleet_shift_docs where shift_id = ({SH})"
T('рейсы: все накладные в путевом листе, пустая сумма «неизвестна»', sql(DOCS), 'Т-1=? Т-2=100 Т-3=250')
T('рейсы: сумма точки не занижена: неизвестна, где есть пустая накладная', sql(f"select string_agg(counterparty_id || '=' || coalesce(planned::text, '?'), ' ' order by counterparty_id) from public.fleet_shift_stops where shift_id = ({SH})"), '8001=? 8002=250.00')
sql("update public.onec_raw set data = data || '{\"СуммаДокумента\":\"\"}' where id = 'T3'"); T('рейсы: сумма стёрлась в один-эс — лист сверяется дальше', sql(f"select app_private.fleet_shift_docs_sync(({SH}))"), '')
T('рейсы: прежняя сумма сохранена, новая «неизвестна», отмечено изменение', sql(f"select sum_doc || '|' || coalesce(sum_now::text, '?') || '|' || (changed_at is not null) from public.fleet_shift_docs where no = 'Т-3' and shift_id = ({SH})"), '250|?|true')
sql("update public.onec_raw set data = data || '{\"СуммаДокумента\":\"70\"}' where id = 'T1'"); sql(f"select app_private.fleet_shift_docs_sync(({SH}))"); T('рейсы: сумму внесли позже — она видна', sql(f"select coalesce(sum_doc::text, '?') || '|' || sum_now from public.fleet_shift_docs where no = 'Т-1' and shift_id = ({SH})"), '?|70')
print(f'ИТОГ: ' + (f'FAIL {bad} из {n}' if bad else f'все {n} проверок прошли')); sys.exit(bad > 0)
