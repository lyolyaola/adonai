#!/usr/bin/env bash
# Ожидаемые поступления в черновиках дня. bash run.sh <имя новой базы>. Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261231_cash_expect.sql"
pg "-d postgres -c 'create database $db template ${TPL:-cashtpl}'"; [ "${TPL:-cashtpl}" = tnew ] || { bash "$here/../cash_table/base.sh" "$db"; pg "-d $db -f $root/migrations/20261230_cash_table.sql -f $root/migrations/20261230_cash_z_point_1c.sql"; }
pg "-d $db -f $mig -f $mig -f $here/../cash_to_1c/seed.sql" >/dev/null
rc=0; python3 "$here/run.py" "$db" || rc=1
pg "-d $db -f $root/ops/cash_expect/rollback.sql"; [ "$(echo "select count(*) from pg_proc where proname like 'cash_expect%'" | pg "-At -d $db")" = 0 ] && echo 'PASS | откат: функций нет' || { echo 'FAIL | откат'; rc=1; }
exit $rc
