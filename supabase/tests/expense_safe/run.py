#!/usr/bin/env python3
"""Универсальный расход: дата, повтор, чужая касса, права, отмена; порядок Главной книги. python3 run.py <база>. Данные выдуманные. FAIL -> код 1."""
import json, subprocess, sys, uuid
from concurrent.futures import ThreadPoolExecutor
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D = {n: f'00000000-0000-0000-0000-00000000d00{n}' for n in range(1, 7)}; bad = 0
def sql(q, u=None, role='authenticated', pre=''):
    if role: pre += f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);"
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.strip().split('\n')[-1]
def rpc(fn, u, safe=False, **p):   # safe: как на сайте Supabase, правка без условия запрещена
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$)", u, pre="load 'safeupdate';" if safe else ''); return o if o.startswith('ERR') else json.loads(o or 'null')
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
one = lambda q: sql(q, None, None)
err = lambda r, w: isinstance(r, str) and r.startswith('ERR') and w in r
day = lambda n: one(f"select (app_private.kyiv_day(now()) - {n})::text")
T0, Y1, Y9, F1 = day(0), day(1), day(9), day(-1)
def doc(amt=100, desk=4, dt=None, u='a1', st='posted', key='new', debit=None, lines=None, **k):
    p = {'doc_day': dt or T0, 'status': st, 'default_dept': 'Роздріб', 'comment': 'проверка', 'rko_lines': [{'desk_id': D[d], 'amount': a, 'receiver': 'Майстер', 'op_kind': 'other_out'} for d, a in (lines or [(desk, amt)])],
         'cost_lines': [{'item': 'Ремонт', 'amount': debit if debit is not None else sum(a for _, a in (lines or [(desk, amt)]))}], **k}
    if key: p['key'] = str(uuid.uuid4()) if key == 'new' else key
    return rpc('expense_doc_save', u, **{a: b for a, b in p.items() if b is not None})
ops = lambda no: one(f"select count(*) filter (where cancelled_at is null) || ':' || coalesce(sum(amount) filter (where cancelled_at is null), 0) || ':' || count(*) from public.cash_ops where purpose like '{no}%'")
cnt = lambda: one("select (select count(*) from public.expense_docs) || ':' || (select count(*) from public.cash_ops) || ':' || (select count(*) from public.fixed_assets) || ':' || (select count(*) from public.cash_ops where cancelled_at is null)")
def refused(n, w, f): c = cnt(); r = f(); T(n, (err(r, w), cnt() == c), (True, True)) if not (err(r, w) and cnt() == c) else T(n, True, True)

one(f"""set session_replication_role = replica;
insert into auth.users(id, email) select ('{U('')}' || x)::uuid, x || '@test' from unnest(array['a8','a9','b0']) x;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values ('{U('a8')}','member','Каса четверта','active','a8@test','{{cash}}',false), ('{U('a9')}','member','Заявки','active','a9@test','{{payments}}',false), ('{U('b0')}','member','Без прав','active','b0@test','{{}}',false);
insert into public.user_access(user_id, area, can_view, can_edit) select ('{U('')}' || u)::uuid, a, true, true from (values ('a8','cash.journal'),('a9','spend.all')) z(u, a);
insert into public.user_scope(user_id, kind, ref) values ('{U('a8')}','desk','{D[4]}'),('{U('a8')}','company','*'),('{U('a9')}','desk','*');
insert into public.cash_desks(id, name, currency, balance, balance_at, active) values ('{D[6]}','Каса закрита','UAH',0,'2026-01-01',false)""")

# ---- дата
a = doc(100, dt=Y9); T('РКО датой документа, не сегодняшней', isinstance(a, dict) and one(f"select app_private.kyiv_day(op_at) || ':' || direction || ':' || kind || ':' || amount || ':' || acc from public.cash_ops where purpose like '{a['doc_no']}%'"), f'{Y9}:out:other_out:100.00:mgmt')
T('у РКО кто получил, за что, кто внёс и номер документа', one(f"select counterparty_name || '|' || comment || '|' || entered_by_name || '|' || (purpose like '%Роздріб%') from public.cash_ops where purpose like '{a['doc_no']}%'"), f"Майстер|Расходный документ {a['doc_no']}|Власниця|true")
b = doc(50); T('сегодняшний документ: РКО сегодня и не в будущем', one(f"select (app_private.kyiv_day(op_at) = '{T0}' and op_at <= now())::text from public.cash_ops where purpose like '{b['doc_no']}%'"), 'true')
refused('будущий день не проводится', 'bad_time', lambda: doc(dt=F1)); refused('день раньше 2020 года не проводится', 'bad_time', lambda: doc(dt='2019-12-31'))
bal = lambda n=4: float(one(f"select app_private.cash_balance('{D[n]}')")); b0 = bal(); doc(25); T('остаток кассы уменьшился ровно на сумму', round(b0 - bal(), 2), 25.0)

