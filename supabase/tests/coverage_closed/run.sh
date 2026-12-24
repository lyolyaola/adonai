#!/bin/sh
# Отдельная база, выдуманные данные. Запуск: PGHOST=/tmp PGPORT=5544 PGUSER=postgres ./run.sh
set -e
R=$(cd "$(dirname "$0")/../.." && pwd); D=covclosed; P="psql -X -q -At -v ON_ERROR_STOP=1"
$P -d postgres -c "drop database if exists $D" -c "create database $D" 2>/dev/null
$P -d $D <<'S'
create schema bank_private;
create table bank_companies(id int, name text, token_status text, active boolean, history_from date, discover_attempts int default 0, discover_error_since timestamptz);
create table bank_connections(id int, company_id int, account text, provider text);
create table bank_import_runs(connection_id int, endpoint text, status text, period_start date, period_end date);
create table bank_balances(connection_id int, period_start date, period_end date, source_state text, source_balanceout text, source_date_close_acc text, source_is_final_bal text, fetched_at timestamptz default now());
create table bank_transactions(connection_id int, account text, currency text, bank_ref text, bank_ref_line text);
S
$P -d $D -f "$R/tests/coverage_closed/live_20261224.sql"
$P -d $D <<'S'
-- D = вчера. 1 открыт; 2 закрыт 2 дня назад, ноль; 3 закрыт, но на счёте деньги; 4 открыт, пропуск; 5 закрыт, пропуск ДО закрытия; 6 был закрыт, снова открыт
create view y as select (now() at time zone 'Europe/Kyiv')::date - 1 d;
insert into bank_companies select 1,'Т','работает',true, d - 5 from y;
insert into bank_connections select g,1,'A000'||g,'privatbank' from generate_series(1,6) g;
insert into bank_import_runs select g,'transactions','complete',d-5,d from y, generate_series(1,6) g;
insert into bank_balances(connection_id,period_start,period_end,source_state,source_balanceout,source_date_close_acc,source_is_final_bal)
 select g, d-k, d-k, case when g in (2,3,5) and k<=2 or g=6 and k in (2,3) then 'c' else 'a' end, case when g=3 then '10.00' else '0.00' end,
  case when g in (2,3,5) and k<=2 or g=6 and k in (2,3) then to_char(d-2,'DD.MM.YYYY')||' 00:00:00' else '01.01.1900 00:00:00' end, 'true'
 from y, generate_series(1,6) g, generate_series(0,5) k where not (g in (2,3,5) and k<2) and not (g=4 and k=1) and not (g=5 and k=4);
S
q="select coalesce(string_agg(account_tail||':'||kind||':'||days, ' ' order by account_tail, from_day), 'пусто') from bank_private.coverage_check()"
e=0; t() { if [ "$2" = "$3" ]; then echo "✓ $1"; else echo "✗ $1: $2 вместо $3"; e=1; fi; }
o=$($P -d $D -c "$q"); echo "до:    $o"
case "$o" in *0002:пропуск*) echo '✓ до правки ложный «пропуск остатков» есть';; *) echo '✗ ложный пропуск не воспроизведён'; exit 1;; esac
e=0; $P -d $D -f "$R/migrations/20261224_coverage_closed.sql"
n=$($P -d $D -c "$q"); echo "после: $n"
t 'после: закрытый с нулём молчит; с деньгами, пропуск на открытом и пропуск до закрытия видны; снова открытый проверяется' "$n" '0003:пропуск остатков:2 0004:пропуск остатков:1 0005:пропуск остатков:1'
$P -d $D -f "$R/migrations/20261224_coverage_closed.sql"; t 'повторный запуск ничего не меняет' "$($P -d $D -c "$q")" "$n"
$P -d $D -f "$R/ops/coverage_closed/rollback.sql"; t 'откат возвращает прежний ответ' "$($P -d $D -c "$q")" "$o"
exit $e
