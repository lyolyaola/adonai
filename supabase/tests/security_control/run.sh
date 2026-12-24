#!/usr/bin/env bash
# SEC-001 в базе: bash run.sh <новая база> [шаблон]. Повторное применение, проверки, откат. Код 1 — есть FAIL. База не удаляется.
set -euo pipefail; D=${1:?имя новой базы}; T=${2:-qabase}; H=$(cd "$(dirname "$0")/../.." && pwd)
P() { if [ -n "${PGHOST:-}" ]; then psql -X -q -At -v ON_ERROR_STOP=1 "$@"; else su postgres -c "psql -X -q -At -v ON_ERROR_STOP=1 $(printf '%q ' "$@")"; fi; }
P -d postgres -c "create database $D template $T"; export PGOPTIONS='-c client_min_messages=warning'
M=$H/migrations/20261224_security_control.sql; P -d "$D" -f "$M"; P -d "$D" -f "$M"; echo 'PASS | миграция применяется дважды'
rc=0; python3 "$H/tests/security_control/run.py" "$D" "$H/ops/security_control/owner_recover.sql" || rc=1
u="select md5(string_agg(p.oid::regprocedure || pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text collate \"C\")) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app_private') and p.prokind = 'f'"
b="select coalesce(string_agg(right(id::text, 2), ',' order by id), '-') from auth.users where banned_until > now()"; w=$(P -d "$T" -c "$u"); x=$(P -d "$D" -c "$b")
P -d "$D" -f "$H/ops/security_control/rollback.sql"; g=$(P -d "$D" -c "$u"); y=$(P -d "$D" -c "$b")
t() { if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1 | $2, ждали $3"; rc=1; fi; }
t 'откат: функции как были' "$g" "$w"; t 'откат: закрытым вход не открылся' "$y" "$x"; exit $rc
