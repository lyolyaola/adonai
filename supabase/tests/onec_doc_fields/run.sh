#!/bin/sh
# Отдельная тестовая база PostgreSQL (не Supabase и не рабочая): функции — точные копии рабочих (md5 pg_get_functiondef сверены 22.12.2026),
# данные — тестовые (все 7 видов документов + крайние случаи), тестовые роли: владелец, «Банк», «Склад», «Производство», без разделов, заблокированный, директор.
set -e
cd "$(dirname "$0")"
psql -q -c 'drop database if exists adt' -c 'create database adt'
PGOPTIONS='-c check_function_bodies=off' psql -q -v ON_ERROR_STOP=1 -d adt -f base.sql -f deps.sql -f old_receipt_doc.sql
sed 's/FUNCTION public.receipt_doc(/FUNCTION public.receipt_doc_old(/' old_receipt_doc.sql | psql -q -v ON_ERROR_STOP=1 -d adt
psql -q -v ON_ERROR_STOP=1 -d adt -f ../../migrations/20261222_onec_doc_fields.sql
psql -q -d adt -c 'grant usage on schema app_private, auth to authenticated; grant select on all tables in schema public, app_private to authenticated; grant execute on all functions in schema public, app_private, auth to authenticated;'
python3 seed.py && psql -q -v ON_ERROR_STOP=1 -d adt -f seed.sql
python3 run_tests.py
