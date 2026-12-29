#!/bin/sh
# А-Банк, ежедневная загрузка (этап 3): проверки на выдуманных данных.
# Нужен PostgreSQL (16 или 17) с доступом суперпользователя; по умолчанию сокет /tmp, порт 5499, как у остальных тестов abank.
# Тест сам создаёт отдельные базы abank_daily и abank_daily_g (стирает прежние с теми же именами) и в рабочую базу не ходит.
# Запуск: sh supabase/tests/abank/50_daily_test.sh      Код выхода: 0 — все прошли, 1 — есть провал.
set -u
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../../.." && pwd)
H=${PGHOST:-/tmp}; PT=${PGPORT:-5499}; U=${PGUSER:-postgres}; DB=${ABANK_DAILY_DB:-abank_daily}; DBG=${DB}_g
MIG_BASE="$ROOT/supabase/migrations/20261222_abank_statements.sql"
MIG_FIX="$ROOT/supabase/migrations/20261224_abank_pilot.sql"
MIG_DAY="$ROOT/supabase/migrations/20261229120000_abank_daily.sql"
OPS="$ROOT/supabase/ops/abank_daily"
PS="psql -h $H -p $PT -U $U -d $DB -qAtX"
pass=0; fail=0
ok()  { pass=$((pass + 1)); echo "PASS | $1"; }
bad() { fail=$((fail + 1)); echo "FAIL | $1${2:+ | $2}"; }
q()   { $PS -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
is()  { got=$(q "$2"); [ "$got" = "$3" ] && ok "$1" || bad "$1" "ждали «$3», получили «$got»"; }
run() { $PS -v ON_ERROR_STOP=1 "$@" 2>&1; }
has() { case "$2" in *"$3"*) ok "$1";; *) bad "$1" "нет «$3» в: $(echo "$2" | tail -2)";; esac; }
adm() { psql -h $H -p $PT -U $U -d postgres -qAtX "$@"; }

# выдуманные счета и организации (не настоящие)
IBAN="UA$(printf '2%.0s' $(seq 27))"; IBAN2="UA$(printf '3%.0s' $(seq 27))"; IBANB="UA$(printf '4%.0s' $(seq 27))"; OTHER="UA$(printf '9%.0s' $(seq 27))"
ORG=87654321; ORG2=87654322

adm -c "drop database if exists $DB" -c "drop database if exists $DBG" -c "create database $DB" >/dev/null || { echo "нет PostgreSQL"; exit 2; }
for f in "$HERE/00_local_stub.sql" "$MIG_BASE" "$MIG_FIX"; do run -f "$f" >/dev/null || { echo "не применилось: $f"; exit 2; }; done
q "insert into bank_private.abank_allowed(tax_id, note) values ('$ORG','ТЕСТ ТОВ 1'), ('$ORG2','ТЕСТ ТОВ 2');
   insert into public.bank_companies(tax_id, name, token_secret_name) values ('$ORG','ТЕСТ ТОВ 1','test_1'), ('$ORG2','ТЕСТ ТОВ 2','test_2');
   delete from bank_private.abank_allowed where tax_id not in ('$ORG','$ORG2'); update bank_private.abank_allowed set enabled = true;" >/dev/null || { echo "выдуманные организации не добавились"; exit 2; }

# --- 1. Миграция: защита, повтор, ничего не включает ---
adm -c "create database $DBG template $DB" >/dev/null
out=$(psql -h $H -p $PT -U $U -d $DBG -qAtX -v ON_ERROR_STOP=1 \
  -c "create or replace function public.abank_coverage() returns table(tax_id text, account_tail text, day date, status text) language sql as \$\$ select null::text, null::text, null::date, null::text \$\$" \
  -f "$MIG_DAY" 2>&1)
has "D01 функции изменились — миграция отказывает" "$out" "ежедневная загрузка не применена"
is_g() { got=$(psql -h $H -p $PT -U $U -d $DBG -qAtX -c "$2" 2>&1); [ "$got" = "$3" ] && ok "$1" || bad "$1" "ждали «$3», получили «$got»"; }
is_g "D02 после отказа этап 3 запрещён (ничего не применилось)" \
  "select pg_get_constraintdef(oid) like '%2)%' from pg_constraint where conname = 'abank_switch_stage_check'" "t"
adm -c "drop database $DBG" >/dev/null
SNAP="select (select stage||'|'||coalesce(allowed_from::text,'')||'|'||coalesce(allowed_to::text,'')||'|'||coalesce(closed_to::text,'') from bank_private.abank_switch)
  ||'|'||(select count(*) from bank_private.abank_flags)||'|'||(select count(*) from cron.job)"
