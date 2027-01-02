-- Статья по пометке: новым платежам с выбранным подразделением или словом в пометке один-эс статья ставится сама, в кассе и в банке.
-- Какие подразделения и слова выбраны, записано только в базе. Статья человека главнее, один-эс не меняется.
create table app_private.onec_cost_mark (id smallint generated always as identity primary key, dept text, words text, item_id smallint not null references public.expense_items(id),
  at timestamptz not null default now(), check ((dept is null) <> (words is null)));
alter table app_private.onec_cost_mark enable row level security;
revoke all on app_private.onec_cost_mark from public, anon, authenticated;

-- manual: подсказку поставил человек или разбор по документам, обновление её не трогает; mark: статья взята по пометке, она точнее общего правила контрагента.
alter table app_private.cash_onec_item add column manual boolean not null default false, add column mark boolean not null default false;

-- Статья есть, только если все найденные пометки ведут к одной. Кредиты и займы решает человек.
create function app_private.onec_cost_mark_pick(p_dept text, p_text text) returns smallint
language sql stable security definer set search_path to '' as $f$
  select case when count(*) > 0 and min(m.item_id) = max(m.item_id) and coalesce(p_text, '') !~* 'кредит|крд|займ|позик' then min(m.item_id) end
  from app_private.onec_cost_mark m join public.expense_items i on i.id = m.item_id and i.active
  where m.dept = btrim(p_dept) or p_text ~* m.words
$f$;
revoke all on function app_private.onec_cost_mark_pick(text, text) from public, anon, authenticated;

-- Банк: платёж находится по своему счёту, сумме и дате, и только если он один. Поставленное раньше не меняется.
create function app_private.onec_cost_bank(p_days integer default 45) returns integer
language plpgsql security definer set search_path to '' as $f$
declare v_from timestamptz := greatest((select f.d::timestamp from app_private.onec_cost_from f), (now() at time zone 'Europe/Kyiv')::date - make_interval(days => p_days)) at time zone 'Europe/Kyiv'; n integer; k integer;
begin
  if not exists (select 1 from app_private.onec_cost_mark) then return 0; end if;
  create temp table if not exists ocb (tx_id uuid primary key, item_id smallint) on commit drop;
  truncate pg_temp.ocb;
  insert into pg_temp.ocb
  with d as materialized (
    select r.id, r.data->>'СчетОрганизации' acc, nullif(r.data->>'СуммаДокумента', '')::numeric s, left(coalesce(nullif(r.data->>'ДатаОплаты', ''), r.data->>'Дата'), 10)::date d,
      app_private.onec_cost_mark_pick(app_private.onec_ref_name(r.data->>'Подразделение'), concat_ws(' ', r.data->>'Комментарий', app_private.onec_ref_name(r.data->>'ДоговорКонтрагента'),
        (select string_agg(app_private.onec_ref_name(e->>'ДоговорКонтрагента'), ' ') from jsonb_array_elements(case when jsonb_typeof(r.data->'ТЧ.РасшифровкаПлатежа') = 'array' then r.data->'ТЧ.РасшифровкаПлатежа' else '[]'::jsonb end) e))) item
    from public.onec_raw r
    where r.kind = 'doc' and not r.removed and r.meta in ('Документ.ПлатежноеПоручениеИсходящее', 'Документ.ПлатежныйОрдерСписаниеДенежныхСредств')
      and r.doc_at >= v_from and coalesce(r.data->>'ПометкаУдаления', 'false') <> 'true'
  ), m as (
    select d.id, d.item, t.id tx, count(*) over (partition by d.id) c_tx, count(*) over (partition by t.id) c_doc
    from d join public.onec_raw b on b.meta = split_part(d.acc, ':', 1) and b.id = split_part(d.acc, ':', 2)
    join public.bank_transactions t on t.account = b.data->>'НомерСчета' and t.direction = 'D' and coalesce(t.amount_uah, t.amount) = d.s and app_private.dmy(t.source_dat_od) between d.d - 5 and d.d + 5
    where d.item is not null and app_private.bank_cash_kind(t) is null and not exists (select 1 from public.bank_companies o where o.tax_id = t.source_aut_cntr_crf)
      -- такой же платёж без пометки рядом: не угадываем
      and not exists (select 1 from d x where x.acc = d.acc and x.s = d.s and x.id <> d.id and x.item is distinct from d.item and x.d between d.d - 5 and d.d + 5)
  )
  select m.tx, m.item from m where m.c_tx = 1 and m.c_doc = 1;
  delete from public.bank_tx_items b using public.bank_transactions t where t.id = b.tx_id and not b.manual and b.set_by_name = 'Пометка один-эс'
    and app_private.dmy(t.source_dat_od) > (v_from at time zone 'Europe/Kyiv')::date + 5 and not exists (select 1 from pg_temp.ocb o where o.tx_id = b.tx_id);
  get diagnostics k = row_count;
  insert into public.bank_tx_items as b (tx_id, item_id, manual, set_by_name) select o.tx_id, o.item_id, false, 'Пометка один-эс' from pg_temp.ocb o
  on conflict (tx_id) do update set item_id = excluded.item_id, set_at = now() where not b.manual and b.set_by_name = 'Пометка один-эс' and b.item_id <> excluded.item_id;
  get diagnostics n = row_count;
  return n + k;
