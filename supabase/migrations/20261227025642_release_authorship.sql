-- Only future automatic release journal entries. Frozen historical records remain unchanged.
CREATE OR REPLACE FUNCTION app_private.site_releases_sync()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_base text := 'https://lyolyaola.github.io/adonai/';
  j jsonb; e jsonb; v_cur int; n int := 0; v_body text; v_st int;
  v_author text; v_commit text;
begin
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '20');
  select status, content into v_st, v_body from extensions.http_get(v_base || 'releases.json?t=' || extract(epoch from now())::bigint);
  if v_st = 200 then
    begin j := v_body::jsonb; exception when others then j := '[]'; end;
    for e in select * from jsonb_array_elements(case when jsonb_typeof(j) = 'array' then j else '[]' end) loop
      if (e->>'v') ~ '^[0-9]+$' and not exists (select 1 from public.audit_log a where a.section = 'site' and a.action = 'release' and a.row_id = 'v' || (e->>'v')) then
        v_author := case when e->>'author' in ('Дот','Claude','Gemini','Antigravity') then e->>'author' else 'Автор не указан' end;
        v_commit := case when (e->>'author_commit') ~ '^[0-9a-f]{7,40}$' then e->>'author_commit' else null end;
        insert into public.audit_log(at, user_id, user_name, section, tbl, row_id, action, new_data)
        values (least(coalesce((e->>'at')::timestamptz, now()), now()), null, v_author, 'site', null, 'v' || (e->>'v'), 'release',
          jsonb_strip_nulls(jsonb_build_object('version', (e->>'v')::int, 'added', e->'added', 'removed', e->'removed', 'changed', e->'changed', 'author', v_author, 'author_commit',v_commit)));
        n := n + 1;
      end if;
    end loop;
  end if;
  -- Unattributed fallback must never pretend to know who published it.
  select status, content into v_st, v_body from extensions.http_get(v_base || '?t=' || extract(epoch from now())::bigint);
  if v_st = 200 then
    v_cur := nullif(substring(v_body from '[?]v=([0-9]+)'), '')::int;
    if v_cur is not null and not exists (select 1 from public.audit_log a where a.section = 'site' and a.action = 'release' and a.row_id = 'v' || v_cur) then
      insert into public.audit_log(user_id, user_name, section, row_id, action, new_data)
      values (null, 'Автор не указан', 'site', 'v' || v_cur, 'release', jsonb_build_object('version', v_cur, 'changed', jsonb_build_array('Обновление сайта без описания')));
      n := n + 1;
    end if;
  end if;
  return n;
exception when others then
  return -1;
end $function$;
