-- Касса на сайте без двойных записей (Оля, 24.12.2026: «Сначала доработать»; «она будет вносить на сайте, а потом оно будет выпадать в 1С»).
-- 1) Долги: ордер, внесённый на сайте, меняет взаиморасчёты по договору (раньше их меняли только документы один-эс).
-- 2) Перемещения: передача между кассой в Адонае и кассой в один-эс живёт одной записью, сколько бы раз её ни набрали.
-- 3) Отправка: ПКО, РКО и перемещения кассы, которая ведётся в Адонае, уходят в один-эс с номером-ключом (uid), который выдаёт сайт.
--    По этому ключу повтор не создаёт второй документ, правка меняет тот же, а его возвращение с обменом узнаётся и второй раз не считается.
-- Отправка выключена (app_private.cash_1c_cfg.send = false). Пока касса ведётся в один-эс, для неё ничего не меняется.
-- Откат: supabase/ops/cash_to_1c/rollback.sql
begin;

do $$ begin
  if to_regprocedure('app_private.cash_op_save_ho(jsonb)') is null or to_regprocedure('app_private.settle_rows(text,jsonb)') is null
     or to_regprocedure('app_private.desk_ledger(uuid,date)') is null then raise exception 'сначала миграции кассы, взаиморасчётов и автопарка'; end if;
end $$;

/* ---------- таблицы ---------- */
alter table public.cash_ops add column if not exists shop_1c text;
comment on column public.cash_ops.shop_1c is 'Магазин (склад один-эс) розничной выручки, код один-эс';

-- Одна строка на ордер (на перемещение — одна, у расходного). Есть строка — хозяин ордера сайт, а не один-эс.
create table if not exists app_private.cash_1c (
  op_id bigint primary key references public.cash_ops(id),
  uid text not null unique default gen_random_uuid()::text,  -- ссылка документа в один-эс
  hash text, ver int not null default 1, acked int not null default 0,  -- acked = ver: в один-эс лежит то же, что на сайте
  err text, err_info text, err_ver int,
  no_1c text, linked boolean not null default false,
  sent_at timestamptz, acked_at timestamptz, made_at timestamptz not null default now());
alter table app_private.cash_1c add column if not exists draft boolean not null default false;  -- в один-эс записан черновиком, проводит человек
alter table app_private.cash_1c add column if not exists seen_at timestamptz, add column if not exists seen_ver int;  -- какой вид документа один-эс и какую версию ордера уже сверили и всё сошлось: второй раз не сверяем
create index if not exists cash_1c_todo on app_private.cash_1c (op_id) where acked <> ver;
create table if not exists app_private.cash_1c_cfg (id int primary key default 1 check (id = 1), send boolean not null default false, base text, asked_at timestamptz);
insert into app_private.cash_1c_cfg(id) values (1) on conflict do nothing;
-- Соответствия, которые человек указал один раз: статья, магазин, подотчётное лицо; take — «принять» документ, набранный в один-эс.
create table if not exists app_private.cash_1c_map (kind text not null check (kind in ('item', 'shop', 'person', 'take')), src text not null, dst text not null,
  by_name text, at timestamptz not null default now(), primary key (kind, src));
revoke all on app_private.cash_1c, app_private.cash_1c_cfg, app_private.cash_1c_map from public, anon, authenticated;

/* ---------- справочное ---------- */
-- вид ордера сайта -> документ и вид операции один-эс, знак долга (как в settle_rows), чем заполняется «Контрагент»
create or replace function app_private.cash_1c_kind(p_kind text)
 returns table(meta text, vo text, s int, who text) language sql immutable set search_path to '' as $f$
  select v.meta, v.vo, v.s, v.who from (values
    ('buyer', 'Документ.ПриходныйКассовыйОрдер', 'ОплатаПокупателя', -1, 'contract'),
    ('supplier_return', 'Документ.ПриходныйКассовыйОрдер', 'ВозвратДенежныхСредствПоставщиком', -1, 'contract'),
    ('loan_in', 'Документ.ПриходныйКассовыйОрдер', 'РасчетыПоКредитамИЗаймамСКонтрагентами', -1, 'contract'),
    ('loan_return', 'Документ.ПриходныйКассовыйОрдер', 'РасчетыПоКредитамИЗаймамСКонтрагентами', -1, 'contract'),
    ('retail', 'Документ.ПриходныйКассовыйОрдер', 'ПриходДенежныхСредствРозничнаяВыручка', 0, 'shop'),
    ('accountable_return', 'Документ.ПриходныйКассовыйОрдер', 'ВозвратДенежныхСредствПодотчетником', 0, 'person'),
    ('from_bank', 'Документ.ПриходныйКассовыйОрдер', 'ПолучениеНаличныхВБанке', 0, ''),
    ('other_in', 'Документ.ПриходныйКассовыйОрдер', 'ПриходДенежныхСредствПрочее', 0, ''),
    ('supplier', 'Документ.РасходныйКассовыйОрдер', 'ОплатаПоставщику', 1, 'contract'),
    ('buyer_refund', 'Документ.РасходныйКассовыйОрдер', 'ВозвратДенежныхСредствПокупателю', 1, 'contract'),
    ('loan_out', 'Документ.РасходныйКассовыйОрдер', 'РасчетыПоКредитамИЗаймамСКонтрагентами', 1, 'contract'),
    ('accountable', 'Документ.РасходныйКассовыйОрдер', 'ВыдачаДенежныхСредствПодотчетнику', 0, 'person'),
    ('to_bank', 'Документ.РасходныйКассовыйОрдер', 'ВзносНаличнымиВБанк', 0, ''),
    ('other_out', 'Документ.РасходныйКассовыйОрдер', 'РасходДенежныхСредствПрочее', 0, ''),
    ('to_desk', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств', '', 0, 'desk')
  ) v(kind, meta, vo, s, who) where v.kind = p_kind $f$;

create or replace function app_private.kyiv_day(t timestamptz) returns date language sql immutable set search_path to '' as $f$ select (t at time zone 'Europe/Kyiv')::date $f$;

create or replace function app_private.cash_1c_kassa(p_desk uuid) returns text language sql stable security definer set search_path to '' as $f$
  select m.kassa_1c from app_private.onec_cash_desks m where m.desk_id = p_desk order by m.kassa_1c limit 1 $f$;

-- организация один-эс: выбранная в ордере, а «МК» (пусто) — владелец этой кассы в один-эс
create or replace function app_private.cash_1c_org(p_desk uuid, p_company uuid) returns text language sql stable security definer set search_path to '' as $f$
  select case when p_company is not null then (select min(o.code_1c) from public.onec_orgs o where o.company_id = p_company and not o.deleted having count(*) = 1)
    else (select split_part(r.data->>'Владелец', ':', 2) from public.onec_raw r where r.meta || ':' || r.id = app_private.cash_1c_kassa(p_desk) and r.meta = 'Справочник.Кассы') end $f$;

-- Зарплата по-прежнему выдаётся ведомостью в один-эс и приходит на сайт сама, какой бы ни была касса.
create or replace function app_private.cash_1c_salary(p_meta text, p_data jsonb) returns boolean language sql immutable set search_path to '' as $f$
  select p_meta = 'Документ.ВыплатаЗарплатыВРознице' or (p_meta = 'Документ.РасходныйКассовыйОрдер' and p_data->>'ВидОперации' ~ 'ЗаработнойПлат|Зарплат') $f$;

-- Договор по умолчанию: как в прошлый раз у этого контрагента для этого вида; иначе единственный подходящий; иначе пусто — выберет человек.
create or replace function app_private.cash_1c_contract(p_cp bigint, p_kind text, p_org text) returns text language sql stable security definer set search_path to '' as $f$
  with c as (select c.code_1c, c.kind from public.onec_contracts c join public.onec_partners p on p.code_1c = c.partner_1c
              where p.counterparty_id = p_cp and not p.deleted and not c.deleted and (p_org is null or c.org_1c = p_org))
  select coalesce(
    (select c.code_1c from public.cash_ops q join c on c.code_1c = coalesce(q.contract_1c, q.onec->'pays'->0->>'contract')
      where q.counterparty_id = p_cp and q.kind = p_kind and q.cancelled_at is null order by q.op_at desc, q.id desc limit 1),
    (select min(code_1c) from c where p_kind like 'loan%' or c.kind ilike case when p_kind in ('supplier', 'supplier_return') then '%поставщик%' else '%покупател%' end having count(*) = 1)) $f$;

create or replace function app_private.cash_1c_contract_ok(p_contract text, p_cp bigint) returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from public.onec_contracts c join public.onec_partners p on p.code_1c = c.partner_1c where c.code_1c = p_contract and not c.deleted and p.counterparty_id = p_cp) $f$;

