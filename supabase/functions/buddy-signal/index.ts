import { handle } from "./handler.js";
const env=(s:string)=>Deno.env.get(s)||"";
const rpc=async(fn:string,args:unknown)=>{
 const r=await fetch(env("SUPABASE_URL")+"/rest/v1/rpc/"+fn,{method:"POST",headers:{"Content-Type":"application/json",apikey:env("SUPABASE_SERVICE_ROLE_KEY"),Authorization:"Bearer "+env("SUPABASE_SERVICE_ROLE_KEY")},body:JSON.stringify(args)});
 if(!r.ok)throw Error("rpc_failed");const t=await r.text();return t?JSON.parse(t):null;
};
Deno.serve(async req=>{try{const [status,body]=await handle(req,{rpc,pass:env("DOT_SIGNAL_SMTP_PASS"),mail:env("DOT_SIGNAL_SMTP_HOST")?{host:env("DOT_SIGNAL_SMTP_HOST"),port:Number(env("DOT_SIGNAL_SMTP_PORT")||465)}:{}});return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}})}catch{return new Response('{"error":"failed"}',{status:500})}});
