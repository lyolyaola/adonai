-- ТОЛЬКО ДЛЯ ТЕСТОВОЙ КОПИИ: банк подменён таблицей ответов, настоящий Приват не вызывается.
create table if not exists bank_private.mock_bank (id serial primary key, url_like text not null, token_like text not null default '%',
  status int not null, content text not null, uses int not null default 0, max_uses int);
create or replace function bank_private.bank_get(p_url text, p_token text)
 returns extensions.http_response language plpgsql set search_path to '' as $function$
declare m bank_private.mock_bank%rowtype; r extensions.http_response;
begin
  if p_token not like 'TEST-NOT-A-TOKEN%' then raise exception 'В тестах допускается только токен-пустышка'; end if;
  select * into m from bank_private.mock_bank where p_url like url_like and p_token like token_like
     and (max_uses is null or uses < max_uses) order by id limit 1;
  if not found then m.status := 599; m.content := '{"status":"ERROR","message":"mock: no rule"}'; else
    update bank_private.mock_bank set uses = uses + 1 where id = m.id; end if;
  r.status := m.status; r.content_type := 'application/json'; r.headers := null; r.content := m.content;
  return r;
end $function$;
