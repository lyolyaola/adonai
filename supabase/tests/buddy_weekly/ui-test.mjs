import {chromium} from 'playwright';
import binary from '@sparticuz/chromium';
import fs from 'node:fs';import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args,headless:true});
let n=0;const ok=(name,v)=>{assert.ok(v,name);console.log('PASS',name);n++};
const js=fs.readFileSync(new URL('../../../assets/chat-buddy.js',import.meta.url),'utf8');
async function setup(state,eligible=true){
 const p=await browser.newPage({viewport:{width:390,height:844}});
 await p.route('**/*',r=>r.abort());await p.setContent('<div id="head"></div><div id="chMentionHint"></div>');
 await p.addScriptTag({content:js});
 await p.evaluate(async ({st,eligible})=>{
   window.s=st;window.calls=[];window.current=true;window.toast=[];window.allowed=true;
   const api={rpc:async(name,args)=>{
     calls.push([name,args]);
     if(name==='buddy_status')return {eligible,consented:true,enabled:true};
     if(name==='buddy_report_status')return structuredClone(s);
     if(name==='buddy_report_consent'){s.consented=args.p_confirm;s.can_publish=s.enabled&&s.consented&&!s.posted&&!!s.week_start;return args.p_confirm}
     if(name==='buddy_report_publish'){if(s.fail)throw Error("test failure");s.posted=true;s.can_publish=false;return 47}
     if(name==='buddy_pending')return [];
   }};
   window.confirm=()=>allowed;
   await window.adonaiBuddySetup({Api:api,toast:x=>toast.push(x)},4,document.querySelector('#head'),()=>current,(r)=>r);
 },{st:state,eligible});return p;
}
const state={eligible:true,enabled:true,consented:false,week_start:'2026-12-28',posted:false,can_publish:false};
let p=await setup(state,false);ok('not linked no panel',await p.getByRole('button',{name:'Дружок'}).count()===0);
p=await setup({...state,eligible:false});await p.getByRole('button',{name:'Дружок',exact:true}).click();ok('no report controls if server denies',!(await p.getByText('Прогноз на неделю',{exact:true}).isVisible()));
p=await setup(state);await p.getByRole('button',{name:'Дружок',exact:true}).click();await p.getByRole('button',{name:'Разрешить еженедельный прогноз'}).waitFor();
ok('consent visible, compose hidden',!(await p.getByRole('textbox',{name:'Текст прогноза поступлений'}).isVisible()));
await p.evaluate(()=>allowed=false);await p.getByRole('button',{name:'Разрешить еженедельный прогноз'}).click();ok('declining explicit consent does not call API',await p.evaluate(()=>!calls.some(c=>c[0]==='buddy_report_consent')));
await p.evaluate(()=>allowed=true);await p.getByRole('button',{name:'Разрешить еженедельный прогноз'}).click();
await p.getByRole('textbox',{name:'Текст прогноза поступлений'}).waitFor();ok('consent exact room',await p.evaluate(()=>calls.some(c=>c[0]==='buddy_report_consent'&&c[1].p_room===4&&c[1].p_confirm===true)));
const send=p.getByRole('button',{name:'Опубликовать прогноз от Дружка'});ok('empty cannot send',await send.isDisabled());
await p.getByRole('textbox',{name:'Текст прогноза поступлений'}).fill('Synthetic forecast <script>');ok('text accepted',await send.isEnabled());
await p.evaluate(()=>s.fail=true);await send.click();await p.waitForFunction(()=>toast.length===1);ok('failure not shown as sent; retry available',await send.isEnabled());
await p.evaluate(()=>s.fail=false);await send.click();await p.getByText('Прогноз этой недели уже опубликован.').waitFor();
ok('correct week and exact room; plain text',await p.evaluate(()=>calls.filter(c=>c[0]==='buddy_report_publish').every(c=>c[1].p_room===4&&c[1].p_week==='2026-12-28'&&c[1].p_text==='Synthetic forecast <script>')));
ok('published disables compose',!(await send.isVisible()));await p.getByRole('button',{name:'Отключить еженедельный прогноз'}).click();await p.getByRole('button',{name:'Разрешить еженедельный прогноз'}).waitFor();ok('one click revokes separate consent',await p.evaluate(()=>calls.some(c=>c[0]==='buddy_report_consent'&&!c[1].p_confirm)));
await p.getByRole('button',{name:'Получить обращения'}).click();await p.getByText('Новых обращений нет').waitFor();ok('ordinary Buddy request path still works',true);
p=await setup({...state,consented:true,week_start:null,can_publish:false});await p.getByRole('button',{name:'Дружок',exact:true}).click();await p.getByText('Следующая отправка доступна в воскресенье (Киев).').waitFor();ok('Monday–Saturday compose unavailable',!(await p.getByRole('textbox',{name:'Текст прогноза поступлений'}).isVisible()));
await browser.close();console.log(n+'/'+n);
