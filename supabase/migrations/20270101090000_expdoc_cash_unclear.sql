-- «Универсальный расход», замечание Дота за 31.12.2026: при нескольких кассах сайт угадывал, из какой кассы кому выдали
-- (по одинаковой сумме или по порядку строк). Теперь угадывает только внутри одной кассы, а между кассами просит вписать получателя.
-- 1) app_private.expdoc_cash_unclear: правда, если по сказанному человеком (получатель, вид выдачи) раздачу по кассам можно сделать по-разному.
-- 2) expense_doc_save такой документ не проводит (unclear_receiver); черновик сохраняется как раньше.
-- 3) expdoc_cash_plan: сначала то, что сказал человек или уже поделил сайт, и в том же порядке, что в проверке.
-- Данные не меняются, повторять можно. Откат: supabase/ops/expdoc_cash_unclear/rollback.sql
begin;
-- Пять шагов, от сказанного прямо к ничего не сказанному; у строки кассы и у получателя на каждом шаге свой ключ (k):
-- 1) сайт уже делил (имя, вид, договор или подразделение), 2) имя, 3) вид выдачи, 4) получатель не вписан, 5) остальные.
-- Строки и получатели с одним ключом делятся однозначно, только если касса одна (и денег хватает всем или получатель один) либо получатель один и ему уходит всё.
create or replace function app_private.expdoc_cash_unclear(p_rko jsonb, p_sup jsonb, p_pers jsonb) returns boolean
language plpgsql immutable security definer set search_path to '' as $f$
declare L jsonb; G jsonb; s int; i int; j int; a numeric;
begin
  select coalesce(jsonb_agg(jsonb_build_object('desk', coalesce(e->>'desk_id', ''), 'left', (e->>'amount')::numeric, 'k', jsonb_build_array(
      case when au and nm <> '' then jsonb_build_array(nm, e->>'op_kind', lower(btrim(coalesce(case when e->>'op_kind' = 'salary' then e->>'dept' else e->>'contract' end, '')))) end,
      nullif(nm, ''), case when free and not au then e->>'op_kind' end, case when free then '*' end, '*'))), '[]') into L
    from jsonb_array_elements(coalesce(p_rko, '[]')) e, lateral (select coalesce((e->>'auto')::boolean, false) au, lower(btrim(coalesce(e->>'receiver', ''))) nm) y,
      lateral (select btrim(coalesce(case when au then e->>'via' else e->>'receiver' end, '')) = '' free) z where (e->>'amount')::numeric > 0;
  select coalesce(jsonb_agg(jsonb_build_object('left', t, 'k', jsonb_build_array(jsonb_build_array(nm, kind, k2), nm, kind, '*', '*'))), '[]') into G from (
    select 'supplier' kind, lower(btrim(coalesce(e->>'supplier', ''))) nm, lower(btrim(coalesce(e->>'contract', ''))) k2, sum((e->>'amount')::numeric) t from jsonb_array_elements(coalesce(p_sup, '[]')) e group by 2, 3
    union all
    select 'salary', lower(btrim(coalesce(e->>'person_name', ''))), lower(btrim(coalesce(e->>'dept', ''))), sum((e->>'amount')::numeric) from jsonb_array_elements(coalesce(p_pers, '[]')) e group by 2, 3) z where t > 0;
  for s in 0..4 loop
    if (select count(distinct e->>'desk') from jsonb_array_elements(L) e where (e->>'left')::numeric > 0) <= 1 or not exists (select 1 from jsonb_array_elements(G) e where (e->>'left')::numeric > 0) then return false; end if;
    if exists (select 1 from (select e->'k'->>s k, count(distinct e->>'desk') desks, sum((e->>'left')::numeric) have from jsonb_array_elements(L) e where (e->>'left')::numeric > 0 group by 1) x
        join (select e->'k'->>s k, count(*) n, sum((e->>'left')::numeric) need from jsonb_array_elements(G) e where (e->>'left')::numeric > 0 group by 1) y using (k)
        where not (desks = 1 and (n = 1 or have >= need) or n = 1 and have <= need)) then return true; end if;
    for i in 0..jsonb_array_length(L) - 1 loop for j in 0..jsonb_array_length(G) - 1 loop
      a := least((L->i->>'left')::numeric, (G->j->>'left')::numeric); continue when a <= 0 or (L->i->'k'->>s = G->j->'k'->>s) is not true;
      L := jsonb_set(L, array[i::text, 'left'], to_jsonb((L->i->>'left')::numeric - a)); G := jsonb_set(G, array[j::text, 'left'], to_jsonb((G->j->>'left')::numeric - a));
    end loop; end loop;
  end loop;
  return false;
