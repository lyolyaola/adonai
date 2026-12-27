/* Separate pilot controls, visible only after the server confirms the linked active member. No global polling. */
(function(){
 window.adonaiBuddySetup=async function(ctx,id,head,isCurrent,tr){
   const rpc=(name,args={})=>ctx.Api.rpc(name,args);
   let status;try{status=await rpc("buddy_status",{p_room:id})}catch(_){return}
   if(!isCurrent()||!head.isConnected||status?.eligible!==true)return;
   const el=(tag,cls,text)=>{
     const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;
   };
   const control=el("button","btn ghost ch-buddy-btn","Дружок");
   control.type="button";control.setAttribute("aria-expanded","false");
   const panel=el("section","ch-buddy-panel");panel.hidden=true;
   const title=el("strong","",tr("Личный помощник Дружок","Особистий помічник Дружок","Personal assistant Buddy"));
   const note=el("p","ch-buddy-note");note.setAttribute("role","status");
   const row=el("div","ch-buddy-actions");
   const consent=el("button","btn ghost");const receive=el("button","btn ghost",tr("Получить обращения","Отримати звернення","Get requests"));
   consent.type=receive.type="button";row.append(consent,receive);
   const mentionHint=head.parentElement?.querySelector("#chMentionHint");
   const messages=el("div","ch-buddy-requests");panel.append(title,note,row,messages);
   head.append(control);head.after(panel);
   let busy=false, op=0;
   const alive=()=>isCurrent()&&head.isConnected&&panel.isConnected;
   const clear=()=>messages.replaceChildren();
   const draw=()=>{
     const allowed=status?.eligible===true, accepted=status?.consented===true, enabled=status?.enabled===true;
     control.hidden=!allowed; if(!allowed){panel.hidden=true;clear();return}
     consent.textContent=accepted?tr("Отключить Дружка","Відключити Дружка","Disconnect Buddy"):tr("Разрешить подключение","Дозволити підключення","Authorize connection");
     consent.disabled=busy;receive.disabled=busy||!enabled;
     if(mentionHint)mentionHint.textContent=enabled?tr("Напишите @Дружок и вопрос.","Напишіть @Дружок і запитання.","Type @Дружок and a question."):tr("Для обращения к Дружку сначала нажмите кнопку «Дружок» вверху.","Щоб звернутися до Дружка, спочатку натисніть кнопку «Дружок» вгорі.","To connect Buddy, first press the Buddy button above.");
     note.textContent=enabled?tr("Подключён. Только обращения @Дружок в этой группе.","Підключено. Лише звернення @Дружок у цій групі.","Connected. Only @Buddy requests in this group."):accepted?tr("Разрешение сохранено. Ожидает включения.","Дозвіл збережено. Очікує ввімкнення.","Authorized; waiting for activation."):tr("Включать только с разрешения владельца учётной записи. Дружок будет видеть только адресованные ему сообщения этой группы.","Вмикати лише з дозволу власника облікового запису. Дружок бачитиме лише адресовані йому повідомлення цієї групи.","Authorize only with the account owner's permission. Buddy will see only requests addressed to it in this group.");
   };
   const refreshStatus=async()=>{
     const token=++op;let next;
     try{next=await rpc("buddy_status",{p_room:id})}catch(_){next={eligible:false}}
     if(!alive()||token!==op)return false;status=next;draw();return status?.eligible===true;
   };
   control.onclick=async()=>{
     if(!alive())return;
     panel.hidden=!panel.hidden;control.setAttribute("aria-expanded",String(!panel.hidden));
     if(!panel.hidden)await refreshStatus();else{++op;clear()}
   };
   consent.onclick=async()=>{
     if(!alive()||busy)return;
     const allow=status?.consented!==true;
     if(allow&&!confirm(tr("Подтверждаете, что владелец учётной записи разрешил подключить личного Дружка к этой группе?","Підтверджуєте, що власник облікового запису дозволив підключити особистого Дружка до цієї групи?","Confirm that the account owner authorizes connecting personal Buddy to this group.")))return;
     busy=true;draw();clear();
     try{await rpc("buddy_consent",{p_confirm:allow});await refreshStatus()}catch(_){if(alive())ctx.toast(tr("Не удалось изменить подключение","Не вдалося змінити підключення","Could not change connection"))}
     finally{busy=false;if(alive())draw()}
   };
   const get=async()=>{
     if(!alive()||busy)return;
     busy=true;draw();clear();let list;
     try{
       if(!await refreshStatus()||status?.enabled!==true)return;
       const token=++op;list=await rpc("buddy_pending",{});
       if(!alive()||token!==op||panel.hidden)return;
       if(!Array.isArray(list))throw Error("bad_list");
       if(!list.length)messages.append(el("p","",tr("Новых обращений нет","Нових звернень немає","No new requests")));
       for(const m of list){
         const req=String(m.request_id);if(!/^\d+$/.test(req)||typeof m.body!=="string")continue;
         const box=el("article","ch-buddy-request"),body=el("p","ch-buddy-body",m.body);
         const input=el("textarea","ch-in");input.rows=2;input.maxLength=4000;input.setAttribute("aria-label",tr("Ответ Дружка","Відповідь Дружка","Buddy reply"));
         const send=el("button","btn",tr("Ответить как Дружок","Відповісти як Дружок","Reply as Buddy"));send.type="button";
         const outcome=el("span","ch-buddy-note");outcome.setAttribute("role","status");
         send.onclick=async()=>{
           if(!alive()||panel.hidden||busy||send.disabled||!input.value.trim())return;
           busy=true;draw();send.disabled=true;
           try{
             const response=await rpc("buddy_reply",{p_request:req,p_text:input.value});
             if(!alive()||panel.hidden)return;
             if(!/^\d+$/.test(String(response)))throw Error("bad_reply");
             input.disabled=true;outcome.textContent=tr("Отправлено","Надіслано","Sent");
           }catch(_){if(alive()){send.disabled=false;outcome.textContent=tr("Ответ не подтверждён. Можно повторить; дубликата не будет.","Відповідь не підтверджена. Можна повторити; дубля не буде.","Reply not confirmed. Retrying is safe.")}}
           finally{busy=false;if(alive())draw()}
         };
         box.append(body,input,send,outcome);messages.append(box);
       }
     }catch(_){if(alive())messages.append(el("p","",tr("Не удалось получить обращения","Не вдалося отримати звернення","Could not get requests")))}
     finally{busy=false;if(alive())draw()}
   };
   receive.onclick=get; draw();
 };
})();
