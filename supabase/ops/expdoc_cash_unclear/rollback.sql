-- Откат «между кассами не угадывать»: проведение и делёж выдач как в v312. Данные не меняются, повторять можно.
begin;
do $do$
declare e record; d text; n int;
begin
  for e in select * from (values
    ('app_private.expdoc_cash_plan(jsonb,jsonb,jsonb)', $a$'own2', case when au then coalesce(x->>'op_kind', '') || '|' || btrim(coalesce(case when x->>'op_kind' = 'salary' then x->>'dept' else x->>'contract' end, '')) end,$a$, $b$'own2', case when au then coalesce(nullif(x->>'contract', ''), x->>'dept', '') end,$b$),
    ('app_private.expdoc_cash_plan(jsonb,jsonb,jsonb)', $a$  for s in 1..7 loop
    for i in 0..jsonb_array_length(L) - 1 loop$a$, $b$  for s in 1..6 loop
    for i in 0..jsonb_array_length(L) - 1 loop$b$),
    ('app_private.expdoc_cash_plan(jsonb,jsonb,jsonb)', $a$        fit := case when s <= 2 then btrim(L->i->>'own') <> '' and lower(btrim(L->i->>'own')) = lower(btrim(G->j->>'name')) and (s = 2 or lower(L->i->>'own2') = lower((G->j->>'kind') || '|' || btrim(coalesce(case when G->j->>'kind' = 'salary' then G->j->>'dept' else G->j->>'contract' end, ''))))
          when s = 3 then nm = '' and L->i->>'op_kind' = G->j->>'kind' when s = 4 then nm = '' and (L->i->>'auto')::boolean when s = 5 then nm = '' and lft = a when s = 6 then nm = '' else true end;$a$, $b$        fit := case s when 1 then btrim(L->i->>'own') <> '' and lower(btrim(L->i->>'own')) = lower(btrim(G->j->>'name')) and coalesce(lower(btrim(L->i->>'own2')) = lower(btrim(coalesce(nullif(G->j->>'contract', ''), G->j->>'dept'))), true)
          when 2 then (L->i->>'auto')::boolean when 3 then L->i->>'op_kind' = G->j->>'kind' and nm = '' when 4 then nm = '' and lft = a when 5 then nm = '' else true end;$b$),
    ('app_private.expdoc_cash_plan(jsonb,jsonb,jsonb)', $a$-- кому какая строка: 1) сайт уже делил её этому получателю с тем же договором или подразделением, 2) названа тем же именем, 3) того же вида, 4) уже делил сайт, 5) ровно такая сумма, 6) получатель не вписан, 7) любая. Шаги 4-7 решают только внутри одной кассы: между кассами угадывать не даёт expdoc_cash_unclear$a$, $b$-- кому какая строка: 1) названа тем же именем (для поделённых сайтом: и тем же договором или подразделением), 2) уже делил сайт, 3) того же вида, 4) ровно такая сумма, 5) получатель не вписан, 6) любая$b$),
    ('public.expense_doc_save(jsonb)', $a$    if app_private.expdoc_cash_unclear(v_rko, v_sup, v_pers) then raise exception 'unclear_receiver' using errcode = '22023'; end if;
    for v_line in select * from jsonb_array_elements(app_private.expdoc_cash_plan(v_rko, v_sup, v_pers))$a$, $b$    for v_line in select * from jsonb_array_elements(app_private.expdoc_cash_plan(v_rko, v_sup, v_pers))$b$)
  ) v(f, a, b) loop
    d := pg_get_functiondef(e.f::regprocedure);
    continue when position(e.a in d) = 0 and position(e.b in d) > 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> 1 then raise exception 'expdoc_cash_unclear: в % место найдено % раз: %', e.f, n, left(e.a, 80); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
drop function if exists app_private.expdoc_cash_unclear(jsonb, jsonb, jsonb);
commit;
