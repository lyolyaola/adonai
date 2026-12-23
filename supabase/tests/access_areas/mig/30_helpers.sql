-- Вспомогательные проверки, которые раньше смотрели на разделы и флаги, — теперь на строки карточки.

create or replace function app_private.abank_can_read() returns boolean language sql stable set search_path to '' as $$
  select coalesce(app_private.acc_view('bank.journal'), false) or session_user = 'postgres'
      or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role' $$;

create or replace function app_private.can_tax_group() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_edit('ref.companies') $$;

create or replace function app_private.contract_writer() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_edit('ref.cps') $$;

create or replace function app_private.person_can_edit() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_edit('ref.persons') or app_private.acc_edit('ref.staff') $$;

create or replace function app_private.milk_can_edit() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_edit('milk.docs') $$;

create or replace function app_private.milk_can_shoot() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_edit('milk.lab') $$;

create or replace function app_private.fleet_manage() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_edit('fleet') and not exists (select 1 from public.fleet_drivers d where d.user_id = auth.uid()) $$;

create or replace function app_private.sales_all() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_view('sales.orders') and app_private.my_agent() is null $$;

create or replace function app_private.sales_manage() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_edit('sales.orders') and app_private.my_agent() is null $$;

-- задания: владелец, «Задания: давать другим → меняет» и директор (Оля 13.12.2026: директор даёт задания)
create or replace function app_private.task_can_give() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner() or coalesce(app_private.is_director(), false)
      or (app_private.me_active() and exists (select 1 from public.user_access a where a.user_id = auth.uid() and a.area = 'sys.tasks' and a.can_edit)) $$;

