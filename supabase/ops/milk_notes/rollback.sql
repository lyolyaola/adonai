-- Убирает письма заводу. Выполнять ДО ops/digest/rollback.sql. Утренняя сводка остаётся. Память о том, что уже написано, пропадает.
do $do$
declare x record; d text;
begin
  update app_private.milk_note_settings set enabled = false where id = 1;
  delete from app_private.digest_outbox where kind = 'milk';
  for x in select * from (values
    ('app_private.digest_next(timestamptz)', 'if app_private.milk_note_on() then d := app_private.milk_note_next(p_now); if d is not null then return d; end if; end if;
  ', ''),
    ('app_private.digest_next(timestamptz)', 'where kind = ''digest'' and status', 'where status'),
    ('app_private.digest_prepare(timestamptz)', 'perform app_private.milk_note_prepare(p_now);
  ', ''),
    ('app_private.digest_tick()', 'if not (s.enabled or app_private.milk_note_on()) or', 'if not s.enabled or'),
    ('public.digest_send_open(text)', 'enabled or app_private.milk_note_on()', 'enabled'),
    ('app_private.digest_delivery(text,text,timestamptz)', 'if b.user_id is null then
    if p_event <> ''delivered'' then update app_private.milk_note_settings set enabled = false, last_err = p_event where id = 1; end if;
  elsif p_event = ''bounced'' then', 'if p_event = ''bounced'' then')) v(f, a, b)
  loop d := pg_get_functiondef(x.f::regprocedure); execute replace(d, x.a, x.b); end loop;
end $do$;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and p.proname like 'milk\_note%' loop execute format('drop function %s', f); end loop;
end $$;
drop table if exists app_private.milk_note_item, app_private.milk_note_settings;
drop index if exists app_private.digest_outbox_milk_day;
alter table app_private.digest_outbox drop constraint if exists digest_outbox_kind;
alter table app_private.digest_outbox drop column if exists kind;
alter table app_private.digest_outbox alter column user_id set not null;
