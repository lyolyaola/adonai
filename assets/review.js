// Read-only review of the bank journal, using the signed-in user's access.
window.adonaiReview = function (host,{Api,esc,money,isoToday,addDays,docNo,lang,detail}) {
  const tr=(ru,uk,en)=>lang==="uk"?uk:lang==="en"?en:ru;
  const date=s=>s.split("-").reverse().join(".");
  const norm=s=>String(s??"").trim().replace(/\s+/g," ").toLowerCase();
  const heading=tr("Контроль платежей","Контроль платежів","Payment review");
  const refresh=tr("Обновить","Оновити","Refresh");
  async function run(){
    const to=isoToday(), from=addDays(to,-6);
    host.innerHTML=`<section class="ar-panel"><header><div><small>ADONAI &nbsp; / &nbsp; ${date(from)} — ${date(to)}</small><h2>${heading}</h2></div><button disabled type="button">↻ ${refresh}</button></header><div class="ar-data" aria-live="polite">${tr("Проверяю списания…","Перевіряю списання…","Checking debits…")}</div></section>`;
    const btn=host.querySelector("button"), out=host.querySelector(".ar-data");
    btn.onclick=run;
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
        ${metric(tr("Групп для сверки","Груп для звірки","Groups to check"),groups.length)}</div>
        <p>${latest?tr("Последнее списание","Останнє списання","Latest debit")+" · "+date(latest)+"<br>":""}${ids.size?tr("По загруженным выпискам. Совпадают счёт отправителя, код получателя, сумма, валюта и назначение. Повторную оплату нужно подтвердить.","За завантаженими виписками. Збігаються рахунок відправника, код отримувача, сума, валюта й призначення. Повторну оплату треба підтвердити.","Loaded statements only. Same source account, recipient code, amount, currency and purpose. Check before treating as duplicates."):tr("Нет загруженных списаний за период.","Немає завантажених списань за період.","No debits loaded for this period.")}
        ${skipped?tr("Без данных для сравнения","Без даних для порівняння","Insufficient details")+" · "+skipped:""}</p>
        ${groups.map(g=>{
          const o=g[0];
          return `<details><summary>${esc(o.counterparty||o.counterparty_code)} <b>${g.length} × ${money(o.amount)} ${esc(o.currency)}</b></summary>
          <p>${esc(o.company)} · …${esc(o.account.slice(-4))}<br>${esc(o.purpose)}</p>
          ${g.map(x=>`<button type="button" data-review="${esc(x.id)}">${date(x.op_date)} · ${esc(docNo("bank",x.doc_no)||x.doc_number||x.id)} ↗</button>`).join("")}</details>`;
        }).join("")}`;
      out.onclick=e=>{const b=e.target.closest("[data-review]");if(b)detail(b.dataset.review)};
    }catch{
      out.textContent=tr("Не удалось проверить выписки. Повторите позже.","Не вдалося перевірити виписки. Спробуйте пізніше.","Could not check statements. Try again later.");
    }finally{btn.disabled=false}
  }
  run();
};
