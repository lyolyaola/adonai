-- Возврат функций утренних писем, как до 20261227190000 (v213). Там письма аудита не готовятся вовсе и останавливают остальные два вида,
-- поэтому обычно достаточно отключить только их: update public.buh_accountants set digest_enabled = false;
begin;
do $$ declare r record; begin
  if (select enabled from app_private.digest_settings where id = 1) then raise exception 'сначала выключить рассылку'; end if;
  if exists (select 1 from app_private.digest_outbox where kind = 'buh_audit') then raise exception 'в очереди есть письма аудита: прежняя версия их не хранит, сначала решить, что с ними делать'; end if;
  if not exists (select 1 from app_private.fn_snapshot where tag = 'digest_kinds_20261227') then raise exception 'нет снимка'; end if;
  if not exists (select 1 from app_private.fn_snapshot where tag = 'digest_kinds_20261227' and fn::text like '%buh_srv_mail_build(%') then drop function public.buh_srv_mail_build(text); end if;   -- в рабочей базе она была, в файлах миграций v210–v213 её нет
  for r in select def from app_private.fn_snapshot where tag = 'digest_kinds_20261227' loop execute r.def; end loop;
end $$;
alter table app_private.digest_outbox add constraint digest_outbox_user_id_day_key unique (user_id, day);
alter table app_private.digest_outbox drop constraint digest_outbox_kind_user_day_key;
alter table app_private.digest_outbox drop constraint digest_outbox_kind;
alter table app_private.digest_outbox add constraint digest_outbox_kind check (kind = 'digest' and user_id is not null or kind = 'milk' and user_id is null);
grant execute on function app_private.buh_audit_mail_build(text, timestamptz), app_private.buh_audit_digest_prepare(timestamptz), app_private.buh_audit_digest_next(timestamptz), app_private.buh_audit_issues_sync(text) to public;   -- так было
drop function public.buh_srv_digest_claim(text), app_private.buh_audit_take(bigint, timestamptz), app_private.buh_audit_mail_make(text, timestamptz, uuid), app_private.buh_issue_ok(uuid, text, uuid),
  app_private.buh_audit_user(text), app_private.buh_audit_block(uuid), app_private.digest_fault(text, text, text, timestamptz);
drop table app_private.digest_faults;
delete from app_private.fn_snapshot where tag = 'digest_kinds_20261227';
commit;