S0=$(q "$SNAP")
out=$(run -f "$MIG_DAY"); [ -z "$(echo "$out" | grep -i error)" ] && ok "D03 миграция применилась" || bad "D03 миграция применилась" "$out"
M1=$(q "select md5(pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure))||md5(pg_get_functiondef('public.abank_save_accounts(text,jsonb)'::regprocedure))")
out=$(run -f "$MIG_DAY"); M2=$(q "select md5(pg_get_functiondef('public.abank_save_payments(uuid,date,date,jsonb,boolean)'::regprocedure))||md5(pg_get_functiondef('public.abank_save_accounts(text,jsonb)'::regprocedure))")
[ -z "$(echo "$out" | grep -i error)" ] && [ "$M1" = "$M2" ] && ok "D04 повторное применение ничего не меняет" || bad "D04 повтор" "$out"
[ "$(q "$SNAP")" = "$S0" ] && ok "D05 миграция не меняет этап, статусы и расписание" || bad "D05 миграция ничего не включает" "$S0 → $(q "$SNAP")"
is "D06 права прежние: security definer, пустой search_path" \
  "select string_agg(prosecdef::text||array_to_string(proconfig, ','), ',' order by proname) from pg_proc where proname in ('abank_save_payments','abank_save_accounts','abank_coverage')" \
  "truesearch_path=\"\",truesearch_path=\"\",truesearch_path=\"\""

# подготовка: токен ORG работает, этап 1
TODAY=$(q "select (now() at time zone 'Europe/Kyiv')::date")
F=$(q "select date '$TODAY' - 4"); Y=$(q "select date '$TODAY' - 1")
q "update bank_private.abank_switch set stage = 1;
   select public.abank_store_token('$ORG', 'tok-synthetic-1');
   select public.abank_token_check('$ORG', jsonb_build_array(jsonb_build_object('okpo','$ORG','iban','$IBAN','currency',980)));" >/dev/null

# --- 2. Включение: отказы ---
on() { run "$@" -f "$OPS/01_on.sql"; }
S1=$(q "$SNAP")
out=$(on);                                   [ "$(q "$SNAP")" = "$S1" ] && ok "D07 без даты — отказ, ничего не меняется" || bad "D07 без даты" "$out"
out=$(on -v from=$TODAY);                    has "D08 с сегодняшнего дня — отказ" "$out" "прошедшим днём"
out=$(on -v from=2026-11-30);                has "D09 раньше 01.12.2026 — отказ" "$out" "раньше 01.12.2026"
q "insert into bank_private.abank_flags values ('1', 'ТЕСТ другой', true)" >/dev/null
out=$(on -v from=$F);                        has "D10 в справочнике чужой статус — отказ" "$out" "не только 3"
q "delete from bank_private.abank_flags; update bank_private.abank_switch set stage = 0" >/dev/null
out=$(on -v from=$F);                        has "D11 этап 0 — отказ" "$out" "этапа 1 или 2"
q "update bank_private.abank_switch set stage = 1; update bank_private.abank_tokens set status = 'ошибка'" >/dev/null
out=$(on -v from=$F);                        has "D12 нет работающего токена — отказ" "$out" "нет организации с работающим токеном"
q "update bank_private.abank_tokens set status = 'работает'" >/dev/null
[ "$(q "$SNAP")" = "$S1" ] && ok "D13 после отказов ничего не изменилось" || bad "D13 после отказов" "$S1 → $(q "$SNAP")"
out=$(run -f "$OPS/02_schedule.sql");        has "D14 расписание без включения — отказ" "$out" "сначала 01_on.sql"

# --- 3. Включение ---
q "update bank_private.abank_tokens set pilot_iban = '$IBAN', load_from = '$F', load_to = '$F'" >/dev/null
out=$(on -v from=$F)
is "D15 этап 3 с даты начала, без конца, раньше даты закрыто" \
  "select stage||'|'||(allowed_from = '$F')||'|'||(allowed_to is null)||'|'||(closed_to = date '$F' - 1) from bank_private.abank_switch" "3|true|true|true"
is "D16 в учёт идёт только статус 3" "select string_agg(flag||post::text, ',') from bank_private.abank_flags" "3true"
is "D17 пилот снят" "select count(*) from bank_private.abank_tokens where pilot_iban is not null or load_from is not null" "0"
is "D18 расписание само не ставится" "select count(*) from cron.job" "0"

# --- 4. Счета: все свои, с даты начала по вчера ---
ACCS="jsonb_build_array(jsonb_build_object('okpo','$ORG','iban','$IBAN','currency',980,'balance',100),
  jsonb_build_object('okpo','$ORG','iban','$IBAN2','currency',840,'balance',5))"
