#!/usr/bin/env bash
# bash run.sh <имя> -> базы <имя> и <имя>_rb из шаблона tpl (стенд adonai-qa: устройство базы + миграции коммита). Данные выдуманные.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root="$here/../.."; db=${1:?имя новой базы}; rc=0; P="psql -X -q -v ON_ERROR_STOP=1"
mig="$root/migrations/20261224_personal_card.sql"; back="$root/ops/personal_card/rollback.sql"
sig="select md5(string_agg(x, '|' order by x)) from (select n.nspname||p.proname||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') x from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f' union all select c.relname||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','app_private')) z"
for x in "$db" "${db}_rb"; do createdb -T tpl "$x"; done
$P -d "$db" -f /qa/tests/seed_stand.sql -f "$here/seed.sql" >/dev/null
python3 "$here/run.py" "$db" || rc=1
$P -d "${db}_rb" -f "$back"; one=$($P -At -d "${db}_rb" -c "$sig")
left=$($P -At -d "${db}_rb" -c "select count(*) from pg_class where relname like 'pcard%'" -c "select count(*) from pg_proc where proname like 'pcard%'" | paste -sd+)
[ "$left" = 0+0 ] && echo 'PASS | откат: от раздела ничего не осталось' || { echo "FAIL | откат: осталось $left"; rc=1; }
$P -d "${db}_rb" -f "$mig"; $P -d "${db}_rb" -f "$mig" && echo 'PASS | миграция ставится повторно без ошибок'
$P -d "${db}_rb" -f "$back"; [ "$($P -At -d "${db}_rb" -c "$sig")" = "$one" ] && echo 'PASS | перенос и откат возвращают функции, таблицы и права как были' || { echo 'FAIL | откат меняет другое'; rc=1; }
exit $rc
