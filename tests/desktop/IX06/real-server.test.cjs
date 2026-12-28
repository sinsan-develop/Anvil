'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs/promises');const os=require('node:os');const path=require('node:path');const tls=require('node:tls');const {spawn}=require('node:child_process');
const {verifySdk}=require('../../../apps/desktop/scripts/verify-sdk.cjs');
/** 격리 QA 서버·합성 계정 자료를 담은 JSON 파일. 서버를 켜 둔 때만 돈다. */
const config=process.env.ANVIL_IX06_QA_CONFIG;
test('설치형 앱을 실제 QA 서버에 붙이면 브라우저와 같은 프로젝트·작업 권한을 보고, 창 닫기와 종료가 다르다',{skip:!config,timeout:240000},async()=>{
 const qa=JSON.parse(await fs.readFile(config,'utf8')),origin=new URL(qa.origin);assert.equal(origin.hostname,'localhost');const {exe}=await verifySdk(),root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'anvil-ix06-')));await fs.mkdir(path.join(root,'appdata'));
 const der=await new Promise((resolve,reject)=>{const s=tls.connect({host:'localhost',port:Number(origin.port),rejectUnauthorized:false},()=>{resolve(s.getPeerCertificate().raw);s.end();});s.once('error',reject);}),fingerprint='sha256/'+require('node:crypto').createHash('sha256').update(der).digest('base64');
 const run=phase=>new Promise((resolve,reject)=>{
  const env={ANVIL_IX06_ROOT:root,ANVIL_IX06_QA_CONFIG:config,ANVIL_IX06_PHASE:phase,ANVIL_IX06_CERTIFICATE:fingerprint,TEMP:root,TMP:root};for(const key of ['SystemRoot','WINDIR','PATH','PROCESSOR_ARCHITECTURE'])if(process.env[key])env[key]=process.env[key];
  const child=spawn(exe,[path.join(__dirname,'real-server-main.cjs')],{env,windowsHide:true,stdio:['ignore','pipe','ignore']});let out='';child.stdout.on('data',b=>{out+=b;});child.once('error',reject);
  const timer=setTimeout(()=>child.kill(),100000);child.once('close',code=>{clearTimeout(timer);resolve({code,rows:out.split(/\r?\n/).filter(l=>l.startsWith('ANVIL_QA ')).map(l=>JSON.parse(l.slice(9)))});});
 });
 const names=r=>r.rows.map(v=>v.case??JSON.stringify(v));
 try{
  // 이 PC가 믿지 않는 인증서면 화면을 열지 않는다.
  assert.deepEqual(names(await run('untrusted')),['starts-without-connecting','unknown-certificate-rejected']);await fs.rm(path.join(root,'appdata'),{recursive:true,maxRetries:10,retryDelay:300});await fs.mkdir(path.join(root,'appdata'));
  const first=await run('first');assert.deepEqual(names(first),['starts-without-connecting','login-required','same-project','secret-not-in-renderer','close-window-keeps-work','quit-requested']);assert.equal(first.code,0);
  const seen=first.rows.find(r=>r.case==='same-project');assert.equal(seen.id,qa.projectId);assert.deepEqual(seen.control,qa.control);
  // 완전히 끝낸 뒤 다시 켜면 주소와 그 PC의 로그인만 남아 있고, 사람이 연결을 눌러야 이어진다.
  const second=await run('second');assert.deepEqual(names(second),['starts-without-connecting','login-kept','same-project','secret-not-in-renderer','close-window-keeps-work','quit-requested']);assert.equal(second.rows[0].originRemembered,true);assert.deepEqual(second.rows.find(r=>r.case==='same-project').control,seen.control);assert.equal(second.code,0);
  const saved=[];for(const e of await fs.readdir(path.join(root,'appdata'),{recursive:true,withFileTypes:true}))if(e.isFile())saved.push(path.join(e.parentPath,e.name));for(const file of saved)assert.equal((await fs.readFile(file)).includes(qa.password),false,path.basename(file));
 }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:300});}
});
