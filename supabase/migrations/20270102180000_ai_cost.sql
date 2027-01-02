-- Расход на ИИ (Оля 02.01.2027: «Да, сделай» на «чтобы сайт сам показывал тебе точную цену»).
-- Каждое обращение к Anthropic с ключа сайта записывается сразу после ответа: сколько токенов посчитал сам Anthropic и сколько это стоит по его официальной цене.
-- Ни вопроса, ни ответа, ни имени человека здесь нет. Записывают только функции сервера (service_role), смотрит только владелец.
create table if not exists app_private.ai_prices (        -- доллары за миллион токенов. Новая цена — новая строка с датой, старые записи не пересчитываются
  model text not null, since timestamptz not null, tin numeric not null, tcw numeric not null, tcr numeric not null, tout numeric not null,
  big int, big_k numeric not null default 1,              -- запрос длиннее big токенов дороже в big_k раз
  primary key (model, since));
-- platform.claude.com/docs/en/about-claude/pricing, сверено 02.01.2027 (запись в кэш на 5 минут)
insert into app_private.ai_prices(model, since, tin, tcw, tcr, tout, big, big_k) values
  ('claude-sonnet-5-5', '2026-12-01', 2, 2.5, 0.1, 10, null, 1),
  ('claude-haiku-5-5', '2026-12-01', 0.1, 0.125, 0.01, 0.5, 100000, 5) on conflict do nothing;
create table if not exists app_private.ai_costs (
  id bigint generated always as identity primary key, at timestamptz not null default now(), src text not null check (src in ('site', 'chat', 'tg', 'photo', 'fb', 'fleet')),
  model text not null, calls int not null, tin bigint not null, tcw bigint not null, tcr bigint not null, tout bigint not null, usd numeric(12, 6));   -- usd пусто: цены этой модели ещё нет
create table if not exists app_private.ai_credit (        -- ежемесячный кредит API от подписки: сколько долларов и какого числа приходит новый. Сколько потрачено, считаем по ai_costs; другие ключи этой же организации сюда не входят
  id int primary key default 1 check (id = 1), on_ boolean not null default false, usd numeric not null check (usd > 0), day int not null check (day between 1 and 28));
insert into app_private.ai_credit(on_, usd, day) values (false, 100, 23) on conflict do nothing;
create index if not exists ai_costs_at on app_private.ai_costs(at);
alter table app_private.ai_prices enable row level security; alter table app_private.ai_costs enable row level security; alter table app_private.ai_credit enable row level security;
revoke all on app_private.ai_prices, app_private.ai_costs, app_private.ai_credit from public, anon, authenticated, service_role;

-- p: {src, calls: [{m, in, cw, cr, out}]} — один вопрос человека, в нём может быть несколько обращений к модели
create or replace function public.ai_cost_add(p jsonb) returns void language sql volatile security definer set search_path to '' as $f$
  insert into app_private.ai_costs(src, model, calls, tin, tcw, tcr, tout, usd)
  select p->>'src', c.m, count(*), sum(c.i), sum(c.cw), sum(c.cr), sum(c.o),
    case when bool_and(z.model is not null) then sum((c.i * z.tin + c.cw * z.tcw + c.cr * z.tcr + c.o * z.tout) * case when c.i + c.cw + c.cr > z.big then z.big_k else 1 end / 1000000) end
  from (select left(x->>'m', 60) m, greatest(0, coalesce((x->>'in')::bigint, 0)) i, greatest(0, coalesce((x->>'cw')::bigint, 0)) cw, greatest(0, coalesce((x->>'cr')::bigint, 0)) cr, greatest(0, coalesce((x->>'out')::bigint, 0)) o
      from jsonb_array_elements(p->'calls') x limit 50) c
  left join lateral (select r.* from app_private.ai_prices r where (c.m = r.model or c.m like r.model || '-%') and r.since <= now() order by length(r.model) desc, r.since desc limit 1) z on true
  where c.m is not null group by c.m $f$;
revoke all on function public.ai_cost_add(jsonb) from public, anon, authenticated; grant execute on function public.ai_cost_add(jsonb) to service_role;

-- Что видит владелец: сегодня, месяц, по дням, по местам, последние вопросы. Дни и месяцы по Киеву
create or replace function public.ai_cost(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare d date := (now() at time zone 'Europe/Kyiv')::date; m date := date_trunc('month', d)::date; k app_private.ai_credit; f date;
begin
  if not app_private.is_owner() then raise exception 'not_allowed' using errcode = '42501'; end if;
  select * into k from app_private.ai_credit where on_; f := case when extract(day from d) >= k.day then m + k.day - 1 else (m - interval '1 month')::date + k.day - 1 end;
  return (with a as materialized (select c.*, (c.at at time zone 'Europe/Kyiv')::date dy from app_private.ai_costs c)
    select jsonb_build_object('since', (select min(dy) from a), 'day', d,
      'today', (select jsonb_build_object('n', count(*), 'usd', coalesce(sum(usd), 0)) from a where dy = d),
      'month', (select jsonb_build_object('n', count(*), 'usd', coalesce(sum(usd), 0), 'nop', count(*) filter (where usd is null)) from a where dy >= m),
      'credit', case when k.id is not null then jsonb_build_object('usd', k.usd, 'spent', (select coalesce(sum(usd), 0) from a where dy >= f), 'from', f, 'next', (f + interval '1 month')::date) end,
      'src', (select coalesce(jsonb_agg(jsonb_build_object('k', src, 'n', n, 'usd', u) order by u desc, src), '[]') from (select src, count(*) n, coalesce(sum(usd), 0) u from a where dy >= m group by src) s),
      'days', (select coalesce(jsonb_agg(jsonb_build_object('d', dy, 'n', n, 'usd', u) order by dy desc), '[]') from (select dy, count(*) n, coalesce(sum(usd), 0) u from a where dy >= m group by dy) s),
      'months', (select coalesce(jsonb_agg(jsonb_build_object('m', mo, 'n', n, 'usd', u) order by mo desc), '[]') from (select date_trunc('month', dy)::date mo, count(*) n, coalesce(sum(usd), 0) u from a where dy < m group by 1 order by 1 desc limit 12) s),
      'last', (select coalesce(jsonb_agg(jsonb_build_object('at', at, 'k', src, 'usd', usd) order by at desc, id desc), '[]') from (select * from a order by at desc, id desc limit 10) s)));
end $f$;
revoke all on function public.ai_cost(jsonb) from public, anon; grant execute on function public.ai_cost(jsonb) to authenticated;
