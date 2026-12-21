-- raw_seen: «not (r.id = any(ids))» с десятками тысяч кодов перебирает каждый с каждым и упирается во время базы
-- (21.12: заказы покупателей, 44 тыс. кодов). Меняем на поиск через хеш (not exists по unnest).
do $do$
declare s text; n int;
begin
  s := pg_get_functiondef('app_private.exchange_1c_apply_raw'::regproc);
  n := (length(s) - length(replace(s, 'and not (r.id = any(ids))', ''))) / length('and not (r.id = any(ids))');
  if n <> 3 then raise exception 'expected 3 places, found %', n; end if;
  s := replace(s, 'and not (r.id = any(ids))', 'and not exists (select 1 from unnest(ids) u(v) where u.v = r.id)');
  s := replace(s, 'r.period < b and not (r.rec = any(coalesce(ids, ''{}'')))', 'r.period < b and not exists (select 1 from unnest(coalesce(ids, ''{}'')) u(v) where u.v = r.rec)');
  execute s;
end $do$;
