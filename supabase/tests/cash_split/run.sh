#!/usr/bin/env bash
# bash run.sh <новое имя> <шаблон: рабочее устройство + cash_fast + cash_to_1c>
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; tpl=${2:-qaset}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261224_cash_split.sql"; back="$root/ops/cash_split/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
pg "-d postgres -c 'create database $db template $tpl'"; pg "-d postgres -c 'create database ${db}_rb template $tpl'"
before=$(echo "$sig" | pg "-At -d $db")
pg "-d $db -f $mig" 2>/dev/null; pg "-d $db -f $mig" 2>/dev/null
pg "-d $db -f $root/tests/cash_to_1c/seed.sql -f $here/seed.sql" >/dev/null
rc=0; python3 "$here/run.py" "$db" || rc=1
if [ -f "$back" ]; then pg "-d ${db}_rb -f $mig" 2>/dev/null; pg "-d ${db}_rb -f $back" 2>/dev/null
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$before" ]; then echo 'PASS | откат: функции, таблицы и права ровно как до миграции'; else echo 'FAIL | откат'; rc=1; fi; fi
T() { [ "$(echo "$2" | pg "-At -d $db")" = t ] && echo "PASS | $1" || { echo "FAIL | $1"; rc=1; }; }
echo "create table public.t_was as select contract, sum(amt) a from app_private.settle_mov group by 1; create table public.t_cash as select sum(case when direction = 'in' then amount else -amount end) c from public.cash_ops where cancelled_at is null" | pg "-d $db"
pg "-d $db -f $back" 2>/dev/null
T 'откат с данными: расшифровки не стёрты, деньги те же' "select (select count(*) > 0 from app_private.cash_split) and (select sum(case when direction = 'in' then amount else -amount end) from public.cash_ops where cancelled_at is null) = (select c from public.t_cash)"
T 'откат с данными: общий долг контрагентов тот же' "select (select sum(a) from public.t_was) = (select sum(amt) from app_private.settle_mov)"
exit $rc
