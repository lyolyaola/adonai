#!/usr/bin/env python3
"""9 представлений с правами владельца под узкими правами. Отдельная копия, данные выдуманные.
Определения берутся из миграций этой ветки. Запуск: PGHOST=/tmp PGPORT=5544 PGUSER=postgres python3 run.py"""
import json, subprocess, sys
from pathlib import Path
R = Path(__file__).resolve().parents[2]
M = (R / 'migrations/20261223_access_0_mask_acc.sql').read_text()
A = (R / 'migrations/20261223_access_areas.sql').read_text()
DB = 'defviews'
def cut(s, a, b): i = s.index(a); return s[i:s.index(b, i)]
def psql(sql, db=DB, ok=True):
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, text=True, capture_output=True)
    if ok and r.returncode: sys.exit(r.stderr)
    return r.stdout.strip(), r.stderr.strip()
psql(f'drop database if exists {DB};', 'postgres'); psql(f'create database {DB};', 'postgres')
psql("do $$ declare r text; begin foreach r in array array['anon','authenticated','service_role'] loop if to_regrole(r) is null then execute 'create role '||r; end if; end loop; end $$;")
BT = ('source_dat_od source_date_time_dat_od_tim_p source_aut_cntr_nam source_aut_cntr_crf source_aut_cntr_acc '
      'source_aut_cntr_mfo_name source_osnd source_num_doc source_pr_pr bank_ref acc account currency direction owner_tax_id').split()
psql('''create schema auth; create schema app_private; grant usage on schema auth, app_private, public to authenticated, anon;
create function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
create function app_private.aal_ok() returns boolean language sql stable as $f$ select true $f$; -- вход по коду здесь не проверяется
create function app_private.is_director() returns boolean language sql stable as $f$ select false $f$;
create function app_private.dmy(s text) returns date language sql immutable as $f$ select to_date(s,'DD.MM.YYYY') $f$;
create table app_users(user_id uuid primary key, role text, status text);
create table user_access(user_id uuid, area text, can_view boolean default false, can_edit boolean default false);
create table user_scope(user_id uuid, kind text, ref text);
create table bank_companies(id uuid primary key, name text, tax_id text);
create table bank_connections(id uuid primary key, name text, company_id uuid, account text);
create table bank_transactions(id uuid default gen_random_uuid(), connection_id uuid, amount numeric, income numeric, expense numeric, amount_uah numeric, counterparty_id bigint, doc_no bigint, ''' + ', '.join(c + ' text' for c in BT) + ''');
create table counterparties(id bigint, code text, name text, kind text, company_id uuid, note text, names text[], first_op date, last_op date, parent_id bigint, shop_no int, automated boolean, point_id uuid, no_1c text);
create table counterparty_accounts(counterparty_id bigint, iban text, mfo text, bank_name text, label text, first_op date, last_op date, ops int, main_manual boolean);
create table cash_points(id uuid, city text);
create table spend_requests(id bigint primary key, created_at timestamptz default now(), created_by uuid, created_by_name text, updated_at timestamptz, status text, company_id uuid, source_kind text, source_account text, cash_desk_id uuid, currency text, amount numeric, recipient_name text, recipient_code text, recipient_iban text, purpose text, expense_item_id smallint, pay_by date, urgent boolean, note text, file_path text, file_name text, decided_by uuid, decided_by_name text, decided_at timestamptz, decision_note text, bank_document_number text, bank_payment_ref text, bank_pack_ref text, bank_sent_at timestamptz, bank_sent_by uuid, bank_error text, bank_tried_at timestamptz, paid_at timestamptz, paid_by uuid, paid_by_name text, paid_note text, paid_tx_id uuid, counterparty_id bigint, bank_status text, bank_status_at timestamptz);
create table spend_request_events(id bigint, request_id bigint, at timestamptz, by_user uuid, by_name text, action text, note text);
create view site_companies with (security_invoker = true) as select id, name, tax_id as code from bank_companies;
grant select on site_companies, bank_companies to authenticated;
do $f$ declare t text; begin for t in select tablename from pg_tables where schemaname='public' loop execute format('alter table %I enable row level security', t); end loop; end $f$;''')
psql(cut(M, 'create or replace function app_private.mask_acc_text', '-- Строковые значения объекта'))
psql('''create function app_private.is_owner() returns boolean language sql stable security definer set search_path to '' as $f$
  select exists (select 1 from public.app_users u where u.user_id = auth.uid() and u.status = 'active' and u.role = 'owner') and app_private.aal_ok() $f$;
set check_function_bodies = off;''' + cut(A, '-- 4. Проверки', '-- организация документа один-эс') + cut(A, 'create or replace function app_private.my_companies()', '-- склад один-эс'))
psql('set check_function_bodies = off;' + cut(A, 'create or replace function app_private.see_iban()', '\n') + ';\n' * 0 + '\n' +
     '\n'.join(cut(A, f'create or replace function app_private.{n}(', '$$;') + '$$;' for n in ('acc_num', 'acc_free', 'can_see_spend')))
