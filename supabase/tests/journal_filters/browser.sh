#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя баз> <папка снимков> [шаблон]
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; tpl=${3:-qacash}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database ${db}_a template $tpl'"
pg "-d ${db}_a -f $root/supabase/migrations/20261224_journal_filters.sql -f $root/supabase/tests/cash_fast/seed.sql -f $here/seed.sql" >/dev/null
for p in b c d e f; do pg "-d postgres -c 'create database ${db}_$p template ${db}_a'"; done
rc=0
for g in "a c d" "b e f"; do pids=()  # не все сразу: пять браузеров вместе не успевают открыться
for p in $g; do timeout 80 node "$here/browser.mjs" "$root" "${db}_$p" "$out" "$p" > "/tmp/${db}_$p.txt" 2>&1 & pids+=($!); done
for x in "${pids[@]}"; do wait "$x" || rc=1; done; done
for p in a b c d e f; do cat "/tmp/${db}_$p.txt"; done; exit $rc
