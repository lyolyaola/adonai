#!/usr/bin/env bash
# Пояснения из один-эс в «Комментарии». bash run.sh <имя новой базы>. Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
sig="select md5(string_agg(x, '|' order by x)) from (select p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') z"
mig="$root/migrations/20261231_cash_z_notes.sql"; back="$root/ops/cash_notes/rollback.sql"
pg "-d postgres -c 'create database $db template ${TPL:-cashtpl}'"; case "${TPL:-cashtpl}" in tn*|tpl) ;; *) bash "$here/../cash_table/base.sh" "$db"; pg "-d $db -f $root/migrations/20261230_cash_table.sql -f $root/migrations/20261230_cash_z_point_1c.sql";; esac
pg "-d $db -f $back -f $here/../cash_to_1c/seed.sql" >/dev/null; a=$(echo "$sig" | pg "-At -d $db")
pg "-d $db -f $mig -f $mig -f $here/seed.sql" >/dev/null
rc=0; python3 "$here/run.py" "$db" || rc=1
pg "-d $db -f $back -f $back"; [ "$(echo "$sig" | pg "-At -d $db")" = "$a" ] && echo 'PASS | откат: функции и права ровно как были' || { echo 'FAIL | откат'; rc=1; }
exit $rc
