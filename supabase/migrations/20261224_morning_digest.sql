-- DIGEST-001: персональная утренняя сводка на почту. Подготовлено на стенде, НЕ выпущено.
-- После применения ничего не рассылается: digest_settings.enabled = false, расписания, ключа и адреса почты нет (их ставит ops/digest/connect.sql).
-- Отправитель: supabase/functions/digest, почта фирмы (выбор владельца 24.12.2026); пароль только в секретах сервера.
-- Права считаются на сервере по пользователю (у ночного задания нет сеанса) по тем же таблицам user_access / user_scope, что и на сайте;
-- равенство с проверками сеанса закреплено тестом supabase/tests/digest. В письме только счётчики и статусы: без сумм, фамилий, назначений, реквизитов.
-- Откат: supabase/ops/digest/rollback.sql

-- ===== 1. Таблицы (закрыты от сайта, доступ только через функции ниже) =====
create table app_private.digest_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,          -- общий выключатель
  only_users uuid[] default '{}',                  -- пробный круг: только эти люди; null — все подходящие
  send_from time not null default '08:00', send_to time not null default '12:00',   -- окно отправки, Киев
  daily_limit int not null default 50 check (daily_limit between 1 and 300),        -- попыток отправки за сутки
  max_tries int not null default 3 check (max_tries between 1 and 5),
  send_empty boolean not null default false,       -- письмо «новых событий нет», если событий нет
  mail_user text, site text, send_url text,        -- с какой почты слать, адрес сайта для ссылок, адрес отправителя; в репозитории их нет
  last_run_at timestamptz, last_stop text          -- когда почта работала последний раз и почему остановилась
);
insert into app_private.digest_settings default values;

create table app_private.digest_prefs (            -- нет строки = сводка включена
  user_id uuid primary key references public.app_users(user_id) on delete cascade,
  enabled boolean not null default true,
  bad_addr text,                                   -- отпечаток адреса, с которого письмо вернулось
  updated_at timestamptz not null default now()
);

create table app_private.digest_outbox (           -- одна строка на человека и дату; ни адреса, ни текста письма здесь нет
  id bigint generated always as identity primary key,
  user_id uuid not null references public.app_users(user_id) on delete cascade,
  day date not null,                               -- за какой день сводка
  status text not null default 'queued' check (status in ('queued','sending','sent','delivered','bounced','failed','skipped','unknown')),
  reason text, addr_hash text not null, rights_hash text not null, lang text, items int,
  tries int not null default 0, next_try_at timestamptz not null default now(), lease_until timestamptz,
  provider_id text, created_at timestamptz not null default now(), sent_at timestamptz, updated_at timestamptz not null default now(),
  unique (user_id, day)
);
create unique index digest_outbox_provider on app_private.digest_outbox(provider_id) where provider_id is not null;
create index digest_outbox_queue on app_private.digest_outbox(next_try_at) where status in ('queued','sending');

create table app_private.digest_events (           -- безопасные метаданные: что и когда произошло
  id bigint generated always as identity primary key,
  outbox_id bigint not null references app_private.digest_outbox(id) on delete cascade,
  at timestamptz not null default now(), ev text not null, code text
);
create index digest_events_box on app_private.digest_events(outbox_id, at);
alter table app_private.digest_settings enable row level security;
alter table app_private.digest_prefs enable row level security;
alter table app_private.digest_outbox enable row level security;
alter table app_private.digest_events enable row level security;
revoke all on app_private.digest_settings, app_private.digest_prefs, app_private.digest_outbox, app_private.digest_events from public, anon, authenticated;

-- ===== 2. Права по пользователю =====
create or replace function app_private.dg_owner(u uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.app_users a where a.user_id = u and a.status = 'active' and a.role = 'owner') $$;
create or replace function app_private.dg_director(u uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.app_users a where a.user_id = u and a.status = 'active' and a.is_director and a.role is distinct from 'owner') $$;
create or replace function app_private.dg_view(u uuid, p_area text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.dg_owner(u) or exists (select 1 from public.app_users a join public.user_access x on x.user_id = a.user_id
    where a.user_id = u and a.status = 'active' and x.area = p_area and (x.can_view or x.can_edit)) $$;
create or replace function app_private.dg_edit(u uuid, p_area text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.dg_owner(u) or (not app_private.dg_director(u) and exists (select 1 from public.app_users a join public.user_access x on x.user_id = a.user_id
    join public.access_areas r on r.code = x.area where a.user_id = u and a.status = 'active' and x.area = p_area and x.can_edit and r.editable)) $$;
create or replace function app_private.dg_cos(u uuid) returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(c.id), '{}') from public.bank_companies c where app_private.dg_owner(u)
    or exists (select 1 from public.app_users a join public.user_scope s on s.user_id = a.user_id
               where a.user_id = u and a.status = 'active' and s.kind = 'company' and (s.ref = '*' or s.ref = c.id::text)) $$;
create or replace function app_private.dg_desk_ok(u uuid, p_desk uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.app_users a where a.user_id = u and a.status = 'active'
    and (p_desk is null or a.role = 'owner' or exists (select 1 from public.user_scope s where s.user_id = u and s.kind = 'desk' and (s.ref = '*' or s.ref = p_desk::text)))) $$;
create or replace function app_private.dg_wh_ok(u uuid, p_wh text) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.app_users a where a.user_id = u and a.status = 'active'
    and (a.role = 'owner' or exists (select 1 from public.user_scope s where s.user_id = u and s.kind = 'warehouse' and (s.ref = '*' or s.ref = p_wh)))) $$;
