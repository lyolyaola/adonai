-- Документы поступлений без входа не вызываются (Оля 23.12: «Да, убрать», при следующем переносе).
-- Раньше у receipt_doc, receipt_journal и receipt_filters было право PUBLIC (любая роль, и без входа);
-- проверка прав внутри и так отказывала, теперь отказ — уже на вызове. Сайт и помощник ходят с входом (authenticated) — их право остаётся.
revoke execute on function public.receipt_doc(jsonb), public.receipt_journal(jsonb), public.receipt_filters(jsonb) from public, anon;
grant execute on function public.receipt_doc(jsonb), public.receipt_journal(jsonb), public.receipt_filters(jsonb) to authenticated, service_role;
