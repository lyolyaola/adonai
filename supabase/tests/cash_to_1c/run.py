#!/usr/bin/env python3
"""Касса на сайте -> один-эс: долги, перемещения, отправка. python3 run.py <база>. FAIL -> код 1.
Один-эс здесь выдуманный (класс Onec): он читает ту же очередь и отвечает так же, как обработка АдонайОрдера, но это НЕ проверка самой один-эс."""
import json, subprocess, sys, threading
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; bad = 0; cnt = 0
D = {k: f'00000000-0000-0000-0000-00000000d00{k}' for k in range(1, 6)}; C = {k: f'00000000-0000-0000-0000-00000000c00{k}' for k in (1, 2)}
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], input=pre + q, text=True, capture_output=True)
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.rstrip('\n').split('\n')[-1] if pre else r.stdout.rstrip('\n')
one = lambda q: sql(q, None, None); num = lambda q: float(one(q) or 0)
J = lambda p: "$j$" + json.dumps(p, ensure_ascii=False) + "$j$"
def rpc(u, fn, p):
    o = sql(f"select public.{fn}({J(p)})", u); return o if o.startswith('ERR') or not o else json.loads(o)
F = lambda u='a3', **p: rpc(u, 'cash_1c', p)
def T(n, got, want):
    global bad, cnt; cnt += 1; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
def save(u='a3', **k):
    d = dict(id=None, desk_id=D[1], direction='out', kind='supplier', amount=100, counterparty_id=9001, company_id=None, purpose='Оплата', bills={}); d.update(k); return rpc(u, 'cash_op_save', d)
def move(u='a3', **k):
    d = dict(id=None, from_desk=D[1], to_desk=D[2], amount=1000, purpose=''); d.update(k); return rpc(u, 'cash_transfer_save', d)
cancel = lambda i, u='a3': sql(f"select public.cash_op_cancel({i}, 'помилка')", u)
debt = lambda c: num(f"select coalesce(sum(amt),0) from app_private.settle_mov where contract='{c}'")
bal = lambda k: num(f"select app_private.cash_balance('{D[k]}')")
z = lambda i: json.loads(one(f"select to_jsonb(z) from app_private.cash_1c z where op_id={i}") or 'null')
mark = lambda i: (F(action='marks', ids=[i]) or {}).get(str(i)); st = lambda i: (mark(i) or {}).get('st')
op = lambda i: json.loads(one(f"select to_jsonb(o) from public.cash_ops o where id={i}"))
sync = lambda: json.loads(one('select app_private.onec_cash_sync(3000)')); settle = lambda: one('select app_private.settle_run()')

