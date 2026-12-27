-- ВРЕМЕННО: «Аудит бухгалтерии» только для владельца. Прав людей, данных и сайта не меняет: в начало четырёх функций добавляется одна строка.
-- Остальные видят на странице «Нет доступа к разделу». Вернуть: open.sql. Исправление 20261227160000_buh_audit_scope снимает замок само.
-- Кабинет ДПС (функция dps-ecabinet) закрывать отдельно: в ней canView и canManage = Boolean(isOwner); вернуть — выложить прежнюю из main.
do $$
declare f regprocedure; d text; g constant text := E'\n  if not app_private.is_owner() then raise exception ''not_allowed''; end if;  -- buh_audit_close';
begin
  foreach f in array array['public.buh_audit_overview(jsonb)','public.buh_audit_run_save(jsonb)','public.tax_dps_check_save(jsonb)','public.dps_ecabinet_data(jsonb)']::regprocedure[] loop
    d := pg_get_functiondef(f);
    continue when position('-- buh_audit_close' in d) > 0;
    if d !~ '\nbegin\n' then raise exception 'не нашла начало функции %', f; end if;
    execute regexp_replace(d, '\nbegin\n', E'\nbegin' || g || E'\n');   -- только первое вхождение
  end loop;
end $$;
