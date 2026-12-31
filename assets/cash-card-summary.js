/* Read-only card summary, outside the cash ledger and its totals. */
window.mountCardCashSummary = async function(root, Api, lang, money) {
  if (!root) return;
  root.hidden = true;
  root.replaceChildren();
  const tr = (ru,uk,en) => lang === 'uk' ? uk : lang === 'en' ? en : ru;
  const el = (tag,parent,text,cls) => { const n=document.createElement(tag); if(cls)n.className=cls; if(text!==undefined)n.textContent=text;parent.append(n);return n; };
  const amt = (v,c='UAH') => v===null||v===undefined ? '—' : money(Number(v))+' '+c;
  const day = v => v ? String(v).slice(0,10).split('-').reverse().join('.') : '—';
  try {
    const x = await Api.rpc('bankcmp_main_card_cash_summary_20261231', {});
    if (!root.isConnected || !x || x.cash_total_included !== false || typeof x.account_ref !== 'string' || !x.account_ref.startsWith('1c:')) return;
    const row=el('div',root,undefined,'card cash-card-summary');
    const title=el('div',row,undefined,'cash-card-summary-title');
    el('b',title,x.label||tr('Карта','Картка','Card'));
    el('span',title,tr('Безналичные · не входит в кассовый остаток','Безготівкові · не входить у залишок каси','Non-cash · not included in cash totals'),'muted');
    const balance=el('div',row,undefined,'cash-card-summary-col');
    el('span',balance,tr('Остаток по выписке','Залишок за випискою','Statement balance'),'muted');
    el('b',balance,x.balance!==null&&x.balance!==undefined?amt(x.balance,x.currency):tr('Не подтверждён','Не підтверджено','Unverified'));
    if(x.balance_as_of)el('span',balance,tr('Последняя операция: ','Остання операція: ','Last transaction: ')+day(x.balance_as_of)+' '+String(x.balance_as_of).slice(11,16),'muted');
    const period=day(x.from)+' – '+day(x.to),flows=el('div',row,undefined,'cash-card-summary-col');
    el('span',flows,tr('Движения 1С за месяц','Рухи 1С за місяць','1C this month')+' · '+period,'muted');
    el('span',flows,Number(x.count)>0?tr('Приход ','Надходження ','In ')+amt(x.incoming,x.currency)+' · '+tr('Расход ','Витрата ','Out ')+amt(x.outgoing,x.currency):tr('Нет загруженных движений','Немає завантажених рухів','No loaded movements'));
    const bank=el('div',row,undefined,'cash-card-summary-col');
    el('span',bank,tr('Выписка за месяц','Виписка за місяць','Statement this month'),'muted');
    el('span',bank,x.bank_statement_loaded&&Number(x.bank_count)>0?tr('Приход ','Надходження ','In ')+amt(x.bank_incoming,x.currency)+' · '+tr('Расход ','Витрата ','Out ')+amt(x.bank_outgoing,x.currency):tr('Нет загруженных движений','Немає завантажених рухів','No loaded movements'));
    if (Number(x.quarantine)>0) el('span',bank,tr('Есть реквизиты для проверки','Є реквізити для перевірки','Source fields need review'),'muted');
    const a=el('a',row,tr('Открыть сверку','Відкрити звірку','Open comparison'),'btn');
    a.href='#/bank/all';a.onclick=()=>{try{
      sessionStorage.setItem('adonai.bankcmp.preselect',x.account_ref);
      sessionStorage.removeItem('adonai.bankcmp.preselectPeriod');
      const last=String(x.balance_as_of||'').slice(0,10), begin=String(x.from||'').slice(0,10);
      if(Number(x.bank_count)===0 && /^\d{4}-\d{2}-\d{2}$/.test(last) && last<begin) sessionStorage.setItem('adonai.bankcmp.preselectPeriod',JSON.stringify({account:x.account_ref,last}));
    }catch(_){}};
    root.hidden=false;
  } catch (_) { /* denied/unavailable: never expose a private card or affect cash rendering */ }
};
