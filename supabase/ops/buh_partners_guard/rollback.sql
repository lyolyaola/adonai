-- вернуть buh_audit_partners, как в v206 (снимает временную защиту; только по слову Оли)
do $$ declare d text; begin
  select def into d from app_private.fn_snapshot where tag = 'buh_partners_guard_20261227';
  if d is null then raise exception 'no snapshot'; end if;
  execute d;
end $$;
