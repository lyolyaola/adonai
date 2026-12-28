// Adonai accounting. Values in integer kopecks when aggregating on the client.
window.renderLedger = async function(main,{Api,esc:E,money,isoToday,fmtD,lang}){
 const T=(ru,uk,en)=>lang==='uk'?uk:lang==='en'?en:ru;
 const names={osv:T("Оборотно-сальдовая ведомость","Оборотно-сальдова відомість","Trial balance"),grid:T("Шахматка","Шахова відомість","Debit / credit matrix"),book:T("Главная книга","Головна книга","General ledger"),analysis:T("Анализ счёта","Аналіз рахунку","Account analysis"),card:T("Карточка счёта","Картка рахунку","Account card"),docs:T("Журнал проводок","Журнал проведень","Journal entries"),plan:T("План счетов","План рахунків","Chart of accounts"),contracts:T("Договоры","Договори","Contracts"),checks:T("Журнал проверок","Журнал перевірок","Check history")};
 const title=T("Бухгалтерия","Бухгалтерія","Accounting"),all=T("Все организации","Усі організації","All companies"),tot=T("Итого","Разом","Total"),dt=T("Дт","Дт","Dr"),ct=T("Кт","Кт","Cr"),acct=T("Счёт","Рахунок","Account"),open=T("На начало","На початок","Opening"),end=T("На конец","На кінець","Closing"),turn=T("Обороты","Обороти","Turnover"),date=T("Дата","Дата","Date"),empty=T("Нет данных за выбранный период","Немає даних за вибраний період","No data in this period");
 const root=document.createElement('section');root.className='ld';main.replaceChildren(root);
 let tab='osv',from=isoToday().slice(0,7)+'-01',to=isoToday(),company='',account='311',pair=null,page=0,version=0,data,detail,expanded=new Set(),back=null;
 const go=window.donaiGo&&donaiGo('ledger');if(go){if(names[go.tab])tab=go.tab;if(go.from){from=go.from;to=go.to}}
 const $=s=>root.querySelector(s),rpc=(mode,extra={})=>Api.rpc('ledger_review',{p:{mode,from,to,company,...extra}});
 const cents=x=>Math.round(Number(x||0)*100), cash=x=>money(x/100), num=x=>x?cash(x):'—', signed=x=>x?cash(Math.abs(x))+' '+(x>0?dt:ct):'—';
 const label=r=>r[lang]||r.ru||r.code, opts=(rows,v)=>rows.map(([k,n])=>'<option value="'+E(k)+'"'+(v===k?' selected':'')+'>'+E(n)+'</option>').join('');
 const btn=(cmd,text,klass='')=>'<button type="button" data-do="'+E(cmd)+'" class="'+klass+'">'+E(text)+'</button>';
 const table=(headers,rows)=>rows.length?'<div class="ldscroll" tabindex="0"><table><thead><tr>'+headers.map(h=>'<th>'+E(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>':'<p class="ldnote">'+empty+'</p>';
 const tr=(a,k='')=>'<tr class="'+k+'">'+a.map(x=>'<td>'+x+'</td>').join('')+'</tr>';
 const box=(a,b)=>'<div><small>'+E(a)+'</small><strong>'+E(b)+'</strong></div>';
 const warn=(s,bad=false)=>'<p class="ldnote '+(bad?'ldwarn':'')+'">'+E(s)+'</p>';
 const sum=(a,key)=>a.reduce((s,r)=>s+cents(r[key]),0);
 const cards=()=>data.accounts.map(r=>[r.code,r.code+' · '+label(r)]);
 const accountName=k=>cards().find(r=>r[0]===k)?.[1]||k;
 const matches=k=>k===account||data.accounts.some(x=>x.code===k&&x.parent===account);
 const pairBtn=(d,c,n)=>n?btn('pair:'+d+':'+c,cash(n)):'—';
 const accountBtn=k=>btn('account:'+k,accountName(k));
 const keys=['od','oc','td','tc','cd','cc'];
 function osv(){
 const rows=data.gl.rows.filter(r=>keys.some(k=>cents(r[k]))),tops=rows.filter(r=>r.is_top),out=[];
 function line(r){let toggle=r.has_sub?btn('toggle:'+r.code,expanded.has(r.code)?'−':'+','ldtoggle'):'';out.push(tr([toggle+accountBtn(r.code),...keys.map(k=>num(cents(r[k])))],r.is_top?'':'ldsub'))}
 for(const r of tops){line(r);if(expanded.has(r.code))rows.filter(x=>!x.is_top&&x.top===r.code).forEach(line)}
 let sums=keys.map(k=>sum(tops,k));if(tops.length)out.push(tr([tot,...sums.map(num)],'ldtotal'));
 let ok=sums[0]===sums[1]&&sums[2]===sums[3]&&sums[4]===sums[5]&&sums[2]===sum(data.matrix,'amt');
 return (tops.length?warn(ok?T('Дебет и кредит равны. Обороты совпадают с шахматкой.','Дебет і кредит рівні. Обороти збігаються з шаховою відомістю.','Debits, credits and matrix totals agree.'):T('Расхождение итогов','Розбіжність підсумків','Totals differ'),!ok):'')+table([acct,...[open,turn,end].flatMap(x=>[x+' · '+dt,x+' · '+ct])],out)
 }
 function grid(){
 let a=data.matrix,ds=[...new Set(a.map(r=>r.dt))].sort(),cs=[...new Set(a.map(r=>r.ct))].sort(),out=[];
 for(let d of ds){let b=a.filter(r=>r.dt===d);out.push(tr([accountBtn(d),...cs.map(c=>pairBtn(d,c,sum(b.filter(r=>r.ct===c),'amt'))),num(sum(b,'amt'))]))}
 if(ds.length)out.push(tr([tot,...cs.map(c=>num(sum(a.filter(r=>r.ct===c),'amt'))),num(sum(a,'amt'))],'ldtotal'));
 return table([dt+' ↓ / '+ct+' →',...cs.map(c=>ct+' '+c),tot],out)
 }
 function book(){
 let a=data.matrix.filter(r=>matches(r.dt)||matches(r.ct)),g=data.gl.rows.find(x=>x.code===account),start=cents(g?.od)-cents(g?.oc),bal=start,out=[],d=0,c=0;
 for(let m of [...new Set(a.map(x=>x.mon))].sort()){let b=a.filter(r=>r.mon===m),i=sum(b.filter(r=>matches(r.dt)),'amt'),e=sum(b.filter(r=>matches(r.ct)),'amt');out.push(tr([m,signed(bal),num(i),num(e),signed(bal+i-e)]));bal+=i-e;d+=i;c+=e}
 out.push(tr([tot,signed(start),num(d),num(c),signed(bal)],'ldtotal'));return table([T('Месяц','Місяць','Month'),open,dt,ct,end],out)
 }
 function analysis(){
 const a=data.matrix.filter(r=>matches(r.dt)||matches(r.ct)),pairs=new Map();
 a.forEach(r=>{let key=r.dt+':'+r.ct;pairs.set(key,(pairs.get(key)||0)+cents(r.amt))});
 const out=[...pairs].sort().map(([k,v])=>{let [d,c]=k.split(':');return tr([E(accountName(d)),E(accountName(c)),matches(d)?pairBtn(d,c,v):'—',matches(c)?pairBtn(d,c,v):'—'])});
 if(out.length)out.push(tr([tot,'',num(sum(a.filter(r=>matches(r.dt)),'amt')),num(sum(a.filter(r=>matches(r.ct)),'amt'))],'ldtotal'));return table([dt,ct,turn+' · '+dt,turn+' · '+ct],out)
 }

 // Review explicit payment periods only. Never treat an invoice or contract date as a period.
 const monthRoots=['січ|янв','лют|фев','берез|бер$|март|мар$','квіт|апр','трав|май|мая','черв|июн','лип|июл','серп|авг','верес|вер$|сент|сен$','жовт|жов$|окт','листоп|лис$|нояб|ноя$','груд|дек'].map(s=>new RegExp('^(?:'+s+')','iu'));
 function periods(r){
   if(r.src!=='bank')return [];
   const [year,month]=String(r.d).split('-').map(Number);
   if(!year||!month)return [];
   const flags=new Set();
   const re=/(?:^|[^\p{L}\d])(?:за|період|период|пдв|ндс|єсв|есв|пдфо|ндфл|вз|взбір)\s*[:№-]?\s*(0?[1-9]|1[0-2]|[а-яёіїєґ]{3,12})(?:\s+|[./-]\s*)(?:місяць\s+|месяц\s+)?(20\d{2})(?!\d)/giu;
   for(const m of String(r.purpose||'').matchAll(re)){
     const mm=Number(m[1])||monthRoots.findIndex(x=>x.test(m[1]))+1;
     if(!mm)continue;
     const age=(year-Number(m[2]))*12+month-mm;
     if(age<0||age>=12)flags.add(String(mm).padStart(2,'0')+'.'+m[2]);
   }
   return [...flags];
 }
 const review=T('Проверить период','Перевірити період','Review period');
 function mark(r){
   const p=periods(r);
   return p.length?'<div class="ldnote ldwarn">'+E(review+' · '+p.join(', '))+'</div>':'';
 }
 async function reviewPayments(ticket){
   const host=$('#ldreview');
   const active=()=>ticket===version&&root.isConnected&&host.isConnected;
   let count=0,total,issues=[],refs=[];
   const heading=T('Проверка назначений платежей','Перевірка призначень платежів','Payment reference review');
   const rule=T('Период в назначении наступит позже месяца платежа или отстаёт на год и более. Сверьте с платёжным поручением. Возможна оплата задолженности.','Період у призначенні пізніший за місяць платежу або відстає на рік чи більше. Звірте з платіжною інструкцією. Можлива сплата боргу.','The stated period is in the future or at least a year earlier. Check the payment order for possible arrears.');
   function show(message,bad){
     host.innerHTML=warn(heading+' · '+message,bad)+(issues.length?warn(rule)+table([date,T('Организация и документ','Організація та документ','Company and document'),T('Сумма, грн','Сума, грн','Amount, UAH'),review,T('Назначение','Призначення','Payment reference')],issues):'');
   }
   try{
     for(let i=0;active();i++){
       const a=await rpc('docs',{page:i});
       if(!active())return;
       if(i===0)total=Number(a.n);
       if(!Number.isSafeInteger(total)||total!==Number(a.n)||a.rows.length!==Math.min(100,total-count))throw Error('incomplete');
       for(const r of a.rows){
         if(r.src==='bank'&&/догов|згідно з дог\./iu.test(r.purpose||''))refs.push(tr([E(fmtD(r.d)),E([r.company,r.num].filter(Boolean).join(' · ')),E(r.who||'—'),E(money(r.amount)),'<div class="lddoc">'+E(r.purpose)+'</div>']));
         const p=periods(r);
         if(!p.length)continue;
         issues.push(tr([E(fmtD(r.d)),E([r.company,r.num].filter(Boolean).join(' · ')),E(money(r.amount)),'<strong class="ldwarn">'+E(p.join(', '))+'</strong>','<div class="lddoc">'+E(r.purpose)+'</div>']));
       }
       count+=a.rows.length;
       if(count===total){
         show(T('Проводок','Проведень','Entries')+' '+count+' · '+review+' '+issues.length,issues.length>0);
         if(refs.length)host.innerHTML+='<details class="ldnote"><summary>'+T('Упоминания договоров в платежах','Згадки договорів у платежах','Contract references in payments')+' · '+refs.length+'</summary>'+table([date,T('Документ','Документ','Document'),T('Контрагент','Контрагент','Partner'),'UAH',T('Назначение','Призначення','Reference')],refs)+'</details>';
         return;
       }
       host.textContent=heading+' · '+count+' / '+total;
     }
   }catch(e){
     if(active())show(T('Проверка неполная. Нажмите «Обновить».','Перевірка неповна. Натисніть «Оновити».','Review incomplete. Refresh to retry.'),true);
   }
 }
 function docs(){
 const a=detail,card=tab==='card';
 let out=a.rows.map(r=>tr([E(fmtD(r.d)),'<div class="lddoc"><b>'+E([r.src==='bank'?T('Банк','Банк','Bank'):T('Касса','Каса','Cash'),r.num,r.company].filter(Boolean).join(' · '))+'</b><small>'+E([r.who,r.purpose].filter(Boolean).join(' · '))+'</small>'+mark(r)+'</div>',E(r.dt),E(r.ct),...(card?[num(cents(r.debit)),num(cents(r.credit)),signed(cents(r.running))]:[num(cents(r.amount))])]));
 const totals=card?box(open,signed(cents(a.opening)))+box(dt,money(a.debit))+box(ct,money(a.credit))+box(end,signed(cents(a.opening)+cents(a.debit)-cents(a.credit))):box(T('Проводок','Проведень','Entries'),a.n)+box(tot,money(a.sum));
 return (pair?warn(dt+' '+pair.dt+'  /  '+ct+' '+pair.ct):'')+'<div class="ldstats">'+totals+'</div>'+table([date,T('Документ','Документ','Document'),dt,ct,...(card?[turn+' '+dt,turn+' '+ct,T('Сальдо','Сальдо','Balance')]:[T('Сумма','Сума','Amount')])],out)+(a.n>100?'<div class="ldbar">'+(page?btn('prev','← '+T('Назад','Назад','Previous')):'')+'<span>'+(page*100+1)+'–'+Math.min((page+1)*100,a.n)+' / '+a.n+'</span>'+(page*100+100<a.n?btn('next',T('Далее','Далі','Next')+' →'):'')+'</div>':'')
 }
 
 const contracts=()=>'<div id="ldcontracts">'+warn(T('Загрузка…','Завантаження…','Loading…'))+'</div>';
 async function partners(ticket){
   const host=$('#ldcontracts'), active=()=>ticket===version&&host?.isConnected;
   const link=c=>'<a href="#/counterparties/'+Number(c.id)+'">'+E(c.name)+'</a>';
   const heading=T('Контрагент','Контрагент','Partner'), firm=T('Организация','Організація','Company');
   const endDate=T('Действует до','Діє до','Valid until'), basis=T('Где хранится оригинал','Де зберігається оригінал','Original document location');
   try{
     const list=await Api.select('site_counterparties',[['select','id,name,code,kind,accounts'],['order','name.asc,id.asc']],{count:true,range:[0,999]});
     const cards=list.data;
     while(cards.length<list.total){
       if(!active())return;
       const {data:more}=await Api.select('site_counterparties',[['select','id,name,code,kind,accounts'],['order','name.asc,id.asc']],{range:[cards.length,cards.length+999]});
       if(!more?.length)throw Error('incomplete');
       cards.push(...more);
     }
     if(cards.length!==list.total||cards.some(c=>!Array.isArray(c.accounts)))throw Error('incomplete');
     const byId=new Map(cards.map(c=>[String(c.id),c])), shared=new Map(), flags=[];
     for(const c of cards)for(const a of new Set(c.accounts)){
       if(!shared.has(a))shared.set(a,[]);
       shared.get(a).push(c);
     }
     for(const [a,cs] of shared)if(cs.length>1)flags.push(tr(['…'+E(a.slice(-4)),cs.map(link).join('<br>')]));
     if(!active())return;
     if(tab==='checks'){
       host.innerHTML=flags.length?warn(T('Весь справочник · один IBAN у нескольких контрагентов. Сверьте получателя перед оплатой.','Увесь довідник · спільний IBAN. Перевірте одержувача до оплати.','Directory-wide · shared IBAN. Verify the payee before payment.'),true)+table(['IBAN',heading],flags):'';
       return;
     }
     const query=[['select','*'],['order','signed_on.desc,id.asc']];
     if(company)query.push(['company_id','eq.'+company]);
     const rows=[];
     do{
       const res=await Api.select('partner_contracts',query,{range:[rows.length,rows.length+999],count:true});
       if(!active())return;
       rows.push(...res.data);
       if(res.total===null||(!res.data.length&&rows.length<res.total))throw Error('incomplete');
       if(rows.length>=res.total)break;
     }while(active());
     const editable=await Api.rpc('contract_write_allowed');
     if(!active())return;
     const companies=data.gl.companies;
     const renderRows=q=>table([firm,heading,'№',date,endDate,basis],rows.flatMap(r=>{
       const c=byId.get(String(r.counterparty_id)),name=companies.find(b=>b.id===r.company_id)?.name||'—';
       if(q&&![name,c?.name,c?.code,r.number,r.evidence].join(' ').toLowerCase().includes(q))return [];
       return [tr([E(name),c?link(c):'—',E(r.number),E(fmtD(r.signed_on)),r.ends_on?'<span class="'+(r.ends_on<isoToday()?'ldwarn':'')+'">'+E(fmtD(r.ends_on))+'</span>':'—','<div class="lddoc">'+E(r.evidence)+'</div>'])];
     }));
     const choose=T('Выберите…','Виберіть…','Select…');
     const fields=editable?'<details class="ldnote"><summary>'+T('Добавить по оригиналу','Додати за оригіналом','Add from original')+'</summary><form class="ldbar" id="contractAdd"><label>'+firm+'<select data-native name="company_id" required>'+opts([['',choose],...companies.map(b=>[b.id,b.name])],company)+'</select></label><label>'+heading+'<select data-native name="counterparty_id" required>'+opts([['',choose],...cards.filter(c=>c.kind!=="shop").map(c=>[String(c.id),c.name+" · "+(c.code||"")])],'')+'</select></label><label>№ <input name="number" required maxlength="80"></label><label>'+date+' <input type="date" name="signed_on" required></label><label>'+endDate+' <input type="date" name="ends_on"></label><label>'+basis+' <input name="evidence" required maxlength="350"></label><button type="submit">'+T('Сохранить','Зберегти','Save')+'</button><span role="alert"></span></form></details>':'';
     host.innerHTML=warn(T('Все даты · только внесённые договоры. Упоминания в платежах смотрите в журнале проверок.','Усі дати · лише внесені договори. Згадки в платежах дивіться у журналі перевірок.','All dates · registered contracts only. See check history for payment references.'))+fields+'<div class="ldnote"><input type="search" id="contractFind" placeholder="'+heading+' / №"></div><div id="contractRows"></div>';
     const search=$('#contractFind'),box=$('#contractRows');
     search.oninput=()=>{box.innerHTML=rows.length?renderRows(search.value.trim().toLowerCase()):warn(T('Договоры ещё не внесены','Договори ще не внесені','No contracts registered'))};
     search.oninput();
     const form=$('#contractAdd');
     if(form)form.onsubmit=async e=>{
       e.preventDefault();
       const body=Object.fromEntries(new FormData(form)), submit=form.querySelector('[type=submit]'),err=form.querySelector('[role=alert]');
       if(submit.disabled)return;
       submit.disabled=true;
       try{
         body.ends_on=body.ends_on||null;
         body.number=body.number.trim();body.evidence=body.evidence.trim();
         if(!body.number||!body.evidence||!body.counterparty_id||!body.company_id||body.ends_on&&body.ends_on<body.signed_on)throw Error();
         await Api.addContract(body);
         if(active()){company=body.company_id;load(true)}
       }catch{submit.disabled=false;err.textContent=T('Проверьте даты, реквизиты, права и дубли. Перед повтором обновите список.','Перевірте дати, реквізити, права й дублікати. Оновіть список.','Check dates, fields, access and duplicates. Refresh before retrying.')}
     };
   }catch{if(active())host.innerHTML=warn(T('Не удалось проверить справочник. Обновите страницу.','Не вдалося перевірити довідник. Оновіть сторінку.','Directory check unavailable. Refresh.'),true)}
 }
 function checks(){
 const stamp=t=>new Date(t).toLocaleString('uk-UA',{timeZone:'Europe/Kyiv',dateStyle:'short',timeStyle:'short'});
 const defs={diff:T('Расхождения','Розбіжності','Differences'),missing:T('Нет остатков','Немає залишків','Missing balances'),gaps:T('Пропуск выписки','Пропуск виписки','Missing statement'),dup:T('Дубли','Дублікати','Duplicates'),unp:T('Без проводки','Без проведення','Unposted'),sync:T('Проверить подключение и токен','Перевірити підключення й токен','Check connection and token'),seq:T('Проводки требуют проверки','Перевірити проведення','Review posting order')};
 let out=detail.rows.map(r=>tr([E(fmtD(r.day)),E(stamp(r.run_at)),E(r.n),E(r.pending),r.errors?'<details><summary>'+E(r.errors)+' · '+T('Проверить','Перевірити','Review')+'</summary>'+(r.issues||[]).map(i=>'<p>'+E(i.name)+(i.tail?' · …'+E(i.tail):'')+'<br>'+Object.keys(defs).filter(k=>i[k]).map(k=>defs[k]+(typeof i[k]==='number'?' × '+i[k]:'')).join(', ')+'</p>').join('')+'</details>':r.pending?T('Предварительно','Попередньо','Provisional'):T('Сходится','Збігається','Matched')]));
 return '<div id="ldcontracts"></div><div id="ldreview" role="status">'+warn(T('Проверяем назначения…','Перевіряємо призначення…','Checking payment references…'))+'</div>'+(!detail.last||Date.now()-Date.parse(detail.last)>26*3600000?warn(T('Нет свежей сверки','Немає свіжої звірки','Check overdue'),true):'')+warn(T('Банк · три предыдущих дня при каждом запуске. Раскройте результат для деталей. Предварительные остатки ещё не подтверждены банком.','Банк · три попередні дні за кожного запуску. Розгорніть результат для деталей. Попередні залишки ще не підтверджені банком.','Bank · previous three days per run. Expand for details. Provisional balances are not final.'))+table([date,T('Проверено · Киев','Перевірено · Київ','Run · Kyiv'),T('Счетов','Рахунків','Accounts'),T('Предварительно','Попередньо','Provisional'),T('Результат','Результат','Result')],out)
 }
 function plan(){return table([acct,T('Название','Назва','Name'),T('Основной счёт','Основний рахунок','Parent'),T('Тип','Тип','Type')],data.accounts.map(r=>tr([btn('account:'+r.code,r.code),E(label(r)),E(r.parent||'—'),E(r.kind)],r.parent?'ldsub':'')))}
 function draw(){
 const accView=['book','analysis','card'].includes(tab);
 const toolbar='<div class="ldbar">'+(back?btn('back','← '+names[back]):'')+'<select aria-label="'+all+'" id="ldco">'+opts([['',all],...data.gl.companies.map(c=>[c.id,c.name])],company)+'</select><input type="date" aria-label="'+open+'" id="ldfrom" value="'+E(from)+'"><span>–</span><input type="date" aria-label="'+end+'" id="ldto" value="'+E(to)+'">'+btn('refresh',T('Обновить','Оновити','Refresh'))+'</div>';
 root.innerHTML='<div class="page-head"><h1 class="page-title">'+title+'</h1></div>'+(tab==='contracts'?toolbar.replace(/<input type="date".*?<\/span><input type="date"[^>]*>/,''):toolbar)+'<div class="ldtabs">'+Object.keys(names).filter(k=>!['checks','contracts'].includes(k)||data.bank).map(k=>btn('tab:'+k,names[k],k===tab?'ldon':'')).join('')+'</div>'+
 (data.seq?.busy||data.seq?.broken?warn(T('Проводки требуют пересчёта. Итоги предварительные.','Проведення потребують перерахунку. Підсумки попередні.','Postings need recalculation. Totals are provisional.'),true):'')+
 '<div class="ldpanel"><div class="ldbar"><h2>'+names[tab]+'</h2>'+(accView?'<select id="ldac" aria-label="'+acct+'">'+opts(cards(),account)+'</select>':'')+'</div>'+
 ({osv,grid,book,analysis,docs,card:docs,plan,contracts,checks})[tab]()+'</div>'+
 (['plan','checks','contracts'].includes(tab)?'':warn(T('Гривны · банк и касса · документы «Бух и Упр». Сальдо рассчитано по загруженным проводкам.','Гривні · банк і каса · документи «Бух і Упр». Сальдо за завантаженими проведеннями.','UAH · bank and cash · dual-ledger entries only. Balances use imported postings.')));
 }
 main.adFresh={run:()=>load(true)};
 async function load(fresh=false){
 const ticket=++version;
 const wait=document.createElement('p');wait.className='ldnote';wait.textContent=T('Загрузка…','Завантаження…','Loading…');root.replaceChildren(wait);
 try{
 if(!from||!to||to<from||(Date.parse(to)-Date.parse(from))/86400000>800)throw Error('bad_period');
 if(fresh||!data){let next=await rpc('summary');if(ticket!==version||!root.isConnected)return;data=next}
 if(tab==='docs'||tab==='card'||tab==='checks'){const next=await (tab==='checks'?rpc('checks'):rpc('docs',{page,...(tab==='card'?{account}:pair||{})}));if(ticket!==version||!root.isConnected)return;detail=next}
 draw();if(tab==='checks')void reviewPayments(ticket);if(tab==='checks'||tab==='contracts')void partners(ticket)
 }catch(e){if(ticket!==version)return;const invalid=String(e).includes('bad_period');root.innerHTML=warn(invalid?T('Проверьте даты. Максимум 800 дней между датами.','Перевірте дати. Максимум 800 днів між датами.','Check dates. Maximum range 800 days.'):T('Не удалось получить отчёт. Проверьте соединение и доступ.','Не вдалося отримати звіт. Перевірте з’єднання та доступ.','Report unavailable. Check access and connection.'),true)+btn('refresh',T('Повторить','Повторити','Retry'))+btn('reset',T('Текущий месяц · ОСВ','Поточний місяць · ОСВ','Current month · Trial balance'))}
 }
 root.onchange=e=>{let id=e.target.id,v=e.target.value;if(!['ldco','ldac','ldfrom','ldto'].includes(id))return;
 if(id==='ldac')account=v;else if(id==='ldco')company=v;else {if(!v)return; if(id==='ldfrom'){from=v;if(to<from)to=from}else{to=v;if(from>to)from=to}}
 page=0;load(id!=='ldac')};
 root.onclick=e=>{let el=e.target.closest('[data-do]');if(!el)return;
 let [k,x,y]=el.dataset.do.split(':');
 if(k==='toggle'){expanded.has(x)?expanded.delete(x):expanded.add(x);const sc=$('.ldscroll'),a=sc.scrollTop,b=sc.scrollLeft;draw();$('.ldscroll').scrollTo(b,a);return}
 if(k==='prev'||k==='next'){page+=k==='prev'?-1:1;load();return}
 page=0;
 if(k==='reset'){from=isoToday().slice(0,7)+'-01';to=isoToday();company='';tab='osv';pair=back=null}
 if(k==='tab'){tab=x;pair=back=null}
 if(k==='account'){account=x;back=tab;tab='card';pair=null}
 if(k==='pair'){back=tab;pair={dt:x,ct:y};tab='docs'}
 if(k==='back'){tab=back;back=pair=null}
 load(k==='reset'||k==='refresh')
 };
 await load(true)
};