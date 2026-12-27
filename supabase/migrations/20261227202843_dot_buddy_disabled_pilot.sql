-- Separate disabled candidate. No persistent owner data, no changes to the owner Dot transport.
begin;
create table app_private.buddy_config (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 endpoint text,
 consent_user uuid,
 consent_at timestamptz
);
insert into app_private.buddy_config default values;
create table app_private.buddy_queue (
 id uuid primary key default gen_random_uuid(),
 request_id bigint unique references public.chat_msgs(id) on delete cascade,
 probe boolean not null default false,
 queued_at timestamptz not null default now(),
 attempt_at timestamptz,
 nonce_hash text,
 claimed_at timestamptz,
 sent_at timestamptz,
 error_code text,
 reply_id bigint unique references public.chat_msgs(id) on delete set null,
 check((probe and request_id is null) or (not probe and request_id is not null))
);
alter table app_private.buddy_config enable row level security;
alter table app_private.buddy_queue enable row level security;
revoke all on app_private.buddy_config, app_private.buddy_queue from public,anon,authenticated,service_role;
create function app_private.buddy_target() returns table(user_id uuid,room_id bigint,email text) language sql stable security definer set search_path='' as $$
 select c.hq_other_id,c.hq_room_id,lower(a.email)
 from app_private.dot_signal_config c
 join public.app_users u on u.user_id=c.hq_other_id and u.status='active'
 join auth.users a on a.id=u.user_id and a.email_confirmed_at is not null and lower(a.email)=lower(u.email)
 where a.email is not null and exists(select 1 from app_private.dot_inbox d where d.user_id<>c.hq_other_id and app_private.dot_signal_hq_ok(c.hq_room_id,d.user_id))
$$;
create function app_private.buddy_allowed(m public.chat_msgs) returns boolean language sql stable security definer set search_path='' as $$
 select not coalesce(m.ai,true) and m.kind='text' and coalesce(m.text,'') ~* '^\s*@дружок([\s,:!.?]|$)'
 and exists(select 1 from app_private.buddy_config c join app_private.buddy_target() t on t.user_id=c.consent_user
 where c.enabled and c.consent_at is not null and m.author_id=t.user_id and m.room_id=t.room_id)
$$;
create function public.buddy_consent(p_confirm boolean) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from app_private.buddy_target() t where t.user_id=auth.uid()) then raise exception 'not_allowed';end if;
 update app_private.buddy_config set consent_user=case when p_confirm is true then auth.uid() else null end,consent_at=case when p_confirm is true then now() else null end,enabled=case when p_confirm is true then enabled else false end where singleton;
 return p_confirm is true;
end $$;
create function app_private.buddy_signal_dispatch(p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare q app_private.buddy_queue; ep text; tok text;
begin
 select endpoint into ep from app_private.buddy_config where singleton;
 if ep is null or ep !~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/buddy-signal$' or not exists(select 1 from app_private.buddy_target()) then return false;end if;
 select * into q from app_private.buddy_queue x where x.id=p_id and x.attempt_at is null and x.claimed_at is null and x.sent_at is null
 and (x.probe or exists(select 1 from public.chat_msgs m where m.id=x.request_id and app_private.buddy_allowed(m))) for update skip locked;
 if not found then return false;end if;
 perform pg_advisory_xact_lock(hashtextextended('buddy_signal_rate',0));
 if (select count(*) from app_private.buddy_queue where attempt_at>now()-interval '1 hour')>=20 then return false;end if;
 tok:=encode(extensions.gen_random_bytes(32),'hex');
 update app_private.buddy_queue set nonce_hash=encode(extensions.digest(tok,'sha256'),'hex'),attempt_at=now() where id=p_id;
 perform net.http_post(url:=ep,body:=jsonb_build_object('id',p_id,'token',tok),timeout_milliseconds:=60000);
 return true;
end $$;
create function app_private.buddy_probe() returns uuid language plpgsql security definer set search_path='' as $$
declare q uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('buddy_probe_rate',0));
 if exists(select 1 from app_private.buddy_queue where probe and queued_at>now()-interval '15 minutes') then raise exception 'probe_rate';end if;
 insert into app_private.buddy_queue(probe) values(true) returning id into q;
 if not app_private.buddy_signal_dispatch(q) then raise exception 'probe_not_dispatched';end if;
 return q;
