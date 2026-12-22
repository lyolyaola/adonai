-- Проверки А-Банка v2 (после ревью Дота). Каждая проверка — assert; первая ошибка останавливает файл.
\set ON_ERROR_STOP 1
-- 1. Токены: проверка ввода, только две ТОВ, двухшаговая замена
do $$ begin
  begin perform public.abank_store_token('123', 'abcdefgh123'); raise exception 'T1 FAIL'; exception when others then if sqlerrm <> 'abank_bad_input' then raise; end if; end;
  begin perform public.abank_store_token('45672673', 'bad token with spaces'); raise exception 'T1b FAIL'; exception when others then if sqlerrm <> 'abank_bad_input' then raise; end if; end;
  begin perform public.abank_store_token('12345678', 'abcdefgh123'); raise exception 'T1c FAIL'; exception when others then if sqlerrm <> 'abank_not_allowed' then raise; end if; end;
  assert public.abank_link_config('12345678')->>'company' is null, 'T1d link только для двух ТОВ';
  assert (public.abank_store_token('45672673', 'tok-main-1')->>'stored') = 'main', 'T1e первый токен рабочий';
  assert (public.abank_store_token('45672673', 'tok-new-2')->>'stored') = 'new', 'T1f второй — новый, рядом';
  assert (select decrypted_secret from vault.decrypted_secrets where name = 'abank_token_45672673') = 'tok-main-1', 'T1g рабочий токен не тронут';
  assert (public.abank_job()->'tokens'->0->>'new_token') = 'tok-new-2', 'T1h job отдаёт новый для проверки';
  perform public.abank_promote_token('45672673');
  assert (select decrypted_secret from vault.decrypted_secrets where name = 'abank_token_45672673') = 'tok-new-2', 'T1i после включения новый стал рабочим';
  assert (public.abank_job()->'tokens'->0->>'new_token') is null, 'T1j новый очищен';
  assert not (public.abank_promote_token('45672673')->>'ok')::boolean, 'T1k повторная замена ничего не делает';
  raise notice 'T1 ok';
end $$;

-- 2. Счета: чужие в карантин, «работает» только при своём счёте, без пилота выписки не запрашиваются
do $$ declare r jsonb; iban text := 'UA'||repeat('2',27); other text := 'UA'||repeat('9',27); begin
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','11111111','iban',other,'currency',980)));
  assert r = '[]'::jsonb, 'T2a только чужой счёт — пусто';
  assert (select status||'|'||last_error from bank_private.abank_tokens where tax_id='45672673') = 'ждёт активации|no_own_accounts', 'T2b не «работает»';
  assert (select count(*) from bank_private.abank_rejects where reason='not_own_account') = 1, 'T2c чужой счёт в карантине';
  r := public.abank_save_accounts('45672673', jsonb_build_array(
        jsonb_build_object('okpo','45672673','iban',iban,'currency',980,'name_short','Поточний','balance',1000),
        jsonb_build_object('okpo','45672673','iban','UA123','currency',980)));
  assert r = '[]'::jsonb, 'T2d без пилота выписки не запрашиваются';
  assert (select status||'|'||last_error from bank_private.abank_tokens where tax_id='45672673') = 'работает|foreign_accounts', 'T2e свой есть, но ответ неполный';
  assert (select ok from bank_private.abank_runs where kind='accounts' order by id desc limit 1) = false, 'T2f прогон счетов не ok';
  update app_private.test_user set owner = true;
  perform public.abank_scope_set('45672673', iban, (now() at time zone 'Europe/Kyiv')::date - 10, (now() at time zone 'Europe/Kyiv')::date - 10);
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','45672673','iban',iban,'currency',980,'balance',1000)));
  assert jsonb_array_length(r) = 1 and (r->0->>'from')::date = (now() at time zone 'Europe/Kyiv')::date - 10 and r->0->>'to' = r->0->>'from', 'T2g пилот: один счёт, один день';
  update app_private.test_user set owner = false;
  begin perform public.abank_scope_set('45672673', iban, current_date, current_date); raise exception 'T2h FAIL'; exception when others then if sqlerrm <> 'not_allowed' then raise; end if; end;
  raise notice 'T2 ok';
end $$;

