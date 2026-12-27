import {createClient} from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import {handle} from "./handler.js";
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
const rpc=async(name:string,args:unknown)=>{const {data,error}=await db.rpc(name,args);if(error)throw Error("rpc_failed");return data;};
const keys=async()=>{const {data}=await db.rpc("chat_vapid_get");return data?.public&&data?.private?data:null;};
const send=(s:{endpoint:string;keys:{p256dh:string;auth:string}},p:string,k:{public:string;private:string})=>webpush.sendNotification(s,p,{TTL:86400,urgency:"high",vapidDetails:{subject:"https://lyolyaola.github.io/adonai/",publicKey:k.public,privateKey:k.private}});
Deno.serve(async req=>{try{const [status,body]=await handle(req,{rpc,keys,send,gone:(endpoint:string)=>rpc("chat_push_gone",{p_endpoint:endpoint})});return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}})}catch{return new Response('{"error":"failed"}',{status:500})}})
