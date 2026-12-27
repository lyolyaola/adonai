-- Касса: ордер, который пришёл из один-эс, с сайта не удаляется (решение Оли 27.12.2026): иначе он пропадёт из остатка, а обмен вернёт его при первой правке в один-эс.
-- Удаляют такой ордер в один-эс, на сайт это приходит обменом. Повтор безопасен. Откат: supabase/ops/cash_keep_1c/rollback.sql
do $do$
declare d text := pg_get_functiondef('app_private.cash_op_cancel_gl(bigint,text)'::regprocedure);
  a text := $q$  select * into o from public.cash_ops where id = p_id;$q$;
  b text := $q$  select * into o from public.cash_ops where id = p_id;
  if o.onec_id is not null and o.cancelled_at is null then raise exception using errcode = '22023', message = 'del_1c'; end if;$q$;
begin
  if position(b in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'cash_keep_1c: место не найдено'; end if;
  execute replace(d, a, b);
end $do$;
