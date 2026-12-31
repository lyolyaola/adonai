#!/usr/bin/env bash
# bash run.sh <имя> [old] -> базы <имя> (касса) и <имя>_d (сводка) из шаблона tpl. Проверка Дота 30.12: факт кассы и остаток на одну минуту, год лимитов ФОП из дня сводки.
# old — те же проверки на v302, без правки: должны не проходить. Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; export PGOPTIONS='-c client_min_messages=warning'
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261231090000_cash_same_moment_digest_year.sql"; back="$root/ops/cash_same_moment/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' and p.proname !~ '^t_' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
s() { echo "$sig" | pg "-At -d $1"; }
for x in "$db" "${db}_d"; do pg "-d postgres -c 'create database $x template ${TPL:-tpl}'"; done
pg "-d $db -f $back -f $back" && pg "-d ${db}_d -f $back"; before=$(s "$db")
if [ "${2:-}" != old ]; then
  pg "-d $db -f $mig"; one=$(s "$db"); [ "$one" != "$before" ] && echo 'PASS | правка ставится поверх v302' || { echo 'FAIL | правка ничего не поменяла'; exit 1; }
  pg "-d $db -f $mig"; [ "$(s "$db")" = "$one" ] && echo 'PASS | повторная установка ничего не меняет' || { echo 'FAIL | повторная установка'; exit 1; }
  pg "-d $db -f $back"; [ "$(s "$db")" = "$before" ] && echo 'PASS | откат возвращает v302 точно' || { echo 'FAIL | откат'; exit 1; }
  pg "-d $db -f $mig"; [ "$(s "$db")" = "$one" ] && echo 'PASS | установка после отката' || { echo 'FAIL | установка после отката'; exit 1; }
  pg "-d ${db}_d -f $mig"
fi
pg "-d $db -f $here/../cash_to_1c/seed.sql" >/dev/null; pg "-d ${db}_d -f ${SEED:-/qa/tests/seed_stand.sql} -f $here/../digest/seed.sql" >/dev/null
rc=0; python3 "$here/run.py" "$db" "${db}_d" || rc=1
cnt="select (select count(*)||':'||sum(counted)||':'||sum(book) from public.cash_counts)||':'||(select count(*) from public.cash_ops)"
n=$(echo "$cnt" | pg "-At -d $db"); pg "-d $db -f $back"
[ "$(s "$db")" = "$before" ] && echo 'PASS | откат на живых данных: функции и права как в v302' || { echo 'FAIL | откат на данных'; rc=1; }
[ "$(echo "$cnt" | pg "-At -d $db")" = "$n" ] && echo 'PASS | откат не трогает пересчёты и ордера' || { echo 'FAIL | откат стёр данные'; rc=1; }
exit $rc