create or replace function app_private.can_handover(p_point uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_edit('sales.handover') and (app_private.acc_edit('cash.journal') or app_private.my_point() = p_point) $$;

create or replace function app_private.can_see_spend(p_folder text) returns boolean language sql stable security definer set search_path to '' as $$
  select p_folder ~ '^[0-9]{1,15}$' and exists (select 1 from public.spend_requests r where r.id = p_folder::bigint
    and ((app_private.acc_view('spend.all') and app_private.co_ok(r.company_id)) or (r.created_by = auth.uid() and app_private.acc_view('spend.own')))) $$;

create or replace function app_private.can_edit_spend_file(p_folder text) returns boolean language sql stable security definer set search_path to '' as $$
  select p_folder ~ '^[0-9]{1,15}$' and exists (select 1 from public.spend_requests r where r.id = p_folder::bigint and r.status not in ('paid', 'cancelled')
    and ((app_private.acc_edit('spend.all') and app_private.co_ok(r.company_id)) or (r.created_by = auth.uid() and app_private.acc_edit('spend.own')))) $$;

-- журнал документов один-эс открыт, если есть хоть один вид документа (каждый документ проверяется отдельно)
create or replace function app_private.receipts_ok() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.acc_view_any(array['doc.receipt','doc.receipt_ntt','doc.receipt_proc','doc.sale','doc.ret','doc.retsup','doc.retntt']) $$;

-- что видит сайт: строки карточки и ограничения. Старые поля (sections, admin…) отдаются, вычисленные из строк.
create or replace function app_private.my_access() returns json language sql stable security definer set search_path to '' as $$
  select case when u.status = 'active' and app_private.aal_ok() then json_build_object('role', u.role,
    'admin', app_private.acc_edit('sys.users') and u.role <> 'owner',
    'accountant', app_private.acc_edit('acc.rules'),
    'director', (u.is_director and u.role is distinct from 'owner'),
    'journal', app_private.acc_view('sys.journal'),
    'sections', s.secs,
    'edit_sections', case when u.is_director and u.role is distinct from 'owner' then '{}'::text[] when u.role = 'owner' then s.secs else coalesce((
      select array_agg(distinct r.section) from public.user_access x join public.access_areas r on r.code = x.area
       where x.user_id = u.user_id and r.section is not null and x.can_edit and r.editable), '{}') end,
    'areas', a.areas,
    'scopes', sc.scopes,
    'see_cost', app_private.see_cost(), 'see_iban', app_private.see_iban(),
    'title', u.site_title,
    'home', h.blocks,
    'charts', coalesce(h.charts, app_private.home_default_charts(s.secs, app_private.acc_view('bank.journal'))),
    'charts_default', h.charts is null,
    'agent', app_private.my_agent()) end
  from public.app_users u
  cross join lateral (select case when u.role = 'owner' then app_private.all_sections() else coalesce((
      select array_agg(distinct r.section) from public.user_access x join public.access_areas r on r.code = x.area
       where x.user_id = u.user_id and r.section is not null and (x.can_view or x.can_edit)), '{}') end secs) s
  cross join lateral (select case when u.role = 'owner' then (select json_object_agg(r.code, case when r.editable then 'e' else 'v' end) from public.access_areas r)
      else coalesce((select json_object_agg(x.area, case when x.can_edit and r.editable and not u.is_director then 'e' else 'v' end)
       from public.user_access x join public.access_areas r on r.code = x.area where x.user_id = u.user_id and (x.can_view or x.can_edit)), '{}'::json) end areas) a
  cross join lateral (select case when u.role = 'owner' then json_build_object('company', json_build_array('*'), 'desk', json_build_array('*'), 'warehouse', json_build_array('*'))
      else json_build_object(
        'company', coalesce((select json_agg(ref order by ref) from public.user_scope where user_id = u.user_id and kind = 'company'), '[]'::json),
        'desk', coalesce((select json_agg(ref order by ref) from public.user_scope where user_id = u.user_id and kind = 'desk'), '[]'::json),
        'warehouse', coalesce((select json_agg(ref order by ref) from public.user_scope where user_id = u.user_id and kind = 'warehouse'), '[]'::json)) end scopes) sc
  left join public.user_home h on h.user_id = u.user_id
  where u.user_id = auth.uid() $$;

-- одобрение нового человека больше ничего не открывает: права только строками карточки
create or replace function app_private.stamp_decision() returns trigger language plpgsql set search_path to '' as $$
begin
  if new.status = 'active' and new.role is null then new.role := 'member'; end if;
  if new.role is distinct from old.role and not (old.role is null and new.role = 'member') then
    raise exception 'role change not allowed';
  end if;
  if new.status is distinct from old.status or new.sections is distinct from old.sections then
    new.decided_at := now(); new.decided_by := auth.uid();
  end if;
  return new;
end $$;

-- старые поля прав больше не меняются с сайта: их правит только откат (сужая до нынешних прав)
create or replace function app_private.users_guard() returns trigger language plpgsql security definer set search_path to '' as $$
declare me uuid := auth.uid();
begin
  if me is null then return new; end if;
  if new.role is distinct from old.role and (new.role = 'owner' or old.role = 'owner') then
    raise exception using errcode = '42501', message = 'owner_locked'; end if;
  if new.user_id is distinct from old.user_id or new.email is distinct from old.email then
    raise exception using errcode = '42501', message = 'not_allowed'; end if;
  if (new.sections, new.is_admin, new.is_accountant, new.journal_all, new.cash_desks, new.point_id)
     is distinct from (old.sections, old.is_admin, old.is_accountant, old.journal_all, old.cash_desks, old.point_id)
     and not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'use_access_card'; end if;
  if not app_private.is_owner() then
    if old.role = 'owner' then raise exception using errcode = '42501', message = 'owner_only'; end if;
    -- нельзя трогать того, у кого есть «Пользователи → меняет» (другого администратора)
    if exists (select 1 from public.user_access a where a.user_id = old.user_id and a.area = 'sys.users' and a.can_edit) then
      raise exception using errcode = '42501', message = 'owner_only'; end if;
    if new.is_director is distinct from old.is_director then raise exception using errcode = '42501', message = 'owner_only'; end if;
  end if;
  if new.role = 'owner' then new.is_director := false; end if;
  if new.status <> 'active' then new.is_admin := false; new.journal_all := false; new.is_accountant := false; new.is_director := false; end if;
  return new;
end $$;

-- банковская операция своей организации
create or replace function app_private.tx_ok(p_tx uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner() or exists (select 1 from public.bank_transactions t where t.id = p_tx and t.owner_tax_id = any (app_private.my_tax_ids())) $$;
create or replace function app_private.tx_filter(p_ids uuid[]) returns uuid[] language sql stable security definer set search_path to '' as $$
  select case when app_private.is_owner() then p_ids else
    coalesce((select array_agg(t.id) from public.bank_transactions t where t.id = any (p_ids) and t.owner_tax_id = any (app_private.my_tax_ids())), '{}') end $$;
-- кассовый документ: своя касса и (организация не указана или своя)
create or replace function app_private.cash_ok(p_desk uuid, p_company uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.desk_ok(p_desk) and (p_company is null or app_private.co_ok(p_company)) $$;
-- коды организаций один-эс, открытые пользователю
create or replace function app_private.my_orgs_1c() returns text[] language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(o.code_1c), '{}') from public.onec_orgs o where app_private.co_ok(o.company_id) $$;
revoke all on function app_private.tx_ok(uuid), app_private.tx_filter(uuid[]), app_private.cash_ok(uuid, uuid), app_private.my_orgs_1c() from public, anon, authenticated;

-- Документ один-эс по ID (форма, связанный документ): что можно показать этому человеку.
-- 'full' — открыть целиком; 'row' — своя организация, но нет права на вид документа или склад: только строка без открытия
-- (вид, номер, дата, без сумм); 'none' — чужая организация: ничего, даже суммы.
-- Все склады документа: склад шапки («Склад», иначе «СкладОрдер») и склад КАЖДОЙ строки товаров (Дот 22.12: товар на втором складе).
-- Документ без единого склада — только тем, у кого «все склады».
create or replace function app_private.onec_wh_all_ok(p_data jsonb) returns boolean language sql stable security definer set search_path to '' as $$
  -- все склады документа: «Склад» и «СкладОрдер» шапки (оба, если заполнены оба) и «Склад» строк всех табличных частей (ТЧ.*)
  with w as (
    select split_part(p_data->>k, ':', 2) wh from unnest(array['Склад', 'СкладОрдер']) k where nullif(p_data->>k, '') is not null
    union select split_part(e->>'Склад', ':', 2) from jsonb_each(p_data) t, jsonb_array_elements(case when jsonb_typeof(t.value) = 'array' then t.value else '[]' end) e
     where t.key like 'ТЧ.%' and jsonb_typeof(e) = 'object' and nullif(e->>'Склад', '') is not null)
  select case when exists (select 1 from w) then not exists (select 1 from w where not app_private.wh_ok(w.wh)) else app_private.wh_ok('') end $$;
revoke all on function app_private.onec_wh_all_ok(jsonb) from public, anon;
grant execute on function app_private.onec_wh_all_ok(jsonb) to authenticated;

create or replace function app_private.onec_raw_access(p_meta text, p_data jsonb) returns text language sql stable security definer set search_path to '' as $$
  select case
    when not app_private.co_ok_1c(split_part(p_data->>'Организация', ':', 2)) then 'none'
    when app_private.acc_view(coalesce(app_private.onec_doc_area(p_meta), '-'))
         and app_private.onec_wh_all_ok(p_data) then 'full'
    else 'row' end $$;
revoke all on function app_private.onec_raw_access(text, jsonb) from public, anon;
grant execute on function app_private.onec_raw_access(text, jsonb) to authenticated;

-- Сотрудники по организациям (аудит Дота 06efaf2): сотрудник своей организации; без организации (ФОП) — только при «все организации».
create or replace function app_private.co_all() returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner() or (app_private.me_active() and exists (select 1 from public.user_scope s where s.user_id = auth.uid() and s.kind = 'company' and s.ref = '*')) $$;
create or replace function app_private.emp_ok(p_emp bigint) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner() or exists (select 1 from public.employees e where e.id = p_emp
     and (app_private.co_ok(e.company_id) or (e.company_id is null and app_private.co_all()))) $$;
revoke all on function app_private.co_all(), app_private.emp_ok(bigint) from public, anon;
grant execute on function app_private.co_all(), app_private.emp_ok(bigint) to authenticated;

-- Организация строки (ревью Дота 23.12): каждый указанный признак организации — company_id, owner_tax_id, company_code — должен быть разрешён,
-- непонятное значение — отказ. Касса проверяется отдельно и организацию не заменяет: desk_id должен быть разрешён, и организация самой кассы,
-- если она у кассы указана, тоже. Если признаков организации нет ни в строке, ни у кассы — p_none.
create or replace function app_private.audit_ids_ok(d jsonb, p_none boolean) returns boolean language plpgsql stable security definer set search_path to '' as $$
declare found boolean := false; v text; u uuid; dc uuid; begin
  v := nullif(d->>'company_id', '');
  if v is not null then found := true;
    begin u := v::uuid; exception when others then return false; end;
    if not app_private.co_ok(u) then return false; end if; end if;
  foreach v in array array[nullif(d->>'owner_tax_id', ''), nullif(d->>'company_code', '')] loop
    if v is not null then found := true; if not app_private.co_ok_tax(v) then return false; end if; end if;
  end loop;
  v := nullif(d->>'desk_id', '');
  if v is not null then
    begin u := v::uuid; exception when others then return false; end;
    if not app_private.desk_ok(u) then return false; end if;
    select c.company_id into dc from public.cash_desks c where c.id = u;
    if dc is not null then found := true; if not app_private.co_ok(dc) then return false; end if; end if;
  end if;
  return case when found then true else p_none end;
end $$;
revoke all on function app_private.audit_ids_ok(jsonb, boolean) from public, anon, authenticated;

-- Журнал регистрации: строка о чужих данных видна, только если есть право на сами данные и на каждую указанную в ней организацию/кассу.
-- Строки без признака организации (продажи, молоко, автопарк) — только при «все организации».
create or replace function app_private.audit_row_ok(p_tbl text, d jsonb) returns boolean language plpgsql stable security definer set search_path to '' as $$
declare emp text; all_co boolean; begin
  if app_private.is_owner() then return true; end if;
  if p_tbl is null then return true; end if;                          -- записи сайта и фоновых задач без данных таблицы
  d := coalesce(d, '{}'::jsonb);
  all_co := app_private.co_all();
  emp := coalesce(nullif(d->>'employee_id', ''), case when p_tbl = 'employees' then nullif(d->>'id', '') end);
  return case
    when p_tbl like 'bank\_%' then app_private.acc_view('bank.journal') and app_private.audit_ids_ok(d, all_co)
    when p_tbl in ('cash_ops', 'cash_counts', 'cash_handovers', 'cash_advance_lines') then
      app_private.acc_view_any(array['cash.journal', 'cash.book']) and app_private.audit_ids_ok(d, all_co)
    when p_tbl in ('cash_desks', 'cash_points', 'pos_terminals') then app_private.acc_view('ref.desks')
    when p_tbl in ('spend_requests', 'spend_request_events') then
      (app_private.acc_view('spend.all') and app_private.audit_ids_ok(d, all_co)) or (d->>'created_by' = auth.uid()::text and app_private.acc_view('spend.own'))
    when p_tbl in ('counterparties', 'counterparty_accounts', 'partner_contracts') then app_private.acc_view('ref.cps')
    when p_tbl in ('employees', 'employee_rates', 'timesheet', 'payroll_sheets', 'payroll_lines', 'payroll_settings', 'payroll_rules') then
      app_private.acc_view_any(array['salary.sheet', 'ref.staff']) and app_private.audit_ids_ok(d, emp is not null or all_co)
        and (emp is null or (emp ~ '^[0-9]{1,18}$' and app_private.emp_ok(emp::bigint)))
    when p_tbl = 'reconciliation_acts' then app_private.acc_view('bank.recon') and app_private.audit_ids_ok(d, false)
    when p_tbl = 'bank_companies' then app_private.acc_view('ref.companies')
    when p_tbl in ('app_users', 'user_access', 'user_scope', 'password_reset_requests') then app_private.acc_view('sys.users')
    when p_tbl in ('persons', 'person_contacts') then app_private.acc_view('ref.persons')
    when p_tbl like 'milk%' then app_private.acc_view_any(array['milk.docs', 'milk.check', 'milk.report']) and app_private.audit_ids_ok(d, all_co)
    when p_tbl like 'fleet%' then app_private.acc_view('fleet') and app_private.audit_ids_ok(d, all_co)
    when p_tbl like 'goods%' or p_tbl = 'price_types' then app_private.acc_view('ref.goods')
    when p_tbl like 'sales%' or p_tbl = 'route_clients' then app_private.acc_view('sales.orders') and app_private.audit_ids_ok(d, all_co)
    when p_tbl like 'gl\_%' then app_private.acc_view('acc.rules')
    when p_tbl in ('expense_items', 'tasks', 'feedback', 'feedback_msgs') then true
    else false end;                                                     -- всё остальное (один-эс, служебное) — только владельцу
end $$;
revoke all on function app_private.audit_row_ok(text, jsonb) from public, anon, authenticated;
-- Запись журнала целиком (ревью Дота 23.12): проверяются обе версии — старая и новая; свои действия — тоже по текущим правам.
-- Запись без таблицы (выпуск сайта, вход, копия базы): видна, а данные в ней — только у выпусков сайта (см. audit_entry_data).
create or replace function app_private.audit_entry_ok(p_tbl text, p_section text, p_user uuid, p_new jsonb, p_old jsonb) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.is_owner()
    or case when p_tbl is null then p_section is distinct from 'login' or p_user = auth.uid() or app_private.acc_view('sys.users')
            else (p_new is not null or p_old is not null or app_private.audit_row_ok(p_tbl, '{}'::jsonb))
             and (p_new is null or app_private.audit_row_ok(p_tbl, p_new)) and (p_old is null or app_private.audit_row_ok(p_tbl, p_old)) end $$;
create or replace function app_private.audit_entry_data(p_tbl text, p_section text, p_data jsonb) returns jsonb language sql stable security definer set search_path to '' as $$
  select case when p_tbl is null and p_section is distinct from 'site' and not app_private.is_owner() then null else p_data end $$;
revoke all on function app_private.audit_entry_ok(text, text, uuid, jsonb, jsonb), app_private.audit_entry_data(text, text, jsonb) from public, anon, authenticated;
