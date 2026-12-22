-- Права по журналам (Оля 22.12.2026: «Роли не хочу… выбирать журнал… и может человек просто смотреть или менять»).
-- Условия Дота 22.12.2026: по умолчанию пусто; «все организации» только явным правом; неизвестная организация закрыта;
-- проверка на сервере, включая прямой запрос по ID; критичные права даёт только Оля; админ не расширяет права сверх своих.

-- 1. Справочник строк карточки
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

-- 2. Права человека: по строке «смотрит» / «меняет»
create table public.user_access (
  user_id uuid not null references public.app_users(user_id) on delete cascade,
  area text not null references public.access_areas(code),
  can_view boolean not null default false,
  can_edit boolean not null default false,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (user_id, area),
  check (can_view or not can_edit)
);

-- 3. Ограничения: организации, кассы, склады. ref = '*' — «все» (только явным правом, ставит только Оля).
create table public.user_scope (
  user_id uuid not null references public.app_users(user_id) on delete cascade,
  kind text not null check (kind in ('company', 'desk', 'warehouse')),
  ref text not null,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (user_id, kind, ref)
);

-- 4. Проверки
create or replace function app_private.me_active() returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active') and app_private.aal_ok() $$;

create or replace function app_private.acc_view(p_area text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_access a where a.user_id = auth.uid() and a.area = p_area and (a.can_view or a.can_edit))) $$;

-- «меняет»: директор не меняет никогда (вторая защита — триггер director_ro)
create or replace function app_private.acc_edit(p_area text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and not coalesce(app_private.is_director(), false) and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_access a join public.access_areas r on r.code = a.area
               where a.user_id = auth.uid() and a.area = p_area and a.can_edit and r.editable)) $$;

-- любая строка из списка
create or replace function app_private.acc_view_any(p_areas text[]) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from unnest(p_areas) x where app_private.acc_view(x)) $$;

-- организация: только явно выданная или «все»; неизвестная (null) — закрыта, кроме владельца
create or replace function app_private.co_ok(p_company uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or (p_company is not null and exists (select 1 from public.user_scope s where s.user_id = auth.uid() and s.kind = 'company'
             and (s.ref = '*' and exists (select 1 from public.bank_companies c where c.id = p_company) or s.ref = p_company::text)))) $$;

-- по коду (ЄДРПОУ / ІПН) организации, как в банковских выписках
create or replace function app_private.co_ok_tax(p_tax text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.co_ok((select c.id from public.bank_companies c where c.tax_id = p_tax limit 1)) $$;

-- организация документа один-эс (по ссылке на организацию)
create or replace function app_private.co_ok_1c(p_org_1c text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.co_ok((select o.company_id from public.onec_orgs o where o.code_1c = p_org_1c limit 1)) $$;

-- все организации, видимые пользователю (для фильтров журналов)
create or replace function app_private.my_companies() returns uuid[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(c.id), '{}') from public.bank_companies c where app_private.co_ok(c.id) $$;
create or replace function app_private.my_tax_ids() returns text[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(c.tax_id), '{}') from public.bank_companies c where app_private.co_ok(c.id) $$;

-- склад один-эс: только явно выданный или «все»
create or replace function app_private.wh_ok(p_wh text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_scope s where s.user_id = auth.uid() and s.kind = 'warehouse' and (s.ref = '*' or s.ref = p_wh))) $$;

-- касса: только явно выданная или «все» (раньше пусто = все; теперь пусто = ни одной)
create or replace function app_private.desk_ok(p_desk uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select p_desk is null and app_private.me_active() or app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_scope s where s.user_id = auth.uid() and s.kind = 'desk'
               and (s.ref = '*' or s.ref = p_desk::text))) $$;

create or replace function app_private.desk_all() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_scope s where s.user_id = auth.uid() and s.kind = 'desk' and s.ref = '*')) $$;

-- скрытые данные
create or replace function app_private.see_cost() returns boolean language sql stable security definer set search_path to '' as $$ select app_private.acc_view('data.cost') $$;
create or replace function app_private.see_iban() returns boolean language sql stable security definer set search_path to '' as $$ select app_private.acc_view('data.iban_full') $$;
-- номер счёта/карты в ответе: полный только с правом, иначе подпись и последние 4 цифры (маска — функции треда один-эс)
create or replace function app_private.acc_num(p text) returns text language sql stable security definer set search_path to '' as $$
  select case when p is null then null when app_private.see_iban() then p else app_private.mask_acc_label(p) end $$;
create or replace function app_private.acc_text(p text) returns text language sql stable security definer set search_path to '' as $$
  select case when p is null then null when app_private.see_iban() then p else app_private.mask_acc_text(p) end $$;

-- свободный текст (назначение, комментарий): без права не отдаётся совсем (Дот 22.12: маска ненадёжна для свободного текста);
-- с правом, но без полного номера — номера счетов и карт в тексте маскируются
create or replace function app_private.acc_free(p text) returns text language sql stable security definer set search_path to '' as $$
  select case when p is null or p = '' then p when not app_private.acc_view('data.free_text') then null
              when app_private.see_iban() then p else app_private.mask_acc_text(p) end $$;

