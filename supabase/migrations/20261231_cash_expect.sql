-- Ожидаемые поступления в черновиках дня (Оля, 27.12.2026): «это как ожидаемое поступление денежных средств… провести анализ, когда, в какие дни, кто нам платит, и примерно проставлять черновик».
-- Проверено на истории 30.11–26.12.2026: покупатель платит в день отгрузки и на её сумму (за вычетом возврата), отгрузки дня приходят из один-эс ночью. Поэтому:
--   сегодня и раньше — у кого в этот день есть отгрузка и кто обычно платит при отгрузке (хотя бы в половине случаев) или в этот день недели (от 3 раз за 6 недель); сумма = отгрузка минус возврат;
--   дни вперёд и пока отгрузки дня не пришли — от 3 раз в этот день недели за 6 недель, сумма = середина этих оплат;
--   точка — сколько обычно сдаёт в этот день недели: приход минус то, что продавец заплатил со своей кассы.
-- Только чтение: ничего не пишет и сам ничего не проводит. Повтор безопасен. Откат: supabase/ops/cash_expect/rollback.sql
create or replace function app_private.cash_expect_fn(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' set jit to off as $$
declare D constant text := 'Справочник.Подразделения'; td date := app_private.kyiv_day(now()); v_desk uuid := nullif(p->>'desk', '')::uuid; v_day date := coalesce(nullif(p->>'day', '')::date, td);
  t0 timestamptz := v_day::timestamp at time zone 'Europe/Kyiv'; t1 timestamptz := (v_day + 1)::timestamp at time zone 'Europe/Kyiv'; v_dow int := extract(dow from v_day);
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not app_private.desk_ok(v_desk) or not exists (select 1 from public.cash_desks k where k.id = v_desk and k.active) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_day > td + 7 or v_day < date '2026-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  return (with ok as materialized (select * from app_private.cash_ok_set() k where k.desk_id = v_desk),
    o as materialized (  -- ордера дня и шести недель до него; ждущие один-эс — только за сам день
      select o.direction dir, o.kind, coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) key, o.counterparty_id cp, o.counterparty_name nm, app_private.kyiv_day(o.op_at) dd, o.op_at, o.amount, o.dept_1c, coalesce(o.onec->>'dept', app_private.onec_ref_name(D || ':' || o.dept_1c)) dn
        from public.cash_ops o where o.desk_id = v_desk and o.op_at >= t0 - interval '42 days' and o.op_at < t1 and o.cancelled_at is null and (o.direction = 'out' or o.kind in ('retail', 'buyer')) and not app_private.cash_kind_internal(o.kind)
          and exists (select 1 from ok where ok.desk_id = o.desk_id and ok.company_id is not distinct from o.company_id)
      union all select z.direction, z.kind, coalesce(z.counterparty_id::text, 'n:' || z.counterparty_name), z.counterparty_id, z.counterparty_name, app_private.kyiv_day(z.op_at), z.op_at, z.amount, z.dept_1c, app_private.onec_ref_name(D || ':' || z.dept_1c)
        from app_private.cash_wait z where z.desk_id = v_desk and z.op_at >= t0 and z.op_at < t1 and z.op_id is null and z.cancelled_at is null and (z.direction = 'out' or z.kind in ('retail', 'buyer'))
          and exists (select 1 from ok where ok.desk_id = z.desk_id and ok.company_id is not distinct from z.company_id)),
    spent as (select app_private.cash_wait_nm(dn) dn, dd, sum(amount) s from o where dir = 'out' and dn like 'тт %' group by 1, 2),
    pay as materialized (  -- сколько дошло до кассы от каждого за день
      select i.*, i.s - coalesce(case when i.kind = 'retail' then sp.s end, 0) amt from (select kind, key, max(cp) cp, max(nm) nm, dd, max(dn) dn, sum(amount) s from o where dir = 'in' and key is not null group by kind, key, dd) i
        left join spent sp on sp.dn = app_private.cash_wait_nm(i.dn) and sp.dd = i.dd),
    week as (select kind, key, count(*) n, percentile_cont(0.5) within group (order by amt) filter (where amt > 0) med from pay where dd < v_day and dd <= v_day - 7 and extract(dow from dd) = v_dow group by kind, key),
    cps as materialized (select distinct cp from pay where kind = 'buyer' and cp is not null),
    ship as materialized (select r.counterparty_id cp, app_private.kyiv_day(s.at) dd, sum(s.amt) amt from cps join public.onec_partners r on r.counterparty_id = cps.cp join app_private.settle_mov s on s.cp = r.code_1c
        where s.at >= t0 - interval '42 days' and s.at < t1 and (s.doc like 'Документ.РеализацияТоваровУслуг:%' or s.doc like 'Документ.ВозвратТоваровОтПокупателя:%') group by 1, 2 having sum(s.amt) > 0),
    habit as (select s.cp, count(*) ships, count(q.key) same from ship s left join pay q on q.kind = 'buyer' and q.cp = s.cp and q.dd = s.dd where s.dd < v_day group by s.cp),
    who as (select k.kind, k.key, k.cp, coalesce(c.name, k.nm) nm, k.dn, w.n, w.med, s.amt ship, h.same >= 2 and h.same * 2 >= h.ships often, d.amt paid
      from (select distinct on (kind, key) kind, key, cp, nm, dn from pay order by kind, key, dd desc) k left join week w on w.kind = k.kind and w.key = k.key left join ship s on k.kind = 'buyer' and s.cp = k.cp and s.dd = v_day
        left join habit h on k.kind = 'buyer' and h.cp = k.cp left join pay d on d.kind = k.kind and d.key = k.key and d.dd = v_day left join public.counterparties c on c.id = k.cp),
    -- пришли ли отгрузки этого дня: у трети постоянных покупателей дня недели они уже есть. За прошлые дни ждать нечего
    mode as (select v_day < td or count(*) filter (where ship is not null) * 3 >= greatest(count(*), 1) and count(*) filter (where ship is not null) > 0 by_ship from who where kind = 'buyer' and n >= 3),
    e as (select who.*, case when kind = 'retail' then case when n >= 3 then med end when mode.by_ship then case when ship is not null and (often or n >= 3) then ship end when n >= 3 then coalesce(ship, med) end amount,
        case when kind = 'buyer' and ship is not null then 'ship' else 'week' end why from who, mode)
    select jsonb_build_object('day', v_day, 'desk', v_desk, 'by_ship', (select by_ship from mode), 'ahead', v_day > td,
      'total', coalesce(sum(e.amount) filter (where e.amount > 0), 0), 'n', count(*) filter (where e.amount > 0),
      'came', coalesce(sum(e.paid), 0), 'came_n', count(e.paid),
      'left', coalesce(sum(e.amount) filter (where e.amount > 0 and e.paid is null), 0), 'left_n', count(*) filter (where e.amount > 0 and e.paid is null),
      'rows', coalesce(jsonb_agg(jsonb_build_object('key', e.key, 'counterparty', e.nm, 'cp', e.cp, 'kind', e.kind, 'amount', round(e.amount::numeric, case when e.why = 'ship' then 2 else 0 end), 'why', e.why, 'paid', e.paid,
          'dept', (select q.id from public.onec_raw q where q.meta = D and not q.removed and q.data->>'Наименование' = e.dn order by q.id limit 1), 'dept_name', e.dn) order by e.kind desc, e.nm) filter (where e.amount > 0), '[]'::jsonb))
    from e);
end $$;
create or replace function public.cash_expect(p jsonb) returns jsonb language sql stable set search_path to '' as $$ select app_private.out_mask(app_private.cash_expect_fn(p)) $$;
do $$
declare f text;
begin
  foreach f in array array['app_private.cash_expect_fn(jsonb)', 'public.cash_expect(jsonb)'] loop
    execute format('revoke all on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
