-- Оля 21.12: картинки-документы из один-эс (техпаспорта и т.п.) забирать («да»).
-- Файлы лежат в закрытом хранилище onec-files, список — в onec_files. Обработка присылает до 300 файлов за раз,
-- какие именно — говорит Адонай (строки file= в настройке).
alter table app_private.exchange_1c_settings add column if not exists raw_files boolean not null default true;
update app_private.exchange_1c_settings set raw_skip = '{}' where id = 1;
alter table app_private.exchange_1c_settings alter column raw_skip set default '{}';
update app_private.exchange_1c_settings
   set raw_regs = array_remove(raw_regs, 'РегистрСведений.ЦеныНоменклатуры') where id = 1;

insert into storage.buckets (id, name, public) values ('onec-files', 'onec-files', false) on conflict (id) do nothing;

create table if not exists public.onec_files (
  id text primary key, path text, size bigint, mime text, name text, status text not null, at timestamptz not null default now());
alter table public.onec_files enable row level security;
drop policy if exists onec_files_read on public.onec_files;
create policy onec_files_read on public.onec_files for select to authenticated using (app_private.is_boss());
drop policy if exists mfa_gate on public.onec_files;
create policy mfa_gate on public.onec_files as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
revoke insert, update, delete on public.onec_files from anon, authenticated;

create or replace function public.exchange_1c_config() returns text language sql stable security definer set search_path to '' as $$
  select 'docs_from=' || to_char(s.raw_docs_from, 'YYYY-MM-DD') || chr(10)
    || coalesce((select string_agg('reg=' || x, chr(10)) from unnest(s.raw_regs) x) || chr(10), '')
    || coalesce((select string_agg('skip=' || x, chr(10)) from unnest(s.raw_skip) x) || chr(10), '')
    || coalesce((select string_agg('buh=' || x, chr(10)) from unnest(s.raw_buh) x) || chr(10), '')
    || case when s.raw_files then coalesce((select string_agg('file=' || f.id, chr(10)) from (
         select r.id from public.onec_raw r
          where r.meta = 'Справочник.ХранилищеДополнительнойИнформации' and not r.removed
            and not exists (select 1 from public.onec_files o where o.id = r.id)
          order by r.id limit 300) f) || chr(10), '') else '' end
    || 'end=1'
  from app_private.exchange_1c_settings s where s.id = 1 $$;
revoke all on function public.exchange_1c_config() from public, anon, authenticated;
grant execute on function public.exchange_1c_config() to service_role;

create or replace function app_private.exchange_1c_file_done(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  insert into public.onec_files (id, path, size, mime, name, status, at)
  values (left(p->>'id', 40), nullif(p->>'path', ''), nullif(p->>'size', '')::bigint, nullif(p->>'mime', ''), left(p->>'name', 200), coalesce(p->>'status', 'ok'), now())
  on conflict (id) do update set path = excluded.path, size = excluded.size, mime = excluded.mime, name = excluded.name, status = excluded.status, at = now();
  return jsonb_build_object('note', format('Файл %s: %s', left(coalesce(p->>'name', ''), 80), coalesce(p->>'status', 'ok')));
end $$;
revoke all on function app_private.exchange_1c_file_done(jsonb) from public, anon, authenticated;

do $$ declare d text; begin
  d := pg_get_functiondef('public.exchange_1c_apply(jsonb)'::regprocedure);
  if position('exchange_1c_file_done' in d) = 0 then
    d := replace(d, '  if p ? ''raw'' or p ? ''raw_seen''',
      '  if p ? ''raw_file_done'' then' || chr(10) || '    return app_private.exchange_1c_file_done(p->''raw_file_done'');' || chr(10) || '  end if;' || chr(10) || '  if p ? ''raw'' or p ? ''raw_seen''');
    if position('exchange_1c_file_done' in d) = 0 then raise exception 'route not patched'; end if;
    execute d;
  end if;
end $$;
