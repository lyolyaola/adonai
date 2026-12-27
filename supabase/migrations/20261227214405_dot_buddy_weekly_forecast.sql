-- Scoped weekly forecast publication; no general send API, no data grants.
begin;
create table app_private.buddy_report_config(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 consent_user uuid,
 consent_room bigint,
 consent_at timestamptz
);
insert into app_private.buddy_report_config default values;
create table app_private.buddy_weekly_reports(
 week_start date primary key check(extract(isodow from week_start)=1),
 room_id bigint not null, caller uuid not null, message_id bigint not null unique,
 published_at timestamptz not null default now()
);
alter table app_private.buddy_report_config enable row level security;
alter table app_private.buddy_weekly_reports enable row level security;
revoke all on app_private.buddy_report_config,app_private.buddy_weekly_reports from public,anon,authenticated,service_role;
create function app_private.buddy_report_disconnect() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if not new.enabled or new.consent_user is null or new.consent_user is distinct from old.consent_user then
   update app_private.buddy_report_config set consent_user=null,consent_room=null,consent_at=null where singleton;
 end if;
 return new;
end $$;
create trigger buddy_report_disconnect after update of enabled,consent_user on app_private.buddy_config for each row execute function app_private.buddy_report_disconnect();
revoke all on function app_private.buddy_report_disconnect() from public,anon,authenticated,service_role;
create function app_private.buddy_report_linked(p_room bigint) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and app_private.aal_ok() and exists (
   select 1 from app_private.buddy_target() t join app_private.buddy_config c on c.consent_user=t.user_id
   join public.app_users u on u.user_id=t.user_id and u.status='active' and u.is_director
   where t.user_id=auth.uid() and t.room_id=p_room and c.enabled and c.consent_at is not null
   and not exists(select 1 from (values('bank.journal'),('cash.journal'),('acc.reports'),('doc.sale')) v(area)
     where not exists(select 1 from public.user_access x where x.user_id=t.user_id and x.area=v.area and x.can_view))
   and not exists(select 1 from (values('company'),('desk'),('warehouse')) v(kind)
     where not exists(select 1 from public.user_scope s where s.user_id=t.user_id and s.kind=v.kind and s.ref='*'))
 )
$$;
-- No caller-provided clock; a stable internal function is used by both status and publication.
create function app_private.buddy_report_week(p_now timestamptz) returns date language sql immutable set search_path='' as $$
 select case when extract(isodow from p_now at time zone 'Europe/Kyiv')=7
   then (p_now at time zone 'Europe/Kyiv')::date+1 else null end
$$;
create function public.buddy_report_status(p_room bigint) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c app_private.buddy_report_config; w date; authorized boolean; published boolean;
begin
 if not app_private.buddy_report_linked(p_room) then return jsonb_build_object('eligible',false);end if;
 select * into c from app_private.buddy_report_config where singleton;
 authorized:=c.consent_user=auth.uid() and c.consent_room=p_room and c.consent_at is not null;
 w:=app_private.buddy_report_week(now());
 published:=w is not null and exists(select 1 from app_private.buddy_weekly_reports r where r.week_start=w and r.room_id=p_room and r.caller=auth.uid());
 return jsonb_build_object('eligible',true,'enabled',c.enabled,'consented',coalesce(authorized,false),
 'week_start',w,'posted',published,'can_publish',coalesce(c.enabled and authorized and w is not null and not published,false));
end $$;
create function public.buddy_report_consent(p_room bigint,p_confirm boolean) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not app_private.buddy_report_linked(p_room) then raise exception 'not_allowed';end if;
 update app_private.buddy_report_config set
 consent_user=case when p_confirm is true then auth.uid() else null end,
 consent_room=case when p_confirm is true then p_room else null end,
 consent_at=case when p_confirm is true then now() else null end
 where singleton;
 return p_confirm is true;
end $$;
create function public.buddy_report_publish(p_room bigint,p_week date,p_text text) returns bigint language plpgsql security definer set search_path='' as $$
declare c app_private.buddy_report_config; w date; v bigint; at_ timestamptz; body text;
begin
 select * into c from app_private.buddy_report_config where singleton for update;
 if not app_private.buddy_report_linked(p_room) or not c.enabled or c.consent_user is distinct from auth.uid() or c.consent_room is distinct from p_room or c.consent_at is null then raise exception 'not_allowed';end if;
 w:=app_private.buddy_report_week(now());
 if w is null or p_week is distinct from w then raise exception 'outside_weekly_window';end if;
 if p_text is null or length(btrim(p_text)) not between 1 and 10000 then raise exception 'bad_report';end if;
 select message_id into v from app_private.buddy_weekly_reports where week_start=w and room_id=p_room and caller=auth.uid();
 if found then return v;end if;
 if exists(select 1 from app_private.buddy_weekly_reports where week_start=w) then raise exception 'already_published';end if;
 body:='Прогноз поступлений на неделю '||to_char(w,'DD.MM.YYYY')||' — '||to_char(w+6,'DD.MM.YYYY')||E'\nПрогноз, не подтверждённые поступления.\n\n'||btrim(p_text);
 insert into public.chat_msgs(room_id,author_id,author_name,kind,text,ai)
 values(p_room,'00000000-0000-4000-8000-000000000002','Дружок','text',body,true) returning id,created_at into v,at_;
 insert into app_private.buddy_weekly_reports(week_start,room_id,caller,message_id) values(w,p_room,auth.uid(),v);
 update public.chat_rooms set last_msg_id=v,last_msg_at=at_ where id=p_room;
 return v;
end $$;
revoke all on function app_private.buddy_report_linked(bigint),app_private.buddy_report_week(timestamptz),public.buddy_report_status(bigint),public.buddy_report_consent(bigint,boolean),public.buddy_report_publish(bigint,date,text) from public,anon,authenticated,service_role;
grant execute on function public.buddy_report_status(bigint),public.buddy_report_consent(bigint,boolean),public.buddy_report_publish(bigint,date,text) to authenticated;
commit;
