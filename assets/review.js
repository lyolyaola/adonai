// Read-only review of the bank journal, using the signed-in user's access.
window.adonaiReview = function (host,{Api,esc,money,isoToday,addDays,docNo,lang,detail}) {
  const tr=(ru,uk,en)=>lang==="uk"?uk:lang==="en"?en:ru;
  const date=s=>s.split("-").reverse().join(".");
  const norm=s=>String(s??"").trim().replace(/\s+/g," ").toLowerCase();
  const heading=tr("Контроль платежей","Контроль платежів","Payment review");
  const refresh=tr("Обновить","Оновити","Refresh");
  let version=0;
  async function run(){
    const tick=++version;
    const openKeys=new Set([...host.querySelectorAll("details[open]")].map(x=>x.dataset.group));
    const to=isoToday(), from=addDays(to,-6);
    host.innerHTML=`<section class="ar-panel"><header><div><small>ADONAI &nbsp; / &nbsp; ${date(from)} — ${date(to)}</small><h2>${heading}</h2></div><button disabled type="button">↻ ${refresh}</button></header><div class="ar-data" aria-live="polite">${tr("Проверяю списания…","Перевіряю списання…","Checking debits…")}</div></section>`;
    const btn=host.querySelector("button"), out=host.querySelector(".ar-data");
    btn.onclick=run;
    host.querySelector(".ar-panel").onreviewchange=run;
    try {
      const r=await Api.rpc("bank_journal",{p:{from,to,dir:"D",off:0,lim:1000}});
      if(!host.isConnected)return;
      if(!Array.isArray(r?.rows)||!Number.isInteger(r.count)||r.count<r.rows.length)throw Error();
      const buckets=new Map(), ids=new Set(), daily=Array(7).fill(0);
      let skipped=0, cents=0, latest="";
      for(const o of r.rows){
        const n=Math.round(Number(o.amount)*100), day=Math.round((Date.parse(o.op_date)-Date.parse(from))/86400000);
        if(o.direction!=="D"||!o.id||ids.has(o.id)||!Number.isSafeInteger(n)||!Number.isInteger(day)||day<0||day>6)throw Error();
        ids.add(o.id);
        if(o.op_date>latest)latest=o.op_date;
        if(o.currency==="UAH"){cents+=n;daily[day]+=n}
        const code=norm(o.counterparty_code),purpose=norm(o.purpose);
        if(!norm(o.account)||!code||/^0+$/.test(code)||!purpose||!o.currency||n<=0){skipped++;continue}
        const key=JSON.stringify([o.account,code,purpose,o.currency,n]);
        if(!buckets.has(key))buckets.set(key,[]);
        buckets.get(key).push(o);
      }
      const groups=[...buckets.values()].filter(g=>g.length>1);
      const matches=groups.flat();
      const items=new Map(),names=new Map();
      let ready=true;
      if(matches.length){
        try{
          const {data}=await Api.select("expense_items",[["select","id,name_ru,name_uk,name_en"]]);
          if(!Array.isArray(data))throw Error();
          for(const i of data)names.set(String(i.id),i["name_"+lang]||i.name_ru);
          for(let i=0;i<matches.length;i+=500){
            const part=await Api.rpc("bank_tx_items_of",{p:{ids:matches.slice(i,i+500).map(x=>x.id)}});
            if(!Array.isArray(part))throw Error();
            for(const x of part)items.set(x.id,x.item_id);
          }
        }catch{ready=false}
      }
      if(!host.isConnected||tick!==version)return;
      const missing=matches.filter(x=>!items.has(x.id));
      const uid=Api.user?.id;
      const key="adonai.checked.v1."+uid;
      const stamp=()=>Date.now();
      let marks={};
      const read=()=>{
        try{const v=JSON.parse(localStorage.getItem(key)||"{}");return Object.fromEntries(Object.entries(v).filter(([,d])=>Number(d)>stamp()-8*86400000))}
        catch{return {}}
      };
      const keys=groups.map(g=>g.map(x=>x.id).sort().join(":"));
      function draw(){
      marks=uid?read():{};
      const pending=groups.filter((g,i)=>!marks[keys[i]]).length;
      const noItem=tr("Без статьи","Без статті","Unassigned");
      const payment=x=>{
        const item=items.get(x.id);
        const label=!ready?"":item?(names.get(String(item))||"#"+item):noItem;
        return `<button type="button" data-review="${esc(x.id)}">${date(x.op_date)} · ${esc(docNo("bank",x.doc_no)||x.doc_number||x.id)} ↗<br><span class="${item?"":"ar-missing"}">${esc(label)}</span></button>`;
      };
      const group=(g,i)=>{
        const o=g[0], checked=!!marks[keys[i]];
        return `<div class="ar-pair"><details data-group="${esc(keys[i])}" ${openKeys.has(keys[i])?"open":""}><summary>${esc(o.counterparty||o.counterparty_code)} <b>${g.length} × ${money(o.amount)} ${esc(o.currency)}</b></summary>
          <p>${esc(o.company)} · …${esc(o.account.slice(-4))}<br>${esc(o.purpose)}</p>
          <div class="ar-docs">${g.map(payment).join("")}</div></details>
          <button type="button" class="ar-ok" data-check="${i}">${checked?tr("Вернуть на сверку","Повернути на звірку","Reopen"):tr("Всё верно","Усе правильно","Payments verified")}</button></div>`;
      };
      const max=Math.max(1,...daily);
      const partial=r.count!==r.rows.length;
      const metric=(label,value)=>`<div><small>${label}</small><strong>${value}</strong></div>`;
      const chart=daily.map((v,i)=>{
        const d=date(addDays(from,i)),h=Math.max(2,Math.round(v/max*40));
        return `<span title="${d} · ${money(v/100)} ₴"><svg width="100%" height="42" aria-hidden="true"><rect width="100%" rx="3" y="${42-h}" height="${h}" fill="${v?"#c6fa68":"#797791"}"/></svg>${d.slice(0,2)}</span>`;
      }).join("");
      out.innerHTML=`${partial?`<p>${tr("Неполная выборка","Неповна вибірка","Partial results")} · ${r.rows.length} / ${r.count}</p>`:""}
        <div class="ar-grid">${metric(tr("Списания в гривнах","Списання у гривнях","UAH debits"),money(cents/100)+" ₴")}
        <div class="ar-bars">${chart}</div>
        ${metric(tr("Сравнено","Порівняно","Compared"),ids.size-skipped)}
        ${metric(tr("Пар и групп на сверку","Пар і груп на звірку","Groups to check"),pending)}</div>
        <p>${latest?tr("Последнее списание","Останнє списання","Latest debit")+" · "+date(latest):tr("Нет списаний в выписках","Немає списань у виписках","No debits loaded")}
        ${skipped?" · "+tr("Не сравнивались","Не порівнювалися","Not compared")+" · "+skipped:""}</p>
        ${!ready?`<p>${tr("Не удалось загрузить статьи. Обновите отчёт.","Не вдалося завантажити статті. Оновіть звіт.","Categories unavailable. Refresh the report.")}</p>`:missing.length?`<p>${tr("Без статьи среди похожих платежей","Без статті серед схожих платежів","Unassigned among matches")} · ${missing.length}</p><div class="ar-docs">${missing.map(payment).join("")}</div>`:""}
        ${pending?`<p>${tr("У этих платежей совпадают сумма, валюта, счёт отправителя, код получателя и назначение. Если каждое списание верное, нажмите «Всё верно». Выбор статьи не закрывает сверку.","Збігаються сума, валюта, рахунок відправника, код одержувача й призначення. Якщо всі списання правильні, натисніть «Усе правильно». Вибір статті не закриває звірку.","Amount, currency, sender account, recipient code and purpose match. Verify each debit separately from its category.")}</p>`:""}
        ${groups.map((g,i)=>marks[keys[i]]?"":group(g,i)).join("")}
        ${pending<groups.length?`<details data-group="done" ${openKeys.has("done")?"open":""}><summary>✓ ${tr("Проверено","Перевірено","Reviewed")} · ${groups.length-pending}</summary>${groups.map((g,i)=>marks[keys[i]]?group(g,i):"").join("")}</details>`:""}
        ${groups.length?`<p>${tr("Отметки о сверке сохраняются в этом браузере.","Позначки про звірку зберігаються в цьому браузері.","Review marks are saved in this browser.")}</p>`:""}`;
      out.onclick=e=>{
        const b=e.target.closest("[data-review]");
        if(b){detail(b.dataset.review);return}
        const action=e.target.closest("[data-check]");
        if(!action)return;
        const id=keys[Number(action.dataset.check)];
        const next=read();
        if(marks[id])delete next[id];else next[id]=stamp();
        try{
          if(!uid)throw Error();
          localStorage.setItem(key,JSON.stringify(next));
          openKeys.clear();
          draw();
        }catch{action.textContent=tr("Не удалось сохранить отметку","Не вдалося зберегти позначку","Could not save review")}
      };
      }
      draw();
    }catch{
      out.textContent=tr("Не удалось проверить выписки. Повторите позже.","Не вдалося перевірити виписки. Спробуйте пізніше.","Could not check statements. Try again later.");
    }finally{btn.disabled=false}
  }
  run();
};
