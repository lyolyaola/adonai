-- Выдуманные ордера сайта поверх ../cash_fast/seed.sql: подотчёт с отчётом и купюрами, перемещение, бухгалтерский, строка банка, подписанный.
begin;
set session_replication_role = replica;
insert into public.user_access(user_id, area, can_view, can_edit) values ('00000000-0000-0000-0000-0000000000a3','cash.transfer',true,true),('00000000-0000-0000-0000-0000000000a3','data.free_text',true,false),('00000000-0000-0000-0000-0000000000a3','data.iban_full',true,false);
insert into public.bank_transactions(id, connection_id, owner_tax_id, account, currency, bank_ref, bank_ref_line, direction, amount) values ('00000000-0000-0000-0000-00000000b001', gen_random_uuid(), '11111111', 'UA00TEST', 'UAH', 'T1', '1', 'D', 900);
insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, counterparty_id, company_id, purpose, item_id, doc_no, entered_by_name, entered_at, acc, bills, pair_id, bank_tx_id, auto) overriding system value values
 (5101,'00000000-0000-0000-0000-00000000d001','2026-12-21 11:12:13.456789+02','out','accountable',150.55,9005,'00000000-0000-0000-0000-00000000c001','На бензин',null,801,'Касирка','2026-12-21 11:13+02','mgmt','{"50":3}',null,null,false),
 (5102,'00000000-0000-0000-0000-00000000d001','2026-12-21 12:00+02','out','supplier',100,9003,'00000000-0000-0000-0000-00000000c001','За топливо',5,802,'Касирка','2026-12-21 12:01+02','mgmt',null,null,null,false),
 (5103,'00000000-0000-0000-0000-00000000d001','2026-12-21 13:00+02','out','to_desk',70,null,null,'Передача',null,803,'Касирка','2026-12-21 13:01+02','mgmt',null,5104,null,false),
 (5104,'00000000-0000-0000-0000-00000000d002','2026-12-21 13:00+02','in','from_desk',70,null,null,'Передача',null,903,'Касирка','2026-12-21 13:01+02','mgmt',null,5103,null,false),
 (5105,'00000000-0000-0000-0000-00000000d001','2026-12-21 14:00+02','in','buyer',500,9004,'00000000-0000-0000-0000-00000000c001','Оплата',null,904,'Касирка','2026-12-21 14:01+02','both',null,null,null,false),
 (5106,'00000000-0000-0000-0000-00000000d001','2026-12-21 15:00+02','in','from_bank',900,null,'00000000-0000-0000-0000-00000000c001','Из банка',null,905,'Касирка','2026-12-21 15:01+02','mgmt',null,null,'00000000-0000-0000-0000-00000000b001',false),
 (5107,'00000000-0000-0000-0000-00000000d001','2026-12-21 16:00+02','out','other_out',10,9003,null,'Без статьи',null,804,'Касирка','2026-12-21 16:01+02','mgmt',null,null,null,false);
update public.cash_ops o set counterparty_name = c.name from public.counterparties c where c.id = o.counterparty_id;
insert into public.cash_advance_lines(op_id, item_id, amount, note, report_at) values (5101, 5, 100, 'чек', now());
insert into public.cash_op_signatures(op_id, role, image, signed_by_name) values (5102, 'cashier', 'x', 'Касирка');
insert into public.item_rules(key, item_id) values ('cp:9003', 1);
commit;