end $f$;
revoke all on function app_private.expdoc_cash_unclear(jsonb, jsonb, jsonb) from public, anon, authenticated;

do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    ('app_private.expdoc_cash_plan(jsonb,jsonb,jsonb)', $a$'own2', case when au then coalesce(nullif(x->>'contract', ''), x->>'dept', '') end,$a$, $b$'own2', case when au then coalesce(x->>'op_kind', '') || '|' || btrim(coalesce(case when x->>'op_kind' = 'salary' then x->>'dept' else x->>'contract' end, '')) end,$b$),
    ('app_private.expdoc_cash_plan(jsonb,jsonb,jsonb)', $a$  for s in 1..6 loop
    for i in 0..jsonb_array_length(L) - 1 loop$a$, $b$  for s in 1..7 loop
    for i in 0..jsonb_array_length(L) - 1 loop$b$),
    ('app_private.expdoc_cash_plan(jsonb,jsonb,jsonb)', $a$        fit := case s when 1 then btrim(L->i->>'own') <> '' and lower(btrim(L->i->>'own')) = lower(btrim(G->j->>'name')) and coalesce(lower(btrim(L->i->>'own2')) = lower(btrim(coalesce(nullif(G->j->>'contract', ''), G->j->>'dept'))), true)
          when 2 then (L->i->>'auto')::boolean when 3 then L->i->>'op_kind' = G->j->>'kind' and nm = '' when 4 then nm = '' and lft = a when 5 then nm = '' else true end;$a$, $b$        fit := case when s <= 2 then btrim(L->i->>'own') <> '' and lower(btrim(L->i->>'own')) = lower(btrim(G->j->>'name')) and (s = 2 or lower(L->i->>'own2') = lower((G->j->>'kind') || '|' || btrim(coalesce(case when G->j->>'kind' = 'salary' then G->j->>'dept' else G->j->>'contract' end, ''))))
          when s = 3 then nm = '' and L->i->>'op_kind' = G->j->>'kind' when s = 4 then nm = '' and (L->i->>'auto')::boolean when s = 5 then nm = '' and lft = a when s = 6 then nm = '' else true end;$b$),
    ('app_private.expdoc_cash_plan(jsonb,jsonb,jsonb)', $a$-- кому какая строка: 1) названа тем же именем (для поделённых сайтом: и тем же договором или подразделением), 2) уже делил сайт, 3) того же вида, 4) ровно такая сумма, 5) получатель не вписан, 6) любая$a$, $b$-- кому какая строка: 1) сайт уже делил её этому получателю с тем же договором или подразделением, 2) названа тем же именем, 3) того же вида, 4) уже делил сайт, 5) ровно такая сумма, 6) получатель не вписан, 7) любая. Шаги 4-7 решают только внутри одной кассы: между кассами угадывать не даёт expdoc_cash_unclear$b$),
    ('public.expense_doc_save(jsonb)', $a$    for v_line in select * from jsonb_array_elements(app_private.expdoc_cash_plan(v_rko, v_sup, v_pers))$a$, $b$    if app_private.expdoc_cash_unclear(v_rko, v_sup, v_pers) then raise exception 'unclear_receiver' using errcode = '22023'; end if;
    for v_line in select * from jsonb_array_elements(app_private.expdoc_cash_plan(v_rko, v_sup, v_pers))$b$)
  ) v(f, a, b) loop
    d := pg_get_functiondef(e.f::regprocedure);
    continue when position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception 'expdoc_cash_unclear: в % место найдено % раз: %', e.f, n, left(e.a, 80); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
commit;
