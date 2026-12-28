#!/usr/bin/env python3
"""FOP-FEE-001: комиссия банка в обороте ФОП: берётся из выписки, видна отдельно, одинакова везде, чужое не видно, откат. Данные вымышлены."""
import datetime as dt, os, sys; from qalib import *
H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; D = sys.argv[1] if len(sys.argv) > 1 else 'fopfee'
CASH, MIG, BACK = R + '/migrations/20261228200000_fop_cash.sql', R + '/migrations/20261228210000_fop_fee.sql', R + '/ops/fop_fee/rollback.sql'
clone(D, sys.argv[2] if len(sys.argv) > 2 else 'tpl'); q = lambda s: psql(D, s)
sig = "select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||p.prosrc||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') z"
load(D, CASH); load(D, BACK); clean = q(sig); load(D, '/qa/tests/seed_stand.sql'); load(D, H + '/seed.sql')
C = lambda n: '00000000-0000-0000-0000-00000000c00' + str(n); today = dt.date.fromisoformat(q("select (now() at time zone 'Europe/Kyiv')::date")); Y = today.year
def js1(o):
    if o[:3] == 'ERR': sys.exit('БЛОКЕР: ' + o)
    return json.loads(o)
lim = lambda u='a1': {r['code'][-1]: r for r in js1(as_user(D, u, 'select public.app_tax_limits(null)'))['rows']}
def walk(o, k):
    if isinstance(o, dict): return o[k] if k in o else next((r for v in o.values() if (r := walk(v, k)) is not None), None)
    if isinstance(o, list): return next((r for v in o if (r := walk(v, k)) is not None), None)
b0 = lim(); load(D, MIG); load(D, MIG); L = lim(); n3 = (today - dt.date(Y, 1, 1)).days // 10 + 1; f3 = round(1.30 * n3 + 0.65, 2)
T('комиссия сложена из выписки до копейки', [L['3']['fee'], L['4']['fee']], [f3, 1.0])
T('оборот = банк + комиссия, банк прежний', [round(L['3']['v'] - b0['3']['v'], 2), L['3']['bank'] == b0['3']['bank'], round(L['4']['v'] - b0['4']['v'], 2)], [f3, True, 1.0])
T('нет оплат картой: комиссии нет, оборот прежний', [L['5']['fee'], L['5']['fee_miss'], L['5']['v'] == b0['5']['v']], [None, None, True]); T('пока у всех оплат комиссия указана', [L['3']['fee_miss'], L['4']['fee_miss']], [None, None])

op = lambda n, s, w, who='Розрахунки з еквайрингу', d='C', day=None: q(f"""insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, amount_uah, source_dat_od, source_osnd, source_aut_cntr_nam, source_aut_cntr_crf, source_aut_cntr_acc, imported_at, last_seen_at)
 values (gen_random_uuid(), '00000000-0000-0000-0000-00000000e00{n}', '300000000{n}', 'UA00000000000000000000000000{n}', 'UAH', gen_random_uuid()::text, '1', '{d}', {s}, {s}, '{day or f'05.01.{Y}'}', '{w}', '{who}', '14360570', 'UA990000000000000000000000001', now(), now()); select app_private.bank_daily_rebuild()""")
op(4, 500, 'Оплата за терміналом без розшифровки'); L = lim()['4']; T('комиссии в выписке нет: не прикидываем, помечаем', [L['fee'], L['fee_miss'], L['v']], [1.0, 1, 900501.0 + (b0['4']['v'] - 900000)])
op(4, 95, 'cmps: 14    ,Центр Кiльк тр 3шт. Вiдшк 100.00грн. Бон 0.00грн. Ком бан 2.50грн. Повер./Ком.банка. (5.00) грн.'); T('строка с возвратом: берётся только комиссия, возврат остаётся вычтенным', [lim()['4']['fee'], lim()['4']['fee_miss']], [3.5, 1])
op(4, 10, 'cmps: 14,Центр Кільк тр 1шт. Відшк 10,00 грн. Ком бан 0,13 грн.'); T('украинские буквы и запятая', lim()['4']['fee'], 3.63)
op(4, 50, 'cmps: 14 ,Центр Кiльк тр 1шт. Вiдшк 50.00грн. Ком бан 9.00грн.', d='D'); op(4, 50, 'cmps: 14 ,Центр Кiльк тр 1шт. Вiдшк 50.00грн. Ком бан 9.00грн.', day=f'31.12.{Y-1}'); op(4, 40, 'Комісія за обслуговування рахунку, ком бан 7.00грн', who='Банк')
T('расход, прошлый год и обычная комиссия за счёт не берутся', [lim()['4']['fee'], js1(as_user(D, 'a1', f'select public.app_tax_limits({Y-1})'))['rows'] and {r['code'][-1]: r for r in js1(as_user(D, 'a1', f'select public.app_tax_limits({Y-1})'))['rows']}['4']['fee']], [3.63, 9.0])

p = json.dumps({'company': C(4), 'from': f'{Y}-01-01', 'to': f'{Y}-01-01', 'points': [{'p': 'Центр, Каса 1', 'sale': 6000000, 'ret': 0, 'n': 1, 'nr': 0}]}, ensure_ascii=False)
q(f"select set_config('request.jwt.claims', '{json.dumps({'sub': U('a1'), 'role': 'authenticated'})}', false), set_config('request.jwt.claim.sub', '{U('a1')}', false); set role authenticated; select public.fop_cash_save($j${p}$j$::jsonb)")
L = lim()['4']; T('банк + комиссия + чеки = оборот', [L['cash'], round(L['bank'] + L['fee'] + L['cash'], 2) == L['v']], [60000, True]); v, pct = L['v'], L['pct']
h = js1(as_user(D, 'a1', 'select app_private.home_issues()')); T('Главная считает так же', [i['meta'] for i in h['issues'] if i['key'].startswith('tax_limit') and 'Олег' in i['title']], [f'{pct:.1f}%'])
T('утренний экран считает так же', [x['ytd'] for x in walk(js1(as_user(D, 'a1', 'select app_private.morning_brief()')), 'tax_limits') if 'Олег' in x['name']], [v])
T('письма (без входа) считают так же', q(f"select sum(amount) from app_private.fop_income('{Y}-01-01', '{today}') where owner_tax_id = '3000000004'"), f'{v:.2f}')
T('бухгалтер видит только свои организации', [sorted(lim('b2')), lim('b2')['3']['fee'], as_user(D, 'b2', f"select string_agg(code, ',') from app_private.fop_fee('{Y}-01-01', '{today}')")], [['3', '5'], f3, '3000000003'])
T('без банка комиссию не узнать', as_user(D, 'c1', f"select count(*) from app_private.fop_fee('{Y}-01-01', '{today}')"), '0'); T('без входа функция закрыта', q("select has_function_privilege('anon', 'app_private.fop_fee(date,date)', 'execute')"), 'f')
load(D, BACK); T('откат: функции и права как в v245', q(sig) == clean, True); T('после отката оборот без комиссии, чеки на месте', [lim()['4']['v'] == round(v - 3.63, 2), lim()['4']['cash']], [True, 60000]); load(D, MIG); T('ставится снова', lim()['4']['v'], v)
done()
