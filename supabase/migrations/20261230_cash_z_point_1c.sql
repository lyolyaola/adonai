-- Оля, 27.12.2026: «чтобы Надежда вносила ее в Адонай, и она выливалась четко в 1С».
-- Чего отправке не хватало для ежедневной кассы:
-- 1) расход точки (выручку приняли, часть продавец уже потратил). В один-эс это всегда ДВА документа: поступление услуг на точку (НТТ) и РКО поставщику,
--    который его закрывает. Уходят и меняются они вместе, одной записью очереди: второй ключ — cash_1c.uid2.
--    Чем это расход считать (услуга, статья затрат, договор), берём из прошлых расходов: ищем по словам «за что» сначала у этой точки, потом у всех.
--    Не нашлось — ордер не уходит, человек один раз показывает, на что это похоже (cash_1c_map kind = 'cost').
-- 2) зарплата продавцу: документ «Выплата зарплаты в рознице» по заявке на расход, которую в один-эс уже подготовили. Нет заявки или в ней меньше — не уходит.
-- 3) кто повёз деньги поставщику (cash_op_day.via_name) — в «Выдать».
-- 5) проект и комментарий из черновика уходят тоже: в приходном ордере проект в шапке и строках, в расходном в строках, у зарплаты в комментарии.
-- Отправку не включает, строк в очереди не создаёт. Для кассы, которую ведёт один-эс, ничего не меняется.
-- 4) зарплата, внесённая в кассу Адоная черновиком, больше не ждёт ведомость из один-эс: это обычный ордер, и в один-эс он уходит сам.
-- Ставится после 20261229_cash_1c_once и после 20261230_cash_table, если она есть (поэтому в имени z). Откат: supabase/ops/cash_point_1c/rollback.sql
begin;
do $$ begin if to_regprocedure('app_private.cash_1c_ready(bigint)') is null then raise exception 'сначала 20261229_cash_1c_once'; end if; end $$;

alter table public.cash_ops add column if not exists dept_1c text;
-- признаки ордера из таблицы черновиков; заводит и пишет её касса (20261230_cash_day_site), здесь только читаем
create table if not exists app_private.cash_op_day (op_id bigint primary key references public.cash_ops(id), point boolean not null default false, via_name text, project_1c text);
alter table app_private.cash_op_day add column if not exists project_1c text;
revoke all on app_private.cash_op_day from public, anon, authenticated;

alter table app_private.cash_1c add column if not exists uid2 text,  -- второй документ один-эс: поступление услуг у расхода точки
  add column if not exists req text;  -- по какой заявке ушла зарплата
create unique index if not exists cash_1c_uid2 on app_private.cash_1c (uid2) where uid2 is not null;
alter table app_private.cash_1c_map drop constraint if exists cash_1c_map_kind_check;
alter table app_private.cash_1c_map add constraint cash_1c_map_kind_check check (kind in ('item', 'shop', 'person', 'take', 'cost'));

create or replace function app_private.cash_1c_point(p_op bigint) returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from app_private.cash_op_day d where d.op_id = p_op and d.point) $f$;

-- «Хоз. нужды — тряпка» -> «хоз нужды тряпка»: сравниваем только слова
create or replace function app_private.cash_1c_words(t text) returns text language sql immutable set search_path to '' as $f$
  select btrim(regexp_replace(translate(lower(coalesce(t, '')), 'ёіїєґ', 'еииег'), '[^a-zа-я]+', ' ', 'g')) $f$;

-- Прошлые расходы точек: РКО вместе с его поступлением услуг, по строке на услугу. Список держим готовым: собирать его на каждый ордер — полсекунды.
-- Свои, вернувшиеся с обменом, попадают сюда сами. Пополняется перед проверкой ордеров по новым документам обмена.
create table if not exists app_private.cash_1c_cost (rko text not null, vn text not null, line int not null, op_at timestamptz not null, kassa text not null, dept text, sklad text, cp text, ct text not null, item text, nom text not null, st text not null,
  words text not null, named text not null, primary key (rko, line));
create index if not exists cash_1c_cost_kassa on app_private.cash_1c_cost (kassa, op_at);
create index if not exists cash_1c_cost_vn on app_private.cash_1c_cost (vn);
alter table app_private.cash_1c_cost enable row level security;
revoke all on app_private.cash_1c_cost from public, anon, authenticated;
alter table app_private.cash_1c_cfg add column if not exists cost_at timestamptz;

