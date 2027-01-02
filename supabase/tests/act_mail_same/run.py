"""Акт сверки: письмо уходит только с тем актом, который человек видел. Всё вымышлено. python3 run.py <база>"""
import os, sys; from qalib import *
H = os.path.dirname(os.path.abspath(__file__)); D = sys.argv[1]; q = lambda s: psql(D, s)
load(D, '/qa/tests/seed_stand.sql'); load(D, H + '/../act_mail/seed.sql')
err = lambda o: o.split('ERROR:')[-1].strip() if isinstance(o, str) else o
def call(fn, p, u='a1'):   # вход человека, с записью
    c = json.dumps({'sub': U(u), 'role': 'authenticated'}); o = q(f"select set_config('request.jwt.claims', '{c}', false), set_config('request.jwt.claim.sub', '{U(u)}', false); set role authenticated; select to_jsonb(public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$::jsonb))")
    l = o.split('\n')[-1]   # пустой ответ базы — строки нет, последней остаётся строка входа
    return err(o) if o.startswith('ERR') else None if l.startswith('{"sub"') else json.loads(l)
k = 0
def key():
    global k; k += 1; return f'22222222-2222-4222-8222-{k:012d}'
ACT = {'cp': 9401, 'act': 'ACT1'}; MAIL = {**ACT, 'to': 'dir@zrazok.invalid', 'subject': 'Акт звірки', 'body': 'Добрий день', 'file': 'Акт.xlsx'}
show = lambda: (call('cp_act_doc', ACT) or {}).get('ver'); rows = lambda: int(q('select count(*) from app_private.cp_act_sends'))
send = lambda ver, **x: call('cp_act_take', {**MAIL, 'key': key(), 'ver': ver, **x})
def act(expr, i='ACT1'): o = q(f"update public.onec_raw set data = {expr} where id = '{i}' and meta = 'Документ.АктСверкиВзаиморасчетов'"); assert not o, o
first = q("select data from public.onec_raw where id = 'ACT1'"); same = lambda: act(f"$z${first}$z$::jsonb")

d = call('cp_act_doc', ACT); v = d.get('ver'); T('показ отдаёт метку акта', bool(v) and len(v) == 32, True); T('второй показ без изменений: метка та же', show() == v and v is not None, True)
t = send(v); T('акт не менялся: строка есть, снимок тот, что показан, метка в снимок и письмо не попадает', [t['doc'] == {x: y for x, y in d.items() if x != 'ver'}, rows()] if isinstance(t, dict) else t, [True, 1])
T('повтор того же нажатия: прежний итог, второй строки нет', [call('cp_act_take', {**MAIL, 'key': f'22222222-2222-4222-8222-{k:012d}', 'ver': v}).get('again'), rows()], [True, 1]); K1 = f'22222222-2222-4222-8222-{k:012d}'

# акт изменился, пока окно открыто
for name, expr in [('сумма строки', "jsonb_set(data, '{ТЧ.ПоДаннымОрганизации,1,Дебет}', '7001')"), ('остаток на начало', "data || '{\"ОстатокНаНачало\": 55}'"), ('дата окончания', "data || '{\"ДатаОкончания\": \"2026-09-30T00:00:00\"}'"), ('номер', "data || '{\"Номер\": \"ТЕСТ0009\"}'"),
                   ('снята отметка «сверен»', "data || '{\"СверкаСогласована\": false}'"), ('стал по упр. учёту', "data || '{\"ПоДаннымУправленческогоУчета\": true}'"), ('строка убрана', "jsonb_set(data, '{ТЧ.ПоДаннымОрганизации}', (data -> 'ТЧ.ПоДаннымОрганизации') - 1)"), ('сторона контрагента', "jsonb_set(data, '{ТЧ.ПоДаннымКонтрагента,0,Кредит}', '1')")]:
    n = rows(); act(expr); T(f'изменилось после показа ({name}): отказ, строки нет', [send(v), rows() - n], ['act_changed', 0]); same()
T('вернулось как было: снова уходит', isinstance(send(v), dict), True)
act("jsonb_set(data, '{ТЧ.ПоДаннымОрганизации,1,Дебет}', '7001')")
T('повтор прежнего нажатия после изменения: прежний итог, не отказ и не второе письмо', [(call('cp_act_take', {**MAIL, 'key': K1, 'ver': v}) or {}).get('again'), q(f"select count(*) from app_private.cp_act_sends where key = '{K1}'")], [True, '1'])
t = send(show()); T('открыли заново: уходит новый акт с новой суммой', float(t['doc']['ours'][0]['d']) if isinstance(t, dict) else t, 7001.0); same()
q("update public.onec_partners set full_name = 'ПП Інша назва' where code_1c = 'PA'"); n = rows(); T('сменилось название контрагента в файле: отказ', [send(v), rows() - n], ['act_changed', 0]); q("update public.onec_partners set full_name = 'ПП «Зразок & <b>Ко</b>»' where code_1c = 'PA'")
act("data || '{\"Комментарий\": \"ВНУТР інше\"}'"); T('внутренний комментарий один-эс в файл не идёт и отправке не мешает', isinstance(send(v), dict), True); same()

# метки нет, чужая, не тот вид
n = rows(); T('без метки, пустая, чужая, не строка: отказ', [call('cp_act_take', {**MAIL, 'key': key()}), send(None), send(''), send('0' * 32), send(5), send((call('cp_act_doc', {**ACT, 'act': 'ACT0'}) or {}).get('ver', 'x')), rows() - n], ['act_changed'] * 6 + [0])
T('плохой адрес и пустой текст названы своими словами', [send(v, to='не адрес'), send(v, body=' ')], ['bad_email', 'bad_text'])
q("update public.onec_raw set removed = true where id = 'ACT1'"); T('акт удалён в один-эс: показа нет, отправка «акта нет»', [call('cp_act_doc', ACT), send(v), rows() - n], [None, 'no_act', 0]); q("update public.onec_raw set removed = false where id = 'ACT1'")
T('сотрудник и директор: закрыто', [x for u in ('c1', 'c3', 'b2') for x in (call('cp_act_doc', ACT, u), call('cp_act_take', {**MAIL, 'key': key(), 'ver': v}, u))], ['not_allowed'] * 6)
T('без входа: закрыто', ['permission denied' in as_user(D, None, f"select public.{f}('{{}}'::jsonb)") for f in ('cp_act_doc', 'cp_act_take')], [True, True])
done()
