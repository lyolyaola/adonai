#!/usr/bin/env bash
# Локальный PostgreSQL 16, заглушки с теми же подписями. Два исходных состояния прав:
#  A — как в рабочей базе 23.12 (PUBLIC, postgres, authenticated, service_role);
#  B — как в тесте Дота 23.12 (явно anon и authenticated, без PUBLIC) + посторонняя роль other.
# После миграции anon не вызывает, authenticated вызывает; после отката набор записей прав (aclitem) ровно как до миграции.
# Ненулевой код выхода при любом FAIL.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; bin=/usr/lib/postgresql/16/bin; d=$(mktemp -d); port=55435
cp "$root/migrations/20261223_advisors_anon.sql" "$root/ops/advisors_anon_rollback.sql" "$d/"
as=""; if [ "$(id -u)" = 0 ]; then chown -R postgres "$d"; as="runuser -u postgres --"; fi
$as "$bin/initdb" -D "$d/db" -U postgres -E UTF8 --no-locale >/dev/null 2>&1
$as "$bin/pg_ctl" -D "$d/db" -o "-p $port -k $d" -l "$d/log" -w start >/dev/null
trap '$as "$bin/pg_ctl" -D "$d/db" stop -m fast >/dev/null; rm -rf "$d"' EXIT
fails=0; pass=0
ok(){ if [ "$2" = "$3" ]; then echo "PASS | $1"; pass=$((pass+1)); else echo "FAIL | $1: получили «$2», ждали «$3»"; fails=$((fails+1)); fi; }
sigs="cp_settle(p jsonb)|fleet_cost_save(p jsonb)|fleet_my_day()|fleet_ref(p jsonb)|fleet_route_points(p_route bigint)|fleet_save(p jsonb)|fleet_shift_end(p jsonb)|fleet_shift_get(p_id bigint)|fleet_shift_start(p jsonb)|fleet_shifts_list(p jsonb)|fleet_stop_save(p jsonb)|receipt_doc(p jsonb)|receipt_filters(p jsonb)|receipt_journal(p jsonb)"
for st in A B; do
  db=t_$(echo $st | tr A-Z a-z); $as psql -h "$d" -p $port -U postgres -X -q -c "create database $db" postgres
  P="$as psql -h $d -p $port -U postgres -X -q -v ON_ERROR_STOP=1 -At -d $db"
  $P -c "do \$\$ begin create role anon; exception when duplicate_object then null; end \$\$; do \$\$ begin create role authenticated; exception when duplicate_object then null; end \$\$; do \$\$ begin create role service_role; exception when duplicate_object then null; end \$\$; do \$\$ begin create role other; exception when duplicate_object then null; end \$\$; create schema app_private;"
  echo "$sigs" | tr '|' '\n' | while read -r s; do
    $P -c "create function public.$s returns int language sql security definer as 'select 1'"
    n=${s%%(*}
    if [ $st = A ]; then $P -c "grant execute on function public.$n to authenticated, service_role"
    else $P -c "revoke execute on function public.$n from public; grant execute on function public.$n to anon, authenticated"; fi
  done
  ACL="select string_agg(p.proname||'='||coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x),'null'), ';' order by p.proname) from pg_proc p where p.pronamespace='public'::regnamespace"
  CNT="select count(*) filter (where has_function_privilege('anon', p.oid, 'execute'))||' '||count(*) filter (where has_function_privilege('authenticated', p.oid, 'execute'))||' '||count(*) filter (where has_function_privilege('other', p.oid, 'execute')) from pg_proc p where p.pronamespace='public'::regnamespace"
  before_acl=$($P -c "$ACL"); before_cnt=$($P -c "$CNT")
  if [ $st = A ]; then ok "$st до: anon/authenticated/other" "$before_cnt" "14 14 14"; else ok "$st до: anon/authenticated/other" "$before_cnt" "14 14 0"; fi
  $P -f "$d/20261223_advisors_anon.sql" >/dev/null
  ok "$st после миграции: anon/authenticated/other" "$($P -c "$CNT")" "0 14 0"
  $P -f "$d/20261223_advisors_anon.sql" >/dev/null   # повторный запуск не затирает снимок
  ok "$st повторная миграция: снимок = права до миграции" "$($P -c "select string_agg(p.proname||'='||coalesce((select string_agg(x::text, ',' order by x::text) from unnest(s.acl) x),'null'), ';' order by p.proname) from app_private.acl_snapshot s join pg_proc p on p.oid=s.fn")" "$before_acl"
  $P -f "$d/advisors_anon_rollback.sql" >/dev/null
  ok "$st после отката: права ровно как до миграции" "$($P -c "$ACL")" "$before_acl"
  ok "$st после отката: anon/authenticated/other как до" "$($P -c "$CNT")" "$before_cnt"
done
echo "ИТОГ: $pass прошли, $fails не прошли"
[ $fails = 0 ]