class Onec:
    """Выдуманная один-эс: ищет документ по ключу, создаёт или меняет, помечает на удаление, отвечает. Копия возвращается обычным обменом."""
    def __init__(s): s.docs = {}; s.fail = {}; s.lose_ack = False; s.created = 0; s.draft = False
    def run(s, base='КОПИЯ', echo=True):
        t = one(f"select public.exchange_cash_queue('{base}', 50)"); s.text = t
        if not t.endswith(f"done={t.count(chr(10) + 'end=') + (1 if t.startswith('end=') else 0)}") and 'done=' in t: raise Exception('очередь обрезана')
        got, cur, ack = [], None, []
        for l in t.split('\n'):
            k, _, v = l.partition('=')
            if k == 'doc': cur = {'uid': v, 'lines': []}
            elif k == 'line': a, _, b = v.partition(' '); cur['lines'].append((float(a), b))
            elif k == 'end': got.append(cur); cur = None
            elif cur is not None: cur[k] = v
        for d in got:
            if d['uid'] in s.fail: ack.append(f"{d['uid']}|{d['ver']}|err|{s.fail[d['uid']]}"); continue
            old = s.docs.get(d['uid'])
            if s.draft and old and old['posted']: ack.append(f"{d['uid']}|{d['ver']}|err|Документ в один-эс уже проведён"); continue
            if d['del'] == '1':
                if old: old['deleted'] = True
            else:
                if not old: s.created += 1
                s.docs[d['uid']] = {**d, 'no': old['no'] if old else f"МК-{900 + s.created}", 'deleted': False, 'posted': not s.draft}
            ack.append(f"{d['uid']}|{d['ver']}|{'draft' if s.draft and d['del'] != '1' else 'ok'}|{s.docs.get(d['uid'], {}).get('no', '')}")
        if ack and not s.lose_ack: one("select public.exchange_cash_ack($t$" + '\n'.join(ack) + "$t$)")
        if echo: s.echo([d['uid'] for d in got])
        return got
    def echo(s, ids=None):
        for u in ids if ids is not None else list(s.docs):
            d = s.docs.get(u)
            if d and not d.get('posted', True): continue  # непроведённые обмен не присылает
            if not d or d['meta'].endswith('Средств'):
                if d: one(f"select public.t_move('{u}', now(), '{d['kassa'].split(':')[1]}', '{d['kassa2'].split(':')[1]}', {d['sum']}, {str(d['deleted']).lower()})")
                continue
            ls = [{'НомерСтроки': i + 1, 'ДоговорКонтрагента': d.get('contract'), 'СуммаПлатежа': a, 'СуммаВзаиморасчетов': a, 'ДокументРасчетовСКонтрагентом': b or None, 'СтатьяДвиженияДенежныхСредств': d.get('item')} for i, (a, b) in enumerate(d['lines'])]
            r = {'Номер': d['no'], 'ВидОперации': 'Перечисление.В:' + d['vid'], 'Касса': d['kassa'], 'Организация': d['org'], 'Контрагент': d.get('cp'), 'СуммаДокумента': float(d['sum']), 'Подразделение': d.get('dept'), 'СтатьяДвиженияДенежныхСредств': d.get('item'), 'ТЧ.РасшифровкаПлатежа': ls}
            one(f"select public.t_doc('{d['meta'].split('.')[1]}', '{u}', to_timestamp('{d['date']}','YYYYMMDDHH24MISS'), {J(r)}, {str(d['deleted']).lower()})")
X = Onec(); ONEC_ROWS = lambda: int(num("select count(*) from public.cash_ops where onec_id is not null")); ALL = lambda: int(num("select count(*) from public.cash_ops"))

