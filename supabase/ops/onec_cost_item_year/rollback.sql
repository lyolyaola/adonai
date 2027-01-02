-- Вернуть январь–ноябрь 2026 как было: статья из один-эс снова действует только с 28 декабря. Ордера и статьи людей не затрагиваются.
begin;
update app_private.onec_cost_from set d = '2026-12-28' where one;
delete from app_private.cash_onec_item z using public.cash_ops o where o.id = z.op_id and (o.op_at at time zone 'Europe/Kyiv')::date < '2026-12-28';
commit;
