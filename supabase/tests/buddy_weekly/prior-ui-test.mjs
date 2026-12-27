import {chromium} from 'playwright';
import binary from '@sparticuz/chromium';
import fs from 'node:fs';import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
let n=0;const ok=(name,v)=>{assert.ok(v,name);console.log('PASS',name);n++};
const js=fs.readFileSync(new URL('../../../assets/chat-buddy.js',import.meta.url),'utf8');
async function setup(state){
 const p=await browser.newPage({viewport:{width:390,height:844}});
 await p.route('**/*',r=>r.abort());await p.setContent('<div id="head"></div><div id="chMentionHint"></div><div id="messages"></div>');
 await p.addScriptTag({content:js});
 await p.evaluate(async st=>{
   window.s=st;window.calls=[];window.current=true;window.toast=[];
   const api={rpc:async(name,args)=>{
     calls.push([name,args]);
     if(name==='buddy_status')return structuredClone(window.s);
     if(name==='buddy_consent'){s.consented=args.p_confirm;if(!args.p_confirm)s.enabled=false;return args.p_confirm}
     if(name==='buddy_pending')return [{request_id:11,body:'@Дружок <img src=x onerror=alert(1)>'}];
     if(name==='buddy_reply')return 12;
   }};
   window.confirm=()=>true;
   await window.adonaiBuddySetup({Api:api,toast:x=>toast.push(x)},4,document.querySelector('#head'),()=>window.current,(r)=>r);
 },state);return p;
}
let own=await setup({eligible:false});
ok('panel invisible to other user',await own.getByRole('button',{name:'Дружок'}).count()===0);
let disabled=await setup({eligible:true,consented:false,enabled:false});await disabled.getByRole('button',{name:'Дружок'}).click();
ok('panel exists for linked account',await disabled.getByText('Личный помощник Дружок').isVisible());ok('disabled hint explains button',await disabled.getByText('Для обращения к Дружку сначала нажмите кнопку «Дружок» вверху.').isVisible());
ok('disabled panel cannot read prompts',await disabled.getByRole('button',{name:'Получить обращения'}).isDisabled());
await disabled.getByRole('button',{name:'Разрешить подключение'}).click();
ok('consent has own RPC',await disabled.evaluate(()=>calls.some(([n,a])=>n==='buddy_consent'&&a.p_confirm===true)));
ok('consent alone leaves read disabled',await disabled.getByRole('button',{name:'Получить обращения'}).isDisabled());
let enabled=await setup({eligible:true,consented:true,enabled:true});await enabled.getByRole('button',{name:'Дружок'}).click();ok('active hint shows exact invocation',await enabled.getByText('Напишите @Дружок и вопрос.').isVisible());await enabled.getByRole('button',{name:'Получить обращения'}).click();
ok('text appears literally, no HTML',await enabled.getByText('@Дружок <img src=x onerror=alert(1)>',{exact:true}).isVisible()&&await enabled.locator('img').count()===0);
await enabled.getByRole('textbox',{name:'Ответ Дружка'}).fill('Ответ');await enabled.getByRole('button',{name:'Ответить как Дружок'}).click();
ok('reply calls once with exact request',await enabled.evaluate(()=>calls.filter(([n,a])=>n==='buddy_reply'&&a.p_request==='11'&&a.p_text==='Ответ').length===1));
ok('reply confirmed, no duplicate button',await enabled.getByText('Отправлено',{exact:true}).isVisible()&&await enabled.getByRole('button',{name:'Ответить как Дружок'}).isDisabled());
await enabled.getByRole('button',{name:'Отключить Дружка'}).click();
ok('revocation clears text and disables receiving',await enabled.getByText('@Дружок <img src=x onerror=alert(1)>',{exact:true}).count()===0&&await enabled.getByRole('button',{name:'Получить обращения'}).isDisabled());
let stale=await setup({eligible:true,consented:true,enabled:true});await stale.evaluate(()=>{window.current=false;document.querySelector('#head').remove()});ok('detached room cannot invoke API',await stale.evaluate(()=>calls.length===1));
console.log(n+'/'+n);await browser.close();
