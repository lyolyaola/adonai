-- Isolated signal transport. Config OFF by default. No chat text sent to email.
create table if not exists app_private.dot_signal_config(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 endpoint text,
 hq_room_id bigint references public.chat_rooms(id),
 hq_other_id uuid references public.app_users(user_id)
);
insert into app_private.dot_signal_config(singleton) values(true) on conflict do nothing;
create table if not exists app_private.dot_signal_queue(
 id uuid primary key default gen_random_uuid(),
 request_id bigint unique references public.chat_msgs(id) on delete cascade,
 queued_at timestamptz not null default now(),
 attempt_at timestamptz,
 attempts int not null default 0 check(attempts between 0 and 4),
 nonce_hash text,
 claimed_at timestamptz,
 sent_at timestamptz,
 error_code text,
 probe boolean not null default false,
 check((request_id is null)=probe)
);
alter table app_private.dot_signal_config enable row level security;
alter table app_private.dot_signal_queue enable row level security;
revoke all on app_private.dot_signal_config,app_private.dot_signal_queue from public,anon,authenticated,service_role;
create or replace function app_private.dot_signal_hq_ok(p_room bigint,p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from app_private.dot_signal_config c
 join app_private.dot_inbox d on d.user_id=p_user and app_private.dot_inbox_ready(d.room_id,d.user_id)
 join public.chat_rooms r on r.id=c.hq_room_id and r.kind='group'
 join public.app_users u on u.user_id=c.hq_other_id and u.status='active'
 where c.hq_room_id=p_room and c.hq_other_id<>p_user
 and exists(select 1 from public.chat_members m where m.room_id=p_room and m.user_id=p_user)
 and exists(select 1 from public.chat_members m where m.room_id=p_room and m.user_id=c.hq_other_id)
 and (select count(*) from public.chat_members m where m.room_id=p_room)=2)
$$;
create or replace function app_private.dot_signal_allowed(p_room bigint,p_user uuid,p_kind text,p_text text,p_ai boolean) returns boolean
language sql stable security definer set search_path='' as $$
 select not coalesce(p_ai,true) and (
 app_private.dot_inbox_ready(p_room,p_user)
 or (p_kind='text' and coalesce(p_text,'') ~* '^\s*@(дот|dot)([\s,:!.?]|$)' and app_private.dot_signal_hq_ok(p_room,p_user)))
$$;
-- Token is random, one-use, valid 5 minutes. No long-lived secret or user data in the net queue.
create or replace function app_private.dot_signal_dispatch(p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare q app_private.dot_signal_queue; c app_private.dot_signal_config; tok text;
begin
 select * into c from app_private.dot_signal_config where singleton;
 if c.endpoint is null or c.endpoint !~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/dot-signal$' then return false; end if;
 select * into q from app_private.dot_signal_queue x where id=p_id and attempts<4
  and sent_at is null and claimed_at is null
  and (attempt_at is null or attempt_at<now()-interval '10 minutes')
  and (probe or (c.enabled and exists(select 1 from public.chat_msgs m where m.id=x.request_id
   and app_private.dot_signal_allowed(m.room_id,m.author_id,m.kind,m.text,m.ai)
   and not exists(select 1 from app_private.dot_inbox_replies d where d.request_id=m.id))))
 for update skip locked;
 if not found then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('dot_signal_rate',0));
 if (select count(*) from app_private.dot_signal_queue where attempt_at>now()-interval '1 hour')>=20 then return false; end if;
 tok:=encode(extensions.gen_random_bytes(32),'hex');
 update app_private.dot_signal_queue set nonce_hash=encode(extensions.digest(tok,'sha256'),'hex'),attempt_at=now(),attempts=attempts+1 where id=p_id;
 perform net.http_post(url:=c.endpoint,body:=jsonb_build_object('id',p_id,'token',tok),timeout_milliseconds:=60000);
 return true;