create or replace function app_private.cash_1c_costs_pull() returns int language plpgsql security definer set search_path to '' as $f$
declare wm timestamptz; top timestamptz; ids text[]; n int;
begin
  select c.cost_at into wm from app_private.cash_1c_cfg c where c.id = 1;
  select r.at into top from public.onec_raw r where r.kind = 'doc' order by r.at desc, r.meta desc, r.id desc limit 1;
  if top is null or top <= wm then return 0; end if;
  if not pg_try_advisory_xact_lock(hashtext('app_private.cash_1c_cost')) then return 0; end if;  -- уже пополняет кто-то другой
  -- десять минут внахлёст: длинная загрузка обмена могла записаться позже, чем началась
  if wm is null then select array_agg(r.id) into ids from public.onec_raw r where r.meta = 'Документ.РасходныйКассовыйОрдер' and r.kind = 'doc' and r.doc_at > now() - interval '200 days';
  else
    select array_agg(distinct x.id) into ids from (
      select r.id from public.onec_raw r where r.kind = 'doc' and r.at > wm - interval '10 minutes' and r.meta = 'Документ.РасходныйКассовыйОрдер'
      union all select c.rko from public.onec_raw r join app_private.cash_1c_cost c on c.vn = r.id where r.kind = 'doc' and r.at > wm - interval '10 minutes' and r.meta = 'Документ.ПоступлениеТоваровУслугВНТТ') x;
  end if;
  delete from app_private.cash_1c_cost c where c.rko = any(ids);
  insert into app_private.cash_1c_cost (rko, vn, line, op_at, kassa, dept, sklad, cp, ct, item, nom, st, words, named)
  select r.id, v.id, (u->>'НомерСтроки')::int, r.doc_at, r.data->>'Касса', v.data->>'Подразделение', v.data->>'Склад', r.data->>'Контрагент', p.p->>'ДоговорКонтрагента', p.p->>'СтатьяДвиженияДенежныхСредств', u->>'Номенклатура', u->>'СтатьяЗатрат',
      ' ' || app_private.cash_1c_words(concat_ws(' ', u->>'Содержание', nm.v)), app_private.cash_1c_words(nm.v)
    from public.onec_raw r cross join lateral (select r.data->'ТЧ.РасшифровкаПлатежа'->0 p) p
    join public.onec_raw v on v.meta = 'Документ.ПоступлениеТоваровУслугВНТТ' and v.id = split_part(p.p->>'ДокументРасчетовСКонтрагентом', ':', 2) and not v.removed
    cross join lateral jsonb_array_elements(case when jsonb_typeof(v.data->'ТЧ.Услуги') = 'array' then v.data->'ТЧ.Услуги' else '[]' end) u
    cross join lateral (select app_private.onec_ref_name(u->>'Номенклатура') v) nm
   where r.meta = 'Документ.РасходныйКассовыйОрдер' and r.id = any(ids) and not r.removed and split_part(r.data->>'ВидОперации', ':', 2) = 'ОплатаПоставщику'
     and p.p->>'ДокументРасчетовСКонтрагентом' like 'Документ.ПоступлениеТоваровУслугВНТТ:%' and concat_ws(' ', r.data->>'Основание', app_private.onec_ref_name(p.p->>'ДоговорКонтрагента')) ~* '(затрат|расход|витрат)'
     and r.data->>'Касса' is not null and p.p->>'ДоговорКонтрагента' is not null and u->>'Номенклатура' is not null and u->>'СтатьяЗатрат' is not null and u->>'НомерСтроки' is not null
  on conflict (rko, line) do nothing;
  get diagnostics n = row_count;
  update app_private.cash_1c_cfg set cost_at = top where id = 1 and cost_at is distinct from top;
  return n;
end $f$;

create or replace function app_private.cash_1c_costs(p_desk uuid) returns setof app_private.cash_1c_cost language sql stable security definer set search_path to '' as $f$
  select c.* from app_private.cash_1c_cost c where c.kassa = app_private.cash_1c_kassa(p_desk) and c.op_at > now() - interval '200 days' $f$;

