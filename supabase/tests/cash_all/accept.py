#!/usr/bin/env python3
"""Приёмка кассы по списку Дота (26.12.2026, раздел 3). python3 accept.py <база: вся сборка + cash_to_1c/seed.sql + cash_split/seed.sql>. FAIL -> код 1. Данные выдуманные.
Один-эс здесь ИМИТАЦИЯ (класс Onec): читает ту же очередь и собирает документ по тем же правилам, что обработка tools/1c/AdonaiOrdera. Это не проверка настоящей один-эс."""
import json, subprocess, sys, threading, uuid
DB = sys.argv[1]; bad = cnt = 0; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; D = lambda k: f'00000000-0000-0000-0000-00000000d00{k}'
def sql(q, u=None):
    pre = f"set role authenticated; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': 'authenticated'})}', false), set_config('request.jwt.claim.sub', '{U(u)}', false);" if u else ''
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], input=pre + q, text=True, capture_output=True)
    if r.returncode: E = r.stderr.strip().split('\n'); d = [x for x in E if x.startswith('DETAIL:')]; return 'ERR ' + E[0].split('ERROR:')[-1].strip() + (' ' + d[0][7:].strip() if d else '')
    return r.stdout.rstrip('\n').split('\n')[-1] if u else r.stdout.rstrip('\n')
num = lambda q: float(sql(q) or 0); Q = lambda p: '$j$' + json.dumps(p, ensure_ascii=False) + '$j$'
def rpc(fn, p, u='a3'): o = sql(f'select public.{fn}({Q(p)})', u); return o if o.startswith('ERR') or not o else json.loads(o)
def T(n, got, want):
    global bad, cnt; cnt += 1; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f' | {got!r}, ждали {want!r}'), flush=True)
DOG, SALE, ART, PKO = 'Справочник.ДоговорыКонтрагентов:', 'Документ.РеализацияТоваровУслуг:', 'Справочник.СтатьиДвиженияДенежныхСредств:', 'Документ.ПриходныйКассовыйОрдер'
ops = lambda: int(num('select count(*) from public.cash_ops')); cash = lambda k=1: num(f"select app_private.cash_balance('{D(k)}')"); settle = lambda: sql('select app_private.settle_run()'); sync = lambda: json.loads(sql('select app_private.onec_cash_sync(3000)'))
bal = lambda c: num(f"select coalesce(sum(amt),0) from app_private.settle_mov where contract='{c}'"); Z = lambda i: json.loads(sql(f'select to_jsonb(z) from app_private.cash_1c z where op_id={i}') or 'null')
mark = lambda i: (rpc('cash_1c', dict(action='marks', ids=[i])) or {}).get(str(i)) or {}; cancel = lambda i: sql(f"select public.cash_op_cancel({i}, 'помилка')", 'a3')

