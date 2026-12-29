#!/usr/bin/env python3
"""«Восстановить последовательность»: запуск, дубли, остатки, закрытые даты, повтор, правка во время пересчёта. python3 run.py <база> [old|start]. Данные выдуманные. FAIL -> код 1."""
import json, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
DB, OLD = sys.argv[1], sys.argv[2:] in (['old'], ['start']); U = lambda x: '00000000-0000-0000-0000-0000000000' + x; bad = 0
def sql(q, u=None, pre=''):
    if u: pre += f"set role authenticated; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': 'authenticated'})}', false), set_config('request.jwt.claim.sub', '{U(u)}', false);"
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.strip().split('\n')[-1]
def rpc(fn, u, p):   # как на сайте Supabase: правка без условия запрещена
    o = sql(f"select public.{fn}($j${json.dumps(p)}$j$)", u, "load 'safeupdate';"); return o if o.startswith('ERR') else json.loads(o or 'null')
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{str(got)[:300]}», ждали «{want}»'))
err = lambda r, w: isinstance(r, str) and r.startswith('ERR') and w in r
state = lambda: sql("select (pos is not null)::text || ':' || coalesce(seq_from::text, '-') from app_private.gl_state")
def run(ticks=60):   # заходы по расписанию
    for i in range(ticks):
        r = sql("select app_private.gl_lines_cron()" if OLD else 'call app_private.gl_seq_run()')
        if r.startswith('ERR'): return r
        if state().startswith('false'): return i + 1
    return 'не закончился'
day = lambda n: sql(f"select (current_date - {n})::text")
MIN = sql('select min(d) from app_private.gl_lines'); F = day(400)
# проводки заново из документов, отдельно от проверяемого кода
BANK = "select t.id::text k, app_private.dmy(t.source_dat_od) d, l.dt, l.ct, l.amount from public.bank_transactions t cross join lateral app_private.gl_tx_lines(t) l where t.acc = 'both' and l.dt is not null and l.ct is not null and l.amount is not null"
CASH = "select o.id::text, (o.op_at at time zone 'Europe/Kyiv')::date, l.dt, l.ct, l.amount from public.cash_ops o cross join lateral app_private.gl_op_lines(o) l where o.acc = 'both' and l.dt is not null and l.ct is not null and l.amount is not null"
HAVE = "select coalesce(tx_id::text, op_id::text), d, dt, ct, amount from app_private.gl_lines"
off = lambda w='true': sql(f"with a as ({BANK} union all {CASH}), b as ({HAVE}) select (select count(*) from (select * from a where {w} except all select * from b where {w}) x) || ':' || (select count(*) from (select * from b where {w} except all select * from a where {w}) x)")   # не хватает : лишние
snap = lambda w='true': sql(f"select md5(string_agg(g::text, '|' order by id)) from app_private.gl_lines g where {w}")
bank = lambda: sql("""select string_agg(x, ' ' order by x) from (select 'расхождение ' || c.tax_id || ' ' || y.y x from public.bank_companies c cross join generate_series(2019, 2030) y(y) where
  (select coalesce(sum(case when direction = 'C' then amount else -amount end), 0) from public.bank_transactions t where t.owner_tax_id = c.tax_id and t.acc = 'both' and extract(year from app_private.dmy(source_dat_od)) = y.y)
  <> (select coalesce(sum(case when dt = '311' then amount else 0 end - case when ct = '311' then amount else 0 end), 0) from app_private.gl_lines g where g.company_id = c.id and g.tx_id is not null and extract(year from g.d) = y.y)) z""")   # счёт 311 против выписки, по годам
kassa = lambda: sql("select (select sum(case when direction = 'in' then amount else -amount end) from public.cash_ops where acc = 'both' and cancelled_at is null) = (select sum(case when dt = '301' then amount else 0 end - case when ct = '301' then amount else 0 end) from app_private.gl_lines)")
osv = lambda: (lambda r: r if isinstance(r, str) else (round(sum(float(x['cd']) - float(x['cc']) for x in r['rows'] if x['is_top']), 2), round(sum(float(x['td']) - float(x['tc']) for x in r['rows'] if x['is_top']), 2)))(rpc('report_gl', 'a1', {'from': F, 'to': day(0)}))
acts = lambda a: sql(f"select count(*) from public.audit_log where section = 'system' and action = '{a}'")

