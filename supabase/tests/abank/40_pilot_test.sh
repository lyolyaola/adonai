#!/bin/sh
# А-Банк, пробный день (ABANK-002): 35 проверок на выдуманных данных.
# Нужен PostgreSQL (16 или 17) с доступом суперпользователя; по умолчанию сокет /tmp, порт 5499, как у остальных тестов abank.
# Тест сам создаёт отдельную базу abank_pilot (стирает прежнюю с тем же именем) и в рабочую базу не ходит.
# Запуск: sh supabase/tests/abank/40_pilot_test.sh      Код выхода: 0 — все прошли, 1 — есть провал.
set -u
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../../.." && pwd)
H=${PGHOST:-/tmp}; PT=${PGPORT:-5499}; U=${PGUSER:-postgres}; DB=${ABANK_PILOT_DB:-abank_pilot}
MIG_BASE="$ROOT/supabase/migrations/20261222_abank_statements.sql"
MIG_FIX="$ROOT/supabase/migrations/20261224_abank_pilot.sql"
OPS="$ROOT/supabase/ops/abank_pilot"
PS="psql -h $H -p $PT -U $U -d $DB -qAtX"
pass=0; fail=0
ok()  { pass=$((pass + 1)); echo "PASS | $1"; }
bad() { fail=$((fail + 1)); echo "FAIL | $1${2:+ | $2}"; }
q()   { $PS -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
is()  { got=$(q "$2"); [ "$got" = "$3" ] && ok "$1" || bad "$1" "ждали «$3», получили «$got»"; }
run() { $PS -v ON_ERROR_STOP=1 "$@" 2>&1; }   # psql-файл, вывод вместе с ошибками
has() { case "$2" in *"$3"*) ok "$1";; *) bad "$1" "нет «$3» в: $(echo "$2" | tail -2)";; esac; }

# выдуманные счета (не настоящие)
IBAN="UA$(printf '2%.0s' $(seq 27))"; OTHER="UA$(printf '9%.0s' $(seq 27))"
ORG=87654321; ORG2=87654322   # выдуманные организации; настоящие из миграции выключаются ниже

psql -h $H -p $PT -U $U -d postgres -qAtX -c "drop database if exists $DB" -c "create database $DB" >/dev/null || { echo "нет PostgreSQL"; exit 2; }
run -f "$HERE/00_local_stub.sql" >/dev/null || { echo "stub не загрузился"; exit 2; }
run -f "$MIG_BASE" >/dev/null || { echo "миграция 20261222 не применилась"; exit 2; }
q "insert into bank_private.abank_allowed(tax_id, note) values ('$ORG','ТЕСТ ТОВ 1'), ('$ORG2','ТЕСТ ТОВ 2');
   insert into public.bank_companies(tax_id, name, token_secret_name) values ('$ORG','ТЕСТ ТОВ 1','test_1'), ('$ORG2','ТЕСТ ТОВ 2','test_2');
   update bank_private.abank_allowed set enabled = false where tax_id not in ('$ORG','$ORG2');" >/dev/null || { echo "выдуманные организации не добавились"; exit 2; }

# Подготовка: этап 1 → токен работает → этап 2, счёт сохранён, пилот на один день (как в 10_sql_tests)
D=$(q "select (now() at time zone 'Europe/Kyiv')::date - 3")
TODAY=$(q "select (now() at time zone 'Europe/Kyiv')::date")
q "update bank_private.abank_switch set stage = 1; update bank_private.abank_allowed set enabled = (tax_id = '$ORG');
   select public.abank_store_token('$ORG', 'tok-synthetic-1');
   select public.abank_token_check('$ORG', jsonb_build_array(jsonb_build_object('okpo','$ORG','iban','$IBAN','currency',980)));
   update bank_private.abank_switch set stage = 2, allowed_from = date '$D' - 5, allowed_to = date '$D', closed_to = date '$D' - 30;
   select public.abank_save_accounts('$ORG', jsonb_build_array(jsonb_build_object('okpo','$ORG','iban','$IBAN','currency',980,'balance',10)));
   update app_private.test_user set owner = true;
   select public.abank_scope_set('$ORG', '$IBAN', date '$D' - 1, date '$D' - 1);
   insert into bank_private.abank_flags values ('3', 'ТЕСТ: проведено', true);" >/dev/null || { echo "подготовка не прошла"; exit 2; }
C=$(q "select id from public.bank_connections where provider = 'abank'")
DD=$(q "select date '$D' - 1")
row() { # $1 ref, $2 flag, $3 amount
  echo "jsonb_build_object('payment_ref','$1','payment_num','N-$1','date','$DD','date_create','$DD 10:00:00','oper',jsonb_build_object('type','402'),
    'title','ТЕСТ оплата','amount',$3,'currency',980,'amount_eq',$3,'process_flag','$2',
    'debit',jsonb_build_object('okpo','11111111','iban','$OTHER','name','ТЕСТ покупатель'),'credit',jsonb_build_object('okpo','$ORG','iban','$IBAN','name','ТЕСТ'))"; }
save() { q "select public.abank_save_payments('$C', '$DD', '$DD', jsonb_build_array($1))->>'$2'"; }