R=$(q "select public.abank_save_accounts('$ORG', $ACCS)")
is "D19 состояние «грузится», два счёта" "select r->>'state'||'|'||jsonb_array_length(r->'accounts') from (select '$R'::jsonb r) x" "loading|2"
is "D20 оба счёта с даты начала по вчера" \
  "select string_agg((a->>'from' = '$F')::text||(a->>'to' = '$Y')::text, ',') from jsonb_array_elements('$R'::jsonb->'accounts') a" "truetrue,truetrue"
q "select public.abank_save_accounts('$ORG', jsonb_build_array(jsonb_build_object('okpo','11111111','iban','$IBANB','currency',980)))" >/dev/null
is "D21 чужой счёт не подключается, лежит в карантине" \
  "select (select count(*) from public.bank_connections where account = '$IBANB')||'|'||(select count(*) from bank_private.abank_rejects where reason = 'not_own_account' and resolved_at is null)" "0|1"
C=$(q "select id from public.bank_connections where account = '$IBAN'")
row() { # $1 ref, $2 day, $3 flag, $4 amount
  echo "jsonb_build_object('payment_ref','$1','payment_num','N-$1','date','$2','date_create','$2 10:00:00','oper',jsonb_build_object('type','402'),
    'title','ТЕСТ оплата','amount',$4,'currency',980,'amount_eq',$4,'process_flag','$3',
    'debit',jsonb_build_object('okpo','11111111','iban','$OTHER','name','ТЕСТ покупатель'),'credit',jsonb_build_object('okpo','$ORG','iban','$IBAN','name','ТЕСТ'))"; }
save() { q "select public.abank_save_payments('$C', '$1', '$1', jsonb_build_array($2))"; }
J() { q "select ('$1'::jsonb)->>'$2'"; }

# --- 5. Выписка за день ---
D1=$F; D2=$(q "select date '$F' + 1"); D3=$(q "select date '$F' + 2")
s=$(save $D1 "$(row A1 $D1 3 100), $(row A2 $D1 3 200)")
is "D22 успешные строки (статус 3) — в учёте, день загружен" \
  "select '$(J "$s" complete)|'||(select count(*) from public.bank_transactions where connection_id = '$C')" "true|2"
R=$(q "select public.abank_save_accounts('$ORG', $ACCS)")
is "D23 загруженный день больше не читается: счёт начинает со следующего" \
  "select a->>'from' = '$D2' from jsonb_array_elements('$R'::jsonb->'accounts') a where a->>'iban' = '$IBAN'" "t"
out=$(q "select public.abank_save_payments('$C', '$TODAY', '$TODAY', '[]')")
has "D24 сегодняшний день не грузится" "$out" "abank_closed_period"
out=$(q "select public.abank_save_payments('$C', date '$F' - 1, date '$F' - 1, '[]')")
has "D25 день до даты начала не грузится" "$out" "abank_closed_period"
s=$(save $D2 "$(row B1 $D2 3 10), $(row B1 $D2 3 10)")
is "D26 точная копия строки в ответе — пропущена, день загружен" \
  "select '$(J "$s" complete)|$(J "$s" same_copy)|'||(select count(*) from public.bank_transactions where bank_ref = 'B1')" "true|1|1"
s=$(save $D2 "$(row B1 $D2 3 10), $(row B1 $D2 3 11)")
is "D27 тот же номер с другой суммой — карантин, день не загружен" \
  "select '$(J "$s" complete)|'||(select count(*) from bank_private.abank_rejects where reason = 'duplicate_in_response' and resolved_at is null)" "false|1"
s=$(save $D2 "$(row B1 $D2 3 10)")
is "D28 следующий чистый ответ снимает повтор из карантина" \
  "select '$(J "$s" complete)|'||(select count(*) from bank_private.abank_rejects where reason = 'duplicate_in_response' and resolved_at is null)" "true|0"
s=$(save $D3 "$(row C1 $D3 3 50), $(row C2 $(q "select date '$D3' + 1") 3 60)")
is "D29 строка следующего дня (полночь) не портит этот день" \
  "select '$(J "$s" complete)|$(J "$s" other_day)|'||(select count(*) from public.bank_transactions where bank_ref = 'C2')" "true|1|0"
is "D30 эта строка ждёт своего дня в карантине" \
  "select count(*) from bank_private.abank_rejects where reason = 'outside_period' and payment_ref = 'C2' and resolved_at is null" "1"
D4=$(q "select date '$D3' + 1")
s=$(save $D4 "$(row C2 $D4 3 60)")
is "D31 при загрузке её дня строка в учёте, карантин снят" \
  "select '$(J "$s" complete)|'||(select count(*) from public.bank_transactions where bank_ref = 'C2')||'|'||(select count(*) from bank_private.abank_rejects where payment_ref = 'C2' and resolved_at is null)" "true|1|0"
