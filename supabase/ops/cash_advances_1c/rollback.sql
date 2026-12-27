-- Откат 20261227_cash_advances_1c.sql: сначала сайт назад, потом этот файл. Данные не меняются.
drop function if exists public.cash_op_find(jsonb);
drop function if exists app_private.cash_op_find(jsonb);
do $do$
declare z record; d text;
begin
  for z in select * from (values
    ('app_private.cash_book(jsonb)', $q$ x.onec_no, x.direction, x.kind,$q$, $q$ x.direction, x.kind,$q$),
    ('app_private.cash_book(jsonb)', $q$ 'onec_no', o.onec_no, 'bank_doc', o.bank_doc,$q$, $q$ 'bank_doc', o.bank_doc,$q$),
    ('app_private.report_gl_docs(jsonb)', $q$, null::text onec_no$q$, ''),
    ('app_private.report_gl_docs(jsonb)', $q$null, o.desk_id, o.onec_no$q$, $q$null, o.desk_id$q$),
    ('app_private.report_costs(jsonb)', $q$ (select q.onec_no from public.cash_ops q where q.id = r.op_id) onec_no,$q$, '')) v(f, a, b)
  loop
    d := pg_get_functiondef(z.f::regprocedure); if position(z.a in d) > 0 then execute replace(d, z.a, z.b); end if;
  end loop;
end $do$;
drop function if exists public.cash_op_advance(jsonb);
drop function if exists app_private.cash_op_advance__raw(jsonb);
drop function if exists app_private.cash_op_advance(jsonb);
CREATE OR REPLACE FUNCTION app_private.report_accountable(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := nullif(p->>'from', '')::date;
  v_to date := nullif(p->>'to', '')::date;
  v_person bigint := nullif(p->>'person', '')::bigint;
  t_from timestamptz; t_to timestamptz;
begin
  if not app_private.acc_view('acc.reports') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  t_from := coalesce(v_from, date '2020-01-01')::timestamp at time zone 'Europe/Kyiv';
  t_to := case when v_to is not null then (v_to + 1)::timestamp at time zone 'Europe/Kyiv' else now() + interval '1 day' end;
  return (with ev as (
      select o.counterparty_id person, o.op_at at, o.amount issued, 0::numeric reported, 0::numeric returned
        from public.cash_ops o where o.kind = 'accountable' and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id) and o.counterparty_id is not null
      union all
      select o.counterparty_id, l.report_at, 0, l.amount, 0
        from public.cash_advance_lines l join public.cash_ops o on o.id = l.op_id
        where l.cancelled_at is null and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id) and o.counterparty_id is not null
      union all
      select o.counterparty_id, o.op_at, 0, 0, o.amount
        from public.cash_ops o where o.kind = 'accountable_return' and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id) and o.counterparty_id is not null
    ), agg as (
      select e.person,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_from) opening,
        coalesce(sum(e.issued) filter (where e.at >= t_from and e.at < t_to), 0) issued,
        coalesce(sum(e.reported) filter (where e.at >= t_from and e.at < t_to), 0) reported,
        coalesce(sum(e.returned) filter (where e.at >= t_from and e.at < t_to), 0) returned,
        sum(e.issued - e.reported - e.returned) filter (where e.at < t_to) closing
      from ev e group by e.person
    )
    select json_build_object(
      'people', coalesce((select json_agg(json_build_object('id', a.person, 'name', c.name, 'code', c.code,
            'opening', coalesce(a.opening, 0), 'issued', a.issued, 'reported', a.reported, 'returned', a.returned, 'closing', coalesce(a.closing, 0))
          order by coalesce(a.closing, 0) desc, c.name)
        from agg a join public.counterparties c on c.id = a.person
        where coalesce(a.opening, 0) <> 0 or a.issued <> 0 or a.reported <> 0 or a.returned <> 0 or coalesce(a.closing, 0) <> 0), '[]'::json),
      'docs', case when v_person is not null then coalesce((select json_agg(d order by d.at desc, d.id desc) from (
          select o.id, o.doc_no, o.op_at at, o.direction, o.kind, o.amount, k.name desk, o.purpose,
            case when o.kind = 'accountable' then coalesce((select sum(l.amount) from public.cash_advance_lines l where l.op_id = o.id and l.cancelled_at is null), 0) end advance_sum,
            case when o.kind = 'accountable' then (select json_agg(json_build_object('item_name', i.name_ru, 'amount', l.amount, 'note', l.note, 'at', l.report_at) order by l.id)
              from public.cash_advance_lines l join public.expense_items i on i.id = l.item_id where l.op_id = o.id and l.cancelled_at is null) end advance
          from public.cash_ops o join public.cash_desks k on k.id = o.desk_id
          where o.counterparty_id = v_person and o.kind in ('accountable', 'accountable_return') and o.cancelled_at is null and app_private.cash_ok(o.desk_id, o.company_id)
            and o.op_at >= t_from and o.op_at < t_to
          order by o.op_at desc limit 300) d), '[]'::json) end));
end $function$

;
drop function if exists app_private.cash_sees_all();
drop function if exists app_private.onec_advance_lines(jsonb);
drop function if exists app_private.onec_advances();
notify pgrst, 'reload schema';
