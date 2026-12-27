-- Уже применена в рабочей базе 27.12.2026 (Дот), повторно не запускать: здесь для копий и стенда.
-- Temporary owner-only protection of the DPS cabinet, approved by the owner on 27.12.2026.
do $guard$
declare f regprocedure := to_regprocedure('public.dps_ecabinet_data(jsonb)'); d text; nd text; g text := $old$if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal'])) then$old$;
begin
  if f is null then raise exception 'missing dps_ecabinet_data'; end if;
  d := pg_get_functiondef(f);
  if md5(d) <> '39f17ab24970c4129e48ed8ff665d56c' or (length(d)-length(replace(d,g,'')))/length(g) <> 1 then raise exception 'unexpected definition'; end if;
  insert into app_private.fn_snapshot(tag,fn,def) values('dot_dps_owner_guard_20261227',f,d) on conflict(tag,fn) do nothing;
  nd := replace(d,g,'if not app_private.is_owner() then');
  execute nd;
  if md5(pg_get_functiondef(f)) <> md5(nd) then raise exception 'guard verification failed'; end if;
end $guard$;
