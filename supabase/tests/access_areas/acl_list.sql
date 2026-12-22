select string_agg(x, E'\n' order by x) from (
 select 'f '||n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||') '||coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a),'') x
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private','bank_private','backup_private','adonai_dev') and p.prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')
 union all
 select 'g '||n.nspname||'.'||c.relname||' '||coalesce((select string_agg(a::text, ',' order by a::text) from unnest(c.relacl) a),'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private','bank_private','backup_private','adonai_dev') and c.relkind in ('r','v','m','S','p')
) s;
