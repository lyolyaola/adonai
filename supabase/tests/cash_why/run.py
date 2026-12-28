#!/usr/bin/env python3
"""«Ждём ещё ?»: от кого, сколько и почему. Итог равен «осталось», середина равна ожидаемому, накладные складываются в сумму, права. python3 run.py <база>. Данные выдуманные."""
import json, statistics, subprocess, sys
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D1, D2, D3 = ('00000000-0000-0000-0000-00000000d00' + n for n in '123'); bad = 0
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip().split('\n')[-1]
def call(f, u='a1', **p):
    o = sql(f"select public.{f}($j${json.dumps(p, ensure_ascii=False)}$j$)", u); return o if o.startswith('ERR') else json.loads(o or 'null')
W = lambda u='a1', **p: call('cash_expect_why', u, **p); E = lambda u='a1', **p: call('cash_expect', u, **p)
def T(n, got, want=True):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
err = lambda r: r.split('ERROR:')[-1].strip().split(': ')[-1] if isinstance(r, str) else r
one = lambda q: sql(q, None, None)
T0 = one("select app_private.kyiv_day(now())::text"); day = lambda n: one(f"select (date '{T0}' - ({n}))::text")
at = lambda n, h=12: f"((date '{T0}' - ({n}) + time '{h}:00') at time zone 'Europe/Kyiv')"
k = iter(range(1, 9999))
def pay(n, cp, amt, kind='buyer', name=None, dept='', dir='in', desk=D2):
    return f"insert into public.cash_ops(desk_id,op_at,direction,kind,amount,counterparty_id,counterparty_name,purpose,onec_id,onec_no,onec,entered_by_name) values ('{desk}',{at(n)},'{dir}','{kind}',{amt},{cp or 'null'},'{name or cp}','','w{next(k)}','w',jsonb_build_object('dept','{dept}'),'x');"
def ship(n, cp, amt, doc='РеализацияТоваровУслуг'):
    return f"insert into app_private.settle_mov(doc,line,at,cp,contract,amt) values ('Документ.{doc}:x{next(k)}',1,{at(n, 14)},'e{cp}','ec{cp}',{amt});"
q = "insert into public.counterparties(id,name,kind) overriding system value select x, 'Покупець ' || x, 'buyer' from generate_series(9101,9104) x; insert into public.onec_partners(code_1c,name,counterparty_id) select 'e'||x, 'Покупець '||x, x from generate_series(9101,9104) x;"
# 9101 платит при отгрузке (4 раза из 5), сегодня две накладные и возврат; 9102 платит в этот день недели, сегодня отгрузки нет; 9104 бывает в этот день недели и отгружен сегодня
for n in (2, 5, 9, 12): q += ship(n, 9101, 300) + pay(n, 9101, 300)
q += ship(16, 9101, 300)
for n, a in ((7, 100), (14, 200), (21, 400)): q += ship(n, 9102, a) + pay(n, 9102, a) + pay(n, 9104, a + 1)
q += ship(0, 9101, 500) + ship(0, 9101, 70.25) + ship(0, 9101, -50.5, 'ВозвратТоваровОтПокупателя') + ship(0, 9104, 77)
# точка: день, когда всё ушло на зарплату, в середину не входит, но виден; второй точке хватает копеек на половину копейки
for n, i, o in ((7, 1000, 200), (14, 1300, 300), (21, 900, 0), (28, 500, 500)): q += pay(n, None, i, 'retail', 'ТТ Перша', 'тт Перша') + (pay(n, None, o, 'salary', 'Продавець', 'тт Перша', 'out') if o else '')
for n, i in ((7, 100.10), (14, 100.13), (21, 90), (28, 300), (3, 5000)): q += pay(n, None, i, 'retail', 'ТТ Друга', 'тт Друга')
r = one(q); assert not r.startswith('ERR'), r
state = lambda: one("select md5((select md5(string_agg(o::text, '' order by id)) from public.cash_ops o) || (select count(*)::text from app_private.cash_wait) || (select md5(string_agg(m::text, '' order by doc, line)) from app_private.settle_mov m))"); s0 = state()
def agree(name, **p):
    w, e = W(**p), E(**p); rows = {x['key']: x for x in w['rows']}; exp = {x['key']: x for x in e['rows'] if x['paid'] is None}
    T(name + ': те же люди, что в «осталось»', sorted(rows), sorted(exp)); T(name + ': итог равен «осталось»', (float(w['left']), w['left_n']), (float(e['left']), e['left_n'])); T(name + ': строки складываются в итог', abs(sum(float(x['amount']) for x in w['rows']) - float(w['left'])) < 1e-6)
    T(name + ': середина прошлых сумм равна ожидаемому', [x['key'] for x in w['rows'] if x['why'] == 'week' and abs(statistics.median([float(z['amt']) for z in x['past'] if float(z['amt']) > 0]) - float(x['amount'])) > 1e-6], [])
    T(name + ': накладные складываются в ожидаемое', [x['key'] for x in w['rows'] if x['why'] == 'ship' and abs(sum(float(z['amt']) for z in x['docs']) + float(x['hid'] or 0) - float(x['amount'])) > 1e-6], []); return rows
