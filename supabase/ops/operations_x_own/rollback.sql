-- Откат 20261224_operations_x_own.sql: определение, как в рабочей базе 24.12
create or replace view public.site_operations_x with (security_invoker = false) as
 SELECT id, op_date, op_at, company, company_code, account, account_name, currency, direction, amount, income, expense, amount_uah,
    counterparty, counterparty_code, counterparty_account, counterparty_bank, purpose, doc_number, status, counterparty_id, doc_no, bank_ref,
        CASE
            WHEN counterparty_code IS NOT NULL AND counterparty_code IN (SELECT code FROM public.site_companies) THEN 'own'::text
            WHEN purpose ~* 'готівкові надходження власних коштів' THEN 'cash'::text
            WHEN purpose ~* 'зняття (готівки|виручки)' AND purpose !~* 'коміс' THEN 'cash'::text
            WHEN counterparty ~* '^каса приватбанку' THEN 'cash'::text
            ELSE NULL::text
        END AS internal_kind
   FROM public.site_operations o;
