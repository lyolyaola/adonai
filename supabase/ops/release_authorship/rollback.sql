CREATE OR REPLACE FUNCTION app_private.site_releases_sync()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_base text := 'https://lyolyaola.github.io/adonai/';
  r record; j jsonb; e jsonb; v_cur int; n int := 0; v_body text; v_st int;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '20');
  select status, content into v_st, v_body from extensions.http_get(v_base || 'releases.json?t=' || extract(epoch from now())::bigint);
  if v_st = 200 then
    begin j := v_body::jsonb; exception when others then j := '[]'; end;
    for e in select * from jsonb_array_elements(case when jsonb_typeof(j) = 'array' then j else '[]' end) loop
      if (e->>'v') ~ '^\d+$' and not exists (select 1 from public.audit_log a where a.section = 'site' and a.action = 'release' and a.row_id = 'v' || (e->>'v')) then
        insert into public.audit_log(at, user_id, user_name, section, tbl, row_id, action, new_data)
        values (least(coalesce((e->>'at')::timestamptz, now()), now()), null, 'Claude', 'site', null, 'v' || (e->>'v'), 'release',
          jsonb_strip_nulls(jsonb_build_object('version', (e->>'v')::int, 'added', e->'added', 'removed', e->'removed', 'changed', e->'changed')));
        n := n + 1;
      end if;
    end loop;
  end if;
  -- a release with no notes still gets a line
  select status, content into v_st, v_body from extensions.http_get(v_base || '?t=' || extract(epoch from now())::bigint);
  if v_st = 200 then
    v_cur := nullif(substring(v_body from '\?v=(\d+)'), '')::int;
    if v_cur is not null and not exists (select 1 from public.audit_log a where a.section = 'site' and a.action = 'release' and a.row_id = 'v' || v_cur) then
      insert into public.audit_log(user_id, user_name, section, row_id, action, new_data)
      values (null, 'Claude', 'site', 'v' || v_cur, 'release', jsonb_build_object('version', v_cur, 'changed', jsonb_build_array('Обновление сайта без описания')));
      n := n + 1;
    end if;
  end if;
  return n;
exception when others then
  return -1;
end $function$

