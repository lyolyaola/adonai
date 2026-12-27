#!/usr/bin/env python3
"""Ожидаемые поступления в черновиках дня: кого ждём, сколько, что уже пришло, дни вперёд, права. python3 run.py <база>. Данные выдуманные."""
import json, subprocess, sys
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D1, D2 = ('00000000-0000-0000-0000-00000000d00' + n for n in '12'); bad = 0
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip().split('\n')[-1]
def E(u='a3', **p):
    o = sql(f"select public.cash_expect($j${json.dumps(p, ensure_ascii=False)}$j$)", u); return o if o.startswith('ERR') else json.loads(o or 'null')
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
err = lambda r: r.split('ERROR:')[-1].strip().split(': ')[-1] if isinstance(r, str) else r
one = lambda q: sql(q, None, None)
T0 = one("select app_private.kyiv_day(now())::text"); day = lambda n: one(f"select (date '{T0}' - ({n}))::text")
at = lambda n, h=12: f"((date '{T0}' - ({n}) + time '{h}:00') at time zone 'Europe/Kyiv')"
def pay(n, cp, amt, kind='buyer', name=None, dept='', dir='in', desk=D2):
    return f"insert into public.cash_ops(desk_id,op_at,direction,kind,amount,counterparty_id,counterparty_name,purpose,onec_id,onec_no,onec,entered_by_name) values ('{desk}',{at(n)},'{dir}','{kind}',{amt},{cp or 'null'},'{name or cp}','','e{n}{cp or name}{dir}{amt}{desk[-1]}','e',jsonb_build_object('dept','{dept}'),'x');"
k = iter(range(1, 9999))
def ship(n, cp, amt, doc='РеализацияТоваровУслуг'):
    return f"insert into app_private.settle_mov(doc,line,at,cp,contract,amt) values ('Документ.{doc}:x{next(k)}',1,{at(n, 14)},'e{cp}','ec{cp}',{amt});"
