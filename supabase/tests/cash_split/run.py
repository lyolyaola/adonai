#!/usr/bin/env python3
"""CASH-SETTLE-001: расшифровка платежа. python3 run.py <база>. FAIL -> код 1."""
import json, subprocess, sys, threading, uuid
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; bad = 0
D = {k: f'00000000-0000-0000-0000-00000000d00{k}' for k in range(1, 6)}; C = {k: f'00000000-0000-0000-0000-00000000c00{k}' for k in (1, 2)}
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    if r.returncode: E = r.stderr.strip().split('\n'); d = [x for x in E if x.startswith('DETAIL:')]; return 'ERR ' + E[0].split('ERROR:')[-1].strip() + (' ' + d[0][7:].strip() if d else '')
    return r.stdout.rstrip('\n').split('\n')[-1]
one = lambda q: sql(q, None, None); num = lambda q: float(one(q) or 0)
def rpc(u, fn, p):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$)", u); return o if o.startswith('ERR') or not o else json.loads(o)
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
R = lambda x: 'Документ.РеализацияТоваровУслуг:' + x; S = lambda u='a3', **p: rpc(u, 'cash_split', p)
def save(amount, split=None, u='a3', **k):
    d = dict(id=None, desk_id=D[1], direction='in', kind='buyer', amount=amount, counterparty_id=9101, company_id=None, purpose='Оплата', bills={}); d.update(k)
    if split is not None: d['split'] = [dict(contract=c, **({'doc': R(x)} if x else {}), amt=a) for c, x, a in split]
    return rpc(u, 'cash_op_save', d)
