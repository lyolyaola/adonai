#!/usr/bin/env bash
# «Касса на день». bash run.sh <имя>  -> базы <имя> и <имя>_rb из шаблона cashtpl. Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
base="$root/migrations/20261228_cash_wait.sql -f $root/migrations/20261228_cash_x_keep_1c.sql"; mig="$root/migrations/20261229_cash_day.sql"; back="$root/ops/cash_day/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') z"
pg "-d postgres -c 'create database ${db}_rb template ${TPL:-cashtpl}'"
for m in $(cat "$here/../cash_all/order.txt") 20261227_cash_rows 20261227_cash_rows_own 20261228_cash_advances_1c; do pg "-d ${db}_rb -f $root/migrations/$m.sql" >/dev/null 2>&1 || true; done
pg "-d ${db}_rb -f $base -f $mig -f $back"; before=$(echo "$sig" | pg "-At -d ${db}_rb")   # на стенде миграция уже в шаблоне: сверяем откат с откатом
pg "-d postgres -c 'create database $db template ${db}_rb'"
pg "-d $db -f $mig -f $mig -f $here/../cash_to_1c/seed.sql" >/dev/null
pg "-d postgres -c 'create database ${db}_vol template $db'"
rc=0; python3 "$here/run.py" "$db" || rc=1
python3 "$here/volume.py" "${db}_vol" || rc=1
pg "-d ${db}_rb -f $mig -f $mig -f $back"
[ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$before" ] && echo 'PASS | откат: функции и права как до миграции' || { echo 'FAIL | откат'; rc=1; }
pg "-d $db -f $back"
[ "$(echo "select count(*)>0 from app_private.cash_person_costs" | pg "-At -d $db")" = t ] && echo 'PASS | откат не стирает внесённое' || { echo 'FAIL | откат данные'; rc=1; }
exit $rc
