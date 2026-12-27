-- Откат 20261224_security_control.sql. Сначала вернуть сайт. Никому ничего не открывает:
-- закрытые сеансы не возвращаются; у заблокированных людей остаётся запрет входа в Supabase Auth (banned_until), снять его можно только явно.
do $$ declare n int; begin
  select count(*) into n from app_private.sec_bans;
  if n > 0 then raise notice 'Запрет входа остаётся у людей: %. Снимать отдельно, по слову владельца', n; end if;
end $$;
do $$ declare x text; begin
  foreach x in array array['cash_ops', 'spend_requests', 'payroll_sheets', 'cash_handovers'] loop
    if to_regclass('public.' || x) is not null then execute format('drop trigger if exists zz_sec_commit on public.%I', x); end if;
  end loop;
end $$;
do $$ declare d text; begin
  for d in select def from app_private.fn_snapshot where tag = 'security_control_20261224' loop execute d; end loop;
end $$;
drop trigger if exists sec_push_sid on public.chat_push_subs;
alter table public.chat_push_subs drop column if exists session_id;
drop function if exists public.security_control(jsonb), public.security_session(), public.security_my(jsonb), app_private.sec_my(jsonb), app_private.sec_control(jsonb), app_private.sec_sessions(uuid), app_private.sec_session_name(uuid), app_private.sec_end_one(uuid), app_private.sec_push_sid(), app_private.sec_fresh(), app_private.sec_ban_sync(), app_private.sec_commit(),
  app_private.sec_gate(), app_private.sec_live(), app_private.sec_why(), app_private.sec_sid();
do $$ begin
  -- список заблокированных не теряем: по нему видно, у кого остался запрет входа
  if not exists (select 1 from app_private.sec_blocks) and not exists (select 1 from app_private.sec_bans) then
    drop table app_private.sec_blocks, app_private.sec_bans, app_private.sec_lock;
  else raise notice 'sec_blocks, sec_bans, sec_lock оставлены: в них есть закрытые доступы'; end if;
end $$;
delete from app_private.fn_snapshot where tag = 'security_control_20261224';
notify pgrst, 'reload schema';
