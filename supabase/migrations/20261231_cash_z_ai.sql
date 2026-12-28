-- Помощник снова видит кассы и знает ожидаемые поступления (замечание № 5, Оля 28.12.2026: «Почини помощника»).
-- Причина: 23.12 (access_areas) прямое чтение public.cash_ops у сотрудников закрыто намеренно, страницы кассы читают через функции с проверкой прав,
-- а общий запрос графиков app_chart_query остался читать таблицу напрямую и у всех получал «permission denied for table cash_ops».
-- Таблица остаётся закрытой. Права никому не расширяются: строки отдаёт функция с теми же условиями, что журнал кассы (cash.journal, свои кассы, свои организации).
-- 1) app_private.cash_chart_rows — ордера для графиков; внутренние перемещения по умолчанию не считаются приходом и расходом, как в журнале.
-- 2) app_private.cash_expect_days — тот же расчёт ожидаемого, что в черновиках дня (cash_expect_fn), сразу за несколько дней; черновики переходят на него следующим файлом 20261231_cash_z_ai_expect.sql, после сверки на рабочей базе.
-- 3) набор cash_plan в app_chart_query: ожидалось (plan), пришло (came), осталось (left) по дням, кассам и контрагентам; периоды next_7d и around_7d.
-- Только чтение. Повтор безопасен. Откат: supabase/ops/ai_cash/rollback.sql

create or replace function app_private.cash_chart_rows(p_from date, p_to date, p_q text)
returns table(d date, desk text, counterparty text, direction text, person text, internal boolean, amount numeric)
language plpgsql stable security definer set search_path to '' as $$
declare v_dk uuid[]; v_ck uuid[]; v_free boolean; v_iban boolean;
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  v_dk := array(select k.id from public.cash_desks k where app_private.desk_ok(k.id));
  v_ck := array(select c.id from public.bank_companies c where app_private.co_ok(c.id));
  v_free := app_private.acc_view('data.free_text'); v_iban := app_private.see_iban();
  return query select app_private.kyiv_day(o.op_at), k.name, coalesce(nullif(coalesce(cp.name, o.counterparty_name, o.onec->>'who'), ''), '—'), o.direction, coalesce(o.entered_by_name, '—'),
      app_private.cash_kind_internal(o.kind), o.amount
    from public.cash_ops o join public.cash_desks k on k.id = o.desk_id left join public.counterparties cp on cp.id = o.counterparty_id
    where o.desk_id = any(v_dk) and (o.company_id is null or o.company_id = any(v_ck)) and o.cancelled_at is null
      and o.op_at >= p_from::timestamp at time zone 'Europe/Kyiv' and o.op_at < (p_to + 1)::timestamp at time zone 'Europe/Kyiv'
      and (p_q is null or v_free and (case when v_iban then o.purpose else app_private.mask_acc_text(o.purpose) end) ilike p_q);
end $$;