class Onec:
    """Как обработка: ключ документа от сайта, строки по образцу, один отказ не пишет ничего. Сохраняет и движения: деньги — один раз на документ, долг — по строкам."""
    def __init__(s): s.docs = {}; s.n = 0; s.lose = False
    raw = staticmethod(lambda ref: json.loads(sql(f"select data from public.onec_raw where meta='{ref.split(':')[0]}' and id='{ref.split(':')[1]}'") or 'null'))
    def rows(s, d):
        many = d.get('contract') == '*'; out = []; smp = s.raw(d['sample'])['ТЧ.РасшифровкаПлатежа']
        for a, tail in d['lines']:
            doc, ct, it, sm = (tail.split('|') + ['', '', ''])[:4]
            if many != bool(ct): raise Exception('Строка расшифровки не читается')
            ct = ct if many else d['contract']; it = it if many else d.get('item'); c = json.loads(sql(f"select to_jsonb(c) from public.onec_contracts c where code_1c='{ct.split(':')[1]}'") or 'null')
            if not c or 'Справочник.Контрагенты:' + c['partner_1c'] != d['cp']: raise Exception('Договор другого контрагента')
            if 'Справочник.Организации:' + c['org_1c'] != d['org']: raise Exception('Договор другой организации')
            if doc and s.raw(doc)['ДоговорКонтрагента'] != ct: raise Exception('Накладная другого договора')
            L = s.raw(sm)['ТЧ.РасшифровкаПлатежа'] if sm else smp; t = next((x for x in L if x.get('ДоговорКонтрагента') == ct), None if sm else L[0])
            if not t: raise Exception('В образце строки нет этого договора')
            out.append({**t, 'НомерСтроки': len(out) + 1, 'ДоговорКонтрагента': ct, 'СуммаПлатежа': float(a), 'СуммаВзаиморасчетов': float(a), 'ДокументРасчетовСКонтрагентом': doc or None, 'СтатьяДвиженияДенежныхСредств': it or t.get('СтатьяДвиженияДенежныхСредств')})
        if abs(sum(x['СуммаПлатежа'] for x in out) - float(d['sum'])) > 0.001: raise Exception('Сумма строк не равна сумме ордера')
        return out
    def run(s, echo=True):
        t = sql("select public.exchange_cash_queue('КОПИЯ', 50)"); s.text = t; got, cur, ack = [], None, []
        for l in t.split('\n'):
            k, _, v = l.partition('=')
            if k == 'doc': cur = {'uid': v, 'lines': []}
            elif k == 'line': a, _, b = v.partition(' '); cur['lines'].append((a, b))
            elif k == 'end': got.append(cur); cur = None
            elif cur is not None: cur[k] = v
        for d in got:
            old = s.docs.get(d['uid'])
            try:
                if d['del'] == '1':
                    if old: old['Удален'] = True
                else:
                    r = s.rows(d); s.n += not old; many = d['contract'] == '*'
                    s.docs[d['uid']] = {'Номер': old['Номер'] if old else f'МК-{700 + s.n}', 'Удален': False, 'Дата': d['date'], 'ВидОперации': 'П.В:' + d['vid'], 'Касса': d['kassa'], 'Организация': d['org'], 'Контрагент': d['cp'], 'СуммаДокумента': float(d['sum']), 'ДоговорКонтрагента': None if many else d['contract'], 'ТЧ.РасшифровкаПлатежа': r}
                ack.append(f"{d['uid']}|{d['ver']}|ok|{(s.docs.get(d['uid']) or {}).get('Номер', '')}")
            except Exception as e: ack.append(f"{d['uid']}|{d['ver']}|err|{e}")
        if ack and not s.lose: sql('select public.exchange_cash_ack($t$' + '\n'.join(ack) + '$t$)')
        if echo:
            for d in got: s.echo(d['uid'])
        return got
    def echo(s, u):
        d = s.docs.get(u)
        if d: sql(f"select public.t_doc('ПриходныйКассовыйОрдер', '{u}', to_timestamp('{d['Дата']}','YYYYMMDDHH24MISS'), {Q({k: v for k, v in d.items() if k != 'Удален'})}, {str(d['Удален']).lower()})")
X = Onec(); rpc('cash_1c', dict(action='cfg', send=True, base='КОПИЯ'), 'a1')

# ---------- данные: три покупателя — с одним, двумя и тремя договорами. У каждого договора своя статья и свои счета (так бывает и в настоящей базе) ----------
def buyer(k, n):
    cp, p = 9200 + k, f'q{k}'; sql(f"insert into public.counterparties(id, code, name, kind) overriding system value values ({cp}, '3100000{k}', 'Кафе №{k}', 'buyer'); insert into public.onec_partners(code_1c, code, name, counterparty_id) values ('{p}', '{p}', 'Кафе №{k}', {cp})")
    cts = [f'{p}c{i}' for i in range(1, n + 1)]
    for i, c in enumerate(cts, 1):
        sql(f"insert into public.onec_contracts(code_1c, partner_1c, org_1c, code, name, kind, deleted) values ('{c}', '{p}', 'org-1', '{c}', 'Договір {k}-{i}', 'С покупателем', false); insert into public.onec_raw(meta, id, kind, data) values ('Справочник.ДоговорыКонтрагентов', '{c}', 'ref', {Q({'Наименование': c, 'ВестиПоДокументамРасчетовСКонтрагентом': True, 'ОсновнаяСтатьяДвиженияДенежныхСредств': ART + 'i' + str(i)})})")
        sql(f"select public.t_sale('{c}old', 'С-{c}', now() - interval '14 days', '{c}', '{p}', 10), public.t_cash(true, '{c}pko', now() - interval '13 days', 'ОплатаПокупателя', 'k1', 'Справочник.Контрагенты:{p}', '{c}', 10)")
        sql(f"update public.onec_raw set data = jsonb_set(data, '{{ТЧ.РасшифровкаПлатежа,0,СчетУчетаРасчетовСКонтрагентом}}', '\"счёт-{i}\"') where id = '{c}pko'")
    return cp, p, cts
