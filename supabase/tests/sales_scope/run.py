# python3 run.py <база> — «Мотивация продаж» и «Прайсы и остатки» под людьми с разными правами (BUH-AUDIT-001, дополнение Дота 27.12.2026).
# База: копия устройства с 20261227113000, защитой Дота 20261227141858 и 20261227170000. Люди, организации, склады и суммы выдуманы.
import subprocess, sys, json, os
db = sys.argv[1]; bad = n = 0
def q(sql, ok=True):
    a = ['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db]
    r = subprocess.run(a if os.environ.get('PGUSER') else ['su', 'postgres', '-c', ' '.join(a)], input=sql, text=True, capture_output=True, cwd='/')
    if r.returncode and ok: raise SystemExit('БЛОКЕР: ' + r.stderr)
    return r.stdout.strip().split('\n')[-1] if not r.returncode else 'ERR ' + r.stderr.strip().split('\n')[0]
U = lambda x: '00000000-0000-0000-0000-0000000001' + x.replace('m', 'c').replace('n', 'd')
def T(name, got, want=True):
    global bad, n; n += 1; ok = got == want; bad += not ok
    print(('PASS' if ok else 'FAIL') + ' | ' + name + ('' if ok else f' | {str(got)[:500]}, ждали {str(want)[:300]}'))
who = lambda u, role='authenticated': f"set role {role}; select set_config('request.jwt.claims','{{\"role\":\"authenticated\",\"sub\":\"{U(u)}\"}}',false), set_config('request.jwt.claim.sub','{U(u)}',false);" if u else 'set role anon;'
def rpc(u, fn, _no=False, **p):
    r = q(f"{who(u)} select public.{fn}({'' if _no else chr(39) + json.dumps(p, ensure_ascii=False).replace(chr(39), chr(39) * 2) + chr(39) + '::jsonb'})", False)
    if r.startswith('ERR'): return 'not_allowed' if 'not_allowed' in r or 'permission denied' in r else r.split('ERROR:')[-1].strip()
    return json.loads(r) if r[:1] in '{[' else r
A, B = ('10000000-0000-0000-0000-0000000001a' + i for i in '12'); M = q("select to_char(now() at time zone 'Europe/Kyiv','YYYY-MM')"); F = 'Справочник.ФизическиеЛица:'
SO, SALE, SAL, G = 'sales.orders', 'doc.sale', 'salary.sheet', 'ref.goods'
P = {  # человек: (смотрит, меняет, организации, склады, прочее, физлицо)
 'm1': ([SO], [SO], ['*'], ['*'], {}, 901),                      # торговый: вход привязан к агенту
 'm2': ([SO, SALE], [], ['*'], ['*'], {}, None),                 # видит продажи, зарплату нет
 'm3': ([SO], [SO], ['*'], ['*'], {}, None),                     # меняет заказы — раньше мог менять правила
 'm4': ([SAL], [], ['*'], ['*'], {}, None),                      # смотрит ведомость
 'm5': ([SAL], [SAL], ['*'], ['*'], {}, None),                   # меняет ведомость
 'm6': ([SO, SALE, SAL, G], [SAL], ['*'], ['*'], {'is_director': True}, None),
 'm7': ([SO, SAL, G], [SAL], ['*'], ['*'], {'status': 'disabled'}, None),
 'm8': ([SO, SAL], [SAL], [A], ['W1'], {}, None),                # зарплата и продажи, но одна организация и один склад
 'm9': ([SO, SALE], [], [A], ['W1'], {}, None),                  # продажи одной организации и одного склада
 'n1': ([], [], ['*'], ['*'], {}, None),                         # без прав
 'n2': ([G], [], ['*'], ['W1'], {}, None),                       # каталог, один склад
 'n3': ([G], [], ['*'], ['*'], {}, None),                        # каталог, все склады
 'n4': ([G], [], [A], ['*'], {}, None),                          # каталог, одна организация
 'n5': ([G], [], ['*'], [], {}, None),                           # каталог, складов нет
 'n6': ([], [], [], [], {}, 902),                                # торговый только через карточку человека, без прав на продажи
}
s = "set session_replication_role = replica;\n"
def man(u, role, person=None, **k):
    k = {'status': 'active', 'is_director': False, **k}
    return f"insert into auth.users(id,email) values ('{U(u)}','{u}@test.invalid') on conflict do nothing; insert into public.app_users(user_id,role,full_name,status,email,is_director,person_id) values ('{U(u)}','{role}','Людина {u}','{k['status']}','{u}@test.invalid',{k['is_director']},{person or 'null'}) on conflict do nothing;\n"
s += "insert into public.persons(id,full_name) overriding system value values (901,'Торговий Один'),(902,'Торговий Два') on conflict do nothing;\n" + man('a1', 'owner')
for u, (see, ed, cos, whs, x, pid) in P.items():
    s += man(u, 'member', pid, **x)
    for a in dict.fromkeys(see + ed): s += f"insert into public.user_access(user_id,area,can_view,can_edit) values ('{U(u)}','{a}',true,{a in ed}) on conflict do nothing;\n"
    for k, L in (('company', cos), ('warehouse', whs)):
        for v in L: s += f"insert into public.user_scope(user_id,kind,ref) values ('{U(u)}','{k}','{v}') on conflict do nothing;\n"
for c, tax, code in ((A, '9900000111', 'OA'), (B, '9900000122', 'OB')):
    s += f"insert into public.bank_companies(id,tax_id,name,token_secret_name,active) values ('{c}','{tax}','ТОВ {code}','sst{code}',true) on conflict do nothing; insert into public.onec_orgs(code_1c,name,company_id) values ('{code}','ТОВ {code}','{c}') on conflict do nothing;\n"
s += "insert into public.onec_warehouses(code_1c,name,kind) values ('W1','Склад Свій','Оптовый'),('W2','Склад Чужий','Розничный') on conflict do nothing;\n"
s += "insert into public.onec_persons(code_1c,name,person_id) values ('AG1','Торговий Один',901),('AG2','Торговий Два',902),('AG1b','Торговий Один (друга картка)',901) on conflict do nothing;\n"
s += f"insert into public.sales_agents(name,code_1c,user_id) values ('Торговий Один','AG1','{U('m1')}');\n"
# продажи: AG1 — 1000 (своя организация, свой склад) + 200 (чужая) − 50 возврат; AG2 — 4000 (своя, чужой склад) + 300 (своя, свой склад); AG1b — 10
i = 0
for ag, org, wh, sm, kind in (('AG1', 'OA', 'W1', 1000, 'РеализацияТоваровУслуг'), ('AG1', 'OB', 'W1', 200, 'РеализацияТоваровУслуг'), ('AG1', 'OA', 'W1', 50, 'ВозвратТоваровОтПокупателя'),
                              ('AG2', 'OA', 'W2', 4000, 'РеализацияТоваровУслуг'), ('AG2', 'OA', 'W1', 300, 'РеализацияТоваровУслуг'), ('AG1b', 'OA', 'W1', 10, 'РеализацияТоваровУслуг')):
    i += 1; s += f"insert into app_private.onec_docs(meta,id,at,org,cp,whs,wh,sum,agent,posted,deleted) values ('Документ.{kind}','ss{i}',now(),'{org}','K{i}','{{{wh}}}','{wh}',{sm},'{F}{ag}',true,false) on conflict do nothing;\n"
s += f"delete from public.sales_motivation_rules; insert into public.sales_motivation_rules(agent_code,agent_name,base_salary,sales_pct,note) values (null,'Загальне',777,2,'ТАЄМНА-СХЕМА'),('{F}AG2','Торговий Два',8888,3,'ТАЄМНО-ДВА');\n"
s += "insert into public.goods(id,code_1c,name,no_1c,unit,stock_1c,stock_1c_at) overriding system value values (99001,'G1','Товар Один','000G1','шт',5555,now()),(99002,'G2','Товар Чужого складу','000G2','шт',6666,now()) on conflict do nothing;\n"
def raw(i, meta, org, whk, code, kol, days, wh2=''):
    d = {'Организация': 'Справочник.Организации:' + org, 'Проведен': True, 'ТЧ.Товары': [{'Номенклатура': 'Справочник.Номенклатура:' + code, 'Количество': kol, 'Коэффициент': 1}], **{k: 'Справочник.Склады:' + v for k, v in whk.items()}}
    return f"insert into public.onec_raw(meta,id,kind,data,doc_at) values ('Документ.{meta}','ssr{i}','doc','{json.dumps(d, ensure_ascii=False)}', now() - interval '{days} days') on conflict do nothing;\n"
s += raw(1, 'ПоступлениеТоваровУслуг', 'OA', {'Склад': 'W1'}, 'G1', 10, 2) + raw(2, 'ПоступлениеТоваровУслуг', 'OB', {'Склад': 'W1'}, 'G1', 100, 2) + raw(3, 'РеализацияТоваровУслуг', 'OA', {'Склад': 'W2'}, 'G1', 1000, 2)
s += raw(4, 'ИнвентаризацияТоваровНаСкладе', 'OA', {'Склад': 'W1'}, 'G1', 7, 5) + raw(5, 'ИнвентаризацияТоваровНаСкладе', 'OB', {'Склад': 'W1'}, 'G1', 70, 3) + raw(6, 'ПоступлениеТоваровУслуг', 'OA', {'Склад': 'W2'}, 'G2', 5, 2)
s += raw(7, 'ПеремещениеТоваров', 'OA', {'СкладОтправитель': 'W1', 'СкладПолучатель': 'W2'}, 'G1', 1, 1)
q(s + "select app_private.stock_cache_rebuild();")
if os.environ.get('SEED_ONLY'): print('данные готовы'); sys.exit(0)
gate = lambda how: q(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ops', 'sales_motivation_gate', how + '.sql'), encoding='utf8').read())
board = lambda u: rpc(u, 'sales_motivation_board', month=M); my = lambda u, **p: rpc(u, 'sales_motivation_my', month=M, **p); save = lambda u, **p: rpc(u, 'sales_motivation_rule_save', **p)
txt = lambda r: json.dumps(r, ensure_ascii=False)
row = lambda r, a: next((x for x in r['rows'] if x['agent_code'] == F + a), None) if isinstance(r, dict) else r
SECRET = ('ТАЄМН', '8888', '777', 'sales_pct": 2', 'sales_pct": 3')
def closed(when):
    T(when + ': «Мотивация продаж» открыта только владельцу', [x for x in P for r in (board(x), my(x), my(x, person_id=902), save(x, sales_pct=1), save(x, agent_code=F + 'AG2', delete=True)) if r != 'not_allowed'], [])
    b = board('a1'); T(when + ': владелец видит всех и может менять', (len(b['rows']), b['can_manage'], b['can_pay'], b['default_rule']['base_salary']), (3, True, True, 777))
if not os.environ.get('BEFORE'): closed('сразу после выпуска'); gate('open')

b = board('a1'); T('владелец: суммы и начисления целиком', [(row(b, a)['sales_sum'], row(b, a)['net_sales'], row(b, a)['total_pay']) for a in ('AG1', 'AG2')], [(1200, 1150, 800), (4300, 4300, 9017)])
b = board('m1'); T('торговый: только сам, все свои карточки, с условиями и начислением', (sorted(r['agent_code'][-4:] for r in b['rows']), row(b, 'AG1')['total_pay'], b['my_only'], b['can_manage'], b['default_rule']), ([':AG1', 'AG1b'], 800, True, False, None))
T('торговый: чужих продаж и условий нет нигде в ответе', [x for x in ('Торговий Два', '4300', '4000', '8888', 'ТАЄМНО-ДВА') if x in txt(b)], [])
b = board('n6'); T('торговый без единого права: видит себя', ([r['agent_code'][-3:] for r in b['rows']], row(b, 'AG2')['total_pay']), (['AG2'], 9017))
for u, name in (('m2', 'видит продажи'), ('m3', 'меняет заказы')):
    b = board(u); T(f'{name}, зарплаты нет: продажи видны, ни условий, ни начислений', ([row(b, a)['net_sales'] for a in ('AG1', 'AG2')], [x for x in SECRET if x in txt(b)], [k for r in b['rows'] for k in ('rule', 'total_pay', 'base_part', 'pct_part', 'plan_pct', 'penalty_part') if r[k] is not None], any(r['has_custom_rule'] for r in b['rows']), b['can_manage'], b['can_pay']), ([1150, 4300], [], [], False, False, False))
b = board('m4'); T('смотрит ведомость: начисления видны, менять нельзя', (row(b, 'AG2')['total_pay'], b['can_manage']), (9017, False)); b = board('m5'); T('меняет ведомость: может менять правила', (row(b, 'AG2')['total_pay'], b['can_manage']), (9017, True))
b = board('m6'); T('директор: видит, менять нельзя', (row(b, 'AG2')['total_pay'], b['can_manage']), (9017, False))
b = board('m8'); T('зарплата, но одна организация и один склад: продажи только свои, начислений нет, сказано «неполно»', (row(b, 'AG1')['net_sales'], row(b, 'AG2')['net_sales'], [x for x in SECRET if x in txt(b)], b['partial'], b['can_manage']), (950, 300, [], True, False))
b = board('m9'); T('продажи одной организации и склада: чужие не посчитаны', (row(b, 'AG1')['sales_sum'], row(b, 'AG2')['sales_sum'], b['partial']), (1000, 300, True))
T('без прав, закрытый вход, без входа: раздел закрыт', [f(u) for u in ('n1', 'm7', None) for f in (board, my)] + [save('n1', sales_pct=1), save('m7', sales_pct=1), save(None, sales_pct=1)], ['not_allowed'] * 9 if my('n1') == 'not_allowed' else [board('n1'), {'has_sales': False, 'month': M}] + ['not_allowed'] * 7)
T('кривой месяц не роняет', [rpc('a1', 'sales_motivation_board', month=x)['month'] for x in ('2026-13', '2026-00', 'x', '')], [M] * 4)

r = my('m1'); T('свой кабинет: все карточки человека, больше ничьи', ([x['agent_code'][-4:] for x in r['rows']], r['row']['net_sales']), ([':AG1', 'AG1b'], 1150))
T('чужой кабинет: торговый, заказы, продажи, частичная зарплата — отказ, а не подмена', [my(u, person_id=902) for u in ('m1', 'm2', 'm3', 'm8', 'm9')], ['not_allowed'] * 5)
r = [my(u, person_id=901) for u in ('a1', 'm4')]; T('чужой кабинет: владелец и ведомость видят именно этого человека', [([x['agent_code'][-4:] for x in y['rows']]) for y in r], [[':AG1', 'AG1b']] * 2)
T('свой номер передан явно — тоже свой', my('n6', person_id=902)['row']['total_pay'], 9017); T('мусор вместо номера человека', [my('m2', person_id=x) for x in ('x', '902 or 1=1', '-1')], ['not_allowed'] * 3)

rules = lambda: q("select string_agg(coalesce(agent_code,'-')||base_salary||'/'||sales_pct||note,'|' order by agent_code nulls first) from public.sales_motivation_rules"); r0 = rules(); al = lambda: int(q("select count(*) from public.audit_log where tbl='sales_motivation_rules'")); a0 = al()
T('правила: торговый, продажи, заказы с правкой, просмотр ведомости, директор, частичная зарплата — отказ', [save(u, agent_code=F + 'AG1', sales_pct=50) for u in ('m1', 'm2', 'm3', 'm4', 'm6', 'm8', 'm9')] + [save(u, sales_pct=50) for u in ('m1', 'm3', 'm8')] + [save('m3', agent_code=F + 'AG2', delete=True)], ['not_allowed'] * 11); T('отказы ничего не записали', (rules(), al()), (r0, a0))
T('правила: NaN, минус, процент больше 100, не число', [save('a1', agent_code=F + 'AG1', **x) for x in ({'sales_pct': 'NaN'}, {'base_salary': -5}, {'sales_pct': 101}, {'plan_amount': 'багато'}, {'sales_pct': '1e9'})], ['bad_value'] * 5); T('правило на несуществующего торгового', save('a1', agent_code=F + 'НЕМА', sales_pct=1), 'bad_agent'); T('кривые значения ничего не записали', (rules(), al()), (r0, a0))
T('правило сохраняет тот, кто меняет ведомость; имя из базы', (save('m5', agent_code=F + 'AG1', agent_name='<b>Підробка</b>', base_salary=100, sales_pct='1.5')['ok'], q(f"select agent_name||base_salary||'/'||sales_pct from public.sales_motivation_rules where agent_code='{F}AG1'")), (True, 'Торговий Один100/1.5'))
T('общее правило: меняется, второй строки нет', (save('a1', base_salary=777, sales_pct=2, note='ТАЄМНА-СХЕМА')['ok'], q('select count(*) from public.sales_motivation_rules where agent_code is null')), (True, '1')); T('общее правило удалить нельзя', save('a1', delete=True), 'cannot_delete_default')
T('сброс своего правила', (save('m5', agent_code=F + 'AG1', delete=True)['deleted'], save('m5', agent_code=F + 'AG1', delete=True)['deleted'], rules().count('|')), (True, False, 1))
T('журнал: было и стало записаны, кто — записан', json.loads(q("select jsonb_agg(jsonb_build_array(action, old_data is not null, new_data is not null, user_name) order by id) from (select * from public.audit_log where tbl='sales_motivation_rules' order by id desc limit 3) x")), [['insert', False, True, 'Людина m5'], ['update', True, True, 'Людина a1'], ['delete', True, False, 'Людина m5']])
see = lambda u: q(f"{who(u, 'postgres')} select app_private.audit_row_ok('sales_motivation_rules','{{}}')")
T('журнал: строки о правилах видит только тот, кому открыты начисления', [(u, see(u)) for u in ('a1', 'm4', 'm5', 'm1', 'm2', 'm3', 'm8', 'n1')], [('a1', 't'), ('m4', 't'), ('m5', 't')] + [(u, 'f') for u in ('m1', 'm2', 'm3', 'm8', 'n1')])
T('журнал: остальные записи о заказах видны как раньше', q(f"{who('m2', 'postgres')} select app_private.audit_row_ok('sales_orders','{{}}')"), 't')
T('таблица правил и кэш остатков напрямую не читаются', [('permission denied' in q(f"{who('m2')} select count(*) from {t}", False)) for t in ('public.sales_motivation_rules', 'app_private.goods_stock_cache')], [True, True])

cat = lambda u, **p: rpc(u, 'wholesale_catalog', **p); g = lambda r, i=99001: next((x for x in r['rows'] if x['id'] == i), None)
f = lambda x: (x['in_30d'], x['out_30d'], x['inv_qty'], x['stock_1c'], sorted(w['wh'] for w in x['whs']))
for u in ('a1', 'n3', 'm2'): r = cat(u); T(f'каталог, все склады и организации ({u}): всё, последняя инвентаризация', (f(g(r)), r['partial'], len(r['warehouses'])), ((111, 1001, 70, 5555, ['Склад Свій', 'Склад Чужий']), False, 2))
r = cat('n2'); T('каталог, один склад: чужого склада и общего остатка нет нигде', (f(g(r)), r['partial'], [w['code'] for w in r['warehouses']], 'Чужий' in txt(r), '5555' in txt(r), f(g(r, 99002))), ((110, 1, 70, None, ['Склад Свій']), True, ['W1'], False, False, (0, 0, None, None, [])))
r = cat('n2', wh='W2'); T('каталог: чужой склад в отборе ничего не даёт', (r['rows'], [w['code'] for w in r['warehouses']]), ([], ['W1'])); r = cat('n2', only_mov=True); T('каталог: «в движении» не выдаёт чужой склад', [x['id'] for x in r['rows'] if x['id'] in (99001, 99002)], [99001])
r = cat('n4'); T('каталог, одна организация: движение и инвентаризация только её', (f(g(r)), r['partial']), ((11, 1001, 7, None, ['Склад Свій', 'Склад Чужий']), True))
r = cat('n5'); T('каталог без складов: цены есть, остатков нет', (f(g(r)), r['warehouses']), ((0, 0, None, None, []), [])); T('каталог: без прав, закрытый, без входа, одна зарплата', [cat(u) for u in ('n1', 'm7', None, 'm4')], ['not_allowed'] * 4)
q("update app_private.goods_stock_cache set refreshed_at = now() - interval '1 hour'")
T('обновить остатки: сколько всего строк, видит только полный обзор', [(lambda x: x if isinstance(x, str) else (x['ok'], x['rows'] is None))(rpc(u, 'stock_cache_refresh', _no=True)) for u in ('n2', 'n3', 'n1', None)], [(True, True), (True, False), 'not_allowed', 'not_allowed'])
sc = lambda u: next(x['stock_1c'] for x in json.loads(q(f"{who(u, 'postgres')} select app_private.sales_catalog__raw('{{\"all\":true}}')")) if x['id'] == 99001)
T('каталог для заказа: общий остаток 1С — только при всех складах и организациях', [sc(u) for u in ('a1', 'm2', 'm9')], [5555, 5555, None])
q(f"update public.app_users set status='disabled' where user_id='{U('m5')}'"); T('доступ закрыли — тот же вход сразу ничего не видит и не меняет', (board('m5'), save('m5', sales_pct=1)), ('not_allowed', 'not_allowed')); q(f"update public.app_users set status='active' where user_id='{U('m5')}'")
if not os.environ.get('BEFORE'): gate('close'); closed('замок закрыли снова')
print(f'ИТОГО: {n - bad} из {n}'); sys.exit(1 if bad else 0)
