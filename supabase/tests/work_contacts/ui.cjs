const {chromium}=require('playwright');
const fs=require('fs'),assert=require('node:assert/strict'),path=require('path');
const root=path.resolve(__dirname,'../../..');let n=0;
const T=(name,x)=>{assert.ok(x,name);console.log('PASS',name);n++};
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try{const p=await browser.newPage({viewport:{width:390,height:844}});let errors=[];p.on('pageerror',e=>errors.push(e.message));
await p.route('https://local.test/**',async r=>{const u=new URL(r.request().url());let body,contentType;
if(u.pathname==='/work-contacts.js'){body=fs.readFileSync(root+'/assets/work-contacts.js','utf8');contentType='application/javascript'}
else if(u.pathname==='/app.css'){body=fs.readFileSync(root+'/assets/app.css','utf8');contentType='text/css'}
else if(u.pathname==='/fixture.js'){contentType='application/javascript';body=`window.fails=false;window.cur='contacts';window.lang='ru';window.ren=()=>adonaiWorkContacts(document.querySelector('main'),{lang,route:()=>cur,Api:{rpc:async name=>{if(name!=='work_contacts_list_v2'||fails)throw Error('offline');return [{name:'Worker A',department:'Plant',responsibility:'Receipts',email:'plant@example.test',phone:'+380501234567'},{name:'Cash desk',department:'Office',responsibility:'Cash',email:'office@example.test',phone:null},{name:'<img src=x onerror=alert(1)>',department:'Plant',responsibility:'text',email:'bad:name',phone:'javascript:bad'}]}}});ren()`}
else{contentType='text/html';body='<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main class="main"></main><script src="/work-contacts.js"></script><script src="/fixture.js"></script></body></html>'}
await r.fulfill({status:200,contentType:contentType+'; charset=utf-8',body});});
await p.goto('https://local.test/');await p.locator('.wc-entry').first().waitFor();
T('three contact cards render',await p.locator('.wc-entry').count()===3);
T('telephone hyperlink correct',await p.locator('a[href="tel:+380501234567"]').count()===1);
T('email hyperlink correct',await p.locator('a[href="mailto:plant@example.test"]').count()===1);
T('no injection from contact name or invalid links',await p.locator('main img').count()===0&&await p.locator('main a[href^="javascript:"]').count()===0&&await p.locator('main a').count()===3);
await p.locator('input[type=search]').fill('501 234');T('formatted number search',await p.locator('.wc-entry').count()===1);
await p.locator('input[type=search]').fill('Office');T('department search',await p.locator('.wc-entry').count()===1);
await p.locator('input[type=search]').fill('none');await p.getByText('Контакты не найдены',{exact:true}).waitFor();T('empty search state',await p.locator('.wc-entry').count()===0);
await p.locator('input[type=search]').fill('');
T('mobile layout has no horizontal overflow',await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
await p.evaluate(async()=>{fails=true;await ren()});T('failure is not empty success',await p.getByText('Не удалось загрузить контакты. Обновите страницу.').count()===1);
await p.evaluate(async()=>{fails=false;lang='uk';await ren()});T('Ukrainian header',await p.getByText('Робочі контакти').count()===1);
T('no page errors',errors.length===0);console.log(n+'/'+n+' PASS');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)})
