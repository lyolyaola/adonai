-- ТОЛЬКО ДЛЯ ТЕСТОВОЙ КОПИИ. Каждая проверка при несовпадении останавливает тест с ошибкой «ПРОВАЛ».
-- Токены — пустышки, счета выдуманные, банк подменён (01_branch_mock.sql).
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$
begin if c is not true then raise exception 'ПРОВАЛ: %', m; end if; raise notice 'ок: %', m; end $$;
create or replace function pg_temp.kd() returns date language sql stable as $$ select (now() at time zone 'Europe/Kyiv')::date $$;
create or replace function pg_temp.run(p uuid) returns public.bank_import_runs language sql as $$ select * from public.bank_import_runs where id = p $$;
create or replace function pg_temp.co(p text) returns public.bank_companies language sql as $$ select * from public.bank_companies where tax_id = p $$;

select vault.create_secret('TEST-NOT-A-TOKEN-A','test_A'), vault.create_secret('TEST-NOT-A-TOKEN-B','test_B'),
       vault.create_secret('TEST-NOT-A-TOKEN-C','test_C'), vault.create_secret('TEST-NOT-A-TOKEN-D','test_D'),
       vault.create_secret('TEST-NOT-A-TOKEN-E','test_E');
insert into public.bank_companies(id,tax_id,name,token_secret_name,history_from,token_status,last_planned_at) values
 ('aaaaaaaa-0000-0000-0000-000000000001','10000001','Тест А: токен рабочий','test_A',pg_temp.kd()-3,'работает',now()),
 ('bbbbbbbb-0000-0000-0000-000000000002','10000002','Тест Б: банк пишет, что токен плохой','test_B',pg_temp.kd()-3,'работает',now()),
 ('cccccccc-0000-0000-0000-000000000003','10000003','Тест В: служба остатков отказывает','test_C',pg_temp.kd()-3,'работает',null),
 ('dddddddd-0000-0000-0000-000000000004','10000004','Тест Г: 401','test_D',pg_temp.kd()-3,'работает',now());
insert into public.bank_connections(id,name,owner_tax_id,account,token_secret_name,company_id) values
 ('a1000000-0000-0000-0000-000000000001','А счёт 403','10000001','UA000000000000000000000000001','test_A','aaaaaaaa-0000-0000-0000-000000000001'),
 ('a2000000-0000-0000-0000-000000000002','А счёт ок','10000001','UA000000000000000000000000002','test_A','aaaaaaaa-0000-0000-0000-000000000001'),
 ('a3000000-0000-0000-0000-000000000003','А счёт 501','10000001','UA000000000000000000000000003','test_A','aaaaaaaa-0000-0000-0000-000000000001'),
 ('b1000000-0000-0000-0000-000000000001','Б счёт','10000002','UA000000000000000000000000004','test_B','bbbbbbbb-0000-0000-0000-000000000002'),
 ('c1000000-0000-0000-0000-000000000001','В счёт','10000003','UA000000000000000000000000005','test_C','cccccccc-0000-0000-0000-000000000003'),
 ('d1000000-0000-0000-0000-000000000001','Г счёт','10000004','UA000000000000000000000000006','test_D','dddddddd-0000-0000-0000-000000000004');
insert into public.bank_import_runs(id,connection_id,period_start,period_end,endpoint) values
 ('11111111-0000-0000-0000-0000000000a1','a1000000-0000-0000-0000-000000000001',pg_temp.kd()-1,pg_temp.kd()-1,'transactions'),
 ('11111111-0000-0000-0000-0000000000a2','a2000000-0000-0000-0000-000000000002',pg_temp.kd()-1,pg_temp.kd()-1,'transactions'),
 ('11111111-0000-0000-0000-0000000000a3','a3000000-0000-0000-0000-000000000003',pg_temp.kd()-1,pg_temp.kd()-1,'transactions'),
 ('11111111-0000-0000-0000-0000000000b1','b1000000-0000-0000-0000-000000000001',pg_temp.kd()-1,pg_temp.kd()-1,'transactions'),
 ('11111111-0000-0000-0000-0000000000c1','c1000000-0000-0000-0000-000000000001',pg_temp.kd()-1,pg_temp.kd()-1,'transactions'),
 ('11111111-0000-0000-0000-0000000000d1','d1000000-0000-0000-0000-000000000001',pg_temp.kd()-1,pg_temp.kd()-1,'transactions');
