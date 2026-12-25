-- Ведомость завода ↔ заявка один-эс ↔ РКО (Оля 24.12.2026: «на основании этой ведомости нужно как-то их связать»).
-- Только чтение: связь каждый раз находится сама, ничего не записывается и в один-эс не уходит.
-- Заявка ведомости = договор один-эс из payroll_settings.pay_contract_1c + месяц в комментарии («11», «остаток 01.2026», «аванс за листопад 2026р.»);
--   если месяца в комментарии нет — единственная заявка ровно на сумму ведомости.
-- Выплата = РКО, введённый на основании заявки (в шапке или в расшифровке); РКО без заявки — единственный ровно на ту же сумму,
--   и только если эта сумма подходит одной строке одного месяца: аванс равен зарплате или аванс такой же, как в соседнем месяце, — не угадываем.
-- Ордер (номер, дата, сумма, касса) и «сколько выдано» — только тому, у кого есть журнал кассы и эта касса; иначе closed = true и paid = null.
-- Пока договор не указан, блока на сайте нет. Договор ставится при выпуске отдельно, не здесь. Откат: supabase/ops/payroll_pays/rollback.sql

alter table public.payroll_settings add column if not exists pay_contract_1c text;

-- сумма из текста один-эс: пустое и нечисло — «неизвестно» (null), а не ошибка на всю ведомость
create or replace function app_private.payroll_num(v text) returns numeric language sql immutable set search_path to '' as
$$ select case when v ~ '^\s*-?\d+([.,]\d+)?\s*$' then replace(btrim(v), ',', '.')::numeric end $$;
revoke all on function app_private.payroll_num(text) from public, anon, authenticated;

-- месяц ведомости из комментария заявки; непонятно или два разных месяца — null
create or replace function app_private.payroll_req_month(p_text text, p_on date) returns date
language plpgsql immutable set search_path to '' as $$
declare s text := lower(btrim(coalesce(p_text, ''))); m int; y int; r text[]; i int; n int := 0;
  pat text[] := array['січ(?:ень|н[яіюе])|январ', 'лют(?:ий|ого|ому|им)|феврал', 'берез(?:ень|н[яіюе])|\mмарт(?:а|е|у|ом)?(?![а-яіїєґ])', 'квіт(?:ень|н[яіюе])|апрел', 'трав(?:ень|н[яіюе])|\mма[йяе](?![а-яіїєґ])', 'черв(?:ень|н[яіюе])|июн',
    'лип(?:ень|н[яіюе])|июл', 'серп(?:ень|н[яіюе])|август', 'верес(?:ень|н[яіюе])|сентябр', 'жовт(?:ень|н[яіюе])|октябр', 'листопад|ноябр', 'груд(?:ень|н[яіюе])|декабр'];
begin
  if p_on is null then return null; end if;
  if s ~ '^\d{1,2}$' then m := s::int; if m not between 1 and 12 then return null; end if;
  else
    r := regexp_match(s, '(?:^|[^\d.])(0?[1-9]|1[0-2])[./](20\d\d)(?!\d)');
    if r is not null then m := r[1]::int; y := r[2]::int;
    elsif s ~ '(?:^|[^\d./])(0?[1-9]|1[0-2])[./]\d\d(?![\d./])' then
      -- «11/26», «01.26»: год двумя цифрами. Если это не соседний год («11.12» — скорее день и месяц), не угадываем
      r := regexp_match(s, '(?:^|[^\d./])(0?[1-9]|1[0-2])[./](\d\d)(?![\d./])');
      m := r[1]::int; y := 2000 + r[2]::int;
      if y not between extract(year from p_on)::int - 1 and extract(year from p_on)::int + 1 then return null; end if;
    else
      for i in 1..12 loop if s ~ pat[i] then n := n + 1; m := i; end if; end loop;
      if n <> 1 then return null; end if;
      r := regexp_match(s, '(?:' || pat[m] || ')[а-яіїє]*\s*(20\d\d|\d\d)(?!\d)');
      if r is not null then y := case when length(r[1]) = 2 then 2000 + r[1]::int else r[1]::int end; end if;
    end if;
  end if;
  -- год не назван или странный: ближайший такой месяц не позже самой заявки
  if y is null or y not between extract(year from p_on)::int - 1 and extract(year from p_on)::int + 1 then
    y := extract(year from p_on)::int - case when m > extract(month from p_on) then 1 else 0 end; end if;
  return make_date(y, m, 1);
end $$;
revoke all on function app_private.payroll_req_month(text, date) from public, anon, authenticated;

