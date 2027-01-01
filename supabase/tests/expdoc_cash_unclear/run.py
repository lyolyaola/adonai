#!/usr/bin/env python3
"""«Универсальный расход», несколько касс: сайт не угадывает, из какой кассы кому выдали. python3 run.py <база>. Данные выдуманные. FAIL -> код 1."""
import itertools, json, os, random, subprocess, sys, uuid
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D = {n: f'00000000-0000-0000-0000-00000000d00{n}' for n in range(1, 6)}; bad = 0
def sql(q, u=None, role='authenticated', pre=''):
    if role: pre += f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);"
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.strip() if not role else r.stdout.strip().split('\n')[-1]
def rpc(fn, u, **p):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$)", u, pre="load 'safeupdate';"); return o if o.startswith('ERR') else json.loads(o or 'null')
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
one = lambda q: sql(q, None, None); js = lambda q: json.loads(one(q) or 'null'); T0 = one('select app_private.kyiv_day(now())::text')
rko = lambda d, a, r='', k='other_out', **x: {'desk_id': D[d], 'amount': a, 'receiver': r, 'op_kind': k, **x}
sup = lambda n, a, c='', **x: {'supplier': n, 'contract': c, 'amount': a, **x}; per = lambda n, a, dept='', **x: {'person_name': n, 'amount': a, 'dept': dept, **x}; cost = lambda a: {'item': 'Ремонт', 'amount': a}
S, Y, P = 'Постачальник Синій', 'Постачальник Жовтий', 'Перевіркін Іван'
def doc(r=(), s=(), p=(), c=(), st='posted', **k):
    b = {'doc_day': T0, 'status': st, 'comment': 'проверка', 'rko_lines': list(r), 'supplier_lines': list(s), 'person_lines': list(p), 'cost_lines': list(c), 'goods_lines': [], 'asset_lines': [], **k}
    return rpc('expense_doc_save', 'a1', **b, **({} if k.get('id') else {'key': str(uuid.uuid4())}))
def ops(d):   # ордера документа: касса, сумма, кому, договор; из Адоная и из «Ждёт 1С»
    if not isinstance(d, dict): return d
    return sorted(js("select coalesce(jsonb_agg(jsonb_build_array(right(desk_id::text, 1)::int, amount, counterparty_name, coalesce(contract_1c, ''))), '[]') from (" + ' union all '.join(f"select desk_id, amount, counterparty_name, contract_1c from {t} where purpose like '{d['doc_no']} %' and cancelled_at is null" for t in ('public.cash_ops', 'app_private.cash_wait')) + ') z'))
cnt = lambda: one("select (select count(*) from public.expense_docs) || ':' || (select count(*) from public.cash_ops) || ':' || (select count(*) from app_private.cash_wait) || ':' || (select count(*) from app_private.expdoc_1c_outbox)")
def no(n, *a, **k): c = cnt(); r = doc(*a, **k); T(n, (r if isinstance(r, str) else ops(r), cnt() == c), ('ERR unclear_receiver', True))
def yes(n, want, *a, **k): d = doc(*a, **k); T(n, ops(d), sorted(want)); return d

