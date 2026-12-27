const {chromium}=require('playwright'), fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../..');let n=0;const T=(name,v)=>{assert.ok(v,name);console.log('PASS',name);n++};
(async()=>{let b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});try{
let p=await b.newPage({viewport:{width:1200,height:800}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
await p.route('https://local.test/**',async r=>{
let url=new URL(r.request().url()),body,type='text/html';
if(url.pathname==='/chat.js'){type='application/javascript';body=fs.readFileSync(path.join(root,'assets/chat.js'))}
else if(url.pathname.endsWith('.css')){type='text/css';body=fs.readFileSync(path.join(root,'assets',path.basename(url.pathname)))}
else if(url.pathname==='/fixture.js'){type='application/javascript';body=`
window.rooms=[{id:4,kind:'group',title:'Штаб',mine:true,silent:false,unread:0},{id:5,kind:'direct',title:'Лена',mine:true,silent:true,unread:7},{id:6,kind:'direct',title:'Наталья',mine:true,silent:false,unread:3},{id:7,kind:'group',title:'Unknown',mine:true,unread:0}];
const api={signedIn:true,user:{id:'me'},rpc:async(n,a)=>{if(n==='chat_list')return structuredClone(rooms);if(n==='chat_thread'){const r=rooms.find(x=>x.id===a.p.room);r.unread=0;return {...r,can_write:true,members:['Me','Other'],msgs:[]}}if(n==='chat_sound_get')return rooms.find(x=>x.id===a.p_room).silent;if(n==='chat_sound_set'){rooms.find(x=>x.id===a.p_room).silent=a.p_silent;return a.p_silent}if(n==='chat_presence_ping')return true;if(n==='chat_unread')return 10;if(['chat_people','chat_faces','chat_presence','chat_read_receipts'].includes(n))return [];throw Error(n)}};
adonaiChat(document.querySelector('main'),{Api:api,esc:v=>String(v??''),lang:'ru',route:()=> 'chat',count:()=>{},toast:()=>{},pasteKeys:()=>'',me:()=>api.user.id});`}
else body='<html><head><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/chat.css"></head><body><main></main><script src="/chat.js"></script><script src="/fixture.js"></script></body></html>';
await r.fulfill({status:200,contentType:type+'; charset=utf-8',body});
});
await p.goto('https://local.test/#/chat/4');await p.locator('#chIn').waitFor();
const a=p.locator('[data-room="5"]'),c=p.locator('[data-room="6"]'),u=p.locator('[data-room="7"]');
T('muted chat visible before opening',await a.locator('.ch-list-sound.muted').isVisible());
T('unmuted chat visible before opening',await c.locator('.ch-list-sound.audible').isVisible());
T('unread counts 7 and 3 including muted',await a.locator('.ch-list-unread').innerText()==='7'&&await c.locator('.ch-list-unread').innerText()==='3');
T('unknown status distinct',await u.locator('.ch-list-sound.unknown').isVisible());
await a.click();await p.locator('#chSound:not([disabled])').waitFor();T('opening clears only selected unread',await a.locator('.ch-list-unread').count()===0&&await c.locator('.ch-list-unread').innerText()==='3');
await p.locator('#chSound').click();await a.locator('.ch-list-sound.audible').waitFor();T('toggle updates list immediately',await a.locator('.ch-list-sound.audible').isVisible());
await p.setViewportSize({width:390,height:780});await p.locator('#chBack').click();T('mobile unread fits list',await c.locator('.ch-list-unread').evaluate(e=>e.getBoundingClientRect().right<=innerWidth));
await p.evaluate(()=>{const x=document.createElement('button');x.className='ch-float';document.body.appendChild(x)});T('launcher teal and not purple',await p.locator('.ch-float').evaluate(e=>getComputedStyle(e).backgroundColor)==='rgb(8, 126, 146)');
T('no runtime errors',errors.length===0);console.log(n+'/'+n+' PASS');
}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)});
