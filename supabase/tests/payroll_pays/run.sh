#!/usr/bin/env bash
# Ведомость ↔ заявка ↔ РКО. Запуск на стенде adonai-qa: bash run.sh <имя базы>
set -uo pipefail
DB=${1:-paysdb}; H=$(cd "$(dirname "$0")" && pwd); R=$(cd "$H/../.." && pwd); P="psql -X -q -At -v ON_ERROR_STOP=1"
createdb -T tpl "$DB" || { echo "FAIL | база $DB не создана"; exit 1; }
$P -d "$DB" -f "$H/seed.sql" >/dev/null || { echo 'FAIL | данные не загрузились'; exit 1; }
python3 "$H/run.py" "$DB"; rc=$?
$P -d "$DB" -f "$R/migrations/20261225_payroll_pays.sql" >/dev/null 2>&1 && echo 'PASS | повторный запуск миграции' || { echo 'FAIL | повторный запуск миграции'; rc=1; }
$P -d "$DB" -f "$R/ops/payroll_pays/rollback.sql" >/dev/null 2>&1 && [ "$($P -d "$DB" -c "select count(*) from pg_proc where proname like 'payroll_pays%' or proname in ('payroll_req_month', 'payroll_num', 'payroll_need', 'payroll_sum_twice')")" = 0 ] && echo 'PASS | откат убирает всё' || { echo 'FAIL | откат'; rc=1; }
dropdb "$DB" 2>/dev/null; exit $rc
