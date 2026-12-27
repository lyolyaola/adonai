#!/usr/bin/env python3
"""«Личная карта» на выдуманных данных: права, повторы, один-эс, возвраты, переводы, части чека. python3 run.py <база> (нужен qalib из adonai-qa)."""
import hashlib, json, sys, time
from qalib import T, psql, as_user, rpc, done
D = sys.argv[1]; C1, C2 = 'Справочник.БанковскиеСчета:CARD1', 'Справочник.БанковскиеСчета:CARD2'; G1, G2 = 'Справочник.Подразделения:G1', 'Справочник.Подразделения:G2'
CO, FOP, MK = ('00000000-0000-0000-0000-00000000c00' + x for x in '129'); PP = 'Документ.ПлатежноеПоручениеИсходящее:'
def w(u, fn, p):  # запись остаётся в базе
    uid = '00000000-0000-0000-0000-0000000000' + u; c = json.dumps({'sub': uid, 'role': 'authenticated'})
    o = psql(D, f"begin; select set_config('request.jwt.claims', '{c}', true), set_config('request.jwt.claim.sub', '{uid}', true); set local role authenticated;\nselect public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$::jsonb); commit;")
    if o.startswith('ERR'): return o
    o = o.split('\n', 1)[1] if '\n' in o else ''; return json.loads(o) if o else None
key = lambda s: hashlib.sha256(s.encode()).hexdigest()
def op(k, at, amt, title='АЗС ПРИКЛАД', **x): return {**dict(key=key(k), card=C1, at=at, dir='out', kind='expense', amount=f'{amt:.2f}', title=title, co=CO, dept=G1, item=107), **x}
save = lambda *o: w('a1', 'pcard_save', {'ops': list(o)})
q = lambda s: psql(D, s); cnt = lambda: int(q('select count(*) from app_private.pcard_ops'))
opn = lambda f='2026-12-01', t='2026-12-20': w('a1', 'pcard_open', {'from': f, 'to': t})
res = lambda r: [r['saved'], r['repeats'], [a['why'] for a in r['ask']]] if isinstance(r, dict) else r
has = lambda r, c: isinstance(r, str) and c in r
audit0 = q('select count(*) from public.audit_log'); docs0 = q("select md5(string_agg(r::text, '|' order by meta, id)) from public.onec_raw r"); mk0 = q("select c::text from public.bank_companies c where tax_id = '00000000'")

# права
for u, n in (('c1', 'кассир'), ('e2', 'бухгалтер со всеми правами «Банка»'), ('d1', 'директор'), ('e1', 'администратор'), ('e3', 'заблокированный'), (None, 'без входа')):
    r = [rpc(D, u, f, p) for f, p in (('pcard_open', {}), ('pcard_save', {'ops': []}), ('pcard_set', {'id': 1}), ('pcard_del', {'id': 1}))]
    T(f'права: {n} — все четыре функции закрыты', [has(x, 'not_allowed') or has(x, 'permission denied') for x in r], [True] * 4)
for u, n in (('a1', 'даже владелец'), ('e1', 'администратор'), (None, 'без входа')):
    T(f'права: таблица напрямую не читается — {n}', 'permission denied' in as_user(D, u, 'select * from app_private.pcard_ops'), True)
T('права: внутренние функции не вызываются сотрудником', 'permission denied' in as_user(D, 'e2', "select * from app_private.pcard_docs('2026-12-01','2026-12-20')"), True)
T('права: anon без execute на функции раздела', q("select count(*) from pg_proc p where proname like 'pcard\\_%' and has_function_privilege('anon', p.oid, 'execute')"), '0')

