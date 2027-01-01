#!/usr/bin/env python3
"""«Универсальный расход»: одна выдача — один ордер в один-эс. python3 run.py <база>. Данные выдуманные. FAIL -> код 1.
Один-эс здесь выдуманный: читаем обе очереди (кассы и документа) и считаем ордера. Это НЕ проверка самой один-эс."""
import json, os, random, subprocess, sys, uuid
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D = {n: f'00000000-0000-0000-0000-00000000d00{n}' for n in range(1, 6)}; bad = 0
def sql(q, u=None, role='authenticated', pre=''):
    if role: pre += f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);"
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.strip() if not role else r.stdout.strip().split('\n')[-1]
def rpc(fn, u, **p):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$)", u, pre="load 'safeupdate';"); return o if o.startswith('ERR') else json.loads(o or 'null')
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
one = lambda q: sql(q, None, None); js = lambda q: json.loads(one(q) or 'null')
T0 = one('select app_private.kyiv_day(now())::text')
rko = lambda d, a, r='', k='other_out', **x: {'desk_id': D[d], 'amount': a, 'receiver': r, 'op_kind': k, **x}
sup = lambda n, a, c='', ref='', **x: {'supplier': n, 'contract': c, 'doc_ref': ref, 'amount': a, **x}
per = lambda n, a, dept='', **x: {'person_name': n, 'amount': a, 'dept': dept, **x}
cost = lambda a, **x: {'item': 'Ремонт', 'amount': a, **x}
S, Y, N2 = 'Постачальник Синій', 'Постачальник Жовтий', 'Два договори'
def doc(r=(), s=(), p=(), c=(), g=(), a=(), st='posted', u='a1', key='new', **k):
    b = {'doc_day': T0, 'status': st, 'comment': 'проверка', 'rko_lines': list(r), 'supplier_lines': list(s), 'person_lines': list(p), 'cost_lines': list(c), 'goods_lines': list(g), 'asset_lines': list(a), **k}
    if key and not k.get('id'): b['key'] = str(uuid.uuid4()) if key == 'new' else key
    return rpc('expense_doc_save', u, **b)
no = lambda d: d['doc_no'] if isinstance(d, dict) else 'НЕТ'
ops = lambda d: js(f"select coalesce(jsonb_agg(jsonb_build_array(right(desk_id::text, 1), amount, kind, counterparty_name, contract_1c) order by id), '[]') from public.cash_ops where purpose like '{no(d)} %' and cancelled_at is null")
waits = lambda d: js(f"select coalesce(jsonb_agg(jsonb_build_array(right(desk_id::text, 1), amount, kind, counterparty_name, contract_1c) order by id), '[]') from app_private.cash_wait where purpose like '{no(d)} %' and cancelled_at is null")
def out(d):   # что уйдёт из очереди документа
    if not isinstance(d, dict): return d
    q = one("select public.exchange_expdoc_queue('КОПИЯ', 50)"); it = [x for x in json.loads(q)['items'] if x['doc_no'] == d['doc_no'] and not x['del']]
    one("update app_private.expdoc_1c_outbox set sent_at = null, status = 'ready' where status = 'sent'"); return [p['meta'].split('.')[1] for x in it for p in x['packet']]
def cash_out(d):   # что уйдёт из очереди кассы: (вид ордера, сумма) по ордерам документа
    if not isinstance(d, dict): return d
    ids = js(f"select coalesce(jsonb_agg(z.uid), '[]') from app_private.cash_1c z join public.cash_ops o on o.id = z.op_id where o.purpose like '{no(d)} %' and o.cancelled_at is null")
    r, cur = [], None
    for l in one("select public.exchange_cash_queue('КОПИЯ', 50)").split('\n'):
        k, _, v = l.partition('=')
        if k == 'doc': cur = {'uid': v}
        elif k == 'end': r += [(cur['vid'], float(cur['sum']))] if cur['uid'] in ids and cur.get('del') != '1' else []
        elif cur is not None: cur[k] = v
    one("update app_private.cash_1c set sent_at = null where acked_ver is distinct from ver"); return sorted(r)
