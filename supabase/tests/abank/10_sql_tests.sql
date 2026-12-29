-- Проверки А-Банка v3 (третье ревью Дота). Каждая проверка — assert; первая ошибка останавливает файл.
\set ON_ERROR_STOP 1
create or replace function pg_temp.err(p text) returns text language plpgsql as $$
begin execute p; return 'no error'; exception when others then return sqlerrm; end $$;

-- 0. После миграции всё выключено: токен не выдаётся, link_config — disabled даже для ТОВ без токена
do $$ begin
  assert (select stage from bank_private.abank_switch) = 0, 'T0a этап 0';
  assert pg_temp.err($q$select public.abank_store_token('45672673', 'tok-main-1')$q$) = 'abank_off', 'T0b токен не сохраняется';
  assert (public.abank_link_config('45672673')->>'disabled')::boolean and (public.abank_link_config('45446849')->>'disabled')::boolean, 'T0c link выключен';
  assert public.abank_job()->'tokens' = '[]'::jsonb, 'T0d job пуст';
  raise notice 'T0 ok';
end $$;

-- 1. Этап 1: только первая ТОВ, только токен
update bank_private.abank_switch set stage = 1;
update bank_private.abank_allowed set enabled = (tax_id = '45672673');
do $$ declare v1 uuid; v2 uuid; own jsonb := jsonb_build_array(jsonb_build_object('okpo','45672673','iban','UA'||repeat('2',27),'currency',980));
  foreign_ jsonb := jsonb_build_array(jsonb_build_object('okpo','11111111','iban','UA'||repeat('9',27),'currency',980)); begin
  assert pg_temp.err($q$select public.abank_store_token('123', 'abcdefgh123')$q$) = 'abank_bad_input', 'T1a';
  assert pg_temp.err($q$select public.abank_store_token('12345678', 'abcdefgh123')$q$) = 'abank_not_allowed', 'T1b';
  assert pg_temp.err($q$select public.abank_store_token('45446849', 'abcdefgh123')$q$) = 'abank_off', 'T1c ОПТОМОЛ на этапе 1 выключен';
  assert (public.abank_link_config('45446849')->>'disabled')::boolean and not (public.abank_link_config('45672673')->>'disabled')::boolean, 'T1d link только первой ТОВ';
  assert public.abank_link_config('12345678')->>'company' is null, 'T1e чужая организация';
  assert (public.abank_store_token('45672673', 'tok-main-1')->>'stored') = 'main', 'T1f первый токен рабочий';
  -- проверка рабочего токена без записи счетов
  assert public.abank_token_check('45672673', '[]'::jsonb) = 'no_own_accounts', 'T1g пустой ответ';
  assert (select status||'|'||last_error from bank_private.abank_tokens) = 'ждёт активации|no_accounts', 'T1g статус «нет счетов»';
  assert public.abank_token_check('45672673', foreign_) = 'no_own_accounts', 'T1h только чужие';
  assert public.abank_token_check('45672673', own || foreign_) = 'foreign_accounts', 'T1i смешанный';
  assert (select status from bank_private.abank_tokens) = 'ждёт активации', 'T1i не «работает»';
  assert public.abank_token_check('45672673', own) = 'ok', 'T1j свои счета';
  assert (select status from bank_private.abank_tokens) = 'работает', 'T1j работает';
  assert (select count(*) from public.bank_connections where provider='abank') = 0 and (select count(*) from bank_private.abank_balances) = 0, 'T1k этап 1 счета и остатки не пишет';
  assert pg_temp.err($q$select public.abank_save_accounts('45672673', '[]'::jsonb)$q$) = 'abank_off', 'T1l save_accounts на этапе 1 закрыт';
  update app_private.test_user set owner = true;
  assert pg_temp.err($q$select public.abank_scope_set('45672673', 'UA'||repeat('2',27), current_date-2, current_date-2)$q$) = 'abank_off', 'T1m пилот на этапе 1 закрыт';
  update app_private.test_user set owner = false;
  -- замена: новый рядом, включается только своя версия и только при своих счетах
  assert (public.abank_store_token('45672673', 'tok-new-2')->>'stored') = 'new', 'T1n новый рядом';
  v1 := (public.abank_job()->'tokens'->0->>'new_token_ver')::uuid;
  assert v1 is not null and public.abank_job()->'tokens'->0->>'new_token' = 'tok-new-2', 'T1o job отдаёт новый с версией';
  assert not (public.abank_promote_token('45672673', v1, '[]'::jsonb)->>'ok')::boolean, 'T1p пустой ответ — не включать';
  assert not (public.abank_promote_token('45672673', v1, foreign_)->>'ok')::boolean, 'T1q чужой — не включать';
  assert not (public.abank_promote_token('45672673', v1, own || foreign_)->>'ok')::boolean, 'T1r смешанный — не включать';
  assert not (public.abank_promote_token('45672673', v1, 'null'::jsonb)->>'ok')::boolean, 'T1s нет списка — не включать';
  assert (select decrypted_secret from vault.decrypted_secrets where name = 'abank_token_45672673') = 'tok-main-1', 'T1t рабочий цел';
  -- гонка: link нажали ещё раз — старая проверенная версия не включается
  perform public.abank_store_token('45672673', 'tok-new-3');
  v2 := (public.abank_job()->'tokens'->0->>'new_token_ver')::uuid;
  assert v2 <> v1 and (public.abank_promote_token('45672673', v1, own)->>'reason') = 'stale', 'T1u старая версия отклонена';
  assert (select decrypted_secret from vault.decrypted_secrets where name = 'abank_token_45672673') = 'tok-main-1', 'T1u рабочий цел';
  assert (public.abank_promote_token('45672673', v2, own)->>'ok')::boolean, 'T1v своя версия и свои счета — включено';
  assert (select decrypted_secret from vault.decrypted_secrets where name = 'abank_token_45672673') = 'tok-new-3', 'T1w стал рабочим';
  assert public.abank_job()->'tokens'->0->>'new_token' is null and not (public.abank_promote_token('45672673', v2, own)->>'ok')::boolean, 'T1x повтор ничего не делает';
  raise notice 'T1 ok';
