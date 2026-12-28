#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя базы> <папка снимков>
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; export PGOPTIONS='-c client_min_messages=warning'; m="$root/supabase/migrations"
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database $db template ${TPL:-cashtpl}'"; case "${TPL:-cashtpl}" in tn*|tpl) ;; *) bash "$here/../cash_table/base.sh" "$db"; pg "-d $db -f $m/20261230_cash_table.sql -f $m/20261230_cash_z_point_1c.sql";; esac
pg "-d $db -f $m/20261231_cash_z_notes.sql -f $here/../cash_to_1c/seed.sql -f $here/seed.sql" >/dev/null
timeout 200 node "$here/browser.mjs" "$root" "$db" "$out"
