-- Откат 20261224_cash_fast.sql: сначала сайт назад на v142, потом этот файл.
-- Проведённые ордера остаются как есть. Таблица черновиков и столбец подразделения остаются, если в них уже что-то записано.
drop function if exists public.cash_fast(jsonb);
drop function if exists app_private.cash_fast_fn(jsonb);
drop function if exists app_private.cash_draft_clean(jsonb);
do $do$
declare d text := pg_get_functiondef('app_private.cash_journal(jsonb)'::regprocedure);
  a text := $q$coalesce(o.onec->>'dept', case when o.dept_1c is not null then app_private.onec_ref_name('Справочник.Подразделения:' || o.dept_1c) end) onec_dept$q$;
  b text := $days$'days', case when v_from is null and v_to is null then null else (select json_agg(json_build_object('d', g.d, 'in', g.i, 'out', g.o, 'mi', g.mi, 'mo', g.mo, 'end', case
          when v_co is not null or v_cp <> '' or v_dir is not null or v_q <> '' or v_kind is not null or v_point is not null or v_head is not null or v_acc is not null or v_amin is not null or v_amax is not null
            or v_who <> '' or cardinality(v_kinds) + cardinality(v_cos) + cardinality(v_whos) + cardinality(v_items) > 0 or e.cur > 1 then null else v_open + e.s end) order by g.d desc)
        from (select (f.op_at at time zone 'Europe/Kyiv')::date d, coalesce(sum(f.amount) filter (where f.direction = 'in' and not f.internal and f.cancelled_at is null), 0) i,
                coalesce(sum(f.amount) filter (where f.direction = 'out' and not f.internal and f.cancelled_at is null), 0) o,
                coalesce(sum(f.amount) filter (where f.direction = 'in' and f.internal and f.cancelled_at is null), 0) mi, coalesce(sum(f.amount) filter (where f.direction = 'out' and f.internal and f.cancelled_at is null), 0) mo from f group by 1) g
        join (select h.d, sum(sum(h.v)) over (order by h.d) s, (select count(distinct k5.currency) from public.cash_desks k5 where ((v_desk is null and app_private.desk_ok(k5.id)) or k5.id = v_desk) and (cardinality(v_desks) = 0 or k5.id = any(v_desks))) cur
                from (select (y.op_at at time zone 'Europe/Kyiv')::date d, case when y.cancelled_at is not null then 0 when y.direction = 'in' then y.amount else -y.amount end v from public.cash_ops y
                       where y.desk_id in (select k6.id from public.cash_desks k6 where ((v_desk is null and app_private.desk_ok(k6.id)) or k6.id = v_desk) and (cardinality(v_desks) = 0 or k6.id = any(v_desks)))
                         and (t_from is null or y.op_at >= t_from) and (t_to is null or y.op_at < t_to)) h group by h.d) e on e.d = g.d) end,
      $days$;
begin
  if position(a in d) > 0 and position(b in d) > 0 then execute replace(replace(d, a, $q$o.onec->>'dept' onec_dept$q$), b, ''); end if;
  if to_regclass('app_private.cash_draft') is not null then
    if exists (select 1 from app_private.cash_draft) then raise notice 'cash_draft оставлена: в ней есть строки'; else drop table app_private.cash_draft; end if;
  end if;
  if exists (select 1 from public.cash_ops where dept_1c is not null) then raise notice 'dept_1c оставлен: есть ордера с подразделением'; else alter table public.cash_ops drop column if exists dept_1c; end if;
end $do$;
notify pgrst, 'reload schema';
