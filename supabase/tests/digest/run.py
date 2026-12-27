#!/usr/bin/env python3
"""DIGEST-001: права каждого, очередь, отписка, языки, доставка. Люди и документы выдуманы, отправитель — заглушка в памяти."""
import os, re; from qalib import *
H = os.path.dirname(os.path.abspath(__file__)); R = H + '/../..'; OVER = os.environ.get('DIGEST_TPL'); D = 'digest' + ('over' if OVER else ''); NOW = '2026-12-24 08:05+02'; DAY = '2026-12-23'
clone(D, OVER or 'tpl')   # DIGEST_TPL: те же проверки сводки на базе, где в очереди уже все три вида писем
if psql(D, "select to_regclass('app_private.digest_outbox') is null") == 't': [load(D, R + '/migrations/' + m) for m in ('20261227060000_morning_digest.sql', '20261227061000_digest_ledger.sql', '20261227062000_digest_fleet.sql')]
T('после миграции рассылка выключена, пробный круг пуст', psql(D, "select enabled, only_users, mail_user, send_url, (select count(*) from cron.job where command ilike '%digest%'), (select count(*) from vault.secrets where name ilike '%digest%') from app_private.digest_settings"), 'f|{}|||0|0')
load(D, '/qa/tests/seed_stand.sql'); load(D, H + '/seed.sql')
q = lambda s: psql(D, s); J = lambda s: json.loads(q(s) or 'null'); uid = lambda u: f"'{U(u)}'"
data = lambda u: J(f"select app_private.digest_data({uid(u)}, '{DAY}', '{NOW}')")
def rows(u): d = data(u); return {x['k']: x for x in d['y'] + d['a']}
def send(now=NOW, mode=''):
    r = subprocess.run(['node', H + '/send.mjs', D, now, mode], capture_output=True, text=True)
    return json.loads(r.stdout) if r.returncode == 0 and r.stdout else {'code': r.returncode, 'err': r.stderr[-300:]}
box = lambda u, day=DAY: q(f"select status, coalesce(reason, ''), tries from app_private.digest_outbox where user_id = {uid(u)} and day = '{day}'")
prep = lambda now=NOW: q(f"select app_private.digest_prepare('{now}')")
def clean(): q("truncate app_private.digest_outbox cascade; truncate app_private.digest_prefs; update app_private.digest_settings set enabled = true, only_users = null, daily_limit = 50, send_empty = false")

# 1. Права по пользователю = права сеанса: все люди × строки прав × организации × кассы × склады
eq = q("""create temp table bad(x text); do $$ declare u uuid; a text; c uuid; d uuid; w text; n int := 0; begin
 for u in select user_id from public.app_users loop
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', u::text, true);
  if app_private.is_owner() is distinct from app_private.dg_owner(u) or app_private.is_director() is distinct from app_private.dg_director(u) then insert into bad values (u || ' owner/director'); end if;
  for a in select code from public.access_areas loop n := n + 2;
   if app_private.acc_view(a) is distinct from app_private.dg_view(u, a) or app_private.acc_edit(a) is distinct from app_private.dg_edit(u, a) then insert into bad values (u || a); end if; end loop;
  for c in select id from public.bank_companies loop n := n + 1; if app_private.co_ok(c) is distinct from (c = any (app_private.dg_cos(u))) then insert into bad values (u || ' co'); end if; end loop;
  for d in select id from public.cash_desks union all select null loop n := n + 1; if app_private.desk_ok(d) is distinct from app_private.dg_desk_ok(u, d) then insert into bad values (u || ' desk'); end if; end loop;
  for w in select code_1c from public.onec_warehouses union all select '' loop n := n + 1; if app_private.wh_ok(w) is distinct from app_private.dg_wh_ok(u, w) then insert into bad values (u || ' wh'); end if; end loop;
  if exists (select 1 from public.onec_raw r where r.kind = 'doc' and app_private.onec_wh_all_ok(r.data) is distinct from app_private.dg_wh_all_ok(u, r.data)) then insert into bad values (u || ' docs'); end if;
 end loop; insert into bad select 'n=' || n where n < 1500; end $$; select coalesce(string_agg(x, ','), 'нет') from bad""")
T('права по пользователю совпали с правами сеанса у всех людей (больше 1500 сравнений, расхождений нет)', eq, 'нет')

