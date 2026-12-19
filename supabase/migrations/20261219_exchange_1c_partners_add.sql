-- Оля 19.12 («Да, конечно»): контрагентов из один-эс, которых нет на Адонае, добавить.
-- Без кода ЕДРПОУ/ИПН — сначала свести по названию (если у нас ровно один такой), остальных добавить новыми, без дублей.
-- Помеченных на удаление в один-эс не добавляем. Повторяется при каждой отправке из один-эс.
create or replace function app_private.cp_name_key(p text) returns text
language sql immutable set search_path to '' as $$
  select nullif(btrim(regexp_replace(lower(regexp_replace(coalesce(p,''), '[«»"“”„''’ʼ`]', '', 'g')), '\s+', ' ', 'g')), '')
$$;

create or replace function app_private.exchange_1c_partners_link() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare n_name int := 0; n_new_code int := 0; n_new_name int := 0;
begin
  -- 1. По коду.
  update public.onec_partners o set counterparty_id = c.id from public.counterparties c
    where o.tax_key is not null and c.code = o.tax_key and o.counterparty_id is distinct from c.id;
  -- 2. Без кода — по названию, если у нас ровно один контрагент с таким названием (основное или другое из names).
  with ours as (
      select c.id, app_private.cp_name_key(x) k from public.counterparties c cross join lateral unnest(array[c.name] || c.names) x),
    uniq as (select k, min(id) id from ours where k is not null group by k having count(distinct id) = 1)
  update public.onec_partners o set counterparty_id = u.id from uniq u
    where o.counterparty_id is null and o.tax_key is null and not o.deleted and app_private.cp_name_key(o.name) = u.k;
  get diagnostics n_name = row_count;
  -- 3. Новые с кодом: один контрагент на код.
  with g as (
      select o.tax_key, (array_agg(o.name order by o.code_1c))[1] name,
        bool_or(c.kind ilike '%покуп%') buy, bool_or(c.kind ilike '%постав%') sup
      from public.onec_partners o left join public.onec_contracts c on c.partner_1c = o.code_1c and not c.deleted
      where o.counterparty_id is null and not o.deleted and o.tax_key is not null
      group by o.tax_key)
  insert into public.counterparties (code, name, kind, note)
  select tax_key, left(btrim(name), 300), case when buy and sup then 'external' when buy then 'buyer' when sup then 'supplier' else 'external' end, 'Из один-эс'
  from g on conflict (code) where code is not null do nothing;
  get diagnostics n_new_code = row_count;
  update public.onec_partners o set counterparty_id = c.id from public.counterparties c
    where o.counterparty_id is null and o.tax_key is not null and c.code = o.tax_key;
  -- 4. Новые без кода: один контрагент на одинаковое название.
  with g as (
      select app_private.cp_name_key(o.name) k, (array_agg(o.name order by o.code_1c))[1] name,
        bool_or(c.kind ilike '%покуп%') buy, bool_or(c.kind ilike '%постав%') sup
      from public.onec_partners o left join public.onec_contracts c on c.partner_1c = o.code_1c and not c.deleted
      where o.counterparty_id is null and not o.deleted and o.tax_key is null and app_private.cp_name_key(o.name) is not null
        -- если у нас уже есть несколько с таким названием, не плодим ещё одного: оставляем без пары
        and not exists (select 1 from public.counterparties c2 cross join lateral unnest(array[c2.name] || c2.names) x
                        where app_private.cp_name_key(x) = app_private.cp_name_key(o.name))
      group by 1),
    ins as (
      insert into public.counterparties (name, kind, note)
      select left(btrim(name), 300), case when buy and sup then 'external' when buy then 'buyer' when sup then 'supplier' else 'external' end, 'Из один-эс'
      from g returning id, app_private.cp_name_key(name) k)
  update public.onec_partners o set counterparty_id = ins.id from ins
    where o.counterparty_id is null and o.tax_key is null and not o.deleted and app_private.cp_name_key(o.name) = ins.k;
  get diagnostics n_new_name = row_count;
  return jsonb_build_object('by_name', n_name, 'new_with_code', n_new_code, 'linked_new_no_code', n_new_name);
end $$;
revoke all on function app_private.exchange_1c_partners_link() from public, anon, authenticated;

do $$
declare d text := pg_get_functiondef('app_private.exchange_1c_apply_partners(jsonb)'::regprocedure);
begin
  if position('exchange_1c_partners_link' in d) = 0 then
    d := replace(d, E'    update public.onec_partners o set counterparty_id = c.id from public.counterparties c\n      where c.code = o.tax_key and o.counterparty_id is distinct from c.id;\n    update public.onec_partners o set counterparty_id = null where o.counterparty_id is not null\n      and not exists (select 1 from public.counterparties c where c.id = o.counterparty_id and c.code = o.tax_key);',
      E'    update public.onec_partners o set counterparty_id = null where o.counterparty_id is not null and o.tax_key is not null\n      and not exists (select 1 from public.counterparties c where c.id = o.counterparty_id and c.code = o.tax_key);\n    perform app_private.exchange_1c_partners_link();');
    if position('exchange_1c_partners_link' in d) = 0 then raise exception 'patch failed'; end if;
    execute d;
  end if;
end $$;

-- 12:16 (миграция exchange_1c_skip_deleted_goods), Оля: «помеченное на удаление точно не бери».
-- exchange_1c_apply: новый товар с пометкой удаления не заводится; уже заведённый при пометке становится недействующим.
-- Контрагенты, договоры, организации с пометкой хранятся с deleted=true и нигде не используются (не добавляются, не сводятся, цену не дают).

-- 12:30 миграции codes_1c, site_counterparties_no_1c (Оля: «как в один-эс… по коду, по номеру всё найти»):
-- goods.no_1c, goods_groups.no_1c (из поля code обработки), counterparties.no_1c (= мин. код один-эс среди связанных карточек),
-- site_counterparties + no_1c, sales_catalog + no/gno/gid.

-- 12:40 миграции exchange_1c_doc_stats (onec_doc_stats, приём сводки) и exchange_1c_docs:
-- onec_warehouses, onec_docs (kind = имя вида документа в один-эс, removed), onec_doc_lines; app_private.exchange_1c_apply_docs(p):
-- {docs_kind, docs:[...]} — upsert с заменой строк; {docs_kind, from, to, ids} — снять документы периода, которых нет в списке.

-- 13:01 миграция exchange_1c_mk_bank (до «Подожди, не спеши» Оли): onec_docs + acc_1c/purpose, onec_bank_accounts,
-- приём {bank_accounts:[...]}, снятие документов по окну с учётом org; данных не загружено. Обработку для карт МК НЕ писать до её слова.
