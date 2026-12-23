-- Откат 20261223_milk_check_state.sql (ветка claude/access-milk). Делать ДО отката прав.
-- Возвращает тела milk_check_fn и milk_check_refresh ровно из снимка, сделанного миграцией (то есть версию миграции прав),
-- и убирает состояние сверки. Права на функции не меняются (CREATE OR REPLACE их сохраняет).
do $$ declare s record; begin
  if (select count(*) from app_private.fn_snapshot where tag = 'milk_check_state_20261223') <> 2 then
    raise exception 'snapshot milk_check_state_20261223 not found: nothing to roll back to'; end if;
  for s in select def from app_private.fn_snapshot where tag = 'milk_check_state_20261223' loop execute s.def; end loop;
  delete from app_private.fn_snapshot where tag = 'milk_check_state_20261223';
end $$;
drop function if exists app_private.milk_check_health();
drop table if exists app_private.milk_check_state;
-- Таблица снимков создана этой миграцией: если других снимков в ней нет, убрать и её (откат совпадает с базой до миграции).
do $$ begin
  if to_regclass('app_private.fn_snapshot') is not null and not exists (select 1 from app_private.fn_snapshot) then
    drop table app_private.fn_snapshot; end if;
end $$;
