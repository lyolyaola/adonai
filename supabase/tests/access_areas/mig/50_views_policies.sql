-- Прямые запросы к таблицам (REST): строки карточки + организации/кассы; номера счетов и свободный текст — только по праву.
grant execute on function app_private.my_companies(), app_private.my_tax_ids() to authenticated;

-- 1. Таблицы с «сырыми» реквизитами и свободным текстом больше не читаются напрямую — только через представления ниже
revoke select on public.bank_transactions, public.cash_ops, public.spend_requests, public.counterparty_accounts from anon, authenticated;
revoke select on public.bank_statement, public.bank_transaction_fields, public.bank_company_status from anon, authenticated;

-- 2. Банковские операции: только «Банк → смотрит» и свои организации; счёт контрагента маской, назначение по праву
create or replace view public.site_operations with (security_invoker = false) as
 SELECT t.id,
    app_private.dmy(t.source_dat_od) AS op_date,
    CASE WHEN (t.source_date_time_dat_od_tim_p ~ '^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}'::text)
         THEN ((to_date(substr(t.source_date_time_dat_od_tim_p, 1, 10), 'DD.MM.YYYY'::text) + (substr(t.source_date_time_dat_od_tim_p, 12, 5))::time without time zone) AT TIME ZONE 'Europe/Kyiv'::text)
         ELSE NULL::timestamp with time zone END AS op_at,
    COALESCE(co.name, c.name) AS company,
    t.owner_tax_id AS company_code,
    t.account,
    c.name AS account_name,
    t.currency, t.direction, t.amount, t.income, t.expense, t.amount_uah,
    t.source_aut_cntr_nam AS counterparty,
    t.source_aut_cntr_crf AS counterparty_code,
    app_private.acc_num(t.source_aut_cntr_acc) AS counterparty_account,
    t.source_aut_cntr_mfo_name AS counterparty_bank,
    app_private.acc_free(t.source_osnd) AS purpose,
    t.source_num_doc AS doc_number,
    t.source_pr_pr AS status,
    t.counterparty_id, t.doc_no, t.bank_ref, t.acc
   FROM public.bank_transactions t
     LEFT JOIN public.bank_connections c ON c.id = t.connection_id
     LEFT JOIN public.bank_companies co ON co.id = c.company_id
  WHERE (SELECT app_private.acc_view('bank.journal'))
    AND ((SELECT app_private.is_owner()) OR t.owner_tax_id = ANY ((SELECT app_private.my_tax_ids())::text[]));

alter view public.site_operations_x set (security_invoker = false);
alter view public.site_account_stats set (security_invoker = false);
alter view public.site_monthly_accounts set (security_invoker = false);

create or replace view public.site_monthly with (security_invoker = false) as
 SELECT (date_trunc('month'::text, (to_date(source_dat_od, 'DD.MM.YYYY'::text))::timestamp with time zone))::date AS month,
    owner_tax_id AS company_code, currency, sum(income) AS income, sum(expense) AS expense, count(*) AS operations
   FROM public.bank_transactions t
  WHERE (SELECT app_private.acc_view('bank.journal'))
    AND ((SELECT app_private.is_owner()) OR t.owner_tax_id = ANY ((SELECT app_private.my_tax_ids())::text[]))
  GROUP BY 1, 2, 3;

