#!/usr/bin/env bash
# bash run.sh <имя>  -> базы <имя> и <имя>_rb из шаблона cashtpl (как в ../cash_fast/run.sh). Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
fast="$root/migrations/20261224_cash_fast.sql"; mig="$root/migrations/20261224_cash_rows.sql"; back="$root/ops/cash_rows/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private') union all select pg_get_triggerdef(t.oid) from pg_trigger t where t.tgrelid='public.cash_ops'::regclass and not t.tgisinternal union all select column_name from information_schema.columns where table_schema='public' and table_name='cash_ops') z"
pg "-d postgres -c 'create database $db template cashtpl'"
pg "-d postgres -c 'create database ${db}_rb template cashtpl'"
pg "-d $db -f $fast -f $mig"
pg "-d $db -f $mig"   # повтор миграции ничего не ломает
pg "-d $db -f $here/../cash_fast/seed.sql -f $here/seed.sql" >/dev/null
rc=0
python3 "$here/run.py" "$db" || rc=1
pg "-d ${db}_rb -f $fast"; before=$(echo "$sig" | pg "-At -d ${db}_rb")
pg "-d ${db}_rb -f $mig -f $back"
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$before" ]; then echo 'PASS | откат: функции, триггеры, столбцы и права ровно как до миграции'; else echo 'FAIL | откат'; rc=1; fi
pg "-d $db -f $back"
if [ "$(echo "select count(*)>0 from public.cash_ops where comment <> ''" | pg "-At -d $db")" = t ]; then echo 'PASS | откат не стирает комментарии'; else echo 'FAIL | откат данные'; rc=1; fi
exit $rc
