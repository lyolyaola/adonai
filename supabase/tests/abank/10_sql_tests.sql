-- Проверки загрузки А-Банка (локально и на тестовой копии). Каждая проверка — assert; любая ошибка останавливает файл.
\set ON_ERROR_STOP 1
do $$ begin
  -- 1. токен: неверные данные отклоняются
  begin perform public.abank_store_token('123', 'abcdefgh123'); raise exception 'T1 FAIL'; exception when others then if sqlerrm <> 'abank_bad_input' then raise; end if; end;
  begin perform public.abank_store_token('45672673', 'bad token with spaces'); raise exception 'T1b FAIL'; exception when others then if sqlerrm <> 'abank_bad_input' then raise; end if; end;
  begin perform public.abank_store_token('99999999', 'abcdefgh123'); raise exception 'T1c FAIL'; exception when others then if sqlerrm <> 'abank_no_company' then raise; end if; end;
  perform public.abank_store_token('45672673', 'tok-adonai-1');
  perform public.abank_store_token('45672673', 'tok-adonai-2'); -- замена
  assert (select count(*) from vault.secrets where name = 'abank_token_45672673') = 1, 'T2 один секрет';
  assert (select decrypted_secret from vault.decrypted_secrets where name = 'abank_token_45672673') = 'tok-adonai-2', 'T2 замена токена';
  assert (select status from bank_private.abank_tokens where tax_id = '45672673') = 'ждёт активации', 'T2 статус';
  assert (public.abank_job()->'tokens'->0->>'token') = 'tok-adonai-2', 'T3 job отдаёт токен';
  raise notice 'T1-T3 ok';
end $$;

do $$ declare r jsonb; c uuid; s jsonb; iban text := 'UA'||repeat('2',27); other text := 'UA'||repeat('9',27); begin
  update bank_private.abank_tokens set history_from = '2026-12-01';
  -- 4. счета: свой берём, чужой ОКПО и неверный номер пропускаем
  r := public.abank_save_accounts('45672673', jsonb_build_array(
        jsonb_build_object('okpo','45672673','iban',iban,'currency',980,'name_short','Поточний','balance',10.5),
        jsonb_build_object('okpo','11111111','iban',other,'currency',980),
        jsonb_build_object('okpo','45672673','iban','UA123','currency',980)));
  assert jsonb_array_length(r) = 1, 'T4 один счёт';
  assert r->0->>'from' = '2026-12-01', 'T4 с даты истории';
  c := (r->0->>'connection_id')::uuid;
  assert (select provider||'|'||company_id::text||'|'||token_secret_name from public.bank_connections where id = c)
         = 'abank|c5b23b69-eb35-4126-aad0-6cb3fdb2141f|abank_token_45672673', 'T4 счёт привязан к организации';
  assert (select status from bank_private.abank_tokens where tax_id = '45672673') = 'работает', 'T4 токен работает';
  -- 5. выписка
  s := public.abank_save_payments(c, '2026-12-01', '2026-12-10', jsonb_build_array(
    jsonb_build_object('payment_ref','505874057','payment_num','N1','date','2026-12-05','date_create','2026-12-05 14:50:57.743',
      'oper',jsonb_build_object('type','402','title','вхідний'),'title','Оплата за молоко','amount',50000.00,'currency',980,'amount_eq',50000.00,'process_flag',3,
      'debit',jsonb_build_object('mfo','307770','okpo','3286512775','account','26204060624851','iban',other,'name','Покупець'),
      'credit',jsonb_build_object('mfo','307770','okpo','45672673','account','26000000000001','iban',iban,'name','АДОНАЙ')),
    jsonb_build_object('payment_ref','505874058','payment_num','N2','date','2026-12-06','date_create','2026-12-06 09:01:02',
      'oper',jsonb_build_object('type','40','title','вихідний'),'title','Комісія','amount',-458,'currency',980,'amount_eq',-458,'process_flag',3,
      'debit',jsonb_build_object('okpo','45672673','iban',iban,'name','АДОНАЙ'),
      'credit',jsonb_build_object('okpo','21133352','iban',other,'name','Банк')),
    jsonb_build_object('payment_ref','505874059','date','2026-12-06','amount',1,'currency',980,
      'debit',jsonb_build_object('iban',other),'credit',jsonb_build_object('iban','UA'||repeat('8',27))),   -- не наш счёт
    jsonb_build_object('date','2026-12-06','amount',1)));                                                   -- без референса
  assert (s->>'received')::int = 4 and (s->>'saved')::int = 2 and (s->>'skipped')::int = 2, 'T5 счётчики '||s::text;
  assert (select direction||'|'||amount||'|'||source_dat_od||'|'||source_date_time_dat_od_tim_p||'|'||source_aut_cntr_crf||'|'||source_osnd
            from public.bank_transactions where bank_ref = '505874057') = 'C|50000.00|05.12.2026|05.12.2026 14:50:57|3286512775|Оплата за молоко', 'T5 приход';
  assert (select direction||'|'||amount||'|'||amount_uah||'|'||source_aut_cntr_crf from public.bank_transactions where bank_ref = '505874058') = 'D|458|458|21133352', 'T5 расход, сумма без минуса';
  assert (select extra->>'provider' from public.bank_transactions where bank_ref = '505874057') = 'abank', 'T5 extra';
  -- 6. повтор той же выписки: ничего не меняется, дублей нет
  s := public.abank_save_payments(c, '2026-12-01', '2026-12-10', jsonb_build_array(
    jsonb_build_object('payment_ref','505874057','payment_num','N1','date','2026-12-05','date_create','2026-12-05 14:50:57.743',
      'oper',jsonb_build_object('type','402','title','вхідний'),'title','Оплата за молоко','amount',50000.00,'currency',980,'amount_eq',50000.00,'process_flag',3,
      'debit',jsonb_build_object('mfo','307770','okpo','3286512775','account','26204060624851','iban',other,'name','Покупець'),
      'credit',jsonb_build_object('mfo','307770','okpo','45672673','account','26000000000001','iban',iban,'name','АДОНАЙ'))));
  assert (s->>'saved')::int = 0, 'T6 повтор без изменений';
  assert (select count(*) from public.bank_transactions) = 2, 'T6 дублей нет';
  -- 7. банк исправил назначение — строка обновилась
  s := public.abank_save_payments(c, '2026-12-01', '2026-12-10', jsonb_build_array(
    jsonb_build_object('payment_ref','505874058','payment_num','N2','date','2026-12-06','date_create','2026-12-06 09:01:02',
      'oper',jsonb_build_object('type','40','title','вихідний'),'title','Комісія банку','amount',-458,'currency',980,'amount_eq',-458,'process_flag',3,
      'debit',jsonb_build_object('okpo','45672673','iban',iban,'name','АДОНАЙ'),'credit',jsonb_build_object('okpo','21133352','iban',other,'name','Банк'))));
  assert (s->>'saved')::int = 1 and (select source_osnd from public.bank_transactions where bank_ref = '505874058') = 'Комісія банку', 'T7 обновление';
  -- 8. следующий запуск начинается за 3 дня до последнего загруженного дня
  r := public.abank_save_accounts('45672673', jsonb_build_array(jsonb_build_object('okpo','45672673','iban',iban,'currency',980)));
  assert r->0->>'from' = '2026-12-07', 'T8 с 07.12 ('||(r->0->>'from')||')';
  raise notice 'T4-T8 ok';
