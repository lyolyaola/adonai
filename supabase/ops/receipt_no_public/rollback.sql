-- Откат 20261223_receipt_no_public.sql: вернуть право PUBLIC, как было до 23.12.
grant execute on function public.receipt_doc(jsonb), public.receipt_journal(jsonb), public.receipt_filters(jsonb) to public;
