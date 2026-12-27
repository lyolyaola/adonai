// Значок и фото группы: кто видит и кто меняет. Выдуманные люди, PGlite: node sql.mjs
import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import assert from 'node:assert/strict';
const db=new PGlite(),uid=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0'),[o,a,b,c,d]=[1,2,3,4,5].map(uid);
const x=s=>db.exec(s),q=async(s,p)=>(await db.query(s,p)).rows,read=p=>readFile(new URL(p,import.meta.url),'utf8');
let n=0;const ok=(name,v)=>{assert.ok(v,name);console.log('PASS |',name);n++};async function err(name,code,f){try{await f()}catch(e){ok(name,e.code===code);return}assert.fail(name)}
await x(await read('../chat_privacy/fixture.sql'));await x(await read('../../ops/chat_privacy/rollback.sql'));await x(await read('../../migrations/20261227001330_chat_participant_privacy.sql'));
await x(`insert into public.app_users values ('${o}','active','owner','Owner','o@x.test'),('${a}','active','member','A','a@x.test'),('${b}','active','member','B','b@x.test'),('${c}','active','member','C','c@x.test'),('${d}','blocked','member','D','d@x.test');
insert into public.chat_rooms(id,kind,title,created_by) values(20,'group','G','${a}'),(30,'group','без владельца','${a}'),(40,'direct',null,'${a}');
insert into public.chat_members(room_id,user_id) values(20,'${a}'),(20,'${b}'),(20,'${o}'),(20,'${d}'),(30,'${a}'),(30,'${b}'),(40,'${a}'),(40,'${b}');`);
const all=(await q("select id from public.chat_rooms where kind='all'"))[0].id;
const mig=await read('../../migrations/20261227010000_chat_room_face.sql');await x(mig);await x(mig);ok('миграция ставится повторно',true);
const as=async(role,id)=>x(`reset role;set test.uid='${id??''}';set role ${role}`);
const list=async(have={})=>(await q('select public.chat_faces($1::jsonb) r',[JSON.stringify({have})]))[0].r,one=async(r,h)=>(await list(h)).find(z=>z.room===r),set=p=>q('select public.chat_face_set($1::jsonb) r',[JSON.stringify(p)]);
const img='data:image/jpeg;base64,/9j/AAAA';
await as('authenticated',a);ok('создатель: группу менять можно, общий чат и личку нельзя',(await one(20)).edit&&!(await one(all)).edit&&!(await one(40)).edit);
ok('личная: собеседник назван точно',(await one(40)).peer===b&&(await one(20)).peer===null);
await set({room:20,icon:'truck'});ok('значок поставлен',(await one(20)).icon==='truck');
await set({room:20,img});const v=await one(20);ok('фото вместо значка',v.img===img&&v.icon===null);ok('та же версия: картинка второй раз не едет',(await one(20,{20:v.v})).img===null);
await err('значок не из списка','22023',()=>set({room:20,icon:'<img>'}));await err('не картинка','22023',()=>set({room:20,img:'javascript:1'}));await err('слишком большая','22023',()=>set({room:20,img:'data:image/jpeg;base64,'+'A'.repeat(90001)}));await err('и значок, и фото сразу','22023',()=>set({room:20,icon:'box',img}));
await err('личной переписке нельзя','42501',()=>set({room:40,icon:'box'}));await err('общему чату — не владелец','42501',()=>set({room:all,icon:'box'}));await err('без чата','42501',()=>set({icon:'box'}));
await as('authenticated',b);ok('участник видит фото, менять не может',(await one(20)).img===img&&!(await one(20)).edit);await err('участник не меняет','42501',()=>set({room:20,icon:'box'}));
await as('authenticated',c);ok('посторонний группы не видит',!(await one(20)));await err('посторонний не меняет','42501',()=>set({room:20,icon:'box'}));
await as('authenticated',o);ok('владелец меняет группу, где он участник, и общий чат',(await one(20)).edit&&(await one(all)).edit);ok('чужую группу владелец не видит',!(await one(30)));await err('и не меняет','42501',()=>set({room:30,icon:'box'}));
await set({room:all,icon:'factory'});await set({room:20});ok('убрать фото',(await one(20)).img===null&&(await one(20)).v===null);
await as('authenticated',d);await err('заблокированный','42501',()=>list());await as('anon',null);await err('без входа','42501',()=>list());await err('без входа не меняет','42501',()=>set({room:20,icon:'box'}));
await as('authenticated',a);await err('таблица напрямую закрыта','42501',()=>q('select * from app_private.chat_room_face'));
await x('reset role');await x(await read('../../ops/chat_room_face/rollback.sql'));ok('откат убирает функции, выбор людей остаётся',(await q("select count(*)::int n from app_private.chat_room_face"))[0].n===1&&(await q("select to_regprocedure('public.chat_faces(jsonb)') r"))[0].r===null);
await db.close();console.log(`ИТОГО: ${n} из ${n}`);