def sale(c, p, no, amt): sql(f"select public.t_sale('{no}', '{no}', now() - interval '3 days', '{c}', '{p}', {amt})")
sql('select 1'); B1, B2, B3 = buyer(1, 1), buyer(2, 2), buyer(3, 3)
sale(B1[2][0], B1[1], 'A1', 6000); sale(B1[2][0], B1[1], 'Б1', 7000); sale(B2[2][0], B2[1], 'A2', 6000); sale(B2[2][1], B2[1], 'Б2', 7000); sale(B3[2][0], B3[1], 'A3', 6000); sale(B3[2][1], B3[1], 'Б3', 7000); sale(B3[2][2], B3[1], 'В3', 2500)
sync(); settle()
def save(b, amount, split=None, u='a3', **k):
    d = dict(id=None, desk_id=D(1), direction='in', kind='buyer', amount=amount, counterparty_id=b[0], company_id=None, purpose='Оплата', bills={}); d.update(k)
    if split is not None: d['split'] = [dict(contract=b[2][c - 1], **({'doc': SALE + x} if x else {}), amt=a) for c, x, a in split]
    return rpc('cash_op_save', d, u)
debt = lambda b: {x['doc'].split(':')[1]: float(x['debt']) for x in rpc('cash_split', dict(action='docs', cp=b[0], desk=D(1)))['docs']}
own = lambda i: X.docs[Z(i)['uid']]; R = lambda d: [(x['ДоговорКонтрагента'][len(DOG):], (x['ДокументРасчетовСКонтрагентом'] or '').split(':')[-1], x['СуммаПлатежа'], x['СтатьяДвиженияДенежныхСредств'][len(ART):], x.get('СчетУчетаРасчетовСКонтрагентом')) for x in d['ТЧ.РасшифровкаПлатежа']]

# ---------- ПКО 10 000: А = 6000 полностью, Б = 7000 на 4000, долг 3000 ----------
S1 = [(1, 'A1', 6000), (1, 'Б1', 4000)]; S2 = [(1, 'A2', 6000), (2, 'Б2', 4000)]; S3 = [(1, 'A3', 6000), (2, 'Б3', 3000), (3, 'В3', 1000)]
for name, b, S, left, bl in [('один договор', B1, S1, {'Б1': 3000.0}, [3000.0]), ('два договора', B2, S2, {'Б2': 3000.0}, [0.0, 3000.0]), ('три договора', B3, S3, {'Б3': 4000.0, 'В3': 1500.0}, [0.0, 4000.0, 1500.0])]:
    n, c, made = ops(), cash(), X.n; i = save(b, 10000, S); T(name + ': один ордер и один приход 10 000', (ops() - n, cash() - c), (1, 10000.0))
    T(name + ': накладные закрыты, остаток долга верный', (debt(b), [bal(x) for x in b[2]]), (left, bl)); T(name + ': готов к отправке', mark(i).get('st'), 'wait')
    X.run(); d = own(i); T(name + ': в один-эс один документ на 10 000', (X.n - made, d['СуммаДокумента'], sum(x['СуммаПлатежа'] for x in d['ТЧ.РасшифровкаПлатежа'])), (1, 10000.0, 10000.0))
    T(name + ': у строки свой договор, накладная, статья и счета', sorted(R(d)), sorted((b[2][q - 1], x, float(a), f'i{q}', f'счёт-{q}') for q, x, a in S)); T(name + ': договор в шапке', d['ДоговорКонтрагента'], DOG + b[2][0] if len(b[2]) == 1 else None)
    r = sync(); settle(); T(name + ': документ вернулся с обменом, второго прихода и второго долга нет', (r['new'], ops() - n, cash() - c, debt(b), [bal(x) for x in b[2]], mark(i)['st']), (0, 1, 10000.0, left, bl, 'ok'))
    X.echo(Z(i)['uid']); sync(); settle(); T(name + ': повтор импорта ничего не меняет', (ops() - n, cash() - c, debt(b), len(X.run()), X.n - made), (1, 10000.0, left, 0, 1))
    b += (i,); B1, B2, B3 = (b if x[0] == b[0] else x for x in (B1, B2, B3))