-- документ один-эс: вид документа + организация + склад
create or replace function app_private.onec_doc_area(p_kind text) returns text language sql immutable set search_path to '' as $$
  select case p_kind
    when 'main' then 'doc.receipt' when 'Документ.ПоступлениеТоваровУслуг' then 'doc.receipt'
    when 'ntt' then 'doc.receipt_ntt' when 'Документ.ПоступлениеТоваровУслугВНТТ' then 'doc.receipt_ntt'
    when 'proc' then 'doc.receipt_proc' when 'Документ.ПоступлениеИзПереработки' then 'doc.receipt_proc'
    when 'sale' then 'doc.sale' when 'Документ.РеализацияТоваровУслуг' then 'doc.sale'
    when 'ret' then 'doc.ret' when 'Документ.ВозвратТоваровОтПокупателя' then 'doc.ret'
    when 'retsup' then 'doc.retsup' when 'Документ.ВозвратТоваровПоставщику' then 'doc.retsup'
    when 'retntt' then 'doc.retntt' when 'Документ.ВозвратТоваровПоставщикуИзНТТ' then 'doc.retntt' end $$;

create or replace function app_private.onec_doc_ok(p_kind text, p_company uuid, p_warehouse text default null) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.onec_doc_area(p_kind) is not null and app_private.acc_view(app_private.onec_doc_area(p_kind))
     and app_private.co_ok(p_company) and app_private.wh_ok(coalesce(p_warehouse, '')) $$;

-- можно ли показать строку связанного документа (номер, дата, сумма) без открытия: только в своей организации
create or replace function app_private.doc_row_ok(p_company uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.co_ok(p_company) $$;

-- старое имя раздела: совместимость для мест, которые ещё не переведены (смотрит хотя бы одну строку раздела)
create or replace function app_private.has_section(p text) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.me_active() and (
    exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.role = 'owner')
    or exists (select 1 from public.user_access a join public.access_areas r on r.code = a.area
               where a.user_id = auth.uid() and r.section = p and (a.can_view or a.can_edit))) $$;

-- «босс»: владелец или тот, кому Оля дала «Пользователи → меняет»
create or replace function app_private.is_boss() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner() or app_private.acc_edit('sys.users') $$;

create or replace function app_private.sees_journal() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_view('sys.journal') $$;

alter table public.access_areas enable row level security;
alter table public.user_access enable row level security;
alter table public.user_scope enable row level security;
create policy aal on public.access_areas as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
create policy aal on public.user_access as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
create policy aal on public.user_scope as restrictive for all to authenticated using ((select app_private.aal_ok())) with check ((select app_private.aal_ok()));
create policy read_all on public.access_areas for select to authenticated using (true);
create policy read_own on public.user_access for select to authenticated using (user_id = (select auth.uid()) or (select app_private.acc_view('sys.users')));
create policy read_own on public.user_scope for select to authenticated using (user_id = (select auth.uid()) or (select app_private.acc_view('sys.users')));
revoke all on public.access_areas, public.user_access, public.user_scope from anon, authenticated;
grant select on public.access_areas, public.user_access, public.user_scope to authenticated;

create trigger audit_row after insert or delete or update on public.user_access for each row execute function app_private.audit_row('users', 'granted_at');
create trigger audit_row after insert or delete or update on public.user_scope for each row execute function app_private.audit_row('users', 'granted_at');


revoke all on function app_private.me_active(), app_private.acc_view(text), app_private.acc_edit(text), app_private.acc_view_any(text[]),
  app_private.co_ok(uuid), app_private.co_ok_tax(text), app_private.co_ok_1c(text), app_private.my_companies(), app_private.my_tax_ids(),
  app_private.wh_ok(text), app_private.see_cost(), app_private.see_iban(), app_private.acc_num(text), app_private.acc_text(text), app_private.acc_free(text),
  app_private.onec_doc_area(text), app_private.onec_doc_ok(text, uuid, text), app_private.doc_row_ok(uuid) from public, anon;
-- acc_num/acc_text/acc_free только прячут то, что им передали; нужны видам, которые читает сайт
grant execute on function app_private.acc_num(text), app_private.acc_text(text), app_private.acc_free(text) to authenticated;
revoke all on function app_private.my_companies(), app_private.my_tax_ids() from authenticated;
-- проверки для политик RLS (отвечают только «да/нет» про самого пользователя)
grant execute on function app_private.me_active(), app_private.acc_view(text), app_private.acc_edit(text), app_private.acc_view_any(text[]),
  app_private.co_ok(uuid), app_private.co_ok_tax(text), app_private.co_ok_1c(text), app_private.wh_ok(text), app_private.desk_ok(uuid),
  app_private.see_cost(), app_private.see_iban(), app_private.onec_doc_area(text), app_private.onec_doc_ok(text, uuid, text),
  app_private.doc_row_ok(uuid) to authenticated;
