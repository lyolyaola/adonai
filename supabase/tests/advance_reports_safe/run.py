#!/usr/bin/env python3
"""Авансовые отчёты: одна выдача закрывается один раз. python3 run.py <база>. Данные выдуманные. FAIL -> код 1."""
import json, subprocess, sys, uuid
from concurrent.futures import ThreadPoolExecutor
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D = {n: f'00000000-0000-0000-0000-00000000d00{n}' for n in range(1, 7)}; bad = 0
IVAN, PETR = 'Перевіркін Іван', 'Інший Петро'
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.strip().split('\n')[-1]
def rpc(fn, u='a1', sch='public', role='authenticated', **p):
    o = sql(f"select {sch}.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$)", u, role); return o if o.startswith('ERR') else json.loads(o or 'null')
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{str(got)[:300]}», ждали «{want}»'))
one = lambda q: sql(q, None, None)
err = lambda r, w: isinstance(r, str) and r.startswith('ERR') and w in r
day = lambda n: one(f"select (app_private.kyiv_day(now()) - {n})::text")
T0, Y3, Y9 = day(0), day(3), day(9)
def op(amt=100, who=IVAN, desk=4, kind='accountable', dir='out', onec=None, cancelled=False, ago=9):
    return int(one(f"insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_name, purpose, onec_id, cancelled_at) values ('{D[desk]}', now() - interval '{ago} days', '{dir}', '{kind}', {amt}, '{who}', 'на господарчі', {f"'{onec}'" if onec else 'null'}, {'now()' if cancelled else 'null'}) returning id"))
def wait(amt=100, who=IVAN, desk=2):
    return int(one(f"insert into app_private.cash_wait(desk_id, op_at, direction, kind, amount, counterparty_name) values ('{D[desk]}', now() - interval '2 days', 'out', 'accountable', {amt}, '{who}') returning id"))
def raw(meta, id, data, ago=5): one(f"insert into public.onec_raw(meta, id, kind, data, doc_at) values ('Документ.{meta}', '{id}', 'doc', $j${json.dumps(data, ensure_ascii=False)}$j$, now() - interval '{ago} days')")
L = lambda s, **k: {'op_id': k.get('op'), 'wait_id': k.get('wait'), 'onec_id': k.get('onec', ''), 'doc_label': 'РКО', 'doc_amount': 100, 'spent_amount': s}
def rep(lines, amt=None, u='a1', st='posted', who=IVAN, key='new', dt=None, **k):
    p = {'status': st, 'doc_day': dt or T0, 'person_name': who, 'advance_lines': lines, 'other_lines': [{'content': 'папір', 'amount': amt if amt is not None else (sum(x['spent_amount'] for x in lines) or 10)}], **k}
    if 'id' not in p: p['key'] = str(uuid.uuid4()) if key == 'new' else key
    return rpc('advance_report_save', u, **p)
ok = lambda r: isinstance(r, dict) and r.get('ok') is True
posted = lambda: one("select count(*) || ':' || coalesce(sum(advances_total), 0) from public.advance_reports where status = 'posted'")
def refused(n, w, f): c = posted(); r = f(); T(n, (r if ok(r) else err(r, w) or r, posted() == c), (True, True))
card = lambda o: (lambda r: float(r['sum']) if isinstance(r, dict) else r)(rpc('cash_op_advance', op=o))
def opened(who=IVAN, **k): r = rpc('advance_report_open_advances', person_name=who, **k); return {x['op_id'] or 'w%s' % x['wait_id']: float(x['remaining']) for x in r} if isinstance(r, list) else r
one("set session_replication_role = replica; insert into public.user_access(user_id, area, can_view, can_edit) values ('%s','acc.reports',true,false)" % U('a3'))

