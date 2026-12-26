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
  try { rows=await Api.rpc('work_contacts_list');if(!Array.isArray(rows))throw Error('invalid'); }
  catch (_) { if(route()==='contacts'&&list.isConnected)list.replaceChildren(el('div','card empty',tr('Не удалось загрузить контакты. Обновите страницу.','Не вдалося завантажити контакти. Оновіть сторінку.','Unable to load contacts. Refresh the page.')));return; }
  if(route()!=='contacts'||!list.isConnected)return;
  const draw=()=>{
    const q=search.value.toLocaleLowerCase().trim(), digits=q.replace(/\D/g,'');
    const shown=rows.filter(r=>!q||[r.name,r.department,r.responsibility,r.email,r.phone].some(v=>String(v||'').toLocaleLowerCase().includes(q))||(digits.length>=3&&String(r.phone||'').replace(/\D/g,'').includes(digits)));
    list.replaceChildren();
    if(!shown.length){list.append(el('div','card empty',tr('Контакты не найдены','Контакти не знайдено','No contacts found')));return;}
    let dept;
    for(const r of shown){
      if(dept!==r.department){dept=r.department;list.append(el('h3','wc-dept',dept));}
      const card=el('div','card wc-entry'), info=el('div','wc-name');
      info.append(el('strong',null,r.name),el('span','page-sub',r.responsibility));card.append(info);
      const links=el('div','wc-links');
      if(/^\+[0-9]{10,15}$/.test(r.phone||'')){const a=el('a',null,r.phone);a.href='tel:'+r.phone;links.append(a);}
      if(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(r.email||'')){const a=el('a',null,r.email);a.href='mailto:'+encodeURIComponent(r.email).replace('%40','@');links.append(a);}
      card.append(links);list.append(card);
    }
  };
  search.addEventListener('input',draw);draw();
};
