# python3 run.py <база с миграцией 20261225_payroll_pays и seed.sql>. Все люди и суммы выдуманы.
import subprocess, sys, json
db = sys.argv[1]; bad = n = 0
def q(sql, ok=True):
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, text=True, capture_output=True)
    if r.returncode and ok: raise SystemExit('БЛОКЕР: ' + r.stderr)
    return r.stdout.strip().split('\n')[-1] if not r.returncode else 'ERR ' + r.stderr
U = lambda x: f'00000000-0000-0000-0000-0000000000{x}'
def T(name, got, want=True):
    global bad, n; n += 1; ok = got == want; bad += not ok
    print(('PASS' if ok else 'FAIL') + ' | ' + name + ('' if ok else f' | {str(got)[:400]}, ждали {str(want)[:200]}'))
def pays(m, u='a1'):
    r = q(f"set role authenticated; select set_config('request.jwt.claims','{{\"role\":\"authenticated\",\"sub\":\"{U(u)}\",\"aal\":\"aal2\"}}',false), set_config('request.jwt.claim.sub','{U(u)}',false); select public.payroll_pays('{m}')", False)
    if r.startswith('ERR'): return r
    r = json.loads(r); return {**r, **{x['k']: x for x in r.get('rows') or []}}
s = 'set session_replication_role = replica;\n'
for u, role in (('a1', 'owner'), ('b1', 'member'), ('b2', 'member'), ('b3', 'member')): s += f"insert into auth.users(id,email) values ('{U(u)}','{u}@test.invalid') on conflict do nothing; insert into public.app_users(user_id,role,full_name,status,email) values ('{U(u)}','{role}','Тест {u}','active','{u}@test.invalid') on conflict (user_id) do update set role=excluded.role, status='active';\n"
for u, a in (('b1', 'salary.sheet'), ('b2', 'salary.sheet'), ('b3', 'cash.journal')): s += f"insert into public.user_access(user_id,area,can_view) values ('{U(u)}','{a}',true) on conflict do nothing;\n"
s += f"insert into public.user_scope(user_id,kind,ref) values ('{U('b1')}','company','*') on conflict do nothing;\n"
q(s)
mon = lambda t, d: q(f"select coalesce(app_private.payroll_req_month('{t}','{d}')::text,'нет')")
for t, d, w in (('11', '2026-12-24', '2026-11-01'), ('12', '2026-01-27', '2025-12-01'), ('01', '2026-02-25', '2026-01-01'), ('остаток 01.2026', '2026-02-25', '2026-01-01'), ('аванс за грудень 25р.', '2026-01-07', '2025-12-01'),
    ('аванс за травень26р.', '2026-06-09', '2026-05-01'), ('аванс за жовтень2026р.', '2026-11-05', '2026-10-01'), ('аванс за липень 2026р.', '2026-08-06', '2026-07-01'), ('аванс декабрь', '2027-01-05', '2026-12-01'), ('Зарплата за май', '2026-06-20', '2026-05-01'),
    ('', '2026-12-11', 'нет'), ('13', '2026-12-11', 'нет'), ('Марченко зп', '2026-12-11', 'нет'), ('Майборода', '2026-12-11', 'нет'), ('до 15.09.2026', '2026-09-11', 'нет'), ('за жовтень и листопад', '2026-12-11', 'нет'), ('листопад 50000 грн', '2026-12-11', '2026-11-01'), ('17295', '2026-12-11', 'нет'),
    ('Зарплата в мае', '2026-06-20', '2026-05-01'), ('11/26', '2026-12-24', '2026-11-01'), ('зп за 12/25', '2026-01-20', '2025-12-01'), ('остаток 01.26', '2026-02-25', '2026-01-01'), ('в марте 26', '2026-04-20', '2026-03-01'), ('у травні', '2026-06-20', '2026-05-01'), ('лютим', '2026-03-20', '2026-02-01'),
    ('11.12', '2026-12-24', 'нет'), ('24.12.26', '2026-12-24', 'нет'), ('11/45', '2026-12-24', 'нет'), ('Мартиненко зп', '2026-04-20', 'нет'), ('має бути', '2026-06-20', 'нет')):
    T(f'месяц из «{t}» от {d}', mon(t, d), w)
