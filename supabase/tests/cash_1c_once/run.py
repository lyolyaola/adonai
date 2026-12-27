#!/usr/bin/env python3
"""Выгрузился — второй раз не берём (Оля, 27.12.2026). python3 run.py <база: вся сборка кассы + cash_to_1c/seed.sql>. FAIL -> код 1. Данные выдуманные.
Один-эс здесь ИМИТАЦИЯ из cash_to_1c/run.py: читает ту же очередь и отвечает так же, как обработка АдонайОрдера. Настоящую один-эс это не проверяет."""
import os, sys
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../cash_to_1c/run.py'), encoding='utf-8').read(); exec(src[:src.index('# ---------- 1. долги')])
settle(); F('a1', action='cfg', send=True, base='КОПИЯ'); today = "app_private.kyiv_day(now())"
acks = lambda s: one(f"select public.exchange_cash_ack($t${s}$t$)"); q = lambda: one("select public.exchange_cash_queue('КОПИЯ')"); row = lambda i: ([r for r in F(action='list')['rows'] if r['op'] == i] or [{}])[0]
hand = lambda id, amt, cp='p1', ct='c1', kas='k1', inn=False, vo='ОплатаПоставщику', at='now()': one(f"select public.t_cash({str(inn).lower()}, '{id}', {at}, '{vo}', '{kas}', 'Справочник.Контрагенты:{cp}', '{ct}', {amt})")
hidden = lambda id: one(f"update public.onec_raw set removed = true where id = '{id}'")

# ---------- выгрузился: отметка со временем, второй раз не берётся, правка меняет тот же документ ----------
a = save(amount=101); X.run(); m = mark(a); T('выгружен: видно номер и время', (m['st'], m['no'][:3], m['at'][:10] == one("select (now() at time zone 'utc')::date"), 'linked' in m), ('ok', 'МК-', True, False))
n = X.created; T('обработка запущена ещё пять раз: не берётся ни разу', ([len(X.run()) for _ in range(5)], X.created), ([0] * 5, n)); t0 = m['at']
save(id=a, desk_id=None, amount=101, contract_1c='c1', op_at=one(f"select date_trunc('minute', op_at) from public.cash_ops where id = {a}")); T('открыли и записали без изменений: тоже не берётся', (len(X.run()), st(a)), (0, 'ok'))
save(id=a, desk_id=None, amount=102, contract_1c='c1'); T('исправили: видно, что ждёт повторной отправки', (st(a), mark(a)['edit']), ('wait', True)); X.run(); T('правка ушла в тот же документ, время новое', (X.created, X.docs[z(a)['uid']]['sum'], mark(a)['at'] > t0), (n, '102.00', True)); T('и снова не берётся', len(X.run()), 0)

# ---------- такой же ордер уже набрали в один-эс ----------
hand('h1', 210); b = save(amount=210); T('такой же уже есть в один-эс: не уходит, назван его номер', (st(b), mark(b)['why'], mark(b)['info']), ('bad', 'twin', 'МК-h1'))
T('обработка его не получает', [d for d in X.run() if d['uid'] == z(b)['uid']], []); T('в списке — какой документ похож', [(t['id'], t['no'], t['taken']) for t in row(b)['twins']], [('h1', 'МК-h1', False)])
d = debt('c1'); T('кто только смотрит, решить не может', (F('a5', action='link', op=b, doc='h1'), F('a5', action='apart', op=b)), ('ERR not_allowed',) * 2); F(action='link', op=b, doc='h1'); n = X.created; X.run(); sync(); settle()
T('«Это он»: одна запись, один долг, в один-эс ничего не создано, время выгрузки не выдумано', (st(b), mark(b).get('linked'), X.created - n, debt('c1') - d, [e for e in F(action='list')['extra'] if e['id'] == 'h1']), ('ok', True, 0, 0.0, []))
hand('h2', 220); c = save(amount=220); T('второй похожий: спрашивает', mark(c)['why'], 'twin'); F(action='apart', op=c); T('«Это другой»: ждёт отправки', st(c), 'wait'); n = X.created; r = X.run()
T('ушёл отдельным документом, обработке сказано не искать двойника', (X.created - n, st(c), [x.get('other') for x in r]), (1, 'ok', ['1'])); T('после отправки «Это другой» уже не нажать', F(action='apart', op=c), 'ERR already_sent')
e = save(amount=230); T('пока похожего нет: ждёт', st(e), 'wait'); hand('h3', 230); T('набрали в один-эс, пока ордер ждал: не уходит', ([x for x in X.run() if x['uid'] == z(e)['uid']], mark(e)['why']), ([], 'twin')); hidden('h3'); F(action='list'); T('в один-эс его удалили: снова ждёт отправки', st(e), 'wait'); X.run(); T('и уходит', st(e), 'ok')
# не похож: другая сумма, день, касса, контрагент, вид ордера
for nm, k in (('другой контрагент', dict(cp='p2', ct='c2')), ('другая касса', dict(kas='k2')), ('приход, а не расход', dict(inn=True, cp='p1', vo='ВозвратДенежныхСредствПоставщиком')), ('вчера', dict(at=f"(({today} - 1)::timestamp + interval '23 hours 59 minutes') at time zone 'Europe/Kyiv'")), ('другая сумма', dict())):
    i = 'n' + str(cnt); hand(i, 240 + (nm == 'другая сумма') * 0.01, **k); f = save(amount=240); T('не двойник: ' + nm, st(f), 'wait'); cancel(f); hidden(i)
