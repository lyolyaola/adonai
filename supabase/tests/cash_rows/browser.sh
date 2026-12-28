#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя базы> <папка снимков>
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; m="$root/supabase/migrations"
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database $db template ${TPL:-cashtpl}'"; while read -r x; do pg "-d $db -f $m/$x.sql" >/dev/null 2>&1; done < "$here/../cash_all/order.txt"
pg "-d $db -f $m/20261227_cash_rows.sql -f $m/20261227_cash_rows_own.sql -f $m/20261228_cash_advances_1c.sql -f $m/20261228_cash_wait.sql -f $m/20261228_cash_x_keep_1c.sql -f $m/20261229_cash_day.sql -f $m/20261230_cash_table.sql -f $m/20261230_cash_z_point_1c.sql -f $m/20261231_cash_expect.sql -f $m/20261231_cash_z_bills.sql -f $m/20261231_cash_z_comments.sql -f $m/20261231_cash_z_depts.sql -f $m/20261231_cash_z_routes.sql -f $here/../cash_fast/seed.sql -f $here/seed.sql -f $here/seed_ui.sql" >/dev/null
timeout 200 node "$here/browser.mjs" "$root" "$db" "$out"
