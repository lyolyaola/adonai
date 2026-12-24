#!/usr/bin/env bash
# Табель сам по сменам (миграция 20261224_shift_timesheet.sql). Выдуманные люди. Запуск на стенде: bash run.sh <имя базы>
# База — копия шаблона tpl (снимок + миграции коммита). Каждая строка вывода: PASS | ... или FAIL | ... | что вышло.
set -uo pipefail
DB=${1:-shiftdb}; R=$(cd "$(dirname "$0")/../.." && pwd)
P="psql -X -q -At -v ON_ERROR_STOP=1"
createdb -T tpl "$DB" || { echo "FAIL | база $DB не создана"; exit 1; }
$P -d "$DB" -f "$(dirname "$0")/cases.sql" 2>&1 | sed 's/^psql:[^:]*:[0-9]*: //'
rc=${PIPESTATUS[0]}
# повторный запуск миграции ничего не ломает
$P -d "$DB" -f "$R/migrations/20261224_shift_timesheet.sql" >/dev/null 2>&1 && echo "PASS | повторный запуск миграции" || { echo "FAIL | повторный запуск миграции"; rc=1; }
dropdb "$DB" 2>/dev/null
exit $rc