hand('h4', 250, at=f"({today}::timestamp + interval '1 minute') at time zone 'Europe/Kyiv'"); f = save(amount=250); T('в тот же день, но в другое время: похож', mark(f)['why'], 'twin'); cancel(f); T('отменили: вопроса больше нет', (mark(f), row(f)), (None, {}))
g1, g2 = save(amount=260), save(amount=260); hand('h5', 260); F(action='list'); T('на сайте два одинаковых, в один-эс один: спрашивает у обоих', (mark(g1)['why'], mark(g2)['why']), ('twin', 'twin')); F(action='link', op=g1, doc='h5'); F(action='list'); n = X.created; X.run()
T('один связали — второй уходит сам, лишнего нет', (st(g1), st(g2), X.created - n), ('ok', 'ok', 1))
g3, g4 = save(amount=265), save(amount=265); n = X.created; X.run(); T('два настоящих одинаковых ордера сайта уходят оба', (X.created - n, st(g3), st(g4)), (2, 'ok', 'ok')); sync(); T('вернулись с обменом: двойниками друг друга не считаются', (st(g3), st(g4), len(X.run())), ('ok', 'ok', 0))
hand('h6', 270); sync(); F(action='take', doc='h6'); w = save(amount=270); T('его приняли в кассу раньше: наш всё равно под вопросом, видно, что он уже в кассе', (mark(w)['why'], [t['taken'] for t in row(w)['twins']]), ('twin', [True])); T('связать с ним нельзя, он уже отдельной строкой', F(action='link', op=w, doc='h6'), 'ERR taken'); cancel(w)
w = save(amount=275); hand('h7', 275); F(action='take', doc='h7'); F(action='list'); T('приняли в кассу, когда наш уже был: человек сказал, что это второй', st(w), 'wait'); cancel(w)
sh = save(direction='in', kind='retail', counterparty_id=None, shop_1c='w1', amount=280); one("select public.t_cash(true, 'h8', now(), 'ПриходДенежныхСредствРозничнаяВыручка', 'k1', 'Справочник.Склады:w1', null, 280)"); F(action='list'); T('выручка того же магазина: похожа', mark(sh)['why'], 'twin'); hidden('h8'); one("select public.t_cash(true, 'h9', now(), 'ПриходДенежныхСредствРозничнаяВыручка', 'k1', 'Справочник.Склады:w2', null, 280)"); F(action='list'); T('выручка другого магазина на ту же сумму: нет', mark(sh).get('why') == 'twin', False); cancel(sh)

# ---------- двойника нашла сама один-эс: на сайт он ещё не пришёл ----------
k = save(amount=310); q(); acks(f"{z(k)['uid']}|1|twin|МК-777"); T('один-эс ответила «такой уже есть»: видно номер', (st(k), mark(k)['why'], mark(k)['info']), ('bad', 'twin', 'МК-777')); F(action='list'); T('ответ не стирается сам', mark(k)['why'], 'twin')
hand('h10', 310); T('документ пришёл с обменом: можно связать', [t['id'] for t in row(k)['twins']], ['h10']); F(action='link', op=k, doc='h10'); T('связали', (st(k), len([x for x in X.run() if x['sum'] == '310.00'])), ('ok', 0))
k = save(amount=320); q(); acks(f"{z(k)['uid']}|1|twin|МК-778"); F(action='apart', op=k); n = X.created; X.run(); T('«Это другой» после ответа один-эс: уходит', (st(k), X.created - n), ('ok', 1))

# ---------- ответ потерялся, а человек документ уже провёл ----------
X.draft = True; k = save(amount=410); X.lose_ack = True; X.run(); X.lose_ack = False; u = z(k)['uid']; X.docs[u]['posted'] = True; acks(f"{u}|1|posted|{X.docs[u]['no']}"); T('ушла одна версия, её провели: выгружен, а не «не ушёл»', (st(k), mark(k)['no'], len(X.run())), ('ok', X.docs[u]['no'], 0))
save(id=k, desk_id=None, amount=411, contract_1c='c1'); q(); acks(f"{u}|2|posted|{X.docs[u]['no']}"); T('исправили после проведения: видно, что документ там уже проведён', (st(k), mark(k)['why'], 'уже проведён' in mark(k)['info']), ('bad', '1c', True))
k = save(amount=420); q(); save(id=k, desk_id=None, amount=421, contract_1c='c1'); q(); u = z(k)['uid']; acks(f"{u}|2|posted|МК-5"); T('уходили две версии, какую провели — неизвестно: выгруженным не считаем', (st(k), z(k)['acked']), ('bad', 0)); X.draft = False
acks('нет такого|1|posted|1\nнет такого|1|twin|1\n|1|posted'); T('чужие ответы ничего не ломают', st(a), 'ok')

