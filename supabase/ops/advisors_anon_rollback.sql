-- Откат 20261223_advisors_anon.sql: вернуть права 14 функций ровно к снимку, сделанному миграцией (ревью Дота 23.12:
-- откат не расширяет права). Снимаются все нынешние права, кроме владельца, затем выдаются ровно те, что были.
do $$
declare s record; a record; r text;
begin
  if not exists (select 1 from app_private.acl_snapshot where tag = 'advisors_anon_20261223') then
    raise exception 'snapshot advisors_anon_20261223 not found: nothing to roll back to'; end if;
  for s in select fn, acl from app_private.acl_snapshot where tag = 'advisors_anon_20261223' loop
    -- снять всё нынешнее (PUBLIC и каждую роль из текущих прав)
    execute format('revoke all on function %s from public', s.fn);
    for r in select distinct quote_ident(pg_get_userbyid(x.grantee)) from pg_proc p, aclexplode(p.proacl) x
             where p.oid = s.fn and x.grantee <> 0 and x.grantee <> p.proowner loop
      execute format('revoke all on function %s from %s', s.fn, r); end loop;
    if s.acl is null then
      execute format('grant execute on function %s to public', s.fn);   -- права по умолчанию
    else
      for a in select x.grantee, x.privilege_type from pg_proc p, aclexplode(s.acl) x where p.oid = s.fn and x.grantee <> p.proowner loop
        execute format('grant %s on function %s to %s', a.privilege_type, s.fn,
          case when a.grantee = 0 then 'public' else quote_ident(pg_get_userbyid(a.grantee)) end); end loop;
    end if;
  end loop;
  delete from app_private.acl_snapshot where tag = 'advisors_anon_20261223';
end $$;
