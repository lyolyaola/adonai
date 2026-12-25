#!/usr/bin/env bash
# bash run.sh <имя> [шаблон]  -> базы <имя> (с миграцией), <имя>_was (как сейчас) и <имя>_rb из шаблона visbase (копия устройства рабочей базы v144,
# как собрать: ../access_areas/README.md). Имя каждый раз новое, старые базы скрипт не трогает. Рабочая база не используется.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; tpl=${2:-visbase}
pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
mig="$root/migrations/20261224_visibility_fix.sql"; back="$root/ops/visibility_fix/rollback.sql"; rc=0
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
for x in "$db" "${db}_was" "${db}_rb"; do pg "-d postgres -c 'create database $x template $tpl'"; done
before=$(echo "$sig" | pg "-At -d ${db}_rb")
pg "-d $db -f $mig"; pg "-d $db -f $mig"   # повтор миграции ничего не ломает
pg "-d $db -f $here/seed.sql" >/dev/null; pg "-d ${db}_was -f $here/seed.sql" >/dev/null
python3 "$here/run.py" "$db" || rc=1
was=$(python3 "$here/run.py" "${db}_was" || true)
if [[ "$was" =~ FAIL\ \|[^$'\n']*причина\ не\ видна && "$was" =~ FAIL\ \|[^$'\n']*закрытой\ реализации && "$was" =~ FAIL\ \|[^$'\n']*пустые\ поля && "$was" =~ FAIL\ \|[^$'\n']*чужих\ названий && "$was" =~ FAIL\ \|[^$'\n']*смена\ открывается ]]; then echo "PASS | на нынешней версии эти же проверки ловят утечки (молоко, погрузка, касса) и падения на пустом поле (погрузка, рейсы) ($(grep -c '^FAIL' <<<"$was") FAIL)"; else echo 'FAIL | проверки не ловят утечку'; rc=1; fi
pg "-d ${db}_rb -f $mig"; pg "-d ${db}_rb -f $back"
if [ "$(echo "$sig" | pg "-At -d ${db}_rb")" = "$before" ]; then echo 'PASS | откат: функции, таблицы и права ровно как до миграции'; else echo 'FAIL | откат'; rc=1; fi
exit $rc
