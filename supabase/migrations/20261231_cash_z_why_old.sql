-- «Ждём ещё» вместе с прошлыми неоплаченными отгрузками (Оля, 29.12.2026: «Да, прибавлять»).
-- Было: покупателя ждали только по накладным этого дня. Кто за субботу платит в понедельник или вторник, в субботу был лишним, а во вторник его прошлых отгрузок не хватало.
-- Стало: по каждому покупателю смотрим шесть таких же дней недели до этого дня.
--   Платил реже чем в половине из них или всего раз — в этот день не ждём.
--   Платил — смотрим, что ближе к его прошлым оплатам: только прошлые неоплаченные отгрузки, они вместе с накладными этого дня, или накладные этого дня.
--   В последнем случае к накладным добавляем столько прошлых неоплаченных, сколько он в этот день недели в среднем платил сверх накладных.
--   Прошлые неоплаченные — отгрузки последних семи дней, на которые ещё не хватило оплат (касса, банк и внесённое на сайте, что ещё не пришло из один-эс). Старый долг сюда не входит.
--   Дни вперёд: прошлое не прибавляем, чтобы одна накладная не стояла в двух днях сразу.
-- Точки, права и ответы прежние; к строке добавлено old (сколько в ней за прошлые отгрузки) и owed (сколько прошлых отгрузок не оплачено). Помощник, графики и черновики дня берут то же самое.
-- Только чтение. Повтор безопасен. Откат: supabase/ops/cash_old/rollback.sql
-- Внутренняя: права проверяет тот, кто вызывает. Для каждого дня — строки, где ждём сумму или уже пришло; день без таких строк — одна строка с пустым key.
drop function if exists app_private.cash_expect_days(uuid, date, date);
create function app_private.cash_expect_days(p_desk uuid, p_from date, p_to date)
returns table(day date, by_ship boolean, key text, kind text, cp bigint, nm text, dn text, amount double precision, why text, paid numeric, old numeric, owed numeric)
language plpgsql stable security definer set search_path to '' set jit to off as $$
#variable_conflict use_column
declare D constant text := 'Справочник.Подразделения'; td date := app_private.kyiv_day(now());
  t0 timestamptz := p_from::timestamp at time zone 'Europe/Kyiv'; t1 timestamptz := (p_to + 1)::timestamp at time zone 'Europe/Kyiv';