-- все склады документа, как onec_wh_all_ok
create or replace function app_private.dg_wh_all_ok(u uuid, p_data jsonb) returns boolean language sql stable security definer set search_path to '' as $$
  with w as (
    select split_part(p_data->>k, ':', 2) wh from unnest(array['Склад', 'СкладОрдер']) k where nullif(p_data->>k, '') is not null
    union select split_part(e->>'Склад', ':', 2) from jsonb_each(p_data) t, jsonb_array_elements(case when jsonb_typeof(t.value) = 'array' then t.value else '[]' end) e
     where t.key like 'ТЧ.%' and jsonb_typeof(e) = 'object' and nullif(e->>'Склад', '') is not null)
  select case when exists (select 1 from w) then not exists (select 1 from w where not app_private.dg_wh_ok(u, w.wh)) else app_private.dg_wh_ok(u, '') end $$;
-- отпечатки: изменились ли права или адрес между подготовкой и отправкой
create or replace function app_private.dg_rights_hash(u uuid) returns text language sql stable security definer set search_path to '' as $$
  select md5(concat_ws('|', (select concat_ws(',', a.status, a.role, a.is_director, a.is_admin, a.point_id) from public.app_users a where a.user_id = u),
    (select string_agg(concat_ws(':', x.area, x.can_view, x.can_edit), ',' order by x.area) from public.user_access x where x.user_id = u),
    (select string_agg(s.kind || ':' || s.ref, ',' order by s.kind, s.ref) from public.user_scope s where s.user_id = u),
    (select string_agg(d.id || ':' || d.active, ',' order by d.id) from public.fleet_drivers d where d.user_id = u),
    (select string_agg(g.id::text, ',' order by g.id) from public.sales_agents g where g.user_id = u))) $$;
create or replace function app_private.dg_addr_hash(u uuid) returns text language sql stable security definer set search_path to '' as $$
  select md5(u::text || lower(btrim(a.email))) from public.app_users a where a.user_id = u and btrim(coalesce(a.email, '')) <> '' $$;

-- Почему человеку не шлём (null — можно слать)
create or replace function app_private.digest_block(u uuid) returns text language plpgsql stable security definer set search_path to '' as $$
declare a public.app_users; x record; s app_private.digest_settings; p app_private.digest_prefs;
begin
  select * into a from public.app_users where user_id = u;
  if a.user_id is null or a.status is distinct from 'active' then return 'not_active'; end if;
  if btrim(coalesce(a.email, '')) = '' then return 'no_email'; end if;
  select email, email_confirmed_at, banned_until, deleted_at into x from auth.users where id = u;
  if not found or x.deleted_at is not null or x.banned_until > now() then return 'not_active'; end if;
  if x.email_confirmed_at is null then return 'email_unconfirmed'; end if;
  if lower(btrim(x.email)) is distinct from lower(btrim(a.email)) then return 'email_mismatch'; end if;  -- адрес меняется: ждём подтверждения
  -- уволен: у физлица есть сотрудник, и все его строки закрыты датой увольнения
  if a.role is distinct from 'owner' and exists (select 1 from public.employees e where e.person_id = a.person_id)
     and not exists (select 1 from public.employees e where e.person_id = a.person_id and (e.fired_on is null or e.fired_on >= (now() at time zone 'Europe/Kyiv')::date)) then return 'fired'; end if;
  select * into p from app_private.digest_prefs where user_id = u;
  if found and not p.enabled then return 'unsubscribed'; end if;
  if p.bad_addr = app_private.dg_addr_hash(u) then return 'bounced'; end if;
  select * into s from app_private.digest_settings where id = 1;
  if s.only_users is not null and not u = any (s.only_users) then return 'not_in_pilot'; end if;
  return null;
end $$;