RKO = lambda d: sum('Ордер' in m for m in out(d)) + len(cash_out(d)) if isinstance(d, dict) else d
one("update app_private.cash_1c_cfg set send = true, base = 'КОПИЯ'"); one("update app_private.expdoc_1c_cfg set send = true, base = 'КОПИЯ'")
cnt = lambda: one("select (select count(*) from public.expense_docs) || ':' || (select count(*) from public.cash_ops) || ':' || (select count(*) from app_private.cash_wait) || ':' || (select count(*) from app_private.expdoc_1c_outbox)")
def refused(n, w, f): c = cnt(); r = f(); T(n, (r if isinstance(r, str) and w in r else r if isinstance(r, str) else 'проведён', cnt() == c), ('ERR ' + w, True))

# ---- одна выдача, один ордер
d = doc([rko(1, 100)], [sup(S, 100, 'Договір 1', 'Н-1')])
T('поставщик 100: в кассе один ордер с получателем и договором', ops(d), [['1', 100, 'supplier', S, 'c1']]); T('в один-эс уйдёт один ордер на 100, а не два', (RKO(d), cash_out(d)), (1, [('ОплатаПоставщику', 100.0)]))
T('пакета у документа нет: ставить нечего', (out(d), d['doc']['onec_1c']['outbox_status'] if isinstance(d, dict) else 0, one(f"select count(*) from app_private.expdoc_1c_outbox where doc_id = {d['id']}")), ([], 'none', '0'))
T('в назначении видно накладную', one(f"select (purpose like '%Н-1%')::text from public.cash_ops where purpose like '{no(d)} %'"), 'true')
d = doc([rko(1, 70)], p=[per('Перевіркін Іван', 70, 'Роздріб')]); T('человек 70: один ордер, вид и подразделение как у «Экипажей»', (ops(d), one(f"select dept_1c from public.cash_ops where purpose like '{no(d)} %'"), sum('Ордер' in m for m in out(d))), ([['1', 70, 'salary', 'Перевіркін Іван', None]], 'g1', 0))
d = doc([rko(1, 160)], [sup(S, 100, 'Д1')], [per('Перевіркін Іван', 40, 'Роздріб')], [cost(20)], default_dept='Роздріб')
T('поставщик, человек и затраты: три ордера на ту же сумму 160', ops(d), [['1', 100, 'supplier', S, 'c1'], ['1', 40, 'salary', 'Перевіркін Іван', None], ['1', 20, 'other_out', 'Роздріб', None]])
T('в пакете только поступление услуг', out(d), ['ПоступлениеТоваровУслуг'])
d = doc([rko(1, 90)], [sup(S, 50, 'Договір 1', 'Н-1'), sup(S.lower(), 40, 'договір 1', 'Н-2')]); T('две накладные одного поставщика: один ордер', (ops(d), RKO(d)), ([['1', 90, 'supplier', S, 'c1']], 1))
d = doc([rko(1, 90)], [sup(S, 50, 'Договір 1'), sup(S, 40, 'Договір 1б')]); T('два договора одного поставщика: два ордера', ops(d), [['1', 50, 'supplier', S, 'c1'], ['1', 40, 'supplier', S, 'c1b']])
d = doc([rko(1, 90)], [sup(S, 50, 'Договір 1'), sup(Y, 40)]); T('два поставщика: два ордера, договор второго по умолчанию', ops(d), [['1', 50, 'supplier', S, 'c1'], ['1', 40, 'supplier', Y, 'c8']])
d = doc([rko(1, 60), rko(3, 40)], [sup(S, 100, 'Д1')]); T('один поставщик из двух касс: по ордеру из каждой', ops(d), [['1', 60, 'supplier', S, 'c1'], ['3', 40, 'supplier', S, 'c1']])
d = doc([rko(1, 50), rko(3, 30, Y)], [sup(Y, 30), sup(S, 50, 'Д1')]); T('получатель вписан в строке кассы: ордер достаётся ей', ops(d), [['1', 50, 'supplier', S, 'c1'], ['3', 30, 'supplier', Y, 'c8']])
d = doc([rko(1, 25, 'Майстер')], c=[cost(25)]); T('только затраты: как вписал человек', ops(d), [['1', 25, 'other_out', 'Майстер', None]])
d = doc([rko(1, 30)], g=[{'item': 'Сіль', 'qty': 1, 'price': 10, 'amount': 10}], a=[{'name': 'Ваги', 'cost': 20, 'useful_months': 10}]); T('товар и оборудование: один ордер и три документа без ордеров', (len(ops(d)), sorted(out(d))), (1, ['ПоступлениеТоваровУслуг', 'ПоступлениеТоваровУслуг', 'ПринятиеКУчетуОС']))

