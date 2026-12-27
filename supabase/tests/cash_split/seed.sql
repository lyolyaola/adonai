-- Поверх cash_to_1c/seed.sql: покупатель с двумя договорами и накладными, чужая организация, накладные с одинаковым номером, старый ПКО один-эс с расшифровкой
begin;
insert into public.counterparties(id, code, name, kind) overriding system value values (9101,'30000101','Кафе Мята','buyer'),(9102,'30000102','Кафе Липа','buyer');
insert into public.onec_partners(code_1c, code, name, counterparty_id) values ('p101','101','Кафе Мята',9101),('p102','102','Кафе Липа',9102);
insert into public.onec_contracts(code_1c, partner_1c, org_1c, code, name, kind, deleted) values ('b1','p101','org-1','Б1','Договір А','С покупателем',false),('b2','p101','org-1','Б2','Договір Б','С покупателем',false),('b3','p101','org-2','Б3','Договір ФОП','С покупателем',false),('b4','p102','org-1','Б4','Договір Липа','С покупателем',false);
insert into public.onec_raw(meta, id, kind, data) select 'Справочник.ДоговорыКонтрагентов', code_1c, 'ref', jsonb_build_object('Наименование', name, 'ВестиПоДокументамРасчетовСКонтрагентом', true) from public.onec_contracts where code_1c in ('b1','b2','b3','b4');
create or replace function public.t_sale(p_id text, p_no text, p_day timestamptz, p_ct text, p_cp text, amt numeric, org text default 'org-1') returns void language sql as $f$
  select public.t_doc('РеализацияТоваровУслуг', p_id, p_day, jsonb_build_object('Номер', p_no, 'Организация', 'Справочник.Организации:' || org, 'Контрагент', 'Справочник.Контрагенты:' || p_cp, 'ДоговорКонтрагента', 'Справочник.ДоговорыКонтрагентов:' || p_ct, 'СуммаДокумента', amt)) $f$;
select public.t_sale('A','Н-100', now() - interval '9 days', 'b1', 'p101', 6000), public.t_sale('B','Н-101', now() - interval '8 days', 'b1', 'p101', 7000), public.t_sale('G','Н-102', now() - interval '7 days', 'b2', 'p101', 2500.50),
  public.t_sale('F','Н-103', now() - interval '6 days', 'b3', 'p101', 900, 'org-2'), public.t_sale('L','Н-100', now() - interval '5 days', 'b4', 'p102', 400);
insert into public.user_access(user_id, area, can_view, can_edit) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, 'doc.sale', true, false from unnest(array['a3','a4','a5']) u on conflict do nothing;
insert into public.user_scope(user_id, kind, ref) select ('00000000-0000-0000-0000-0000000000' || u)::uuid, 'warehouse', '*' from unnest(array['a3','a4','a5']) u on conflict do nothing;
commit;