-- ===== 3. Сводка за день: только счётчики =====
-- y — «Вчера», a — «Что требует внимания», n — «Что нового». stale = источник не обновился после конца этого дня: число неполное.
create or replace function app_private.digest_data(u uuid, p_day date, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare
  d0 timestamptz := p_day::timestamp at time zone 'Europe/Kyiv'; d1 timestamptz := (p_day + 1)::timestamp at time zone 'Europe/Kyiv';
  v_today date := (p_now at time zone 'Europe/Kyiv')::date; v_year int := extract(year from p_now at time zone 'Europe/Kyiv')::int;
  own boolean := app_private.dg_owner(u); cos uuid[] := app_private.dg_cos(u); taxes text[]; orgs text[]; me public.app_users;
  y jsonb := '[]'; a jsonb := '[]'; nw jsonb := '[]'; n int; m int; k int; by_co jsonb; st boolean; r record; drv bigint; ag bigint; viewer boolean; h jsonb; t timestamptz; w int := 0;
begin
  select * into me from public.app_users where user_id = u and status = 'active';
  if me.user_id is null then return null; end if;
  select coalesce(array_agg(c.tax_id), '{}') into taxes from public.bank_companies c where c.id = any (cos);
  select coalesce(array_agg(o.code_1c), '{}') into orgs from public.onec_orgs o where own or o.company_id = any (cos);   -- как my_orgs_1c

  -- Банк: свои переводы и взнос наличных не считаются; валюты не складываются, потому что сумм нет
  if app_private.dg_view(u, 'bank.journal') then
    select coalesce(sum(q.n), 0)::int, coalesce(jsonb_agg(jsonb_build_object('name', q.name, 'n', q.n) order by q.name) filter (where q.name is not null), '[]')
           || coalesce(jsonb_agg(jsonb_build_object('fop', q.cos, 'n', q.n)) filter (where q.name is null), '[]') into n, by_co
      from (select case when c.tax_id ~ '^\d{8}$' then c.name end as name, count(distinct c.id)::int cos, sum(d.n)::int n   -- название только у юрлиц: у ФОП это фамилия
              from public.bank_daily d join public.bank_companies c on c.tax_id = d.owner_tax_id
             where d.day = p_day and c.id = any (cos) and coalesce(d.internal_kind, '') not in ('self', 'cash_own') group by 1) q;
    select count(*)::int into m from public.bank_companies c where c.active and c.id = any (cos)
       and (c.last_success_at < d1 or c.last_success_at is null and c.token_status = 'работает');
    y := y || jsonb_build_object('k', 'bank', 'n', n, 'by', by_co, 'stale', m > 0);
    if m > 0 then a := a || jsonb_build_object('k', 'bank_stale', 'n', m); end if;
    select count(*)::int into n from public.bank_companies c where c.active and c.id = any (cos) and c.token_status in ('нужен новый токен', 'нет токена');
    a := a || jsonb_build_object('k', 'token', 'n', n);
    select count(*)::int into n from (
      select c.id from public.bank_companies c join public.tax_limits l on l.year = v_year and l.grp = c.tax_group and l.limit_uah > 0
        join public.bank_daily d on d.owner_tax_id = c.tax_id and d.day between make_date(v_year, 1, 1) and v_today and d.direction = 'C'
         and coalesce(d.internal_kind, '') not in ('self', 'cash_own') and not d.refund
       where c.active and c.id = any (cos) group by c.id, l.limit_uah having sum(d.amount) >= 0.95 * l.limit_uah) q;
    a := a || jsonb_build_object('k', 'limit', 'n', n);
  end if;
  if app_private.dg_view(u, 'bank.recon') then
    select count(*)::int into n from public.reconciliation_acts x where not x.agreed and x.mismatch_count > 0 and (own or x.company_code = any (taxes));
    a := a || jsonb_build_object('k', 'recon', 'n', n);
  end if;
  if app_private.dg_view(u, 'acc.ledger') then
    select max(l.run_at) into t from app_private.ledger_checks l;
    select count(*)::int into n from app_private.ledger_checks l where l.run_at = t and (own or l.company = any (cos))
       and (l.diffs > 0 or l.missing > 0 or l.gaps > 0 or l.duplicates > 0 or l.unposted > 0 or l.sync_issue or l.seq_issue);
    a := a || jsonb_build_object('k', 'ledger', 'n', n, 'stale', t is null or t < d1);
  end if;

  -- Касса: перемещения и обмен с банком отдельно, это не приход и не расход
  if app_private.dg_view(u, 'cash.journal') or app_private.dg_view(u, 'cash.book') then
    select count(*) filter (where o.direction = 'in' and o.kind not in ('from_bank', 'from_desk'))::int,
           count(*) filter (where o.direction = 'out' and o.kind not in ('to_bank', 'to_desk'))::int,
           count(*) filter (where o.kind in ('from_bank', 'to_bank', 'to_desk') or o.kind = 'from_desk' and not exists
             (select 1 from public.cash_ops p where p.id = o.pair_id and p.cancelled_at is null and app_private.dg_desk_ok(u, p.desk_id)))::int into n, m, k   -- перемещение между своими кассами — один раз
      from public.cash_ops o where o.op_at >= d0 and o.op_at < d1 and o.cancelled_at is null
       and app_private.dg_desk_ok(u, o.desk_id) and (o.company_id is null or own or o.company_id = any (cos));
    -- касса, которая ведётся в один-эс, полна только после обмена
    st := exists (select 1 from public.cash_desks c where c.active and app_private.dg_desk_ok(u, c.id) and app_private.desk_ledger(c.id, p_day) = '1c')
      and (select count(distinct split_part(l.note, ':', 1)) from public.exchange_1c_log l where l.at >= d1 and l.ok
             and split_part(l.note, ':', 1) in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер')) < 2;
    y := y || jsonb_build_object('k', 'cash', 'n', n + m + k, 'in', n, 'out', m, 'move', k, 'stale', st);
    select count(*)::int into n from public.cash_ops o where o.auto and o.checked_at is null and o.cancelled_at is null
       and app_private.dg_desk_ok(u, o.desk_id) and (o.company_id is null or own or o.company_id = any (cos));
    a := a || jsonb_build_object('k', 'cash_auto', 'n', n);
  end if;
  if app_private.dg_view(u, 'cash.journal') or app_private.dg_view(u, 'sales.handover') then
    select count(*) filter (where x.day = p_day)::int, count(*) filter (where x.cash_op_id is null)::int into n, m
      from public.cash_handovers x join public.cash_points pt on pt.id = x.point_id
     where x.cancelled_at is null and (app_private.dg_view(u, 'cash.journal') and app_private.dg_desk_ok(u, pt.desk_id) or app_private.dg_view(u, 'sales.handover') and x.point_id = me.point_id);
    y := y || jsonb_build_object('k', 'handover', 'n', n);
    a := a || jsonb_build_object('k', 'handover_wait', 'n', m);
  end if;

  -- Документы один-эс: вид документа, организация и все склады документа
  for r in select * from (values ('doc.receipt', 'Документ.ПоступлениеТоваровУслуг'), ('doc.receipt_ntt', 'Документ.ПоступлениеТоваровУслугВНТТ'), ('doc.receipt_proc', 'Документ.ПоступлениеИзПереработки'),
      ('doc.sale', 'Документ.РеализацияТоваровУслуг'), ('doc.ret', 'Документ.ВозвратТоваровОтПокупателя'), ('doc.retsup', 'Документ.ВозвратТоваровПоставщику'), ('doc.retntt', 'Документ.ВозвратТоваровПоставщикуИзНТТ')) z(area, meta) loop
    continue when not app_private.dg_view(u, r.area);
    select count(*)::int into n from public.onec_raw x where x.meta = r.meta and x.kind = 'doc' and not x.removed and x.doc_at >= d0 and x.doc_at < d1
       and split_part(x.data->>'Организация', ':', 2) = any (orgs) and app_private.dg_wh_all_ok(u, x.data);
    st := not exists (select 1 from public.exchange_1c_log l where l.at >= d1 and l.ok and split_part(l.note, ':', 1) = r.meta);
    if n = 0 and st then w := w + 1; else y := y || jsonb_build_object('k', r.area, 'n', n, 'stale', st); end if;
  end loop;
  if w > 0 then y := y || jsonb_build_object('k', 'doc_wait', 'n', w, 'stale', true); end if;   -- виды документов, по которым ещё ничего не пришло: одной строкой

  -- Молоко
  if app_private.dg_view(u, 'milk.docs') then
    select count(*)::int into n from app_private.milk_doc x where x.day = p_day and x.void_at is null;
    y := y || jsonb_build_object('k', 'milk', 'n', n);
  end if;
  if app_private.dg_view(u, 'milk.check') then
    select count(*)::int into n from app_private.milk_check x where x.status = 'open';
    h := app_private.milk_check_health();
    a := a || jsonb_build_object('k', 'milk_check', 'n', n, 'stale', h->>'state' is distinct from 'ok');
  end if;

  -- Автопарк: водитель — только свои рейсы и свой подотчёт
  if app_private.dg_view(u, 'fleet') then
    select x.id into drv from public.fleet_drivers x where x.user_id = u and x.active;
    viewer := app_private.dg_edit(u, 'fleet') and not exists (select 1 from public.fleet_drivers x where x.user_id = u) or app_private.dg_director(u) or drv is null;
    select count(*) filter (where s.day = p_day)::int, count(*) filter (where s.status = 'open' and s.day <= p_day)::int, count(*) filter (where s.status = 'closed')::int into n, m, k
      from public.fleet_shifts s where s.status <> 'cancelled' and (viewer or s.driver_id = drv);
    y := y || jsonb_build_object('k', case when viewer then 'trips' else 'trips_my' end, 'n', n);
    a := a || jsonb_build_object('k', 'trips_open', 'n', m);
    if viewer then a := a || jsonb_build_object('k', 'trips_wait', 'n', k);
    else a := a || jsonb_build_object('k', 'advance_my', 'n', jsonb_array_length(app_private.fleet_advances_json(drv)->'ops')); end if;
  end if;

  -- Заказы: торговый — только свои
  if app_private.dg_view(u, 'sales.orders') then
    select g.id into ag from public.sales_agents g where g.user_id = u and me.role <> 'owner' and not me.is_admin and not me.is_director;
    select count(*)::int into n from public.sales_orders o where o.order_date = p_day and (ag is null or o.agent_id = ag);
    y := y || jsonb_build_object('k', 'orders', 'n', n);
  end if;
  if app_private.dg_view(u, 'sales.crm') then
    select count(*)::int into n from (select distinct on (e.cp) e.due from app_private.crm_events e join public.counterparties c on c.id = e.cp
      where c.kind in ('buyer', 'external') order by e.cp, e.id desc) q where q.due <= v_today;
    a := a || jsonb_build_object('k', 'crm', 'n', n);
  end if;

  -- Заявки
  if app_private.dg_view(u, 'spend.all') then
    select count(*) filter (where s.created_at >= d0 and s.created_at < d1 and s.status <> 'draft')::int, count(*) filter (where s.status = 'pending')::int, count(*) filter (where s.status = 'approved')::int into n, m, k
      from public.spend_requests s where own or s.company_id = any (cos);
    y := y || jsonb_build_object('k', 'spend_new', 'n', n);
    a := a || jsonb_build_object('k', 'spend_wait', 'n', m) || jsonb_build_object('k', 'spend_pay', 'n', k);
  end if;
  if app_private.dg_view(u, 'spend.own') and not own then
    select count(*) filter (where s.status not in ('rejected', 'pending', 'draft'))::int, count(*) filter (where s.status = 'rejected')::int into n, m
      from public.spend_requests s where s.created_by = u and s.decided_at >= d0 and s.decided_at < d1;
    y := y || jsonb_build_object('k', 'spend_my_ok', 'n', n) || jsonb_build_object('k', 'spend_my_no', 'n', m);
  end if;

  -- Своё у каждого: задания (без названий), переписка в «Замечаниях»; запросы доступа — тем, кто меняет «Пользователей»
  select count(*) filter (where x.created_at >= d0 and x.created_at < d1 and x.created_by <> u)::int, count(*) filter (where x.status = 'open')::int, count(*) filter (where x.status = 'open' and x.due < v_today)::int into n, m, k
    from public.tasks x where x.assignee = u;
  y := y || jsonb_build_object('k', 'tasks_new', 'n', n);
  a := a || jsonb_build_object('k', 'tasks', 'n', m, 'late', k);
  select count(*)::int into n from public.feedback f
    left join lateral (select x.id, x.author_id from public.feedback_msgs x where x.fb_id = f.id order by x.id desc limit 1) l on true
    left join public.feedback_reads q on q.fb_id = f.id and q.user_id = u
   where (q.fb_id is null and f.author_id is distinct from u) or (l.id > coalesce(q.last_id, 0) and l.author_id is distinct from u);
  a := a || jsonb_build_object('k', 'feedback', 'n', n);
  if app_private.dg_edit(u, 'sys.users') then
    select (select count(*) from public.app_users x where x.status = 'pending') + (select count(*) from public.password_reset_requests x where x.status = 'pending') into n;
    a := a || jsonb_build_object('k', 'users', 'n', n);
  end if;

  -- Что нового: только выпуски, где разработчик указал разделы (areas) и короткий текст на трёх языках (news); чужие разделы не показываются
  select coalesce(jsonb_agg(jsonb_build_object('ru', left(x.new_data->'news'->>'ru', 160), 'uk', left(x.new_data->'news'->>'uk', 160), 'en', left(x.new_data->'news'->>'en', 160)) order by x.at), '[]') into nw
    from (select * from public.audit_log l where l.section = 'site' and l.action = 'release' and l.at >= d0 and l.at < d1
           and jsonb_typeof(l.new_data->'areas') = 'array' and jsonb_typeof(l.new_data->'news') = 'object'
           and exists (select 1 from jsonb_array_elements_text(l.new_data->'areas') z where z = '*' or app_private.dg_view(u, z)) order by l.at limit 5) x;

  -- нулевые строки остаются только там, где источник неполный: «нет данных» не равно «ничего не было»
  select coalesce(jsonb_agg(e order by o), '[]') into y from jsonb_array_elements(y) with ordinality z(e, o) where (e->>'n')::int > 0 or (e->>'stale')::boolean;
  select coalesce(jsonb_agg(e order by o), '[]') into a from jsonb_array_elements(a) with ordinality z(e, o) where (e->>'n')::int > 0 or (e->>'stale')::boolean;
  return jsonb_build_object('day', p_day, 'y', y, 'a', a, 'n', nw);
end $$;

-- ===== 4. Очередь =====
create or replace function app_private.digest_ev(p_box bigint, p_ev text, p_code text default null) returns int language sql security definer set search_path to '' as $$
  insert into app_private.digest_events(outbox_id, ev, code) values (p_box, p_ev, left(regexp_replace(p_code, '[^a-zA-Z0-9_.-]', '', 'g'), 60)) returning 1 $$;   -- в код не попадёт ни адрес, ни текст

-- Утром: по строке на каждого, кому можно слать. Повторный запуск ничего не добавляет.
create or replace function app_private.digest_prepare(p_now timestamptz default now()) returns int language plpgsql security definer set search_path to '' as $$
declare s app_private.digest_settings; tm time := (p_now at time zone 'Europe/Kyiv')::time; n int;
begin
  select * into s from app_private.digest_settings where id = 1;
  if not s.enabled or tm < s.send_from or tm >= s.send_to then return 0; end if;
  with x as (insert into app_private.digest_outbox(user_id, day, addr_hash, rights_hash, next_try_at)
    select a.user_id, (p_now at time zone 'Europe/Kyiv')::date - 1, app_private.dg_addr_hash(a.user_id), app_private.dg_rights_hash(a.user_id), p_now
      from public.app_users a where a.status = 'active' and app_private.digest_block(a.user_id) is null
    on conflict (user_id, day) do nothing returning id)
  select count(app_private.digest_ev(id, 'queued')) into n from x;
  return n;
end $$;

-- Следующее письмо для отправителя (по одному): права, адрес и подписка проверяются заново, сводка считается в этот момент и нигде не хранится.
create or replace function app_private.digest_next(p_now timestamptz default now()) returns jsonb language plpgsql security definer set search_path to '' as $$
declare s app_private.digest_settings; b app_private.digest_outbox; k date := (p_now at time zone 'Europe/Kyiv')::date; tm time := (p_now at time zone 'Europe/Kyiv')::time; why text; d jsonb; v_lang text; v_mail text; rh text; n int;
begin
  perform pg_advisory_xact_lock(hashtext('adonai_digest'));
  select * into s from app_private.digest_settings where id = 1;
  -- отправитель пропал посреди письма: ушло оно или нет — неизвестно, второй раз не шлём
  with x as (update app_private.digest_outbox set status = 'unknown', reason = 'no_answer', updated_at = p_now where status = 'sending' and lease_until < p_now returning id)
  select count(app_private.digest_ev(id, 'unknown', 'no_answer')) into n from x;
  if not s.enabled then return null; end if;
  with x as (update app_private.digest_outbox set status = case when tries > 0 then 'failed' else 'skipped' end, reason = 'too_late', updated_at = p_now
              where status = 'queued' and (day < k - 1 or tm >= s.send_to) returning id)
  select count(app_private.digest_ev(id, 'stopped', 'too_late')) into n from x;
  if tm < s.send_from or tm >= s.send_to then return null; end if;
  if (select count(*) from app_private.digest_events e where e.ev = 'sending' and e.at >= k::timestamp at time zone 'Europe/Kyiv') >= s.daily_limit then return jsonb_build_object('stop', 'daily_limit'); end if;
  loop
    select * into b from app_private.digest_outbox where status = 'queued' and next_try_at <= p_now and day = k - 1 order by next_try_at, id limit 1 for update skip locked;
    if b.id is null then return null; end if;
    why := app_private.digest_block(b.user_id);
    if why is null and app_private.dg_addr_hash(b.user_id) is distinct from b.addr_hash then why := 'address_changed'; end if;   -- новый адрес получит завтрашнюю сводку
    if why is null then
      rh := app_private.dg_rights_hash(b.user_id);
      if rh is distinct from b.rights_hash then perform app_private.digest_ev(b.id, 'rights_changed'); end if;
      d := app_private.digest_data(b.user_id, b.day, p_now);
      if d is null then why := 'not_active';
      elsif jsonb_array_length(d->'y') + jsonb_array_length(d->'a') + jsonb_array_length(d->'n') = 0 and not s.send_empty then why := 'empty'; end if;
    end if;
    if why is not null then
      update app_private.digest_outbox set status = 'skipped', reason = why, updated_at = p_now where id = b.id;
      perform app_private.digest_ev(b.id, 'skipped', why); continue;
    end if;
    select coalesce(nullif(a.lang, ''), 'ru'), btrim(a.email) into v_lang, v_mail from public.app_users a where a.user_id = b.user_id;
    if v_lang not in ('ru', 'uk', 'en') then v_lang := 'ru'; end if;
    update app_private.digest_outbox set status = 'sending', tries = tries + 1, lease_until = p_now + interval '10 minutes', rights_hash = rh, lang = v_lang,
      items = jsonb_array_length(d->'y') + jsonb_array_length(d->'a') + jsonb_array_length(d->'n'), updated_at = p_now where id = b.id;
    insert into app_private.digest_events(outbox_id, at, ev) values (b.id, p_now, 'sending');
    return jsonb_build_object('id', b.id, 'key', 'digest-' || b.id, 'to', v_mail, 'lang', v_lang, 'data', d);
  end loop;
end $$;

-- Ответ отправителя: sent | temp (повторить позже) | perm (не повторять) | wait (не работает сама почта: через час, попытка не потрачена)
-- | unknown (письмо отдано, ответа нет: второй раз не шлём)
create or replace function app_private.digest_result(p_id bigint, p_result text, p_provider_id text default null, p_code text default null, p_now timestamptz default now()) returns text
language plpgsql security definer set search_path to '' as $$
declare b app_private.digest_outbox; mx int := (select max_tries from app_private.digest_settings where id = 1); st text;
begin
  select * into b from app_private.digest_outbox where id = p_id for update;
  if b.id is null or p_result not in ('sent', 'temp', 'perm', 'wait', 'unknown') then raise exception using errcode = '22023', message = 'bad_result'; end if;
  if not (b.status = 'sending' or b.status = 'unknown' and p_result = 'sent') then return b.status; end if;   -- повторный или поздний ответ ничего не портит
  st := case p_result when 'sent' then 'sent' when 'perm' then 'failed' when 'wait' then 'queued' when 'unknown' then 'unknown' else case when b.tries < mx then 'queued' else 'failed' end end;
  update app_private.digest_outbox set status = st, provider_id = coalesce(left(p_provider_id, 120), provider_id), lease_until = null, updated_at = p_now,
    reason = case st when 'sent' then null when 'unknown' then 'no_answer' else 'provider' end, tries = case when p_result = 'wait' then b.tries - 1 else b.tries end, sent_at = case when st = 'sent' then p_now end,
    next_try_at = case when p_result = 'wait' then p_now + interval '1 hour' when st = 'queued' then p_now + make_interval(mins => 10 * b.tries) else next_try_at end where id = p_id;
  perform app_private.digest_ev(p_id, case when p_result = 'wait' then 'wait' when st = 'queued' then 'retry' else st end, p_code);
  return st;
end $$;

-- Уведомление почтовой службы о доставке: delivered | bounced | complaint
create or replace function app_private.digest_delivery(p_provider_id text, p_event text, p_now timestamptz default now()) returns text language plpgsql security definer set search_path to '' as $$
declare b app_private.digest_outbox;
begin
  if p_event not in ('delivered', 'bounced', 'complaint') then raise exception using errcode = '22023', message = 'bad_event'; end if;
  select * into b from app_private.digest_outbox where provider_id = p_provider_id for update;
  if b.id is null then return null; end if;
  if p_event = 'delivered' and b.status <> 'sent' then return b.status; end if;
  update app_private.digest_outbox set status = case p_event when 'bounced' then 'bounced' else 'delivered' end, updated_at = p_now where id = b.id;
  perform app_private.digest_ev(b.id, p_event);
  if p_event = 'bounced' then     -- на этот адрес больше не пишем, пока он не сменится
    insert into app_private.digest_prefs(user_id, bad_addr) values (b.user_id, b.addr_hash) on conflict (user_id) do update set bad_addr = excluded.bad_addr, updated_at = now();
  elsif p_event = 'complaint' then
    insert into app_private.digest_prefs(user_id, enabled) values (b.user_id, false) on conflict (user_id) do update set enabled = false, updated_at = now();
  end if;
  return p_event;
end $$;

-- ===== 5. Для сайта =====
-- Своя настройка: digest_my() — прочитать, digest_my({"enabled": false}) — отписаться
create or replace function public.digest_my(p jsonb default '{}') returns jsonb language plpgsql security definer set search_path to '' as $$
declare u uuid := auth.uid(); why text;
begin
  if u is null or not app_private.me_active() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if jsonb_typeof(p->'enabled') = 'boolean' then
    insert into app_private.digest_prefs(user_id, enabled) values (u, (p->>'enabled')::boolean) on conflict (user_id) do update set enabled = excluded.enabled, updated_at = now();
  end if;
  why := app_private.digest_block(u);
  return jsonb_build_object('enabled', coalesce((select enabled from app_private.digest_prefs where user_id = u), true),
    'live', (select enabled from app_private.digest_settings where id = 1) and why is distinct from 'not_in_pilot',
    'why', case when why in ('no_email', 'email_unconfirmed', 'email_mismatch', 'bounced') then why end);
end $$;
-- Доставка: владелец и тот, кто меняет «Пользователей». Только статусы — ни содержимого писем, ни числа строк в них.
create or replace function public.digest_status() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not (app_private.is_owner() or app_private.acc_edit('sys.users')) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return (select jsonb_build_object('live', enabled, 'run', last_run_at, 'stop', last_stop) from app_private.digest_settings where id = 1) || jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', a.user_id, 'name', coalesce(nullif(a.full_name, ''), a.email), 'why', app_private.digest_block(a.user_id),
      'day', b.day, 'status', b.status, 'reason', b.reason, 'tries', b.tries, 'at', b.updated_at) order by coalesce(nullif(a.full_name, ''), a.email))
      from public.app_users a left join lateral (select * from app_private.digest_outbox o where o.user_id = a.user_id order by o.day desc limit 1) b on true where a.status = 'active'), '[]'));
