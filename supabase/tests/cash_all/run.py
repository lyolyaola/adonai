#!/usr/bin/env python3
"""Стыки кассовых доработок в одной сборке. python3 run.py <база: вся сборка + cash_to_1c/seed.sql + cash_split/seed.sql>. FAIL -> код 1. Данные выдуманные."""
import json, subprocess, sys, uuid
DB = sys.argv[1]; bad = cnt = 0; U = lambda x: '00000000-0000-0000-0000-0000000000' + x
D = {k: f'00000000-0000-0000-0000-00000000d00{k}' for k in range(1, 6)}
def sql(q, u=None):
    pre = f"set role authenticated; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': 'authenticated'})}', false), set_config('request.jwt.claim.sub', '{U(u)}', false);" if u else ''
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], input=pre + q, text=True, capture_output=True)
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.rstrip('\n').split('\n')[-1]
def rpc(fn, p, u='a3'):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$)", u); return o if o.startswith('ERR') or not o else json.loads(o)
def T(n, got, want):
    global bad, cnt; cnt += 1; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
ART = lambda k: 'Справочник.СтатьиДвиженияДенежныхСредств:' + k; SALE = lambda x: 'Документ.РеализацияТоваровУслуг:' + x
def save(u='a3', **k):
    d = dict(id=None, desk_id=D[1], direction='out', kind='supplier', amount=41, counterparty_id=9001, company_id=None, purpose='Оплата', bills={}); d.update(k); return rpc('cash_op_save', d, u)
ver = lambda i: int(sql(f"select ver from app_private.cash_1c where op_id = {i}") or 0); doc = lambda i: json.loads(sql(f"select app_private.cash_1c_doc({i})"))
pur = lambda i: sql(f"select purpose from public.cash_ops where id = {i}")
sql(f"""update public.onec_raw set data = data || '{{"ОсновнаяСтатьяДвиженияДенежныхСредств":"{ART('i2')}"}}' where meta = 'Справочник.ДоговорыКонтрагентов' and id in ('c1', 'b1');
insert into public.user_access(user_id, area, can_view, can_edit) select '{U('a3')}', 'data.free_text', true, false on conflict do nothing; select app_private.settle_run()""")

# 1. статья и отправка в один-эс
at = sql("select to_char(now() - interval '1 hour', 'YYYY-MM-DD\"T\"HH24:MI:SSOF')")
a = save(contract_1c='c1', item_1c=ART('i2'), op_at=at); v = ver(a); T('ордер со статьёй встал в очередь', (v > 0, doc(a)['f']['item']), (True, ART('i2')))
save(id=a, contract_1c='c1', item_1c=ART('i2'), op_at=at); T('пересохранили без изменений: новой версии нет', ver(a), v)
save(id=a, contract_1c='c1', item_1c=ART('i3'), op_at=at); T('сменили только статью: в один-эс уйдёт новая версия', (ver(a), doc(a)['f']['item']), (v + 1, ART('i3')))
b = save(); T('ордер без своей статьи: одна версия, статья из договора', (ver(b), doc(b)['f']['item']), (1, ART('i2')))

# 2. отбор по статье в журнале, в кассовой книге и в списке значений
C = lambda op, x: dict(conds=[dict(f='item', op=op, v=[x])])
vals = [x['n'] for x in rpc('cash_flt', dict(action='values', field='item'))]; T('статья из договора есть в списке отбора', 'Інші витрати' in vals, True)
J = lambda **k: rpc('cash_journal', dict(desk=D[1], **k)); ids = lambda r: [x['id'] for x in r['rows']] if isinstance(r, dict) else r
T('и в быстром списке «Статья» над журналом', 'Інші витрати' in rpc('cash_item_names', dict(q='Інш')), True)
T('журнал: отбор по этой статье находит ордер', a in ids(J(**C('in', 'Інші витрати'))), True)
day = sql("select (now() at time zone 'Europe/Kyiv')::date"); was = sql("select ((now() - interval '1 hour') at time zone 'Europe/Kyiv')::date")  # ордер внесён часом раньше: сразу после полуночи это вчера
bk = rpc('cash_book', dict(desk=D[1], **{'from': was, 'to': day}, **C('in', 'Інші витрати')))
S = json.dumps(bk, ensure_ascii=False); T('кассовая книга: тот же отбор находит тот же ордер', (f'"id": {a}' in S or f'"id":{a}' in S, f'"id": {b}' in S), (True, False))
bi = rpc('cash_book', dict(desk=D[1], **{'from': was, 'to': day}, items=['Інші витрати'])); T('кассовая книга: отбор «Статья» из шапки тоже', f'"id": {a}' in json.dumps(bi), True)

