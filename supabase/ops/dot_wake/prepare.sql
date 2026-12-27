-- PROTOTYPE ONLY. Install pg_net in extensions schema on an isolated stand first.
-- Configuration is OFF until verified live delivery and explicit activation.
create table if not exists app_private.dot_wake_config (
 singleton boolean primary key default true check(singleton), enabled boolean not null default false
);
insert into app_private.dot_wake_config(singleton,enabled) values(true,false) on conflict do nothing;
create table if not exists app_private.dot_wake_outbox (
 request_id bigint primary key references public.chat_msgs(id) on delete cascade,
 queued_at timestamptz not null default now(),
 attempts integer not null default 0 check(attempts>=0),
 last_attempt timestamptz,
 net_request_id bigint
);
alter table app_private.dot_wake_config enable row level security;
alter table app_private.dot_wake_outbox enable row level security;
revoke all on app_private.dot_wake_config,app_private.dot_wake_outbox from public,anon,authenticated;
create or replace function app_private.dot_wake_dispatch(p_request bigint) returns boolean
language plpgsql security definer set search_path='' as $$
declare d app_private.dot_wake_outbox; url text; secret text; ts text; nonce text; sig text; request bigint;
begin
 if not coalesce((select enabled from app_private.dot_wake_config where singleton),false) then return false;end if;
 select o.* into d from app_private.dot_wake_outbox o
 join public.chat_msgs m on m.id=o.request_id
 join app_private.dot_inbox i on i.room_id=m.room_id and i.user_id=m.author_id
 where o.request_id=p_request and o.attempts<4 and (o.last_attempt is null or o.last_attempt<now()-interval '10 minutes')
 and not m.ai and app_private.dot_inbox_ready(i.room_id,i.user_id)
 and not exists(select 1 from app_private.dot_inbox_replies r where r.request_id=o.request_id)
 for update of o skip locked;
 if not found then return false;end if;
 select decrypted_secret into url from vault.decrypted_secrets where name='dot_wake_relay_url';
 select decrypted_secret into secret from vault.decrypted_secrets where name='dot_wake_relay_hmac';
 if url is null or url !~ '^https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec$' or secret is null or secret !~ '^[a-f0-9]{64}$' then return false;end if;
 ts:=floor(extract(epoch from clock_timestamp()))::bigint::text;nonce:=gen_random_uuid()::text;
 sig:=encode(extensions.hmac(convert_to(ts||':'||nonce,'UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
 request:=net.http_post(url:=url,body:=jsonb_build_object('ts',ts,'nonce',nonce,'signature',sig),timeout_milliseconds:=15000);
 update app_private.dot_wake_outbox set attempts=attempts+1,last_attempt=now(),net_request_id=request where request_id=p_request;
 return true;
end $$;
revoke all on function app_private.dot_wake_dispatch(bigint) from public,anon,authenticated,service_role;
create or replace function app_private.dot_wake_enqueue() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.ai or not app_private.dot_inbox_ready(new.room_id,new.author_id) then return new;end if;
 insert into app_private.dot_wake_outbox(request_id) values(new.id) on conflict do nothing;
 begin perform app_private.dot_wake_dispatch(new.id); exception when others then null; end;
 return new;
exception when others then
 -- Existing chat never depends on the new transport.
 return new;
end $$;
revoke all on function app_private.dot_wake_enqueue() from public,anon,authenticated,service_role;
drop trigger if exists dot_wake_enqueue on public.chat_msgs;
create trigger dot_wake_enqueue after insert on public.chat_msgs for each row execute function app_private.dot_wake_enqueue();

-- Recovery is a tiny server-side queue only. The AI itself wakes exclusively for a Gmail event.
-- Do NOT schedule until approved and real incoming trigger confirmed. Limit retries automatically.
create or replace function app_private.dot_wake_retry() returns integer
language plpgsql security definer set search_path='' as $$
declare row record; n integer:=0;
begin
 if not coalesce((select enabled from app_private.dot_wake_config where singleton),false) then return 0;end if;
 for row in select o.request_id from app_private.dot_wake_outbox o
 where o.attempts<4 and (o.last_attempt is null or o.last_attempt<now()-interval '10 minutes')
 and not exists(select 1 from app_private.dot_inbox_replies r where r.request_id=o.request_id)
 order by o.queued_at limit 10 loop
 begin if app_private.dot_wake_dispatch(row.request_id) then n:=n+1;end if;exception when others then null;end;
 end loop;
 return n;
end $$;
revoke all on function app_private.dot_wake_retry() from public,anon,authenticated,service_role;
