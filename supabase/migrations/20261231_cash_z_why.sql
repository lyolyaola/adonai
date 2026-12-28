-- «Ждём ещё» с объяснением (Оля, 29.12.2026: «непонятно, откуда берутся эти данные… знак вопроса, и что на него нажимаешь, и там расписано, откуда взялась эта цифра, почему мы ее ожидаем»).
-- Кого ждём и сколько, берётся из того же расчёта, что и само число (app_private.cash_expect_days). Правило не меняется, здесь только показано, из чего оно вышло:
--   точка — прошлые такие же дни недели за шесть недель: сколько сдала, сколько из этого её расход; ожидаемое — середина;
--   покупатель — накладные и возвраты этого дня; если их ещё нет — прошлые такие же дни недели. И как часто он платит в день отгрузки.
-- Права те же, что у «ждём ещё»: cash.journal, своя касса, свои организации. Накладная, закрытая для человека, — без номера и даты, одной суммой.
-- Только чтение, грузится по нажатию. Повтор безопасен. Откат: supabase/ops/cash_why/rollback.sql
create or replace function app_private.cash_expect_why_fn(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' set jit to off as $$
declare D constant text := 'Справочник.Подразделения'; td date := app_private.kyiv_day(now()); v_desk uuid := nullif(p->>'desk', '')::uuid; v_day date := coalesce(nullif(p->>'day', '')::date, td);
  t0 timestamptz := v_day::timestamp at time zone 'Europe/Kyiv'; t1 timestamptz := (v_day + 1)::timestamp at time zone 'Europe/Kyiv';
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not app_private.desk_ok(v_desk) or not exists (select 1 from public.cash_desks k where k.id = v_desk and k.active) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_day > td + 7 or v_day < date '2026-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  return (with e as materialized (select * from app_private.cash_expect_days(v_desk, v_day, v_day) x where x.amount > 0 and x.paid is null),
    ok as materialized (select * from app_private.cash_ok_set() k where k.desk_id = v_desk),
    -- те же ордера, что в расчёте: шесть недель до этого дня
    o as materialized (select o.direction dir, o.kind, coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) key, app_private.kyiv_day(o.op_at) dd, o.amount, coalesce(o.onec->>'dept', app_private.onec_ref_name(D || ':' || o.dept_1c)) dn
        from public.cash_ops o where o.desk_id = v_desk and o.op_at >= t0 - interval '42 days' and o.op_at < t0 and o.cancelled_at is null and (o.direction = 'out' or o.kind in ('retail', 'buyer')) and not app_private.cash_kind_internal(o.kind)
          and exists (select 1 from ok where ok.desk_id = o.desk_id and ok.company_id is not distinct from o.company_id)),
    pay as materialized (select i.kind, i.key, i.dd, i.s, coalesce(case when i.kind = 'retail' then sp.s end, 0) cost from (select kind, key, dd, max(dn) dn, sum(amount) s from o where dir = 'in' group by kind, key, dd) i
        join e on e.kind = i.kind and e.key = i.key
        left join (select app_private.cash_wait_nm(dn) dn, dd, sum(amount) s from o where dir = 'out' and dn like 'тт %' group by 1, 2) sp on sp.dn = app_private.cash_wait_nm(i.dn) and sp.dd = i.dd where i.dd >= v_day - 42),
    past as (select kind, key, count(*) n, jsonb_agg(jsonb_build_object('d', dd, 'sum', s, 'cost', cost, 'amt', s - cost) order by dd desc) l from pay where extract(dow from dd) = extract(dow from v_day) group by kind, key),
    ship as materialized (select e.cp, s.doc, min(s.at) at, app_private.kyiv_day(s.at) dd, sum(s.amt) amt from e join public.onec_partners r on r.counterparty_id = e.cp join app_private.settle_mov s on s.cp = r.code_1c
        where e.kind = 'buyer' and s.at >= t0 - interval '42 days' and s.at < t1 and (s.doc like 'Документ.РеализацияТоваровУслуг:%' or s.doc like 'Документ.ВозвратТоваровОтПокупателя:%') group by e.cp, s.doc, app_private.kyiv_day(s.at)),
    habit as (select z.cp, count(*) ships, count(q.key) same from (select cp, dd from ship where dd < v_day group by cp, dd having sum(amt) > 0) z left join pay q on q.kind = 'buyer' and q.key = z.cp::text and q.dd = z.dd group by z.cp),
    doc as materialized (select s.*, app_private.cash_split_access(s.doc) = 'full' see from ship s where s.dd = v_day),
    docs as (select cp, jsonb_agg(app_private.cash_split_name(doc) || jsonb_build_object('doc', doc, 'amt', amt) order by at, doc) filter (where see) l, count(*) filter (where not see) hid_n, sum(amt) filter (where not see) hid from doc group by cp)
    select jsonb_build_object('day', v_day, 'desk', v_desk, 'left', coalesce(sum(e.amount), 0), 'left_n', count(*),
      'rows', coalesce(jsonb_agg(jsonb_build_object('key', e.key, 'counterparty', e.nm, 'cp', e.cp, 'kind', e.kind, 'amount', e.amount, 'why', e.why, 'n', coalesce(w.n, 0), 'past', case when e.why = 'week' then coalesce(w.l, '[]'::jsonb) else '[]'::jsonb end)
          || case when e.why = 'ship' then jsonb_build_object('docs', coalesce(d.l, '[]'::jsonb), 'hid_n', d.hid_n, 'hid', d.hid) else '{}'::jsonb end
          || case when e.kind = 'buyer' then jsonb_build_object('ships', coalesce(h.ships, 0), 'same', coalesce(h.same, 0)) else '{}'::jsonb end order by e.amount desc, e.nm), '[]'::jsonb))
    from e left join past w on w.kind = e.kind and w.key = e.key left join habit h on e.kind = 'buyer' and h.cp = e.cp left join docs d on e.kind = 'buyer' and d.cp = e.cp);
end $$;
create or replace function public.cash_expect_why(p jsonb) returns jsonb language sql stable set search_path to '' as $$ select app_private.out_mask(app_private.cash_expect_why_fn(p)) $$;
do $$
declare f text;
begin
  foreach f in array array['app_private.cash_expect_why_fn(jsonb)', 'public.cash_expect_why(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
