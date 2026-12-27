/* Message actions shared by Donai and employee chats. No new database privileges.
   Only the selected text is copied or explicitly sent to a chosen member chat. */
(() => {
  let active = null;
  const tr = (lang, r, u, e) => lang === "uk" ? u : lang === "en" ? e : r;
  const button = (label, action, primary = false) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn" + (primary ? " btn-primary" : "");
    b.textContent = label; b.onclick = action; return b;
  };
  window.adonaiMessageActions = ({Api, lang, toast, text, source, reply, afterSend}) => {
    if (!Api.signedIn || !Api.user?.id || typeof text !== "string" || !text.trim()) return;
    const uid = Api.user.id, valid = () => Api.signedIn && Api.user?.id === uid;
    const T = (r,u,e) => tr(lang,r,u,e);
    const previous = active;
    if (previous?.open) previous.close();
    const dia = document.createElement("dialog");
    active = dia; dia.className = "msg-actions-dialog"; dia.setAttribute("aria-label", T("Действия с сообщением","Дії з повідомленням","Message actions"));
    const title = document.createElement("h3"); title.textContent = dia.getAttribute("aria-label");
    const body = document.createElement("div"); body.className = "msg-actions-content";
    const status = document.createElement("div"); status.className = "msg-actions-status"; status.setAttribute("role","status");
    const close = () => { if(dia.open)dia.close(); };
    const cancel = button(T("Закрыть","Закрити","Close"),close);
    dia.append(title,body,status,cancel);
    dia.addEventListener("close",()=>{dia.remove();if(active===dia)active=null;});
    document.body.append(dia); dia.showModal();
    const preview = (s) => {
      const field = document.createElement("textarea"); field.className = "input msg-actions-preview"; field.readOnly = true; field.value = s;
      field.setAttribute("aria-label",T("Текст сообщения","Текст повідомлення","Message text")); return field;
    };
    const copy = async () => {
      if (!valid()) return close();
      try { await navigator.clipboard.writeText(text); close(); toast(T("Сообщение скопировано","Повідомлення скопійовано","Message copied")); }
      catch (_) { const field = preview(text); body.replaceChildren(field); field.focus(); field.select(); status.textContent = T("Выделенный текст можно скопировать вручную.","Виділений текст можна скопіювати вручну.","Copy the selected text manually."); }
    };
    const forward = async () => {
      if (!valid()) return close();
      const outgoing = T("Пересланное сообщение","Переслане повідомлення","Forwarded message") + (source ? " · " + source : "") + "\n" + text;
      if ([...outgoing].length > 4000) { status.textContent = T("Сообщение слишком длинное для пересылки. Его можно скопировать.","Повідомлення задовге для пересилання. Його можна скопіювати.","Too long to forward. You can copy it."); return; }
      status.textContent = T("Загружаем ваши чаты…","Завантажуємо ваші чати…","Loading your chats…");
      let rooms;
      try { rooms = await Api.rpc("chat_list",{p:{}}); }
      catch (_) { status.textContent = T("Не удалось загрузить чаты.","Не вдалося завантажити чати.","Couldn't load chats."); return; }
      if (!valid() || !dia.open) return;
      // Only chats this account belongs to; server chat_send checks membership again.
      rooms = Array.isArray(rooms) ? rooms.filter(r => r.mine === true && Number.isSafeInteger(Number(r.id)) && Number(r.id)>0) : [];
      const select = document.createElement("select"); select.className = "input";
      select.setAttribute("aria-label",T("Куда переслать","Куди переслати","Forward to"));
      const initial = document.createElement("option"); initial.value=""; initial.textContent=T("Выберите чат","Оберіть чат","Choose a chat"); select.append(initial);
      for (const r of rooms) { const opt=document.createElement("option"); opt.value=String(r.id); opt.textContent=r.kind==="all"?T("Общий чат — все сотрудники","Загальний чат — усі співробітники","Everyone — all staff"):String(r.title||"—");select.append(opt); }
      const field = preview(outgoing);
      const warn=document.createElement("p");warn.className="msg-actions-warn";warn.textContent=T("Пересылается только этот текст. Его увидят участники выбранного чата.","Пересилається лише цей текст. Його побачать учасники обраного чату.","Only this text will be shared with members of the selected chat.");
      let pending=false;
      dia.addEventListener("cancel", e => {if(pending)e.preventDefault();});
      const send = button(T("Переслать","Переслати","Forward"),async ()=>{
        if (!valid()) {close();return;}
        if (!dia.open || pending || !rooms.some(r=>String(r.id)===select.value)) return;
        const room=Number(select.value); pending=true;send.disabled=true;select.disabled=true;cancel.disabled=true;
        try {
          const result=await Api.rpc("chat_send",{p:{room,kind:"text",text:outgoing}});
          if(!result || !result.id) throw new Error("uncertain_send");
          if(valid()) { try { Promise.resolve(Api.fn("chat-push",{msg:result.id})).catch(()=>{}); } catch (_) {} if(afterSend) {try{afterSend(result,room);}catch(_){} } toast(T("Сообщение переслано","Повідомлення переслано","Message forwarded")); }
          close();
        } catch (_) {
          if(!valid())return close();
          status.textContent=T("Отправка не подтверждена. Проверьте выбранный чат перед повтором.","Надсилання не підтверджено. Перевірте обраний чат перед повтором.","Send not confirmed. Check the selected chat before retrying.");
          pending=false;cancel.disabled=false; // no retry in this dialog; avoid duplicate upon uncertain outcome
        }
      },true);
      send.disabled=true;select.onchange=()=>{send.disabled=!select.value;};
      title.textContent=T("Переслать текст","Переслати текст","Forward text");status.textContent=rooms.length?"":T("Нет доступных чатов.","Немає доступних чатів.","No accessible chats.");
      body.replaceChildren(select,field,warn,send); select.focus();
    };
    body.append(button(T("Скопировать","Скопіювати","Copy"),copy),button(T("Переслать текст","Переслати текст","Forward text"),forward));
    if (typeof reply==="function") body.append(button(T("Ответить с цитатой","Відповісти з цитатою","Reply with quote"),()=>{if(valid()){close();reply(text);}else close();}));
  };
})();
