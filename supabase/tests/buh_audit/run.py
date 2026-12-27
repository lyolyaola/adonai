# python3 run.py <база> — BUH-AUDIT-001: «Аудит бухгалтерии» и кабинет ДПС под людьми с разными правами.
# База: копия устройства с миграциями 20261227121500, 20261227124000, 20261227124500, 20261227134000, защитой Дота 20261227134505 и 20261227134726 и 20261227160000. Люди, организации и суммы выдуманы.
import subprocess, sys, json, os
db = sys.argv[1]; bad = n = 0
def q(sql, ok=True):
    a = ['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db]
    r = subprocess.run(a if os.environ.get('PGUSER') else ['su', 'postgres', '-c', ' '.join(a)], input=sql, text=True, capture_output=True, cwd='/')
    if r.returncode and ok: raise SystemExit('БЛОКЕР: ' + r.stderr)
    return r.stdout.strip().split('\n')[-1] if not r.returncode else 'ERR ' + r.stderr.strip().split('\n')[0]
U = lambda x: f'00000000-0000-0000-0000-0000000000{x}'
def T(name, got, want=True):
    global bad, n; n += 1; ok = got == want; bad += not ok
    print(('PASS' if ok else 'FAIL') + ' | ' + name + ('' if ok else f' | {str(got)[:400]}, ждали {str(want)[:200]}'))
def rpc(u, fn, tail='', **p):
    who = f"set role authenticated; select set_config('request.jwt.claims','{{\"role\":\"authenticated\",\"sub\":\"{U(u)}\"}}',false), set_config('request.jwt.claim.sub','{U(u)}',false);" if u else 'set role anon;'
    r = q(f"{who} select public.{fn}({'' if p.get('_no') else chr(39) + json.dumps(p, ensure_ascii=False) + chr(39) + '::jsonb'}){tail}", False)
    if r.startswith('ERR'): return 'not_allowed' if 'not_allowed' in r or 'permission denied' in r else r.split('ERROR:')[-1].strip()
    return json.loads(r) if r[:1] in '{[' and not p.get('_no') else r
A, B, Z = ('10000000-0000-0000-0000-0000000000a' + i for i in '123'); K1, K2 = ('20000000-0000-0000-0000-0000000000b' + i for i in '12')
M = q("select to_char(now() at time zone 'Europe/Kyiv','YYYY-MM')"); D = q("select to_char(now() at time zone 'Europe/Kyiv','DD.MM.YYYY')"); Y = M[:4]
FULL = ['acc.ledger', 'acc.rules', 'acc.reports', 'bank.journal', 'bank.recon', 'cash.journal', 'salary.sheet', 'ref.staff', 'data.iban_full', 'data.free_text']
P = {  # человек: (права «смотрит», права «меняет», организации, кассы, прочее)
 'b1': (['bank.journal'], [], [A], [K1], {}),                              # своя организация, только банк
 'b2': (['salary.sheet'], [], [A], [], {}),                                # своя организация, только зарплата
 'b3': (FULL, ['acc.rules', 'bank.journal', 'ref.companies'], [A], [K1], {}),   # все права, но одна организация
 'b4': (FULL, ['acc.rules', 'bank.journal', 'ref.companies'], ['*'], ['*'], {}),  # полный обзор
 'b5': (FULL, [], ['*'], ['*'], {'is_director': True}),                    # директор
 'b6': (['sys.users'], ['sys.users'], ['*'], ['*'], {'is_admin': True}),   # делегированный администратор без прав на учёт
 'b7': (FULL, FULL, ['*'], ['*'], {'status': 'disabled'}),                 # доступ закрыт, а вкладка осталась открытой
 'b8': (FULL, [], ['*'], [K1], {}),                                        # все организации, одна касса
 'b9': (['acc.ledger'], [], ['*'], ['*'], {}),                             # бухгалтерия без банка
 'c1': ([], [], ['*'], ['*'], {}),                                         # ничего
 'c2': (['bank.journal'], ['bank.journal'], [A], [K1], {}),                # меняет банк, но не «Организации»
 'c3': (['acc.ledger', 'bank.journal', 'ref.staff'], [], ['*'], ['*'], {}),   # без кассы, сверок и зарплаты
}
s = "set session_replication_role = replica;\n"
def man(u, role, **k):
    k = {'status': 'active', 'is_director': False, 'is_admin': False, **k}
    return f"insert into auth.users(id,email) values ('{U(u)}','{u}@test.invalid') on conflict do nothing; insert into public.app_users(user_id,role,full_name,status,email,is_director,is_admin) values ('{U(u)}','{role}','Людина {u}','{k['status']}','{u}@test.invalid',{k['is_director']},{k['is_admin']}) on conflict (user_id) do update set role=excluded.role,status=excluded.status,is_director=excluded.is_director,is_admin=excluded.is_admin,full_name=excluded.full_name; delete from public.user_access where user_id='{U(u)}'; delete from public.user_scope where user_id='{U(u)}';\n"
s += man('a1', 'owner')
for u, (see, ed, cos, desks, x) in P.items():
    s += man(u, 'member', **x)
    for a in dict.fromkeys(see + ed): s += f"insert into public.user_access(user_id,area,can_view,can_edit) values ('{U(u)}','{a}',true,{a in ed}) on conflict do nothing;\n"
    for k, L in (('company', cos), ('desk', desks)):
        for v in L: s += f"insert into public.user_scope(user_id,kind,ref) values ('{U(u)}','{k}','{v}') on conflict do nothing;\n"
s += f"insert into public.tax_limits(year,grp,limit_uah,source) values ({Y},2,1000,'тест') on conflict do nothing;\n"
for c, tax, name, v, inc, tx, iban in ((A, '9900000011', 'ФОП Своя', 'null', 100, 11.11, 'UA110000000000000000000000001'), (B, '9900000022', 'ФОП Чужа', 'null', 7777.77, 22.22, 'UA220000000000000000000000002')):
    i = tax[-1]
    s += f"insert into public.bank_companies(id,tax_id,name,token_secret_name,tax_group,active,token_status) values ('{c}','{tax}','{name}','bt{i}',2,true,'{'работает' if c == A else 'нет токена'}') on conflict (id) do update set tax_group=2, token_status=excluded.token_status, vat_payer=null;\n"
    s += f"insert into public.bank_connections(id,name,owner_tax_id,account,company_id) values ('30000000-0000-0000-0000-0000000000c{i}','{iban}','{tax}','{iban}','{c}') on conflict do nothing;\n"
    s += f"insert into public.bank_daily(day,owner_tax_id,connection_id,account,currency,direction,counterparty,counterparty_code,income,expense,amount,max_amount,n) values (to_date('{D}','DD.MM.YYYY'),'{tax}','30000000-0000-0000-0000-0000000000c{i}','{iban}','UAH','C','Покупець','44444444',{inc},0,{inc},{inc},1);\n"
    s += f"insert into public.bank_transactions(id,connection_id,owner_tax_id,account,currency,direction,amount,amount_uah,source_dat_od,source_aut_cntr_nam,source_aut_cntr_mfo,source_osnd,doc_no,bank_ref,bank_ref_line) values ('40000000-0000-0000-0000-0000000000d{i}','30000000-0000-0000-0000-0000000000c{i}','{tax}','{iban}','UAH','D',{tx},{tx},'{D}','Казначейство','899998','Єдиний податок',{i},'BA{i}','1');\n"
    s += f"insert into public.tax_dps_checks(company_id,tax_id,tax_debt_uah,ep_status,note,checked_by_name) values ('{c}','{tax}',{'0' if c == A else '5555.55'},'2 група','Примітка {name}','Людина') on conflict (company_id) do update set tax_debt_uah=excluded.tax_debt_uah, note=excluded.note, vat_status='', source='manual';\n"
    s += f"insert into app_private.dps_ecabinet_tokens(company_id,tax_id,auth_sig_b64,connected_by_name) values ('{c}','{tax}','ПІДПИС-{i}','Людина') on conflict do nothing; update app_private.dps_ecabinet_tokens set last_error='Збій ТЕКСТ-{i}' where company_id='{c}';\n"
    s += f"insert into public.dps_budget_accounts(company_id,year,idpmnt,name_plt,budget_iban,nedoim) values ('{c}',{Y},'p{i}','Єдиний податок','UA{i*2}899998000000000000000000{i}',{'0' if c == A else '5555.55'}) on conflict do nothing; insert into public.dps_incoming(company_id,doc_id,name) select '{c}', {i}00 + g, 'Лист {name}' from generate_series(1,{'1' if c == A else '3'}) g on conflict do nothing; insert into public.dps_reports(company_id,cod_regdoc,doc_name) values ('{c}',{i},'Звіт {name}') on conflict do nothing; insert into public.dps_payer_cards(company_id,ep_text) values ('{c}','Картка {name}') on conflict do nothing;\n"
    s += f"insert into public.reconciliation_acts(company_code,company_name,agreed,diff_kop,period_from,period_to,created_by) values ('{tax}','{name}',false,{'50000' if c == A else '123456'},'{M}-01','{M}-02','{U('a1')}');\n"
    s += f"insert into public.employees(full_name,company_id) select 'Працівник '||g||'{name}', '{c}' from generate_series(1,{'1' if c == A else '4'}) g;\n"
for k, name in ((K1, 'Каса своя'), (K2, 'Каса чужа')): s += f"insert into public.cash_desks(id,name,currency,balance,active) values ('{k}','{name}','UAH',0,true) on conflict do nothing;\n"
for desk, co, m in ((K1, A, 1), (K1, B, 2), (K2, A, 4), (K2, 'null', 8)):  # по сумме единиц видно, что попало в счёт
    s += f"insert into public.cash_ops(desk_id,op_at,direction,amount,company_id,purpose,kind) select '{desk}', now(), 'in', 10, {co if co == 'null' else chr(39) + co + chr(39)}, 'аудит', 'other_in' from generate_series(1,{m});\n"
s += f"insert into public.payroll_sheets(month,status) values ('{M}-01','draft') on conflict do nothing;\n"
s += f"insert into public.buh_audit_runs(month,score,crit_cnt,run_by_name) values ('{M}',61,2,'Таємний Запуск');\n"
s += "insert into app_private.gl_state(one) values (true) on conflict do nothing; update app_private.gl_state set seq_from='2026-11-05' where one;\n"
s = 'delete from public.reconciliation_acts; delete from public.employees; delete from public.cash_ops; delete from public.payroll_sheets; delete from public.bank_daily; delete from public.bank_transactions; delete from public.buh_audit_runs;\n'.join([s[:s.index('\n') + 1], s[s.index('\n') + 1:]])
q(s)
q(f"insert into app_private.dps_global_keys(provider,api_key,synced_count,connected_by_name) values ('dps_open','ТАЄМНИЙ-КЛЮЧ',2,'Людина') on conflict do nothing; update app_private.dps_global_keys set last_error='Збій ТЕКСТ-КЛЮЧ'")
if os.environ.get('SEED_ONLY'): print('данные готовы'); sys.exit(0)
def O(u):   # до исправления этих полей не было: проверки должны показать провал, а не упасть
    r = rpc(u, 'buh_audit_overview')
    if isinstance(r, dict): r = {'full': '—', 'missing': '—', 'can_run': '—', **r}; r['counts'].setdefault('na', '—')
    return r
ids = lambda r: sorted(c['name'] for c in r['companies']) if isinstance(r, dict) else r
ck = lambda r: {c['id']: c for c in r['checks']} if isinstance(r, dict) else {}
det = lambda r, i: ck(r).get(i, {}).get('detail', '')
def clean(name, r, *marks):   # ни одного чужого слова или числа в ответе целиком
    t = json.dumps(r, ensure_ascii=False); T(name, [m for m in marks if m in t], [])
FOREIGN = ('Чужа', '9900000022', 'ТАЄМНИЙ-КЛЮЧ', 'dps_open', '7777.77', '22.22', '5555.55', '1234.56', B, 'ПІДПИС', 'Таємний Запуск')
gate = lambda how: q(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ops', 'buh_audit_gate', how + '.sql'), encoding='utf8').read())
NO = {'companies': [], 'all': False}; acc = lambda u: rpc(u, 'dps_ecabinet_access', _no=1); jacc = lambda u: (lambda x: json.loads(x) if x[:1] == '{' else x)(acc(u))
def closed(when):
    T(when + ': раздел открыт только владельцу', [rpc(u, f) for u in P for f in ('buh_audit_overview', 'buh_audit_run_save', 'dps_ecabinet_data', 'buh_audit_partners')], ['not_allowed'] * 4 * len(P))
    T(when + ': ДПС подключает и обновляет только владелец', ([u for u in P if jacc(u) != NO], len(jacc('a1')['companies']), jacc('a1')['all']), ([], 2, True))
    T(when + ': владелец видит всё', (ids(O('a1')), O('a1')['full'], len(rpc('a1', 'dps_ecabinet_data', company_id=B)['budget'])), (['ФОП Своя', 'ФОП Чужа'], True, 1))
if not os.environ.get('BEFORE'): closed('сразу после выпуска'); gate('open')
R = {u: O(u) for u in ('a1', *P)}

r = R['a1']; T('владелец: видит обе организации', ids(r), ['ФОП Своя', 'ФОП Чужа'])
T('владелец: полный аудит, есть оценка, история и запуск', (r['full'], r['missing'], isinstance(r['score'], int), len(r['runs']), r['can_run']), (True, [], True, 1, True))
T('владелец: ничего не помечено «не проверено»', [c['id'] for c in r['checks'] if c['sev'] == 'na'], [])
T('владелец: сверки, касса, люди, банк посчитаны целиком', ('2 на общую сумму 1734.56' in det(r, 'recon_diff'), 'Банк без статьи: 2 · Касса без проверки: 15.' in det(r, 'bank_cash_unclassified'), 'РНОКПП): 5 ' in det(r, 'payroll_4df')), (True, True, True))
T('подпись кабинета ДПС не отдаётся и владельцу', 'ПІДПИС' in json.dumps(r, ensure_ascii=False) + json.dumps(rpc('a1', 'dps_ecabinet_data', company_id=B), ensure_ascii=False), False)

r = R['b1']; T('только банк, одна организация: видна одна', ids(r), ['ФОП Своя']); clean('только банк: чужого нет нигде в ответе', r, *FOREIGN)
T('только банк: свои оборот и налог видны', [(c['year_inc'], c['ep_sum']) for c in r['companies']], [(100, 11.11)])
T('только банк: общей оценки, истории и запуска нет', (r['full'], r['score'], r['runs'], r['can_run']), (False, None, [], False))
T('только банк: сказано, чего не видно', r['missing'], ['companies', 'acc', 'recon', 'cash', 'salary'])
T('только банк: сверки, проводки, кадры — «не проверено», а не «в норме»', [ck(r).get(i, {}).get('sev') for i in ('recon_na', 'gl_seq_na', 'payroll_4df_na')], ['na'] * 3)
T('только банк: сбой загрузки у чужой не выдан', 'bank_tokens_ok' in ck(r) and 'Только по вашим организациям' in det(r, 'bank_tokens_ok'))
T('только банк: по кассе «нет доступа»', 'Касса без проверки: нет доступа' in det(r, 'bank_cash_unclassified') and 'Банк без статьи: 1 ' in det(r, 'bank_cash_unclassified'))
T('только банк: примечание сверки закрыто без права на комментарии', [c['dps_note'] for c in r['companies']], [None])

r = R['b2']; T('только зарплата: организаций и налогов нет', ids(r), []); clean('только зарплата: ни одной суммы и кода', r, *FOREIGN, '9900000011', '11.11', 'ФОП Своя')
T('только зарплата: свои люди и ведомости', 'РНОКПП): 1 · Неутверждённых ведомостей: не проверено, ведомость общая.' in det(r, 'payroll_4df'))
T('только зарплата: всё остальное не проверено', (sorted(c['id'] for c in r['checks'] if c['sev'] == 'na'), r['score'], r['counts']['na']), (sorted(['fop_limit_na', 'fop_tax_na', 'dps_na', 'gl_seq_na', 'recon_na', 'bank_tokens_na', 'bank_cash_na']), None, 7))

r = R['b3']; T('все права, одна организация: видна одна', ids(r), ['ФОП Своя']); clean('все права, одна организация: чужого нет', r, *FOREIGN)
T('все права, одна организация: сверка, касса и люди только свои', ('1 на общую сумму 500.00' in det(r, 'recon_diff'), 'Касса без проверки: 1.' in det(r, 'bank_cash_unclassified'), 'РНОКПП): 1 ' in det(r, 'payroll_4df')), (True, True, True))
T('все права, одна организация: оценки и запуска нет', (r['score'], r['can_run'], r['missing']), (None, False, ['companies', 'recon', 'desks'] if 'recon' in r['missing'] else ['companies', 'desks']))
T('одна организация: письма ДПС только её', r['dps_unread_cnt'], 1)
T('одна организация: общая последовательность и общая ведомость «не проверены»', ('gl_seq_na' in ck(r), 'gl_seq' in ck(r), 'ведомостей: не проверено, ведомость общая' in det(r, 'payroll_4df')), (True, False, True))
q("update app_private.gl_state set seq_from='2026-02-02' where one; insert into public.payroll_sheets(month,status) values (date '%s-01' - interval '1 month','draft') on conflict do nothing" % M)
T('одна организация: чужая последовательность и чужая ведомость ответ не меняют', [O(u) == R[u] for u in ('b1', 'b2', 'b3')], [True] * 3); T('полный обзор: те же изменения видит', ('2026-02-02' in ck(O('b4'))['gl_seq']['title'], 'ведомостей: 2.' in det(O('b4'), 'payroll_4df')), (True, True))
q("update app_private.gl_state set seq_from='2026-11-05' where one; delete from public.payroll_sheets where month < date '%s-01'" % M)
T('тексты сбоев ДПС: видит тот, у кого есть право на комментарии', [('Збій ТЕКСТ-1' in json.dumps(R[u], ensure_ascii=False), 'Збій ТЕКСТ-КЛЮЧ' in json.dumps(R[u], ensure_ascii=False)) for u in ('b3', 'b4', 'b1', 'b9', 'c3')], [(True, False), (True, True), (False, False), (False, False), (False, False)])

r = R['b4']; T('полный обзор у сотрудника: оценка как у владельца', (r['full'], r['score'] == R['a1']['score'], r['can_run'], len(r['runs'])), (True, True, True, 1))
r = R['b5']; T('директор: всё видит, запускать и менять не может', (r['full'], ids(r), r['can_run'], r['can_edit']), (True, ['ФОП Своя', 'ФОП Чужа'], False, False))
T('администратор без прав на учёт: раздел закрыт', R['b6'], 'not_allowed'); T('без прав: раздел закрыт', R['c1'], 'not_allowed'); T('закрытый доступ, старая вкладка: раздел закрыт', R['b7'], 'not_allowed')
r = R['b8']; T('одна касса из двух: аудит неполный, чужая касса не посчитана', (r['full'], r['missing'], r['score'], 'Касса без проверки: 3.' in det(r, 'bank_cash_unclassified')), (False, ['desks'], None, True))
r = R['b9']; T('бухгалтерия без банка: оборотов, лимитов и налогов нет', [(c['year_inc'], c['limit_pct'], c['ep_sum'], c['total_tax'], c['token_status']) for c in r['companies']], [(None,) * 5] * 2)
T('бухгалтерия без банка: последовательность видна, банк не проверен', ('gl_seq' in ck(r), 'fop_limit_na' in ck(r), r['score']), (True, True, None)); clean('бухгалтерия без банка: банковских сумм нет', r, '7777.77', '22.22', '11.11')
r = R['c3']; T('без кассы, сверок и зарплаты: числа закрыты', (r['missing'], 'recon_na' in ck(r), 'Касса без проверки: нет доступа' in det(r, 'bank_cash_unclassified'), 'ведомостей: нет доступа' in det(r, 'payroll_4df')), (['recon', 'cash', 'salary'], True, True, True))
T('без входа: ни одной функции', [rpc(None, f) for f in ('buh_audit_overview', 'buh_audit_run_save', 'tax_dps_check_save', 'dps_ecabinet_data', 'buh_audit_partners')] + [acc(None)], ['not_allowed'] * 6)
T('служебные функции кабинета закрыты и сотруднику, и владельцу', [rpc(u, 'dps_srv_sync_save') for u in ('a1', 'b4')] + [rpc(u, 'dps_srv_token_save') for u in ('a1', 'b4')] + [rpc(u, f) for u in ('a1', 'b4') for f in ('dps_srv_global_key_save', 'dps_srv_global_sync_save')], ['not_allowed'] * 8)
T('общий ключ ДПС не отдаётся никому, его состояние видит тот, кому открыты все организации', ([u for u in R if 'ТАЄМНИЙ' in json.dumps(R[u], ensure_ascii=False)], [u for u in R if isinstance(R[u], dict) and R[u]['dps_global_keys']]), ([], ['a1', 'b4', 'b5', 'b8', 'b9', 'c3']))
T('таблицы раздела напрямую не читаются', [q(f"set role authenticated; select set_config('request.jwt.claims','{{\"role\":\"authenticated\",\"sub\":\"{U('b4')}\"}}',false); select count(*) from {t}", False).split('ERROR:')[-1].strip()[:17] for t in ('public.tax_dps_checks', 'public.buh_audit_runs', 'public.dps_budget_accounts', 'public.dps_reports', 'public.dps_incoming', 'public.dps_payer_cards', 'app_private.dps_ecabinet_tokens')], ['permission denied'] * 7)
T('кривой месяц не роняет', [rpc('a1', 'buh_audit_overview', month=m)['month'] for m in ('2026-13', '2026-00', 'x', '')], [M] * 4)

runs = lambda: int(q('select count(*) from public.buh_audit_runs')); n0 = runs()
T('запуск при неполном обзоре отклонён', [(lambda x: 'записан' if isinstance(x, dict) else x)(rpc(u, 'buh_audit_run_save')) for u in ('b3', 'b8', 'b9', 'c3')], ['audit_partial'] * 4)
T('запуск без права отклонён', [rpc(u, 'buh_audit_run_save') for u in ('b1', 'b2', 'b5', 'b6', 'b7', 'c1')], ['not_allowed'] * 6); T('отклонённые запуски ничего не записали', runs(), n0)
r = rpc('b4', 'buh_audit_run_save'); T('полный обзор: запуск сохранён один раз', (isinstance(r, dict) and r['score'] == R['b4']['score'], runs()), (True, n0 + 1)); T('владелец: запуск сохранён', (isinstance(rpc('a1', 'buh_audit_run_save')['score'], int), runs()), (True, n0 + 2))

sv = lambda u, c, **k: rpc(u, 'tax_dps_check_save', company_id=c, **k); row = lambda c: q(f"select tax_debt_uah||'|'||source||'|'||vat_status from public.tax_dps_checks where company_id='{c}'"); vat = lambda c: q(f"select coalesce(vat_payer::text,'-') from public.bank_companies where id='{c}'")
b0 = row(B); T('сверка по чужой организации отклонена', [sv(u, B, tax_debt_uah=1, vat_status='Платник ПДВ') for u in ('b3', 'c2')], ['not_allowed'] * 2); T('чужая сверка и признак ПДВ не тронуты', (row(B), vat(B)), (b0, '-'))
T('несуществующая организация отвечает как чужая', sv('b3', '99999999-0000-0000-0000-000000000000'), 'not_allowed'); T('владелец: несуществующая организация — ошибка', sv('a1', '99999999-0000-0000-0000-000000000000'), 'bad_company')
T('директор, зарплата, администратор, закрытый: сверку не пишут', [sv(u, A) for u in ('b5', 'b2', 'b6', 'b7')], ['not_allowed'] * 4)
T('своя сверка сохраняется, источник браузер не задаёт', (sv('b3', A, tax_debt_uah=12.5, vat_status='Не платник ПДВ', source='ecabinet'), row(A), vat(A)), ({'ok': True}, '12.5|manual|Не платник ПДВ', 'false'))
T('плательщик включается, непонятный ответ признак не трогает', (sv('b3', A, vat_status='Платник ПДВ активний') and vat(A), sv('b3', A, vat_status='уточнити у бухгалтера') and vat(A)), ('true', 'true'))
T('без права на «Организации» сверка пишется, а признак ПДВ — нет', (sv('c2', A, vat_status='Не платник'), vat(A)), ({'ok': True}, 'true')); T('долг «NaN» не принимается', sv('b3', A, tax_debt_uah='NaN'), 'bad_debt')
for want, L in ((False, ['Не платник', 'не платник ПДВ', 'НЕ ПЛАТНИК ПДВ', 'Не плательщик ПДВ', 'Неплатник', 'неплательщик НДС', 'не є платником ПДВ', 'не является плательщиком', 'не зареєстрований платником ПДВ', 'нет', 'Ні', 'немає', 'відсутній у реєстрі', 'Реєстрацію платника ПДВ анульовано', 'Свідоцтво платника скасовано', 'снят с учёта плательщика', 'не активен', 'Non-VAT']),
                (True, ['Платник ПДВ', 'Платник ПДВ активний', 'Плательщик ПДВ', 'плательщик ПДВ активен', 'Так', 'да', 'є', 'Платник ПДВ, боргу немає', 'Платник, податковий борг відсутній', 'зареєстрований платником', 'Active VAT']),
                (None, ['', '   ', 'уточнити', 'перевірити дані', '01.01.2026', 'свідоцтво не анульовано', 'нетто'])):
    got = [x for x in L if q("select coalesce(app_private.dps_vat_flag('%s')::text,'null')" % x) != {True: 'true', False: 'false', None: 'null'}[want]]
    T(f'признак ПДВ из текста: {want} ({len(L)})', got, [])

dd = lambda u, **p: rpc(u, 'dps_ecabinet_data', **p); T('кабинет ДПС чужой организации закрыт', [dd(u, company_id=B) for u in ('b1', 'b3', 'c2')], ['not_allowed'] * 3)
r = dd('b3', company_id=A); T('своя: счета, отчёты, письма, карта на месте', (len(r['budget']), len(r['reports']), len(r['incoming']), r['card']['ep_text']), (1, 1, 1, 'Картка ФОП Своя')); clean('своя: в списке подключений чужих нет', r, *FOREIGN); T('список подключений без организации — только свои', [len(dd(u)['connections']) for u in ('b1', 'b3', 'a1')], [1, 1, 2])
T('кабинет: без права на комментарии нет ни названий писем, ни текста сбоя', ([m['name'] for m in dd('b1', company_id=A)['incoming']], [m['name'] for m in dd('b3', company_id=A)['incoming']], 'ТЕКСТ' in json.dumps([dd('b1', company_id=A), dd('b1')], ensure_ascii=False), 'ТЕКСТ-1' in json.dumps(dd('b3', company_id=A), ensure_ascii=False)), ([None], ['Лист ФОП Своя'], False, True))
T('бюджетный счёт: целиком только с правом на номера', ('899998' in dd('b3', company_id=A)['budget'][0]['budget_iban'], '899998' in dd('b1', company_id=A)['budget'][0]['budget_iban']), (True, False))
T('кабинет закрыт: зарплата, администратор, закрытый, без прав', [dd(u, company_id=A) for u in ('b2', 'b6', 'b7', 'c1')], ['not_allowed'] * 4); T('чужой код организации текстом не роняет базу', dd('b3', company_id='x').startswith('invalid input'))
T('подключать ДПС: только своя организация, общий ключ закрыт', jacc('b3'), {'companies': [A], 'all': False}); T('подключать ДПС: все организации — и общий ключ', [(sorted(jacc(u)['companies']) == sorted([A, B]), jacc(u)['all']) for u in ('a1', 'b4')], [(True, True)] * 2)
T('подключать ДПС: просмотр, правка банка, директор, администратор, закрытый, без прав — никто', [u for u in ('b1', 'b2', 'b5', 'b6', 'b7', 'b8', 'b9', 'c1', 'c2', 'c3') if jacc(u) != NO], [])
T('кнопки подключения на экране — тем же людям', [(u, R[u]['can_dps'], R[u]['can_dps_all']) for u in ('a1', 'b1', 'b3', 'b4', 'b5', 'c2')], [('a1', True, True), ('b1', False, False), ('b3', True, False), ('b4', True, True), ('b5', False, False), ('c2', False, False)])
q("update public.tax_dps_checks set source='dps_open', tax_debt_uah=0, checked_at=now(); update public.dps_incoming set is_read=1"); r = O('a1')
T('бесплатный токен о долге не знает: «не проверено», а не «долгов нет»', ('dps_ok' in ck(r), ck(r).get('dps_debt_na', {}).get('sev'), [c['dps_debt'] for c in r['companies']]), (False, 'na', [None, None]))
q("update public.tax_dps_checks set source='opendatabot'"); r = O('a1'); T('источник с долгом: «долгов нет»', ('dps_ok' in ck(r), [float(c['dps_debt']) for c in r['companies']]), (True, [0, 0])); r = O('b3'); T('одна организация: «сверены ваши», а не «все»', ck(r)['dps_ok']['title'], 'Ваши организации сверены с ДПС, долгов нет'); q('update public.dps_incoming set is_read=0')
q(f"set session_replication_role=replica; insert into public.reconciliation_acts(company_code,company_name,agreed,diff_kop,period_from,period_to,created_by) values ('0000','Нічия',false,99900,'{M}-01','{M}-02','{U('a1')}')")
T('акт без нашей организации: у сотрудника аудит неполный, у владельца полный', (O('b4')['missing'], O('b4')['score'], O('a1')['full']), (['recon'], None, True)); q("delete from public.reconciliation_acts where company_code='0000'")
q(f"update public.app_users set status='disabled' where user_id='{U('b4')}'"); T('доступ закрыли — тот же вход сразу ничего не видит', (O('b4'), dd('b4'), jacc('b4')), ('not_allowed', 'not_allowed', NO)); q(f"update public.app_users set status='active' where user_id='{U('b4')}'")
# «Контрагенты (риски)», v206: это справочник контрагентов, поэтому нужно право и на аудит, и на «Контрагенты»
q("set session_replication_role=replica; insert into public.counterparties(code,name,kind) values ('99887766','Постачальник Тест','external') on conflict do nothing; insert into public.audit_partner_checks(code,name,risk_level) values ('99887755','Перевірений Тест','crit') on conflict do nothing")
pt = lambda u: (lambda r: r if isinstance(r, str) else sorted(x['name'] for x in r['partners'] if x['name'].endswith('Тест')))(rpc(u, 'buh_audit_partners')); ALLP = ['Перевірений Тест', 'Постачальник Тест']
T('контрагенты: без права «Контрагенты» закрыто даже при полном аудите', [pt(u) for u in P], ['not_allowed'] * len(P)); T('контрагенты: владелец видит', pt('a1'), ALLP)
T('контрагенты: вкладка на экране только у того, кому отдаст база', [(u, O(u)['can_partners']) for u in ('a1', 'b1', 'b4', 'b5')], [('a1', True), ('b1', False), ('b4', False), ('b5', False)])
q("insert into public.user_access(user_id,area,can_view,can_edit) values " + ','.join(f"('{U(u)}','ref.cps',true,false)" for u in ('b1', 'b2', 'b4', 'b5', 'b7', 'c1')) + " on conflict do nothing")
T('контрагенты: оба права — видно; одна зарплата, закрытый вход, без аудита — нет', [pt(u) for u in ('b1', 'b4', 'b5', 'b2', 'b7', 'c1')], [ALLP] * 3 + ['not_allowed'] * 3)
T('контрагенты: просмотр не даёт проверять по общему ключу', [jacc(u)['all'] for u in ('b1', 'b5')], [False, False])
q("update public.tax_dps_checks set source='youscore', tax_debt_uah=0, checked_at=now()"); r = O('a1')
T('YouControl о налоговом долге не говорит: «не проверено», а не «долгов нет»', ('dps_ok' in ck(r), [c['dps_debt'] for c in r['companies']]), (False, [None, None]))
T('таблицы проверок контрагентов и курсов напрямую закрыты, служебная запись тоже', [('permission denied' in q(f"set role authenticated; select set_config('request.jwt.claims','{{\"role\":\"authenticated\",\"sub\":\"{U('a1')}\"}}',false); select count(*) from public.{t}", False)) for t in ('audit_partner_checks', 'audit_nbu_rates')] + [rpc('a1', f) for f in ('dps_srv_partner_save', 'dps_srv_nbu_save')], [True, True, 'not_allowed', 'not_allowed'])
if not os.environ.get('BEFORE'): gate('close'); closed('замок закрыли снова')
print(f'ИТОГО: {n - bad} из {n}'); sys.exit(1 if bad else 0)
