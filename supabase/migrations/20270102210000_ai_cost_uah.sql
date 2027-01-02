-- Цена ответов ИИ в гривне (Оля 02.01.2027: «Ты можешь показывать в гривне цену?»). В базе остаются доллары, как их считает Anthropic, рядом — курс Нацбанка на день вопроса: старые цены от нового курса не меняются.
-- Курс на сегодня один раз в день приносит функция сервера (functions/ai/cost.ts) с открытого сайта НБУ. Не принесла или выходной — последний известный курс; курса нет совсем — на экране доллары.
begin;
create table if not exists app_private.ai_rates (day date primary key, rate numeric(10, 4) not null check (rate > 0), at timestamptz not null default now());   -- гривен за доллар
alter table app_private.ai_rates enable row level security; revoke all on app_private.ai_rates from public, anon, authenticated, service_role;
alter table app_private.ai_costs add column if not exists rate numeric(10, 4);   -- курс дня вопроса

create or replace function app_private.ai_rate(d date) returns numeric language sql stable security definer set search_path to '' as $f$
  select coalesce((select r.rate from app_private.ai_rates r where r.day <= d order by r.day desc limit 1), (select n.rate from public.audit_nbu_rates n where n.cc = 'USD' and n.rate > 0)) $f$;
revoke all on function app_private.ai_rate(date) from public, anon, authenticated;

-- То же, что ai_cost_add, но отдаёт {usd, uah, ids, ask}: ask — день, на который курса ещё нет, его нужно спросить у НБУ и отдать в ai_cost_rate
create or replace function public.ai_cost_put(p jsonb) returns jsonb language plpgsql volatile security definer set search_path to '' as $f$
declare u uuid; r jsonb; d date := (now() at time zone 'Europe/Kyiv')::date; k numeric := app_private.ai_rate(d);
begin
  if p->>'chat' is not null then select i.user_id into u from app_private.tg_in i where i.chat_id = (p->>'chat')::bigint and i.tg_id = (p->>'mid')::bigint;
  else select a.user_id into u from public.app_users a where a.user_id = (p->>'who')::uuid; end if;
  with n as (insert into app_private.ai_costs(src, user_id, model, calls, tin, tcw, tcr, tout, rate, usd)
    select p->>'src', u, c.m, count(*), sum(c.i), sum(c.cw), sum(c.cr), sum(c.o), k,
      case when bool_and(z.model is not null) then sum((c.i * z.tin + c.cw * z.tcw + c.cr * z.tcr + c.o * z.tout) * case when c.i + c.cw + c.cr > z.big then z.big_k else 1 end / 1000000) end
    from (select left(x->>'m', 60) m, greatest(0, coalesce((x->>'in')::bigint, 0)) i, greatest(0, coalesce((x->>'cw')::bigint, 0)) cw, greatest(0, coalesce((x->>'cr')::bigint, 0)) cr, greatest(0, coalesce((x->>'out')::bigint, 0)) o
        from jsonb_array_elements(p->'calls') x limit 50) c
    left join lateral (select r.* from app_private.ai_prices r where (c.m = r.model or c.m like r.model || '-%') and r.since <= now() order by length(r.model) desc, r.since desc limit 1) z on true
    where c.m is not null group by c.m returning id, usd)
  select jsonb_build_object('usd', case when bool_and(n.usd is not null) then sum(n.usd) end, 'ids', coalesce(jsonb_agg(n.id), '[]')) into r from n;
  return r || jsonb_build_object('uah', round((r->>'usd')::numeric * k, 4), 'ask', case when not exists (select 1 from app_private.ai_rates a where a.day = d) then d end);
end $f$;
-- прежний вход: им пользуется уже выложенная функция, пока не выложена новая, и откат
create or replace function public.ai_cost_add(p jsonb) returns numeric language sql volatile security definer set search_path to '' as $f$ select (public.ai_cost_put(p)->>'usd')::numeric $f$;

-- Курс НБУ на сегодня, p: {day, rate, ids}. Сегодняшние обращения пересчитываются по нему. Отдаёт гривны за ids. Странный курс (впятеро от последнего) не берём
create or replace function public.ai_cost_rate(p jsonb) returns numeric language plpgsql volatile security definer set search_path to '' as $f$
declare d date := (now() at time zone 'Europe/Kyiv')::date; v numeric := round((p->>'rate')::numeric, 4); k numeric := app_private.ai_rate(d); r numeric;
begin
  if (p->>'day')::date is distinct from d or v is null or v < coalesce(k, 40) / 5 or v > coalesce(k, 40) * 5 then raise exception using errcode = '22023', message = 'bad_rate'; end if;
  insert into app_private.ai_rates(day, rate) values (d, v) on conflict do nothing;
  select a.rate into v from app_private.ai_rates a where a.day = d;
  update app_private.ai_costs c set rate = v where c.at >= (d::timestamp at time zone 'Europe/Kyiv') and c.rate is distinct from v;
  select round(sum(c.usd) * v, 4) into r from app_private.ai_costs c where c.id in (select x::bigint from jsonb_array_elements_text(p->'ids') x);
  return r;
end $f$;
revoke all on function public.ai_cost_put(jsonb), public.ai_cost_add(jsonb), public.ai_cost_rate(jsonb) from public, anon, authenticated;
grant execute on function public.ai_cost_put(jsonb), public.ai_cost_add(jsonb), public.ai_cost_rate(jsonb) to service_role;