# ---------- 1. долги ----------
settle(); d0, e0 = debt('c1'), debt('c2')
T('исходный долг: две накладные минус оплата, как в один-эс', (d0, e0), (-1400.0, 750.0))
o1 = save(amount=300); T('оплата поставщику, внесённая только на сайте, сразу уменьшает долг', debt('c1') - d0, 300.0)
T('договор подставлен как в прошлый раз', op(o1)['contract_1c'], 'c1')
b1 = save(direction='in', kind='buyer', counterparty_id=9002, amount=200); T('оплата покупателя уменьшает его долг', debt('c2') - e0, -200.0)
settle(); T('открытая накладная: закрывается самая старая', one("select open from app_private.settle_doc where doc like '%:n1'"), '-600.00')
save(id=o1, desk_id=None, amount=350) ; T('правка суммы меняет долг, а не добавляет', debt('c1') - d0, 350.0)
save(id=o1, desk_id=None, amount=350, contract_1c='c1b'); T('сменили договор: долг ушёл на другой', (debt('c1') - d0, debt('c1b')), (0.0, 350.0))
save(id=o1, desk_id=None, amount=350, contract_1c='c1'); T('вернули договор', (debt('c1') - d0, debt('c1b')), (350.0, 0.0))
o2 = save(amount=50); cancel(o2); T('отмена возвращает долг', debt('c1') - d0, 350.0)
T('чужой договор не принимается', save(contract_1c='c2'), 'ERR bad_contract'); T('удалённый договор не принимается', save(contract_1c='c1x'), 'ERR bad_contract')
r1 = save(direction='in', kind='supplier_return', amount=40, contract_1c='c1'); r2 = save(kind='buyer_refund', counterparty_id=9002, amount=30)
T('возврат от поставщика и возврат покупателю: знак как в один-эс', (debt('c1') - d0, debt('c2') - e0), (310.0, -170.0)); cancel(r1); cancel(r2)
o6 = save(counterparty_id=9006, amount=70); T('два договора без истории: сам не выбирает, долг не трогает, ордер помечен', (op(o6)['contract_1c'], debt('c6a') + debt('c6b'), mark(o6)['why']), (None, 0.0, 'contract'))
save(id=o6, desk_id=None, counterparty_id=9006, amount=70, contract_1c='c6b'); T('выбрали договор: долг и отметка на месте', (debt('c6b'), op(o6)['contract_1c']), (70.0, 'c6b'))
o7 = save(counterparty_id=9006, amount=5); T('дальше берётся последний выбранный', op(o7)['contract_1c'], 'c6b'); cancel(o7)
o5 = save(counterparty_id=9005, amount=80); T('один договор: подставлен', op(o5)['contract_1c'], 'c5')
save(id=o5, desk_id=None, counterparty_id=9001, amount=80); T('сменили контрагента: договор другого не остаётся', (op(o5)['contract_1c'], debt('c5')), ('c1', 0.0)); cancel(o5)
o4 = save(desk_id=D[4], amount=11); T('касса без пары в один-эс: долг меняется, отправлять некуда', (debt('c1') - d0, z(o4)), (361.0, None)); cancel(o4)
rt = save(direction='in', kind='retail', counterparty_id=None, shop_1c='w1', amount=900); T('розничная выручка долгов не трогает, магазин виден в журнале', (debt('c1') - d0, op(rt)['counterparty_name']), (350.0, 'ТТ Ромашка'))
inf = json.loads(one("select app_private.settle_doc_info('Документ.ПоступлениеТоваровУслуг:n1')")) if not settle().startswith('ERR') else []
T('в накладной видно, каким ордером сайта она оплачена', [(x['kind'], x['no'][:3], x['cash_id'], x['desk']) for x in inf if x['doc'].startswith('Касса')], [('Документ.РасходныйКассовыйОрдер', 'РКО', o1, 'Каса Центр')])
lk = json.loads(sql("select app_private.settle_doc_links('Документ.ПоступлениеТоваровУслуг:n1', true)", 'a1', None) or '[]')
one("insert into public.user_access(user_id, area, can_view, can_edit) values ('" + U('a3') + "','ref.cps',true,false) on conflict (user_id, area) do update set can_view = true")
cs = rpc('a3', 'cp_settle', {'cp': 9001}); T('карточка контрагента: остаток по договору с ордером сайта', [c['balance'] for c in cs['contracts'] if c['contract'] == 'c1'], [-1050])

# ---------- 2. касса ещё в один-эс: ничего не меняется ----------
T('в кассу, которая ведётся в один-эс, на сайте не внести', save(desk_id=D[2]), 'ERR desk_1c'); T('задним числом до перехода тоже', save(op_at=one("select (now() - interval '12 days')::text")), 'ERR desk_1c')
# с cash_z_point_1c зарплату продавцу вносят на сайте и отправляют; без неё она только приходит ведомостью
PT = one("select to_regprocedure('app_private.cash_1c_point(bigint)') is not null") == 't'
if PT: sl = save(kind='salary', counterparty_id=9004); T('касса ведётся на сайте: зарплату вносят на сайте, без точки в один-эс она не уходит', (st(sl), mark(sl)['why']), ('bad', 'dept')); cancel(sl)
else: T('зарплату на сайте не внести: она приходит ведомостью', save(kind='salary', counterparty_id=9004), 'ERR salary_1c')
one("select public.t_doc('ВыплатаЗарплатыВРознице', 'zp1', now() - interval '1 day', '{\"Номер\":\"З-1\",\"БанковскийСчетКасса\":\"Справочник.Кассы:k1\",\"Организация\":\"Справочник.Организации:org-1\",\"СуммаДокумента\":400}')")
n = ALL(); sync()
if PT: T('выплату зарплаты набрали в один-эс после перехода: в кассу сама не входит, видна в «Лишнем»', (ALL() - n, [e['name'] for e in F(action='list')['extra'] if e['id'] == 'zp1']), (0, [None]))
else: T('ведомость на зарплату приходит и после перехода', (ALL() - n, one("select kind from public.cash_ops where onec_id='zp1'")), (1, 'salary'))
one("select public.t_cash(false, 's2', now() - interval '1 day', 'ОплатаПоставщику', 'k2', 'Справочник.Контрагенты:p1', 'c1', 25)"); n = ALL(); d = debt('c1'); sync(); settle()
T('касса в один-эс: ордер приходит и меняет долг, как раньше', (ALL() - n, debt('c1') - d), (1, 25.0))