end $$;

-- 2. Этап 2: счета, пилот только в согласованном периоде
update bank_private.abank_switch set stage = 2, allowed_from = (now() at time zone 'Europe/Kyiv')::date - 40,
       allowed_to = (now() at time zone 'Europe/Kyiv')::date - 1, closed_to = (now() at time zone 'Europe/Kyiv')::date - 35;
do $$ declare r jsonb; iban text := 'UA'||repeat('2',27); other text := 'UA'||repeat('9',27); td date := (now() at time zone 'Europe/Kyiv')::date; begin
  r := public.abank_save_accounts('45672673', '[]'::jsonb);
  assert r->>'state' = 'no_accounts' and (select last_error from bank_private.abank_tokens) = 'no_accounts', 'T2a пустой список — «нет счетов» '||r;
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','11111111','iban',other,'currency',980)));
  assert r->>'state' = 'no_accounts' and (select count(*) from bank_private.abank_rejects where reason='not_own_account') = 1, 'T2b чужой в карантин';
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','45672673','iban',iban,'currency',980,'name_short','Поточний','balance',1000),
        jsonb_build_object('okpo','45672673','iban','UA123','currency',980)));
  assert r->>'state' = 'foreign_accounts' and (select status||'|'||last_error from bank_private.abank_tokens) = 'работает|foreign_accounts', 'T2c смешанный '||r;
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','45672673','iban',iban,'currency',980,'balance',1000)));
  assert r->>'state' = 'no_pilot' and r->'accounts' = '[]'::jsonb, 'T2d без пилота выписки не запрашиваются';
  update app_private.test_user set owner = true;
  assert pg_temp.err(format('select public.abank_scope_set(%L, %L, %L, null)', '45672673', iban, td - 10)) = 'abank_bad_period', 'T2e нет конца';
  assert pg_temp.err(format('select public.abank_scope_set(%L, %L, null, %L)', '45672673', iban, td - 10)) = 'abank_bad_period', 'T2f нет начала';
  assert pg_temp.err(format('select public.abank_scope_set(%L, %L, %L, %L)', '45672673', iban, td - 1000, td - 10)) = 'abank_period_too_long', 'T2g 1000 дней';
  assert pg_temp.err(format('select public.abank_scope_set(%L, %L, %L, %L)', '45672673', iban, td - 10, td)) = 'abank_period_not_finished', 'T2h сегодня нельзя';
  assert pg_temp.err(format('select public.abank_scope_set(%L, %L, %L, %L)', '45672673', iban, td - 45, td - 41)) = 'abank_period_not_agreed', 'T2i вне согласованного';
  assert pg_temp.err(format('select public.abank_scope_set(%L, %L, %L, %L)', '45672673', iban, td - 36, td - 34)) = 'abank_closed_period', 'T2j закрытый месяц';
  assert pg_temp.err(format('select public.abank_scope_set(%L, %L, %L, %L)', '45672673', other, td - 10, td - 10)) = 'abank_unknown_account', 'T2k чужой счёт';
  perform public.abank_scope_set('45672673', iban, td - 10, td - 10);
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','45672673','iban',iban,'currency',980,'balance',1000)));
  assert r->>'state' = 'loading' and jsonb_array_length(r->'accounts') = 1 and (r->'accounts'->0->>'from')::date = td - 10 and r->'accounts'->0->>'to' = r->'accounts'->0->>'from', 'T2l пилот один день '||r;
  update app_private.test_user set owner = false;
  assert pg_temp.err(format('select public.abank_scope_set(%L, %L, %L, %L)', '45672673', iban, td - 10, td - 10)) = 'not_allowed', 'T2m только владелец';
  assert pg_temp.err($q$update bank_private.abank_tokens set load_from = current_date - 100, load_to = null$q$) like '%check%', 'T2n таблица тоже не даёт одной даты';
  raise notice 'T2 ok';
