#!/usr/bin/env bash
# bash run.sh <имя> [шаблон]  -> базы <имя> и <имя>_rb из шаблона adcopy (копия устройства рабочей базы с миграциями до v142,
# как собрать: ../access_areas/README.md). Имя каждый раз новое, старые базы скрипт не трогает. Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; tpl=${2:-adcopy}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261224_milk_docs_journal.sql"; back="$root/ops/milk_docs_journal/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
pg "-d postgres -c 'create database $db template $tpl'"
pg "-d postgres -c 'create database ${db}_rb template $tpl'"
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
if [ "$(echo 'select count(*) from app_private.milk_doc_link' | pg "-At -d $db")" = 1 ]; then echo 'PASS | откат не теряет подтверждённые связи'; else echo 'FAIL | откат связи'; rc=1; fi
exit $rc