# ---------- 3. перемещения ----------
b2, b1_ = bal(2), bal(1); m = move(); T('перемещение на сайте: обе кассы', (bal(1) - b1_, bal(2) - b2), (-1000.0, 1000.0))
one("select public.t_move('hm1', now(), 'k1', 'k2', 1000)"); r = sync(); T('ту же передачу набрали в один-эс: второй записи нет, ключ теперь общий', (r['new'], r['adopted'], bal(2) - b2, z(m)['uid'], st(m)), (0, 1, 1000.0, 'hm1', 'ok'))
sync(); T('повторная загрузка ничего не добавляет', bal(2) - b2, 1000.0)
b2, b1_ = bal(2), bal(1); one("select public.t_move('hm2', now(), 'k2', 'k1', 77)"); sync(); T('передачу внесли только в один-эс: видна в обеих кассах один раз', (bal(1) - b1_, bal(2) - b2), (77.0, -77.0))
T('такую же на сайте сайт переспросит', move(from_desk=D[2], to_desk=D[1], amount=77), 'ERR transfer_in_1c')
m2 = move(from_desk=D[2], to_desk=D[1], amount=77, force=True); T('если это другая передача, её можно внести', isinstance(m2, int), True); cancel(m2)
one("select public.t_move('hm2', now(), 'k2', 'k1', 80)"); sync(); T('правка перемещения в один-эс доходит до обеих касс', (bal(1) - b1_, bal(2) - b2), (80.0, -80.0))
one("select public.t_move('hm2', now(), 'k2', 'k1', 80, true)"); sync(); T('удаление перемещения в один-эс тоже', (bal(1) - b1_, bal(2) - b2), (0.0, 0.0))
T('обе кассы в один-эс: на сайте не внести', move(from_desk=D[2], to_desk=D[5]), 'ERR desk_1c')
b1_, b3 = bal(1), bal(3); one("select public.t_move('hm3', now(), 'k1', 'k3', 500)"); sync(); T('обе кассы на сайте, а набрали в один-эс: в кассы не идёт, видно в «Лишнее»', (bal(1) - b1_, bal(3) - b3, [e['id'] for e in F(action='list')['extra'] if e['id'] != 'zp1']), (0.0, 0.0, ['hm3']))

