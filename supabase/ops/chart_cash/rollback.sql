-- Возврат app_chart_query, как до 20261231_chart_cash: касса в графиках и Donai снова будет отвечать отказом. Данных не касается.
begin;
do $$ declare r record; begin
  if not exists (select 1 from app_private.fn_snapshot where tag = 'chart_cash_20261228') then raise exception 'нет снимка'; end if;
  for r in select def from app_private.fn_snapshot where tag = 'chart_cash_20261228' loop execute r.def; end loop;
end $$;
drop function app_private.chart_cash_rows(date, date);
delete from app_private.fn_snapshot where tag = 'chart_cash_20261228';
notify pgrst, 'reload schema';
commit;