-- Итоги: рядом с usd всегда uah; null — у чего-то в этой сумме курса нет, тогда экран показывает доллары. Кредит остаётся в долларах
create or replace function public.ai_cost(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare me uuid := auth.uid(); own boolean; d date := (now() at time zone 'Europe/Kyiv')::date; m date := date_trunc('month', d)::date; k app_private.ai_credit; f date;
begin
  perform app_private.sec_gate();
  if me is null or not app_private.me_active() then raise exception 'not_allowed' using errcode = '42501'; end if;
  own := app_private.is_owner();
  if own then select * into k from app_private.ai_credit where on_; end if;
  f := case when extract(day from d) >= k.day then m + k.day - 1 else (m - interval '1 month')::date + k.day - 1 end;
  return (with a as materialized (select c.*, c.usd * c.rate g, (c.at at time zone 'Europe/Kyiv')::date dy, case when own then coalesce(nullif(btrim(u.full_name), ''), '—') end who
      from app_private.ai_costs c left join public.app_users u on u.user_id = c.user_id where own or c.user_id = me),
    s as (   -- одна сводка на все разрезы
      select z.cut, z.k, z.o, count(*) n, coalesce(sum(a.usd), 0) usd, case when count(a.usd) = count(a.g) then coalesce(sum(a.g), 0) end uah, count(*) filter (where a.usd is null) nop
      from a cross join lateral (values ('today', null, null, a.dy = d), ('month', null, null, a.dy >= m), ('who', a.who, a.user_id::text, own and a.dy >= m), ('src', a.src, null, a.dy >= m), ('days', a.dy::text, null, a.dy >= m),
        ('months', date_trunc('month', a.dy)::date::text, null, a.dy < m)) z(cut, k, o, ok) where z.ok group by z.cut, z.k, z.o)
    select jsonb_build_object('all', own, 'since', (select min(dy) from a), 'day', d,
      'today', coalesce((select jsonb_build_object('n', n, 'usd', usd, 'uah', uah) from s where cut = 'today'), '{"n": 0, "usd": 0, "uah": 0}'),
      'month', coalesce((select jsonb_build_object('n', n, 'usd', usd, 'uah', uah, 'nop', nop) from s where cut = 'month'), '{"n": 0, "usd": 0, "uah": 0, "nop": 0}'),
      'credit', case when k.id is not null then jsonb_build_object('usd', k.usd, 'spent', (select coalesce(sum(usd), 0) from a where dy >= f), 'from', f, 'next', (f + interval '1 month')::date) end,
      'who', case when own then (select coalesce(jsonb_agg(jsonb_build_object('k', s.k, 'n', n, 'usd', usd, 'uah', uah) order by usd desc, s.k), '[]') from s where cut = 'who') end,
      'src', (select coalesce(jsonb_agg(jsonb_build_object('k', s.k, 'n', n, 'usd', usd, 'uah', uah) order by usd desc, s.k), '[]') from s where cut = 'src'),
      'days', (select coalesce(jsonb_agg(jsonb_build_object('d', s.k, 'n', n, 'usd', usd, 'uah', uah) order by s.k desc), '[]') from s where cut = 'days'),
      'months', (select coalesce(jsonb_agg(jsonb_build_object('m', z.k, 'n', n, 'usd', usd, 'uah', uah) order by z.k desc), '[]') from (select * from s where cut = 'months' order by s.k desc limit 12) z),
      'last', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('at', at, 'k', src, 'who', who)) || jsonb_build_object('usd', usd, 'uah', round(g, 4)) order by at desc, id desc), '[]') from (select * from a order by at desc, id desc limit 100) z)));
end $f$;
revoke all on function public.ai_cost(jsonb) from public, anon; grant execute on function public.ai_cost(jsonb) to authenticated;

-- Память Donai хранит рядом с ответом и гривны
do $m$
declare d text := pg_get_functiondef('public.donai_mem(jsonb)'::regprocedure);
  a text := $q$, 'usd', case when x ->> 'role' = 'assistant' and x ->> 'usd' ~ '^\d{1,3}(\.\d{1,6})?$' then (x ->> 'usd')::numeric end$q$;
  b text := $q$, 'uah', case when x ->> 'role' = 'assistant' and x ->> 'uah' ~ '^\d{1,5}(\.\d{1,6})?$' then (x ->> 'uah')::numeric end$q$;
begin
  if position(b in d) > 0 then return; end if;
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception 'donai_mem: текст не тот, ничего не меняю'; end if;
  execute replace(d, a, a || b);
end $m$;

-- то, что уже записано сегодня до этой правки: по последнему известному курсу, первый же вопрос дня поправит журнал на сегодняшний
update app_private.ai_costs c set rate = app_private.ai_rate((c.at at time zone 'Europe/Kyiv')::date) where c.rate is null;
update app_private.donai_msgs m set extra = m.extra || jsonb_build_object('uah', round((m.extra->>'usd')::numeric * app_private.ai_rate((m.at at time zone 'Europe/Kyiv')::date), 4))
  where m.extra ? 'usd' and not m.extra ? 'uah' and app_private.ai_rate((m.at at time zone 'Europe/Kyiv')::date) is not null;
commit;
