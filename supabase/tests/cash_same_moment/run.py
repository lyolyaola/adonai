#!/usr/bin/env python3
"""Факт кассы сравнивается с остатком на минуту пересчёта; год лимитов ФОП — год дня сводки. python3 run.py <база кассы> <база сводки>. Данные выдуманные. FAIL -> код 1."""
import json, subprocess, sys
DB, DG = sys.argv[1:3]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D = {n: f'00000000-0000-0000-0000-00000000d00{n}' for n in range(1, 7)}; bad = 0
def sql(q, u=None, db=DB):
    pre = f"set role authenticated; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': 'authenticated'})}', false), set_config('request.jwt.claim.sub', '{U(u)}', false);" if u else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {db}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.strip().split('\n')[-1]
J = lambda q, u='a1': json.loads(sql(q, u) or 'null')
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{str(got)[:300]}», ждали «{want}»'))
def op(desk, amt, dir, at): return int(sql(f"insert into public.cash_ops(desk_id, op_at, direction, kind, amount, purpose) values ('{D[desk]}', {at}, '{dir}', '{'retail' if dir == 'in' else 'salary'}', {amt}, 'проба') returning id"))
def count(desk, amt, at): return J(f"select public.cash_count_save($j${json.dumps({'desk_id': D[desk], 'amount': amt})}$j$::jsonb || jsonb_build_object('at', {at}))")
off = lambda i: sql(f"update public.cash_ops set cancelled_at = now() where id = {i} returning 1")
DAY = sql("select quote_literal(((now() at time zone 'Europe/Kyiv')::date - 1)::text) || '::date'")                     # вчера: закрытый день, все времена на месте в любой час запуска
at = lambda h, d=DAY: f"(({d})::timestamp + time '{h}') at time zone 'Europe/Kyiv'"
def four(desk, u='a1', day=DAY):
    """расхождение в четырёх местах: Главная за день, Главная «последний факт», Касса, история пересчётов"""
    c = [x for x in J(f"select public.cash_closing_status({day})", u)['desks'] if x['desk_id'] == D[desk]][0]; k = [x for x in J("select public.cash_desks_list()", u) if x['id'] == D[desk]][0]
    h = J(f"select public.cash_counts_list('{D[desk]}')", u)['rows'][0]
    return [float(x['live_diff']) for x in (c['day_count'] or {'live_diff': -1e9}, c['last_count'], k['last_count'], h)]
def snap(desk): h = J(f"select public.cash_counts_list('{D[desk]}')"); return [float(h['rows'][0]['diff']), float(h['book'])]

op(4, 500, 'in', at('09:00')); op(4, 200, 'out', at('11:00'))   # касса 4: было 100 000, к 12:00 стало 100 300
c = count(4, 100300, at('12:00')); T('пересчёт записан, на его минуту сходится', [float(c['diff']), float(c['book'])], [0, 100300]); T('сошлось: во всех местах 0', four(4), [0] * 4)
op(4, 1000, 'in', at('15:00')); T('приход после пересчёта: недостачи нет', four(4), [0] * 4)
op(4, 700, 'out', at('16:00')); T('расход после пересчёта: излишка нет', four(4), [0] * 4)
op(4, 50, 'in', 'now()'); T('движение на следующий день: расхождения нет', four(4), [0] * 4)
T('снимок в истории прежний, остаток «сейчас» прежний', snap(4), [0, 100650]); T('остаток на конец дня на Главной прежний', float([x for x in J(f'select public.cash_closing_status({DAY})')['desks'] if x['desk_id'] == D[4]][0]['book']), 100600)
z = op(4, 120, 'out', at('10:00')); T('забытый расход внесли задним числом: излишек 120 виден везде', four(4), [120] * 4); T('снимок при этом не меняется', snap(4)[0], 0)
off(z); T('забытый расход отменили: снова сходится', four(4), [0] * 4)
z = op(4, 80, 'in', at('10:30')); T('забытый приход: недостача 80 видна везде', four(4), [-80] * 4); off(z)
c = count(4, 100500, at('18:00')); T('настоящая недостача 100 при втором пересчёте', [float(c['diff']), *four(4)], [-100] * 5)
op(4, 100, 'in', at('19:00')); T('приход на ту же сумму после пересчёта недостачу не прячет', four(4), [-100] * 4)
T('касса 1: пересчётов нет, ничего не выдумано', [[x for x in J(f'select public.cash_closing_status({DAY})')['desks'] if x['desk_id'] == D[1]][0]['last_count'], [x for x in J('select public.cash_desks_list()') if x['id'] == D[1]][0]['last_count']], [None, None])
# сегодня: пересчитали и сразу провели движение
count(3, 100000, "now() - interval '1 minute'"); op(3, 40, 'out', 'now()')
T('сегодня: расход через минуту после закрытия, касса закрыта и сходится', four(3, day="((now() - interval '1 minute') at time zone 'Europe/Kyiv')::date"), [0] * 4)
T('кассир видит то же, что владелец', four(4, 'a3'), four(4)); T('чужая касса кассиру не видна', sql(f"select public.cash_counts_list('{D[4]}')", 'a7')[:3], 'ERR')

# утренняя сводка: предупреждение о лимите ФОП (95 % и выше). ФОП 2 группы, лимит 2026 — 1 000 000
q = lambda s: sql(s, None, DG)
def lim(day, now): d = json.loads(q(f"select app_private.digest_data('{U('e3')}', '{day}', '{now}')")); return next((x['n'] for x in d['y'] + d['a'] if x['k'] == 'limit'), 0)
def inc(day, amt, co='2222222222'): q(f"insert into public.bank_daily(day, owner_tax_id, account, currency, direction, income, expense, amount, n, refund, counterparty) values ('{day}', '{co}', 'T2', 'UAH', 'C', {amt}, 0, {amt}, 1, false, 'проба')")
T('сводка за 30.12 утром 31.12: лимит виден', lim('2026-12-30', '2026-12-31 08:05+02'), 1)
T('сводка за 31.12 утром 1.01, лимитов 2027 ещё нет: лимит 2026 виден', lim('2026-12-31', '2027-01-01 08:05+02'), 1)
q("insert into public.tax_limits(year, grp, limit_uah) values (2027, 2, 2000000)"); T('то же, когда лимиты 2027 уже внесены', lim('2026-12-31', '2027-01-01 08:05+02'), 1)
T('сводка за 1.01 утром 2.01: новый год с нуля', lim('2027-01-01', '2027-01-02 08:05+02'), 0)
inc('2027-01-01', 1950000); T('оборот 1 января в итог 2026 не попадает и второй раз не считается', lim('2026-12-31', '2027-01-01 08:05+02'), 1); T('за 1.01 почти весь лимит 2027: предупреждение', lim('2027-01-01', '2027-01-02 08:05+02'), 1)
q("update public.tax_limits set limit_uah = 1100000 where year = 2026"); T('в 2026 до лимита далеко, январский оборот ложного предупреждения не даёт', lim('2026-12-31', '2027-01-01 08:05+02'), 0)
inc('2026-12-31', 80000); T('оборот самого 31 декабря в итог года входит', lim('2026-12-31', '2027-01-01 08:05+02'), 1)
print(f'FAIL: не прошло {bad}' if bad else 'OK'); sys.exit(1 if bad else 0)
