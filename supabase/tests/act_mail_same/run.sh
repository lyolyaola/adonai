#!/usr/bin/env bash
# bash run.sh <имя новой базы> [old] -> база из шаблона tpl (все миграции). Акт сверки: уходит только тот, что показан. old — те же проверки без правки.
# Рабочая база не используется, писем нет.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20270102090000_act_mail_same.sql"; back="$root/ops/act_mail_same/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
pg "-d postgres -c 'create database $db template ${TPL:-tpl}'"
pg "-d $db -f $back -f $back"; before=$(echo "$sig" | pg "-At -d $db")
[ "$(echo "select string_agg(md5(prosrc), ',' order by proname) from pg_proc where proname in ('cp_act_doc', 'cp_act_take')" | pg "-At -d $db")" = 14f78dd5cc41728ddb51c5c1f8673996,41a71ff63f2e0f40cb8f94ad641e917d ] && echo 'PASS | откат возвращает обе функции ровно как в рабочей базе (v323)' || { echo 'FAIL | откат: функции не как в v323'; exit 1; }
if [ "${2:-}" != old ]; then pg "-d $db -f $mig"; one=$(echo "$sig" | pg "-At -d $db"); pg "-d $db -f $mig"
  [ "$(echo "$sig" | pg "-At -d $db")" = "$one" ] && echo 'PASS | повторная установка ничего не меняет' || { echo 'FAIL | повторная установка'; exit 1; }; fi
rc=0; python3 "$here/run.py" "$db" || rc=1
cnt='select count(*) from app_private.cp_act_sends'; n=$(echo "$cnt" | pg "-At -d $db"); pg "-d $db -f $back"
[ "$(echo "$sig" | pg "-At -d $db")" = "$before" ] && echo 'PASS | откат: функции и права прежние' || { echo 'FAIL | откат'; rc=1; }
[ "$(echo "$cnt" | pg "-At -d $db")" = "$n" ] && echo 'PASS | откат не стирает отметки об отправке' || { echo 'FAIL | откат: отметки'; rc=1; }
exit $rc
