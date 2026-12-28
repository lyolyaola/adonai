-- Чеки за наличные в обороте ФОП (Оля, 28.12.2026: «наличные, сколько пробито, это же тоже увеличивает оборот ФОПу» → «Сделай загрузку»).
-- Источник: «Детальний звіт з ПРРО «Каса»» ПриватБанка (PDF). Файл разбирает браузер, сюда приходят только точка, период и суммы наличными.
-- Оборот для лимита = банк + наличные чеки − возвраты наличными. Карта в отчёте не берётся: она уже есть в банке.
-- Взнос этой же выручки на счёт второй раз доходом не считается. Банк и касса не меняются, права никому не добавляются.
begin;

create table if not exists public.fop_cash (
  id bigint generated always as identity primary key,
  load_id uuid not null,
  company_id uuid not null references public.bank_companies (id),
  point text not null check (length(point) between 1 and 160),
  d_from date not null,
  d_to date not null,
  sale numeric(14,2) not null check (sale >= 0),
  ret numeric(14,2) not null default 0 check (ret >= 0),
  n_sale integer not null default 0 check (n_sale >= 0),
  n_ret integer not null default 0 check (n_ret >= 0),
  created_at timestamptz not null default now(),
  created_by uuid,
  created_name text,
  void_at timestamptz,
  void_name text,
  void_why text check (void_why in ('replaced', 'removed')),
  constraint fop_cash_days check (d_to >= d_from and d_to - d_from <= 30 and extract(year from d_from) = extract(year from d_to)));
create index if not exists fop_cash_live on public.fop_cash (company_id, d_from) where void_at is null;
create index if not exists fop_cash_load on public.fop_cash (load_id);
comment on table public.fop_cash is 'Наличные чеки ФОП из отчёта «Каса» ПриватБанка: точка, период, продажи и возвраты. Действуют строки без void_at';

-- читают те же люди и по тем же организациям, что и обороты банка; пишет только fop_cash_save / fop_cash_del
alter table public.fop_cash enable row level security;
revoke all on public.fop_cash from public, anon, authenticated;
grant select on public.fop_cash to authenticated;
drop policy if exists mfa_gate on public.fop_cash;
create policy mfa_gate on public.fop_cash as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
drop policy if exists fop_cash_read on public.fop_cash;
create policy fop_cash_read on public.fop_cash for select to authenticated
  using ((select app_private.acc_view('bank.journal')) and ((select app_private.is_owner()) or company_id = any ((select app_private.my_companies())::uuid[])));
do $$ begin perform app_private.ro_guard_all(); end $$;   -- директор только смотрит

-- одна и та же точка, даже если пробелы, кавычки или регистр другие
create or replace function app_private.fop_cash_key(p text) returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(translate(lower(coalesce(p, '')), '«»"“”„''’`', ''), '\s+', ' ', 'g')) $$;

-- Платежи банка люди читают только через функции. Эти две отдают одну сумму и число точек, и только по организациям, чей банк человек видит (без входа — фоновые письма)
create or replace function app_private.fop_cash_may(p_code text) returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is null or app_private.aal_ok() and app_private.acc_view('bank.journal') and (app_private.is_owner() or p_code = any (app_private.my_tax_ids())) $$;

-- внесённая на счёт выручка, которую банк уже посчитал доходом, хотя она пробита чеками за наличные
create or replace function app_private.fop_cash_dup(p_code text, p_from date, p_to date) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(t.amount_uah), 0) from public.bank_transactions t
   where app_private.fop_cash_may(p_code) and t.owner_tax_id = p_code and app_private.dmy(t.source_dat_od) between p_from and p_to
     and t.direction = 'C' and t.source_aut_cntr_crf is distinct from t.owner_tax_id
     and t.source_osnd ~* '(внес|взнос|здан|сдач|інкас|инкас|зарахув).{0,60}(готів|вируч|выруч|налич)|^\s*((торг|готів|налич)\S*\s+)?(виручк|выручк)'
     and t.source_osnd !~* '^cmps|повернен|возврат|повернут|власн\w* кошт' $$;