-- Расход точки: два документа одной записью
create or replace function app_private.cash_1c_point_doc(p_op bigint, f jsonb) returns jsonb language sql stable security definer set search_path to '' as $f$
  with o as (select q.*, 'Справочник.Подразделения:' || nullif(q.dept_1c, '') dep, app_private.cash_1c_words(q.purpose) w, app_private.kyiv_day(q.op_at) d from public.cash_ops q where q.id = p_op),
  z as (select * from app_private.cash_1c where op_id = p_op),
  h as materialized (select h.*, coalesce(h.dept = o.dep, false) own from o cross join lateral app_private.cash_1c_costs(o.desk_id) h where h.rko is distinct from (select z.uid from z)),
  tok as (select left(x, 4) t from o, regexp_split_to_table(o.w, ' ') x where length(x) >= 3),
  -- что это за расход: показал человек; иначе все слова нашлись в прошлом расходе («помощница»); иначе названа сама услуга с уточнением («хоз. нужды, соль»).
  -- Сначала у этой же точки, потом где слова совпали с названием услуги, а не с припиской, потом самый свежий
  g as (select h.*, case when m.dst is not null then case when m.dst = concat_ws('|', h.nom, h.st) then 3 end
           when not exists (select 1 from tok) then null when not exists (select 1 from tok where position(' ' || tok.t in h.words) = 0) then 2
           when h.named ~ '[^ ]{3}' and not exists (select 1 from regexp_split_to_table(h.named, ' ') x where length(x) >= 3 and not exists (select 1 from tok where tok.t = left(x, 4))) then 1 end lv,
         not exists (select 1 from tok where position(' ' || tok.t in ' ' || h.named) = 0) byname
         from h cross join o left join app_private.cash_1c_map m on m.kind = 'cost' and m.src = o.w),
  c as (select g.* from g where g.lv is not null order by g.lv desc, g.own desc, g.byname desc, g.op_at desc, g.line limit 1),
  -- на кого записан: у этой точки подставной контрагент свой; у новой точки — как у соседней с таким же расходом
  k as (select h.* from h, c order by h.own desc, (h.ct = c.ct) desc, (h.nom = c.nom and h.st = c.st) desc, h.op_at desc limit 1),
  kn as (select k.*, ct.name ct_name, ct.org_1c, p.name cp_name, coalesce(ct.deleted, true) bad from k left join public.onec_contracts ct on 'Справочник.ДоговорыКонтрагентов:' || ct.code_1c = k.ct left join public.onec_partners p on 'Справочник.Контрагенты:' || p.code_1c = k.cp),
  -- склад точки: из её прошлых расходов, иначе из её выручки
  sk as (select coalesce((select h.sklad from h where h.own and h.sklad is not null order by h.op_at desc limit 1),
      (select r.data->>'Контрагент' from o join public.cash_ops q on q.desk_id = o.desk_id and q.kind = 'retail' and q.onec_id is not null and q.op_at > o.op_at - interval '60 days'
         join public.onec_raw r on r.meta = 'Документ.ПриходныйКассовыйОрдер' and r.id = q.onec_id and r.data->>'Подразделение' = o.dep order by q.op_at desc limit 1)) v),
  it as (select coalesce(o.item_1c, (select m.dst from app_private.cash_1c_map m where m.kind = 'item' and m.src = o.item_id::text), (select k.item from k)) v from o),
  -- выручка этой точки за этот день: в один-эс расход вводят на её основании. Не нашлась там — обработка оставит пусто
  pko as (select 'Документ.ПриходныйКассовыйОрдер:' || coalesce(q.onec_id, y.uid) v from o join public.cash_ops q on q.desk_id = o.desk_id and q.kind = 'retail' and q.cancelled_at is null and q.dept_1c = o.dept_1c
      and q.op_at >= (o.d::timestamp at time zone 'Europe/Kyiv') and q.op_at < ((o.d + 1)::timestamp at time zone 'Europe/Kyiv') left join app_private.cash_1c y on y.op_id = q.id where coalesce(q.onec_id, y.uid) is not null order by q.op_at, q.id limit 1)
  select case when o.dep is null then jsonb_build_object('err', 'dept') when o.w = '' then jsonb_build_object('err', 'cost_txt')
    when not exists (select 1 from c) then jsonb_build_object('err', 'cost') when (select bad or org_1c is distinct from split_part(f->>'org', ':', 2) from kn) then jsonb_build_object('err', 'contract_org')
    when (select v from sk) is null then jsonb_build_object('err', 'shop')
    else jsonb_build_object('f', (f - 'basis') || jsonb_strip_nulls((select jsonb_build_object('vid', 'ОплатаПоставщику', 'cp', kn.cp, 'contract', kn.ct, 'name', kn.cp_name, 'basis', 'Договір: ' || kn.ct_name, 'sample', 'Документ.РасходныйКассовыйОрдер:' || kn.rko) from kn)
        || jsonb_build_object('comment', concat_ws('; ', f->>'comment', o.purpose), 'dept', o.dep, 'item', (select v from it), 'pko', (select v from pko), 'vn', (select z.uid2 from z), 'vn_sample', (select 'Документ.ПоступлениеТоваровУслугВНТТ:' || c.vn from c), 'vn_line', (select c.line::text from c),
          'vn_sklad', (select v from sk), 'vn_text', o.purpose)),
      'lines', jsonb_build_array(jsonb_build_object('sum', o.amount::text, 'doc', 'Документ.ПоступлениеТоваровУслугВНТТ:' || coalesce((select z.uid2 from z), '')))) end from o $f$;

