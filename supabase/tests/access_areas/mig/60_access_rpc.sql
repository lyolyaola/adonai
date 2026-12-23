-- Карточка прав: чтение и сохранение. Писать в user_access / user_scope можно только через access_set.
-- Правила (Дот 22.12.2026, п. 3): критичные строки и «все организации/кассы/склады» даёт только Оля;
-- администратор («Пользователи → меняет») даёт только то, что есть у него самого, не трогает себя, Олю и других администраторов.

create or replace function app_private.access_guard() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if auth.uid() is not null and coalesce(current_setting('app.access_rpc', true), '') <> 'on' then
    raise exception using errcode = '42501', message = 'use_access_card';
  end if;
  return coalesce(new, old);
end $$;
create trigger access_guard before insert or update or delete on public.user_access for each row execute function app_private.access_guard();
create trigger access_guard before insert or update or delete on public.user_scope for each row execute function app_private.access_guard();
create trigger director_ro after insert or update or delete on public.user_access for each statement execute function app_private.director_ro();
create trigger director_ro after insert or update or delete on public.user_scope for each statement execute function app_private.director_ro();

create or replace function public.access_catalog() returns jsonb language sql stable security definer set search_path to '' as $$
  select case when app_private.acc_view('sys.users') or app_private.me_active() then jsonb_build_object(
    'areas', (select jsonb_agg(jsonb_build_object('code', code, 'grp', grp, 'name', name, 'editable', editable, 'critical', critical) order by ord) from public.access_areas),
    'companies', case when app_private.acc_view('sys.users') then (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'code', c.tax_id) order by c.name), '[]')
                  from public.bank_companies c where app_private.co_ok(c.id)) else '[]' end,
    'desks', case when app_private.acc_view('sys.users') then (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name), '[]')
                  from public.cash_desks d where app_private.desk_ok(d.id)) else '[]' end,
    'warehouses', case when app_private.acc_view('sys.users') then (select coalesce(jsonb_agg(jsonb_build_object('id', w.code_1c, 'name', w.name) order by w.name), '[]')
                  from public.onec_warehouses w where app_private.wh_ok(w.code_1c)) else '[]' end,
    'owner', app_private.is_owner()) end $$;

