-- Убрать статью по договору: новые платежи снова без статьи. Ордера и статьи людей не затрагиваются.
begin;
do $do$
declare d text := pg_get_functiondef('app_private.onec_cost_refresh(integer)'::regprocedure);
begin
  execute replace(d, 'coalesce(app_private.onec_cost_contract_pick(o.onec, o.purpose), app_private.onec_cost_pick(o.onec, o.purpose))', 'app_private.onec_cost_pick(o.onec, o.purpose)');
end $do$;
drop function if exists app_private.onec_cost_contract_pick(jsonb, text);
drop table if exists app_private.onec_cost_contract;
select app_private.onec_cost_refresh(400);
commit;
