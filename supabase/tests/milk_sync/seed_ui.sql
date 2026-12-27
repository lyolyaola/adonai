-- Для проверки в браузере: копия уже один раз загружена из «таблицы» (те же строки и одна новая за вчера).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1"}', false), set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
select app_private.milk_sync_fn('{"action":"key"}') ->> 'file';
with s as (
  select rn, cells from app_private.milk_source where tab = 0
  union all select 82, jsonb_set(jsonb_set(jsonb_set(cells, '{1}', to_jsonb((now() at time zone 'Europe/Kyiv')::date - 1 - date '1899-12-30')), '{5}', '1082'), '{15}', '10820') from app_private.milk_source where tab = 0 and rn = 81
  union all select 83, jsonb_set(jsonb_set(jsonb_set(jsonb_set(cells, '{1}', to_jsonb((now() at time zone 'Europe/Kyiv')::date - 1 - date '1899-12-30')), '{2}', '"Ферма"'), '{5}', '1081'), '{15}', '10810') from app_private.milk_source where tab = 0 and rn = 81)
select app_private.milk_sync_load(jsonb_build_object('gid', 1000, 'cols', (select to_jsonb(cols) from app_private.milk_sync_tab where tab = 0), 'rows', 83, 'digest', 'a',
  'kg', (select sum((cells ->> 5)::numeric) from s where rn > 1), 'data', (select jsonb_agg(jsonb_build_array(rn, 0) || (select jsonb_agg(cells -> g) from generate_series(0, 15) g) order by rn) from s)));
