#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя базы> <папка снимков>
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; m="$root/supabase/migrations"
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database $db template cashtpl'"
pg "-d $db -f $m/20261224_cash_fast.sql -f $m/20261224_cash_rows.sql -f $here/../cash_fast/seed.sql -f $here/seed.sql -f $here/seed_ui.sql" >/dev/null
timeout 200 node "$here/browser.mjs" "$root" "$db" "$out"
