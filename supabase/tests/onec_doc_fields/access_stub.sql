-- Права из ветки claude/access-areas (коммит b337d1b): точные тексты функций, нужных receipt_doc; таблицы — без внешних ключей, политик и журнала.
create table public.bank_companies(id uuid primary key, tax_id text);
create table public.access_areas (
  code text primary key,
  grp text not null,
  name text not null,
  ord int not null,
  editable boolean not null default true,   -- есть ли у строки «меняет»
  critical boolean not null default false,  -- даёт только Оля
  section text                              -- старый раздел (для отката и совместимости)
);

insert into public.access_areas (code, grp, name, ord, editable, critical, section) values
 ('bank.journal',     'Деньги',            'Банк: выписки и платежи',                    10, true,  true,  'bank'),
 ('bank.recon',       'Деньги',            'Акты сверок',                                 20, true,  false, 'bank'),
 ('cash.journal',     'Деньги',            'Касса: ПКО и РКО',                            30, true,  false, 'cash'),
 ('cash.book',        'Деньги',            'Кассовая книга и подсчёт денег',              40, true,  false, 'cash'),
 ('cash.transfer',    'Деньги',            'Перемещение между кассами',                   50, true,  false, 'cash'),
 ('spend.own',        'Деньги',            'Свои заявки на расходы',                      60, true,  false, 'requests'),
 ('spend.all',        'Деньги',            'Все заявки на расходы',                       70, true,  false, 'payments'),
 ('spend.approve',    'Деньги',            'Одобрение заявок',                            80, true,  true,  null),
 ('spend.bank',       'Деньги',            'Отправка платежа в Приват',                   90, true,  true,  'payments'),
 ('salary.sheet',     'Деньги',            'Зарплата: табель и ведомость',               100, true,  true,  'salary'),
 ('salary.bank',      'Деньги',            'Зарплатные ведомости Привата',               110, false, true,  'salary'),
 ('sales.handover',   'Продажи',           'Сдача выручки',                              200, true,  false, 'shops'),
 ('sales.orders',     'Продажи',           'Заказы',                                     210, true,  false, 'sales'),
 ('sales.crm',        'Продажи',           'Клиенты · CRM',                              220, false, false, null),
 ('doc.receipt',      'Документы один-эс', 'Поступление товаров и услуг',                300, false, false, 'stock'),
 ('doc.receipt_ntt',  'Документы один-эс', 'Поступление в НТТ',                          310, false, false, 'stock'),
 ('doc.receipt_proc', 'Документы один-эс', 'Поступление из переработки',                 320, false, false, 'stock'),
 ('doc.sale',         'Документы один-эс', 'Реализация товаров и услуг',                 330, false, false, 'stock'),
 ('doc.ret',          'Документы один-эс', 'Возврат от покупателя',                      340, false, false, 'stock'),
 ('doc.retsup',       'Документы один-эс', 'Возврат поставщику',                         350, false, false, 'stock'),
 ('doc.retntt',       'Документы один-эс', 'Возврат поставщику из НТТ',                  360, false, false, 'stock'),
 ('milk.docs',        'Производство',      'Молочное сырьё: накладные',                  400, true,  false, 'production'),
 ('milk.check',       'Производство',      'Сверка молока с один-эс',                    410, true,  false, 'production'),
 ('milk.report',      'Производство',      'Анализ молока по годам',                     420, false, false, 'production'),
 ('milk.lab',         'Производство',      'Замер жирности',                             430, true,  false, null),
 ('fleet',            'Транспорт',         'Автопарк и путевые листы',                   500, true,  false, 'fleet'),
 ('ref.companies',    'Справочники',       'Организации',                                600, true,  true,  'bank'),
 ('ref.cps',          'Справочники',       'Контрагенты, договоры, счета',               610, true,  false, 'bank'),
 ('ref.persons',      'Справочники',       'Физлица',                                    620, true,  false, 'bank'),
 ('ref.desks',        'Справочники',       'Кассы, точки и терминалы',                   630, true,  false, 'cash'),
 ('ref.goods',        'Справочники',       'Номенклатура',                               640, true,  false, 'sales'),
 ('ref.staff',        'Справочники',       'Сотрудники',                                 650, true,  true,  'salary'),
 ('acc.ledger',       'Учёт',              'Бухгалтерия: проводки, ОСВ',                 700, false, false, 'reports'),
 ('acc.rules',        'Учёт',              'Правила проводок и последовательность',      710, true,  true,  null),
 ('acc.reports',      'Учёт',              'Отчёты (затраты, подотчёт)',                 720, false, false, 'reports'),
 ('sys.journal',      'Служебное',         'Журнал регистрации: весь',                   800, false, false, null),
 ('sys.users',        'Служебное',         'Пользователи',                               810, true,  true,  null),
 ('sys.exchange',     'Служебное',         'Обмен с один-эс',                            820, true,  true,  null),
 ('sys.tasks',        'Служебное',         'Задания: давать другим',                     830, true,  false, null),
 ('data.cost',        'Скрытые данные',    'Видит себестоимость',                        900, false, true,  null),
 ('data.iban_full',   'Скрытые данные',    'Видит полный номер счёта и карты',           910, false, true,  null),
 ('data.free_text',   'Скрытые данные',    'Видит комментарии и назначения платежей',    920, false, true,  null);