-- 3. Выписка: в учёт только понятные строки; день с карантином или обрывом не считается загруженным
do $$ declare c uuid; s jsonb; d date := (now() at time zone 'Europe/Kyiv')::date - 10; iban text := 'UA'||repeat('2',27); other text := 'UA'||repeat('9',27);
  good jsonb; r jsonb; begin
  select id into c from public.bank_connections where provider='abank';
  good := jsonb_build_object('payment_ref','P1','payment_num','N1','date',d,'date_create',d||' 14:50:57.743','oper',jsonb_build_object('type','402'),
    'title','Оплата за молоко','amount',100,'currency',980,'amount_eq',100,'process_flag','3',
    'debit',jsonb_build_object('okpo','3286512775','iban',other,'name','Покупець'),'credit',jsonb_build_object('okpo','45672673','iban',iban,'name','АДОНАЙ'));
  -- 3a статус не утверждён (справочник пуст): ничего в учёт
  s := public.abank_save_payments(c, d, d, jsonb_build_array(good));
  assert (s->>'saved')::int = 0 and (s->>'rejected')::int = 1 and not (s->>'complete')::boolean, 'T3a неизвестный статус в карантин '||s;
  assert (select count(*) from public.bank_transactions) = 0, 'T3a в учёте пусто';
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','45672673','iban',iban,'currency',980)));
  assert (r->0->>'from')::date = d, 'T3b день не загружен — дата не сдвинулась';
  -- 3c банк подтвердил статус 3 — строка проходит, карантин снимается
  insert into bank_private.abank_flags values ('3','проведено (подтверждено банком — ТЕСТ)', true);
  s := public.abank_save_payments(c, d, d, jsonb_build_array(good));
  assert (s->>'saved')::int = 1 and (s->>'complete')::boolean, 'T3c после подтверждения '||s;
  assert (select count(*) from bank_private.abank_rejects where payment_ref='P1' and resolved_at is null) = 0, 'T3c карантин снят';
  assert (select direction||'|'||amount||'|'||amount_uah||'|'||source_dat_od||'|'||source_aut_cntr_crf from public.bank_transactions where bank_ref='P1')
         = 'C|100|100|'||to_char(d,'DD.MM.YYYY')||'|3286512775', 'T3c строка';
  -- 3d USD без эквивалента, UNKNOWN статус, чужой счёт, дата вне дня, дубль в ответе, нулевая сумма — всё в карантин, день неполный
  s := public.abank_save_payments(c, d, d, jsonb_build_array(
    good || jsonb_build_object('payment_ref','P2','currency',840,'amount_eq',null),
    good || jsonb_build_object('payment_ref','P3','process_flag','UNKNOWN','amount',444,'amount_eq',444),
    good || jsonb_build_object('payment_ref','P4','credit',jsonb_build_object('iban','UA'||repeat('8',27))),
    good || jsonb_build_object('payment_ref','P5','date',(d+1)::text),
    good, good,
    good || jsonb_build_object('payment_ref','P6','amount',0)));
  assert (s->>'received')::int = 7 and (s->>'rejected')::int = 6 and not (s->>'complete')::boolean, 'T3d счётчики '||s;
  assert (select string_agg(reason, ',' order by reason) from bank_private.abank_rejects where resolved_at is null and kind='payment')
         = 'bad_amount,duplicate_in_response,no_uah_equivalent,not_our_account,outside_period,unknown_status', 'T3d причины';
  assert not exists (select 1 from public.bank_transactions where bank_ref in ('P2','P3','P4','P5','P6')), 'T3d в учёт не попали';
  assert (select count(*) from public.bank_transactions) = 1, 'T3d в учёте только P1';
  -- 3e обрезанный ответ: день не считается загруженным
  s := public.abank_save_payments(c, d+1, d+1, '[]'::jsonb, true);
  assert not (s->>'complete')::boolean and (select error_code from bank_private.abank_runs order by id desc limit 1) = 'maybe_truncated', 'T3e обрыв';
  -- 3f мусорный ответ
  begin perform public.abank_save_payments(c, d, d, '{"x":1}'::jsonb); raise exception 'T3f FAIL'; exception when others then if sqlerrm <> 'abank_no_payments_list' then raise; end if; end;
  raise notice 'T3 ok';
end $$;