insert into bank_private.mock_bank(url_like,token_like,status,content) values
 ('%transactions?acc=UA000000000000000000000000008%','%-F',403,'{"status":"ERROR","message":"Token valid, but insufficient permissions for this account"}'),
 ('%transactions?acc=UA000000000000000000000000001%','%-A',403,'{"status":"ERROR","message":"Forbidden demo-secret-123 Иван Петров ivan@example.com UA000000000000000000000000001"}'),
 ('%transactions?acc=UA000000000000000000000000002%','%-A',200,'{"status":"SUCCESS","exist_next_page":false,"transactions":[{"AUT_MY_ACC":"UA000000000000000000000000002","REF":"R1","REFN":"1","CCY":"UAH","TRANTYPE":"C","SUM":"100.00"}]}'),
 ('%transactions?acc=UA000000000000000000000000003%','%-A',501,'<html>Not Implemented demo-secret-123</html>'),
 ('%statements/balance?%','%-A',200,'{"status":"SUCCESS","exist_next_page":false,"balances":[]}'),
 ('%transactions?acc=UA000000000000000000000000004%','%-B',403,'{"status":"ERROR","message":"Invalid token"}'),
 ('%transactions?acc=UA000000000000000000000000005%','%-C',403,'{"status":"ERROR","message":"Forbidden"}'),
 ('%statements/balance?%','%-C',403,'{"status":"ERROR","message":"Access denied to balance service"}'),
 ('%transactions?acc=UA000000000000000000000000006%','%-D',401,'{"status":"ERROR","message":"Unauthorized"}');

select vault.create_secret('TEST-NOT-A-TOKEN-F','test_F');
insert into public.bank_companies(id,tax_id,name,token_secret_name,history_from,token_status,last_planned_at) values
 ('ffffffff-0000-0000-0000-000000000006','10000006','Тест Е: счёт известен, служба остатков отказывает','test_F',pg_temp.kd()-3,'работает',now() - interval '10 minutes');
insert into public.bank_connections(id,name,owner_tax_id,account,token_secret_name,company_id) values
 ('f1000000-0000-0000-0000-000000000001','Е счёт без прав','10000006','UA000000000000000000000000008','test_F','ffffffff-0000-0000-0000-000000000006'),
 ('f2000000-0000-0000-0000-000000000002','Е счёт рабочий','10000006','UA000000000000000000000000009','test_F','ffffffff-0000-0000-0000-000000000006');
insert into public.bank_import_runs(id,connection_id,period_start,period_end,endpoint,status,completed_at,pages_completed) values
 ('11111111-0000-0000-0000-0000000000f2','f2000000-0000-0000-0000-000000000002',pg_temp.kd()-3,pg_temp.kd()-1,'transactions','complete',now() - interval '1 day',1);
insert into public.bank_import_runs(id,connection_id,period_start,period_end,endpoint) values
 ('11111111-0000-0000-0000-0000000000f1','f1000000-0000-0000-0000-000000000001',pg_temp.kd()-1,pg_temp.kd()-1,'transactions');
insert into bank_private.mock_bank(url_like,token_like,status,content) values
 ('%statements/balance?%','%-F',403,'{"status":"ERROR","message":"Access denied to balance service"}'),
 ('%transactions?acc=UA000000000000000000000000009%','%-F',200,'{"status":"SUCCESS","exist_next_page":false,"transactions":[{"AUT_MY_ACC":"UA000000000000000000000000009","REF":"F1","REFN":"1","CCY":"UAH","TRANTYPE":"C","SUM":"10.00"}]}');

