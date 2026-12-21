window.milkPage=async(main,{Api,esc,isoToday,edit,openDrawer,closeDrawer,toast})=>{
 const call=(action,data={})=>Api.rpc('milk_register',{p:{...data,action}});
 const date=d=>d?d.split('-').reverse().join('.'):'—',num=x=>Number(String(x??'').replace(',','.'))||0;
 const fmt=(x,n=2)=>x==null?'—':Number(x).toLocaleString('ru-RU',{maximumFractionDigits:n});
 const cell=x=>typeof x==='number'?fmt(x,5):esc(x??'—');
 const btn=(k,v)=>'<button type="button" class="btn" data-do="'+k+'">'+v+'</button>';
 const root=document.createElement('section');root.className='mk';main.replaceChildren(root);
 const $=s=>root.querySelector(s);const today=isoToday();
 let tab=-1,day,meta,rows=[],seq=0,offset=0,from='',to='',term='',flags=false;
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
 <p>Архив таблицы «Молоко» по 20.12.2026 включительно. С 21.12.2026 приёмку, выпуск и утренние замеры вносят здесь, на сайте. В сводке архив и записи Adonai складываются. Данные пока не попадают в банк, проводки или склад один-эс.</p>
 <h3>Приёмка и реализация</h3><p>Жироединицы = натуральная масса × жирность в процентах. Базис по жиру = жироединицы / 3,4. Базис по жиру и белку = 40% базиса по жиру + 60% массы × белок / 3. Сумма = выбранный базис или натура × цена. В остаток идёт только натуральная масса. Цена для В.Г. хранится отдельно.</p>
 <h3>Производство</h3><p>Потребность в жироединицах = вес выпуска × жирность продукта. Молоко в кг = потребность / жирность танка. Обрат = молоко − выпуск + наполнитель. Плюс добавляет обрат, минус его расходует. К расходу жира добавляется обрат × 0,05. Формула взята из таблицы.</p>
 <p>Фасовка = сумма количества упаковок × 1, 0,4, 0,5, 0,9, 0,35 и 1. Вес без наполнителей = фасовка − наполнитель. Жир фасовки = фасовка × жирность продукта. Применены коэффициенты листа без дополнительной поправки плотности.</p>
 <h3>Баланс за день</h3><p>Молоко = утро + приёмка − реализация − расход на выпуск. Так же считается жир. Обрат = утро + оприходование − отгрузка + обрат из производства. Разница = расчёт на конец − замер следующего утра. При пустом или расчётном замере фактическая разница неизвестна.</p>
 <p>Разница фасовки в кг = обрат из производства − (расход молока − расфасованный вес без наполнителя). Доля = разница / расход. Потери жира = (расход жира − жир фасовки) / расход жира. Эти показатели не списываются повторно.</p>
 <h3>Масло · архив</h3><p>Отгрузка из реализации «Лубны». Выход масла = принятые кг × жирность / 74,8986. Потери = выход × 0,0033. Выход обрата = принято − масло − потери. Остатки у переработчика накапливают выход за минусом возвратов. Масло учитывается по возврату в M, обрат — по листу «ОБРАТ». Сальдо услуг = прежнее сальдо + стоимость переработки − дебет.</p>
 <p>Себестоимость в W использует стоимость молока, потерь, услуг и транспорта за вычетом обрата, делённую на выход масла. Ссылка на «цена молока» не разрешается. Автопроводки по маслу отключены.</p>
 <h3>Сверка</h3><p>Нажмите на строку журнала для просмотра формул. «На проверку» показывает расхождения, пропуски и одинаковые поставки. Одинаковые строки оставлены в итогах до сверки с документами. Строки без даты видны при фильтре «Все даты».</p>`);
 async function init(){
 root.innerHTML='<p>Загрузка молочного учёта…</p>';
 try{meta=await call('init');day=meta.last||today;if(!root.isConnected)return;
 root.innerHTML=`<div class="page-head"><h1 class="page-title">Молочное сырьё</h1><a class="btn" href="#/lab">Замер жирности</a>${btn('info','Как считается')}</div>
 <div class="mk-tools"><select class="input" aria-label="Журнал" id="mk-tab"><option value="-1">Баланс дня</option>${meta.tabs.map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><div id="mk-actions"></div></div>
 <div id="mk-filters"></div><div id="mk-view" aria-live="polite"></div>`;
 $('#mk-tab').onchange=e=>{tab=Number(e.target.value);offset=0;flags=false;term='';from=to='';render()};render()
 }catch{root.innerHTML='Не удалось загрузить учёт. '+btn('retry','Повторить')}
 }
 function render(){
 $('#mk-actions').innerHTML=(edit&&tab<6?btn('add',tab<0?'+ Приёмка':tab===4||tab===5?'+ Утренний замер':'+ Запись'):'')+btn('reload','Обновить');
 $('#mk-filters').innerHTML=tab<0?`<div class="mk-tools">${btn('prev','←')}<input class="input" aria-label="День" id="mk-day" type="date" value="${day}">${btn('next','→')}${btn('today','Сегодня')}</div>`:
 `<form class="mk-tools"><input class="input" type="search" placeholder="Поиск в журнале" value="${esc(term)}" name="q">
 ${tab!==7?`<label>С <input class="input" type="date" name="a" value="${from}"></label><label>По <input class="input" type="date" name="b" value="${to}"></label>`:''}
 <label><input type="checkbox" name="flags" ${flags?'checked':''}> На проверку</label>
 <button class="btn btn-primary">Показать</button>${btn('reset','Все даты')}</form>`;
 if(tab<0)$('#mk-day').onchange=e=>{if(e.target.value){day=e.target.value;fetchView()}};
 else $('#mk-filters form').onsubmit=e=>{e.preventDefault();const x=new FormData(e.target);term=x.get('q').trim();from=x.get('a')||'';to=x.get('b')||'';flags=x.has('flags');offset=0;fetchView()};
 fetchView()
 }
 async function fetchView(){
 const target=$('#mk-view'),s=++seq;target.textContent='Загрузка…';
 try{let r=tab<0?await call('day',{day}):await call('page',{tab,a:from||null,b:to||null,q:term,flags:flags?'yes':'',offset});
 if(s!==seq||!root.isConnected)return;
 if(tab<0){target.innerHTML=balance(r);return}
 rows=r.rows;target.innerHTML=`<p class="mk-muted">${r.total} строк · архив и записи Adonai · до 50 на странице</p>${rows.map((x,i)=>{
 let c=x.cells,who=[c[2],c[3],c[2],c[9],'Жиробаланс','Баланс обрата','Масло',c[1],'Отчёт','ТМЦ'][tab],weight=c[[5,5,6,8,2,2,2][tab]],sum=c[[15,7,14][tab]];
 return `<button class="mk-row" data-line="${i}"><span>${date(x.day)}<small>${x.fresh?'Adonai · '+esc(x.doc):'Строка '+x.id}</small></span><span>${esc(who||meta.tabs[tab].name)}<small>${x.void?'Аннулировано':x.flags?.length?'На проверку':tab===1?esc(c[2]):tab===0?esc(c[12]):''}</small></span><b>${weight!=null?cell(weight)+' кг':''}<small>${sum!=null?fmt(sum)+' ₴':''}</small></b></button>`}).join('')}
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
 const concerns=r.filter(x=>x.day===day&&x.nflags).length;
 return `<div class="mk-hero"><span>Принято за ${date(day)}</span><strong>${fmt(mass,3)} кг</strong><span>${list(0).length} поставок · ${fmt(sum(0,15))} ₴</span><p>${list(3).length?'Выпуск '+fmt(sum(3,8),3)+' кг · без наполнителя по фасовке '+fmt(sum(3,12),3)+' кг':'Нет записей о выпуске. Сводка предварительная.'}</p></div>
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
 ${x.void?'Аннулировано · '+esc(x.void):x.fresh&&edit?btn('void','Аннулировать запись'):' ' }`);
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
 root.onclick=e=>{
 const el=e.target.closest('button');if(!el)return;
 if(el.dataset.line!=null)return detail(rows[Number(el.dataset.line)]);
 const k=el.dataset.do;if(!k)return;
 if(k==='retry')return init();if(k==='info')return info();if(k==='reload')return fetchView();
 if(k==='add')return add(Math.max(0,tab));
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