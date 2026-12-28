#!/usr/bin/env python3
"""FOP-CASH-001: наличные чеки в обороте ФОП: запись, замена, пересечения, права, лимит во всех местах, откат. Данные вымышлены."""
import datetime as dt, os, sys; from qalib import *
H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; D = sys.argv[1] if len(sys.argv) > 1 else 'fopcash'
MIG, BACK = R + '/migrations/20261228200000_fop_cash.sql', R + '/ops/fop_cash/rollback.sql'
clone(D, sys.argv[2] if len(sys.argv) > 2 else 'tpl')
q = lambda s: psql(D, s); has = lambda: q("select to_regclass('public.fop_cash') is not null") == 't'
sig = "select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
if has(): load(D, BACK)
clean = q(sig); load(D, '/qa/tests/seed_stand.sql'); load(D, H + '/seed.sql')
C = lambda n: '00000000-0000-0000-0000-00000000c00' + str(n)
today = dt.date.fromisoformat(q("select (now() at time zone 'Europe/Kyiv')::date")); Y = today.year; day = lambda m, d: dt.date(Y, m, d).isoformat()
def js1(o):
    if o[:3] == 'ERR': sys.exit('БЛОКЕР: ' + o)
    return json.loads(o)
lim = lambda u='a1': {r['code'][-1]: r for r in js1(as_user(D, u, 'select public.app_tax_limits(null)'))['rows']}
home = lambda: js1(as_user(D, 'a1', 'select app_private.home_issues()')); brief = lambda: js1(as_user(D, 'a1', 'select app_private.morning_brief()'))
hl = lambda: sorted((i['title'], i['meta']) for i in home()['issues'] if i['key'].startswith('tax_limit'))
def walk(o, k):
    if isinstance(o, dict): return o[k] if k in o else next((r for v in o.values() if (r := walk(v, k)) is not None), None)
    if isinstance(o, list): return next((r for v in o if (r := walk(v, k)) is not None), None)
b0, h0, m0 = {k: r['v'] for k, r in lim().items()}, hl(), walk(brief(), 'tax_limits')
load(D, MIG); load(D, MIG); T('миграция ставится дважды', has(), True)
L = lim(); T('пока ничего не загружено, оборот у всех прежний', [{k: r['v'] for k, r in L.items()} == b0, hl() == h0, walk(brief(), 'tax_limits') == m0], [True] * 3)
T('без чеков: наличные — пусто, а не ноль', [L['3']['cash'], L['3']['bank'] == L['3']['v']], [None, True])
want = [f'{Y}-{m:02d}' for m in range(1, today.month + 1)]
T('видно, за какие месяцы чеков нет; у кого нет терминала — не спрашиваем', [L['3']['miss'], L['5']['miss']], [want, None])

def save(u, co, a, b, pts, check=False): return rpc(D, u, 'fop_cash_save', {'company': C(co), 'from': a, 'to': b, 'points': [dict(zip(('p', 'sale', 'ret', 'n', 'nr'), x)) for x in pts], 'check': check})
def keep(u, co, a, b, pts, check=False):   # запись с фиксацией
    p = json.dumps({'company': C(co), 'from': a, 'to': b, 'points': [dict(zip(('p', 'sale', 'ret', 'n', 'nr'), x)) for x in pts], 'check': check}, ensure_ascii=False)
    o = q(f"select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': 'authenticated'})}', false), set_config('request.jwt.claim.sub', '{U(u)}', false); set role authenticated; select public.fop_cash_save($j${p}$j$::jsonb)"); return o if o[:3] == 'ERR' else json.loads(o.split('\n')[-1])
err = lambda o, w: isinstance(o, str) and w in o
A = ('Магазин «Мікс», Каса 1', 3590000, 1097000, 5, 2); B = ('Лавка, Каса 2', 100050, 0, 3, 0)
e31 = min(dt.date(Y, 1, 31), today).isoformat()

# 1. Права
T('без права на организации и директор не пишут', [err(save('b1', 3, day(1, 1), e31, [A]), 'not_allowed'), err(save('c3', 3, day(1, 1), e31, [A]), 'not_allowed'), err(save('b2', 4, day(1, 1), e31, [A]), 'not_allowed')], [True] * 3)
T('бухгалтер со своей организацией может', save('b2', 3, day(1, 1), e31, [A]).get('ok') if isinstance(save('b2', 3, day(1, 1), e31, [A]), dict) else save('b2', 3, day(1, 1), e31, [A]), True)
q(f"update public.app_users set is_director = true where user_id = '{U('b2')}'"); T('директор только смотрит', err(save('b2', 3, day(1, 1), e31, [A]), 'not_allowed'), True); q(f"update public.app_users set is_director = false where user_id = '{U('b2')}'")
T('мимо функции таблицу не изменить', [as_user(D, 'a1', "delete from public.fop_cash where true")[:3], as_user(D, 'a1', f"insert into public.fop_cash(load_id, company_id, point, d_from, d_to, sale) values (gen_random_uuid(), '{C(3)}', 'x', '{day(1,1)}', '{day(1,1)}', 1)")[:3], as_user(D, None, 'select count(*) from public.fop_cash')[:3]], ['ERR'] * 3)