-- ===== Блокер 1: токен плохой только при подтверждённой причине =====
select bank_private.import_page('11111111-0000-0000-0000-0000000000a1');
select bank_private.import_page('11111111-0000-0000-0000-0000000000a2');
select bank_private.import_page('11111111-0000-0000-0000-0000000000a3');
select bank_private.import_page('11111111-0000-0000-0000-0000000000b1');
select bank_private.import_page('11111111-0000-0000-0000-0000000000c1');
select bank_private.import_page('11111111-0000-0000-0000-0000000000d1');
select pg_temp.ok((pg_temp.co('10000001')).token_status = 'работает', '403 на одном счёте, токен работает: организация А работает');
select pg_temp.ok((pg_temp.run('11111111-0000-0000-0000-0000000000a1')).error_detail = 'HTTP 403: доступ запрещён; проверка токена: работает', 'у счёта А записана ошибка 403 и итог проверки токена');
select pg_temp.ok((pg_temp.run('11111111-0000-0000-0000-0000000000a2')).status = 'complete', 'другой счёт организации А загрузился');
select pg_temp.ok((pg_temp.run('11111111-0000-0000-0000-0000000000a3')).error_detail = 'HTTP 501: ошибка на стороне банка', '501 записан готовым описанием');
select pg_temp.ok((pg_temp.co('10000002')).token_status = 'работает', '403 со словом token, но без подтверждённого сообщения: организация Б НЕ заблокирована');
-- Подтверждённое сообщение блокирует (в рабочей базе список пуст, пока нет подтверждённых примеров).
insert into bank_private.token_bad_messages(message, note) values ('Invalid token', 'только для теста');
update public.bank_import_runs set next_try_at = null where id = '11111111-0000-0000-0000-0000000000b1';
select bank_private.import_page('11111111-0000-0000-0000-0000000000b1');
select pg_temp.ok((pg_temp.co('10000002')).token_status = 'нужен новый токен' and (pg_temp.co('10000002')).last_error = 'BANK_TOKEN_BAD', 'точное сообщение из списка: организация Б заблокирована');
select pg_temp.ok((pg_temp.co('10000003')).token_status = 'работает', 'общий 403 и отказ службы остатков: организация В НЕ заблокирована');
select pg_temp.ok((pg_temp.run('11111111-0000-0000-0000-0000000000c1')).error_detail = 'HTTP 403: доступ запрещён; проверка токена: не ясно', 'у счёта В: проверка токена «не ясно»');
select pg_temp.ok((pg_temp.co('10000004')).token_status = 'нужен новый токен' and (pg_temp.co('10000004')).last_error = 'BANK_HTTP_401', '401: организация Г заблокирована');
select bank_private.import_page('11111111-0000-0000-0000-0000000000f1');
select pg_temp.ok((pg_temp.co('10000006')).token_status = 'работает'
   and (pg_temp.run('11111111-0000-0000-0000-0000000000f1')).error_detail = 'HTTP 403: доступ запрещён; проверка токена: не ясно',
   '403 «Token valid, but insufficient permissions»: организация Е НЕ заблокирована, «не ясно»');
select pg_temp.ok(bank_private.is_token_error(403, '{"message":"Token valid, but insufficient permissions for this account"}') = false
   and bank_private.is_token_error(403, 'token expired, not json') = false and bank_private.is_token_error(401, '') = true, 'упоминание токена само по себе не причина');

select pg_temp.ok((bank_private.discover_accounts('cccccccc-0000-0000-0000-000000000003'))->>'error' = 'BANK_HTTP_403', 'поиск счетов В: 403 от службы остатков');
select pg_temp.ok((pg_temp.co('10000003')).token_status = 'работает' and (pg_temp.co('10000003')).discover_attempts = 1
                  and (pg_temp.co('10000003')).discover_next_at between now() + interval '14 minutes' and now() + interval '16 minutes',
                  'поиск счетов В: не блокирует, повтор через 15 минут');
select bank_private.sync_worker(20);
select pg_temp.ok((pg_temp.co('10000003')).discover_attempts = 1, 'до срока повтора поиск счетов В не повторяется');

-- ===== Второе ревью, блокер 2: выписки по известному счёту планируются при отказе службы остатков =====
select bank_private.run_sync('day');
select pg_temp.ok((pg_temp.co('10000006')).token_status = 'работает' and (pg_temp.co('10000006')).discover_attempts = 1, 'Е: поиск счетов не удался, организация работает');
select pg_temp.ok(exists (select 1 from public.bank_import_runs r where r.connection_id = 'f2000000-0000-0000-0000-000000000002'
   and r.id <> '11111111-0000-0000-0000-0000000000f2' and r.status = 'complete' and r.period_end = pg_temp.kd()), 'Е: по известному счёту создан и загружен новый прогон');
select pg_temp.ok(exists (select 1 from public.bank_transactions where connection_id = 'f2000000-0000-0000-0000-000000000002' and bank_ref = 'F1'), 'Е: операция загружена');

