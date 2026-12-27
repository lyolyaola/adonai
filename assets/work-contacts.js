/* Internal directory, loaded only from the active-account checked RPC. */
window.adonaiWorkContacts = async function(main, {Api, lang, route}) {
  const tr = (ru,uk,en) => lang === 'uk' ? uk : lang === 'en' ? en : ru;
  const el = (tag, cls, text) => { const x=document.createElement(tag); if(cls)x.className=cls;if(text!=null)x.textContent=text;return x; };
  const head=el('div','page-head fade-in'), wrap=el('div'), title=el('h1','page-title',tr('Рабочие контакты','Робочі контакти','Work contacts'));
  wrap.append(title,el('div','page-sub',tr('Общие почты отделов и телефоны ответственных сотрудников','Спільні пошти відділів та телефони відповідальних працівників','Shared department emails and staff phone numbers')));head.append(wrap);
  const search=el('input','input wc-search');search.type='search';search.placeholder=tr('Имя, отдел, телефон…','Ім’я, відділ, телефон…','Name, department, phone…');search.setAttribute('aria-label',search.placeholder);
  const list=el('div','wc-list');list.setAttribute('aria-live','polite');
  main.replaceChildren(head,search,list);list.append(el('p','page-sub',tr('Загрузка…','Завантаження…','Loading…')));
  let rows;
  try { rows=await Api.rpc('work_contacts_list_v2');if(!Array.isArray(rows))throw Error('invalid'); }
  catch (_) { if(route()==='contacts'&&list.isConnected)list.replaceChildren(el('div','card empty',tr('Не удалось загрузить контакты. Обновите страницу.','Не вдалося завантажити контакти. Оновіть сторінку.','Unable to load contacts. Refresh the page.')));return; }
  if(route()!=='contacts'||!list.isConnected)return;
  const draw=()=>{
    const q=search.value.toLocaleLowerCase().trim(), digits=q.replace(/\D/g,'');
    const shown=rows.filter(r=>!q||[r.name,r.department,r.responsibility,r.email,r.phone,r.personal_email,r.personal_phone].some(v=>String(v||'').toLocaleLowerCase().includes(q))||(digits.length>=3&&String(r.phone||'').replace(/\D/g,'').includes(digits)));
    list.replaceChildren();
    if(!shown.length){list.append(el('div','card empty',tr('Контакты не найдены','Контакти не знайдено','No contacts found')));return;}
    let dept;
    for(const r of shown){
      if(dept!==r.department){dept=r.department;list.append(el('h3','wc-dept',dept));}
      const card=el('div','card wc-entry'), info=el('div','wc-name');
      info.append(el('strong',null,r.name),el('span','page-sub',r.responsibility));card.append(info);
      const links=el('div','wc-links');
      if(/^\+[0-9]{10,15}$/.test(r.phone||'')){links.append(el('span','page-sub',r.phone_verified?tr('Рабочий телефон','Робочий телефон','Work phone'):tr('Телефон (тип не уточнён)','Телефон (тип не уточнено)','Phone (type unconfirmed)')));const a=el('a',null,r.phone);a.href='tel:'+r.phone;links.append(a);}
      if(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(r.email||'')){links.append(el('span','page-sub',r.email_shared?tr('Общая рабочая почта','Спільна робоча пошта','Shared work email'):tr('Рабочая почта','Робоча пошта','Work email')));const a=el('a',null,r.email);a.href='mailto:'+encodeURIComponent(r.email).replace('%40','@');links.append(a);}
      if(Number.isSafeInteger(r.contact_id)){
        const personal=el('div','wc-private');
        personal.append(el('span','page-sub',tr('Личная почта (для регистрации)','Особиста пошта (для реєстрації)','Personal email (registration)')),el('span',null,r.personal_email||tr('Не указана','Не вказана','Not specified')),el('span','page-sub',tr('Личный телефон','Особистий телефон','Personal phone')),el('span',null,r.personal_phone||tr('Не указан','Не вказаний','Not specified')));
        const edit=el('button','btn btn-sm',tr('Уточнить','Уточнити','Edit'));edit.type='button';personal.append(edit);
        edit.onclick=()=>{
          if(personal.querySelector('form'))return;
          const form=el('form','wc-private-form'),email=el('input','input'),phone=el('input','input'),check=el('input'),label=el('label'),save=el('button','btn btn-primary',tr('Сохранить','Зберегти','Save')),cancel=el('button','btn',tr('Отмена','Скасувати','Cancel')),status=el('span','page-sub');
          email.type='email';email.value=r.personal_email||'';email.placeholder=tr('Личная почта','Особиста пошта','Personal email');email.setAttribute('aria-label',email.placeholder);
          phone.type='tel';phone.value=r.personal_phone||'';phone.placeholder='+380…';phone.setAttribute('aria-label',tr('Личный телефон','Особистий телефон','Personal phone'));
          check.type='checkbox';check.checked=r.phone_verified===true;label.append(check,document.createTextNode(tr('Указанный выше телефон рабочий','Вказаний вище телефон робочий','Phone above is a work phone')));
          save.type='submit';cancel.type='button';form.append(email,phone,label,save,cancel,status);personal.append(form);edit.disabled=true;
          cancel.onclick=()=>{form.remove();edit.disabled=false;};
          form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{
            const em=email.value.trim().toLowerCase(), ph=phone.value.replace(/[\s()-]/g,'');
            const result=await Api.rpc('work_contacts_personal_set',{p_id:r.contact_id,p_email:em||null,p_phone:ph||null,p_work_phone_verified:check.checked});
            if(result!==true)throw Error('failed');
            r.personal_email=em||null;r.personal_phone=ph||null;r.phone_verified=check.checked;draw();
          }catch(ex){status.textContent=String(ex?.message||ex).includes('shared_mail_not_personal')?tr('Это общая почта отдела, а не личная.','Це спільна пошта відділу, не особиста.','This is a shared department email, not personal.'):tr('Не удалось сохранить. Проверьте почту и телефон.','Не вдалося зберегти. Перевірте пошту й телефон.','Could not save. Check email and phone.');save.disabled=false;}};
        };
        links.append(personal);
      }
      card.append(links);list.append(card);
    }
  };
  search.addEventListener('input',draw);draw();
};