cancel = lambda i, u='a3': sql(f"select public.cash_op_cancel({i}, 'помилка')", u)
docs = lambda u='a3', **k: S(u, action='docs', **{'cp': 9101, 'desk': D[1], **k})
debt = lambda **k: {x['doc'].split(':')[1]: float(x['debt']) for x in docs(**k)['docs']}
bal = lambda c: num(f"select coalesce(sum(amt),0) from app_private.settle_mov where contract='{c}'"); cash = lambda: num(f"select app_private.cash_balance('{D[1]}')"); ops = lambda: int(num('select count(*) from public.cash_ops'))
links = lambda i: json.loads(one(f"select coalesce(jsonb_object_agg(split_part(case when a='Касса:{i}' then b else a end,':',2), amt),'{{}}') from app_private.settle_link where 'Касса:{i}' in (a,b)"))
settle = lambda: one('select app_private.settle_run()'); lines = lambda i: [(x.get('no'), float(x['amt'])) for x in S(action='view', op=i)]
settle()
T('накладные по порядку, чужая организация и закрытые не показаны', [(x['no'], float(x['debt'])) for x in docs()['docs']], [('Н-100', 6000.0), ('Н-101', 7000.0), ('Н-102', 2500.5)])
T('договоры этой организации', [x['name'] for x in docs()['contracts']], ['Договір А', 'Договір Б']); T('у другой организации свои', ([x['no'] for x in docs(company=C[2])['docs']], [x['id'] for x in docs(company=C[2])['contracts']]), (['Н-103'], ['b3']))
# пример Дота: 6000 + 7000, платёж 10000
c0 = cash(); n0 = ops(); a = save(10000, [('b1', 'A', 6000), ('b1', 'B', 4000)]); T('один ордер на 10000', (type(a), ops() - n0, cash() - c0), (int, 1, 10000.0)); T('А закрыта, у Б осталось 3000', debt(), {'B': 3000.0, 'G': 2500.5}); T('что закрыл ордер', (lines(a), links(a)), ([('Н-100', 6000.0), ('Н-101', 4000.0)], {'A': 6000, 'B': 4000})); T('долг по договору', bal('b1'), 3000.0)
T('в списке для правки этого ордера его деньги возвращены', debt(op=a), {'A': 6000.0, 'B': 7000.0, 'G': 2500.5})
# копирование
cp = S(action='copy', op=a); T('копия: строки с сегодняшним долгом', [(x['no'], float(x['amt']), float(x['debt'])) for x in cp], [('Н-100', 6000.0, 0.0), ('Н-101', 4000.0, 3000.0)])
e = save(10000, [('b1', 'A', 6000), ('b1', 'B', 4000)]); T('повтор той же оплаты: предупреждение с цифрами, ничего не записано', (e.startswith('ERR split_over'), [(x['no'], float(x['debt']), float(x['amt'])) for x in json.loads(e.split(' ', 2)[2])], ops() - n0, cash() - c0), (True, [('Н-100', 0.0, 6000.0), ('Н-101', 3000.0, 4000.0)], 1, 10000.0))
b = save(10000, [('b1', 'A', 6000), ('b1', 'B', 4000)], split_over=True); T('деньги проводятся, лишнее явно авансом', (lines(b), debt(), cash() - c0, bal('b1')), ([('Н-101', 3000.0), (None, 7000.0)], {'G': 2500.5}, 20000.0, -7000.0)); T('аванс не закрыл чужой договор', links(b), {'B': 3000})
T('отмена вернула только своё', (cancel(b) is not None, debt(), links(a)), (True, {'B': 3000.0, 'G': 2500.5}, {'A': 6000, 'B': 4000})); b = save(3000, [('b1', 'B', 3000)]); T('вторая оплата 3000 закрыла Б', debt(), {'G': 2500.5})
# аванс и следующая отгрузка
v = save(500, [('b2', None, 500)]); T('явный аванс не гасит старую накладную молча', (debt(), bal('b2'), lines(v)), ({'G': 2500.5}, 2000.5, [(None, 500.0)]))
one("select public.t_sale('H','Н-105', now() + interval '1 minute', 'b2', 'p101', 700)"); settle(); T('следующая отгрузка взяла аванс', debt(), {'G': 2500.5, 'H': 200.0})
# разные договоры, частично, копейки
m = save(1000.55, [('b2', 'G', 1000.05), ('b1', None, 0.5)]); T('два договора в одном ордере, копейки', (debt()['G'], bal('b1')), (1500.45, -0.5)); T('договор ордера — где больше денег', one(f'select contract_1c from public.cash_ops where id={m}'), 'b2')
full = one("select to_regprocedure('app_private.cash_1c_split_doc(bigint,jsonb,text,text)') is not null") == 't'  # слой без 20261226_cash_split_contracts ещё не умеет такие ордера, вся сборка умеет
exact = full and one("select position('own from' in pg_get_functiondef('app_private.cash_1c_split_doc(bigint,jsonb,text,text)'::regprocedure)) > 0") == 't'
if exact: T('по договорам ещё не было своих ордеров: такой ордер не уходит, причина названа', one(f'select err from app_private.cash_1c where op_id={m}'), 'sample')  # как уходит, проверяет cash_all/accept.py
elif full: x = json.loads(one(f'select app_private.cash_1c_doc({m})')); T('в один-эс уходит один документ, договор у каждой строки свой', (one(f'select err from app_private.cash_1c where op_id={m}'), x['f']['contract'], x['f']['sum'], [(l['sum'], l['contract'][-2:]) for l in x['lines']]), ('', '*', '1000.55', [('1000.05', 'b2'), ('0.50', 'b1')]))
else: T('слой без следующей миграции: такой ордер не уходит, причина названа', one(f'select err from app_private.cash_1c where op_id={m}'), 'split')
q = save(100.45, [('b2', 'G', 100.45)]); q1 = json.loads(one(f"select app_private.cash_1c_doc({q})"))
if one("select to_regprocedure('app_private.cash_split_room(text,text,bigint)') is not null") == 't': T('один договор, по нему ещё не было ордеров: накладная не уходит со счетами чужого договора', q1, {'err': 'sample'})  # как уходит, проверяет cash_bills/send.py
else: T('один договор: в один-эс идёт названная накладная', q1['lines'], [{'doc': R('G'), 'sum': '100.45'}])
# правка
r = save(200.45, [('b2', 'G', 200.45)], id=q); T('правка: сумма и строка', (r, debt()['G'], int(num(f'select count(*) from app_private.cash_split where op_id={q}'))), (q, 1300.0, 2)); T('правка без расшифровки с другой суммой: отказ', save(300, id=q), 'ERR split_stale'); T('правка только назначения: можно', save(200.45, id=q, purpose='Інше'), q)
T('смена контрагента без расшифровки: отказ', save(200.45, id=q, counterparty_id=9102), 'ERR split_stale'); T('чужая накладная при смене контрагента: отказ', save(200.45, [('b2', 'G', 200.45)], id=q, counterparty_id=9102), 'ERR bad_contract')
save(200.45, [], id=q); T('назад в «без разбивки»: снова по старшинству', (lines(q), debt()['G']), ([], 1300.0)); T('в журнале регистрации видно', int(num("select count(*) from public.audit_log where tbl='cash_split'")) >= 5, True)
# отказы: ордер не появляется
n1 = ops(); c1 = cash()
for n, k, w in [('сумма строк не равна ордеру', dict(amount=100, split=[('b2', 'G', 90)]), 'split_sum'), ('дважды одна накладная', dict(amount=100, split=[('b2', 'G', 50), ('b2', 'G', 50)]), 'split_dup'), ('отрицательная строка', dict(amount=100, split=[('b2', 'G', 150), ('b2', None, -50)]), 'bad_split'), ('доли копейки', dict(amount=1, split=[('b2', 'G', 0.999), ('b2', None, 0.001)]), 'bad_split'),
    ('накладная другого договора', dict(amount=10, split=[('b1', 'G', 10)]), 'split_doc'), ('договор другого контрагента с тем же номером накладной', dict(amount=10, split=[('b4', 'L', 10)]), 'bad_contract'), ('договор другой организации', dict(amount=10, split=[('b3', 'F', 10)]), 'bad_contract'), ('накладной нет', dict(amount=10, split=[('b2', 'НЕТ', 10)]), 'split_doc'),
    ('не оплата покупателя', dict(amount=10, split=[('b2', 'G', 10)], kind='other_in'), 'bad_split'), ('закупка у поставщика', dict(amount=10, split=[('c1', None, 10)], kind='supplier', direction='out', counterparty_id=9001), 'bad_split')]: T('отказ: ' + n, save(**k), 'ERR ' + w)
