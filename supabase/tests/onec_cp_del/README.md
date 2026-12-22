# Проверка подсветки удалённых в один-эс контрагентов (локальный Postgres 16, без рабочей базы)

1. stubs.sql — заглушки таблиц и служебных функций.
2. Текущие тексты функций: receipt_journal (20261222_receipts_journal.sql), receipt_doc (20261222_cash_pay_docs.sql),
   app_private.cash_journal (текст рабочей базы на 22.12). md5(prosrc) совпал с рабочей базой:
   cash_journal 657a32c0…, receipt_journal 2b7ca045…, receipt_doc 471f607c….
3. data.sql — контрагенты: А удалён; Б живой; В удалённая копия и живая карточка одной фирмы; документы П1–П5, кассовые 1–4.
4. Миграция 20261222_onec_deleted_partner_red.sql (дважды подряд — без ошибок).
5. Ожидаемо: П1=true П2=false П3=true П4=false П5(ссылка не на контрагента)=false; касса 1=true 2=false 3=false 4=false.
6. supabase/ops/onec_cp_del/rollback.sql — md5 всех трёх функций снова как в рабочей базе.
