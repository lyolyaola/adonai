import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
const db=new PGlite(), n=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0');
const a=n(1),b=n(2),c=n(3),d=n(4),e=n(5);
const x=s=>db.exec(s), q=async s=>(await db.query(s)).rows;
let count=0;
function ok(name,value){assert.ok(value,name);count++;console.log('PASS',name)}
async function denied(name,fn){try{await fn();assert.fail(name)}catch(e){ok(name,e.code==='42501')}}
await x(`create role anon;create role authenticated;create schema auth; create schema app_private;
grant usage on schema auth,public,app_private to authenticated,anon;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create table public.app_users(user_id uuid primary key,status text,role text,email text);
create table public.persons(id bigint primary key,tax_id text);
insert into public.persons values (1,'NEVER EXPOSE');
insert into public.app_users values ('${a}','active','owner','owner@private.test'),('${b}','active','seller','seller@private.test'),('${c}','pending','member','pending@private.test'),('${d}','blocked','member','blocked@private.test');`);
const migration=await readFile(new URL('../../migrations/20261226231343_work_contacts_directory.sql',import.meta.url),'utf8');
await x(migration);await x(migration);
await x("insert into app_private.work_contacts(display_name,department,responsibility,work_email,work_phone,person_id,active) values ('Worker A','Plant','Receipts','plant@example.test','+380501234567',1,true),('Cash desk','Office','Cash','office@example.test',null,null,true),('Hidden','Office','Archived',null,null,null,false)");
const as=async (role,id)=>x(`reset role;set test.uid='${id??''}';set role ${role}`);
const list=async()=>(await q("select public.work_contacts_list() as r"))[0].r;
await as('authenticated',a);let rows=await list();ok('owner gets only active curated contacts',rows.length===2&&rows.every(v=>v.name!=='Hidden'));
ok('only five public fields, no tax ID/login/person ID',rows.every(v=>Object.keys(v).sort().join(',')==='department,email,name,phone,responsibility')&&!JSON.stringify(rows).includes('private.test'));
await as('authenticated',b);ok('ordinary employee gets same published contacts',JSON.stringify(await list())===JSON.stringify(rows));
await denied('raw read prohibited',()=>q('select * from app_private.work_contacts'));
await denied('raw edit prohibited',()=>x("update app_private.work_contacts set display_name='tampered'"));
await as('authenticated',c);await denied('pending denied',list);
await as('authenticated',d);await denied('blocked denied',list);
await as('authenticated',e);await denied('unregistered denied',list);
await as('authenticated',null);await denied('no uid denied',list);
await as('anon',null);await denied('anon RPC denied',list);
await x('reset role');await x("update public.app_users set status='blocked' where user_id='"+b+"'");await as('authenticated',b);await denied('revoked session denied on next request',list);
await x('reset role');await x(await readFile(new URL('../../ops/work_contacts_rollback.sql',import.meta.url),'utf8'));ok('rollback preserves saved contacts, removes endpoint',(await q("select count(*)::int as n from app_private.work_contacts"))[0].n===3&&(await q("select to_regprocedure('public.work_contacts_list()') is null as x"))[0].x);
await db.close();console.log(count+'/'+count+' PASS')