# 2. Числа сводки = то, что человек видит в журналах
jr = lambda u, fn, p: rpc(D, u, fn, p)
for u in ('a1', 'e1', 'e3'):
    r, js = rows(u), json.dumps(jr(u, 'cash_journal', {'from': DAY, 'to': DAY}), ensure_ascii=False)
    ids = {int(x) for x in re.findall(r'"id": (80\d\d)', js)}; mv = ids & {8006, 8007}; plain = ids - {8006, 8007, 8008}
    T(f'{u}: касса в сводке = журнал кассы, перемещение один раз, отменённых нет', r['cash']['in'] + r['cash']['out'] + r['cash']['move'], len(plain) + (1 if mv else 0))
q("insert into app_private.ledger_checks(run_at, day, company, accounts, diffs, pending, missing, gaps, duplicates, unposted, sync_issue, seq_issue) select '2026-12-24 07:05+02', d, '00000000-0000-0000-0000-00000000c001', 1, 1, 0, 0, 0, 0, 0, false, true from unnest(array['2026-12-20', '2026-12-21', '2026-12-22']::date[]) d")
T('утренняя сверка: одна организация, а не три дня; порядок проводок отдельной строкой', [rows('a1')['ledger']['n'], rows('a1')['seq']['n']], [1, 1]); q("delete from app_private.ledger_checks where day in ('2026-12-20', '2026-12-21', '2026-12-22')")
T('порядок проводок в норме: строки нет', 'seq' in rows('a1'), False)
for u, kinds in (('a1', ('main', 'ntt', 'proc')), ('e2', ('main', 'ntt')), ('e3', ('main',))):
    r = rows(u); T(f'{u}: документы склада = журнал поступлений', [r.get(k, {}).get('n', 0) for k in ('doc.receipt', 'doc.receipt_ntt', 'doc.receipt_proc')][:len(kinds)], [jr(u, 'receipt_journal', {'kind': k, 'from': DAY, 'to': DAY})['total']['n'] for k in kinds])
T('автопарк: водитель видит 1 свой рейс, директор 2, как в журнале', [rows('e4')['trips_my']['n'], rows('e3')['trips']['n'], len(jr('e4', 'fleet_shifts_list', {'from': DAY, 'to': DAY})), len(jr('e3', 'fleet_shifts_list', {'from': DAY, 'to': DAY}))], [1, 2, 1, 2])
q(f"insert into public.fleet_drivers(id, name, user_id, active) overriding system value values (19, 'Власник за кермом', {uid('a1')}, true)")
T('владелец заведён водителем: видит все рейсы, как в журнале', [rows('a1').get('trips', {}).get('n'), 'trips_wait' in rows('a1'), len(jr('a1', 'fleet_shifts_list', {'from': DAY, 'to': DAY}))], [2, True, 2]); q("delete from public.fleet_drivers where id = 19")
T('заказы: торговый видит свой, директор все, как в журнале', [rows('eb')['orders']['n'], rows('e3')['orders']['n'], len(jr('eb', 'sales_orders_list', {'from': DAY, 'to': DAY})['rows']), len(jr('e3', 'sales_orders_list', {'from': DAY, 'to': DAY})['rows'])], [1, 3, 1, 3])
T('сдачи: продавец только своя точка, кассир своя касса, директор все', [rows(u)['handover']['n'] for u in ('e5', 'e1', 'e3')] , [1, 1, 2])
T('банк: свои переводы не считаются, юрлицо отдельно, ФОП одной строкой без фамилий, источник неполный', rows('e3')['bank'], {'k': 'bank', 'n': 12, 'by': [{'name': 'ТОВ Приклад', 'n': 4}, {'fop': 2, 'n': 8}], 'stale': True})
T('молоко: аннулированная накладная не считается; заявки, акты и лимит у директора', [rows('e3')[k]['n'] for k in ('milk', 'milk_check', 'spend_new', 'spend_wait', 'spend_pay', 'recon', 'limit')], [2, 1, 2, 2, 1, 1, 1])
T('чужие разделы не появляются даже строкой', [sorted(rows(u)) for u in ('e2', 'e4', 'e5', 'eb', 'ea')], [['doc.receipt', 'doc.receipt_ntt', 'doc_wait', 'tasks'], ['trips_my', 'trips_open'], ['handover', 'handover_wait'], ['orders'], []])
T('вид документов без обмена после полуночи — «ещё не пришли», не 0', rows('e2')['doc_wait'], {'k': 'doc_wait', 'n': 1, 'stale': True})
q("delete from public.exchange_1c_log where note like 'Документ.РасходныйКассовыйОрдер%'"); T('касса ведётся в один-эс, обмен неполный: пометка есть; касса без один-эс — нет', [rows('e1')['cash']['stale'], q("update app_private.onec_cash_desks set till_date = '2026-12-01'"), rows('e1')['cash']['stale']], [True, '', False])
T('новости: только выпуски своих разделов; выпуск без пометки не показывается', [[x['ru'][:6] for x in data(u)['n']] for u in ('e1', 'e3', 'e2')], [['Журнал'], ['Журнал', 'Молоко'], []])
q("update public.user_scope set ref = '00000000-0000-0000-0000-00000000c001' where kind = 'company' and user_id = " + uid('e3'))
T('директору оставили одну организацию: остальные не видны даже числом', [rows('e3')['bank'], [k for k in ('bank_stale', 'limit') if k in rows('e3')], rows('e3')['spend_wait']['n']], [{'k': 'bank', 'n': 4, 'by': [{'name': 'ТОВ Приклад', 'n': 4}], 'stale': False}, [], 1])
q("update public.user_scope set ref = '*' where kind = 'company' and user_id = " + uid('e3'))
# обязательный код из письма: у сеанса без кода прав нет, сводка от этого не пустеет
f0 = q("select pg_get_functiondef('app_private.sec_code_required()'::regprocedure)"); before = data('e1')
q("create or replace function app_private.sec_code_required() returns boolean language sql stable security definer set search_path to '' as $$ select true $$")
T('включён код при входе: сеанс без кода закрыт, сводка прежняя', [as_user(D, 'e1', "select app_private.acc_view('cash.journal')"), data('e1') == before], ['f', True]); q(f0)