begin
  return query with days as materialized (select g::date v from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g),
    ok as materialized (select * from app_private.cash_ok_set() k where k.desk_id = p_desk),
    o as materialized (  -- ордера этих дней и шести недель до них
      select o.direction dir, o.kind, coalesce(o.counterparty_id::text, 'n:' || o.counterparty_name) key, o.counterparty_id cp, o.counterparty_name nm, app_private.kyiv_day(o.op_at) dd, o.amount, coalesce(o.onec->>'dept', app_private.onec_ref_name(D || ':' || o.dept_1c)) dn
        from public.cash_ops o where o.desk_id = p_desk and o.op_at >= t0 - interval '42 days' and o.op_at < t1 and o.cancelled_at is null and (o.direction = 'out' or o.kind in ('retail', 'buyer')) and not app_private.cash_kind_internal(o.kind)
          and exists (select 1 from ok where ok.desk_id = o.desk_id and ok.company_id is not distinct from o.company_id)),
    od as materialized (  -- сам день: ещё и ждущие один-эс
      select * from o where o.dd >= p_from
      union all select z.direction, z.kind, coalesce(z.counterparty_id::text, 'n:' || z.counterparty_name), z.counterparty_id, z.counterparty_name, app_private.kyiv_day(z.op_at), z.amount, app_private.onec_ref_name(D || ':' || z.dept_1c)
        from app_private.cash_wait z where z.desk_id = p_desk and z.op_at >= t0 and z.op_at < t1 and z.op_id is null and z.cancelled_at is null and (z.direction = 'out' or z.kind in ('retail', 'buyer'))
          and exists (select 1 from ok where ok.desk_id = z.desk_id and ok.company_id is not distinct from z.company_id)),
    -- сколько дошло до кассы от каждого за день: hist — прошлые дни, cur — сам день
    hist as materialized (select i.*, i.s - coalesce(case when i.kind = 'retail' then sp.s end, 0) amt from (select kind, key, max(cp) cp, max(nm) nm, dd, max(dn) dn, sum(amount) s from o where dir = 'in' and key is not null group by kind, key, dd) i
        left join (select app_private.cash_wait_nm(dn) dn, dd, sum(amount) s from o where dir = 'out' and dn like 'тт %' group by 1, 2) sp on sp.dn = app_private.cash_wait_nm(i.dn) and sp.dd = i.dd),
    cur as materialized (select i.*, i.s - coalesce(case when i.kind = 'retail' then sp.s end, 0) amt from (select kind, key, max(cp) cp, max(nm) nm, dd, max(dn) dn, sum(amount) s from od where dir = 'in' and key is not null group by kind, key, dd) i
        left join (select app_private.cash_wait_nm(dn) dn, dd, sum(amount) s from od where dir = 'out' and dn like 'тт %' group by 1, 2) sp on sp.dn = app_private.cash_wait_nm(i.dn) and sp.dd = i.dd),
    pay as materialized (select days.v, h.* from days join hist h on h.dd >= days.v - 42 and h.dd < days.v union all select c.dd, c.* from cur c),
    week as (select v, kind, key, count(*) n, percentile_cont(0.5) within group (order by amt) filter (where amt > 0) med from pay where dd <= v - 7 and extract(dow from dd) = extract(dow from v) group by v, kind, key),
    -- всё, что меняло долг покупателя, по дням: отгрузки за вычетом возвратов (sh) и всё вместе с оплатами кассой и банком (mv); внесённое на сайте и ещё не пришедшее из один-эс тоже считается оплатой
    mv as materialized (select z.cp, z.dd, sum(z.mv) mv, greatest(sum(z.sh), 0) sh from (
        select b.cp, app_private.kyiv_day(s.at) dd, s.amt mv, case when s.doc like 'Документ.РеализацияТоваровУслуг:%' or s.doc like 'Документ.ВозвратТоваровОтПокупателя:%' then s.amt else 0 end sh
          from (select distinct cp from pay where kind = 'buyer' and cp is not null) b join public.onec_partners r on r.counterparty_id = b.cp join app_private.settle_mov s on s.cp = r.code_1c where s.at < t1
        union all select z.counterparty_id, app_private.kyiv_day(z.op_at), case when z.direction = 'in' then -z.amount else z.amount end, 0
          from app_private.cash_wait z where z.kind = 'buyer' and z.op_id is null and z.cancelled_at is null and z.op_at < t1 and z.counterparty_id in (select cp from pay where kind = 'buyer')) z group by z.cp, z.dd),
    ship as materialized (select mv.cp, mv.dd, mv.sh amt from mv where mv.sh > 0 and mv.dd >= p_from - 42),
    -- debt: к началу дня dd не оплачено из отгрузок прошлой недели. Оплаты закрывают сначала старое, поэтому не оплачены самые свежие
    debt as materialized (select g.cp, g.dd, g.s, greatest(0, least(g.bal, g.w)) u from (select c.cp, d.v dd, coalesce(m.sh, 0) s, coalesce(sum(m.sh) over (partition by c.cp order by d.v rows between 7 preceding and 1 preceding), 0) w,
          c.b0 + coalesce(sum(m.mv) over (partition by c.cp order by d.v rows between unbounded preceding and 1 preceding), 0) bal
        from (select mv.cp, coalesce(sum(mv.mv) filter (where mv.dd < p_from - 49), 0) b0 from mv group by mv.cp) c cross join (select x::date v from generate_series((p_from - 49)::timestamp, p_to::timestamp, interval '1 day') x) d left join mv m on m.cp = c.cp and m.dd = d.v) g where g.dd >= p_from - 42),
    -- привычка этого дня недели за шесть недель: сколько раз платил и что ближе к его оплатам — накладные того дня (es), прошлые неоплаченные (eo) или всё вместе (eb); x — сколько в среднем платил сверх накладных дня
    fit as (select days.v, t.cp, count(*) filter (where h.s is not null or t.s > 0 or t.u > 0) c, count(h.s) np, avg(abs(h.s - t.s)) es, avg(abs(h.s - t.u)) eo, avg(abs(h.s - t.s - t.u)) eb, round(avg(h.s - t.s)) x
      from days cross join generate_series(1, 6) k join debt t on t.dd = days.v - 7 * k left join hist h on h.kind = 'buyer' and h.cp = t.cp and h.dd = t.dd group by days.v, t.cp),
    shipped as materialized (select s.cp, s.dd, (s.cp, s.dd) in (select h.cp, h.dd from hist h where h.kind = 'buyer' and h.cp is not null) same from ship s),
    habit as (select days.v, s.cp, count(*) ships, count(*) filter (where s.same) same from days join shipped s on s.dd >= days.v - 42 and s.dd < days.v group by days.v, s.cp),
    who as materialized (select k.v, k.kind, k.key, k.cp, coalesce(c.name, k.nm) nm, k.dn, w.n, w.med, s.amt ship, g.u, d.amt paid,
        case when f.np >= 2 and f.np * 2 >= f.c then case when f.eo < least(f.es, f.eb) then 'old' when f.eb < f.es then 'both' when f.x > 0 and f.x >= coalesce(s.amt, 0) * 0.05 then 'part' else 'ship' end when coalesce(f.c, 0) <= 2 and h.same >= 2 and h.same * 2 >= h.ships then 'ship' end pays, f.x
      from (select distinct on (v, kind, key) v, kind, key, cp, nm, dn from pay order by v, kind, key, dd desc) k left join week w on w.v = k.v and w.kind = k.kind and w.key = k.key left join ship s on k.kind = 'buyer' and s.cp = k.cp and s.dd = k.v
        left join habit h on k.kind = 'buyer' and h.v = k.v and h.cp = k.cp left join fit f on k.kind = 'buyer' and f.v = k.v and f.cp = k.cp left join debt g on k.kind = 'buyer' and g.cp = k.cp and g.dd = k.v left join cur d on d.kind = k.kind and d.key = k.key and d.dd = k.v left join public.counterparties c on c.id = k.cp),
    -- пришли ли отгрузки этого дня: у трети постоянных покупателей дня недели они уже есть. За прошлые дни ждать нечего
    mode as (select days.v, days.v < td or count(*) filter (where w.ship is not null) * 3 >= greatest(count(w.key), 1) and count(*) filter (where w.ship is not null) > 0 by_ship
      from days left join who w on w.v = days.v and w.kind = 'buyer' and w.n >= 3 group by days.v),
    -- отгрузки дня пришли: ждём то, за что покупатель в этот день недели обычно платит. На дни вперёд прошлое не прибавляем (до того дня его ещё могут оплатить), там его обычная сумма
    b as (select w.v, w.kind, w.key, case when m.by_ship and w.pays <> 'old' then w.ship end s, case when m.by_ship and w.v <= td and w.u > 0 then case when w.pays in ('old', 'both') then w.u when w.pays = 'part' then least(w.u, w.x) end end u, m.by_ship and w.v > td and w.pays in ('old', 'both', 'part') ahead
      from who w join mode m on m.v = w.v where w.kind = 'buyer'),
    e as (select w.v, w.key, w.kind, w.cp, w.nm, w.dn, case when w.kind = 'retail' then case when w.n >= 3 then w.med end when b.ahead then w.med when m.by_ship then case when b.s is not null or b.u is not null then coalesce(b.s, 0) + coalesce(b.u, 0) end when w.n >= 3 then coalesce(w.ship, w.med) end amount,
        case when w.kind = 'retail' or b.ahead then 'week' when b.u is not null then case when b.s is not null then 'both' else 'old' end when w.ship is not null then 'ship' else 'week' end why, w.paid, b.u old, case when b.u is not null then w.u end owed
      from who w join mode m on m.v = w.v left join b on b.v = w.v and b.kind = w.kind and b.key = w.key)
    select m.v, m.by_ship, e.key, e.kind, e.cp, e.nm, e.dn, e.amount::double precision, e.why, e.paid, e.old, e.owed from mode m left join e on e.v = m.v and (e.amount > 0 or e.paid is not null);
