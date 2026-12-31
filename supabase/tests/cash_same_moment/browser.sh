#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя базы> <папка снимков> [корень другого сайта: проверка, что без правки не проходит]
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database $db template ${TPL:-tpl}'"
f=migrations/20261231090000_cash_same_moment_digest_year.sql; [ -z "${3:-}" ] || f=ops/cash_same_moment/rollback.sql
pg "-d $db -f $root/supabase/$f -f $here/../cash_to_1c/seed.sql" >/dev/null 2>&1
timeout 200 node "$here/browser.mjs" "${3:-$root}" "$db" "$out"