/* ---------- сборка документа для один-эс ---------- */
-- Всё берётся по кодам. Чего не нашли — код ошибки, и документ не уходит. Счета, НДС и прочее один-эс берёт из похожего своего ордера (sample).
create or replace function app_private.cash_1c_doc(p_op bigint) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare o public.cash_ops; k record; f jsonb; l jsonb := '[]'::jsonb; org text; kas text; kas2 text; ct record; smp record; v text; w text; it text; rest numeric; x record; st text;
begin
  select * into o from public.cash_ops where id = p_op;
  select * into k from app_private.cash_1c_kind(o.kind);
  if k.meta is null then return jsonb_build_object('err', 'kind'); end if;
  kas := app_private.cash_1c_kassa(o.desk_id);
  if kas is null then return jsonb_build_object('err', 'desk'); end if;
  org := app_private.cash_1c_org(o.desk_id, o.company_id);
  if org is null then return jsonb_build_object('err', 'org'); end if;
  f := jsonb_build_object('meta', k.meta, 'vid', k.vo, 'date', to_char(o.op_at at time zone 'Europe/Kyiv', 'YYYYMMDDHH24MISS'), 'sum', o.amount::text, 'kassa', kas,
    'org', 'Справочник.Организации:' || org, 'basis', o.purpose, 'comment', 'Адонай ' || case when o.direction = 'in' then 'ПКО ' else 'РКО ' end || coalesce(o.doc_no::text, 'банк') || coalesce(', ' || o.entered_by_name, ''));

  if k.who = 'desk' then
    select app_private.cash_1c_kassa(p.desk_id) into kas2 from public.cash_ops p where p.id = o.pair_id;
    if kas2 is null then return jsonb_build_object('err', 'desk'); end if;
    select r.id, r.data into smp from public.onec_raw r where r.meta = k.meta and r.kind = 'doc' and not r.removed
     order by (r.data->>'Касса' = kas and r.data->>'КассаПолучатель' = kas2) desc, r.doc_at desc limit 1;
    if smp.id is null then return jsonb_build_object('err', 'sample'); end if;
    return jsonb_build_object('f', f || jsonb_build_object('kassa2', kas2, 'sample', k.meta || ':' || smp.id), 'lines', l);
  end if;

  -- кто: договор и контрагент, магазин или подотчётное лицо
  if k.who = 'contract' then
    if o.counterparty_id is null then return jsonb_build_object('err', 'cp'); end if;
    if not exists (select 1 from public.onec_partners p where p.counterparty_id = o.counterparty_id and not p.deleted) then return jsonb_build_object('err', 'partner'); end if;
    if o.contract_1c is null then return jsonb_build_object('err', 'contract'); end if;
    select c.*, coalesce((r.data->>'ВестиПоДокументамРасчетовСКонтрагентом')::boolean, false) by_doc into ct from public.onec_contracts c
      left join public.onec_raw r on r.meta = 'Справочник.ДоговорыКонтрагентов' and r.id = c.code_1c where c.code_1c = o.contract_1c;
    if ct.code_1c is null or ct.deleted or not app_private.cash_1c_contract_ok(o.contract_1c, o.counterparty_id) then return jsonb_build_object('err', 'contract'); end if;
    if ct.org_1c is distinct from org then return jsonb_build_object('err', 'contract_org'); end if;
    w := 'Справочник.Контрагенты:' || ct.partner_1c;
    f := f || jsonb_build_object('contract', 'Справочник.ДоговорыКонтрагентов:' || ct.code_1c);
  elsif k.who = 'shop' then
    v := coalesce(o.shop_1c, (select m.dst from app_private.cash_1c_map m where m.kind = 'shop' and m.src = o.counterparty_id::text));
    if v is null or not exists (select 1 from public.onec_warehouses h where h.code_1c = v and not h.deleted) then return jsonb_build_object('err', 'shop'); end if;
    w := 'Справочник.Склады:' || v;
  elsif k.who = 'person' then
    v := coalesce((select m.dst from app_private.cash_1c_map m where m.kind = 'person' and m.src = app_private.cash_1c_person_key(o)),
      (select min(p.code_1c) from public.onec_persons p join public.counterparties c on c.person_id = p.person_id where c.id = o.counterparty_id and not p.deleted and not p.is_group having count(*) = 1));
    if v is null or not exists (select 1 from public.onec_persons p where p.code_1c = v and not p.deleted) then return jsonb_build_object('err', 'person'); end if;
    w := 'Справочник.ФизическиеЛица:' || v;
  end if;

  it := (select m.dst from app_private.cash_1c_map m where m.kind = 'item' and m.src = o.item_id::text);

  -- похожий ордер: тот же договор, иначе тот же контрагент (магазин, человек), иначе просто тот же вид
  select * into smp from (
    select r.id, r.data, case when k.who = 'contract' and q.contract_1c = o.contract_1c then 3 when w is not null and r.data->>'Контрагент' = w then 2 else 1 end lv
      from (select coalesce(q0.onec_id, z.uid) rid, coalesce(q0.contract_1c, q0.onec->'pays'->0->>'contract') contract_1c, q0.op_at from public.cash_ops q0 left join app_private.cash_1c z on z.op_id = q0.id and z.acked > 0
             where q0.kind = o.kind and q0.cancelled_at is null and q0.id <> o.id and (q0.onec_id is not null or z.op_id is not null)
               and (o.counterparty_id is null or k.who <> 'contract' or q0.counterparty_id = o.counterparty_id)
             order by q0.op_at desc limit case when k.who = 'contract' then 200 else 1500 end) q
      join public.onec_raw r on r.meta = k.meta and r.id = q.rid and not r.removed and split_part(r.data->>'ВидОперации', ':', 2) = k.vo
     order by lv desc, (k.who = '' and coalesce(coalesce(r.data->'ТЧ.РасшифровкаПлатежа'->0->>'СтатьяДвиженияДенежныхСредств', r.data->>'СтатьяДвиженияДенежныхСредств') = it, false)) desc, (r.data->>'Касса' = kas) desc nulls last, q.op_at desc limit 1) s;
  if smp.id is null and k.who = 'contract' then
    select r.id, r.data, 1 lv into smp from public.onec_raw r where r.meta = k.meta and r.kind = 'doc' and not r.removed and split_part(r.data->>'ВидОперации', ':', 2) = k.vo order by r.doc_at desc limit 1;
  end if;
  if smp.id is null then return jsonb_build_object('err', 'sample'); end if;
  if k.who = 'shop' and smp.lv < 2 then return jsonb_build_object('err', 'shop_new'); end if;  -- у нового магазина неизвестно подразделение
  st := coalesce(smp.data->'ТЧ.РасшифровкаПлатежа'->0->>'СтатьяДвиженияДенежныхСредств', smp.data->>'СтатьяДвиженияДенежныхСредств');
  -- «Прочее» держится на статье: без неё неизвестно, на какой счёт
  if k.who = '' and o.kind like 'other%' and (it is null or st is distinct from it) then return jsonb_build_object('err', case when it is null then 'item' else 'sample' end); end if;
  if o.kind = 'supplier' and it is null and smp.lv < 2 then return jsonb_build_object('err', 'item'); end if;

  if o.kind = 'accountable_return' then  -- возврат закрывает выдачу: нужен расходный ордер, по которому брали
    select 'Документ.РасходныйКассовыйОрдер:' || r.id into v from public.onec_raw r where r.meta = 'Документ.РасходныйКассовыйОрдер' and r.kind = 'doc' and not r.removed
       and r.doc_at <= o.op_at and r.data->>'Контрагент' = w and split_part(r.data->>'ВидОперации', ':', 2) = 'ВыдачаДенежныхСредствПодотчетнику' order by r.doc_at desc limit 1;
    if v is null then return jsonb_build_object('err', 'issue'); end if;
    f := f || jsonb_build_object('raschet', v);
  end if;
  v := to_jsonb(o)->>'dept_1c';  -- подразделение из ввода строками, если он выпущен
  f := f || jsonb_strip_nulls(jsonb_build_object('cp', w, 'name', o.counterparty_name, 'item', coalesce(it, st), 'sample', k.meta || ':' || smp.id,
    'dept', case when v is not null then 'Справочник.Подразделения:' || v when smp.lv >= 2 then smp.data->>'Подразделение' end));

  if smp.data->>'Касса' is distinct from kas then  -- образец из другой кассы: счёт кассы свой
    f := f || jsonb_strip_nulls(jsonb_build_object('schet', (select r.data->>'СчетКасса' from (select q.onec_id from public.cash_ops q where q.desk_id = o.desk_id and q.onec_id is not null and q.kind not in ('to_desk', 'from_desk', 'salary') order by q.op_at desc limit 20) q
      join public.onec_raw r on r.id = q.onec_id and r.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') and r.data->>'СчетКасса' is not null limit 1)));
  end if;

  if k.who = 'contract' then  -- какие накладные закрывает: так же, как это посчитано во взаиморасчётах сайта
    rest := o.amount;
    if ct.by_doc then
      for x in select y.d, sum(y.amt) amt from (select l1.b d, l1.amt from app_private.settle_link l1 where l1.a = 'Касса:' || o.id
                 union all select l2.a, l2.amt from app_private.settle_link l2 where l2.b = 'Касса:' || o.id) y
               where y.d like 'Документ.%' and y.d !~ 'Ордер|Поручение|Корректировка' group by y.d order by y.d loop
        l := l || jsonb_build_object('sum', least(x.amt, rest)::text, 'doc', x.d); rest := rest - least(x.amt, rest); exit when rest <= 0;
      end loop;
    end if;
    if rest > 0 then l := l || jsonb_build_object('sum', rest::text, 'doc', ''); end if;
  end if;
  return jsonb_build_object('f', f, 'lines', l);
end $f$;

create or replace function app_private.cash_1c_person_key(o public.cash_ops) returns text language sql immutable set search_path to '' as $f$
  select coalesce(o.counterparty_id::text, 'имя:' || lower(btrim(o.counterparty_name))) $f$;

/* ---------- ордер сайта изменился ---------- */
-- долг по договору: хозяин записи сайт, поэтому движение берётся из ордера, а не из документа, который потом вернётся из один-эс
create or replace function app_private.cash_1c_settle(p_op bigint) returns void language plpgsql security definer set search_path to '' as $f$
declare o public.cash_ops; k record; d text := 'Касса:' || p_op; n record; m record; own boolean;
begin
  select * into o from public.cash_ops where id = p_op;
  select * into k from app_private.cash_1c_kind(o.kind);
  own := exists (select 1 from app_private.cash_1c z where z.op_id = p_op) or not exists (select 1 from app_private.onec_cash_desks x where x.desk_id = o.desk_id);
  select o.op_at at, c.partner_1c cp, c.code_1c contract, c.org_1c org, k.s * o.amount amt into n from public.onec_contracts c
   where c.code_1c = o.contract_1c and own and o.onec_id is null and o.cancelled_at is null and coalesce(k.s, 0) <> 0;
  select x.at, x.cp, x.contract, x.org, x.amt into m from app_private.settle_mov x where x.doc = d and x.line = 0;
  if n is not distinct from m then return; end if;
  insert into app_private.settle_dirty(contract) select z from unnest(array[m.contract, n.contract]) z where z is not null on conflict do nothing;
  if n.contract is null then delete from app_private.settle_mov x where x.doc = d;
  else insert into app_private.settle_mov(doc, line, at, cp, contract, org, amt) values (d, 0, n.at, n.cp, n.contract, n.org, n.amt)
    on conflict (doc, line) do update set at = excluded.at, cp = excluded.cp, contract = excluded.contract, org = excluded.org, amt = excluded.amt;
  end if;
end $f$;

create or replace function app_private.cash_1c_touch(p_op bigint) returns void language plpgsql security definer set search_path to '' as $f$
declare o public.cash_ops; pr public.cash_ops; z app_private.cash_1c; h text; day date; here boolean; e jsonb;
begin
  select * into o from public.cash_ops where id = p_op;
  if o.kind = 'from_desk' then
    if o.pair_id is not null then perform app_private.cash_1c_touch(o.pair_id); end if;
    return;
  end if;
  if o.kind = 'to_desk' then
    if o.pair_id is null then return; end if;
    select * into pr from public.cash_ops where id = o.pair_id;
  end if;
  select * into z from app_private.cash_1c where op_id = p_op for update;
  if o.onec_id is not null then  -- строку выписки привязали к документу один-эс: хозяин теперь один-эс
    if z.op_id is not null and z.sent_at is null then delete from app_private.cash_1c where op_id = p_op; end if;
    perform app_private.cash_1c_settle(p_op); return;
  end if;
  if z.op_id is null then
    day := app_private.kyiv_day(o.op_at);
    here := exists (select 1 from app_private.onec_cash_desks m where m.desk_id in (o.desk_id, pr.desk_id))
      and (app_private.desk_ledger(o.desk_id, day) = 'adonai' or (pr.id is not null and app_private.desk_ledger(pr.desk_id, day) = 'adonai'));
    if here and o.cancelled_at is null and o.kind <> 'salary' then
      insert into app_private.cash_1c(op_id) values (p_op) on conflict do nothing returning * into z;
    end if;
  end if;
  if z.op_id is not null then
    h := md5(jsonb_build_array(o.desk_id, pr.desk_id, o.op_at, o.kind, o.amount, o.counterparty_id, o.counterparty_name, o.company_id, o.purpose, o.contract_1c, o.shop_1c, o.item_id,
      to_jsonb(o)->>'dept_1c', o.cancelled_at is not null)::text);
    if h is distinct from z.hash then
      e := case when o.cancelled_at is null then app_private.cash_1c_doc(p_op) end;
      update app_private.cash_1c set hash = h, ver = case when z.hash is null then z.ver else z.ver + 1 end, err = e->>'err', err_info = null, err_ver = null where op_id = p_op;
    end if;
  end if;
  perform app_private.cash_1c_settle(p_op);
end $f$;

create or replace function app_private.cash_1c_trg() returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  if new.onec_id is not null and (tg_op = 'INSERT' or old.onec_id is not null) then return null; end if;
  perform app_private.cash_1c_touch(new.id);
  return null;
end $f$;

-- Договор подставляется сам во всех ордерах сайта: из формы, заявки на расход, путевого листа. Сменили контрагента — договор другой.
create or replace function app_private.cash_1c_fill() returns trigger language plpgsql security definer set search_path to '' as $f$
begin
  if new.onec_id is not null then return new; end if;
  if tg_op = 'UPDATE' and new.counterparty_id is not distinct from old.counterparty_id and new.kind = old.kind and new.company_id is not distinct from old.company_id then return new; end if;
  if new.kind <> 'retail' then new.shop_1c := null; end if;
  if (select k.who from app_private.cash_1c_kind(new.kind) k) is distinct from 'contract' or new.counterparty_id is null then new.contract_1c := null; return new; end if;
  if new.contract_1c is not null and app_private.cash_1c_contract_ok(new.contract_1c, new.counterparty_id) and tg_op = 'INSERT' then return new; end if;
  new.contract_1c := case when app_private.desk_ledger(new.desk_id, app_private.kyiv_day(new.op_at)) = 'adonai'
    then app_private.cash_1c_contract(new.counterparty_id, new.kind, app_private.cash_1c_org(new.desk_id, new.company_id)) end;
  return new;
end $f$;
drop trigger if exists cash_1c_fill on public.cash_ops;
create trigger cash_1c_fill before insert or update on public.cash_ops for each row execute function app_private.cash_1c_fill();
drop trigger if exists cash_1c_out on public.cash_ops;
create trigger cash_1c_out after insert or update on public.cash_ops for each row execute function app_private.cash_1c_trg();

/* ---------- запись ордера: договор, магазин, защита от двойного ввода ---------- */
create or replace function app_private.cash_1c_guard(p_desk uuid, p_at timestamptz, p_kind text) returns void language plpgsql stable security definer set search_path to '' as $f$
begin
  if app_private.cash_1c_kassa(p_desk) is null then return; end if;
  if app_private.desk_ledger(p_desk, app_private.kyiv_day(p_at)) = '1c' then raise exception using errcode = '22023', message = 'desk_1c'; end if;
  if p_kind = 'salary' then raise exception using errcode = '22023', message = 'salary_1c'; end if;
end $f$;

create or replace function app_private.cash_op_save_ho(p jsonb)
 returns bigint
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_id bigint := nullif(p->>'id', '')::bigint; o public.cash_ops; v_ct text := nullif(p->>'contract_1c', ''); v_sh text := nullif(p->>'shop_1c', '');
begin
  -- Касса ведётся в один-эс — ордер придёт оттуда; второй раз на сайте его не вносят. Старые записи править можно.
  if v_id is null then perform app_private.cash_1c_guard(nullif(p->>'desk_id', '')::uuid, coalesce(nullif(p->>'op_at', '')::timestamptz, now()), p->>'kind');
  else
    select * into o from public.cash_ops where id = v_id;
    if o.onec_id is null and (app_private.kyiv_day(coalesce(nullif(p->>'op_at', '')::timestamptz, now())) <> app_private.kyiv_day(o.op_at) or p->>'kind' <> o.kind) then
      perform app_private.cash_1c_guard(coalesce(nullif(p->>'desk_id', '')::uuid, o.desk_id), coalesce(nullif(p->>'op_at', '')::timestamptz, now()), p->>'kind'); end if;
  end if;
  v_id := app_private.cash_op_save(p);
  select * into o from public.cash_ops where id = v_id;
  if p ? 'contract_1c' and o.onec_id is null and v_ct is distinct from o.contract_1c and exists (select 1 from app_private.cash_1c_kind(o.kind) k where k.who = 'contract') then
    if v_ct is not null and not app_private.cash_1c_contract_ok(v_ct, o.counterparty_id) then raise exception using errcode = '22023', message = 'bad_contract'; end if;
    update public.cash_ops set contract_1c = v_ct where id = v_id;
  end if;
  if p ? 'shop_1c' and o.onec_id is null and o.kind = 'retail' then
    if v_sh is not null and not exists (select 1 from public.onec_warehouses h where h.code_1c = v_sh and not h.deleted) then raise exception using errcode = '22023', message = 'bad_shop'; end if;
    update public.cash_ops set shop_1c = v_sh, counterparty_name = case when counterparty_id is null then (select h.name from public.onec_warehouses h where h.code_1c = v_sh) else counterparty_name end
     where id = v_id and (shop_1c is distinct from v_sh or (counterparty_id is null and counterparty_name is null));
  end if;
  if p ? 'handovers' then perform app_private.cash_link_handovers(v_id, p->'handovers'); end if;
  if p ? 'bills' then update public.cash_ops set bills = app_private.bills_clean(p->'bills') where id = v_id; end if;
  return v_id;
end $function$;

-- Перемещение: обе кассы ещё в один-эс — вносят там. Такая же передача уже пришла из один-эс — переспросить.
create or replace function app_private.cash_transfer_save_1c(p jsonb) returns bigint language plpgsql security definer set search_path to '' as $f$
declare a uuid := nullif(p->>'from_desk', '')::uuid; b uuid := nullif(p->>'to_desk', '')::uuid; t timestamptz := coalesce(nullif(p->>'op_at', '')::timestamptz, now()); d date := app_private.kyiv_day(t);
begin
  if not app_private.acc_edit('cash.transfer') or not (app_private.desk_ok(a) or app_private.desk_ok(b)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if nullif(p->>'id', '') is null then
    if app_private.cash_1c_kassa(a) is not null and app_private.cash_1c_kassa(b) is not null and app_private.desk_ledger(a, d) = '1c' and app_private.desk_ledger(b, d) = '1c' then
      raise exception using errcode = '22023', message = 'desk_1c'; end if;
    if coalesce((p->>'force')::boolean, false) is not true and exists (select 1 from public.cash_ops q join public.onec_raw r on r.meta = 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств' and r.id = split_part(q.onec_id, ':', 1)
        where q.desk_id in (a, b) and q.kind in ('to_desk', 'from_desk') and q.onec_id is not null and q.cancelled_at is null and q.amount = round(nullif(p->>'amount', '')::numeric, 2)
          and q.op_at between t - interval '1 day' and t + interval '1 day' and r.data->>'Касса' = app_private.cash_1c_kassa(a) and r.data->>'КассаПолучатель' = app_private.cash_1c_kassa(b)) then
      raise exception using errcode = '22023', message = 'transfer_in_1c'; end if;
  end if;
  return app_private.cash_transfer_save(p);
end $f$;
create or replace function public.cash_transfer_save(p jsonb)
 returns bigint
 language sql
 set search_path to ''
as $function$ select app_private.cash_transfer_save_1c(p) $function$;

/* ---------- приход из один-эс ---------- */
-- Документ один-эс, который не надо ни вносить в кассу, ни считать в долгах: это вернулся ордер сайта
-- или его набрали в один-эс вручную, хотя касса уже ведётся в Адонае (такие видны в списке «Лишнее в один-эс»).
create or replace function app_private.cash_1c_skip(p_meta text, p_id text, p_data jsonb, p_at timestamptz) returns boolean language sql stable security definer set search_path to '' as $f$
  select p_meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') and (
    exists (select 1 from app_private.cash_1c z where z.uid = p_id)
    or (not app_private.cash_1c_salary(p_meta, p_data)
      and exists (select 1 from app_private.onec_cash_desks m where m.kassa_1c = p_data->>'Касса' and p_at >= (m.till_date::timestamp at time zone 'Europe/Kyiv'))
      and not exists (select 1 from public.cash_ops q where q.onec_id = p_id)
      and not exists (select 1 from app_private.cash_1c_map t where t.kind = 'take' and t.src = p_id))) $f$;

-- Передачу набрали и на сайте, и в один-эс. Пока сайт свою не отправил, документ один-эс и есть эта передача: берём его ключ.
create or replace function app_private.cash_1c_adopt() returns int language plpgsql security definer set search_path to '' as $f$
declare r record; v bigint; n int := 0;
begin
  if not exists (select 1 from app_private.cash_1c z where z.sent_at is null and z.acked = 0) then return 0; end if;
  for r in select o.id, o.at, o.doc_at, o.data->>'Номер' no, (o.data->>'СуммаДокумента')::numeric amt, a.desk_id a, b.desk_id b from public.onec_raw o
      join app_private.onec_cash_desks a on a.kassa_1c = o.data->>'Касса' join app_private.onec_cash_desks b on b.kassa_1c = o.data->>'КассаПолучатель'
     where o.meta = 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств' and not o.removed
       and o.doc_at >= (least(a.till_date, b.till_date)::timestamp at time zone 'Europe/Kyiv') - interval '1 day'
       and not exists (select 1 from app_private.cash_1c z where z.uid = o.id) and not exists (select 1 from public.cash_ops q where q.onec_id in (o.id || ':out', o.id || ':in')) order by o.doc_at loop
    select q.id into v from public.cash_ops q join public.cash_ops p on p.id = q.pair_id join app_private.cash_1c z on z.op_id = q.id
     where q.kind = 'to_desk' and q.cancelled_at is null and z.sent_at is null and z.acked = 0 and q.desk_id = r.a and p.desk_id = r.b and q.amount = r.amt
       and q.op_at between r.doc_at - interval '3 days' and r.doc_at + interval '3 days'
     order by abs(extract(epoch from q.op_at - r.doc_at)), q.id limit 1;
    continue when v is null;
    update app_private.cash_1c set uid = r.id, linked = true, acked = ver, err = null, no_1c = r.no, sent_at = now(), acked_at = greatest(now(), r.at) where op_id = v;
    n := n + 1;
  end loop;
  return n;
end $f$;

create or replace function app_private.onec_cash_sync(p_limit integer default 3000)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare r record; c public.cash_ops; ex bigint; nn int := 0; nu int := 0; nl int := 0; nx int := 0; na int;
begin
  perform set_config('app.no_audit', 'on', true);
  na := app_private.cash_1c_adopt();
  perform app_private.cash_1c_seen(2000);
  for r in
    with m as (select d.*, (d.from_date::timestamp at time zone 'Europe/Kyiv') t0, (d.till_date::timestamp at time zone 'Europe/Kyiv') t1 from app_private.onec_cash_desks d),
    src as (
      select o, m.desk_id, m.t0, (m.t1 is null or o.doc_at < m.t1 or app_private.cash_1c_salary(o.meta, o.data)) ours, null::text side, o.id k from public.onec_raw o
        join m on m.kassa_1c = o.data->>'Касса'
        where o.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер')
      union all
      -- Перемещение: пока хотя бы одна из двух касс в один-эс, документ один-эс виден в обеих. Обе в Адонае — передачу вносят на сайте.
      select o, m.desk_id, m.t0, (m.t1 is null or o.doc_at < m.t1 or exists (select 1 from m b where b.kassa_1c = o.data->>'КассаПолучатель' and (b.t1 is null or o.doc_at < b.t1))), 'out', o.id || ':out' from public.onec_raw o
        join m on m.kassa_1c = o.data->>'Касса'
        where o.meta = 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств'
      union all
      select o, m.desk_id, m.t0, (m.t1 is null or o.doc_at < m.t1 or exists (select 1 from m a where a.kassa_1c = o.data->>'Касса' and (a.t1 is null or o.doc_at < a.t1))), 'in', o.id || ':in' from public.onec_raw o
        join m on m.kassa_1c = o.data->>'КассаПолучатель'
        where o.meta = 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств'
      union all
      select o, m.desk_id, m.t0, true, 'pay', o.id from public.onec_raw o
        join m on m.kassa_1c = o.data->>'БанковскийСчетКасса'
        where o.meta = 'Документ.ВыплатаЗарплатыВРознице'
    )
    select s.o, s.desk_id, s.side, s.k from src s
    left join public.cash_ops q on q.onec_id = s.k
    where (s.o).doc_at >= s.t0
      and not exists (select 1 from app_private.cash_1c z where z.uid = (s.o).id)  -- это ордер самого сайта
      and ((q.id is null and not (s.o).removed and ((s.o).data->>'СуммаДокумента')::numeric > 0
            and ((s.ours and not (s.side in ('out', 'in') and app_private.cash_1c_twin((s.o).data, (s.o).doc_at)))
              or exists (select 1 from app_private.cash_1c_map t where t.kind = 'take' and t.src = (s.o).id)))
        or (q.id is not null and q.onec_at is distinct from (s.o).at))
    order by (s.o).doc_at limit p_limit
  loop
    c := app_private.onec_cash_row(r.o, r.desk_id, r.side, r.k);
    select q.id into ex from public.cash_ops q where q.onec_id = r.k;
    if ex is null then
      if c.kind not in ('to_desk', 'from_desk') then
        select q.id into ex from public.cash_ops q
        where q.desk_id = c.desk_id and q.onec_id is null and q.auto and q.cancelled_at is null
          and q.direction = c.direction and q.amount = c.amount and abs(extract(epoch from q.op_at - c.op_at)) < 4 * 86400
          and not exists (select 1 from app_private.cash_1c z where z.op_id = q.id and z.sent_at is not null)
        order by abs(extract(epoch from q.op_at - c.op_at)) limit 1;
        if ex is not null then
          update public.cash_ops q set onec_id = c.onec_id, onec_no = c.onec_no, onec_op = c.onec_op, contract_1c = c.contract_1c,
            onec = c.onec, onec_at = c.onec_at where q.id = ex;
          nl := nl + 1; continue;
        end if;
      end if;
      insert into public.cash_ops (desk_id, op_at, direction, amount, counterparty_id, counterparty_name, company_id, purpose,
        entered_by_name, kind, acc, onec_id, onec_no, onec_op, contract_1c, onec, onec_at)
      values (c.desk_id, c.op_at, c.direction, c.amount, c.counterparty_id, c.counterparty_name, c.company_id, c.purpose,
        c.entered_by_name, c.kind, c.acc, c.onec_id, c.onec_no, c.onec_op, c.contract_1c, c.onec, c.onec_at);
      nn := nn + 1;
    elsif (r.o).removed or coalesce(c.amount, 0) <= 0 then
      update public.cash_ops q set cancelled_at = coalesce(q.cancelled_at, now()), cancelled_by_name = 'Один-эс',
        cancel_reason = 'Удалён или распроведён в один-эс', onec_at = c.onec_at where q.id = ex;
      nx := nx + 1;
    elsif (select q2.auto from public.cash_ops q2 where q2.id = ex) then
      update public.cash_ops q set onec_no = c.onec_no, onec_op = c.onec_op, contract_1c = c.contract_1c, onec = c.onec, onec_at = c.onec_at where q.id = ex;
      nu := nu + 1;
    else
      update public.cash_ops q set op_at = c.op_at, amount = c.amount, counterparty_id = coalesce(c.counterparty_id, q.counterparty_id),
        counterparty_name = c.counterparty_name, company_id = c.company_id, purpose = c.purpose, kind = c.kind,
        onec_no = c.onec_no, onec_op = c.onec_op, contract_1c = c.contract_1c, onec = c.onec, onec_at = c.onec_at,
        cancelled_at = null, cancelled_by_name = null, cancel_reason = null
      where q.id = ex and q.direction = c.direction;
      nu := nu + 1;
    end if;
  end loop;
  perform set_config('app.no_audit', '', true);
  if nn + nu + nl + nx + na > 0 then
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, old_data, new_data)
    values (null, 'Один-эс', 'cash', 'cash_ops', null, 'import_1c', null,
      jsonb_build_object('note', format('Касса из один-эс: новых %s, изменено %s, привязано к банку %s, отменено %s', nn, nu, nl, nx) || case when na > 0 then format(', узнано своих перемещений %s', na) else '' end));
  end if;
  return jsonb_build_object('new', nn, 'changed', nu, 'linked', nl, 'cancelled', nx, 'adopted', na);
end $function$;

-- Передача сайта уже ушла в один-эс, а там набрали такую же вручную: вторую не вносим, её покажет «Лишнее в один-эс».
create or replace function app_private.cash_1c_twin(p_data jsonb, p_at timestamptz) returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from app_private.onec_cash_desks a, app_private.onec_cash_desks b, public.cash_ops q join public.cash_ops p on p.id = q.pair_id join app_private.cash_1c z on z.op_id = q.id and not z.linked
    where a.kassa_1c = p_data->>'Касса' and b.kassa_1c = p_data->>'КассаПолучатель' and q.kind = 'to_desk' and q.cancelled_at is null and q.desk_id = a.desk_id and p.desk_id = b.desk_id
      and q.amount = (p_data->>'СуммаДокумента')::numeric and q.op_at between p_at - interval '3 days' and p_at + interval '3 days') $f$;

/* ---------- взаиморасчёты ---------- */
create or replace function app_private.settle_apply() returns void language plpgsql security definer set search_path to '' as $f$
begin  -- документы во временной _sp: снять старые движения, поставить новые, пересчитать договоры
  insert into app_private.settle_dirty(contract)
  select distinct m.contract from app_private.settle_mov m join _sp s on m.doc = s.meta || ':' || s.id
  on conflict do nothing;
  delete from app_private.settle_mov m using _sp s where m.doc = s.meta || ':' || s.id;
  insert into app_private.settle_mov (doc, line, at, cp, contract, org, amt, ref)
  select s.meta || ':' || s.id, x.line, s.doc_at, coalesce(nullif(x.cp, ''), c.partner_1c), x.contract, s.org, x.amt, x.ref
    from _sp s cross join lateral app_private.settle_rows(s.meta, s.data) x
    left join public.onec_contracts c on c.code_1c = x.contract
   where not s.removed and coalesce((s.data->>'ПометкаУдаления')::boolean, false) = false and x.contract <> ''
     and not app_private.cash_1c_skip(s.meta, s.id, s.data, s.doc_at)
  on conflict (doc, line) do update set amt = app_private.settle_mov.amt + excluded.amt;
  insert into app_private.settle_dirty(contract)
  select distinct m.contract from app_private.settle_mov m join _sp s on m.doc = s.meta || ':' || s.id
  on conflict do nothing;
end $f$;

create or replace function app_private.settle_pull(lim integer default 20000)
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare st record; n int; last record;
begin
  select * into st from app_private.settle_state where id = 1 for update;
  create temp table if not exists _sp (meta text, id text, at timestamptz, removed boolean, doc_at timestamptz, data jsonb, org text) on commit drop;
  truncate _sp;
  insert into _sp
  select r.meta, r.id, r.at, r.removed, r.doc_at, r.data, split_part(r.data->>'Организация', ':', 2)
    from public.onec_raw r
   where r.kind = 'doc' and (r.at, r.meta || ':' || r.id) > (st.wm_at, st.wm_key)
     and r.meta = any(app_private.settle_metas())
   order by r.at, r.meta || ':' || r.id
   limit lim;
  get diagnostics n = row_count;
  if n = 0 then return 0; end if;
  perform app_private.settle_apply();
  select at, meta || ':' || id k into last from _sp order by at desc, meta || ':' || id desc limit 1;
  update app_private.settle_state set wm_at = last.at, wm_key = last.k where id = 1;
  return n;
end $function$;

-- пересчитать долги по кассовым документам один-эс: сменился день перехода кассы, документ связали с ордером сайта или приняли
create or replace function app_private.settle_recheck(p_kassa text, p_from timestamptz, p_ids text[]) returns int language plpgsql security definer set search_path to '' as $f$
declare n int;
begin
  perform 1 from app_private.settle_state where id = 1 for update;
  create temp table if not exists _sp (meta text, id text, at timestamptz, removed boolean, doc_at timestamptz, data jsonb, org text) on commit drop;
  truncate _sp;
  insert into _sp select r.meta, r.id, r.at, r.removed, r.doc_at, r.data, split_part(r.data->>'Организация', ':', 2) from public.onec_raw r, app_private.settle_state st
   where r.kind = 'doc' and r.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') and (r.at, r.meta || ':' || r.id) <= (st.wm_at, st.wm_key)
     and (r.id = any(p_ids) or (r.doc_at >= p_from and r.data->>'Касса' = p_kassa));
  get diagnostics n = row_count;
  if n > 0 then perform app_private.settle_apply(); end if;
  return n;
end $f$;

create or replace function app_private.cash_1c_switch() returns trigger language plpgsql security definer set search_path to '' as $f$
declare d date := least(old.till_date, new.till_date); r record;
begin
  if new.till_date is not distinct from old.till_date then return null; end if;
  perform app_private.settle_recheck(new.kassa_1c, d::timestamp at time zone 'Europe/Kyiv', '{}');
  for r in select id from public.cash_ops where desk_id = new.desk_id and onec_id is null and op_at >= (d::timestamp at time zone 'Europe/Kyiv') order by op_at, id loop perform app_private.cash_1c_touch(r.id); end loop;
  return null;
end $f$;
drop trigger if exists cash_1c_switch on app_private.onec_cash_desks;
create trigger cash_1c_switch after update of till_date on app_private.onec_cash_desks for each row execute function app_private.cash_1c_switch();

-- Документ, который закрыл долг, может быть ордером сайта: его номер, день и касса
create or replace function app_private.cash_1c_ref(p_doc text) returns table(id bigint, meta text, no text, op_at timestamptz, desk text, comment text) language sql stable security definer set search_path to '' as $f$
  select c.id, k.meta, case when c.direction = 'in' then 'ПКО ' else 'РКО ' end || coalesce(c.doc_no::text, 'банк'), c.op_at, d.name, nullif(c.purpose, '')
    from public.cash_ops c join public.cash_desks d on d.id = c.desk_id cross join lateral app_private.cash_1c_kind(c.kind) k
   where p_doc like 'Касса:%' and c.id = split_part(p_doc, ':', 2)::bigint $f$;

create or replace function app_private.settle_doc_info(d text)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('doc', x.other, 'kind', coalesce(s.meta, split_part(x.other, ':', 1)), 'no', coalesce(r.data->>'Номер', s.no, case when x.other like 'Остаток:%' then 'Долг на 01.01.2026' end),
      'at', coalesce(r.doc_at, s.op_at, timestamptz '2026-01-01 00:00 Europe/Kyiv'), 'amt', x.amt, 'how', x.how,
      'desk', coalesce(app_private.onec_ref_name(r.data->>'Касса'), s.desk), 'cash_id', coalesce(s.id, (select c.id from public.cash_ops c where c.onec_id = split_part(x.other, ':', 2) limit 1)))
      order by coalesce(r.doc_at, s.op_at) nulls first), '[]')
  from (select l.b other, l.amt, l.how from app_private.settle_link l where l.a = d
        union all select l.a, l.amt, l.how from app_private.settle_link l where l.b = d) x
  left join public.onec_raw r on r.meta = split_part(x.other, ':', 1) and r.id = split_part(x.other, ':', 2)
  left join lateral app_private.cash_1c_ref(x.other) s on true
