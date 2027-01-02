-- для прежних проверок Telegram на маленькой базе: чего в ней нет, а новая миграция упоминает. Сами фото, голосовые и Помощник проверяются на полном стенде (run.mjs)
create table if not exists public.cash_ops(id bigint, desk_id uuid, op_at timestamptz, direction text, kind text, amount numeric, counterparty_name text, company_id uuid, doc_no bigint, onec_no text, cancelled_at timestamptz);
create table if not exists public.cash_op_photos(id bigint, op_id bigint, voided_at timestamptz); create table if not exists public.cash_desks(id uuid, name text);
create or replace function app_private.acc_edit(a text) returns boolean language sql as $$ select false $$;
create or replace function app_private.staff_lang(u uuid) returns text language sql stable as $$ select case when a.lang = 'uk' then 'uk' else 'ru' end from public.app_users a where a.user_id = u $$;
