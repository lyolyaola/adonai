-- Убрать статью по пометке. Ордера, статьи людей и подсказки, поставленные разбором, остаются.
begin;
delete from public.bank_tx_items where not manual and set_by_name = 'Пометка один-эс';
do $do$
declare d text := pg_get_functiondef('app_private.report_costs(jsonb)'::regprocedure);
begin
  execute replace(d, '(select zm.item_id from app_private.cash_onec_item zm join public.expense_items im on im.id = zm.item_id and im.active where zm.op_id = o.id and zm.mark), ', '');
end $do$;
delete from app_private.cash_onec_item where mark;
-- ручные подсказки по-прежнему защищены: столбец manual остаётся
create or replace function app_private.onec_cost_refresh(p_days integer default 45) returns integer
language plpgsql security definer set search_path to '' as $function$
declare v_from timestamptz := greatest((select f.d::timestamp from app_private.onec_cost_from f), (now() at time zone 'Europe/Kyiv')::date - make_interval(days => p_days)) at time zone 'Europe/Kyiv'; n integer; k integer;
begin
  create temp table if not exists oci (op_id bigint primary key, item_id smallint) on commit drop;
  truncate pg_temp.oci;
  insert into pg_temp.oci
  select o.id, coalesce(app_private.onec_cost_contract_pick(o.onec, o.purpose), app_private.onec_cost_pick(o.onec, o.purpose)) from public.cash_ops o
  where o.op_at >= v_from and o.direction = 'out' and o.kind in ('supplier', 'other_out') and o.item_id is null and o.cancelled_at is null and o.onec is not null;
  delete from app_private.cash_onec_item c using pg_temp.oci t where t.op_id = c.op_id and t.item_id is null and not c.manual;
  get diagnostics k = row_count;
  insert into app_private.cash_onec_item as c (op_id, item_id) select t.op_id, t.item_id from pg_temp.oci t where t.item_id is not null
  on conflict (op_id) do update set item_id = excluded.item_id, at = now() where not c.manual and c.item_id <> excluded.item_id;
  get diagnostics n = row_count;
  return n + k;
end $function$;
drop function if exists app_private.onec_cost_bank(integer);
drop function if exists app_private.onec_cost_mark_pick(text, text);
drop table if exists app_private.onec_cost_mark;
alter table app_private.cash_onec_item drop column if exists mark;
select app_private.onec_cost_refresh();
commit;
