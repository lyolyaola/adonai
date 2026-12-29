-- выдуманный лист «Производство» 10079 строк x 19 столбцов + загрузка той же версии с округлением и 45 новыми строками
set work_mem='3500kB'; set client_min_messages=warning;
set session_replication_role=replica;
delete from app_private.milk_source where tab=3;
insert into app_private.milk_source(tab,rn,day,cells,fx) select 3, r, null, (select jsonb_agg('заг'||k order by k) from generate_series(0,18) k), '{}' from generate_series(1,2) r;
insert into app_private.milk_source(tab,rn,day,cells,fx)
 select 3, r, case when r<=9712 then date '2023-01-10'+(r/6.75)::int end,
  case when r<=9712 then jsonb_build_array('м', (date '2023-01-10'+(r/6.75)::int)-date '1899-12-30', (r*7.13)::float8/3, (r%900)*1.7::float8/3, (r%300)::float8/7, (r%50)::float8/3, 3.4, 2.5, 100+r%700, (array['Кефір','Сметана','Молоко','Йогурт'])[1+r%4]) || (select jsonb_agg(((r%97)*k)::float8/3 order by k) from generate_series(1,9) k)
   else jsonb_build_array('м',null,null,0) || (select jsonb_agg(null::int) from generate_series(1,15)) end, case when r<=9712 then '{"2":1,"3":2,"8":3}'::jsonb else '{}' end
 from generate_series(3,10079) r;
update app_private.milk_sync set mode='auto', key_hash=encode(sha256(convert_to(repeat('ab',24),'UTF8')),'hex'); update app_private.milk_sync_tab set accept=true where tab=3;
create table if not exists public.t_load as select '{}'::jsonb p; truncate public.t_load;
insert into public.t_load select jsonb_build_object('mode','load','file',(select source_file from app_private.milk_sheet where tab=3),'gid',(select source_gid from app_private.milk_sheet where tab=3),'cols',(select to_jsonb(cols) from app_private.milk_sync_tab where tab=3),'rows',10079,'digest','x',
 'kg',(select round(sum((d->>10)::numeric),3) from (select 1) z, lateral (select x d from jsonb_array_elements(dd.a) x where jsonb_typeof(x->10)='number') q),'data',dd.a)
from (select jsonb_agg(jsonb_build_array(s.rn, case when s.day is null then 8 else 268 end)|| case when s.rn between 9713 and 9757 then jsonb_build_array('м',46377,900,800,250,5,3.5,2.5,600+s.rn%50,'Кефір нов',1,2,3,4,5,6,7,8,9) else (select jsonb_agg(case when jsonb_typeof(s.cells->k)='number' then to_jsonb(round((s.cells->>k)::numeric,6)) else coalesce(s.cells->k,'null') end order by k) from generate_series(0,18) k) end order by s.rn) a from app_private.milk_source s where tab=3) dd;
set session_replication_role=origin;
