#!/usr/bin/env python3
"""Правка ордера в ячейке, комментарий и пометка «изменён». python3 run.py <база>. FAIL -> код 1."""
import json, subprocess, sys
DB = sys.argv[1]; U = lambda x: '00000000-0000-0000-0000-0000000000' + x; bad = 0
D = {k: '00000000-0000-0000-0000-00000000d00' + str(k) for k in (1, 2, 3)}; C = {k: '00000000-0000-0000-0000-00000000c00' + str(k) for k in (1, 2)}
def sql(q, u=None, role='authenticated'):
    pre = f"set role {role}; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': role}) if u else '{}'}', false), set_config('request.jwt.claim.sub', '{U(u) if u else ''}', false);" if role else ''
    r = subprocess.run(['su', 'postgres', '-c', f'psql -X -q -At -v ON_ERROR_STOP=1 -d {DB}'], input=pre + q, text=True, capture_output=True, cwd='/')
    return 'ERR ' + r.stderr.strip().split('\n')[0] if r.returncode else r.stdout.strip().split('\n')[-1]
def rpc(fn, u, **p):
    o = sql(f"select public.{fn}($j${json.dumps(p, ensure_ascii=False)}$j$)", u); return o if o.startswith('ERR') else json.loads(o)
def T(n, got, want):
    global bad; ok = got == want; bad += not ok; print(('PASS' if ok else 'FAIL') + ' | ' + n + ('' if ok else f': «{got}», ждали «{want}»'))
one = lambda q: sql(q, None, None)
R = lambda i: json.loads(one(f'select to_jsonb(o) from public.cash_ops o where id={i}'))
rest = lambda i: one(f"select jsonb_build_array((select jsonb_agg(to_jsonb(l) order by l.id) from public.cash_advance_lines l where l.op_id={i}), (select count(*) from public.cash_handovers h where h.cash_op_id={i}))")
S = lambda i, f, v, was, u='a3': rpc('cash_cell', u, action='set', id=i, field=f, value=str(v), was=str(was))
err = lambda r: r.split('ERROR:')[-1].strip().split(': ')[-1] if isinstance(r, str) else r
SKIP = {'updated_at', 'edited_at', 'edited_by_name'}
def only(n, i, f, v, was, change):
    """одно поле меняется, всё остальное в ордере до последней цифры прежнее"""
    a, l = R(i), rest(i); r = S(i, f, v, was); b = R(i)
    T(n, (r, {k: b[k] for k in b if a[k] != b[k] and k not in SKIP}, rest(i) == l, b['edited_by_name']), ({'ok': True}, change, True, 'Касирка'))
hist = lambda i, u='a3': rpc('cash_cell', u, action='history', id=i)
ch = lambda h: {x['f']: (x.get('a'), x.get('b')) for x in h['ch']}