# ---- нельзя понять: не проводится и ничего не записано
no('две кассы по 100 и два поставщика по 100', [rko(1, 100), rko(3, 100)], [sup(S, 100), sup(Y, 100)])
no('суммы разные и совпали по одной: это не доказательство', [rko(1, 100), rko(3, 70)], [sup(S, 100), sup(Y, 70)])
no('поставщик и человек', [rko(1, 100), rko(3, 50)], [sup(S, 50)], [per(P, 100)])
no('поставщик и затраты', [rko(1, 100), rko(3, 50)], [sup(S, 100)], c=[cost(50)])
no('один поставщик, два договора, две кассы', [rko(1, 50, S), rko(3, 40, S)], [sup(S, 50, 'Договір 1'), sup(S, 40, 'Договір 1б')])
no('два договора: одному не хватило, из какой кассы добавили, неизвестно', [rko(1, 60, S), rko(3, 30)], [sup(S, 50, 'Договір 1'), sup(S, 40, 'Договір 1б')])
no('подписано больше, чем положено: какая касса лишняя', [rko(1, 60, S), rko(3, 60, S)], [sup(S, 100)], c=[cost(20)])
no('касса Адоная и касса один-эс, суммы одинаковые', [rko(1, 40), rko(2, 40)], [sup(S, 40), sup(Y, 40)])
no('три кассы, вписана одна', [rko(1, 10, S), rko(3, 20), rko(4, 30)], [sup(S, 10), sup(Y, 20)], [per(P, 30)])
no('вписаны не получатели, а посредник и мастер: кто из них для поставщика, неизвестно', [rko(1, 100, 'через Олега'), rko(3, 30, 'Майстер')], [sup(Y, 100)], c=[cost(30)])
T('черновик такого документа сохраняется', isinstance(doc([rko(1, 100), rko(3, 100)], [sup(S, 100), sup(Y, 100)], st='draft'), dict), True)

# ---- понятно: проводится как раньше
yes('имена вписаны, суммы одинаковые', [[1, 100, Y, 'c8'], [3, 100, S, 'c1']], [rko(1, 100, Y), rko(3, 100, S.lower())], [sup(S, 100, 'Д1'), sup(Y, 100)])
yes('вписан один, второму остаётся одна касса', [[1, 100, Y, 'c8'], [3, 100, S, 'c1']], [rko(1, 100), rko(3, 100, S)], [sup(S, 100, 'Д1'), sup(Y, 100)])
yes('вид выдачи выбран: поставщику из одной, человеку из другой', [[1, 30, P, ''], [3, 30, S, 'c1']], [rko(1, 30, k='salary'), rko(3, 30, k='supplier')], [sup(S, 30, 'Д1')], [per(P, 30)])
yes('для затрат вписан мастер: поставщику из второй кассы', [[1, 50, 'Майстер', ''], [3, 100, S, 'c1']], [rko(1, 50, 'Майстер'), rko(3, 100)], [sup(S, 100, 'Д1')], c=[cost(50)])
yes('один получатель из двух касс', [[1, 60, S, 'c1'], [3, 40, S, 'c1']], [rko(1, 60), rko(3, 40)], [sup(S, 100, 'Д1')])
yes('одна касса двумя строками, два поставщика', [[1, 100, S, 'c1'], [1, 70, Y, 'c8']], [rko(1, 70), rko(1, 100)], [sup(S, 100, 'Д1'), sup(Y, 70)])
T('только затраты из двух касс', [x[:2] for x in ops(doc([rko(1, 10), rko(3, 20)], c=[cost(30)]))], [[1, 10], [3, 20]])

# ---- повторное проведение: уже поделённые строки помнят своих, порядок строк не важен
F = ('id', 'doc_day', 'default_dept', 'comment', 'rko_lines', 'supplier_lines', 'person_lines', 'cost_lines')
d = doc([rko(1, 100, S), rko(3, 100), rko(4, 30, 'Майстер')], [sup(S, 100, 'Д1'), sup(Y, 100)], c=[cost(30)]); w = ops(d); v = d['doc'] if isinstance(d, dict) else {}
T('поделён между тремя кассами', [x[:3] for x in w], [[1, 100, S], [3, 100, Y], [4, 30, 'Майстер']]) if isinstance(w, list) else T('поделён между тремя кассами', w, 'список')
for i in range(3):
    b = {**{q: v[q] for q in F}, 'status': 'posted'} if v else {}
    for q in ('rko_lines', 'supplier_lines'): b[q] = b.get(q, [])[::-1]
    x = rpc('expense_doc_save', 'a1', **b) if v else {}; v = x.get('doc', {}) if isinstance(x, dict) else {}