T('исходно проводки равны документам', (off(), bank(), kassa()), ('0:0', '', 't'))
# ---- запуск
T('без права на правила: отказ', err(rpc('gl_seq_restore', 'a3', {'from': F}), 'forbidden'), True)
T('без даты не запускается', (err(rpc('gl_seq_restore', 'a1', {}), 'bad_from'), state()), (True, 'false:-')); sql('update app_private.gl_state set pos = null, run_from = null where one')
T('будущая дата не принимается', (err(rpc('gl_seq_restore', 'a1', {'from': day(-1)}), 'bad_from'), state()), (True, 'false:-')); sql('update app_private.gl_state set pos = null, run_from = null where one')
n0 = int(acts('seq_start'))
with ThreadPoolExecutor(6) as ex: R = list(ex.map(lambda _: rpc('gl_seq_restore', 'a1', {'from': F}), range(6)))
T('шесть нажатий сразу: запущен один раз, остальным «уже идёт»', (len([x for x in R if isinstance(x, dict)]), len([x for x in R if err(x, 'seq_busy')]), int(acts('seq_start')) - n0), (1, 5, 1))
q = json.loads(sql('select public.gl_seq_status()', 'a1') or '{}'); T('состояние: идёт, с какой даты и кто запустил', (q.get('running'), q.get('run_from'), q.get('run_by')), (True, F, 'Власниця'))
s = snap(); k = run(); T('целая книга: пересчёт закончился и ничего не переписал', (isinstance(k, int), snap() == s), (True, True))

# ---- испорченная книга
def spoil():   # пропали, двойные, чужие, старое правило
    sql(f"""delete from app_private.gl_lines where tx_id in (select id from public.bank_transactions where bank_ref in ('r11','r22','r1401'));
    insert into app_private.gl_lines(tx_id, company_id, d, dt, ct, amount, note) select tx_id, company_id, d, dt, ct, amount, note from app_private.gl_lines where tx_id in (select id from public.bank_transactions where bank_ref in ('r33','r44','r1433'));
    insert into app_private.gl_lines(op_id, company_id, d, dt, ct, amount, note) select op_id, company_id, d, dt, ct, amount, note from app_private.gl_lines where op_id in (select id from public.cash_ops where purpose in ('gl5','gl1405'));
    insert into app_private.gl_lines(tx_id, d, dt, ct, amount) values (gen_random_uuid(), current_date - 3, '311', '361', 5); insert into app_private.gl_lines(op_id, d, dt, ct, amount) values (987654321, current_date - 3, '301', '361', 5);
    update app_private.gl_lines set ct = '40' where tx_id in (select id from public.bank_transactions where bank_ref in ('r4','r8','r1404'));
    update app_private.gl_lines set ct = '631' where op_id in (select id from public.cash_ops where purpose in ('gl2','gl4','gl1402'));
    update app_private.gl_state set seq_from = '{F}' where one""")
spoil(); a0, old, oldb = off(f"d < '{F}'"), snap(f"d < '{F}' and op_id is not null"), snap(f"d < '{F}' and tx_id is not null"); good = snap(f"d >= '{F}' and tx_id in (select id from public.bank_transactions where bank_ref in ('r100','r101'))"); T('книга испорчена нарочно', off() != '0:0' and a0 != '0:0', True)
n0 = int(acts('seq_done')); r = rpc('gl_seq_restore', 'a1', {'from': F}); k = run(); T('пересчёт с даты закончился', isinstance(k, int), True)
T('с этой даты: пропусков, дублей и лишних нет', off(f"d >= '{F}'"), '0:0'); T('банк до даты не тронут ни на строку', snap(f"d < '{F}' and tx_id is not null"), oldb)
T('касса до даты не тронута ни на строку', snap(f"d < '{F}' and op_id is not null"), old); T('верные проводки не переписывались', snap(f"d >= '{F}' and tx_id in (select id from public.bank_transactions where bank_ref in ('r100','r101'))") == good, True)
T('отметка «нарушена» снята, в журнале одно окончание', (state(), int(acts('seq_done')) - n0), ('false:-', 1)); T('в журнале, сколько документов исправлено', sql("select new_data ->> 'n' from public.audit_log where action = 'seq_done' order by id desc limit 1"), '9')
s = snap(); r = rpc('gl_seq_restore', 'a1', {'from': F}); k = run(); T('повторный запуск ничего не меняет', (isinstance(k, int), snap() == s, sql("select new_data ->> 'n' from public.audit_log where action = 'seq_done' order by id desc limit 1")), (True, True, '0'))
sql(f"update app_private.gl_state set seq_from = '{MIN}' where one"); r = rpc('gl_seq_restore', 'a1', {'from': F}); k = run(); T('пересчёт не с начала нарушения: отметка остаётся', state(), f'false:{MIN}')
r = rpc('gl_seq_restore', 'a1', {'from': MIN}); k = run(); T('с самого начала: вся книга равна документам', (off(), state()), ('0:0', 'false:-')); T('остатки: счёт банка равен выписке по годам, касса равна ордерам, дебет равен кредиту', (bank(), kassa(), osv()), ('', 't', (0.0, 0.0)))

