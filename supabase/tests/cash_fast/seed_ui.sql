-- пара ордеров, внесённых на сайте: для копии, меню и отборов
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a3","role":"authenticated"}', false);
set role authenticated;
select public.cash_fast(jsonb_build_object('action','post','force',true,'rows', jsonb_build_array(
 jsonb_build_object('id','20000000-0000-0000-0000-000000000001','data',jsonb_build_object('dt',(now() at time zone 'Europe/Kyiv')::date,'desk','00000000-0000-0000-0000-00000000d002','out',300,'cp',9003,'kind','supplier','co','none','item','5','dept','G2')),
 jsonb_build_object('id','20000000-0000-0000-0000-000000000002','data',jsonb_build_object('dt',(now() at time zone 'Europe/Kyiv')::date,'desk','00000000-0000-0000-0000-00000000d002','in',800,'cp',9002,'kind','retail','co','none')))));