V = cut(A, '-- 2. Банковские операции: только', '-- 6. Политики RLS по строкам карточки')
X = (R / 'ops/operations_x_own/rollback.sql').read_text() + '''create view public.site_account_stats with (security_invoker = false) as select account, max(op_at) last_op_at, max(op_date) last_op_date, count(*) operations from public.site_operations group by account;
create view public.site_monthly_accounts with (security_invoker = false) as select date_trunc('month', op_date::timestamptz)::date as month, account, company_code, currency, sum(income) income, sum(expense) expense, count(*) operations from public.site_operations group by 1,2,3,4;'''
V = V.replace('alter view public.site_operations_x set (security_invoker = false);', X)
psql(V + cut(A, 'create or replace view public.site_spend_events', 'do $$ declare v text') + cut(A[A.index('create or replace view public.site_spend_events'):], 'do $$ declare v text', 'end $$;') + 'end $$;')
U = {n: f'00000000-0000-0000-0000-0000000000{i:02d}' for i, n in enumerate(('owner', 'none', 'blocked', 'bank1', 'own', 'all1', 'ref', 'cash', 'nocomp', 'full', 'all1b'), 1)}
C1, C2 = '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002'
psql('''create policy "bank section read" on public.bank_companies for select to authenticated using (
  (select app_private.acc_view_any(array['bank.journal','ref.companies','bank.recon','cash.journal','spend.all','spend.own','salary.sheet'])) and
  ((select app_private.is_owner()) or id = any ((select app_private.my_companies())::uuid[])));''')
FIX = '--fix' in sys.argv
if FIX: psql((R / 'migrations/20261224_operations_x_own.sql').read_text())
G = {'bank1': ['bank.journal'], 'blocked': ['bank.journal', 'spend.all', 'ref.cps', 'data.free_text', 'data.iban_full'], 'own': ['spend.own'], 'all1': ['spend.all'],
     'ref': ['ref.cps'], 'cash': ['cash.journal'], 'nocomp': ['bank.journal', 'spend.all'], 'full': ['bank.journal', 'spend.all', 'ref.cps', 'data.free_text', 'data.iban_full'],
     'all1b': ['spend.all', 'spend.bank', 'data.free_text']}
I1, I2 = 'UA' + '1' * 23 + '7777', 'UA' + '2' * 23 + '8888'
q = [f"insert into bank_companies values ('{C1}','Перша','11111111'),('{C2}','Друга','22222222');",
     f"insert into bank_connections values ('{C1}','сч1','{C1}','A1'),('{C2}','сч2','{C2}','A2');"]
for n, u in U.items():
    q.append(f"insert into app_users values ('{u}','{'owner' if n == 'owner' else 'user'}','{'blocked' if n == 'blocked' else 'active'}');")
    q += [f"insert into user_access values ('{u}','{a}',true,false);" for a in G.get(n, [])]
    if n in ('blocked', 'bank1', 'all1', 'full', 'own', 'all1b'): q.append(f"insert into user_scope values ('{u}','company','{C1}');")