# 3. расшифровка по накладным вместе со статьёй
s = save(direction='in', kind='buyer', counterparty_id=9101, amount=6500, op_at=at, item_1c=ART('i3'), split=[dict(contract='b1', doc=SALE('A'), amt=6000), dict(contract='b1', amt=500)])
x = doc(s); T('ПКО по накладным: статья, договор и строки уходят в один-эс', (x['f'].get('item'), x['f']['contract'][-2:], sorted((float(l['sum']), l['doc']) for l in x['lines'])), (ART('i3'), 'b1', [(500.0, ''), (6000.0, SALE('A'))]))
v = ver(s); save(id=s, direction='in', kind='buyer', counterparty_id=9101, amount=6500, op_at=at, item_1c=ART('i2'), split=[dict(contract='b1', doc=SALE('A'), amt=6000), dict(contract='b1', amt=500)])
T('сменили статью, накладные те же: новая версия одна, строки целы', (ver(s), doc(s)['f']['item'], len(doc(s)['lines'])), (v + 1, ART('i2'), 2))

# 4. ввод строкой в журнале: договор, статья и очередь в один-эс — как из формы
k = str(uuid.uuid4()); r = rpc('cash_fast', dict(action='post', rows=[dict(id=k, data=dict(desk=D[1], dt=day, out='77', cp='9001', kind='supplier', purp='Рядком'))]))
f = r['rows'][0].get('op') if isinstance(r, dict) else None; T('строка журнала провелась', (f is not None, r if f is None else ''), (True, ''))
T('у неё договор и статья из договора, ордер ждёт отправки', (sql(f"select contract_1c from public.cash_ops where id = {f}"), doc(f)['f'].get('item'), doc(f)['f']['basis'], ver(f) > 0), ('c1', ART('i2'), 'Рядком', True))
r2 = rpc('cash_fast', dict(action='post', rows=[dict(id=k, data=dict(desk=D[1], dt=day, out='77', cp='9001', kind='supplier', purp='Рядком'))])); T('повтор той же строки второй ордер не создаёт', r2['rows'][0].get('op'), f)

