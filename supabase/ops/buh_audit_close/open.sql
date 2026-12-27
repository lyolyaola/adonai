-- Снять временный замок close.sql: функции становятся точно такими, как были до него.
do $$
declare f regprocedure; d text; g constant text := E'\n  if not app_private.is_owner() then raise exception ''not_allowed''; end if;  -- buh_audit_close';
begin
  foreach f in array array['public.buh_audit_overview(jsonb)','public.buh_audit_run_save(jsonb)','public.tax_dps_check_save(jsonb)','public.dps_ecabinet_data(jsonb)']::regprocedure[] loop
    d := pg_get_functiondef(f);
    if position(g in d) > 0 then execute replace(d, g, ''); end if;
  end loop;
end $$;
