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
E('ордер из один-эс: сумма', 'from_1c', 5001, 'sum', 5, 300, u='a1'); T('ордер из один-эс не изменился', R(5001)['amount'], 300)
for k, v, w in (('tm', '2026-12-19', '2026-12-20'), ('sum', 5, 300), ('kind', 'other_out', 'supplier'), ('b', 'both', 'mgmt'), ('ct', 'x', ''), ('item', 5, ''), ('dept', 'G1', '')):
    E(f'один-эс: «{k}» закрыта (статья и подразделение у этого документа заданы там)', 'from_1c', 5001, k, v, w)
b0 = R(5001); T('один-эс: комментарий записан, больше ничего не изменилось', (S(5001, 'comment', 'проверить', ''), {k for k in b0 if b0[k] != R(5001)[k]} - SKIP), ({'ok': True}, {'comment'}))
E('ордер, привязанный к выписке', 'cell_bank', 5106, 'purpose', 'x', 'Из банка')
E('перемещение: контрагента нет', 'cell_form', 5103, 'who', 9003, '')
E('остаток в ячейке не меняется', 'bad_field', 5101, 'bal', 5, 5)
E('сумма: посчитана по купюрам', 'cell_bills', 5101, 'sum', 200, 150.55)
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
# дата, сумма, вид, учёт, договор
one("update public.cash_ops set bills=null where id=5101 returning id"); one(f"insert into public.user_scope(user_id, kind, ref) values ('{U('a3')}','desk','{D[2]}') on conflict do nothing returning ref")
E('сумма меньше отчёта подотчётника', 'cell_adv', 5101, 'sum', 50, 150.55); E('вид при отчёте', 'cell_adv', 5101, 'kind', 'other_out', 'accountable'); E('сумма нулём', 'bad_amount', 5107, 'sum', 0, 12); E('сумма буквами', 'bad_amount', 5107, 'sum', 'abc', 12)
b1 = float(one(f"select app_private.cash_balance('{D[1]}')")); only('сумма: только она', 5107, 'sum', '20.50', '12', {'amount': 20.5}); T('остаток кассы сдвинулся на разницу', round(float(one(f"select app_private.cash_balance('{D[1]}')")) - b1, 2), -8.5)
t0 = R(5107)['op_at']; r = S(5107, 'tm', '2026-12-20', '2026-12-21'); T('дата: время прежнее', (r, one("select to_char(op_at at time zone 'Europe/Kyiv','YYYY-MM-DD HH24:MI:SS.US') from public.cash_ops where id=5107")), ({'ok': True}, '2026-12-20 16:00:00.000000'))
E('дата в будущем', 'bad_time', 5107, 'tm', '2027-12-20', '2026-12-20'); only('вид операции: статья оплаты осталась', 5107, 'kind', 'supplier', 'other_out', {'kind': 'supplier'})
E('вид другого направления', 'bad_kind', 5107, 'kind', 'buyer', 'supplier'); E('вид «перемещение»', 'cell_form', 5107, 'kind', 'to_desk', 'supplier')
E('касса проведённого ордера не меняется', 'bad_field', 5107, 'desk', D[2], D[1])
E('бухучёт: в ордере нет организации', 'need_company', 5107, 'b', 'both', 'mgmt')
only('учёт: снять бухгалтерский', 5105, 'b', 'mgmt', 'both', {'acc': 'mgmt'}); only('учёт: вернуть', 5105, 'b', 'both', 'mgmt', {'acc': 'both'})
r = S(5103, 'sum', 75, 70); T('перемещение: сумма в обеих кассах', (r, R(5103)['amount'], R(5104)['amount']), ({'ok': True}, 75, 75)); r = S(5104, 'tm', '2026-12-20', '2026-12-21'); T('перемещение: дата в обеих', (r, R(5103)['op_at'] == R(5104)['op_at'], R(5103)['op_at'][:10]), ({'ok': True}, True, '2026-12-20'))
one("insert into public.onec_partners(code_1c, name, counterparty_id, deleted) values ('PA','Кафе Мята',9004,false) returning 1"); one("insert into public.onec_contracts(code_1c, partner_1c, org_1c, code, name, kind, deleted) values ('CT1','PA',null,'К-1','Договор 1','С покупателем',false),('CT2','PA',null,'К-2','Договор 2','С покупателем',false),('CTX','PZ',null,'К-9','Чужой','С покупателем',false) returning 1")
o = rpc('cash_cell', 'a3', action='opts', id=5105, field='ct'); T('договоры: только этого контрагента', [x[0] for x in o['list']] if isinstance(o, dict) else o, ['CT1', 'CT2'])
only('договор', 5105, 'ct', 'CT2', '', {'contract_1c': 'CT2'}); E('чужой договор', 'bad_contract', 5105, 'ct', 'CTX', 'CT2'); E('договор у прочего расхода', 'cell_no_ct', 5101, 'ct', 'CT1', '')
T('история: договор словами', ch(hist(5105)[0]).get('contract_1c'), (None, 'К-2 · Договор 2')); E('список смотрящему', 'not_allowed', 5105, 'ct', 'CT1', 'CT2', u='a5')
# документ один-эс без статьи и подразделения: их можно поставить, и обмен их не сотрёт
one("insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, counterparty_id, purpose, onec_id, onec_no, onec, onec_at, entered_by_name) overriding system value values (5301,'%s','2026-12-21 09:00+02','out','supplier',88,9003,'Старое','X301','ЦБ-301','{\"who\":\"х\"}','2026-12-21 09:00+02','Один-эс') returning id" % D[3])
only('один-эс: пустая статья ставится', 5301, 'item', 5, '', {'item_id': 5}); only('один-эс: пустое подразделение ставится', 5301, 'dept', 'G1', '', {'dept_1c': 'G1'}); only('один-эс: комментарий', 5301, 'comment', 'сверить', '', {'comment': 'сверить'}); E('один-эс: сумма закрыта', 'from_1c', 5301, 'sum', 1, 88)
m = R(5301); one("insert into public.onec_raw(meta, id, kind, doc_at, at, data, removed) values ('Документ.РасходныйКассовыйОрдер','X301','doc','2026-12-21 09:00+02', now(), '{\"Касса\":\"KS3\",\"СуммаДокумента\":\"99\",\"Номер\":\"ЦБ-301\",\"ВидОперации\":\"Перечисление:ОплатаПоставщику\",\"Основание\":\"Новое из один-эс\"}', false) returning 1")
one("update app_private.onec_cash_desks set from_date='2026-01-01' where kassa_1c='KS3' returning 1"); y = one("select app_private.onec_cash_sync(100)"); n = R(5301); T('обмен принёс новую сумму и назначение, а комментарий, статья, подразделение и пометка целы', (n['amount'], n['purpose'], n['comment'], n['item_id'], n['dept_1c'], n['edited_at'] == m['edited_at']), (99, 'Новое из один-эс', 'сверить', 5, 'G1', True))
j = {x['id']: x for x in rpc('cash_journal', 'a3', **{'from': '2026-12-20', 'to': '2026-12-21'})['rows']}; T('журнал говорит, что задано в один-эс', (j[5001]['fix_item'], j[5001]['fix_dept'], j[5301]['fix_item'], j[5301]['fix_dept']), (True, True, False, False))
# контрагент, организация и назначение поверх один-эс: прежнее запоминается, обмен правку не стирает
X = 5301; RAW = lambda **d: one("update public.onec_raw set at=clock_timestamp(), data = data || $j$" + json.dumps(d, ensure_ascii=False) + "$j$ where id='X301' returning 1") and one("select app_private.onec_cash_sync(100)")
one("insert into public.onec_partners(code_1c, name, counterparty_id, deleted) values ('PS','АЗС Синя',9003,false),('PN','Новий',9006,false) returning 1"); one(f"insert into public.onec_orgs(code_1c, name, company_id) values ('O1','ТОВ Приклад','{C[1]}'),('O2','ФОП Зразок','{C[2]}') returning 1")
RAW(**{'Контрагент': 'Справочник.Контрагенты:PS', 'Организация': 'Справочник.Организации:O1'}); z = R(X); T('исходно всё из один-эс', (z['counterparty_id'], z['company_id'], z['purpose'], z['own_1c']), (9003, C[1], 'Новое из один-эс', {}))
one("insert into public.cash_op_signatures(op_id, role, image, signed_by_name) values (5301, 'cashier', 'x', 'Касирка') returning 1")
ME = lambda f, v, w, **k: S(X, f, v, w, **k)
def own(n, f, v, was, change, o1c):
    a, l = R(X), rest(X); r = ME(f, v, was); b = R(X); T(n, (r, {k: b[k] for k in b if a[k] != b[k] and k not in SKIP | {'own_1c'}}, b['own_1c'], rest(X) == l, b['edited_by_name']), ({'ok': True}, change, o1c, True, 'Касирка'))
