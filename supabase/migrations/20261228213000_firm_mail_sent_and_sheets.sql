-- FIRM-MAIL-004: папка «Отправленные» (только чтение), разбор Excel-вложений заказов/возвратов и заметки/реакции сотрудников по письмам.
begin;

alter table app_private.mail_settings
  add column if not exists sent_uidvalidity bigint,
  add column if not exists sent_last_uid bigint not null default 0;

alter table app_private.mail_msgs
  add column if not exists is_out boolean not null default false,
  add column if not exists parsed_sheets jsonb,
  add column if not exists status text not null default 'new' check (status in ('new', 'in_progress', 'ordered', 'replied', 'done')),
  add column if not exists status_by uuid,
  add column if not exists status_at timestamptz,
  add column if not exists order_ids bigint[] not null default '{}';

create index if not exists mail_msgs_out_at on app_private.mail_msgs (is_out, at desc, id desc);
create index if not exists mail_msgs_need_sheets on app_private.mail_msgs (at desc)
  where not is_out and kind in ('order', 'ret') and parsed_sheets is null;

create table if not exists app_private.mail_notes (
  id bigint generated always as identity primary key,
  msg_id bigint not null references app_private.mail_msgs(id) on delete cascade,
  user_id uuid,
  user_name text not null default '',
  kind text not null default 'note' check (kind in ('note', 'auto_order', 'status')),
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists mail_notes_msg on app_private.mail_notes (msg_id, created_at desc);
alter table app_private.mail_notes enable row level security;
revoke all on app_private.mail_notes from public, anon, authenticated;

-- Пересчёт вида, контрагента и предупреждений с учётом исходящих писем
create or replace function app_private.mail_sort(p_ids bigint[]) returns void language plpgsql set search_path to '' as $$
declare
  m app_private.mail_msgs;
  r app_private.mail_rules;
  c bigint;
  k text;
  ta text;
begin
  for m in select * from app_private.mail_msgs where id = any (p_ids) order by at loop
    if m.is_out then
      c := null;
      foreach ta in array coalesce(m.to_addrs, '{}') loop
        c := app_private.mail_cp(lower(ta), m.subject || ' ' || app_private.mail_names(m.files) || ' ' || m.body, false);
        exit when c is not null;
      end loop;
      k := app_private.mail_kind('', m.subject, app_private.mail_names(m.files), m.body, false, false, false, 'keep', c is not null);
      if k = 'news' then k := 'letter'; end if;
      update app_private.mail_msgs set counterparty_id = c, kind = k, warn = '{}'::text[] where id = m.id;
    else
      r := app_private.mail_rule(m.from_addr);
      c := app_private.mail_cp(m.from_addr, m.subject || ' ' || app_private.mail_names(m.files) || ' ' || m.body, m.bulk or m.promo);
      k := app_private.mail_kind(m.from_addr, m.subject, app_private.mail_names(m.files), m.body, m.bulk, m.auto, m.promo, r.force, c is not null);
      update app_private.mail_msgs
         set counterparty_id = c,
             kind = k,
             warn = app_private.mail_warn(subject, body, c, forged, k),
             body = case when k = 'news' then left(body, 1500) else body end
       where id = m.id;
    end if;
  end loop;
end $$;

create or replace function public.mail_sync_open(p_key text) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare k text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_digest_key';
  if k is null or p_key is distinct from k then return null; end if;
  return (
    select jsonb_build_object(
      'enabled', enabled, 'user', mail_user, 'days', days,
      'uidvalidity', uidvalidity, 'last_uid', last_uid,
      'sent_uidvalidity', sent_uidvalidity, 'sent_last_uid', sent_last_uid
    )
    from app_private.mail_settings where id = 1
  );
end $$;

create or replace function public.mail_sync_put(p jsonb) returns int language plpgsql security definer set search_path to '' as $$
declare x jsonb; i bigint; a bigint[] := '{}'; n int := 0; fresh boolean; v_out boolean;
begin
  for x in select * from jsonb_array_elements(coalesce(p -> 'items', '[]')) loop
    if coalesce(x ->> 'gm', '') !~ '^\d{1,20}$' then continue; end if;
    v_out := coalesce((x ->> 'out')::boolean, false);
    insert into app_private.mail_msgs as m (
      gm_id, uid, at, from_addr, from_name, reply_to, to_addrs, subject, body, files,
      bulk, auto, promo, forged, gm_read, is_out
    )
    values (
      x ->> 'gm', (x ->> 'uid')::bigint, coalesce((x ->> 'at')::timestamptz, now()),
      lower(left(coalesce(x ->> 'from', ''), 254)), left(coalesce(x ->> 'name', ''), 200),
      lower(left(x ->> 'reply', 254)),
      coalesce((select array_agg(left(t, 254)) from jsonb_array_elements_text(case when jsonb_typeof(x -> 'to') = 'array' then x -> 'to' else '[]' end) t), '{}'),
      left(coalesce(x ->> 'subject', ''), 500), left(coalesce(x ->> 'body', ''), 12000),
      coalesce(x -> 'files', '[]'), coalesce((x ->> 'bulk')::boolean, false), coalesce((x ->> 'auto')::boolean, false),
      coalesce((x ->> 'promo')::boolean, false), coalesce((x ->> 'forged')::boolean, false),
      coalesce((x ->> 'read')::boolean, false) or v_out, v_out
    )
    on conflict (gm_id) do update set
      uid = case when excluded.is_out and not m.is_out then m.uid else coalesce(excluded.uid, m.uid) end,
      files = case when excluded.uid is null then m.files else excluded.files end,
      body = case when length(excluded.body) > length(m.body) then excluded.body else m.body end,
      reply_to = coalesce(excluded.reply_to, m.reply_to),
      to_addrs = case when coalesce(array_length(excluded.to_addrs, 1), 0) > 0 then excluded.to_addrs else m.to_addrs end,
      bulk = excluded.bulk or m.bulk, auto = excluded.auto, promo = excluded.promo or m.promo,
      forged = excluded.forged, gm_read = excluded.gm_read or m.gm_read
    returning id, xmax = 0 into i, fresh;
    a := a || i; n := n + fresh::int;
  end loop;
  perform app_private.mail_sort(a);
  if p ? 'last_uid' then
    update app_private.mail_settings
       set last_uid = case when uidvalidity is distinct from (p ->> 'uidvalidity')::bigint then (p ->> 'last_uid')::bigint else greatest(last_uid, (p ->> 'last_uid')::bigint) end,
           uidvalidity = (p ->> 'uidvalidity')::bigint
     where id = 1;
  end if;
  if p ? 'sent_last_uid' then
    update app_private.mail_settings
       set sent_last_uid = case when sent_uidvalidity is distinct from (p ->> 'sent_uidvalidity')::bigint then (p ->> 'sent_last_uid')::bigint else greatest(sent_last_uid, (p ->> 'sent_last_uid')::bigint) end,
           sent_uidvalidity = (p ->> 'sent_uidvalidity')::bigint
     where id = 1;
  end if;
  return n;
end $$;

create or replace function public.mail_sync_need_sheets(p_lim int default 10) returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'gm', m.gm_id, 'uid', m.uid, 'files', m.files) order by m.at desc), '[]'::jsonb)
  from (
    select id, gm_id, uid, files, at
    from app_private.mail_msgs
    where not is_out
      and kind in ('order', 'ret')
      and parsed_sheets is null
      and jsonb_typeof(files) = 'array'
      and jsonb_array_length(files) > 0
      and exists (
        select 1 from jsonb_array_elements(files) f
        where coalesce(f ->> 'n', '') ~* '\.xlsx?$' or coalesce(f ->> 't', '') ~* '(ms-excel|spreadsheetml)'
      )
    order by at desc
    limit least(20, greatest(1, coalesce(p_lim, 10)))
  ) m $$;

