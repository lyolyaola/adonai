import {handle} from '../../functions/chat-agent-push/handler.js';import assert from 'node:assert/strict';
const id='00000000-0000-0000-0000-000000000009',token='c'.repeat(64);let n=0,claimed=false,calls=[],push=[];
const ok=(name,v)=>{assert.ok(v,name);console.log('PASS',name);n++};
const rpc=async(fn,a)=>{calls.push([fn,a]);if(fn==='agent_push_claim'){if(claimed||a.p_id!==id||a.p_token!==token)return null;claimed=true;return {room:4,subs:[{endpoint:'https://push.invalid/a',keys:{p256dh:'x',auth:'y'},silent:true},{endpoint:'https://push.invalid/o',keys:{p256dh:'x',auth:'y'},silent:false}],body:'do not forward'}}};
const request=(method,b)=>new Request('https://fake.invalid',{method,...(method==='POST'?{body:JSON.stringify(b)}:{})});
const run=(r,opts={})=>handle(r,{rpc,keys:async()=>({public:'key',private:'not real'}),send:async(s,p)=>push.push([s,JSON.parse(p)]),gone:async()=>{},...opts});
ok('GET refused',(await run(request('GET')))[0]===405);
ok('invalid input refused',(await run(request('POST',{id,token:'wrong'})))[0]===401&&calls.length===0);
ok('wrong nonce rejected',(await run(request('POST',{id,token:'a'.repeat(64)})))[0]===401&&push.length===0);
ok('one claim, two registered recipients',(await run(request('POST',{id,token,body:'private spoof',recipient:'fake'})))[0]===200&&push.length===2);
ok('generic notification has no message',push.every(([,p])=>p.body==='Новое сообщение в чате'&&p.room===4&&!JSON.stringify(p).includes('private')));
ok('mute preserved',push[0][1].silent===true&&push[1][1].silent===false);
ok('duplicate ignored',(await run(request('POST',{id,token})))[0]===401&&push.length===2);
ok('only counts saved',calls.filter(x=>x[0]==='agent_push_result').at(-1)[1].p_sent===2);
claimed=false;ok('missing VAPID key fails closed',(await run(request('POST',{id,token}),{keys:async()=>null}))[0]===502&&push.length===2);
claimed=false;let gone=0;let a=await run(request('POST',{id,token}),{send:async()=>{throw {statusCode:410}},gone:async()=>gone++});
ok('expired registrations removed, errors counted',a[1].failed===2&&gone===2&&calls.at(-1)[1].p_status==='error');
console.log(n+'/'+n)
