-- Статья расхода по договору: новым платежам по выбранному договору один-эс статья ставится сама.
-- Сами ордера не меняются, статья человека и правило контрагента главнее. Кредиты и займы остаются человеку.
-- Какие договоры выбраны, записано только в базе.
create table app_private.onec_cost_contract (contract text primary key, item_id smallint not null references public.expense_items(id), at timestamptz not null default now());
alter table app_private.onec_cost_contract enable row level security;
revoke all on app_private.onec_cost_contract from public, anon, authenticated;

-- Статья есть, только если все строки ордера по договорам с одной и той же статьёй.
create function app_private.onec_cost_contract_pick(p_onec jsonb, p_purpose text) returns smallint
language sql stable security definer set search_path to '' as $f$
  select case when count(*) > 0 and bool_and(k.item_id is not null) and min(k.item_id) = max(k.item_id)
      and bool_and(concat_ws(' ', p_purpose, x.data->>'Комментарий') !~* 'кредит|крд|займ|позик')
    then min(k.item_id) end
  from jsonb_array_elements(case when jsonb_typeof(p_onec->'pays') = 'array' then p_onec->'pays' else '[]'::jsonb end) e(p)
  left join app_private.onec_cost_contract k on k.contract = e.p->>'contract'
  left join public.onec_raw x on x.meta = split_part(e.p->>'doc', ':', 1) and x.id = split_part(e.p->>'doc', ':', 2)
$f$;
revoke all on function app_private.onec_cost_contract_pick(jsonb, text) from public, anon, authenticated;

do $do$
declare fn regprocedure := 'app_private.onec_cost_refresh(integer)'::regprocedure; d text;
  a text := 'select o.id, app_private.onec_cost_pick(o.onec, o.purpose) from public.cash_ops o';
  b text := 'select o.id, coalesce(app_private.onec_cost_contract_pick(o.onec, o.purpose), app_private.onec_cost_pick(o.onec, o.purpose)) from public.cash_ops o';
begin
  d := pg_get_functiondef(fn);
  if position('onec_cost_contract_pick' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'onec_cost_contract: место в onec_cost_refresh не найдено'; end if;
  execute replace(d, a, b);
end $do$;