-- 3. Контрагенты: справочник; обороты — только по своим организациям
create or replace view public.site_counterparties as
 SELECT c.id, c.code, c.name, c.kind, c.company_id, app_private.acc_free(c.note) AS note, c.names, c.first_op, c.last_op,
    (SELECT count(*) FROM public.counterparty_accounts a WHERE a.counterparty_id = c.id) AS accounts,
    COALESCE(s.ops, 0::bigint) AS ops, COALESCE(s.income, 0::numeric) AS income, COALESCE(s.expense, 0::numeric) AS expense,
    s.companies, c.parent_id, pc.name AS parent_name,
    (SELECT count(*) FROM public.counterparties ch WHERE ch.parent_id = c.id) AS children,
    c.shop_no, c.automated, c.point_id, cp.city AS point_city, c.no_1c
   FROM public.counterparties c
     LEFT JOIN public.counterparties pc ON pc.id = c.parent_id
     LEFT JOIN public.cash_points cp ON cp.id = c.point_id
     LEFT JOIN LATERAL (SELECT count(*) AS ops,
            sum(CASE WHEN t.direction = 'C' THEN t.amount_uah ELSE 0 END) AS income,
            sum(CASE WHEN t.direction = 'D' THEN t.amount_uah ELSE 0 END) AS expense,
            array_agg(DISTINCT t.owner_tax_id) AS companies
           FROM public.bank_transactions t
          WHERE t.counterparty_id = c.id AND (SELECT app_private.acc_view('bank.journal'))
            AND ((SELECT app_private.is_owner()) OR t.owner_tax_id = ANY ((SELECT app_private.my_tax_ids())::text[]))) s ON true
  WHERE (SELECT app_private.acc_view_any(array['ref.cps','spend.all','spend.own','cash.journal']));

-- 4. Счета контрагентов — номер маской (полный только с правом «полный номер счёта»)
create or replace view public.site_cp_accounts with (security_invoker = false) as
 SELECT a.counterparty_id, app_private.acc_num(a.iban) AS iban, a.mfo, a.bank_name, a.label, a.first_op, a.last_op, a.ops, a.main_manual,
        right(a.iban, 4) AS last4
   FROM public.counterparty_accounts a
  WHERE (SELECT app_private.acc_view_any(array['ref.cps','spend.all','spend.own']));
grant select on public.site_cp_accounts to authenticated;

-- 5. Заявки на расходы: свои (с «свои заявки») или все своих организаций; счёт получателя маской, текст по праву
create or replace view public.site_spend_requests with (security_invoker = false) as
 SELECT r.id, r.created_at, r.created_by, r.created_by_name, r.updated_at, r.status, r.company_id, r.source_kind,
        CASE WHEN (SELECT app_private.acc_view('bank.journal')) AND app_private.co_ok(r.company_id) THEN r.source_account ELSE app_private.acc_num(r.source_account) END AS source_account, r.cash_desk_id, r.currency, r.amount, r.recipient_name, r.recipient_code,
        app_private.acc_num(r.recipient_iban) AS recipient_iban,
        CASE WHEN r.created_by = (SELECT auth.uid()) THEN r.purpose ELSE app_private.acc_free(r.purpose) END AS purpose,
        r.expense_item_id, r.pay_by, r.urgent,
        CASE WHEN r.created_by = (SELECT auth.uid()) THEN r.note ELSE app_private.acc_free(r.note) END AS note,
        r.file_path, r.file_name, r.decided_by, r.decided_by_name, r.decided_at, app_private.acc_free(r.decision_note) AS decision_note,
        r.bank_document_number, r.bank_payment_ref, r.bank_pack_ref, r.bank_sent_at, r.bank_sent_by,
        CASE WHEN (SELECT app_private.acc_view('spend.bank')) THEN app_private.acc_free(r.bank_error) END AS bank_error, r.bank_tried_at,
        r.paid_at, r.paid_by, r.paid_by_name, app_private.acc_free(r.paid_note) AS paid_note, r.paid_tx_id, r.counterparty_id, r.bank_status, r.bank_status_at
   FROM public.spend_requests r
  WHERE ((SELECT app_private.acc_view('spend.all')) AND app_private.co_ok(r.company_id))
     OR (r.created_by = (SELECT auth.uid()) AND (SELECT app_private.acc_view('spend.own')));
grant select on public.site_spend_requests to authenticated;

-- 6. Политики RLS по строкам карточки
drop policy if exists "bank section read" on public.bank_connections;
create policy "bank section read" on public.bank_connections for select to authenticated
  using ((select app_private.acc_view('bank.journal')) and ((select app_private.is_owner()) or company_id = any ((select app_private.my_companies())::uuid[])));
drop policy if exists "bank section read" on public.bank_transactions;
create policy "bank section read" on public.bank_transactions for select to authenticated
  using ((select app_private.acc_view('bank.journal')) and ((select app_private.is_owner()) or owner_tax_id = any ((select app_private.my_tax_ids())::text[])));
