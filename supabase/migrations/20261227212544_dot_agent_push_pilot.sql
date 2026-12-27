-- Server-side notifications only for the two personal agents in the existing pilot; no message content leaves the DB.
begin;
create table app_private.agent_push_config(singleton boolean primary key default true check(singleton),enabled boolean not null default false,endpoint text);
insert into app_private.agent_push_config default values;
create table app_private.agent_push_queue(id uuid primary key default gen_random_uuid(),message_id bigint unique not null references public.chat_msgs(id) on delete cascade,queued_at timestamptz not null default now(),attempt_at timestamptz,nonce_hash text,claimed_at timestamptz,finished_at timestamptz,sent integer,failed integer,status text);
alter table app_private.agent_push_config enable row level security;
alter table app_private.agent_push_queue enable row level security;
revoke all on app_private.agent_push_config,app_private.agent_push_queue from public,anon,authenticated,service_role;
create function app_private.agent_push_allowed(m public.chat_msgs) returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(m.ai,false) and m.kind='text' and (
 (m.author_id='00000000-0000-4000-8000-000000000001' and m.author_name='Дот Оли'
 and exists(select 1 from app_private.dot_inbox d where app_private.dot_inbox_ready(d.room_id,d.user_id)
 and (d.room_id=m.room_id or app_private.dot_signal_hq_ok(m.room_id,d.user_id))))
 or (m.author_id='00000000-0000-4000-8000-000000000002' and m.author_name='Дружок'
 and exists(select 1 from app_private.buddy_config c join app_private.buddy_target() t on t.user_id=c.consent_user and t.room_id=m.room_id
 where c.enabled and c.consent_at is not null)))
$$;
create function app_private.agent_push_enqueue() returns trigger language plpgsql security definer set search_path='' as $$
declare ep text; q uuid; tok text;
begin
 if not app_private.agent_push_allowed(new) then return new;end if;
 select endpoint into ep from app_private.agent_push_config where singleton and enabled;
 if ep is null or ep !~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/chat-agent-push$' then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended('dot_agent_push_rate',0));
 if (select count(*) from app_private.agent_push_queue where attempt_at>now()-interval '1 hour')>=60 then return new;end if;
 tok:=encode(extensions.gen_random_bytes(32),'hex');
 insert into app_private.agent_push_queue(message_id,attempt_at,nonce_hash) values(new.id,now(),encode(extensions.digest(tok,'sha256'),'hex')) on conflict(message_id) do nothing returning id into q;
 if q is not null then perform net.http_post(url:=ep,body:=jsonb_build_object('id',q,'token',tok),timeout_milliseconds:=60000);end if;
 return new;
exception when others then return new;
end $$;
create trigger agent_push_enqueue after insert on public.chat_msgs for each row execute function app_private.agent_push_enqueue();
create function public.agent_push_claim(p_id uuid,p_token text) returns jsonb language plpgsql security definer set search_path='' as $$
declare q app_private.agent_push_queue;m public.chat_msgs; t jsonb;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null;end if;
 if not exists(select 1 from app_private.agent_push_config where singleton and enabled) then return null;end if;
 select * into q from app_private.agent_push_queue x where x.id=p_id and x.claimed_at is null and x.attempt_at>=now()-interval '5 minutes' and x.nonce_hash=encode(extensions.digest(p_token,'sha256'),'hex') for update;
 if not found then return null;end if;
 select * into m from public.chat_msgs where id=q.message_id;
 if not app_private.agent_push_allowed(m) then return null;end if;
 t:=public.chat_push_targets(m.id,m.author_id)::jsonb;
 if t is null then return null;end if;
 update app_private.agent_push_queue set claimed_at=now(),nonce_hash=null where id=p_id;
 return jsonb_build_object('room',m.room_id,'subs',coalesce(t->'subs','[]'::jsonb));
end $$;
create function public.agent_push_result(p_id uuid,p_sent integer,p_failed integer,p_status text) returns void language sql security definer set search_path='' as $$
 update app_private.agent_push_queue set finished_at=now(),sent=greatest(0,p_sent),failed=greatest(0,p_failed),status=case when p_status in ('ok','partial','no_targets','no_keys','error') then p_status else 'error' end
 where id=p_id and claimed_at is not null and finished_at is null
$$;
revoke all on function app_private.agent_push_allowed(public.chat_msgs),app_private.agent_push_enqueue(),public.agent_push_claim(uuid,text),public.agent_push_result(uuid,integer,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.agent_push_claim(uuid,text),public.agent_push_result(uuid,integer,integer,text) to service_role;
commit;
