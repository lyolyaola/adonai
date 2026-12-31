-- А-Банк: увидеть, что банк присылает в поле остатка (Оля 31.12.2026: «Посмотри А-Банк»). Только наблюдение.
-- Новых запросов в банк нет: пишется вид уже полученного ответа со списком счетов. Ни сумм, ни номеров, ни токена:
-- имена полей с их типами и вид значения остатка (каждая цифра заменена на 9, каждая буква на x).
-- Если запись не удалась, загрузка идёт дальше как раньше. Откат: supabase/ops/abank_balance_look/rollback.sql
create table if not exists bank_private.abank_balance_look (
  id bigint generated always as identity primary key, at timestamptz not null default clock_timestamp(),
  tax_id text not null, connection_id uuid, fields jsonb, balance_type text, balance_shape text, saved boolean not null);
revoke all on bank_private.abank_balance_look from public, anon, authenticated;

create or replace function bank_private.abank_balance_note(p_tax_id text, p_conn uuid, a jsonb) returns void
language plpgsql set search_path to '' as $$
begin
  insert into bank_private.abank_balance_look(tax_id, connection_id, fields, balance_type, balance_shape, saved)
  values (p_tax_id, p_conn, (select jsonb_object_agg(k, jsonb_typeof(v)) from jsonb_each(a) e(k, v)),
          coalesce(jsonb_typeof(a->'balance'), 'поля нет'),
          left(regexp_replace(regexp_replace(a->>'balance', '[0-9]', '9', 'g'), '[[:alpha:]]', 'x', 'g'), 60),
          coalesce((a->>'balance') ~ '^-?[0-9]+(\.[0-9]+)?$', false));
exception when others then null;   -- наблюдение не должно мешать загрузке
end $$;
revoke all on function bank_private.abank_balance_note(text, uuid, jsonb) from public, anon, authenticated;

do $m$
declare d text := pg_get_functiondef('public.abank_save_accounts(text,jsonb)'::regprocedure);
        mark text := E'    own := own + 1;\n'; begin
  if position('abank_balance_note' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, mark, ''))) / length(mark) <> 1 then raise exception 'abank_save_accounts: место вставки не найдено'; end if;
  execute replace(d, mark, mark || E'    perform bank_private.abank_balance_note(p_tax_id, v_conn, a);\n');
end $m$;

-- В рабочей базе миграция шла вместе с пробой на выдуманных значениях (null, строка с пробелом и запятой, нет поля, число):
-- проба записала четыре ожидаемых вида и отменилась сама (31.12.2026).