end $$;
create or replace function app_private.dot_signal_enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
declare q uuid;
begin
 if not coalesce((select enabled from app_private.dot_signal_config where singleton),false) then return new;end if;
 if not app_private.dot_signal_allowed(new.room_id,new.author_id,new.kind,new.text,new.ai) then return new;end if;
 insert into app_private.dot_signal_queue(request_id) values(new.id) on conflict(request_id) do nothing returning id into q;
 if q is not null then begin perform app_private.dot_signal_dispatch(q); exception when others then null; end; end if;
 return new;
exception when others then return new;
end $$;
drop trigger if exists dot_signal_enqueue on public.chat_msgs;
create trigger dot_signal_enqueue after insert on public.chat_msgs for each row execute function app_private.dot_signal_enqueue();
-- Only the privileged Edge function may claim a valid one-time token.
create or replace function public.dot_signal_claim(p_id uuid,p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare q app_private.dot_signal_queue; c app_private.dot_signal_config; sender text; recipient text; site text;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
 select * into c from app_private.dot_signal_config where singleton;
 select * into q from app_private.dot_signal_queue x where id=p_id and claimed_at is null and sent_at is null
  and attempt_at>=now()-interval '5 minutes' and nonce_hash=encode(extensions.digest(p_token,'sha256'),'hex')
  and (probe or (c.enabled and exists(select 1 from public.chat_msgs m where m.id=x.request_id
   and app_private.dot_signal_allowed(m.room_id,m.author_id,m.kind,m.text,m.ai)
   and not exists(select 1 from app_private.dot_inbox_replies d where d.request_id=m.id)))) for update;
 if not found then return null;end if;
 select ds.mail_user,ds.site into sender,site from app_private.digest_settings ds where id=1;
 select u.email into recipient from app_private.dot_inbox d join public.app_users u on u.user_id=d.user_id
  where app_private.dot_inbox_ready(d.room_id,d.user_id);
 if sender is null or recipient is null or site is null then return null;end if;
 update app_private.dot_signal_queue set claimed_at=now(),nonce_hash=null where id=p_id;
 return jsonb_build_object('sender',sender,'recipient',recipient,'site',site);
end $$;
create or replace function public.dot_signal_result(p_id uuid,p_ok boolean,p_code text) returns void
language sql security definer set search_path='' as $$
 update app_private.dot_signal_queue set sent_at=case when p_ok then now() else null end,
 error_code=case when p_ok then null else left(regexp_replace(coalesce(p_code,'failed'),'[^a-zA-Z0-9_-]','','g'),40) end
 where id=p_id and claimed_at is not null and sent_at is null
$$;
-- One synthetic probe is allowed only via the administrative connector. Never insert a real chat message.
create or replace function app_private.dot_signal_probe() returns uuid
language plpgsql security definer set search_path='' as $$
declare q uuid;
begin
 if exists(select 1 from app_private.dot_signal_queue where probe and queued_at>now()-interval '10 minutes') then raise exception 'probe_rate';end if;
 insert into app_private.dot_signal_queue(probe) values(true) returning id into q;
 if not app_private.dot_signal_dispatch(q) then raise exception 'probe_not_dispatched';end if;return q;
end $$;
-- Return only queued authorized calls; no scan of unrelated rooms, no other employees' private data.
create or replace function app_private.dot_signal_pending() returns table(request_id bigint,room_id bigint,kind text,body text,created_at timestamptz,scope text)
language sql stable security definer set search_path='' as $$
 select m.id,m.room_id,m.kind,case when m.kind='text' then m.text else '' end,m.created_at,
 case when app_private.dot_inbox_ready(m.room_id,m.author_id) then 'private' else 'hq' end
 from app_private.dot_signal_queue q join public.chat_msgs m on m.id=q.request_id
 where q.claimed_at is not null and coalesce((select enabled from app_private.dot_signal_config where singleton),false)
 and app_private.dot_signal_allowed(m.room_id,m.author_id,m.kind,m.text,m.ai)
 and not exists(select 1 from app_private.dot_inbox_replies d where d.request_id=m.id)
 order by m.id limit 10
$$;
create or replace function app_private.dot_signal_reply(p_request bigint,p_text text) returns bigint
language plpgsql security definer set search_path='' as $$
declare m public.chat_msgs; v_id bigint; v_at timestamptz; v_dot constant uuid:='00000000-0000-4000-8000-000000000001';
begin
 if p_text is null or length(btrim(p_text)) not between 1 and 4000 then raise exception 'bad_reply';end if;
 perform 1 from app_private.dot_signal_queue where request_id=p_request and claimed_at is not null for update;
 if not found then raise exception 'not_allowed';end if;
 select * into m from public.chat_msgs where id=p_request;
 if not coalesce((select enabled from app_private.dot_signal_config where singleton),false) or not app_private.dot_signal_allowed(m.room_id,m.author_id,m.kind,m.text,m.ai) then raise exception 'not_allowed';end if;
 select response_id into v_id from app_private.dot_inbox_replies where request_id=p_request;
 if v_id is not null then return v_id;end if;
 if app_private.dot_inbox_ready(m.room_id,m.author_id) then return app_private.dot_inbox_reply(m.room_id,p_request,p_text);end if;
 insert into public.chat_msgs(room_id,author_id,author_name,kind,text,ai) values(m.room_id,v_dot,'Дот Оли','text',btrim(p_text),true) returning id,created_at into v_id,v_at;
 insert into app_private.dot_inbox_replies(request_id,response_id) values(p_request,v_id);
 update public.chat_rooms set last_msg_id=v_id,last_msg_at=v_at where id=m.room_id;
 return v_id;
end $$;
-- Context is available only for an explicitly invoked, still authorized HQ message, never another private room.
create or replace function app_private.dot_signal_context(p_request bigint) returns table(author_name text,body text,at timestamptz)
language sql stable security definer set search_path='' as $$
 select coalesce(m.author_name,''),left(m.text,4000),m.created_at from (
 select prior.* from app_private.dot_signal_queue q
 join public.chat_msgs call on call.id=q.request_id
 join public.chat_msgs prior on prior.room_id=call.room_id and prior.id<=call.id
 where q.request_id=p_request and q.claimed_at is not null
 and coalesce((select enabled from app_private.dot_signal_config where singleton),false)
 and not exists(select 1 from app_private.dot_inbox_replies d where d.request_id=q.request_id)
 and app_private.dot_signal_hq_ok(call.room_id,call.author_id)
 and app_private.dot_signal_allowed(call.room_id,call.author_id,call.kind,call.text,call.ai)
 and prior.kind='text' order by prior.id desc limit 8) m order by m.id
$$;
-- Optional bounded recovery for network failure before claim: no retries after SMTP takes ownership.
create or replace function app_private.dot_signal_retry() returns integer
language plpgsql security definer set search_path='' as $$
declare q record;n integer:=0;
begin
 if not coalesce((select enabled from app_private.dot_signal_config where singleton),false) then return 0;end if;
 for q in select id from app_private.dot_signal_queue where not probe and claimed_at is null
  and attempts<4 and (attempt_at is null or attempt_at<now()-interval '10 minutes')
  order by queued_at limit 10 loop
 begin if app_private.dot_signal_dispatch(q.id) then n:=n+1;end if;exception when others then null;end;
 end loop;return n;
end $$;
revoke all on function app_private.dot_signal_context(bigint),app_private.dot_signal_retry() from public,anon,authenticated,service_role;
revoke all on function app_private.dot_signal_hq_ok(bigint,uuid),app_private.dot_signal_allowed(bigint,uuid,text,text,boolean),app_private.dot_signal_dispatch(uuid),app_private.dot_signal_enqueue(),app_private.dot_signal_probe(),app_private.dot_signal_pending(),app_private.dot_signal_reply(bigint,text),public.dot_signal_claim(uuid,text),public.dot_signal_result(uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.dot_signal_claim(uuid,text),public.dot_signal_result(uuid,boolean,text) to service_role;
