-- Откат 20261231_cash_z_ai.sql. Сначала rollback_expect.sql. Помощник и графики снова не смогут читать кассы.
do $do$
declare s text; n text; r text[]; begin
  if pg_get_functiondef('app_private.cash_expect_fn(jsonb)'::regprocedure) like '%cash_expect_days%' then raise exception 'сначала rollback_expect.sql'; end if;
  s := pg_get_functiondef('app_private.app_chart_query__raw(jsonb)'::regprocedure);
  if position('cash_plan_rows' in s) > 0 then
    foreach r slice 1 in array array[
      [$a$coalesce(nullif(q->>'period',''), '30d')$a$, $a$coalesce(nullif(q->>'period',''), case when q->>'dataset' = 'cash_plan' then 'around_7d' else '30d' end)$a$],
      [$a$      when 'all' then f := date '2020-01-01'; t := today;$a$, $a$      when 'next_7d' then f := today; t := today + 7;
      when 'around_7d' then f := today - 7; t := today + 7;
      when 'all' then f := date '2020-01-01'; t := today;$a$],
      [$a$last_year, 6m, 12m, all, or from/to dates$a$, $a$last_year, 6m, 12m, all, next_7d, around_7d, or from/to dates$a$],
      [$a$select (o.op_at at time zone 'Europe/Kyiv')::date d, k.name desk, coalesce(nullif(o.counterparty_name,''),'—') counterparty,
        o.direction, coalesce(o.entered_by_name,'—') person,
        case$a$, $a$select o.d, o.desk, o.counterparty, o.direction, o.person, case when o.internal then 'yes' else 'no' end internal,
        case$a$],
      [$a$      from cash_ops o join cash_desks k on k.id = o.desk_id
      where o.cancelled_at is null and (o.op_at at time zone 'Europe/Kyiv')::date between $1 and $2
        and ($5::text is null or o.counterparty_name ilike $5) and ($7::text is null or o.purpose ilike $7)$a$, $a$      from app_private.cash_chart_rows($1, $2, $7) o
      where ($5::text is null or o.counterparty ilike $5) and ($14::text = 'include' or (($14::text = 'only') = o.internal))$a$],
      [$a$and ($11::text is null or k.name ilike $11) and ($12::text is null or o.entered_by_name ilike $12)$b$;
    dims := '{"desk":"desk","counterparty":"counterparty","direction":"direction","person":"person"}';$a$,
       $a$and ($11::text is null or o.desk ilike $11) and ($12::text is null or o.person ilike $12)$b$;
    dims := '{"desk":"desk","counterparty":"counterparty","direction":"direction","person":"person","internal":"internal"}';$a$],
      [$a$  elsif ds = 'requests' then$a$, $a$  elsif ds = 'cash_plan' then
    base := $b$select o.d, o.desk, o.counterparty, o.plan, o.came, o."left" from app_private.cash_plan_rows($1, $2, $11) o where ($5::text is null or o.counterparty ilike $5)$b$;
    dims := '{"desk":"desk","counterparty":"counterparty"}';
    meas := '{"plan":"sum(plan)","came":"sum(came)","left":"sum(\"left\")"}';
    addv := '{plan,came,left}';
  elsif ds = 'requests' then$a$],
      [$a$dataset: ops, cash, requests$a$, $a$dataset: ops, cash, cash_plan, requests$a$],
      [$a$ms := array[case ds when 'requests' then 'amount'$a$, $a$ms := array[case ds when 'cash_plan' then 'plan' when 'requests' then 'amount'$a$],
      [$a$'internal', case when ds = 'ops' then p_internal end$a$, $a$'internal', case when ds in ('ops', 'cash') then p_internal end$a$]
    ] loop
      n := replace(s, r[2], r[1]); if n = s then raise exception 'app_chart_query__raw: место не найдено: %', left(r[2], 80); end if; s := n;
    end loop;
    execute s;
  end if;
  s := pg_get_functiondef('app_private.chart_ok(jsonb)'::regprocedure);
  execute replace(s, $a$'cash_plan',$a$, '');
end $do$;
drop function if exists app_private.cash_plan_rows(date, date, text), app_private.cash_chart_rows(date, date, text), app_private.cash_expect_days(uuid, date, date);
notify pgrst, 'reload schema';
