"""Инспектор, база: счётчики верны, лишнего нет, обойти нельзя, откат чистый. Копия стенда, данные выдуманные. Запуск — стендом adonai-qa."""
import os, sys; H = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, H)
from qalib import *; from common import *
D, M, O = 'qa_insp', H + '/../../migrations/20261224_inspector.sql', H + '/../../ops/inspector/'
clone(D); load(D, '/qa/tests/seed_stand.sql')
one = lambda s: psql(D, s).split('\n')[-1]
acc = lambda u, **p: rpc(D, u, 'inspector_access', p)
def srv(sql): return psql(D, f"set role service_role;\n{sql}")
def rep(k):
    o = srv(f"select public.inspector_report('{k}')"); return o if o.startswith('ERR') else json.loads(o)
def own(p): # владелец с записью в базу (as_user откатывает)
    o = psql(D, f"begin; select set_config('request.jwt.claims', '{json.dumps({'sub': U('a1'), 'role': 'authenticated'})}', true), set_config('request.jwt.claim.sub', '{U('a1')}', true); set local role authenticated;\nselect public.inspector_access('{json.dumps(p)}'); commit;")
    return o if o.startswith('ERR') else json.loads(o.split('\n')[-1])
def run(s):
    o = psql(D, s)
    if o.startswith('ERR'): sys.exit('БЛОКЕР: ' + o)
fresh = lambda: run('delete from app_private.inspector_state; delete from app_private.inspector_calls;')

# 1. Ключ: создаёт только владелец, показывается один раз
T('до включения доступа нет', own({'action': 'state'})['on'], False)
k = own({'action': 'on'}); K = k.get('key', '')
T('владелец включил: ключ 64 знака, срок 30 дней', [len(K), k['on'], one("select expires_at - created_at = interval '30 days' from app_private.inspector_key where revoked_at is null")], [64, True, 't'])
T('повторно ключ не показывается', 'key' in own({'action': 'state'}), False)
T('в базе ключа нет, только sha256', [one(f"select count(*) from app_private.inspector_key where hash = '{K}'"), one(f"select count(*) from public.audit_log where new_data::text || coalesce(note, '') like '%{K}%'"), one(f"select hash = encode(sha256('{K}'::bytea), 'hex') from app_private.inspector_key where revoked_at is null")], ['0', '0', 't'])
T('включение видно в «Журнале регистрации»', one("select section || '|' || action || '|' || (new_data->>'Gemini, только счётчики' like 'включён до __.__.____') from public.audit_log order by id desc limit 1"), 'system|update|true')
T('кассир не может ни посмотреть, ни включить, ни выключить', ['not_allowed' in str(acc('c1', action=a)) for a in ('state', 'on', 'off')], [True] * 3)
T('без входа управление доступом закрыто', str(acc(None, action='on')).startswith('ERR'), True)
T('срок дольше 30 дней не ставится, мусор в сроке не принимается', [one("begin; select set_config('request.jwt.claim.sub', '" + U('a1') + "', true); select (public.inspector_access('{\"action\":\"on\",\"days\":\"99\"}')->>'until')::timestamptz <= now() + interval '30 days'; rollback;"), 'bad_days' in str(own({'action': 'on', 'days': '1; drop table x'}))], ['t', True])

# 2. Пустая база: не «всё хорошо»
r = rep(K)['report']; T('пустые данные: ответ есть, но это не «ok»', [r['overall'], r['backup']['status'], {'bank_stale', 'milk_stale', 'backup_stale', 'security_stale', 'ledger_stale'} <= set(r['problems'])], ['attention', 'never', True])

