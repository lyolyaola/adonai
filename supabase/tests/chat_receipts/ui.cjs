const {chromium}=require('playwright'),fs=require('fs'),assert=require('node:assert/strict'),path=require('path'),cp=require('child_process');
const root=path.resolve(__dirname,'../../..'), source=fs.readFileSync(path.join(root,'assets/chat.js'),'utf8'),css=fs.readFileSync(path.join(root,'assets/chat.css'),'utf8'),appCss=fs.readFileSync(path.join(root,'assets/app.css'),'utf8');
const webm=cp.execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=mono','-t','8','-c:a','libopus','-f','webm','pipe:1']).toString('base64');
const m4a=cp.execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=mono','-t','8','-c:a','aac','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']).toString('base64');
let n=0;const T=(name,ok)=>{assert.ok(ok,name);console.log('PASS',name);n++};
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
try{
const p=await b.newPage({viewport:{width:1024,height:740}});const errors=[];p.on('pageerror',e=>errors.push(e.message));
await p.route('https://local.test/**',async r=>{
 const url=new URL(r.request().url());let contentType='text/html',body;
 if(url.pathname==='/chat.js'){contentType='application/javascript';body=source;}else if(url.pathname==='/chat.css'){contentType='text/css';body=css;}else if(url.pathname==='/app.css'){contentType='text/css';body=appCss;}else if(url.pathname==='/fixture.js'){contentType='application/javascript';body=`
 window.reads=0;window.downloads=[];window.extra=false;
 const msg=(id,author,kind,path)=>({id,author_id:author,author_name:author,kind,file_path:path,file_name:path?.split('/').pop(),duration:8,created_at:'2026-12-27T00:00:00Z',text:kind==='text'?'Test':''});
 const msgs=[msg(1,'other','voice','4/other/a.webm'),msg(2,'me','voice','4/me/b.m4a'),msg(3,'other','voice','4/other/fail.webm'),msg(4,'me','text')];
 window.api={signedIn:true,user:{id:'me'},download:async(bucket,path)=>{downloads.push(path);if(path.includes('fail'))throw Error('403');return new Blob([Uint8Array.from(atob(path.endsWith('m4a')?'${m4a}':'${webm}'),x=>x.charCodeAt(0))],{type:path.endsWith('m4a')?'audio/mp4':'audio/webm'})},rpc:async(name,args)=>{if(name==='chat_list')return [{id:4,kind:'group',title:'Test',mine:true}];if(name==='chat_thread')return {kind:'group',title:'Test',members:['Me','Other'],can_write:true,msgs:args.p.after===0?msgs:extra?[msg(5,'other','text')]:[]};if(name==='chat_read_receipts')return [{id:2,read_count:reads,total:2},{id:4,read_count:reads,total:2}];if(name==='chat_sound_get')return false;if(name==='chat_presence')return [];if(name==='chat_presence_ping')return true;if(name==='chat_unread')return 0;throw Error(name)}};
 window.start=()=>adonaiChat(document.querySelector('main'),{Api:api,esc:v=>String(v??''),lang:'ru',route:()=> 'chat',count:()=>{},pasteKeys:()=>'',toast:()=>{},me:()=>api.user.id});start();`;
 }else{body='<html lang="ru"><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\'; media-src blob:"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/chat.css"></head><body><main></main><script src="/chat.js"></script><script src="/fixture.js"></script></body></html>';}
 await r.fulfill({status:200,contentType:contentType+'; charset=utf-8',body});
});await p.route('**/*',async r=>{if(r.request().url().startsWith('https://local.test/'))await r.fallback();else await r.abort()});
await p.goto('https://local.test/#/chat/4');const one=p.locator('[data-id="1"]'),two=p.locator('[data-id="2"]'),bad=p.locator('[data-id="3"]'),status=two.locator('.ch-receipt');
await status.waitFor();await p.waitForFunction(()=>document.querySelector('[data-id="2"] .ch-receipt').textContent.includes('Не прочитано'));
T('own message unread is explicit',await status.innerText()==='✓ Не прочитано');T('other author receipt hidden',await one.locator('.ch-receipt').count()===0);
T('no audio download before click',await p.evaluate(()=>downloads.length)===0);
await one.locator('button').click();await p.waitForFunction(()=>document.querySelector('[data-id="1"] audio').currentTime>0.15);
T('uncached old WebM plays from real blob',await one.locator('audio').evaluate(a=>a.currentTime>0&&!a.paused));
await p.evaluate(()=>{reads=1;extra=true});await p.waitForFunction(()=>document.querySelector('[data-id="5"]'));
T('incoming message does not restart playback',await one.locator('audio').evaluate(a=>!a.paused&&a.currentTime>1));
T('group partial receipt',await status.innerText()==='✓✓ Прочитано 1/2');
await one.locator('audio').evaluate(a=>a.pause());
await two.locator('button').click();await p.waitForFunction(()=>document.querySelector('[data-id="2"] audio').currentTime>0.15);
T('new MP4 plays from real blob',await two.locator('audio').evaluate(a=>a.currentTime>0&&!a.paused));
await bad.locator('button').click();await bad.locator('.ch-voice-error').waitFor();T('denied file shows honest retry and download control', (await bad.locator('.ch-voice-error').innerText()).includes('Не удалось')&&await bad.locator('button').isEnabled()&&await bad.locator('[data-file]').isVisible());
await p.evaluate(()=>{reads=2;extra=false});await p.waitForFunction(()=>document.querySelector('[data-id="2"] .ch-receipt').textContent==='✓✓ Прочитано');
T('read changes without new message',await status.innerText()==='✓✓ Прочитано');
await p.setViewportSize({width:390,height:844});T('mobile voice control remains in viewport',await one.locator('audio').evaluate(a=>{const r=a.getBoundingClientRect();return r.width>0&&r.right<=innerWidth}));
T('no runtime errors',errors.length===0);console.log(n+'/'+n+' PASS');
}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)});
