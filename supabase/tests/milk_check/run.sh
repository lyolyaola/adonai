#!/usr/bin/env bash
# Проверка сверки молока на локальном PostgreSQL 16 с заглушками (вымышленные данные). Рабочая база не используется.
# Запуск: bash supabase/tests/milk_check/run.sh → результаты «как в рабочей базе» (before) и «после исправления» (after).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); mig="$here/../../migrations/20261223_milk_check_state.sql"
bin=/usr/lib/postgresql/16/bin; d=$(mktemp -d); port=55432
cp "$here"/stubs.sql "$here"/before_prod.sql "$here"/cases.sql "$mig" "$d"/
as=""; if [ "$(id -u)" = 0 ]; then chown -R postgres "$d"; as="runuser -u postgres --"; fi
$as "$bin/initdb" -D "$d/db" -U postgres -A trust >/dev/null
$as "$bin/pg_ctl" -D "$d/db" -o "-p $port -k $d" -l "$d/log" -w start >/dev/null
trap '$as "$bin/pg_ctl" -D "$d/db" stop -m fast >/dev/null; rm -rf "$d"' EXIT
after_fail=0
for phase in before after; do
  $as psql -h "$d" -p $port -U postgres -X -q -c "create database t_$phase" postgres
  P="$as psql -h $d -p $port -U postgres -X -q -v ON_ERROR_STOP=1 -d t_$phase"
  $P -f "$d/stubs.sql"; $P -f "$d/before_prod.sql"
  if [ $phase = after ]; then $P -f "$d/$(basename "$mig")"; fi
  echo "== $phase =="; out=$($P -At -F ' | ' -f "$d/cases.sql" | grep -E 'PASS|FAIL|/'); echo "$out"
  if [ $phase = after ] && echo "$out" | grep -q '| FAIL |'; then after_fail=1; fi
  if [ $phase = before ]; then echo "-- отпечаток функций (сравнить с рабочей базой):"; $P -At -c "select p.proname||' '||md5(regexp_replace(p.prosrc,'\s+','','g')) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname in ('milk_check_refresh','milk_check_fn') order by 1"; fi
done
echo "== откат =="
$as psql -h "$d" -p $port -U postgres -X -q -c "create database t_rb" postgres
P="$as psql -h $d -p $port -U postgres -X -q -v ON_ERROR_STOP=1 -d t_rb"
cp "$here/../../ops/milk_check_state/rollback.sql" "$d/"; [ "$(id -u)" = 0 ] && chown postgres "$d/rollback.sql"
$P -f "$d/stubs.sql"; $P -f "$d/before_prod.sql"; $P -f "$d/$(basename "$mig")"; $P -f "$d/rollback.sql"
$P -At -c "select p.proname||' '||md5(regexp_replace(p.prosrc,'\s+','','g')) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname in ('milk_check_refresh','milk_check_fn','milk_check_health') order by 1"
$P -At -c "select 'state table: '||coalesce(to_regclass('app_private.milk_check_state')::text,'нет')"
$P -At -c "select 'ok'" >/dev/null
if [ "$after_fail" = 1 ]; then echo "ИТОГ: есть FAIL после исправления"; exit 1; fi
fp=$($P -At -c "select string_agg(p.proname||' '||md5(regexp_replace(p.prosrc,'\s+','','g')), ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname in ('milk_check_refresh','milk_check_fn','milk_check_health')")
if [ "$fp" != "milk_check_fn e9e5e65ac036ca2978a6a20db226545e,milk_check_refresh 7752387ada185aa533ac8c0e7f73da2d" ]; then echo "ИТОГ: откат не вернул функции рабочей базы: $fp"; exit 1; fi
echo "ИТОГ: все проверки после исправления прошли, откат вернул функции рабочей базы"
