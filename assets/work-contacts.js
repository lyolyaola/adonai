/* Internal directory, loaded only from the active-account checked RPC. */
window.adonaiWorkContacts = async function(main, {Api, lang, route}) {
  const tr = (ru,uk,en) => lang === 'uk' ? uk : lang === 'en' ? en : ru;
  const el = (tag, cls, text) => { const x=document.createElement(tag); if(cls)x.className=cls;if(text!=null)x.textContent=text;return x; };
  const head=el('div','page-head fade-in'), wrap=el('div'), title=el('h1','page-title',tr('Рабочие контакты','Робочі контакти','Work contacts'));
  wrap.append(title,el('div','page-sub',tr('Общие почты отделов и телефоны ответственных сотрудников','Спільні пошти відділів та телефони відповідальних працівників','Shared department emails and staff phone numbers')));head.append(wrap);
  const search=el('input','input wc-search');search.type='search';search.placeholder=tr('Имя, отдел, телефон…','Ім’я, відділ, телефон…','Name, department, phone…');search.setAttribute('aria-label',search.placeholder);
  const list=el('div','wc-list');list.setAttribute('aria-live','polite');
  const bar=el('div','wc-bar'),legend=el('div','wc-legend');bar.append(search,legend);
  main.replaceChildren(head,bar,list);list.append(el('p','page-sub',tr('Загрузка…','Завантаження…','Loading…')));
  let rows;
  try { rows=await Api.rpc('work_contacts_list_v2');if(!Array.isArray(rows))throw Error('invalid'); }
  catch (_) { if(route()==='contacts'&&list.isConnected)list.replaceChildren(el('div','card empty',tr('Не удалось загрузить контакты. Обновите страницу.','Не вдалося завантажити контакти. Оновіть сторінку.','Unable to load contacts. Refresh the page.')));return; }
  if(route()!=='contacts'||!list.isConnected)return;
  const icon=d=>{const ns='http://www.w3.org/2000/svg',x=document.createElementNS(ns,'svg'),g=document.createElementNS(ns,'path');x.setAttribute('viewBox','0 0 24 24');x.setAttribute('class','i');x.setAttribute('aria-hidden','true');g.setAttribute('d',d);x.append(g);return x;};
  /* Короткий значок в строке; что он значит, написано рядом с поиском и в подсказке. */
  const mark=(cls,sign,full)=>{const x=el('span','wc-mark '+cls);x.append(sign);x.title=full;x.setAttribute('role','img');x.setAttribute('aria-label',full);return x;};
  const phoneMark=()=>mark('wc-q','?',tr('Телефон (тип не уточнён)','Телефон (тип не уточнено)','Phone (type unconfirmed)'));
  const mailMark=()=>mark('wc-s',icon('M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21c0-4 3-6.5 7-6.5s7 2.5 7 6.5M16 3.3a4 4 0 0 1 0 7.4M18.5 15c2.2.9 3.5 2.9 3.5 6'),tr('Общая рабочая почта','Спільна робоча пошта','Shared work email'));
  const okPhone=v=>/^\+[0-9]{10,15}$/.test(v||''), okMail=v=>/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v||'');
  const telLink=v=>{const a=el('a',null,v);a.href='tel:'+v;return a;}, mailLink=v=>{const a=el('a',null,v);a.href='mailto:'+encodeURIComponent(v).replace('%40','@');return a;};
  const drawLegend=()=>{
    const a=[];
    if(rows.some(r=>okPhone(r.phone)&&!r.phone_verified))a.push([phoneMark(),tr('рабочий или личный телефон, не уточнено','робочий чи особистий телефон, не уточнено','work or personal phone, unconfirmed')]);
    if(rows.some(r=>okMail(r.email)&&r.email_shared))a.push([mailMark(),tr('почта всего отдела','пошта всього відділу','whole department’s email')]);
    legend.replaceChildren(...a.map(([m,text])=>{m.removeAttribute('role');m.removeAttribute('aria-label');const x=el('span');x.append(m,document.createTextNode(text));return x;}));
  };
  const draw=()=>{
    const q=search.value.toLocaleLowerCase().trim(), digits=q.replace(/\D/g,'');
    const shown=rows.filter(r=>!q||[r.name,r.department,r.responsibility,r.email,r.phone,r.personal_email,r.personal_phone].some(v=>String(v||'').toLocaleLowerCase().includes(q))||(digits.length>=3&&String(r.phone||'').replace(/\D/g,'').includes(digits)));
    list.replaceChildren();
    if(!shown.length){list.append(el('div','card empty',tr('Контакты не найдены','Контакти не знайдено','No contacts found')));return;}
    drawLegend();
    let dept, box;
    for(const r of shown){
      if(dept!==r.department){dept=r.department;box=el('div','card wc-box');list.append(el('h3','wc-dept',dept),box);}
      const card=el('div','wc-entry');
      card.append(el('strong','wc-name',r.name),el('span','wc-resp',r.responsibility));
      const phoneCell=el('span','wc-phone'),mailCell=el('span','wc-mail');
      if(okPhone(r.phone)){phoneCell.append(telLink(r.phone));if(!r.phone_verified)phoneCell.append(phoneMark());}
      if(okMail(r.email)){mailCell.append(mailLink(r.email));if(r.email_shared)mailCell.append(mailMark());}
      card.append(phoneCell,mailCell);
      const mayEdit=Number.isSafeInteger(r.contact_id);
      const personal=el('div','wc-private');
      if(okMail(r.personal_email)){
        personal.append(el('span','wc-private-t',tr('Личная почта:','Особиста пошта:','Personal email:')),mailLink(r.personal_email));
      }
      if(mayEdit&&okPhone(r.personal_phone)){
        personal.append(el('span','wc-private-t',tr('Личный телефон:','Особистий телефон:','Personal phone:')),telLink(r.personal_phone));
      }
      if(mayEdit){
        const edit=el('button','btn wc-edit');edit.type='button';edit.append(icon('M4 20h4L19 9l-4-4L4 16v4M13 7l4 4'),el('span',null,tr('Уточнить','Уточнити','Edit')));card.append(edit);
        edit.onclick=()=>{
          if(personal.querySelector('form'))return;
          const form=el('form','wc-private-form'),email=el('input','input'),phone=el('input','input'),check=el('input'),label=el('label'),save=el('button','btn btn-primary',tr('Сохранить','Зберегти','Save')),cancel=el('button','btn',tr('Отмена','Скасувати','Cancel')),status=el('span','page-sub');
          email.type='email';email.value=r.personal_email||'';email.placeholder=tr('Личная почта','Особиста пошта','Personal email');email.setAttribute('aria-label',email.placeholder);
          phone.type='tel';phone.value=r.personal_phone||'';phone.placeholder='+380…';phone.setAttribute('aria-label',tr('Личный телефон','Особистий телефон','Personal phone'));
          check.type='checkbox';check.checked=r.phone_verified===true;label.append(check,document.createTextNode(tr('Телефон в строке рабочий','Телефон у рядку робочий','Phone in this row is a work phone')));
          save.type='submit';cancel.type='button';form.append(email,phone,label,save,cancel,status);personal.append(form);edit.disabled=true;email.focus();
          cancel.onclick=()=>{form.remove();edit.disabled=false;};
          form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{
            const em=email.value.trim().toLowerCase(), ph=phone.value.replace(/[\s()-]/g,'');
            const result=await Api.rpc('work_contacts_personal_set',{p_id:r.contact_id,p_email:em||null,p_phone:ph||null,p_work_phone_verified:check.checked});
            if(result!==true)throw Error('failed');
            r.personal_email=em||null;r.personal_phone=ph||null;r.phone_verified=check.checked;draw();
          }catch(ex){status.textContent=String(ex?.message||ex).includes('shared_mail_not_personal')?tr('Это общая почта отдела, а не личная.','Це спільна пошта відділу, не особиста.','This is a shared department email, not personal.'):tr('Не удалось сохранить. Проверьте почту и телефон.','Не вдалося зберегти. Перевірте пошту й телефон.','Could not save. Check email and phone.');save.disabled=false;}};
        };
      }
      if(mayEdit||personal.childNodes.length)card.append(personal);
      box.append(card);
    }
  };
  search.addEventListener('input',draw);draw();
  main.adFresh={run:async()=>{const next=await Api.rpc('work_contacts_list_v2');if(!Array.isArray(next))throw Error('invalid');rows=next;draw();}};
};