P0 = {'id': 9003, 'name': 'АЗС Синя'}; bal0 = one(f"select app_private.cash_balance('{D[3]}')"); st0 = one("select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from app_private.settle_link x")
E('чужая организация', 'not_allowed', X, 'co', C[2], C[1]); E('нет такого контрагента', 'bad_counterparty', X, 'who', 123456, 9003); E('контрагент буквами', 'bad_counterparty', X, 'who', 'abc', 9003); E('пустой контрагент', 'need_cp', X, 'who', '', 9003); E('уже поменяли рядом', 'cell_changed', X, 'who', 9004, 9006)
for u, w in (('a4', 'директор'), ('a5', 'смотрящий'), ('a7', 'чужая касса')): E(f'поверх один-эс: {w}', 'not_allowed', X, 'who', 9004, 9003, u=u)
own('контрагент', 'who', 9004, 9003, {'counterparty_id': 9004, 'counterparty_name': 'Кафе Мята'}, {'who': P0}); T('подпись снята', one("select voided_at is not null from public.cash_op_signatures where op_id=5301"), 't')
own('контрагент ещё раз: запомнено то, что в один-эс, а не прошлая правка', 'who', 9006, 9004, {'counterparty_id': 9006, 'counterparty_name': 'Новий без історії'}, {'who': P0})
own('назначение', 'purpose', 'За солярку', 'Новое из один-эс', {'purpose': 'За солярку'}, {'who': P0, 'purpose': 'Новое из один-эс'})
own('организация', 'co', 'none', C[1], {'company_id': None}, {'who': P0, 'purpose': 'Новое из один-эс', 'co': C[1]})
T('остаток кассы и связи расчётов прежние', (one(f"select app_private.cash_balance('{D[3]}')"), one("select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from app_private.settle_link x")), (bal0, st0))
J1 = lambda u='a3', **k: {x['id']: x for x in rpc('cash_journal', u, **k)['rows']}
T('журнал: что стоит в один-эс', J1()[X]['own'], {'who': 'АЗС Синя', 'co': 'ТОВ Приклад', 'purpose': 'Новое из один-эс'}); T('у остальных пусто, служебного поля нет', (J1()[5001]['own'], 'own_1c' in J1()[X]), (None, False))
T('отбор «отличия от один-эс»', list(J1(conds=[{'f': 'own', 'op': 'in', 'v': ['1']}])), [X]); T('история словами', [ch(x) for x in hist(X)][:4], [{'company_id': ('ТОВ Приклад', 'none')}, {'purpose': ('Новое из один-эс', 'За солярку')}, {'counterparty_id': ('Кафе Мята', 'Новий без історії')}, {'counterparty_id': ('АЗС Синя', 'Кафе Мята')}])
e = R(X)['edited_at']; RAW(**{'СуммаДокумента': '120', 'Номер': 'ЦБ-301а', 'Основание': 'Ещё новее', 'Контрагент': 'Справочник.Контрагенты:PA'}); z = R(X)
T('в один-эс поменяли всё: сумма и номер новые, правки целы, пометка прежняя', (z['amount'], z['onec_no'], z['counterparty_id'], z['counterparty_name'], z['purpose'], z['company_id'], z['edited_at'] == e), (120, 'ЦБ-301а', 9006, 'Новий без історії', 'За солярку', None, True))
T('запомнено свежее из один-эс', z['own_1c'], {'who': {'id': 9004, 'name': 'Кафе Мята'}, 'purpose': 'Ещё новее', 'co': C[1]})
one("delete from public.user_scope where user_id='%s' and kind='company' returning 1" % U('a5')); T('организация один-эс закрыта правами: не названа', J1('a5')[X]['own']['co'], False)
one(f"insert into public.user_scope(user_id, kind, ref) values ('{U('a5')}','company','*') returning 1"); one(f"delete from public.user_access where user_id='{U('a5')}' and area='data.free_text'"); T('тексты закрыты: прежнее назначение не показано', J1('a5')[X]['own']['purpose'], False)
RAW(**{'Контрагент': 'Справочник.Контрагенты:PN'}); z = R(X); T('в один-эс поставили то же самое: расхождения нет', (z['counterparty_id'], sorted(z['own_1c'])), (9006, ['co', 'purpose']))
RAW(**{'Контрагент': 'Справочник.Контрагенты:PS'}); T('и поле снова ведёт один-эс', R(X)['counterparty_id'], 9003)
T('вписали как в один-эс: расхождения нет', (ME('purpose', 'Ещё новее', 'За солярку'), R(X)['purpose'], sorted(R(X)['own_1c'])), ({'ok': True}, 'Ещё новее', ['co']))
rs = lambda f, u='a3': rpc('cash_cell', u, action='reset', id=X, field=f)
T('«вернуть»: смотрящему нельзя', err(rs('co', 'a5')), 'not_allowed'); T('«вернуть как в один-эс»', (rs('co'), R(X)['company_id'], R(X)['own_1c']), ({'ok': True}, C[1], {})); T('повторно ничего не портит', (rs('co'), R(X)['company_id']), ({'ok': True}, C[1])); T('вернуть можно только эти поля', err(rs('sum')), 'unknown_action')
ME('who', 9004, 9003); T('вернули контрагента', (rs('who'), R(X)['counterparty_id'], R(X)['counterparty_name'], R(X)['own_1c']), ({'ok': True}, 9003, 'АЗС Синя', {}))
ME('who', 9004, 9003); one("update public.onec_raw set at=clock_timestamp(), removed=true where id='X301' returning 1"); one("select app_private.onec_cash_sync(100)"); T('распровели в один-эс: ордер отменён, правка цела', (R(X)['cancelled_at'] is not None, R(X)['counterparty_id'], err(rs('who'))), (True, 9004, 'cancelled'))
one("update public.onec_raw set at=clock_timestamp(), removed=false where id='X301' returning 1"); one("select app_private.onec_cash_sync(100)"); T('провели снова: действует, правка цела', (R(X)['cancelled_at'], R(X)['counterparty_id'], R(X)['own_1c']), (None, 9004, {'who': P0}))
one("update public.cash_ops set auto=true where id=5301 returning id"); E('пришёл из банка: закрыт', 'cell_bank', X, 'purpose', 'x', 'Ещё новее'); one("update public.cash_ops set auto=false where id=5301 returning id")
one("update public.cash_ops set kind='to_desk' where id=5001 returning id"); E('перемещение из один-эс: контрагента нет', 'cell_form', 5001, 'who', 9004, 9003); one("update public.cash_ops set kind='supplier' where id=5001 returning id")
T('в журнал регистрации служебное поле не пишется', one("select count(*) from public.audit_log where tbl='cash_ops' and (new_data ? 'own_1c' and action='update')"), '0')
# новая строка
TD = one("select (now() at time zone 'Europe/Kyiv')::date"); I = lambda n: f'10000000-0000-0000-0000-{n:012d}'
row = {'id': I(1), 'data': dict(dt=TD, desk=D[1], cp=9001, kind='retail', co=C[1], purp='Выручка', cmt='  мелочь отдельно ', **{'in': 100})}
rpc('cash_fast', 'a3', action='save', rows=[row]); T('комментарий хранится в черновике', rpc('cash_fast', 'a3', action='refs')['rows'][0]['data']['cmt'], '  мелочь отдельно ')
i = rpc('cash_fast', 'a3', action='post', rows=[row])['rows'][0]['op']; x = R(i); T('новая строка: комментарий в ордере, пометки «изменён» нет', (x['comment'], x['edited_at'], hist(i)), ('мелочь отдельно', None, []))
T('в журнале регистрации пометка не дублируется', one("select count(*) from public.audit_log where tbl='cash_ops' and (new_data ? 'edited_at' and action='update')"), '0')
sql(f"select public.cash_op_cancel({i}, 'тест')", 'a3'); T('отмена: не «изменён», отменённый не правится', (R(i)['edited_at'], err(S(i, 'purpose', 'x', 'Выручка'))), (None, 'cancelled'))
# обмен с один-эс пометку не ставит
e = R(5001)['edited_at']
one("begin; select set_config('request.jwt.claims', '{\"sub\":\"" + U('a1') + "\"}', true), set_config('app.no_audit','on',true); update public.cash_ops set purpose='из обмена' where id=5001; commit; select 1"); T('обмен с один-эс не ставит «изменён»', (R(5001)['purpose'], R(5001)['edited_at']), ('из обмена', e))
print('ИТОГ:', 'все проверки прошли' if not bad else f'FAIL {bad}'); sys.exit(bool(bad))
