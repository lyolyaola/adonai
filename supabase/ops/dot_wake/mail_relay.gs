// Deploy as an authorized Google Apps Script web app; configure script properties.
// No message text, chat ID, employee name, data or arbitrary destination is accepted.
function doPost(e) {
  const response = result => ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
  try {
    const raw=e && e.postData && e.postData.contents;
    if(typeof raw!=='string'||raw.length>512)return response({ok:false});
    const v=JSON.parse(raw), p=PropertiesService.getScriptProperties();
    const key=p.getProperty('WAKE_KEY'), to=p.getProperty('WAKE_TO');
    if(!/^[a-f0-9]{64}$/.test(key||'')||!/^[-+.\w]+@gmail\.com$/i.test(to||''))return response({ok:false});
    if(!v||Object.keys(v).sort().join(',')!=='nonce,signature,ts'||typeof v.ts!=='string'||typeof v.nonce!=='string'||typeof v.signature!=='string')return response({ok:false});
    if(!/^\d{10}$/.test(v.ts)||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v.nonce)||!/^[a-f0-9]{64}$/.test(v.signature)||Math.abs(Math.floor(Date.now()/1000)-Number(v.ts))>180)return response({ok:false});
    const expected=Utilities.computeHmacSha256Signature(v.ts+':'+v.nonce,key,Utilities.Charset.UTF_8).map(b=>(b&255).toString(16).padStart(2,'0')).join('');
    let mismatch=0;for(let i=0;i<64;i++)mismatch|=expected.charCodeAt(i)^v.signature.charCodeAt(i);
    if(mismatch)return response({ok:false});
    const lock=LockService.getScriptLock();
    if(!lock.tryLock(3000))return response({ok:false,retry:true});
    try{
      const now=Date.now(),hour=Math.floor(now/3600000);
      const ledger=JSON.parse(p.getProperty('WAKE_LEDGER')||'{"hour":0,"count":0,"seen":{}}');
      if(ledger.hour!==hour){ledger.hour=hour;ledger.count=0;}
      for(const k of Object.keys(ledger.seen))if(ledger.seen[k]<now-600000)delete ledger.seen[k];
      if(ledger.seen[v.nonce])return response({ok:true,duplicate:true});
      // Avoid spam bursts and preserve quota. On failure the database keeps the pending message.
      const count=ledger.count;
      if(count>=20||MailApp.getRemainingDailyQuota()<2)return response({ok:false,retry:true});
      MailApp.sendEmail(to,'ADONAI-DOT-WAKE: SIGNAL','Новое обращение к Доту. Содержание остаётся в Адонае.');
      ledger.seen[v.nonce]=now;ledger.count=count+1;p.setProperty('WAKE_LEDGER',JSON.stringify(ledger));
      return response({ok:true});
    }finally{lock.releaseLock();}
  }catch(_){return response({ok:false,retry:true});}
}
