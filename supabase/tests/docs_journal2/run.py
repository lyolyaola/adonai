#!/usr/bin/env python3
"""JOURNALS-001, вторая часть. python3 run.py <база>. FAIL -> код 1."""
import json, subprocess, sys
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; bad = n = 0
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0].split('ERROR:')[-1].strip() if r.returncode else r.stdout.strip().split('\n')[-1]
def T(name, got, want=True):
    global bad, n; n += 1; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + name + ('' if ok else f': «{str(got)[:500]}», ждали «{str(want)[:300]}»'))
def rpc(fn, u, p):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$::jsonb)", u); return o if o.startswith('ERR') else json.loads(o or 'null')
J = lambda u, k, **p: rpc('docs_journal', u, dict(kind=k, **p)); ids = lambda r: r if isinstance(r, str) else [x['id'] for x in r['rows']]; D = lambda u, k, i: rpc('receipt_doc', u, dict(kind=k, id=i))
c = lambda f, op, *v, **k: dict(f=f, op=op, **({'v': list(v)} if v else {}), **k); NO = 'ERR not_allowed'; NEW = ['writeoff', 'gain', 'count', 'prod', 'invoice', 'spend', 'advance']
T('владелец видит новые виды', [k for k in NEW if k in rpc('docs_flt', 'a1', dict(action='kinds'))], NEW)
T('в каждом виде свои документы', {k: ids(J('a1', k)) for k in NEW}, dict(writeoff=['W02', 'W01'], gain=['G01'], count=['I01'], prod=['P01'], invoice=['C01'], spend=['Q03', 'Q02', 'Q01'], advance=['V01']))
T('инвентаризация и счёт не «черновики»', (J('a1', 'count')['rows'][0]['st'], J('a1', 'invoice')['rows'][0]['st'], float(J('a1', 'invoice')['total']['sum'])), ('ok', 'ok', 500.0))
q = {x['id']: x for x in J('a1', 'spend')['rows']}
T('заявка: дата расхода, подразделение, получатель', (q['Q01']['in_at'][:10], q['Q01']['dept'], q['Q02']['agent']), ('2026-12-28', 'ГП', 'Водій Степан')); T('пустая дата расхода не «0001 год»', q['Q03']['in_at'], None)
T('отбор по дате расхода', ids(J('a1', 'spend', conds=[c('due', 'btw', a='2026-12-26', b='2026-12-31')])), ['Q01']); T('порядок по дате расхода', ids(J('a1', 'spend', sort=[dict(f='due', d='a')])), ['Q02', 'Q01', 'Q03'])
T('авансовый отчёт: подотчётное лицо', J('a1', 'advance')['rows'][0]['agent'], 'Водій Степан')
d = D('a1', 'spend', 'Q01'); T('карточка заявки', (d['due'], d['dept'], d['state'], d['payform'] is not None, d['from'] is not None), ('2026-12-28', 'ГП', 'Подготовлен', True, True)); T('карточка отчёта: человек и строки', (D('a1', 'advance', 'V01')['person'], len(D('a1', 'advance', 'V01')['tabs']['Прочее'])), ('Водій Степан', 1))
d = D('a1', 'prod', 'P01'); T('выпуск: продукция и материалы', (len(d['tabs']['Продукция']), len(d['tabs']['Материалы'])), (1, 1))
# права
T('никому не выдано: менеджер первой части новых видов не видит', [J('b2', k) for k in NEW], [NO] * 7); T('директор без прав — отказ', J('b4', 'spend'), NO)
r = J('e1', 'writeoff'); T('кладовщик: только свой склад', ids(r), ['W01']); T('без «Себестоимости» суммы нет в строке и в итоге', (r['rows'][0]['sum'], float(r['total']['sum'])), (None, 0.0))
T('без «Себестоимости» отбор и порядок по сумме ничего не выдают', (ids(J('e1', 'writeoff', conds=[c('sum', 'btw', a='300', b='400')])), ids(J('e1', 'writeoff', conds=[c('sum', 'empty')]))), ([], ['W01']))
for k, i in (('writeoff', 'W01'), ('count', 'I01'), ('prod', 'P01')):
    s = json.dumps(D('e1', k, i), ensure_ascii=False); T(f'карточка {k}: количество есть, цен и сумм нет', ('Сир тестовий' in s, any(x in s for x in ('77.31', '386.55', '61.4'))), (True, False))
T('с «Себестоимостью» цены есть', all(x in json.dumps(D('e2', 'writeoff', 'W01')) for x in ('77.31', '386.55')))
T('зарплатной заявки без «Зарплаты» нет в журнале и в итоге', (ids(J('e1', 'spend')), float(J('e1', 'spend')['total']['sum'])), (['Q01'], 1500.0)); T('и в карточке — только строка', (D('e1', 'spend', 'Q02').get('locked'), '8000' in json.dumps(D('e1', 'spend', 'Q02'))), (True, False))
T('поиск не выдаёт получателя зарплаты', (ids(J('e1', 'spend', q='ЗР-2')), 'Степан' in json.dumps(rpc('docs_flt', 'e1', dict(action='values', kind='spend', field='agent', q='')), ensure_ascii=False)), ([], False)); T('с «Зарплатой» видна', 'Q02' in ids(J('e2', 'spend')))
T('чужая организация закрыта', D('e1', 'spend', 'Q03'), NO); T('без «Банка» счёт в карточке не виден', D('e2', 'spend', 'Q01').get('from'), None)
T('чужой склад — строка без содержания', D('e1', 'writeoff', 'W02').get('locked'), True); T('вид без права — отказ', (J('e1', 'gain'), J('e1', 'advance')), (NO, NO)); T('гость закрыт', 'ERR permission denied' in str(sql("select public.docs_journal('{\"kind\":\"spend\"}')", None, 'anon')))
# указатель
z = json.loads(sql('select app_private.onec_docs_check()', None, None)); T('указатель полный', (z['missing'], z['extra']), (0, 0))
sql("update public.onec_raw set data = data || '{\"ДатаРасхода\":\"2026-12-30T00:00:00\",\"СуммаДокумента\":1600}' where id = 'Q01'", None, None); x = [x for x in J('a1', 'spend')['rows'] if x['id'] == 'Q01'][0]; T('правка в один-эс сразу в журнале', (x['in_at'][:10], float(x['sum'])), ('2026-12-30', 1600.0))
T('прежние виды работают', (ids(J('a1', 'move')), len(ids(J('a1', 'sale'))) > 3), (['T2', 'T1'], True))
print(f'ИТОГ: FAIL {bad} из {n}' if bad else f'ИТОГ: все {n} проверок прошли'); sys.exit(bool(bad))