T('перепровели трижды, каждый раз строки наоборот: те же ордера', (bool(v), ops(d)), (True, w))
v = d['doc'] if isinstance(d, dict) else {}; x = rpc('expense_doc_save', 'a1', **{**{q: v[q] for q in F}, 'status': 'posted', 'supplier_lines': [sup(S, 100, 'Договір 1б'), sup(Y, 100)]}) if v else None
T('сменили договор: касса поставщика прежняя', ops(d) if isinstance(x, dict) else x, [[1, 100, S, 'c1b']] + (w[1:] if isinstance(w, list) else []))
x = rpc('expense_doc_save', 'a1', **{**{q: v[q] for q in F}, 'status': 'posted', 'supplier_lines': [sup('Новий Постачальник', 100), sup('Два договори', 100)]}) if v else None
T('сменили обоих поставщиков: из какой кассы кому, спрашивает, ордера прежние', (x, [z[:3] for z in ops(d)] if isinstance(d, dict) else 0), ('ERR unclear_receiver', [z[:3] for z in w] if isinstance(w, list) else 0))
d = doc([rko(1, 50), rko(3, 50, P, 'supplier')], [sup(S, 50, 'Д1'), sup(P, 50)]); v = d['doc'] if isinstance(d, dict) else {}; w = ops(d); x = rpc('expense_doc_save', 'a1', **{**{q: v[q] for q in F}, 'status': 'posted'}) if v else 0; T('человек записан поставщиком: повтор не ломает', (isinstance(x, dict), ops(d)), (True, w))

# ---- случайные документы против полного перебора. Перебор: все способы раздать деньги касс получателям; лучшие те, где сильнее всего исполнено сказанное человеком
# (уже поделил сайт, имя, вид, не вписан, остальное). Если лучшая раздача по кассам одна, документ понятен
ONE = [1, 1, 1, 2, 2, 3]; R = random.Random(1231); lo = lambda v: str(v or '').strip().lower(); docs = []
for _ in range(1500):
    s = [sup(R.choice([S, Y, P]), R.choice(ONE), R.choice(['', '', 'Д1'])) for _ in range(R.randint(0, 2))]; p = [per(P, R.choice(ONE))] if R.random() < .4 or not s else []; t = sum(x['amount'] for x in s + p) + R.choice([0, 0, 1, 2]); r = []
    while t > 0:
        a = min(t, R.choice(ONE)); t -= a; au = R.random() < .3; r.append(rko(R.choice([1, 3, 4]), a, R.choice(['', '', S, Y, P, 'Майстер']), R.choice(['supplier', 'salary'] if au else ['other_out', 'other_out', 'supplier', 'salary']), note='', auto=au, via=R.choice(['', '', 'Майстер']) if au else '', contract=R.choice(['', 'Д1']) if au else ''))
    docs.append({'rko_lines': r, 'supplier_lines': s, 'person_lines': p})
def level(l, g):   # насколько прямо сказано, что строка l для получателя g: 0 — прямее всего
    au, free = l['auto'], not lo(l['via'] if l['auto'] else l['receiver'])
    if lo(l['receiver']) and lo(l['receiver']) == g[1]: return 0 if au and l['op_kind'] == g[0] and lo('' if g[0] == 'salary' else l['contract']) == g[2] else 1
    return 2 if free and not au and l['op_kind'] == g[0] else 3 if free else 4
def best(d):
    G = {}
    for k, x in [('supplier', x) for x in d['supplier_lines']] + [('salary', x) for x in d['person_lines']]:
        g = (k, lo(x.get('supplier') or x.get('person_name')), lo(x.get('contract') if k == 'supplier' else x.get('dept'))); G[g] = G.get(g, 0) + x['amount']
    st = {(tuple(G.values()), (0,) * 5, ())}; gs = list(G)
    for l in d['rko_lines']:
        new = set()
        for left, sc, m in st:
            for take in itertools.product(*[range(min(q, l['amount']) + 1) for q in left]):
                if sum(take) > l['amount']: continue
                c = list(sc); mm = dict(m)
                for g, q in zip(gs, take):
                    if q: c[level(l, g)] += q; mm[l['desk_id'], g] = mm.get((l['desk_id'], g), 0) + q
                new.add((tuple(a - b for a, b in zip(left, take)), tuple(c), tuple(sorted(mm.items()))))
        st = new
    st = [x for x in st if not any(x[0])]; top = max(x[1] for x in st); return {x[2] for x in st if x[1] == top}
