-- Выдуманные данные поверх cash_fast/seed.sql: связанные ордера, скрытая касса и организация, договоры, пустые поля
set session_replication_role = replica;
insert into public.onec_contracts(id, code_1c, partner_1c, code, name) overriding system value values (801,'K1','P1','000001','Договір поставки'),(802,'K2','P2','000002','Договір оренди') on conflict do nothing;
insert into public.cash_ops(id, desk_id, op_at, direction, kind, amount, counterparty_id, counterparty_name, company_id, purpose, item_id, doc_no, onec_id, onec_no, onec, entered_by_name, contract_1c, pair_id, spend_request_id, cancelled_at, acc) overriding system value
select id, ('00000000-0000-0000-0000-00000000d00' || k)::uuid, at::timestamptz, dir, kind, amt, cp, cpn, case when co is null then null else ('00000000-0000-0000-0000-00000000c00' || co)::uuid end, coalesce(purp, ''), item, no, x, xno, onec::jsonb, by, ct, pair, req, can::timestamptz, acc from (values
 (6001,'1','2026-12-01 09:00+02','out','supplier',100.50,9003,null,'1','За молоко рах UA213223130000026007233566001',5,601,null,null,null,'Касирка','K1',null::bigint,null::bigint,null,'both'),
 (6002,'1','2026-12-02 09:00+02','out','supplier',200,9003,null,'1',null,null,602,null,null,null,'Касирка','K2',null,null,null,'mgmt'),
 (6003,'1','2026-12-03 09:00+02','in','other_in',300,null,'Ящик',null,'Секретна премія',null,603,null,null,null,'Власниця',null,null,null,null,'mgmt'),
 (6004,'1','2026-12-03 10:00+02','out','to_desk',50,null,null,null,null,null,604,null,null,null,'Касирка',null,6005,null,null,'mgmt'),
 (6005,'2','2026-12-03 10:00+02','in','from_desk',50,null,null,null,null,null,605,null,null,null,'Касирка',null,6004,null,null,'mgmt'),
 (6006,'3','2026-12-04 10:00+02','out','supplier',70,9003,null,null,'за накладну',null,null,'X6','ЦБ-6','{"item":"Топливо","dept":"Роздріб","who":"Водій Петро","pays":[{"doc":"Документ.ПоступлениеТоваровУслуг:R1","sum":70}]}','один-эс','K1',null,null,null,'mgmt'),
 (6007,'3','2026-12-05 10:00+02','out','supplier',30,9003,null,null,'за накладну 2',null,null,'X7','ЦБ-7','{"dept":"Виробництво","pays":[{"doc":"Документ.ПоступлениеТоваровУслуг:R1","sum":30}]}','один-эс','K1',null,null,null,'mgmt'),
 (6008,'1','2026-12-06 10:00+02','out','other_out',100.50,9004,null,null,'заявка',null,608,null,null,null,'Касирка',null,null,77,null,'mgmt'),
 (6009,'1','2026-12-07 10:00+02','out','other_out',10,9004,null,null,'заявка, друга частина',null,609,null,null,null,'Касирка',null,null,null,'2026-12-08 10:00+02','mgmt'),
 (6010,'1','2026-12-08 10:00+02','out','supplier',999,9004,null,'2','чужа',null,610,null,null,null,'Власниця','K9',null,null,null,'mgmt')
) z(id,k,at,dir,kind,amt,cp,cpn,co,purp,item,no,x,xno,onec,by,ct,pair,req,can,acc);
set session_replication_role = origin;