# ---- кого не узнали: не угадываем
d = doc([rko(1, 10)], [sup('Невідомий постачальник', 10)]); T('поставщика нет в справочнике: ордер есть, в один-эс не уйдёт, пока не выберут', (ops(d), cash_out(d), one(f"select z.err is not null from app_private.cash_1c z join public.cash_ops o on o.id = z.op_id where o.purpose like '{no(d)} %'")), ([['1', 10, 'supplier', 'Невідомий постачальник', None]], [], 't'))
d = doc([rko(1, 11)], [sup(S, 11, 'Такого немає')]); T('договора с таким названием нет: чужой не подставлен', ops(d), [['1', 11, 'supplier', S, None]])
d = doc([rko(1, 12)], [sup(S, 12, 'Видалений')]); T('удалённый договор не подставлен', ops(d), [['1', 12, 'supplier', S, None]])
d = doc([rko(1, 13)], [sup(N2, 13)]); T('у поставщика два договора, какой не сказано: пусто', ops(d), [['1', 13, 'supplier', N2, None]])
refused('поставщик не вписан: не проводится', 'need_receiver', lambda: doc([rko(1, 5)], [sup('', 5)])); refused('человек не вписан: не проводится', 'need_receiver', lambda: doc([rko(1, 5)], p=[per(' ', 5)]))
T('черновик без получателя сохраняется', isinstance(doc([rko(1, 5)], [sup('', 5)], st='draft'), dict), True)

# ---- касса в один-эс: «Ждёт 1С»
d = doc([rko(2, 90)], [sup(S, 50, 'Договір 1'), sup(Y, 40)]); T('«Ждёт 1С»: две строки с получателями и договорами, в кассе и в пакете ордеров нет', (waits(d), ops(d), out(d)), ([['2', 50, 'supplier', S, 'c1'], ['2', 40, 'supplier', Y, 'c8']], [], []))
one("select public.t_cash(false, 'w50', now(), 'ОплатаПоставщику', 'k2', 'Справочник.Контрагенты:p1', 'c1', 50)"); one('select app_private.onec_cash_sync(3000)'); sql('select app_private.cash_wait_check()', None, None)
g = rpc('expense_doc_get', 'a1', id=d['id']) if isinstance(d, dict) else {}; T('ордер из один-эс слился со своей строкой, вторая ждёт', [x.get('wait_status') for x in g.get('rko_lines', [])], ['paired', 'waiting'])
d = doc([rko(1, 60), rko(2, 40)], [sup(S, 100, 'Д1')]); T('касса Адоная и касса один-эс вместе: по одному ордеру', (ops(d), waits(d), RKO(d)), ([['1', 60, 'supplier', S, 'c1']], [['2', 40, 'supplier', S, 'c1']], 1))

