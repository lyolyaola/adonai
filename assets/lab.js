// The camera page intentionally has no file picker. A server ticket is valid for one capture.
window.milkCamera=function(main,{Api,esc,owner,viewer,toast}){
 const root=document.createElement('section');root.className='lab';main.replaceChildren(root);
 const $=q=>root.querySelector(q),rpc=(action,p={})=>Api.rpc('milk_camera',{p:{action,...p}});
 const bucket='milk-evidence',shoot=owner||!viewer;
 let stream,session,timer,offset=0,busy=false,generation=0;
 root.innerHTML=`<div class="page-head"><h1 class="page-title">Замер жирности</h1>${viewer?'<a class="btn" href="#/milk">К приёмке</a>':''}</div>
 ${shoot?`<form class="card lab-form">
 <h2>Партия молока</h2>
 <label>Поставщик<input class="input" required name="who" maxlength="180"></label>
 <label>Номер документа или партии<input class="input" required name="doc" maxlength="100"></label>
 <label>Масса, кг<input class="input" required name="kg" type="number" min="0.001" max="1000000" step="any" inputmode="decimal"></label>
 <label>Жирность, %<input class="input" required name="fat" type="number" min="0" max="100" step="any" inputmode="decimal"></label>
 <button class="btn btn-primary" type="submit">Снять показание</button>
 <small>Подготовьте листок и ручку. Снимайте только прибор и код. Понадобится интернет.</small></form>
 <section class="card lab-live" hidden>
 <div class="lab-code"><small>Код на листке</small><b></b><span></span></div>
 <p>Напишите код и положите рядом с прибором. В кадре должны быть видны код, шкала и показание.</p>
 <video muted playsinline autoplay></video><canvas hidden></canvas>
 <div class="lab-actions"><button type="button" class="btn btn-primary" data-snap>Сделать фото</button><button class="btn" data-back>Отмена</button></div>
 </section><p class="lab-msg" role="status"></p>`:''}
 ${viewer?`<div class="lab-actions"><h2>Фотографии</h2><button class="btn" data-reload>Обновить</button>${owner?'<button class="btn" data-people>Лаборанты</button>':''}</div><div class="lab-users"></div><div class="lab-list"></div>`:''}`;
 const form=$('form'),live=$('.lab-live'),video=$('video'),canvas=$('canvas');
 function stop(){clearInterval(timer);if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;if(video)video.srcObject=null}
 function reset(message){
  generation++;stop();session=null;busy=false;
  if(form){live.hidden=true;form.hidden=false;form.querySelector('button').disabled=false;canvas.width=0;canvas.hidden=true;video.hidden=false;$('.lab-msg').textContent=message||''}
 }
 function away(){if(!busy&&form&&(session||stream||form.querySelector('button').disabled))reset('Съёмка прервана. Откройте камеру заново.');else stop()}
 function visibility(){if(document.hidden)away()}
 function dispose(){generation++;stop();watch.disconnect();window.removeEventListener('pagehide',away);document.removeEventListener('visibilitychange',visibility)}
 const watch=new MutationObserver(()=>{if(!root.isConnected)dispose()});
 watch.observe(document.body,{subtree:true,childList:true});
 window.addEventListener('pagehide',away);document.addEventListener('visibilitychange',visibility);
 if(shoot){
 form.onsubmit=async e=>{
  e.preventDefault();const start=form.querySelector('button');if(start.disabled)return;
  const g=++generation;start.disabled=true;$('.lab-msg').textContent='Открываю камеру…';
  let camera;
  try{
   if(!navigator.mediaDevices?.getUserMedia||!crypto.subtle)throw Error('no_camera');
   camera=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}}});
   if(g!==generation||!root.isConnected){camera.getTracks().forEach(t=>t.stop());return}
   stream=camera;
   const values=Object.fromEntries(new FormData(form));
   if(!values.doc.trim()||!values.who.trim())return reset('Укажите поставщика и документ.');
   form.hidden=true;
   const t=performance.now(),ticket=await rpc('begin',values);
   if(g!==generation)return;
   session=ticket;$('.lab-code b').textContent=ticket.code;$('.lab-msg').textContent='';
   live.hidden=false;video.muted=true;video.srcObject=stream;await video.play();
   if(g!==generation)return;
   const tick=()=>{const left=175-Math.floor((performance.now()-t)/1000);$('.lab-code span').textContent=left+' с';if(left<=0&&!busy)reset('Время вышло. Получите новый код.')};
   timer=setInterval(tick,500);tick();live.scrollIntoView({block:'start'});
  }catch(ex){if(g===generation)reset(camera?'Не удалось начать замер. Проверьте соединение и доступ.':'Разрешите сайту доступ к камере и повторите. Файл из галереи выбрать нельзя.')}
 };
 $('[data-back]').onclick=()=>{if(!busy)reset()};
 $('[data-snap]').onclick=async()=>{
   const track=stream?.getVideoTracks()[0];
   if(busy||!session)return;
   if(document.hidden||!track||track.readyState!=='live'||track.muted||video.paused||video.readyState<2||!video.videoWidth)return reset('Нет живого изображения. Откройте камеру заново.');
   busy=true;const ticket=session;const snap=$('[data-snap]'),back=$('[data-back]');snap.disabled=back.disabled=true;
   try{
    const ratio=Math.min(1,1600/Math.max(video.videoWidth,video.videoHeight));
    canvas.width=Math.round(video.videoWidth*ratio);canvas.height=Math.round(video.videoHeight*ratio);
    canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
    stop();canvas.hidden=false;video.hidden=true;$('.lab-msg').textContent='Сохраняю снимок…';
    let pic;
    for(const q of [.84,.7,.54,.4]){pic=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',q));if(pic&&pic.size<=650000)break}
    if(!pic||pic.size<1024||pic.size>650000)throw Error('bad_image');
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await pic.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('');
    await Api.upload(bucket,ticket.path,pic);
    await rpc('finish',{id:ticket.id,hash});
    form.reset();reset('Фото принято на проверку. Поступление ещё не проведено.');if(viewer&&root.isConnected){offset=0;list()}
   }catch(ex){reset(/repeat_photo|duplicate key/.test(ex.message)?'Повторный снимок. Нужен новый кадр.':'Сохранение не подтверждено. Проверьте связь и повторите съёмку.')}
   finally{snap.disabled=back.disabled=false}
 };
 }
 async function people(){
  const box=$('.lab-users');
  try{const users=await rpc('people');
  box.innerHTML='<p>Доступ только к съёмке. Остальные права сотрудника не меняются.</p>'+users.map(u=>`<label><input type="checkbox" value="${esc(u.id)}" ${u.enabled?'checked':''}> ${esc(u.name)}</label>`).join('');
  box.onchange=async e=>{const b=e.target;b.disabled=true;try{await rpc('grant',{id:b.value,enabled:b.checked});toast('Доступ обновится при следующей загрузке сайта')}catch{b.checked=!b.checked;toast('Доступ не изменён')}finally{b.disabled=false}}
  }catch{box.textContent='Не удалось получить список'}
 }
 let serial=0;
 main.adFresh={safe:true,run:async()=>{if(viewer)await list()},dirty:()=>!!(stream||session||busy)||window.AdonaiRefresh.typed(main)};
 async function list(){
  const box=$('.lab-list'),q=++serial;box.textContent='Загрузка…';
  try{const rows=await rpc('list',{offset});if(!root.isConnected||q!==serial)return;
  box.innerHTML=rows.map((x,i)=>`<details class="card" data-i="${i}" ${location.hash.endsWith(x.id)?'open':''}>
   <summary>${esc(x.who)} · ${esc(x.fat)}% · ${esc(x.kg)} кг<br><small>${new Date(x.taken).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv'})} · ${x.receipt?'Приёмка № '+x.receipt:x.verdict===true?'Подтверждено':x.verdict===false?'Отклонено':'Нужна проверка'}</small></summary>
   <p>Документ ${esc(x.doc)} · ${esc(x.author)} · Код <b>${esc(x.code)}</b></p>
   <div data-img></div>
   <div class="lab-actions">${owner&&x.verdict==null?'<button class="btn" disabled data-yes>Код и жирность совпадают</button><button class="btn" data-no>Отклонить</button>':''}
   ${owner&&x.verdict===true&&!x.receipt?`<a class="btn btn-primary" href="#/milk/shot/${x.id}">Оформить приёмку</a>`:''}</div></details>`).join('')||'<p>Снимков пока нет</p>';
  for(const d of box.querySelectorAll('details')){
   const x=rows[Number(d.dataset.i)],img=d.querySelector('[data-img]'),yes=d.querySelector('[data-yes]');
   d.ontoggle=async()=>{if(!d.open)return;if(yes)yes.disabled=true;
    try{const src=await Api.signedUrl(bucket,x.path,180);const photo=new Image();photo.alt='Показания прибора';photo.onload=()=>{if(yes)yes.disabled=false};photo.onerror=()=>img.textContent='Откройте снимок повторно';photo.src=src;img.replaceChildren(photo)}
    catch{img.textContent='Снимок недоступен'}
   };
   if(d.open)d.ontoggle();
   d.onclick=async e=>{const b=e.target.closest('button');if(!b)return;
    if(!confirm(b===yes?'Подтверждаете код и показание на фото?':'Отклонить замер?'))return;
    b.disabled=true;try{await rpc('review',{id:x.id,ok:b===yes});list()}catch{toast('Обновите список');b.disabled=false}}
  }
  for(const n of [-50,50])if(n<0?offset:rows.length===50){const b=document.createElement('button');b.className='btn';b.textContent=n<0?'Назад':'Ещё';b.onclick=()=>{offset+=n;list()};box.append(b)}
  }catch{box.textContent='Не удалось открыть журнал'}
 }
 if(viewer){$('[data-reload]').onclick=()=>{offset=0;list()};if(owner)$('[data-people]').onclick=people;list()}
};