# по одному полю
only('подотчёт: меняется только назначение; время, купюры и отчёт на месте', 5101, 'purpose', 'На дизель', 'На бензин', {'purpose': 'На дизель'})
only('подотчёт: другой контрагент, отчёт на месте', 5101, 'who', 9004, 9005, {'counterparty_id': 9004, 'counterparty_name': 'Кафе Мята'})
only('комментарий', 5101, 'comment', 'Чек у водителя', '', {'comment': 'Чек у водителя'})
only('подразделение', 5101, 'dept', 'G2', '', {'dept_1c': 'G2'})
only('назначение у ордера без статьи: статья не подставилась сама', 5107, 'purpose', 'Новое', 'Без статьи', {'purpose': 'Новое'})
only('статья', 5107, 'item', 5, '', {'item_id': 5})
only('статью можно убрать', 5107, 'item', '', 5, {'item_id': None})
only('организация', 5107, 'co', C[1], 'none', {'company_id': C[1]})
only('организация обратно на МК', 5107, 'co', 'none', C[1], {'company_id': None})
T('подпись на месте, пока не тронули то, что подписано', (S(5102, 'comment', 'к', ''), one("select voided_at is null from public.cash_op_signatures where op_id=5102")), ({'ok': True}, 't'))
only('контрагент оплаты поставщику: статья осталась', 5102, 'who', 9006, 9003, {'counterparty_id': 9006, 'counterparty_name': 'Новий без історії'})
T('подпись снята: подписано было другое', one("select voided_at is not null from public.cash_op_signatures where op_id=5102"), 't')
r = S(5103, 'purpose', 'Инкассация', 'Передача'); a, b = R(5103), R(5104)
T('перемещение: назначение в обеих кассах, кассы и суммы прежние', (r, a['purpose'], b['purpose'], a['desk_id'], b['desk_id'], a['amount'], b['pair_id']), ({'ok': True}, 'Инкассация', 'Инкассация', D[1], D[2], 70, 5103))
r = S(5104, 'purpose', 'Вечер', 'Инкассация'); T('перемещение: то же со стороны прихода', (r, R(5103)['purpose'], R(5104)['purpose'], R(5103)['desk_id'], R(5104)['desk_id']), ({'ok': True}, 'Вечер', 'Вечер', D[1], D[2]))
T('перемещение: комментарий в обеих', (S(5104, 'comment', 'ок', ''), R(5103)['comment'], R(5104)['comment']), ({'ok': True}, 'ок', 'ок'))
bal = one(f"select app_private.cash_balance('{D[1]}')"); S(5105, 'purpose', 'Оплата 2', 'Оплата'); T('бухгалтерский остался бухгалтерским, остаток тот же', (R(5105)['acc'], one(f"select app_private.cash_balance('{D[1]}')")), ('both', bal))
T('то же значение: ничего не записано', (S(5105, 'purpose', 'Оплата 2', 'Оплата 2').get('same')), True)
# чего нельзя
E = lambda n, want, *a, **k: T(n, err(S(*a, **k)), want)
E('ордер из один-эс', 'from_1c', 5001, 'purpose', 'x', 'Оплата по накладной 777', u='a1'); T('ордер из один-эс не изменился', R(5001)['purpose'], 'Оплата по накладной 777')
E('комментарий к ордеру из один-эс', 'from_1c', 5001, 'comment', 'x', '', u='a1')
E('ордер, привязанный к выписке', 'cell_bank', 5106, 'purpose', 'x', 'Из банка')
E('перемещение: контрагента нет', 'use_form', 5103, 'who', 9003, '')
E('сумма в ячейке не меняется', 'bad_field', 5101, 'sum', 5, 5)
E('бухгалтерский: другая организация', 'cell_bux', 5105, 'co', 'none', C[1])
E('статья у прихода', 'cell_no_item', 5105, 'item', 5, '')
E('пустой контрагент', 'need_cp', 5102, 'who', '', 9006)
E('нет такого контрагента', 'bad_counterparty', 5102, 'who', 123456, 9006)
E('нет такого подразделения', 'bad_dept', 5102, 'dept', 'ZZ', '')
E('чужая организация', 'not_allowed', 5107, 'co', C[2], 'none')
E('ордер чужой организации', 'not_allowed', 5003, 'purpose', 'x', 'Чужа організація')
E('чужая касса', 'not_allowed', 5102, 'purpose', 'x', 'За топливо', u='a7')
E('смотрящий', 'not_allowed', 5102, 'purpose', 'x', 'За топливо', u='a5'); E('директор', 'not_allowed', 5102, 'purpose', 'x', 'За топливо', u='a4'); E('без прав', 'not_allowed', 5102, 'purpose', 'x', 'За топливо', u='a6')
E('слишком длинно', 'too_long', 5102, 'purpose', 'я' * 501, 'За топливо')
E('уже поменяли в другом окне', 'cell_changed', 5102, 'purpose', 'x', 'Старое'); T('и чужая правка цела', R(5102)['purpose'], 'За топливо')
T('без входа', ('permission denied' in sql("select public.cash_cell('{}')", None, 'anon'), 'permission denied' in sql("select app_private.cash_cell_fn('{}')", None, 'anon')), (True, True))
# закрытый текст
one("update public.cash_ops set purpose='За товар UA213223130000026007233566001' where id=5102 returning id")
one(f"delete from public.user_access where user_id='{U('a3')}' and area='data.iban_full' returning area")
E('назначение со скрытым номером счёта не затирается точками', 'cell_hidden', 5102, 'purpose', 'За товар UA…6001', 'За товар UA…6001')
T('в истории номер счёта без права тоже скрыт', '26007233566001' in json.dumps(hist(5102)), False)
one(f"delete from public.user_access where user_id='{U('a3')}' and area='data.free_text' returning area")
E('назначение закрыто правами', 'cell_hidden', 5102, 'purpose', 'x', ''); E('комментарий закрыт правами', 'cell_hidden', 5102, 'comment', 'x', '')
h = hist(5101); T('история без права на тексты: что менялось видно, сам текст нет', ('На бензин' in json.dumps(h, ensure_ascii=False), {'f': 'purpose', 'hid': True} in h[-1]['ch']), (False, True))
for a in ('data.iban_full', 'data.free_text'): one(f"insert into public.user_access(user_id, area, can_view, can_edit) values ('{U('a3')}','{a}',true,false) returning area")
# пометка и история
h = hist(5101); T('история: кто и что было, новые сверху', ([ch(x) for x in h], {x['by'] for x in h}), ([{'dept_1c': (None, 'Виробництво')}, {'comment': ('', 'Чек у водителя')}, {'counterparty_id': ('Перевіркін Іван', 'Кафе Мята')}, {'purpose': ('На бензин', 'На дизель')}], {'Касирка'}))
j = [x for x in rpc('cash_journal', 'a3', **{'from': '2026-12-21', 'to': '2026-12-21'})['rows']]; J = {x['id']: x for x in j}
T('журнал отдаёт комментарий, подразделение и пометку', (J[5101]['comment'], J[5101]['dept_1c'], J[5101]['onec_dept'], J[5101]['edited_by_name'], J[5106]['edited_at']), ('Чек у водителя', 'G2', 'Виробництво', 'Касирка', None))
T('поиск по комментарию', [x['id'] for x in rpc('cash_journal', 'a3', q='у водителя')['rows']], [5101])
T('история чужого ордера закрыта', err(hist(5003)), 'not_allowed')
p = dict(id=5107, desk_id=D[1], direction='out', kind='other_out', amount=12, op_at=R(5107)['op_at'], counterparty_id=9003, purpose='Новое', acc='mgmt', item=5)
r = sql(f"select public.cash_op_save('{json.dumps(p)}')", 'a3'); x = R(5107); T('правка в окне тоже даёт пометку, комментарий окно не стирает', (r, x['edited_by_name'], ch(hist(5107)[0]).get('amount')), ('5107', 'Касирка', ('10.00', '12.00')))
S(5107, 'comment', 'держать', ''); sql(f"select public.cash_op_save('{json.dumps(p)}')", 'a3'); T('комментарий цел после окна', R(5107)['comment'], 'держать')
e = R(5107)['edited_at']; sql(f"select public.cash_op_save('{json.dumps(p)}')", 'a3'); T('сохранили окно без изменений: пометка прежняя', R(5107)['edited_at'], e)
# новая строка
TD = one("select (now() at time zone 'Europe/Kyiv')::date"); I = lambda n: f'10000000-0000-0000-0000-{n:012d}'
row = {'id': I(1), 'data': dict(dt=TD, desk=D[1], cp=9001, kind='retail', co=C[1], purp='Выручка', cmt='  мелочь отдельно ', **{'in': 100})}
rpc('cash_fast', 'a3', action='save', rows=[row]); T('комментарий хранится в черновике', rpc('cash_fast', 'a3', action='refs')['rows'][0]['data']['cmt'], '  мелочь отдельно ')
i = rpc('cash_fast', 'a3', action='post', rows=[row])['rows'][0]['op']; x = R(i); T('новая строка: комментарий в ордере, пометки «изменён» нет', (x['comment'], x['edited_at'], hist(i)), ('мелочь отдельно', None, []))
T('в журнале регистрации пометка не дублируется', one("select count(*) from public.audit_log where tbl='cash_ops' and (new_data ? 'edited_at' and action='update')"), '0')
sql(f"select public.cash_op_cancel({i}, 'тест')", 'a3'); T('отмена: не «изменён», отменённый не правится', (R(i)['edited_at'], err(S(i, 'purpose', 'x', 'Выручка'))), (None, 'cancelled'))
# обмен с один-эс пометку не ставит
one("begin; select set_config('request.jwt.claims', '{\"sub\":\"" + U('a1') + "\"}', true), set_config('app.no_audit','on',true); update public.cash_ops set purpose='из обмена' where id=5001; commit; select 1"); T('обмен с один-эс не ставит «изменён»', (R(5001)['purpose'], R(5001)['edited_at']), ('из обмена', None))
print('ИТОГ:', 'все проверки прошли' if not bad else f'FAIL {bad}'); sys.exit(bool(bad))
