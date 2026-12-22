# Права для проверки v133 (receipt_doc с правами из ветки claude/access-areas): тестовые люди и два доп. документа.
import json, uuid, copy
def U(n): return str(uuid.uuid5(uuid.NAMESPACE_URL, 'adt/'+n))
M=json.load(open('./seed_meta.json'))
q=lambda s: "'"+s.replace("'","''")+"'"
out=[]
CO=U('co'); CO2=U('co2'); ORG2=U('org2-ref')
out.append(f"insert into public.bank_companies values ('{CO}', '45672673'), ('{CO2}', '45446849');")
out.append(f"insert into public.onec_orgs values ('{ORG2}', '{CO2}');")
DESK=U('desk1'); DESK2=U('desk2')
out.append("alter table public.cash_ops add column desk_id uuid, add column company_id uuid;")
out.append("alter table public.onec_contracts add column org_1c text;")
ORG=M['docs']['main']['data']['Организация'].split(':')[1]
out.append(f"update public.onec_contracts set org_1c = '{ORG}';")
out.append(f"update public.cash_ops set desk_id = '{DESK}', company_id = '{CO}';")
out.append(f"insert into public.onec_raw values ('Справочник.Организации', '{ORG2}', 'ref', null, {q(json.dumps({'Наименование':'Друга організація'},ensure_ascii=False))});")
sale=M['docs']['sale']; d=copy.deepcopy(sale['data']); d['Организация']='Справочник.Организации:'+ORG2; d['Номер']='ДО000000001'
extra={'sale_org2':('Документ.РеализацияТоваровУслуг',U('docsale_org2'),d)}
main=M['docs']['main']; d=copy.deepcopy(main['data']); d['Номер']='МК000009999'
for l in d.get('ТЧ.Товары',[]): l.pop('Склад',None)
extra['main_ord']=('Документ.ПоступлениеТоваровУслуг',U('docmain_ord'),d)
WH2=M['docs']['ntt']['data']['Склад']
d=copy.deepcopy(sale['data']); d['Номер']='МК000056799'; l2=copy.deepcopy(d['ТЧ.Товары'][0]); l2.update({'НомерСтроки':len(d['ТЧ.Товары'])+1,'Склад':WH2,'Количество':1,'Цена':98765,'Сумма':98765})
d['ТЧ.Товары'].append(l2); d['СуммаДокумента']=round(d['СуммаДокумента']+98765,2)
extra['sale_wh2']=('Документ.РеализацияТоваровУслуг',U('docsale_wh2'),d)
rko=[v for v in M['docs'].values() if v['meta']=='Документ.РасходныйКассовыйОрдер'][0]
d=copy.deepcopy(rko['data']); d['Организация']='Справочник.Организации:'+ORG2; d['Номер']='ДО000000077'
extra['rko_org2']=('Документ.РасходныйКассовыйОрдер',U('docrko_org2'),d)
out.append(f"insert into app_private.settle_link values ('Документ.ПоступлениеТоваровУслуг:{main['id']}', 'Документ.РасходныйКассовыйОрдер:{U('docrko_org2')}', 1234.56, 'fifo');")
out.append(f"insert into public.cash_ops values (78088, '{U('docrko_org2')}', '{DESK2}', '{CO2}');")
for k,(m,i,dd) in extra.items():
    out.append(f"insert into public.onec_raw values ({q(m)}, '{i}', 'doc', '2026-12-21T06:04:17+02:00', {q(json.dumps(dd,ensure_ascii=False))});")
WH=main['data']['СкладОрдер'].split(':')[1]
ALL=[('company','*'),('warehouse','*'),('desk','*')]
MONEY=['ref.cps','cash.journal']
DOCS=['doc.receipt','doc.receipt_ntt','doc.receipt_proc','doc.sale','doc.ret','doc.retsup','doc.retntt']
P={'owner':('owner','active',False,[],[]),
   'full':('member','active',False,DOCS+MONEY+['bank.journal','data.free_text'],ALL),
   'nofree':('member','active',False,DOCS+MONEY+['bank.journal'],ALL),
   'nobank':('member','active',False,DOCS+MONEY+['data.free_text'],ALL),
   'cost':('member','active',False,DOCS+MONEY+['bank.journal','data.free_text','data.cost'],ALL),
   'iban':('member','active',False,DOCS+MONEY+['bank.journal','data.free_text','data.iban_full'],ALL),
   'org1':('member','active',False,DOCS+['data.free_text'],[('company',CO),('warehouse','*')]),
   'wh1':('member','active',False,DOCS+['data.free_text'],[('company','*'),('warehouse',WH)]),
   'saleonly':('member','active',False,['doc.sale','data.free_text'],[('company','*'),('warehouse','*')]),
   'nodesk':('member','active',False,DOCS+MONEY+['data.free_text'],[('company','*'),('warehouse','*'),('desk',DESK2)]),
   'nocps':('member','active',False,DOCS+['cash.journal','data.free_text'],ALL),
   'org1m':('member','active',False,DOCS+MONEY+['data.free_text'],[('company',CO),('warehouse','*'),('desk','*')]),
   'none':('member','active',False,[],[]),
   'blocked':('member','blocked',False,DOCS+MONEY+['bank.journal','data.free_text'],ALL),
   'director':('member','active',True,DOCS+MONEY+['bank.journal','data.free_text'],ALL)}
users={}
for n,(role,st,dire,areas,scopes) in P.items():
    u=U('a'+n); users[n]=u
    out.append(f"insert into public.app_users(user_id,status,role,is_director) values ('{u}','{st}','{role}',{str(dire).lower()});")
    for a in areas: out.append(f"insert into public.user_access values ('{u}','{a}',true,false);")
    for kd,ref in scopes: out.append(f"insert into public.user_scope values ('{u}','{kd}','{ref}');")
open('access_seed.sql','w').write('\n'.join(out)+'\n')
json.dump({'users':users,'extra':{k:{'meta':m,'id':i,'data':dd} for k,(m,i,dd) in extra.items()}},open('./access_meta.json','w'),ensure_ascii=False)