# --- 1. Дефект до правки и после ---
save "$(row PX1 3 101), $(row PX2 3 202)" complete >/dev/null
is "P01 до правки: операция пропала из ответа, а день засчитан (дефект воспроизведён)" \
   "select public.abank_save_payments('$C', '$DD', '$DD', jsonb_build_array($(row PX1 3 101)))->>'complete'" "true"

SNAP="select (select stage||'|'||coalesce(allowed_from::text,'')||'|'||coalesce(allowed_to::text,'')||'|'||coalesce(closed_to::text,'') from bank_private.abank_switch)
  ||'|'||(select count(*) from bank_private.abank_flags)||'|'||(select string_agg(tax_id||enabled::text, ',' order by tax_id) from bank_private.abank_allowed)"
ACL="select coalesce(proacl::text,'')||'|'||prosecdef||'|'||coalesce(array_to_string(proconfig, ','),'') from pg_proc where oid = 'public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure"
S0=$(q "$SNAP"); A0=$(q "$ACL")
out=$(run -f "$MIG_FIX"); [ -z "$(echo "$out" | grep -i error)" ] && ok "P02 правка применилась без ошибок" || bad "P02 правка применилась без ошибок" "$out"
is "P03 после правки: тот же ответ — день не засчитан" \
   "select public.abank_save_payments('$C', '$DD', '$DD', jsonb_build_array($(row PX1 3 101)))->>'complete'" "false"
is "P04 код ошибки дня — missing_rows (журнал и счёт)" \
   "select (select error_code from bank_private.abank_runs order by id desc limit 1)||'|'||(select last_error from public.bank_connections where id = '$C')" "missing_rows|missing_rows"
is "P05 пропавшая операция не удалена, решает человек" "select count(*) from public.bank_transactions where bank_ref in ('PX1','PX2')" "2"
is "P06 ответ показывает, сколько пропало" "select public.abank_save_payments('$C', '$DD', '$DD', jsonb_build_array($(row PX1 3 101)))->>'missing'" "1"
is "P07 полный ответ снова засчитывает день" "select public.abank_save_payments('$C', '$DD', '$DD', jsonb_build_array($(row PX1 3 101), $(row PX2 3 202)))->>'complete'" "true"

# --- 2. Миграция: повтор, этап, справочник, права ---
M0=$(q "select md5(pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure))")
out=$(run -f "$MIG_FIX"); M1=$(q "select md5(pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure))")
[ -z "$(echo "$out" | grep -i error)" ] && [ "$M0" = "$M1" ] && ok "P08 повторное применение ничего не меняет" || bad "P08 повторное применение ничего не меняет" "$out"
is "P09 код missing_rows в справочнике кодов один раз" "select count(*) from bank_private.abank_codes where code = 'missing_rows'" "1"
[ "$(q "$SNAP")" = "$S0" ] && ok "P10 этап, справочник статусов и включённые организации не тронуты" || bad "P10 этап и статусы не тронуты" "$S0 → $(q "$SNAP")"
[ "$(q "$ACL")" = "$A0" ] && ok "P11 права, security definer и search_path прежние" || bad "P11 права прежние" "$A0 → $(q "$ACL")"
out=$(printf '%s\n' "begin;" \
  "do \$\$ begin execute replace(pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure), 'v_missing', 'v_gone'); end \$\$;" \
  "\\i $MIG_FIX" "rollback;" | $PS 2>&1)
has "P12 изменённая функция: правка падает и ничего не меняет" "$out" "правка не применена"
[ "$(q "select md5(pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure))")" = "$M1" ] \
  && ok "P13 после отказа функция та же" || bad "P13 после отказа функция та же"

# --- 3. Включение пробного дня: отказы ---
q "delete from public.bank_transactions where connection_id = '$C'; delete from bank_private.abank_rejects; delete from bank_private.abank_runs;
   delete from bank_private.abank_flags;
   update bank_private.abank_switch set stage = 1, allowed_from = null, allowed_to = null, closed_to = null;
   update bank_private.abank_tokens set pilot_iban = null, load_from = null, load_to = null;
   update bank_private.abank_allowed set enabled = true;" >/dev/null
S1=$(q "$SNAP")
on() { run "$@" -f "$OPS/01_on.sql"; }
out=$(on -v org=$ORG);                    [ "$(q "$SNAP")" = "$S1" ] && [ -n "$out" ] && ok "P14 без даты — отказ" || bad "P14 без даты — отказ" "$out"
out=$(on -v org=$ORG -v day=$TODAY);      has "P15 на сегодня — отказ" "$out" "день ещё не закончился"
out=$(on -v org=12345678 -v day=$DD);     has "P16 чужая организация — отказ" "$out" "нет работающего токена"
out=$(on -v org=$ORG2 -v day=$DD);        has "P17 вторая ТОВ без токена — отказ" "$out" "нет работающего токена"
q "insert into bank_private.abank_flags values ('3', 'ТЕСТ', true)" >/dev/null
out=$(on -v org=$ORG -v day=$DD);         has "P18 справочник статусов не пуст — отказ" "$out" "справочник статусов не пуст"
q "delete from bank_private.abank_flags; select cron.schedule('adonai-abank-sync', '4 * * * *', 'select 1')" >/dev/null
out=$(on -v org=$ORG -v day=$DD);         has "P19 стоит расписание — отказ" "$out" "стоит расписание"
q "select cron.unschedule('adonai-abank-sync'); update bank_private.abank_switch set stage = 0" >/dev/null
out=$(on -v org=$ORG -v day=$DD);         has "P20 этап 0 (выключено) — отказ" "$out" "только с этапа 1"
q "update bank_private.abank_switch set stage = 1" >/dev/null
[ "$(q "$SNAP")" = "$S1" ] && ok "P21 после всех отказов ничего не изменилось" || bad "P21 после отказов ничего не изменилось" "$S1 → $(q "$SNAP")"

