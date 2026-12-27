"""«Затраты» быстрее: старый и новый расчёт на одних выдуманных данных (объём как в рабочей базе) дают одно и то же до копейки.
Запуск на стенде adonai-qa: положить вместо tests/findings_db.py. База стенда уже с миграцией; старый текст ставит откат."""
import sys, time, hashlib; sys.path.insert(0, '/qa/tests')
from qalib import *
import os.path
D, C = 'qa_costs', '/code/supabase'
MIG, RB = f'{C}/migrations/20261227_report_costs_fast.sql', f'{C}/ops/report_costs_fast/rollback.sql'
clone(D); load(D, '/qa/tests/seed_stand.sql')
c1, c2, d1, d2 = [f"'00000000-0000-0000-0000-00000000{x}'" for x in ('c001', 'c002', 'd001', 'd002')]
o = psql(D, f"""set session_replication_role = replica;
insert into public.expense_items(id, name_ru, name_uk, name_en, grp, in_costs, active, sort) overriding system value select g, 'Стаття '||g, 'Стаття '||g, 'Item '||g, case when g<5 then 'Помещения' when g<9 then 'Персонал и налоги' else 'Прочие расходы' end, g<>10, g<>9, g from generate_series(1,12) g on conflict do nothing;
insert into public.cash_desks(id, name, currency, balance, active, company_id) values ('00000000-0000-0000-0000-00000000d003','Каса Тест-3','UAH',0,true,null);
insert into public.counterparties(id, code, name, kind) overriding system value select 20000+g, (40000000+g)::text, 'Контрагент '||g, case when g%180=0 then 'own' when g%2=0 then 'supplier' else 'buyer' end from generate_series(1,3700) g;
insert into public.item_rules(key, item_id) select 'cp:'||(20000+g*7), (select id from public.expense_items order by id offset g % (select count(*) from public.expense_items) limit 1) from generate_series(1,65) g on conflict do nothing;
insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, counterparty_id, company_id, purpose, doc_no, entered_by_name, item_id, cancelled_at, acc) overriding system value
 select 100000+g, (array[{d1},{d2},'00000000-0000-0000-0000-00000000d003'])[1+g%3]::uuid, timestamptz '2026-01-01 00:10+02' + g * interval '25 minutes' + g*interval '1 second', case when g%4=0 then 'in' else 'out' end,
  case when g%4=0 then 'buyer' else (array['supplier','supplier','salary','other_out','accountable'])[1+g%5] end, round((g*37%90000)/7.0+1,2), case when g%11=0 then null else 20000+g%3700 end,
  case g%3 when 0 then {c1}::uuid when 1 then {c2}::uuid end, 'Призначення '||g, 100000+g, 'Тест', case when g%23=0 then (select min(id) from public.expense_items) end, case when g%97=0 then now() end, case when g%5=0 then 'mgmt' else 'both' end from generate_series(1,20500) g;
insert into public.bank_connections(id, name, provider, token_secret_name, owner_tax_id, account, company_id) select ('00000000-0000-0000-0000-0000000be00'||g)::uuid, 'Рахунок '||g, 'privatbank', 't'||g, case g when 1 then '11111111' else '22222222' end, 'UA00000000000000000000000000'||g, case g when 1 then {c1}::uuid else {c2}::uuid end from generate_series(1,2) g;
insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, amount_uah, source_aut_cntr_crf, source_aut_cntr_acc, source_aut_cntr_nam, source_num_doc, source_dat_od, source_osnd, counterparty_id, doc_no, acc)
 select md5('t'||g)::uuid, ('00000000-0000-0000-0000-0000000be00'||(1+g%2))::uuid, case g%2 when 0 then '11111111' else '22222222' end, 'UA00000000000000000000000000'||(1+g%2), 'UAH', 'R'||g, '1', case when g%3=0 then 'D' else 'C' end, round((g*53%70000)/9.0+1,2), round((g*53%70000)/9.0+1,2),
  case when g%50=0 then '22222222' when g%60=0 then '14360570' else (40000000+g%3700)::text end, case when g%60=0 then 'UA0000000000000'||'3570'||'00000000' else 'UA1' end, 'Контрагент', g::text, to_char(date '2025-06-01' + (g%570), 'DD.MM.YYYY'),
  case when g%41=0 then 'Видача готівки' when g%60=0 then 'Комісія за послуги' else 'Оплата за товар '||g end, case when g%13=0 then null else 20000+g%3700 end, 500000+g, case when g%6=0 then 'mgmt' else 'both' end from generate_series(1,45000) g;
insert into public.bank_tx_items(tx_id, item_id) select md5('t'||(g*30))::uuid, (select max(id) from public.expense_items) from generate_series(1,600) g;
insert into public.cash_advance_lines(op_id, report_at, amount, item_id, note) select id, op_at + interval '1 day', amount/2, (select min(id) from public.expense_items), 'Аванс' from public.cash_ops where kind='accountable' limit 700;
insert into public.user_access(user_id, area, can_view) select ('00000000-0000-0000-0000-0000000000'||u)::uuid, 'acc.reports', true from unnest(array['c1','c2','f1']) u on conflict do nothing;
insert into auth.sessions(id, user_id) select ('00000000-0000-4000-8000-0000000000'||u)::uuid, ('00000000-0000-0000-0000-0000000000'||u)::uuid from unnest(array['a1','c1','c2','c3','f1']) u;
set session_replication_role = origin; analyze;""")
if o: sys.exit('БЛОКЕР: данные: ' + o[:400])
body = lambda: psql(D, "select md5(prosrc) from pg_proc where oid='app_private.report_costs(jsonb)'::regprocedure")
acl = lambda: psql(D, "select proacl::text||prosecdef||provolatile::text||proconfig::text||proowner::regrole from pg_proc where oid='app_private.report_costs(jsonb)'::regprocedure")
Y = {'from': '2026-01-01', 'to': '2026-12-27'}; M = {'from': '2026-11-01', 'to': '2026-11-30'}
ids = json.loads(psql(D, 'select json_agg(id::text order by id) from public.expense_items')); grps = json.loads(psql(D, 'select json_agg(distinct grp) from public.expense_items'))
P = [Y, M, {'from': '2025-06-01', 'to': '2026-12-27'}, {**Y, 'acc': 'both'}, {**Y, 'acc': 'mgmt'}] + [{**Y, 'company': x.strip("'")} for x in (c1, c2)] + [{**Y, 'desk': x.strip("'")} for x in (d1, d2, "00000000-0000-0000-0000-00000000d003")] \
  + [{**Y, 'month': '2026-11', 'item': i} for i in ['all', 'none', 'noncost'] + ['g:' + g for g in grps] + ids] + [{'from': '2026-11-10', 'to': '2026-11-13', 'item': i} for i in ['all', 'none', 'noncost']]