s=$(save $D1 "$(row A1 $D1 3 100)")
is "D32 строка пропала из повторного ответа — день не засчитан (missing_rows)" "select '$(J "$s" complete)|$(J "$s" missing)'" "false|1"
s=$(save $D1 "$(row A1 $D1 3 100), $(row A2 $D1 3 200), $(row A3 $D1 1 5)")
is "D33 статус не 3 — карантин, в учёт не идёт" \
  "select '$(J "$s" complete)|'||(select count(*) from public.bank_transactions where bank_ref = 'A3')||'|'||(select count(*) from bank_private.abank_rejects where reason = 'unknown_status' and resolved_at is null)" "false|0|1"
R=$(q "select public.abank_save_accounts('$ORG', $ACCS)")
is "D34 незагруженный день читается снова (первый неполный)" \
  "select a->>'from' = '$D1' from jsonb_array_elements('$R'::jsonb->'accounts') a where a->>'iban' = '$IBAN'" "t"
save $D1 "$(row A1 $D1 3 100), $(row A2 $D1 3 200)" >/dev/null
q "update bank_private.abank_rejects set resolved_at = now() where reason = 'unknown_status'" >/dev/null
C2=$(q "select id from public.bank_connections where account = '$IBAN2'")
for d in $D1 $D2 $D3 $D4; do q "select public.abank_save_payments('$C2', '$d', '$d', '[]')" >/dev/null; done
R=$(q "select public.abank_save_accounts('$ORG', $ACCS)")
is "D35 все дни по вчера загружены — счета не запрашиваются" "select r->>'state'||'|'||jsonb_array_length(r->'accounts') from (select '$R'::jsonb r) x" "pilot_done|0"
q "update app_private.test_user set owner = true" >/dev/null
is "D36 полнота: оба счёта, 4 дня, все загружены" \
  "select count(*)||'|'||count(distinct account_tail)||'|'||bool_and(status like 'загружено%') from public.abank_coverage()" "8|2|true"
q "update bank_private.abank_switch set closed_to = '$D2'" >/dev/null
out=$(q "select public.abank_save_payments('$C', '$D2', '$D2', '[]')")
has "D37 закрытый день: отказ abank_closed_period" "$out" "abank_closed_period"
q "update bank_private.abank_switch set closed_to = date '$F' - 1" >/dev/null

# --- 6. Вторая организация, выключение ---
out=$(q "select public.abank_save_accounts('$ORG2', $ACCS)")
has "D38 организация без токена не грузится" "$out" "abank_no_token"
q "update bank_private.abank_allowed set enabled = false where tax_id = '$ORG'" >/dev/null
out=$(q "select public.abank_save_accounts('$ORG', $ACCS)")
has "D39 выключенная организация не грузится" "$out" "abank_off"
q "update bank_private.abank_allowed set enabled = true where tax_id = '$ORG'" >/dev/null
out=$(run -f "$OPS/02_schedule.sql")
is "D40 расписание: одна задача, дважды в день" "select string_agg(jobname||' '||schedule, ',') from cron.job" "adonai-abank-daily 20 1,5 * * *"
N0=$(q "select count(*) from public.bank_transactions")
out=$(run -f "$OPS/09_off.sql")
is "D41 выключено: этап 1, даты сняты, расписания нет" \
  "select stage||'|'||(allowed_from is null)||'|'||(select count(*) from cron.job) from bank_private.abank_switch" "1|true|0"
is "D42 после выключения операции на месте" "select count(*) from public.bank_transactions" "$N0"
out=$(q "select public.abank_save_payments('$C', '$D1', '$D1', '[]')")
has "D43 после выключения загрузка запрещена" "$out" "abank_off"
out=$(run -f "$OPS/03_report.sql"); [ -z "$(echo "$out" | grep -i error)" ] && ok "D44 отчёт работает" || bad "D44 отчёт" "$out"

# --- 7. Пилот (этап 2) работает как раньше ---
q "update bank_private.abank_switch set stage = 2, allowed_from = '$D1', allowed_to = '$D4';
   update bank_private.abank_tokens set pilot_iban = '$IBAN', load_from = '$D4', load_to = '$D4'" >/dev/null
out=$(q "select public.abank_save_payments('$C2', '$D4', '$D4', '[]')")
has "D45 этап 2: счёт не из пилота — отказ" "$out" "abank_outside_pilot"
R=$(q "select public.abank_save_accounts('$ORG', $ACCS)")
is "D46 этап 2: только счёт пилота" "select string_agg(a->>'iban', ',') = '$IBAN' from jsonb_array_elements('$R'::jsonb->'accounts') a" "t"

[ -n "${KEEP:-}" ] || adm -c "drop database if exists $DB" >/dev/null 2>&1
echo "ИТОГО | пройдено $pass, провалено $fail"
[ $fail -eq 0 ]