i = B2[3]; c = cash(); made = X.n
# ---------- правка и отмена ----------
save(B2, 9000, [(1, 'A2', 5000), (2, 'Б2', 4000)], id=i); T('правка: ждёт отправки, долг пересчитан', (mark(i)['st'], debt(B2), cash() - c), ('wait', {'A2': 1000.0, 'Б2': 3000.0}, -1000.0))
X.run(); sync(); settle(); T('правка дошла до того же документа', (X.n - made, own(i)['СуммаДокумента'], [x[2] for x in R(own(i))], mark(i)['st'], debt(B2)), (0, 9000.0, [5000.0, 4000.0], 'ok', {'A2': 1000.0, 'Б2': 3000.0}))
save(B2, 9000, [(1, 'A2', 6000), (2, 'Б2', 3000)], id=i); T('сумма та же, строки другие: тоже новая версия', mark(i)['st'], 'wait'); X.run(); sync(); settle(); T('строки в один-эс новые', [x[2] for x in R(own(i))], [6000.0, 3000.0])
save(B2, 6000, [(1, 'A2', 6000)], id=i); X.run(); sync(); settle(); d = own(i); T('стал с одним договором: договор вернулся в шапку', (d['ДоговорКонтрагента'], R(d)[0][:3], mark(i)['st']), (DOG + B2[2][0], (B2[2][0], 'A2', 6000.0), 'ok'))
save(B2, 10000, S2, id=i, item_1c=ART + 'i1'); X.run(); T('статья подставилась из другого договора того же покупателя: у строк всё равно свои', sorted(x[3] for x in R(own(i))), ['i1', 'i2'])
sql("insert into public.onec_raw(meta, id, kind, data) values ('Справочник.СтатьиДвиженияДенежныхСредств','i9','ref','{\"Наименование\":\"Особлива\"}') on conflict do nothing"); save(B2, 10000, S2, id=i, item_1c=ART + 'i9'); X.run(); T('выбрали отдельную статью: она во всех строках', sorted(x[3] for x in R(own(i))), ['i9', 'i9'])
save(B2, 10000, S2, id=i, item_1c=''); X.run(); sync(); settle(); T('вернули как было', (debt(B2), mark(i)['st'], cash() - c), ({'Б2': 3000.0}, 'ok', 0.0))
j = save(B3, 500, [(2, 'Б3', 300), (3, None, 200)]); X.run(); T('аванс по одному договору рядом с накладной другого', [x[:3] for x in R(own(j))], [(B3[2][1], 'Б3', 300.0), (B3[2][2], '', 200.0)]); c1 = cash(); cancel(j); X.run(); sync(); settle()
T('отмена: деньги и долг вернулись, документ помечен на удаление', (cash() - c1, debt(B3), own(j)['Удален'], mark(j)['st']), (-500.0, {'Б3': 4000.0, 'В3': 1500.0}, True, 'ok'))
# ---------- потерянный ответ ----------
n, c1, made = ops(), cash(), X.n; k = str(uuid.uuid4()); a = save(B2, 100, [(2, 'Б2', 100)], key=k); T('ответ сайта потерян, форма повторила тем же ключом: тот же ордер', (save(B2, 100, [(2, 'Б2', 100)], key=k), ops() - n, cash() - c1), (a, 1, 100.0))
sql(f"select 1"); full = save(B2, 2900, [(2, 'Б2', 2900)]); r = save(B2, 2900, [(2, 'Б2', 2900)], key=str(uuid.uuid4())); T('форму закрыли и ввели заново (ключ новый): предупреждение, что накладная оплачена, второго ордера нет', (r[:14], ops() - n), ('ERR split_over', 2))
X.lose = True; X.run(); X.lose = False; T('один-эс записала, а ответ до сайта не дошёл: на сайте «ждёт»', (mark(a)['st'], X.n - made), ('wait', 2)); X.run(); sync(); settle(); T('повторная отправка второго документа не создаёт', (X.n - made, mark(a)['st'], ops() - n, debt(B2)), (2, 'ok', 2, {}))
# ---------- одновременно ----------
sale(B3[2][0], B3[1], 'Г3', 800); sale(B3[2][1], B3[1], 'Д3', 900); settle(); n, c1 = ops(), cash(); out = []
go = lambda k: out.append(save(B3, 1700, [(1, 'Г3', 800), (2, 'Д3', 900)] if k % 2 else [(2, 'Д3', 900), (1, 'Г3', 800)])); th = [threading.Thread(target=go, args=(k,)) for k in range(6)]; [t.start() for t in th]; [t.join() for t in th]
T('шестеро сразу платят те же накладные двух договоров, строки в разном порядке: прошёл один, остальным предупреждение, взаимных блокировок нет', (sum(isinstance(o, int) for o in out), sum(str(o).startswith('ERR split_over') for o in out), ops() - n, cash() - c1), (1, 5, 1, 1700.0))
T('накладные закрыты ровно один раз', {k: v for k, v in debt(B3).items() if k in ('Г3', 'Д3')}, {})
X.run(); sync(); settle()
# ---------- набрали в один-эс вручную: приход с двумя договорами ----------
def hand(uid, rows, b, kas='k1'): sql(f"select public.t_doc('ПриходныйКассовыйОрдер', '{uid}', now(), {Q({'Номер': 'МК-' + uid, 'ВидОперации': 'П.В:ОплатаПокупателя', 'Касса': 'Справочник.Кассы:' + kas, 'Организация': 'Справочник.Организации:org-1', 'Контрагент': 'Справочник.Контрагенты:' + b[1], 'СуммаДокумента': sum(x[2] for x in rows), 'ОтражатьВБухгалтерскомУчете': True, 'ОтражатьВУправленческомУчете': True, 'ТЧ.РасшифровкаПлатежа': [{'НомерСтроки': i + 1, 'ДоговорКонтрагента': DOG + b[2][c - 1], 'СуммаПлатежа': a, 'СуммаВзаиморасчетов': a, 'ДокументРасчетовСКонтрагентом': SALE + x if x else None, 'СтатьяДвиженияДенежныхСредств': ART + 'i1'} for i, (c, x, a) in enumerate(rows)]})})")
n, c1, d0 = ops(), cash(), debt(B3); a = save(B3, 700, [(2, 'Б3', 500), (3, 'В3', 200)]); d1 = debt(B3); hand('ручной1', [(2, 'Б3', 500), (3, 'В3', 200)], B3); sync(); settle()
T('тот же приход набрали и в один-эс: ни в кассу, ни в долг второй раз не идёт, виден в «Лишнее»', (ops() - n, cash() - c1, debt(B3), 'ручной1' in [e['id'] for e in rpc('cash_1c', dict(action='list'))['extra']]), (1, 700.0, d1, True))
rpc('cash_1c', dict(action='link', op=a, doc='ручной1')); q = X.run(); sync(); settle(); T('«Это он»: один ордер, один долг, повторно не уходит, договоры сошлись', (mark(a), [x for x in q if x['uid'] == 'ручной1'], ops() - n, cash() - c1, debt(B3)), ({'st': 'ok', 'linked': True, 'no': 'МК-ручной1', 'at': mark(a).get('at')}, [], 1, 700.0, d1))
a2 = save(B3, 300, [(2, 'Б3', 100), (3, 'В3', 200)]); hand('ручной2', [(2, 'Б3', 200), (3, 'В3', 100)], B3); rpc('cash_1c', dict(action='link', op=a2, doc='ручной2')); sync(); settle(); T('связали, а в один-эс деньги лежат на других договорах: видно расхождение, долг по сайту', ((mark(a2)['st'], mark(a2)['why']), {k: d1[k] - v for k, v in debt(B3).items()}), (('changed', 'ct'), {'Б3': 100.0, 'В3': 200.0}))
T('и оно есть в списке «Поправить»', [r['why'] for r in rpc('cash_1c', dict(action='list'))['rows'] if r['op'] == a2], ['ct'])
fix = lambda: [r['why'] for r in rpc('cash_1c', dict(action='list'))['rows'] if r['op'] == B1[3]]; u = Z(B1[3])['uid']; x0 = fix(); seen = Z(B1[3])['seen_ver'] == Z(B1[3])['ver']; X.docs[u]['СуммаДокумента'] = 9999.0; X.echo(u); x1 = fix(); X.docs[u]['СуммаДокумента'] = 10000.0; X.echo(u); T('сошедшийся ордер потом поправили в один-эс: в списке появился, вернули — ушёл', (x0, seen, x1, fix(), mark(B1[3])['st']), ([], True, ['sum'], [], 'ok'))
d2, c2 = debt(B3), cash(2); hand('чужая', [(2, 'Б3', 50), (3, 'В3', 60)], B3, 'k2'); sync(); settle(); T('касса ещё ведётся в один-эс: приход с двумя договорами пришёл один раз, долг снят с каждого договора', (cash(2) - c2, {k: d2[k] - v for k, v in debt(B3).items()}), (110.0, {'Б3': 50.0, 'В3': 60.0}))
# ---------- точная сверка с один-эс (Дот, проверка за 26.12) ----------
if sql("select position('byd' in pg_get_functiondef('app_private.cash_1c_ct_diff(public.cash_ops,jsonb)'::regprocedure)) > 0") == 't':
    P9 = lambda c, x, a: {'ДоговорКонтрагента': DOG + c if c else None, 'СуммаПлатежа': a, 'ДокументРасчетовСКонтрагентом': (x if ':' in x else SALE + x) if x else None}
    df = lambda op, rows=None, **k: sql(f"select app_private.cash_1c_ct_diff(o, {Q({**({} if rows is None else {'ТЧ.РасшифровкаПлатежа': rows}), **k})}) from public.cash_ops o where id = {op}")
    B4 = buyer(4, 3); k1, k2, k3 = B4[2]; sql(f"update public.onec_raw set data = data || '{{\"ВестиПоДокументамРасчетовСКонтрагентом\": false}}' where meta = 'Справочник.ДоговорыКонтрагентов' and id = '{k3}'")
    for no, c, a in (('Е4', k1, 500), ('Ж4', k1, 500), ('З4', k2, 700), ('И4', k3, 900)): sale(c, B4[1], no, a)
    sync(); settle(); s1 = save(B4, 600, [(1, 'Е4', 100), (1, 'Ж4', 200), (2, 'З4', 300)]); ok = [P9(k1, 'Е4', 100), P9(k1, 'Ж4', 200), P9(k2, 'З4', 300)]
    T('сверка: договоры, накладные и суммы те же — сошлось', df(s1, ok), 'f')
    for n_, r_ in (('та же сумма, но закрыта другая накладная', [P9(k1, 'Е4', 100), P9(k1, 'Н4', 200), P9(k2, 'З4', 300)]), ('суммы двух накладных одного договора переставлены', [P9(k1, 'Е4', 200), P9(k1, 'Ж4', 100), P9(k2, 'З4', 300)]),
                   ('накладная стала авансом', [P9(k1, 'Е4', 100), P9(k1, None, 200), P9(k2, 'З4', 300)]), ('расшифровка пустая', []), ('строки без договора', [P9(None, 'Е4', 300), P9(None, 'З4', 300)]), ('лишний договор', ok + [P9(k3, None, 1)])): T('сверка: ' + n_ + ' — не совпадает', df(s1, r_), 't')
    T('сверка: расшифровки в документе нет совсем — не совпадает, даже если договор в шапке', (df(s1), df(s1, **{'ДоговорКонтрагента': DOG + k1, 'СуммаДокумента': 600})), ('t', 't'))
    s2 = save(B4, 300, [(1, None, 100), (3, None, 200)]); T('сверка: аванс и договор не по накладным — накладная в один-эс не мешает', (df(s2, [P9(k1, PKO + ':x', 100), P9(k3, 'И4', 200)]), df(s2, [P9(k1, 'Е4', 100), P9(k3, None, 200)])), ('f', 't'))
    s3 = save(B4, 50, contract_1c=k1); T('сверка: без разбивки накладную не сравниваем, договор может стоять в шапке', (df(s3, [P9(k1, 'Ж4', 50)]), df(s3, **{'ДоговорКонтрагента': DOG + k1, 'СуммаДокумента': 50}), df(s3, [P9(k2, None, 50)]), df(s3)), ('f', 'f', 't', 't'))
    for x in (s1, s2, s3): cancel(x)
    a = save(B4, 100, [(1, 'Е4', 40), (2, 'З4', 60)]); hand('другаянакл', [(1, 'Ж4', 40), (2, 'З4', 60)], B4); rpc('cash_1c', dict(action='link', op=a, doc='другаянакл')); sync(); settle(); T('связали с документом, где закрыта другая накладная: видно «не совпадает»', (mark(a).get('st'), mark(a).get('why')), ('changed', 'ct'))
    # новый договор, по которому ордеров ещё не было
    nk = 'q4new'; B4[2].append(nk); sql(f"insert into public.onec_contracts(code_1c, partner_1c, org_1c, code, name, kind, deleted) values ('{nk}', '{B4[1]}', 'org-1', '{nk}', 'Договір 4-новий', 'С покупателем', false); insert into public.onec_raw(meta, id, kind, data) values ('Справочник.ДоговорыКонтрагентов', '{nk}', 'ref', {Q({'Наименование': nk, 'ВестиПоДокументамРасчетовСКонтрагентом': True, 'ОсновнаяСтатьяДвиженияДенежныхСредств': ART + 'i1'})})")
    sale(nk, B4[1], 'К4', 400); sync(); settle(); n, c1 = ops(), cash(); a = save(B4, 150, [(1, 'Е4', 50), (4, 'К4', 100)]); q = X.run(); T('у договора ещё не было своего ордера: не уходит, причина названа, деньги на сайте записаны', (mark(a).get('st'), mark(a).get('why'), [x for x in q if x['uid'] == Z(a)['uid']], ops() - n, cash() - c1), ('bad', 'sample', [], 1, 150.0))
    hand('новыйдог', [(1, 'Е4', 50), (4, 'К4', 100)], B4); rpc('cash_1c', dict(action='link', op=a, doc='новыйдог')); X.run(); sync(); settle(); T('внесли первый вручную, «Это он»: сошлось, второго ордера нет', (mark(a).get('st'), ops() - n, cash() - c1), ('ok', 1, 150.0))
    X.docs['новыйдог'] = X.raw(PKO + ':новыйдог') | {'Удален': False, 'Дата': '20261227120000'}; save(B4, 160, [(1, 'Е4', 50), (4, 'К4', 110)], id=a); X.run(); sync(); settle(); T('правка этого ордера уходит: образец — он сам', (mark(a).get('st'), own(a)['СуммаДокумента'], sorted(x[2] for x in R(own(a)))), ('ok', 160.0, [50.0, 110.0]))
    a = save(B4, 70, [(1, 'Е4', 20), (4, 'К4', 50)]); X.run(); sync(); settle(); T('следующий ордер по этому договору уходит уже сам', (mark(a).get('st'), len(own(a)['ТЧ.РасшифровкаПлатежа'])), ('ok', 2))
