-- Временно, до проверки прав (BUH-AUDIT-001): «Контрагенты (риски)» из v206 только у владельца, как и весь «Аудит».
-- Права людей и данные не меняются. Возврат: supabase/ops/buh_partners_guard/rollback.sql
do $guard$
declare v_oid regprocedure := to_regprocedure('public.buh_audit_partners(jsonb)'); v_def text;
begin
  if v_oid is null then raise exception 'missing buh_audit_partners'; end if;
  v_def := pg_get_functiondef(v_oid);
  if md5(v_def) <> '15169960b2b55cfbb523878fa65d30aa' then raise exception 'buh_audit_partners changed'; end if;
  insert into app_private.fn_snapshot(tag, fn, def) values ('buh_partners_guard_20261227', v_oid, v_def) on conflict (tag, fn) do nothing;
  if (length(v_def) - length(replace(v_def, E'\nbegin\n', ''))) / length(E'\nbegin\n') <> 1 then raise exception 'unexpected body'; end if;
  execute replace(v_def, E'\nbegin\n', E'\nbegin\n  if not app_private.is_owner() then\n    raise exception using errcode = ''42501'', message = ''not_allowed'';\n  end if;\n');
end $guard$;