-- Внутренняя: права проверяет тот, кто вызывает. Для каждого дня — строки, где ждём сумму или уже пришло; день без таких строк — одна строка с пустым key.
create or replace function app_private.cash_expect_days(p_desk uuid, p_from date, p_to date)
returns table(day date, by_ship boolean, key text, kind text, cp bigint, nm text, dn text, amount double precision, why text, paid numeric)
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
    ship as materialized (select r.counterparty_id cp, app_private.kyiv_day(s.at) dd, sum(s.amt) amt from (select distinct cp from pay where kind = 'buyer' and cp is not null) cps join public.onec_partners r on r.counterparty_id = cps.cp join app_private.settle_mov s on s.cp = r.code_1c
        where s.at >= t0 - interval '42 days' and s.at < t1 and (s.doc like 'Документ.РеализацияТоваровУслуг:%' or s.doc like 'Документ.ВозвратТоваровОтПокупателя:%') group by 1, 2 having sum(s.amt) > 0),
    shipped as materialized (select s.cp, s.dd, (s.cp, s.dd) in (select h.cp, h.dd from hist h where h.kind = 'buyer' and h.cp is not null) same from ship s),
    habit as (select days.v, s.cp, count(*) ships, count(*) filter (where s.same) same from days join shipped s on s.dd >= days.v - 42 and s.dd < days.v group by days.v, s.cp),
    who as materialized (select k.v, k.kind, k.key, k.cp, coalesce(c.name, k.nm) nm, k.dn, w.n, w.med, s.amt ship, h.same >= 2 and h.same * 2 >= h.ships often, d.amt paid
      from (select distinct on (v, kind, key) v, kind, key, cp, nm, dn from pay order by v, kind, key, dd desc) k left join week w on w.v = k.v and w.kind = k.kind and w.key = k.key left join ship s on k.kind = 'buyer' and s.cp = k.cp and s.dd = k.v
        left join habit h on k.kind = 'buyer' and h.v = k.v and h.cp = k.cp left join cur d on d.kind = k.kind and d.key = k.key and d.dd = k.v left join public.counterparties c on c.id = k.cp),
    -- пришли ли отгрузки этого дня: у трети постоянных покупателей дня недели они уже есть. За прошлые дни ждать нечего
    mode as (select days.v, days.v < td or count(*) filter (where w.ship is not null) * 3 >= greatest(count(w.key), 1) and count(*) filter (where w.ship is not null) > 0 by_ship
      from days left join who w on w.v = days.v and w.kind = 'buyer' and w.n >= 3 group by days.v),
    e as (select w.v, w.key, w.kind, w.cp, w.nm, w.dn, case when w.kind = 'retail' then case when w.n >= 3 then w.med end when m.by_ship then case when w.ship is not null and (w.often or w.n >= 3) then w.ship end when w.n >= 3 then coalesce(w.ship, w.med) end amount,
        case when w.kind = 'buyer' and w.ship is not null then 'ship' else 'week' end why, w.paid from who w join mode m on m.v = w.v)
    select m.v, m.by_ship, e.key, e.kind, e.cp, e.nm, e.dn, e.amount::double precision, e.why, e.paid from mode m left join e on e.v = m.v and (e.amount > 0 or e.paid is not null);
end $$;

-- Ожидаемое и пришедшее для графиков: только свои кассы; у инкассатора ожидаемого нет. Не больше 31 дня и не дальше недели вперёд.
create or replace function app_private.cash_plan_rows(p_from date, p_to date, p_desk text)
returns table(d date, desk text, counterparty text, plan numeric, came numeric, "left" numeric)
language plpgsql stable security definer set search_path to '' as $$
declare td date := app_private.kyiv_day(now()); a date := greatest(p_from, date '2026-01-01'); b date := least(p_to, td + 7);
begin
  if auth.uid() is null or not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if b - a > 30 then raise exception 'too many days' using hint = 'cash_plan: at most 31 days per query, up to 7 days ahead'; end if;
  return query select e.day, k.name, coalesce(nullif(e.nm, ''), '—'), coalesce(round(e.amount::numeric, 2), 0), coalesce(e.paid, 0), case when e.paid is null and e.day >= td then coalesce(round(e.amount::numeric, 2), 0) else 0 end
    from public.cash_desks k cross join lateral app_private.cash_expect_days(k.id, a, b) e
    where k.active and k.kind is distinct from 'collector' and app_private.desk_ok(k.id) and (p_desk is null or k.name ilike p_desk) and e.key is not null;
end $$;

do $$
declare f text; s text;
begin
  revoke all on function app_private.cash_expect_days(uuid, date, date) from public, anon, authenticated;
  foreach f in array array['app_private.cash_chart_rows(date, date, text)', 'app_private.cash_plan_rows(date, date, text)'] loop
    execute format('revoke all on function %s from public, anon', f); execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- Правки общего запроса графиков и проверки графика: точечно по тексту действующей функции; не нашлось место — ошибка, ничего не меняется.
do $do$
declare s text; n text; r text[]; begin
  s := pg_get_functiondef('app_private.app_chart_query__raw(jsonb)'::regprocedure);
  if position('cash_plan_rows' in s) = 0 then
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
      n := replace(s, r[1], r[2]); if n = s then raise exception 'app_chart_query__raw: место не найдено: %', left(r[1], 80); end if; s := n;
    end loop;
    execute s;
  end if;
  s := pg_get_functiondef('app_private.chart_ok(jsonb)'::regprocedure);
  if position('cash_plan' in s) = 0 then
    n := replace(s, $a$in ('ops','cash','requests',$a$, $a$in ('ops','cash','cash_plan','requests',$a$); if n = s then raise exception 'chart_ok: место не найдено'; end if;
    execute n;
  end if;
end $do$;
notify pgrst, 'reload schema';