# 3. Известные сбои — точные числа
load(D, H + '/seed.sql'); fresh()
FP = "do $$ declare r record; h text; begin create temp table fp(t text, h text); for r in select c.oid::regclass::text t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname in ('public','app_private','bank_private','backup_private','adonai_dev','auth','vault','cron','storage') and c.relname not like 'inspector\\_%' loop execute format('select md5(coalesce(string_agg(x::text, '','' order by x::text), '''')) from %s x', r.t) into h; insert into fp values (r.t, h); end loop; end $$; select md5(string_agg(t || h, ',' order by t)) from fp;"
f0 = one(FP); full = rep(K); r = full['report']; f1 = one(FP)
T('запрос не изменил ни одной таблицы Адоная', [len(f0), f0 == f1], [32, True])
g = r['bank']['gaps']; n = lambda x: {a: b for a, b in x.items() if not str(b).startswith('20')}
T('банк', {a: b for a, b in n(r['bank']).items() if a != 'gaps'}, {'orgs': 2, 'orgs_token_problem': 1, 'accounts': 3, 'loads_waiting': 1, 'loads_stuck_over_day': 1, 'load_errors_24h': 1})
T('банк: пропуски', {a: [b['n'], b.get('days')] for a, b in g.items()}, {'missing_statements': [1, 2], 'missing_balances': [1, 1], 'balances_not_final': [1, 1], 'attempts_exhausted': [1, 1], 'no_balance_data': [1, 5], 'account_search_broken': [0, 0], 'duplicates': [0, None], 'other_gaps': [0, 0]})
T('сверка банка: только последний запуск', n(r['ledger']), {'accounts': 2, 'accounts_not_matching': 1, 'diffs': 2, 'balances_not_final': 2, 'missing': 0, 'gaps': 1, 'duplicates': 0, 'unposted': 3, 'sync_issue': 0, 'sequence_issue': False})
y = one("select (now() at time zone 'Europe/Kyiv')::date - 1")
T('один-эс', [r['onec']['errors_24h'], r['onec']['last_day']['cash_in'], r['onec']['last_day']['cash_out'], r['onec']['last_day']['moves']], [1, y, y, None])
T('молоко', [r['milk']['state'], r['milk']['incomplete'], r['milk']['mismatches']], ['stale', 1, {'open': 5, 'weight': 1, 'price': 2, 'not_in_onec': 1, 'not_on_site': 0, 'not_in_table': 0, 'no_weight_or_sum': 1}])
T('касса: не дошли 2 ордера (свежий, удалённый, пустой и загруженный не в счёт), 1 перемещение без пары', n(r['cash']), {'onec_orders_not_loaded': 2, 'transfers_without_pair': 1})
T('сверки с контрагентами', r['recon'], {'with_difference': 1, 'open': 2, 'saved_acts_with_difference': 0})
T('ночная копия', n(r['backup']), {'status': 'error', 'failed_step': 'check', 'problems': 2})
T('безопасность', [r['security']['passed'], r['security']['items'], r['security']['red_alerts_7d'], r['security']['yellow_alerts_7d'], r['security']['red_alerts_unread']], [False, {'rls': True, 'anon_fn': False, 'github': None, 'anon_tables': None, 'anon_schema': None, 'buckets': None, 'orphans': None, 'jobs': None}, 1, 1, 1])
T('фоновые задачи', n(r['jobs']), {'total': 3, 'off': 1, 'silent_26h': 1, 'failures_26h': 1, 'failed': {'adonai-bank-sync': 1}})
T('итог: внимание, все разделы посчитаны', [r['overall'], r['complete'], r['unchecked']], ['attention', True, []])
T('коды проблем', sorted(r['problems']), sorted('bank_tokens bank_gaps bank_stuck ledger_diff onec_errors milk_stale milk_diff cash_not_loaded cash_broken_pairs recon_diff backup_error backup_stale security_failed security_alerts jobs_failed jobs_off jobs_silent'.split()))

# 4. Лишнего нет
T('в ответе только поля из согласованного перечня', sorted(paths(r) - ALLOWED), [])
T('весь перечень на месте', sorted(ALLOWED - paths(r)), [])
T('имён, счетов, кодов, сумм, номеров и текста ошибок в ответе нет', leaks(full), [])
safe = lambda v: one(f"select app_private.inspector_safe($j${json.dumps(v, ensure_ascii=False)}$j$::jsonb)")
T('рубеж пропускает числа, даты и коды', [safe(v) for v in ({'a': 5}, {'a': '2026-12-24T10:00Z'}, {'a': '2026-12-24'}, {'a': 'ok'}, [True, None])], ['t'] * 5)
T('рубеж не пропускает имя, код, счёт, сумму, свободный текст, минус, имя в названии поля, лишнюю вложенность', [safe(v) for v in ({'a': 'Таємненко'}, {'a': 'Ivan Petrenko'}, {'a': 11111111}, {'a': '11111111'}, {'a': 'UA000000000000000000000000001'}, {'a': 15.5}, {'a': '2222.22'}, {'a': 'ok; Таємненко'}, {'a': '2026-12-24 Таємненко'}, {'a': '2026-12-24\nx'}, {'a': -5}, {'Таємненко': 1}, {'UA00': 1}, {'a': [{'b': 'x'}]}, {'a': {'a': {'a': {'a': {'a': {'a': 1}}}}}})], ['f'] * 15)
run("update cron.job set jobname = 'adonai-Таємненко 2222.22' where jobid = 9901; update app_private.milk_check set kind = 'Таємненко'; insert into public.audit_log(at, section, action, new_data) values (now(), 'backup', 'backup', '{\"status\":\"Таємненко\",\"failed_step\":\"Таємненко\"}'); update app_private.sec_checks set items = '[{\"k\":\"Таємненко\",\"ok\":true},{\"k\":\"rls\",\"ok\":\"Таємненко\"}]';"); fresh()
x = rep(K); T('подставленный в данные текст не выходит, ответ остаётся рабочим', [leaks(x), sorted(paths(x['report']) - ALLOWED), x['report']['backup']['status'], x['report']['security']['items']['rls'], x['report']['milk']['mismatches']['open']], [[], [], 'other', None, 5])
run("update app_private.inspector_state set report = report || '{\"note\":\"Таємненко\"}'"); T('испорченный готовый ответ не отдаётся совсем', rep(K), {'error': 'unavailable'})
fresh(); run('alter table public.recon_items rename to recon_items_x'); x = rep(K)
T('раздел не посчитался: «не всё проверено», без текста ошибки', [x['report']['overall'], x['report']['complete'], x['report']['unchecked'], 'recon' in x['report'], leaks(x)], ['incomplete', False, ['recon'], False, []]); run('alter table public.recon_items_x rename to recon_items'); fresh()

