#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя базы> <папка снимков>
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database $db template ${TPL:-tpl}'"
pg "-d $db -f $root/supabase/migrations/20261229100000_gl_seq_safe.sql -f $here/../cash_to_1c/seed.sql -f $here/seed.sql" >/dev/null 2>&1 || { echo 'FAIL | данные'; exit 1; }
timeout 200 node "$here/browser.mjs" "$root" "$db" "$out"