T('после отказов ничего не записано', (ops(), cash()), (n1, c1)); T('касса в один-эс: ордер вносят там', save(10, [('b2', 'G', 10)], desk_id=D[2]), 'ERR desk_1c')
# права
T('кто только смотрит: не запишет, накладные не выбирает, расшифровку видит', (save(10, [('b2', 'G', 10)], u='a5'), docs('a5'), S('a5', action='view', op=a) == S(action='view', op=a)), ('ERR not_allowed', 'ERR not_allowed', True)); T('директор: только просмотр', docs('a4') if isinstance(docs('a4'), str) else save(10, [('b2', 'G', 10)], u='a4')[:3], 'ERR not_allowed' if isinstance(docs('a4'), str) else 'ERR')
T('чужая касса', (S('a7', action='view', op=a), docs('a7'), S('a7', action='copy', op=a)), ('ERR not_allowed',) * 3); T('аноним', 'permission denied' in sql("select public.cash_split('{}')", None, 'anon'), True); T('внутренние функции закрыты', 'permission denied' in sql("select app_private.cash_split_fn('{}')", 'a3'), True)
one(f"delete from public.user_access where area='doc.sale' and user_id='{U('a3')}'"); x = docs(); T('нет права на реализации: накладных не видно, сказано сколько', (x['docs'], x['hidden'] > 0), ([], True)); T('и по прямому номеру не выбрать', save(10, [('b2', 'G', 10)]), 'ERR split_doc'); y = S(action='view', op=a); T('в карточке без права: сумма без номера', [(z.get('no'), z.get('locked')) for z in y], [(None, True)] * 2)
one(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}','doc.sale',true,false)")
# повтор и одновременность
k = str(uuid.uuid4()); n2 = ops(); i1 = save(50, [('b2', 'G', 50)], key=k); i2 = save(50, [('b2', 'G', 50)], key=k); T('повтор после обрыва: тот же ордер', (i1 == i2, ops() - n2), (True, 1)); T('чужой ключ не отдаёт чужой ордер', save(50, u='a1', key=k), 'ERR not_found')
g = debt()['G']; out = []; th = [threading.Thread(target=lambda: out.append(save(g, [('b2', 'G', g)]))) for _ in range(4)]; [t.start() for t in th]; [t.join() for t in th]; T('четверо сразу платят одну накладную: прошёл один, остальным предупреждение', (sum(isinstance(o, int) for o in out), sum(str(o).startswith('ERR split_over') for o in out)), (1, 3)); T('накладная закрыта ровно один раз', ('G' in debt(), float(one("select sum(amt) from app_private.settle_link where a like '%:G' or b like '%:G'"))), (False, 2500.5))
w = save(150, [('b1', None, 150)]); one("select public.t_sale('K','Н-110', now() - interval '1 hour', 'b2', 'p101', 300)"); settle(); z1 = save(300, [('b2', 'K', 300)]); T('оплата задним числом не заслоняет более позднюю', save(300, [('b2', 'K', 300)], op_at='2026-12-23T10:00:00Z')[:14], 'ERR split_over'); T('и повторное сохранение того же ордера проходит', (save(300, [('b2', 'K', 300)], id=z1), links(z1)), (z1, {'K': 300}))
# общий расчёт сходится
settle(); T('долг по строкам = долг по договору', one("select bool_and(abs(s.o - m.a) < 0.005) from (select contract, sum(open) o from app_private.settle_doc group by 1) s join (select contract, sum(amt) a from app_private.settle_mov group by 1) m using (contract)"), 't'); T('деньги в кассе = сумме ордеров', cash(), num(f"select 100000 + sum(case when direction='in' then amount else -amount end) from public.cash_ops where desk_id='{D[1]}' and cancelled_at is null"))
sys.exit(1 if bad else 0)
