#!/bin/sh
# Остаток А-Банка на сайте: вид site_balances и site_account_period — на выдуманных данных. База abank_bs создаётся заново и удаляется.
set -u
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../../.." && pwd)
H=${PGHOST:-/tmp}; PT=${PGPORT:-5499}; U=${PGUSER:-postgres}; DB=${ABANK_BS_DB:-abank_bs}
PS="psql -h $H -p $PT -U $U -d $DB -qAtX -F /"; MIG="$ROOT/supabase/migrations/20270101180000_abank_balance_site.sql"; RB="$ROOT/supabase/ops/abank_balance_site/rollback.sql"
pass=0; fail=0
ok()  { pass=$((pass + 1)); echo "PASS | $1"; }
bad() { fail=$((fail + 1)); echo "FAIL | $1${2:+ | $2}"; }
q()   { $PS -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
is()  { [ "$2" = "$3" ] && ok "$1" || bad "$1" "ждали «$3», получили «$2»"; }
app() { out=$(PGOPTIONS="-c abank.test=on" $PS -v ON_ERROR_STOP=1 -f "$2" 2>&1) && ok "$1" || bad "$1" "$out"; }
as()  { $PS -v ON_ERROR_STOP=1 -c "set role authenticated; set test.uid = '$1'; $2" 2>&1; }   # $1: o владелец, b с «Банком» и своей ТОВ, n без «Банка», x закрытый сеанс
psql -h $H -p $PT -U $U -d postgres -qAtX -c "drop database if exists $DB" -c "create database $DB" >/dev/null || { echo "нет PostgreSQL"; exit 2; }
CUR="$(sed -n '/^create or replace function public.site_account_period/,/^\$function\$;/p' "$RB")"
q "do \$\$ begin create role authenticated nologin; exception when others then null; end \$\$; do \$\$ begin create role anon nologin; exception when others then null; end \$\$;
   do \$\$ begin create role service_role nologin; exception when others then null; end \$\$; do \$\$ begin create role backup_reader nologin; exception when others then null; end \$\$;
   create schema app_private; create schema bank_private; create schema auth; grant usage on schema app_private, auth to authenticated;
   create function auth.uid() returns uuid language sql stable as \$\$ select case when coalesce(current_setting('test.uid', true), '') = '' then null else md5(current_setting('test.uid', true))::uuid end \$\$;
   create function app_private.u() returns text language sql stable as \$\$ select current_setting('test.uid', true) \$\$;
   create function app_private.aal_ok() returns boolean language sql stable as \$\$ select app_private.u() is distinct from 'x' \$\$;
   create function app_private.is_owner() returns boolean language sql stable as \$\$ select app_private.u() = 'o' \$\$;
   create function app_private.acc_view(a text) returns boolean language sql stable as \$\$ select app_private.u() in ('o','b','x') \$\$;
   create table public.bank_companies(id uuid primary key, name text); create table public.bank_connections(id uuid primary key, name text, provider text, owner_tax_id text, account text, company_id uuid);
   create function app_private.my_companies() returns uuid[] language sql stable security definer as \$\$ select array_agg(id) from public.bank_companies where name = 'ТОВ А' \$\$;
   create table public.bank_balances(account text, currency text, period_end date, source_balanceout text, source_balancein text, source_turnovercred text, source_turnoverdebt text, source_state text, fetched_at timestamptz);
   create table public.bank_daily(account text, day date, income numeric, expense numeric, n bigint, last_at timestamptz);
   create table bank_private.abank_balances(id bigserial, connection_id uuid, at timestamptz, currency text, balance numeric, available numeric); create table bank_private.abank_switch(id int, allowed_from date);
   alter table public.bank_balances enable row level security; create policy p on public.bank_balances for select to authenticated using (app_private.aal_ok() and app_private.acc_view('bank.journal'));
   grant select on public.bank_balances, public.bank_companies, public.bank_connections, public.bank_daily to authenticated;
   create view public.site_balances with (security_invoker = true) as select distinct on (b.account) b.account, c.name as account_name, coalesce(co.name, c.name) as company, c.owner_tax_id as company_code, b.currency, b.period_end as balance_date,
     nullif(b.source_balanceout,'')::numeric as balance, nullif(b.source_balancein,'')::numeric as balance_start, nullif(b.source_turnovercred,'')::numeric as day_income, nullif(b.source_turnoverdebt,'')::numeric as day_expense, b.source_state as state, b.fetched_at
     from public.bank_balances b left join public.bank_connections c on c.account = b.account left join public.bank_companies co on co.id = c.company_id order by b.account, b.period_end desc, b.fetched_at desc;
   grant select on public.site_balances to authenticated;
   $CUR
   insert into public.bank_companies values (md5('1')::uuid,'ТОВ А'),(md5('2')::uuid,'ТОВ Б');
   insert into public.bank_connections values (md5('p')::uuid,'Приват','privatbank','1','PRIV',md5('1')::uuid),(md5('a')::uuid,'А-Банк А','abank','1','AB_A',md5('1')::uuid),(md5('b')::uuid,'А-Банк Б','abank','2','AB_B',md5('2')::uuid);
   insert into public.bank_balances values ('PRIV','UAH','2027-01-01','300','0','0','0','a','2027-01-01 10:00+02');
   insert into bank_private.abank_switch values (1,'2026-12-25');
   insert into public.bank_daily values ('AB_A','2026-12-25',0,600,1,null),('AB_A','2026-12-31',50,0,1,null),('PRIV','2026-12-20',100,0,1,null);" >/dev/null || { echo "подготовка не прошла"; exit 2; }
is "S01 функция периода та же, что в рабочей базе" "$(q "select md5(pg_get_functiondef('public.site_account_period(date,date)'::regprocedure))")" 35f89faeef5036fb98d8206b60745ecc
PV="select account, income, expense, opening, closing from public.site_account_period('2026-12-10','2027-01-01') where account = 'PRIV'"; P0=$(as o "$PV")
app "S02 миграция применилась" "$MIG"; app "S03 повтор" "$MIG"
V="select string_agg(account||' '||balance||coalesce(' '||available,''), ', ' order by account) from public.site_balances"
is "S04 снимков ещё нет: только Приват, как раньше" "$(as o "$V")" "PRIV 300"
q "insert into bank_private.abank_balances(connection_id, at, currency, balance, available) values (md5('a')::uuid,'2027-01-01 03:20+02','UAH',-400,600),(md5('a')::uuid,'2027-01-01 17:30+02','UAH',-500,500),(md5('b')::uuid,'2027-01-01 17:30+02','UAH',10,10)" >/dev/null
is "S05 владелец: Приват и последний снимок А-Банка, остаток по проведённым" "$(as o "$V")" "AB_A -500 500, AB_B 10 10, PRIV 300"
is "S06 с доступом к одной ТОВ: чужой остаток не виден" "$(as b "$V")" "AB_A -500 500, PRIV 300"
is "S07 без «Банка»: ничего" "$(as n "$V")" ""
is "S08 закрытый сеанс: ничего" "$(as x "$V")" ""
is "S09 сами снимки сайту закрыты" "$(as o "select 1 from bank_private.abank_balances" | grep -c 'permission denied')" 1
is "S10 служебные расчёты видят всё" "$(q "$V")" "AB_A -500 500, AB_B 10 10, PRIV 300"
is "S11 Приват за период не изменился" "$(as o "$PV")" "$P0"
pr() { as o "select coalesce(opening::text,'-'), coalesce(closing::text,'-'), income, expense from public.site_account_period($1) where account = 'AB_A'"; }
is "S12 сегодня: на начало и на конец" "$(pr "'2027-01-01','2027-01-01'")" "-500/-500/0/0"
is "S13 с первого загруженного дня" "$(pr "'2026-12-25','2026-12-31'")" "50/-500/50/600"
is "S14 раньше загрузки: на начало пусто, на конец верно" "$(pr "'2026-12-01','2026-12-31'")" "-/-500/50/600"
is "S15 конец ровно накануне загрузки известен" "$(pr "'2026-12-01','2026-12-24'")" "-/50/0/0"
is "S16 период до загрузки: пусто, число не выдумано" "$(pr "'2026-12-01','2026-12-20'")" "-/-/0/0"
app "S17 откат" "$RB"; is "S18 после отката остаётся Приват" "$(as o "$V")" "PRIV 300"; is "S19 и прежняя функция периода" "$(q "select md5(pg_get_functiondef('public.site_account_period(date,date)'::regprocedure))")" 35f89faeef5036fb98d8206b60745ecc
app "S20 снова применяется после отката" "$MIG"
psql -h $H -p $PT -U $U -d postgres -qAtX -c "drop database if exists $DB" >/dev/null
echo "итог: $pass прошло, $fail провалов"; [ $fail = 0 ]