for c, t, i, s in ((C1, '11111111', I1, 'СЕКРЕТ1'), (C2, '22222222', I2, 'СЕКРЕТ2')):
    k = 1 if c == C1 else 2
    q.append(f"insert into bank_transactions(connection_id,owner_tax_id,account,currency,direction,amount,income,expense,amount_uah,counterparty_id,source_dat_od,source_aut_cntr_nam,source_aut_cntr_acc,source_osnd,source_pr_pr) values ('{c}','{t}','A{k}','UAH','C',{k}00,{k}00,0,{k}00,1,'2{k}.12.2026','Покупець{k}','{i}','{s} {i}','r');")
    q.append(f"insert into counterparty_accounts values ({k},'{i}','300000','Банк','основний');")
    q.append(f"insert into counterparties(id,name,note) values ({k},'Контрагент{k}','{s} {i}');")
own = U['own']
for r, c, by in ((1, C1, own), (2, C1, U['owner']), (3, C2, U['owner'])):
    s = f'ЗАЯВКА{r}'
    q.append(f"insert into spend_requests(id,created_by,company_id,source_account,recipient_iban,purpose,note,decision_note,paid_note,bank_error,status) values ({r},'{by}','{c}','{I1}','{I2}','{s}','{s}','РЕШЕНИЕ{r}','{s}','ОШИБКА{r}','new');")
    q.append(f"insert into spend_request_events values ({r},{r},now(),'{U['owner']}','x','new','СОБЫТИЕ{r}');")
psql('\n'.join(q))
n = bad = 0
def ok(t, c, info=''):
    global n, bad; n += 1; bad += not c
    print(('✓ ' if c else '✗ ') + t + ('' if c else f'  -- {info}'))
def rows(u, v, role='authenticated'):
    o, e = psql(f"set request.jwt.claim.sub='{U.get(u, '')}'; set role {role}; select coalesce(json_agg(x),'[]') from public.{v} x;", ok=False)
    return (json.loads(o) if not e else None), e
VS = 'site_operations site_operations_x site_account_stats site_monthly_accounts site_monthly site_counterparties site_cp_accounts site_spend_requests site_spend_events'.split()
BANK = VS[:5]
for v in VS:
    r, e = rows('', v, 'anon'); ok(f'{v}: без входа отказ', 'permission denied' in e, e)
    r, e = rows('', v); ok(f'{v}: вошедший без строки сотрудника — пусто', r == [], e or r)
    for u in ('none', 'blocked'): r, e = rows(u, v); ok(f'{v}: {"без прав" if u == "none" else "заблокированный с правами"} — пусто', r == [], e or r)
    r, e = rows('owner', v); ok(f'{v}: владелец видит данные', bool(r), e or r)
    for a in ("insert into public.{0} default values", "delete from public.{0}"):
        o, e = psql(f"set request.jwt.claim.sub='{U['owner']}'; set role authenticated; {a.format(v)};", ok=False)
        ok(f'{v}: запись запрещена ({a.split()[0]})', 'permission denied' in e or 'cannot ' in e, e or o)
for v in BANK:
    r, _ = rows('bank1', v); t = json.dumps(r, ensure_ascii=False)
    ok(f'{v}: «Банк» одной организации — только она', len(r) == 1 and '22222222' not in t and 'A2' not in t and 'Покупець2' not in t, t)
    for u in ('own', 'all1', 'ref', 'cash'): r, _ = rows(u, v); ok(f'{v}: без «Банка» ({u}) — пусто', r == [], r)
    r, _ = rows('nocomp', v); ok(f'{v}: «Банк» без организаций — пусто', r == [], r)
