-- Откат abank_balance_fields: загрузка снова ждёт поле balance. Записанные остатки и колонка available остаются.
begin;
do $m$
declare f constant regprocedure := 'public.abank_save_accounts(text,jsonb)'::regprocedure; begin
  execute regexp_replace(pg_get_functiondef(f), E'    -- abank_balance_fields:.*?\n    end if;\n', $x$    if (a->>'balance') ~ '^-?[0-9]+(\\.[0-9]+)?$' then
      insert into bank_private.abank_balances(connection_id, currency, balance) values (v_conn, v_ccy, (a->>'balance')::numeric);
    end if;
$x$);
  if md5(pg_get_functiondef(f)) <> 'e0be862518dd972ef655f541e7702aa7' then raise exception 'функция не совпала с прежней'; end if;
end $m$;
commit;