end $$;

-- ===== 6. Для отправителя (Edge Function digest под служебным ключом) =====
-- Ключ между базой и отправителем лежит в Vault; чужому ключу — null. Пароля почты в базе нет.
create or replace function public.digest_send_open(p_key text) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare k text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_digest_key';
  if k is null or p_key is distinct from k then return null; end if;
  return (select jsonb_build_object('enabled', enabled, 'user', mail_user, 'site', site) from app_private.digest_settings where id = 1);
end $$;
create or replace function public.digest_send_done(p_stop text default null) returns void language sql security definer set search_path to '' as $$
  update app_private.digest_settings set last_run_at = now(), last_stop = left(regexp_replace(p_stop, '[^a-zA-Z0-9_.-]', '', 'g'), 60) where id = 1 $$;
-- Разбудить отправителя, только если есть готовые письма. Подготовка очереди (digest_prepare) — отдельное задание: отправитель видит только сохранённое.
create or replace function app_private.digest_tick() returns text language plpgsql security definer set search_path to '' as $$
declare s app_private.digest_settings; k text; r extensions.http_response; tm time := (now() at time zone 'Europe/Kyiv')::time;
begin
  select * into s from app_private.digest_settings where id = 1;
  if not s.enabled or s.send_url is null or tm < s.send_from or tm >= s.send_to then return 'off'; end if;
  if not exists (select 1 from app_private.digest_outbox where status = 'queued' and next_try_at <= now() or status = 'sending' and lease_until < now()) then return 'empty'; end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'adonai_digest_key';
  if k is null then return 'no_key'; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '100');
  begin
    r := extensions.http(('POST', s.send_url, array[extensions.http_header('x-adonai-digest', k)], 'application/json', '{}')::extensions.http_request);
  exception when others then return 'no_answer';   -- отправитель сам записывает каждый итог; пропавшее письмо станет «неизвестно», а не повтором
  end;
  return r.status::text;