-- Зарплата продавцу по заявке один-эс
create or replace function app_private.cash_1c_salary_doc(p_op bigint, f jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare o public.cash_ops; dep text; fiz text; smp record; rq record; mine text; dup boolean;
begin
  select * into o from public.cash_ops where id = p_op; dep := 'Справочник.Подразделения:' || nullif(o.dept_1c, '');
  -- без своей заявки, а ведомость на такую же сумму в этот день уже пришла из один-эс: это она и есть
  dup := exists (select 1 from public.cash_ops q join public.onec_raw r on r.id = q.onec_id and app_private.cash_1c_salary(r.meta, r.data) where q.desk_id = o.desk_id and q.kind = 'salary' and q.cancelled_at is null and q.amount = o.amount and app_private.kyiv_day(q.op_at) = app_private.kyiv_day(o.op_at));
  if dep is null then return jsonb_build_object('err', case when dup then 'pay_dup' else 'dept' end); end if;
  -- кто это: показал человек, иначе кому на этой точке платили под таким именем, иначе единственный такой в справочнике
  fiz := coalesce((select 'Справочник.ФизическиеЛица:' || m.dst from app_private.cash_1c_map m where m.kind = 'person' and m.src = app_private.cash_1c_person_key(o)),
    (select r.data->'ТЧ.РаботникиОрганизации'->0->>'ФизЛицо' from public.onec_raw r where r.meta = 'Документ.ВыплатаЗарплатыВРознице' and r.kind = 'doc' and not r.removed and r.doc_at > o.op_at - interval '200 days' and r.data->>'Подразделение' = dep
       and app_private.cash_1c_words(r.data->>'КраткийСоставДокумента') = app_private.cash_1c_words(o.counterparty_name) and jsonb_array_length(r.data->'ТЧ.РаботникиОрганизации') = 1 order by r.doc_at desc limit 1),
    (select min(p.c) from (select 'Справочник.ФизическиеЛица:' || p.code_1c c from public.onec_persons p where not p.deleted and not p.is_group and app_private.cash_1c_words(p.name) = app_private.cash_1c_words(o.counterparty_name)) p having count(*) = 1));
  if fiz is null then return jsonb_build_object('err', case when dup then 'pay_dup' else 'person' end); end if;
  select r.id, r.data into smp from public.onec_raw r where r.meta = 'Документ.ВыплатаЗарплатыВРознице' and r.kind = 'doc' and not r.removed and r.doc_at > o.op_at - interval '60 days'
     and r.data->>'БанковскийСчетКасса' like 'Справочник.Кассы:%' and jsonb_array_length(r.data->'ТЧ.РаботникиОрганизации') = 1
    order by (r.data->>'БанковскийСчетКасса' = f->>'kassa') desc, (r.data->>'Подразделение' = dep) desc, r.doc_at desc limit 1;
  if smp.id is null then return jsonb_build_object('err', 'sample'); end if;
  -- заявка этого человека на этой точке, в которой ещё хватает денег: сначала та, по которой уже уходил, потом ровно такая сумма, потом самая старая
  select z.req into mine from app_private.cash_1c z where z.op_id = p_op;
  with paid as materialized (
      select p.data->>'ДокументОснование' ref, sum((p.data->>'СуммаДокумента')::numeric) s from public.onec_raw p where p.meta = 'Документ.ВыплатаЗарплатыВРознице' and p.kind = 'doc' and not p.removed and p.doc_at > o.op_at - interval '100 days'
         and p.data->>'Подразделение' = dep and not exists (select 1 from app_private.cash_1c y where y.uid = p.id) group by 1
      union all select y.req, sum(q.amount) from app_private.cash_1c y join public.cash_ops q on q.id = y.op_id where y.req is not null and y.op_id <> p_op and q.cancelled_at is null group by 1),
    x as (select r.meta || ':' || r.id ref, r.doc_at, (r.data->>'СуммаДокумента')::numeric amt from public.onec_raw r
      where r.meta = 'Документ.ЗаявкаНаРасходованиеСредств' and r.kind = 'doc' and not r.removed and r.doc_at > o.op_at - interval '60 days' and r.doc_at < ((app_private.kyiv_day(o.op_at) + 1)::timestamp at time zone 'Europe/Kyiv')
       and r.data->>'Получатель' = fiz and r.data->>'ЦФО' = dep and r.data->>'ВидОперации' like '%:ПеречислениеЗП' and coalesce((r.data->>'Проведен')::boolean, false)),
    y as (select x.*, x.amt - coalesce((select sum(p.s) from paid p where p.ref = x.ref), 0) rest from x)
  select y.* into rq from y where y.rest > 0 order by (y.rest >= o.amount) desc, coalesce(y.ref = mine, false) desc, (y.rest = o.amount) desc, y.doc_at limit 1;
  if dup and (rq.ref is null or rq.rest < o.amount) then return jsonb_build_object('err', 'pay_dup'); end if;
  if rq.ref is null then return jsonb_build_object('err', 'pay_req'); end if;
  if rq.rest < o.amount then return jsonb_build_object('err', 'pay_more'); end if;
  -- у «Выплаты зарплаты в рознице» поля «Проект» нет: пишем его в комментарий, чтобы не потерялся
  return jsonb_build_object('f', (f - 'project') || jsonb_strip_nulls(jsonb_build_object('comment', concat_ws('; ', f->>'comment', 'Проект: ' || app_private.onec_ref_name(f->>'project')), 'dept', dep, 'person', fiz, 'name', o.counterparty_name, 'osn', rq.ref, 'item', smp.data->>'СтатьяДвиженияДенежныхСредств', 'sample', 'Документ.ВыплатаЗарплатыВРознице:' || smp.id)), 'lines', '[]'::jsonb);
end $f$;

-- Из чего выбрать, на что похож новый расход: всё, что по точкам этой кассы уже проводили
create or replace function app_private.cash_1c_cost_options(p_op bigint) returns jsonb language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name, 'code', null) order by q.n desc, q.name), '[]') from (
    select concat_ws('|', h.nom, h.st) id, concat_ws(' · ', btrim(app_private.onec_ref_name(h.nom)), app_private.onec_ref_name(h.st)) name, count(*) n from public.cash_ops o cross join lateral app_private.cash_1c_costs(o.desk_id) h where o.id = p_op group by h.nom, h.st) q $f$;

