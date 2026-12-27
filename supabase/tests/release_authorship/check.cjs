const assert=require('node:assert/strict'), path=require('node:path'),fs=require('node:fs');
require('../../../assets/release-authors.js');
const releases=require('../../../releases.json');
let n=0;function T(name,v){assert.ok(v,name);console.log('PASS',name);n++}
const e={action:'release',section:'site',user_id:null,row_id:'v166',at:'2026-12-27T02:32:58Z',user_name:'Claude',new_data:{}};
for(const d of releases.filter(x=>x.author==='Дот'&&x.author_commit)) T('historical v'+d.v,adonaiReleaseAuthor({...e,row_id:'v'+d.v,at:d.at}).name==='Дот');
T('same version different time remains unchanged',adonaiReleaseAuthor({...e,at:'2026-12-27T02:32:59Z'})===null);
T('employee and other events unchanged',adonaiReleaseAuthor({...e,user_id:'person'})===null&&adonaiReleaseAuthor({...e,action:'update'})===null&&adonaiReleaseAuthor({...e,section:'bank'})===null);
T('Claude new release preserved',adonaiReleaseAuthor({...e,row_id:'v200',new_data:{author:'Claude',author_commit:'abcdef0'}}).name==='Claude');
T('arbitrary author rejected',adonaiReleaseAuthor({...e,row_id:'v200',new_data:{author:'Owner'}})===null);
T('original data untouched',e.user_name==='Claude'&&Object.keys(e.new_data).length===0);
console.log(n+'/'+n+' PASS')
