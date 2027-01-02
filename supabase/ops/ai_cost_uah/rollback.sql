-- Откат цены в гривне: снова доллары. Функции ai, fb-ai, fleet-photo перед этим вернуть на 0a89471 и сайт на v331. Записанный расход и курсы остаются.
begin;
drop function if exists public.ai_cost_put(jsonb) cascade; drop function if exists public.ai_cost_rate(jsonb);
-- p: {src, who | chat + mid (вопрос из Telegram), calls: [{m, in, cw, cr, out}]} — один вопрос человека, в нём может быть несколько обращений к модели. Отдаёт цену всего вопроса; null — цены модели нет
create or replace function public.ai_cost_add(p jsonb) returns numeric language plpgsql volatile security definer set search_path to '' as $f$
declare u uuid; r numeric;
begin
  if p->>'chat' is not null then select i.user_id into u from app_private.tg_in i where i.chat_id = (p->>'chat')::bigint and i.tg_id = (p->>'mid')::bigint;
  else select a.user_id into u from public.app_users a where a.user_id = (p->>'who')::uuid; end if;
  with n as (insert into app_private.ai_costs(src, user_id, model, calls, tin, tcw, tcr, tout, usd)
    select p->>'src', u, c.m, count(*), sum(c.i), sum(c.cw), sum(c.cr), sum(c.o),
      case when bool_and(z.model is not null) then sum((c.i * z.tin + c.cw * z.tcw + c.cr * z.tcr + c.o * z.tout) * case when c.i + c.cw + c.cr > z.big then z.big_k else 1 end / 1000000) end
    from (select left(x->>'m', 60) m, greatest(0, coalesce((x->>'in')::bigint, 0)) i, greatest(0, coalesce((x->>'cw')::bigint, 0)) cw, greatest(0, coalesce((x->>'cr')::bigint, 0)) cr, greatest(0, coalesce((x->>'out')::bigint, 0)) o
        from jsonb_array_elements(p->'calls') x limit 50) c
    left join lateral (select r.* from app_private.ai_prices r where (c.m = r.model or c.m like r.model || '-%') and r.since <= now() order by length(r.model) desc, r.since desc limit 1) z on true
    where c.m is not null group by c.m returning usd)
  select case when bool_and(n.usd is not null) then sum(n.usd) end into r from n;
  return r;
end $f$;
revoke all on function public.ai_cost_add(jsonb) from public, anon, authenticated; grant execute on function public.ai_cost_add(jsonb) to service_role;

-- Сегодня, месяц, по дням, по местам, обращения. Владелец видит все и по людям, остальные — только свои. Дни и месяцы по Киеву
create or replace function public.ai_cost(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare me uuid := auth.uid(); own boolean; d date := (now() at time zone 'Europe/Kyiv')::date; m date := date_trunc('month', d)::date; k app_private.ai_credit; f date;
begin
  perform app_private.sec_gate();
  if me is null or not app_private.me_active() then raise exception 'not_allowed' using errcode = '42501'; end if;
  own := app_private.is_owner();
  if own then select * into k from app_private.ai_credit where on_; end if;
  f := case when extract(day from d) >= k.day then m + k.day - 1 else (m - interval '1 month')::date + k.day - 1 end;
  return (with a as materialized (select c.*, (c.at at time zone 'Europe/Kyiv')::date dy, case when own then coalesce(nullif(btrim(u.full_name), ''), '—') end who
      from app_private.ai_costs c left join public.app_users u on u.user_id = c.user_id where own or c.user_id = me)
    select jsonb_build_object('all', own, 'since', (select min(dy) from a), 'day', d,
      'today', (select jsonb_build_object('n', count(*), 'usd', coalesce(sum(usd), 0)) from a where dy = d),
      'month', (select jsonb_build_object('n', count(*), 'usd', coalesce(sum(usd), 0), 'nop', count(*) filter (where usd is null)) from a where dy >= m),
      'credit', case when k.id is not null then jsonb_build_object('usd', k.usd, 'spent', (select coalesce(sum(usd), 0) from a where dy >= f), 'from', f, 'next', (f + interval '1 month')::date) end,
      'who', case when own then (select coalesce(jsonb_agg(jsonb_build_object('k', who, 'n', n, 'usd', u) order by u desc, who), '[]') from (select who, count(*) n, coalesce(sum(usd), 0) u from a where dy >= m group by user_id, who) s) end,
      'src', (select coalesce(jsonb_agg(jsonb_build_object('k', src, 'n', n, 'usd', u) order by u desc, src), '[]') from (select src, count(*) n, coalesce(sum(usd), 0) u from a where dy >= m group by src) s),
      'days', (select coalesce(jsonb_agg(jsonb_build_object('d', dy, 'n', n, 'usd', u) order by dy desc), '[]') from (select dy, count(*) n, coalesce(sum(usd), 0) u from a where dy >= m group by dy) s),
      'months', (select coalesce(jsonb_agg(jsonb_build_object('m', mo, 'n', n, 'usd', u) order by mo desc), '[]') from (select date_trunc('month', dy)::date mo, count(*) n, coalesce(sum(usd), 0) u from a where dy < m group by 1 order by 1 desc limit 12) s),
      'last', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('at', at, 'k', src, 'who', who)) || jsonb_build_object('usd', usd) order by at desc, id desc), '[]') from (select * from a order by at desc, id desc limit 100) s)));
end $f$;
revoke all on function public.ai_cost(jsonb) from public, anon; grant execute on function public.ai_cost(jsonb) to authenticated;
drop function if exists app_private.ai_rate(date);
do $m$
declare d text := pg_get_functiondef('public.donai_mem(jsonb)'::regprocedure);
  b text := $q$, 'uah', case when x ->> 'role' = 'assistant' and x ->> 'uah' ~ '^\d{1,5}(\.\d{1,6})?$' then (x ->> 'uah')::numeric end$q$;
begin if position(b in d) > 0 then execute replace(d, b, ''); end if; end $m$;
commit;
