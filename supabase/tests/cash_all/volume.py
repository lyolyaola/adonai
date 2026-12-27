#!/usr/bin/env python3
"""Касса на объёме около года работы: python3 volume.py <база: вся сборка + сиды cash_to_1c и cash_split>. Данные выдуманные: 45 тыс. накладных, 75 тыс. ордеров, из них 12 тыс. внесены на сайте. Около 35 секунд.
Пороги с большим запасом: ловят не миллисекунды, а запрос, который на объёме перестал открываться (так было со списком «Поправить»: 20 секунд)."""
import subprocess,json,time,sys
DB=sys.argv[1]; U='00000000-0000-0000-0000-0000000000a3'
def sql(q,u=None):
    pre=f"set role authenticated; select set_config('request.jwt.claims','{json.dumps({'sub':U,'role':'authenticated'})}',false), set_config('request.jwt.claim.sub','{U}',false);" if u else ''
    r=subprocess.run(['psql','-Xq','-At','-v','ON_ERROR_STOP=1','-d',DB],input=pre+q,text=True,capture_output=True)
    if r.returncode: raise Exception(r.stderr[:600])
    return r.stdout.rstrip('\n').split('\n')[-1]
t0=time.time()
sql("""begin; set session_replication_role=replica;
insert into public.counterparties(id,code,name,kind) overriding system value select 20000+i,'5'||lpad(i::text,7,'0'),'Покупець '||i,'buyer' from generate_series(1,350) i;
insert into public.onec_partners(code_1c,code,name,counterparty_id) select 'v'||i,'v'||i,'Покупець '||i,20000+i from generate_series(1,350) i;
insert into public.onec_contracts(code_1c,partner_1c,org_1c,code,name,kind,deleted) select 'v'||i||'c'||k,'v'||i,'org-1','v'||i||k,'Договір '||k,'С покупателем',false from generate_series(1,350) i, generate_series(1,1+i%3) k;
insert into public.onec_raw(meta,id,kind,data) select 'Справочник.ДоговорыКонтрагентов',code_1c,'ref',jsonb_build_object('Наименование',name,'ВестиПоДокументамРасчетовСКонтрагентом',true,'ОсновнаяСтатьяДвиженияДенежныхСредств','Справочник.СтатьиДвиженияДенежныхСредств:i2') from public.onec_contracts where code_1c like 'v%c%';
create temp table g as select n, 1+n%350 as i, 1+(n/350)%(1+(1+n%350)%3) as k, now()-interval '330 days'*(1-n/45000.0) as at, 100+n%900 as amt from generate_series(1,45000) n;
insert into public.onec_raw(meta,id,kind,data,doc_at,removed,at) select 'Документ.РеализацияТоваровУслуг','vs'||n,'doc',jsonb_build_object('Номер','V'||n,'Организация','Справочник.Организации:org-1','Контрагент','Справочник.Контрагенты:v'||i,'ДоговорКонтрагента','Справочник.ДоговорыКонтрагентов:v'||i||'c'||k,'СуммаДокумента',amt),at,false,clock_timestamp() from g;
create temp table p as select g.*, at+interval '1 hour' as pat, 'vp'||n as id, jsonb_build_array(jsonb_build_object('НомерСтроки',1,'ДоговорКонтрагента','Справочник.ДоговорыКонтрагентов:v'||i||'c'||k,'СуммаПлатежа',amt,'СуммаВзаиморасчетов',amt,'ДокументРасчетовСКонтрагентом','Документ.РеализацияТоваровУслуг:vs'||n,'СтатьяДвиженияДенежныхСредств','Справочник.СтатьиДвиженияДенежныхСредств:i2')) as tc from g where n<=43000;
insert into public.onec_raw(meta,id,kind,data,doc_at,removed,at) select 'Документ.ПриходныйКассовыйОрдер',id,'doc',jsonb_build_object('Номер','P'||n,'ВидОперации','П.В:ОплатаПокупателя','Касса','Справочник.Кассы:k1','Организация','Справочник.Организации:org-1','Контрагент','Справочник.Контрагенты:v'||i,'СуммаДокумента',amt,'ТЧ.РасшифровкаПлатежа',tc),least(pat,now()-interval '11 days'),false,clock_timestamp() from p;
insert into public.cash_ops(desk_id,op_at,direction,amount,counterparty_id,counterparty_name,purpose,kind,acc,onec_id,onec_no,onec_op,contract_1c,onec,onec_at,entered_by_name) select '00000000-0000-0000-0000-00000000d001',least(pat,now()-interval '11 days'),'in',amt,20000+i,'Покупець '||i,'Оплата','buyer','mgmt',id,'P'||n,'ОплатаПокупателя','v'||i||'c'||k,jsonb_build_object('pays',jsonb_build_array(jsonb_build_object('doc','Документ.РеализацияТоваровУслуг:vs'||n,'contract','v'||i||'c'||k,'sum',amt))),now(),'Один-эс' from p;
insert into public.cash_ops(desk_id,op_at,direction,amount,counterparty_name,purpose,kind,acc,onec_id,onec_at,entered_by_name) select '00000000-0000-0000-0000-00000000d001',now()-interval '330 days'*(1-n/20000.0),'out',5,'Різне','','other_out','mgmt','vo'||n,now(),'Один-эс' from generate_series(1,20000) n;
create temp table w as select n, 1+n%350 i, 1000+n%500 amt, now()-interval '9 days'*(1-n/12000.0) as at from generate_series(1,12000) n;
create temp table wo as with x as (insert into public.cash_ops(desk_id,op_at,direction,amount,counterparty_id,counterparty_name,purpose,kind,acc,contract_1c,entered_by_name) select '00000000-0000-0000-0000-00000000d001',at,'in',amt,20000+i,'Покупець '||i,'Сайт','buyer','mgmt','v'||i||'c1','Касирка' from w returning id,op_at,amount,counterparty_id,contract_1c) select * from x;
insert into app_private.cash_1c(op_id,uid,ver,acked,sent_at,acked_at,no_1c) select id,'ws'||id,1,1,now()-interval '1 hour',now()-interval '1 hour','МК'||id from wo;
insert into public.onec_raw(meta,id,kind,data,doc_at,removed,at) select 'Документ.ПриходныйКассовыйОрдер','ws'||id,'doc',jsonb_build_object('Номер','МК'||id,'ВидОперации','П.В:ОплатаПокупателя','Касса','Справочник.Кассы:k1','Организация','Справочник.Организации:org-1','СуммаДокумента',amount,'ТЧ.РасшифровкаПлатежа',jsonb_build_array(jsonb_build_object('ДоговорКонтрагента','Справочник.ДоговорыКонтрагентов:'||contract_1c,'СуммаПлатежа',amount))),op_at,false,clock_timestamp() from wo;
commit; analyze;""")
print('  данные',round(time.time()-t0,1)); t0=time.time()
for _ in range(9):
    r=sql("set statement_timeout='100s'; select app_private.settle_run()")
    if sql("select (select count(*) from app_private.settle_dirty)::text||'/'||(select count(*) from app_private.settle_mov)").startswith('0/'): 
        if int(sql("select count(*) from app_private.settle_mov"))>99000: break