# 5. Обойти нельзя
bad = {'error': 'no_access'}
T('чужой, короткий, пустой ключ и попытки вставить запрос', [rep('0' * 64), rep('abc'), rep(''), rep("'' or 1=1 --"), rep(K.upper()), rep(K + ' ')], [bad] * 6)
call = f"select public.inspector_report('{K}')"
T('с верным ключом напрямую в базу: без входа, кассир и сам владелец не проходят', ['permission denied' in as_user(D, u, call) for u in (None, 'c1', 'a1')], [True] * 3)
tb = ('inspector_key', 'inspector_calls', 'inspector_state')
T('таблицы инспектора закрыты для всех', ['permission denied' in o for t in tb for o in [as_user(D, None, f'select * from app_private.{t}'), as_user(D, 'c1', f'select * from app_private.{t}'), as_user(D, 'a1', f'select * from app_private.{t}'), srv(f'select * from app_private.{t}')]], [True] * 12)
T('внутренние функции закрыты для всех, кроме базы', ['permission denied' in o for f in ('inspector_build()', "inspector_safe('{}')") for o in [as_user(D, 'a1', f'select app_private.{f}'), as_user(D, None, f'select app_private.{f}'), srv(f'select app_private.{f}')]], [True] * 6)
fresh(); a = [rep(K) for _ in range(12)]; T('не больше 10 ответов в минуту', ['report' in v for v in a], [True] * 10 + [False] * 2)
T('журнал вызовов: только минута, исход и число', [one("select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_name = 'inspector_calls'"), one("select string_agg(result || n, ',' order by result) from app_private.inspector_calls")], ['minute,result,n', 'limited2,ok10'])
fresh(); a = rep(K)['report']; run("delete from public.recon_items; "); b = rep(K)['report']; run("update app_private.inspector_state set made_at = now() - interval '6 minutes'"); c = rep(K)['report']
T('между расчётами 5 минут отдаётся готовый ответ, потом новый', [a['recon']['open'], b['recon']['open'], c['recon']['open']], [2, 2, 0])

# 6. Отключение
K2 = own({'action': 'on', 'days': 7})['key']; fresh()
T('новый ключ отменяет прежний', [rep(K), 'report' in rep(K2)], [bad, True])
T('действующий ключ всегда один', one('select count(*) from app_private.inspector_key where revoked_at is null'), '1')
run("update app_private.inspector_key set created_at = now() - interval '8 days', expires_at = now() - interval '1 second' where revoked_at is null"); T('срок вышел: доступа нет', [rep(K2), own({'action': 'state'})['on']], [bad, False])
K3 = own({'action': 'on'})['key']; T('после «Выключить» доступа нет сразу, готовый ответ удалён', ['report' in rep(K3), own({'action': 'off'})['on'], rep(K3), one('select count(*) from app_private.inspector_state')], [True, False, bad, '0'])
K4 = own({'action': 'on'})['key']; load(D, O + 'off.sql'); T('ops/off.sql выключает так же', rep(K4), bad)

# 7. Права остальных не изменились, откат чистый
SIG = """select string_agg(x, E'\\n' order by x) from (
 select 'f ' || p.oid::regprocedure || ' ' || coalesce(p.proacl::text, '-') || md5(p.prosrc) x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app_private','bank_private')
 union all select 'r ' || c.oid::regclass || ' ' || c.relrowsecurity || coalesce(c.relacl::text, '-') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','app_private','bank_private') and c.relkind in ('r','v','m','S')
 union all select 's ' || nspname || coalesce(nspacl::text, '-') from pg_namespace where nspname !~ '^pg_t' union all select 'p ' || polrelid::regclass || polname || coalesce(pg_get_expr(polqual, polrelid), '') from pg_policy) z"""
s1 = set(psql(D, SIG).split('\n')); load(D, O + 'rollback.sql'); s0 = set(psql(D, SIG).split('\n'))
T('миграция добавила только свои объекты, чужие права и функции прежние', [sorted(x for x in s1 ^ s0 if 'inspector' not in x), len(s1 - s0) >= 9], [[], True])
T('после отката объектов инспектора нет, старый ключ не работает', [[x for x in s0 if 'inspector' in x], rep(K4).startswith('ERR')], [[], True])
load(D, M); T('после отката миграция ставится снова и даёт то же самое', set(psql(D, SIG).split('\n')) == s1, True)
load(D, M); T('повторная установка ничего не меняет', set(psql(D, SIG).split('\n')) == s1, True)
done()