# что отдаёт сервер
o = opn()
T('открытие: две карты, счёт контрагента и обычный счёт не попали', [c['name'] for c in o['cards']], ['Карта ОСНОВНАЯ ТЕСТ**11', 'Карта РЕМОНТ-ТЕСТ**22'])
T('открытие: организация-заглушка для выбора не предлагается', [MK in [c['id'] for c in o['cos']], CO in [c['id'] for c in o['cos']]], [False, True])
T('открытие: только проведённые платёжки карт, пустая сумма не роняет', sorted(d['no'] for d in o['docs']), ['К-1', 'К-2', 'К-4', 'К-6', 'К-7'])
T('открытие: вид операции один-эс отдан', sorted({(d['no'], d['op']) for d in o['docs'] if d['no'] in ('К-1', 'К-4', 'К-6')}), [('К-1', 'ОплатаПоставщику'), ('К-4', 'ПереводНаДругойСчет'), ('К-6', 'ВозвратДенежныхСредствПоставщиком')])

T('организация по умолчанию — ФОП самого владельца', o['def_co'], FOP)
q('update public.app_users set person_id = null'); T('нет связи владельца с ФОП — организация пустая, не угадана', opn()['def_co'], None)
q("update public.app_users set person_id = 9001 where role = 'owner'"); q("update public.persons set tax_id = '0000000000' where id = 9001"); q("update public.bank_companies set tax_id = '0000000000' where tax_id = '00000000'"); T('заглушка по умолчанию не ставится', opn()['def_co'], None); q("update public.persons set tax_id = '2222222222' where id = 9001"); q("update public.bank_companies set tax_id = '00000000' where tax_id = '0000000000'")
audit0 = q('select count(*) from public.audit_log')  # правки справочников самим тестом в журнал попадают, это не раздел

# новый расход, повтор, проверка полей
a = op('a', '2026-12-03T10:15:00', 500)
T('новый расход сохранён', res(save(a)), [1, 0, []])
T('повтор той же выписки ничего не добавляет', [res(save(a, a)), cnt()], [[0, 2, []], 1])
T('та же оплата с другим ключом (файл без времени) — вопрос, а не запись', [res(save({**a, 'key': key('a2'), 'at': '2026-12-03T00:00:00'})), cnt()], [[0, 0, ['similar']], 1])
T('две одинаковые покупки в один день: вторая только после «это другая»', [res(save({**a, 'key': key('a3'), 'at': '2026-12-03T18:00:00'})), res(save({**a, 'key': key('a3'), 'at': '2026-12-03T18:00:00', 'confirm': True})), cnt()], [[0, 0, ['similar']], [1, 0, []], 2])
bad = lambda **x: save({**op('bad' + json.dumps(x), '2026-12-02T09:00:00', 11), **x})
T('без организации или статьи расход не сохраняется', [has(bad(co=''), 'need_refs'), has(bad(item=''), 'need_refs')], [True, True])
T('без названия и пояснения не сохраняется', [has(bad(title=''), 'need_note')], [True])
T('заглушка, чужие и закрытые справочники отклоняются', [has(bad(co=MK), 'bad_company'), has(bad(dept='Справочник.Подразделения:НЕТ'), 'bad_dept'), has(bad(item=109), 'bad_item'), has(bad(card='Справочник.БанковскиеСчета:ACC1'), 'bad_op')], [True] * 4)
T('неверные сумма, дата, вид отклоняются', [has(bad(amount='0'), 'bad_op'), has(bad(amount='-5'), 'bad_op'), has(bad(amount='1.005'), 'bad_op'), has(bad(at='2031-01-01T00:00:00'), 'bad_op'), has(bad(kind='income', dir='in'), 'bad_op'), has(bad(kind='refund'), 'bad_op')], [True] * 6)
T('ошибка в одной операции не сохраняет пачку наполовину', [has(save(op('ok1', '2026-12-02T08:00:00', 12), op('no1', '2026-12-02T08:30:00', 13, co='')), 'need_refs'), cnt()], [True, 2])

