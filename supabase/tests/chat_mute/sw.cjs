const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
let handlers={},notifications=[];
const self={addEventListener:(name,cb)=>handlers[name]=cb,registration:{showNotification:async(title,options)=>{notifications.push({title,options})}},clients:{}};
vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../../sw.js'),'utf8'),{self,URL,Number,String});
const push=payload=>{let p;handlers.push({data:{json:()=>payload},waitUntil:v=>p=v});return p};
(async()=>{await push({title:'Muted',body:'Test',room:4,silent:true});await push({title:'Normal',body:'Test',room:5,silent:false});await push({title:'Security',url:'#/security'});assert.equal(notifications[0].options.silent,true);assert.equal(notifications[0].options.renotify,false);assert.equal(notifications[1].options.silent,false);assert.equal(notifications[1].options.renotify,true);assert.equal(notifications[2].options.silent,false);assert.equal(notifications[2].options.data.page,'security');console.log('PASS 6/6 service-worker notification checks');})().catch(e=>{console.error(e);process.exit(1)})
