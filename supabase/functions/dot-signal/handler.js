import { smtp } from "./smtp.js";
export async function handle(req,{rpc,pass,mail={},makeSMTP=smtp}){
 if(req.method!=="POST")return [405,{error:"method"}];
 let b;try{b=await req.json()}catch{return [400,{error:"invalid"}]}
 if(!b||typeof b.id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.id)||typeof b.token!=="string"||!/^[a-f0-9]{64}$/.test(b.token))return [401,{error:"no_access"}];
 const c=await rpc("dot_signal_claim",{p_id:b.id,p_token:b.token});
 if(!c)return [401,{error:"no_access"}];
 let s;
 try{
   if(!pass||!c.sender||!c.recipient||!c.site)throw Error("not_configured");
   s=makeSMTP({...mail,user:c.sender,pass,site:c.site,name:"Адонай"});
   await s.open();
   await s.send({to:c.recipient,key:"dot-signal-"+b.id,subject:"ADONAI-DOT-WAKE-V1",text:"Adonai notification",html:"<p>Adonai notification</p>"});
   await rpc("dot_signal_result",{p_id:b.id,p_ok:true,p_code:null});
   return [200,{ok:true}];
 }catch(e){
   await rpc("dot_signal_result",{p_id:b.id,p_ok:false,p_code:typeof e?.code==="string"?e.code:"failed"});
   return [502,{error:"delivery_failed"}];
 }finally{if(s)s.close()}
}
