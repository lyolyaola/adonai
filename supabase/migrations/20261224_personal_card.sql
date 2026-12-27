-- PERSONAL-BANK-001: рабочие расходы, оплаченные личной картой. Видит и меняет только владелец.
-- Выписка разбирается в браузере; сюда приходят только отмеченные рабочие операции. Полная выписка, остаток, номер карты и личные покупки в базу не попадают.
-- Операция не создаёт документ и проводку: это управленческая привязка (организация, подразделение, статья). Если оплата уже есть в один-эс, хранится связь, второй расход не считается.
-- Таблица без прав для ролей сайта: доступ только через функции ниже, каждая первой строкой проверяет владельца. В общий «Журнал регистрации» ничего не пишется.
-- Организация-заглушка «МК» (код из нулей) не меняется и для выбора не предлагается.
-- Откат: supabase/ops/personal_card/rollback.sql.

create table if not exists app_private.pcard_ops (
  id bigint generated always as identity primary key,
  key text not null unique check (key ~ '^[0-9a-f]{64}$'),
  card text not null,                                   -- счёт карты в один-эс: «Справочник.БанковскиеСчета:<ид>»
  at timestamp not null,                                -- время операции по выписке, местное
  dir text not null check (dir in ('out', 'in')),
  kind text not null,
  amount numeric(14, 2) not null check (amount > 0),    -- только рабочая часть
  part boolean not null default false,                  -- в чеке была и личная часть (её сумма не хранится)
  title text not null default '',
  company_id uuid references public.bank_companies(id),
  dept text,                                            -- «Справочник.Подразделения:<ид>»
  item_id smallint references public.expense_items(id),
  note text not null default '',
  doc text,                                             -- документ один-эс, где оплата уже отражена
  doc_auto boolean not null default false,
  not_docs text[] not null default '{}',                -- владелец сказал: это другая оплата
  refund_of bigint references app_private.pcard_ops(id),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  check ((dir = 'out' and kind in ('expense', 'transfer')) or (dir = 'in' and kind in ('refund', 'transfer')))
);
create index if not exists pcard_ops_at on app_private.pcard_ops (at);
create index if not exists pcard_ops_doc on app_private.pcard_ops (doc) where doc is not null;
create index if not exists pcard_ops_refund on app_private.pcard_ops (refund_of) where refund_of is not null;
create table if not exists app_private.pcard_state (id int primary key default 1 check (id = 1), salt text not null);
insert into app_private.pcard_state (salt) values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) on conflict (id) do nothing;
-- платёжки по счёту: без индекса год по картам читался 3,6 с (45 тысяч платёжек), предел запроса сайта 8 с
create index if not exists onec_raw_pay_acc on public.onec_raw ((data->>'СчетОрганизации'), doc_at)
  where kind = 'doc' and meta in ('Документ.ПлатежноеПоручениеИсходящее', 'Документ.ПлатежноеПоручениеВходящее', 'Документ.ПлатежныйОрдерСписаниеДенежныхСредств');
alter table app_private.pcard_ops enable row level security;
alter table app_private.pcard_state enable row level security;
revoke all on app_private.pcard_ops, app_private.pcard_state from public, anon, authenticated;

-- длинные номера (карта, счёт, телефон, код) в названии не хранятся; браузер режет их так же до отправки
create or replace function app_private.pcard_clean(t text, n int) returns text language sql immutable set search_path to '' as $$
  select left(btrim(regexp_replace(regexp_replace(coalesce(t, ''), '(UA)?[0-9][0-9*•xXхХ -]{5,}[0-9]', '…', 'g'), '\s+', ' ', 'g')), n) $$;

create or replace function app_private.pcard_num(t text) returns numeric language sql immutable set search_path to '' as $$
  select case when t ~ '^-?[0-9]+([.][0-9]+)?$' then t::numeric end $$;