-- ===== Блокер 4: в журнал только коды и готовые описания =====
select pg_temp.ok(not exists (
  select 1 from (select error_detail v from public.bank_import_runs union all select error_code from public.bank_import_runs
                 union all select last_error from public.bank_connections union all select last_error from public.bank_companies) x
   where v ~* '(demo-secret|петров|иван|@|UA[0-9]{6}|forbidden|html|invalid|access denied|unauthorized)'), 'ни одного слова из ответа банка в журнале');
select pg_temp.ok(not exists (
  select 1 from (select error_code v from public.bank_import_runs union all select last_error from public.bank_connections
                 union all select last_error from public.bank_companies) x
   where v is not null and v !~ '^(BANK_HTTP_[0-9]{3}|BANK_TOKEN_BAD|BANK_TOKEN_MISSING|BANK_RESPONSE_ERROR|INVALID_BANK_RESPONSE|PAGINATION_LOOP|WRONG_ACCOUNT_OR_OWNER|INVALID_TRANSACTION|WRONG_BALANCE_ACCOUNT|(IMPORT|DISCOVER)_ERROR_[0-9A-Z]{5})$'), 'коды ошибок только из списка');
select pg_temp.ok(not exists (select 1 from public.bank_import_runs where error_detail is not null and error_detail !~
  '^(HTTP [0-9]{3}: [а-яё ]+|[а-яё ,]+)(; проверка токена: (работает|не работает|не ясно))?$'), 'все описания ошибок из готового списка');
select pg_temp.ok(bank_private.error_text('BANK_HTTP_403 demo-secret-123') = 'другая ошибка', 'непредусмотренный код не пропускает текст');

-- ===== Повторы и блокер 2: лимит 5 попыток =====
create temp table delays(n int, m numeric);
do $$ declare i int; r public.bank_import_runs; begin
  for i in 2..5 loop
    perform bank_private.import_page('11111111-0000-0000-0000-0000000000a1');
    r := pg_temp.run('11111111-0000-0000-0000-0000000000a1');
    insert into pg_temp.delays values (r.attempts, round(extract(epoch from r.next_try_at - r.last_attempt_at)/60));
  end loop; end $$;
select pg_temp.ok((select array_agg(m order by n) from delays) = array[60,180,360,null]::numeric[], 'паузы между попытками: 15 мин, 1 ч, 3 ч, 6 ч, после 5-й паузы нет');
select pg_temp.ok((pg_temp.run('11111111-0000-0000-0000-0000000000a1')).status = 'exhausted' and (pg_temp.run('11111111-0000-0000-0000-0000000000a1')).attempts = 5, 'после 5 неудач статус «попытки исчерпаны»');
select bank_private.plan_company('aaaaaaaa-0000-0000-0000-000000000001');
select pg_temp.ok(not exists (select 1 from public.bank_import_runs r where r.connection_id = 'a1000000-0000-0000-0000-000000000001'
   and r.status <> 'exhausted' and r.period_start <= pg_temp.kd()-1 and r.period_end >= pg_temp.kd()-1), 'нового прогона на тот же счёт и пересекающийся период нет');
select pg_temp.ok(exists (select 1 from public.bank_import_runs r where r.connection_id = 'a1000000-0000-0000-0000-000000000001'
   and r.status = 'running' and r.attempts = 0 and r.period_start = pg_temp.kd()), 'новый день начинается после исчерпанного периода');
select bank_private.sync_worker(20);
select pg_temp.ok((pg_temp.run('11111111-0000-0000-0000-0000000000a1')).attempts = 5, 'исчерпанный прогон загрузчик не трогает');
select pg_temp.ok(bank_private.retry_exhausted(p_connection => 'a1000000-0000-0000-0000-000000000001') = 1
   and (pg_temp.run('11111111-0000-0000-0000-0000000000a1')).status = 'failed', 'вернуть в работу можно только явно');
update public.bank_import_runs set status = 'exhausted', attempts = 5 where id = '11111111-0000-0000-0000-0000000000a1';

-- ===== Ночной планировщик =====
select pg_temp.ok(bank_private.sync_reason('2026-12-22 03:00', false) = 'night', 'ночью в 3:00 — ночная загрузка');
select pg_temp.ok(bank_private.sync_reason('2026-12-22 03:05', false) is null, '3:05 — пропуск');
select pg_temp.ok(bank_private.sync_reason('2026-12-22 08:00', false) = 'day' and bank_private.sync_reason('2026-12-22 19:45', false) = 'day'
   and bank_private.sync_reason('2026-12-22 20:00', false) = 'day', 'днём 8:00–19:45 и в 20:00');