# один-эс уже отразил
b = op('b', '2026-12-05T09:00:00', 1200.50)
T('оплата есть в один-эс: без связи не сохраняется, показан документ', [res(r := save(b)), r['ask'][0]['list'][0]['no'], r['ask'][0]['list'][0]['why']], [[0, 0, ['similar']], 'К-1', 'card'])
T('со связью сохраняется без организации, подразделение из документа', [res(save({**b, 'doc': PP + 'PC1', 'co': '', 'dept': '', 'item': ''})), q(f"select dept from app_private.pcard_ops where key = '{b['key']}'")], [[1, 0, []], G2])
T('второй раз тот же документ не привязать', res(save(op('b2', '2026-12-05T11:00:00', 1200.50, doc=PP + 'PC1'))), [0, 0, ['doc_busy']])
T('документ другой карты и непроведённый не привязываются', [res(save(op('b3', '2026-12-14T11:00:00', 640, doc=PP + 'PC7'))), res(save(op('b4', '2026-12-10T11:00:00', 77, doc=PP + 'PC3')))], [[0, 0, ['doc_busy']]] * 2)
T('дата в один-эс отличается на день — вопрос', [res(r := save(op('c', '2026-12-07T20:00:00', 300))), r['ask'][0]['list'][0]['no']], [[0, 0, ['similar']], 'К-2'])
T('та же сумма через кассу (РКО) — вопрос', [res(r := save(op('d', '2026-12-15T10:00:00', 910))), r['ask'][0]['list'][0]['why']], [[0, 0, ['similar']], 'other'])
T('непроведённый документ не мешает новому расходу', res(save(op('e', '2026-12-10T10:00:00', 77))), [1, 0, []])

# документ один-эс пришёл позже
T('новый расход, документа ещё нет', res(save(op('late', '2026-12-16T10:00:00', 245.10, dept=''))), [1, 0, []])
q("""insert into public.onec_raw(meta, id, kind, doc_at, removed, data) select meta, 'PCL', kind, '2026-12-16 12:00+02', false, data || '{"Номер":"К-L","Дата":"2026-12-16T12:00:00","СуммаДокумента":245.10}' from public.onec_raw where id = 'PC1'""")
late = lambda: next(x for x in opn()['ops'] if x['key'] == key('late'))
x = late(); T('связь поставлена сама, подразделение из документа', [x['doc']['no'], x['doc_auto'], x['dept']], ['К-L', True, G2])
q("update public.onec_raw set data = data || '{\"Проведен\":false}' where id = 'PCL'"); T('документ отменили в один-эс — видно в связи', late()['doc']['live'], False)
q("update public.onec_raw set data = data || '{\"Проведен\":true}' where id = 'PCL'")
T('отвязали вручную — сама обратно не привязывается', [w('a1', 'pcard_set', {'id': x['id'], 'doc': ''}), late()['doc']], [None, None])
T('привязали вручную обратно', [w('a1', 'pcard_set', {'id': x['id'], 'doc': PP + 'PCL'}), late()['doc']['no']], [None, 'К-L'])

# перевод, возврат, часть чека
T('перевод из один-эс становится переводом, а не расходом', [res(save(op('t', '2026-12-11T10:00:00', 5000, title='Переказ', doc=PP + 'PC4'))), q(f"select kind from app_private.pcard_ops where key = '{key('t')}'")], [[1, 0, []], 'transfer'])
T('перевод без документа: организация и статья не нужны', res(save(op('t2', '2026-12-06T10:00:00', 40, title='Зарахування', dir='in', kind='transfer', co='', dept='', item=''))), [1, 0, []])
rf = lambda k, amt, **x: op(k, '2026-12-17T10:00:00', amt, dir='in', kind='refund', co='', dept='', item='', **x)
T('возврат нашёл свою покупку и взял её организацию и статью', [res(save(rf('r1', 200))), q(f"select (refund_of is not null)::text || company_id || item_id from app_private.pcard_ops where key = '{key('r1')}'")], [[1, 0, []], f'true{CO}107'])
T('возврат личной покупки — вопрос, не запись', res(save(rf('r2', 60, title='МАГАЗИН ОСОБИСТИЙ'))), [0, 0, ['no_purchase']])
T('возврат больше покупки не проходит', res(save(rf('r3', 2000))), [0, 0, ['no_purchase']])
T('возврат, который уже есть в один-эс, — вопрос с документом', [res(r := save({**rf('r4', 150), 'at': '2026-12-13T10:00:00'})), r['ask'][0]['list'][0]['no']], [[0, 0, ['similar']], 'К-6'])
pid = q(f"select refund_of from app_private.pcard_ops where key = '{key('r1')}'"); T('покупку с возвратом удалить нельзя', has(w('a1', 'pcard_del', {'id': int(pid)}), 'has_refund'), True)
T('часть чека: хранится рабочая сумма и отметка, полной суммы нет', [res(save(op('p', '2026-12-18T10:00:00', 70, part=True))), 'total' in q("select string_agg(column_name, ',') from information_schema.columns where table_name = 'pcard_ops'")], [[1, 0, []], False])

