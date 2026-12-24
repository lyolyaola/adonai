#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя баз> <папка снимков> [шаблон]
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; tpl=${3:-qaset}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database ${db}_a template $tpl'"
pg "-d ${db}_a -f $root/supabase/migrations/20261224_cash_split.sql -f $root/supabase/tests/cash_to_1c/seed.sql -f $here/seed.sql" >/dev/null 2>&1; pg "-d ${db}_a -c 'select app_private.settle_run()'" >/dev/null 2>&1
pg "-d postgres -c 'create database ${db}_b template ${db}_a'"
rc=0; pids=(); for p in a b; do timeout 90 node "$here/browser.mjs" "$root" "${db}_$p" "$out" "$p" > "/tmp/${db}_$p.txt" 2>&1 & pids+=($!); done
for x in "${pids[@]}"; do wait "$x" || rc=1; done; for p in a b; do cat "/tmp/${db}_$p.txt"; done; exit $rc
