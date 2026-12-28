const assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
(async()=>{
 const handlers={}; const root={isConnected:true,innerHTML:"",setAttribute(){},removeAttribute(){},addEventListener(type,fn){handlers[type]=fn}};
 const main={replaceChildren(el){assert.equal(el,root)}};
 const window={};vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../assets/tax-news.js'),'utf8'),{window,document:{createElement:()=>root},URL,Intl,Date,Map,Promise});
 const n={id:"test",priority:"urgent",title:"<img src=x onerror=alert(1)>",act_number:"TEST",adopted_on:"2026-12-01",published_on:"2026-12-02",effective_on:"2027-01-01",previous_rule:"Было",new_rule:"Стало",affected:"ФОП и ТОВ",action_required:"Проверить ставки",action_due_on:"2027-01-01",source_url:"https://zakon.rada.gov.ua/laws/show/test",published_at:"2026-12-28T00:00:00Z"};
 const rows=[n,{...n,id:"test2",title:"bad link",source_url:"javascript:alert(1)"}],events=[];
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const Api={all:async(table,cols)=>{assert.equal(typeof cols,"string");return table.endsWith("news")?rows.slice():events.slice()},insert:async(table,payload)=>{assert.equal(table,"tax_legislation_actions");events.push({...payload,id:"event"+events.length,actor_name:"Test Accountant",created_at:new Date(Date.now()+events.length*1000).toISOString()});return [events.at(-1)]}};
 await window.adonaiTaxNews(main,{Api,esc,lang:"ru",toast:()=>{},active:()=>true});
 assert.equal((root.innerHTML.match(/<article/g)||[]).length,2);
 assert.ok(root.innerHTML.includes("&lt;img"));
 assert.ok(!root.innerHTML.includes("<img"));
 assert.equal((root.innerHTML.match(/Официальный документ/g)||[]).length,1);
 assert.ok(!root.innerHTML.includes('href="javascript:'));
 const filter=mode=>handlers.click({target:{closest:()=>({hasAttribute:()=>false,dataset:{tnFilter:mode}})}});
 async function submit(note){let button={disabled:false};const form={dataset:{tnForm:"test"},querySelector:x=>x==="textarea"?{value:note}:button};await handlers.submit({target:{closest:()=>form},preventDefault(){}})}
 await submit("Исполнено по всем компаниям");
 assert.equal(events[0].status,"done");assert.equal((root.innerHTML.match(/<article/g)||[]).length,1);
 filter("done");assert.ok(root.innerHTML.includes("Test Accountant"));
 await submit("Нужна повторная проверка");assert.equal(events[1].status,"reopened");
 filter("all");assert.equal((root.innerHTML.match(/<article/g)||[]).length,2);assert.ok(root.innerHTML.includes("История исполнения"));
 console.log("PASS: mocked data/render, link whitelist, escaping, status, filters, append-only history.");
})().catch(e=>{console.error(e);process.exit(1)});
