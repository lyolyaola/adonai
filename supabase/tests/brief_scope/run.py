#!/usr/bin/env python3
"""Утренний экран: числа только по своим организациям и кассам. Сначала прежняя функция (ошибка обязана воспроизвестись), потом исправленная."""
import os, re; from qalib import *
R = os.path.dirname(os.path.abspath(__file__)) + '/../..'; D = 'brief_scope'
clone(D); load(D, R + '/ops/brief_scope/rollback.sql'); load(D, '/qa/tests/seed_stand.sql'); load(D, os.path.dirname(os.path.abspath(__file__)) + '/seed.sql')
def brief(u):
    o = as_user(D, u, 'select public.app_morning_brief()')
    if o.startswith('ERR'): return o
    d = json.loads(o); a, l, y, h = d['attention'], d['liquidity'] or {}, d['yesterday_flow'] or {}, d['health'] or {}
    return {'bank': l.get('bank_uah'), 'орг': l.get('bank_companies'), 'вчера': y.get('in_uah'), 'опер': y.get('ops'), 'токен': h.get('token_problems'), 'сверка': h.get('ledger_issues'), 'касса': l.get('cash_uah'),
            'лимиты': sorted(x['name'] for x in a['tax_limits']), 'заявки': [a['spend_pending_n'], a['spend_pending_sum']], 'акты': a['recon_mismatch_n'], 'сдачи': a['handovers_pending_n'], 'авто': a['cash_unchecked_n']}
us = ('a1', 'd1', 'd2', 'd3', 'd4', 'd5', 'c3'); old = {u: brief(u) for u in us}
b = old['d1']
T('ДО: сотрудник первой фирмы видит остаток, обороты, лимит, заявки, акты и сдачи обеих фирм', [b['bank'], b['орг'], b['вчера'], b['токен'], b['сверка'], b['лимиты'], b['заявки'], b['акты'], b['сдачи'], b['авто']],
  [7100, 2, 960, 1, 1, ['ФОП Зразок'], [3, 665], 4, 3, 2])
T('ДО: продавец видит сдачи всех точек', old['d4']['сдачи'], 3)
load(D, R + '/migrations/20261224_brief_scope.sql'); new = {u: brief(u) for u in us}
T('владелец: все числа прежние', new['a1'], old['a1'])
T('«все организации, все кассы»: все числа прежние', new['d3'], old['d3'])
T('первая фирма: только её числа', {k: v for k, v in new['d1'].items() if k != 'касса'}, {'bank': 100, 'орг': 1, 'вчера': 10, 'опер': 1, 'токен': 0, 'сверка': 0, 'лимиты': [], 'заявки': [1, 5], 'акты': 1, 'сдачи': 1, 'авто': 1})
T('вторая фирма: только её числа', {k: v for k, v in new['d2'].items() if k != 'касса'}, {'bank': 7000, 'орг': 1, 'вчера': 950, 'опер': 3, 'токен': 1, 'сверка': 1, 'лимиты': ['ФОП Зразок'], 'заявки': [2, 660], 'акты': 3, 'сдачи': 2, 'авто': 1})
T('остаток касс не менялся', [new[u]['касса'] for u in ('d1', 'd2', 'd3')], [old[u]['касса'] for u in ('d1', 'd2', 'd3')])
T('продавец: только своя точка', new['d4']['сдачи'], 1)
T('банк без права на акты: акты не считаются', [old['d5']['акты'], new['d5']['акты']], [4, 0])
T('без прав: ни одного числа по разделам', [new['c3'][k] for k in ('bank', 'вчера', 'касса', 'лимиты', 'заявки', 'акты', 'сдачи')], [None, None, None, [], [0, 0], 0, 0])
T('без входа закрыто', brief(None).startswith('ERR'), True)
# сверка с самими журналами: строки, которые человеку открывает RLS (право на чтение таблицы кассы даётся только в этой копии)
psql(D, 'grant select on public.cash_ops to authenticated; grant execute on function app_private.cash_ok(uuid, uuid) to authenticated')
for u in ('d1', 'd2', 'd3'):
    c = lambda q: int(as_user(D, u, q))
    T(f'{u}: числа совпадают с журналами', [new[u]['заявки'][0], new[u]['акты'], new[u]['авто'], new[u]['сдачи']],
      [c("select count(*) from public.site_spend_requests where status='pending'"), c('select count(*) from public.reconciliation_acts where not agreed and mismatch_count > 0'),
       c('select count(*) from public.cash_ops where auto and checked_at is null and cancelled_at is null'), len(rpc(D, u, 'handover_list', {'status': 'pending'}))])
acl = "select array_agg(x::text order by x::text) from pg_proc p, unnest(p.proacl) x where p.oid = 'app_private.morning_brief()'::regprocedure"
a1 = psql(D, acl); load(D, R + '/migrations/20261224_brief_scope.sql'); T('повторный запуск ничего не меняет, права на функцию те же', [psql(D, acl), {u: brief(u) for u in us}], [a1, new])
load(D, R + '/ops/brief_scope/rollback.sql'); T('откат возвращает прежний ответ и те же права', [psql(D, acl), {u: brief(u) for u in us}], [a1, old])
done()
