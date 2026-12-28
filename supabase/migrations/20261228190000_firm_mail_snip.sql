-- FIRM-MAIL-003: начало письма в строке списка без следов картинок, ссылок и разметки (по первым настоящим письмам, 28.12.2026).
begin;
create function app_private.mail_snip(p text) returns text language sql immutable set search_path to '' as $$
  select left(btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(left(coalesce(p, ''), 3000), '\[(image|cid):[^\]]*\]|!\[[^\]]*\]\([^)]*\)|<(mailto:|https?:)[^>]*>', ' ', 'g'),
    '\[([^\]]*)\]\([^)]*\)', '\1', 'g'), 'https?://\S+|[*_|>]+|[-=]{2,}', ' ', 'g'), '\s+', ' ', 'g')), 160) $$;
create or replace function app_private.mail_row(m app_private.mail_msgs) returns jsonb language sql stable set search_path to '' as $$
  select jsonb_build_object('id', m.id, 'at', m.at, 'from', m.from_addr, 'name', m.from_name, 'subject', m.subject, 'kind', m.kind, 'warn', m.warn, 'new', m.seen_at is null and not m.gm_read, 'seen', m.seen_at is not null,
    'text', app_private.mail_snip(m.body), 'files', (select coalesce(jsonb_agg(jsonb_build_object('n', x ->> 'n', 't', x ->> 't', 's', x -> 's') order by o), '[]') from jsonb_array_elements(m.files) with ordinality y(x, o)),
    'cp', (select jsonb_build_object('id', c.id, 'name', c.name) from public.counterparties c where c.id = m.counterparty_id)) $$;
revoke all on function app_private.mail_snip(text), app_private.mail_row(app_private.mail_msgs) from public, anon, authenticated;
commit;
