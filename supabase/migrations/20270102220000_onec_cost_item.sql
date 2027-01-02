-- Статья расхода из один-эс для новых ордеров. Порядок: статья в ордере, правило контрагента, «Плата за ФОП», потом статья из один-эс.
-- Сами ордера не меняются: подсказка лежит отдельно и действует только в отчёте «Затраты», поэтому её перебивает любая статья человека.
-- Непонятные статьи один-эс в список не входят: такие ордера остаются без статьи. Прошлые даты не трогаем (onec_cost_from).
begin;

create table app_private.onec_cost_from (one boolean primary key default true check (one), d date not null);
insert into app_private.onec_cost_from (d) values ('2026-12-28');

-- name: статья один-эс строчными буквами, одиночные пробелы. need: если в документе есть пояснение словами, оно должно подходить. stop: с таким словом статью не ставим.
create table app_private.onec_cost_map (name text primary key, item_id smallint not null references public.expense_items(id), need text, stop text);
insert into app_private.onec_cost_map (name, item_id, need, stop)
select v.name, i.id, v.need, v.stop from (values
  ('витрати на оплату прапці роздрібного відділу', 'Зарплата', '^\s*$|помо[щч]ниц|поміч|зарплат|\mзп\M|аванс|преми|премі|підмін|подмен|стажир|стажув', 'поїзд|поезд|генератор'),
  ('витрати на оплату праці адміністративного відділу', 'Зарплата', null, null),
  ('витрати на оплату прапці відділу сбуту', 'Зарплата', null, 'гсм|топлив|палив|доставк'),
  ('витрати на оплату прапці виробничого відділу', 'Зарплата', null, null),
  ('облік транспортних витрат роздрібного видділу', 'Транспорт и доставка', '^\s*$|машин|достав|транспорт|перевез|поїзд|поезд|такс[иі]|водител|водій|рейс', 'генератор|помощни|поміч|мийк|мойк|ремонт|запчаст'),
  ('облік транспортних витрат відділу збуту', 'Транспорт и доставка', null, 'гсм|топлив|палив|ремонт|запчаст|генератор'),
  ('оплата постачальникам за товар у власній роздрібній мережі', 'Товары для продажи', null, 'хоз|госп|упаков|пакован|обладн|оборуд|орен[дн]|аренд|послуг|услуг|електр|электр'),
  ('оплата постачальникам готової продукциї', 'Товары для продажи', null, 'хоз|госп|упаков|пакован|обладн|оборуд|орен[дн]|аренд|послуг|услуг'),
  ('оплата поставщикам сырья', 'Сырьё и материалы', null, 'транспорт|перевез|послуг|услуг|орен[дн]|аренд'),
  ('оренда офіс,слад,квартира', 'Аренда', null, 'комунал|коммунал|електр|электр|\mгаз|\mвод[аиы]\M'),
  ('ремонтне обслуговування транспортих засобів', 'Ремонт и обслуживание', null, 'гсм|топлив|палив|амортиз|стоянк'),
  ('транспорт(то реомонт транспорт)', 'Ремонт и обслуживание', null, 'гсм|топлив|палив|амортиз|стоянк'),
  ('витрати обслуговування устаткування', 'Ремонт и обслуживание', null, 'технолог|зарплат|\mзп\M'),
  ('витрати на проведення дегустаціі та реклама товару', 'Реклама', null, null),
  ('хоз нужды предприятия (малоценка)', 'Хозяйственные расходы', null, null),
  ('закупівля горюче-смазочніх материалов', 'Топливо', null, null),
  ('комиссия банка', 'Банковские услуги', null, null)
) v(name, item, need, stop) join public.expense_items i on i.name_ru = v.item;

create table app_private.cash_onec_item (op_id bigint primary key references public.cash_ops(id) on delete cascade, item_id smallint not null references public.expense_items(id), at timestamptz not null default now());

alter table app_private.onec_cost_from enable row level security;
alter table app_private.onec_cost_map enable row level security;
alter table app_private.cash_onec_item enable row level security;
revoke all on app_private.onec_cost_from, app_private.onec_cost_map, app_private.cash_onec_item from public, anon, authenticated;

