// Проверка показа сверки молока на сайте: node supabase/tests/milk_check/ui_test.js assets/milk.js
const fs=require('fs');const src=fs.readFileSync(process.argv[2],'utf8');
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
// берётся сам код сайта: chkHealth, chkAt и ветка пустого списка из chkList
const m=src.match(/const chkHealth=[^\n]*\n const chkAt=[^\n]*\n const chkList=\(r,at,h\)=>\{const w=chkHealth\(h\);if\(!r\.length\)return [^\n]*;(?=\n)/);
if(!m){console.log('FAIL pattern');process.exit(1)}
const chk=new Function('esc',m[0]+"return w+'…'};return chkList")(esc);
const at='2026-12-24T19:12:00Z',list=(r,h,a=null)=>chk(r,a,h);
const t=[['пусто, health ok → «нет»',list([],{state:'ok'}).includes('Расхождений с один-эс нет')],
['пусто, health empty → предупреждение, без «нет»',!list([],{state:'empty',reasons:['нет документов один-эс с молоком']}).includes('нет.</p>')&&list([],{state:'empty',reasons:['x']}).includes('Сверка не выполнена')],
['пусто, stale → «нельзя считать пройденной»',list([],{state:'stale',reasons:['x']}).includes('нельзя считать пройденной')],
['пусто, never → «не запускалась»',list([],{state:'never',reasons:['x']}).includes('не запускалась')],
['причина экранируется',list([],{state:'stale',reasons:['<b>']}).includes('&lt;b&gt;')],
['пусто, health ok → рядом дата проверки по Киеву',/нет\. Проверено 24\.12, 21:12</.test(list([],{state:'ok'},at))],
['пусто, stale → даты «Проверено» и «нет» не видно',!/Проверено|Расхождений с один-эс нет/.test(list([],{state:'stale',reasons:['x']},at))]];
let ok=0;for(const [n,r] of t){console.log((r?'PASS':'FAIL')+' | '+n);if(r)ok++}console.log(ok+'/'+t.length);if(ok!==t.length)process.exit(1);