-- карточные счета в один-эс: счёт нашей организации (не контрагента) с «карта» в названии
create or replace function app_private.pcard_cards() returns table (ref text, name text) language sql stable security definer set search_path to '' as $$
  select r.meta || ':' || r.id, r.data->>'Наименование' from public.onec_raw r
  where r.meta = 'Справочник.БанковскиеСчета' and not coalesce(r.removed, false) and coalesce(r.data->>'ПометкаУдаления', 'false') <> 'true'
    and r.data->>'Владелец' like 'Справочник.Организации:%' and r.data->>'Наименование' ~ '(^|[^А-Яа-яЁёA-Za-z])[Кк][Аа][Рр][Тт]' $$;

-- документ проведён и не удалён
create or replace function app_private.pcard_live(r public.onec_raw) returns boolean language sql immutable set search_path to '' as $$
  select r.id is not null and not coalesce(r.removed, false) and coalesce(r.data->>'ПометкаУдаления', 'false') <> 'true' and coalesce(r.data->>'Проведен', 'false') = 'true' $$;

-- платёжки один-эс по карточным счетам за период; op — вид операции один-эс, covered — сколько уже закрыто привязанными операциями
create or replace function app_private.pcard_docs(p_from date, p_to date) returns table (doc text, card text, day date, dir text, amt numeric, no text, cp text, dept text, transfer boolean, op text, covered numeric)
  language sql stable security definer set search_path to '' as $$
  select r.meta || ':' || r.id, c.ref, left(r.data->>'Дата', 10)::date, case when r.meta = 'Документ.ПлатежноеПоручениеВходящее' then 'in' else 'out' end,
         app_private.pcard_num(r.data->>'СуммаДокумента'), r.data->>'Номер', app_private.onec_ref_name(r.data->>'Контрагент'), app_private.onec_ref(r.data->>'Подразделение'),
         coalesce(r.data->>'ВидОперации', '') like '%ПереводНаДругойСчет', regexp_replace(coalesce(r.data->>'ВидОперации', ''), '^.*[:.]', ''),
         coalesce((select sum(o.amount) from app_private.pcard_ops o where o.doc = r.meta || ':' || r.id), 0)
  from app_private.pcard_cards() c
  -- по одному счёту за раз и с offset 0: иначе база перебирает все платёжки года (7,7 с вместо 0,1 с)
  cross join lateral (select x.* from public.onec_raw x where x.kind = 'doc' and x.meta in ('Документ.ПлатежноеПоручениеИсходящее', 'Документ.ПлатежноеПоручениеВходящее', 'Документ.ПлатежныйОрдерСписаниеДенежныхСредств')
    and x.data->>'СчетОрганизации' = c.ref
    and x.doc_at >= (p_from - 1)::timestamp at time zone 'Europe/Kyiv' and x.doc_at < (p_to + 2)::timestamp at time zone 'Europe/Kyiv' and app_private.pcard_live(x) offset 0) r
  where left(r.data->>'Дата', 10) between p_from::text and p_to::text and app_private.pcard_num(r.data->>'СуммаДокумента') > 0 $$;

-- документ один-эс пришёл позже операции: точное совпадение карты, дня, направления и суммы связывается само (один к одному)
create or replace function app_private.pcard_relink(p_from date, p_to date) returns void language sql security definer set search_path to '' as $$
  with o as (select id, card, dir, amount, at::date d, not_docs, row_number() over (partition by card, dir, amount, at::date order by at, id) rn
               from app_private.pcard_ops where doc is null and at >= p_from and at < p_to + 1),
       f as (select *, row_number() over (partition by card, dir, amt, day order by no, doc) rn from app_private.pcard_docs(p_from, p_to) where covered = 0)
  update app_private.pcard_ops u set doc = f.doc, doc_auto = true, dept = coalesce(u.dept, f.dept), kind = case when f.transfer then 'transfer' else u.kind end, updated_at = now()
    from o join f on f.card = o.card and f.dir = o.dir and f.amt = o.amount and f.day = o.d and f.rn = o.rn
   where u.id = o.id and f.doc <> all (o.not_docs) $$;

