#!/usr/bin/env bash
# bash run.sh <имя>  -> базы <имя> и <имя>_rb из шаблона cashtpl (копия устройства рабочей базы с миграциями до v142,
# как собрать: ../access_areas/README.md). Имя каждый раз новое, старые базы скрипт не трогает. Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261224_cash_fast.sql"; back="$root/ops/cash_fast/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
pg "-d postgres -c 'create database $db template ${TPL:-cashtpl}'"
pg "-d postgres -c 'create database ${db}_rb template ${TPL:-cashtpl}'"
before=$(echo "$sig" | pg "-At -d $db")
pg "-d $db -f $mig"
pg "-d $db -f $mig"   # повтор миграции ничего не ломает
pg "-d $db -f $here/seed.sql" >/dev/null
rc=0
python3 "$here/run.py" "$db" || rc=1
pg "-d ${db}_rb -f $mig"
pg "-d ${db}_rb -f $back"
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$before" ]; then echo 'PASS | откат: функции, таблицы и права ровно как до миграции'; else echo 'FAIL | откат'; rc=1; fi
pg "-d $db -f $back"
if [ "$(echo 'select (select count(*)>0 from app_private.cash_draft) and (select count(*)>0 from public.cash_ops where dept_1c is not null)' | pg "-At -d $db")" = t ]; then echo 'PASS | откат не теряет строки и подразделения'; else echo 'FAIL | откат данные'; rc=1; fi
exit $rc