end $$;
revoke all on function app_private.cash_expect_days(uuid, date, date) from public, anon, authenticated;

-- Черновики дня: копейки округляются только у обычных сумм
create or replace function app_private.cash_expect_fn(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' set jit to off as $$
declare D constant text := 'Справочник.Подразделения'; td date := app_private.kyiv_day(now()); v_desk uuid := nullif(p->>'desk', '')::uuid; v_day date := coalesce(nullif(p->>'day', '')::date, td);
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_desk is null or not app_private.desk_ok(v_desk) or not exists (select 1 from public.cash_desks k where k.id = v_desk and k.active) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if v_day > td + 7 or v_day < date '2026-01-01' then raise exception using errcode = '22023', message = 'bad_time'; end if;
  return (select jsonb_build_object('day', v_day, 'desk', v_desk, 'by_ship', bool_or(e.by_ship), 'ahead', v_day > td,
      'total', coalesce(sum(e.amount) filter (where e.amount > 0), 0), 'n', count(*) filter (where e.amount > 0),
      'came', coalesce(sum(e.paid), 0), 'came_n', count(e.paid),
      'left', coalesce(sum(e.amount) filter (where e.amount > 0 and e.paid is null), 0), 'left_n', count(*) filter (where e.amount > 0 and e.paid is null),
      'rows', coalesce(jsonb_agg(jsonb_build_object('key', e.key, 'counterparty', e.nm, 'cp', e.cp, 'kind', e.kind, 'amount', round(e.amount::numeric, case when e.why = 'week' then 0 else 2 end), 'why', e.why, 'paid', e.paid,
          'dept', (select q.id from public.onec_raw q where q.meta = D and not q.removed and q.data->>'Наименование' = e.dn order by q.id limit 1), 'dept_name', e.dn) order by e.kind desc, e.nm) filter (where e.amount > 0), '[]'::jsonb))
    from app_private.cash_expect_days(v_desk, v_day, v_day) e);
end $$;

-- «?»: прошлые отгрузки по дням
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
    -- прошлые неоплаченные отгрузки по дням, свежие сверху: сколько из каждого дня ещё не оплачено
    old as (select q.cp, jsonb_agg(jsonb_build_object('d', q.dd, 'sum', q.amt, 'open', least(q.amt, q.owed - q.above), 'n', q.n) order by q.dd desc) l
      from (select z.*, e.owed, coalesce(sum(z.amt) over (partition by z.cp order by z.dd desc rows between unbounded preceding and 1 preceding), 0) above
        from (select cp, dd, sum(amt) amt, count(*) filter (where doc like 'Документ.РеализацияТоваровУслуг:%') n from ship where dd < v_day and dd >= v_day - 7 group by cp, dd having sum(amt) > 0) z join e on e.kind = 'buyer' and e.cp = z.cp and e.old > 0) q where q.owed > q.above group by q.cp),
    docs as (select cp, jsonb_agg(app_private.cash_split_name(doc) || jsonb_build_object('doc', doc, 'amt', amt) order by at, doc) filter (where see) l, count(*) filter (where not see) hid_n, sum(amt) filter (where not see) hid from doc group by cp)
    select jsonb_build_object('day', v_day, 'desk', v_desk, 'left', coalesce(sum(e.amount), 0), 'left_n', count(*),
      'rows', coalesce(jsonb_agg(jsonb_build_object('key', e.key, 'counterparty', e.nm, 'cp', e.cp, 'kind', e.kind, 'amount', e.amount, 'why', e.why, 'n', coalesce(w.n, 0), 'past', case when e.why <> 'ship' then coalesce(w.l, '[]'::jsonb) else '[]'::jsonb end)
          || case when e.why in ('ship', 'both') then jsonb_build_object('docs', coalesce(d.l, '[]'::jsonb), 'hid_n', d.hid_n, 'hid', d.hid) else '{}'::jsonb end
          || case when e.why = 'week' and e.kind = 'buyer' and d.cp is not null then jsonb_build_object('inv', true) else '{}'::jsonb end
          || case when e.old > 0 then jsonb_build_object('old', e.old, 'owed', e.owed, 'old_days', coalesce(u.l, '[]'::jsonb)) else '{}'::jsonb end
          || case when e.kind = 'buyer' then jsonb_build_object('ships', coalesce(h.ships, 0), 'same', coalesce(h.same, 0)) else '{}'::jsonb end order by e.amount desc, e.nm), '[]'::jsonb))
    from e left join past w on w.kind = e.kind and w.key = e.key left join habit h on e.kind = 'buyer' and h.cp = e.cp left join docs d on e.kind = 'buyer' and d.cp = e.cp left join old u on e.kind = 'buyer' and u.cp = e.cp);
end $$;
notify pgrst, 'reload schema';
