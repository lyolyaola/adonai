-- Isolated, append-only tax legislation bulletin. Existing accounting data and permissions are unchanged.
create table public.tax_legislation_news (
  id uuid primary key default gen_random_uuid(),
  dedup_key text not null unique check (dedup_key ~ '^[a-z0-9][a-z0-9._:-]{2,179}$'),
  priority text not null check (priority in ('urgent','important')),
  title text not null check (length(btrim(title)) between 5 and 240),
  act_number text not null check (length(btrim(act_number)) between 1 and 100),
  adopted_on date not null,
  published_on date not null check (published_on >= adopted_on),
  effective_on date not null,
  previous_rule text not null check (length(btrim(previous_rule)) between 1 and 2000),
  new_rule text not null check (length(btrim(new_rule)) between 1 and 2000),
  affected text not null check (length(btrim(affected)) between 1 and 1000),
  action_required text not null check (length(btrim(action_required)) between 1 and 2000),
  action_due_on date,
  source_url text not null check (length(source_url) <= 2000 and source_url ~ '^https://(zakon\.rada\.gov\.ua|([a-z0-9-]+\.)?(kmu\.gov\.ua|mof\.gov\.ua|tax\.gov\.ua|golos\.com\.ua|ukurier\.gov\.ua))/[^[:space:]]+$'),
  published_at timestamptz not null default now()
);
create index tax_legislation_news_published_idx on public.tax_legislation_news (published_at desc);
alter table public.tax_legislation_news enable row level security;
revoke all on public.tax_legislation_news from public, anon, authenticated, service_role;
grant select on public.tax_legislation_news to authenticated;
grant select, insert on public.tax_legislation_news to service_role;
create policy tax_legislation_news_read on public.tax_legislation_news for select to authenticated
  using ((select app_private.acc_edit('acc.rules')));

create table public.tax_legislation_actions (
  id uuid primary key default gen_random_uuid(),
  news_id uuid not null references public.tax_legislation_news(id) on delete restrict,
  status text not null check (status in ('done','reopened')),
  note text not null check (length(btrim(note)) between 8 and 2000),
  actor_id uuid not null default auth.uid(),
  actor_name text not null default '',
  created_at timestamptz not null default now()
);
create index tax_legislation_actions_news_idx on public.tax_legislation_actions (news_id, created_at desc, id desc);
alter table public.tax_legislation_actions enable row level security;
revoke all on public.tax_legislation_actions from public, anon, authenticated, service_role;
grant select on public.tax_legislation_actions to authenticated;
grant insert (news_id, status, note) on public.tax_legislation_actions to authenticated;
grant select on public.tax_legislation_actions to service_role;

-- Actor and timestamp originate on the server, not from the browser.
create function app_private.tax_legislation_stamp() returns trigger
language plpgsql security invoker set search_path to '' as $$
begin
  if auth.uid() is null or not app_private.acc_edit('acc.rules') then
    raise exception using errcode='42501', message='not_allowed';
  end if;
  new.actor_id := auth.uid();
  select coalesce(nullif(btrim(u.full_name),''),'Бухгалтер') into new.actor_name
    from public.app_users u where u.user_id = auth.uid();
  new.actor_name := coalesce(new.actor_name,'Бухгалтер');
  new.created_at := clock_timestamp();
  new.note := btrim(new.note);
  return new;
end;
$$;
revoke all on function app_private.tax_legislation_stamp() from public, anon, authenticated;
create trigger tax_legislation_stamp before insert on public.tax_legislation_actions
for each row execute function app_private.tax_legislation_stamp();
create policy tax_legislation_actions_read on public.tax_legislation_actions for select to authenticated
  using ((select app_private.acc_edit('acc.rules')));
create policy tax_legislation_actions_append on public.tax_legislation_actions for insert to authenticated
  with check ((select app_private.acc_edit('acc.rules')) and actor_id = (select auth.uid()));
comment on table public.tax_legislation_news is 'Verified adopted Ukrainian legislation, inserted only by the scheduled monitor; no client writes.';
comment on table public.tax_legislation_actions is 'Append-only completion and reopening journal; no user updates/deletes.';
