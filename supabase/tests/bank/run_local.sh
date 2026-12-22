#!/bin/sh
# Полный прогон на пустом локальном PostgreSQL (без Supabase и без банка).
# Использование: PGURL=postgres://postgres@localhost:5432/postgres sh run_local.sh
# База должна быть пустой и одноразовой: скрипт создаёт и удаляет таблицы банка.
set -e
cd "$(dirname "$0")"
P="psql ${PGURL:?нужен PGURL} -X -q -v ON_ERROR_STOP=1"
$P -f 00_local_stubs.sql
$P -f 00_branch_base.sql
$P -f ../../ops/20261222_bank/01_backup.sql
$P -1 -f ../../migrations/20261222_bank_account_errors.sql
$P -f 01_branch_mock.sql
$P -f 02_scenarios.sql
sh 05_lock_check.sh   # в конце выполняет откат 09_rollback.sql
$P -f 04_rollback_check.sql
