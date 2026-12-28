-- Тарифы и цены сервисов аудита (OpenDataBot, YouControl/YouScore, ДПС)
-- Подтягиваются с официальных страниц тарифов через dps-ecabinet (mode: service_prices) и кэшируются в БД

create table if not exists public.audit_service_prices (
  provider text primary key check (provider in ('opendatabot', 'youscore', 'dps_open')),
  api_price_label text not null,
  api_amount numeric,
  api_currency text,
  api_period text,
  api_details text not null default '',
  web_plans jsonb not null default '[]'::jsonb,
  pricing_url text not null default '',
  source_live boolean not null default false,
  checked_at timestamptz not null default now()
);

alter table public.audit_service_prices enable row level security;

revoke all on table public.audit_service_prices from public, anon, authenticated;
grant select, insert, update, delete on table public.audit_service_prices to service_role;

insert into public.audit_service_prices (
  provider, api_price_label, api_amount, api_currency, api_period, api_details, web_plans, pricing_url, source_live, checked_at
) values
  (
    'opendatabot',
    'API: по запросу (тест 1 день бесплатно)',
    null,
    'UAH',
    null,
    'Цена API рассчитывается менеджером под объём запросов; на сайте есть публичные веб-тарифы.',
    '[
      {"name": "Бесплатно (сайт/бот)", "price": "0 ₴", "note": "до 5 компаний в день"},
      {"name": "Индивидуальный (сайт)", "price": "399 ₴ / мес.", "note": "100 проверок"},
      {"name": "Корпоративный (сайт)", "price": "18 600 ₴ / год", "note": "800 компаний/мес. с НДС"},
      {"name": "Корпоративный Max", "price": "37 200 ₴ / год", "note": "800 компаний + 800 физлиц/мес."}
    ]'::jsonb,
    'https://opendatabot.ua/open/prices',
    false,
    now()
  ),
  (
    'youscore',
    '4 500 € / год',
    4500,
    'EUR',
    'year',
    'Тариф «Старт»: 4 000 запросов в год (3 000 «Дані» + 1 000 «Аналітика»). Тест 100 запросов бесплатно.',
    '[
      {"name": "Тестовый доступ API", "price": "0 ₴", "note": "100 запросов бесплатно"},
      {"name": "API Старт", "price": "4 500 € / год", "note": "4 000 запросов в год"},
      {"name": "API Премиум", "price": "Индивидуально", "note": "от 10 000 запросов"}
    ]'::jsonb,
    'https://youscore.com.ua/pricing/',
    false,
    now()
  ),
  (
    'dps_open',
    'Бесплатно — 0 ₴',
    0,
    'UAH',
    'year',
    'Бесплатный токен открытой части ЕК ДПС (до 1 000 проверок в день).',
    '[
      {"name": "Открытые реестры ДПС", "price": "0 ₴", "note": "до 1 000 проверок в день"}
    ]'::jsonb,
    'https://cabinet.tax.gov.ua/user/settings',
    true,
    now()
  )
on conflict (provider) do nothing;

create or replace function public.buh_audit_service_prices()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_prices jsonb;
begin
  if not (app_private.is_owner() or app_private.acc_view_any(array['acc.ledger','acc.rules','acc.reports','bank.journal','salary.sheet'])) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'provider', provider,
    'api_price_label', api_price_label,
    'api_amount', api_amount,
    'api_currency', api_currency,
    'api_period', api_period,
    'api_details', api_details,
    'web_plans', web_plans,
    'pricing_url', pricing_url,
    'source_live', source_live,
    'checked_at', checked_at
  ) order by case provider when 'opendatabot' then 1 when 'youscore' then 2 else 3 end), '[]'::jsonb)
  into v_prices
  from public.audit_service_prices;

  return jsonb_build_object('prices', v_prices);
end $$;

revoke all on function public.buh_audit_service_prices() from public, anon;
grant execute on function public.buh_audit_service_prices() to authenticated, service_role;

create or replace function public.dps_srv_prices_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  x jsonb;
  v_cnt integer := 0;
  v_prov text;
begin
  if jsonb_typeof(p->'prices') = 'array' then
    for x in select * from jsonb_array_elements(p->'prices') loop
      v_prov := lower(btrim(coalesce(x->>'provider', '')));
      if v_prov in ('opendatabot', 'youscore', 'dps_open') then
        insert into public.audit_service_prices (
          provider, api_price_label, api_amount, api_currency, api_period,
          api_details, web_plans, pricing_url, source_live, checked_at
        ) values (
          v_prov,
          left(coalesce(x->>'api_price_label', ''), 120),
          case when coalesce(x->>'api_amount', '') ~ '^[0-9]+(\.[0-9]+)?$' then (x->>'api_amount')::numeric else null end,
          nullif(upper(left(coalesce(x->>'api_currency', ''), 8)), ''),
          nullif(lower(left(coalesce(x->>'api_period', ''), 16)), ''),
          left(coalesce(x->>'api_details', ''), 400),
          case when jsonb_typeof(x->'web_plans') = 'array' then x->'web_plans' else '[]'::jsonb end,
          left(coalesce(x->>'pricing_url', ''), 240),
          coalesce((x->>'source_live')::boolean, false),
          now()
        )
        on conflict (provider) do update set
          api_price_label = excluded.api_price_label,
          api_amount = excluded.api_amount,
          api_currency = excluded.api_currency,
          api_period = excluded.api_period,
          api_details = excluded.api_details,
          web_plans = excluded.web_plans,
          pricing_url = excluded.pricing_url,
          source_live = excluded.source_live,
          checked_at = now();
        v_cnt := v_cnt + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'count', v_cnt);
end $$;

revoke all on function public.dps_srv_prices_save(jsonb) from public, anon, authenticated;
grant execute on function public.dps_srv_prices_save(jsonb) to service_role;
