-- Откат STAFF-SHEET-REFRESH: прежняя staff_sheet_put, без сохранённых копий. Данные в app_private.staff_sheet не трогает.
begin;
drop function if exists app_private.staff_sheet_restore(date);
-- Перенос одного месяца таблицы целиком: {month, read_at, rows: [[место, отдел, ФИО, должность, единица, отметки, id карточки?], …]}.
-- Отметки строкой, один знак на день: «.» нет, 0–9, A = 10 … Z = 35, «½» = 0,5.
create or replace function app_private.staff_sheet_put(p jsonb) returns int language plpgsql set search_path to '' as $$
declare v_month date := (p ->> 'month')::date; n int;
begin
  delete from app_private.staff_sheet where month = v_month;
  insert into app_private.staff_sheet(month, line, place, dept, full_name, position, unit, marks, employee_id, read_at)
  select v_month, t.ord::int, btrim(t.r ->> 0), t.r ->> 1, btrim(t.r ->> 2), btrim(t.r ->> 3), t.r ->> 4,
         case when t.r ->> 4 = 'none' then '{}'::numeric[] else (
           select array_agg(case when c = '.' then null when c = '½' then 0.5 when c ~ '[0-9]' then c::numeric else ascii(c) - 55 end order by i)
           from regexp_split_to_table(t.r ->> 5, '') with ordinality x(c, i)) end,
         coalesce((t.r ->> 6)::bigint, (select min(e.id) from public.employees e where app_private.firm_name_key(e.full_name) = app_private.firm_name_key(t.r ->> 2) having count(*) = 1)),
         coalesce((p ->> 'read_at')::timestamptz, now())
  from jsonb_array_elements(p -> 'rows') with ordinality t(r, ord);
  get diagnostics n = row_count; return n;
end $$;

drop function if exists app_private.staff_sheet_save(date);
drop table if exists app_private.staff_sheet_backup;
commit;