# ---------- отказы ----------
n = ops(); T('чужая организация и чужой контрагент в строке: отказ, ордера нет', (save(B2, 10, [(1, 'A3', 10)]), rpc('cash_op_save', dict(id=None, desk_id=D(1), direction='in', kind='buyer', amount=10, counterparty_id=B2[0], company_id=None, purpose='', bills={}, split=[dict(contract=B2[2][0], amt=5), dict(contract=B3[2][0], amt=5)])), save(B2, 10, [(1, None, 5), (2, None, 4)]), ops() - n), ('ERR split_doc', 'ERR bad_contract', 'ERR split_sum', 0))
a = save(B2, 30, [(1, None, 10), (2, None, 20)]); sql(f"update public.onec_contracts set deleted = true where code_1c = '{B2[2][1]}'"); X.run(); T('договор строки потом пометили на удаление: ордер не уходит, причина названа', (mark(a)['st'], mark(a)['why']), ('bad', 'contract')); sql(f"update public.onec_contracts set deleted = false where code_1c = '{B2[2][1]}'"); X.run(); T('договор вернули: ушёл', mark(a)['st'], 'ok')
T('строки пришли только в новом виде, у ордера с одним договором вид прежний', all(('|' in t) == (d['contract'] == '*') for d in X.run() for _, t in d['lines']), True)
# ---------- граница месяца и года ----------
m1 = sql("select date_trunc('month', now() at time zone 'Europe/Kyiv')::date"); K = lambda t: sql(f"select to_char(({t}) at time zone 'Europe/Kyiv', 'YYYY-MM-DD\"T\"HH24:MI:SSOF')"); day = lambda n: sql(f"select ('{m1}'::date + ({n}))::text")
sql(f"update app_private.onec_cash_desks set till_date = '{m1}'::date - 5 where desk_id = '{D(1)}'"); a, b_ = save(B1, 11, [], op_at=K(f"'{m1}'::timestamp - interval '1 minute'")), save(B1, 12, [], op_at=K(f"'{m1}'::timestamp + interval '1 minute'"))  # 23:59 и 00:01 по Киеву
j = rpc('cash_journal', dict(desk=D(1), **{'from': day(-6), 'to': day(0)})); ids = [x['id'] for x in j['rows']]; T('граница месяца, семь дней: видны оба ордера, исходный и новый', (a in ids, b_ in ids), (True, True))
bk = lambda f, t: rpc('cash_book', dict(desk=D(1), **{'from': f, 'to': t})); A, B = bk(day(-1), day(-1)), bk(day(0), day(0)); has = lambda r: [f'"id": {x},' in json.dumps(r) or f'"id": {x}}}' in json.dumps(r) for x in (a, b_)]
T('кассовая книга: каждый ордер в своём дне', (has(A), has(B)), ([True, False], [False, True])); T('остаток на конец месяца = остаток на начало следующего', (A['closing'], B['opening'], B['closing'] - B['opening']), (A['opening'] + 11, A['closing'], 12.0))
T('будущим днём ордер не записать', save(B1, 5, [], op_at=K("now() + interval '3 days'")), 'ERR bad_time')
# ---------- права обычной роли ----------
T('кто только смотрит, не запишет; чужая касса закрыта', (save(B2, 10, [(1, None, 10)], u='a5'), save(B2, 10, [(1, None, 10)], u='a7'), rpc('cash_split', dict(action='view', op=i), 'a7')), ('ERR not_allowed', 'ERR not_allowed', 'ERR not_allowed'))
T('новые служебные функции снаружи закрыты', [sql(q, 'a1')[:21] for q in (f"select app_private.cash_1c_split_doc({i}, '{{}}', null, null)", 'select app_private.cash_1c_ct_diff(null, null)')], ['ERR permission denied'] * 2)
settle(); T('в конце: долг по накладным = долг по договорам', sql("select bool_and(abs(s.o - m.a) < 0.005) from (select contract, sum(open) o from app_private.settle_doc group by 1) s join (select contract, sum(amt) a from app_private.settle_mov group by 1) m using (contract)"), 't')
print(f'Итог: {cnt - bad} из {cnt}'); sys.exit(1 if bad else 0)