print('  долги',round(time.time()-t0,1), sql("select count(*) from app_private.settle_mov"), sql("select count(*) from public.cash_ops")); sql('analyze')
bad=[]
def tm(n,q,k=3,lim=3000):
    L=[]
    for _ in range(k):
        o=sql(f"select clock_timestamp() a \\gset\n select length(x::text) from (select {q} x) z \\g /dev/null\n select round(extract(epoch from clock_timestamp()-:'a')*1000)",1 if 'exchange' not in q and 'app_private' not in q else None); L.append(int(o))
    v=sorted(L)[len(L)//2]; ok=v<=lim; bad.append(n) if not ok else None; print(('PASS' if ok else 'FAIL')+f' | {n}: не дольше {lim} мс'+('' if ok else f' | вышло {v}')); print(f'   {v} мс'); return L
d=sql("select (now() at time zone 'Europe/Kyiv')::date"); m=d[:8]+'01'; y=d[:4]+'-01-01'; D='00000000-0000-0000-0000-00000000d001'
J=lambda o:"$j$"+json.dumps(o,ensure_ascii=False)+"$j$"
tm('журнал за месяц',f"public.cash_journal({J({'desk':D,'from':m,'to':d})})"); tm('журнал за год',f"public.cash_journal({J({'desk':D,'from':y,'to':d})})"); tm('книга за месяц',f"public.cash_book({J({'desk':D,'from':m,'to':d})})")
tm('накладные покупателя с тремя договорами',f"public.cash_split({J({'action':'docs','cp':20002,'desk':D})})")
sales=json.loads(sql(f"select public.cash_split({J({'action':'docs','cp':20002,'desk':D})})",1))['docs']; by={}
for x in sales: by.setdefault(x['contract'],x)
by=by; import uuid
def sv(j): 
    sp=[{'contract':c,'doc':x['doc'],'amt':1} for c,x in by.items()]; o={'id':None,'desk_id':D,'direction':'in','kind':'buyer','amount':len(sp),'counterparty_id':20002,'company_id':None,'purpose':'','bills':{},'split':sp}; return f"public.cash_op_save({J(o)})"
tm('записать ордер по нескольким договорам',sv(0),5)
sql("update app_private.cash_1c_cfg set send=true, base='К' where id=1"); last=sql("select max(id) from public.cash_ops"); tm('собрать документ для один-эс',f"app_private.cash_1c_doc({last})"); tm('очередь',"public.exchange_cash_queue('К',50)"); tm('сверка пачкой 2000 (фоном при загрузке)',"app_private.cash_1c_seen(2000)::text",5); sql('select app_private.cash_1c_seen(2000)'); tm('список «Поправить», первый раз',f"public.cash_1c({J({'action':'list'})})",1); tm('список «Поправить», дальше',f"public.cash_1c({J({'action':'list'})})")
ids=json.loads(sql("select jsonb_agg(id) from (select id from public.cash_ops where onec_id is null order by op_at desc limit 1000) z")); tm("отметки на 1000 строк",f"public.cash_1c({J({'action':'marks','ids':ids})})")
sys.exit(1 if bad else 0)