a = agree('сегодня', desk=D2, day=T0)
x = a['n:ТТ Перша']; T('точка: прошлые дни с расходом, свежие сверху', [(z['d'], float(z['sum']), float(z['cost']), float(z['amt'])) for z in x['past']], [(day(7), 1000, 200, 800), (day(14), 1300, 300, 1000), (day(21), 900, 0, 900), (day(28), 500, 500, 0)]); T('точка: сколько раз из шести', x['n'], 4)
T('точка: чужой день недели не попал', [z['d'] for z in a['n:ТТ Друга']['past']], [day(n) for n in (7, 14, 21, 28)]); T('половина копейки не теряется', float(a['n:ТТ Друга']['amount']), 100.115)
x = a['9101']; T('покупатель: накладные и возврат этого дня', sorted(float(z['amt']) for z in x['docs']), [-50.5, 70.25, 500.0]); T('покупатель: платит при отгрузке 4 из 5', (x['same'], x['ships'], x['why'], x['cp']), (4, 5, 'ship', 9101))
T('покупатель этого дня недели с накладной', (a['9104']['why'], a['9104']['n'], len(a['9104']['docs'])), ('ship', 3, 1)); T('без отгрузки сегодня не ждём', '9102' in a, False)
f = agree('неделя вперёд', desk=D2, day=day(-7)); T('накладной ещё нет: прошлые оплаты', (f['9102']['why'], [float(z['amt']) for z in f['9102']['past']]), ('week', [100, 200, 400])); agree('вчера', desk=D2, day=day(1)); agree('другая касса', desk=D1, day=T0)
c = W('a3', desk=D2, day=T0); z = next(r for r in c['rows'] if r['key'] == '9101'); T('накладные закрыты: без номеров, одной суммой', (z['docs'], z['hid_n'], float(z['hid'])), ([], 3, 519.75)); T('итог у кассира тот же', float(c['left']), float(E('a3', desk=D2, day=T0)['left']))
# пришло
one(pay(0, 9101, 400) + f"insert into app_private.cash_wait(desk_id,op_at,direction,kind,amount,counterparty_name,entered_by_name) values ('{D2}',{at(0)},'in','retail',950,'ТТ Перша','x')"); b = agree('после оплат', desk=D2, day=T0); T('кто заплатил, того в списке нет', [x for x in ('9101', 'n:ТТ Перша') if x in b], [])
s1 = state(); W(desk=D2, day=T0); T('чтение ничего не меняет', state(), s1)
# права и границы
T('без права на журнал кассы — отказ', err(W('a9', desk=D2, day=T0)), 'not_allowed'); T('чужая касса — отказ', err(W('a7', desk=D1, day=T0)), 'not_allowed'); T('без кассы — отказ', err(W(day=T0)), 'not_allowed'); T('аноним — отказ', 'permission denied' in str(sql("select public.cash_expect_why('{}')", None, 'anon')))
T('дальше недели нельзя', err(W(desk=D2, day=day(-8))), 'bad_time'); T('касса без истории: пусто', (lambda r: (r['left_n'], r['rows'], float(r['left'])))(W(desk=D3, day=T0)), (0, [], 0))
print('ИТОГО', f'FAIL {bad}' if bad else 'PASS'); sys.exit(1 if bad else 0)
