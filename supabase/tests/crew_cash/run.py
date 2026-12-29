#!/usr/bin/env python3
"""«Экипажи»: выдача грузчикам и отмена по правилам кассы. python3 run.py <база>. Данные выдуманные. FAIL -> код 1."""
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
T0, Y1, Y2 = day(0), day(1), day(2)
cnt = lambda: one("select (select count(*) from public.cash_ops) || ':' || (select count(*) from public.cash_ops where cancelled_at is null) || ':' || (select count(*) from public.crew_days where paid_at is not null)")
def refused(n, w, f): c = cnt(); r = f(); T(n, (err(r, w), cnt() == c), (True, True))
one(f"""set session_replication_role = replica;
insert into auth.users(id, email) select ('{U('')}' || x)::uuid, x || '@test' from unnest(array['a8','a9','b0']) x;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values ('{U('a8')}','member','Каса четверта','active','a8@test','{{cash}}',false), ('{U('a9')}','member','Заявки','active','a9@test','{{payments}}',false), ('{U('b0')}','member','Без прав','active','b0@test','{{}}',false);
insert into public.user_access(user_id, area, can_view, can_edit) select ('{U('')}' || u)::uuid, a, true, true from (values ('a8','cash.journal'),('a9','spend.all')) z(u, a);
insert into public.user_scope(user_id, kind, ref) values ('{U('a8')}','desk','{D[4]}'),('{U('a8')}','company','*'),('{U('a9')}','desk','*');
insert into public.cash_desks(id, name, currency, balance, balance_at, active) values ('{D[6]}','Каса закрита','UAH',0,'2026-01-01',false)""")
one("delete from public.crews"); one("insert into public.crews(sort_order, driver_name, default_loader_name) values (1,'Водій Один','Вантажник Один'),(2,'Водій Два','Вантажник Два'),(3,'Водій Три','')")
C = one("select string_agg(id::text, ',' order by sort_order) from public.crews").split(',')
def line(n, d=None, pay=600, u='a1', **k): r = rpc('crew_day_save', u, crew_id=int(C[n - 1]), day=d or T0, loader_pay=pay, route_name='Північ', **k); return r['id'] if isinstance(r, dict) else r
pay = lambda u='a1', desk=4, **p: rpc('crew_day_pay', u, desk_id=D[desk], **p); back = lambda i, u='a1': rpc('crew_day_unpay', u, entry_id=i)
op = lambda i: one(f"select q.amount || '|' || q.kind || '|' || q.direction || '|' || q.acc || '|' || q.counterparty_name || '|' || q.comment || '|' || q.entered_by_name || '|' || (app_private.kyiv_day(q.op_at) = '{T0}' and q.op_at <= now()) from public.crew_days c join public.cash_ops q on q.id = c.cash_op_id where c.id = {i}")
bal = lambda n=4: float(one(f"select app_private.cash_balance('{D[n]}')"))

# ---- выдача
a = line(1); b0 = bal(); T('выдача одному: ответ прежний', pay(entry_id=a), {'ok': True, 'paid_sum': 600.0, 'paid_count': 1})
T('РКО как раньше: сумма, зарплата, кому, примечание, кто внёс, момент выдачи', op(a), '600.00|salary|out|mgmt|Вантажник Один|экипаж · грузчик · Північ|Власниця|true')
T('в назначении день ведомости и водитель', one(f"select purpose from public.cash_ops q join public.crew_days c on c.cash_op_id = q.id where c.id = {a}").startswith('Ведомость экипажей (' + '.'.join(reversed(T0.split('-'))) + '): грузчик Вантажник Один · водитель Водій Один · маршрут Північ'), True)
T('касса уменьшилась ровно на сумму', round(b0 - bal(), 2), 600.0)
c = cnt(); T('второе нажатие второй раз не выдаёт', (pay(entry_id=a)['paid_count'], cnt() == c), (0, True))
b, d = line(2, Y1), line(1, Y1)
with ThreadPoolExecutor(6) as ex: R = list(ex.map(lambda _: pay(day=Y1), range(6)))
T('вся ведомость, 6 нажатий сразу: каждому один раз', (sum(x['paid_count'] for x in R if isinstance(x, dict)), len([x for x in R if isinstance(x, str)]), one(f"select count(*) from public.cash_ops where purpose like 'Ведомость экипажей (' || to_char(date '{Y1}', 'DD.MM.YYYY') || '%'")), (2, 0, '2'))
e = line(3, loader_mode='self'); pay(entry_id=e); T('водитель за грузчика: кому выдано', op(e).split('|')[4], 'Водій Три (грузчик)')
T('без грузчика и нулевая сумма не выдаются', [pay(entry_id=line(3, Y1, loader_mode='none'))['paid_count'], pay(entry_id=line(3, Y2, 0, loader_name='Хтось'))['paid_count']], [0, 0])

