#!/usr/bin/env bash
# BR=<модуль запуска браузера> bash browser.sh <новое имя базы> <папка снимков>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd); db=${1:?имя}; out=${2:?папка}; mkdir -p "$out"
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
pg "-d postgres -c 'create database $db template ${TPL:-tpl}'"; pg "-d $db -f $here/../cash_to_1c/seed.sql" >/dev/null
timeout 200 node "$here/browser.mjs" "$root" "$db" "$out"
