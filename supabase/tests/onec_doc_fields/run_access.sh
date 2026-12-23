#!/bin/sh
# v133: receipt_doc с правами из ветки claude/access-areas. Та же отдельная тестовая база, что в run.sh, плюс точные тексты функций прав
# (access_stub.sql, коммит b337d1b) и тестовые люди с разными правами (access_seed.py). Рабочая база не используется.
set -e
cd "$(dirname "$0")"
su postgres -c "psql -q -c 'drop database if exists ada' -c 'create database ada'"
su postgres -c "PGOPTIONS='-c check_function_bodies=off' psql -q -v ON_ERROR_STOP=1 -d ada -f $PWD/base.sql -f $PWD/deps.sql -f $PWD/access_stub.sql -f $PWD/../../migrations/20261222_onec_doc_fields.sql"
sed 's/FUNCTION public.receipt_doc(/FUNCTION public.receipt_doc_v132(/' ../../migrations/20261222_onec_doc_fields.sql | awk '/^CREATE OR REPLACE FUNCTION public.receipt_doc_v132/,0' | su postgres -c "psql -q -v ON_ERROR_STOP=1 -d ada"
su postgres -c "psql -q -v ON_ERROR_STOP=1 -d ada -f $PWD/../../migrations/20261223_onec_doc_access.sql"
su postgres -c "psql -q -d ada -c 'grant usage on schema app_private, auth to authenticated; grant select on all tables in schema public, app_private to authenticated; grant execute on all functions in schema public, app_private, auth to authenticated;'"
python3 seed.py
su postgres -c "psql -q -v ON_ERROR_STOP=1 -d ada -f $PWD/seed.sql -c 'truncate public.app_users'"
python3 access_seed.py && su postgres -c "psql -q -v ON_ERROR_STOP=1 -d ada -f $PWD/access_seed.sql"
python3 run_access_tests.py