# ---- суммы
refused('касса больше вкладок: не проводится даже с согласием', 'diff', lambda: doc([rko(1, 100)], [sup(S, 90)], diff_ok=True)); refused('касса меньше вкладок: не проводится', 'diff', lambda: doc([rko(1, 80)], [sup(S, 90)], diff_ok=True))
refused('копейка тоже разница', 'diff', lambda: doc([rko(1, 90.01)], [sup(S, 90)], diff_ok=True)); refused('поставщику без кассы: не проводится', 'diff', lambda: doc([], [sup(S, 90)], diff_ok=True)); refused('касса без вкладок: не проводится', 'diff', lambda: doc([rko(1, 90)], diff_ok=True))
refused('затраты без кассы: без согласия не проводятся', 'diff', lambda: doc([], c=[cost(15)])); d = doc([], c=[cost(15)], diff_ok=True); T('затраты без кассы с согласием: ордеров нет, поступление есть', (ops(d), out(d)), ([], ['ПоступлениеТоваровУслуг']))
d = doc([rko(1, 0.3)], [sup(S, 0.1, 'Д1'), sup(Y, 0.2)]); T('копейки делятся точно', [x[1] for x in ops(d)], [0.1, 0.2])

# ---- повтор, правка, отмена
k = str(uuid.uuid4()); a = doc([rko(1, 77)], [sup(S, 77, 'Д1')], key=k); b = doc([rko(1, 77)], [sup(S, 77, 'Д1')], key=k); T('нажали дважды: один документ и один ордер', (a.get('id') == b.get('id'), len(ops(a)), RKO(a)) if isinstance(b, dict) else b, (True, 1, 1))
d = doc([rko(1, 130, 'через Олега', note='аванс'), rko(3, 30, 'Перевіркін Іван')], [sup(S, 50, 'Д1'), sup(Y, 60)], [per('Перевіркін Іван', 30, 'Роздріб')], [cost(20)]); w = sorted(ops(d), key=str); v = d['doc'] if isinstance(d, dict) else {}
for i in range(3):
    x = rpc('expense_doc_save', 'a1', **{**{q: v[q] for q in ('id', 'doc_day', 'default_dept', 'comment', 'rko_lines', 'supplier_lines', 'person_lines', 'cost_lines')}, 'status': 'posted'}) if v else {}; v = x.get('doc', {}) if isinstance(x, dict) else {}
T('перепровели трижды: те же ордера, лишних нет', (sorted(ops(d), key=str), round(sum(z[1] for z in w), 2)), (w, 160.0)); T('что вписал человек, не потерялось', one(f"select count(*) from public.cash_ops where purpose like '{no(d)} %через Олега%аванс%' and cancelled_at is null") != '0', True)
x = doc([dict(r, amount=0) if i else dict(r, amount=200) for i, r in enumerate(v.get('rko_lines', []))], [sup(Y, 200)], id=d['id'] if isinstance(d, dict) else 0); T('поменяли получателей и сумму: старые ордера отменены, новый один', ops(d), [['1', 200, 'supplier', Y, 'c8']])
d = doc([rko(1, 30)], c=[cost(30)]); n = one(f"select ver from app_private.expdoc_1c_outbox where doc_id = {d['id']}"); doc([rko(1, 30)], [sup(S, 30, 'Д1')], id=d['id']); T('затраты заменили оплатой поставщику: прежний пакет снят', (n, one(f"select ver || ':' || del || ':' || status from app_private.expdoc_1c_outbox where doc_id = {d['id']}"), out(d), len(ops(d))), ('1', '2:true:cancelled', [], 1))
x = rpc('expense_doc_get', 'a1', id=d['id']); T('карточка: пакета нет, статус без «ошибки» и «черновика»', (x['onec_1c']['packet'], x['onec_1c']['outbox_status']), ([], 'none'))
doc([rko(1, 30)], c=[cost(30)], id=d['id']); T('вернули затраты: пакет снова один', (out(d), len(ops(d))), (['ПоступлениеТоваровУслуг'], 1))
b0 = one(f"select app_private.cash_balance('{D[1]}')"); d = doc([rko(1, 90)], [sup(S, 50, 'Д1'), sup(Y, 40)]); m = one(f"select app_private.cash_balance('{D[1]}')"); r = rpc('expense_doc_cancel', 'a1', id=d['id'])
T('отмена: ордеров нет, остаток кассы вернулся', (r, ops(d), float(b0) - float(m), one(f"select app_private.cash_balance('{D[1]}')") == b0), ({'ok': True}, [], 90.0, True))
L = rpc('expense_docs_list', 'a1', all=True); L = L.get('docs') or L.get('items') or [] if isinstance(L, dict) else []; T('в списке у документа без пакета нет значка пакета', {(z['outbox_status'], z['packet_count']) for z in L if z['doc_no'] == no(a)}, {('none', 0)})