end $$;

-- 3. Выписка: в учёт только понятные строки; только дни пилота; закрытые дни не меняются
do $$ declare c uuid; s jsonb; d date := (now() at time zone 'Europe/Kyiv')::date - 10; iban text := 'UA'||repeat('2',27); other text := 'UA'||repeat('9',27);
  good jsonb; r jsonb; begin
  select id into c from public.bank_connections where provider='abank';
  good := jsonb_build_object('payment_ref','P1','payment_num','N1','date',d,'date_create',d||' 14:50:57.743','oper',jsonb_build_object('type','402'),
    'title','Оплата за молоко','amount',100,'currency',980,'amount_eq',100,'process_flag','3',
    'debit',jsonb_build_object('okpo','3286512775','iban',other,'name','Покупець'),'credit',jsonb_build_object('okpo','45672673','iban',iban,'name','АДОНАЙ'));
  assert pg_temp.err(format('select public.abank_save_payments(%L, %L, %L, %L)', c, d - 1, d - 1, '[]')) = 'abank_outside_pilot', 'T3x день вне пилота';
  s := public.abank_save_payments(c, d, d, jsonb_build_array(good));
  assert (s->>'saved')::int = 0 and (s->>'rejected')::int = 1 and not (s->>'complete')::boolean, 'T3a неизвестный статус в карантин '||s;
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','45672673','iban',iban,'currency',980)));
  assert (r->'accounts'->0->>'from')::date = d, 'T3b день не загружен — дата не сдвинулась';
  insert into bank_private.abank_flags values ('3','проведено (подтверждено банком — ТЕСТ)', true);
  s := public.abank_save_payments(c, d, d, jsonb_build_array(good));
  assert (s->>'saved')::int = 1 and (s->>'complete')::boolean, 'T3c после подтверждения '||s;
  assert (select direction||'|'||amount||'|'||amount_uah||'|'||source_dat_od||'|'||source_aut_cntr_crf||'|'||(extra->>'time_real') from public.bank_transactions where bank_ref='P1')
         = 'C|100|100|'||to_char(d,'DD.MM.YYYY')||'|3286512775|true', 'T3c строка';
  -- в окне последних 10 дней пилот целиком загружен — состояние «пилот загружен»
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','45672673','iban',iban,'currency',980)));
  assert r->>'state' = 'pilot_done', 'T3d пилот загружен '||r;
  update bank_private.abank_tokens set load_to = d + 1;
  s := public.abank_save_payments(c, d, d, jsonb_build_array(
    good || jsonb_build_object('payment_ref','P2','currency',840,'amount_eq',null),
    good || jsonb_build_object('payment_ref','P3','process_flag','UNKNOWN','amount',444,'amount_eq',444),
    good || jsonb_build_object('payment_ref','P4','credit',jsonb_build_object('iban','UA'||repeat('8',27))),
    good || jsonb_build_object('payment_ref','P5','date',(d+1)::text),
    good, good,
    good || jsonb_build_object('payment_ref','P6','amount',0)));
  -- с 29.12 (ежедневная загрузка): точная копия строки пропускается, строка другого дня в карантин, но день не портит
  assert (s->>'received')::int = 7 and (s->>'rejected')::int = 4 and (s->>'other_day')::int = 1 and (s->>'same_copy')::int = 1
         and not (s->>'complete')::boolean, 'T3e счётчики ' || s::text;
  assert (select string_agg(reason, ',' order by reason) from bank_private.abank_rejects where resolved_at is null and kind='payment')
         = 'bad_amount,no_uah_equivalent,not_our_account,outside_period,unknown_status', 'T3e причины';
  assert (select count(*) from public.bank_transactions) = 1, 'T3e в учёте только P1';
  s := public.abank_save_payments(c, d+1, d+1, '[]'::jsonb, true);
  assert not (s->>'complete')::boolean and (select error_code from bank_private.abank_runs order by id desc limit 1) = 'maybe_truncated', 'T3f обрыв';
  assert pg_temp.err(format('select public.abank_save_payments(%L, %L, %L, %L)', c, d, d, '{"x":1}')) = 'abank_no_payments_list', 'T3g мусор';
  -- закрытый день: даже если пилот на него указывает (например, месяц закрыли позже), запись запрещена
  update bank_private.abank_switch set closed_to = d;
  assert pg_temp.err(format('select public.abank_save_payments(%L, %L, %L, %L)', c, d, d, jsonb_build_array(good)::text)) = 'abank_closed_period', 'T3h закрытый день';
  update bank_private.abank_switch set closed_to = (now() at time zone 'Europe/Kyiv')::date - 35;
  -- время, которого не было: date_create другого дня — полдень и time_real=false
  update bank_private.abank_rejects set resolved_at = now();
  s := public.abank_save_payments(c, d, d, jsonb_build_array(good, good || jsonb_build_object('payment_ref','P7','date_create',(d-1)||' 09:00:00')));
  assert (select (extra->>'time_real')||'|'||source_tim_p from public.bank_transactions where bank_ref='P7') = 'false|12:00', 'T3i выдуманное время помечено';
  raise notice 'T3 ok';