q = "insert into public.counterparties(id,name,kind) overriding system value select x, 'Покупець ' || x, 'buyer' from generate_series(9101,9106) x; insert into public.onec_partners(code_1c,name,counterparty_id) select 'e'||x, 'Покупець '||x, x from generate_series(9101,9106) x;"
# 9101 платит при каждой отгрузке, но в разные дни недели; 9102 платит в этот день недели, сегодня отгрузки нет; 9103 берёт, но почти не платит сразу; 9104 бывает в этот день недели и сегодня отгружен; 9105 платил два раза; 9106 платит в другую кассу
for n in (2, 5, 9, 12, 16): q += ship(n, 9101, 300) + pay(n, 9101, 300)
for n, a in ((7, 100), (14, 200), (21, 400)): q += ship(n, 9102, a) + pay(n, 9102, a) + pay(n, 9104, a + 1)
for n in (3, 4, 8, 10, 11): q += ship(n, 9103, 50)
q += pay(3, 9103, 50) + pay(7, 9105, 10) + pay(14, 9105, 10) + ''.join(pay(n, 9106, 60, desk=D1) + ship(n, 9106, 60) for n in (7, 14, 21))
q += ship(0, 9101, 500) + ship(0, 9101, -50.5, 'ВозвратТоваровОтПокупателя') + ship(0, 9103, 900) + ship(0, 9104, 77) + ship(0, 9106, 60)
# точка: приход минус то, что заплатил продавец; день, когда всё ушло на зарплату, середину не портит
for n, i, o in ((7, 1000, 200), (14, 1300, 300), (21, 900, 0), (28, 500, 500)): q += pay(n, None, i, 'retail', 'ТТ Очікувана', 'тт Очікувана') + (pay(n, None, o, 'salary', 'Продавець', 'тт Очікувана', 'out') if o else '')
q += "insert into public.onec_raw(meta,id,kind,data) values ('Справочник.Подразделения','te','ref','{\"Наименование\":\"тт Очікувана\"}') on conflict do nothing;"
r = one(q); assert not r.startswith('ERR'), r
state = lambda: one("select md5(string_agg(x, '|')) from (select (select md5(string_agg(o::text, '' order by id)) from public.cash_ops o) x union all select (select count(*)::text from app_private.cash_wait) union all select (select md5(string_agg(m::text, '' order by doc, line)) from app_private.settle_mov m)) z")
s0 = state(); mine = lambda r: {x['key']: (float(x['amount']), x['why']) for x in r['rows'] if x['key'].startswith('91') or 'Очікувана' in x['key']}
a = E(desk=D2, day=T0); m = mine(a)
T('сегодня отгрузки пришли', a['by_ship'], True); T('платит при отгрузке: ждём отгрузку за вычетом возврата', m.get('9101'), (449.5, 'ship')); T('постоянный этого дня недели, но сегодня без отгрузки: не ждём', '9102' in m, False)
T('берёт, но сразу обычно не платит: не ждём', '9103' in m, False); T('бывает в этот день недели и отгружен: сумма отгрузки', m.get('9104'), (77.0, 'ship')); T('был всего два раза: не ждём', '9105' in m, False); T('платит в другую кассу: здесь не ждём', '9106' in m, False)
T('точка: сколько обычно доходит до кассы', m.get('n:ТТ Очікувана'), (900.0, 'week')); x = next(x for x in a['rows'] if x['key'] == 'n:ТТ Очікувана'); T('у точки есть подразделение', (x['dept'], x['dept_name'], x['kind']), ('te', 'тт Очікувана', 'retail'))
T('итоги сходятся со строками', (round(float(a['total']), 2), a['n']), (round(sum(float(x['amount']) for x in a['rows']), 2), len(a['rows']))); T('ничего не пришло: осталось всё', (a['left'], a['left_n'], a['came_n']), (a['total'], a['n'], 0))
f = E(desk=D2, day=day(-7)); mf = mine(f); T('неделя вперёд: по дню недели, серединой', (f['by_ship'], f['ahead'], mf.get('9102'), '9105' in mf), (False, True, (200.0, 'week'), False)); T('через неделю точку тоже ждём', 'n:ТТ Очікувана' in mf, True)
p = E(desk=D2, day=day(1)); T('за прошлый день без отгрузок покупателей не ждём', (p['by_ship'], [x for x in p['rows'] if x['kind'] == 'buyer']), (True, []))
T('дальше недели нельзя', err(E(desk=D2, day=day(-8))), 'bad_time'); T('чтение ничего не меняет', state(), s0)
# пришло
one(pay(0, 9101, 400) + pay(0, None, 950, 'retail', 'ТТ Очікувана', 'тт Очікувана') + pay(0, None, 150, 'salary', 'Продавець', 'тт Очікувана', 'out') + pay(0, 9105, 5))
b = E(desk=D2, day=T0); g = {x['key']: x['paid'] for x in b['rows']}; T('пришло: оплата покупателя и сданное точкой', (g['9101'], g['n:ТТ Очікувана'], g['9104']), (400, 800, None)); T('пришло считает и того, кого не ждали', (float(b['came']), b['came_n']), (1205.0, 3))
T('ожидалось не меняется, осталось без пришедших', (b['total'], round(float(b['left']), 2)), (a['total'], round(float(a['total']) - 449.5 - 900, 2)))
one(f"update public.cash_ops set cancelled_at = now() where counterparty_id = 9101 and op_at >= {at(0, 0)}"); T('отменённый ордер снова ждём', next(x['paid'] for x in E(desk=D2, day=T0)['rows'] if x['key'] == '9101'), None)
one(f"insert into app_private.cash_wait(desk_id,op_at,direction,kind,amount,counterparty_id,entered_by_name) values ('{D2}',{at(0)},'in','buyer',449.5,9101,'x')"); T('внесён на сайте и ждёт один-эс: уже пришёл', next(x['paid'] for x in E(desk=D2, day=T0)['rows'] if x['key'] == '9101'), 449.5)
# права
T('без права на журнал кассы — отказ', err(E('a9', desk=D2, day=T0)), 'not_allowed'); T('чужая касса — отказ', err(E('a7', desk=D2 if json.loads(sql(f"select to_jsonb(app_private.desk_ok('{D2}'))", 'a7')) is False else D1, day=T0)), 'not_allowed'); T('аноним — отказ', 'permission denied' in str(sql("select public.cash_expect('{}')", None, 'anon')), True)
T('касса без истории: пусто, без ошибки', (lambda r: (r['n'], r['rows']))(E('a1', desk='00000000-0000-0000-0000-00000000d003', day=T0)), (0, []))
print('ИТОГО', f'FAIL {bad}' if bad else 'PASS'); sys.exit(1 if bad else 0)