# ---- права
refused('чужая касса: не записано ничего', 'not_allowed', lambda: doc([rko(2, 10), rko(1, 10)], [sup(S, 20)], u='a7')); T('новые функции с сайта не вызвать', [sql(q, 'a1').startswith('ERR permission denied') for q in ("select app_private.expdoc_cash_plan('[]','[]','[]')", "select app_private.expdoc_cp('x')", "select app_private.expdoc_contract(1,'x')", "select app_private.expdoc_dept('x')")], [True] * 4)
T('запись в один-эс по умолчанию выключена', one("select column_default from information_schema.columns where table_schema = 'app_private' and table_name = 'expdoc_1c_cfg' and column_name = 'send'"), 'false')

# ---- сервер и сайт делят одинаково: 300 случайных документов
R = random.Random(31); nm = ['', S, S.lower(), Y, N2, 'Перевіркін Іван', 'Майстер']; docs = []
for _ in range(300):
    s = [sup(R.choice(nm[1:5]), R.choice([10, 20.05, 30, 40.4]), R.choice(['', 'Д1', 'Договір 1'])) for _ in range(R.randint(0, 3))]; p = [per(R.choice(nm[4:]), R.choice([10, 20.05, 7]), R.choice(['', 'Роздріб'])) for _ in range(R.randint(0, 2))]
    t = round(sum(x['amount'] for x in s + p) + R.choice([0, 15, 20.05]), 2); r = []
    while t > 0.004:
        a = min(t, R.choice([10, 20.05, 50, 1000])); t = round(t - a, 2); r.append(rko(R.choice([1, 1, 3]), round(a, 2), R.choice(nm), R.choice(['other_out', 'other_out', 'supplier', 'salary']), note=R.choice(['', 'ч']), auto=R.random() < .3, via=R.choice(['', 'Майстер']), contract=R.choice(['', 'Д1']), dept=R.choice(['', 'Роздріб'])))
    docs.append({'rko_lines': r, 'supplier_lines': s, 'person_lines': p})
srv = js("select jsonb_agg((select coalesce(jsonb_agg(jsonb_build_array(z->'desk_id', z->'amount', z->'op_kind', z->'receiver') order by n), '[]') from jsonb_array_elements(app_private.expdoc_cash_plan(e->'rko_lines', e->'supplier_lines', e->'person_lines')) with ordinality y(z, n)) order by k) from jsonb_array_elements($j$" + json.dumps(docs, ensure_ascii=False) + "$j$) with ordinality q(e, k)") if one("select to_regprocedure('app_private.expdoc_cash_plan(jsonb,jsonb,jsonb)') is not null") == 't' else None
here = os.path.dirname(os.path.abspath(__file__)); web = subprocess.run(['node', here + '/plan.mjs', here + '/../../../assets/expdoc.js'], input=json.dumps(docs), text=True, capture_output=True).stdout.strip()
web = json.loads(web) if web.startswith('[') else None; dif = [i for i in range(300) if srv is None or web is None or srv[i] != web[i]]; T('сайт показывает те же ордера, что создаст сервер', dif[:3], [])
if dif and srv and web: print(json.dumps([docs[dif[0]], srv[dif[0]], web[dif[0]]], ensure_ascii=False))
T('сумма ордеров всегда равна сумме кассы', srv is not None and [i for i in range(300) if round(sum(x[1] for x in srv[i]), 2) != round(sum(x['amount'] for x in docs[i]['rko_lines']), 2)], [])
print(f"{'FAIL' if bad else 'OK'}: не прошло {bad}"); sys.exit(1 if bad else 0)