select pg_temp.ok(bank_private.sync_reason('2026-12-22 08:20', false) is null and bank_private.sync_reason('2026-12-22 20:15', false) is null, 'между слотами — пропуск');
select pg_temp.ok(bank_private.sync_reason('2026-12-22 23:37', true) = 'backlog', 'есть работа — сразу');
select bank_private.sync_worker(20);
select pg_temp.ok(bank_private.has_backlog(now()) = false, 'неудачные прогоны с паузой не запускают загрузку каждые 5 минут');
select pg_temp.ok(bank_private.has_backlog(now() + interval '16 minutes') = true, 'когда пауза прошла — работа есть');

-- ===== Блокер 3: полнота по всем организациям, и остатки =====
insert into public.bank_balances(connection_id,account,currency,period_start,period_end,payload) values
 ('a2000000-0000-0000-0000-000000000002','UA000000000000000000000000002','UAH',pg_temp.kd()-3,pg_temp.kd()-3,'{"acc":"UA000000000000000000000000002","currency":"UAH","is_final_bal":"true"}'),
 ('a2000000-0000-0000-0000-000000000002','UA000000000000000000000000002','UAH',pg_temp.kd()-1,pg_temp.kd()-1,'{"acc":"UA000000000000000000000000002","currency":"UAH","is_final_bal":"false"}');
select pg_temp.ok(exists (select 1 from bank_private.coverage_check() where company like 'Тест Б%' and kind = 'пропуск выписки'), 'пропуски видны у заблокированной организации Б');
select pg_temp.ok(exists (select 1 from bank_private.coverage_check() where company like 'Тест Г%' and token_status = 'нужен новый токен'), 'и у заблокированной Г, со статусом токена');
select pg_temp.ok(exists (select 1 from bank_private.coverage_check() where account_tail = '0001' and kind = 'попытки исчерпаны'), 'исчерпанный прогон виден');
select pg_temp.ok(exists (select 1 from bank_private.coverage_check() where account_tail = '0002' and kind = 'пропуск остатков' and from_day = pg_temp.kd()-2 and days = 1), 'пропуск остатка за день виден');
select pg_temp.ok(exists (select 1 from bank_private.coverage_check() where account_tail = '0002' and kind = 'остаток не окончательный' and from_day = pg_temp.kd()-1), 'неокончательный остаток виден');
select pg_temp.ok(exists (select 1 from bank_private.coverage_check() where account_tail = '0003' and kind = 'пропуск выписки' and from_day = pg_temp.kd()-3 and to_day = pg_temp.kd()-1 and days = 3), 'пропуск выписки по дням виден');

select pg_temp.ok(exists (select 1 from bank_private.coverage_check() where account_tail = '0003' and kind = 'нет данных по остаткам'), 'счёт без единого остатка: «нет данных по остаткам»');

-- ===== Политика поиска счетов: без лимита, после 4-й неудачи каждые 6 ч, с 5-й — сигнал =====
do $$ begin for i in 1..5 loop perform bank_private.discover_accounts('cccccccc-0000-0000-0000-000000000003'); end loop; end $$;
select pg_temp.ok((pg_temp.co('10000003')).discover_attempts = 6 and (pg_temp.co('10000003')).token_status = 'работает'
   and (pg_temp.co('10000003')).discover_next_at between now() + interval '359 minutes' and now() + interval '361 minutes', 'шестая неудача: организация работает, следующий поиск через 6 ч');
select pg_temp.ok(exists (select 1 from bank_private.coverage_check() where company like 'Тест В%' and kind = 'поиск счетов не работает' and days >= 1), 'сигнал «поиск счетов не работает»');
select pg_temp.ok(not exists (select 1 from bank_private.coverage_check() where company like 'Тест А%' and kind = 'поиск счетов не работает'), 'у организации без сбоя сигнала нет');

-- ===== Журнал изменений: служебные поля загрузки не пишутся =====
select pg_temp.ok(not exists (select 1 from public.audit_log where tbl = 'bank_connections' and action = 'update'
   and new_data ?| array['last_ok_at','last_error','last_error_at']), 'журнал не пишет last_ok_at, last_error у счетов');
select pg_temp.ok(not exists (select 1 from public.audit_log where tbl = 'bank_companies' and action = 'update'
   and new_data ?| array['discover_attempts','discover_next_at','discover_error_since']), 'журнал не пишет поля поиска счетов');