# 5. назначение, которого человек не видит, правкой не стирается
o = save(purpose='Тайна комерційна'); sql(f"delete from public.user_access where user_id = '{U('a3')}' and area = 'data.free_text'")
seen = next(y for y in J()['rows'] if y['id'] == o); T('без права на комментарии назначение не показано', 'Тайна' in json.dumps(seen, ensure_ascii=False), False)
save(id=o, amount=42, purpose=''); T('кассир исправил сумму: назначение осталось', (pur(o), float(sql(f'select amount from public.cash_ops where id = {o}'))), ('Тайна комерційна', 42.0))
save(id=o, amount=42, purpose='Нове'); T('кассир вписал своё назначение: записано', pur(o), 'Нове')
sql(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}', 'data.free_text', true, false) on conflict do nothing")
IB = 'Рахунок UA213223130000026007233566001 за сир'; o = save(purpose=IB); m = sql(f"select app_private.mask_acc_text($q${IB}$q$)")
save(id=o, amount=43, purpose=m); T('счёт показан со звёздочками: при правке в базе остался настоящий', (m != IB, pur(o)), (True, IB))
save(id=o, amount=43, purpose=m.replace('за сир', 'за молоко') + ', грудень'); T('слова рядом со счётом исправлены: счёт остался настоящий', pur(o), IB.replace('за сир', 'за молоко') + ', грудень')
I2 = 'З UA213223130000026007233566001 на UA903052992990004149123456789, картка 4149 4993 1234 5678 до 25.12'; sql(f"update public.cash_ops set purpose = $q${I2}$q$ where id = {o}"); m2 = sql(f"select app_private.mask_acc_text($q${I2}$q$)")
save(id=o, amount=43, purpose='Повернення. ' + m2 + '!'); T('два счёта и карта: каждый на своём месте', (m2.count('…'), pur(o)), (3, 'Повернення. ' + I2 + '!'))
m2 = sql(f"select app_private.mask_acc_text($q$Повернення. {I2}!$q$)"); save(id=o, amount=43, purpose=m2.replace('З UA…6001 ', '')); T('один счёт стёрт вручную: стёрт только он', pur(o), 'Повернення. ' + I2.replace('З UA213223130000026007233566001 ', '') + '!')
# метки поменяли местами, повторили, вписали новую (Дот, 26.12.2026). Номера выдуманные; пишет кассир под своей ролью
N1, N2, N1b = 'UA213223130000026007233561111', 'UA903052992990004149123452222', 'UA773223130000026007999991111'; K = '4149 4993 1234 5678'
put = lambda s: sql(f"update public.cash_ops set purpose = $q${s}$q$ where id = {o}"); edit = lambda s, a=43: save(id=o, amount=a, purpose=s); amt = lambda: float(sql(f'select amount from public.cash_ops where id = {o}'))
put(f'{N1}; {N2}'); edit('UA…2222; UA…1111'); T('две метки поменяли местами: номера переехали вместе с ними', pur(o), f'{N2}; {N1}')
put(f'З {N1} на {N2} за сир'); edit('На UA…2222 із UA…1111 за молоко'); T('поменяли местами и поправили слова', pur(o), f'На {N2} із {N1} за молоко')
put(f'{N1}; картка {K}'); edit('картка …5678; UA…1111'); T('счёт и карту поменяли местами', pur(o), f'картка {K}; {N1}')
put(f'З {N1} на {N2}'); edit('на UA…2222'); T('первый счёт стёрт: второй остался своим', pur(o), f'на {N2}')
put(f'З {N1}'); edit('З UA…1111, повторно UA…1111'); T('метку повторили: номер один и тот же', pur(o), f'З {N1}, повторно {N1}')
P1 = 'UA21 3223 1300 0002 6007 2335 6111 1'; put(f'{N1} або {P1}'); r = edit('UA…1111 (рахунок)'); T('один счёт записан слитно и с пробелами: это один номер', (pur(o), str(r).startswith('ERR')), (f'{N1} (рахунок)', False))
put(f'З {N1}'); r = edit('З UA…1111 на UA…9999', 44); T('вписали метку, которой не было: отказ, прежнее цело', (r, pur(o), amt()), ('ERR pur_acc_new', f'З {N1}', 43.0))
put(f'З {N1} на {N1b}'); r = edit('на UA…1111', 44); T('одинаковые последние цифры, один стёрт: отказ, прежнее цело', (r, pur(o), amt()), ('ERR pur_acc_same', f'З {N1} на {N1b}', 43.0))
r = edit('З UA…1111 на UA…1111', 44); T('одинаковые последние цифры, назначение не трогали: сумма записана, оба номера целы', (pur(o), amt()), (f'З {N1} на {N1b}', 44.0))
r = edit(f'З {N1b}'); T('вписали номер целиком: записан он', pur(o), f'З {N1b}')
put('Без рахунку'); r = edit('Дивись …2026'); T('номеров не было: многоточие с цифрами — просто текст', pur(o), 'Дивись …2026')
# метку испортили: дописали или стёрли цифру, приклеили букву, поставили точки вместо многоточия (Дот, 26.12.2026, второе письмо). Отказ, прежнее цело, номер не показан
K16 = '4149499312345678'; mask = lambda s: sql(f"select app_private.mask_acc_text($q${s}$q$)")
def no(name, old, typed, code='pur_acc_new'):
    put(old); sql(f"update public.cash_ops set amount = 43 where id = {o}"); r = edit(typed, 44); T('испорченная метка, ' + name + ': отказ, прежнее цело', (r, pur(o), amt()), ('ERR ' + code, old, 43.0))
def yes(name, old, typed, want):
    put(old); r = edit(typed, 44); P = pur(o); vis = ''.join(c for c in mask(P) if c.isdigit()); T(name, (P, amt(), any(''.join(c for c in n if c.isdigit()) in vis for n in (N1, N2, K, K16))), (want, 44.0, False))