create table public.user_access(user_id uuid, area text, can_view boolean not null default false, can_edit boolean not null default false, primary key(user_id, area));
create table public.user_scope(user_id uuid, kind text, ref text, primary key(user_id, kind, ref));
create or replace function app_private.is_director() returns boolean language sql stable set search_path to '' as $$ select coalesce((select is_director from public.app_users where user_id = auth.uid()), false) $$;
create or replace function app_private.me_active() returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active') and app_private.aal_ok() $$;
create or replace function app_private.acc_view(p_area text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_access a where a.user_id = auth.uid() and a.area = p_area and (a.can_view or a.can_edit))) $$;
create or replace function app_private.acc_view_any(p_areas text[]) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from unnest(p_areas) x where app_private.acc_view(x)) $$;
create or replace function app_private.co_ok(p_company uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or (p_company is not null and exists (select 1 from public.user_scope s where s.user_id = auth.uid() and s.kind = 'company'
             and (s.ref = '*' and exists (select 1 from public.bank_companies c where c.id = p_company) or s.ref = p_company::text)))) $$;
create or replace function app_private.co_ok_1c(p_org_1c text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.co_ok((select o.company_id from public.onec_orgs o where o.code_1c = p_org_1c limit 1)) $$;
create or replace function app_private.wh_ok(p_wh text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_scope s where s.user_id = auth.uid() and s.kind = 'warehouse' and (s.ref = '*' or s.ref = p_wh))) $$;
create or replace function app_private.has_section(p text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_access a join public.access_areas r on r.code = a.area
               where a.user_id = auth.uid() and r.section = p and (a.can_view or a.can_edit))) $$;
create or replace function app_private.see_cost() returns boolean language sql stable security definer set search_path to '' as $$ select app_private.acc_view('data.cost') $$;
create or replace function app_private.see_iban() returns boolean language sql stable security definer set search_path to '' as $$ select app_private.acc_view('data.iban_full') $$;
create or replace function app_private.acc_num(p text) returns text language sql stable security definer set search_path to '' as $$
  select case when p is null then null when app_private.see_iban() then p else app_private.mask_acc_label(p) end $$;
create or replace function app_private.acc_text(p text) returns text language sql stable security definer set search_path to '' as $$
  select case when p is null then null when app_private.see_iban() then p else app_private.mask_acc_text(p) end $$;
create or replace function app_private.acc_free(p text) returns text language sql stable security definer set search_path to '' as $$
  select case when p is null or p = '' then p when not app_private.acc_view('data.free_text') then null
              when app_private.see_iban() then p else app_private.mask_acc_text(p) end $$;
create or replace function app_private.onec_doc_area(p_kind text) returns text language sql immutable set search_path to '' as $$
  select case p_kind
    when 'main' then 'doc.receipt' when 'Документ.ПоступлениеТоваровУслуг' then 'doc.receipt'
    when 'ntt' then 'doc.receipt_ntt' when 'Документ.ПоступлениеТоваровУслугВНТТ' then 'doc.receipt_ntt'
    when 'proc' then 'doc.receipt_proc' when 'Документ.ПоступлениеИзПереработки' then 'doc.receipt_proc'
    when 'sale' then 'doc.sale' when 'Документ.РеализацияТоваровУслуг' then 'doc.sale'
    when 'ret' then 'doc.ret' when 'Документ.ВозвратТоваровОтПокупателя' then 'doc.ret'
    when 'retsup' then 'doc.retsup' when 'Документ.ВозвратТоваровПоставщику' then 'doc.retsup'
    when 'retntt' then 'doc.retntt' when 'Документ.ВозвратТоваровПоставщикуИзНТТ' then 'doc.retntt' end $$;
create or replace function app_private.receipts_ok() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_view_any(array['doc.receipt','doc.receipt_ntt','doc.receipt_proc','doc.sale','doc.ret','doc.retsup','doc.retntt']) $$;
create or replace function app_private.onec_wh_all_ok(p_data jsonb) returns boolean language sql stable security definer set search_path to '' as $$
  -- все склады документа: «Склад» и «СкладОрдер» шапки (оба, если заполнены оба) и «Склад» строк всех табличных частей (ТЧ.*)
  with w as (
    select split_part(p_data->>k, ':', 2) wh from unnest(array['Склад', 'СкладОрдер']) k where nullif(p_data->>k, '') is not null
    union select split_part(e->>'Склад', ':', 2) from jsonb_each(p_data) t, jsonb_array_elements(case when jsonb_typeof(t.value) = 'array' then t.value else '[]' end) e
     where t.key like 'ТЧ.%' and jsonb_typeof(e) = 'object' and nullif(e->>'Склад', '') is not null)
  select case when exists (select 1 from w) then not exists (select 1 from w where not app_private.wh_ok(w.wh)) else app_private.wh_ok('') end $$;
create or replace function app_private.onec_raw_access(p_meta text, p_data jsonb) returns text language sql stable security definer set search_path to '' as $$
  select case
    when not app_private.co_ok_1c(split_part(p_data->>'Организация', ':', 2)) then 'none'
    when app_private.acc_view(coalesce(app_private.onec_doc_area(p_meta), '-'))
         and app_private.onec_wh_all_ok(p_data) then 'full'
    else 'row' end $$;
create or replace function app_private.desk_ok(p_desk uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select p_desk is null and app_private.me_active() or app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_scope s where s.user_id = auth.uid() and s.kind = 'desk'
               and (s.ref = '*' or s.ref = p_desk::text))) $$;
create or replace function app_private.cash_ok(p_desk uuid, p_company uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.desk_ok(p_desk) and (p_company is null or app_private.co_ok(p_company)) $$;