drop policy if exists "bank section read" on public.bank_balances;
create policy "bank section read" on public.bank_balances for select to authenticated
  using ((select app_private.acc_view('bank.journal')) and ((select app_private.is_owner())
         or account in (select c.account from public.bank_connections c where c.company_id = any ((select app_private.my_companies())::uuid[]))));
drop policy if exists "bank section read" on public.bank_companies;
create policy "bank section read" on public.bank_companies for select to authenticated
  using ((select app_private.acc_view_any(array['bank.journal','ref.companies','bank.recon','cash.journal','spend.all','spend.own','salary.sheet']))
         and ((select app_private.is_owner()) or id = any ((select app_private.my_companies())::uuid[])));
drop policy if exists bank_daily_read on public.bank_daily;
create policy bank_daily_read on public.bank_daily for select to authenticated
  using ((select app_private.acc_view('bank.journal')) and ((select app_private.is_owner()) or owner_tax_id = any ((select app_private.my_tax_ids())::text[])));
drop policy if exists bpp_read on public.bank_payroll_packets;
create policy bpp_read on public.bank_payroll_packets for select to authenticated
  using ((select app_private.acc_view('salary.bank')) and ((select app_private.is_owner()) or company_id = any ((select app_private.my_companies())::uuid[])));
drop policy if exists bpr_read on public.bank_payroll_records;
create policy bpr_read on public.bank_payroll_records for select to authenticated
  using ((select app_private.acc_view('salary.bank')) and reference in (select p.reference from public.bank_payroll_packets p));
drop policy if exists "cash reads journal" on public.cash_ops;
create policy "cash reads journal" on public.cash_ops for select to authenticated
  using ((select app_private.acc_view('cash.journal')) and app_private.cash_ok(desk_id, company_id));
drop policy if exists contracts_read on public.partner_contracts;
create policy contracts_read on public.partner_contracts for select to authenticated
  using ((select app_private.acc_view('ref.cps')) and app_private.co_ok(company_id));
drop policy if exists contracts_add on public.partner_contracts;
create policy contracts_add on public.partner_contracts for insert to authenticated
  with check ((select app_private.contract_writer()) and created_by = auth.uid() and app_private.co_ok(company_id)
              and exists (select 1 from public.counterparties c where c.id = partner_contracts.counterparty_id and c.kind <> 'shop'));
drop policy if exists "counterparties read" on public.counterparties;
create policy "counterparties read" on public.counterparties for select to authenticated
  using ((select app_private.acc_view_any(array['ref.cps','spend.all','spend.own','cash.journal'])));
drop policy if exists "counterparty accounts read" on public.counterparty_accounts;
create policy "counterparty accounts read" on public.counterparty_accounts for select to authenticated
  using ((select app_private.acc_view_any(array['ref.cps','spend.all','spend.own'])));
drop policy if exists "exchange log read" on public.exchange_1c_log;
create policy "exchange log read" on public.exchange_1c_log for select to authenticated using ((select app_private.acc_view('sys.exchange')));
do $$ declare t text; begin
  foreach t in array array['fleet_route_points','fleet_routes','fleet_drivers','fleet_vehicles'] loop
    execute format('drop policy if exists fleet_read on public.%I', t);
    execute format('create policy fleet_read on public.%I for select to authenticated using ((select app_private.acc_view(''fleet'')))', t);
  end loop;
  foreach t in array array['goods','goods_groups','goods_prices','price_types'] loop
    execute format('drop policy if exists %I on public.%I', case t when 'goods' then 'goods read' when 'goods_groups' then 'goods groups read'
      when 'goods_prices' then 'goods prices read' else 'price types read' end, t);
    execute format('create policy %I on public.%I for select to authenticated using ((select app_private.acc_view_any(array[''ref.goods'',''sales.orders'',''milk.docs''])))',
      case t when 'goods' then 'goods read' when 'goods_groups' then 'goods groups read' when 'goods_prices' then 'goods prices read' else 'price types read' end, t);
  end loop;
  -- сырые данные один-эс напрямую — только владелец (на сайте они идут через функции с проверками)
  foreach t in array array['onec_bank_accounts','onec_contracts','onec_doc_lines','onec_doc_stats','onec_docs','onec_files','onec_orgs','onec_partners',
                           'onec_persons','onec_raw_buh','onec_raw','onec_staff','onec_warehouses'] loop
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select app_private.is_owner()))', t || '_read', t);
  end loop;
  foreach t in array array['employees','employee_rates','timesheet'] loop
    execute format('drop policy if exists %I on public.%I', case t when 'employees' then 'salary read employees' when 'employee_rates' then 'salary read rates' else 'salary read timesheet' end, t);
    execute format('create policy %I on public.%I for select to authenticated using ((select app_private.acc_view_any(array[''ref.staff'',''salary.sheet''])))',
      case t when 'employees' then 'salary read employees' when 'employee_rates' then 'salary read rates' else 'salary read timesheet' end, t);
  end loop;
