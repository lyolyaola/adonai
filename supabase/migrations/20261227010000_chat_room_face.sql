-- Значок или фото у групп и общего чата (Оля, 27.12.2026: «чтобы у групп были какие-то значки, или тоже можно было ставить фотографию»).
-- Прежние функции чата не меняются. Видят участники переписки; меняет создатель группы и владелец (если он в группе), у общего чата — владелец.
-- Откат: supabase/ops/chat_room_face/rollback.sql
create table if not exists app_private.chat_room_face (
  room_id bigint primary key references public.chat_rooms(id) on delete cascade,
  icon text check (icon in ('people','cash','box','truck','milk','shop','factory','doc','phone','star','heart','bell')),
  img text check (length(img) <= 90000 and img ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'),
  by_user uuid,
  updated_at timestamptz not null default clock_timestamp(),
  check (num_nonnulls(icon, img) = 1)
);
alter table app_private.chat_room_face enable row level security;
revoke all on app_private.chat_room_face from public, anon, authenticated;

create or replace function app_private.chat_face_can_edit(p_room bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.chat_can_see(p_room) and exists (select 1 from public.chat_rooms r where r.id = p_room
    and (r.kind = 'all' and app_private.is_owner() or r.kind = 'group' and (r.created_by = auth.uid() or app_private.is_owner())))
$$;

-- p.have — {"<чат>": версия}: картинка, которая у браузера уже есть, второй раз не отправляется. peer — собеседник в личной переписке.
create or replace function public.chat_faces(p jsonb default '{}'::jsonb) returns json
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or app_private.my_role() is null then raise exception using errcode = '42501', message = 'no_access'; end if;
  return (select coalesce(json_agg(json_build_object('room', z.id, 'icon', z.icon, 'v', z.v, 'edit', z.edit, 'peer', z.peer,
      'img', case when z.v is distinct from p->'have'->>z.id::text then z.img end) order by z.id), '[]'::json)
    from (select r.id, f.icon, f.img, floor(extract(epoch from f.updated_at) * 1000)::bigint::text as v, app_private.chat_face_can_edit(r.id) as edit,
        case when r.kind = 'direct' then (select m.user_id from public.chat_members m where m.room_id = r.id and m.user_id <> auth.uid() limit 1) end as peer
      from public.chat_rooms r left join app_private.chat_room_face f on f.room_id = r.id where app_private.chat_can_see(r.id)) z);
end $$;

-- Ставит значок (icon) или фото (img); без обоих — убирает.
create or replace function public.chat_face_set(p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_room bigint := nullif(p->>'room', '')::bigint; v_icon text := nullif(p->>'icon', ''); v_img text := nullif(p->>'img', '');
begin
  if auth.uid() is null or not coalesce(app_private.chat_face_can_edit(v_room), false) then raise exception using errcode = '42501', message = 'no_access'; end if;
  if v_icon is null and v_img is null then delete from app_private.chat_room_face where room_id = v_room; return true; end if;
  if v_icon is not null and v_img is not null then raise exception using errcode = '22023', message = 'bad_face'; end if;
  insert into app_private.chat_room_face (room_id, icon, img, by_user) values (v_room, v_icon, v_img, auth.uid())
    on conflict (room_id) do update set icon = excluded.icon, img = excluded.img, by_user = excluded.by_user, updated_at = clock_timestamp();
  return true;
exception when check_violation then raise exception using errcode = '22023', message = 'bad_face';
end $$;

revoke all on function app_private.chat_face_can_edit(bigint), public.chat_faces(jsonb), public.chat_face_set(jsonb) from public, anon, authenticated;
grant execute on function public.chat_faces(jsonb), public.chat_face_set(jsonb) to authenticated;
