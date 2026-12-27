#!/usr/bin/env bash
# Черновики в журнале кассы и касса Адоная. bash run.sh <имя>  -> базы <имя> и <имя>_rb из шаблона cashtpl. Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261230_cash_table.sql"; back="$root/ops/cash_table/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') z"
pg "-d postgres -c 'create database ${db}_rb template ${TPL:-cashtpl}'"; bash "$here/base.sh" "${db}_rb"; before=$(echo "$sig" | pg "-At -d ${db}_rb")
pg "-d postgres -c 'create database $db template ${db}_rb'"; pg "-d $db -f $mig -f $mig -f $here/../cash_to_1c/seed.sql" >/dev/null
rc=0; python3 "$here/run.py" "$db" || rc=1
pg "-d ${db}_rb -f $mig -f $mig -f $back"; [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$before" ] && echo 'PASS | откат: функции и права как до миграции' || { echo 'FAIL | откат'; rc=1; }
pg "-d $db -f $back"; [ "$(echo "select count(*)>0 from app_private.cash_op_day" | pg "-At -d $db")" = t ] && echo 'PASS | откат не стирает внесённое' || { echo 'FAIL | откат данные'; rc=1; }
exit $rc
