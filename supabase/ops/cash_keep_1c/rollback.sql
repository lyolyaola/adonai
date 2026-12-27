-- Откат 20261228_cash_x_keep_1c.sql. Данные не меняются.
do $do$
declare d text := pg_get_functiondef('app_private.cash_op_cancel_gl(bigint,text)'::regprocedure);
begin
  d := replace(d, $q$
  if o.onec_id is not null and o.cancelled_at is null then raise exception using errcode = '22023', message = 'del_1c'; end if;$q$, '');
  execute d;
end $do$;
