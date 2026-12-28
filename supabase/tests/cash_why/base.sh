#!/usr/bin/env bash
# база «касса как в рабочей» с объяснением ожидаемого: bash base.sh <новое имя> [шаблон]. Выдуманные данные.
set -euo pipefail; here=$(cd "$(dirname "$0")" && pwd); m="$here/../../migrations"; db=${1:?имя}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database $db template ${2:-cashtpl}'"; bash "$here/../cash_table/base.sh" "$db"
pg "-d $db -f $m/20261230_cash_table.sql -f $m/20261230_cash_z_point_1c.sql -f $m/20261231_cash_expect.sql -f $m/20261231_cash_z_ai.sql -f $m/20261231_cash_z_ai_expect.sql -f $here/../cash_to_1c/seed.sql" >/dev/null
