// Owner pilot. Existing bank journal and exchange remain unchanged.
function mountOwnerBankComparison(main, Api, lang, isoToday, initialAccount, nav = {}) {
  const tr=(ru,uk,en)=>lang==='uk'?uk:lang==='en'?en:ru;
  const action=main.querySelector('.bj-acts'), old=['#bjFlt','#bjTot','#bjList'].map(s=>main.querySelector(s));
  if(!action||old.some(n=>!n))return;
  const bankActions=[...main.querySelectorAll('#exportBtn,[data-sync]')];
  const button=document.createElement('button');button.type='button';button.className='btn btn-primary';button.textContent='1С + '+tr('Банк','Банк','Bank');action.prepend(button);button.setAttribute('aria-pressed','false');
  const panel=document.createElement('section');panel.id='bankCompare';panel.hidden=true;main.append(panel);
  const el=(tag,parent,txt,cls)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;parent.append(e);return e};
  const card=el('div',panel,undefined,'card bankcmp-card');
  const filters=el('div',card,undefined,'bankcmp-filters');
  const field=(name,tag)=>{const label=el('label',filters,name);const input=el(tag,label);return input};
  const sel=field(tr('Организация и счёт','Організація та рахунок','Company/account'),'select');sel.id='bankcmpAccount';
  const from=field(tr('С','З','From'),'input'),to=field(tr('По','По','To'),'input');from.type=to.type='date';from.id='bankcmpFrom';to.id='bankcmpTo';
  const today=isoToday(),year=today.slice(0,4);
  const currentMonth=()=>[today.slice(0,7)+'-01',today];
  const setDates=(a,b)=>{from.value=a;to.value=b};
  const validDate=x=>/^\d{4}-\d{2}-\d{2}$/.test(x||'')&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString().slice(0,10)===x;
  setDates(...currentMonth());
  if(nav.period){if(validDate(nav.period.from)&&validDate(nav.period.to))setDates(nav.period.from,nav.period.to);else setDates('','')}
  from.setAttribute('aria-label',tr('Дата с','Дата з','From date'));to.setAttribute('aria-label',tr('Дата по','Дата по','To date'));
  const monthBtn=el('button',filters,tr('Месяц','Місяць','Month'),'btn');monthBtn.type='button';const yearBtn=el('button',filters,tr('Год','Рік','Year'),'btn');yearBtn.type='button';
  const prevMonthBtn=el('button',filters,tr('Прошлый месяц','Минулий місяць','Previous month'),'btn');prevMonthBtn.type='button';
  const prevYearBtn=el('button',filters,tr('Прошлый год','Минулий рік','Previous year'),'btn');prevYearBtn.type='button';
  const refresh=el('button',filters,tr('Обновить','Оновити','Refresh'),'btn');refresh.type='button';
  const notice=el('div',card,undefined,'bankcmp-notice');notice.setAttribute('role','status');
  const sums=el('div',card,undefined,'bankcmp-totals');sums.id='bankcmpTotals';
  const scroll=el('div',panel,undefined,'bankcmp-scroll');
  const table=el('table',scroll,undefined,'bankcmp-table');
  const hr=el('tr',el('thead',table));
  for(const txt of [tr('Дата / счёт','Дата / рахунок','Date / account'),tr('Документ 1С','Документ 1С','1C document'),tr('Банк · выписка','Банк · виписка','Bank statement'),tr('Сверка','Звірка','Review')])el('th',hr,txt);
  const rows=el('tbody',table);rows.id='bankcmpRows';const more=el('button',panel,tr('Показать ещё','Показати ще','Show more'),'btn');more.type='button';more.hidden=true;
  let selectedRef=nav.preferred||"",openedOnce=false,open=false,epoch=0,accounts=[],ready=false,snapshot=null,offset=0,busy=false,chunk=null,chunkDone=false;const totalsByPeriod=new Map(),quarantineByPeriod=new Map();
  const chunkFor=end=>({from:from.value>end.slice(0,7)+'-01'?from.value:end.slice(0,7)+'-01',to:end});
  const dayBefore=x=>new Date(Date.parse(x)-86400000).toISOString().slice(0,10);
  const label={statement_candidate:tr('Дата и сумма совпали · проверить получателя','Дата й сума збіглися · перевірити отримувача','Date and amount match · review payee'),bank_adonai_only:tr('Уже внесено в Адонай · нет документа 1С','Вже внесено в Адонай · немає документа 1С','Already recorded in Adonai · no 1C document'),confirmed_group:tr('Подтверждено владельцем: перевод и комиссия','Підтверджено власником: переказ і комісія','Owner confirmed: transfer and fee'),group_changed:tr('Связанные документы изменились · проверить','Пов’язані документи змінено · перевірити','Linked documents changed · review'),candidate:tr('Совпадает по реквизитам · проверить','Збіг за реквізитами · перевірити','Candidate · review'),difference_candidate:tr('Возможное расхождение суммы','Можлива розбіжність суми','Amount differs · review'),bank_unavailable:tr('Нет загруженной выписки','Немає завантаженої виписки','Statement not loaded'),bank_day_unverified:tr('Выписка за этот день не подтверждена','Виписку за цей день не підтверджено','Statement for this day unverified'),bank_day_observed:tr('Есть операции банка за день · полнота не подтверждена','Є операції банку за день · повноту не підтверджено','Bank operations observed · completeness unverified'),onec_only:tr('Нет подтверждения банка','Немає підтвердження банку','Not bank-confirmed'),bank_only:tr('Нет соответствия 1С','Немає відповідності 1С','No 1C match'),unposted:tr('Не проведён','Не проведено','Not posted'),unpaid:tr('Не оплачен','Не оплачено','Unpaid'),removed:tr('Удалён / отменён в источнике','Видалено / скасовано у джерелі','Removed in source'),quarantine:tr('Нужна проверка реквизитов','Потрібна перевірка реквізитів','Check source fields')};
  const money=(v,cur)=>v===null||v===undefined?'—':Number(v).toLocaleString(lang==='en'?'en-GB':'uk-UA',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+(cur||'');
  const clear=msg=>{rows.replaceChildren();sums.replaceChildren();notice.textContent=msg;offset=0;snapshot=null;chunk=null;chunkDone=false;totalsByPeriod.clear();quarantineByPeriod.clear();more.hidden=true;busy=false};
  function details(cell,doc,currency,empty){
    if(!doc){el('span',cell,empty,'muted');return}
    el('b',cell,doc.doc_number||tr('Без номера','Без номера','Unnumbered'));
    if(doc.party)el('div',cell,doc.party,'bankcmp-party');
    if(doc.manual){
      if(doc.operation_at)el('div',cell,tr('Время: ','Час: ','Time: ')+String(doc.operation_at).replace('T',' '),'muted');
      if(doc.category&&doc.category!==doc.party)el('div',cell,tr('Категория: ','Категорія: ','Category: ')+doc.category,'muted');
      if(doc.txn_amount!=null)el('div',cell,tr('Сумма операции: ','Сума операції: ','Transaction amount: ')+money(doc.txn_amount,doc.txn_currency),'muted');
      if(doc.balance_after!=null)el('div',cell,tr('Остаток после: ','Залишок після: ','Balance after: ')+money(doc.balance_after,doc.balance_currency),'muted');
    }
    if(Array.isArray(doc.documents))for(const d of doc.documents)el('div',cell,[d.doc_number,d.party,money(d.amount,currency)].filter(Boolean).join(' · '),'bankcmp-party');
    if(doc.amount!==null&&doc.amount!==undefined)el('strong',cell,money(doc.amount,currency),'bankcmp-money');
    else if(doc.doc_amount!==null&&doc.doc_amount!==undefined)el('div',cell,money(doc.doc_amount,currency)+' · '+tr('не входит в итоги','не входить до підсумків','excluded from totals'),'muted');
    else el('span',cell,'—','muted');
  }
  function render(r,append){
    if(!append)rows.replaceChildren();
    for(const x of r.rows){
      const rr=el('tr',rows);rr.dataset.state=x.status;
      const meta=el('td',rr);el('b',meta,x.day||'—');el('div',meta,[x.company,x.account_label].filter(Boolean).join(' · '),'bankcmp-party');el('span',meta,x.direction==='C'?tr('Приход','Надходження','Credit'):tr('Расход','Витрата','Debit'),'muted');
      details(el('td',rr),x.onec,x.currency,tr('Нет документа 1С','Немає документа 1С','No 1C document'));
      details(el('td',rr),x.bank,x.currency,x.status==='bank_unavailable'?tr('Выписка не загружена','Виписку не завантажено','Statement not loaded'):tr('Не подтверждено','Не підтверджено','Unconfirmed'));
      const status=el('td',rr);el('span',status,label[x.status]||tr('Проверить','Перевірити','Review'),'bankcmp-status');
      if(x.onec?.amount!=null&&x.bank?.amount!=null&&Number(x.onec.amount)!==Number(x.bank.amount))el('div',status,money(Number(x.bank.amount)-Number(x.onec.amount),x.currency),'bankcmp-diff');
    }
    const key=chunk.from+'|'+chunk.to;
    totalsByPeriod.set(key,r.totals||[]);quarantineByPeriod.set(key,r.quarantine||[]);
    const merged=new Map();
    for(const list of totalsByPeriod.values())for(const v of list){const key=[v.source,v.currency,v.direction].join('|'),old=merged.get(key)||{...v,cents:0};old.cents+=Math.round(Number(v.amount)*100);merged.set(key,old)}
    const allTotals=[...merged.values()].map(v=>({...v,amount:v.cents/100}));
    sums.replaceChildren();
    for(const source of ['1c','bank']){
      const block=el('div',sums,undefined,'bankcmp-total');el('b',block,source==='1c'?tr('Учёт 1С','Облік 1С','1C ledger'):tr('Загружено из банка','Завантажено з банку','Loaded bank operations'));
      const data=allTotals.filter(x=>x.source===source);
      if(!data.length)el('div',block,tr('Нет данных за период','Немає даних за період','No data for period'),'muted');
      else for(const v of data)el('div',block,(v.direction==='C'?tr('Приход: ','Надходження: ','Credit: '):tr('Расход: ','Витрата: ','Debit: '))+money(v.amount,v.currency));
    }
    const q=[...quarantineByPeriod.values()].flat().reduce((n,x)=>n+Number(x.n),0);
    notice.textContent=tr('Данные 1С и банка показаны отдельно. Совпадения предварительные; полнота выписки не подтверждена.','Дані 1С та банку показано окремо. Збіги попередні; повноту виписки не підтверджено.','Sources shown separately. Matches are candidates; statement completeness is unverified.')+(q?' '+tr('Документов с неподтверждёнными реквизитами: ','Документів з непідтвердженими реквізитами: ','Records requiring review: ')+q+'.':'');
    offset+=r.rows.length;snapshot=r.snapshot;chunkDone=offset>=r.count;const lastChunk=chunk.from<=from.value;
    // All amounts refer to loaded calendar slices, never an invented annual total.
    if(accounts.find(x=>x.ref===sel.value)?.manual_statement)notice.textContent+=' '+tr('Выписка загружена из файла, не банковское API.','Виписку завантажено з файлу, не API банку.','Statement uploaded from file, not bank API.');
    const selected=accounts.find(x=>x.ref===sel.value), info=nav.meta?.[sel.value];
    if(selected?.provider==='abank'){
      if(validDate(info?.history_from))notice.textContent+=' '+tr('Период онлайн-загрузки А-Банка начинается с ','Період онлайн-завантаження А-Банку починається з ','A-Bank online import starts on ')+info.history_from+'.';
      if(validDate(info?.last_op_date))notice.textContent+=' '+tr('Последняя загруженная операция: ','Остання завантажена операція: ','Last loaded operation: ')+info.last_op_date+'.';
      else if(info)notice.textContent+=' '+tr('Нет загруженных операций по счёту; это не подтверждает нулевой оборот.','Немає завантажених операцій за рахунком; це не підтверджує нульовий оборот.','No loaded operations; this does not prove zero turnover.');
    }
    if(r.count===0)notice.textContent+=' '+tr('За выбранный отрезок нет загруженных документов.','За вибраний відрізок немає завантажених документів.','No loaded documents for this slice.');
    notice.textContent+=' '+tr('Итоги загруженных периодов: ','Підсумки завантажених періодів: ','Loaded-period totals: ')+chunk.from+' — '+to.value+'.'+(lastChunk?'':(' '+tr('Для более ранних документов нажмите ниже.','Для попередніх документів натисніть нижче.','Show earlier records below.')));
    more.hidden=chunkDone&&lastChunk;more.textContent=chunkDone&&!lastChunk?tr('Предыдущий месяц','Попередній місяць','Previous month'):tr('Показать ещё','Показати ще','Show more');more.disabled=false;busy=false;
  }
  async function load(append=false){
    if(!open||!ready||!panel.isConnected)return;
    if(append&&busy)return;
    const n=++epoch;
    if(!append)clear(tr('Загрузка…','Завантаження…','Loading…'));
    if(!from.value||!to.value||from.value>to.value||(Date.parse(to.value)-Date.parse(from.value))/86400000>366){clear(tr('Выберите период до года.','Виберіть період до року.','Choose a period up to a year.'));return;}
    if(!sel.value||!accounts.some(x=>x.ref===sel.value)){clear(tr('Выберите счёт для сверки.','Виберіть рахунок для звірки.','Select an account to reconcile.'));return}
    selectedRef=sel.value;
    if(nav.onAccount)nav.onAccount(selectedRef);
    if(!append&&nav.onPeriod)nav.onPeriod(from.value,to.value);
    if(!append||!chunk){chunk=chunkFor(to.value)}else if(chunkDone){if(chunk.from<=from.value)return;chunk=chunkFor(dayBefore(chunk.from));offset=0;snapshot=null;chunkDone=false}
    busy=true;more.disabled=true;
    try{
      let add=append;
      for(;;){
        const r=await Api.rpc('bank_compare_preview_20261231',{p:{action:'page',account:sel.value||null,from:chunk.from,to:chunk.to,offset:add?offset:0,snapshot:add?snapshot:null,limit:100}});
        if(!open||n!==epoch||!panel.isConnected)return;
        if(!r||!Array.isArray(r.rows)||!r.snapshot||(add&&snapshot&&r.snapshot!==snapshot))throw Error('snapshot');
        render(r,add);
        // For a quiet account, don't make the user click through every empty month of a selected year.
        if(Number(r.count)!==0||r.rows.length||chunk.from<=from.value)break;
        chunk=chunkFor(dayBefore(chunk.from));offset=0;snapshot=null;chunkDone=false;add=true;
        busy=true;more.disabled=true;
        notice.textContent+=' '+tr('Проверяем предыдущий отрезок: ','Перевіряємо попередній відрізок: ','Checking earlier slice: ')+chunk.from+' — '+chunk.to+'.';
      }
    }catch(e){if(open&&n===epoch)clear(tr('Не удалось получить сверку или данные изменились. Нажмите «Обновить».','Не вдалося отримати звірку або дані змінилися. Натисніть «Оновити».','Could not load or source changed. Refresh.'));}
  }
  async function show(){
    if((openedOnce||!nav.autoOpen)&&nav.getPeriod){
      const p=nav.getPeriod();
      if(validDate(p?.from)&&validDate(p?.to))setDates(p.from,p.to);
    }
    openedOnce=true;open=true;ready=false;button.setAttribute('aria-pressed','true');button.textContent=tr('Только банк','Тільки банк','Bank only');old.forEach(n=>n.style.display='none');bankActions.forEach(n=>n.style.display='none');panel.hidden=false;sel.disabled=true;clear(tr('Загружаем счета…','Завантажуємо рахунки…','Loading accounts…'));const n=++epoch;
    try{
      const d=await Api.rpc('bank_compare_preview_20261231',{p:{action:'directory'}});
      if(!open||n!==epoch||!panel.isConnected)return;
      if(!d||!Array.isArray(d.accounts))throw Error('directory');
      const level=nav.level||(initialAccount?'account':'all'), allowed=new Set(nav.refs||[]);
      // Exact bank connection references come from the authorized account list. Never choose by IBAN suffix.
      accounts=d.accounts.filter(a=>level==='all'||allowed.has(a.ref)||(level==='company'&&nav.companyName&&a.provider==='1c'&&a.company===nav.companyName));
      sel.replaceChildren();
      const choice=el('option',sel,tr('Выберите счёт','Виберіть рахунок','Select account'));choice.value='';choice.disabled=true;
      for(const a of accounts){const o=el('option',sel,a.company+' '+a.label+' · '+(a.provider==='abank'?'А-Банк':a.provider==='privat'?'ПриватБанк':a.provider==='1c'?'1С':a.provider)+(a.manual_statement?' · '+tr('выписка из файла','виписка з файлу','uploaded statement'):'')+(a.has_bank?'':' · '+tr('без подключения','без підключення','not connected')));o.value=a.ref}
      ready=true;sel.disabled=false;
      let preferred='',period=null;try{preferred=sessionStorage.getItem('adonai.bankcmp.preselect')||'';const rawPeriod=sessionStorage.getItem('adonai.bankcmp.preselectPeriod');sessionStorage.removeItem('adonai.bankcmp.preselect');sessionStorage.removeItem('adonai.bankcmp.preselectPeriod');if(rawPeriod)period=JSON.parse(rawPeriod)}catch(_){}
      let first=null;
      if(level==='all'&&preferred){
        first=accounts.find(x=>x.ref===preferred)||null;
        setDates(...currentMonth()); // Cash card deep link owns its independently chosen period.
        if(period?.account===preferred && first?.manual_statement && validDate(period.last) && period.last<today.slice(0,7)+'-01')
          setDates(period.last.slice(0,7)+'-01',new Date(Date.UTC(Number(period.last.slice(0,4)),Number(period.last.slice(5,7)),0)).toISOString().slice(0,10));
      }else if(selectedRef){
        first=accounts.find(x=>x.ref===selectedRef)||null;
      }else if(level!=='all'){
        const connected=accounts.filter(a=>allowed.has(a.ref));
        first=connected.length===1?connected[0]:accounts.length===1?accounts[0]:null;
      }
      if(first){sel.value=first.ref;load()}
      else if(accounts.length){sel.value='';clear(tr('Выберите счёт для сверки.','Виберіть рахунок для звірки.','Select an account to reconcile.'))}
      else {sel.disabled=true;clear(tr('Не удалось подтвердить счёт этой организации для сверки.','Не вдалося підтвердити рахунок цієї організації для звірки.','Could not verify an account for this organization.'))}
    }catch(e){if(open&&n===epoch)clear(tr('Список счетов не получен.','Перелік рахунків не отримано.','Could not load accounts.'));}
  }
  button.onclick=()=>{if(open){open=false;epoch++;ready=false;panel.hidden=true;old.forEach(n=>n.style.display='');bankActions.forEach(n=>n.style.display='');button.setAttribute('aria-pressed','false');button.textContent='1С + '+tr('Банк','Банк','Bank');clear('');if(nav.onBankOnly)nav.onBankOnly()}else show()};
  for(const n of [sel,from,to])n.onchange=()=>load();refresh.onclick=()=>load();
  monthBtn.onclick=()=>{setDates(...currentMonth());load()};
  yearBtn.onclick=()=>{setDates(year+'-01-01',today);load()};
  prevMonthBtn.onclick=()=>{const end=dayBefore(today.slice(0,7)+'-01');setDates(end.slice(0,7)+'-01',end);load()};
  prevYearBtn.onclick=()=>{const y=String(Number(year)-1);setDates(y+'-01-01',y+'-12-31');load()};
  more.onclick=()=>load(true);
  // Start in read-only comparison in the common journal; keep previous bank-only view one button away.
  if(!initialAccount||nav.autoOpen)show();
}
