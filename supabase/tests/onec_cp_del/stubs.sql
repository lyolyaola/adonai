create schema if not exists app_private;
do $$ begin create role authenticated; exception when others then null; end $$;
create table public.onec_raw(meta text, id text, kind text, data jsonb, doc_at timestamptz, removed boolean default false, at timestamptz default now(), primary key(meta,id));
create table public.onec_partners(id bigserial primary key, code_1c text unique, code text, name text, full_name text, edrpou text, inn text, deleted boolean default false, counterparty_id bigint);
create table public.onec_contracts(code_1c text, code text, name text);
create table public.onec_orgs(code_1c text, company_id uuid, name text, our_name text, deleted boolean default false);
create table app_private.settle_doc(doc text, amt numeric, open numeric);
create table app_private.settle_mov(contract text, amt numeric);
create table app_private.settle_opening(contract text, amt numeric, act_no text, act_from date);
create table public.goods(id bigserial, code_1c text, article text, no_1c text, name text);
create table public.counterparties(id bigint primary key, code text, name text, parent_id bigint);
create table public.bank_companies(id uuid primary key, name text);
create table public.bank_transactions(id uuid primary key, source_num_doc text, source_osnd text);
create table public.cash_desks(id uuid primary key, name text, currency text default 'UAH', balance numeric default 0, balance_at timestamptz, company_id uuid, active boolean default true, is_main boolean default false);
create table public.cash_ops(id bigint primary key, desk_id uuid, op_at timestamptz, direction text, amount numeric, counterparty_id bigint, counterparty_name text, company_id uuid, purpose text, spend_request_id bigint, entered_at timestamptz, entered_by uuid, entered_by_name text, cancelled_at timestamptz, cancelled_by_name text, cancel_reason text, updated_at timestamptz, doc_no bigint, kind text, pair_id bigint, bills jsonb, bank_tx_id uuid, bank_account text, auto boolean default false, checked_at timestamptz, checked_by_name text, item_id smallint, acc text, onec_id text, onec_no text, onec_op text, contract_1c text, onec jsonb, onec_at timestamptz);
create table public.cash_points(id uuid primary key, desk_id uuid);
create table public.cash_handovers(id bigint, cash_op_id bigint, point_id uuid, amount numeric, cancelled_at timestamptz);
create table public.expense_items(id smallint, name_ru text);
create table public.cash_desk_people(desk_id uuid, counterparty_id bigint);
create table public.cash_advance_lines(id bigint, op_id bigint, item_id smallint, amount numeric, note text, report_at timestamptz, cancelled_at timestamptz);
create table public.cash_op_signatures(op_id bigint, role text, signed_at timestamptz, signed_by_name text, voided_at timestamptz);
create function app_private.has_section(text) returns boolean language sql as 'select true';
create function app_private.desk_ok(uuid) returns boolean language sql as 'select true';
create function app_private.cash_balance(uuid, timestamptz) returns numeric language sql as 'select 0::numeric';
create function app_private.cash_kind_internal(text) returns boolean language sql as 'select false';
create function app_private.doc_num(text) returns bigint language sql as 'select null::bigint';
create function app_private.cash_card(text) returns text language sql as 'select null::text';
create function app_private.receipts_ok() returns boolean language sql as 'select true';
create function app_private.onec_enum_ru(text) returns text language sql as $$select split_part($1, '.', 2)$$;
create function app_private.onec_row(e jsonb) returns jsonb language sql as 'select e';
create function app_private.settle_doc_info(d text) returns jsonb language sql as $$select '[]'::jsonb$$;
CREATE OR REPLACE FUNCTION app_private.onec_ref_name(v text)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  select r.data->>'Наименование' from public.onec_raw r
  where v like '%:%' and r.meta = split_part(v, ':', 1) and r.id = split_part(v, ':', 2)
$function$;
CREATE OR REPLACE FUNCTION app_private.receipt_meta(k text) RETURNS text LANGUAGE sql IMMUTABLE AS $function$
  select case coalesce(k, 'main')
    when 'ntt' then 'Документ.ПоступлениеТоваровУслугВНТТ' when 'proc' then 'Документ.ПоступлениеИзПереработки'
    when 'sale' then 'Документ.РеализацияТоваровУслуг' when 'ret' then 'Документ.ВозвратТоваровОтПокупателя'
    when 'retsup' then 'Документ.ВозвратТоваровПоставщику' when 'retntt' then 'Документ.ВозвратТоваровПоставщикуИзНТТ'
    else 'Документ.ПоступлениеТоваровУслуг' end
$function$;
