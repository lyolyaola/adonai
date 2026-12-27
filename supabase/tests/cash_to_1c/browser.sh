#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя баз> <папка снимков>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; export PGOPTIONS='-c client_min_messages=warning'
psql -X -q -d postgres -c "create database $db template cashtpl"
for f in 20261224_cash_fast 20261224_cash_to_1c; do [ -f "$root/supabase/migrations/$f.sql" ] && psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$root/supabase/migrations/$f.sql"; done
psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/seed.sql" >/dev/null
timeout 150 node "$here/browser.mjs" "$root" "$db" "$out"
