#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash walk.sh <новое имя базы> <папка снимков>  -> обход всей кассы
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; m="$root/supabase/migrations"
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database $db template ${TPL:-cashtpl}'"; while read -r x; do pg "-d $db -f $m/$x.sql" >/dev/null 2>&1; done < "$here/../cash_all/order.txt"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') q"
pg "-d $db -f $m/20261227_cash_rows.sql -f $m/20261227_cash_rows_own.sql -f $m/20261228_cash_advances_1c.sql -f $root/supabase/ops/cash_advances_1c/rollback.sql" >/dev/null; a=$(echo "$sig" | pg "-At -d $db")
pg "-d $db -f $m/20261228_cash_advances_1c.sql -f $m/20261228_cash_advances_1c.sql -f $root/supabase/ops/cash_advances_1c/rollback.sql"
[ "$(echo "$sig" | pg "-At -d $db")" = "$a" ] && echo 'PASS | авансовые отчёты: откат возвращает функции и права как были' || echo 'FAIL | авансовые отчёты: откат'
pg "-d $db -f $m/20261228_cash_advances_1c.sql -f $here/../cash_fast/seed.sql -f $here/seed.sql -f $here/seed_ui.sql -f $here/seed_walk.sql -f $m/20261228_cash_wait.sql -f $m/20261228_cash_x_keep_1c.sql -f $m/20261229_cash_day.sql -f $m/20261230_cash_table.sql -f $m/20261230_cash_z_point_1c.sql -f $m/20261231_cash_expect.sql -f $m/20261231_cash_z_bills.sql -f $m/20261231_cash_z_comments.sql -f $m/20261231_cash_z_depts.sql -f $m/20261231_cash_z_routes.sql" >/dev/null
timeout 280 node "$here/walk.mjs" "$root" "$db" "$out"
