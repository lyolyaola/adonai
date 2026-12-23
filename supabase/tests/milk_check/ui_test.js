// Проверка показа сверки молока на сайте: node supabase/tests/milk_check/ui_test.js assets/milk.js
const fs=require('fs');const src=fs.readFileSync(process.argv[2],'utf8');
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const m=src.match(/const chkHealth=[^\n]*\n const chkList=\(r,at,h\)=>\{const w=chkHealth\(h\);if\(!r\.length\)return w\|\|'<p>Расхождений с один-эс нет\.<\/p>';/);
if(!m){console.log('FAIL pattern');process.exit(1)}
const code=m[0].replace(/\n const chkList=.*$/s,'');eval(code.replace('const chkHealth','globalThis.chkHealth'));
const list=(r,h)=>{const w=chkHealth(h);if(!r.length)return w||'<p>Расхождений с один-эс нет.</p>';return w+'…'};
const t=[['пусто, health ok → «нет»',list([],{state:'ok'}).includes('Расхождений с один-эс нет')],
['пусто, health empty → предупреждение, без «нет»',!list([],{state:'empty',reasons:['нет документов один-эс с молоком']}).includes('нет.</p>')&&list([],{state:'empty',reasons:['x']}).includes('Сверка не выполнена')],
['пусто, stale → «нельзя считать пройденной»',list([],{state:'stale',reasons:['x']}).includes('нельзя считать пройденной')],
['пусто, never → «не запускалась»',list([],{state:'never',reasons:['x']}).includes('не запускалась')],
['причина экранируется',list([],{state:'stale',reasons:['<b>']}).includes('&lt;b&gt;')]];
let ok=0;for(const [n,r] of t){console.log((r?'PASS':'FAIL')+' | '+n);if(r)ok++}console.log(ok+'/'+t.length);if(ok!==t.length)process.exit(1);
