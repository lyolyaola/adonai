-- Полностью выдуманные данные: две организации, две кассы, три точки. Грузится после seed_stand.sql стенда.
begin;
set session_replication_role = replica;
create function pg_temp.u(x text) returns uuid language sql as $$ select ('00000000-0000-0000-0000-0000000000' || x)::uuid $$;
create function pg_temp.y() returns date language sql as $$ select (now() at time zone 'Europe/Kyiv')::date - 1 $$;
insert into auth.users(id, email) select pg_temp.u(x), x || '@test.invalid' from unnest(array['d1','d2','d3','d4','d5']) x on conflict do nothing;
insert into public.app_users(user_id, role, full_name, status, email, sections, is_director, point_id) select pg_temp.u(u), 'member', n, 'active', u || '@test.invalid', '{}', false, p::uuid from (values
 ('d1','Тест Перша фірма',null),('d2','Тест Друга фірма',null),('d3','Тест Усі фірми',null),('d4','Тест Продавець','00000000-0000-0000-0000-00000000e002'),('d5','Тест Банк без актів',null)) z(u, n, p);
insert into public.user_access(user_id, area, can_view, can_edit) select pg_temp.u(u), a, true, false
  from unnest(array['d1','d2','d3']) u, unnest(array['bank.journal','bank.recon','cash.journal','spend.all','acc.ledger']) a;
insert into public.user_access(user_id, area, can_view, can_edit) values (pg_temp.u('d4'),'sales.handover',true,true),(pg_temp.u('d5'),'bank.journal',true,false);
insert into public.user_scope(user_id, kind, ref) values
 (pg_temp.u('d1'),'company','00000000-0000-0000-0000-00000000c001'),(pg_temp.u('d1'),'desk','00000000-0000-0000-0000-00000000d001'),
 (pg_temp.u('d2'),'company','00000000-0000-0000-0000-00000000c002'),(pg_temp.u('d2'),'desk','00000000-0000-0000-0000-00000000d002'),
 (pg_temp.u('d3'),'company','*'),(pg_temp.u('d3'),'desk','*'),(pg_temp.u('d5'),'company','00000000-0000-0000-0000-00000000c001');
update public.bank_companies set tax_group = 2, token_status = case when tax_id = '22222222' then 'нужен новый токен' else 'работает' end;
insert into public.tax_limits(year, grp, limit_uah) values (extract(year from now() at time zone 'Europe/Kyiv')::int, 2, 1000) on conflict (year, grp) do update set limit_uah = 1000;
insert into public.bank_connections(id, company_id, owner_tax_id, name, account, token_secret_name, provider) values
 ('00000000-0000-0000-0000-00000000f001','00000000-0000-0000-0000-00000000c001','11111111','Тест 1','11111111111111','t','privatbank'),('00000000-0000-0000-0000-00000000f002','00000000-0000-0000-0000-00000000c002','22222222','Тест 2','22222222222222','t','privatbank');
insert into public.bank_balances(connection_id, account, currency, period_start, period_end, payload) select c::uuid, a, 'UAH', pg_temp.y(), pg_temp.y(), jsonb_build_object('acc', a, 'currency', 'UAH', 'balanceOut', b, 'state', 'a')
  from (values ('00000000-0000-0000-0000-00000000f001','11111111111111','100'),('00000000-0000-0000-0000-00000000f002','22222222222222','7000')) z(c, a, b);
insert into public.bank_daily(day, owner_tax_id, account, currency, direction, income, expense, amount, n, refund) values
 (pg_temp.y(),'11111111','11111111111111','UAH','C',10,0,10,1,false),(pg_temp.y(),'22222222','22222222222222','UAH','C',950,0,950,3,false);
insert into app_private.ledger_checks(run_at, day, company, accounts, diffs, pending, missing, gaps, duplicates, unposted, sync_issue, seq_issue) values
 (date_trunc('hour', now()), pg_temp.y(), '00000000-0000-0000-0000-00000000c001',1,0,0,0,0,0,0,false,false),(date_trunc('hour', now()), pg_temp.y(), '00000000-0000-0000-0000-00000000c002',1,2,0,0,0,0,0,false,false);
insert into public.spend_requests(created_at, updated_at, status, company_id, source_kind, source_account, currency, amount, recipient_name, purpose, urgent) select now(), now(), 'pending', c::uuid, 'bank', 'Т', 'UAH', a, 'Тест', 'Тест', false
  from (values ('00000000-0000-0000-0000-00000000c001',5),('00000000-0000-0000-0000-00000000c002',60),('00000000-0000-0000-0000-00000000c002',600)) z(c, a);
insert into public.reconciliation_acts select (jsonb_populate_record(null::public.reconciliation_acts, jsonb_build_object('id', gen_random_uuid(), 'doc_number', 'Т-' || g, 'doc_date', pg_temp.y(), 'mode', 'bank',
  'company_code', c, 'company_name', 'Тест', 'account', '', 'account_label', '', 'counterparty_name', 'Тест', 'contract_name', '', 'currency', 'UAH', 'period_from', pg_temp.y(), 'period_to', pg_temp.y(),
  'opening_our_kop', 0, 'opening_ext_kop', 0, 'our_rows', '[]'::jsonb, 'ext_rows', '[]'::jsonb, 'our_debit_kop', 0, 'our_credit_kop', 0, 'ext_debit_kop', 0, 'ext_credit_kop', 0, 'closing_our_kop', 0, 'closing_ext_kop', 1,
  'diff_kop', 1, 'matched_count', 0, 'mismatch_count', 1, 'agreed', false, 'agreed_by_name', '', 'file_name', '', 'signed_file_path', '', 'signed_file_name', '', 'comment', '', 'created_by', pg_temp.u('a1'),
  'created_by_name', 'Тест', 'created_at', now(), 'updated_at', now()))).* from (values (1,'11111111'),(2,'22222222'),(3,'22222222'),(4,'22222222')) z(g, c);
insert into public.cash_points(id, name, desk_id, active) values ('00000000-0000-0000-0000-00000000e001','Точка 1','00000000-0000-0000-0000-00000000d001',true),
 ('00000000-0000-0000-0000-00000000e002','Точка 2','00000000-0000-0000-0000-00000000d002',true),('00000000-0000-0000-0000-00000000e003','Точка 3','00000000-0000-0000-0000-00000000d002',true);
insert into public.cash_handovers(point_id, day, amount) values ('00000000-0000-0000-0000-00000000e001',pg_temp.y(),1),('00000000-0000-0000-0000-00000000e002',pg_temp.y(),2),('00000000-0000-0000-0000-00000000e003',pg_temp.y(),3);
-- автооперации: своя касса и чужая организация в своей кассе
insert into public.cash_ops(desk_id, op_at, direction, kind, amount, company_id, purpose, auto) values
 ('00000000-0000-0000-0000-00000000d001',now(),'in','retail',1,'00000000-0000-0000-0000-00000000c001','',true),('00000000-0000-0000-0000-00000000d001',now(),'in','retail',1,'00000000-0000-0000-0000-00000000c002','',true),
 ('00000000-0000-0000-0000-00000000d002',now(),'in','retail',1,'00000000-0000-0000-0000-00000000c002','',true);
commit;