# разные организации и подразделения
T('другая организация, подразделение и статья', res(save(op('f', '2026-12-19T10:00:00', 88, co=FOP, dept=G2, item=108))), [1, 0, []])
o = opn(); T('разные организации и подразделения различимы', sorted({(x['co'], x['dept']) for x in o['ops'] if x['kind'] == 'expense' and x['co']}), sorted({(CO, G1), (FOP, G2), (CO, G2)}))
T('подсказка по названию: подразделение и статья последней покупки, организация не угадывается', [[r['dept'], r['item'], 'co' in r] for r in o['rules'] if r['t'] == 'АЗС ПРИКЛАД'], [[G2, 108, False]])

# номера и следы
save(op('n', '2026-12-04T10:00:00', 33, title='Оплата 4111 1111 1111 1111 тел 380501112233', note='UA213223130000026007233566001'))
T('номер карты, телефон и IBAN не хранятся', q(f"select title || '/' || note from app_private.pcard_ops where key = '{key('n')}'"), 'Оплата … тел …/…')
i = q(f"select id from app_private.pcard_ops where key = '{key('n')}'"); w('a1', 'pcard_del', {'id': int(i)})
T('ошибочно отмеченная удаляется совсем', q(f"select count(*) from app_private.pcard_ops where key = '{key('n')}'"), '0')
T('в общий журнал регистрации ничего не попало', q('select count(*) from public.audit_log'), audit0)
q("delete from public.onec_raw where id = 'PCL'")
T('документы один-эс и заглушка «МК» не изменены', [q("select md5(string_agg(r::text, '|' order by meta, id)) from public.onec_raw r"), q("select c::text from public.bank_companies c where tax_id = '00000000'")], [docs0, mk0])
# объём как в рабочей базе: 45 тысяч платёжек за год
q("insert into public.onec_raw(meta, id, kind, doc_at, removed, data) select 'Документ.ПлатежныйОрдерСписаниеДенежныхСредств', 'V' || g, 'doc', '2026-01-01'::timestamptz + g * interval '11 minutes', false, r.data || jsonb_build_object('СчетОрганизации', 'Справочник.БанковскиеСчета:ACC1', 'Номер', g, 'Дата', to_char('2026-01-01'::timestamp + g * interval '11 minutes', 'YYYY-MM-DD\"T\"HH24:MI:SS')) from generate_series(1, 45000) g, (select data from public.onec_raw where id = 'PC1') r"); q('analyze public.onec_raw')
t0 = time.time(); o = opn('2026-01-01', '2026-12-24'); T('год при 45 тысячах платёжек открывается быстрее 2 с', [len(o['docs']) > 0, time.time() - t0 < 2], [True, True])
t0 = time.time(); r = save(*[op(f'v{i}', f'2026-12-0{1 + i % 9}T07:{i:02d}:00', 1000 + i, title=f'Т{i}') for i in range(50)]); T('пачка из 50 операций сохраняется быстрее 4 с', [res(r), time.time() - t0 < 4], [[50, 0, []], True])
done()