-- Касса, которую ведёт Адонай, принимает и зарплату: раньше её вносили только в один-эс
create or replace function app_private.cash_1c_guard(p_desk uuid, p_at timestamptz, p_kind text) returns void language plpgsql stable security definer set search_path to '' as $f$
begin
  if app_private.cash_1c_kassa(p_desk) is null then return; end if;
  if app_private.desk_ledger(p_desk, app_private.kyiv_day(p_at)) = '1c' then raise exception using errcode = '22023', message = 'desk_1c'; end if;
end $f$;
-- Сама приходит из один-эс только зарплата по ведомости; «Выплата зарплаты в рознице» теперь как все ордера: с дня перехода хозяин — сайт
create or replace function app_private.cash_1c_salary(p_meta text, p_data jsonb) returns boolean language sql immutable set search_path to '' as $f$
  select p_meta = 'Документ.РасходныйКассовыйОрдер' and p_data->>'ВидОперации' ~ 'ЗаработнойПлат|Зарплат' $f$;

-- Одна и та же выдача: ведомость (РКО) из один-эс и зарплата, которую внесли на сайте без заявки. Сама вторая запись в кассу не входит, человек решает в «Лишнем»
create or replace function app_private.cash_1c_pay_same(p_desk uuid, p_data jsonb, p_at timestamptz) returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from public.cash_ops q join app_private.cash_1c z on z.op_id = q.id where q.desk_id = p_desk and q.kind = 'salary' and q.onec_id is null and q.cancelled_at is null and q.amount = (p_data->>'СуммаДокумента')::numeric
    and app_private.kyiv_day(q.op_at) = app_private.kyiv_day(p_at) and z.acked = 0 and z.err is not null) $f$;

do $$ declare f text; begin
  foreach f in array array['cash_1c_pay_same(uuid, jsonb, timestamptz)', 'cash_1c_costs_pull()', 'cash_1c_point(bigint)', 'cash_1c_words(text)', 'cash_1c_costs(uuid)', 'cash_1c_point_doc(bigint, jsonb)', 'cash_1c_salary_doc(bigint, jsonb)', 'cash_1c_cost_options(bigint)', 'cash_1c_guard(uuid, timestamptz, text)', 'cash_1c_salary(text, jsonb)'] loop
    execute 'revoke all on function app_private.' || f || ' from public, anon, authenticated'; end loop; end $$;