# ---------- слитый с документом один-эс ----------
one("select public.t_cash(false, 'p1doc', now(), 'ОплатаПоставщику', 'k5', 'Справочник.Контрагенты:p1', 'c1', 510)"); sync(); s = one("insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name) values ('" + D[5] + "', now(), 'out', 'supplier', 510, 9001, 'x') returning id")
T('касса ведётся в один-эс: ордер сайта в очередь не попадает', z(s), None)
one("create or replace function app_private.cash_1c_paired(p_op bigint) returns text language sql stable security definer set search_path to '' as $f$ select coalesce((select o.onec_id from public.cash_ops o where o.id = p_op), (select z.uid from app_private.cash_1c z where z.op_id = p_op and z.linked), case when p_op = " + s + " then 'p1doc' end) $f$")  # так сюда допишет себя слияние двойников
rpc('a3', 'cash_desk_ledger_set', {'desk_id': D[5], 'mode': 'adonai', 'from': one(f"select {today}")}); T('кассу перевели на сайт этим же днём: слитый ордер всё равно не уходит', (z(s), [x for x in X.run() if x['sum'] == '510.00']), (None, []))
y = save(desk_id=D[5], amount=520); hand('h11', 520, kas='k5'); F(action='link', op=y, doc='h11'); rpc('a1', 'cash_desk_ledger_set', {'desk_id': D[5], 'mode': '1c'}); one(f"update public.cash_ops set amount = 521 where id = {y}")
T('кассу вернули в один-эс, а связанный ордер правят на сайте: в один-эс не уходит, сказано почему', ([x for x in X.run() if x['uid'] == 'h11'], st(y), (mark(y) or {}).get('why'), z(y).get('err'), op(y)['amount']), ([], 'bad', 'paired', 'paired', 521)); one(f"update public.cash_ops set cancelled_at = now() where id = {y}"); T('и отмена на сайте документ один-эс не помечает', [x for x in X.run() if x['uid'] == 'h11'], [])

# ---------- договор, по которому своего ордера ещё не было (Дот, CASH-ROWS-012) ----------
one("insert into public.onec_contracts(code_1c, partner_1c, org_1c, code, name, kind, deleted) values ('c1n','p1','org-1','Д1н','Договір новий','С поставщиком',false)"); one("insert into public.onec_raw(meta, id, kind, data) values ('Справочник.ДоговорыКонтрагентов', 'c1n', 'ref', '{\"Наименование\":\"Договір новий\",\"ВестиПоДокументамРасчетовСКонтрагентом\":true}')")
smp = lambda i: one(f"select app_private.cash_1c_doc({i})->'f'->>'sample'"); CT = 'Справочник.ДоговорыКонтрагентов:'; first = lambda i: one(f"select r.data->'ТЧ.РасшифровкаПлатежа'->0->>'ДоговорКонтрагента' from public.onec_raw r where r.meta || ':' || r.id = '{smp(i)}'")
n = X.created; nw = save(amount=610, contract_1c='c1n'); X.run(); T('новый договор, у контрагента есть ордера только по другому: не уходит, счета другого договора не взяты', (st(nw), mark(nw)['why'], X.created - n), ('bad', 'sample', 0))
od = save(amount=611, contract_1c='c1'); T('у прежнего договора образец его же', (st(od), first(od)), ('wait', CT + 'c1')); X.run()
hand('n610', 610, ct='c1n'); F(action='link', op=nw, doc='n610'); X.run(); sync(); T('первый внесли в один-эс и нажали «Это он»: сошлось', st(nw), 'ok')
n = X.created; n2 = save(amount=612, contract_1c='c1n'); T('следующий по новому договору: образец его же', first(n2), CT + 'c1n'); X.run(); T('и уходит сам', (st(n2), X.created - n), ('ok', 1)); sync()
one("select public.t_cash(false, 'old' || g, now() - interval '1 day' - g * interval '1 minute', 'ОплатаПоставщику', 'k1', 'Справочник.Контрагенты:p1', 'c1', 1) from generate_series(1, 230) g"); one("select app_private.onec_cash_sync(3000)"); ol = save(amount=613, contract_1c='c1n'); T('после сотен ордеров по другому договору свой образец всё равно находится', first(ol), CT + 'c1n')
ed = save(amount=614, contract_1c='c1'); X.run(); save(id=ed, desk_id=None, amount=614, contract_1c='c1n'); X.run(); T('у отправленного сменили договор на новый: образец этого договора', (st(ed), first(ed)), ('ok', CT + 'c1n')); settle()

T('новые служебные функции снаружи закрыты', [sql(f'select app_private.{f}({a})', 'a1')[:21] for f in ('cash_1c_paired', 'cash_1c_sendable', 'cash_1c_twins', 'cash_1c_ready')], ['ERR permission denied'] * 4)
settle(); T('в конце: у каждого ордера свой ключ', one('select count(*) = count(distinct uid) from app_private.cash_1c'), 't')
print(f'Итог: {cnt - bad} из {cnt}'); sys.exit(1 if bad else 0)
