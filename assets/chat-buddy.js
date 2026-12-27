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
     if(!panel.hidden){await refreshStatus();await loadReport()}else{++op;++reportToken;clear();reportInput.value="";reportState=null;drawReport()}
   };
   consent.onclick=async()=>{
     if(!alive()||busy)return;
     const allow=status?.consented!==true;
     if(allow&&!confirm(tr("Подтверждаете, что владелец учётной записи разрешил подключить личного Дружка к этой группе?","Підтверджуєте, що власник облікового запису дозволив підключити особистого Дружка до цієї групи?","Confirm that the account owner authorizes connecting personal Buddy to this group.")))return;
     busy=true;draw();clear();
     try{await rpc("buddy_consent",{p_confirm:allow});await refreshStatus();await loadReport()}catch(_){if(alive())ctx.toast(tr("Не удалось изменить подключение","Не вдалося змінити підключення","Could not change connection"))}
     finally{busy=false;if(alive())draw()}
   };
   // Separate, opt-in Sunday report; server determines the week and rejects duplicates.
   const report=el("section","ch-buddy-request");report.hidden=true;
   const reportTitle=el("strong","",tr("Прогноз на неделю","Прогноз на тиждень","Weekly forecast"));
   const reportNote=el("p","ch-buddy-note");reportNote.setAttribute("role","status");
   const reportConsent=el("button","btn ghost");reportConsent.type="button";
   const reportInput=el("textarea","ch-in");reportInput.rows=5;reportInput.maxLength=10000;
   reportInput.setAttribute("aria-label",tr("Текст прогноза поступлений","Текст прогнозу надходжень","Receipt forecast text"));
   const reportSend=el("button","btn",tr("Опубликовать прогноз от Дружка","Опублікувати прогноз від Дружка","Publish forecast as Buddy"));reportSend.type="button";
   report.append(reportTitle,reportNote,reportConsent,reportInput,reportSend);panel.append(report);
   let reportState=null,reportBusy=false,reportToken=0;
   const drawReport=()=>{
     report.hidden=reportState?.eligible!==true;
     if(report.hidden)return;
     const ready=reportState.enabled===true&&reportState.consented===true;
     reportConsent.textContent=reportState.consented?tr("Отключить еженедельный прогноз","Вимкнути щотижневий прогноз","Disable weekly forecast"):tr("Разрешить еженедельный прогноз","Дозволити щотижневий прогноз","Authorize weekly forecast");
     reportConsent.disabled=reportBusy;
     reportInput.hidden=reportSend.hidden=!(ready&&reportState.can_publish===true);
     reportInput.disabled=reportBusy;reportSend.disabled=reportBusy||!reportInput.value.trim();
     if(!reportState.enabled)reportNote.textContent=tr("Ожидает включения владельцем.","Очікує ввімкнення власником.","Waiting for owner activation.");
     else if(!reportState.consented)reportNote.textContent=tr("Только с разрешения Андрея. Доступна одна публикация прогноза поступлений в воскресенье в этом закрытом Штабе.","Лише з дозволу Андрія. Доступна одна публікація прогнозу надходжень у неділю в цьому закритому Штабі.","With Andrey’s authorization, one receipt forecast can be published on Sundays in this private headquarters.");
     else if(reportState.posted)reportNote.textContent=tr("Прогноз этой недели уже опубликован.","Прогноз цього тижня вже опубліковано.","This week's forecast is already published.");
     else if(reportState.can_publish)reportNote.textContent=tr("Неделя с ","Тиждень з ","Week of ")+reportState.week_start+". "+tr("Укажите источники, даты и ограничения прогноза.","Вкажіть джерела, дати та обмеження прогнозу.","Include sources, dates, and limitations.");
     else reportNote.textContent=tr("Следующая отправка доступна в воскресенье (Киев).","Наступне надсилання доступне в неділю (Київ).","Next publication is available on Sunday (Kyiv).");
   };
   const loadReport=async()=>{
     const t=++reportToken;
     let next;try{next=await rpc("buddy_report_status",{p_room:id})}catch(_){next=null}
     if(!alive()||panel.hidden||t!==reportToken)return false;
     reportState=next;drawReport();return next?.eligible===true;
   };
   reportInput.oninput=drawReport;
   reportConsent.onclick=async()=>{
     if(!alive()||panel.hidden||reportBusy||!reportState?.eligible)return;
     const allow=reportState.consented!==true;
     if(allow&&!confirm(tr("Андрей разрешил Дружку публиковать один прогноз поступлений каждое воскресенье только в этом закрытом Штабе?","Андрій дозволив Дружку публікувати один прогноз надходжень щонеділі лише в цьому закритому Штабі?","Has Andrey authorized Buddy to publish one receipt forecast every Sunday in this private headquarters?")))return;
     reportBusy=true;drawReport();
     try{await rpc("buddy_report_consent",{p_room:id,p_confirm:allow});await loadReport()}
     catch(_){if(alive()&&!panel.hidden)ctx.toast(tr("Не удалось изменить разрешение прогноза","Не вдалося змінити дозвіл прогнозу","Could not update forecast authorization"))}
     finally{reportBusy=false;if(alive())drawReport()}
   };
   reportSend.onclick=async()=>{
     if(!alive()||panel.hidden||reportBusy||reportState?.can_publish!==true||!reportInput.value.trim())return;
     reportBusy=true;drawReport();
     try{
       const w=reportState.week_start;
       if(typeof w!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(w))throw Error("bad_week");
       const mid=await rpc("buddy_report_publish",{p_room:id,p_week:w,p_text:reportInput.value});
       if(!/^\d+$/.test(String(mid)))throw Error("no_confirmation");
       if(!alive()||panel.hidden)return;
       reportInput.value="";reportState={...reportState,posted:true,can_publish:false};
       drawReport();await loadReport();
     }catch(_){if(alive()&&!panel.hidden){ctx.toast(tr("Отправка не подтверждена. Повтор не создаст дубль.","Надсилання не підтверджено. Повтор не створить дубль.","Publication not confirmed. Retrying cannot create a duplicate."));await loadReport()}}
     finally{reportBusy=false;if(alive())drawReport()}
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
