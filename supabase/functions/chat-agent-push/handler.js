export async function handle(req,{rpc,send,keys,gone}){
 if(req.method!=="POST")return [405,{error:"method"}];
 let b;try{b=await req.json()}catch{return [400,{error:"invalid"}]}
 if(!b||typeof b.id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.id)||typeof b.token!=="string"||!/^[a-f0-9]{64}$/.test(b.token))return [401,{error:"no_access"}];
 const c=await rpc("agent_push_claim",{p_id:b.id,p_token:b.token});if(!c)return [401,{error:"no_access"}];
 let sent=0,failed=0;const finish=async(status)=>rpc("agent_push_result",{p_id:b.id,p_sent:sent,p_failed:failed,p_status:status});
 try{
  if(!Number.isInteger(Number(c.room))||Number(c.room)<=0||!Array.isArray(c.subs))throw Error("bad_target");
  if(!c.subs.length){await finish("no_targets");return [200,{sent,failed}]}
  const k=await keys();if(!k){await finish("no_keys");return [502,{error:"no_keys"}]}
  await Promise.all(c.subs.map(async s=>{
    try{await send({endpoint:s.endpoint,keys:s.keys},JSON.stringify({title:"Адонай",body:"Новое сообщение в чате",room:c.room,tag:"chat-"+c.room,silent:s.silent===true}),k);sent++}
    catch(e){failed++;if(e?.statusCode===404||e?.statusCode===410){try{await gone(s.endpoint)}catch{}}}
  }));
  await finish(failed ? (sent ? "partial" : "error") : "ok");return [200,{sent,failed}];
 }catch{await finish("error");return [502,{error:"delivery_failed"}]}
}