$function$;

create or replace function app_private.onec_link_access(p_doc text)
 returns text
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare r public.onec_raw; mt text := split_part(p_doc, ':', 1);
begin
  if mt = 'Касса' then  -- ордер сайта
    return (select case when not app_private.co_ok_1c(k.org_1c) then 'none' when app_private.acc_view('cash.journal') and app_private.cash_ok(c.desk_id, c.company_id) then 'full' else 'row' end
      from public.cash_ops c left join public.onec_contracts k on k.code_1c = c.contract_1c where c.id = split_part(p_doc, ':', 2)::bigint);
  end if;
  select * into r from public.onec_raw where meta = mt and id = split_part(p_doc, ':', 2);
  -- документа нет в загрузке один-эс: проверить организацию нельзя — только владельцу
  if r.id is null then return case when app_private.is_owner() then 'full' else 'none' end; end if;
  if not app_private.co_ok_1c(split_part(r.data->>'Организация', ':', 2)) then return 'none'; end if;
  if mt in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер') then
    return case when app_private.acc_view('cash.journal') and exists (select 1 from public.cash_ops c where c.onec_id = r.id and app_private.cash_ok(c.desk_id, c.company_id))
      then 'full' else 'row' end;
  elsif mt like 'Документ.ПлатежноеПоручение%' or mt like 'Документ.ПлатежныйОрдер%' then
    return case when app_private.acc_view('bank.journal') then 'full' else 'row' end;
  elsif app_private.onec_doc_area(mt) is not null then
    return case when app_private.onec_raw_access(r.meta, r.data) = 'full' then 'full' else 'row' end;
  else
    return case when app_private.acc_view('ref.cps') then 'full' else 'row' end;
  end if;