select pg_temp.ok(exists (select 1 from public.audit_log where tbl = 'bank_connections' and action = 'insert'), 'журнал по-прежнему пишет новые счета');

-- ===== Права =====
select pg_temp.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'bank_private' and p.proname in ('bank_get','is_token_error','error_text','retry_delay','token_check','import_page','run_due','discover_due',
     'sync_worker','discover_accounts','plan_company','sync_companies','has_backlog','sync_reason','scheduled_sync','retry_exhausted','coverage_check')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), 'anon и authenticated не могут вызвать новые функции банка');

-- ===== Восстановление пропусков после выката: без смены токена и без дублей =====
-- Организация Д заблокирована 403 так же, как две организации 22.12 в рабочей базе.
insert into public.bank_companies(id,tax_id,name,token_secret_name,history_from,token_status,token_problem_at,last_error,last_planned_at) values
 ('eeeeeeee-0000-0000-0000-000000000005','10000005','Тест Д: заблокирована 403','test_E',pg_temp.kd()-1,'нужен новый токен','2026-12-22 01:05:04+00','BANK_HTTP_403',now());
insert into public.bank_connections(id,name,owner_tax_id,account,token_secret_name,company_id) values
 ('e1000000-0000-0000-0000-000000000001','Д счёт','10000005','UA000000000000000000000000007','test_E','eeeeeeee-0000-0000-0000-000000000005');
insert into public.bank_import_runs(id,connection_id,period_start,period_end,endpoint,status,attempts,last_attempt_at,error_code) values
 ('11111111-0000-0000-0000-0000000000e1','e1000000-0000-0000-0000-000000000001',pg_temp.kd()-1,pg_temp.kd(),'transactions','failed',1,'2026-12-22 01:05:04+00','BANK_HTTP_403');
insert into public.bank_transactions(connection_id,owner_tax_id,account,currency,bank_ref,bank_ref_line,direction,amount)
 values ('e1000000-0000-0000-0000-000000000001','10000005','UA000000000000000000000000007','UAH','E1','1','C',100);
insert into bank_private.mock_bank(url_like,token_like,status,content) values
 ('%statements/balance?%','%-E',200,'{"status":"SUCCESS","exist_next_page":false,"balances":[{"acc":"UA000000000000000000000000007","currency":"UAH","nameACC":"Д счёт","is_final_bal":"false"}]}'),
 ('%transactions?acc=UA000000000000000000000000007%','%-E',200,'{"status":"SUCCESS","exist_next_page":false,"transactions":[{"AUT_MY_ACC":"UA000000000000000000000000007","REF":"E1","REFN":"1","CCY":"UAH","TRANTYPE":"C","SUM":"100.00"},{"AUT_MY_ACC":"UA000000000000000000000000007","REF":"E2","REFN":"1","CCY":"UAH","TRANTYPE":"D","SUM":"40.00"}]}');
create temp table vault_before as select name, md5(secret) h, updated_at from vault.secrets;
\ir ../../ops/20261222_bank/03_recovery.sql
select bank_private.sync_worker(20);
select pg_temp.ok((pg_temp.co('10000005')).token_status = 'работает', 'Д снова работает');
select pg_temp.ok((pg_temp.run('11111111-0000-0000-0000-0000000000e1')).status = 'complete', 'пропущенный период Д загружен');
select pg_temp.ok((select count(*) from public.bank_transactions where connection_id = 'e1000000-0000-0000-0000-000000000001') = 2, 'операций ровно 2: уже загруженная не задвоилась');
select pg_temp.ok((select count(*) from public.bank_transactions where connection_id = 'e1000000-0000-0000-0000-000000000001' and bank_ref = 'E1') = 1, 'операция на 100 грн одна');
select pg_temp.ok(not exists (select name, h, updated_at from vault.secrets v cross join lateral (select md5(v.secret) h) x
                                except select name, h, updated_at from vault_before), 'токены в хранилище не менялись');
select pg_temp.ok((pg_temp.co('10000002')).token_status = 'нужен новый токен', 'восстановление не тронуло организацию, заблокированную по другой причине');
select pg_temp.ok(not exists (select 1 from bank_private.coverage_check() where company like 'Тест А%' and kind = 'дубль')
   and not exists (select 1 from bank_private.coverage_check() where kind = 'дубль'), 'дублей нет нигде');
select 'ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ' result;
