# python3 run.py <база> — база с миграцией 20261225_pay_calendar, лучше свежая копия устройства. Все люди, организации и суммы выдуманы.
import subprocess, sys, json, os
db = sys.argv[1]; bad = 0; n = 0
def q(sql, ok=True):
    a = ['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db]
    r = subprocess.run(a if os.environ.get('PGUSER') else ['su', 'postgres', '-c', ' '.join(a)], input=sql, text=True, capture_output=True, cwd='/')
    if r.returncode and ok: raise SystemExit('БЛОКЕР: ' + r.stderr)
    return r.stdout.strip().split('\n')[-1] if not r.returncode else 'ERR ' + r.stderr
U = lambda x: f'00000000-0000-0000-0000-0000000000{x}'
def T(name, got, want=True):
    global bad, n; n += 1; ok = got == want; bad += not ok
    print(('PASS' if ok else 'FAIL') + ' | ' + name + ('' if ok else f' | {str(got)[:500]}, ждали {str(want)[:200]}'))
def cal(u='a1', **p):
    r = q(f"set role authenticated; select set_config('request.jwt.claims','{{\"role\":\"authenticated\",\"sub\":\"{U(u)}\"}}',false), set_config('request.jwt.claim.sub','{U(u)}',false); select public.pay_calendar('{json.dumps(p)}'::jsonb)", False)
    return r if r.startswith('ERR') else json.loads(r)
A, B, C, D = (f'10000000-0000-0000-0000-00000000000{i}' for i in 'abcd'); K1, K2 = (f'20000000-0000-0000-0000-00000000000{i}' for i in '12')
REQ = 'Документ.ЗаявкаНаРасходованиеСредств'
def raw(meta, id, **d): return f"insert into public.onec_raw(meta,id,kind,data,doc_at) values ('{meta}','{id}','doc','{json.dumps(d, ensure_ascii=False)}'::jsonb, now()) on conflict (meta,id) do update set data=excluded.data, removed=false;\n"
day = lambda k: q(f"select ((now() at time zone 'Europe/Kyiv')::date + {k})::text")
DAY = {k: day(k) for k in (-40, -2, 0, 1, 3, 5, 13, 14, 60)}
def req(id, due, amt, org='oa', acc='Справочник.БанковскиеСчета:s1', cash=False, op='ОплатаПоставщику', **kw):
    return raw(REQ, id, **{'Номер': 'З-' + id, 'Дата': DAY[-2] + 'T10:00:00', 'ДатаРасхода': (DAY[due] + 'T00:00:00') if due is not None else '0001-01-01T00:00:00', 'Организация': 'Справочник.Организации:' + org, 'СуммаДокумента': amt,
        'БанковскийСчетКасса': acc, 'ФормаОплаты': 'Перечисление.ВидыДенежныхСредств:' + ('Наличные' if cash else 'Безналичные'), 'ВидОперации': 'Перечисление.ВидыОперацийЗаявкиНаРасходование:' + op,
        'Состояние': 'Перечисление.СостоянияОбъектов:Подготовлен', 'Проведен': True, 'ПометкаУдаления': False, 'Контрагент': 'Справочник.Контрагенты:p1', 'ЦФО': 'Справочник.Подразделения:g1', **kw})
def pay2(id, *L): return raw('Документ.РасходныйКассовыйОрдер', id, **{'Номер': id, 'СуммаДокумента': sum(a for _, a in L), 'Проведен': True, 'ПометкаУдаления': False, 'ДокументОснование': f'{REQ}:{L[0][0]}', 'ТЧ.РасшифровкаПлатежа': [{'ДокументПланированияПлатежа': f'{REQ}:{r}', 'СуммаПлатежа': a} for r, a in L]})
def pay(id, r, amt, meta='Документ.ПлатежноеПоручениеИсходящее', ok=True, tch=False):
    return raw(meta, id, **{'Номер': id, 'СуммаДокумента': amt, 'Проведен': ok, 'ПометкаУдаления': False, 'ДокументОснование': '' if tch else f'{REQ}:{r}', 'ТЧ.РасшифровкаПлатежа': [{'ДокументПланированияПлатежа': f'{REQ}:{r}', 'СуммаПлатежа': amt}]})
s = 'set session_replication_role = replica;\n'
for u, role in (('a1', 'owner'), ('b1', 'member'), ('b2', 'member'), ('b3', 'member')): s += f"insert into auth.users(id,email) values ('{U(u)}','{u}@test.invalid') on conflict do nothing; insert into public.app_users(user_id,role,full_name,status,email) values ('{U(u)}','{role}','Тест {u}','active','{u}@test.invalid') on conflict (user_id) do update set role=excluded.role, status='active';\n"
for u, areas in (('b1', ['spend.all', 'bank.journal', 'cash.journal']), ('b2', ['spend.all']), ('b3', ['bank.journal'])):
    for a in areas: s += f"insert into public.user_access(user_id,area,can_view) values ('{U(u)}','{a}',true) on conflict do nothing;\n"
s += f"insert into public.user_scope(user_id,kind,ref) values ('{U('b1')}','company','{A}'),('{U('b1')}','desk','{K1}'),('{U('b2')}','company','*'),('{U('b2')}','desk','*') on conflict do nothing;\n"
for i, (c, o, name) in enumerate(((A, 'oa', 'ФОП Перший'), (B, 'ob', 'ТОВ Друге'), (C, 'oc', 'ФОП Без банку'), (D, 'od', 'ФОП Старий'))):
    s += f"insert into public.bank_companies(id,tax_id,name,token_secret_name) values ('{c}','990000000{i}','{name}','t{i}') on conflict do nothing; insert into public.onec_orgs(code_1c,name,company_id) values ('{o}','{name}','{c}') on conflict do nothing;\n"
ACC = [('UA111111111111111111111111111', A, 200, 'UAH', 0, 's1'), ('UA222222222222222222222222222', A, 50, 'UAH', 0, 's2'), ('UA333333333333333333333333333', B, 100, 'UAH', 0, 's3'), ('UA444444444444444444444444444', B, 10, 'EUR', 0, 's4'), ('UA555555555555555555555555555', D, 70, 'UAH', -40, 's5')]
for i, (a, c, bal, cur, k, ref) in enumerate(ACC):
    s += f"insert into public.bank_connections(id,name,owner_tax_id,account,company_id) values ('3000000{i}-0000-0000-0000-000000000000','{a}','9900000000','{a}','{c}') on conflict do nothing;\n"
    s += f"insert into public.bank_balances(connection_id,account,currency,period_start,period_end,payload) values ('3000000{i}-0000-0000-0000-000000000000','{a}','{cur}','{DAY[k]}','{DAY[k]}','{json.dumps(dict(acc=a,currency=cur,balanceOut=f"{bal}.00",is_final_bal=False,state="a"))}');\n"
    s += raw('Справочник.БанковскиеСчета', ref, НомерСчета=a)
for k, name, bal in ((K1, 'Каса 1', 300), (K2, 'Каса 2', 20)):
    s += f"insert into public.cash_desks(id,name,balance,balance_at) values ('{k}','{name}',{bal},now()) on conflict do nothing; insert into app_private.onec_cash_desks(kassa_1c,desk_id) values ('Справочник.Кассы:{name[-1]}','{k}') on conflict do nothing;\n"
s += raw('Справочник.Подразделения', 'g1', Наименование='ГП') + raw('Справочник.Контрагенты', 'p1', Наименование='Постачальник') + raw('Справочник.ФизическиеЛица', 'f1', Наименование='Робітник')
E2 = 'Справочник.БанковскиеСчета:'; KS = 'Справочник.Кассы:'
s += req('r1', 1, 100) + pay('p1', 'r1', 60)                                       # 60 из 100 → 40
s += req('r2', 1, 80) + pay('p2', 'r2', 80)                                        # оплачена
s += req('r3', 3, 30) + pay('p3', 'r3', 30, ok=False)                              # платёж не проведён → ждёт
s += req('r4', 3, 25) + pay('p4', 'r4', 25, tch=True)                              # связь только в расшифровке
s += req('r5', 5, 90, acc=E2 + 's2')                                               # на счёте 50, у организации есть
s += req('r6', 5, 300, org='ob', acc=E2 + 's3')                                    # у второй нехватка 200
s += req('r7', 5, 4, org='ob', acc=E2 + 's4')                                      # другая валюта
s += req('r8', -2, 15) + req('r9', -40, 7)                                         # просрочены
s += req('ra', None, 11) + req('rb', 60, 1000) + req('rc', 14, 500)                # без даты; за пределом 14 дней
s += req('rd', 3, 12, acc='')                                                      # счёт не указан
s += req('re', 3, 33, org='oc', acc='') + req('rf', 0, 5, org='od', acc=E2 + 's5') # нет остатка; старый остаток
s += req('rg', 0, 120, acc=KS + '1', cash=True) + req('rh', 13, 250, acc=KS + '1', cash=True) + req('ri', 3, 21, acc=KS + '2', cash=True, org='ob')
s += req('rj', 3, 44, acc=KS + '1', cash=True, op='ПеречислениеЗП', Контрагент='', Получатель='Справочник.ФизическиеЛица:f1') + pay('pj', 'rj', 4, meta='Документ.ВыплатаЗарплатыВРознице')
s += req('t1', 3, 70) + req('t2', 3, 90) + req('t3', 60, 40, org='ob') + pay2('pm', ('t1', 70), ('t2', 90), ('t3', 10))             # один платёж на три заявки
s += req('t4', -2, 1000) + pay('p5', 't4', 999.94) + req('t5', 3, 3000) + pay('p6', 't5', 2901) + req('t6', 60, 9000) + pay('p7', 't6', 8800)   # хвосты
s += req('gx', 60, 50, acc=KS + '1', cash=True, org='od') + req('ge', 60, 1000, org='ob', acc=E2 + 's4') + pay('p8', 'ge', 950)          # чужая заявка в общей кассе; хвост в евро
s += f"insert into public.spend_requests(status,source_kind,cash_desk_id,company_id,amount,recipient_name,purpose,pay_by) values ('approved','cash','{K1}','{B}',77,'Сайт каса','тест','{DAY[60]}');\n"
s += req('rk', 3, 999, ПометкаУдаления=True) + req('rl', 3, 999, Проведен=False) + req('rm', 3, '')
for k, (st, bst, amt, src) in enumerate((('approved', None, 10, 'UA111111111111111111111111111'), ('sent', None, 20, 'UA111111111111111111111111111'), ('pending', None, 1, 'UA111111111111111111111111111'), ('sent', 'deleted', 999, 'UA111111111111111111111111111'), ('cancelled', None, 999, 'UA111111111111111111111111111'), ('paid', None, 999, 'UA111111111111111111111111111'), ('draft', None, 999, 'UA111111111111111111111111111'))):
    s += f"insert into public.spend_requests(status,source_kind,source_account,company_id,amount,recipient_name,purpose,pay_by,bank_status,paid_at) values ('{st}','bank','{src}','{A}',{amt},'Сайт {k}','тест','{DAY[1]}',{repr(bst) if bst else 'null'},{'now()' if st == 'paid' else 'null'});\n"
q(s)
r = cal(); T('владелец получает календарь', isinstance(r, dict))
R = {x['id']: x for x in r['rows']}; P = {x['pot']: x for x in r['pots']}
a, b, c, d = (P.get(f'b:{x}:UAH') for x in (A, B, C, D)); k1, k2 = P.get(f'c:{K1}:UAH'), P.get(f'c:{K2}:UAH')
T('оплачено 60 из 100: в плане 40', (R['r1']['total'], R['r1']['paid'], R['r1']['rest']), (100, 60, 40))
T('оплаченной нет', 'r2' in R, False); T('непроведённый платёж заявку не закрывает', R['r3']['rest'], 30); T('связь из расшифровки платежа тоже закрывает', 'r4' in R, False)
T('удалённая и непроведённая заявки не в плане', [x for x in ('rk', 'rl') if x in R], [])
T('пустая сумма — неизвестна, не ноль', (R['rm']['rest'], a['miss']), (None, 1))
T('один платёж на три заявки: закрыл две, у третьей осталось 30', ([x for x in ('t1', 't2') if x in R], cal(days='90', company=B)['rows'] and {x['id']: x['rest'] for x in cal(days='90')['rows']}['t3']), ([], 30))
T('копеечные хвосты отмечены и не в днях', ({x['id'] for x in r['rows'] if x['tiny']}, R['t4']['rest'], {x['id']: x['tiny'] for x in cal(days='90')['rows']}['t6']), ({'t4', 't5'}, .06, False))
T('дата раньше самой заявки отмечена', ([x['id'] for x in r['rows'] if x['odd']]), ['r9'])
T('просроченные отдельно, со своей датой', (R['r8']['late'], R['r8']['due'], R['r9']['late']), (True, DAY[-2], True))
T('заявка без даты видна, дата не придумана', R['ra']['due'], None); T('за пределами срока не показана', [x for x in ('rb', 'rc') if x in R], [])
T('безнал первой: 200+50 минус 40, 30, 90, 12 и заявки сайта 31', (a['bal'], a['out'], a['end'], a['gap_day']), (250, 203, 47, None))
T('на одном счёте не хватает, хотя у организации деньги есть', a['accs'], [{'tail': '2222', 'bal': 50, 'out': 90}])
T('заявка сайта: удалённая банком, отменённая, оплаченная, черновик не в плане', sorted(x['rest'] for x in r['rows'] if x['src'] == 'site'), [1, 10, 20])
T('отправлена в банк, но не списана — ещё в плане', any(x['src'] == 'site' and x['rest'] == 20 and x['sure'] for x in r['rows']))
T('на согласовании — отмечена', [x['sure'] for x in r['rows'] if x['src'] == 'site' and x['rest'] == 1], [False])
T('у второй нехватка 200, свод её не прячет', (b['end'], b['gap_day'], b['gap']), (-200, DAY[5], 200))
L = {(x['kind'], x['cur'], x['d']): x for x in r['line']}
T('в строке дня нехватка второй видна при деньгах первой', (L['bank', 'UAH', DAY[5]]['gap'], L['bank', 'UAH', DAY[5]]['gaps']), (200, 1))
T('валюта отдельно', (P[f'b:{B}:EUR']['bal'], P[f'b:{B}:EUR']['end']), (10, 6))
T('нет остатка: неизвестно, не ноль', (c['bal'], c['end'], c['st']), (None, None, 'none')); T('старый остаток помечен', (d['st'], d['bal']), ('stale', 70))
T('касса 1: 300 − 120 − 40 − 250', (k1['bal'], k1['end'], k1['gap_day'], k1['gap']), (300, -110, DAY[13], 110)); T('касса 2: 20 − 21', (k2['end'], k2['gap']), (-1, 1))
T('зарплата: частично выплаченная, остаток 40, имя', (R['rj']['rest'], R['rj']['who']), (40, 'Робітник')); T('подразделение и контрагент', (R['r1']['dept'], R['r1']['who']), ('ГП', 'Постачальник'))
T('счёт не указан — помечено', (R['rd']['noacc'], R['r1']['noacc']), (True, False))
ok = True
for key in {(x['kind'], x['cur']) for x in r['line']}:
    z = [x for x in r['line'] if (x['kind'], x['cur']) == key]; ok &= len(z) == 14 and all(abs(x['s'] - x['o'] + x['ou'] - x['e']) < .01 for x in z if x['s'] is not None) and all(abs(z[i]['e'] - z[i + 1]['s']) < .01 for i in range(13) if z[i]['e'] is not None)
T('выплаты без известного остатка названы отдельно', L['bank', 'UAH', DAY[3]]['ou'], 33); T('каждый день: начало − выплаты = конец, следующий день с этого же', ok)
T('суммы дней = суммы строк', round(sum(x['o'] for x in r['line']), 2), round(sum(x['rest'] or 0 for x in r['rows'] if x['due'] and not x['late'] and not x['tiny']), 2))
o = cal(over='true'); oa = {x['pot']: x for x in o['pots']}[f'b:{A}:UAH']; T('«считать просроченные сегодня»: ещё минус 22', oa['end'], 25)
T('90 дней видят дальние', {x['id'] for x in cal(days='90')['rows']} >= {'rb', 'rc'}); T('чужое число дней не принимается', cal(days='5000')['days'], 14)
T('отбор по организации', {x['company'] for x in cal(company=B)['rows']}, {'ТОВ Друге'}); T('отбор «касса»', {x['cash'] for x in cal(kind='cash')['rows']}, {True})
x = cal(company=A); y = {z['pot']: z for z in x['pots']}
T('отбор по организации: касса с остатком и нехваткой, чужой кассы нет', (y[f'c:{K1}:UAH']['bal'], y[f'c:{K1}:UAH']['st'], y[f'c:{K1}:UAH']['gap_day'], f'c:{K2}:UAH' in y), (300, 'pre', DAY[13], False))
x = cal(company=D, days='90'); y = {z['pot']: z for z in x['pots']}
T('касса общая: выплаты других организаций учтены и отмечены', ({z['id'] for z in x['rows'] if z['other'] and z['src'] == '1c'}, [z['id'] for z in x['rows'] if not z['other'] and z['cash']], y[f'c:{K1}:UAH']['gap_day'], y[f'c:{K1}:UAH']['end']), ({'rg', 'rh', 'rj'}, ['gx'], DAY[13], -237))
T('без отбора чужих нет', any(z['other'] for z in cal(days='90')['rows']), False)
T('список организаций не зависит от отборов и срока', [[z['name'] for z in cal(**k)['cos']] for k in ({}, {'kind': 'cash'}, {'company': B}, {'days': '7'}, {'days': '90'})], [[z for z in ('ТОВ Друге', 'ФОП Без банку', 'ФОП Перший', 'ФОП Старий')]] * 5)
T('порог 100 — только гривна: 50 евро хвостом не считаются', {z['id']: z['tiny'] for z in cal(days='90')['rows']}['ge'], False)
T('испорченная дата — нет даты, а не ошибка', json.loads(q("select json_agg(app_private.pay_date(x)) from unnest(array['2026-02-31T00:00:00','2026-13-01','0001-01-01T00:00:00','','2028-02-29T10:00:00','мусор',null,'2026-12-31']) x")), [None, None, None, None, '2028-02-29', None, None, '2026-12-31'])
T('наличная заявка сайта чужой организации: владельцу видна, сотруднику с этой кассой — нет', [any(z['src'] == 'site' and z['rest'] == 77 for z in cal(u, days='90')['rows']) for u in ('a1', 'b1')], [True, False])
T('сотруднику предлагается только своя организация', [z['name'] for z in cal('b1')['cos']], ['ФОП Перший'])
# права
w = cal('b1'); T('сотрудник: только своя организация и касса', ({x['company'] for x in w['rows']}, {x['pot'] for x in w['pots']}), ({'ФОП Перший'}, {f'b:{A}:UAH', f'c:{K1}:UAH'}))
z = [x for x in w['rows'] if x['id'] == 'rj'][0]; T('без «Зарплаты»: суммы и имени нет, пропуск отмечен', (z['hid'], z['rest'], z['total'], z['who'], w['hidden'], {x['pot']: x for x in w['pots']}[f'c:{K1}:UAH']['miss']), (True, None, None, None, 1, 1))
T('чужих названий в ответе нет', any(x in json.dumps(w, ensure_ascii=False) for x in ('Друге', 'Без банку', 'Каса 2', 'Робітник')), False)
w = cal('b2'); T('без «Банка» и «Кассы»: остатков нет, выплаты есть', ({x['bal'] for x in w['pots']}, {x['end'] for x in w['pots']}, len(w['rows']) > 5, {x['st'] for x in w['pots']} - {'closed', 'none'}), ({None}, {None}, True, set()))
T('без «Заявок» закрыто', 'not_allowed' in str(cal('b3'))); T('гость закрыт', 'permission denied' in q("set role anon; select public.pay_calendar('{}')", False))
T('внутренние функции закрыты для сайта', all('permission denied' in q(f'set role authenticated; select {f}', False) for f in ("app_private.pay_calendar('{}')", 'count(*) from app_private.pay_plan_1c()')))
q(f"update public.app_users set status='disabled' where user_id='{U('b1')}'"); T('после отзыва доступа закрыто', 'ERR' in str(cal('b1')))
T('календарь ничего не пишет', q("select string_agg(distinct provolatile::text,'') from pg_proc where proname in ('pay_calendar','pay_plan_1c')"), 's')
print(f'ИТОГ: FAIL {bad} из {n}' if bad else f'ИТОГ: все {n} проверок прошли'); sys.exit(bool(bad))
