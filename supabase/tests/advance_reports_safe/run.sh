#!/usr/bin/env bash
# bash run.sh <имя> [old] -> база <имя> из шаблона tpl (все миграции). Проверка Дота 29.12: авансовые отчёты закрывают выдачу один раз. old — те же проверки на v297, без правки.
# Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261230120000_advance_reports_safe.sql"; back="$root/ops/advance_reports_safe/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' and p.proname !~ '^t_' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
pg "-d postgres -c 'create database $db template ${TPL:-tpl}'"
pg "-d $db -f $back -f $back"; before=$(echo "$sig" | pg "-At -d $db")
if [ "${2:-}" != old ]; then pg "-d $db -f $mig"; one=$(echo "$sig" | pg "-At -d $db"); pg "-d $db -f $mig"
  [ "$(echo "$sig" | pg "-At -d $db")" = "$one" ] && echo 'PASS | повторная установка ничего не меняет' || { echo 'FAIL | повторная установка'; exit 1; }; fi
pg "-d $db -f $here/../cash_to_1c/seed.sql" >/dev/null
rc=0; python3 "$here/run.py" "$db" || rc=1
cnt="select (select count(*) from public.advance_reports)||':'||(select count(*) from public.cash_ops)||':'||(select count(*) from public.cash_advance_lines)"
n=$(echo "$cnt" | pg "-At -d $db"); pg "-d $db -f $back"
[ "$(echo "$sig" | pg "-At -d $db")" = "$before" ] && echo 'PASS | откат: функции и права как в v297' || { echo 'FAIL | откат'; rc=1; }
[ "$(echo "$cnt" | pg "-At -d $db")" = "$n" ] && echo 'PASS | откат не стирает отчёты и ордера' || { echo 'FAIL | откат данные'; rc=1; }
exit $rc
