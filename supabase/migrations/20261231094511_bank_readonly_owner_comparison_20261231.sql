-- Isolated prototype; not installed in Adonai.
create function app_private.bankcmp_date_20261231(s text,fmt text) returns date language plpgsql immutable set search_path='' as $$
declare d date;begin
 if fmt='iso' and s ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then d:=s::date;if to_char(d,'YYYY-MM-DD')=s then return d;end if;
 elsif fmt='dmy' and s ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{4}$' then d:=to_date(s,'DD.MM.YYYY');if to_char(d,'DD.MM.YYYY')=s then return d;end if;end if;
 return null;exception when others then return null;end$$;
create function app_private.bankcmp_money_20261231(s text) returns numeric language plpgsql immutable set search_path='' as $$
declare n numeric;begin if s ~ '^[0-9]{1,14}(\.[0-9]{1,2})?$' then n:=s::numeric;return n;end if;return null;exception when others then return null;end$$;
create function app_private.bankcmp_sources_20261231(p_from date,p_to date,p_company uuid default null,p_account text default null)
returns table(source text,source_id text,company uuid,account_ref text,account_label text,day date,currency text,direction text,amount numeric,state text,reason text,version text,doc_number text,party text,party_hash text,doc_amount numeric)
language plpgsql stable security definer set search_path='' as $$
begin
 perform app_private.sec_gate();
 if auth.uid() is null or not app_private.is_owner() or not app_private.acc_view('bank.journal') then raise exception 'not_allowed' using errcode='42501';end if;
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'invalid_period';end if;
 if p_company is not null and not app_private.co_ok(p_company) then raise exception 'not_allowed' using errcode='42501';end if;
 return query
 with allowed as materialized (select c.id,c.tax_id from public.bank_companies c where app_private.co_ok(c.id) and (p_company is null or c.id=p_company)),
 con as materialized (select b.id,b.company_id,b.owner_tax_id,regexp_replace(upper(b.account),'[^A-Z0-9]','','g') iban from public.bank_connections b join allowed a on a.id=b.company_id and a.tax_id=b.owner_tax_id),
 uc as (select c.company_id,c.iban,min(c.id::text) cid,count(*) n from con c where c.iban ~ '^UA[0-9]{27}$' group by c.company_id,c.iban),
 org as materialized (select o.code_1c,min(o.company_id::text)::uuid company_id from public.onec_orgs o join allowed a on a.id=o.company_id where not o.deleted and 1=(select count(*) from public.onec_orgs o2 where o2.code_1c=o.code_1c and not o2.deleted) group by o.code_1c having count(*)=1),
 cat as materialized (select r.id,r.data->>'Владелец' owner_ref,regexp_replace(upper(r.data->>'НомерСчета'),'[^A-Z0-9]','','g') iban from public.onec_raw r where r.meta='Справочник.БанковскиеСчета' and not r.removed and coalesce(r.data->>'ПометкаУдаления','false')='false'),
 cat_count as materialized (select o.company_id,c.iban,count(*) n from cat c join org o on c.owner_ref='Справочник.Организации:'||o.code_1c group by o.company_id,c.iban),
 cp as materialized (select r.id,left(coalesce(r.data->>'НаименованиеПолное',r.data->>'Наименование',''),160) name,coalesce(nullif(regexp_replace(coalesce(r.data->>'КодПоЕДРПОУ',''),'[^0-9]','','g'),''),nullif(regexp_replace(coalesce(r.data->>'ИНН',''),'[^0-9]','','g'),'')) tax from public.onec_raw r where r.meta='Справочник.Контрагенты' and not r.removed),

 currency_map as materialized (select r.id,case r.data->>'Код' when '980' then 'UAH' when '840' then 'USD' when '978' then 'EUR' end cur from public.onec_raw r where r.meta='Справочник.Валюты' and not r.removed),
 bank_pre as materialized (select t.* from public.bank_transactions t where t.connection_id in (select id from con where 'bank:'||id::text=p_account) and (app_private.dmy(t.source_dat_od) between p_from and p_to or (t.imported_at at time zone 'Europe/Kyiv')::date between p_from and p_to)),
 pay_pre as materialized (select r.* from public.onec_raw r where r.kind='doc' and r.meta in ('Документ.ПлатежноеПоручениеВходящее','Документ.ПлатежноеПоручениеИсходящее','Документ.ПлатежныйОрдерСписаниеДенежныхСредств') and r.data->>'СчетОрганизации' in (
 select 'Справочник.БанковскиеСчета:'||c.id from cat c join org o on c.owner_ref='Справочник.Организации:'||o.code_1c
 left join uc u on u.company_id=o.company_id and u.iban=c.iban
 where case when u.cid is not null then 'bank:'||u.cid else '1c:'||c.id end=p_account
 ) and (left(r.data->>'ДатаОплаты',10) between p_from::text and p_to::text or (r.doc_at at time zone 'Europe/Kyiv')::date between p_from and p_to)),
 br as (select t.id,c.company_id,c.iban,c.id cid,t.currency,t.direction,t.amount,t.source_dat_od,t.source_aut_cntr_nam,t.source_aut_cntr_crf,t.bank_ref,t.bank_ref_line,t.source_aut_cntr_acc,t.source_num_doc,t.source_osnd,t.source_uetr,t.source_technical_transaction_id,t.source_fl_real,t.source_pr_pr,t.source_trantype,t.source_dat_kl,
     app_private.bankcmp_date_20261231(t.source_dat_od,'dmy') paid_day,(t.imported_at at time zone 'Europe/Kyiv')::date observed_day,
     case when t.owner_tax_id is distinct from c.owner_tax_id or regexp_replace(upper(t.account),'[^A-Z0-9]','','g') is distinct from c.iban then 'account_owner_or_number'
          when u.n is distinct from 1 or coalesce(cc.n,0)>1 then 'ambiguous_account' when t.currency not in ('UAH','USD','EUR') or t.currency is null then 'bad_currency'
          when t.direction not in ('C','D') or t.direction is null then 'bad_direction' when t.amount is null or t.amount<0 or t.amount<>round(t.amount,2) then 'bad_amount'
          when app_private.bankcmp_date_20261231(t.source_dat_od,'dmy') is null then 'bad_date' end problem
     from bank_pre t join con c on c.id=t.connection_id left join uc u on u.company_id=c.company_id and u.iban=c.iban left join cat_count cc on cc.company_id=c.company_id and cc.iban=c.iban),
 dr as (select r.meta,r.id,r.data,r.removed,o.company_id,cat.id gid,cat.iban,u.cid,c.cur,cp.name cp_name,cp.tax cp_tax,
    app_private.bankcmp_date_20261231(left(r.data->>'ДатаОплаты',10),'iso') paid_day,(r.doc_at at time zone 'Europe/Kyiv')::date document_day,
    app_private.bankcmp_money_20261231(r.data->>'СуммаДокумента') val,
    case when cat.id is null or cat.owner_ref is distinct from r.data->>'Организация' or cat.iban is null or cat.iban !~ '^UA[0-9]{27}$' then 'account_unmapped'
         when coalesce(u.n,0)>1 or coalesce(cc.n,0)>1 then 'ambiguous_account'
         when c.cur is null then 'bad_currency'
         when app_private.bankcmp_date_20261231(left(r.data->>'ДатаОплаты',10),'iso') is null then 'bad_date'
         when app_private.bankcmp_money_20261231(r.data->>'СуммаДокумента') is null then 'bad_amount' end problem
    from pay_pre r join org o on r.data->>'Организация'='Справочник.Организации:'||o.code_1c
    left join cat on r.data->>'СчетОрганизации'='Справочник.БанковскиеСчета:'||cat.id
    left join currency_map c on r.data->>'ВалютаДокумента'='Справочник.Валюты:'||c.id
    left join uc u on u.company_id=o.company_id and u.iban=cat.iban
    left join cat_count cc on cc.company_id=o.company_id and cc.iban=cat.iban
    left join cp on r.data->>'Контрагент'='Справочник.Контрагенты:'||cp.id
    where r.meta in ('Документ.ПлатежноеПоручениеВходящее','Документ.ПлатежноеПоручениеИсходящее','Документ.ПлатежныйОрдерСписаниеДенежныхСредств')),
 combined as (
 select 'bank'::text s,b.id::text sid,b.company_id co,case when b.problem is null then 'bank:'||b.cid::text end ar,
 case when b.problem is null then '•'||right(b.iban,4) end al,b.paid_day dt,b.currency cur,b.direction dir,case when b.problem is null then b.amount end amt,
 case when b.problem is null then 'observed' else 'quarantine' end st,b.problem why,
 md5(jsonb_build_array(b.company_id,b.cid,b.paid_day,b.currency,b.direction,b.amount,b.source_aut_cntr_crf,b.bank_ref,b.bank_ref_line,b.source_aut_cntr_acc,b.source_num_doc,b.source_osnd,b.source_uetr,b.source_technical_transaction_id,b.source_fl_real,b.source_pr_pr,b.source_trantype,b.source_dat_kl,b.problem)::text) ver,
 left(coalesce(b.source_num_doc,''),80) num,left(coalesce(b.source_aut_cntr_nam,''),160) party,
 case when regexp_replace(coalesce(b.source_aut_cntr_crf,''),'[^0-9]','','g') ~ '^[0-9]{8,10}$' then md5(regexp_replace(b.source_aut_cntr_crf,'[^0-9]','','g')) end ph,case when b.problem is null then b.amount end docval
 from br b where coalesce(b.paid_day,b.observed_day) between p_from and p_to
 union all
 select '1c',d.meta||':'||d.id,d.company_id,case when d.problem is null then case when d.cid is not null then 'bank:'||d.cid else '1c:'||d.gid end end,
 case when d.problem is null then '•'||right(d.iban,4) end,d.paid_day,d.cur,case when d.meta='Документ.ПлатежноеПоручениеВходящее' then 'C' else 'D' end,
 case when d.problem is null and not d.removed and coalesce(d.data->>'ПометкаУдаления','false')='false' and d.data->>'Проведен'='true' and d.data->>'Оплачено'='true' then d.val end,
 case when d.removed or d.data->>'ПометкаУдаления'='true' then 'removed' when d.problem is not null then 'quarantine' when d.data->>'Проведен' is distinct from 'true' then 'unposted' when d.data->>'Оплачено' is distinct from 'true' then 'unpaid' else 'observed' end,
 d.problem,md5(jsonb_build_array(d.meta,d.id,d.company_id,d.gid,d.cid,d.paid_day,d.cur,d.val,d.removed,d.data->>'ПометкаУдаления',d.data->>'Проведен',d.data->>'Оплачено',d.data->>'Контрагент',d.data->>'Номер',d.data->>'НазначениеПлатежа',d.data->>'ДоговорКонтрагента',d.data->>'ДокументОснование',d.data->>'НомерВходящегоДокумента',d.data->>'НомерПоручения',d.data->>'СчетКонтрагента',d.data->>'СуммаУслуг',d.data->'ТЧ.РасшифровкаПлатежа',d.problem)::text),
 left(coalesce(d.data->>'Номер',''),80),d.cp_name,
 case when d.cp_tax ~ '^[0-9]{8,10}$' then md5(d.cp_tax) end,case when d.problem is null then d.val end
 from dr d where coalesce(d.paid_day,d.document_day) between p_from and p_to
 )
 select c.s,c.sid,c.co,c.ar,c.al,c.dt,c.cur,c.dir,c.amt,c.st,c.why,c.ver,c.num,c.party,c.ph,c.docval from combined c where c.ar=p_account or c.st='quarantine';