-- сколько выдать по ведомости: аванс и зарплата
create or replace function app_private.payroll_need(p_rows jsonb, out adv numeric, out rest numeric) language sql immutable set search_path to '' as $$
  select coalesce(sum((l->>'adv')::numeric), 0), coalesce(nullif(sum(coalesce((l->>'paid_req')::numeric, 0)), 0), greatest(sum((l->>'rest')::numeric), 0), 0)
    from jsonb_array_elements(p_rows) l $$;
revoke all on function app_private.payroll_need(jsonb) from public, anon, authenticated;

-- та же сумма стоит в ведомости другого месяца, к которой документ с этой датой тоже подошёл бы
create or replace function app_private.payroll_sum_twice(p_m date, p_amt numeric, p_at timestamptz) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.payroll_sheets s cross join lateral app_private.payroll_need(app_private.payroll_rows(s.month)) n
    where s.month <> p_m and p_at >= (s.month::timestamp at time zone 'Europe/Kyiv') - interval '7 days' and p_at < (s.month + interval '6 months') at time zone 'Europe/Kyiv'
      and p_amt in (n.adv, n.rest)) $$;
revoke all on function app_private.payroll_sum_twice(date, numeric, timestamptz) from public, anon, authenticated;

create or replace function app_private.payroll_pays__raw(p_month date) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare m0 date := date_trunc('month', p_month)::date; dg text; ref text; v_rows jsonb; v_adv numeric; v_rest numeric; f timestamptz; u timestamptz; v_cash boolean; res jsonb;
begin
  if not app_private.acc_view('salary.sheet') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select s.pay_contract_1c into dg from public.payroll_settings s where s.id = 1;
  if dg is null then return jsonb_build_object('month', m0, 'on', false); end if;
  v_rows := app_private.payroll_rows(m0);
  -- кому видны не все люди ведомости, тому и общая сумма заявки не показывается
  if exists (select 1 from jsonb_array_elements(v_rows) l where not app_private.emp_ok((l->>'e')::bigint)) then return jsonb_build_object('month', m0, 'on', false); end if;
  select n.adv, n.rest into v_adv, v_rest from app_private.payroll_need(v_rows) n;
  ref := 'Справочник.ДоговорыКонтрагентов:' || dg; f := m0::timestamp at time zone 'Europe/Kyiv'; u := (m0 + interval '6 months') at time zone 'Europe/Kyiv';
  v_cash := app_private.acc_view('cash.journal');
  with need as (select * from (values ('adv', v_adv), ('rest', v_rest)) x(k, need)
  ), z as materialized (
    select r.id, r.doc_at, r.data d, app_private.payroll_num(r.data->>'СуммаДокумента') amt, case when lower(r.data->>'Комментарий') like '%аванс%' then 'adv' else 'rest' end k,
           app_private.payroll_req_month(r.data->>'Комментарий', (r.doc_at at time zone 'Europe/Kyiv')::date) mon
      from public.onec_raw r
     where r.meta = 'Документ.ЗаявкаНаРасходованиеСредств' and r.kind = 'doc' and r.doc_at >= f and r.doc_at < u and not r.removed
       and r.data->>'Проведен' = 'true' and coalesce(r.data->>'ПометкаУдаления', '') <> 'true'
       and r.data->'ТЧ.РасшифровкаПлатежа' @> jsonb_build_array(jsonb_build_object('ДоговорКонтрагента', ref))
  ), zs as materialized (
    select z.* from z join need n on n.k = z.k and n.need > 0 and n.need = z.amt
     where z.mon is null and not exists (select 1 from z a where a.mon = m0 and a.k = z.k)
       and (select count(*) from z b where b.mon is null and b.k = z.k and b.amt = z.amt) = 1
  ), rq as materialized (
    select z.*, 'month' how from z where z.mon = m0
    union all
    select zs.*, 'sum' from zs where not app_private.payroll_sum_twice(m0, zs.amt, zs.doc_at)
  ), op as materialized (
    select o.id, o.op_at, o.amount, o.desk_id, o.company_id, o.doc_no, coalesce(o.onec_no, 'РКО-' || o.doc_no) no, r.data d
      from public.cash_ops o left join public.onec_raw r on r.meta = 'Документ.РасходныйКассовыйОрдер' and r.id = o.onec_id
     where o.contract_1c = dg and o.direction = 'out' and o.cancelled_at is null and o.op_at >= f - interval '7 days' and o.op_at < u
  ), ln as materialized (
    -- один РКО может закрывать несколько заявок: берём строки расшифровки, а если заявка только в основании — всю сумму
    select o.id, l.req, l.amt from op o cross join lateral (
        with x as (select split_part(e->>'ДокументПланированияПлатежа', ':', 2) req, app_private.payroll_num(e->>'СуммаПлатежа') amt
            from jsonb_array_elements(case when jsonb_typeof(o.d->'ТЧ.РасшифровкаПлатежа') = 'array' then o.d->'ТЧ.РасшифровкаПлатежа' else '[]' end) e
           where e->>'ДокументПланированияПлатежа' like 'Документ.ЗаявкаНаРасходованиеСредств:%')
        select x.req, coalesce(x.amt, case when (select count(*) from x) = 1 then o.amount end) amt from x union all
        select split_part(o.d->>'ДокументОснование', ':', 2), o.amount where o.d->>'ДокументОснование' like 'Документ.ЗаявкаНаРасходованиеСредств:%' and not exists (select 1 from x)) l
  ), pr as materialized (
    select q.k, o.id, sum(l.amt) amt from rq q join ln l on l.req = q.id join op o on o.id = l.id group by 1, 2
  ), fr as materialized (
    -- строки ведомости без ордеров по заявке: только им можно искать ордер по сумме
    select n.k, n.need from need n where n.need > 0 and not exists (select 1 from pr where pr.k = n.k)
  ), os as materialized (
    select n.k, o.id, o.amount, o.op_at from fr n join op o on o.amount = n.need
     where not exists (select 1 from ln where ln.id = o.id)
       and (select count(*) from op b where b.amount = o.amount and not exists (select 1 from ln where ln.id = b.id)) = 1
       and (select count(*) from fr b where b.need = n.need) = 1
  ), py as materialized (
    select pr.k, pr.id, pr.amt, 'req' how from pr
    union all
    select os.k, os.id, os.amount, 'sum' from os where not app_private.payroll_sum_twice(m0, os.amount, os.op_at)
  ), sh as materialized (
    select p.k, p.how, p.amt, o.id, o.no, o.op_at, o.desk_id, v_cash and app_private.cash_ok(o.desk_id, o.company_id) see from py p join op o on o.id = p.id
  )
  select jsonb_build_object('month', m0, 'on', true, 'fresh', (select max(r.at) from public.onec_raw r where r.meta = 'Документ.ЗаявкаНаРасходованиеСредств' and r.kind = 'doc'),
    'rows', (select jsonb_agg(jsonb_build_object('k', n.k, 'need', n.need,
        'req', (select case when bool_and(q.amt is not null) then sum(q.amt) end from rq q where q.k = n.k),
        'closed', c.closed, 'paid', case when not c.closed then coalesce((select sum(p.amt) from sh p where p.k = n.k), 0) end,
        'reqs', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'no', q.d->>'Номер', 'at', q.doc_at, 'sum', q.amt, 'how', q.how, 'note', q.d->>'Комментарий',
             'due', case when q.d->>'ДатаРасхода' ~ '^20\d\d-\d\d-\d\d' then left(q.d->>'ДатаРасхода', 10) end, 'state', split_part(q.d->>'Состояние', ':', 2),
             'desk', app_private.onec_ref_name(q.d->>'БанковскийСчетКасса'), 'who', app_private.onec_ref_name(q.d->>'Ответственный'), 'cp', btrim(app_private.onec_ref_name(q.d->>'Контрагент')),
             'contract', app_private.onec_ref_name(ref)) order by q.doc_at) from rq q where q.k = n.k), '[]'),
        'pays', coalesce((select jsonb_agg(jsonb_build_object('op', o.id, 'no', o.no, 'at', o.op_at, 'sum', o.amt, 'how', o.how, 'desk_id', o.desk_id,
             'desk', (select c.name from public.cash_desks c where c.id = o.desk_id)) order by o.op_at, o.id) from sh o where o.k = n.k and o.see), '[]')) order by n.k)
       from need n cross join lateral (select not v_cash or exists (select 1 from sh p where p.k = n.k and not p.see) closed) c
       where n.need > 0 or exists (select 1 from rq q where q.k = n.k))) into res;
  return res;
end $$;
revoke all on function app_private.payroll_pays__raw(date) from public, anon, authenticated;

create or replace function public.payroll_pays(p_month date) returns jsonb
language sql stable security definer set search_path to '' as $$ select app_private.out_mask(app_private.payroll_pays__raw(p_month)) $$;
revoke all on function public.payroll_pays(date) from public, anon;
grant execute on function public.payroll_pays(date) to authenticated;