# 3. Кому не шлём
T('кому не шлём: ожидает, отключён, почта не подтверждена, уволен; кто снова работает — шлём', [q(f'select app_private.digest_block({uid(u)})') for u in ('e6', 'e7', 'e8', 'e9', 'eb', 'e1')], ['not_active', 'not_active', 'email_unconfirmed', 'fired', '', ''])
q(f"update auth.users set banned_until = now() + interval '1 day' where id = {uid('e1')}"); T('заблокированный вход: не шлём', q(f"select app_private.digest_block({uid('e1')})"), 'not_active'); q(f"update auth.users set banned_until = null where id = {uid('e1')}")

# 4. Очередь
q('update app_private.digest_settings set enabled = false'); T('рассылка выключена: очередь пуста, отправителю ничего', [prep(), q(f"select app_private.digest_next('{NOW}')")], ['0', ''])
q('update app_private.digest_settings set enabled = true'); T('до 08:00 и после 12:00 очередь не создаётся', [prep('2026-12-24 07:59+02'), prep('2026-12-24 12:00+02')], ['0', '0'])
q("update app_private.digest_settings set only_users = '{}'"); T('пустой пробный круг: никому', prep(), '0')
q(f"update app_private.digest_settings set only_users = array[{uid('e1')}]::uuid[]"); T('пробный круг из одного человека: одна строка', prep(), '1'); clean()
n1 = int(prep()); T('повтор задания строк не добавляет, каждому одна', [prep(), prep('2026-12-24 09:00+02'), q('select count(*) = count(distinct user_id) from app_private.digest_outbox'), q(f"select count(*) from app_private.digest_outbox where user_id in ({uid('e6')},{uid('e7')},{uid('e8')},{uid('e9')})")], ['0', '0', 't', '0'])
s = send(); L = {m['to'][:2]: m for m in s['box']}; T('каждое письмо одному адресу, без копий; пустым не ушло', [all(re.fullmatch(r'\w\w@test\.invalid', m['to']) for m in s['box']), len(L) == len(s['box']), {'e1', 'e2', 'e3', 'e4', 'e5', 'eb', 'a1'} <= set(L), 'ea' in L, box('ea')], [True, True, True, False, 'skipped|empty|0'])
T('повторный запуск отправителя: ни одного второго письма', send()['box'], [])
T('язык человека: кассир RU, склад UA, продавец EN', [L[u]['subject'] for u in ('e1', 'e2', 'e5')], ['Адонай: сводка за 23 декабря', 'Адонай: зведення за 23 грудня', 'Adonai: summary for 23 December'])
al = ''.join(m['subject'] + m['html'] + m['text'] for m in s['box']); T('ни в одном письме нет имён, назначений, номеров документов и сумм; проверка сама видит такие данные в базе', [re.findall(r'ТА[ЄЕ]МН\w*|987\s?654|@|ПЛ-|ПМ-|22222222|33333333|₴|грн', al), q("select count(*) > 5 from public.cash_ops where purpose ~ 'ТАЄМНЕ'"), len(al) > 5000], [[], 't', True])
T('в очереди и журнале нет ни адресов, ни текста', [w for w in ('@', 'ТАЄМН', 'Касса', 'https') if w in q('select o::text from app_private.digest_outbox o') + q('select e::text from app_private.digest_events e')], [])