end $$;

-- 4. Коды ошибок: строгий список
do $$ begin
  assert bank_private.abank_code('SecretToken123') = 'bank_other' and bank_private.abank_code('token_not_active') = 'token_not_active', 'T4a';
  assert bank_private.abank_code('http_403') = 'http_403' and bank_private.abank_code('http_403_not_json') = 'http_403_not_json' and bank_private.abank_code('http_40') = 'bank_other', 'T4b http';
  perform public.abank_log_error('45672673', null, 'accounts', 'tok-new-3');
  assert (select last_error from bank_private.abank_tokens where tax_id='45672673') = 'bank_other', 'T4c';
  assert not exists (select 1 from bank_private.abank_runs where error_code ilike '%tok-%') and not exists (select 1 from bank_private.abank_codes where code ilike '%tok-%'), 'T4d токена нет в журнале';
  raise notice 'T4 ok';
end $$;

-- 5. Аренда
do $$ declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); begin
  assert public.abank_lease_take(a, 60), 'T5a';
  assert not public.abank_lease_take(b, 60), 'T5b второй не берёт';
  perform public.abank_lease_free(b); assert not public.abank_lease_take(b, 60), 'T5c чужой не освобождает';
  perform public.abank_lease_free(a); assert public.abank_lease_take(b, 60), 'T5d после освобождения';
  update bank_private.abank_lease set until = clock_timestamp() - interval '1 second';
  assert public.abank_lease_take(a, 60), 'T5e просроченная аренда';
  perform public.abank_lease_free(a);
  raise notice 'T5 ok';