end $function$;

create or replace function app_private.cp_settle__raw(p jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare cps text[];
begin
  if not app_private.acc_view('ref.cps') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select coalesce(array_agg(code_1c), '{}') into cps from public.onec_partners where counterparty_id = (p->>'cp')::bigint;
  return jsonb_build_object('acts', app_private.settle_acts(cps), 'contracts', (select coalesce(jsonb_agg(jsonb_build_object('contract', c.code_1c, 'name', c.name, 'code', c.code, 'kind', c.kind,
      'org', (select coalesce(nullif(o.our_name, ''), o.name) from public.onec_orgs o where o.code_1c = c.org_1c),
      'balance', s.bal, 'opening', op.amt, 'opening_act', op.act_no, 'opening_from', op.act_from, 'last', s.last,
      'open', (select coalesce(jsonb_agg(jsonb_build_object('doc', sd.doc, 'kind', coalesce(cr.meta, split_part(sd.doc, ':', 1)), 'id', split_part(sd.doc, ':', 2),
                 'no', coalesce(r.data->>'Номер', cr.no, case when sd.doc like 'Остаток:%' then 'Долг на 01.01.2026' end), 'at', sd.at, 'amt', sd.amt, 'open', sd.open,
                 'comment', coalesce(nullif(r.data->>'Комментарий', ''), cr.comment)) order by sd.at), '[]')
               from app_private.settle_doc sd left join public.onec_raw r on r.meta = split_part(sd.doc, ':', 1) and r.id = split_part(sd.doc, ':', 2)
               left join lateral app_private.cash_1c_ref(sd.doc) cr on true
               where sd.contract = c.code_1c and sd.open <> 0)) order by s.last desc nulls last), '[]')
    from public.onec_contracts c
    join lateral (select sum(m.amt) bal, max(m.at) last from app_private.settle_mov m where m.contract = c.code_1c) s on s.last is not null
    left join app_private.settle_opening op on op.contract = c.code_1c
    where c.partner_1c = any(cps) and app_private.co_ok_1c(c.org_1c)));
end $function$;

-- акт сверки: оплата ордером сайта называется как оплата наличными, с номером
do $$ declare f text; begin
  f := pg_get_functiondef('app_private.recon_doc_name(text)'::regprocedure);
  if position('''Касса''' in f) = 0 then execute replace(f, $q$when 'Документ.КорректировкаДолга'$q$, $q$when 'Касса' then 'Оплата (готівка)' when 'Документ.КорректировкаДолга'$q$); end if;
  f := pg_get_functiondef('app_private.recon_snap(bigint)'::regprocedure);
  if position('cash_1c_ref' in f) = 0 then execute replace(f, $q$'no', d.data->>'Номер'$q$, $q$'no', coalesce(d.data->>'Номер', (select z.no from app_private.cash_1c_ref(x.doc) z))$q$); end if;
  if position('cash_1c_ref' in pg_get_functiondef('app_private.recon_snap(bigint)'::regprocedure)) = 0 or position('''Касса''' in pg_get_functiondef('app_private.recon_doc_name(text)'::regprocedure)) = 0 then
    raise exception 'recon изменился, поправить вручную'; end if;
end $$;

/* ---------- обмен: один-эс спрашивает и отвечает ---------- */
-- Очередь простым текстом: «ключ=значение», документ между doc= и end=, в конце done=N. Вызывает только служебный ключ функции exchange-1c.
create or replace function app_private.cash_1c_val(t text) returns text language sql immutable set search_path to '' as $f$ select btrim(regexp_replace(coalesce(t, ''), '[\s]+', ' ', 'g')) $f$;

create or replace function public.exchange_cash_queue(p_base text default null, p_limit integer default 50) returns text language plpgsql security definer set search_path to '' as $f$
declare cfg app_private.cash_1c_cfg; r record; d jsonb; s text := ''; n int := 0; x record; bad int := 0;
begin
  select * into cfg from app_private.cash_1c_cfg where id = 1 for update;
  update app_private.cash_1c_cfg set asked_at = now() where id = 1;
  if not cfg.send then return 'off=1'; end if;
  if coalesce(cfg.base, '') = '' or cfg.base is distinct from app_private.cash_1c_val(p_base) then return 'base=no'; end if;
  perform app_private.cash_1c_adopt();
  for r in select z.*, o.cancelled_at, o.contract_1c, o.kind, o.amount from app_private.cash_1c z join public.cash_ops o on o.id = z.op_id
     where z.acked <> z.ver and (o.cancelled_at is null or z.sent_at is not null) order by o.op_at, o.id for update of z loop
    exit when n >= p_limit;
    if r.cancelled_at is not null then
      s := s || 'doc=' || r.uid || E'\nver=' || r.ver || E'\nmeta=' || (select k.meta from app_private.cash_1c_kind(r.kind) k) || E'\ndel=1\nend=\n';
    else
      if exists (select 1 from app_private.settle_dirty q where q.contract = r.contract_1c) then
        perform app_private.settle_contract(r.contract_1c); delete from app_private.settle_dirty where contract = r.contract_1c; end if;
      d := app_private.cash_1c_doc(r.op_id);
      if d ? 'err' then update app_private.cash_1c set err = d->>'err', err_info = null, err_ver = null where op_id = r.op_id; bad := bad + 1; continue; end if;
      s := s || 'doc=' || r.uid || E'\nver=' || r.ver || E'\ndel=0\n';
      for x in select key, value from jsonb_each_text(d->'f') order by key loop s := s || x.key || '=' || app_private.cash_1c_val(x.value) || E'\n'; end loop;
      for x in select e->>'sum' v, e->>'doc' doc from jsonb_array_elements(d->'lines') with ordinality t(e, i) order by i loop s := s || 'line=' || x.v || ' ' || x.doc || E'\n'; end loop;
      s := s || E'end=\n';
      if r.err is distinct from '1c' and r.err is not null then update app_private.cash_1c set err = null, err_info = null where op_id = r.op_id; end if;
    end if;
    update app_private.cash_1c set sent_at = coalesce(sent_at, now()) where op_id = r.op_id;
    n := n + 1;
  end loop;
  return s || 'done=' || n;
end $f$;

-- Ответ: по строке на документ «uid|ver|ok|номер» или «uid|ver|err|почему».
create or replace function public.exchange_cash_ack(p_text text) returns integer language plpgsql security definer set search_path to '' as $f$
declare l text; a text[]; n int := 0; v int;
begin
  foreach l in array string_to_array(replace(coalesce(p_text, ''), E'\r', ''), E'\n') loop
    a := string_to_array(btrim(l, E' \t\uFEFF'), '|');
    continue when coalesce(cardinality(a), 0) < 3 or a[2] !~ '^\d{1,9}$';
    if a[3] in ('ok', 'draft') then
      update app_private.cash_1c set draft = (a[3] = 'draft'), acked = least(greatest(acked, a[2]::int), ver), acked_at = now(), no_1c = coalesce(nullif(left(btrim(a[4]), 40), ''), no_1c),
        err = case when a[2]::int >= ver then null else err end, err_info = case when a[2]::int >= ver then null else err_info end, err_ver = null where uid = a[1];
    else
      update app_private.cash_1c set err = '1c', err_info = left(array_to_string(a[4:], ' '), 300), err_ver = a[2]::int where uid = a[1] and a[2]::int = ver and acked <> ver;
    end if;
    get diagnostics v = row_count; n := n + v;
  end loop;
  return n;
end $f$;
revoke all on function public.exchange_cash_queue(text, integer), public.exchange_cash_ack(text) from public, anon, authenticated;
grant execute on function public.exchange_cash_queue(text, integer), public.exchange_cash_ack(text) to service_role;

/* ---------- что видит человек ---------- */
create or replace function app_private.cash_1c_state(z app_private.cash_1c, o public.cash_ops) returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare r public.onec_raw; k text;
begin
  if z.acked = z.ver then
    select e.* into r from public.onec_raw e where e.meta = (select k1.meta from app_private.cash_1c_kind(o.kind) k1) and e.id = z.uid;
    if r.at <= z.acked_at or (z.seen_ver is not distinct from z.ver and z.seen_at is not distinct from r.at) then r := null; end if;
    if r.id is not null then
      if o.cancelled_at is null and r.removed then k := 'removed';
      elsif o.cancelled_at is not null and not r.removed then k := 'alive';
      elsif o.cancelled_at is null and (r.data->>'СуммаДокумента')::numeric is distinct from o.amount then k := 'sum'; end if;
    end if;
    return jsonb_strip_nulls(jsonb_build_object('st', case when k is not null then 'changed' when z.draft and r.id is null and z.seen_ver is distinct from z.ver and o.cancelled_at is null then 'draft' else 'ok' end, 'no', z.no_1c, 'at', z.acked_at, 'why', k, 'sum', case when k = 'sum' then (r.data->>'СуммаДокумента')::numeric end));
  end if;
  if o.cancelled_at is not null and z.sent_at is null then return null; end if;
  return jsonb_strip_nulls(jsonb_build_object('st', case when z.err is not null and (z.err <> '1c' or z.err_ver = z.ver) and o.cancelled_at is null or z.err = '1c' and z.err_ver = z.ver then 'bad' else 'wait' end,
    'no', z.no_1c, 'why', z.err, 'info', z.err_info, 'edit', case when z.acked > 0 then true end));
end $f$;

-- сошедшееся с один-эс запоминаем: дальше смотрим только новое и изменившееся, список не растёт вместе с кассой. Зовут загрузка из один-эс и сам список
create or replace function app_private.cash_1c_seen(p_limit int) returns void language sql security definer set search_path to '' as $f$
  update app_private.cash_1c z set seen_at = c.at, seen_ver = c.ver from (
    select x.op_id, x.ver, e.at from app_private.cash_1c x join public.onec_raw e on e.id = x.uid and e.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств')
     where x.acked = x.ver and e.at > x.acked_at and (x.seen_at is distinct from e.at or x.seen_ver is distinct from x.ver) order by e.at desc limit p_limit for update of x skip locked) c join public.cash_ops q on q.id = c.op_id
   where z.op_id = c.op_id and app_private.cash_1c_state(z, q)->>'st' = 'ok' $f$;

create or replace function app_private.cash_1c_fn(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $f$
declare act text := p->>'action'; o public.cash_ops; v text; org text; r record; day date; cfg app_private.cash_1c_cfg; bad jsonb; extra jsonb; w int; ids bigint[];
begin
  if not app_private.acc_view('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  select * into cfg from app_private.cash_1c_cfg where id = 1;

  if act = 'marks' then  -- отметки к строкам журнала
    return coalesce((select jsonb_object_agg(q.id, s.j || jsonb_strip_nulls(jsonb_build_object('shop', q.shop_1c))) from public.cash_ops q join app_private.cash_1c z on z.op_id = case when q.kind = 'from_desk' then q.pair_id else q.id end
      join public.cash_ops m on m.id = z.op_id cross join lateral (select app_private.cash_1c_state(z, m) j) s
      where q.id in (select x::bigint from jsonb_array_elements_text(case when jsonb_typeof(p->'ids') = 'array' then p->'ids' else '[]' end) x limit 3000) and app_private.cash_ok(q.desk_id, q.company_id) and s.j is not null), '{}');

  elsif act = 'refs' then  -- поля формы: договор и магазин
    day := coalesce(nullif(p->>'day', '')::date, app_private.kyiv_day(now()));
    if not app_private.cash_ok(nullif(p->>'desk', '')::uuid, nullif(p->>'company', '')::uuid) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    if app_private.desk_ledger((p->>'desk')::uuid, day) = '1c' then return jsonb_build_object('on', false, 'ledger', '1c'); end if;
    org := app_private.cash_1c_org((p->>'desk')::uuid, nullif(p->>'company', '')::uuid);
    return jsonb_build_object('on', true, 'in_1c', app_private.cash_1c_kassa((p->>'desk')::uuid) is not null,
      'def', app_private.cash_1c_contract(nullif(p->>'cp', '')::bigint, p->>'kind', org),
      'contracts', case when (select k.who from app_private.cash_1c_kind(p->>'kind') k) = 'contract' then coalesce((select jsonb_agg(jsonb_build_object('id', c.code_1c, 'code', c.code, 'name', c.name, 'kind', c.kind) order by c.last desc nulls last, c.name)
        from (select c.*, (select max(q.op_at) from public.cash_ops q where q.counterparty_id = pt.counterparty_id and coalesce(q.contract_1c, q.onec->'pays'->0->>'contract') = c.code_1c) last from public.onec_contracts c join public.onec_partners pt on pt.code_1c = c.partner_1c
               where pt.counterparty_id = nullif(p->>'cp', '')::bigint and not pt.deleted and not c.deleted and (org is null or c.org_1c = org)) c), '[]') end,
      'shops', case when p->>'kind' = 'retail' then app_private.cash_1c_options('shop') end);

  elsif act = 'options' then
    if p->>'kind' not in ('item', 'shop', 'person') then raise exception using errcode = '22023', message = 'bad_kind'; end if;
    return app_private.cash_1c_options(p->>'kind');

  elsif act = 'list' then
    perform app_private.cash_1c_recheck();
    perform app_private.cash_1c_seen(500);
    select coalesce(array_agg(z.op_id), '{}') into ids from app_private.cash_1c z where z.acked <> z.ver or exists (select 1 from public.onec_raw e where e.id = z.uid and e.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств') and e.at > z.acked_at and (z.seen_at is distinct from e.at or z.seen_ver is distinct from z.ver));
    select count(*) filter (where s.j->>'st' = 'wait'), coalesce(jsonb_agg(jsonb_build_object('op', q.id, 'desk_id', q.desk_id, 'no', q.doc_no, 'dir', q.direction, 'kind', q.kind, 'at', q.op_at, 'desk', d.name, 'name', q.counterparty_name, 'amount', q.amount,
        'cancelled', q.cancelled_at is not null, 'item', (select e.name_ru from public.expense_items e where e.id = q.item_id), 'purpose', q.purpose) || s.j order by q.op_at desc, q.id desc) filter (where s.j->>'st' in ('bad', 'changed')), '[]')
      into w, bad from app_private.cash_1c z join public.cash_ops q on q.id = z.op_id join public.cash_desks d on d.id = q.desk_id cross join lateral (select app_private.cash_1c_state(z, q) j) s
     where z.op_id = any(ids) and q.id = any(ids) and app_private.cash_ok(q.desk_id, q.company_id) and s.j is not null;
    -- набрали в один-эс вручную, хотя касса ведётся на сайте
    select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'no', e.data->>'Номер', 'at', e.doc_at, 'move', e.mv, 'dir', case when e.meta = 'Документ.ПриходныйКассовыйОрдер' then 'in' else 'out' end, 'desk', e.name,
        'name', case when e.mv then app_private.onec_ref_name(e.data->>'КассаПолучатель') else coalesce(app_private.onec_ref_name(e.data->>'Контрагент'), e.data->>'ПринятоОт', e.data->>'Выдать') end,
        'amount', (e.data->>'СуммаДокумента')::numeric,
        'same', (select jsonb_agg(jsonb_build_object('op', q.id, 'no', q.doc_no, 'dir', q.direction, 'at', q.op_at) order by abs(extract(epoch from q.op_at - e.doc_at))) from app_private.cash_1c z join public.cash_ops q on q.id = z.op_id
          where z.acked = 0 and (z.sent_at is null or z.err = '1c') and q.cancelled_at is null and q.amount = (e.data->>'СуммаДокумента')::numeric and app_private.cash_1c_kassa(q.desk_id) = e.data->>'Касса'
            and (select k.meta from app_private.cash_1c_kind(q.kind) k) = e.meta and app_private.cash_ok(q.desk_id, q.company_id))) order by e.doc_at desc), '[]') into extra
      from (select x.meta, x.id, x.data, x.doc_at, d.name, x.meta like '%Перемещение%' mv
             -- сначала дёшево: только документы после перехода первой кассы и ещё незнакомые сайту; права и зарплата проверяются уже у них (иначе список за год открывается десятки секунд)
             from (select r1.* from public.onec_raw r1 where r1.kind = 'doc' and not r1.removed and r1.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств')
                 and r1.doc_at >= (select min(k.till_date)::timestamp at time zone 'Europe/Kyiv' from app_private.onec_cash_desks k)
                 and not exists (select 1 from app_private.cash_1c z where z.uid = r1.id) and not exists (select 1 from public.cash_ops c where c.onec_id in (r1.id, r1.id || ':out', r1.id || ':in')) offset 0) x
             join app_private.onec_cash_desks m on m.kassa_1c = x.data->>'Касса' join public.cash_desks d on d.id = m.desk_id
             left join app_private.onec_cash_desks m2 on m2.kassa_1c = x.data->>'КассаПолучатель'
            where x.doc_at >= (least(m.till_date, m2.till_date)::timestamp at time zone 'Europe/Kyiv') and not app_private.cash_1c_salary(x.meta, x.data)
              and (x.meta like '%Перемещение%' or x.doc_at >= (m.till_date::timestamp at time zone 'Europe/Kyiv')) and (app_private.desk_ok(m.desk_id) or app_private.desk_ok(m2.desk_id))
              and app_private.co_ok_1c(split_part(coalesce(x.data->>'Организация', x.data->>'ОрганизацияОтправитель'), ':', 2))
              and not exists (select 1 from app_private.cash_1c_map t where t.kind = 'take' and t.src = x.id)
            order by x.doc_at desc limit 200) e;
    return jsonb_build_object('send', cfg.send, 'base', cfg.base, 'asked', cfg.asked_at, 'owner', app_private.is_owner(), 'edit', app_private.acc_edit('cash.journal'), 'wait', coalesce(w, 0), 'rows', bad, 'extra', extra);

  elsif act = 'cfg' then
    if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    if (p->>'send')::boolean and app_private.cash_1c_val(p->>'base') = '' then raise exception using errcode = '22023', message = 'need_base'; end if;
    update app_private.cash_1c_cfg set send = (p->>'send')::boolean, base = coalesce(nullif(app_private.cash_1c_val(p->>'base'), ''), base) where id = 1;
    insert into public.audit_log (user_id, user_name, section, tbl, row_id, action, old_data, new_data) values (auth.uid(), app_private.my_name(), 'cash', 'cash_ops', null, 'update', jsonb_build_object('send', cfg.send),
      jsonb_build_object('send', (p->>'send')::boolean, 'note', case when (p->>'send')::boolean then 'Отправка кассовых ордеров в один-эс включена' else 'Отправка кассовых ордеров в один-эс выключена' end));
    return jsonb_build_object('ok', true);
  end if;

  if not app_private.acc_edit('cash.journal') then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if act in ('map', 'link', 'again') then
    select q.* into o from public.cash_ops q join app_private.cash_1c z on z.op_id = q.id where q.id = nullif(p->>'op', '')::bigint;
    if o.id is null then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not app_private.cash_ok(o.desk_id, o.company_id) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  end if;

  if act = 'map' then  -- один раз показали, что чему соответствует, дальше само
    v := case p->>'kind' when 'item' then o.item_id::text when 'person' then app_private.cash_1c_person_key(o) when 'shop' then o.counterparty_id::text end;
    if not exists (select 1 from jsonb_array_elements(app_private.cash_1c_options(p->>'kind')) e where e->>'id' = p->>'dst') then raise exception using errcode = '22023', message = 'bad_choice'; end if;
    if p->>'kind' = 'shop' and v is null then update public.cash_ops set shop_1c = p->>'dst' where id = o.id;
    elsif v is null then raise exception using errcode = '22023', message = 'no_source';
    else
      insert into app_private.cash_1c_map(kind, src, dst, by_name) values (p->>'kind', v, p->>'dst', app_private.my_name()) on conflict (kind, src) do update set dst = excluded.dst, by_name = excluded.by_name, at = now();
    end if;
    perform app_private.cash_1c_recheck();
  elsif act = 'again' then
    update app_private.cash_1c set ver = ver + 1, err = null, err_info = null, err_ver = null where op_id = o.id;
    perform app_private.cash_1c_recheck();
  elsif act in ('link', 'take') then
    select * into r from public.onec_raw x where x.id = p->>'doc' and x.kind = 'doc' and not x.removed and x.meta in ('Документ.ПриходныйКассовыйОрдер', 'Документ.РасходныйКассовыйОрдер', 'Документ.ВнутреннееПеремещениеНаличныхДенежныхСредств');
    if r.id is null then raise exception using errcode = '22023', message = 'not_found'; end if;
    if not exists (select 1 from app_private.onec_cash_desks m where m.kassa_1c in (r.data->>'Касса', r.data->>'КассаПолучатель') and app_private.desk_ok(m.desk_id))
      or not app_private.co_ok_1c(split_part(coalesce(r.data->>'Организация', r.data->>'ОрганизацияОтправитель'), ':', 2)) then raise exception using errcode = '42501', message = 'not_allowed'; end if;
    if exists (select 1 from app_private.cash_1c z where z.uid = r.id) or exists (select 1 from public.cash_ops c where c.onec_id in (r.id, r.id || ':out', r.id || ':in')) then raise exception using errcode = '22023', message = 'taken'; end if;
    if act = 'link' then  -- «это тот же ордер»: дальше у них один ключ
      if r.meta <> (select k.meta from app_private.cash_1c_kind(o.kind) k) or (r.data->>'СуммаДокумента')::numeric <> o.amount or r.data->>'Касса' is distinct from app_private.cash_1c_kassa(o.desk_id) then raise exception using errcode = '22023', message = 'not_same'; end if;
      update app_private.cash_1c z set uid = r.id, linked = true, acked = ver, err = null, err_info = null, err_ver = null, no_1c = r.data->>'Номер', sent_at = now(), acked_at = greatest(now(), r.at)
        where op_id = o.id and z.acked = 0 and not (z.sent_at is not null and z.err is distinct from '1c');
      if not found then raise exception using errcode = '22023', message = 'already_sent'; end if;
    else
      insert into app_private.cash_1c_map(kind, src, dst, by_name) values ('take', r.id, '1', app_private.my_name()) on conflict do nothing;
      perform app_private.onec_cash_sync(3000);
    end if;
    perform app_private.settle_recheck(null, null, array[r.id]);
  else raise exception using errcode = '22023', message = 'bad_action';
  end if;
  return jsonb_build_object('ok', true);
end $f$;

-- неотправленные с ошибкой проверить ещё раз: договор, статья или человек могли появиться
create or replace function app_private.cash_1c_recheck() returns void language sql security definer set search_path to '' as $f$
  update app_private.cash_1c z set err = d.e, err_info = null, err_ver = null
    from (select x.op_id, app_private.cash_1c_doc(x.op_id)->>'err' e from app_private.cash_1c x join public.cash_ops q on q.id = x.op_id
           where x.acked <> x.ver and q.cancelled_at is null and (x.err is null or x.err <> '1c')) d
   where d.op_id = z.op_id and z.err is distinct from d.e $f$;

create or replace function app_private.cash_1c_options(p_kind text) returns jsonb language sql stable security definer set search_path to '' as $f$
  select coalesce(case p_kind
    when 'item' then (select jsonb_agg(jsonb_build_object('id', r.meta || ':' || r.id, 'code', r.data->>'Код', 'name', r.data->>'Наименование') order by r.data->>'Наименование') from public.onec_raw r
      where r.meta = 'Справочник.СтатьиДвиженияДенежныхСредств' and not r.removed and not coalesce((r.data->>'ЭтоГруппа')::boolean, false) and not coalesce((r.data->>'ПометкаУдаления')::boolean, false))
    when 'shop' then (select jsonb_agg(jsonb_build_object('id', h.code_1c, 'code', h.no, 'name', h.name) order by h.name) from public.onec_warehouses h where not h.deleted)
    when 'person' then (select jsonb_agg(jsonb_build_object('id', h.code_1c, 'code', h.code, 'name', h.name) order by h.name) from public.onec_persons h where not h.deleted and not h.is_group) end, '[]') $f$;

create or replace function public.cash_1c(p jsonb) returns jsonb language sql security definer set search_path to '' as $f$ select app_private.out_mask(app_private.cash_1c_fn(p)) $f$;

do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app_private' and (p.proname like 'cash\_1c%' or p.proname in ('cash_transfer_save_1c', 'settle_apply', 'settle_recheck', 'kyiv_day')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f); end loop;
end $$;
revoke all on function public.cash_1c(jsonb), app_private.cash_transfer_save_1c(jsonb) from public, anon;
grant execute on function public.cash_1c(jsonb), app_private.cash_transfer_save_1c(jsonb) to authenticated;

commit;
