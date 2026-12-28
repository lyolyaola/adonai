#!/usr/bin/env python3
"""Пояснения из один-эс в «Комментарии»: что показываем, чего не придумываем, права, ордера не меняются. python3 run.py <база>. Данные выдуманные."""
import json, subprocess, sys
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D2 = '00000000-0000-0000-0000-00000000d002'; bad = 0
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip().split('\n')[-1]
one = lambda q: sql(q, None, None)
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
err = lambda r: r.split('ERROR:')[-1].strip().split(': ')[-1] if isinstance(r, str) else r
SIG = "select md5(string_agg(c::text, '|' order by c.id)) from public.cash_ops c"; before = one(SIG)
ID = {i: int(one(f"select id from public.cash_ops where onec_no = 'МК{i}'")) for i in range(1, 8)}
def N(u='a3', ids=None):
    o = sql(f"select public.cash_notes($j${json.dumps({'ops': ids or list(ID.values())})}$j$)", u); return o if o.startswith('ERR') else {k: json.loads(o).get(str(v), {}) for k, v in ID.items()}
r = N(); g = lambda i, *k: {x: r[i][x] for x in k if x in r[i]}
T('подотчёт: комментарий ордера, назначение денег, подразделение', g(1, 'comment', 'aim', 'dept', 'blank', 'what', 'who'), {'comment': 'на бензин', 'aim': 'Відрядження', 'dept': 'Транспорт'})
T('подотчёт без комментария: на что ушло, из авансового отчёта; «литры*цена» — просто статья', (sorted(r[2].get('what', [])), r[2].get('blank')), (['Пальне', 'Ремонт авто: фільтр масляний'], None))
T('нигде не написано (отчёт снят): так и сказано, ничего не придумано', g(3, 'blank', 'what', 'comment'), {'blank': True})
T('поставщик: из заявки, через кого, договор и его вид, статья', g(4, 'what', 'who', 'ct', 'ctk', 'items', 'blank'), {'what': ['За пакети та етикетку'], 'who': 'Перевіркін Іван', 'ct': 'Договір 1', 'ctk': 'С поставщиком', 'items': ['Оплата постачальнику']})
T('номер счёта в тексте накладной скрыт, если на него нет права', ('UA213223130000026007233566001' in json.dumps(r[5]), 'рахунок' in json.dumps(r[5], ensure_ascii=False)), (False, True))
T('ордер из расшифровки (id с двоеточием) находит свой документ; «Синій Олег» — тот же «Постачальник Синій»', (r[5].get('ct'), 'who' in r[5]), ('Договір 1', False))
T('покупатель: договор из расшифровки, комментарий накладной «на что» не выдаём', g(6, 'ct', 'ctk', 'items', 'what', 'blank'), {'ct': 'Договір 2', 'ctk': 'С покупателем', 'items': ['Оплата покупателя']})
T('зарплата без слов: ничего лишнего и не «не написано»', r[7], {})
T('ордер сайта: пояснений нет', json.loads(sql("select public.cash_notes('{\"ops\":[999999]}')", 'a3')), {})
one(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}','data.iban_full',true,false) on conflict do nothing"); T('с правом на номера счёт виден', 'UA213223130000026007233566001' in json.dumps(N()[5]), True); one(f"delete from public.user_access where user_id='{U('a3')}' and area='data.iban_full'")
r = N('a5'); T('без права на комментарии: текстов нет, договор и статья есть', (any(k in r[i] for i in r for k in ('comment', 'what', 'blank')), r[4].get('ct')), (False, 'Договір 1'))
one(f"insert into public.app_users(user_id, role, full_name, status, email, sections, is_director) values ('{U('a5')}','member','x','active','a5@test','{{cash}}',false) on conflict do nothing; delete from public.user_scope where user_id='{U('a5')}' and kind='desk'; insert into public.user_scope(user_id, kind, ref) values ('{U('a5')}','desk','00000000-0000-0000-0000-00000000d001')")
T('чужая касса: пусто', any(N('a5').values()), False)
one(f"delete from public.user_access where user_id='{U('a5')}'"); T('без кассы: отказ', err(N('a5')), 'not_allowed'); T('без входа: отказ', err(sql("select public.cash_notes('{\"ops\":[1]}')", None, 'anon')).startswith('permission denied'), True)
T('больше тысячи за раз нельзя', err(N('a3', list(range(1, 1002)))), 'bad_row'); T('мусор вместо списка', err(sql("select public.cash_notes('{\"ops\":7}')", 'a3')), 'bad_row')
T('ордера не изменились', one(SIG), before)
print(f'Ошибок: {bad}' if bad else 'Всё прошло'); sys.exit(1 if bad else 0)
