// Ответа о сверке нет (сбой связи, пустой ответ) — говорим об этом, а не молчим. Нет права на сверку — ничего не показываем.
const noRight=e=>/forbidden/.test(String(e?.message||''));
const noChk=(open,tag)=>`<${open} class="mk-alarm"><b>Сверка молока с один-эс</b>: ответа нет<small>Неизвестно, сходится ли. Обновите страницу</small></${tag}>`;
window.milkPage=async(main,{Api,esc,isoToday,edit,openDrawer,closeDrawer,toast,openOnec,owner,check})=>{
 const call=(action,data={})=>Api.rpc('milk_register',{p:{...data,action}});
 const date=d=>d?d.split('-').reverse().join('.'):'—',num=x=>Number(String(x??'').replace(',','.'))||0;
 const fmt=(x,n=2)=>x==null?'—':Number(x).toLocaleString('ru-RU',{maximumFractionDigits:n});
 const cell=x=>typeof x==='number'?fmt(x,5):esc(x??'—');
 // void — признак «аннулирована», причина отдельно: без права на комментарии сервер её не присылает
 const voidTxt=x=>'Аннулировано'+(x.void_note?' · '+esc(x.void_note):'');
 const btn=(k,v)=>'<button type="button" class="btn" data-do="'+k+'">'+v+'</button>';
 const root=document.createElement('section');root.className='mk';main.replaceChildren(root);
 const $=s=>root.querySelector(s);const today=isoToday();
 let checks=[],docs=[],tab=-1,day,meta,rows=[],seq=0,offset=0,from='',to='',term='',flags=false,jf={src:'all',org:'',dept:'',wh:''},facets=null;
 const reasons={pair:'Полное совпадение со строкой',ref:'Битая ссылка',shift:'Ссылка на другую строку',missing_sheet:'Нет листа «цена молока»',diff:'Контрольный расчёт',blank:'Нет веса или операции',price:'Цена не указана',tank:'Нет жирности в танке или она равна нулю',fat:'Жирность продукта пуста или равна нулю',manual:'Введено вручную вместо формулы',open:'Нет утреннего замера',close:'Нет замера на следующее утро',next:'Проверьте ссылку на следующий остаток',negative:'Отрицательный остаток',empty:'Нет базы для деления'};
 const fields=[
 ['Поставщик','Сорт','Форма','Натура, кг','Жир, %','Белок, %','Цена для В.Г.','Жироединицы','Базис по жиру','Базис по ж/б','Тип цены','Расчётная масса','Цена','Сумма','Комментарий','Комментарий 2','Комментарий 3'],
 ['Операция','Отправитель','Форма','Масса, кг','Цена','Сумма','Примечание'],
 ['Контрагент','Сорт','Примечание','Примечание 2','Масса, кг','Жир, %','Жироединицы','Базис по жиру','Белок, %','Базис по ж/б','Тип цены','Цена','Сумма'],
 ['Требуется ж. ед.','Молока, кг','Обрат, кг','Поправка ж. ед.','Жир танка, %','Жир продукта, %','Готовый вес','Продукт','Наполнитель','Жир фасовки','Без наполнителя','1 кг','0,40 л','0,50 л','0,90 л','0,35 л','1 л'],
 ['Утро, кг','Жир утром','Жир утром, ед.','Приход, ж. ед.','Приход, кг','Жир прихода','Реализация, ж. ед.','Реализация, кг','Жир реализации','Расход, ж. ед.','Расход, кг','Жир производства','Списание, ж. ед.','Списание, кг','Фасовка, ж. ед.','Разница, кг','Вес без наполнителей','Доля потерь жира','Доля потерь кг'],
 ['Утро, кг','Приход','Отгрузка','Производство','Разница']
 ];
 const title=(t,j)=>fields[t]?.[j-2]||meta.tabs[t].headers.at(-1)?.[j]||String.fromCharCode(65+j);
 const open=(html)=>{openDrawer('<section class="mk mk-dialog">'+html+'</section>');return document.querySelector('#drawerBody .mk-dialog')};
 const info=()=>open(`<h2>От сырья до остатков</h2>
 <p>Таблица «Молоко» — по ${date(meta?.last)} включительно. Приёмку, выпуск и утренние замеры можно вносить и здесь, на сайте. В сводке таблица и записи Adonai складываются. Если поставка есть и там, и там, она считается один раз, по записи сайта. Данные пока не попадают в банк, проводки или склад один-эс.</p>
 <h3>Приёмка и реализация</h3><p>Жироединицы = натуральная масса × жирность в процентах. Базис по жиру = жироединицы / 3,4. Базис по жиру и белку = 40% базиса по жиру + 60% массы × белок / 3. Сумма = выбранный базис или натура × цена. В остаток идёт только натуральная масса. Цена для В.Г. хранится отдельно.</p>
 <h3>Производство</h3><p>Потребность в жироединицах = вес выпуска × жирность продукта. Молоко в кг = потребность / жирность танка. Обрат = молоко − выпуск + наполнитель. Плюс добавляет обрат, минус его расходует. К расходу жира добавляется обрат × 0,05. Формула взята из таблицы.</p>
 <p>Фасовка = сумма количества упаковок × 1, 0,4, 0,5, 0,9, 0,35 и 1. Вес без наполнителей = фасовка − наполнитель. Жир фасовки = фасовка × жирность продукта. Применены коэффициенты листа без дополнительной поправки плотности.</p>
 <h3>Баланс за день</h3><p>Молоко = утро + приёмка − реализация − расход на выпуск. Так же считается жир. Обрат = утро + оприходование − отгрузка + обрат из производства. Разница = расчёт на конец − замер следующего утра. При пустом или расчётном замере фактическая разница неизвестна.</p>
 <p>Разница фасовки в кг = обрат из производства − (расход молока − расфасованный вес без наполнителя). Доля = разница / расход. Потери жира = (расход жира − жир фасовки) / расход жира. Эти показатели не списываются повторно.</p>
 <h3>Масло · архив</h3><p>Отгрузка из реализации «Лубны». Выход масла = принятые кг × жирность / 74,8986. Потери = выход × 0,0033. Выход обрата = принято − масло − потери. Остатки у переработчика накапливают выход за минусом возвратов. Масло учитывается по возврату в M, обрат — по листу «ОБРАТ». Сальдо услуг = прежнее сальдо + стоимость переработки − дебет.</p>
 <p>Себестоимость в W использует стоимость молока, потерь, услуг и транспорта за вычетом обрата, делённую на выход масла. Ссылка на «цена молока» не разрешается. Автопроводки по маслу отключены.</p>
 <h3>Сверка</h3><p>Нажмите на строку журнала для просмотра формул. «На проверку» показывает расхождения, пропуски и одинаковые поставки. Одинаковые строки оставлены в итогах до сверки с документами. Строки без даты видны при фильтре «Все даты».</p>`);
 main.adFresh={dirty:()=>false,run:()=>{if(!meta)return init();alarm();return render()}};
 async function init(){
 root.innerHTML='<p>Загрузка молочного учёта…</p>';
 try{meta=await call('init');day=meta.last||today;if(!root.isConnected)return;
 root.innerHTML=`<div class="page-head"><h1 class="page-title">Молочное сырьё</h1><a class="btn" href="#/lab">Замер жирности</a>${btn('info','Как считается')}</div>
 <div class="mk-tools"><select class="input" aria-label="Журнал" id="mk-tab"><option value="-1">Баланс дня</option><option value="-4">Сверка с один-эс</option><option value="-2">Накладные на молоко</option><option value="-3">Анализ по годам</option>${meta.tabs.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><div id="mk-actions"></div></div>
 <div id="mk-alarm"></div><div id="mk-filters"></div><div id="mk-view" aria-live="polite"></div>`;
 alarm();
 $('#mk-tab').onchange=e=>{tab=Number(e.target.value);offset=0;flags=false;term='';from=to='';jf={src:'all',org:'',dept:'',wh:''};render()};
 const want=sessionStorage.getItem('mk-tab');if(want){sessionStorage.removeItem('mk-tab');tab=Number(want);$('#mk-tab').value=want}const go=window.donaiGo&&donaiGo('milk');if(go&&go.tab){tab=Number(go.tab);$('#mk-tab').value=go.tab}render()
 }catch{root.innerHTML='Не удалось загрузить учёт. '+btn('retry','Повторить')}
 }
 function render(){
 $('#mk-actions').innerHTML=(edit&&(tab<=0)?btn('doc','+ Накладная'):'')+(edit&&tab>0&&tab<6?btn('add',tab===4||tab===5?'+ Утренний замер':'+ Запись'):'')+btn('reload','Обновить');
 if(tab===-4){$('#mk-filters').innerHTML=`<div class="mk-tools"><label><input type="checkbox" id="mk-allchk" ${flags?'checked':''}> Показать и проверенные</label></div>`;$('#mk-allchk').onchange=e=>{flags=e.target.checked;fetchView()};return fetchView()}
 if(tab===-3){$('#mk-filters').innerHTML='';const v=$('#mk-view');v.innerHTML='<div></div>';window.milkHome(v.firstChild,{Api,esc});return}
 if(tab===-2){if(!from){from=new Date(Date.parse(today)-10*86400000).toISOString().slice(0,10);to=today}
 $('#mk-filters').innerHTML=`<form class="mk-tools mj-f"><input class="input" type="search" placeholder="Поставщик или номер" value="${esc(term)}" name="q"><label>С <input class="input" type="date" name="a" value="${from}" required></label><label>По <input class="input" type="date" name="b" value="${to}" required></label>
 <select class="input" name="src" data-native aria-label="Где внесена">${[['all','Все накладные'],['1c','Из один-эс'],['site','С сайта Адонай']].map(([k,v])=>`<option value="${k}" ${jf.src===k?'selected':''}>${v}</option>`).join('')}</select>
 ${[['org','Все организации'],['dept','Все подразделения'],['wh','Все склады']].map(([k,v])=>`<select class="input" name="${k}" data-native hidden aria-label="${v}"><option value="">${v}</option></select>`).join('')}<button class="btn btn-primary">Показать</button></form>`;
 const f=$('#mk-filters form'),go=()=>{const x=new FormData(f);term=x.get('q').trim();from=x.get('a')||from;to=x.get('b')||to;for(const k in jf)jf[k]=x.get(k)||(k==='src'?'all':'');offset=0;fetchView()};f.onsubmit=e=>{e.preventDefault();go()};f.onchange=e=>{if(e.target.tagName==='SELECT')go()};return fetchView()}
 $('#mk-filters').innerHTML=tab<0?`<div class="mk-tools">${btn('prev','←')}<input class="input" aria-label="День" id="mk-day" type="date" value="${day}">${btn('next','→')}${btn('today','Сегодня')}</div>`:
 `<form class="mk-tools"><input class="input" type="search" placeholder="Поиск в журнале" value="${esc(term)}" name="q">
 ${tab!==7?`<label>С <input class="input" type="date" name="a" value="${from}"></label><label>По <input class="input" type="date" name="b" value="${to}"></label>`:''}
 <label><input type="checkbox" name="flags" ${flags?'checked':''}> На проверку</label>
 <button class="btn btn-primary">Показать</button>${btn('reset','Все даты')}</form>`;
 if(tab<0)$('#mk-day').onchange=e=>{if(e.target.value){day=e.target.value;fetchView()}};
 else $('#mk-filters form').onsubmit=e=>{e.preventDefault();const x=new FormData(e.target);term=x.get('q').trim();from=x.get('a')||'';to=x.get('b')||'';flags=x.has('flags');offset=0;fetchView()};
 return fetchView()
 }
 async function fetchView(){
 const target=$('#mk-view'),s=++seq;target.textContent='Загрузка…';
 try{if(tab===-4){const r=await Api.rpc('milk_check',{p:{action:'list',all:flags}});if(s!==seq||!root.isConnected)return;checks=r?.rows||[];
 target.innerHTML='<div id="mk-sheet"></div><div id="mk-notes"></div>'+chkList(checks,r?.checked_at,Array.isArray(r?.rows)?r.health:null);if(check!==false)sheetBox(s);if(owner!==false)notesBox(s);return}
 if(tab===-2){let r;try{r=await Api.rpc('milk_docs',{p:{action:'journal',a:from,b:to,q:term,...jf,lim:100,off:offset}})}
 catch(ex){if(s!==seq||!root.isConnected)return;if(!/bad_period/.test(ex.message))throw ex;target.innerHTML='<p>Проверьте даты: «С» раньше «По», и не больше года за раз.</p>';return}
 if(s!==seq||!root.isConnected)return;docs=r.rows;drawFacets(r.facets);target.innerHTML=docJournal(r);return}
 let r=tab<0?await call('day',{day}):await call('page',{tab,a:from||null,b:to||null,q:term,flags:flags?'yes':'',offset});
 if(s!==seq||!root.isConnected)return;
 if(tab<0){target.innerHTML=balance(r);return}
 rows=r.rows;target.innerHTML=`<p class="mk-muted">${r.total} строк · архив и записи Adonai · до 50 на странице</p>${rows.map((x,i)=>{
 let c=x.cells,who=[c[2],c[3],c[2],c[9],'Жиробаланс','Баланс обрата','Масло',c[1],'Отчёт','ТМЦ'][tab],weight=c[[5,5,6,8,2,2,2][tab]],sum=c[[15,7,14][tab]];
 return `<button class="mk-row" data-line="${i}"><span>${date(x.day)}<small>${x.fresh?'Adonai · '+esc(x.doc):'Строка '+x.id}</small></span><span>${esc(who||meta.tabs[tab].name)}<small>${x.void?'Аннулировано':x.over?over[x.over]:x.flags?.length?'На проверку':tab===1?esc(c[2]):tab===0?esc(c[12]):''}</small></span><b>${weight!=null?cell(weight)+' кг':''}<small>${sum!=null?fmt(sum)+' ₴':''}</small></b></button>`}).join('')}
 <div class="mk-tools">${offset?btn('back','Назад'):''}${offset+50<r.total?btn('more','Дальше'):''}</div>`
 }catch{if(s===seq)target.innerHTML='Не удалось открыть записи. '+btn('reload','Повторить')}
 }
 function balance(r){
 const list=t=>r.filter(x=>x.tab===t&&x.day===day),sum=(t,j)=>list(t).reduce((a,x)=>a+num(x.cells[j]),0);
 const read=(t,next=false)=>r.filter(x=>x.tab===t&&(next?x.day!==day:x.day===day)).sort((a,b)=>Number(b.fresh)-Number(a.fresh))[0];
 const start=read(4),end=read(4,true),skim=read(5),skEnd=read(5,true);
 const measured=(x,j)=>x&&!x.derived&&x.cells[j]!=null?num(x.cells[j]):null;
 const mass=sum(0,5),out=sum(2,6),used=sum(3,3),milkOk=list(3).length>0&&list(3).every(x=>x.cells[3]!=null);
 const skimFlow=op=>list(1).filter(x=>x.cells[2]===op).reduce((a,x)=>a+num(x.cells[5]),0);
 const incoming=skimFlow('Оприбуткування'),sent=skimFlow('Відвантаження'),effect=sum(3,4);
 const missing=list(1).some(x=>x.cells[2]&&x.cells[5]==null);
 const card=(name,open,plus,minus,prod,close,ok,tag)=>{
 const calc=ok&&open!=null?open+plus-minus+prod:null;
 return `<section><h3>${name}</h3>${[['Утро',open],['Приход',plus],[tag,minus],['Производство (+/−)',ok?prod:null],['Расчёт на конец',calc],['Следующее утро',close],['Разница',calc==null||close==null?null:calc-close]].map(([label,x])=>`<div><span>${label}</span><b>${fmt(x,3)}</b></div>`).join('')}</section>`};
 const fat=x=>measured(x,2)==null||x.cells[3]==null?null:measured(x,2)*num(x.cells[3]);
 const dbl=r.filter(x=>x.day===day&&x.maybe),dblKg=dbl.filter(x=>x.tab===0).reduce((a,x)=>a+num(x.cells[5]),0);
 const concerns=r.filter(x=>x.day===day&&x.nflags).length;
 return `${dbl.length?`<p class="mk-warning">Итог не окончательный: возможен повтор, поставок ${dbl.length}${dblKg?`, до ${fmt(dblKg,1)} кг`:''}. Они есть и в таблице, и на сайте, посчитаны обе. Решить: журнал «Сверка с один-эс»</p>`:''}<div class="mk-hero"><span>Принято за ${date(day)}</span><strong>${fmt(mass,3)} кг</strong><span>${list(0).length} поставок · ${fmt(sum(0,15))} ₴</span><p>${list(3).length?'Выпуск '+fmt(sum(3,8),3)+' кг · без наполнителя по фасовке '+fmt(sum(3,12),3)+' кг':'Нет записей о выпуске. Сводка предварительная.'}</p></div>
 <p class="mk-muted">Архив приёмки по ${date(meta.last)} + записи Adonai. Без проводок в основной склад. «—» означает недостаточно данных.${concerns?' Строк на проверку: '+concerns+'. Возможные повторы не исключены.':''}</p>
 <div class="mk-cards">${card('Молоко · кг',measured(start,2),mass,out,-used,measured(end,2),milkOk,'Реализация')}
 ${card('Жироединицы',fat(start),sum(0,9),sum(2,8),-sum(3,2)-sum(3,5),fat(end),milkOk&&list(3).every(x=>x.cells[7]!=null),'Реализация')}
 ${card('Обрат · кг',measured(skim,2),incoming,sent,effect,measured(skEnd,2),milkOk&&!missing,'Отгрузка')}</div>
 ${skim?.derived?`<p>В архиве расчётный остаток обрата утром: ${fmt(skim.cells[2],3)} кг. Для фактической сверки нужен замер.</p>`:''}
 <div class="mk-tools">${[0,1,2,3,4,5].map(i=>btn('day'+i,esc(meta.tabs[i].name))).join('')}</div>`
 }
 function detail(x){
 const t=tab;
 const body=open(`<h2>${esc(meta.tabs[t].name)} · ${date(x.day)}</h2><p>${x.fresh?'Adonai · '+esc(x.doc):'Google Таблицы · строка '+x.id}</p>
 ${x.flags?.map(([j,k,y])=>`<p class="mk-warning">${String.fromCharCode(65+j)}${x.id} · ${esc(reasons[k]||k)} ${y!=null?fmt(y,5):''}</p>`).join('')||''}
 ${x.cells.map((v,j)=>{let fx=x.fx?.[j];if((j<2&&t!==7&&x.day)||v==null&&!fx)return '';
 return `<div class="mk-cell"><small>${String.fromCharCode(j+65)} · ${esc(title(t,j))}</small><b>${cell(v)}</b>${fx?`<code>${esc(fx.replace(/\{(-?\d+)\}/g,(_,n)=>String(x.id+Number(n))))}</code>`:''}</div>`}).join('')}
 ${x.note?`<p>${esc(x.note)}</p>`:''}
 ${x.void?voidTxt(x):x.fresh&&edit?btn('void','Аннулировать запись'):' ' }`);
 if(t===0&&x.fresh){
   const proof=document.createElement('p');body.prepend(proof);
   Api.rpc('milk_camera',{p:{action:'list',receipt:x.id}}).then(async shots=>{
     const s=shots[0];if(!s){proof.textContent='Без привязанного фото';return}
     proof.textContent='Фото · '+s.code+' · '+(s.author||'')+' · '+new Date(s.taken).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv'});
     const img=new Image();img.alt='Прибор';img.className='lab-photo';img.src=await Api.signedUrl('milk-evidence',s.path,180);proof.append(img)
   }).catch(()=>proof.textContent='Не удалось получить фото')
 }
 const v=body.querySelector('[data-do=void]');if(v)v.onclick=async()=>{const reason=prompt('Укажите причину аннулирования. Запись останется в истории.');if(!reason?.trim())return;v.disabled=true;
 try{await call('void',{id:x.id,reason});if(body.isConnected)closeDrawer();if(root.isConnected)fetchView()}catch{v.disabled=false;toast('Не удалось аннулировать запись')}}
 }
 function add(t,shot=null){
 const input=(k,l,type='number',req=true,more='')=>`<label>${l}<input class="input" ${req?'required':''} name="${k}" type="${type}" ${type==='number'?'min="0" step="any" inputmode="decimal"':''} ${more}></label>`;
 const select=(k,l,opts)=>`<label>${l}<select class="input" name="${k}" required><option value="">Выберите</option>${opts.map(s=>`<option>${esc(s)}</option>`).join('')}</select></label>`;
 const milk=t===0||t===2;
 const body=open(`<h2>${esc(meta.tabs[t].name)} · новая запись</h2><p>Сохраняется только в молочном учёте Adonai.</p>
 <form>${input('day','Дата','date',true,'min="2023-01-01" max="'+today+'" value="'+(tab>=0&&from&&from===to&&from<=today?from:today)+'"')}
 ${input('doc','Номер накладной','text',true,'maxlength="100" value="'+esc(new Date().toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).replace(',',''))+'"')}
 ${t===1?select('op','Операция',['Оприбуткування','Відвантаження']):''}
 ${t<4?input('who',['Поставщик','Отправитель','Контрагент','Продукт'][t],'text',true,'list="mk-names" maxlength="180"')+`<datalist id="mk-names">${(meta.names[t]||[]).filter(Boolean).map(n=>`<option value="${esc(n)}"></option>`).join('')}</datalist>`:''}
 ${milk?select('grade','Сорт',['Населення','I сорт','II сорт']):''}
 ${t<2?select('form','Форма',['Первая','Вторая']):''}
 ${input('kg',t>=4?'Утренний замер, кг':t===3?'Вес выпуска, кг':'Натуральная масса, кг')}
 ${t!==1&&t!==5?input('fat',t===3?'Жирность продукта, %':'Жирность, %'):''}
 ${milk?input('protein','Белок, %')+select('tariff','Расчёт цены',['По жиру','По ж\\б','За натуру']):''}
 ${t===0?input('vg','Цена для В.Г.','number',false):''}
 ${t<3?input('price','Цена, ₴','number',t!==1):''}
 ${t===3?input('tank','Жирность в танке, %')+input('filler','Наполнитель, кг','number',false)+['1 кг','0,4 л','0,5 л','0,9 л','0,35 л','1 л'].map((s,i)=>input('p'+(i+1),'Фасовка · '+s+', шт.','number',false)).join(''):''}
 ${input('note','Примечание','text',false,'maxlength="500"')}<output></output><p role="alert"></p><button class="btn btn-primary" type="submit">Сохранить в Adonai</button></form>`);
 const form=body.querySelector('form'),save=form.querySelector('button'),warning=form.querySelector('[role=alert]'),token=crypto.randomUUID();
 if(shot){
  for(const k of ['who','doc','fat','kg','day']){const el=form.elements.namedItem(k);el.value=shot[k];el.readOnly=true}
  const msg=document.createElement('p');msg.textContent='Фото проверено · код '+shot.code;form.prepend(msg)
 }
 const saveRow=a=>shot?Api.rpc('milk_camera',{p:{...a,action:'receive',id:shot.id}}):call('save',a);
 const get=()=>Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]).filter(([,v])=>v!==''));
 form.oninput=()=>{const p=get(),kg=num(p.kg),fat=num(p.fat),base=kg*fat/3.4,paid=p.tariff==='По жиру'?base:p.tariff==='За натуру'?kg:base*.4+kg*num(p.protein)/3*.6;
 form.querySelector('output').textContent=milk&&p.tariff&&p.price?'Расчётная масса '+fmt(paid,3)+' кг · '+fmt(paid*num(p.price))+' ₴':t===3&&num(p.tank)?'Молоко '+fmt(kg*fat/num(p.tank),3)+' кг · обрат '+fmt(kg*fat/num(p.tank)-kg+num(p.filler),3)+' кг':''};
 form.onsubmit=async e=>{
 e.preventDefault();if(save.disabled)return;save.disabled=true;warning.textContent='';
 const {day:d,doc,...fields}=get(),args={tab:t,day:d,doc,fields,token};
 try{
 try{await saveRow(args)}catch(ex){if(!String(ex.message).includes('milk_similar'))throw ex;
 if(!confirm('Есть похожая строка или расчётный остаток. Это отдельная поставка или фактический замер?'))return;
 await saveRow({...args,confirm:'yes'})}
 if(body.isConnected)closeDrawer();
 if(root.isConnected){day=d;from=to=d;flags=false;term='';offset=0;render();toast('Сохранено в Adonai')}
 }catch(ex){warning.textContent=String(ex.message).includes('milk_duplicate')?'Документ или замер уже есть. Проверьте журнал.':'Сохранение не подтверждено. Проверьте поля и соединение.'}finally{save.disabled=false}
 }
 }

 // Журнал накладных на молоко: рядом накладные один-эс и сайта (24.12.2026). Источник виден в каждой строке, итоги по источникам отдельно.
 const SRC={'1c':'один-эс',site:'Адонай'},ST={unposted:'не проведена',deleted:'на удалении',void:'аннулирована'};
 const at=(x,y)=>new Date(x).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',...(y?{year:'numeric'}:{}),hour:'2-digit',minute:'2-digit'});
 const none='<em class="mj-no">нет</em>',f0=(x,n)=>x==null?none:fmt(x,n),f2=x=>x==null?none:Number(x).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
 const drawFacets=x=>{facets=x;const f=$('#mk-filters form');if(!f)return;for(const [k,all] of [['org','Все организации'],['dept','Все подразделения'],['wh','Все склады']]){const el=f.elements.namedItem(k),L=x?.[k]||[];
  if(jf[k]&&!L.some(z=>z.id===jf[k]))L.push({id:jf[k],name:el.selectedOptions[0]?.textContent||'—'});
  el.innerHTML=`<option value="">${all}</option>`+L.map(z=>`<option value="${esc(z.id)}" ${z.id===jf[k]?'selected':''}>${esc(z.name||'Без названия')}</option>`).join('');el.hidden=!x||(L.length<2&&!jf[k])}};
 const docJournal=r=>{const T=r.totals||{},tot=k=>{const t=T[k];if(!t)return '';if(t.locked)return `<span><i class="mj-s mj-${k}">${SRC[k]}</i> <b>${t.n}</b> · суммы закрыты</span>`;
   return `<span><i class="mj-s mj-${k}">${SRC[k]}</i> <b>${t.n}</b> · <b>${fmt(t.kg||0,1)}</b> кг · <b>${fmt(t.sum||0)}</b> ₴${t.off?` · не в итоге: ${t.off}`:''}${t.miss?` · <em class="mj-warn">без веса или суммы: ${t.miss}</em>`:''}</span>`};
  if(!r.n)return `<p>Накладных с такими условиями нет.${offset?' '+btn('jback','Назад'):''}</p>`;
  const two=T['1c']&&T.site;
  return `<div class="mj-tot">${tot('1c')}${tot('site')}</div>
  ${two?`<p class="mk-muted">Итоги отдельно: одна поставка может быть внесена и в один-эс, и на сайте.${r.linked?' Связанных пар: '+r.linked+'.':''}</p>`:''}
  ${jf.org||jf.dept||jf.wh?'<p class="mk-muted">С этим отбором видны только накладные один-эс: у накладных сайта нет организации и подразделения.</p>':''}
  <div class="mj" role="table"><div class="mj-r mj-h" role="row"><span>Где</span><span>Дата</span><span>Номер</span><span>Поставщик</span><span>Организация</span><span>Подразделение</span><span>Склад</span><span>Вес, кг</span><span>Жир, %</span><span>Сумма, ₴</span></div>
  ${r.rows.map((x,i)=>{const s=`<span><i class="mj-s mj-${x.src}">${SRC[x.src]}</i></span><span>${at(x.at)}</span><span>${esc(x.no||'—')}</span>`;
   if(x.locked)return `<div class="mj-r mj-lock" role="row">${s}<span>Нет доступа к этой накладной</span></div>`;
   const l=x.link,k=l?(l.gone?'<em class="mj-warn">связанной накладной в один-эс больше нет</em>':l.locked?'связана с накладной один-эс':`= ${esc(l.no)} (${SRC[l.src]})${l.status!=='ok'?` <em class="mj-warn">${ST[l.status]}</em>`:Math.abs(num(l.kg)-num(x.kg))>.05||Math.abs(num(l.sum)-num(x.sum))>.05?' <em class="mj-warn">числа разные</em>':''}`):x.maybe?'<em class="mj-warn">похожа на накладную один-эс</em>':'';
   return `<button type="button" class="mj-r${x.status!=='ok'?' mj-off':''}" role="row" data-doc="${i}">${s}<span class="mj-p">${x.cp_del?`<em class="mj-warn" title="Карточка помечена на удаление в один-эс">${esc(x.partner)}</em>`:esc(x.partner||'—')}${x.status!=='ok'?` <em class="mj-warn">${ST[x.status]}</em>`:''}${k?`<small>${k}</small>`:''}</span><span>${esc(x.org||'—')}</span><span>${esc(x.dept||'—')}</span><span>${esc(x.wh||'—')}</span><span class="mj-n" data-l="кг">${f0(x.kg,1)}</span><span class="mj-n" data-l="жир">${f0(x.fat,2)}</span><span class="mj-n" data-l="₴">${f2(x.sum)}${x.doc_sum!=null?`<small title="В накладной есть не только молоко">всего ${f2(x.doc_sum)}</small>`:''}</span></button>`}).join('')}</div>
  <div class="mk-tools">${offset?btn('jback','Назад'):''}${offset+r.rows.length<r.n?btn('jmore','Дальше'):''}<span class="mk-muted">${offset+1}–${offset+r.rows.length} из ${r.n}</span></div>`};
 // Накладная на молоко, как «Поступление товаров и услуг» в один-эс (Оля, 21.12.2026): шапка и вкладка «Молоко».
 const TAR={ЗаБасис:'по жиру, базис 3,4 %',ЗаНатуру:'по натуральной массе',ЗаЖирБелок:'40 % базис по жиру + 60 % по белку (база 3,0 %)'};
 const basisOf=(t,kg,fat,pr)=>t==='ЗаНатуру'?kg:t==='ЗаБасис'?kg*fat/3.4:kg*fat/3.4*.4+kg*pr/3*.6;
 const kyivNow=()=>{const d=new Date(new Date().toLocaleString('en-US',{timeZone:'Europe/Kyiv'}));const z=n=>String(n).padStart(2,'0');return d.getFullYear()+'-'+z(d.getMonth()+1)+'-'+z(d.getDate())+'T'+z(d.getHours())+':'+z(d.getMinutes())};
 const kyivToIso=v=>{const [d,t]=v.split('T');const guess=new Date(v+':00Z');const off=new Date(guess.toLocaleString('en-US',{timeZone:'Europe/Kyiv'}))-new Date(guess.toLocaleString('en-US',{timeZone:'UTC'}));return new Date(guess-off).toISOString()};
 function docForm(){
  const body=open(`<h2>Поступление молока · новая накладная</h2>
  <form class="mk-doc"><div class="mk-head">
   <label>Дата и время<input class="input" type="datetime-local" name="at" required value="${kyivNow()}" max="${kyivNow()}"></label>
   <label class="mk-wide">Контрагент<input class="input" name="pq" autocomplete="off" placeholder="Начните вводить название или код" required><span class="mk-drop" hidden></span></label>
   <label>Договор<select class="input" name="contract" data-native required><option value="">Сначала контрагент</option></select></label>
   <label>Склад<input class="input" name="warehouse" value="Білики" maxlength="100"></label>
   <label>Тип цен за молоко<select class="input" name="tariff" data-native required>${Object.keys(TAR).map(k=>`<option>${k}</option>`).join('')}</select></label>
   <label>Сорт<select class="input" name="grade" data-native required>${['Населення','I сорт','II сорт','Вищий сорт','Екстра'].map(k=>`<option>${k}</option>`).join('')}</select></label>
   <label>Форма<select class="input" name="mform" data-native required><option>Вторая</option><option>Первая</option></select></label>
  </div><small class="mk-muted" data-tar></small>
  <h3>Молоко</h3><div class="mk-lines"><div class="mk-line mk-lh"><span>№</span><span>Масса, натур. кг</span><span>% жирности</span><span>% белков</span><span>Масса, базис кг</span><span>Цена</span><span>Сумма</span><span></span></div></div>
  <button type="button" class="btn" data-addline>+ Строка</button>
  <p class="mk-total">Всего: <b>0,00 ₴</b></p>
  <label>Комментарий<input class="input" name="comment" maxlength="500"></label>
  <p role="alert"></p><button class="btn btn-primary" type="submit">Провести</button></form>`);
  const form=body.querySelector('form'),lines=form.querySelector('.mk-lines'),drop=form.querySelector('.mk-drop'),warn=form.querySelector('[role=alert]'),token=crypto.randomUUID();
  let partner=null,price='',timer;
  const addLine=()=>{const n=lines.querySelectorAll('.mk-line:not(.mk-lh)').length+1;const d=document.createElement('div');d.className='mk-line';
   d.innerHTML=`<span>${n}</span>${['kg','fat','protein'].map(k=>`<input class="input" name="${k}" type="number" min="0" step="any" inputmode="decimal" required>`).join('')}<output data-b>—</output><input class="input" name="price" type="number" min="0" step="any" inputmode="decimal" required value="${esc(price)}"><output data-s>—</output><button type="button" class="btn" data-del aria-label="Убрать строку">×</button>`;
   lines.append(d);d.querySelector('input').focus()};
  const recalc=()=>{const t=form.tariff.value;let tot=0;form.querySelector('[data-tar]').textContent='Пересчёт: '+TAR[t];
   lines.querySelectorAll('.mk-line:not(.mk-lh)').forEach((d,i)=>{d.firstElementChild.textContent=i+1;const g=k=>num(d.querySelector(`[name=${k}]`).value);const b=basisOf(t,g('kg'),g('fat'),g('protein'));const sm=Math.round(b*g('price')*100)/100;tot+=sm;
    d.querySelector('[data-b]').textContent=g('kg')?fmt(b,3):'—';d.querySelector('[data-s]').textContent=g('kg')&&g('price')?fmt(sm):'—'});
   form.querySelector('.mk-total b').textContent=fmt(tot)+' ₴'};
  const pick=async x=>{partner=x;form.pq.value=x.name+' · '+x.code;drop.hidden=true;
   form.contract.innerHTML=x.contracts.map(c=>`<option value="${esc(c.id)}" ${c.id===x.main?'selected':''}>${esc(c.name)} · ${esc(c.kind)}</option>`).join('')||'<option value="">Нет договоров в один-эс</option>';
   const milk=x.contracts.find(c=>/молок/i.test(c.name));if(milk)form.contract.value=milk.id;
   try{const l=await Api.rpc('milk_doc',{p:{action:'last',partner:x.code_1c}});if(l){form.tariff.value=l.tariff;form.grade.value=l.grade;form.mform.value=l.form;form.warehouse.value=l.warehouse;if(l.contract_1c)form.contract.value=l.contract_1c;price=l.price??'';lines.querySelectorAll('[name=price]').forEach(i=>{if(!i.value)i.value=price})}}catch{}
   recalc()};
  form.pq.oninput=()=>{partner=null;clearTimeout(timer);const q=form.pq.value.trim();if(q.length<2){drop.hidden=true;return}
   timer=setTimeout(async()=>{try{const r=await Api.rpc('milk_doc',{p:{action:'partners',q}});if(form.pq.value.trim()!==q)return;
    drop.innerHTML=r.map((x,i)=>`<button type="button" data-p="${i}">${esc(x.name)}<small>${esc(x.code)}</small></button>`).join('')||'<small>Не найдено в справочнике один-эс</small>';drop.hidden=false;
    drop.onclick=e=>{const b=e.target.closest('[data-p]');if(b)pick(r[Number(b.dataset.p)])}}catch{}},250)};
  form.querySelector('[data-addline]').onclick=addLine;
  lines.onclick=e=>{const b=e.target.closest('[data-del]');if(b&&lines.querySelectorAll('.mk-line:not(.mk-lh)').length>1){b.parentElement.remove();recalc()}};
  form.oninput=e=>{if(e.target.name!=='pq')recalc()};form.onchange=recalc;
  addLine();recalc();
  form.onsubmit=async e=>{e.preventDefault();const save=form.querySelector('[type=submit]');if(save.disabled)return;warn.textContent='';
   if(!partner){warn.textContent='Выберите контрагента из списка.';return}
   const ls=[...lines.querySelectorAll('.mk-line:not(.mk-lh)')].map(d=>Object.fromEntries(['kg','fat','protein','price'].map(k=>[k,num(d.querySelector(`[name=${k}]`).value)])));
   if(ls.some(l=>!l.kg||!l.fat||!l.price)){warn.textContent='В каждой строке нужны масса, жирность и цена.';return}
   save.disabled=true;
   try{const r=await Api.rpc('milk_doc',{p:{action:'save',token,at:kyivToIso(form.at.value),partner:partner.code_1c,contract:form.contract.value||null,warehouse:form.warehouse.value,tariff:form.tariff.value,grade:form.grade.value,form:form.mform.value,comment:form.comment.value,lines:ls}});
    if(body.isConnected)closeDrawer();toast('Накладная '+r.no+' проведена · '+fmt(r.total)+' ₴');
    if(root.isConnected){tab=-2;$('#mk-tab').value='-2';term='';from=to='';offset=0;jf={src:'all',org:'',dept:'',wh:''};render()}
   }catch(ex){warn.textContent=/milk_partner/.test(ex.message)?'Контрагент не найден в справочнике один-эс.':'Накладная не проведена. Проверьте поля и связь.'}finally{save.disabled=false}};
 }
 async function docView(id,row){
  const body=open('<p>Загрузка…</p>');
  try{const d=await Api.rpc('milk_doc',{p:{action:'get',id}});if(!body.isConnected)return;
   body.innerHTML=`<h2>Поступление молока ${esc(d.no)}</h2>${d.void_at?`<p class="mk-warning">Аннулирована${d.void_note?': '+esc(d.void_note):''}</p>`:''}
   <div class="mk-head mk-ro">${[['Дата',new Date(d.at).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv'})],['Контрагент',d.partner_name],['Договор',d.contract_name||'—'],['Склад',d.warehouse],['Тип цен за молоко',d.tariff],['Сорт · форма',d.grade+' · '+d.form],['Внёс',d.author_name||'—']].map(([a,b])=>`<div><small>${a}</small><b>${esc(b)}</b></div>`).join('')}</div>
   <h3>Молоко</h3><div class="mk-lines"><div class="mk-line mk-lh"><span>№</span><span>Масса, натур. кг</span><span>% жирности</span><span>% белков</span><span>Масса, базис кг</span><span>Цена</span><span>Сумма</span><span></span></div>
   ${d.lines.map((l,i)=>`<div class="mk-line"><span>${i+1}</span><span>${fmt(l.kg,3)}</span><span>${fmt(l.fat,2)}</span><span>${fmt(l.protein,2)}</span><span>${fmt(l.basis,3)}</span><span>${fmt(l.price,2)}</span><span>${fmt(l.sum)}</span><span></span></div>`).join('')}</div>
   <p class="mk-total">Всего: <b>${fmt(d.total)} ₴</b></p>${d.comment?`<p>Комментарий: ${esc(d.comment)}</p>`:''}
   ${row?.link||row?.maybe?`<div class="mj-link"><h3>Та же поставка в один-эс</h3>${row.link?(row.link.gone?'<p class="mk-warning">Связанной накладной в один-эс больше нет.</p>':row.link.locked?'<p>Связана с накладной один-эс. К ней нет доступа.</p>':`<p>${esc(row.link.no)} · ${f0(row.link.kg,1)} кг · ${f2(row.link.sum)} ₴${row.link.status!=='ok'?' · '+ST[row.link.status]:''} ${btn('onec','Открыть')}</p>`)+(edit&&!row.link.locked?btn('unlink','Это разные поставки'):'')
    :'<p class="mk-muted">Тот же поставщик и тот же день. Сами накладные не меняются и не складываются.</p>'+row.maybe.map((m,i)=>`<p>${esc(m.no)} · ${f0(m.kg,1)} кг · ${f2(m.sum)} ₴ ${edit?`<button type="button" class="btn" data-link="${i}">Это одна поставка</button>`:''}</p>`).join('')}</div>`:''}
   ${edit&&!d.void_at?btn('dvoid','Аннулировать накладную'):''}`;
   const bind=async(b,q,ok)=>{b.disabled=true;try{await Api.rpc('milk_docs',{p:{...q,doc:+id}});closeDrawer();toast(ok);if(root.isConnected)fetchView()}
    catch(ex){b.disabled=false;toast(/milk_linked/.test(ex.message)?'Эта накладная уже связана с другой':/milk_onec_state/.test(ex.message)?'Накладная один-эс не проведена или на удалении':'Не сохранено')}};
   body.querySelectorAll('[data-link]').forEach(b=>b.onclick=()=>bind(b,{action:'link',onec:row.maybe[+b.dataset.link].id},'Отмечено: одна поставка'));
   const u=body.querySelector('[data-do=unlink]');if(u)u.onclick=()=>bind(u,{action:'unlink'},'Связь снята');
   const o=body.querySelector('[data-do=onec]');if(o)o.onclick=()=>openOnec?.(row.link.id,true);
   const v=body.querySelector('[data-do=dvoid]');if(v)v.onclick=async()=>{const reason=prompt('Причина аннулирования. Накладная останется в журнале.');if(!reason?.trim())return;v.disabled=true;
    try{await Api.rpc('milk_doc',{p:{action:'void',id,reason}});closeDrawer();if(root.isConnected)fetchView()}catch{v.disabled=false;toast('Не удалось аннулировать')}}
  }catch{body.textContent='Не удалось открыть накладную.'}
 }
 // Свежесть таблицы Google «Молоко» (MILK-SYNC-001, 24.12.2026): отдельно от сверки, потому что сверка по старой копии ничего не доказывает.
 const over={same:'Есть на сайте, здесь не считаем',maybe:'Возможен повтор: похожая есть на сайте',diff:'Расходится с сайтом, считаем сайт',date:'Возможно, та же поставка на сайте'};
 const stamp=v=>v?new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
 const kgs=(k,s)=>(k==null?'без веса':fmt(k,1)+' кг')+(s==null?'':' · '+fmt(s)+' ₴');
 async function sheetBox(s){let r;try{r=await Api.rpc('milk_sync',{p:{action:'state'}})}catch{r=null}
  const b=$('#mk-sheet');if(!b||s!==seq)return;
  if(!r){b.innerHTML='<p class="mk-alarm" role="alert"><b>Свежесть таблицы неизвестна</b>: сайт не получил ответа. Нажмите «Обновить»</p>';return}
  const h=r.health,m=r.tabs?.[0],l=m?.last,own=r.owner?btn('sheet','Настроить'):'';
  const head=h.mode==='closed'?'Таблицу «Молоко» больше не ведут, считаем записи сайта':h.mode==='manual'?'Таблица «Молоко» сама не обновляется':h.fresh?`Таблица «Молоко» свежая: прочитана ${stamp(h.seen_at)}`:`Копия таблицы отстаёт. Последняя удачная загрузка: ${stamp(h.ok_at)}`;
  const chg=r.changes||[],con=r.conflicts||[],may=con.filter(x=>!x.skip),dif=con.filter(x=>x.skip),dec=(r.decided||[]).filter(x=>!dif.some(z=>z.entry===x.entry&&z.k===x.k));
  const pairRow=(x,note,act)=>`<div class="mk-row mk-pair${act&&x.skip===false?' mk-bad':''}" data-e="${x.entry}" data-k="${esc(x.k)}"><span>${date(x.day)}<small>${x.rn?`Строка ${x.rn}`:'Строку исправили'}</small></span><span>${esc(x.partner)}<small>${note}</small></span><b>${x.rn?`таблица ${kgs(x.t_kg,x.t_sum)}`:'таблица —'}<small>${esc(x.doc||'сайт')} ${kgs(x.s_kg,x.s_sum)}</small></b>${act?`<div class="mk-acts">${act}</div>`:''}</div>`;
  b.innerHTML=`<div class="mk-sheet ${h.fresh?'':'bad'}"><span><b>${head}</b><small>${h.rows?`${h.rows.toLocaleString('ru-RU')} строк, по ${date(h.day)}`:''}${l&&h.rows?` · в последней загрузке добавлено ${l.added}, исправлено ${l.changed}, удалено ${l.removed}`:''}</small></span>${own}</div>
  ${(r.tabs||[]).filter(x=>x.hold).map(x=>`<p class="mk-warning">«${esc(x.name)}»: ${esc(x.hold)}. Копия осталась прежней.${r.owner?` <button type="button" class="btn" data-accept="${x.tab}">Всё верно, принять</button>`:''}</p>`).join('')}
  ${may.length?`<details class="mk-conf" open><summary>Одна поставка или две: ${may.length}. Пока считаем обе</summary>${may.map(x=>pairRow(x,x.kind==='date'?`На сайте ${date(x.site_day)}`:x.kind==='same'?'Цифры одинаковые':'Цифры разные',r.can?`<button type="button" class="btn" data-pair="same">Одна поставка</button><button type="button" class="btn" data-pair="other">Разные</button>`:'')).join('')}</details>`:''}
  ${dif.length?`<details class="mk-conf" open><summary>Одна поставка, цифры разные: ${dif.length}. Считаем сайт</summary>${dif.map(x=>pairRow(x,x.kind==='diff'&&x.site_day!==x.day?`На сайте ${date(x.site_day)}`:'',r.can?'<button type="button" class="btn" data-pair="undo">Вернуть</button>':'')).join('')}</details>`:''}
  ${dec.length?`<details class="mk-conf"><summary>Уже решено: ${dec.length}</summary>${dec.map(x=>pairRow(x,`${x.verdict==='same'?'Одна поставка':'Разные'} · ${esc(x.who||'')} ${stamp(x.at)}${x.off?' · строка изменилась, отметка не действует':''}`,r.can?`<button type="button" class="btn" data-pair="undo">${x.off?'Убрать':'Вернуть'}</button>`:'')).join('')}</details>`:''}
  ${chg.length?`<details class="mk-conf"><summary>Правки старых строк за 30 дней: ${chg.length}</summary>${chg.map(x=>`<div class="mk-row"><span>${date(x.day)}<small>Строка ${x.rn}</small></span><span>${esc(x.partner)}<small>${x.kind==='removed'?'Удалена':'Исправлена'} · ${stamp(x.at)}</small></span><b>${x.now?kgs(x.now.kg,x.now.sum):'—'}<small>было ${x.was?.day&&x.was.day!==x.now?.day&&x.now?date(x.was.day)+' · ':''}${kgs(x.was?.kg,x.was?.sum)}</small></b></div>`).join('')}</details>`:''}`;
  b.querySelectorAll('[data-accept]').forEach(e=>e.onclick=async()=>{if(!confirm('Принять новую версию таблицы? Пропавшие строки уйдут из копии.'))return;e.disabled=true;
   try{await Api.rpc('milk_sync',{p:{action:'accept',tab:+e.dataset.accept}});toast('Примем при следующей загрузке, в течение часа')}catch{e.disabled=false;toast('Не сохранено')}});
  b.querySelectorAll('[data-pair]').forEach(e=>e.onclick=async()=>{const w=e.closest('.mk-pair'),L=w.querySelectorAll('button');L.forEach(x=>x.disabled=true);
   try{await Api.rpc('milk_sync',{p:{action:'pair',entry:+w.dataset.e,k:w.dataset.k,verdict:e.dataset.pair}});toast({same:'Одна поставка, считаем сайт',other:'Разные, считаем обе',undo:'Вернули на разбор'}[e.dataset.pair]);if(root.isConnected){fetchView();alarm()}}
   catch(ex){L.forEach(x=>x.disabled=false);toast(/pair_taken/.test(ex.message)?'Эта поставка уже связана с другой. Сначала верните ту':/pair_gone/.test(ex.message)?'Запись изменилась. Нажмите «Обновить»':'Не сохранено, попробуйте ещё раз')}});
  const o=b.querySelector('[data-do=sheet]');if(o)o.onclick=e=>{e.stopPropagation();sheetSet(r)}}
 // Замечания заводу письмом (просьба Оли 24.12.2026): видит и включает только владелец
 async function notesBox(s){let r;try{r=await Api.rpc('milk_notes',{p:{}})}catch{return}const b=$('#mk-notes');if(!b||s!==seq)return;
  const l=r.sent[0],n=r.mail?.n||0,st={sent:'ушло',delivered:'доставлено',sending:'отправляется',unknown:'неизвестно, дошло ли',failed:'не ушло',bounced:'вернулось'};
  b.innerHTML=`<div class="mk-sheet ${r.enabled&&(r.hold||!r.ready)||r.err?'bad':''}"><span><b>Замечания заводу письмом: ${r.enabled?'включены':'выключены'}</b><small>${r.err?'Письмо вернулось, отправка выключена. Проверьте адрес':r.enabled&&!r.ready?'Почта фирмы ещё не подключена, письма не уходят':r.enabled&&r.hold?'Ждём свежих данных, чтобы не написать лишнего':n?`Новых расхождений для письма: ${n}`:'Новых расхождений для письма нет'}${l?` · ${date(l.day)}: ${st[l.status]||l.status}, расхождений ${l.n}`:''}</small></span>${btn('notes','Настроить')}</div>`;
  b.querySelector('[data-do=notes]').onclick=e=>{e.stopPropagation();notesSet(r)}}
 function notesSet(r){const body=open(`<h2>Замечания заводу письмом</h2><p>Если вес или цена в таблице или на сайте не сходятся с один-эс, утром завод получит одно письмо с почты фирмы. Об одном расхождении пишем один раз. Цифры сайт сам не меняет.</p>
  <form><label>Почта завода<input class="input" name="to" type="email" autocomplete="off" value="${esc(r.to||'')}"></label><label>Поставки с<input class="input" name="from" type="date" required value="${esc(r.from)}"></label>
  <label class="mk-check"><input type="checkbox" name="on" ${r.enabled?'checked':''}> Отправлять письма</label><p role="alert"></p><button class="btn btn-primary">Сохранить</button></form>
  ${r.mail?`<h3>Следующее письмо</h3><p class="mk-muted">${esc(r.mail.subject)}</p><div class="mk-letter">${esc(r.mail.text)}</div>`:'<p class="mk-muted">Сейчас писать не о чем.</p>'}`);
  const f=body.querySelector('form');f.onsubmit=async e=>{e.preventDefault();const al=f.querySelector('[role=alert]'),b=f.querySelector('button');al.textContent='';b.disabled=true;
   try{const x=await Api.rpc('milk_notes',{p:{action:'save',to:f.to.value,from:f.from.value,enabled:f.on.checked}});toast(x.enabled?'Письма заводу включены':'Письма заводу выключены');closeDrawer();notesBox(seq)}
   catch(ex){b.disabled=false;al.textContent=/bad_mail|need_mail/.test(ex.message)?'Впишите одну почту завода':'Не сохранено, попробуйте ещё раз'}}}
 function sheetSet(r){const body=open(`<h2>Таблица «Молоко»</h2>
  <p>Скрипт в вашем Google раз в час читает таблицу и присылает сюда новые строки. Изменить таблицу он не может. Открывать доступ по ссылке не нужно.</p>
  ${r.key_at?`<p class="mk-muted">Подключено ${stamp(r.key_at)}. Если сделать новый код, старый перестанет работать.</p>`:''}
  <ol class="mk-steps"><li>Нажмите ${btn('mkey',r.key_at?'Сделать новый код':'Подготовить код')}</li>
  <li>Откройте script.google.com и нажмите «Новый проект». Вставьте туда код: <button type="button" class="btn" data-copy="0" disabled>Скопировать код</button></li>
  <li>Слева шестерёнка «Настройки проекта». Отметьте «Показывать файл манифеста appsscript.json»</li>
  <li>Вернитесь в редактор, откройте appsscript.json и замените текст: <button type="button" class="btn" data-copy="1" disabled>Скопировать настройки</button></li>
  <li>Сохраните, выберите сверху функцию start и нажмите «Выполнить». Google спросит разрешение читать таблицы</li></ol><p role="alert"></p>
  <p>${r.health.mode==='closed'?'':btn('mclose','Таблицу больше не ведём')}${r.health.mode==='auto'?btn('mstop','Остановить загрузку'):''}</p>`);
  const say=t=>body.querySelector('[role=alert]').textContent=t,txt=[];
  body.querySelector('[data-do=mkey]').onclick=async e=>{const b=e.target;b.disabled=true;
   try{if(!window.milkSheetCode)await new Promise((ok,no)=>{const x=document.createElement('script');x.src='assets/milk-sheet.js?v=187';x.onload=ok;x.onerror=no;document.head.append(x)});const [gs,man]=window.milkSheetCode;
    const k=await Api.rpc('milk_sync',{p:{action:'key'}});txt[0]=gs.replace('__URL__',()=>window.ADONAI_CONFIG.supabaseUrl+'/functions/v1/milk-sheet').replace('__KEY__',()=>k.key).replace('__FILE__',()=>k.file).replace('__TABS__',()=>JSON.stringify(k.tabs));txt[1]=man;
    body.querySelectorAll('[data-copy]').forEach(x=>x.disabled=false);say('Код готов. Он показывается один раз: скопируйте его сейчас и никому не пересылайте.')}
   catch{b.disabled=false;say('Не получилось, попробуйте ещё раз')}};
  body.querySelectorAll('[data-copy]').forEach(b=>b.onclick=async()=>{try{await navigator.clipboard.writeText(txt[+b.dataset.copy]);toast('Скопировано')}catch{say('Браузер не дал скопировать')}});
  const mode=(k,q,v)=>{const b=body.querySelector(`[data-do=${k}]`);if(b)b.onclick=async()=>{if(!confirm(q))return;b.disabled=true;try{await Api.rpc('milk_sync',{p:{action:'mode',mode:v}});closeDrawer();fetchView()}catch{b.disabled=false;say('Не сохранено')}}};
  mode('mclose','Таблицу больше не ведут, всё вносят на сайте. Загрузка остановится. Верно?','closed');mode('mstop','Остановить загрузку таблицы? Копия перестанет обновляться.','manual')}
 // Сверка с один-эс (Оля, 22.12.2026): поступление молока горит красным, пока ответственный не перепроверит.
 const kindTxt={'вес':'Вес не сходится','цена':'Цена или сумма не сходится','нет в таблице':'Нет в таблице','нет на сайте':'Не внесено на сайте','нет в один-эс':'Нет в один-эс','неполные данные':'Нет веса или суммы','возможный повтор':'Одна поставка или две, ещё не решено'};
 async function alarm(){try{const c=await Api.rpc('milk_check',{p:{action:'count'}});const b=$('#mk-alarm');if(!b)return;
  const hw=!c?.health?noChk('button type="button" data-do="alarm"','button'):c.health.state!=='ok'?`<button type="button" class="mk-alarm" data-do="alarm"><b>Сверка молока с один-эс</b> ${c.health.state==='stale'?'устарела':'не выполнена'}<small>${esc((c.health.reasons||[]).join('; '))}</small></button>`:'';
  b.innerHTML=hw+(c?.open?`<button type="button" class="mk-alarm" data-do="alarm"><b>${c.open}</b> ${c.open%10===1&&c.open%100!==11?'поступление молока не сходится':'поступлений молока не сходятся'} с один-эс${c.mine?` · ваших: ${c.mine}`:''}<small>Нажмите, чтобы перепроверить</small></button>`:'')}catch(e){const b=$('#mk-alarm');if(b&&!noRight(e))b.innerHTML=noChk('button type="button" data-do="alarm"','button')}}
 const chkHealth=h=>{if(h&&h.state==='ok')return '';if(!h)return '<p class="mk-alarm" role="alert"><b>Сверку нельзя считать пройденной</b>: сайт не получил ответа о ней. Нажмите «Обновить»</p>';const t=h.state==='empty'?'Сверка не выполнена':h.state==='never'?'Сверка ещё не запускалась':'Сверку нельзя считать пройденной';return `<p class="mk-alarm" role="alert"><b>${t}</b>: ${esc((h.reasons||[]).join('; '))}</p>`};
 const chkAt=at=>new Date(at).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
 const chkList=(r,at,h)=>{const w=chkHealth(h);if(!r.length)return w||`<p>Расхождений с один-эс нет.${at?' Проверено '+chkAt(at):''}</p>`;
  return w+`<p class="mk-muted">${r.filter(x=>x.status==='open').length} не проверено · один-эс сравнивается с таблицей «Молоко» и накладными сайта каждый час${at?' · проверено '+chkAt(at):''}</p>`+
  r.map((x,i)=>{const d=(x.t_sum!=null&&x.c_sum!=null)?Number(x.t_sum)-Number(x.c_sum):null;return `<button class="mk-row ${x.status==='open'?'mk-bad':'mk-okrow'}" data-chk="${i}"><span>${date(x.day)}<small>${esc(x.docs||'—')}</small></span><span>${esc(x.partner)}<small>${x.status==='open'?esc(kindTxt[x.kind]||x.kind)+(x.mine?' · вы ответственный':''):'Проверено: '+esc(x.verdict||'')}</small></span><b>один-эс ${fmt(x.c_kg,3)} кг · ${fmt(x.c_sum)} ₴<small>${esc(x.src||'таблица')} ${fmt(x.t_kg,3)} кг · ${fmt(x.t_sum)} ₴${d!=null&&Math.abs(d)>=0.01?` · разница ${d>0?'+':''}${fmt(d)} ₴`:''}</small></b></button>`}).join('')};
 const perKg=(s,k)=>Number(k)>0&&s!=null?` · ${fmt(Number(s)/Number(k))} ₴ за кг`:'';
 function chkView(x){const body=open(`<h2>${esc(x.partner)} · ${date(x.day)}</h2>
  <p class="${x.status==='open'?'mk-warning':''}">${esc(kindTxt[x.kind]||x.kind)}</p>
  <div class="mk-cell">Один-эс: ${esc(x.docs||'нет документа')}<small>${fmt(x.c_kg,3)} кг · ${fmt(x.c_sum)} ₴${perKg(x.c_sum,x.c_kg)}</small></div>
  <div class="mk-cell">${x.src==='сайт'?'Накладные сайта':x.src?'Таблица «Молоко»':'Таблица и сайт'}<small>${fmt(x.t_kg,3)} кг · ${fmt(x.t_sum)} ₴${perKg(x.t_sum,x.t_kg)}</small></div>
  ${x.resp?`<div class="mk-cell">Ответственный<small>${esc(x.resp)}</small></div>`:''}
  ${x.status==='ok'?`<div class="mk-cell">Проверено: ${esc(x.verdict)}<small>${esc(x.note||'')}${x.resolved_at?' · '+new Date(x.resolved_at).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv'}):''}</small></div>`:
  x.kind==='возможный повтор'?'<p>Поставка есть и в таблице, и на сайте. Решите выше, в списке «Одна поставка или две».</p>':x.can?`<form><label>Где верно<select class="input" name="v" data-native required><option value="">Выберите</option><option>Верно в один-эс</option><option>Верно в таблице</option><option>Исправлено</option></select></label>
  <label>Причина<textarea class="input" name="n" rows="3" required minlength="3" placeholder="Что проверили и что исправили"></textarea></label><p role="alert"></p><button class="btn btn-primary">Отметить проверенным</button></form>`:
  '<p class="mk-muted">Отметить может ответственный за договор или владелец.</p>'}`);
  const f=body.querySelector('form');if(!f)return;
  f.onsubmit=async e=>{e.preventDefault();const v=f.v.value,n=f.n.value.trim();const al=f.querySelector('[role=alert]');
   if(!v||n.length<3){al.textContent='Выберите, где верно, и напишите причину';return}
   f.querySelector('button').disabled=true;
   try{await Api.rpc('milk_check',{p:{action:'resolve',key:x.key,verdict:v,note:n}});closeDrawer();toast('Отмечено');alarm();fetchView()}
   catch(err){al.textContent=String(err?.message||'').includes('not_responsible')?'Отметить может только ответственный за договор':'Не сохранено';f.querySelector('button').disabled=false}}}
 root.onclick=e=>{
 const el=e.target.closest('button');if(!el)return;
 if(el.dataset.line!=null)return detail(rows[Number(el.dataset.line)]);
 if(el.dataset.doc!=null){const x=docs[Number(el.dataset.doc)];return x.src==='1c'?openOnec?.(x.id):docView(x.id,x)}
 if(el.dataset.chk!=null)return chkView(checks[Number(el.dataset.chk)]);
 if(el.dataset.do==='alarm'){tab=-4;$('#mk-tab').value='-4';flags=false;return render()}
 const k=el.dataset.do;if(!k)return;
 if(k==='retry')return init();if(k==='info')return info();if(k==='reload')return fetchView();
 if(k==='add')return add(Math.max(0,tab));
 if(k==='doc')return docForm();
 if(k==='jmore'||k==='jback'){offset=Math.max(0,offset+(k==='jmore'?100:-100));fetchView();root.scrollIntoView();return}
 if(k==='more'||k==='back'){offset+=k==='more'?50:-50;fetchView();root.scrollIntoView();return}
 if(k==='reset'){from=to=term='';offset=0;flags=false}
 if(k==='prev'||k==='next')day=new Date(Date.parse(day)+(k==='next'?1:-1)*86400000).toISOString().slice(0,10);
 if(k==='today')day=today;
 if(k.startsWith('day')){tab=Number(k.slice(3));$('#mk-tab').value=String(tab);from=to=day;term='';flags=false;offset=0}
 render()
 };
 await init();
 const sid=location.hash.match(/^#\/milk\/shot\/([0-9a-f-]{36})$/)?.[1];
 if(sid&&edit&&root.isConnected&&meta){
  try{
   const [shot]=await Api.rpc('milk_camera',{p:{action:'list',id:sid}});
   if(!root.isConnected)return;
   if(!shot?.verdict||shot.receipt){toast('Замер уже использован или не подтверждён');return}
   tab=0;$('#mk-tab').value='0';from=to=shot.day;render();add(0,shot)
  }catch{toast('Не удалось получить замер')}
 }
};
// Анализ молока по годам и месяцам (Оля, 21.12.2026). Используется на «Главной» и в разделе «Молочное сырьё».
window.milkHome=async(box,{Api,esc})=>{
 const t=(x,n=0)=>x==null?'—':Number(x).toLocaleString('ru-RU',{maximumFractionDigits:n,minimumFractionDigits:n});
 const tn=x=>x==null?'—':t(x/1000,0)+' т';
 const COL=['#9aa7c7','#6c8ae4','#4943a5','#c8a23a','#2f9e6b','#d1603d'];
 box.className='card mh fade-in';box.innerHTML='<div class="mh-h"><b>Молоко: анализ по годам</b><small>Загрузка…</small></div>';
 let alarmHtml='';try{const c=await Api.rpc('milk_check',{p:{action:'count'}});if(!c?.health)alarmHtml=noChk('a href="#/milk" data-mkchk','a');else if(c.health.state!=='ok')alarmHtml=`<a class="mk-alarm" href="#/milk" data-mkchk>Сверка молока с один-эс ${c.health.state==='stale'?'устарела':'не выполнена'}<small>${esc((c.health.reasons||[]).join('; '))}</small></a>`;if(c?.open)alarmHtml+=`<a class="mk-alarm" href="#/milk" data-mkchk>${c.open} ${c.open%10===1&&c.open%100!==11?'поступление молока не сходится':'поступлений молока не сходятся'} с один-эс${c.mine?` · ваших: ${c.mine}`:''}<small>Перепроверить</small></a>`}catch(e){if(!noRight(e))alarmHtml=noChk('a href="#/milk" data-mkchk','a')}
 let r;try{r=await Api.rpc('milk_report',{p:{}})}catch{box.querySelector('small').textContent='Не получилось загрузить';return}
 if(!box.isConnected)return;
 const M=r.months||[],years=[...new Set(M.map(x=>+x.m.slice(0,4)))].sort();
 const Y=years.map(y=>{const L=M.filter(x=>+x.m.slice(0,4)===y),s=k=>L.reduce((a,x)=>a+(Number(x[k])||0),0);
  const lu=L.reduce((a,x)=>a+(Number(x.loss_units)||0),0);return{y,n:L.length,in:s('in_kg'),sum:s('in_sum'),out:s('out_kg'),used:s('used_kg'),sold:s('sold_kg'),
  fat:L.reduce((a,x)=>a+(Number(x.fat)||0)*(Number(x.in_kg)||0),0)/(s('in_kg')||1),loss:L.filter(x=>x.loss!=null).reduce((a,x)=>a+Number(x.loss)*(Number(x.used_kg)||0),0)/(L.filter(x=>x.loss!=null).reduce((a,x)=>a+(Number(x.used_kg)||0),0)||1),days:s('days'),meas:s('measured')}});
 const last=new Date(r.archive_to||Date.now()),part=Y.length&&Y.at(-1).n<12;
 const ch=(a,b)=>!b?'':`<em class="${a>=b?'up':'down'}">${a>=b?'▲':'▼'} ${t(Math.abs(a/b*100-100))}%</em>`;
 const views={in_kg:'Принято молока',out_kg:'Выпуск продукции',loss:'Потери жира при фасовке, %',sold_kg:'Продано молоком'};
 const mb=r.maybe||[],mbN=mb.reduce((a,x)=>a+Number(x.n),0),mbK=mb.reduce((a,x)=>a+(Number(x.kg)||0),0);
 let view='in_kg';
 const mon=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
 const chart=()=>{const val=(y,m)=>{const x=M.find(z=>z.m===`${y}-${String(m+1).padStart(2,'0')}-01`);return x&&x[view]!=null?Number(x[view]):null};
  const all=years.flatMap(y=>mon.map((_,m)=>val(y,m)||0)),max=Math.max(1e-9,...all);
  return `<div class="mh-cols">${mon.map((n,m)=>`<div class="mh-g"><div class="mh-b">${years.map((y,i)=>{const v=val(y,m);return `<i data-s="height:${v==null?0:Math.max(1,v/max*100).toFixed(1)}%;background:${COL[(COL.length-years.length+i)%COL.length]}" title="${n} ${y}: ${v==null?'нет данных':view==='loss'?t(v,2)+'%':t(v)+' кг'}"></i>`}).join('')}</div><span>${n}</span></div>`).join('')}</div>
  <div class="mh-leg">${years.map((y,i)=>`<span><i data-s="background:${COL[(COL.length-years.length+i)%COL.length]}"></i>${y}</span>`).join('')}</div>`};
 const P=r.products||[],top=[...new Set(P.filter(x=>x.y===years.at(-1)).map(x=>x.p))].slice(0,8);
 const draw=()=>{box.innerHTML=`${box.closest('.mk')?'':alarmHtml}${mbN?`<p class="mk-warning">Итог не окончательный: возможен повтор, поставок ${mbN}${mbK?`, до ${t(mbK)} кг`:''}. Решить: «Молочное сырьё» → «Сверка с один-эс»</p>`:''}<div class="mh-h"><b>Молоко: анализ по годам</b><small>Таблица «Молоко» с 2023 года и накладные сайта${part?` · ${years.at(-1)} — по ${last.toLocaleDateString('ru-RU')}`:''}</small></div>
  <div class="mh-tw"><table class="mh-t"><thead><tr><th>Год</th><th>Принято</th><th>Средний жир</th><th>Сумма за молоко</th><th>Выпуск продукции</th><th>Продано молоком</th><th>Потери жира при фасовке</th></tr></thead><tbody>
  ${Y.map((x,i)=>{const p=Y[i-1];return `<tr><td>${x.y}${x.n<12?'*':''}</td><td>${tn(x.in)} ${p&&p.n===12&&x.n===12?ch(x.in,p.in):''}</td><td>${t(x.fat,2)}%</td><td>${t(x.sum/1e6,1)} млн ₴</td><td>${tn(x.out)} ${p&&p.n===12&&x.n===12?ch(x.out,p.out):''}</td><td>${tn(x.sold)}</td><td class="${x.loss>2?'bad':''}">${t(x.loss,2)}%</td></tr>`}).join('')}
  </tbody></table></div>
  <div class="mh-tabs">${Object.entries(views).map(([k,v])=>`<button type="button" class="chip${k===view?' on':''}" data-mv="${k}">${v}</button>`).join('')}</div>${chart()}
  ${top.length?`<div class="mh-tw"><table class="mh-t"><thead><tr><th>Выпуск по продуктам</th>${years.map(y=>`<th>${y}${Y.find(z=>z.y===y).n<12?'*':''}</th>`).join('')}</tr></thead><tbody>${top.map(p=>`<tr><td>${esc(p)}</td>${years.map(y=>{const x=P.find(z=>z.y===y&&z.p===p);return `<td>${x?tn(x.kg):'—'}</td>`}).join('')}</tr>`).join('')}</tbody></table></div>`:''}
  <p class="mh-n">* год неполный. Потери жира при фасовке = жир, ушедший на выпуск, минус жир в расфасованной продукции. Утренний замер в таблице был не каждый день (${Y.length?t(Y.at(-1).meas):0} из ${Y.length?t(Y.at(-1).days):0} дней в ${years.at(-1)}), поэтому общий баланс остатков пока не показываю. Продажи готовой продукции появятся, когда из один-эс начнут приходить документы.</p>`;
  box.querySelectorAll('[data-s]').forEach(e=>{e.style.cssText=e.getAttribute('data-s')});
  box.querySelectorAll('[data-mv]').forEach(b=>b.onclick=()=>{view=b.dataset.mv;draw()});
  const a=box.querySelector('[data-mkchk]');if(a)a.onclick=()=>sessionStorage.setItem('mk-tab','-4')};
 draw();
};