# 5. Перемены между подготовкой и отправкой
clean(); prep(); q(f"delete from public.user_access where user_id = {uid('e1')} and area like 'cash.%'"); s = send(); m = next(x for x in s['box'] if x['to'].startswith('e1'))
T('право отозвали перед отправкой: письмо пересчитано, кассы в нём нет', ['Касса' in m['text'], 'автооперации' in m['text'], q(f"select string_agg(ev, ',' order by e.id) from app_private.digest_events e join app_private.digest_outbox o on o.id = e.outbox_id where o.user_id = {uid('e1')}")], [False, False, 'queued,rights_changed,sending,sent'])
q(f"insert into public.user_access(user_id, area, can_view, can_edit) values ({uid('e1')},'cash.journal',true,true),({uid('e1')},'cash.book',true,true)")
clean(); prep(); q(f"update public.app_users set status = 'disabled' where user_id = {uid('e1')}; update public.app_users set email = 'new@test.invalid' where user_id = {uid('e2')}; update auth.users set email = 'n3@test.invalid' where id = {uid('e3')}; update public.app_users set email = 'n3@test.invalid' where user_id = {uid('e3')}")
as_e5 = q(f"insert into app_private.digest_prefs(user_id, enabled) values ({uid('e5')}, false)"); s = send(); to = {x['to'][:2] for x in s['box']}
T('перед отправкой отключили, сменили почту (ещё не подтверждена и уже подтверждена), отписался: письма нет ни на старый, ни на новый адрес', [to & {'e1', 'e2', 'ne', 'e3', 'n3', 'e5'}, box('e1'), box('e2'), box('e3'), box('e5')], [set(), 'skipped|not_active|0', 'skipped|email_mismatch|0', 'skipped|address_changed|0', 'skipped|unsubscribed|0'])
q(f"update public.app_users set status = 'active' where user_id = {uid('e1')}; update public.app_users set email = 'e2@test.invalid' where user_id = {uid('e2')}; update auth.users set email = 'e3@test.invalid' where id = {uid('e3')}; update public.app_users set email = 'e3@test.invalid' where user_id = {uid('e3')}")

