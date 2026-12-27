#!/usr/bin/env bash
# bash run.sh <имя>  -> базы <имя>_full (касса v149: ../cash_all/order.txt), <имя> и <имя>_rb из шаблона cashtpl. Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261227_cash_rows.sql -f $root/migrations/20261227_cash_rows_own.sql"; back="$root/ops/cash_rows/rollback_own.sql -f $root/ops/cash_rows/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private') union all select pg_get_triggerdef(t.oid) from pg_trigger t where t.tgrelid='public.cash_ops'::regclass and not t.tgisinternal union all select column_name from information_schema.columns where table_schema='public' and table_name='cash_ops') z"
pg "-d postgres -c 'create database ${db}_full template ${TPL:-cashtpl}'"; while read -r m; do pg "-d ${db}_full -f $root/migrations/$m.sql" >/dev/null 2>&1; done < "$here/../cash_all/order.txt"
pg "-d postgres -c 'create database $db template ${db}_full'"
pg "-d postgres -c 'create database ${db}_rb template ${db}_full'"
pg "-d $db -f $mig"
pg "-d $db -f $mig"   # повтор миграции ничего не ломает
pg "-d $db -f $here/../cash_fast/seed.sql -f $here/seed.sql" >/dev/null
rc=0
python3 "$here/run.py" "$db" || rc=1
before=$(echo "$sig" | pg "-At -d ${db}_rb")
pg "-d ${db}_rb -f $mig -f $back"
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$before" ]; then echo 'PASS | откат: функции, триггеры, столбцы и права ровно как до миграции'; else echo 'FAIL | откат'; rc=1; fi
pg "-d $db -f $back"
if [ "$(echo "select count(*)>0 from public.cash_ops where comment <> ''" | pg "-At -d $db")" = t ]; then echo 'PASS | откат не стирает комментарии'; else echo 'FAIL | откат данные'; rc=1; fi
exit $rc