# ---- повтор
k = str(uuid.uuid4()); r1 = doc(110, key=k); r2 = doc(110, key=k); T('то же нажатие ещё раз: тот же документ, один РКО', (r1['id'] == r2.get('id'), r2.get('repeat'), ops(r1['doc_no'])) if isinstance(r2, dict) else r2, (True, True, '1:110.00:1'))
r3 = doc(120, key=k); T('повтор с другой суммой правит тот же документ, прежний РКО отменён', (r3.get('id') == r1['id'], ops(r1['doc_no'])) if isinstance(r3, dict) else r3, (True, '1:120.00:2'))
k = str(uuid.uuid4()); c = int(cnt().split(':')[0])
with ThreadPoolExecutor(6) as ex: R = list(ex.map(lambda _: doc(130, key=k), range(6)))
T('6 нажатий сразу: один документ и один РКО', (len({x['id'] for x in R if isinstance(x, dict)}), len([x for x in R if isinstance(x, str)]), int(cnt().split(':')[0]) - c, one("select count(*) from public.cash_ops where amount = 130")), (1, 0, 1, '1'))
refused('без ключа новый документ не создаётся', 'need_key', lambda: doc(key=None)); refused('чужой ключ не отдаёт чужой документ', 'not_found', lambda: doc(130, key=k, u='a3'))
k = str(uuid.uuid4()); refused('отказ ничего не оставляет', 'bad_desk', lambda: doc(desk=6, key=k)); r = doc(41, key=k); T('после отказа то же окно с исправленной кассой проводится', isinstance(r, dict) and ops(r['doc_no']), '1:41.00:1')

# ---- касса и права
refused('чужая касса: отказ, ничего не записано', 'not_allowed', lambda: doc(desk=1, u='a8')); T('своя касса: можно', isinstance(doc(11, desk=4, u='a8'), dict), True)
refused('касса, которую ведёт один-эс: отказ', 'desk_1c', lambda: doc(desk=2)); refused('закрытая касса: отказ', 'bad_desk', lambda: doc(desk=6))
T('касса с переходом: после дня перехода можно', isinstance(doc(12, desk=1), dict), True); refused('касса с переходом: день до перехода остаётся за один-эс', 'desk_1c', lambda: doc(12, desk=1, dt=day(20)))
refused('две строки, вторая в чужую кассу: не записано ничего', 'not_allowed', lambda: doc(u='a8', lines=[(4, 10), (1, 20)]))
for u, n in (('a5', 'кассу только смотрит'), ('a9', 'есть только заявки'), ('a4', 'директор'), ('b0', 'нет прав')): refused(f'не проводит: {n}', 'not_allowed', lambda: doc(u=u))
refused('черновик тоже не пишет тот, кто только смотрит', 'not_allowed', lambda: doc(u='a5', st='draft'))
own = lambda u: (lambda r: [x['name'] for x in r['desks']] if isinstance(r, dict) else r)(rpc_refs(u)); rpc_refs = lambda u: (lambda o: o if o.startswith('ERR') else json.loads(o))(sql('select public.expense_doc_refs()', u))
T('в форме только свои открытые кассы', own('a8'), ['Каса нова']); T('владелец видит все открытые кассы', sorted(own('a1')), sorted(['Каса Захід', 'Каса нова', 'Каса Північ', 'Каса Схід', 'Каса Центр']))
T('кнопка «Новый расход» только у того, кто меняет кассу', [rpc_refs(u)['can_edit'] for u in ('a1', 'a3', 'a5', 'a9')], [True, True, False, False])

