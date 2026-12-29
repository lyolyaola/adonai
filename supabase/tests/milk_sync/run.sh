#!/usr/bin/env bash
# bash run.sh <имя> [шаблон]  -> базы <имя> и <имя>_rb из шаблона adcopy (копия устройства рабочей базы, как собрать: ../access_areas/README.md).
# Имя каждый раз новое, старые базы скрипт не трогает. Рабочая база и Google не используются, данные выдуманные.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; tpl=${2:-adcopy}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261224_milk_sync.sql"; back="$root/ops/milk_sync/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
pg "-d postgres -c 'create database $db template $tpl'"
pg "-d postgres -c 'create database ${db}_rb template $tpl'"
before=$(echo "$sig" | pg "-At -d $db")
pg "-d $db -f $mig" 2>/dev/null >&2
pg "-d $db -f $mig" 2>/dev/null >&2   # повтор миграции ничего не ломает
pair="$root/migrations/20261227100000_milk_pair.sql"; pback="$root/ops/milk_pair/rollback.sql"
stale="$root/migrations/20261227130000_milk_pair_stale.sql"; sback="$root/ops/milk_pair_stale/rollback.sql"
mid=$(echo "$sig" | pg "-At -d $db")
pg "-d $db -f $pair" 2>/dev/null >&2
pg "-d $db -f $pair" 2>/dev/null >&2
mid2=$(echo "$sig" | pg "-At -d $db")
pg "-d $db -f $stale" 2>/dev/null >&2
pg "-d $db -f $stale" 2>/dev/null >&2
tmpl="$root/migrations/20261229140000_milk_sync_tmpl.sql"; tback="$root/ops/milk_sync_tmpl/rollback.sql"
mid3=$(echo "$sig" | pg "-At -d $db")
pg "-d $db -f $tmpl" 2>/dev/null >&2
pg "-d $db -f $tmpl" 2>/dev/null >&2
pg "-d $db -f $here/seed.sql" >/dev/null
rc=0
node --no-warnings --experimental-strip-types "$here/run.mjs" "$db" "$(cd "$root/.." && pwd)" || rc=1
pg "-d ${db}_rb -f $mig" 2>/dev/null >&2
pg "-d ${db}_rb -f $pair" 2>/dev/null >&2
pg "-d ${db}_rb -f $stale" 2>/dev/null >&2
pg "-d ${db}_rb -f $tmpl" 2>/dev/null >&2
pg "-d ${db}_rb -f $tback" 2>/dev/null >&2
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$mid3" ]; then echo 'PASS | откат milk_sync_tmpl: ровно как до него'; else echo 'FAIL | откат milk_sync_tmpl'; rc=1; fi
pg "-d ${db}_rb -f $sback" 2>/dev/null >&2
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$mid2" ]; then echo 'PASS | откат milk_pair_stale: ровно как до него'; else echo 'FAIL | откат milk_pair_stale'; rc=1; fi
pg "-d ${db}_rb -f $pback" 2>/dev/null >&2
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$mid" ]; then echo 'PASS | откат milk_pair: ровно как до него'; else echo 'FAIL | откат milk_pair'; rc=1; fi
pg "-d ${db}_rb -f $back" 2>/dev/null
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$before" ]; then echo 'PASS | откат: функции, таблицы и права ровно как до миграции'; else echo 'FAIL | откат'; rc=1; fi
a=$(echo 'select count(*) from app_private.milk_source' | pg "-At -d $db"); pg "-d $db -f $sback" 2>/dev/null >&2; pg "-d $db -f $pback" 2>/dev/null >&2; pg "-d $db -f $back" 2>/dev/null
if [ "$(echo 'select count(*) from app_private.milk_source' | pg "-At -d $db")" = "$a" ] && [ "$(echo 'select count(*) > 0 from app_private.milk_sync_run' | pg "-At -d $db")" = t ]; then echo 'PASS | откат не теряет принятые строки и журнал загрузок'; else echo 'FAIL | откат данных'; rc=1; fi
exit $rc
