#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя баз> <папка снимков>
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database ${db}_t template cashtpl'"
pg "-d ${db}_t -f $root/supabase/migrations/20261224_cash_fast.sql -f $root/supabase/migrations/20261224_cash_rows.sql -f $here/seed.sql" >/dev/null
rc=0; pids=()
for p in a b c; do pg "-d postgres -c 'create database ${db}_$p template ${db}_t'"; done
pg "-d ${db}_b -f $here/seed_ui.sql" >/dev/null
for p in ${PARTS:-a b c}; do timeout 100 node "$here/browser.mjs" "$root" "${db}_$p" "$out" "$p" > "/tmp/${db}_$p.txt" 2>&1 & pids+=($!); done
for x in "${pids[@]}"; do wait "$x" || rc=1; done
for p in ${PARTS:-a b c}; do cat "/tmp/${db}_$p.txt"; done; exit $rc
