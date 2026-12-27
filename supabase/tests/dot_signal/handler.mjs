import {handle} from '../../functions/dot-signal/handler.js';import assert from 'node:assert/strict';
const id='00000000-0000-0000-0000-000000000009',token='c'.repeat(64);
let n=0;const ok=(name,v)=>{assert.ok(v,name);console.log('PASS',name);n++};
let calls=[],mail=[],claimed=false;
const rpc=async(fn,a)=>{calls.push([fn,a]);if(fn==='dot_signal_claim'){if(claimed||a.p_id!==id||a.p_token!==token)return null;claimed=true;return {sender:'sender@example.test',recipient:'owner@example.test',site:'https://site.invalid'}}};
const makeSMTP=(c)=>({open:async()=>{},send:async(m)=>mail.push(m),close:()=>{}});
const request=(method,b)=>new Request('https://site.invalid',{method,...(method==='POST'?{body:JSON.stringify(b)}:{})});
const run=(r,opts={})=>handle(r,{rpc,makeSMTP,pass:'test',...opts});
ok('GET refused',(await run(request('GET')))[0]===405);
ok('wrong input refused',(await run(request('POST',{id,token:'garbage'})))[0]===401&&calls.length===0);
ok('wrong token refused',(await run(request('POST',{id,token:'a'.repeat(64)})))[0]===401&&mail.length===0);
ok('valid signal sent once',(await run(request('POST',{id,token,recipient:'evil@example.test',text:'private sensitive'})))[0]===200&&mail.length===1);
ok('fixed receiver and no message content',mail[0].to==='owner@example.test'&&mail[0].subject==='ADONAI-DOT-WAKE-V1'&&mail[0].text===''&&mail[0].html===''&&!JSON.stringify(mail).includes('sensitive')&&!JSON.stringify(mail).includes('evil'));
ok('replayed signal refused',(await run(request('POST',{id,token})))[0]===401&&mail.length===1);
claimed=false;ok('no SMTP secret fails closed',(await run(request('POST',{id,token}),{pass:''}))[0]===502&&mail.length===1);
ok('failure saved without sensitive text',calls.at(-1)[0]==='dot_signal_result'&&calls.at(-1)[1].p_ok===false);
console.log(n+'/'+n)
