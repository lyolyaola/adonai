-- Выдуманные банк и касса за шесть лет для Главной книги; ставится после cash_to_1c/seed.sql
begin;
set session_replication_role = replica;
insert into public.gl_accounts(code, parent, name_uk, name_ru, name_en, kind, sort) select c, null, 'Рахунок ' || c, 'Счёт ' || c, 'Account ' || c, 'AP', row_number() over () from unnest(array['301','311','312','333','361','372','377','40','443','631','641','651','661','685','719','949','92','93']) c on conflict do nothing;
insert into public.gl_rules(key, acc, name_ru, name_uk) select k, a, k, k from (values ('bank_uah','311'),('bank_fx','312'),('buyers','361'),('bank_fee','949'),('bank_income','719'),('transit','333'),('capital','40'),('withdrawal','443'),
  ('tax','641'),('esv','651'),('own_debtors','377'),('default_expense','92'),('cash','301'),('suppliers','631'),('accountable','372'),('salary','661'),('other_creditors','685')) z(k, a) on conflict (key) do update set acc = excluded.acc;
insert into public.bank_companies(id, tax_id, name, active, token_secret_name) values ('00000000-0000-0000-0000-00000000c003','3333333333','ФОП Вигаданий',true,'t3');
insert into public.bank_connections(id, name, owner_tax_id, account, company_id) values ('00000000-0000-0000-0000-00000000b001','Р1','11111111','UA' || lpad('1', 27, '0'),'00000000-0000-0000-0000-00000000c001'),
  ('00000000-0000-0000-0000-00000000b003','Р3','3333333333','UA' || lpad('3', 27, '0'),'00000000-0000-0000-0000-00000000c003');
update public.cash_desks set company_id = '00000000-0000-0000-0000-00000000c001' where id in ('00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-00000000d003');
insert into app_private.gl_state(one) values (true) on conflict do nothing;
update app_private.gl_state set pos = null, seq_from = null, run_from = null where one;
set session_replication_role = origin;
alter table public.bank_transactions disable trigger user; alter table public.bank_transactions enable trigger gl_tx_ins;
insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount, amount_uah, source_dat_od, source_osnd, source_aut_cntr_crf, source_aut_cntr_nam, source_aut_cntr_acc, acc)
select md5('tx' || n)::uuid, c.id, c.owner_tax_id, c.account, 'UAH', 'r' || n, '1', case when n % 2 = 0 then 'C' else 'D' end, (n % 997) + 0.37, (n % 997) + 0.37, to_char(current_date - (n % 2000), 'DD.MM.YYYY'),
  case n % 7 when 0 then 'Сплата єдиний внесок' when 1 then '*;101;податок' when 2 then 'Переказ власних коштів' else 'Оплата за товар' end, case when n % 7 = 2 then c.owner_tax_id else '30000001' end, 'Зразок', 'UA' || lpad((n % 5)::text, 27, '9'), case when n % 50 = 0 then 'mgmt' else 'both' end
from generate_series(1, 4000) n join public.bank_connections c on c.id = ('00000000-0000-0000-0000-00000000b00' || case when n % 3 = 0 then 3 else 1 end)::uuid;
alter table public.bank_transactions enable trigger user;
insert into public.cash_ops(desk_id, op_at, direction, kind, amount, counterparty_name, purpose, company_id, acc)
select ('00000000-0000-0000-0000-00000000d00' || case when n % 4 = 0 then 3 else 1 end)::uuid, (current_date - (n % 1500)) + time '12:00', case when n % 2 = 0 then 'in' else 'out' end, case when n % 2 = 0 then 'retail' else 'supplier' end, (n % 311) + 1, 'Зразок', 'gl' || n, '00000000-0000-0000-0000-00000000c001', case when n % 9 = 0 then 'mgmt' else 'both' end
from generate_series(1, 6000) n;
commit;