end $$;
drop policy if exists "salary read lines" on public.payroll_lines;
create policy "salary read lines" on public.payroll_lines for select to authenticated using ((select app_private.acc_view('salary.sheet')));
drop policy if exists "salary read sheets" on public.payroll_sheets;
create policy "salary read sheets" on public.payroll_sheets for select to authenticated using ((select app_private.acc_view('salary.sheet')));
drop policy if exists "history of visible requests" on public.spend_request_events;
create policy "history of visible requests" on public.spend_request_events for select to authenticated
  using (app_private.can_see_spend(request_id::text));
drop policy if exists "own or payments read requests" on public.spend_requests;
create policy "own or payments read requests" on public.spend_requests for select to authenticated
  using (((select app_private.acc_view('spend.all')) and app_private.co_ok(company_id)) or (created_by = (select auth.uid()) and (select app_private.acc_view('spend.own'))));
drop policy if exists "own row" on public.app_users;
create policy "own row" on public.app_users for select to authenticated using (user_id = (select auth.uid()) or (select app_private.acc_view('sys.users')));
drop policy if exists "payments or cash read desks" on public.cash_desks;
create policy "payments or cash read desks" on public.cash_desks for select to authenticated
  using ((select app_private.acc_view_any(array['cash.journal','cash.book','cash.transfer','ref.desks','sales.handover','spend.all','spend.own'])) and app_private.desk_ok(id));
drop policy if exists "person contacts read" on public.person_contacts;
create policy "person contacts read" on public.person_contacts for select to authenticated using ((select app_private.acc_view_any(array['ref.persons','ref.staff'])));
drop policy if exists "persons read" on public.persons;
create policy "persons read" on public.persons for select to authenticated using ((select app_private.acc_view_any(array['ref.persons','ref.staff'])));
drop policy if exists reconciliation_acts_read on public.reconciliation_acts;
create policy reconciliation_acts_read on public.reconciliation_acts for select to authenticated
  using ((select app_private.acc_view('bank.recon')) and app_private.co_ok_tax(company_code));
drop policy if exists reconciliation_acts_insert on public.reconciliation_acts;
create policy reconciliation_acts_insert on public.reconciliation_acts for insert to authenticated
  with check ((select app_private.acc_edit('bank.recon')) and app_private.co_ok_tax(company_code));
drop policy if exists reconciliation_acts_update on public.reconciliation_acts;
create policy reconciliation_acts_update on public.reconciliation_acts for update to authenticated
  using ((select app_private.acc_edit('bank.recon')) and app_private.co_ok_tax(company_code))
  with check ((select app_private.acc_edit('bank.recon')) and app_private.co_ok_tax(company_code));
drop policy if exists reconciliation_acts_delete on public.reconciliation_acts;
create policy reconciliation_acts_delete on public.reconciliation_acts for delete to authenticated
  using ((select app_private.acc_edit('bank.recon')) and app_private.co_ok_tax(company_code) and agreed = false);
-- журнал напрямую (с полными старыми и новыми данными) — только владелец (аудит Дота 06efaf2, п. 4); остальные — через app_audit_list: строки по праву на данные, с маской
drop policy if exists audit_log_owner_reads on public.audit_log;
create policy audit_log_owner_reads on public.audit_log for select to authenticated using ((select app_private.is_owner()));
drop policy if exists "bosses read reset requests" on public.password_reset_requests;
create policy "bosses read reset requests" on public.password_reset_requests for select to authenticated using ((select app_private.acc_edit('sys.users')));