create or replace function public.mail_sync_put_sheets(p jsonb) returns void language plpgsql security definer set search_path to '' as $$
declare v_id bigint := (p ->> 'id')::bigint;
begin
  if v_id is null then return; end if;
  update app_private.mail_msgs
     set parsed_sheets = coalesce(p -> 'sheets', '[]'::jsonb)
   where id = v_id;
end $$;

-- Входящие вкладки не смешиваются с исходящими; добавляем вкладку 'sent'
create or replace function public.mail_new() returns int language sql stable security definer set search_path to '' as $$
  select case when app_private.is_owner() then (
    select count(*)::int from app_private.mail_msgs
    where not is_out and kind in ('order', 'ret', 'doc', 'tender', 'letter', 'safe')
      and seen_at is null and not gm_read and at > now() - interval '7 days'
  ) else 0 end $$;

create or replace function public.mail_list(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare tab text := coalesce(p ->> 'tab', 'main'); q text := nullif(btrim(left(p ->> 'q', 100)), ''); lk text; lim int := least(100, greatest(1, coalesce((p ->> 'lim')::int, 50))); r jsonb; ks text[];
begin
  perform app_private.mail_me();
  if tab not in ('main','order','doc','tender','letter','rest','news','sent') then raise exception 'bad_tab'; end if;
  ks := case tab when 'main' then '{order,ret,doc,tender,letter,safe}' when 'order' then '{order,ret}' when 'doc' then '{doc}' when 'tender' then '{tender}' when 'letter' then '{letter,safe}' when 'rest' then '{offer,auto}' when 'news' then '{news}' else '{order,ret,doc,tender,letter,safe,offer,auto,news}' end;
  lk := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  select coalesce(jsonb_agg(app_private.mail_row(m) order by m.at desc, m.id desc), '[]') into r from (
    select x.* from app_private.mail_msgs x left join public.counterparties c on c.id = x.counterparty_id
     where (case when tab = 'sent' then x.is_out when q is not null then true else not x.is_out and x.kind = any (ks) end)
       and (q is null or x.subject ilike lk or x.from_addr ilike lk or x.from_name ilike lk or c.name ilike lk or x.body ilike lk or app_private.mail_names(x.files) ilike lk or array_to_string(x.to_addrs, ' ') ilike lk)
       and (p ->> 'before' is null or (x.at, x.id) < ((p ->> 'before')::timestamptz, coalesce((p ->> 'before_id')::bigint, 0)))
     order by x.at desc, x.id desc limit lim + 1) m;
  return jsonb_build_object(
    'rows', case when jsonb_array_length(r) > lim then r - lim else r end,
    'more', jsonb_array_length(r) > lim,
    'n', (select jsonb_build_object(
        'main', count(*) filter (where not is_out and kind in ('order', 'ret', 'doc', 'tender', 'letter', 'safe')),
        'order', count(*) filter (where not is_out and kind in ('order', 'ret')),
        'doc', count(*) filter (where not is_out and kind = 'doc'),
        'tender', count(*) filter (where not is_out and kind = 'tender'),
        'letter', count(*) filter (where not is_out and kind in ('letter', 'safe'))
      ) from app_private.mail_msgs where seen_at is null and not gm_read and at > now() - interval '7 days'),
    'state', (select jsonb_build_object('on', enabled, 'user', mail_user, 'ok', last_ok_at, 'run', last_run_at, 'stop', last_stop, 'busy', coalesce(busy_until > now(), false)) from app_private.mail_settings where id = 1)
  );
end $$;

revoke all on function app_private.mail_sort(bigint[]) from public, anon, authenticated;
revoke all on function public.mail_sync_open(text), public.mail_sync_put(jsonb), public.mail_sync_need_sheets(int), public.mail_sync_put_sheets(jsonb) from public, anon, authenticated;
grant execute on function public.mail_sync_open(text), public.mail_sync_put(jsonb), public.mail_sync_need_sheets(int), public.mail_sync_put_sheets(jsonb) to service_role;

commit;
