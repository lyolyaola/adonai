#!/usr/bin/env python3
"""FOP-NOTINC-001: больничные от Пенсионного фонда и вернувшиеся платежи не доход ФОП: вычитаются один раз, одинаково везде, банк не меняется, чужое не видно, откат. Данные вымышлены."""
import datetime as dt, os, sys; from qalib import *
H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; D = sys.argv[1] if len(sys.argv) > 1 else 'fopnot'
CASH, FEE = R + '/migrations/20261228200000_fop_cash.sql', R + '/migrations/20261228210000_fop_fee.sql'
MIG, BACK = R + '/migrations/20261229130000_fop_not_income.sql', R + '/ops/fop_not_income/rollback.sql'
clone(D, sys.argv[2] if len(sys.argv) > 2 else 'tpl'); q = lambda s: psql(D, s)
sig = "select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||p.prosrc||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') z"
load(D, CASH); load(D, FEE); load(D, MIG); load(D, BACK); clean = q(sig); load(D, '/qa/tests/seed_stand.sql'); load(D, H + '/seed.sql')
today = dt.date.fromisoformat(q("select (now() at time zone 'Europe/Kyiv')::date")); Y = today.year
def js1(o):
    if o[:3] == 'ERR': sys.exit('БЛОКЕР: ' + o)
    return json.loads(o)
lim = lambda u='a1', y='null': {r['code'][-1]: r for r in js1(as_user(D, u, f'select public.app_tax_limits({y})'))['rows']}
def walk(o, k):
    if isinstance(o, dict): return o[k] if k in o else next((r for v in o.values() if (r := walk(v, k)) is not None), None)
    if isinstance(o, list): return next((r for v in o if (r := walk(v, k)) is not None), None)
def op(n, s, w, who, crf, d='C', day=None):
    o = q(f"""insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, amount_uah, source_dat_od, source_osnd, source_aut_cntr_nam, source_aut_cntr_crf, source_aut_cntr_acc, imported_at, last_seen_at)
 values (gen_random_uuid(), '00000000-0000-0000-0000-00000000e00{n}', '300000000{n}', 'UA00000000000000000000000000{n}', 'UAH', gen_random_uuid()::text, '1', '{d}', {s}, {s}, '{day or f'05.01.{Y}'}', $w${w}$w$, $w${who}$w$, '{crf}', 'UA990000000000000000000000001', now(), now()); select app_private.bank_daily_rebuild()""")
    if o[:3] == 'ERR': sys.exit('БЛОКЕР: ' + o)
bank = lambda: q("select md5(string_agg(d::text, '|' order by d::text)) from public.bank_daily d"); PF, TR = ('Пенсійний Фонд України', '00032129'), ('ГУ КАЗНАЧЕЙСЬКОЇ СЛУЖБИ', '37959255')
a = lim()
op(4, 5000, 'Допомога по тимчасовій непрацездатності; заява-розрахунок №1 від 03.01', *PF); op(4, 300.25, 'AC04:Зазначений номер рахунку закритий в бухгалтерських книгах банку //(Поверн ПI реф:HSZPQ00O0YDZ00.1)', *TR)
op(5, 40.5, 'NARR: Код не вiдповiдає рахунку отримувача //(Поверн ПI реф:JBKLO00O0000UU.1)', 'КП, ПРИКЛАД', '40000001')
b, m0 = lim(), bank(); T('до правки: больничные и вернувшийся платёж попадали в доход', [round(b['4']['v'] - a['4']['v'], 2), round(b['5']['v'] - a['5']['v'], 2)], [5300.25, 40.5])
load(D, MIG); load(D, MIG); L = lim()
T('после: оборот как без этих денег', [L['4']['v'], L['5']['v'], L['4']['bank'], L['4']['pct']], [a['4']['v'], a['5']['v'], a['4']['bank'], a['4']['pct']])
T('видно, сколько не посчитано', [L['4']['sick'], L['4']['back'], L['5']['sick'], L['5']['back']], [5000, 300.25, None, 40.5])
T('у кого такого нет, всё прежнее', {k: L['3'][k] for k in b['3']} | {'sick': L['3']['sick'], 'back': L['3']['back']}, b['3'] | {'sick': None, 'back': None}); T('сводка банка по дням не изменилась', bank() == m0, True)

# Что вычитать нельзя
op(4, 100, 'Повернення платiжної iнструкцiї № 5 //(Поверн ПI реф:JBKLO00O0000AA.1)', 'ФОП Чужий', '40000002'); T('«Повернення» банк и так не считает: второй раз не вычитается', [lim()['4']['v'], lim()['4']['back']], [a['4']['v'], 300.25])
op(4, 200, 'Лікарняні за рахунок держави за травень', 'Соц.страх Приклад', '3000000004'); T('перевод больничных между своими счетами не трогаем', [lim()['4']['v'], lim()['4']['sick']], [a['4']['v'], 5000])
op(4, 70, 'Оплата за товар', 'Пенсійний Фонд України', '00032129'); op(4, 30, 'Оплата: подушка для лікарняного ліжка', 'Покупець', '40000003'); T('оплата за товар остаётся доходом, кто бы ни платил', [round(lim()['4']['v'] - a['4']['v'], 2), lim()['4']['sick']], [100, 5000])
op(4, 11, 'AC04: рахунок закритий //(Поверн ПI реф:X.1)', *TR, d='D'); op(4, 60, 'AC04: рахунок закритий //(Поверн ПI реф:X.2)', *TR, day=f'31.12.{Y-1}'); T('расход и прошлый год в этот год не идут', [lim()['4']['back'], lim('a1', Y - 1)['4']['back']], [300.25, 60])

v, pct = lim()['4']['v'], lim()['4']['pct']; h = js1(as_user(D, 'a1', 'select app_private.home_issues()'))
T('Главная считает так же', [i['meta'] for i in h['issues'] if i['key'].startswith('tax_limit') and 'Олег' in i['title']], [f'{pct:.1f}%'])
T('утренний экран считает так же', [x['ytd'] for x in walk(js1(as_user(D, 'a1', 'select app_private.morning_brief()')), 'tax_limits') if 'Олег' in x['name']], [v])
T('письма (без входа) считают так же', q(f"select sum(amount) from app_private.fop_income('{Y}-01-01', '{today}') where owner_tax_id = '3000000004'"), f'{v:.2f}')
T('бухгалтер видит только свои организации', [sorted(lim('b2')), as_user(D, 'b2', f"select string_agg(code, ',') from app_private.fop_not_income('{Y}-01-01', '{today}')")], [['3', '5'], '3000000005'])
T('без банка ничего не узнать', as_user(D, 'c1', f"select count(*) from app_private.fop_not_income('{Y}-01-01', '{today}')"), '0'); T('без входа функция закрыта', q("select has_function_privilege('anon', 'app_private.fop_not_income(date,date)', 'execute')"), 'f')
load(D, BACK); T('откат: функции и права как в v246', q(sig) == clean, True); T('после отката оборот прежний', round(lim()['4']['v'] - v, 2), 5300.25); load(D, MIG); T('ставится снова', lim()['4']['v'], v)
done()