no('дописали цифру', f'З {N1}', 'З UA…11119'); no('стёрли цифру', f'З {N1}', 'З UA…111'); no('исправили цифру', f'З {N1}', 'З UA…1112'); no('стёрли все цифры', f'З {N1}', 'З UA…')
no('стёрли буквы', f'З {N1}', 'З …1111'); no('маленькие буквы', f'З {N1}', 'З ua…1111'); no('приклеили букву впереди', f'З {N1}', 'З XUA…1111'); no('приклеили цифру впереди', f'З {N1}', 'З 5UA…1111'); no('приклеили букву сзади', f'З {N1}', 'З UA…1111x')
no('без многоточия', f'З {N1}', 'З UA1111'); no('три точки', f'З {N1}', 'З UA...1111 за сир'); no('пробел внутри', f'З {N1}', 'З UA… 1111'); no('два многоточия', f'З {N1}', 'З UA……1111')
no('карта, приклеили букву', f'Картка {K16}', 'Картка a…5678'); no('карта, буква сзади', f'Картка {K16}', 'Картка …5678x'); no('карта, дописали цифру', f'Картка {K}', 'Картка …56789'); no('карта, стёрли цифру', f'Картка {K}', 'Картка …567'); no('карта, точки', f'Картка {K}', 'Картка ...5678')
no('вторая из двух', f'{N1}; {N2}', 'UA…1111; UA…22222'); no('испорчена вместе с перестановкой', f'{N1}; {N2}', 'UA…222; UA…1111')
z = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-v', f'op={o}', '-d', DB, '-f', __file__.rsplit('/', 1)[0] + '/labels.sql'], text=True, capture_output=True)
T('любая правка в один знак рядом с меткой: номер не испорчен и не показан', (z.stdout.strip() or z.stderr.strip()[-200:]), '0/0/true/true')
yes('рядом с меткой дописали дату и сумму: номер цел и скрыт', f'З {N1}', 'З UA…1111 25.12, 1500 грн', f'З {N1} 25.12, 1500 грн'); yes('рядом с картой дописали дату: номер цел и скрыт', f'Картка {K}', 'Картка …5678 25.12.2026', f'Картка {K} 25.12.2026')
yes('знаки и украинские буквы вплотную: номер цел и скрыт', f'З {N1}', '(UA…1111)грн', f'({N1})грн'); yes('обычное многоточие рядом со счётом остаётся', f'З {N1}', 'За сир… Milka… 10…15 кг, UA…1111', f'За сир… Milka… 10…15 кг, {N1}')
yes('многоточие с цифрами было и раньше: остаётся', f'План …2025, {N1}', 'UA…1111, план …2025', f'{N1}, план …2025'); yes('метку стёрли, число осталось: это просто текст', f'З {N1}', 'Замовлення 1111', 'Замовлення 1111')
yes('вместо метки вписали другой номер целиком', f'З {N1}', f'З {N2}', f'З {N2}'); yes('номер вписали с пробелами', f'З {N1}', f'З {P1}', f'З {P1}')
put(f'З {N1}'); save(id=o, amount=43, purpose='Без рахунків'); T('назначение переписано целиком: записано новое', pur(o), 'Без рахунків'); save(id=o, amount=43, purpose=IB)
save(id=o, amount=43, purpose=''); T('кто видит назначение, может его стереть', pur(o), '')
t = rpc('cash_transfer_save', dict(id=None, from_desk=D[1], to_desk=D[3], amount=10, purpose='Для Заходу')); sql(f"delete from public.user_access where user_id = '{U('a3')}' and area = 'data.free_text'")
rpc('cash_transfer_save', dict(id=t, from_desk=D[1], to_desk=D[3], amount=11, purpose='')); T('перемещение: назначение тоже не стёрлось, в обеих кассах', sql(f"select string_agg(distinct purpose || amount, ',') from public.cash_ops where id = {t} or pair_id = {t}"), 'Для Заходу11.00')
sql(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}', 'data.free_text', true, false) on conflict do nothing"); sql(f"update public.cash_ops set purpose = $q${IB}$q$ where id = {t} or pair_id = {t}")
rpc('cash_transfer_save', dict(id=t, from_desk=D[1], to_desk=D[3], amount=11, purpose=m + ' (інкасація)')); T('перемещение: слова исправлены, счёт остался настоящий, в обеих кассах', sql(f"select string_agg(distinct purpose, '|') from public.cash_ops where id = {t} or pair_id = {t}"), IB + ' (інкасація)')
sql(f"update public.cash_ops set purpose = $q${N1}; {N2}$q$ where id = {t} or pair_id = {t}"); both = lambda: sql(f"select string_agg(distinct purpose || ' ' || amount, '|') from public.cash_ops where id = {t} or pair_id = {t}")
rpc('cash_transfer_save', dict(id=t, from_desk=D[1], to_desk=D[3], amount=11, purpose='UA…2222; UA…1111')); T('перемещение: метки местами, в обеих кассах номера верные', both(), f'{N2}; {N1} 11.00')
r = rpc('cash_transfer_save', dict(id=t, from_desk=D[1], to_desk=D[3], amount=12, purpose='UA…9999')); T('перемещение: новая метка — отказ, обе половины прежние', (r, both()), ('ERR pur_acc_new', f'{N2}; {N1} 11.00'))
T('служебная проверка назначения снаружи закрыта', 'permission denied' in sql(f"select app_private.cash_pur_text({o}, '')", 'a3'), True)
print(f'Итог: {cnt - bad} из {cnt}'); sys.exit(1 if bad else 0)