create or replace function public.pcard_open(p jsonb default '{}') returns jsonb language plpgsql security definer set search_path to '' as $$
declare f date := nullif(p->>'from', '')::date; t date := nullif(p->>'to', '')::date;
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  f := coalesce(f, date '2026-01-01'); t := coalesce(t, (now() at time zone 'Europe/Kyiv')::date);
  if t < f or t - f > 1100 then raise exception using errcode = '22023', message = 'bad_period'; end if;
  perform pg_advisory_xact_lock(hashtext('pcard'));
  perform app_private.pcard_relink(f, t);
  return jsonb_build_object(
    'salt', (select salt from app_private.pcard_state),
    'cards', (select coalesce(jsonb_agg(jsonb_build_object('ref', c.ref, 'name', c.name) order by c.name), '[]') from app_private.pcard_cards() c),
    'cos', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name), '[]') from public.bank_companies c where c.tax_id !~ '^0+$'),
    -- организация по умолчанию: ФОП самого владельца (вход → физлицо → тот же код); связи нет — пусто, ничего не угадывается
    'def_co', (select c.id from public.app_users u join public.persons h on h.id = u.person_id join public.bank_companies c on c.tax_id = h.tax_id and c.tax_id !~ '^0+$' where u.user_id = auth.uid() limit 1),
    'depts', (select coalesce(jsonb_agg(jsonb_build_object('id', r.meta || ':' || r.id, 'name', r.data->>'Наименование') order by r.data->>'Наименование'), '[]') from public.onec_raw r
               where r.meta = 'Справочник.Подразделения' and not coalesce(r.removed, false) and coalesce(r.data->>'ПометкаУдаления', 'false') <> 'true'),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name_ru) order by i.sort, i.id), '[]') from public.expense_items i where i.active),
    -- документы берутся с запасом в 3 дня: в один-эс оплату часто вносят другим днём
    'docs', (select coalesce(jsonb_agg(to_jsonb(d) order by d.day, d.no), '[]') from app_private.pcard_docs(f - 3, t + 3) d),
    'rules', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (select distinct on (lower(o.title)) o.title t, o.dept, o.item_id item from app_private.pcard_ops o
               where o.kind = 'expense' and o.title <> '' order by lower(o.title), o.at desc) x),
    'ops', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'key', o.key, 'card', o.card, 'at', o.at, 'dir', o.dir, 'kind', o.kind, 'amount', o.amount, 'part', o.part, 'title', o.title,
                'co', o.company_id, 'dept', o.dept, 'item', o.item_id, 'note', o.note, 'refund_of', o.refund_of, 'not_docs', o.not_docs, 'doc_auto', o.doc_auto,
                'doc', case when o.doc is null then null else jsonb_build_object('doc', o.doc, 'no', r.data->>'Номер', 'day', left(r.data->>'Дата', 10), 'amt', app_private.pcard_num(r.data->>'СуммаДокумента'),
                         'cp', app_private.onec_ref_name(r.data->>'Контрагент'), 'live', coalesce(app_private.pcard_live(r), false)) end) order by o.at desc, o.id desc), '[]')
              from app_private.pcard_ops o left join public.onec_raw r on r.meta = split_part(o.doc, ':', 1) and r.id = split_part(o.doc, ':', 2)
              where o.at >= f and o.at < t + 1));
end $$;

-- проверка справочников для организации, подразделения и статьи
create or replace function app_private.pcard_refs(p_co uuid, p_dept text, p_item smallint) returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if p_co is not null and not exists (select 1 from public.bank_companies c where c.id = p_co and c.tax_id !~ '^0+$') then raise exception using errcode = '22023', message = 'bad_company'; end if;
  if p_dept is not null and not exists (select 1 from public.onec_raw r where r.meta = 'Справочник.Подразделения' and r.meta || ':' || r.id = p_dept and not coalesce(r.removed, false)) then raise exception using errcode = '22023', message = 'bad_dept'; end if;
  if p_item is not null and not exists (select 1 from public.expense_items i where i.id = p_item and i.active) then raise exception using errcode = '22023', message = 'bad_item'; end if;