has = one("select to_regprocedure('app_private.expdoc_cash_unclear(jsonb,jsonb,jsonb)') is not null") == 't'
def server(dd):
    u = "app_private.expdoc_cash_unclear(e->'rko_lines', e->'supplier_lines', e->'person_lines')" if has else 'false'
    return js(f"select jsonb_agg(jsonb_build_array({u}, app_private.expdoc_cash_plan(e->'rko_lines', e->'supplier_lines', e->'person_lines')) order by k) from jsonb_array_elements($j$" + json.dumps(dd, ensure_ascii=False) + "$j$) with ordinality q(e, k)")
def desks(plan):   # раздача по кассам: (касса, получатель) -> сумма
    m = {}
    for x in plan:
        if x['auto']: k = (x['desk_id'], (x['op_kind'], lo(x['receiver']), lo(x['dept'] if x['op_kind'] == 'salary' else x['contract']))); m[k] = m.get(k, 0) + x['amount']
    return tuple(sorted(m.items()))
A = server(docs); B = [best(d) for d in docs]; clear = [i for i in range(len(docs)) if not A[i][0]]
wrong = [i for i in clear if len(B[i]) != 1 or desks(A[i][1]) not in B[i]]; T('случайные 1500: если провёл, раздача по кассам единственная и ровно она', (len(wrong), wrong[:2]), (0, []))
if wrong: print(json.dumps([docs[wrong[0]], A[wrong[0]][1], [str(x) for x in list(B[wrong[0]])[:3]]], ensure_ascii=False))
extra = [i for i in range(len(docs)) if A[i][0] and len(B[i]) == 1]; n1 = sum(len(b) == 1 for b in B); print(f'      понятных по перебору {n1}, непонятных {len(docs) - n1}; лишний раз спросит в {len(extra)}'); T('лишний раз спрашивает редко (до 5 % понятных)', has and len(extra) <= n1 * .05, True)
if extra: print('      пример:', json.dumps(docs[min(extra, key=lambda i: len(docs[i]['rko_lines']))], ensure_ascii=False))
mix = [{k: R.sample(v, len(v)) for k, v in d.items()} for d in docs]; M = server(mix); T('порядок строк ни на что не влияет', [i for i in range(len(docs)) if M[i][0] != A[i][0] or not A[i][0] and desks(M[i][1]) != desks(A[i][1])][:3], [])
again = [{**docs[i], 'rko_lines': A[i][1]} for i in clear]; Z = server(again); T('повторное проведение понятного документа: не спрашивает и делит так же', [i for i in range(len(again)) if Z[i][0] or desks(Z[i][1]) != desks(A[clear[i]][1])][:3], [])
here = os.path.dirname(os.path.abspath(__file__)); web = subprocess.run(['node', here + '/plan.mjs', here + '/../../../assets/expdoc.js'], input=json.dumps(docs), text=True, capture_output=True).stdout.strip(); web = json.loads(web) if web.startswith('[') else None
dif = [i for i in range(len(docs)) if web is None or web[i] != [A[i][0], [[x['desk_id'], x['amount'], x['op_kind'], x['receiver'], x.get('contract') or ''] for x in A[i][1]]]]; T('сайт решает и делит так же, как сервер', dif[:3], [])
if dif and web: print(json.dumps([docs[dif[0]], A[dif[0]], web[dif[0]]], ensure_ascii=False))

T('новую функцию с сайта не вызвать', sql("select app_private.expdoc_cash_unclear('[]','[]','[]')", 'a1')[:21], 'ERR permission denied')
print(f"{'FAIL' if bad else 'OK'}: не прошло {bad}"); sys.exit(1 if bad else 0)