-- сколько разных точек приносило ФОП оплаты картой по месяцам: подсказка, что в отчёт попали не все
create or replace function app_private.fop_cash_terms(p_code text, p_year int) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_object_agg(z.m, z.n) from (
    select to_char(app_private.dmy(t.source_dat_od), 'YYYY-MM') m, count(distinct (regexp_match(t.source_osnd, '^cmps:[^,]*,(.*?)\s+к[iі]льк', 'i'))[1])::int n
      from public.bank_transactions t where app_private.fop_cash_may(p_code) and t.owner_tax_id = p_code and app_private.dmy(t.source_dat_od) between make_date(p_year, 1, 1) and make_date(p_year, 12, 31)
       and t.direction = 'C' and t.source_osnd ~* '^cmps' group by 1) z $$;

-- Наличные по ФОП за период
create or replace function app_private.fop_cash_sum(p_from date, p_to date)
returns table (code text, cash numeric, dup numeric, d_from date, d_to date) language sql stable set search_path = '' as $$
  with r as (
    select c.tax_id code, sum(x.sale - x.ret) v, min(x.d_from) f, max(x.d_to) t
      from public.fop_cash x join public.bank_companies c on c.id = x.company_id
     where x.void_at is null and x.d_from >= p_from and x.d_to <= p_to group by 1)
  select r.code, r.v, app_private.fop_cash_dup(r.code, greatest(r.f, p_from), least(r.t + 7, p_to)), r.f, r.t from r $$;

-- Доход для лимита: те же столбцы, что у bank_daily, чтобы прежние расчёты брали его вместо банка
create or replace function app_private.fop_income(p_from date, p_to date)
returns table (owner_tax_id text, day date, direction text, internal_kind text, refund boolean, amount numeric, src text) language sql stable set search_path = '' as $$
  select d.owner_tax_id, p_to, 'C'::text, null::text, false, sum(d.amount), 'bank'::text from public.bank_daily d
   where d.day between p_from and p_to and d.direction = 'C' and coalesce(d.internal_kind, '') not in ('self', 'cash_own') and not d.refund group by 1
  union all
  select s.code, p_to, 'C', null, false, z.v, z.k from app_private.fop_cash_sum(p_from, p_to) s
   cross join lateral (values (s.cash, 'cash'), (-s.dup, 'bank')) z(v, k) where z.k = 'cash' or z.v <> 0 $$;

-- За какие месяцы наличных чеков нет: с первого месяца, когда у ФОП были оплаты картой через терминал. Текущему месяцу хватает любого отчёта
create or replace function app_private.fop_cash_miss(p_from date, p_to date)
returns table (code text, months text[]) language sql stable set search_path = '' as $$
  with pos as (
    select d.owner_tax_id code, min(d.day) f from public.bank_daily d
     where d.day between p_from and p_to and d.direction = 'C' and d.counterparty ilike 'розрахунки з еквайринг%' group by 1),
  live as (select c.tax_id code, x.d_from f, x.d_to t from public.fop_cash x join public.bank_companies c on c.id = x.company_id
     where x.void_at is null and x.d_from >= p_from and x.d_to <= p_to group by 1, 2, 3),
  m as (select p.code, g::date m0, greatest(g::date, p.f) a, least((g + interval '1 month')::date - 1, p_to) b, (g + interval '1 month')::date - 1 full_to
     from pos p cross join lateral generate_series(date_trunc('month', p.f::timestamp), date_trunc('month', p_to::timestamp), interval '1 month') g)
  select p.code, coalesce(array_agg(to_char(m.m0, 'YYYY-MM') order by m.m0) filter (where
      case when m.full_to > p_to then not exists (select 1 from live l where l.code = m.code and l.t >= m.m0 and l.f <= m.b)
           else exists (select 1 from generate_series(m.a::timestamp, m.b::timestamp, interval '1 day') x where not exists (select 1 from live l where l.code = m.code and x::date between l.f and l.t)) end), '{}')
    from pos p join m on m.code = p.code group by 1 $$;

create or replace function app_private.app_tax_limits__raw(p_year integer default null) returns json
language plpgsql stable set search_path = '' as $function$
declare
  today date := (now() at time zone 'Europe/Kyiv')::date;
  y int := coalesce(p_year, extract(year from (now() at time zone 'Europe/Kyiv'))::int);
  f date := make_date(y, 1, 1);
  t date := least(make_date(y, 12, 31), today);
  r json;