psql(f"update bank_transactions set source_aut_cntr_crf='22222222' where owner_tax_id='11111111';")
r = rows('bank1', 'site_operations_x')[0][0]; ok('site_operations_x: перевод на закрытую свою организацию помечен как свой', r['internal_kind'] == 'own', r['internal_kind'])
psql("update bank_transactions set source_aut_cntr_crf=null, source_osnd='Зняття готівки' where owner_tax_id='11111111';")
r = rows('bank1', 'site_operations_x')[0][0]; ok('site_operations_x: наличные помечены и без права на назначение, само назначение скрыто', r['internal_kind'] == 'cash' and r['purpose'] is None, r['internal_kind'])
psql(f"update bank_transactions set source_aut_cntr_crf='22222222', source_osnd='СЕКРЕТ1 {I1}' where owner_tax_id='11111111';")
r = rows('owner', 'site_operations_x')[0]; ok('site_operations_x: у владельца пометка та же', 'own' in [x['internal_kind'] for x in r], r)
o, _ = psql("select count(*) from unnest(array['site_operations','site_operations_x','site_account_stats','site_monthly_accounts','site_monthly','site_counterparties','site_cp_accounts','site_spend_requests','site_spend_events']) v, unnest(array['insert','update','delete']) p, unnest(array['anon','authenticated']) r where has_table_privilege(r, 'public.'||v, p);"); ok('прав на запись у всех 9 видов нет', o == '0', o)
r = rows('bank1', 'site_operations')[0][0]
ok('site_operations: счёт маской, назначение скрыто', r['counterparty_account'] == 'UA …7777' and r['purpose'] is None, r)
r = rows('full', 'site_operations')[0][0]; ok('site_operations: с правами номер и назначение видны', r['counterparty_account'] == I1 and 'СЕКРЕТ1' in r['purpose'], r)
for u in ('ref', 'cash', 'own', 'all1'):
    r, _ = rows(u, 'site_counterparties'); t = json.dumps(r, ensure_ascii=False)
    ok(f'site_counterparties ({u}): справочник есть, оборотов, организаций и примечаний нет', len(r) == 2 and all(x['ops'] == 0 and x['income'] == 0 and x['companies'] is None and x['note'] is None for x in r) and I1 not in t, t)
r, _ = rows('bank1', 'site_counterparties'); ok('site_counterparties: один «Банк» справочник не открывает', r == [], r)
r, _ = rows('full', 'site_counterparties'); r = [x for x in r if x['id'] == 1][0]; ok('site_counterparties: обороты только своей организации', r['companies'] == ['11111111'] and r['income'] == 100, r)
for u in ('ref', 'own', 'all1'): r, _ = rows(u, 'site_cp_accounts'); ok(f'site_cp_accounts ({u}): номер маской', len(r) == 2 and all('…' in x['iban'] for x in r) and I1 not in json.dumps(r), r)
for u in ('cash', 'bank1'): r, _ = rows(u, 'site_cp_accounts'); ok(f'site_cp_accounts ({u}): пусто', r == [], r)
for v, k in (('site_spend_requests', 'id'), ('site_spend_events', 'request_id')):
    for u, w in (('own', {1}), ('all1', {1, 2}), ('nocomp', set()), ('ref', set()), ('cash', set()), ('bank1', set())):
        r, _ = rows(u, v); ok(f'{v} ({u}): заявки {sorted(w)}', {x[k] for x in r} == w, r)
r = rows('own', 'site_spend_requests')[0][0]; ok('заявка: автор видит своё назначение, не решение и не ошибку банка; счета маской', r['purpose'] == 'ЗАЯВКА1' and r['decision_note'] is None and r['bank_error'] is None and '…' in r['recipient_iban'] and '…' in r['source_account'], r)
r = rows('all1', 'site_spend_requests')[0]; ok('заявки: чужое назначение без права скрыто', all(x['purpose'] is None and x['note'] is None and x['paid_note'] is None for x in r), r)
r = rows('all1b', 'site_spend_requests')[0]; ok('заявки: ошибка банка — с правом отправки в банк', all(x['bank_error'] for x in r), r)
r = rows('own', 'site_spend_events')[0]; ok('история заявки: чужое примечание скрыто', r[0]['note'] is None, r)
print(f'\nИтого: {n - bad} из {n} прошли, ошибок {bad}'); sys.exit(bool(bad))
