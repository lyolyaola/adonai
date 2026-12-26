const {chromium}=require('playwright'),fs=require('fs'),assert=require('node:assert/strict'),path=require('path');
const root=path.resolve(__dirname,'../../..'), source=fs.readFileSync(path.join(root,'assets/chat.js'),'utf8'),css=fs.readFileSync(path.join(root,'assets/chat.css'),'utf8');
let n=0;const T=(name,ok)=>{assert.ok(ok,name);console.log('PASS',name);n++};
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/tmp/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
try{
const p=await b.newPage({viewport:{width:1024,height:740}});let errors=[];
p.on('pageerror',e=>errors.push(e.message));
await p.route('https://local.test/**',async r=>{
 const url=new URL(r.request().url());let contentType='text/html',body;
 if(url.pathname==='/chat.js'){contentType='application/javascript';body=source;}else if(url.pathname==='/chat.css'){contentType='text/css';body=css;}else if(url.pathname==='/fixture.js'){contentType='application/javascript';body=`
 window.calls=[];window.total=7;window.fail=false;window.api={signedIn:true,user:{id:'fake-one'},rpc:async(name)=>{calls.push(name);if(name==='chat_presence_ping')return true;if(name==='chat_unread'){if(fail)throw Error('offline');return total;}throw Error('unexpected');}};
 window.refresh=()=>adonaiChatUnread(api);refresh();`;}else{body='<html lang="ru"><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; style-src \'self\'"><link rel="stylesheet" href="/chat.css"></head><body><div id="root"><a data-nav="chat" href="#/chat">Чат</a><main>Тест</main></div><script src="/chat.js"></script><script src="/fixture.js"></script></body></html>';}
 await r.fulfill({status:200,contentType:contentType+'; charset=utf-8',body});
});await p.route('**/*',async r=>{if(r.request().url().startsWith('https://local.test/'))await r.fallback();else await r.abort()});
await p.goto('https://local.test/#/home');
const btn=p.locator('#chFloat'),badge=btn.locator('.ch-float-badge');
await btn.waitFor();
T('real unread value appears',await badge.innerText()==='7');
T('only one existing unread RPC',await p.evaluate(()=>calls.filter(x=>x==='chat_unread').length)===1);
const old=await btn.boundingBox();
await p.mouse.move(old.x+26,old.y+26);await p.mouse.down();await p.mouse.move(190,160,{steps:8});await p.mouse.up();
let moved=await btn.boundingBox();
T('mouse drag moves icon without opening chat',Math.abs(moved.x-old.x)>100&&(await p.evaluate(()=>location.hash))==='#/home');
await p.reload();await btn.waitFor();let saved=await btn.boundingBox();
T('position persists on page reload',Math.abs(saved.x-moved.x)<3&&Math.abs(saved.y-moved.y)<3);
await p.evaluate(async()=>{total=104;await refresh()});
T('large unread count has visible 99+ and exact accessible 104',await badge.innerText()==='99+'&&(await btn.getAttribute('aria-label')).includes('104'));
await p.evaluate(async()=>{total=0;await refresh()});
T('zero clears badge',!(await badge.isVisible()));
await p.evaluate(async()=>{fail=true;await refresh()});
T('failed count is not presented as verified zero',(await btn.getAttribute('aria-label')).includes('недоступен'));
await p.evaluate(async()=>{fail=false;total=3;await refresh()});
await btn.focus();const pre=await btn.boundingBox();await p.keyboard.press('ArrowRight');const post=await btn.boundingBox();
T('keyboard reposition works',post.x>pre.x);
await btn.click();await btn.waitFor({state:'hidden'});T('tap opens chat and launcher does not obscure chat',await p.evaluate(()=>location.hash)==='#/chat'&&!(await btn.isVisible()));
await p.evaluate(()=>location.hash='#/home');await btn.waitFor();
T('launcher returns on another page',await btn.isVisible());
await p.setViewportSize({width:390,height:844});const small=await btn.boundingBox();
T('small viewport bounds',small.x>=0&&small.y>=0&&small.x+small.width<=390&&small.y+small.height<=844);
await p.mouse.move(small.x+25,small.y+25);await p.mouse.down();await p.mouse.move(376,820,{steps:8});await p.mouse.up();const near=await btn.boundingBox();
T('drag clamped inside phone viewport',near.x+near.width<=390&&near.y+near.height<=844);
await p.evaluate(async()=>{document.querySelector('a[data-nav="chat"]').remove();await refresh()});
T('no chat permission/menu, no launcher',await btn.count()===0);
await p.evaluate(async()=>{document.getElementById('root').innerHTML='<a data-nav="chat" href="#/chat">Чат</a>';api.signedIn=false;await refresh()});
T('signed-out user has no launcher',await btn.count()===0);
T('no runtime errors',errors.length===0);
console.log(n+'/'+n+' PASS - isolated Chromium with mocked unread RPC and live pointer input');
}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)});
