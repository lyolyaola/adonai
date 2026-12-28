#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя базы> <папка снимков>
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database $db template ${TPL:-cashtpl}'"; [ "${TPL:-cashtpl}" = tnew ] || { bash "$here/base.sh" "$db"; pg "-d $db -f $root/supabase/migrations/20261230_cash_table.sql -f $root/supabase/migrations/20261230_cash_z_point_1c.sql -f $root/supabase/migrations/20261231_cash_expect.sql -f $root/supabase/migrations/20261231_cash_z_bills.sql -f $root/supabase/migrations/20261231_cash_z_comments.sql -f $root/supabase/migrations/20261231_cash_z_depts.sql -f $root/supabase/migrations/20261231_cash_z_routes.sql"; }
pg "-d $db -f $here/../cash_to_1c/seed.sql" >/dev/null
timeout 280 node "$here/browser.mjs" "$root" "$db" "$out"
