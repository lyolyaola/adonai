const {chromium}=require('playwright'),fs=require('fs'),assert=require('node:assert/strict'),path=require('path');
const root=path.resolve(__dirname,'../../..'),app=fs.readFileSync(path.join(root,'assets/app.js'),'utf8');
const row=app.slice(app.indexOf('    function row(e) {',app.indexOf('const Audit =')),app.indexOf('    const params =',app.indexOf('const Audit =')));
assert.ok(row.includes('adonaiReleaseAuthor')&&row.includes('Исходная запись сохранена'));
(async()=>{let b=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});try{
let p=await b.newPage();
await p.setContent('<main></main>');
await p.addScriptTag({path:path.join(root,'assets/release-authors.js')});
await p.addScriptTag({content:`const t=(s,p)=>p?s.replace('{v}',p.v):s,esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])), KYD=s=>s, ACTS={release:'Обновление сайта'},SEC={site:'Сайт'},KIND={},numOf=()=>'',what=()=>'',RL=[['changed','ch','Изменено']],Photos={ava:()=>''},open=1;
${row}
window.drawAuditRows=()=>document.querySelector('main').innerHTML=[{id:1,action:'release',section:'site',row_id:'v166',user_name:'Claude',at:'2026-12-27T02:32:58Z',new_data:{changed:['Контакты']}},{id:2,action:'release',section:'site',row_id:'v167',user_name:'Claude',at:'2026-12-27T02:34:59Z',new_data:{changed:['Акты']}},{id:3,action:'release',section:'site',row_id:'v999',user_name:'Автор не указан',at:'2026-12-27T04:32:58Z',new_data:{changed:['Без автора']}}].map(row).join('');drawAuditRows();`});
assert.equal(await p.locator('[data-ae="1"] .ar-who').innerText(),'Дот');console.log('PASS actual audit row: Dot');
assert.equal(await p.locator('[data-ae="2"] .ar-who').innerText(),'Claude');console.log('PASS actual audit row: Claude');
assert.equal(await p.locator('[data-ae="3"] .ar-who').innerText(),'Автор не указан');console.log('PASS actual audit row: unknown');
assert.ok((await p.locator('.ar-det').innerText()).includes('Исходная запись сохранена.'));console.log('PASS correction evidence shown without changing record');
console.log('4/4 PASS');}finally{await b.close()}})().catch(e=>{console.error(e);process.exit(1)});