# 2. Запись и лимит
T('проверка ничего не пишет', [keep('a1', 3, day(1, 1), e31, [A, B], True), q('select count(*) from public.fop_cash')], [{'ok': True, 'old': 0}, '0'])
r1 = keep('a1', 3, day(1, 1), e31, [A, B]); L = lim(); add = 35900 - 10970 + 1000.50
T('оборот = банк + чеки − возвраты', [round(L['3']['v'] - b0['3'], 2), L['3']['cash'], L['3']['bank'] == b0['3']], [add, add, True])
T('другие ФОП не изменились', [L['4']['v'] == b0['4'], L['5']['v'] == b0['5']], [True, True])
T('загружен январь: он больше не в списке пропусков', L['3']['miss'], want[1:]); T('дни наличных видны', [L['3']['cash_from'], L['3']['cash_to']], [day(1, 1), e31])
T('тот же файл второй раз не удваивает', [keep('a1', 3, day(1, 1), e31, [A, B]), lim()['3']['cash']], [{'ok': True, 'same': True}, add])
T('запись в журнале регистрации', q("select new_data->>'note' from public.audit_log where tbl = 'fop_cash' order by id desc limit 1"), f"Наличные чеки: ФОП Приклад Ольга Іванівна, 01.01.{Y}–{e31[8:]}.{e31[5:7]}.{Y}, {add:.2f} ₴, точек 2")

# 3. Замена и пересечения
A2 = (' магазин  "Мікс", каса 1', 4000000, 0, 6, 0)
T('та же точка с другими кавычками узнаётся и заменяется', [keep('a1', 3, day(1, 1), e31, [A2])['old'], lim()['3']['cash'], q("select count(*) from public.fop_cash where void_why = 'replaced'")], [1, 41000.5, '1'])
if today >= dt.date(Y, 1, 20):
    T('край периода задевает загруженный: отказ и понятно какой', err(save('a1', 3, day(1, 10), day(2, 5) if today >= dt.date(Y, 2, 5) else today.isoformat(), [A2]), f'overlap 01.01–{e31[8:]}.{e31[5:7]}') or today < dt.date(Y, 2, 5), True)
    T('кусок внутри загруженного месяца: тоже отказ', err(save('a1', 3, day(1, 5), day(1, 6), [A2]), 'overlap'), True)
T('другая точка за те же дни добавляется', [keep('a1', 3, day(1, 5), day(1, 6), [('Нова, Каса 1', 100, 0, 1, 0)])['old'], lim()['3']['cash']], [0, 41001.5])
T('этот же отчёт другому ФОП не записать', err(save('a1', 4, day(1, 1), e31, [A2]), 'other_fop'), True)
T('одно название у двух ФОП с разными суммами — можно', save('a1', 4, day(1, 1), e31, [('Лавка, Каса 2', 777, 0, 1, 0)])['ok'], True)

# 4. Неверные данные
bad = lambda *a: err(save('a1', 3, *a), 'bad_')
T('кривые периоды', [bad(day(1, 2), day(1, 1), [A]), bad(f'{Y-1}-12-20', day(1, 5), [A]), bad((today).isoformat(), (today + dt.timedelta(1)).isoformat(), [A]), bad(f'{Y-1}-01-01', f'{Y-1}-02-01', [A]), bad(None, None, [A])], [True] * 5)
T('кривые точки', [bad(day(1, 1), e31, x) for x in ([], [('', 1, 0, 1, 0)], [('X', -1, 0, 1, 0)], [A, A], [('X', 10**12, 0, 1, 0)])], [True] * 5)