begin
  if y < 2020 or y > 2100 then raise exception using errcode = '22023', message = 'bad_year'; end if;
  with inc as (
    select d.owner_tax_id code, sum(d.amount) v, coalesce(sum(d.amount) filter (where d.src = 'bank'), 0) bank, sum(d.amount) filter (where d.src = 'cash') cash
      from app_private.fop_income(f, t) d group by 1),
  co as (
    select c.id, c.name, c.tax_id, c.tax_group, c.tax_group_confirmed, l.limit_uah, coalesce(i.v, 0) v, coalesce(i.bank, 0) bank, i.cash, s.dup, s.d_from, s.d_to, m.months
      from public.bank_companies c
      left join public.tax_limits l on l.year = y and l.grp = c.tax_group
      left join inc i on i.code = c.tax_id
      left join app_private.fop_cash_sum(f, t) s on s.code = c.tax_id
      left join app_private.fop_cash_miss(f, t) m on m.code = c.tax_id)
  -- v — банк и наличные вместе; bank, cash — по отдельности (cash = null: чеки не загружены); miss — месяцы без наличных чеков (null: терминала нет)
  select json_agg(json_build_object('id', id, 'k', name, 'code', tax_id, 'g', tax_group, 'ok', tax_group_confirmed,
      'lim', limit_uah, 'v', round(v, 2), 'pct', case when limit_uah > 0 then round(100 * v / limit_uah, 1) end,
      'bank', round(bank, 2), 'cash', round(cash, 2), 'dup', round(dup, 2), 'cash_from', d_from, 'cash_to', d_to, 'miss', months)
    order by (case when limit_uah > 0 then v / limit_uah end) desc nulls last, v desc) into r from co;
  return json_build_object('dataset', 'limits', 'year', y, 'from', f, 'to', t, 'edit', app_private.can_tax_group(),
    'cash_ok', app_private.acc_view('bank.journal'),
    'source', (select min(source) from public.tax_limits where year = y),
    'limits', (select json_object_agg(grp, limit_uah) from public.tax_limits where year = y),
    'rows', coalesce(r, '[]'::json));
end $function$;

-- Главная, утренний экран и письма: тот же доход, что в лимите. Меняется только источник, остальной текст функций остаётся как есть
do $$
declare x record; d text;
begin
  for x in select * from (values
    ('app_private.home_issues()', E'from public.bank_daily d\n        where d.day between make_date(v_year, 1, 1) and v_today'),
    ('app_private.morning_brief()', E'from public.bank_daily d\n       where d.day between make_date(v_year, 1, 1) and v_today'),
    ('app_private.digest_data(uuid,date,timestamptz)', 'join public.bank_daily d on d.owner_tax_id = c.tax_id and d.day between make_date(v_year, 1, 1) and v_today')) v(fn, was)
  loop
    d := pg_get_functiondef(x.fn::regprocedure);
    if position(replace(x.was, 'public.bank_daily d', 'app_private.fop_income(make_date(v_year, 1, 1), v_today) d') in d) > 0 then continue; end if;   -- уже заменено
    if (length(d) - length(replace(d, x.was, ''))) <> length(x.was) then raise exception 'fop_cash: в % нет ожидаемого места', x.fn; end if;
    execute replace(d, x.was, replace(x.was, 'public.bank_daily d', 'app_private.fop_income(make_date(v_year, 1, 1), v_today) d'));
  end loop;
end $$;

