-- Возврат app_chart_query, как до 20261231_cash_z_company (v226): касса без отбора по организации. Данных не касается.
begin;
do $$ declare r record; begin
  if not exists (select 1 from app_private.fn_snapshot where tag = 'cash_company_20261228') then raise exception 'нет снимка'; end if;
  for r in select def from app_private.fn_snapshot where tag = 'cash_company_20261228' loop execute r.def; end loop;
end $$;
drop function app_private.cash_chart_rows_co(date, date, text);
delete from app_private.fn_snapshot where tag = 'cash_company_20261228';
notify pgrst, 'reload schema';
commit;