# ---- правка во время пересчёта: кусок ещё не записан, а человек меняет документ
def race(step, change, wait=1.2):
    rpc('gl_seq_restore', 'a1', {'from': MIN}); sql(step) if step else None
    call = 'app_private.gl_lines_cron()' if OLD else 'app_private.gl_seq_step()'
    with ThreadPoolExecutor(2) as ex:
        a = ex.submit(sql, f'begin; select {call}; select pg_sleep(2.5); commit'); time.sleep(wait); b = ex.submit(sql, change); x = a.result(), b.result()
    k = run(); return [e for e in x if e.startswith('ERR')], isinstance(k, int), off()
RULE = "update app_private.gl_lines set dt = '312' where dt = '311'; update app_private.gl_lines set ct = '685' where op_id is not null and ct = '361'"   # пересчёту есть что переписать
first = sql("select id from public.bank_transactions where acc = 'both' order by id limit 1"); op = sql("select min(id) from public.cash_ops where acc = 'both'")
T('банк: правка платежа во время пересчёта, двойных проводок нет', race(RULE, f"update public.bank_transactions set amount = 77, amount_uah = 77 where id = '{first}'"), ([], True, '0:0'))
OPS = "update app_private.gl_lines set ct = '685' where op_id is not null and ct = '361'; update app_private.gl_state set " + ("pos = 'ffffffff-ffff-ffff-ffff-ffffffffffff'" if OLD else 'op_pos = -1') + ' where one'
T('касса: правка ордера во время пересчёта, двойных проводок нет', race(OPS, f"update public.cash_ops set amount = 88 where id = {op}"), ([], True, '0:0'))
T('касса: отмена ордера во время пересчёта, его проводок нет', race(OPS, f"update public.cash_ops set cancelled_at = now(), cancel_reason = 'т' where id = {op}"), ([], True, '0:0'))
if OLD: sql(f"update app_private.gl_state set pos = null, seq_from = null where one")

# ---- правила сменили посреди пересчёта
sql('update app_private.gl_state set pos = null, seq_from = null, run_from = null where one'); rpc('gl_seq_restore', 'a1', {'from': MIN}); sql(f"update app_private.gl_state set pos = (select id from public.bank_transactions order by id offset 2000 limit 1) where one")
r = rpc('gl_rule_set', 'a1', {'key': 'buyers', 'acc': '377'}); k = run(); T('правило сменили посреди пересчёта: вся книга по новому правилу', (isinstance(r, dict) or r, off(), state()), (True, '0:0', 'false:-'))
if not OLD:
    # ---- куски, доля, обрыв
    rpc('gl_seq_restore', 'a1', {'from': MIN}); P = []
    for _ in range(30):
        sql('call app_private.gl_seq_run(0)'); q = json.loads(sql('select public.gl_seq_status()', 'a1'));
        if not q['running']: break
        P.append(q['pct'])
    T('доля растёт от 0 до 100 и после окончания пропадает', (P == sorted(P) and 0 < P[0] < 40 and P[-1] <= 99 and len(P) >= 8, q['pct']), (True, None)); T('обрыв между кусками ничего не ломает', off(), '0:0')
    with ThreadPoolExecutor(1) as ex:
        rpc('gl_seq_restore', 'a1', {'from': MIN}); a = ex.submit(sql, "begin; select app_private.gl_lock(); select pg_sleep(2); commit"); time.sleep(.7); t0 = time.time(); b = sql('select app_private.gl_seq_step()'); T('кто-то записывает документ: пересчёт отступает, а не держит его', (b, time.time() - t0 < 1), ('busy', True)); a.result()
    run(); T('пересчёт сам не запускается', (sql('select app_private.gl_seq_step()'), state()), ('idle', 'false:-'))
    T('с сайта пересчёт напрямую не вызвать', [err(sql(q, 'a1'), 'permission denied') for q in ('select app_private.gl_seq_step()', 'call app_private.gl_seq_run()', "select app_private.gl_fix_tx('{}', null)", "select app_private.gl_fix_op('{}', null)", 'select app_private.gl_lock()')], [True] * 5)
    T('под запретом правки без условия весь заход проходит', (lambda r: (isinstance(r, dict), sql('call app_private.gl_seq_run()', None, "load 'safeupdate';"), state()))(rpc('gl_seq_restore', 'a1', {'from': F})), (True, '', 'false:-'))
T('пометка книги под запретом', (sql('select app_private.gl_lines_rebuild()', None, "load 'safeupdate';").startswith('ERR'), sql('select seq_from is not null from app_private.gl_state')), (False, 't')); sql('update app_private.gl_state set seq_from = null where one')
T('смена правила помечает книгу, а не падает', (isinstance(rpc('gl_rule_set', 'a1', {'key': 'buyers', 'acc': '361'}), dict), state()), (True, f'false:{MIN}'))
print(f"{'FAIL' if bad else 'OK'}: не прошло {bad}"); sys.exit(1 if bad else 0)