# ---- остаток выдачи
a = op(100); r = rep([L(60, op=a)]); T('часть выдачи проводится, остаток 40', (ok(r), opened().get(a), card(a)), (True, 40.0, 60.0))
refused('больше остатка: отказ', 'advance_over', lambda: rep([L(40.01, op=a)]))
T('ровно остаток проводится, выдача закрыта', (ok(rep([L(40, op=a)])), a in opened(), card(a)), (True, False, 100.0))
refused('по закрытой выдаче ни копейки', 'advance_over', lambda: rep([L(0.01, op=a)]))
b = op(100); refused('две строки на одну выдачу складываются', 'advance_over', lambda: rep([L(60, op=b), L(60, op=b)]))
r = rep([L(60, op=b)]); T('свой отчёт можно перепровести на всю сумму', ok(rep([L(100, op=b)], id=r['id'])) and card(b), 100.0)
T('отмена отчёта возвращает остаток', (rpc('advance_report_delete', id=r['id']).get('mode'), opened().get(b)), ('cancelled', 100.0))
d = rep([L(500, op=b)], st='draft'); T('черновик сверх остатка записывается и ничего не закрывает', (ok(d), opened().get(b)), (True, 100.0))
refused('этот черновик не проводится', 'advance_over', lambda: rep([L(500, op=b)], id=d['id']))

# ---- уже закрыто в другом месте
c = op(100); it = one("select min(id) from public.expense_items"); q = lambda o, s: rpc('cash_advance_save', op=o, lines=[{'item': it, 'amount': s}])
T('быстрый отчёт на 70 в карточке ордера', float(q(c, 70)), 70.0); refused('быстрый отчёт считается: 31 уже много', 'advance_over', lambda: rep([L(31, op=c)])); T('а 30 можно', ok(rep([L(30, op=c)])), True)
T('быстрый отчёт сверх авансового не записывается, прежние строки на месте', (err(q(c, 71), 'advance_over'), one(f"select sum(amount) from public.cash_advance_lines where op_id = {c} and cancelled_at is null")), (True, '70.00'))
T('убрать быстрый отчёт можно', (rpc('cash_advance_save', op=c, lines=[]), one(f"select count(*) from public.cash_advance_lines where op_id = {c} and cancelled_at is null")), (0, '0'))
raw('РасходныйКассовыйОрдер', 'z1', {'Контрагент': 'Справочник.ФизическиеЛица:f1', 'Номер': '1'}); o1 = op(100, onec='z1')
raw('АвансовыйОтчет', 'ao1', {'ФизЛицо': 'Справочник.ФизическиеЛица:f1', 'Номер': '7', 'СуммаДокумента': 80, 'ТЧ.ВыданныеАвансы': [{'ДокументАванса': 'Документ.РасходныйКассовыйОрдер:z1', 'Сумма': 80}]})
refused('отчёт из один-эс считается: 21 уже много', 'advance_over', lambda: rep([L(21, op=o1)])); T('а 20 можно', ok(rep([L(20, op=o1)])) and card(o1), 100.0)
T('быстрый отчёт поверх закрытого не записывается', err(q(o1, 1), 'advance_over'), True)

# ---- несколько людей сразу
e = op(100)
with ThreadPoolExecutor(6) as ex: R = list(ex.map(lambda _: rep([L(100, op=e)]), range(6)))
T('6 отчётов сразу на одну выдачу: проведён один', (sum(map(ok, R)), sum(err(x, 'advance_over') for x in R), card(e)), (1, 5, 100.0))
e = op(100); k = str(uuid.uuid4())
with ThreadPoolExecutor(6) as ex: R = list(ex.map(lambda _: rep([L(100, op=e)], key=k), range(6)))
T('6 нажатий с одним ключом: один отчёт, отказов нет', (len({x['id'] for x in R if ok(x)}), sum(map(ok, R)), card(e)), (1, 6, 100.0))
e = op(100)
with ThreadPoolExecutor(6) as ex: R = list(ex.map(lambda i: rep([L(100, op=e)]) if i % 2 else q(e, 100), range(6)))
own = float(one(f"select coalesce(sum(amount), 0) from public.cash_advance_lines where op_id = {e} and cancelled_at is null")); T('авансовый и быстрый отчёт одновременно: закрыто ровно 100', own + card(e), 100.0)