# 5. Те же цифры везде
keep('a1', 4, day(1, 1), e31, [('Центр, Каса 1', 6000000, 0, 10, 0)]); p4 = lim()['4']['pct']
T('ФОП у лимита: 96 % по банку и чекам вместе', p4, 96.0); T('Главная считает так же', ('Лимит ФОП Приклад Олег Петрович — 96.0%', '96.0%') in hl(), True)
T('утренний экран считает так же', [(x['name'], x['pct'], x['ytd']) for x in walk(brief(), 'tax_limits')], [('ФОП Приклад Олег Петрович', 96.0, 960000)])
dg = json.loads(q(f"select app_private.digest_data('{U('a1')}', '{today}', now())")); T('письма считают так же', [x['n'] for x in dg['attention' if 'attention' in dg else 'a'] if x['k'] == 'limit'] if ('attention' in dg or 'a' in dg) else '"k": "limit", "n": 1' in json.dumps(dg), [1] if ('attention' in dg or 'a' in dg) else True)
T('график на главной берёт те же строки', [r['cash'] for r in js1(as_user(D, 'a1', "select public.app_chart_query('{\"dataset\":\"limits\"}'::jsonb)"))['rows'] if r['code'][-1] == '4'], [60000.0])

# 6. Взнос этой же выручки на счёт
op = lambda d, s, w, crf='14360570': q(f"""insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, amount_uah, source_dat_od, source_osnd, source_aut_cntr_nam, source_aut_cntr_crf, source_aut_cntr_acc, imported_at, last_seen_at)
 values (gen_random_uuid(), '00000000-0000-0000-0000-00000000e004', '3000000004', 'UA000000000000000000000000004', 'UAH', gen_random_uuid()::text, '1', 'C', {s}, {s}, '{d}', '{w}', 'Каса', '{crf}', 'UA990000000000000000000000001', now(), now()); select app_private.bank_daily_rebuild()""")
op(f'05.01.{Y}', 5000, 'Внесення готівкової виручки'); op(f'05.01.{Y}', 300, 'Оплата за товар згідно накладної'); L = lim()['4']
T('взнос выручки вычтен из банка, обычная оплата осталась', [L['v'], L['bank'], L['cash'], L['dup']], [960300, 900300, 60000, 5000])
T('Главная вычитает так же', ('Лимит ФОП Приклад Олег Петрович — 96.0%', '96.0%') in hl(), True)
op(f'06.01.{Y}', 40, 'cmps: 65 ,Виручка Кiльк тр 1шт. Вiдшк 40.00грн.'); T('оплаты картой за взнос не принимаются', lim()['4']['dup'], 5000)

# 7. Окно
o = rpc(D, 'a1', 'fop_cash_open', {}); T('окно: загруженные отчёты и точки', [len([x for x in o['loads'] if x['co'] == C(3)]), sorted({x['p'] for x in o['points'] if x['co'] == C(3)}), o['edit']], [3, ['лавка, каса 2', 'магазин мікс, каса 1', 'нова, каса 1'], True])
T('сколько точек платили картой по месяцам', o['terms']['3000000003'][f'{Y}-01'], 2)
o2 = rpc(D, 'b2', 'fop_cash_open', {}); T('бухгалтер видит только свои организации', [sorted({r['code'][-1] for r in o2['lim']['rows']}), {x['co'] for x in o2['loads']} == {C(3)}], [['3', '5'], True])
T('без банка окно закрыто', [err(rpc(D, 'c1', 'fop_cash_open', {}), 'not_allowed'), as_user(D, 'c1', 'select count(*) from public.fop_cash')], [True, '0'])
T('смотрит без права загружать', rpc(D, 'b1', 'fop_cash_open', {})['edit'], False)

# 8. Убрать
ld = r1 and q(f"select load_id from public.fop_cash where void_at is null and company_id = '{C(4)}'"); T('чужому не убрать', err(rpc(D, 'b2', 'fop_cash_del', {'id': ld}), 'not_allowed'), True)
q(f"select set_config('request.jwt.claims', '{json.dumps({'sub': U('a1'), 'role': 'authenticated'})}', false), set_config('request.jwt.claim.sub', '{U('a1')}', false); select public.fop_cash_del(jsonb_build_object('id', '{ld}'))")
L = lim()['4']; T('убрали: оборот как по банку, строка осталась помеченной', [L['cash'], L['v'], L['dup'], q(f"select void_why from public.fop_cash where load_id = '{ld}'")], [None, 905340, None, 'removed'])
T('убранный отчёт можно загрузить снова', keep('a1', 4, day(1, 1), e31, [('Центр, Каса 1', 6000000, 0, 10, 0)])['old'], 0)

# 9. Откат
load(D, BACK); T('откат: функции и права как были', q(sig) == clean, True); T('лимит снова только по банку', {k: r['v'] for k, r in lim().items()}['3'] == b0['3'], True)
load(D, MIG); T('после отката ставится снова', q('select count(*) from public.fop_cash'), '0')
done()
