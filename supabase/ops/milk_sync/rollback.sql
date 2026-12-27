-- Откат 20261224_milk_sync.sql. Сначала вернуть сайт и отключить скрипт в Google (или удалить функцию milk-sheet), потом выполнить это.
-- Строки, уже принятые из таблицы, остаются в копии: это правильные свежие данные. Накладные сайта не затрагиваются.
-- Журнал правок таблицы не теряется: если в нём что-то есть, его таблицы остаются (закрыты от всех).
drop trigger if exists milk_overlap_sync on app_private.milk_entry;
do $$ declare d text; begin
  for d in select def from app_private.fn_snapshot where tag = 'milk_sync_20261224' loop execute d; end loop;
end $$;
drop function if exists public.milk_sync(jsonb), app_private.milk_sync_fn(jsonb), public.milk_sheet_push(text, jsonb), app_private.milk_sync_push(text, jsonb), app_private.milk_sync_load(jsonb),
  app_private.milk_sync_fail(smallint, text, text, jsonb), app_private.milk_sync_health(), app_private.milk_overlap_trg(), app_private.milk_overlap_refresh(), app_private.milk_sync_side(text, date),
  app_private.milk_sync_defaults(), app_private.milk_sync_key(jsonb, int[]), app_private.milk_sync_same(jsonb, jsonb, int[]), app_private.milk_sync_day(jsonb), app_private.milk_sync_num(jsonb);
drop table if exists app_private.milk_overlap, app_private.milk_sync, app_private.milk_sync_tab;
do $$ begin
  if to_regclass('app_private.milk_sync_run') is not null then
    if not exists (select 1 from app_private.milk_sync_run) then drop table app_private.milk_sync_change, app_private.milk_sync_run;
    else raise notice 'milk_sync_run и milk_sync_change оставлены: в них журнал загрузок'; end if;
  end if;
end $$;
delete from app_private.fn_snapshot where tag = 'milk_sync_20261224';
notify pgrst, 'reload schema';
