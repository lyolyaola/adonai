window.adonaiCRM=async function(main,{Api,esc,money,isoToday,lang,edit,card,openDrawer,closeDrawer,toast}){
 const t=(r,u,e)=>lang==='uk'?u:lang==='en'?e:r;
 const call=(action,data={})=>Api.rpc('crm_clients',{p:{action,...data}});
 const date=s=>s?s.slice(0,10).split('-').reverse().join('.'):'—';
 const name=t('Клиенты','Клієнти','Customers'), due=t('Пора связаться','Час зв’язатися','Due now'), planned=t('Запланировано','Заплановано','Upcoming');
 const err=t('Не удалось загрузить данные','Не вдалося завантажити дані','Could not load data');
 const today=isoToday(),isDue=c=>c.due&&c.due<=today;
 let data=[],filter=location.hash.endsWith('/due')?'due':'all',limit=35,seq=0;
 main.innerHTML=`<section class="cr"><div class="page-head"><h1 class="page-title">${name}</h1><button class="btn" data-refresh>↻ ${t('Обновить','Оновити','Refresh')}</button></div>
 <div class="cr-metrics"></div>
 <div class="cr-tools"><input type="search" class="input" placeholder="${t('Название, код, контакт, телефон','Назва, код, контакт, телефон','Name, code, contact or phone')}"><select class="input" aria-label="${t('Сортировка','Сортування','Sort')}"><option value="default">${t('Сначала срочные','Спочатку термінові','Due first')}</option><option value="money">${t('По сумме поступлений','За сумою надходжень','Highest receipts')}</option><option value="recent">${t('Последние поступления','Останні надходження','Latest receipts')}</option><option value="az">${t('По алфавиту','За абеткою','Alphabetical')}</option></select></div>
 <p class="cr-caption">${t('Покупатели и контрагенты, с которыми вы работаете в обе стороны. Суммы — поступления по загруженным выпискам за всё время.','Покупці й контрагенти, з якими ви працюєте в обидва боки. Суми — надходження за всіма завантаженими виписками.','Buyers and trading partners who also supply you. Amounts are incoming payments across all imported statements.')}</p>
 <div class="cr-list" aria-live="polite">…</div></section>`;
 const root=main.querySelector('.cr'),find=s=>root.querySelector(s),list=find('.cr-list');
 const fmt=c=>c.received==null?'—':money(c.received)+' ₴';
 function draw(){
  const filters=[['all',name,()=>true],['due',due,isDue],['plan',planned,c=>c.due>today],['empty',t('Без плана','Без плану','No plan'),c=>!c.due]];
  find('.cr-metrics').innerHTML=filters.map(([k,label,test])=>`<button data-f="${k}" aria-pressed="${filter===k}">${label}<strong>${data.filter(test).length}</strong></button>`).join('');
  const q=find('input').value.trim().toLowerCase(),order=find('select').value;
  const rows=data.filter(filters.find(f=>f[0]===filter)[2]).filter(c=>[c.name,c.code,c.contact,c.phone].join(' ').toLowerCase().includes(q));
  if(order!=='recent')rows.sort((a,b)=>order==='money'?Number(b.received)-Number(a.received):order==='az'?a.name.localeCompare(b.name):(a.due||'9999').localeCompare(b.due||'9999'));
  list.innerHTML=rows.slice(0,limit).map(c=>`<button class="cr-row" data-c="${c.id}"><span><b>${esc(c.name)}</b><small>${esc([c.code,c.contact,c.phone].filter(Boolean).join(' · '))}</small></span><span class="cr-step ${isDue(c)?'urgent':''}">${c.due?date(c.due):'—'}<small>${esc(c.next_step||'')}</small></span><span class="cr-amt">${fmt(c)}<small>${t('Последнее','Останнє','Latest')} · ${date(c.paid_on)}</small></span></button>`).join('')||
    `<p class="cr-caption">${t('По этому фильтру клиентов нет','За цим фільтром клієнтів немає','No matching customers')}</p>`;
  if(rows.length>limit)list.innerHTML+=`<button class="btn" data-more>${t('Показать ещё','Показати ще','Show more')} · ${rows.length-limit}</button>`;
 }
 async function reload(){
   const id=++seq;
   try{const r=await call('list');if(!root.isConnected||id!==seq)return;if(!Array.isArray(r))throw Error();data=r;draw()}
   catch{if(id===seq){list.textContent=err;find('.cr-metrics').innerHTML=''}}
 }
 async function show(c){
   openDrawer('<div class="cr-detail">…</div>');
   const box=document.querySelector('#drawerBody .cr-detail');
   const history=t('История общения','Історія спілкування','Contact history');
   let entries;
   try{entries=await call('history',{id:c.id});if(!Array.isArray(entries))throw Error()}
   catch{box.textContent=err;return}
   if(!box.isConnected)return;
   const last=entries[0]||{};
   const field=(label,k,max,type='text')=>`<label>${label}<input class="input" type="${type}" name="${k}" maxlength="${max}" value="${esc(last[k]||'')}"></label>`;
   box.innerHTML=`<h2>${esc(c.name)}</h2><p>${t('Поступления','Надходження','Receipts')} · ${fmt(c)} · ${c.payments||0} ${t('платежей','платежів','payments')}</p>
   <button class="btn" data-card>${t('Карточка и платежи','Картка й платежі','Profile and payments')} ↗</button>
   ${edit?`<form>
   ${field(t('Контактное лицо','Контактна особа','Contact'),'contact',120)}
   ${field(t('Телефон','Телефон','Phone'),'phone',40,'tel')}
   <label>${t('Что обсудили или решили','Що обговорили або вирішили','Discussion or decision')}<textarea class="input" rows="3" name="note" maxlength="1500" required></textarea></label>
   ${field(t('Следующий шаг','Наступний крок','Next step'),'next_step',240)}
   ${field(t('Дата следующего контакта','Дата наступного контакту','Next contact'),'due',10,'date')}
   <button type="button" class="btn" data-clear>${t('Завершить без нового шага','Завершити без нового кроку','Finish without a new step')}</button>
   <div role="alert"></div><button class="btn btn-primary" type="submit">${t('Сохранить запись','Зберегти запис','Save entry')}</button></form>`:""}
   <h3>${history}</h3>${entries.map(x=>`<article><small>${new Date(x.created_at).toLocaleString(lang,{timeZone:'Europe/Kyiv'})}</small><p>${esc([x.contact,x.phone].filter(Boolean).join(' · '))}</p><p>${esc(x.note)}</p>${x.due?`<b>${date(x.due)} · ${esc(x.next_step)}</b>`:''}</article>`).join('')||t('Записей пока нет','Записів поки немає','No entries yet')}`;
   box.querySelector('[data-card]').onclick=()=>card(c.id);
   if(!edit)return;
   const f=box.querySelector('form'),msg=f.querySelector('[role=alert]'),save=f.querySelector('[type=submit]');
   f.querySelector('[data-clear]').onclick=()=>{f.elements.due.value='';f.elements.next_step.value='';f.elements.note.focus()};
   f.onsubmit=async e=>{
     e.preventDefault();if(save.disabled)return;
     const values=Object.fromEntries([...new FormData(f)].map(([k,v])=>[k,v.trim()]));
     if(!values.note||!!values.due!==!!values.next_step){msg.textContent=t('Добавьте запись. Для следующего шага укажите и действие, и дату.','Додайте запис. Для наступного кроку вкажіть дію й дату.','Add a note. A follow-up needs both an action and date.');return}
     save.disabled=true;
     try{await call('save',{id:c.id,rev:last.id||null,...values})}
     catch(ex){msg.textContent=String(ex.message).includes('crm_changed')?t('Карточка изменилась. Скопируйте текст и откройте её заново.','Картка змінилася. Скопіюйте текст і відкрийте її знову.','Changed elsewhere. Copy your text and reopen.'):t('Не сохранено. Проверьте связь.','Не збережено. Перевірте зв’язок.','Not saved. Check connection.');save.disabled=false;return}
     if(box.isConnected)closeDrawer();
     if(root.isConnected){toast(t('Запись сохранена','Запис збережено','Entry saved'));await reload()}
   };
 }
 find('input').oninput=find('select').onchange=()=>{limit=35;draw()};
 root.onclick=e=>{
   const b=e.target.closest('button');if(!b)return;
   if(b.hasAttribute('data-refresh'))return reload();
   if(b.dataset.c)return show(data.find(x=>String(x.id)===b.dataset.c));
   if(b.dataset.f){filter=b.dataset.f;limit=35}
   if(b.hasAttribute('data-more'))limit+=35;
   draw()
 };
 await reload()
};