r = pays('2026-11-01'); a, m = r['adv'], r['rest']
T('листопад: аванс 300 = заявка 300 = выдано 300', (a['need'], a['req'], a['paid'], [x['no'] for x in a['pays']]), (300, 300, 300, ['РК-АВ']))
T('листопад: зарплата 1000, заявка З-11, ещё не выдана', (m['need'], m['req'], m['paid'], [x['no'] for x in m['reqs']], m['pays']), (1000, 1000, 0, ['З-11'], []))
T('заявка: касса, кто сделал, договор, комментарий', [m['reqs'][0][k] for k in ('desk', 'who', 'cp', 'contract', 'note', 'how', 'due')], ['каса Завод Тест', 'Тест Бухгалтер', 'Відомість Тест', 'Договір Завод Тест', '11', 'month', '2026-09-15'])
T('чужой договор, непроведённая и прочая заявки не попали', [x['no'] for k in ('adv', 'rest') for x in r[k]['reqs']], ['З-АВ', 'З-11'])
o = pays('2026-10-01'); T('жовтень: аванса нет — строки нет', 'adv' in o, False); m = o['rest']
T('жовтень: месяца в комментарии нет — связь по сумме', ([x['no'] for x in m['reqs']], m['reqs'][0]['how']), (['З-10'], 'sum'))
T('жовтень: два ордера, из общего взята только своя часть', ([(x['no'], x['sum']) for x in m['pays']], m['paid']), ([('РК-1', 200), ('РК-2', 500)], 700))
m = pays('2026-09-01')['rest']; T('вересень: заявки нет, у ордера совпала только сумма — «выдано» 0, ордер отдельно на проверку', (m['reqs'], [(x['no'], x['how']) for x in m['pays']], m['paid'], m.get('maybe')), ([], [('РК-9', 'sum')], 0, 555))
T('листопад: аванс по заявке — на проверку ничего', (a['paid'], a.get('maybe')), (300, 0))
# кассир проводит ордера — всё появляется само
q("select public.zz_rko('k-n1','РК-11','2026-12-25 10:00+02',400,'q-main')"); m = pays('2026-11-01')['rest']; T('кассир выдал 400 — видно 400, заявка та же', (m['paid'], [x['no'] for x in m['pays']]), (400, ['РК-11']))
q("select public.zz_rko('k-n2','РК-12','2026-12-26 10:00+02',600,'q-main')"); T('второй ордер на 600 — выплачено всё', pays('2026-11-01')['rest']['paid'], 1000)
q("update public.cash_ops set cancelled_at = now() where onec_id = 'k-n2'"); T('ордер отменили — снова 400', pays('2026-11-01')['rest']['paid'], 400)
q("select public.zz_req('q-main2','З-11/2','2026-12-26 09:00+02',50,'11')"); m = pays('2026-11-01')['rest']; T('вторая заявка за тот же месяц складывается и видна', (m['req'], len(m['reqs'])), (1050, 2))
q("update public.onec_raw set removed = true where id = 'q-main2'"); T('удалили в один-эс — пропала', pays('2026-11-01')['rest']['req'], 1000)
q("select public.zz_rko('k-d1','РК-Д1','2026-10-21 12:00+02',555,null)"); T('два одинаковых ордера без заявки — не угадываем', pays('2026-09-01')['rest']['paid'], 0)
# аванс и зарплата равны (серпень: 250 и 250)
q("select public.zz_rko('k-e1','РК-Е1','2026-08-20 12:00+03',250,null)"); e = pays('2026-08-01')
T('аванс = зарплата, один ордер без заявки — не засчитан дважды и не угадан', (e['adv']['paid'], e['rest']['paid'], e['adv']['pays'], e['rest']['pays']), (0, 0, [], []))
q("select public.zz_req('q-aug','З-8А','2026-08-10 09:00+03',250,'аванс за серпень 2026р.'); select public.zz_rko('k-e2','РК-Е2','2026-08-11 12:00+03',250,'q-aug')"); e = pays('2026-08-01')
T('аванс выдан по заявке — второй ордер ушёл в зарплату, каждый один раз', ([x['no'] for x in e['adv']['pays']], [x['no'] for x in e['rest']['pays']]), (['РК-Е2'], ['РК-Е1']))
# аванс 185 и в червні, и в липні: один ордер без заявки не засчитан в двух месяцах
q("select public.zz_rko('k-j1','РК-Ж1','2026-08-05 12:00+03',185,null)"); T('одинаковый аванс двух месяцев — ордер без заявки не угадан ни там, ни там', [pays(m)['adv']['paid'] for m in ('2026-06-01', '2026-07-01')], [0, 0])
q("select public.zz_req('q-j','З-Ж','2026-08-05 09:00+03',185,'')"); T('заявка без месяца на ту же сумму — тоже не угадана', [len(pays(m)['adv']['reqs']) + len(pays(m)['rest']['reqs']) for m in ('2026-06-01', '2026-07-01')], [0, 0])
q("update public.onec_raw set data = data || '{\"Комментарий\": \"аванс за липень\"}' where id = 'q-j'; update public.onec_raw set data = data || '{\"ДокументОснование\": \"Документ.ЗаявкаНаРасходованиеСредств:q-j\"}' where id = 'k-j1'"); T('указали месяц и заявку — засчитан один раз, в липні', [pays(m)['adv']['paid'] for m in ('2026-06-01', '2026-07-01')], [0, 185])
q("select public.zz_rko('k-j2','РК-Ж2','2026-08-06 12:00+03',715,null)"); e = pays('2026-07-01')['rest']; T('сумма только одного месяца — ордер без заявки найден, но не «выдано»', ([x['no'] for x in e['pays']], e['paid'], e.get('maybe')), (['РК-Ж2'], 0, 715))
q("select public.zz_req('q-j2','З-Ж2','2026-08-06 09:00+03',715,'зп липень'); update public.onec_raw set data = data || '{\"ДокументОснование\": \"Документ.ЗаявкаНаРасходованиеСредств:q-j2\"}' where id = 'k-j2'"); e = pays('2026-07-01')['rest']; T('в один-эс указали заявку — стало «выдано»', (e['paid'], e.get('maybe'), [x['how'] for x in e['pays']]), (715, 0, ['req']))
# сумма в один-эс не число
q("update public.onec_raw set data = data || '{\"СуммаДокумента\": \"\"}' where id = 'q-aug'"); e = pays('2026-08-01')
T('пустая сумма заявки — ведомость работает, сумма «неизвестна», не ноль', (e['adv'].get('req', 'нет') if isinstance(e, dict) else e, e['adv']['paid'] if isinstance(e, dict) else e), (None, 250))
q("update public.onec_raw set data = data || '{\"СуммаДокумента\": \"250,00\"}' where id = 'q-aug'"); T('сумма с запятой читается', pays('2026-08-01')['adv']['req'], 250)
T('payroll_num: пусто, буквы, пробелы', q("select concat_ws('|', coalesce(app_private.payroll_num('')::text,'-'), coalesce(app_private.payroll_num('н/д')::text,'-'), app_private.payroll_num(' 12.5 '))"), '-|-|12.5')
# права
b = pays('2026-11-01', 'b1'); T('бухгалтер без журнала кассы: заявка видна, выдачи и ордеров нет', (b['rest']['req'], b['rest']['closed'], b['rest']['paid'], b['rest']['pays'], b['adv']['paid'], b['adv']['pays']), (1000, True, None, [], None, [])); T('и суммы на проверку ему нет', (b['rest'].get('maybe', 'нет поля'), b['adv'].get('maybe', 'нет поля')), (None, None))
T('в ответе ему нет ни номера, ни кассы ордера', [w for w in ('РК-11', 'РК-АВ', 'Каса Завод Тест', 'dd01') if w in json.dumps(b, ensure_ascii=False)], [])
T('та же метка и там, где ордеров нет: по ней не узнать, выдавали ли', pays('2026-09-01', 'b1')['rest']['closed'], True)
T('владелец: ордер и сумма видны', (pays('2026-11-01')['rest']['closed'], [x['no'] for x in pays('2026-11-01')['rest']['pays']]), (False, ['РК-11']))
q(f"insert into public.user_access(user_id,area,can_view) values ('{U('b1')}','cash.journal',true) on conflict do nothing"); b = pays('2026-11-01', 'b1')
T('журнал кассы есть, эта касса чужая — всё равно закрыто', (b['rest']['closed'], b['rest']['paid'], b['rest']['pays']), (True, None, []))
q(f"insert into public.user_scope(user_id,kind,ref) values ('{U('b1')}','desk','00000000-0000-0000-0000-00000000dd01') on conflict do nothing"); b = pays('2026-11-01', 'b1')
T('дали и кассу — ордер виден', (b['rest']['closed'], b['rest']['paid'], [x['no'] for x in b['rest']['pays']]), (False, 400, ['РК-11']))
T('без права на ведомость — отказ', 'not_allowed' in str(pays('2026-11-01', 'b3')))
T('без входа — отказ', q("set role anon; select public.payroll_pays('2026-11-01')", False).startswith('ERR'))
b = pays('2026-11-01', 'b2'); T('кому видны не все люди ведомости — общих сумм нет', b.get('on') is False and 'rows' not in b or {'on': b.get('on')}, True)
q("update public.payroll_settings set pay_contract_1c = null where id = 1"); T('договор не указан — блока нет', pays('2026-11-01').get('on'), False); q("update public.payroll_settings set pay_contract_1c = 'dg-zavod' where id = 1")
print(f'ИТОГО: {n - bad} из {n}'); sys.exit(1 if bad else 0)