# ---- суммы, перепроведение, отмена
refused('касса и вкладки не сошлись: без согласия не проводится', 'diff', lambda: doc(100, debit=90)); x = doc(100, debit=90, diff_ok=True); T('с согласием проводится, разница записана', isinstance(x, dict) and float(x['doc']['diff_total']), 10.0)
T('копейка тоже разница', err(doc(100, debit=99.99), 'diff'), True); T('черновик с разницей сохраняется и кассу не трогает', (lambda d: isinstance(d, dict) and ops(d['doc_no']))(doc(100, debit=90, st='draft')), '0:0:0')
d = doc(70, st='draft'); e = doc(70, id=d['id'], key=None); T('черновик проводится по номеру, ключ не нужен', isinstance(e, dict) and ops(d['doc_no']), '1:70.00:1')
e = doc(75, id=d['id'], key=None, dt=Y1); T('перепроведение: старый РКО отменён с причиной, новый другим днём', (ops(d['doc_no']), one(f"select cancel_reason || '|' || cancelled_by_name from public.cash_ops where purpose like '{d['doc_no']}%' and cancelled_at is not null"), one(f"select app_private.kyiv_day(op_at) from public.cash_ops where purpose like '{d['doc_no']}%' and cancelled_at is null")), ('1:75.00:2', f"Перепроведение {d['doc_no']}|Власниця", Y1))
f = doc(33, desk=3); refused('чужой документ не перепроводится', 'not_allowed', lambda: doc(1, desk=4, u='a8', id=f['id'], key=None)); refused('чужой документ не отменяется', 'not_allowed', lambda: rpc('expense_doc_cancel', 'a8', id=f['id']))
refused('кто только смотрит, не отменяет', 'not_allowed', lambda: rpc('expense_doc_cancel', 'a5', id=f['id']))
g = doc(500, debit=0, asset_lines=[{'name': 'Холодильник', 'cost': 500, 'useful_months': 10}], cost_lines=[]); T('оборудование: в реестре одно, 50 в месяц', one(f"select count(*) || ':' || min(monthly_depr) || ':' || bool_and(active) from public.fixed_assets where expense_doc_id = {g['id']}") if isinstance(g, dict) else g, '1:50.00:true')
b0 = bal(); T('отмена: касса вернулась, оборудование снято', (rpc('expense_doc_cancel', 'a1', id=g['id']), round(bal() - b0, 2), ops(g['doc_no']), one(f"select bool_or(active) from public.fixed_assets where expense_doc_id = {g['id']}")), ({'ok': True}, 500.0, '0:0:1', 'f'))
s = one('select md5(string_agg(q::text, \'\' order by id)) from public.cash_ops q'); n = one('select count(*) from public.audit_log'); T('повторная отмена ничего не меняет', (rpc('expense_doc_cancel', 'a1', id=g['id']), one('select md5(string_agg(q::text, \'\' order by id)) from public.cash_ops q') == s, one('select count(*) from public.audit_log') == n), ({'ok': True}, True, True))
refused('отменённый документ заново не проводится', 'cancelled', lambda: doc(500, id=g['id'], key=None))
o = one(f"select id from public.cash_ops where purpose like '{e['doc_no']}%' and cancelled_at is null"); sql(f"select public.cash_op_cancel({o}, 'руками')", 'a1'); T('РКО уже отменён в кассе: документ всё равно отменяется', (rpc('expense_doc_cancel', 'a1', id=e['id']), one(f"select cancel_reason from public.cash_ops where id = {o}")), ({'ok': True}, 'руками'))
T('ключи с сайта не видны', [err(sql('select count(*) from app_private.expense_doc_key', 'a1'), 'permission denied'), err(sql('select count(*) from app_private.expense_doc_key', None, 'anon'), 'permission denied')], [True, True])

# ---- как на рабочем сайте: правка без условия запрещена
T('запрет правки без условия включён', err(sql('update app_private.gl_state set pos = pos', None, None, "load 'safeupdate';"), 'WHERE clause'), True)
z = doc(17, u='a1'); T('проведение и отмена под запретом работают', (lambda r: isinstance(r, dict) and rpc('expense_doc_cancel', 'a1', True, id=r['id']))(rpc('expense_doc_save', 'a1', True, key=str(uuid.uuid4()), doc_day=T0, status='posted', rko_lines=[{'desk_id': D[4], 'amount': 5}], cost_lines=[{'amount': 5}])), {'ok': True})
one("insert into app_private.gl_state(one) values (true) on conflict do nothing; update app_private.gl_state set pos = null, seq_from = null where one")
q = rpc('gl_seq_restore', 'a1', True, **{'from': Y9}); T('Главная книга: восстановление порядка запускается', (isinstance(q, dict), one("select (pos is not null) || ':' || run_from || ':' || run_by from app_private.gl_state")), (True, f'true:{Y9}:Власниця'))
T('второй запуск ждёт первый', err(rpc('gl_seq_restore', 'a1', True, **{'from': Y9}), 'seq_busy'), True); one("update app_private.gl_state set pos = null, seq_from = null where one")
T('без права на правила книгу не трогают', err(rpc('gl_seq_restore', 'a3', True, **{'from': Y9}), 'forbidden'), True)
T('пересчёт книги под запретом', (sql('select app_private.gl_lines_rebuild()', None, None, "load 'safeupdate';").startswith('ERR'), one('select seq_from is not null from app_private.gl_state')), (False, 't')); one('update app_private.gl_state set seq_from = null where one')
tr = one("select c.relnamespace::regnamespace || '.' || c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgfoid = 'app_private.gl_dirty_trg()'::regprocedure and not t.tgisinternal and t.tgtype & 1 = 0 and t.tgtype & 8 = 8 order by c.relname limit 1")
T(f'смена правил проводок помечает книгу, а не падает ({tr})', (sql(f"delete from {tr} where false", None, None, "load 'safeupdate';"), one('select seq_from is not null from app_private.gl_state')), ('', 't'))
print(f"{'FAIL' if bad else 'OK'}: не прошло {bad}"); sys.exit(1 if bad else 0)