-- Окно «Наличные чеки»: что загружено, по каким точкам, и к какому ФОП относится точка
create or replace function public.fop_cash_open(p jsonb default '{}') returns jsonb language plpgsql stable set search_path = '' as $$
declare y int := coalesce((p->>'year')::int, extract(year from (now() at time zone 'Europe/Kyiv'))::int);
begin
  if not app_private.acc_view('bank.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  return app_private.out_mask(jsonb_build_object(
    'edit', app_private.can_tax_group(), 'lim', app_private.app_tax_limits__raw(y)::jsonb,
    'loads', (select coalesce(jsonb_agg(to_jsonb(q) order by q.d_from desc, q.at desc), '[]') from (
        select x.load_id id, x.company_id co, x.d_from, x.d_to, sum(x.sale) sale, sum(x.ret) ret, sum(x.n_sale)::int n, max(x.created_at) at, max(x.created_name) who,
               jsonb_agg(jsonb_build_object('p', x.point, 'sale', x.sale, 'ret', x.ret) order by x.point) points
          from public.fop_cash x where x.void_at is null and extract(year from x.d_from) = y group by 1, 2, 3, 4) q),
    'points', (select coalesce(jsonb_agg(distinct jsonb_build_object('p', app_private.fop_cash_key(x.point), 'co', x.company_id)), '[]') from public.fop_cash x where x.void_at is null or x.void_why = 'replaced'),
    'terms', (select coalesce(jsonb_object_agg(c.tax_id, app_private.fop_cash_terms(c.tax_id, y)), '{}') from public.bank_companies c where c.tax_group is not null)));
end $$;

/* Запись одного отчёта. check = true — только показать, что произойдёт. Суммы в копейках.
   Та же точка: период внутри нового — старая строка заменяется; пересекается краем — отказ, иначе дни посчитаются дважды. */
create or replace function public.fop_cash_save(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare co uuid := (p->>'company')::uuid; f date := (p->>'from')::date; t date := (p->>'to')::date; pts jsonb := p->'points';
  today date := (now() at time zone 'Europe/Kyiv')::date; ld uuid := gen_random_uuid(); who text; nw jsonb; x record; o record; n_old int := 0; same int := 0; n_pts int;
begin
  if not (app_private.can_tax_group() and app_private.acc_view('bank.journal') and app_private.co_ok(co)) or app_private.is_director() then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if f is null or t is null or t < f or t - f > 30 or extract(year from f) <> extract(year from t) or f < date '2020-01-01' or t > today then raise exception using errcode = '22023', message = 'bad_period'; end if;
  if jsonb_typeof(pts) is distinct from 'array' or jsonb_array_length(pts) not between 1 and 60 then raise exception using errcode = '22023', message = 'bad_points'; end if;
  select jsonb_agg(jsonb_build_object('point', btrim(regexp_replace(e->>'p', '\s+', ' ', 'g')), 'k', app_private.fop_cash_key(e->>'p'), 'sale', (e->>'sale')::bigint / 100.0, 'ret', coalesce((e->>'ret')::bigint, 0) / 100.0,
      'n_sale', coalesce((e->>'n')::int, 0), 'n_ret', coalesce((e->>'nr')::int, 0))), count(*) into nw, n_pts from jsonb_array_elements(pts) e;
  if exists (select 1 from jsonb_to_recordset(nw) n(point text, k text, sale numeric, ret numeric, n_sale int, n_ret int) where coalesce(k, '') = '' or length(point) > 160 or sale is null or sale < 0 or ret < 0 or sale > 100000000 or ret > 100000000) or (select count(distinct k) from jsonb_to_recordset(nw) n(point text, k text, sale numeric, ret numeric, n_sale int, n_ret int)) <> n_pts then
    raise exception using errcode = '22023', message = 'bad_points'; end if;
  perform pg_advisory_xact_lock(hashtext('fop_cash'));
  for x in select * from jsonb_to_recordset(nw) n(point text, k text, sale numeric, ret numeric, n_sale int, n_ret int) loop
    -- тот же отчёт уже записан другому ФОП
    if exists (select 1 from public.fop_cash c where c.void_at is null and c.company_id <> co and app_private.fop_cash_key(c.point) = x.k and c.d_from <= t and c.d_to >= f and c.sale = x.sale and c.ret = x.ret and c.n_sale = x.n_sale and x.sale > 0) then
      raise exception using errcode = '22023', message = 'other_fop'; end if;
    for o in select * from public.fop_cash c where c.void_at is null and c.company_id = co and app_private.fop_cash_key(c.point) = x.k and c.d_from <= t and c.d_to >= f loop
      if o.d_from < f or o.d_to > t then
        raise exception using errcode = '22023', message = 'overlap ' || to_char(o.d_from, 'DD.MM') || '–' || to_char(o.d_to, 'DD.MM'); end if;
      n_old := n_old + 1; if o.d_from = f and o.d_to = t and o.sale = x.sale and o.ret = x.ret and o.n_sale = x.n_sale and o.n_ret = x.n_ret then same := same + 1; end if;
    end loop;
  end loop;
  if same = n_pts then return jsonb_build_object('ok', true, 'same', true); end if;   -- этот же отчёт уже загружен: ничего не меняем
  if coalesce((p->>'check')::boolean, false) then return jsonb_build_object('ok', true, 'old', n_old); end if;
  select w.uname into who from app_private.audit_who() w;
  update public.fop_cash c set void_at = now(), void_name = who, void_why = 'replaced' from jsonb_to_recordset(nw) z(point text, k text, sale numeric, ret numeric, n_sale int, n_ret int)
   where c.void_at is null and c.company_id = co and app_private.fop_cash_key(c.point) = z.k and c.d_from >= f and c.d_to <= t;
  insert into public.fop_cash (load_id, company_id, point, d_from, d_to, sale, ret, n_sale, n_ret, created_by, created_name)
    select ld, co, point, f, t, sale, ret, n_sale, n_ret, auth.uid(), who from jsonb_to_recordset(nw) n(point text, k text, sale numeric, ret numeric, n_sale int, n_ret int);
  insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data)
    select auth.uid(), who, 'bank', 'fop_cash', ld::text, 'insert', jsonb_build_object('note', 'Наличные чеки: ' || (select name from public.bank_companies where id = co) || ', ' || to_char(f, 'DD.MM.YYYY') || '–' || to_char(t, 'DD.MM.YYYY') || ', '
      || to_char(sum(sale - ret), 'FM999999999990.00') || ' ₴, точек ' || n_pts || case when n_old > 0 then ', прежний отчёт заменён' else '' end) from jsonb_to_recordset(nw) n(point text, k text, sale numeric, ret numeric, n_sale int, n_ret int);
  return jsonb_build_object('ok', true, 'id', ld, 'old', n_old);
