-- Для снимков: свежие выдуманные ордера за сегодня, внесённые на сайте.
begin;
set session_replication_role = replica;
insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, purpose, comment, item_id, dept_1c, doc_no, entered_by_name, entered_at) overriding system value
select 5200 + n, ('00000000-0000-0000-0000-00000000d00' || d)::uuid, now() - (n * 7 + 5) * interval '1 minute', dir, kind, amt, cp, (select name from public.counterparties c where c.id = cp), null, pur, com, item, dept, 700 + n, 'Касирка', now() - (n * 7 + 4) * interval '1 minute'
from (values (1,1,'in','retail',4400.50,9001,'Выручка за день','',null,'G1'), (2,1,'out','supplier',1300,9003,'За топливо','чек у водителя',5,'G2'), (3,2,'in','buyer',2750,9004,'Оплата за товар','',null,null),
 (4,2,'out','other_out',180,9006,'Хозтовары','',1,'G1'), (5,1,'in','retail',3815,9002,'Выручка за день','без мелочи',null,'G1')) z(n,d,dir,kind,amt,cp,pur,com,item,dept);
commit;