# ---------- 4. отправка ----------
T('отправка выключена: один-эс ничего не получает', one("select public.exchange_cash_queue('КОПИЯ')"), 'off=1')
T('включить может только владелец', F(action='cfg', send=True, base='КОПИЯ'), 'ERR not_allowed'); T('без имени базы не включить', F('a1', action='cfg', send=True), 'ERR need_base'); F('a1', action='cfg', send=True, base='КОПИЯ')
T('другая база один-эс ордера не получит', one("select public.exchange_cash_queue('РАБОЧАЯ')"), 'base=no')
T('сайтом очередь не прочитать', (sql("select public.exchange_cash_queue('КОПИЯ')", 'a1')[:21], sql("select public.exchange_cash_ack('')", 'a1')[:21]), ('ERR permission denied',) * 2)
ob = save(direction='out', kind='other_out', counterparty_id=None, counterparty_name='Різне', amount=15, item=7); T('«прочее» с незнакомой статьёй: не уходит, видно почему', mark(ob)['why'], 'item')
n, d, q = ALL(), debt('c1'), X.run(); by = {x['uid']: x for x in q}; a = by[z(o1)['uid']]
T('уходят только готовые', (z(ob)['uid'] in by, z(m)['uid'] in by, z(o1)['uid'] in by, z(b1)['uid'] in by, z(rt)['uid'] in by), (False, False, True, True, True))
T('в документе коды: касса, организация, контрагент, договор, вид', (a['kassa'], a['org'], a['cp'], a['contract'], a['vid'], a['sum']), ('Справочник.Кассы:k1', 'Справочник.Организации:org-1', 'Справочник.Контрагенты:p1', 'Справочник.ДоговорыКонтрагентов:c1', 'ОплатаПоставщику', '350.00'))
T('расшифровка: та же накладная, что закрыта на сайте', a['lines'], [(350.0, 'Документ.ПоступлениеТоваровУслуг:n1')])
T('образец — прошлый ордер с тем же договором', a['sample'], 'Документ.РасходныйКассовыйОрдер:s1'); T('магазин и подразделение выручки', (by[z(rt)['uid']]['cp'], by[z(rt)['uid']]['dept']), ('Справочник.Склады:w1', 'Справочник.Подразделения:g1'))
T('после ответа видно номер один-эс', (st(o1), mark(o1)['no'][:3]), ('ok', 'МК-'))
c0 = X.created; T('второй раз не отправляется', (len(X.run()), X.created), (0, c0))
sync(); settle(); T('документы вернулись с обменом: ни второго ордера, ни второго долга', (ALL() - n, debt('c1') - d), (0, 0.0)); settle(); T('и отметка «ушло» не портится', st(o1), 'ok')
save(id=o1, desk_id=None, amount=360, contract_1c='c1'); T('правка на сайте: ждёт отправки', (st(o1), mark(o1)['edit']), ('wait', True))
X.run(); sync(); settle(); T('правка дошла до того же документа', (X.docs[z(o1)['uid']]['sum'], X.created, st(o1), debt('c1') - d), ('360.00', c0, 'ok', 10.0))
cancel(b1); X.run(); sync(); settle(); T('отмена: в один-эс помечен на удаление', (X.docs[z(b1)['uid']]['deleted'], st(b1), debt('c2') - e0), (True, 'ok', 0.0))
k = save(amount=12); cancel(k); T('отменили до отправки: в один-эс не попадает', ([x for x in X.run() if x['uid'] == z(k)['uid']], mark(k)), ([], None))
k = save(amount=13); X.lose_ack = True; X.run(); c1 = X.created; X.lose_ack = False; T('ответ потерялся: на сайте «ждёт»', st(k), 'wait'); X.run(); T('повторная отправка дубля не создаёт', (X.created, st(k)), (c1, 'ok'))
k2 = save(amount=14); X.lose_ack = True; X.run(); X.lose_ack = False; cancel(k2); X.run(); T('ответ потерялся, потом отменили: документ в один-эс помечен на удаление', X.docs[z(k2)['uid']]['deleted'], True)
k3 = save(amount=16); q = one("select public.exchange_cash_queue('КОПИЯ')"); save(id=k3, desk_id=None, amount=17, contract_1c='c1'); one(f"select public.exchange_cash_ack('{z(k3)['uid']}|1|ok|МК-1')")
T('поправили, пока один-эс записывала: старый ответ не закрывает правку', (st(k3), z(k3)['acked'] < z(k3)['ver']), ('wait', True)); X.run(); T('и правка доходит', (X.docs[z(k3)['uid']]['sum'], st(k3)), ('17.00', 'ok'))
k4 = save(amount=18); X.fail = {z(k4)['uid']: 'Период закрыт | для изменений'}; X.run(); T('один-эс отказала: видна её причина', (st(k4), mark(k4)['why'], mark(k4)['info']), ('bad', '1c', 'Период закрыт   для изменений'))
X.fail = {}; X.run(); T('в следующий раз прошло: отметка снялась', st(k4), 'ok')
one(f"select public.exchange_cash_ack('nonsense'), public.exchange_cash_ack('{z(k4)['uid']}|x|ok|1'), public.exchange_cash_ack(null)"); T('мусор вместо ответа ничего не меняет', st(k4), 'ok')
# черновиками: непроведённый документ в учёт не идёт, проводит человек
X.draft = True; kd = save(amount=19); dd = debt('c1'); X.run(); T('черновик: на сайте видно, что он не проведён', (st(kd), mark(kd)['no'][:3], X.docs[z(kd)['uid']]['posted']), ('draft', 'МК-', False))
sync(); settle(); T('черновик не меняет долг второй раз', debt('c1') - dd, 0.0); T('второй раз черновик не отправляется', len(X.run()), 0)
save(id=kd, desk_id=None, amount=20, contract_1c='c1'); c2 = X.created; X.run(); T('правка меняет тот же черновик', (X.docs[z(kd)['uid']]['sum'], X.created - c2, st(kd)), ('20.00', 0, 'draft'))
X.docs[z(kd)['uid']]['posted'] = True; X.echo([z(kd)['uid']]); n = ALL(); sync(); settle(); T('человек провёл: отметка «в один-эс», второй записи нет, долг тот же', (st(kd), ALL() - n, debt('c1') - dd), ('ok', 0, -1.0 if debt('c1') < dd else 1.0))
save(id=kd, desk_id=None, amount=21, contract_1c='c1'); X.run(); T('проведённый в один-эс документ черновиком не меняется, причина видна', (X.docs[z(kd)['uid']]['sum'], st(kd), mark(kd)['why']), ('20.00', 'bad', '1c'))
kx = save(amount=22); X.run(); cancel(kx); X.run(); T('отменили на сайте: черновик помечен на удаление', (X.docs[z(kx)['uid']]['deleted'], st(kx)), (True, 'ok'))
X.draft = False; X.run(); T('обычная отправка потом довела правку', (X.docs[z(kd)['uid']]['sum'], st(kd)), ('21.00', 'ok'))
k5 = save(amount=1.5, purpose='Рядок\nкінець=1\tі | риска'); X.run(); T('перенос строки в назначении не ломает обмен', X.docs[z(k5)['uid']]['basis'], 'Рядок кінець=1 і | риска')
X.docs[z(k5)['uid']]['sum'] = '2.00'; X.echo([z(k5)['uid']]); T('сумму поправили в самой один-эс: на сайте видно расхождение', (st(k5), mark(k5)['why'], mark(k5)['sum'], op(k5)['amount']), ('changed', 'sum', 2, 1.5))
F(action='again', op=k5); X.run(); T('«Отправить ещё раз» возвращает сумму сайта', (X.docs[z(k5)['uid']]['sum'], st(k5)), ('1.50', 'ok'))
X.docs[z(k5)['uid']]['deleted'] = True; X.echo([z(k5)['uid']]); T('удалили в один-эс: видно', mark(k5)['why'], 'removed'); F(action='again', op=k5); X.run()
mv = move(amount=1234); X.run(); b2 = bal(2); sync(); T('перемещение ушло одним документом и не задвоилось', (X.docs[z(mv)['uid']]['meta'][:25], bal(2) - b2, st(mv), st(op(mv)['pair_id'])), ('Документ.ВнутреннееПереме', 0.0, 'ok', 'ok'))
one("select public.t_move('hm4', now(), 'k1', 'k2', 1234)"); sync(); T('ту же передачу потом набрали в один-эс вручную: в кассу не идёт, видно в «Лишнее»', (bal(2) - b2, 'hm4' in [e['id'] for e in F(action='list')['extra']]), (0.0, True))
F(action='take', doc='hm4'); T('«Принять»: это была вторая передача', (bal(2) - b2, 'hm4' in [e['id'] for e in F(action='list')['extra']]), (1234.0, False)); sync(); T('принятая не двоится', bal(2) - b2, 1234.0)
move(id=mv, amount=1200); X.run(); T('правка перемещения', X.docs[z(mv)['uid']]['sum'], '1200.00'); cancel(mv); X.run(); T('отмена перемещения', X.docs[z(mv)['uid']]['deleted'], True)
# соответствия
T('список того, что не ушло', [r['op'] for r in F(action='list')['rows']], [ob] if st(o6) != 'bad' else sorted([ob, o6], reverse=True))
F(action='map', op=ob, kind='item', dst='Справочник.СтатьиДвиженияДенежныхСредств:i1'); T('указали статью: ордер готов', st(ob), 'wait'); X.run(); T('ушёл с этой статьёй', (X.docs[z(ob)['uid']]['item'][-2:], st(ob)), ('i1', 'ok'))
o_ = save(kind='other_out', counterparty_id=None, counterparty_name='Різне', amount=16, item=7); T('в следующий раз статья известна', st(o_), 'wait'); cancel(o_)
one("update public.cash_ops set counterparty_name = 'Інша Особа' where kind like 'accountable%' and onec_id is not null")  # раньше на это имя не выдавали
ac = save(kind='accountable', counterparty_id=9004, amount=60); T('подотчёт: лица нет в соответствиях', mark(ac)['why'], 'person'); T('подсказка по имени', [e['id'] for e in F(action='options', kind='person') if e['name'] == 'Перевіркін Іван'], ['f1'])
F(action='map', op=ac, kind='person', dst='f1'); ar = save(direction='in', kind='accountable_return', counterparty_id=9004, amount=5); X.run(); T('подотчёт ушёл, возврат знает свою выдачу', (X.docs[z(ac)['uid']]['cp'], X.docs[z(ar)['uid']]['raschet'][:32]), ('Справочник.ФизическиеЛица:f1', 'Документ.РасходныйКассовыйОрдер:'))
sh = save(direction='in', kind='retail', counterparty_id=9007, amount=9); T('выручка без магазина', mark(sh)['why'], 'shop'); F(action='map', op=sh, kind='shop', dst='w1'); T('магазин указали один раз', st(sh), 'wait')
s2 = save(direction='in', kind='retail', counterparty_id=None, shop_1c='w2', amount=9); T('у нового магазина в один-эс ещё не было выручки', mark(s2)['why'], 'shop_new')
nc = save(counterparty_id=9003, amount=9); T('контрагента нет в один-эс', mark(nc)['why'], 'partner'); nn = save(counterparty_id=None, counterparty_name='Хтось', amount=9); T('контрагент вписан словами', mark(nn)['why'], 'cp'); og = save(company_id=C[2], amount=9); T('другая организация: договор её же', (op(og)['contract_1c']), 'c1o')
T('чужое соответствие не принимается', F(action='map', op=ac, kind='person', dst='нет'), 'ERR bad_choice')
# лишнее в один-эс
one("select public.t_cash(false, 'x1', now(), 'ОплатаПоставщику', 'k1', 'Справочник.Контрагенты:p1', 'c1', 33)"); d = debt('c1'); n = ALL(); sync(); settle(); T('ордер кассы сайта набрали в один-эс вручную: ни в кассу, ни в долг, виден в «Лишнее»', (ALL() - n, debt('c1') - d, 'x1' in [e['id'] for e in F(action='list')['extra']]), (0, 0.0, True))
lx = save(amount=33); T('тот же ордер на сайте считается один раз', debt('c1') - d, 33.0); T('связать можно только с такой же суммой', F(action='link', op=k5, doc='x1'), 'ERR not_same')
F(action='link', op=lx, doc='x1'); q = X.run(); sync(); settle(); T('«Это тот же»: один ключ, один долг, повторно не уходит', (st(lx), debt('c1') - d, [x for x in F(action='list')['extra'] if x['id'] == 'x1'], [x for x in q if x['uid'] == 'x1']), ('ok', 33.0, [], []))
one("select public.t_cash(false, 'x2', now(), 'ОплатаПоставщику', 'k1', 'Справочник.Контрагенты:p1', 'c1', 44)"); settle(); d = debt('c1'); F(action='take', doc='x2'); settle(); T('«Принять»: ордер в кассе и в долге один раз', (debt('c1') - d, int(num("select count(*) from public.cash_ops where onec_id='x2'"))), (44.0, 1))
T('принять второй раз нельзя', F(action='take', doc='x2'), 'ERR taken')

