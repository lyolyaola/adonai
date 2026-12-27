#!/usr/bin/env bash
# bash run.sh <новое имя базы> [шаблон]: права «Мотивации продаж» и каталога складов, повтор миграции и откат. Прежние базы не трогает, данные выдуманы.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; tpl=${2:-tpl}; rc=0
pg() { if [ -n "${PGUSER:-}" ]; then psql -X -q -At -v ON_ERROR_STOP=1 "$@"; else su postgres -c "$(printf '%q ' psql -X -q -At -v ON_ERROR_STOP=1 "$@")"; fi; }
sig="select md5(string_agg(x,'|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f') q"
m="$root/migrations"; mig="$m/20261227170000_sales_scope.sql"; rb="$root/ops/sales_scope/rollback.sql"
pg -d postgres -c "create database $db template $tpl"
# раздел, защита Дота и сама миграция могут уже быть в шаблоне стенда
if [ "$(pg -d "$db" -c "select to_regprocedure('public.sales_motivation_board(jsonb)') is null")" = t ]; then pg -d "$db" -f "$m/20261227113000_modules_wholesale_motivation.sql" >/dev/null; fi
if [ "$(pg -d "$db" -c "select to_regprocedure('app_private.sales_pay_ok()') is not null")" = t ]; then pg -d "$db" -f "$rb" >/dev/null; fi
if [ "$(pg -d "$db" -c "select count(*) from app_private.fn_snapshot where tag = 'dot_sales_motivation_owner_guard_20261227'")" = 0 ]; then pg -d "$db" -f "$m/20261227141858_dot_sales_motivation_temporary_owner_only.sql" >/dev/null; fi
h="select string_agg(md5(pg_get_functiondef(p.oid)), ' ' order by proname) from pg_proc p where proname in ('sales_motivation_board','sales_motivation_my','sales_motivation_rule_save','wholesale_catalog') and pronamespace='public'::regnamespace"
if [ "$(pg -d "$db" -c "$h")" = '9fe3afcf04b7929787b24154c7903cf3 2e4669675dea5e1f1c2b98317f18ad6d 3d4e52cce6140299fcd28bb16b1b764a f2a965f115fe041761daa5812a33f1bc' ]; then echo 'PASS | до миграции функции те же, что в рабочей базе 27.12'; else echo 'FAIL | функции не те, что в рабочей базе'; rc=1; fi
before=$(pg -d "$db" -c "$sig")
[ -z "${BEFORE:-}" ] || { python3 "$here/run.py" "$db"; exit; }          # BEFORE=1: как было до исправления
pg -d "$db" -f "$mig" -f "$mig" >/dev/null 2>&1; python3 "$here/run.py" "$db" || rc=1
rules="select md5(string_agg(x::text,'|' order by id)) from public.sales_motivation_rules x"; a=$(pg -d "$db" -c "$rules")
pg -d "$db" -f "$rb" >/dev/null
if [ "$(pg -d "$db" -c "$sig")" = "$before" ]; then echo 'PASS | откат: функции и права ровно как до исправления, защита Дота на месте'; else echo 'FAIL | откат'; rc=1; fi
if [ "$(pg -d "$db" -c "$rules")" = "$a" ]; then echo 'PASS | откат: правила мотивации на месте'; else echo 'FAIL | откат: правила'; rc=1; fi
pg -d "$db" -f "$mig" >/dev/null 2>&1
if [ "$(pg -d "$db" -c "select app_private.sales_motivation_gate() is distinct from true and exists (select 1 from app_private.goods_stock_cache where org = 'OA')")" = t ]; then echo 'PASS | после отката ставится снова, раздел закрыт, остатки пересобраны'; else echo 'FAIL | повторная установка'; rc=1; fi
exit $rc