end $$;

-- 6. Приват не трогает счета А-Банка
do $$ begin
  delete from public.bank_import_runs;
  perform bank_private.plan_company('c5b23b69-eb35-4126-aad0-6cb3fdb2141f');
  assert (select count(*) from public.bank_import_runs r join public.bank_connections bc on bc.id = r.connection_id where bc.provider = 'abank') = 0, 'T6a';
  assert (select count(*) from public.bank_import_runs) = 1, 'T6b Приват как раньше';
  assert position('bc.provider = ''privatbank''' in pg_get_functiondef('bank_private.sync_worker(integer)'::regprocedure)) > 0, 'T6c';
  assert not exists (select 1 from bank_private.coverage_check() where account_tail = right('UA'||repeat('2',27), 4)), 'T6d';
  assert public.abank_cron_ok(repeat('x',40)) and not public.abank_cron_ok(repeat('y',40)) and not public.abank_cron_ok(null), 'T6e cron';
  raise notice 'T6 ok';
end $$;

-- 7. Права
do $$ declare f text; begin
  foreach f in array array['public.abank_job(text)','public.abank_link_config(text)','public.abank_store_token(text,text)','public.abank_promote_token(text,uuid,jsonb)',
     'public.abank_token_check(text,jsonb)','public.abank_save_accounts(text,jsonb)','public.abank_save_payments(uuid,date,date,jsonb,boolean)',
     'public.abank_log_error(text,uuid,text,text,date,date)','public.abank_cron_ok(text)','public.abank_lease_take(uuid,integer)','public.abank_lease_free(uuid)'] loop
    assert not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'), 'T7 '||f;
    assert has_function_privilege('service_role', f, 'execute'), 'T7 service '||f;
  end loop;
  foreach f in array array['public.abank_status()','public.abank_owner_ok()','public.abank_scope_set(text,text,date,date)','public.abank_coverage()','public.abank_period_status(date,date)'] loop
    assert has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), 'T7 site '||f;
  end loop;
  assert not has_table_privilege('authenticated', 'bank_private.abank_tokens', 'select') and not has_table_privilege('authenticated', 'bank_private.abank_switch', 'update'), 'T7 tables';
  raise notice 'T7 ok';
end $$;