end $$;
create or replace function public.digest_send_next() returns jsonb language sql security definer set search_path to '' as $$ select app_private.digest_next() $$;
create or replace function public.digest_send_result(p_id bigint, p_result text, p_provider_id text default null, p_code text default null) returns text language sql security definer set search_path to '' as $$
  select app_private.digest_result(p_id, p_result, p_provider_id, p_code) $$;
create or replace function public.digest_send_event(p_provider_id text, p_event text) returns text language sql security definer set search_path to '' as $$ select app_private.digest_delivery(p_provider_id, p_event) $$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app_private', 'public') and (p.proname like 'digest\_%' or p.proname like 'dg\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f); end loop;
end $$;
grant execute on function public.digest_my(jsonb), public.digest_status() to authenticated;
grant execute on function public.digest_send_next(), public.digest_send_result(bigint, text, text, text), public.digest_send_event(text, text), public.digest_send_open(text), public.digest_send_done(text) to service_role;

-- ===== 7. Выпуски сайта: разделы и короткий текст для «Что нового» =====
do $$
declare f text := pg_get_functiondef('app_private.site_releases_sync()'::regprocedure); g text;
begin
  if position('''areas''' in f) > 0 then return; end if;
  g := replace(f, $q$'changed', e->'changed'$q$, $q$'changed', e->'changed', 'areas', e->'areas', 'news', e->'news'$q$);
  if g = f then raise exception 'site_releases_sync changed, patch by hand'; end if;
  execute g;
end $$;