# ---------- 5. права ----------
T('кто только смотрит: видит, но не меняет', (isinstance(F('a5', action='list'), dict), F('a5', action='again', op=o1), F('a5', action='take', doc='hm3')), (True, 'ERR not_allowed', 'ERR not_allowed'))
T('директор ничего не меняет', F('a4', action='again', op=o1)[:3], 'ERR'); T('чужая касса не видна', (F('a7', action='marks', ids=[o1]), [r for r in F('a7', action='list')['rows'] if r['desk'] == 'Каса Центр'], F('a7', action='again', op=o1)), ({}, [], 'ERR not_allowed'))
T('без входа ничего', sql('select public.cash_1c(\'{"action":"list"}\')', None, 'anon')[:21], 'ERR permission denied')
T('служебные таблицы закрыты', [sql(f'select * from app_private.{t}', 'a1')[:21] for t in ('cash_1c', 'cash_1c_cfg', 'cash_1c_map')], ['ERR permission denied'] * 3)
f_ = F(action='refs', desk=D[1], kind='supplier', cp=9001); T('форма: договоры контрагента, удалённого и чужой организации нет', (sorted(c['id'] for c in f_['contracts']), f_['def']), (['c1', 'c1b'], 'c1'))
T('форма: в кассе один-эс поля не нужны', F(action='refs', desk=D[2], kind='supplier', cp=9001), {'on': False, 'ledger': '1c'})

