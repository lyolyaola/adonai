-- STAFF-SHEET-REFRESH: еженедельный перенос таблицы табеля в app_private.staff_sheet.
-- Перед заменой месяца прежние строки сохраняются, отметки проверяются, а контрольная сумма ловит ошибку при переносе текста запроса.
begin;

create table if not exists app_private.staff_sheet_backup (
  id bigint generated always as identity primary key,
  month date not null,
  saved_at timestamptz not null default now(),
  rows jsonb not null
);
alter table app_private.staff_sheet_backup enable row level security;
revoke all on app_private.staff_sheet_backup from public, anon, authenticated;

create or replace function app_private.staff_sheet_save(p_month date) returns void language sql set search_path to '' as $$
  insert into app_private.staff_sheet_backup(month, rows)
  select p_month, jsonb_agg(to_jsonb(s) order by s.line) from app_private.staff_sheet s where s.month = p_month having count(*) > 0 $$;

-- Перенос одного месяца таблицы целиком: {month, read_at, check?, rows: [[место, отдел, ФИО, должность, единица, отметки, id карточки?], …]}.
-- Отметки строкой, один знак на день: «.» нет, 0–9, A = 10 … Z = 35, «½» = 0,5. check = md5 строк «поле|поле|…», соединённых переводом строки.
create or replace function app_private.staff_sheet_put(p jsonb) returns int language plpgsql set search_path to '' as $$
declare v_month date := (p ->> 'month')::date; v_read timestamptz := coalesce((p ->> 'read_at')::timestamptz, now()); v_days int; v_sum text; n int;
begin
  v_days := extract(day from (v_month + interval '1 month' - interval '1 day'))::int;
  if coalesce(jsonb_array_length(p -> 'rows'), 0) = 0 then raise exception 'staff_sheet: нет строк' using errcode = '22023'; end if;
  if p ? 'check' then
    select md5(string_agg((select string_agg(x.v, '|' order by x.i) from jsonb_array_elements_text(t.r) with ordinality x(v, i)), chr(10) order by t.ord)) into v_sum
    from jsonb_array_elements(p -> 'rows') with ordinality t(r, ord);
    if v_sum is distinct from p ->> 'check' then raise exception 'staff_sheet: контрольная сумма не сошлась' using errcode = '22023'; end if;
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'rows') t(r) where t.r ->> 4 <> 'none' and (char_length(t.r ->> 5) <> v_days or t.r ->> 5 !~ '^[.0-9A-Z½]+$')) then
    raise exception 'staff_sheet: отметок не столько, сколько дней в месяце' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p -> 'rows') t(r) where t.r ->> 4 <> 'none' and v_month + char_length(rtrim(t.r ->> 5, '.')) - 1 > (v_read at time zone 'Europe/Kyiv')::date) then
    raise exception 'staff_sheet: отметки на будущие дни' using errcode = '22023'; end if;
  perform app_private.staff_sheet_save(v_month);
  delete from app_private.staff_sheet where month = v_month;
  insert into app_private.staff_sheet(month, line, place, dept, full_name, position, unit, marks, employee_id, read_at)
  select v_month, t.ord::int, btrim(t.r ->> 0), t.r ->> 1, btrim(t.r ->> 2), btrim(t.r ->> 3), t.r ->> 4,
         case when t.r ->> 4 = 'none' then '{}'::numeric[] else (
           select array_agg(case when c = '.' then null when c = '½' then 0.5 when c ~ '[0-9]' then c::numeric else ascii(c) - 55 end order by i)
           from regexp_split_to_table(t.r ->> 5, '') with ordinality x(c, i)) end,
         coalesce((t.r ->> 6)::bigint, (select min(e.id) from public.employees e where app_private.firm_name_key(e.full_name) = app_private.firm_name_key(t.r ->> 2) having count(*) = 1)),
         v_read
  from jsonb_array_elements(p -> 'rows') with ordinality t(r, ord);
  get diagnostics n = row_count; return n;
end $$;

-- Вернуть месяц таким, каким он был до последнего переноса
create or replace function app_private.staff_sheet_restore(p_month date) returns int language plpgsql set search_path to '' as $$
declare v_id bigint; v_rows jsonb; n int;
begin
  select b.id, b.rows into v_id, v_rows from app_private.staff_sheet_backup b where b.month = p_month order by b.id desc limit 1;
  if v_id is null then raise exception 'staff_sheet: сохранённой копии месяца нет' using errcode = '22023'; end if;
  delete from app_private.staff_sheet where month = p_month;
  insert into app_private.staff_sheet select r.* from jsonb_populate_recordset(null::app_private.staff_sheet, v_rows) r;
  get diagnostics n = row_count;
  delete from app_private.staff_sheet_backup where id = v_id;
  return n;
end $$;
revoke all on function app_private.staff_sheet_save(date), app_private.staff_sheet_put(jsonb), app_private.staff_sheet_restore(date) from public, anon, authenticated;

commit;