end $f$;
revoke all on function app_private.onec_cost_bank(integer) from public, anon, authenticated;

create or replace function app_private.onec_cost_refresh(p_days integer default 45) returns integer
language plpgsql security definer set search_path to '' as $function$
declare v_from timestamptz := greatest((select f.d::timestamp from app_private.onec_cost_from f), (now() at time zone 'Europe/Kyiv')::date - make_interval(days => p_days)) at time zone 'Europe/Kyiv'; n integer; k integer;
begin
  create temp table if not exists oci (op_id bigint primary key, item_id smallint, mark boolean) on commit drop;
  truncate pg_temp.oci;
  insert into pg_temp.oci
  select z.id, coalesce(z.c, z.m, app_private.onec_cost_pick(z.onec, z.purpose)), z.c is null and z.m is not null
  from (select o.id, o.onec, o.purpose, app_private.onec_cost_contract_pick(o.onec, o.purpose) c, app_private.onec_cost_mark_pick(o.onec->>'dept', o.purpose) m from public.cash_ops o
    where o.op_at >= v_from and o.direction = 'out' and o.kind in ('supplier', 'other_out') and o.item_id is null and o.cancelled_at is null and o.onec is not null) z;
  delete from app_private.cash_onec_item c using pg_temp.oci t where t.op_id = c.op_id and t.item_id is null and not c.manual;
  get diagnostics k = row_count;
  insert into app_private.cash_onec_item as c (op_id, item_id, mark) select t.op_id, t.item_id, t.mark from pg_temp.oci t where t.item_id is not null
  on conflict (op_id) do update set item_id = excluded.item_id, mark = excluded.mark, at = now() where not c.manual and (c.item_id, c.mark) is distinct from (excluded.item_id, excluded.mark);
  get diagnostics n = row_count;
  return n + k + app_private.onec_cost_bank(p_days);
end $function$;

do $do$
declare fn regprocedure := 'app_private.report_costs(jsonb)'::regprocedure; d text := pg_get_functiondef(fn);
  a text := 'coalesce(o.item_id, (select r.item_id from public.item_rules r where r.key = ''cp:'' || o.counterparty_id)';
  b text := 'coalesce(o.item_id, (select zm.item_id from app_private.cash_onec_item zm join public.expense_items im on im.id = zm.item_id and im.active where zm.op_id = o.id and zm.mark), (select r.item_id from public.item_rules r where r.key = ''cp:'' || o.counterparty_id)';
begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'onec_cost_mark: место в report_costs не найдено'; end if;
  execute replace(d, a, b);
end $do$;