-- 7. Файлы в хранилище
-- Файлы актов сверки: путь «<id акта>/…», акт своей организации (аудит Дота 06efaf2, п. 3)
create or replace function app_private.recon_file_ok(p_name text, p_edit boolean) returns boolean language sql stable security definer set search_path to '' as $$
  select (case when p_edit then app_private.acc_edit('bank.recon') else app_private.acc_view('bank.recon') end)
     and exists (select 1 from public.reconciliation_acts a where a.id::text = split_part(p_name, '/', 1) and app_private.co_ok_tax(a.company_code)) $$;
revoke all on function app_private.recon_file_ok(text, boolean) from public, anon;
grant execute on function app_private.recon_file_ok(text, boolean) to authenticated;
drop policy if exists "reconcile files add" on storage.objects;
create policy "reconcile files add" on storage.objects for insert to authenticated
  with check (bucket_id = 'reconcile-files' and app_private.recon_file_ok(name, true));
drop policy if exists "reconcile files read" on storage.objects;
create policy "reconcile files read" on storage.objects for select to authenticated
  using (bucket_id = 'reconcile-files' and app_private.recon_file_ok(name, false));
drop policy if exists "reconcile files remove" on storage.objects;
create policy "reconcile files remove" on storage.objects for delete to authenticated
  using (bucket_id = 'reconcile-files' and app_private.recon_file_ok(name, true));
drop policy if exists milk_camera_view on storage.objects;
create policy milk_camera_view on storage.objects for select to authenticated
  using (bucket_id = 'milk-evidence' and (app_private.is_owner() or app_private.acc_view('milk.lab')));
drop policy if exists "fleet photos read" on storage.objects;
create policy "fleet photos read" on storage.objects for select to authenticated
  using (bucket_id = 'fleet-photos' and ((select app_private.acc_view('fleet')) and ((select app_private.fleet_manage()) or (select app_private.is_director())
         or split_part(name, '/', 1) = ((select app_private.fleet_me()))::text)));

-- 8. Графики «Главной» читают заявки через представление

-- История заявки: примечание — свободный текст, по праву (аудит Дота 06efaf2, п. 5)
create or replace view public.site_spend_events with (security_invoker = false) as
 SELECT e.id, e.request_id, e.at, e.by_name, e.action,
        CASE WHEN e.by_user = (SELECT auth.uid()) THEN e.note ELSE app_private.acc_free(e.note) END AS note
   FROM public.spend_request_events e
  WHERE app_private.can_see_spend(e.request_id::text);

-- Виды с правами владельца (security_invoker = false) обходят RLS, поэтому только чтение и только после входа.
-- У Supabase новые объекты по умолчанию получают все права для anon и authenticated — снимаем явно (проверено на стенде с настоящим входом).
do $$ declare v text; begin
  foreach v in array array['site_operations', 'site_operations_x', 'site_account_stats', 'site_monthly_accounts', 'site_monthly',
                            'site_counterparties', 'site_cp_accounts', 'site_spend_requests', 'site_spend_events'] loop
    if to_regclass('public.' || v) is not null then
      execute format('revoke all on public.%I from anon, authenticated', v);
      execute format('grant select on public.%I to authenticated', v);
    end if;
  end loop;
end $$;

-- Сырые таблицы напрямую не читаются (аудит Дота 06efaf2, п. 2): данные — только через журналы, виды и функции с проверкой и маской.
-- Остаются таблицы, которые сайт читает сам (список проверен по assets/*.js), и таблицы под видами с правами вызывающего.
do $$ declare r record; keep text[] := array['app_users', 'expense_items', 'password_reset_requests', 'reconciliation_acts', 'user_photos',
    'partner_contracts', 'access_areas', 'user_access', 'user_scope', 'bank_balances', 'bank_companies', 'bank_connections', 'bank_daily', 'tax_limits',
    'audit_log', 'feedback', 'feedback_msgs'];  -- журнал: политика «только владелец»; замечания читает помощник fb-ai от имени человека (политики свои)
begin
  for r in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relname = any (keep) loop
    execute format('revoke select, insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated', r.relname);
  end loop;
end $$;