# 6. Сбои отправителя
only = lambda u: q(f"update app_private.digest_settings set only_users = array[{uid(u)}]::uuid[]")
clean(); only('e1'); prep(); a = [send(mode='temp')['out'], box('e1'), send()['box'], send('2026-12-24 08:16+02', 'temp')['out']['retry'], send('2026-12-24 08:40+02', 'temp')['out']['failed'], box('e1'), send('2026-12-24 09:30+02')['box']]
T('временный сбой: повтор через паузу, после трёх попыток — «не отправлено», больше не шлём', a, [{'sent': 0, 'retry': 1, 'failed': 0, 'unknown': 0, 'stop': None}, 'queued|provider|1', [], 1, 1, 'failed|provider|3', []])
T('в журнале сбоя только код, без адреса из текста ошибки', q("select string_agg(distinct code, ',') from app_private.digest_events where code is not null"), 'ETIMEDOUT')
clean(); only('e1'); prep(); T('постоянный отказ: без повторов', [send(mode='perm')['out']['failed'], box('e1'), send('2026-12-24 09:00+02')['box']], [1, 'failed|provider|1', []])
clean(); only('e1'); prep(); T('сбой, потом успех: одно письмо', [send(mode='second')['out']['retry'], len(send('2026-12-24 08:20+02')['box']), box('e1')], [1, 1, 'sent||2'])
clean(); only('e1'); prep(); c = send(mode='crash'); T('отправитель упал посреди письма: второй раз не шлём, статус «неизвестно»', [c['code'], box('e1'), send('2026-12-24 08:10+02')['box'], send('2026-12-24 08:20+02')['box'], box('e1')], [9, 'sending||1', [], [], 'unknown|no_answer|1'])
i = q('select id from app_private.digest_outbox'); T('поздний ответ «ушло» уточняет статус; повторный ответ ничего не меняет', [q(f"select app_private.digest_result({i}, 'sent', 'p1')"), q(f"select app_private.digest_result({i}, 'temp')"), box('e1')], ['sent', 'sent', 'sent||1'])
T('доставка, потом возврат: на этот адрес больше не пишем, пока он не сменится', [q("select app_private.digest_delivery('p1', 'delivered')"), q("select app_private.digest_delivery('p1', 'bounced')"), box('e1'), q(f"select app_private.digest_block({uid('e1')})"), prep('2026-12-25 08:05+02'), q("select app_private.digest_delivery('нет такого', 'bounced')")], ['delivered', 'bounced', 'bounced||1', 'bounced', '0', ''])
q(f"update public.app_users set email = 'z1@test.invalid' where user_id = {uid('e1')}; update auth.users set email = 'z1@test.invalid' where id = {uid('e1')}"); T('адрес сменился и подтверждён: снова шлём', q(f"select app_private.digest_block({uid('e1')})"), ''); q(f"update public.app_users set email = 'e1@test.invalid' where user_id = {uid('e1')}; update auth.users set email = 'e1@test.invalid' where id = {uid('e1')}")
clean(); q('update app_private.digest_settings set daily_limit = 2'); prep(); s = send(); T('дневной лимит: ушло 2, остальные ждут', [len(s['box']), s['out']['stop'], q("select count(*) > 0 from app_private.digest_outbox where status = 'queued'")], [2, 'daily_limit', 't'])
T('после 12:00 вчерашнее уже не догоняем', [send('2026-12-24 12:01+02')['box'], q("select count(*) from app_private.digest_outbox where status = 'queued'"), q("select count(*) = (select count(*) from app_private.digest_events where code = 'too_late') from app_private.digest_outbox where reason = 'too_late'")], [[], '0', 't'])
clean(); prep(); ps = [subprocess.Popen(['node', H + '/send.mjs', D, NOW], stdout=subprocess.PIPE, text=True) for _ in range(3)]; bx = sum((json.loads(p.communicate()[0])['box'] for p in ps), []); T('три отправителя сразу: каждому человеку одно письмо', [len(bx) == len({m['to'] for m in bx}), len(bx) >= 7], [True, True])
clean(); only('ea'); q('update app_private.digest_settings set send_empty = true'); prep(); s = send(); T('письмо «новых событий нет» — только если это включено', ['Новых событий нет.' in s['box'][0]['text']], [True])

def drain(now=NOW):   # будильник зовёт отправителя раз в 5 минут, за раз не больше 10 писем
    b = []
    for _ in range(4):
        s = send(now, 'mail:ok'); b += s['box']
        if not s['box']: return b
