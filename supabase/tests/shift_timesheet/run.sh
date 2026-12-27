#!/usr/bin/env bash
# Табель сам по сменам (миграция 20261227_shift_timesheet.sql). Выдуманные люди. Запуск на стенде: bash run.sh <имя базы>
# База — копия шаблона tpl (снимок + миграции коммита). Каждая строка вывода: PASS | ... или FAIL | ... | что вышло.
set -uo pipefail
DB=${1:-shiftdb}; R=$(cd "$(dirname "$0")/../.." && pwd)
P="psql -X -q -At -v ON_ERROR_STOP=1"
createdb -T tpl "$DB" || { echo "FAIL | база $DB не создана"; exit 1; }
$P -d "$DB" -f "$(dirname "$0")/cases.sql" 2>&1 | sed 's/^psql:[^:]*:[0-9]*: //'
rc=${PIPESTATUS[0]}
# повторный запуск миграции ничего не ломает
$P -d "$DB" -f "$R/migrations/20261227_shift_timesheet.sql" >/dev/null 2>&1 && echo "PASS | повторный запуск миграции" || { echo "FAIL | повторный запуск миграции"; rc=1; }
# откат: функции и функции табеля как до выпуска, данные на месте; потом выпуск снова ставится
Q="$P -d $DB -c"
before_ts=$($Q "select count(*) from public.timesheet")
$P -d "$DB" -f "$R/ops/shift_timesheet/rollback.sql" >/dev/null 2>&1 && echo "PASS | откат выполняется" || { echo "FAIL | откат выполняется"; rc=1; }
[ "$($Q "select count(*) from pg_proc where proname in ('ts_auto','shop_shift_start','shop_shift_end','shop_shift_fix','shop_shift_state','shop_ts_month')")" = 0 ] && echo "PASS | откат: функций смен нет" || { echo "FAIL | откат: функций смен нет"; rc=1; }
[ "$($Q "select position('src' in pg_get_functiondef('public.timesheet_set(jsonb)'::regprocedure)) + position('shop_ts_month' in pg_get_functiondef('app_private.timesheet_month__raw(date)'::regprocedure))")" = 0 ] && echo "PASS | откат: табель и запись в табель как до выпуска" || { echo "FAIL | откат: табель и запись в табель как до выпуска"; rc=1; }
[ "$($Q "select count(*) from public.timesheet")" = "$before_ts" ] && echo "PASS | откат: часы в табеле не тронуты" || { echo "FAIL | откат: часы в табеле не тронуты"; rc=1; }
o=$($Q "select set_config('request.jwt.claims', '{\"sub\":\"00000000-0000-0000-0000-00000000aa03\"}', false); select jsonb_array_length(public.timesheet_month('2026-12-01')->'staff') > 0" 2>&1 | tail -1)
[ "$o" = t ] && echo "PASS | откат: табель открывается" || { echo "FAIL | откат: табель открывается | $o"; rc=1; }
$Q "update public.fleet_shifts set ended_at = ended_at + interval '1 hour' where id = 900301" >/dev/null
[ "$($Q "select count(*) from public.timesheet where employee_id = 900102 and day = '2026-12-15' and hours = 8")" = 1 ] && echo "PASS | откат: рейс больше не пишет часы" || { echo "FAIL | откат: рейс больше не пишет часы"; rc=1; }
$P -d "$DB" -f "$R/migrations/20261227_shift_timesheet.sql" >/dev/null 2>&1 && echo "PASS | после отката выпуск ставится снова" || { echo "FAIL | после отката выпуск ставится снова"; rc=1; }
dropdb "$DB" 2>/dev/null
exit $rc