USERS = ['a1', 'c1', 'c2', 'f1', 'c3']
def norm(r, p):
    if isinstance(r, dict): r['cells'] = sorted(r['cells'], key=S); return r
    if isinstance(r, list) and len(r) < 500: return sorted(r, key=S)
    if isinstance(r, list): k = min(x['at'] for x in r); return sorted((x for x in r if x['at'] > k), key=S)   # на границе 500 строк порядок при равном времени не задан
    return r
S = lambda v: json.dumps(v, ensure_ascii=False, sort_keys=True)
def rpc(db, u, fn, p):   # с живым сеансом, как на сайте: иначе проверка прав дешевле настоящей
    c = json.dumps({'sub': U(u), 'role': 'authenticated', 'session_id': '00000000-0000-4000-8000-0000000000' + u})
    o = psql(db, f"begin; select set_config('request.jwt.claims', '{c}', true), set_config('request.jwt.claim.sub', '{U(u)}', true); set local role authenticated;\nselect public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$::jsonb); rollback;")
    return o if o.startswith('ERR') else json.loads(o.split('\n', 1)[1] if '\n' in o else 'null')
def snap():
    t = time.time(); r = {(u, i): norm(rpc(D, u, 'report_costs', p), p) for u in USERS for i, p in enumerate(P)}; return r, time.time() - t
def sec(p, u='a1'):
    v = []
    for _ in range(3): t = time.time(); rpc(D, u, 'report_costs', p); v.append(time.time() - t)
    return round(sorted(v)[1], 2)
if os.path.exists(MIG):
    new_md5, new_acl = body(), acl(); NEW, _ = snap(); tn = sec(Y), sec(M)
    print('INFO | откат: ' + (psql(D, '', '-f', RB) or 'применён'))
    T('откат вернул проверенный рабочий текст функции', body(), '1e89720311c1b13caefa13c0a758a14d')
    OLD, _ = snap(); to = sec(Y), sec(M)
    n0 = OLD[('a1', 0)]; print(f"INFO | за год: клеток {len(n0['cells'])}, документов {sum(c['n'] for c in n0['cells'])}, сумма {round(sum(c['sum'] for c in n0['cells']), 2)}; год было {to[0]} с, стало {tn[0]} с; месяц {to[1]} → {tn[1]} с")
    T('данные не пустые: документов за год больше 15 000', sum(c['n'] for c in n0['cells']) > 15000, True)
    for u in USERS:
        bad = [P[i] for i in range(len(P)) if S(NEW[(u, i)]) != S(OLD[(u, i)])]
        T(f'{u}: {len(P)} отборов (год, месяц, организация, касса, учёт, статьи, документы) — старый и новый расчёт одинаковы', bad, [])
    T('без права на отчёты — отказ, как и было', ['not_allowed' in S(NEW[('c3', 0)]), 'not_allowed' in S(OLD[('c3', 0)])], [True, True])
    T('у ограниченного человека сумма меньше, чем у владельца', sum(c['n'] for c in NEW[('c1', 0)]['cells']) < sum(c['n'] for c in n0['cells']), True)
    T('чужая касса ограниченному не видна', NEW[('c1', 8)].get('cells'), [])
    T('год считается хотя бы втрое быстрее', tn[0] * 3 < to[0], True)
    T('миграция после отката ставится снова и даёт тот же текст', [psql(D, '', '-f', MIG), body()], ['', new_md5])
    T('права и владелец функции прежние', acl(), new_acl)
    T('повторный запуск миграции ничего не ломает: отказ, текст цел', ['ERR' in psql(D, '', '-f', MIG), body()], [True, new_md5])
else:
    b = psql(D, "select encode(convert_to(prosrc,'UTF8'),'hex') from pg_proc where oid='app_private.report_costs(jsonb)'::regprocedure"); os.makedirs('/out/screens', exist_ok=True); open('/out/screens/old_body.hex', 'w').write(b)
    print('INFO | md5', body(), 'год', sec(Y), 'месяц', sec(M)); T('снято', len(b) > 1000, True)
done()