-- Статья один ордер получает, только если все его строки ведут к одной нашей статье и документы уже пришли.
create function app_private.onec_cost_pick(p_onec jsonb, p_purpose text) returns smallint
language sql stable security definer set search_path to '' as $f$
  with pays as (
    select lower(btrim(regexp_replace(e.p->>'item', '\s+', ' ', 'g'))) nm, nullif(e.p->>'doc', '') doc
    from jsonb_array_elements(case when jsonb_typeof(p_onec->'pays') = 'array' then p_onec->'pays' else '[]'::jsonb end) e(p)
  ), rows as (
    select m.item_id, m.need, m.stop, y.doc, x.id as got,
      concat_ws(' ', x.data->>'Комментарий', (select string_agg(s->>'Содержание', ' ')
        from jsonb_array_elements(case when jsonb_typeof(x.data->'ТЧ'->'Услуги') = 'array' then x.data->'ТЧ'->'Услуги' else '[]'::jsonb end) s)) note
    from pays y left join app_private.onec_cost_map m on m.name = y.nm
    left join public.onec_raw x on x.meta = split_part(y.doc, ':', 1) and x.id = split_part(y.doc, ':', 2)
  ), o as (
    select coalesce(p_purpose, '') as all_text, coalesce((regexp_match(coalesce(p_purpose, ''), ' · (.*)$'))[1], '') as own
  )
  select case when count(*) > 0 and bool_and(r.item_id is not null) and min(r.item_id) = max(r.item_id)
      and bool_and(r.doc is null or r.got is not null)
      -- кредиты, займы, долги, служебки и личное решает человек
      and bool_and((r.note || ' ' || o.all_text) !~* 'кредит|займ|позик|служб|служеб|\mдолг|\mборг|поверне|возврат|лично|особист|договір:\s*Л\M')
      and bool_and(r.stop is null or (r.note || ' ' || o.all_text) !~* r.stop)
      -- числа и даты пояснением не считаются
      and bool_and(r.need is null or regexp_replace(r.note || ' ' || o.own, '[^[:alpha:]]+', ' ', 'g') ~* r.need)
    then min(r.item_id) end
  from rows r cross join o
$f$;

-- Каждые 10 минут после загрузки ордеров из один-эс; пишет только то, что изменилось.
create function app_private.onec_cost_refresh(p_days integer default 45) returns integer
language plpgsql security definer set search_path to '' as $f$
declare v_from timestamptz := greatest((select f.d::timestamp from app_private.onec_cost_from f), (now() at time zone 'Europe/Kyiv')::date - make_interval(days => p_days)) at time zone 'Europe/Kyiv'; n integer; k integer;
begin
  create temp table if not exists oci (op_id bigint primary key, item_id smallint) on commit drop;
  truncate pg_temp.oci;
  insert into pg_temp.oci
  select o.id, app_private.onec_cost_pick(o.onec, o.purpose) from public.cash_ops o
  where o.op_at >= v_from and o.direction = 'out' and o.kind in ('supplier', 'other_out') and o.item_id is null and o.cancelled_at is null and o.onec is not null;
  delete from app_private.cash_onec_item c using pg_temp.oci t where t.op_id = c.op_id and t.item_id is null;
  get diagnostics k = row_count;
  insert into app_private.cash_onec_item as c (op_id, item_id) select t.op_id, t.item_id from pg_temp.oci t where t.item_id is not null
  on conflict (op_id) do update set item_id = excluded.item_id, at = now() where c.item_id <> excluded.item_id;
  get diagnostics n = row_count;
  return n + k;
end $f$;
revoke all on function app_private.onec_cost_pick(jsonb, text), app_private.onec_cost_refresh(integer) from public, anon, authenticated;

do $do$
declare fn regprocedure := 'app_private.report_costs(jsonb)'::regprocedure; d text;
  a text := E'  -- срез «Из них ФОП»: налоги за самих ФОП, банк их счетов, плата людям\n';
  b text := E'  -- COSTS-1C: своей статьи и правила нет — берём статью из один-эс\n  update pg_temp.rc_docs r set item_id = z.item_id from app_private.cash_onec_item z, public.expense_items i\n    where r.src = ''cash'' and r.item_id is null and z.op_id = r.op_id and i.id = z.item_id and i.active;\n';
begin
  d := pg_get_functiondef(fn);
  if position('COSTS-1C' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'onec_cost_item: место в report_costs не найдено'; end if;
  execute replace(d, a, b || a);
end $do$;

select app_private.onec_cost_refresh(45);
select cron.schedule('adonai-onec-cost', '5-59/10 * * * *', $c$set statement_timeout = '30s'; select app_private.onec_cost_refresh()$c$);
commit;