# 6а. Настоящий отправитель против выдуманного почтового сервера (tests/digest/fakemail.mjs)
CONNECT = ('-v', 'mail_user=firma@test.invalid', '-v', 'site=https://site.invalid/adonai/', '-v', 'send_url=http://127.0.0.1:9/digest', '-f', R + '/ops/digest/connect.sql')
q('update app_private.digest_settings set enabled = false'); psql(D, '', *CONNECT); psql(D, '', *CONNECT)
T('подключение почты рассылку не включает; повторный запуск ничего не удваивает', q("select enabled, (select count(*) from vault.secrets where name = 'adonai_digest_key'), (select count(*) from cron.job where jobname like 'adonai-digest-%') from app_private.digest_settings"), 'f|1|0')
EN = lambda who: psql(D, '', '-v', 'only_users=' + who, '-f', R + '/ops/digest/enable.sql')
q('truncate app_private.digest_outbox cascade'); EN('{' + U('a1') + '}'); EN('{' + U('a1') + '}'); T('включение: только названному человеку, два задания по расписанию', [q("select enabled, only_users from app_private.digest_settings"), q("select count(*) from cron.job where jobname like 'adonai-digest-%'"), prep(), q("select count(*) from app_private.digest_outbox")], ['t|{' + U('a1') + '}', '2', '1', '1'])
EN('all'); T('включение всем', q("select enabled, only_users is null from app_private.digest_settings"), 't|t'); q("truncate app_private.digest_outbox cascade; update app_private.digest_settings set enabled = false")
T('пока выключена, отправитель очередь не трогает', send(mode='mail:ok')['out'], {'stop': 'off', 'mail': 'ok'})
clean(); prep(); s = send(mode='mail:ok'); T('за один вызов не больше 10 писем', [s['out']['sent'], len(s['box']), s['out']['stop']], [10, 10, None]); s['box'] += drain()
T('письма ушли через почту фирмы, каждому одно', [len({m['to'] for m in s['box']}) == len(s['box']), {m['from'] for m in s['box']}], [True, {'Адонай <firma@test.invalid>'}])
T('номер письма сохранён; пропущены только пустые сводки', [q("select count(*) from app_private.digest_outbox where status = 'sent' and provider_id = '<digest-' || id || '@site.invalid>'"), q("select count(*) from app_private.digest_outbox where status not in ('sent') and reason is distinct from 'empty'")], [str(len(s['box'])), '0'])
T('чужой ключ: закрыто', [send(mode='mail:alien')['status'], q("select public.digest_send_open('x') is null")], [401, 't'])
clean(); prep(); n = q("select count(*) from app_private.digest_outbox where status = 'queued'"); s = send(mode='mail:login')
T('пароль не подошёл: ни одно письмо не взято, попытки целы, причина записана', [s['out']['stop'], s['box'], q("select count(*) from app_private.digest_outbox where status = 'queued' and tries = 0") == n, q('select last_stop, last_run_at is not null from app_private.digest_settings')], ['login', [], True, 'login|t'])
T('владелец видит, почему письма стоят', json.loads(as_user(D, 'a1', 'select public.digest_status()'))['stop'], 'login')
s = send(mode='mail:drop'); lost = q("select user_id from app_private.digest_outbox where status = 'unknown'"); T('обрыв после письма: «неизвестно», остальные ушли', [s['out']['unknown'], q("select count(*), min(reason) from app_private.digest_outbox where status = 'unknown'"), s['out']['stop']], [1, '1|no_answer', None])
T('и второй раз ему не шлём', [[m['to'] for m in drain('2026-12-24 09:30+02') if m['to'] == q(f"select email from public.app_users where user_id = '{lost}'")], q("select count(*) from app_private.digest_outbox where status = 'unknown'")], [[], '1'])
clean(); prep(); s = send(mode='mail:limit'); T('лимит почты на втором письме: остановились, попытка не потрачена', [s['out']['stop'], s['out']['sent'], q("select count(*) from app_private.digest_events where ev = 'wait'"), q("select tries, reason from app_private.digest_outbox where status = 'queued' and next_try_at > '2026-12-24 08:50+02'")], ['limit', 1, '1', '0|provider'])
s2 = {'box': drain('2026-12-24 09:30+02')}; T('через час ушли остальные, без повторов', [len(s2['box']) >= 6, not {m['to'] for m in s['box']} & {m['to'] for m in s2['box']}, q("select count(*) from app_private.digest_outbox where status = 'queued'")], [True, True, '0'])
leak = q("select coalesce(string_agg(e.code, ' '), '') || (select coalesce(string_agg(concat_ws(' ', reason, provider_id), ' '), '') from app_private.digest_outbox) || (select coalesce(last_stop, '') from app_private.digest_settings) from app_private.digest_events e"); T('в журнале отправок нет адресов людей и почты фирмы', re.findall(r'test\.invalid|firma|nonono', leak), [])
clean(); T('будильник: вне времени или без писем отправителя не будит', q('select app_private.digest_tick()') in ('off', 'empty'), True)
q("update app_private.digest_settings set send_from = '00:00', send_to = '23:59:59'; insert into app_private.digest_outbox(user_id, day, addr_hash, rights_hash) select user_id, current_date - 1, 'x', 'x' from public.app_users limit 1")
T('будильник: письмо есть, отправитель не отвечает — письмо остаётся в очереди', [q('select app_private.digest_tick()'), q('select status, tries from app_private.digest_outbox')], ['no_answer', 'queued|0'])
q("update app_private.digest_settings set send_from = '08:00', send_to = '12:00'"); clean()

