#!/usr/bin/env bash
# Локальный PostgreSQL 16, заглушки с теми же подписями: после миграции anon не может, authenticated может; откат возвращает как было.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; bin=/usr/lib/postgresql/16/bin; d=$(mktemp -d); port=55435
cp "$root/migrations/20261223_advisors_anon.sql" "$root/ops/advisors_anon_rollback.sql" "$d/"
as=""; if [ "$(id -u)" = 0 ]; then chown -R postgres "$d"; as="runuser -u postgres --"; fi
$as "$bin/initdb" -D "$d/db" -U postgres -E UTF8 --no-locale >/dev/null 2>&1
$as "$bin/pg_ctl" -D "$d/db" -o "-p $port -k $d" -l "$d/log" -w start >/dev/null
trap '$as "$bin/pg_ctl" -D "$d/db" stop -m fast >/dev/null; rm -rf "$d"' EXIT
P="$as psql -h $d -p $port -U postgres -X -q -v ON_ERROR_STOP=1 -At postgres"
$P -c "create role anon; create role authenticated; create schema app_private;"
for s in "cp_settle(p jsonb)" "fleet_cost_save(p jsonb)" "fleet_my_day()" "fleet_ref(p jsonb)" "fleet_route_points(p_route bigint)" "fleet_save(p jsonb)" "fleet_shift_end(p jsonb)" "fleet_shift_get(p_id bigint)" "fleet_shift_start(p jsonb)" "fleet_shifts_list(p jsonb)" "fleet_stop_save(p jsonb)" "receipt_doc(p jsonb)" "receipt_filters(p jsonb)" "receipt_journal(p jsonb)"; do
  $P -c "create function public.$s returns int language sql security definer as 'select 1'"; done
for s in "onec_ref(text)" "settle_metas()" "onec_enum_ru(text)" "bench(jsonb)" "receipt_meta(text)"; do $P -c "create function app_private.$s returns int language sql as 'select 1'"; done
Q="select count(*) filter (where has_function_privilege('anon', p.oid, 'execute'))||' '||count(*) filter (where has_function_privilege('authenticated', p.oid, 'execute'))||' '||(select count(*) from pg_proc q where q.pronamespace='app_private'::regnamespace and q.proconfig is not null) from pg_proc p where p.pronamespace='public'::regnamespace"
check(){ r=$($P -c "$Q"); if [ "$r" = "$2" ]; then echo "PASS | $1: anon/authenticated/search_path = $r"; else echo "FAIL | $1: $r, ждали $2"; fi; }
check "до" "14 14 0"; $P -f "$d/20261223_advisors_anon.sql"; check "после миграции" "0 14 0"
$P -f "$d/advisors_anon_rollback.sql"; check "после отката" "14 14 0"
