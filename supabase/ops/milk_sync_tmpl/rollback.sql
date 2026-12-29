do $do$
declare d text := pg_get_functiondef('app_private.milk_sync_load(jsonb)'::regprocedure); a text := 'with tmpl as materialized (  --'; b text := 'with tmpl as (  --';
begin
  if position(b in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'milk_sync_load: место правки не найдено'; end if;
  execute replace(d, a, b);
end $do$;