-- 4. Коды ошибок: строгий список
do $$ begin
  assert bank_private.abank_code('SecretToken123') = 'bank_other', 'T4a токен не проходит как код';
  assert bank_private.abank_code('secrettoken123') = 'bank_other' and bank_private.abank_code('token_not_active') = 'token_not_active', 'T4b';
  assert bank_private.abank_code('http_403') = 'http_403' and bank_private.abank_code('http_403_not_json') = 'http_403_not_json' and bank_private.abank_code('http_40') = 'bank_other', 'T4c http';
  perform public.abank_log_error('45672673', null, 'accounts', 'tok-new-2');
  assert (select last_error from bank_private.abank_tokens where tax_id='45672673') = 'bank_other', 'T4d';
  assert not exists (select 1 from bank_private.abank_runs where error_code ilike '%tok%') and not exists (select 1 from bank_private.abank_codes where code ilike '%tok-%'), 'T4e токена нет в журнале';
  raise notice 'T4 ok';
end $$;

-- 5. Аренда: два запуска не идут одновременно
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
  foreach f in array array['public.abank_job(text)','public.abank_link_config(text)','public.abank_store_token(text,text)','public.abank_promote_token(text)',
     'public.abank_save_accounts(text,jsonb)','public.abank_save_payments(uuid,date,date,jsonb,boolean)','public.abank_log_error(text,uuid,text,text,date,date)',
     'public.abank_cron_ok(text)','public.abank_lease_take(uuid,integer)','public.abank_lease_free(uuid)'] loop
    assert not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'), 'T7 '||f;
    assert has_function_privilege('service_role', f, 'execute'), 'T7 service '||f;
  end loop;
  foreach f in array array['public.abank_status()','public.abank_owner_ok()','public.abank_scope_set(text,text,date,date)','public.abank_coverage()'] loop
    assert has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), 'T7 site '||f;
  end loop;
  assert not has_table_privilege('authenticated', 'bank_private.abank_tokens', 'select') and not has_table_privilege('authenticated', 'bank_private.abank_rejects', 'select'), 'T7 tables';
  update app_private.test_user set owner = false; assert not public.abank_owner_ok(), 'T7 owner_ok false';
  update app_private.test_user set owner = true; assert public.abank_owner_ok(), 'T7 owner_ok true';
  raise notice 'T7 ok';
end $$;

-- 8. Состояние для сайта и полнота
do $$ declare s jsonb; c uuid; d date := (now() at time zone 'Europe/Kyiv')::date - 10; begin
  update app_private.test_user set owner = false, bank = false;
  begin perform public.abank_status(); raise exception 'T8 FAIL'; exception when others then if sqlerrm <> 'not_allowed' then raise; end if; end;
  update app_private.test_user set owner = true;
  s := public.abank_status();
  assert jsonb_array_length(s->'companies') = 2 and position('tok-' in s::text) = 0, 'T8a без токенов';
  assert (select (x->>'rejects')::int from jsonb_array_elements(s->'companies') x where x->>'tax_id'='45672673') >= 6, 'T8b карантин виден';
  assert (select x->>'status' from jsonb_array_elements(s->'companies') x where x->>'tax_id'='45446849') = 'нет токена', 'T8c ОПТОМОЛ';
  assert exists (select 1 from public.abank_coverage() where kind like 'в карантине:%'), 'T8d карантин в полноте';
  -- полнота: день окна загружен (P1 ok) — пропусков нет; расширим окно на завтрашний день окна — пропуск виден
  update bank_private.abank_tokens set load_to = d + 1;
  assert exists (select 1 from public.abank_coverage() where kind = 'день не загружен полностью' and from_day = d + 1), 'T8e пропуск дня';
  -- остатки: два снимка без операций между ними, но разные — сигнал (только когда окно полное и карантин пуст)
  update bank_private.abank_rejects set resolved_at = now(); update bank_private.abank_tokens set load_to = d;
  select id into c from public.bank_connections where provider='abank';
  delete from bank_private.abank_balances;
  insert into bank_private.abank_balances(connection_id, at, currency, balance) values (c, (d + time '20:00') at time zone 'Europe/Kyiv', 'UAH', 1000), (c, (d + time '21:00') at time zone 'Europe/Kyiv', 'UAH', 1050);
  assert exists (select 1 from public.abank_coverage() where kind = 'остаток не сходится с операциями'), 'T8f расхождение остатка';
  update bank_private.abank_balances set at = (d + time '10:00') at time zone 'Europe/Kyiv', balance = 900 where balance = 1000;
  update bank_private.abank_balances set balance = 1000 where balance = 1050;  -- между 10:00 и 21:00 приход 100 (P1 в 14:50) — сходится
  assert not exists (select 1 from public.abank_coverage() where kind = 'остаток не сходится с операциями'), 'T8g остаток сходится';
  raise notice 'T8 ok';
end $$;
