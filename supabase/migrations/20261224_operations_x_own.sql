-- Проверка письма Дота за 23.12 (п. 5 и 7а). Только ветка; в рабочую базу — после «да» Оли.
-- Пометка «свой перевод / наличные» в site_operations_x зависела от прав смотрящего:
--  1) свою организацию узнавали через site_companies, а он показывает только организации, открытые человеку;
--  2) наличные узнавали по назначению платежа, а оно пустое без права «комментарии и назначения».
-- У такого сотрудника свой перевод или взнос наличных попадал в оборот (правило Оли: это не оборот).
-- Теперь пометка считается по самой операции; наружу выходит только слово own / cash, назначение по-прежнему скрыто.
create or replace view public.site_operations_x with (security_invoker = false) as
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
    t.counterparty_id, t.doc_no, t.bank_ref,
    CASE
        WHEN t.source_aut_cntr_crf IS NOT NULL AND t.source_aut_cntr_crf IN (SELECT tax_id FROM public.bank_companies) THEN 'own'::text
        WHEN t.source_osnd ~* 'готівкові надходження власних коштів' THEN 'cash'::text
        WHEN t.source_osnd ~* 'зняття (готівки|виручки)' AND t.source_osnd !~* 'коміс' THEN 'cash'::text
        WHEN t.source_aut_cntr_nam ~* '^каса приватбанку' THEN 'cash'::text
        ELSE NULL::text
    END AS internal_kind
   FROM public.bank_transactions t
     LEFT JOIN public.bank_connections c ON c.id = t.connection_id
     LEFT JOIN public.bank_companies co ON co.id = c.company_id
  WHERE (SELECT app_private.acc_view('bank.journal'))
    AND ((SELECT app_private.is_owner()) OR t.owner_tax_id = ANY ((SELECT app_private.my_tax_ids())::text[]));