-- 8. Сверка по дням: отдельные статусы
do $$ declare s jsonb; c uuid; d date := (now() at time zone 'Europe/Kyiv')::date - 10; st text; begin
  update app_private.test_user set owner = false, bank = false;
  assert pg_temp.err('select public.abank_status()') = 'not_allowed', 'T8a';
  update app_private.test_user set owner = true;
  s := public.abank_status();
  assert s->>'stage' = '2' and jsonb_array_length(s->'companies') = 2 and position('tok-' in s::text) = 0, 'T8b без токенов';
  assert (select x->>'status' from jsonb_array_elements(s->'companies') x where x->>'tax_id'='45446849') = 'выключено', 'T8c ОПТОМОЛ выключен';
  select id into c from public.bank_connections where provider='abank';
  delete from bank_private.abank_balances;
  -- d+1: последний прогон — обрыв, ok не было → «неполно»
  assert (select status from public.abank_coverage() where day = d + 1) = 'неполно', 'T8d неполно';
  -- d: загружен, но время P7 выдумано и снимков нет → «загружено, остаток не проверен»
  assert (select status from public.abank_coverage() where day = d) = 'загружено, остаток не проверен', 'T8e без снимков не «сверено»';
  -- снимки ровно на начало и конец дня d: 900 и 1000; P1 +100 в 14:50, P7 +100 (время выдумано) → не проверено
  insert into bank_private.abank_balances(connection_id, at, currency, balance) values (c, d::timestamp at time zone 'Europe/Kyiv', 'UAH', 900),
    (c, (d+1)::timestamp at time zone 'Europe/Kyiv', 'UAH', 1000);
  assert (select status from public.abank_coverage() where day = d) = 'загружено, остаток не проверен', 'T8f выдуманное время — не проверено';
  delete from public.bank_transactions where bank_ref = 'P7';
  assert (select status from public.abank_coverage() where day = d) = 'сверено', 'T8h сверено';
  -- прогон дня был раньше второго снимка — операции после него могли не попасть → не проверено
  update bank_private.abank_runs set at = (d+1)::timestamp at time zone 'Europe/Kyiv' - interval '1 hour' where connection_id = c and kind = 'payments' and period_from = d;
  assert (select status from public.abank_coverage() where day = d) = 'загружено, остаток не проверен', 'T8g прогон раньше снимка — не проверено';
  update bank_private.abank_runs set at = now() where connection_id = c and kind = 'payments' and period_from = d;
  update bank_private.abank_balances set balance = 1050 where balance = 1000;
  assert (select status from public.abank_coverage() where day = d) = 'остаток не сходится', 'T8i расхождение';
  -- другая валюта не сравнивается с гривной
  update bank_private.abank_balances set currency = 'USD' where balance = 1050;
  assert (select status from public.abank_coverage() where day = d) = 'загружено, остаток не проверен', 'T8j разные валюты не сравниваются';
  update bank_private.abank_balances set currency = 'UAH', balance = 1000 where balance = 1050;
  -- позднее неудачный повтор ранее успешного дня → «устарело»
  insert into bank_private.abank_runs(tax_id, connection_id, kind, period_from, period_to, ok, at, error_code) values ('45672673', c, 'payments', d, d, false, now() + interval '2 days', 'network');
  assert (select status from public.abank_coverage() where day = d) = 'устарело', 'T8k устарело';
  -- контроль периода: не «сверено», пока есть неполные дни; ОПТОМОЛ выключен — не в списке
  assert (select status from public.abank_period_status(d, d + 1) where account_tail is not null) = 'неполно', 'T8l период неполный';
  assert (select count(*) from public.abank_period_status(d, d + 1)) = 1, 'T8m только включённые';
  update bank_private.abank_allowed set enabled = true where tax_id = '45446849';
  assert exists (select 1 from public.abank_period_status(d, d) where tax_id = '45446849' and status = 'не подключено'), 'T8n включённая без счетов — «не подключено»';
  update bank_private.abank_allowed set enabled = false where tax_id = '45446849';
  delete from bank_private.abank_runs where error_code = 'network' and period_from = d;
  assert (select status from public.abank_period_status(d, d) where account_tail is not null) = 'сверено', 'T8o период сверен';
  assert (select status from public.abank_period_status(d - 1, d) where account_tail is not null) = 'неполно', 'T8p день без прогона — неполно';
  raise notice 'T8 ok';
end $$;