# ---- чужое и неподходящее
f = op(100, who=PETR); refused('выдача другого человека', 'advance_person', lambda: rep([L(10, op=f)])); T('своему человеку можно', ok(rep([L(10, op=f)], who=PETR)), True)
T('имя в кассе другое, но человек тот же по один-эс', (raw('РасходныйКассовыйОрдер', 'z2', {'Контрагент': 'Справочник.ФизическиеЛица:f1'}), ok(rep([L(10, op=op(100, who='Перевіркін І.', onec='z2'))])))[1], True)
refused('отменённый ордер', 'advance_bad', lambda: rep([L(10, op=op(100, cancelled=True))])); refused('ордер не подотчётный', 'advance_bad', lambda: rep([L(10, op=op(100, kind='other_out'))]))
refused('приходный ордер', 'advance_bad', lambda: rep([L(10, op=op(100, kind='accountable_return', dir='in'))])); refused('ордера нет', 'advance_bad', lambda: rep([L(10, op=999999)]))
refused('ордер один-эс, которого нет в кассе', 'advance_bad', lambda: rep([L(10, onec='нету')]))
x4, x2 = op(100, desk=4), op(100, desk=2); refused('выдача из чужой кассы', 'not_allowed', lambda: rep([L(10, op=x4)], u='a7')); T('из своей кассы можно', ok(rep([L(10, op=x2)], u='a7')), True)
for u, n in (('a5', 'кассу только смотрит'), ('a4', 'директор')): refused(f'не проводит: {n}', 'not_allowed', lambda: rep([L(10, op=x4)], u=u))
T('отчёт без выдачи и строка без ордера проводятся, как раньше', (ok(rep([])), ok(rep([L(15)]))), (True, True))

# ---- «Ждёт 1С»
w = wait(100); r = rep([L(60, wait=w)]); T('по строке «Ждёт 1С» можно, остаток 40', (ok(r), opened().get(f'w{w}')), (True, 40.0)); refused('и там сверх остатка нельзя', 'advance_over', lambda: rep([L(41, wait=w)]))
raw('РасходныйКассовыйОрдер', 'z3', {'Контрагент': 'Справочник.ФизическиеЛица:f1'}); o3 = op(100, desk=2, onec='z3'); one(f"update app_private.cash_wait set op_id = {o3} where id = {w}")
T('ордер пришёл из один-эс: отчёт остался на нём', (opened().get(o3), card(o3)), (40.0, 60.0)); refused('повторно на всю сумму нельзя', 'advance_over', lambda: rep([L(100, op=o3)]))
w2 = wait(100); one(f"update app_private.cash_wait set cancelled_at = now() where id = {w2}"); refused('отменённая строка «Ждёт 1С»', 'advance_bad', lambda: rep([L(10, wait=w2)]))

# ---- «Подотчётные лица»
one("set session_replication_role = replica; delete from public.advance_reports; delete from public.cash_ops; delete from app_private.cash_wait; delete from public.cash_advance_lines; delete from public.onec_raw where meta like 'Документ.%'")
s = op(100); r = rep([L(100, op=s)], dt=T0); people = lambda **k: [(x['name'], float(x['issued']), float(x['reported']), float(x['closing'])) for x in rpc('report_accountable', **k)['people']]
T('ордер внесён на сайте: человек один, долг закрыт', people(), [(IVAN, 100.0, 100.0, 0.0)])
rep([L(100, op=s)], dt=Y9, id=r['id']); T('дату отчёта перенесли на 9 дней назад: отчёт считается тем днём', (one(f"select app_private.kyiv_day(doc_at)::text from public.advance_reports where id = {r['id']}"), people(**{'from': Y3})), (Y9, []))
at = one(f"select doc_at::text from public.advance_reports where id = {r['id']}"); rep([L(100, op=s)], dt=Y9, id=r['id']); T('дату не меняли: время прежнее', one(f"select doc_at::text from public.advance_reports where id = {r['id']}"), at)
T('два человека в отчёте не сливаются', (ok(rep([L(50, op=op(50, who=PETR))], who=PETR)), sorted(x[0] for x in people())), (True, sorted([IVAN, PETR])))
T('внутренние функции закрыты для сайта', [err(sql(f"select app_private.{q}", 'a1'), 'permission denied') for q in ("adv_line_op('{}')", "adv_used(1, null, null, null)", "adv_check('[]', '', '', null)")], [True] * 3)
T('без входа ничего не отдаёт', [err(rpc(f, None, role='anon'), 'permission denied') for f in ('advance_report_save', 'advance_report_open_advances', 'advance_report_delete')], [True] * 3)
print('итог:', 'есть FAIL' if bad else 'всё прошло'); sys.exit(bool(bad))
