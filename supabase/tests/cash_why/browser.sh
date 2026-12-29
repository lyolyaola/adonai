#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя базы> <папка снимков>
set -uo pipefail; here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; bash "$here/base.sh" "$db" || exit 2
su postgres -c "psql -X -q -v ON_ERROR_STOP=1 -d $db -f $root/supabase/migrations/20261231_cash_z_why.sql -f $root/supabase/migrations/20261231_cash_z_why_old.sql" >/dev/null
timeout 200 node "$here/browser.mjs" "$root" "$db" "$out"
