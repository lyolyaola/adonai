-- Откат 20261227130000_milk_pair_stale.sql: сначала вернуть сайт, потом это. Выполнять раньше, чем ops/milk_pair/rollback.sql.
-- Отметки людей не трогает; история снятых отметок остаётся, если в ней что-то есть. После отката отметку исправленной строки снова не переставить.
do $$ declare d text; begin
  for d in select def from app_private.fn_snapshot where tag = 'milk_pair_stale_20261227' loop execute d; end loop;
end $$;
do $$ begin
  if to_regclass('app_private.milk_pair_past') is not null and not exists (select 1 from app_private.milk_pair_past) then drop table app_private.milk_pair_past;
  else raise notice 'milk_pair_past оставлена: в ней история отметок'; end if;
end $$;
delete from app_private.fn_snapshot where tag = 'milk_pair_stale_20261227';
notify pgrst, 'reload schema';