end $$;

-- документ один-эс подходит операции: та же карта и направление, проведён, в нём хватает суммы; возвращает подразделение и признак перевода
create or replace function app_private.pcard_take(p_doc text, p_card text, p_dir text, p_amt numeric, p_self bigint, out ok boolean, out dept text, out transfer boolean) language plpgsql stable security definer set search_path to '' as $$
declare r public.onec_raw; used numeric;
begin
  ok := false;
  select * into r from public.onec_raw x where x.meta = split_part(p_doc, ':', 1) and x.id = split_part(p_doc, ':', 2);
  if not coalesce(app_private.pcard_live(r), false) or r.data->>'СчетОрганизации' is distinct from p_card
     or (case r.meta when 'Документ.ПлатежноеПоручениеВходящее' then 'in' when 'Документ.ПлатежноеПоручениеИсходящее' then 'out' when 'Документ.ПлатежныйОрдерСписаниеДенежныхСредств' then 'out' end) is distinct from p_dir then return; end if;
  select coalesce(sum(o.amount), 0) into used from app_private.pcard_ops o where o.doc = p_doc and o.id is distinct from p_self;
  ok := used + p_amt <= coalesce(app_private.pcard_num(r.data->>'СуммаДокумента'), 0);
  dept := app_private.onec_ref(r.data->>'Подразделение'); transfer := coalesce(r.data->>'ВидОперации', '') like '%ПереводНаДругойСчет';
end $$;

-- похожие оплаты, уже отражённые в один-эс или внесённые раньше
create or replace function app_private.pcard_similar(p_card text, p_dir text, p_kind text, p_amt numeric, p_day date, p_title text) returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.w, abs(x.day - p_day), x.no), '[]') from (
    select 1 w, 'card' why, d.doc, d.no, d.day, d.amt, d.cp from app_private.pcard_docs(p_day - 3, p_day + 3) d where d.card = p_card and d.dir = p_dir and d.amt = p_amt and d.covered = 0
    union all
    select 2, 'saved', 'op:' || o.id, null, o.at::date, o.amount, o.title from app_private.pcard_ops o where o.dir = p_dir and o.amount = p_amt and o.at::date = p_day and lower(o.title) = lower(p_title)
    union all
    select * from (select 3, 'other', r.meta || ':' || r.id, r.data->>'Номер', left(r.data->>'Дата', 10)::date d, p_amt, coalesce(app_private.onec_ref_name(r.data->>'Контрагент'), app_private.onec_ref_name(r.data->>'ФизЛицо'))
      from public.onec_raw r where p_kind = 'expense' and r.kind = 'doc' and r.meta in ('Документ.ПлатежноеПоручениеИсходящее', 'Документ.ПлатежныйОрдерСписаниеДенежныхСредств', 'Документ.РасходныйКассовыйОрдер', 'Документ.АвансовыйОтчет')
       and r.doc_at >= (p_day - 3)::timestamp at time zone 'Europe/Kyiv' and r.doc_at < (p_day + 4)::timestamp at time zone 'Europe/Kyiv'
       and app_private.pcard_num(r.data->>'СуммаДокумента') = p_amt and app_private.pcard_live(r)
       and coalesce(r.data->>'СчетОрганизации', '') not in (select c.ref from app_private.pcard_cards() c)
       and (r.meta <> 'Документ.ПлатежныйОрдерСписаниеДенежныхСредств' or coalesce(r.data->>'ВидОперации', '') like '%ОплатаПоставщику')
      order by abs(left(r.data->>'Дата', 10)::date - p_day), r.id limit 3) z) x $$;

