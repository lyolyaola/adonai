#!/usr/bin/env bash
# всё, что стоит на рабочей базе до 20261230_cash_table.sql: bash base.sh <база>
here=$(cd "$(dirname "$0")" && pwd); m="$here/../../migrations"; pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
for x in $(cat "$here/../cash_all/order.txt") 20261227_cash_rows 20261227_cash_rows_own 20261228_cash_advances_1c; do pg "-d $1 -f $m/$x.sql" >/dev/null 2>&1; done
pg "-d $1 -f $m/20261228_cash_wait.sql -f $m/20261228_cash_x_keep_1c.sql -f $m/20261229_cash_day.sql" >/dev/null 2>&1