# ---- касса и права
f, g = line(1, Y2), line(2, Y2)
refused('касса, которую ведёт один-эс: отказ, ничего не записано', 'desk_1c', lambda: pay(entry_id=f, desk=2)); refused('вся ведомость в кассу один-эс: отказ', 'desk_1c', lambda: pay(day=Y2, desk=2))
refused('закрытая касса: отказ', 'bad_desk', lambda: pay(entry_id=f, desk=6)); refused('чужая касса: отказ', 'not_allowed', lambda: pay('a8', 1, entry_id=f))
for u, n in (('a5', 'кассу только смотрит'), ('a9', 'есть только заявки'), ('a4', 'директор'), ('b0', 'нет прав')): refused(f'не выдаёт: {n}', 'not_allowed', lambda: pay(u, entry_id=f))
T('кассир своей кассы выдаёт', pay('a8', entry_id=f)['paid_count'] if isinstance(pay('a8', entry_id=g), dict) else pay('a8', entry_id=f), 1)
get = lambda u: rpc('crews_day_get', u, day=T0); T('в списке только свои открытые кассы', [x['name'] for x in get('a8')['desks']], ['Каса нова']); T('владелец видит все открытые', len(get('a1')['desks']), 5)
T('кнопка «Выдать» только у того, кто меняет кассу', [get(u)['can_pay'] for u in ('a1', 'a3', 'a8', 'a5')], [True, True, True, False])

# ---- отмена
h = line(2); pay('a1', 3, entry_id=h); refused('чужую выдачу не отменить', 'not_allowed', lambda: back(h, 'a8')); refused('кто только смотрит, не отменяет', 'not_allowed', lambda: back(h, 'a5'))
o = one(f'select cash_op_id from public.crew_days where id = {h}'); b0 = bal(3); T('отмена: деньги вернулись, причина и кто записаны, в ведомости снова «не выдано»', (back(h), round(bal(3) - b0, 2), one(f"select cancel_reason || '|' || cancelled_by_name from public.cash_ops where id = {o}"), one(f"select paid_at is null and cash_op_id is null and paid_desk_id is null from public.crew_days where id = {h}")), ({'ok': True}, 600.0, 'Отмена выдачи по ведомости экипажей|Власниця', 't'))
c = cnt(); T('вторая отмена ничего не меняет', (back(h).get('error'), cnt() == c), ('not_paid', True)); T('после отмены можно выдать снова', (pay(entry_id=h)['paid_count'], one(f"select count(*) from public.cash_ops q where q.counterparty_name = 'Вантажник Два' and q.cancelled_at is null and q.purpose like '%(' || to_char(date '{T0}', 'DD.MM.YYYY') || ')%'")), (1, '1'))
o = one(f'select cash_op_id from public.crew_days where id = {h}'); sql(f"select public.cash_op_cancel({o}, 'руками')", 'a1'); T('РКО уже отменён в кассе: выдача всё равно снимается', (back(h), one(f'select cancel_reason from public.cash_ops where id = {o}')), ({'ok': True}, 'руками'))
T('под запретом правки без условия выдача и отмена работают', (rpc('crew_day_pay', 'a1', True, desk_id=D[4], entry_id=h).get('paid_count'), rpc('crew_day_unpay', 'a1', True, entry_id=h)), (1, {'ok': True}))
T('выданную сумму в ведомости не поменять', err(rpc('crew_day_save', 'a1', crew_id=int(C[0]), day=T0, loader_pay=700), 'already_paid'), True)
print(f"{'FAIL' if bad else 'OK'}: не прошло {bad}"); sys.exit(1 if bad else 0)
