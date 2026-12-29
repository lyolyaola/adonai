-- Больничные от Пенсионного фонда и вернувшиеся платежи не доход ФОП (Оля, 29.12.2026: «Исправь на сайте»).
-- Больничные: Налоговый кодекс, п. 292.11, пп. 4 (целевые деньги Пенсионного фонда и фондов соцстраха). Вернувшийся платёж: банк вернул свои же деньги, дохода нет (п. 292.1).
-- Меняется только доход для лимита (fop_income): график лимитов, «Главная», утренний экран, сводка. Выписка, bank_daily, «Затраты», проводки и права не меняются.
-- Требует 20261228210000_fop_fee.
begin;

-- Что из прихода, посчитанного в fop_income как доход, доходом не является; только по организациям, чей банк человек видит (как fop_fee).
-- «Поверн ПI» — пометка банка на возврате нашего же платежа («AC04: … //(Поверн ПI реф:…)»). Строки, которые bank_daily и так не считает (свои счета, свои наличные, «повернення»), второй раз не вычитаются.
create or replace function app_private.fop_not_income(p_from date, p_to date)
returns table (code text, sick numeric, back numeric) language sql stable security definer set search_path = '' as $$
  with co as materialized (select c.tax_id from public.bank_companies c where c.tax_group is not null and app_private.fop_cash_may(c.tax_id)),
  x as (select t.owner_tax_id, t.amount_uah a, t.source_osnd ~* 'поверн\S*\s+п[iі](\s|$)' b
    from public.bank_transactions t join co on co.tax_id = t.owner_tax_id
   where app_private.dmy(t.source_dat_od) between p_from and p_to and t.direction = 'C'
     and t.source_aut_cntr_crf is distinct from t.owner_tax_id
     and (t.source_osnd ~* 'поверн\S*\s+п[iі](\s|$)' or t.source_aut_cntr_crf = '00032129' and t.source_osnd ~* 'непрацездатн|лікарнян|вагітн|полог')
     and t.source_osnd !~* '(повернен|возврат|повернут)|власн\w* кошт')
  select x.owner_tax_id, coalesce(sum(x.a) filter (where not x.b), 0), coalesce(sum(x.a) filter (where x.b), 0) from x group by 1 $$;

-- Доход для лимита: из банка вычитается то, что не доход
create or replace function app_private.fop_income(p_from date, p_to date)
returns table (owner_tax_id text, day date, direction text, internal_kind text, refund boolean, amount numeric, src text) language sql stable set search_path = '' as $$
  select d.owner_tax_id, p_to, 'C'::text, null::text, false, sum(d.amount), 'bank'::text from public.bank_daily d
   where d.day between p_from and p_to and d.direction = 'C' and coalesce(d.internal_kind, '') not in ('self', 'cash_own') and not d.refund group by 1
  union all
  select s.code, p_to, 'C', null, false, z.v, z.k from app_private.fop_cash_sum(p_from, p_to) s
   cross join lateral (values (s.cash, 'cash'), (-s.dup, 'bank')) z(v, k) where z.k = 'cash' or z.v <> 0
  union all
  select e.code, p_to, 'C', null, false, e.fee, 'fee' from app_private.fop_fee(p_from, p_to) e where e.fee <> 0
  union all
  select x.code, p_to, 'C', null, false, -(x.sick + x.back), 'bank' from app_private.fop_not_income(p_from, p_to) x $$;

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
    select c.id, c.name, c.tax_id, c.tax_group, c.tax_group_confirmed, l.limit_uah, coalesce(i.v, 0) v, coalesce(i.bank, 0) bank, i.cash, i.fee, e.n_miss, o.sick, o.back, s.dup, s.d_from, s.d_to, m.months
      from public.bank_companies c
      left join public.tax_limits l on l.year = y and l.grp = c.tax_group
      left join inc i on i.code = c.tax_id
      left join app_private.fop_cash_sum(f, t) s on s.code = c.tax_id
      left join fees e on e.code = c.tax_id
      left join app_private.fop_not_income(f, t) o on o.code = c.tax_id
      left join app_private.fop_cash_miss(f, t) m on m.code = c.tax_id)
  -- v — банк, комиссия банка и наличные вместе; bank, fee, cash — по отдельности; fee_miss — у скольких оплат картой комиссии в выписке нет (cash = null: чеки не загружены); miss — месяцы без наличных чеков (null: терминала нет); sick, back — уже вычтены из bank
  select json_agg(json_build_object('id', id, 'k', name, 'code', tax_id, 'g', tax_group, 'ok', tax_group_confirmed,
      'lim', limit_uah, 'v', round(v, 2), 'pct', case when limit_uah > 0 then round(100 * v / limit_uah, 1) end,
      'bank', round(bank, 2), 'fee', round(fee, 2), 'fee_miss', n_miss, 'sick', nullif(round(sick, 2), 0), 'back', nullif(round(back, 2), 0), 'cash', round(cash, 2), 'dup', round(dup, 2), 'cash_from', d_from, 'cash_to', d_to, 'miss', months)
    order by (case when limit_uah > 0 then v / limit_uah end) desc nulls last, v desc) into r from co;
  return json_build_object('dataset', 'limits', 'year', y, 'from', f, 'to', t, 'edit', app_private.can_tax_group(),
    'cash_ok', app_private.acc_view('bank.journal'),
    'source', (select min(source) from public.tax_limits where year = y),
    'limits', (select json_object_agg(grp, limit_uah) from public.tax_limits where year = y),
    'rows', coalesce(r, '[]'::json));
end $function$;

revoke all on function app_private.fop_not_income(date, date) from public, anon;
grant execute on function app_private.fop_not_income(date, date) to authenticated;
commit;
