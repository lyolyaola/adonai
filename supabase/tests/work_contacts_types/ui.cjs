const {chromium}=require('playwright');
const fs=require('fs'),assert=require('node:assert/strict'),path=require('path');
const root=path.resolve(__dirname,'../../..');let n=0;
const T=(name,x)=>{assert.ok(x,name);console.log('PASS',name);n++};
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try{const p=await browser.newPage({viewport:{width:390,height:844}});let errors=[];p.on('pageerror',e=>errors.push(e.message));
await p.route('https://local.test/**',async r=>{const u=new URL(r.request().url());let body,contentType;
if(u.pathname==='/work-contacts.js'){body=fs.readFileSync(root+'/assets/work-contacts.js','utf8');contentType='application/javascript'}
else if(u.pathname==='/app.css'){body=fs.readFileSync(root+'/assets/app.css','utf8');contentType='text/css'}
else if(u.pathname==='/fixture.js'){contentType='application/javascript';body=`window.fails=false;window.cur='contacts';window.lang='ru';window.owner=true;window.saved=null;window.ren=()=>adonaiWorkContacts(document.querySelector('main'),{lang,route:()=>cur,Api:{rpc:async (name,args)=>{if(fails)throw Error('offline');if(name==='work_contacts_personal_set'){saved=args;return true}if(name!=='work_contacts_list_v2')throw Error('offline');return [{name:'Worker A',department:'Plant',responsibility:'Receipts',email:'plant@example.test',email_shared:true,phone:'+380501234567',phone_verified:false,...(owner?{contact_id:1,personal_email:'personal@example.test',personal_phone:null}:{})},{name:'Cash desk',department:'Office',responsibility:'Cash',email:'office@example.test',phone:null},{name:'<img src=x onerror=alert(1)>',department:'Plant',responsibility:'text',email:'bad:name',phone:'javascript:bad'}]}}});ren()`}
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
await p.evaluate(async()=>{lang='ru';await ren()});T('explicit shared mail label',await p.locator('.wc-entry').getByRole('img',{name:'Общая рабочая почта',exact:true}).count()===1);
T('unconfirmed phone type stays marked',await p.locator('.wc-entry').getByRole('img',{name:'Телефон (тип не уточнён)',exact:true}).count()===1);
T('legend explains both marks',await p.locator('.wc-legend').getByText('рабочий или личный телефон, не уточнено').count()===1&&await p.locator('.wc-legend').getByText('почта всего отдела').count()===1);
const tall=()=>p.evaluate(()=>Math.max(...[...document.querySelectorAll('.wc-entry')].map(x=>x.getBoundingClientRect().height)));
T('phone row stays short (was over 200 px)',await tall()<=90);
await p.setViewportSize({width:1180,height:800});
await p.evaluate(async()=>{owner=false;await ren()});T('staff row is one narrow line',await tall()<=44);
await p.evaluate(async()=>{owner=true;await ren()});T('owner row with personal data stays narrow',await tall()<=60);
T('phone column is aligned',await p.evaluate(()=>new Set([...document.querySelectorAll('.wc-phone')].map(x=>Math.round(x.getBoundingClientRect().left))).size===1));
T('empty personal fields take no space',await p.getByText(/^Не указан/).count()===0);
for(const w of [320,390,768,1021,1180,1440]){await p.setViewportSize({width:w,height:800});await p.locator('.wc-edit').first().click();
T('no overflow with the form open at '+w,await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.wc-box')].every(x=>x.scrollWidth<=x.clientWidth)));await p.getByRole('button',{name:'Отмена',exact:true}).click();}
await p.setViewportSize({width:390,height:844});
T('owner sees private email field',await p.getByText('personal@example.test',{exact:true}).count()===1);
await p.getByRole('button',{name:'Уточнить',exact:true}).click();
await p.getByRole('textbox',{name:'Личная почта',exact:true}).fill('updated@example.test');
await p.getByRole('textbox',{name:'Личный телефон',exact:true}).fill('+380509876543');
await p.getByRole('button',{name:'Сохранить',exact:true}).click();await p.getByText('updated@example.test',{exact:true}).waitFor();
T('owner save calls personal RPC',await p.evaluate(()=>saved.p_email==='updated@example.test'&&saved.p_phone==='+380509876543'&&saved.p_id===1));
await p.evaluate(async()=>{owner=false;await ren()});
T('staff sees no personal fields or edit',await p.locator('.wc-private').count()===0&&await p.getByRole('button',{name:'Уточнить',exact:true}).count()===0);
T('no page errors',errors.length===0);console.log(n+'/'+n+' PASS');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)})
