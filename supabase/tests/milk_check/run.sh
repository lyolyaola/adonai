#!/usr/bin/env bash
# Сверка молока вместе с миграцией прав (ветка claude/access-milk, ревью Дота 23.12). Локальный PostgreSQL 16,
# заглушки и вымышленные данные; рабочая база не используется. Фазы:
#   before — функции как в рабочей базе 23.12 (отпечаток md5 совпадает с рабочей);
#   access — + milk_check_fn из миграции прав (access_version.sql);
#   after  — + миграция молока поверх прав (порядок переноса);
#   order  — миграция молока без миграции прав должна отказаться;
#   wrong  — права ПОСЛЕ молока: показывает, почему порядок важен (поле health пропадает);
#   откат  — откат молока возвращает ровно версию миграции прав.
# Ненулевой код выхода при любом FAIL.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); mig="$here/../../migrations/20261223_milk_check_state.sql"; rb="$here/../../ops/milk_check_state/rollback.sql"
bin=/usr/lib/postgresql/16/bin; d=$(mktemp -d); port=55432
cp "$here"/stubs.sql "$here"/before_prod.sql "$here"/access_version.sql "$here"/cases.sql "$mig" "$rb" "$d"/
as=""; if [ "$(id -u)" = 0 ]; then chown -R postgres "$d"; as="runuser -u postgres --"; fi
$as "$bin/initdb" -D "$d/db" -U postgres -A trust -E UTF8 --no-locale >/dev/null
$as "$bin/pg_ctl" -D "$d/db" -o "-p $port -k $d" -l "$d/log" -w start >/dev/null
trap '$as "$bin/pg_ctl" -D "$d/db" stop -m fast >/dev/null; rm -rf "$d"' EXIT
FP="select string_agg(p.proname||' '||md5(regexp_replace(p.prosrc,'\s+','','g')), ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname in ('milk_check_refresh','milk_check_fn','milk_check_health')"
fails=0
check(){ if [ "$2" = "$3" ]; then echo "PASS | $1"; else echo "FAIL | $1: «$2», ждали «$3»"; fails=$((fails+1)); fi; }
db(){ $as psql -h "$d" -p $port -U postgres -X -q -c "create database $1" postgres; P="$as psql -h $d -p $port -U postgres -X -q -v ON_ERROR_STOP=1 -At -d $1"; $P -f "$d/stubs.sql"; $P -f "$d/before_prod.sql"; }
mf=$(basename "$mig")
for phase in before access after; do
  db t_$phase
  [ $phase != before ] && $P -f "$d/access_version.sql"
  [ $phase = after ] && $P -f "$d/$mf" 2>/dev/null
  [ $phase = access ] && access_fp=$($P -c "$FP")
  echo "== $phase =="; out=$($P -F ' | ' -f "$d/cases.sql" | grep -E 'PASS|FAIL|/'); echo "$out"
  [ $phase = after ] && echo "$out" | grep -q '| FAIL |' && fails=$((fails+1))
  [ $phase = before ] && check "before: отпечаток функций = рабочая база" "$($P -c "$FP")" "milk_check_fn e9e5e65ac036ca2978a6a20db226545e,milk_check_refresh 7752387ada185aa533ac8c0e7f73da2d"
done
echo "== порядок и откат =="
db t_order; $P -c "drop function app_private.acc_view(text)"
if $P -f "$d/$mf" >/dev/null 2>&1; then check "миграция молока без миграции прав отказывается" "прошла" "отказ"; else check "миграция молока без миграции прав отказывается" "отказ" "отказ"; fi
db t_after2; $P -f "$d/access_version.sql"; $P -f "$d/$mf" 2>/dev/null
check "после прав и молока: проверка права из миграции прав" "$($P -c "select (prosrc like '%acc_view(''milk.check'')%' and prosrc not like '%has_section%')::text from pg_proc where oid='app_private.milk_check_fn(jsonb)'::regprocedure")" "true"
check "после прав и молока: поле health на месте" "$($P -c "select (prosrc like '%''health''%')::text from pg_proc where oid='app_private.milk_check_fn(jsonb)'::regprocedure")" "true"
$P -f "$d/$mf" 2>/dev/null; $P -f "$d/rollback.sql" 2>/dev/null
check "откат молока (после повторной миграции): ровно версия миграции прав" "$($P -c "$FP")" "$access_fp"
check "откат молока: таблицы снимков нет" "$($P -c "select coalesce(to_regclass('app_private.fn_snapshot')::text,'нет')")" "нет"
check "откат молока: состояния сверки нет" "$($P -c "select coalesce(to_regclass('app_private.milk_check_state')::text,'нет')")" "нет"
db t_wrong; $P -f "$d/access_version.sql"; $P -f "$d/$mf" 2>/dev/null; $P -f "$d/access_version.sql"
echo "INFO | неверный порядок (права после молока): health в milk_check_fn = $($P -c "select (prosrc like '%''health''%')::text from pg_proc where oid='app_private.milk_check_fn(jsonb)'::regprocedure") — поэтому переносить только вместе и по порядку"
if [ $fails -gt 0 ]; then echo "ИТОГ: есть FAIL ($fails)"; exit 1; fi
echo "ИТОГ: все проверки прошли"