end $$;
create function app_private.buddy_enqueue() returns trigger language plpgsql security definer set search_path='' as $$
declare q uuid;
begin
 if not app_private.buddy_allowed(new) then return new;end if;
 insert into app_private.buddy_queue(request_id) values(new.id) on conflict(request_id) do nothing returning id into q;
 if q is not null then begin perform app_private.buddy_signal_dispatch(q);exception when others then null;end;end if;
 return new;
exception when others then return new;
end $$;
create trigger buddy_enqueue after insert on public.chat_msgs for each row execute function app_private.buddy_enqueue();
create function public.buddy_signal_claim(p_id uuid,p_token text) returns jsonb language plpgsql security definer set search_path='' as $$
declare q app_private.buddy_queue; sender text; recipient text; site text;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null;end if;
 select * into q from app_private.buddy_queue x where x.id=p_id and x.claimed_at is null and x.sent_at is null
 and x.attempt_at>=now()-interval '5 minutes' and x.nonce_hash=encode(extensions.digest(p_token,'sha256'),'hex')
 and (x.probe or exists(select 1 from public.chat_msgs m where m.id=x.request_id and app_private.buddy_allowed(m))) for update;
 if not found then return null;end if;
 select ds.mail_user,ds.site into sender,site from app_private.digest_settings ds where id=1;
 select t.email into recipient from app_private.buddy_target() t;
 if sender is null or site is null or recipient is null then return null;end if;
 update app_private.buddy_queue set claimed_at=now(),nonce_hash=null where id=p_id;
 return jsonb_build_object('sender',sender,'recipient',recipient,'site',site);
end $$;
create function public.buddy_signal_result(p_id uuid,p_ok boolean,p_code text) returns void language sql security definer set search_path='' as $$
 update app_private.buddy_queue set sent_at=case when p_ok then now() else null end,error_code=case when p_ok then null else left(regexp_replace(coalesce(p_code,'failed'),'[^a-zA-Z0-9_-]','','g'),40) end
 where id=p_id and claimed_at is not null and sent_at is null
$$;
create function public.buddy_pending() returns table(request_id bigint,body text,created_at timestamptz) language sql stable security definer set search_path='' as $$
 select q.request_id,left(m.text,4000),m.created_at from app_private.buddy_queue q join public.chat_msgs m on m.id=q.request_id
 where q.sent_at is not null and q.reply_id is null and m.author_id=auth.uid() and app_private.buddy_allowed(m)
 order by q.request_id limit 10
$$;
create function public.buddy_reply(p_request bigint,p_text text) returns bigint language plpgsql security definer set search_path='' as $$
declare q app_private.buddy_queue; m public.chat_msgs; v bigint; at_ timestamptz;
begin
 if p_text is null or length(btrim(p_text)) not between 1 and 4000 then raise exception 'bad_reply';end if;
 select * into q from app_private.buddy_queue x where x.request_id=p_request and x.sent_at is not null for update;
 if not found then raise exception 'not_allowed';end if;
 select * into m from public.chat_msgs where id=p_request;
 if m.author_id is distinct from auth.uid() or not app_private.buddy_allowed(m) then raise exception 'not_allowed';end if;
 if q.reply_id is not null then return q.reply_id;end if;
 insert into public.chat_msgs(room_id,author_id,author_name,kind,text,ai)
 values(m.room_id,'00000000-0000-4000-8000-000000000002','Дружок','text',btrim(p_text),true) returning id,created_at into v,at_;
 update app_private.buddy_queue set reply_id=v where id=q.id;
 update public.chat_rooms set last_msg_id=v,last_msg_at=at_ where id=m.room_id;
 return v;
end $$;
revoke all on function app_private.buddy_target(),app_private.buddy_allowed(public.chat_msgs),app_private.buddy_signal_dispatch(uuid),app_private.buddy_probe(),app_private.buddy_enqueue() from public,anon,authenticated,service_role;
revoke all on function public.buddy_consent(boolean),public.buddy_pending(),public.buddy_reply(bigint,text),public.buddy_signal_claim(uuid,text),public.buddy_signal_result(uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.buddy_consent(boolean),public.buddy_pending(),public.buddy_reply(bigint,text) to authenticated;
grant execute on function public.buddy_signal_claim(uuid,text),public.buddy_signal_result(uuid,boolean,text) to service_role;
commit;
