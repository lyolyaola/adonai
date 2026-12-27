-- Уже применена в рабочей базе 27.12.2026 (Дот), повторно не запускать: здесь для копий и стенда.
-- BUH-AUDIT-001: temporary owner-only protection expressly approved by the owner 27.12.2026.
-- Only the two audit RPCs; preserve all existing calculations, grants and other modules.
do $guard$
declare x record; f regprocedure; d text; nd text;
begin
  for x in select * from (values
    ('public.buh_audit_overview(jsonb)', '121e7b6691f956fa089751e942d8b0ae', $a$if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal','salary.sheet'])) then$a$),
    ('public.buh_audit_run_save(jsonb)', 'f160697d4af7b3591158ce9fc7648faf', $a$if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports'])) then$a$)
  ) as r(signature, old_hash, old_guard) loop
    f := to_regprocedure(x.signature);
    if f is null then raise exception 'missing function: %', x.signature; end if;
    d := pg_get_functiondef(f);
    if md5(d) <> x.old_hash or (length(d)-length(replace(d,x.old_guard,'')))/length(x.old_guard) <> 1 then
      raise exception 'unexpected definition: %', x.signature;
    end if;
    insert into app_private.fn_snapshot(tag,fn,def) values('dot_buh_owner_guard_20261227',f,d) on conflict(tag,fn) do nothing;
    nd := replace(d,x.old_guard,'if not app_private.is_owner() then');
    execute nd;
    if md5(pg_get_functiondef(f)) <> md5(nd) then raise exception 'guard verification failed: %',x.signature; end if;
  end loop;
end $guard$;
