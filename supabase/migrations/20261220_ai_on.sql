-- v109 (Оля, 20.12.2026: «Да, включаем»): ИИ-помощник снова включён, встроен в чат сотрудников, замечания и заявки.

-- 1. Справочник контрагентов: вид работал от имени владельца базы и отдавал список любому вошедшему,
--    в обход прав по разделам и кода с телефона. Теперь только тем, у кого открыт банк, платежи, касса или заявки.
create or replace view public.site_counterparties as
 select c.id, c.code, c.name, c.kind, c.company_id, c.note, c.names, c.first_op, c.last_op,
    (select count(*) from public.counterparty_accounts a where a.counterparty_id = c.id) as accounts,
    coalesce(s.ops, 0::bigint) as ops, coalesce(s.income, 0::numeric) as income, coalesce(s.expense, 0::numeric) as expense,
    s.companies, c.parent_id, pc.name as parent_name,
    (select count(*) from public.counterparties ch where ch.parent_id = c.id) as children,
    c.shop_no, c.automated, c.point_id, cp.city as point_city, c.no_1c
   from public.counterparties c
     left join public.counterparties pc on pc.id = c.parent_id
     left join public.cash_points cp on cp.id = c.point_id
     left join lateral (select count(*) as ops,
            sum(case when t.direction = 'C' then t.amount_uah else 0::numeric end) as income,
            sum(case when t.direction = 'D' then t.amount_uah else 0::numeric end) as expense,
            array_agg(distinct t.owner_tax_id) as companies
           from public.bank_transactions t where t.counterparty_id = c.id) s on true
  where (select app_private.has_section('bank')) or (select app_private.has_section('payments'))
     or (select app_private.has_section('cash')) or (select app_private.has_section('requests'));

-- 2. Чат сотрудников: ответы помощника.
alter table public.chat_msgs add column if not exists ai boolean not null default false;

create or replace function app_private.chat_thread(p jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare v_room bigint := nullif(p->>'room', '')::bigint; v_after bigint := coalesce(nullif(p->>'after', '')::bigint, 0); v json; v_last bigint; r public.chat_rooms;
begin
  if auth.uid() is null or not app_private.chat_can_see(v_room) then raise exception using errcode = '42501', message = 'no_access'; end if;
  select * into r from public.chat_rooms where id = v_room;
  select coalesce(json_agg(row_to_json(m) order by m.id), '[]'::json), max(m.id) into v, v_last from (
    select * from (select id, author_id, author_name, kind, text, file_path, file_name, file_size, file_mime, duration, created_at, ai
      from public.chat_msgs where room_id = v_room and id > v_after order by id desc limit 200) z order by id) m;
  if v_last is not null and (r.kind = 'all' or exists (select 1 from public.chat_members where room_id = v_room and user_id = auth.uid())) then
    insert into public.chat_reads (room_id, user_id, last_id) values (v_room, auth.uid(), v_last)
      on conflict (room_id, user_id) do update set last_id = greatest(public.chat_reads.last_id, excluded.last_id);
  end if;
  return json_build_object('msgs', v, 'title', app_private.chat_title(r), 'kind', r.kind, 'can_write', app_private.chat_can_write(v_room),
    'members', (select coalesce(json_agg(coalesce(nullif(u.full_name, ''), u.email) order by u.full_name), '[]'::json)
                from public.chat_members m join public.app_users u on u.user_id = m.user_id where m.room_id = v_room));
end $$;

-- Which data sections the assistant may use in a room: only those that EVERY person who reads the room has open
-- (the answer is seen by all of them). Owner, admins and directors have all sections.
create or replace function public.chat_ai_scope(p_room bigint, p_caller uuid) returns json
language sql stable security definer set search_path = '' as $$
  with r as (select * from public.chat_rooms where id = p_room),
  readers as (
    select u.* from public.app_users u, r
    where u.status = 'active' and (r.kind = 'all' or u.role = 'owner'
      or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = u.user_id))),
  secs as (
    select case when u.role = 'owner' or u.is_admin or u.is_director then null else coalesce(u.sections, '{}') end s from readers u)
  select json_build_object(
    'ok', exists (select 1 from r, public.app_users u where u.user_id = p_caller and u.status = 'active'
                    and (r.kind = 'all' or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = p_caller))),
    'kind', (select kind from r),
    'readers', (select count(*) from readers),
    'all_sections', not exists (select 1 from secs where s is not null),
    'sections', (select coalesce(json_agg(x), '[]'::json) from (
        select distinct unnest(s) x from secs where s is not null) z
        where not exists (select 1 from secs where s is not null and not (z.x = any(s)))))
$$;

-- Saves the assistant's answer in a room. Only the Edge Function `ai` (service key) calls it, right after the caller asked.
create or replace function public.chat_ai_msg(p jsonb) returns json
language plpgsql security definer set search_path = '' as $$
declare v_room bigint := nullif(p->>'room', '')::bigint; v_caller uuid := nullif(p->>'caller', '')::uuid;
  v_text text := left(btrim(coalesce(p->>'text', '')), 4000); m public.chat_msgs;
begin
  if v_text = '' then raise exception using errcode = '22023', message = 'text_required'; end if;
  if not exists (select 1 from public.chat_rooms r join public.app_users u on u.user_id = v_caller and u.status = 'active'
                 where r.id = v_room and (r.kind = 'all' or exists (select 1 from public.chat_members cm where cm.room_id = r.id and cm.user_id = v_caller))) then
    raise exception using errcode = '42501', message = 'no_access'; end if;
  insert into public.chat_msgs (room_id, author_id, author_name, kind, text, ai)
  values (v_room, v_caller, 'ИИ-помощник', 'text', v_text, true) returning * into m;
  update public.chat_rooms set last_msg_id = m.id, last_msg_at = m.created_at where id = v_room;
  return row_to_json(m);
end $$;

revoke all on function public.chat_ai_scope(bigint, uuid), public.chat_ai_msg(jsonb) from public, anon, authenticated;
grant execute on function public.chat_ai_scope(bigint, uuid), public.chat_ai_msg(jsonb) to service_role;