create or replace function public.access_get(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_user uuid := nullif(p->>'user', '')::uuid; u public.app_users;
begin
  if v_user is null then v_user := auth.uid(); end if;
  if not (v_user = auth.uid() and app_private.me_active()) and not app_private.acc_view('sys.users') then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into u from public.app_users where user_id = v_user;
  if not found then raise exception using errcode = '22023', message = 'not_found'; end if;
  return jsonb_build_object('user', v_user, 'name', coalesce(nullif(u.full_name, ''), u.email), 'owner', u.role = 'owner', 'director', coalesce(u.is_director, false),
    'areas', coalesce((select jsonb_object_agg(a.area, jsonb_build_object('view', a.can_view or a.can_edit, 'edit', a.can_edit)) from public.user_access a where a.user_id = v_user), '{}'),
    'scopes', jsonb_build_object(
      'company', coalesce((select jsonb_agg(ref order by ref) from public.user_scope where user_id = v_user and kind = 'company'), '[]'),
      'desk', coalesce((select jsonb_agg(ref order by ref) from public.user_scope where user_id = v_user and kind = 'desk'), '[]'),
      'warehouse', coalesce((select jsonb_agg(ref order by ref) from public.user_scope where user_id = v_user and kind = 'warehouse'), '[]')),
    'can_change', app_private.access_can_manage(v_user));
end $$;

create or replace function app_private.access_can_manage(p_user uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select p_user is distinct from auth.uid()
     and not exists (select 1 from public.app_users u where u.user_id = p_user and u.role = 'owner')
     and (app_private.is_owner()
          or (app_private.acc_edit('sys.users')
              and not exists (select 1 from public.user_access a where a.user_id = p_user and a.area = 'sys.users' and a.can_edit))) $$;

-- p: {user, areas: {code: {view, edit}}, scopes: {company: [...], desk: [...], warehouse: [...]}}
-- Присланные строки заменяют прежние целиком. Возвращает новую карточку.
create or replace function public.access_set(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_user uuid := nullif(p->>'user', '')::uuid;
  v_owner boolean := app_private.is_owner();
  me uuid := auth.uid();
  r record; k text; x text;
  v_new jsonb := coalesce(p->'areas', '{}'::jsonb);
  v_sc jsonb := coalesce(p->'scopes', '{}'::jsonb);
  v_old jsonb; v_why text;
begin
  if v_user is null or not app_private.access_can_manage(v_user) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if not exists (select 1 from public.app_users where user_id = v_user) then raise exception using errcode = '22023', message = 'not_found'; end if;
  v_old := app_private.access_state(v_user);
  -- без ключа areas строки не трогаем (только ограничения)
  if p ? 'areas' then
  for k in select jsonb_object_keys(v_new) loop
    if not exists (select 1 from public.access_areas where code = k) then raise exception using errcode = '22023', message = 'bad_area', detail = k; end if;
  end loop;

  -- строки: сравниваем со старым состоянием, проверяем каждое изменение
  for r in
    select ar.code, ar.critical, ar.editable,
           coalesce(o.can_view or o.can_edit, false) ov, coalesce(o.can_edit, false) oe,
           coalesce((v_new->ar.code->>'view')::boolean or (v_new->ar.code->>'edit')::boolean, false) nv,
           coalesce((v_new->ar.code->>'edit')::boolean, false) and ar.editable ne
      from public.access_areas ar left join public.user_access o on o.user_id = v_user and o.area = ar.code
  loop
    if (r.ov, r.oe) is not distinct from (r.nv, r.ne) then continue; end if;
    if not v_owner then
      if r.critical then raise exception using errcode = '42501', message = 'owner_only_area', detail = r.code; end if;
      if (r.nv and not r.ov or r.ne and not r.oe) then
        if r.ne and not app_private.acc_edit(r.code) or r.nv and not app_private.acc_view(r.code) then
          raise exception using errcode = '42501', message = 'more_than_mine', detail = r.code; end if;
      end if;
    end if;
    perform set_config('app.access_rpc', 'on', true);
    if not r.nv then
      delete from public.user_access where user_id = v_user and area = r.code;
    else
      insert into public.user_access (user_id, area, can_view, can_edit, granted_by) values (v_user, r.code, true, r.ne, me)
      on conflict (user_id, area) do update set can_view = true, can_edit = excluded.can_edit, granted_by = me, granted_at = now();
    end if;
    perform set_config('app.access_rpc', '', true);
  end loop;
  end if;

  -- ограничения: организации, кассы, склады
  if p ? 'scopes' then
    for k in select unnest(array['company', 'desk', 'warehouse']) loop
      if not v_sc ? k then continue; end if;
      if jsonb_typeof(v_sc->k) <> 'array' then raise exception using errcode = '22023', message = 'bad_scope'; end if;
      for x in select jsonb_array_elements_text(v_sc->k) except select ref from public.user_scope where user_id = v_user and kind = k loop
        if x = '*' and not v_owner then raise exception using errcode = '42501', message = 'owner_only_all', detail = k; end if;
        if x <> '*' then
          if k = 'company' and not exists (select 1 from public.bank_companies where id::text = x) then raise exception using errcode = '22023', message = 'bad_company'; end if;
          if k = 'desk' and not exists (select 1 from public.cash_desks where id::text = x) then raise exception using errcode = '22023', message = 'bad_desk'; end if;
          if k = 'warehouse' and not exists (select 1 from public.onec_warehouses where code_1c = x) then raise exception using errcode = '22023', message = 'bad_warehouse'; end if;
          if not v_owner and (k = 'company' and not app_private.co_ok(x::uuid) or k = 'desk' and not app_private.desk_ok(x::uuid) or k = 'warehouse' and not app_private.wh_ok(x)) then
            raise exception using errcode = '42501', message = 'more_than_mine', detail = k || ':' || x; end if;
        end if;
        perform set_config('app.access_rpc', 'on', true);
        insert into public.user_scope (user_id, kind, ref, granted_by) values (v_user, k, x, me) on conflict do nothing;
        perform set_config('app.access_rpc', '', true);
      end loop;
      for x in select ref from public.user_scope where user_id = v_user and kind = k
               except select jsonb_array_elements_text(v_sc->k) loop
        if x = '*' and not v_owner then raise exception using errcode = '42501', message = 'owner_only_all', detail = k; end if;
        perform set_config('app.access_rpc', 'on', true);
        delete from public.user_scope where user_id = v_user and kind = k and ref = x;
        perform set_config('app.access_rpc', '', true);
      end loop;
    end loop;
  end if;
  -- Дот 22.12, аудит 06efaf2: проверяем итог целиком (журнал × организация × касса × склад), а не только изменённые галочки
  if not v_owner then
    v_why := app_private.access_final_check(v_user, auth.uid(), v_old);
    if v_why is not null then raise exception using errcode = '42501', message = split_part(v_why, ':', 1), detail = v_why; end if;
  end if;
  return public.access_get(jsonb_build_object('user', v_user));
end $$;

-- состояние карточки: {areas: {code: 'v'|'e'}, company: [...], desk: [...], warehouse: [...]}
create or replace function app_private.access_state(p_user uuid) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'areas', coalesce((select jsonb_object_agg(a.area, case when a.can_edit and r.editable then 'e' else 'v' end)
                         from public.user_access a join public.access_areas r on r.code = a.area where a.user_id = p_user and (a.can_view or a.can_edit)), '{}'),
    'company', coalesce((select jsonb_agg(ref order by ref) from public.user_scope where user_id = p_user and kind = 'company'), '[]'),
    'desk', coalesce((select jsonb_agg(ref order by ref) from public.user_scope where user_id = p_user and kind = 'desk'), '[]'),
    'warehouse', coalesce((select jsonb_agg(ref order by ref) from public.user_scope where user_id = p_user and kind = 'warehouse'), '[]')) $$;

-- null — можно; иначе причина. Не владелец:
--  1) только сужение (ничего не добавилось ни в строках, ни в организациях, кассах, складах) — можно всегда;
--  2) область (организации, кассы, склады) человека с критичной строкой меняет только владелец;
--  3) иначе итог целиком не шире своего: каждая строка человека есть у меня того же уровня, его организации, кассы и склады — среди моих.
create or replace function app_private.access_final_check(p_user uuid, p_me uuid, p_old jsonb) returns text language plpgsql stable security definer set search_path to '' as $$
declare n jsonb := app_private.access_state(p_user); m jsonb := app_private.access_state(p_me); k text; v text; narrowing boolean := true; x text;
begin
  for k, v in select key, value #>> '{}' from jsonb_each(n->'areas') loop
    if not (p_old->'areas' ? k) or (v = 'e' and p_old->'areas'->>k = 'v') then narrowing := false; end if;
  end loop;
  foreach k in array array['company', 'desk', 'warehouse'] loop
    for x in select jsonb_array_elements_text(n->k) loop
      if not (p_old->k @> to_jsonb(x)) and not (p_old->k @> '"*"') then narrowing := false; end if;
    end loop;
  end loop;
  if narrowing then return null; end if;
  if (n->'company' is distinct from p_old->'company' or n->'desk' is distinct from p_old->'desk' or n->'warehouse' is distinct from p_old->'warehouse')
     and exists (select 1 from public.access_areas r where r.critical and (n->'areas' ? r.code or p_old->'areas' ? r.code)) then
    return 'owner_only_area:scope_of_critical';
  end if;
  for k, v in select key, value #>> '{}' from jsonb_each(n->'areas') loop
    if not (m->'areas' ? k) or (v = 'e' and m->'areas'->>k <> 'e') then return 'more_than_mine:' || k; end if;
  end loop;
  foreach k in array array['company', 'desk', 'warehouse'] loop
    if m->k @> '"*"' then continue; end if;
    for x in select jsonb_array_elements_text(n->k) loop
      if not (m->k @> to_jsonb(x)) then return 'more_than_mine:' || k || ':' || x; end if;
    end loop;
  end loop;
  return null;
end $$;
revoke all on function app_private.access_state(uuid), app_private.access_final_check(uuid, uuid, jsonb) from public, anon, authenticated;

revoke all on function public.access_catalog(), public.access_get(jsonb), public.access_set(jsonb), app_private.access_can_manage(uuid), app_private.access_guard() from public, anon;
grant execute on function public.access_catalog(), public.access_get(jsonb), public.access_set(jsonb) to authenticated;
