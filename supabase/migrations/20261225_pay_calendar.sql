-- PAYCAL-001, первый экран: платёжный календарь. Только чтение: ни таблиц, ни записей, ни платежей.
-- План = неоплаченные заявки один-эс («Дата расхода») и сайта («Оплатить до»). Долги, заказы и отгрузки в план не входят: у них нет срока.
-- Откат: supabase/ops/pay_calendar/rollback.sql

create or replace function app_private.pay_num(v text) returns numeric language sql immutable set search_path to '' as
$$ select case when v ~ '^\s*-?\d+([.,]\d+)?\s*$' then replace(trim(v), ',', '.')::numeric end $$; -- пустое и нечисло — «неизвестно», не ноль
revoke all on function app_private.pay_num(text) from public, anon, authenticated;

-- Сколько оплачено по заявке один-эс: проведённые РКО, платёжки и выплаты зарплаты, которые на неё ссылаются. Не по сумме и не по дате.
-- дата из один-эс; пустая, «0001» и испорченная — нет даты, а не ошибка всего календаря
create or replace function app_private.pay_date(p text) returns date language sql immutable set search_path to '' as $$
  select case when p ~ '^[12]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])'
     then case when substr(p, 9, 2)::int <= extract(day from date_trunc('month', (left(p, 7) || '-01')::date::timestamp) + interval '1 month - 1 day') then left(p, 10)::date end end $$;
revoke all on function app_private.pay_date(text) from public, anon, authenticated;

create or replace function app_private.pay_plan_1c()
returns table(id text, no text, at date, due date, org text, company_id uuid, cash boolean, acc text, op text, state text, total numeric, paid numeric, cp text, who text, dept text, base text)
language sql stable security definer set search_path to '' as $$
  with pay as materialized (
    -- строки расшифровки: один платёж может закрывать несколько заявок; если строк с заявкой нет — вся сумма по документу-основанию
    select l.req, l.amt from public.onec_raw r cross join lateral (
        with x as (select split_part(e->>'ДокументПланированияПлатежа', ':', 2) req, app_private.pay_num(e->>'СуммаПлатежа') amt
            from jsonb_array_elements(case when jsonb_typeof(r.data->'ТЧ.РасшифровкаПлатежа') = 'array' then r.data->'ТЧ.РасшифровкаПлатежа' else '[]' end) e
           where e->>'ДокументПланированияПлатежа' like 'Документ.ЗаявкаНаРасходованиеСредств:%')
        select x.req, x.amt from x union all
        select split_part(r.data->>'ДокументОснование', ':', 2), app_private.pay_num(r.data->>'СуммаДокумента')
         where r.data->>'ДокументОснование' like 'Документ.ЗаявкаНаРасходованиеСредств:%' and not exists (select 1 from x)) l
     where r.meta in ('Документ.РасходныйКассовыйОрдер','Документ.ПлатежноеПоручениеИсходящее','Документ.ВыплатаЗарплатыВРознице')
       and not r.removed and r.data->>'Проведен' = 'true' and coalesce(r.data->>'ПометкаУдаления', '') <> 'true'
  ), done as (select p.req, sum(p.amt) amt from pay p group by 1)
  select z.id, z.data->>'Номер', app_private.pay_date(z.data->>'Дата'),
         app_private.pay_date(z.data->>'ДатаРасхода'),
         o.name, o.company_id, z.data->>'ФормаОплаты' like '%:Наличные', nullif(z.data->>'БанковскийСчетКасса', ''),
         split_part(z.data->>'ВидОперации', ':', 2), split_part(z.data->>'Состояние', ':', 2),
         app_private.pay_num(z.data->>'СуммаДокумента'), coalesce(d.amt, 0),
         nullif(z.data->>'Контрагент', ''), nullif(z.data->>'Получатель', ''), nullif(z.data->>'ЦФО', ''), nullif(z.data->>'ДокументОснование', '')
    from public.onec_raw z
    left join done d on d.req = z.id
    left join public.onec_orgs o on o.code_1c = split_part(z.data->>'Организация', ':', 2)
   where z.meta = 'Документ.ЗаявкаНаРасходованиеСредств' and not z.removed and z.data->>'Проведен' = 'true' and coalesce(z.data->>'ПометкаУдаления', '') <> 'true'
     and (app_private.pay_num(z.data->>'СуммаДокумента') is null or app_private.pay_num(z.data->>'СуммаДокумента') - coalesce(d.amt, 0) > 0.009)
