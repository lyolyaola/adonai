-- А-Банк: остаток приходит в полях balance_ledger и balance_available, а не balance, как в описании банка
-- (видно по ночным загрузкам 01.01.2027). Новых запросов в банк нет: ответ тот же, читаем другое поле.
-- balance   = balance_ledger: остаток по проведённым операциям, его изменение сверяется с суммой операций (abank_day_status);
-- available = balance_available: сколько можно потратить, хранится рядом для проверки, за остаток не выдаётся.
-- Заодно убирается наблюдение abank_balance_look: оно своё сделало. Функция не та, что ожидается, — миграция падает и ничего не меняет.
alter table bank_private.abank_balances add column if not exists available numeric;

do $m$
declare f constant regprocedure := 'public.abank_save_accounts(text,jsonb)'::regprocedure; d text := pg_get_functiondef(f);
        was text := $x$    if (a->>'balance') ~ '^-?[0-9]+(\.[0-9]+)?$' then
      insert into bank_private.abank_balances(connection_id, currency, balance) values (v_conn, v_ccy, (a->>'balance')::numeric);
    end if;
$x$;
        now_ text := $x$    -- abank_balance_fields: остаток = balance_ledger (по проведённым операциям)
    if coalesce(a->>'balance_ledger', a->>'balance') ~ '^-?[0-9]+(\.[0-9]+)?$' then
      insert into bank_private.abank_balances(connection_id, currency, balance, available) values (v_conn, v_ccy, coalesce(a->>'balance_ledger', a->>'balance')::numeric,
        case when (a->>'balance_available') ~ '^-?[0-9]+(\.[0-9]+)?$' then (a->>'balance_available')::numeric end);
    end if;
$x$;
begin
  if position('abank_balance_fields' in d) > 0 then return; end if;   -- повтор ничего не делает
  d := replace(d, E'    perform bank_private.abank_balance_note(p_tax_id, v_conn, a);\n', '');
  if md5(d) <> 'e0be862518dd972ef655f541e7702aa7' or position(was in d) = 0 then raise exception 'abank_save_accounts изменилась, правка остатка не применена'; end if;
  execute replace(d, was, now_);
end $m$;
drop function if exists bank_private.abank_balance_note(text, uuid, jsonb);
drop table if exists bank_private.abank_balance_look;
-- В рабочей базе с 01.01.2027 17:31 Киев (Оля: «Да, приведи А банк в порядок»); две строки drop там ещё не выполнены, наблюдение уже не пишет.
