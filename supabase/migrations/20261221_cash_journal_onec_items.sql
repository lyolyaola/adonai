-- Журнал кассы: номер, договор, статья и оплаченные накладные из один-эс; отбор по статье.
do $do$
declare s text;
begin
  s := pg_get_functiondef('app_private.cash_journal'::regproc);
  s := replace(s, $a$  v_acc text := nullif(p->>'acc', '');
begin$a$, $a$  v_acc text := nullif(p->>'acc', '');
  v_items text[] := coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'items') = 'array' then p->'items' else '[]'::jsonb end) x), '{}');
begin$a$);
  s := replace(s, $a$or v_amin is not null or v_amax is not null;$a$, $a$or v_amin is not null or v_amax is not null or cardinality(v_items) > 0;$a$);
  s := replace(s, $a$        o.acc, o.entered_at,$a$, $a$        o.onec_no, o.onec_op, o.contract_1c,
        (select json_build_object('code', c1.code, 'name', c1.name) from public.onec_contracts c1 where c1.code_1c = o.contract_1c) contract,
        coalesce(o.onec->>'item', (select i.name_ru from public.expense_items i where i.id = o.item_id)) item_name,
        o.onec->>'dept' onec_dept, o.onec->>'who' onec_who,
        (select json_agg(json_build_object('kind', split_part(e->>'doc', ':', 1), 'no', r2.data->>'Номер', 'at', r2.data->>'Дата',
            'sum', (e->>'sum')::numeric, 'item', e->>'item') order by e->>'doc')
           from jsonb_array_elements(coalesce(o.onec->'pays', '[]'::jsonb)) e
           left join public.onec_raw r2 on r2.meta = split_part(e->>'doc', ':', 1) and r2.id = split_part(e->>'doc', ':', 2)) pays,
        o.acc, o.entered_at,$a$);
  s := replace(s, $a$        and (v_kind is null or x.kind = v_kind or (v_kind = 'internal' and x.internal))$a$, $a$        and (v_kind is null or x.kind = v_kind or (v_kind = 'internal' and x.internal))
        and (cardinality(v_items) = 0 or x.item_name = any(v_items)
             or exists (select 1 from json_array_elements(coalesce(x.pays, '[]'::json)) e where e->>'item' = any(v_items)))$a$);
  s := replace(s, $a$or x.bank_doc ilike v_q or x.bank_account ilike '%' || v_q || '%')$a$, $a$or x.bank_doc ilike v_q or x.bank_account ilike '%' || v_q || '%' or x.onec_no ilike '%' || v_q || '%')$a$);
  if s not like '%v_items text[]%' or s not like '%item_name = any(v_items)%' or s not like '%x.onec_no ilike%' or s not like '%or cardinality(v_items) > 0;%' then
    raise exception 'cash_journal patch did not apply';
  end if;
  execute s;
end $do$;

-- Статьи для отбора: справочник статей и статьи из документов один-эс.
create or replace function public.cash_item_names(p jsonb default '{}')
 returns json language sql stable security definer set search_path to ''
as $$
  select coalesce(json_agg(n order by n), '[]'::json) from (
    select distinct n from (
      select i.name_ru n from public.expense_items i where i.active
      union all select o.onec->>'item' from public.cash_ops o where o.onec ? 'item'
      union all select e->>'item' from public.cash_ops o, jsonb_array_elements(coalesce(o.onec->'pays', '[]'::jsonb)) e where o.onec ? 'pays'
    ) a where n is not null and n <> '' and (coalesce(p->>'q', '') = '' or n ilike '%' || (p->>'q') || '%')
      and app_private.has_section('cash')
    limit 200) b
$$;
revoke all on function public.cash_item_names(jsonb) from public, anon;
grant execute on function public.cash_item_names(jsonb) to authenticated;