create or replace function public.pcard_save(p jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare e jsonb; v_key text; v_at timestamp; v_dir text; v_kind text; v_amt numeric; v_title text; v_note text; v_card text; v_co uuid; v_dept text; v_item smallint; v_doc text; v_ref bigint; v_ok boolean; v_not text[];
  tk record; b app_private.pcard_ops; sim jsonb; n_saved int := 0; n_rep int := 0; ask jsonb := '[]'; done jsonb := '[]';
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if jsonb_typeof(p->'ops') is distinct from 'array' or jsonb_array_length(p->'ops') > 500 then raise exception using errcode = '22023', message = 'bad_ops'; end if;
  perform pg_advisory_xact_lock(hashtext('pcard'));
  for e in select x from jsonb_array_elements(p->'ops') x loop
    v_key := e->>'key'; v_at := (e->>'at')::timestamp; v_dir := e->>'dir'; v_kind := e->>'kind'; v_amt := app_private.pcard_num(e->>'amount'); v_card := e->>'card';
    v_title := app_private.pcard_clean(e->>'title', 120); v_note := app_private.pcard_clean(e->>'note', 200);
    v_co := nullif(e->>'co', '')::uuid; v_dept := nullif(e->>'dept', ''); v_item := nullif(e->>'item', '')::smallint; v_doc := nullif(e->>'doc', ''); v_ref := nullif(e->>'refund_of', '')::bigint; v_ok := coalesce((e->>'confirm')::boolean, false);
    if v_key is null or v_key !~ '^[0-9a-f]{64}$' or v_at is null or v_at < '2020-01-01' or v_at > (now() at time zone 'Europe/Kyiv') + interval '1 day' or v_amt is null or v_amt <= 0 or v_amt >= 1e10 or v_amt <> round(v_amt, 2)
       or not coalesce((v_dir = 'out' and v_kind in ('expense', 'transfer')) or (v_dir = 'in' and v_kind in ('refund', 'transfer')), false)
       or not exists (select 1 from app_private.pcard_cards() c where c.ref = v_card) then raise exception using errcode = '22023', message = 'bad_op'; end if;
    if exists (select 1 from app_private.pcard_ops o where o.key = v_key) then n_rep := n_rep + 1; done := done || to_jsonb(v_key); continue; end if;
    perform app_private.pcard_refs(v_co, v_dept, v_item);
    v_not := '{}';
    if v_doc is not null then
      select * into tk from app_private.pcard_take(v_doc, v_card, v_dir, v_amt, null);
      if not tk.ok then ask := ask || jsonb_build_object('key', v_key, 'why', 'doc_busy', 'list', '[]'::jsonb); continue; end if;
      v_dept := coalesce(v_dept, tk.dept); if tk.transfer then v_kind := 'transfer'; end if;
    end if;
    sim := case when v_doc is null then app_private.pcard_similar(v_card, v_dir, v_kind, v_amt, v_at::date, v_title) else '[]' end;
    if v_ok then select coalesce(array_agg(s->>'doc') filter (where s->>'why' = 'card'), '{}') into v_not from jsonb_array_elements(sim) s;
    elsif sim <> '[]' then ask := ask || jsonb_build_object('key', v_key, 'why', 'similar', 'list', sim); continue; end if;
    -- возврат уменьшает расход той покупки, к которой относится; возврат личной покупки в учёт не идёт
    if v_kind = 'refund' then
      if v_ref is null then
        select o.id into v_ref from app_private.pcard_ops o where o.kind = 'expense' and o.card = v_card and o.at <= v_at and lower(o.title) = lower(v_title) and v_title <> ''
           and o.amount - coalesce((select sum(z.amount) from app_private.pcard_ops z where z.refund_of = o.id), 0) >= v_amt order by (o.amount = v_amt) desc, o.at desc limit 1;
      end if;
      if v_ref is not null then
        select * into b from app_private.pcard_ops o where o.id = v_ref;
        if b.id is null or b.kind <> 'expense' or b.amount - coalesce((select sum(z.amount) from app_private.pcard_ops z where z.refund_of = b.id), 0) < v_amt then raise exception using errcode = '22023', message = 'bad_refund'; end if;
        v_co := coalesce(v_co, b.company_id); v_dept := coalesce(v_dept, b.dept); v_item := coalesce(v_item, b.item_id);
      elsif v_doc is null and not v_ok then ask := ask || jsonb_build_object('key', v_key, 'why', 'no_purchase', 'list', '[]'::jsonb); continue; end if;
    end if;
    if v_kind <> 'transfer' and v_doc is null and v_ref is null and (v_co is null or v_item is null) then raise exception using errcode = '22023', message = 'need_refs'; end if;
    if v_kind = 'expense' and v_doc is null and v_title = '' and v_note = '' then raise exception using errcode = '22023', message = 'need_note'; end if;
    insert into app_private.pcard_ops (key, card, at, dir, kind, amount, part, title, company_id, dept, item_id, note, doc, not_docs, refund_of, created_by)
      values (v_key, v_card, v_at, v_dir, v_kind, v_amt, coalesce((e->>'part')::boolean, false), v_title, v_co, v_dept, v_item, v_note, v_doc, v_not, v_ref, auth.uid());
    n_saved := n_saved + 1; done := done || to_jsonb(v_key);
  end loop;
  return jsonb_build_object('saved', n_saved, 'repeats', n_rep, 'done', done, 'ask', ask);
end $$;

create or replace function public.pcard_set(p jsonb) returns void language plpgsql security definer set search_path to '' as $$
declare o app_private.pcard_ops; tk record; v_doc text;
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  perform pg_advisory_xact_lock(hashtext('pcard'));
  select * into o from app_private.pcard_ops x where x.id = (p->>'id')::bigint;
  if o.id is null then raise exception using errcode = 'P0002', message = 'not_found'; end if;
  if p ? 'co' then o.company_id := nullif(p->>'co', '')::uuid; end if;
  if p ? 'dept' then o.dept := nullif(p->>'dept', ''); end if;
  if p ? 'item' then o.item_id := nullif(p->>'item', '')::smallint; end if;
  if p ? 'note' then o.note := app_private.pcard_clean(p->>'note', 200); end if;
  if p ? 'doc' then
    v_doc := nullif(p->>'doc', '');
    if v_doc is null then o.not_docs := case when o.doc is null or o.doc = any (o.not_docs) then o.not_docs else o.not_docs || o.doc end;
    else
      select * into tk from app_private.pcard_take(v_doc, o.card, o.dir, o.amount, o.id);
      if not tk.ok then raise exception using errcode = '22023', message = 'doc_busy'; end if;
      o.not_docs := array_remove(o.not_docs, v_doc); o.dept := coalesce(o.dept, tk.dept); if tk.transfer then o.kind := 'transfer'; end if;
    end if;
    o.doc := v_doc; o.doc_auto := false;
  end if;
  perform app_private.pcard_refs(o.company_id, o.dept, o.item_id);
  if o.kind <> 'transfer' and o.doc is null and o.refund_of is null and (o.company_id is null or o.item_id is null) then raise exception using errcode = '22023', message = 'need_refs'; end if;
  update app_private.pcard_ops x set company_id = o.company_id, dept = o.dept, item_id = o.item_id, note = o.note, doc = o.doc, doc_auto = o.doc_auto, not_docs = o.not_docs, kind = o.kind, updated_at = now() where x.id = o.id;
end $$;

-- ошибочно отмеченная личная покупка удаляется совсем
create or replace function public.pcard_del(p jsonb) returns void language plpgsql security definer set search_path to '' as $$
begin
  if not app_private.is_owner() then raise exception using errcode = '42501', message = 'not_allowed'; end if;
  perform pg_advisory_xact_lock(hashtext('pcard'));
  if exists (select 1 from app_private.pcard_ops o where o.refund_of = (p->>'id')::bigint) then raise exception using errcode = '22023', message = 'has_refund'; end if;
  delete from app_private.pcard_ops o where o.id = (p->>'id')::bigint;
  if not found then raise exception using errcode = 'P0002', message = 'not_found'; end if;
end $$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'app_private') and p.proname like 'pcard\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
grant execute on function public.pcard_open(jsonb), public.pcard_save(jsonb), public.pcard_set(jsonb), public.pcard_del(jsonb) to authenticated;
