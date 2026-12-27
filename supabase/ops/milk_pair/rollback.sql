-- Откат 20261227100000_milk_pair.sql: сначала вернуть сайт, потом это. Решения людей (milk_pair) остаются, закрыты от всех; накладные и таблица не затрагиваются.
-- Внимание: после отката две разные поставки одного поставщика за день снова сливаются в одну, если одна в таблице, а другая на сайте.
do $$ declare d text; begin
  for d in select def from app_private.fn_snapshot where tag = 'milk_pair_20261227' loop execute d; end loop;
end $$;
drop function if exists app_private.milk_pair_set(jsonb), app_private.milk_pair_key(smallint, date, jsonb);
do $$ begin
  if to_regclass('app_private.milk_pair') is not null and not exists (select 1 from app_private.milk_pair) then drop table app_private.milk_pair;
  else raise notice 'milk_pair оставлена: в ней решения людей'; end if;
end $$;
delete from app_private.fn_snapshot where tag = 'milk_pair_20261227';
select app_private.milk_overlap_refresh();
notify pgrst, 'reload schema';
