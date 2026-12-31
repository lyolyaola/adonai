-- Откат наблюдения за остатком А-Банка: функция загрузки как до 31.12.2026 (md5 e0be862518dd972ef655f541e7702aa7).
begin;
do $m$
declare d text := pg_get_functiondef('public.abank_save_accounts(text,jsonb)'::regprocedure); begin
  execute replace(d, E'    perform bank_private.abank_balance_note(p_tax_id, v_conn, a);\n', '');
  if md5(pg_get_functiondef('public.abank_save_accounts(text,jsonb)'::regprocedure)) <> 'e0be862518dd972ef655f541e7702aa7' then raise exception 'функция не совпала с прежней'; end if;
end $m$;
drop function if exists bank_private.abank_balance_note(text, uuid, jsonb);
drop table if exists bank_private.abank_balance_look;
commit;
