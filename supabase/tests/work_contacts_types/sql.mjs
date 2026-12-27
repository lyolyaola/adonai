import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import assert from 'node:assert/strict';
const db=new PGlite(),uid=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0'),[o,a,b]=[10,20,30].map(uid),x=s=>db.exec(s),q=async s=>(await db.query(s)).rows,read=p=>readFile(new URL(p,import.meta.url),'utf8');let n=0;const ok=(name,v)=>{assert.ok(v,name);console.log('PASS',name);n++};async function denied(name,f,code='42501'){await assert.rejects(f,e=>e.code===code);ok(name,true)}
await x(await read('../chat_privacy/fixture.sql'));await x('create table public.persons(id bigint primary key)');
await x(await read('../../migrations/20261226231343_work_contacts_directory.sql'));
await x(await read('../../migrations/20261227023258_work_personal_contacts.sql'));
await x(`insert into public.app_users values ('${o}','active','owner','Owner','o@example.test'),('${a}','active','member','A','a@example.test'),('${b}','blocked','member','B','b@example.test');
insert into app_private.work_contacts(display_name,department,work_email,work_phone,work_email_shared,directory_kind,personal_email,personal_phone) values
('Worker A','Plant','plant@example.test','+380501111111',true,'person','personal.a@example.test','+380502222222'),('Worker B','Plant','plant@example.test',null,true,'person',null,null),('Plant','Plant','plant@example.test',null,true,'department',null,null);`);
const acting=async(role,id)=>x(`reset role;set test.uid='${id??''}';set role ${role}`),get=async()=>(await q('select public.work_contacts_list_v2() r'))[0].r,set=async(id,e,p)=>q(`select public.work_contacts_personal_set(${id},'${e}','${p}',true)`);
await acting('authenticated',o);let rows=await get(),one=rows.find(x=>x.name==='Worker A'),two=rows.find(x=>x.name==='Worker B');
ok('owner sees designated personal values and shared work mail',one.personal_email==='personal.a@example.test'&&one.personal_phone==='+380502222222'&&one.email_shared===true);
ok('unknown phone remains explicitly unclassified',one.phone_verified===false);
ok('shared department does not get personal fields',!('personal_email' in rows.find(x=>x.name==='Plant')));
await denied('shared work address cannot be personal',()=>set(two.contact_id,'plant@example.test','+380501234567'),'22023');
await denied('personal address unique per person case insensitive',()=>set(two.contact_id,'PERSONAL.A@example.test','+380501234567'),'23505');
await denied('bad phone rejected',()=>set(two.contact_id,'personal.b@example.test','bad'),'23514');
await set(two.contact_id,'personal.b@example.test','+380501234567');ok('owner saves verified fields',(await get()).find(x=>x.name==='Worker B').personal_email==='personal.b@example.test');
await acting('authenticated',a);rows=await get();ok('ordinary staff see work only',rows.every(row=>!('personal_email'in row)&&!('personal_phone'in row)&&!('contact_id'in row)));
await denied('ordinary user cannot modify personal details',()=>set(two.contact_id,'attack@example.test','+380501234567'));
ok('legacy endpoint still has only public fields',!(JSON.stringify((await q('select public.work_contacts_list() r'))[0].r).includes('personal')));
await denied('raw personal details not accessible',()=>q('select personal_email from app_private.work_contacts'));
await acting('authenticated',b);await denied('blocked denied',get);
await acting('anon',null);await denied('anon denied',get);
await x('reset role');await x(await read('../../ops/work_contacts_types/rollback.sql'));ok('rollback preserves stored details',(await q('select count(*)::int n from app_private.work_contacts where personal_email is not null'))[0].n===2);
await db.close();console.log(n+'/'+n+' PASS');