end$$;
revoke all on function app_private.bankcmp_sources_20261231(date,date,uuid,text) from public,anon;
revoke all on function app_private.bankcmp_sources_20261231(date,date,uuid,text) from authenticated;
revoke all on function app_private.bankcmp_date_20261231(text,text),app_private.bankcmp_money_20261231(text) from public,anon,authenticated;

create function app_private.bankcmp_quarantine_20261231(p_from date,p_to date,p_company uuid)
returns table(company uuid,source text,n bigint)
language sql stable security invoker set search_path='' as $$
select x.company,x.source,count(*) from app_private.bankcmp_sources_20261231(p_from,p_to,p_company,null) x
where x.state='quarantine' group by x.company,x.source
$$;
revoke all on function app_private.bankcmp_quarantine_20261231(date,date,uuid) from public,anon;
revoke all on function app_private.bankcmp_quarantine_20261231(date,date,uuid) from authenticated;

-- Isolated synthetic server prototype. No deployment.
create function app_private.bankcmp_directory_20261231(p_company uuid default null)
returns table(company uuid,account_ref text,account_label text,has_bank boolean,has_onec boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 perform app_private.sec_gate();
 if auth.uid() is null or not app_private.is_owner() or not app_private.acc_view('bank.journal') then raise exception 'not_allowed' using errcode='42501';end if;
 if p_company is not null and not app_private.co_ok(p_company) then raise exception 'not_allowed' using errcode='42501';end if;
 return query
 with allowed as materialized (select c.id,c.tax_id from public.bank_companies c where app_private.co_ok(c.id) and (p_company is null or c.id=p_company)),
 con as (select b.company_id co,regexp_replace(upper(b.account),'[^A-Z0-9]','','g') iban,min(b.id::text) bid,count(*) n from public.bank_connections b join allowed a on a.id=b.company_id and a.tax_id=b.owner_tax_id group by 1,2),
 org as (select o.code_1c,min(o.company_id::text)::uuid co from public.onec_orgs o join allowed a on a.id=o.company_id where not o.deleted and 1=(select count(*) from public.onec_orgs o2 where o2.code_1c=o.code_1c and not o2.deleted) group by o.code_1c having count(*)=1),
 cat as (select o.co,regexp_replace(upper(r.data->>'НомерСчета'),'[^A-Z0-9]','','g') iban,min(r.id) gid,count(*) n from public.onec_raw r join org o on r.data->>'Владелец'='Справочник.Организации:'||o.code_1c where r.meta='Справочник.БанковскиеСчета' and not r.removed and coalesce(r.data->>'ПометкаУдаления','false')='false' group by 1,2)
 select coalesce(b.co,d.co),case when b.n=1 then 'bank:'||b.bid else '1c:'||d.gid end,'•'||right(coalesce(b.iban,d.iban),4),b.n is not null,d.n is not null
 from con b full join cat d on b.co=d.co and b.iban=d.iban
 where coalesce(b.iban,d.iban) ~ '^UA[0-9]{27}$' and coalesce(b.n,1)=1 and coalesce(d.n,1)=1;
end$$;
revoke all on function app_private.bankcmp_directory_20261231(uuid) from public,anon;
revoke all on function app_private.bankcmp_directory_20261231(uuid) from authenticated;
-- Pilot comparison, read only; no source documents, permissions or financial state modified.
create function public.bank_compare_preview_20261231(p jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a text := nullif(p->>'account',''); vco uuid; vfrom date; vto date; offn int; lim int; snap text; payload jsonb; sig text; outj jsonb;
begin
 perform app_private.sec_gate();
 if auth.uid() is null or not app_private.is_owner() or not app_private.acc_view('bank.journal') then raise exception using errcode='42501',message='not_allowed';end if;
 if p->>'action'='directory' then
   return jsonb_build_object('accounts',coalesce((select jsonb_agg(jsonb_build_object('ref',d.account_ref,'company',c.name,'label',d.account_label,'provider',coalesce(b.provider,'1c'),'has_bank',d.has_bank,'has_onec',d.has_onec,'existing_ref',case when b.id is not null then b.id::text end) order by c.name,d.account_label,d.account_ref) from app_private.bankcmp_directory_20261231(null) d join public.bank_companies c on c.id=d.company left join public.bank_connections b on d.account_ref='bank:'||b.id::text),'[]'::jsonb));
 elsif p->>'action' is distinct from 'page' then raise exception 'bad_action';end if;
 vfrom:=(p->>'from')::date; vto:=(p->>'to')::date;
 offn:=coalesce((p->>'offset')::int,0); lim:=coalesce((p->>'limit')::int,100);snap:=nullif(p->>'snapshot','');
 if vfrom is null or vto is null or vto<vfrom or vto-vfrom>366 or offn<0 or lim<1 or lim>200 or (offn>0 and snap is null) then raise exception 'bad_period_or_page';end if;
 if a is null then raise exception 'account_required';else
   select d.company into vco from app_private.bankcmp_directory_20261231(null) d where d.account_ref=a;
   if not found then raise exception 'unknown_account';end if;
 end if;
 with src as materialized (select * from app_private.bankcmp_sources_20261231(vfrom,vto,vco,a)),
 selected as materialized (select * from src s where s.account_ref=a or s.state='quarantine'),
 eligible as materialized (select * from selected where state='observed' and account_ref is not null and party_hash is not null),
 -- Pair only unique company/full account/direction/currency/day and nonempty counterparty fingerprint.
 -- Equality of these fields is a candidate, not bank-to-1C verified confirmation.
 e_group as (select company,account_ref,day,currency,direction,party_hash,amount,count(*) filter(where source='1c') nd,count(*) filter(where source='bank') nb from eligible group by 1,2,3,4,5,6,7),
 exact_pairs as materialized (
 select d.source_id did,b.source_id bid,'candidate'::text status from eligible d join e_group g using(company,account_ref,day,currency,direction,party_hash,amount)
 join eligible b using(company,account_ref,day,currency,direction,party_hash,amount) where d.source='1c' and b.source='bank' and g.nd=1 and g.nb=1
 ), remaining as materialized (select e.* from eligible e where not exists(select 1 from exact_pairs x where (e.source='1c' and e.source_id=x.did) or (e.source='bank' and e.source_id=x.bid))),
 r_group as (select company,account_ref,day,currency,direction,party_hash,count(*) filter(where source='1c') nd,count(*) filter(where source='bank') nb from remaining group by 1,2,3,4,5,6),
 difference_pairs as (select d.source_id did,b.source_id bid,'difference_candidate'::text status from remaining d join r_group g using(company,account_ref,day,currency,direction,party_hash) join remaining b using(company,account_ref,day,currency,direction,party_hash) where d.source='1c' and b.source='bank' and g.nd=1 and g.nb=1 and d.amount<>b.amount),
 pairs as materialized (select * from exact_pairs union all select * from difference_pairs),
 source_only as (
 select s.source_id sid,s.day,s.company,s.account_ref,s.account_label,s.currency,s.direction,
 case when s.source='1c' then to_jsonb(s)-array['party_hash','company','account_ref','account_label','source'] end onec,
 case when s.source='bank' then to_jsonb(s)-array['party_hash','company','account_ref','account_label','source'] end bank,
 case when s.state<>'observed' then s.state when s.source='bank' then 'bank_only'
      when not exists(select 1 from selected b where b.source='bank' and b.account_ref=s.account_ref and b.currency=s.currency and b.state='observed') then 'bank_unavailable'
      else 'onec_only' end status
 from selected s where not exists(select 1 from pairs x where (s.source='1c' and s.source_id=x.did) or (s.source='bank' and s.source_id=x.bid))
 ), paired as (
 select d.source_id sid,d.day,d.company,d.account_ref,d.account_label,d.currency,d.direction,
 to_jsonb(d)-array['party_hash','company','account_ref','account_label','source'] onec,
 to_jsonb(b)-array['party_hash','company','account_ref','account_label','source'] bank,pr.status
 from pairs pr join selected d on d.source='1c' and d.source_id=pr.did join selected b on b.source='bank' and b.source_id=pr.bid
 ), journal as (select * from source_only union all select * from paired),
 totals as (select source,currency,direction,count(*) n,sum(amount) amount from selected where state='observed' group by 1,2,3),
 quarantine as (select source,count(*) n from src where state='quarantine' group by 1)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(j)-'company'||jsonb_build_object('company',c.name) order by j.day desc nulls last,j.sid,j.status) from journal j join public.bank_companies c on c.id=j.company),'[]'::jsonb),
 'totals',coalesce((select jsonb_agg(to_jsonb(t) order by source,currency,direction) from totals t),'[]'::jsonb),
 'quarantine',coalesce((select jsonb_agg(to_jsonb(q)) from quarantine q),'[]'::jsonb)) into payload;
 sig:=md5(jsonb_build_array(auth.uid(),vfrom,vto,a,payload)::text);
 if snap is not null and snap<>sig then raise exception 'snapshot_changed';end if;
 select jsonb_build_object('snapshot',sig,'count',jsonb_array_length(payload->'rows'),'rows',coalesce(jsonb_agg(x order by nr),'[]'::jsonb),'totals',payload->'totals','quarantine',payload->'quarantine') into outj
 from jsonb_array_elements(payload->'rows') with ordinality elem(x,nr) where nr>offn and nr<=offn+lim;
 return outj;
end$$;
revoke all on function public.bank_compare_preview_20261231(jsonb) from public,anon;
grant execute on function public.bank_compare_preview_20261231(jsonb) to authenticated;
