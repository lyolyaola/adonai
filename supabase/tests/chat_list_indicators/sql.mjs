import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';import assert from 'node:assert/strict';
const db=new PGlite(),uid=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0'),[o,a,b,c]=[1,2,3,4].map(uid);
const x=s=>db.exec(s),q=async s=>(await db.query(s)).rows,read=p=>readFile(new URL(p,import.meta.url),'utf8');
let n=0;const ok=(name,v)=>{assert.ok(v,name);console.log('PASS',name);n++};
await x(await read('../chat_privacy/fixture.sql'));await x(await read('../../ops/chat_privacy/rollback.sql'));await x(await read('../../migrations/20261227001330_chat_participant_privacy.sql'));
await x(`alter table public.chat_push_subs add column session_id uuid;create table auth.sessions(id uuid primary key);create table app_private.sec_blocks(user_id uuid);create table app_private.sec_lock(on_at timestamptz);
insert into public.app_users values ('${o}','active','owner','Owner','o@example.test'),('${a}','active','member','A','a@example.test'),('${b}','active','member','B','b@example.test'),('${c}','blocked','member','C','c@example.test');
insert into public.chat_rooms(id,kind,title) values(2,'group','Private'),(3,'group','Other');
insert into public.chat_members(room_id,user_id) values(2,'${a}'),(2,'${b}'),(3,'${o}'),(3,'${a}');
insert into public.chat_msgs(room_id,author_id,author_name,text) values(2,'${a}','A','x'),(2,'${a}','A','z'),(3,'${o}','Owner','y');`);
await x(await read('../../migrations/20261227003048_chat_notification_sound.sql'));
await x(await read('../../ops/chat_list_indicators/prepare.sql'));
const acting=async(role,id)=>x(`reset role;set test.uid='${id??''}';set role ${role}`),list=async()=> (await q("select public.chat_list('{}') r"))[0].r;
await acting('authenticated',b);
let l=await list();ok('only member rooms returned',l.map(r=>r.id).sort().join(',')==='1,2');
ok('default audible and unread 2',l.find(r=>r.id===2).silent===false&&l.find(r=>r.id===2).unread===2);
await q('select public.chat_sound_set(2,true)');l=await list();ok('muted chat still counts unread',l.find(r=>r.id===2).silent===true&&l.find(r=>r.id===2).unread===2);
await acting('authenticated',a);l=await list();ok('other user independent own preference',l.find(r=>r.id===2).silent===false);
await acting('authenticated',o);l=await list();ok('owner does not see private chat list',!l.some(r=>r.id===2));
await acting('authenticated',c);try{await list();assert.fail('blocked')}catch(e){ok('blocked account denied',e.code==='42501')}
await acting('anon',null);try{await list();assert.fail('anon')}catch(e){ok('anonymous denied',e.code==='42501')}
await x('reset role');await x(await read('../../ops/chat_list_indicators/rollback.sql'));await acting('authenticated',b);ok('rollback preserves unread and own mute',!(await list()).find(r=>r.id===2).hasOwnProperty('silent')&&(await q('select public.chat_sound_get(2) r'))[0].r===true);
await db.close();console.log(n+'/'+n+' PASS');
