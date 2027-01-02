-- Откат 20270102220000_onec_cost_item.sql. Ордера и статьи людей не затрагиваются: подсказки из один-эс лежат отдельно.
begin;
select cron.unschedule('adonai-onec-cost') where exists (select 1 from cron.job where jobname = 'adonai-onec-cost');
do $do$
declare fn regprocedure := 'app_private.report_costs(jsonb)'::regprocedure; d text;
  b text := E'  -- COSTS-1C: своей статьи и правила нет — берём статью из один-эс\n  update pg_temp.rc_docs r set item_id = z.item_id from app_private.cash_onec_item z, public.expense_items i\n    where r.src = ''cash'' and r.item_id is null and z.op_id = r.op_id and i.id = z.item_id and i.active;\n';
begin
  d := pg_get_functiondef(fn);
  if position('COSTS-1C' in d) = 0 then return; end if;
  if (length(d) - length(replace(d, b, ''))) / length(b) <> 1 then raise exception 'onec_cost_item: вставка в report_costs изменена, откатывать руками'; end if;
  execute replace(d, b, '');
end $do$;
drop function if exists app_private.onec_cost_refresh(integer);
drop function if exists app_private.onec_cost_pick(jsonb, text);
drop table if exists app_private.cash_onec_item, app_private.onec_cost_map, app_private.onec_cost_from;
commit;
