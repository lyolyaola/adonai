# Права для проверки v133 (receipt_doc с правами из ветки claude/access-areas): тестовые люди и два доп. документа.
import json, uuid, copy
def U(n): return str(uuid.uuid5(uuid.NAMESPACE_URL, 'adt/'+n))
M=json.load(open('./seed_meta.json'))
q=lambda s: "'"+s.replace("'","''")+"'"
out=[]
CO=U('co'); CO2=U('co2'); ORG2=U('org2-ref')
out.append(f"insert into public.bank_companies values ('{CO}', '45672673'), ('{CO2}', '45446849');")
out.append(f"insert into public.onec_orgs values ('{ORG2}', '{CO2}');")
out.append(f"insert into public.onec_raw values ('Справочник.Организации', '{ORG2}', 'ref', null, {q(json.dumps({'Наименование':'Друга організація'},ensure_ascii=False))});")
sale=M['docs']['sale']; d=copy.deepcopy(sale['data']); d['Организация']='Справочник.Организации:'+ORG2; d['Номер']='ДО000000001'
extra={'sale_org2':('Документ.РеализацияТоваровУслуг',U('docsale_org2'),d)}
main=M['docs']['main']; d=copy.deepcopy(main['data']); d['Номер']='МК000009999'
for l in d.get('ТЧ.Товары',[]): l.pop('Склад',None)
extra['main_ord']=('Документ.ПоступлениеТоваровУслуг',U('docmain_ord'),d)
for k,(m,i,dd) in extra.items():
    out.append(f"insert into public.onec_raw values ({q(m)}, '{i}', 'doc', '2026-12-21T06:04:17+02:00', {q(json.dumps(dd,ensure_ascii=False))});")
WH=main['data']['СкладОрдер'].split(':')[1]
DOCS=['doc.receipt','doc.receipt_ntt','doc.receipt_proc','doc.sale','doc.ret','doc.retsup','doc.retntt']
P={'owner':('owner','active',False,[],[]),
   'full':('member','active',False,DOCS+['bank.journal','data.free_text'],[('company','*'),('warehouse','*')]),
   'nofree':('member','active',False,DOCS+['bank.journal'],[('company','*'),('warehouse','*')]),
   'nobank':('member','active',False,DOCS+['data.free_text'],[('company','*'),('warehouse','*')]),
   'cost':('member','active',False,DOCS+['bank.journal','data.free_text','data.cost'],[('company','*'),('warehouse','*')]),
   'iban':('member','active',False,DOCS+['bank.journal','data.free_text','data.iban_full'],[('company','*'),('warehouse','*')]),
   'org1':('member','active',False,DOCS+['data.free_text'],[('company',CO),('warehouse','*')]),
   'wh1':('member','active',False,DOCS+['data.free_text'],[('company','*'),('warehouse',WH)]),
   'saleonly':('member','active',False,['doc.sale','data.free_text'],[('company','*'),('warehouse','*')]),
   'none':('member','active',False,[],[]),
   'blocked':('member','blocked',False,DOCS+['bank.journal','data.free_text'],[('company','*'),('warehouse','*')]),
   'director':('member','active',True,DOCS+['bank.journal','data.free_text'],[('company','*'),('warehouse','*')])}
users={}
for n,(role,st,dire,areas,scopes) in P.items():
    u=U('a'+n); users[n]=u
    out.append(f"insert into public.app_users(user_id,status,role,is_director) values ('{u}','{st}','{role}',{str(dire).lower()});")
    for a in areas: out.append(f"insert into public.user_access values ('{u}','{a}',true,false);")
    for kd,ref in scopes: out.append(f"insert into public.user_scope values ('{u}','{kd}','{ref}');")
open('access_seed.sql','w').write('\n'.join(out)+'\n')
json.dump({'users':users,'extra':{k:{'meta':m,'id':i,'data':dd} for k,(m,i,dd) in extra.items()}},open('./access_meta.json','w'),ensure_ascii=False)
