-- Комиссия банка в обороте ФОП (Оля, 28.12.2026: «Да, добавь»).
-- Банк зачисляет оплаты картой уже за вычетом своей комиссии, а доход единщика — вся сумма продажи (письмо ДПС 16.07.2025 № 760/2/99-00-24-01-04-02).
-- Комиссия берётся только из назначения платежа («Ком бан 15.94грн.»). Где её там нет, она не прикидывается процентом: такие оплаты считаются в n_miss.
-- Банк, касса и права не меняются. Требует 20261228200000_fop_cash.
begin;

-- Одна сумма комиссии на ФОП, и только по организациям, чей банк человек видит (как fop_cash_dup)
create or replace function app_private.fop_fee(p_from date, p_to date)
returns table (code text, fee numeric, n_miss int) language sql stable security definer set search_path = '' as $$
  with co as materialized (select c.tax_id from public.bank_companies c where c.tax_group is not null and app_private.fop_cash_may(c.tax_id)),
  x as (select t.owner_tax_id, replace((regexp_match(t.source_osnd, 'Ком\s*бан\S*\s+(\d+(?:[.,]\d+)?)\s*грн', 'i'))[1], ',', '.')::numeric k
    from public.bank_transactions t join co on co.tax_id = t.owner_tax_id
   where app_private.dmy(t.source_dat_od) between p_from and p_to and t.direction = 'C'
     and (t.source_osnd ~* '^cmps' or t.source_aut_cntr_nam ilike 'розрахунки з еквайринг%'))
  select x.owner_tax_id, coalesce(sum(x.k), 0), count(*) filter (where x.k is null)::int from x group by 1 $$;

-- Доход для лимита: к банку и чекам добавляется комиссия
create or replace function app_private.fop_income(p_from date, p_to date)
returns table (owner_tax_id text, day date, direction text, internal_kind text, refund boolean, amount numeric, src text) language sql stable set search_path = '' as $$
  select d.owner_tax_id, p_to, 'C'::text, null::text, false, sum(d.amount), 'bank'::text from public.bank_daily d
   where d.day between p_from and p_to and d.direction = 'C' and coalesce(d.internal_kind, '') not in ('self', 'cash_own') and not d.refund group by 1
  union all
  select s.code, p_to, 'C', null, false, z.v, z.k from app_private.fop_cash_sum(p_from, p_to) s
   cross join lateral (values (s.cash, 'cash'), (-s.dup, 'bank')) z(v, k) where z.k = 'cash' or z.v <> 0
  union all
  select e.code, p_to, 'C', null, false, e.fee, 'fee' from app_private.fop_fee(p_from, p_to) e where e.fee <> 0 $$;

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
    select d.owner_tax_id code, sum(d.amount) v, coalesce(sum(d.amount) filter (where d.src = 'bank'), 0) bank, sum(d.amount) filter (where d.src = 'cash') cash, sum(d.amount) filter (where d.src = 'fee') fee
      from app_private.fop_income(f, t) d group by 1),
  fees as materialized (select x.code, x.n_miss from app_private.fop_fee(f, t) x where x.n_miss > 0),
  co as (
    select c.id, c.name, c.tax_id, c.tax_group, c.tax_group_confirmed, l.limit_uah, coalesce(i.v, 0) v, coalesce(i.bank, 0) bank, i.cash, i.fee, e.n_miss, s.dup, s.d_from, s.d_to, m.months
      from public.bank_companies c
      left join public.tax_limits l on l.year = y and l.grp = c.tax_group
      left join inc i on i.code = c.tax_id
      left join app_private.fop_cash_sum(f, t) s on s.code = c.tax_id
      left join fees e on e.code = c.tax_id
      left join app_private.fop_cash_miss(f, t) m on m.code = c.tax_id)
  -- v — банк, комиссия банка и наличные вместе; bank, fee, cash — по отдельности; fee_miss — у скольких оплат картой комиссии в выписке нет (cash = null: чеки не загружены); miss — месяцы без наличных чеков (null: терминала нет)
  select json_agg(json_build_object('id', id, 'k', name, 'code', tax_id, 'g', tax_group, 'ok', tax_group_confirmed,
      'lim', limit_uah, 'v', round(v, 2), 'pct', case when limit_uah > 0 then round(100 * v / limit_uah, 1) end,
      'bank', round(bank, 2), 'fee', round(fee, 2), 'fee_miss', n_miss, 'cash', round(cash, 2), 'dup', round(dup, 2), 'cash_from', d_from, 'cash_to', d_to, 'miss', months)
    order by (case when limit_uah > 0 then v / limit_uah end) desc nulls last, v desc) into r from co;
  return json_build_object('dataset', 'limits', 'year', y, 'from', f, 'to', t, 'edit', app_private.can_tax_group(),
    'cash_ok', app_private.acc_view('bank.journal'),
    'source', (select min(source) from public.tax_limits where year = y),
    'limits', (select json_object_agg(grp, limit_uah) from public.tax_limits where year = y),
    'rows', coalesce(r, '[]'::json));
end $function$;

revoke all on function app_private.fop_fee(date, date) from public, anon;
grant execute on function app_private.fop_fee(date, date) to authenticated;
commit;