end $$;

-- Убрать загруженный отчёт. Строки остаются помеченными, в оборот больше не входят
create or replace function public.fop_cash_del(p jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare ld uuid := (p->>'id')::uuid; co uuid; who text; n int; note text;
begin
  select company_id into co from public.fop_cash where load_id = ld limit 1;
  if co is null or not (app_private.can_tax_group() and app_private.acc_view('bank.journal') and app_private.co_ok(co)) or app_private.is_director() then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select w.uname into who from app_private.audit_who() w;
  select 'Наличные чеки убраны: ' || max(c.name) || ', ' || to_char(min(x.d_from), 'DD.MM.YYYY') || '–' || to_char(max(x.d_to), 'DD.MM.YYYY') || ', ' || to_char(sum(x.sale - x.ret), 'FM999999999990.00') || ' ₴' into note
    from public.fop_cash x join public.bank_companies c on c.id = x.company_id where x.load_id = ld and x.void_at is null;
  update public.fop_cash set void_at = now(), void_name = who, void_why = 'removed' where load_id = ld and void_at is null; get diagnostics n = row_count;
  if n > 0 then insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, new_data) values (auth.uid(), who, 'bank', 'fop_cash', ld::text, 'delete', jsonb_build_object('note', note)); end if;
  return jsonb_build_object('ok', true, 'n', n);
end $$;

revoke all on function app_private.fop_cash_key(text), app_private.fop_cash_may(text), app_private.fop_cash_dup(text, date, date), app_private.fop_cash_terms(text, int), app_private.fop_cash_sum(date, date), app_private.fop_income(date, date), app_private.fop_cash_miss(date, date),
  public.fop_cash_open(jsonb), public.fop_cash_save(jsonb), public.fop_cash_del(jsonb) from public, anon;
grant execute on function app_private.fop_cash_key(text), app_private.fop_cash_may(text), app_private.fop_cash_dup(text, date, date), app_private.fop_cash_terms(text, int), app_private.fop_cash_sum(date, date), app_private.fop_income(date, date), app_private.fop_cash_miss(date, date),
  public.fop_cash_open(jsonb), public.fop_cash_save(jsonb), public.fop_cash_del(jsonb) to authenticated;
commit;