end $$;

do $$ declare c uuid; begin
  -- 9. ошибка: хранится только код, текст банка не сохраняется
  perform public.abank_log_error('45672673', null, 'accounts', 'Token expired: tok-adonai-2 stack...');
  assert (select error_code from bank_private.abank_runs order by id desc limit 1) = 'other', 'T9 текст ошибки не хранится';
  assert (select status||'|'||last_error from bank_private.abank_tokens where tax_id = '45672673') = 'ошибка|other', 'T9 статус ошибка';
  perform public.abank_log_error('45672673', null, 'accounts', 'token_not_found');
  assert (select last_error from bank_private.abank_tokens where tax_id = '45672673') = 'token_not_found', 'T9 короткий код';
  -- 10. Приват не трогает счета А-Банка
  delete from public.bank_import_runs;
  perform bank_private.plan_company('c5b23b69-eb35-4126-aad0-6cb3fdb2141f');
  assert (select count(*) from public.bank_import_runs r join public.bank_connections bc on bc.id = r.connection_id where bc.provider = 'abank') = 0, 'T10 нет прогонов Привата по А-Банку';
  assert (select count(*) from public.bank_import_runs) = 1, 'T10 счёт Привата планируется как раньше';
  assert position('bc.provider = ''privatbank''' in pg_get_functiondef('bank_private.sync_worker(integer)'::regprocedure)) > 0, 'T10 sync_worker';
  assert not exists (select 1 from bank_private.coverage_check() where account_tail = right('UA'||repeat('2',27), 4)), 'T10 coverage без А-Банка';
  -- 11. расписание: секрет
  assert public.abank_cron_ok(repeat('x',40)) and not public.abank_cron_ok(repeat('y',40)) and not public.abank_cron_ok(null) and not public.abank_cron_ok(''), 'T11 cron';
  raise notice 'T9-T11 ok';
end $$;

-- 12. права: сайт (anon/authenticated) не может вызвать служебные функции и прочитать таблицы
do $$ declare f text; begin
  foreach f in array array['public.abank_job(text)','public.abank_link_config(text)','public.abank_store_token(text,text)','public.abank_save_accounts(text,jsonb)',
                           'public.abank_save_payments(uuid,date,date,jsonb)','public.abank_log_error(text,uuid,text,text,date,date)','public.abank_cron_ok(text)'] loop
    assert not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'), 'T12 '||f;
    assert has_function_privilege('service_role', f, 'execute'), 'T12 service '||f;
  end loop;
  assert not has_table_privilege('authenticated', 'bank_private.abank_tokens', 'select'), 'T12 tokens';
  assert has_function_privilege('authenticated', 'public.abank_status()', 'execute') and not has_function_privilege('anon', 'public.abank_status()', 'execute'), 'T12 status';
  raise notice 'T12 ok';
end $$;

-- 13. abank_status: чужим нельзя, владелец видит состояние без токена
do $$ declare s jsonb; begin
  update app_private.test_user set owner = false, bank = false;
  begin perform public.abank_status(); raise exception 'T13 FAIL'; exception when others then if sqlerrm <> 'not_allowed' then raise; end if; end;
  update app_private.test_user set owner = true;
  s := public.abank_status();
  assert jsonb_array_length(s->'companies') = 2, 'T13 две организации';
  assert position('tok-adonai' in s::text) = 0, 'T13 токена нет в ответе';
  assert (select x->>'accounts' from jsonb_array_elements(s->'companies') x where x->>'tax_id' = '45672673') = '1', 'T13 счёт';
  assert (select x->>'status' from jsonb_array_elements(s->'companies') x where x->>'tax_id' = '45446849') = 'нет токена', 'T13 ОПТОМОЛ';
  raise notice 'T13 ok';
end $$;