# 7. Сайт: отписка и статус доставки
my = lambda u, p: json.loads(psql(D, f"begin; select set_config('request.jwt.claims', '{json.dumps({'sub': U(u), 'role': 'authenticated'})}', true) \\g /dev/null\nset local role authenticated; select public.digest_my('{json.dumps(p)}'); commit"))   # с сохранением
clean(); T('отписаться и вернуться может сам человек; чужое не меняется', [my('e1', {'enabled': False})['enabled'], q(f"select app_private.digest_block({uid('e1')})"), q(f"select app_private.digest_block({uid('e2')})"), my('e1', {'enabled': True})['enabled'], my('e1', {'enabled': 'x', 'user_id': U('e2')})], [False, 'unsubscribed', '', True, {'enabled': True, 'live': True, 'why': None}])
T('директор тоже может отписаться себе', rpc(D, 'e3', 'digest_my', {'enabled': False})['enabled'], False)
T('без входа и ожидающему доступа закрыто', [str(rpc(D, u, 'digest_my', {})).startswith('ERR') for u in (None, 'e6')], [True, True])
prep(); send(); st = json.loads(as_user(D, 'a1', 'select public.digest_status()')); T('статус доставки у владельца: только люди и статусы', [sorted({k for r in st['rows'] for k in r}), next(r['status'] for r in st['rows'] if r['id'] == U('e2'))], [['at', 'day', 'id', 'name', 'reason', 'status', 'tries', 'why'], 'sent'])
T('статус доставки остальным закрыт', [as_user(D, u, 'select public.digest_status()').startswith('ERR') for u in ('e1', 'e3', None)], [True, True, True])
fs = ["public.digest_send_next()", "public.digest_send_result(1, 'sent')", "public.digest_send_event('x', 'bounced')", f"app_private.digest_data({uid('a1')}, '{DAY}')", f"app_private.dg_view({uid('a1')}, 'cash.journal')", "app_private.digest_prepare()", "public.digest_send_open('x')", "public.digest_send_done('x')", "app_private.digest_tick()"]
T('функции отправителя и чужая сводка закрыты для вошедшего и без входа', [as_user(D, u, 'select ' + f).startswith('ERR') for u in ('a1', 'e1', None) for f in fs], [True] * 27)
T('таблицы сводки закрыты', [as_user(D, u, f'select count(*) from app_private.{t}').startswith('ERR') for u in ('a1', 'e1', None) for t in ('digest_outbox', 'digest_prefs', 'digest_events', 'digest_settings')], [True] * 12)
T('служебный ключ: только функции отправителя', [q('set role service_role; select public.digest_send_next()').startswith('ERR'), q(f"set role service_role; select app_private.digest_data({uid('a1')}, '{DAY}')").startswith('ERR')], [False, True])
T('выпуски: разделы и короткий текст переносятся в журнал', q("select pg_get_functiondef('app_private.site_releases_sync()'::regprocedure) ~ $x$'areas', e->'areas', 'news', e->'news'$x$"), 't')

if OVER: done(); sys.exit(0)   # полный откат сводки проверяется без писем заводу и аудита
# 8. Откат
T('откат не идёт при включённой рассылке', 'выключить' in psql(D, '', '-f', R + '/ops/digest/rollback.sql'), True); q('update app_private.digest_settings set enabled = false')
if q("select to_regclass('app_private.digest_faults') is not null") == 't': load(D, R + '/ops/digest_kinds/rollback.sql')   # порядок отката обратный установке: три вида, заводу, сводка
if q("select to_regclass('app_private.milk_note_settings') is not null") == 't': load(D, R + '/ops/milk_notes/rollback.sql')   # письма заводу стоят поверх сводки, их убирают первыми
load(D, R + '/ops/digest/rollback.sql')
T('откат убирает всё своё', [q("select count(*) from pg_proc where proname like 'digest\\_%' or proname like 'dg\\_%'"), q("select count(*) from pg_class where relname like 'digest%'"), q("select pg_get_functiondef('app_private.site_releases_sync()'::regprocedure) ~ 'areas'"), q("select (select count(*) from cron.job where jobname like 'adonai-digest-%') + (select count(*) from vault.secrets where name = 'adonai_digest_key')")], ['0', '0', 'f', '0'])
[load(D, R + '/migrations/' + m) for m in ('20261227060000_morning_digest.sql', '20261227061000_digest_ledger.sql', '20261227062000_digest_fleet.sql')]; T('после отката миграция ставится снова', q('select enabled from app_private.digest_settings'), 'f')
done()