# --- 4. Одна организация, один день, всё в карантин ---
out=$(on -v org=$ORG -v day=$DD)
is "P22 включено: этап 2, ровно один день, предыдущий закрыт" \
   "select stage||'|'||(allowed_from = '$DD')||'|'||(allowed_to = '$DD')||'|'||(closed_to = date '$DD' - 1) from bank_private.abank_switch" "2|true|true|true"
is "P23 включена только названная организация" "select string_agg(tax_id, ',') from bank_private.abank_allowed where enabled" "$ORG"
is "P24 до выбора счёта выписки не запрашиваются" \
   "select public.abank_save_accounts('$ORG', jsonb_build_array(jsonb_build_object('okpo','$ORG','iban','$IBAN','currency',980)))->>'state'" "no_pilot"
r1=$(q "select public.abank_scope_set('$ORG', '$IBAN', '$DD', '$DD')->>'ok'")
r2=$(q "select public.abank_scope_set('$ORG', '$IBAN', date '$DD' - 1, '$DD')" | grep -c "abank_period_not_agreed\|abank_closed_period")
[ "$r1" = "true" ] && [ "$r2" = "1" ] && ok "P25 пилот: один день можно, два — нельзя" || bad "P25 пилот один день" "$r1 / $r2"
has "P26 вторая организация на пробе выключена" "$(q "select public.abank_scope_set('$ORG2', '$OTHER', '$DD', '$DD')")" "abank_off"
q "select public.abank_scope_set('$ORG', '$IBAN', '$DD', '$DD')" >/dev/null
ITEMS="$(row PP1 3 777.77), $(row PP2 5 888.88), $(row PP3 X 999.99)"
is "P27 все строки в карантин, в учёт 0" "select (r->>'saved')||'|'||(r->>'rejected')||'|'||(r->>'complete') from (select public.abank_save_payments('$C', '$DD', '$DD', jsonb_build_array($ITEMS)) r) x" "0|3|false"
is "P28 в учёте операций А-Банка 0" "select count(*) from public.bank_transactions t join public.bank_connections c on c.id = t.connection_id where c.provider = 'abank'" "0"
q "select public.abank_save_payments('$C', '$DD', '$DD', jsonb_build_array($ITEMS))" >/dev/null
is "P29 повтор без дублей: в карантине те же 3 строки, в учёте 0" \
   "select (select count(*) from bank_private.abank_rejects where resolved_at is null)||'|'||(select count(*) from public.bank_transactions)" "3|0"
rep=$(run -f "$OPS/02_report.sql")
case "$rep" in *777.77*|*888.88*|*999.99*|*"$IBAN"*|*"$OTHER"*|*"ТЕСТ"*) bad "P30 отчёт без сумм, счетов и названий" "$rep";; *) ok "P30 отчёт без сумм, счетов и названий";; esac
has "P31 отчёт показывает статусы банка и число строк" "$rep" "unknown_status|3|1|1"

# --- 5. Выключение и откат ---
run -f "$OPS/09_off.sql" >/dev/null
is "P32 выключено: этап 1, дни сняты" "select stage||'|'||coalesce(allowed_from::text,'-')||'|'||coalesce(allowed_to::text,'-')||'|'||coalesce(closed_to::text,'-') from bank_private.abank_switch" "1|-|-|-"
is "P33 пилот снят, обе организации включены" \
   "select (select count(*) from bank_private.abank_tokens where pilot_iban is not null or load_from is not null)||'|'||(select count(*) from bank_private.abank_allowed where not enabled)" "0|0"
has "P34 после выключения выписка отказана" "$(q "select public.abank_save_payments('$C', '$DD', '$DD', jsonb_build_array($(row PP1 3 1)))")" "abank_"
is "P35 карантин, журнал и токен на месте, ничего не удалено" \
   "select (select count(*) from bank_private.abank_rejects)||'|'||((select count(*) from bank_private.abank_runs) > 0)||'|'||(select status from bank_private.abank_tokens where tax_id = '$ORG')||'|'||(select count(*) from vault.secrets where name = 'abank_token_$ORG')" "3|true|работает|1"

psql -h $H -p $PT -U $U -d postgres -qAtX -c "drop database if exists $DB" >/dev/null 2>&1
echo "итог: прошло $pass, провалов $fail"
[ "$fail" -eq 0 ]
