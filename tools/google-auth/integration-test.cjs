const { chromium }=require('playwright');
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const ROOT=path.resolve(__dirname,'../..');
const BASE='http://127.0.0.1:8765/adonai/', URLQA='https://qa.example.test';
const uid='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',email='qa@example.test';
const now=Math.floor(Date.now()/1000), b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const token=[b64({alg:'HS256',typ:'JWT'}),b64({sub:uid,exp:now+3600,iat:now,role:'authenticated',aud:'authenticated'}),'mock-signature'].join('.');
const user={id:uid,email,email_confirmed_at:'2026-01-01T00:00:00Z',aud:'authenticated',role:'authenticated',identities:[{provider:'google',user_id:uid}]};
const sess={access_token:token,refresh_token:'synthetic-refresh',expires_in:3600,expires_at:now+3600,token_type:'bearer',user,provider_token:'must-not-persist'};
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.json':'application/json','.png':'image/png','.webmanifest':'application/manifest+json'};
async function setup(browser,opts={}){
 const ctx=await browser.newContext({locale:'ru-RU',viewport:opts.mobile?{width:390,height:844}:{width:1280,height:900}});
 const page=await ctx.newPage();page.on('pageerror',e=>console.log('PAGEERR',e.message));page.on('requestfailed',r=>{let u=new URL(r.url());if(u.hostname.endsWith('example.test')||u.hostname==='127.0.0.1')console.log('REQFAIL',u.origin,u.pathname,r.failure()?.errorText)});const hits={real:0,authorize:0,exchange:0,password:0,devices:0,access:0,logout:0,otp:0};
 let state=opts;
 await ctx.route('**/*',async route=>{
  const u=new URL(route.request().url()),p=u.pathname;
  const json=body=>route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(body)});
  if(u.origin==='http://127.0.0.1:8765'){
   let name=p.replace(/^\/adonai\//,'');if(!name)name='index.html';
   const file=path.resolve(ROOT,name);if(!file.startsWith(ROOT+'/')||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:''});
   let body=fs.readFileSync(file);
   if(name==='index.html')body=body.toString().replace('https://vfsjrwdxrcvdwgfvktla.supabase.co',URLQA);
   if(name==='assets/config.js')body='window.ADONAI_CONFIG='+JSON.stringify({supabaseUrl:URLQA,supabaseKey:'synthetic-public-key',googleAuth:opts.enabled!==false,googlePilot:opts.pilot===true,googleRedirect:BASE,modules:[]});
   return route.fulfill({status:200,contentType:mime[path.extname(file)]||'application/octet-stream',body});
  }
  if(u.origin===URLQA){
   if(route.request().method()==='OPTIONS')return route.fulfill({status:200,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'},body:''});
   if(p==='/auth/v1/authorize'){hits.authorize++;assert.equal(u.searchParams.get('provider'),'google');assert.ok(u.searchParams.get('code_challenge'));return route.fulfill({status:200,contentType:'text/html',body:'<script>location.replace('+JSON.stringify(BASE+(state.cancel?'?error=access_denied':'?code=synthetic-code'))+')</script>'});}
   if(p==='/auth/v1/token'){const g=u.searchParams.get('grant_type');if(g==='pkce'){hits.exchange++;const body=route.request().postDataJSON();assert.equal(body.auth_code,'synthetic-code');assert.ok(body.code_verifier);return json(sess);}if(g==='password'){hits.password++;return json(sess);}if(g==='refresh_token')return json(sess);}
   if(p==='/auth/v1/user')return json(state.invalidIdentity?{...user,email_confirmed_at:null}:user);
   if(p==='/auth/v1/logout'){hits.logout++;return json({});}
   if(p==='/auth/v1/otp'){hits.otp++;return json({});}
   if(p==='/rest/v1/rpc/security_device_state'){hits.devices++;return json(state.pending?{required:false,trusted:true}:{required:true,trusted:false,email});}
   if(p==='/rest/v1/rpc/app_my_access'){hits.access++;return json(null);}
   if(p.startsWith('/rest/v1/'))return json([]);
   return json({});
  }
  if(u.hostname.endsWith('supabase.co'))hits.real++;
  return route.abort();
 });
 if(opts.concurrent) await page.addInitScript(({uid,email,token,now})=>{if(location.search.includes('code=synthetic-code')) localStorage.setItem('adonai.session.v1',JSON.stringify({access_token:token,refresh_token:'old-current',expires_at:now+3600,user:{id:uid,email}}))},{uid:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',email:'old@example.test',token,now});
 await page.goto(BASE+ (opts.query||''));await page.waitForLoadState('domcontentloaded');
 return {ctx,page,hits};
}
(async()=>{
 let n=0;const ok=(s,v)=>{assert.ok(v,s);console.log('PASS',s);n++};
 const sp=(await import('@sparticuz/chromium')).default; const browser=await chromium.launch({executablePath:await sp.executablePath(),args:sp.args,headless:true});
 try{
  {const {page,ctx,hits}=await setup(browser,{enabled:false});await page.locator('#loginBtn').waitFor();ok('disabled feature preserves normal login',await page.locator('#googleLoginBtn').count()===0);await page.locator('#email').fill(email); await page.locator('#password').fill('synthetic');await page.locator('#loginBtn').click();await page.locator('#codeForm').waitFor();ok('password flow still requires device code',hits.password===1&&hits.devices===1);ok('no production Supabase requests',hits.real===0);await ctx.close();}
  {const {page,ctx,hits}=await setup(browser,{mobile:true});await page.locator('#googleLoginBtn').waitFor();ok('Google and password buttons visible on mobile',(await page.locator('#googleLoginBtn').isVisible())&&(await page.locator('#loginBtn').isVisible()));await page.locator('#googleLoginBtn').click();try{await page.locator('#codeForm').waitFor({timeout:15000})}catch(e){console.log('DEBUG',hits,new URL(page.url()).origin,new URL(page.url()).protocol,new URL(page.url()).pathname,(await page.locator('body').innerText()).slice(0,500));throw e}ok('actual SDK PKCE exchange reaches existing device gate',hits.authorize===1&&hits.exchange===1&&hits.devices===1);ok('access not requested before device confirmation',hits.access===0);const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('adonai.session.v1')));ok('legacy session receives same synthetic UID',saved.user.id===uid);ok('provider token not retained',!('provider_token' in saved));ok('callback code scrubbed',!new URL(page.url()).searchParams.has('code'));ok('no production requests',hits.real===0);await ctx.close();}
  {const {page,ctx,hits}=await setup(browser,{pending:true});await page.locator('#googleLoginBtn').waitFor();await page.locator('#googleLoginBtn').click();await page.getByText('Заявка на рассмотрении',{exact:true}).waitFor({timeout:15000});ok('server role gate still queried for authenticated Google user',hits.access===1);ok('no working data requests to real project',hits.real===0);await ctx.close();}
  {const {page,ctx,hits}=await setup(browser,{cancel:true});await page.locator('#googleLoginBtn').waitFor();await page.locator('#googleLoginBtn').click();await page.waitForFunction(()=>document.body.innerText.includes('Не получилось войти через Google'));ok('cancellation leaves password login available',await page.locator('#loginBtn').isVisible());ok('cancellation never exchanges code',hits.exchange===0);await ctx.close();}
  {const {page,ctx,hits}=await setup(browser,{invalidIdentity:true});await page.locator('#googleLoginBtn').waitFor();await page.locator('#googleLoginBtn').click();await page.waitForFunction(()=>document.body.innerText.includes('Не получилось войти через Google'));ok('unverified email fails closed',!(await page.evaluate(()=>localStorage.getItem('adonai.session.v1'))));ok('unverified identity does not reach device/role gates',hits.devices===0&&hits.access===0);await ctx.close();}
  {const {page,ctx,hits}=await setup(browser,{query:'?code=unrequested'});await page.locator('#loginBtn').waitFor();ok('unrequested callback is not exchanged',hits.exchange===0);ok('unrequested code scrubbed',!new URL(page.url()).searchParams.has('code'));await ctx.close();}
  {const {page,ctx,hits}=await setup(browser,{query:'#access_token='+encodeURIComponent(token)+'&refresh_token=synthetic-recovery&expires_in=3600&type=recovery'});await page.waitForFunction(()=>window.Api?.recovery===true,{},{timeout:15000});ok('legacy password recovery remains active',await page.evaluate(()=>window.Api.recovery&&window.Api.signedIn));ok('recovery never invokes OAuth exchange',hits.exchange===0);await ctx.close();}
  {const {page,ctx,hits}=await setup(browser,{concurrent:true});await page.locator('#googleLoginBtn').waitFor();await page.locator('#googleLoginBtn').click();await page.locator('#codeForm').waitFor({timeout:15000});const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('adonai.session.v1')));ok('later session from another tab is preserved',saved.user.email==='old@example.test'&&saved.refresh_token==='old-current');ok('only unused OAuth session is closed',hits.logout===1);await ctx.close();}
  {const {page,ctx}=await setup(browser,{pilot:true});await page.locator('#loginBtn').waitFor();ok('pilot button hidden on ordinary login URL',await page.locator('#googleLoginBtn').count()===0);await ctx.close();}
  {const {page,ctx,hits}=await setup(browser,{pilot:true,query:'?google-pilot=1'});await page.locator('#googleLoginBtn').waitFor();await page.locator('#googleLoginBtn').click();await page.locator('#codeForm').waitFor({timeout:15000});ok('pilot link returns to canonical callback and normal device gate',hits.exchange===1&&hits.devices===1);await ctx.close();}
  console.log(n+' integration checks PASS');
 }finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exit(1)});