-- Точечные правки: каждое место обязано найтись ровно столько раз, сколько названо, иначе миграция останавливается целиком
do $do$
declare e record; d text; n int; M constant text := $m$('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств')$m$;
  M2 constant text := $m$('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВыплатаЗарплатыВРознице', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств')$m$;
begin
  for e in select * from (values
    ('app_private.cash_1c_kind(text)', $a$    ('to_desk', 'Документ.Внутр$a$, $b$    ('salary', 'Документ.ВыплатаЗарплатыВРознице', '', 0, 'seller'),
    ('to_desk', 'Документ.Внутр$b$, 1),
    -- комментарий и проект, которые поставили на сайте
    ('app_private.cash_1c_doc(bigint)', $a$coalesce(o.doc_no::text, 'банк') || coalesce(', ' || o.entered_by_name, ''));$a$, $b$coalesce(o.doc_no::text, 'банк') || coalesce(', ' || o.entered_by_name, '') || coalesce('; ' || nullif(nullif(btrim(to_jsonb(o)->>'comment'), ''), btrim(o.purpose)), ''))
    || jsonb_strip_nulls(jsonb_build_object('project', (select 'Справочник.Проекты:' || y.project_1c from app_private.cash_op_day y where y.op_id = o.id)));$b$, 1),
    ('app_private.cash_1c_doc(bigint)', $a$  if k.who = 'desk' then
    select$a$, $b$  if app_private.cash_1c_point(o.id) then return case when o.kind = 'other_out' then app_private.cash_1c_point_doc(o.id, f) else jsonb_build_object('err', 'kind') end; end if;
  if k.who = 'seller' then return app_private.cash_1c_salary_doc(o.id, f); end if;
  if k.who = 'desk' then
    select$b$, 1),
    ('app_private.cash_1c_doc(bigint)', $a$'cp', w, 'name', o.counterparty_name,$a$, $b$'cp', w, 'name', coalesce(case when k.who = 'contract' then (select nullif(btrim(y.via_name), '') from app_private.cash_op_day y where y.op_id = o.id) end, o.counterparty_name),$b$, 1),
    ('app_private.cash_1c_doc(bigint)', $a$    select 'Документ.РасходныйКассовыйОрдер:' || r.id into v from public.onec_raw r where r.meta = 'Документ.РасходныйКассовыйОрдер' and r.kind = 'doc' and not r.removed
       and r.doc_at <= o.op_at and r.data->>'Контрагент' = w and split_part(r.data->>'ВидОперации', ':', 2) = 'ВыдачаДенежныхСредствПодотчетнику' order by r.doc_at desc limit 1;$a$, $b$    -- и ту, что внесли на сайте сегодня: из один-эс она ещё не вернулась
    select 'Документ.РасходныйКассовыйОрдер:' || q.id into v from (select r.id, r.doc_at at from public.onec_raw r where r.meta = 'Документ.РасходныйКассовыйОрдер' and r.kind = 'doc' and not r.removed
       and r.doc_at <= o.op_at and r.data->>'Контрагент' = w and split_part(r.data->>'ВидОперации', ':', 2) = 'ВыдачаДенежныхСредствПодотчетнику'
      union all select y.uid, i.op_at from public.cash_ops i join app_private.cash_1c y on y.op_id = i.id where i.kind = 'accountable' and i.cancelled_at is null and i.op_at <= o.op_at and i.op_at > o.op_at - interval '60 days'
       and app_private.cash_1c_person_key(i) = app_private.cash_1c_person_key(o)) q order by q.at desc limit 1;$b$, 1),
    -- ключ второго документа заводится вместе с признаком и больше не меняется
    ('app_private.cash_1c_touch(bigint)', $a$o.cancelled_at is null and o.kind <> 'salary' and app_private.cash_1c_paired$a$, $b$o.cancelled_at is null and app_private.cash_1c_paired$b$, 1),
    ('app_private.cash_1c_touch(bigint)', $a$  if z.op_id is not null then
    h := md5($a$, $b$  if z.op_id is not null then
    if z.uid2 is null and app_private.cash_1c_point(p_op) then update app_private.cash_1c set uid2 = gen_random_uuid()::text where op_id = p_op returning * into z; end if;
    if z.uid2 is not null then perform app_private.cash_1c_costs_pull(); end if;
    h := md5($b$, 1),
    ('app_private.cash_1c_touch(bigint)', $a$from app_private.cash_split s where s.op_id = p_op and s.off_at is null), ''));$a$, $b$from app_private.cash_split s where s.op_id = p_op and s.off_at is null), '')
      || coalesce((select concat_ws('/', '|', y.point, y.via_name, y.project_1c) from app_private.cash_op_day y where y.op_id = p_op and (y.point or y.via_name is not null or y.project_1c is not null)), '') || coalesce('|c' || nullif(btrim(to_jsonb(o)->>'comment'), ''), ''));$b$, 1),
    -- у расхода точки долг подставного контрагента закрывают оба документа один-эс, а не ордер сайта
    ('app_private.cash_1c_skip(text,text,jsonb,timestamptz)', $a$'Документ.РасходныйКассовыйОрдер') and ($a$, $b$'Документ.РасходныйКассовыйОрдер') and not exists (select 1 from app_private.cash_1c z where z.uid = p_id and app_private.cash_1c_point(z.op_id)) and ($b$, 1),
    ('app_private.cash_1c_twins(bigint)', $a$     and r.data->>'Касса' = app_private$a$, $b$     and coalesce(r.data->>'Касса', r.data->>'БанковскийСчетКасса') = app_private$b$, 1),
    ('app_private.cash_1c_twins(bigint)', $a$     and not (k.who = 'shop' and$a$, $b$     and not (k.who = 'seller' and (r.data->>'Подразделение' <> 'Справочник.Подразделения:' || o.dept_1c or app_private.cash_1c_words(r.data->>'КраткийСоставДокумента') <> app_private.cash_1c_words(o.counterparty_name)))
     and not (app_private.cash_1c_point(o.id) and (r.data->>'Подразделение' is distinct from 'Справочник.Подразделения:' || o.dept_1c or r.data->>'ВидОперации' not like '%:ОплатаПоставщику'))
     and not (k.who = 'shop' and$b$, 1),
    -- второй документ расхода точки в один-эс удалили или поменяли
    ('app_private.cash_1c_state(app_private.cash_1c,public.cash_ops)', $a$app_private.cash_1c_ct_diff(o, r.data) then k := 'ct'; end if;
    end if;$a$, $b$app_private.cash_1c_ct_diff(o, r.data) then k := 'ct'; end if;
    end if;
    if k is null and z.uid2 is not null and o.cancelled_at is null and app_private.cash_1c_point(o.id) and exists (select 1 from public.onec_raw e where e.meta = 'Документ.ПоступлениеТоваровУслугВНТТ' and e.id = z.uid2 and e.at > z.acked_at
        and (e.removed or (e.data->>'СуммаДокумента')::numeric is distinct from o.amount)) then k := 'vn'; end if;
    if k is null and r.id is not null and o.cancelled_at is null and o.kind <> 'salary' and exists (select 1 from app_private.cash_op_day y where y.op_id = o.id and y.project_1c is not null and position('Справочник.Проекты:' || y.project_1c in coalesce(r.data->>'Проект', '') || coalesce(r.data->>'ТЧ.РасшифровкаПлатежа', '')) = 0
        and position('Проект: ' in coalesce(r.data->>'Комментарий', '')) = 0) then k := 'project'; end if;$b$, 1),
    ('app_private.cash_1c_fn(jsonb)', $a$  elsif act = 'list' then
    perform$a$, $b$  elsif act = 'list' then
    if exists (select 1 from app_private.cash_1c z where z.uid2 is not null and z.acked <> z.ver) then perform app_private.cash_1c_costs_pull(); end if;
    perform$b$, 1),
    ('public.exchange_cash_queue(text,integer)', $a$  perform app_private.cash_1c_adopt();$a$, $b$  perform app_private.cash_1c_adopt();
  perform app_private.cash_1c_costs_pull();$b$, 1),
    ('app_private.cash_1c_seen(integer)', M, M2, 1),
    ('app_private.cash_1c_fn(jsonb)', M, M2, 3),
    ('app_private.cash_1c_fn(jsonb)', $a$from app_private.cash_1c z where z.acked <> z.ver or exists ($a$, $b$from app_private.cash_1c z where z.acked <> z.ver or exists (select 1 from public.onec_raw e where e.meta = 'Документ.ПоступлениеТоваровУслугВНТТ' and e.id = z.uid2 and e.at > z.acked_at) or exists ($b$, 1),
    ('app_private.cash_1c_fn(jsonb)', $a$app_private.cash_1c_kassa(q.desk_id) = e.data->>'Касса'$a$, $b$app_private.cash_1c_kassa(q.desk_id) = coalesce(e.data->>'Касса', e.data->>'БанковскийСчетКасса')$b$, 1),
    ('app_private.cash_1c_fn(jsonb)', $a$m on m.kassa_1c = x.data->>'Касса'$a$, $b$m on m.kassa_1c = coalesce(x.data->>'Касса', x.data->>'БанковскийСчетКасса')$b$, 1),
    ('app_private.cash_1c_fn(jsonb)', $a$e.data->>'ПринятоОт', e.data->>'Выдать')$a$, $b$e.data->>'ПринятоОт', e.data->>'Выдать', e.data->>'КраткийСоставДокумента')$b$, 1),
    ('app_private.cash_1c_fn(jsonb)', $a$where m.kassa_1c in (r.data->>'Касса', r.data->>'КассаПолучатель')$a$, $b$where m.kassa_1c in (r.data->>'Касса', r.data->>'КассаПолучатель', r.data->>'БанковскийСчетКасса')$b$, 1),
    ('app_private.cash_1c_fn(jsonb)', $a$r.data->>'Касса' is distinct from app_private.cash_1c_kassa(o.desk_id)$a$, $b$coalesce(r.data->>'Касса', r.data->>'БанковскийСчетКасса') is distinct from app_private.cash_1c_kassa(o.desk_id)$b$, 1),
    -- «Это он» у расхода точки: у документа один-эс уже есть своё поступление услуг, у зарплаты — своя заявка
    ('app_private.cash_1c_fn(jsonb)', $a$no_1c = r.data->>'Номер', sent_at = now(),$a$, $b$no_1c = r.data->>'Номер', req = case when o.kind = 'salary' then r.data->>'ДокументОснование' else z.req end,
          uid2 = case when app_private.cash_1c_point(o.id) and r.data->'ТЧ.РасшифровкаПлатежа'->0->>'ДокументРасчетовСКонтрагентом' like 'Документ.ПоступлениеТоваровУслугВНТТ:%' and not exists (select 1 from app_private.cash_1c y where y.uid2 = split_part(r.data->'ТЧ.РасшифровкаПлатежа'->0->>'ДокументРасчетовСКонтрагентом', ':', 2))
            then split_part(r.data->'ТЧ.РасшифровкаПлатежа'->0->>'ДокументРасчетовСКонтрагентом', ':', 2) else z.uid2 end, sent_at = now(),$b$, 1),
    ('app_private.cash_1c_fn(jsonb)', $a$    if p->>'kind' not in ('item', 'shop', 'person') then$a$, $b$    if p->>'kind' = 'cost' then
      if not exists (select 1 from public.cash_ops q where q.id = nullif(p->>'op', '')::bigint and app_private.cash_ok(q.desk_id, q.company_id)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
      return app_private.cash_1c_cost_options((p->>'op')::bigint); end if;
    if p->>'kind' not in ('item', 'shop', 'person') then$b$, 1),
    ('app_private.cash_1c_fn(jsonb)', $a$when 'shop' then o.counterparty_id::text end;
    if not exists (select 1 from jsonb_array_elements(app_private.cash_1c_options(p->>'kind')) e$a$, $b$when 'shop' then o.counterparty_id::text when 'cost' then nullif(app_private.cash_1c_words(o.purpose), '') end;
    if not exists (select 1 from jsonb_array_elements(case when p->>'kind' = 'cost' then app_private.cash_1c_cost_options(o.id) else app_private.cash_1c_options(p->>'kind') end) e$b$, 1),
    -- «Выплата зарплаты в рознице», набранная в один-эс после перехода, в кассу сама не входит: её видно в «Лишнем»
    ('app_private.onec_cash_sync(integer)', $a$(m.t1 is null or o.doc_at < m.t1 or app_private.cash_1c_salary(o.meta, o.data)) ours$a$, $b$(m.t1 is null or o.doc_at < m.t1 or app_private.cash_1c_salary(o.meta, o.data) and not app_private.cash_1c_pay_same(m.desk_id, o.data, o.doc_at)) ours$b$, 1),
    ('app_private.cash_1c_fn(jsonb)', $a$and not app_private.cash_1c_salary(x.meta, x.data)
$a$, $b$and (not app_private.cash_1c_salary(x.meta, x.data) or app_private.cash_1c_pay_same(m.desk_id, x.data, x.doc_at))
$b$, 1),
    ('app_private.onec_cash_sync(integer)', $a$select o, m.desk_id, m.t0, true, 'pay', o.id$a$, $b$select o, m.desk_id, m.t0, (m.t1 is null or o.doc_at < m.t1), 'pay', o.id$b$, 1),
    ('public.exchange_cash_queue(text,integer)', $a$|| E'\ndel=1\nend=\n';$a$, $b$|| coalesce(E'\nvn=' || r.uid2, '') || E'\ndel=1\nend=\n';$b$, 1),
    ('public.exchange_cash_queue(text,integer)', $a$      continue when not app_private.cash_1c_sendable(r.op_id);$a$, $b$      d := null; continue when not app_private.cash_1c_sendable(r.op_id);$b$, 1),
    -- перестал быть расходом точки: его поступление услуг в один-эс больше не нужно
    ('public.exchange_cash_queue(text,integer)', $a$ for x in select key, value from jsonb_each_text(d->'f')$a$, $b$ if r.uid2 is not null and not (d->'f') ? 'vn' then s := s || 'vn_off=' || r.uid2 || E'\n'; end if;
      for x in select key, value from jsonb_each_text(d->'f')$b$, 1),
    ('public.exchange_cash_queue(text,integer)', $a$sent_ver = coalesce(sent_ver, r.ver) where$a$, $b$sent_ver = coalesce(sent_ver, r.ver), req = coalesce(d->'f'->>'osn', req) where$b$, 1),
    -- черновики в журнале (cash_table): 0 = место есть, только если она стоит
    ('app_private.cash_fast_fn(jsonb)', $a$ = '1c' or r.data->>'kind' = 'salary' and app_private.cash_1c_kassa(v_desk) is not null then continue$a$, $b$ = '1c' then continue$b$, 0),
    ('app_private.cash_fast_fn(jsonb)', $a$app_private.desk_ledger(v_desk, v_dt) = '1c' or x->>'kind' = 'salary' and app_private.cash_1c_kassa(v_desk) is not null then$a$, $b$app_private.desk_ledger(v_desk, v_dt) = '1c' then$b$, 0),
    ('app_private.cash_wait_add(uuid,jsonb)', $a$ <> '1c' and not (v_kind is not distinct from 'salary' and app_private.cash_1c_kassa(v_desk) is not null) then raise$a$, $b$ <> '1c' then raise$b$, 0)
  ) v(fn, a, b, cnt) loop
    continue when e.cnt = 0 and to_regprocedure(e.fn) is null;
    d := pg_get_functiondef(e.fn::regprocedure);
    continue when position(e.b in d) > 0 or e.cnt = 0 and position(e.a in d) = 0;
    n := (length(d) - length(replace(d, e.a, ''))) / length(e.a);
    if n <> greatest(e.cnt, 1) then raise exception '%: место для правки найдено % раз вместо %: %', e.fn, n, e.cnt, left(e.a, 70); end if;
    execute replace(d, e.a, e.b);
  end loop;
end $do$;
select app_private.cash_1c_costs_pull();  -- первый раз сразу, чтобы первый расход не ждал
commit;