# ---------- 6. переход кассы ----------
one("select public.t_cash(false, 'y1', now(), 'ОплатаПоставщику', 'k5', 'Справочник.Контрагенты:p1', 'c1', 21)"); settle(); d = debt('c1')
r = rpc('a3', 'cash_desk_ledger_set', {'desk_id': D[5], 'mode': 'adonai', 'from': one("select (now() at time zone 'Europe/Kyiv')::date")}); settle()
T('перешли сегодня, а сегодняшний ордер в кассу ещё не пришёл: долг ждёт ордера сайта', debt('c1') - d, -21.0)
y = save(desk_id=D[5], amount=21); settle(); T('внесли на сайте: долг тот же, что был', debt('c1') - d, 0.0)
rpc('a1', 'cash_desk_ledger_set', {'desk_id': D[5], 'mode': '1c'}); sync(); settle(); T('владелец вернул кассу в один-эс: ордер сайта остался, документ один-эс пришёл отдельным — видно оба', (debt('c1') - d, z(y) is not None), (21.0, True))
F(action='list'); one("select public.t_cash(false, 'y2', now(), 'ОплатаПоставщику', 'k5', 'Справочник.Контрагенты:p1', 'c1', 3)"); n = ALL(); sync(); T('и снова загружается как раньше', ALL() - n, 1)

# ---------- 7. одновременно ----------
n = X.created; ks = [save(amount=2 + i) for i in range(4)]; rs = []; th = [threading.Thread(target=lambda: rs.append(one("select public.exchange_cash_queue('КОПИЯ')"))) for _ in range(4)]; [t.start() for t in th]; [t.join() for t in th]
T('четыре запроса очереди разом: без ошибок, у ордера всегда один ключ', ([r for r in rs if r.startswith('ERR')], len({z(k)['uid'] for k in ks})), ([], 4)); X.run(); T('все дошли', [st(k) for k in ks], ['ok'] * 4)
T('ключи не повторяются', one('select count(*) = count(distinct uid) from app_private.cash_1c'), 't')
print(f'Итог: {cnt - bad} из {cnt}'); sys.exit(1 if bad else 0)