$$;
revoke all on function app_private.pay_plan_1c() from public, anon, authenticated;

-- p: days 7/14/30/90, over — считать просроченные сегодняшними, company, kind cash|bank
create or replace function app_private.pay_calendar(p jsonb)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  today date := (now() at time zone 'Europe/Kyiv')::date;
  n int := case when p->>'days' in ('7','14','30','90') then (p->>'days')::int else 14 end;
  last_day date := today + n - 1;
  over boolean := coalesce(p->>'over', '') = 'true';
  co uuid := case when p->>'company' ~* '^[0-9a-f-]{36}$' then (p->>'company')::uuid end;
  see_bank boolean := app_private.acc_view('bank.journal'); see_cash boolean := app_private.acc_view_any(array['cash.journal','cash.book']);
  see_zp boolean := app_private.acc_view('salary.sheet'); res jsonb;
begin
  if not app_private.acc_view('spend.all') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  with bank as materialized (
    -- последний известный остаток каждого счёта; закрытые счета не нужны
    select distinct on (c.account) c.account, c.company_id, coalesce(b.currency, 'UAH') cur, app_private.pay_num(b.source_balanceout) bal,
           b.period_end::date bal_at, b.source_is_final_bal::text = 'true' fin, coalesce(b.source_state, 'a') st
      from public.bank_connections c left join public.bank_balances b on b.account = c.account
     where app_private.co_ok(c.company_id) order by c.account, b.period_end desc nulls last, b.fetched_at desc nulls last
  ), onec as materialized (
    select z.*, m.desk_id, ba.data->>'НомерСчета' iban from app_private.pay_plan_1c() z
      left join app_private.onec_cash_desks m on z.cash and m.kassa_1c = z.acc
      left join public.onec_raw ba on not z.cash and z.acc like 'Справочник.БанковскиеСчета:%' and ba.meta = 'Справочник.БанковскиеСчета' and ba.id = split_part(z.acc, ':', 2)
     where app_private.co_ok(z.company_id) and (m.desk_id is null or app_private.desk_ok(m.desk_id))
  ), plan as materialized (
    select '1c' src, z.id, z.no, z.at, z.due, z.company_id, z.cash, z.desk_id, case when b.account is not null then z.iban end account,
           coalesce(b.cur, 'UAH') cur, z.total, z.paid, z.total - z.paid rest, z.op = 'ПеречислениеЗП' zp, z.op, z.state = 'Утвержден' sure, z.cp, z.who, z.dept, z.base
      from onec z left join bank b on b.account = z.iban
    union all
    select 'site', s.id::text, null, (s.created_at at time zone 'Europe/Kyiv')::date, s.pay_by, coalesce(s.company_id, d.company_id), s.source_kind = 'cash', s.cash_desk_id, s.source_account,
           s.currency, s.amount, 0, s.amount, false, null, s.status in ('approved','sent'), null, null, null, s.recipient_name
      from public.spend_requests s left join public.cash_desks d on d.id = s.cash_desk_id
     where s.status in ('pending','approved','sent') and coalesce(s.bank_status, '') not in ('deleted','zabrakovan','canceled') and s.paid_at is null
       -- видно то же, что в «Заявках»: организация (или своя заявка), а у наличной ещё и касса
       and (app_private.co_ok(s.company_id) or s.created_by = auth.uid()) and (s.source_kind is distinct from 'cash' or app_private.desk_ok(s.cash_desk_id))
  ), plan2 as materialized (
    -- копеечный хвост почти оплаченной заявки (до 100 ₴ и до 5 % суммы) — не долг наравне с остальными: отдельной строкой, в дни и нехватку не входит
    select q.*, coalesce(q.cur = 'UAH' and q.paid > 0 and q.rest <= 100 and q.rest <= q.total * 0.05, false) tiny from plan q
  ), g as materialized (
    -- «чей это карман»: касса — сама по себе, безнал — организация в одной валюте
    select x.*, case when x.cash then 'c:' || coalesce(x.desk_id::text, '') else 'b:' || coalesce(x.company_id::text, '') end || ':' || x.cur pot, x.zp and not see_zp hid,
           case when x.due is null or x.tiny then null when x.due < today then case when over then today end else x.due end d
      from plan2 x where coalesce(p->>'kind', '') = '' or (p->>'kind' = 'cash') = x.cash
  ), f as materialized (
    -- отбор по организации: касса общая, поэтому её остаток делят все организации; чужие выплаты из той же кассы считаются (other), но в итоги организации не входят
    select g.*, false other from g where co is null or g.company_id = co
    union all
    select g.*, true from g where co is not null and g.company_id is distinct from co and g.cash and g.d <= last_day
       and exists (select 1 from g h where h.company_id = co and h.cash and h.desk_id = g.desk_id and h.cur = g.cur and h.d <= last_day)
  ), pots as materialized (
    select 'b:' || b.company_id || ':' || b.cur pot, 'bank' kind, b.company_id::text ref, b.cur, case when see_bank and count(b.bal) = count(*) then sum(b.bal) end bal, min(b.bal_at) bal_at,
           case when not see_bank then 'closed' when count(b.bal) < count(*) then 'none' when min(b.bal_at) < today - 3 then 'stale' when bool_and(b.fin) and min(b.bal_at) >= today - 1 then 'final' else 'pre' end st
      from bank b where b.st = 'a' and coalesce(p->>'kind', '') <> 'cash' and (co is null or b.company_id = co) group by b.company_id, b.cur
    union all
    select 'c:' || d.id || ':' || d.currency, 'cash', d.id::text, d.currency, case when see_cash then app_private.cash_balance(d.id) end,
           (select max((o.op_at at time zone 'Europe/Kyiv')::date) from public.cash_ops o where o.desk_id = d.id and o.cancelled_at is null), case when see_cash then 'pre' else 'closed' end
      from public.cash_desks d where d.active and app_private.desk_ok(d.id) and coalesce(p->>'kind', '') <> 'bank' and (co is null or exists (select 1 from f where f.cash and f.desk_id = d.id and f.cur = d.currency))
    union all
    -- заявки есть, а остатка нет вовсе: карман показываем, остаток неизвестен
    select distinct f.pot, case when f.cash then 'cash' else 'bank' end, case when f.cash then f.desk_id::text else f.company_id::text end, f.cur, null::numeric, null::date, 'none'
      from f where not exists (select 1 from bank b where not f.cash and b.st = 'a' and b.company_id = f.company_id and b.cur = f.cur)
               and not exists (select 1 from public.cash_desks d where f.cash and d.active and d.id = f.desk_id and d.currency = f.cur)
  ), days as (select g::date d from generate_series(today, last_day, interval '1 day') g
  ), cell as materialized (
    select t.pot, t.kind, t.cur, t.bal, y.d, coalesce(sum(f.rest) filter (where not f.hid), 0) o, count(f.id) n, count(*) filter (where f.hid or f.id is not null and f.rest is null) q
      from pots t cross join days y left join f on f.pot = t.pot and f.d = y.d group by 1, 2, 3, 4, 5
  ), run as materialized (
    select c.*, c.bal - sum(c.o) over w e, c.bal - sum(c.o) over w + c.o s from cell c window w as (partition by c.pot order by c.d)
  ), acc_out as (
    -- на одном счёте не хватает, хотя у организации деньги есть
    select f.account, f.pot, sum(f.rest) o from f where f.account is not null and f.d <= last_day and not f.hid group by 1, 2
  )
  select jsonb_build_object('today', today, 'days', n, 'over', over, 'fresh', (select max(r.at) from public.onec_raw r where r.meta = 'Документ.ЗаявкаНаРасходованиеСредств'),
    'hidden', (select count(*) from f where hid and not other), 'closed', jsonb_build_object('bank', not see_bank, 'cash', not see_cash),
    -- список организаций для отбора: не зависит от выбранного периода и отборов
    'cos', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name), '[]') from public.bank_companies c
       where c.id in (select b.company_id from bank b where b.st = 'a' union select x.company_id from plan2 x)),
    'line', (select coalesce(jsonb_agg(jsonb_build_object('d', q.d, 'cur', q.cur, 'kind', q.kind, 's', q.s, 'o', q.o, 'ou', q.ou, 'e', q.e, 'n', q.n, 'gap', q.gap, 'gaps', q.gaps, 'miss', q.q, 'unk', q.unk) order by q.kind, q.cur, q.d), '[]')
       from (select r.d, r.cur, r.kind, sum(r.s) s, sum(r.o) o, coalesce(sum(r.o) filter (where r.bal is null), 0) ou, sum(r.e) e, sum(r.n) n, sum(r.q) q, sum(-r.e) filter (where r.e < 0) gap, count(*) filter (where r.e < 0) gaps, count(*) filter (where r.bal is null) unk from run r group by 1, 2, 3) q),
    'pots', (select coalesce(jsonb_agg(jsonb_build_object('pot', t.pot, 'kind', t.kind, 'cur', t.cur, 'name', case when t.kind = 'cash' then (select d.name from public.cash_desks d where d.id::text = t.ref) else (select c.name from public.bank_companies c where c.id::text = t.ref) end,
         'bal', t.bal, 'bal_at', t.bal_at, 'st', t.st, 'out', q.o, 'n', q.n, 'miss', q.q, 'end', q.e, 'gap_day', q.g, 'gap', q.m,
         'accs', (select jsonb_agg(jsonb_build_object('tail', right(a.account, 4), 'bal', b.bal, 'out', a.o)) from acc_out a join bank b on b.account = a.account where see_bank and a.pot = t.pot and b.bal < a.o)) order by q.g nulls last, q.n desc, t.pot), '[]')
       from pots t join (select r.pot, sum(r.o) o, sum(r.n) n, sum(r.q) q, min(r.e) filter (where r.d = last_day) e, min(r.d) filter (where r.e < 0) g, -min(r.e) filter (where r.e < 0) m from run r group by 1) q on q.pot = t.pot
      where q.n > 0 or t.bal < 0),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('src', f.src, 'id', f.id, 'no', f.no, 'at', f.at, 'due', f.due, 'late', f.due < today, 'other', f.other, 'tiny', f.tiny, 'odd', f.src = '1c' and f.due < f.at - 7, 'pot', f.pot, 'cash', f.cash, 'cur', f.cur,
         'company', (select c.name from public.bank_companies c where c.id = f.company_id), 'desk', (select d.name from public.cash_desks d where d.id = f.desk_id), 'tail', right(f.account, 4),
         'noacc', case when f.cash then f.desk_id is null else f.account is null end, 'sure', f.sure, 'op', f.op, 'hid', f.hid,
         'total', case when not f.hid then f.total end, 'paid', case when not f.hid then f.paid end, 'rest', case when not f.hid then f.rest end,
         'who', case when not f.hid then case when f.src = 'site' then f.base else coalesce(app_private.onec_cp_name(f.cp), app_private.onec_ref_name(f.who)) end end,
         'dept', app_private.onec_ref_name(f.dept), 'base', case when f.src = '1c' and f.base like 'Документ.%' then split_part(split_part(f.base, ':', 1), '.', 2) end) order by f.due nulls last, f.rest desc nulls last, f.id), '[]')
       from f where f.due is null or f.due <= last_day)) into res;
  return res;
end $$;
revoke all on function app_private.pay_calendar(jsonb) from public, anon, authenticated;

create or replace function public.pay_calendar(p jsonb default '{}') returns jsonb
language sql stable security definer set search_path to '' as $$ select app_private.out_mask(app_private.pay_calendar(coalesce(p, '{}'))) $$;
revoke all on function public.pay_calendar(jsonb) from public, anon;
grant execute on function public.pay_calendar(jsonb) to authenticated;
