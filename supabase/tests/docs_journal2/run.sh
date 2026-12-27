#!/usr/bin/env bash
# bash run.sh <новое имя> <шаблон>: шаблон — копия устройства с 20261224_journal_filters.sql. Старые базы не трогает.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; tpl=${2:-qacashjf}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
pg "-d postgres -c 'create database $db template $tpl'"; pg "-d $db -f $root/migrations/20261224_docs_journal.sql" 2>/dev/null
pg "-d postgres -c 'create database ${db}_rb template $db'"; before=$(echo "$sig" | pg "-At -d ${db}_rb")
pg "-d $db -f $root/migrations/20261225_docs_journal2.sql" 2>/dev/null
pg "-d $db -f $root/tests/cash_fast/seed.sql -f $root/tests/docs_journal/seed.sql -f $here/seed.sql" >/dev/null; pg "-d $db -f $root/migrations/20261225_docs_journal2.sql" 2>/dev/null
rc=0; pg "-d postgres -c 'create database ${db}_ui template $db'"; python3 "$here/run.py" "$db" || rc=1
pg "-d ${db}_rb -f $root/migrations/20261225_docs_journal2.sql" 2>/dev/null; pg "-d ${db}_rb -f $root/ops/docs_journal2/rollback.sql"
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$before" ]; then echo 'PASS | откат: функции, таблицы и права ровно как до миграции'; else echo 'FAIL | откат'; rc=1; fi
exit $rc
