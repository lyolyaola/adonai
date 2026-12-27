const {chromium}=require('playwright'), fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../..'); let n=0;
const T=(name,v)=>{assert.ok(v,name);console.log('PASS',name);n++};
(async()=>{ const b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});try{
 const p=await b.newPage({viewport:{width:390,height:844}}),errors=[];p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
 const app=fs.readFileSync(path.join(root,'assets/app.js'),'utf8');
 const ai=app.slice(app.indexOf('  const Ai = (() => {'),app.indexOf('    return { open, close, readInvoice, ask, about: ask4,')+0);
 const end=app.indexOf('\n  })();',app.indexOf('    return { open, close, readInvoice, ask, about: ask4,'));
 const source=app.slice(app.indexOf('  const Ai = (() => {'),end+8);
 await p.route('https://local.test/**',async r=>{
  const url=new URL(r.request().url());let body,type='text/html';
  if(['/chat.js','/message-actions.js','/app.css','/chat.css'].includes(url.pathname)){type=url.pathname.endsWith('.js')?'application/javascript':'text/css';body=fs.readFileSync(path.join(root,'assets',path.basename(url.pathname)));}
  else if(url.pathname==='/fixture.js'){type='application/javascript';body=`
    window.posts=[];window.pushes=[];window.toasts=[];window.copied=null;window.failSend=false;
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async(s)=>{if(window.failCopy)throw Error('no');window.copied=s;}}});
    const rooms=[{id:4,kind:'group',title:'Штаб',mine:true,silent:false},{id:5,kind:'direct',title:'Лена',mine:true,silent:true},{id:6,kind:'group',title:'Чужой чат',mine:false,silent:false}];
    const msg={id:77,kind:'text',created_at:'2026-12-27T09:00:00Z',author_id:'other',author_name:'Тест',text:'Текст сотрудника <img src=x>'};
    const Api=window.api={signedIn:true,user:{id:'me'},rpc:async(n,a)=>{if(n==='chat_list')return structuredClone(rooms);if(n==='chat_thread')return {...rooms.find(r=>r.id===a.p.room),can_write:true,members:['Me','Other'],msgs:[msg]};if(n==='chat_send'){posts.push(a.p);if(window.failSend)throw Error('net');return {id:88,room_id:a.p.room,kind:'text',text:a.p.text,created_at:'2026-12-27T09:01:00Z',author_id:'me',author_name:'Me'}};if(n==='chat_sound_get')return false;if(n==='chat_presence_ping')return true;if(['chat_people','chat_faces','chat_presence','chat_read_receipts'].includes(n))return [];if(n==='chat_unread')return 0;throw Error(n)},fn:async(n,a)=>{pushes.push([n,a]);return {}}};
    const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const $=(s,el=document)=>el.querySelector(s),t=s=>s,L={lang:'ru'},I=new Proxy({},{get:()=>'<svg></svg>'}), aiErr=()=>'',aiExt=()=>'',aiInp=()=>'',pasteKeys=()=>'',speechLang=()=> 'ru',toast=s=>toasts.push(s);
    window.adonaiAiVoice=()=>({drop(){},toggle(){}});window.adonaiAiPics=()=>({paint(){},wire(){},clear(){},count(){return 0}});
    localStorage.setItem('adonai.ai.chat.me',JSON.stringify([{role:'user',text:'Вопрос теста'},{role:'assistant',text:'Ответ теста <script>no</script>\\nСтрока вторая'}]));
    ${source}
    window.openAi=()=>Ai.open();window.closeAi=()=>Ai.close();
    window.openChat=()=>adonaiChat(document.querySelector('main'),{Api,esc,lang:'ru',route:()=> 'chat',count:()=>{},toast,pasteKeys,me:()=>Api.user.id});
  `;}
  else body=`<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'self';script-src 'self';style-src 'self';img-src 'self' data: blob:"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/chat.css"></head><body><main></main><script src="/message-actions.js"></script><script src="/chat.js"></script><script src="/fixture.js"></script></body></html>`;
  await r.fulfill({status:200,contentType:type+'; charset=utf-8',body});
 });
 await p.goto('https://local.test/#/chat/4'); await p.evaluate(()=>openAi());
 await p.locator('.ai-msg .msg-actions-btn').last().click();
 T('assistant bubble menu visible',await p.locator('dialog[open]').isVisible());
 await p.getByRole('button',{name:'Скопировать',exact:true}).click();
 T('copy exact text no markup execution',await p.evaluate(()=>copied)==='Ответ теста <script>no</script>\nСтрока вторая');
 await p.locator('.ai-msg .msg-actions-btn').last().click();await p.getByRole('button',{name:'Переслать текст',exact:true}).click();
 await p.locator('dialog select').waitFor();
 T('only member rooms and no default recipient',await p.locator('dialog option').count()===3&&await p.locator('dialog select').inputValue()==='');
 T('no server send before explicit action',await p.evaluate(()=>posts.length===0));
 await p.locator('dialog select').selectOption('5');await p.getByRole('button',{name:'Переслать',exact:true}).click();await p.locator('dialog').waitFor({state:'detached'});
 T('explicitly sends only text to selected room',await p.evaluate(()=>posts.length===1&&posts[0].room===5&&posts[0].kind==='text'&&posts[0].text.includes('Ответ теста')&&!posts[0].text.includes('Вопрос теста')));
 await p.locator('.ai-msg .msg-actions-btn').first().click();await p.getByRole('button',{name:'Ответить с цитатой',exact:true}).click();
 T('quoted reply drafts without sending',await p.locator('#aiIn').inputValue()==='> Вопрос теста\n\n'&&await p.evaluate(()=>posts.length===1));
 await p.evaluate(()=>{window.failCopy=true});await p.locator('.ai-msg .msg-actions-btn').last().click();await p.getByRole('button',{name:'Скопировать',exact:true}).click();
 T('clipboard failure offers manual text',await p.locator('dialog textarea').inputValue()==='Ответ теста <script>no</script>\nСтрока вторая');
 await p.locator('dialog').getByRole('button',{name:'Закрыть',exact:true}).click();
 await p.evaluate(()=>{closeAi();openChat()});await p.locator('#chIn').waitFor();
 await p.locator('[data-msg-actions="77"]').click();await p.getByRole('button',{name:'Ответить с цитатой',exact:true}).click();
 T('regular chat has same actions and draft',await p.locator('#chIn').inputValue()==='> Текст сотрудника <img src=x>\n\n');
 await p.locator('[data-msg-actions="77"]').click();await p.getByRole('button',{name:'Переслать текст',exact:true}).click();await p.locator('dialog select').selectOption('5');
 T('dialog fits phone',await p.locator('dialog').evaluate(e=>e.getBoundingClientRect().left>=0&&e.getBoundingClientRect().right<=innerWidth));
 await p.evaluate(()=>api.user={id:'another'});await p.getByRole('button',{name:'Переслать',exact:true}).click();
 T('account switch blocks draft forwarding',await p.evaluate(()=>posts.length===1));
 await p.locator('dialog').waitFor({state:'detached'});await p.evaluate(()=>{api.user={id:'me'};window.failSend=true});
 await p.locator('[data-msg-actions="77"]').click();await p.getByRole('button',{name:'Переслать текст',exact:true}).click();await p.locator('dialog select').selectOption('5');await p.getByRole('button',{name:'Переслать',exact:true}).click();await p.locator('dialog .msg-actions-status').getByText('Отправка не подтверждена.',{exact:false}).waitFor();
 T('failure is not reported as sent and repeat disabled',await p.getByRole('button',{name:'Переслать',exact:true}).isDisabled()&&await p.evaluate(()=>posts.length===2));
 T('no browser runtime error',errors.length===0);console.log(n+'/'+n+' PASS');
}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)});
