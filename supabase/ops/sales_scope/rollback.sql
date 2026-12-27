-- Откат 20261227170000_sales_scope.sql: сначала сайт, потом это. Функции возвращаются точно такими, как стояли до миграции
-- (в рабочей базе «Мотивация продаж» — с защитой Дота «только владелец»). Правила мотивации и журнал не трогает; кэш остатков пересобирается.
do $$ declare d text; begin
  for d in select def from app_private.fn_snapshot where tag = 'sales_scope_20261227' loop execute d; end loop;
end $$;
select app_private.stock_cache_rebuild();
do $$ begin
  if exists (select 1 from pg_attribute where attrelid = 'app_private.goods_stock_cache'::regclass and attname = 'org' and not attisdropped) then
    alter table app_private.goods_stock_cache drop constraint goods_stock_cache_pkey, drop column org, add primary key (goods_id, wh_code);
  end if;
end $$;
drop function if exists app_private.sales_motivation_gate(), app_private.sales_pay_ok(), app_private.person_agent_codes(bigint), app_private.sales_rule_num(jsonb, text, numeric, numeric);
delete from app_private.fn_snapshot where tag = 'sales_scope_20261227';
notify pgrst, 'reload schema';
