const {chromium}=require('playwright'), fs=require('fs'), path=require('path'), assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../..');
let n=0; const T=(name,v)=>{assert.ok(v,name);console.log('PASS',name);n++};
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try {
 const p=await browser.newPage({viewport:{width:1200,height:820}}), errors=[]; p.on('pageerror',e=>errors.push(e.message));
 await p.route('https://local.test/**',async r=>{
  const u=new URL(r.request().url());let body,type='text/html';
  if(u.pathname==='/chat.js'){type='application/javascript';body=fs.readFileSync(path.join(root,'assets/chat.js'))}
  else if(u.pathname.endsWith('.css')){type='text/css';body=fs.readFileSync(path.join(root,'assets',path.basename(u.pathname)))}
  else if(u.pathname==='/fixture.js'){type='application/javascript';body=`
  window.requests=[];const rooms=[{id:4,kind:'group',title:'Штаб',mine:true},{id:5,kind:'group',title:'Личный Дот',mine:true},{id:6,kind:'direct',title:'Другой человек',mine:true}];
  const api={signedIn:true,user:{id:'me'},rpc:async(name,args)=>{requests.push(name);if(name==='chat_list')return rooms;if(name==='chat_thread'){const r=rooms.find(x=>x.id===args.p.room);return {...r,can_write:true,members:r.id===5?['Me']:['Me','Other'],msgs:[]}}if(name==='chat_sound_get')return false;if(name==='chat_presence')return [];if(name==='chat_people'||name==='chat_faces'||name==='chat_read_receipts')return [];if(name==='chat_presence_ping')return true;throw Error(name)}};
  adonaiChat(document.querySelector('main'),{Api:api,esc:v=>String(v??''),lang:'ru',route:()=> 'chat',count:()=>{},pasteKeys:()=>'',toast:()=>{},me:()=>api.user.id});`}
  else body='<html lang="ru"><head><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/chat.css"></head><body><main></main><script src="/chat.js"></script><script src="/fixture.js"></script></body></html>';
  await r.fulfill({status:200,contentType:type+'; charset=utf-8',body});
 });
 await p.goto('https://local.test/#/chat/4');await p.locator('#chIn').waitFor();
 T('external ChatGPT links removed from header and list',await p.locator('.ch a[href*="chatgpt.com"]').count()===0);
 T('personal Dot stays in chat list',await p.getByText('Личный Дот',{exact:true}).isVisible());
 T('sound button preserved',await p.locator('#chSound').isVisible());
 T('no persistent mention hint',!(await p.locator('#chMentionHint').isVisible()));
 await p.locator('#chIn').fill('@');
 T('typing @ shows honest connection status',await p.locator('#chMentionHint').isVisible()&&(await p.locator('#chMentionHint').innerText()).includes('пока не подключён'));
 await p.locator('#chIn').fill('@Дот, привет');
 T('explicit agent mention remains explained',await p.locator('#chMentionHint').isVisible());
 T('typing mention does not call API',!(await p.evaluate(()=>requests.some(x=>x==='chat_send'||x.includes('dot_inbox')))));
 await p.locator('#chIn').fill('Обычный текст');
 T('ordinary message has no extra hint',!(await p.locator('#chMentionHint').isVisible()));
 await p.setViewportSize({width:390,height:780});await p.locator('#chIn').fill('@');
 T('mobile hint fits screen',await p.locator('#chMentionHint').evaluate(el=>{const r=el.getBoundingClientRect();return r.x>=0&&r.right<=innerWidth}));
 await p.locator('#chBack').click();await p.locator('[data-room="5"]').click();await p.locator('#chIn').waitFor();T('personal Dot has no group hint',await p.locator('#chMentionHint').count()===0);await p.locator('#chBack').click();await p.locator('[data-room="6"]').click();await p.locator('#chIn').waitFor();
 T('ordinary direct chat has no group hint',await p.locator('#chMentionHint').count()===0);
 T('no runtime errors',errors.length===0);console.log(n+'/'+n+' PASS');
} finally {await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
