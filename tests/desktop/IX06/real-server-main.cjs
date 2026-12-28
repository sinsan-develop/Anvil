'use strict';
// 제품 Shell을 그대로 띄워 격리 QA 서버에 붙인다. 시험용인 것은 화면 밖 창 위치와 QA 인증서 하나의 신뢰뿐이다.
const electron=require('electron');const path=require('node:path');const assert=require('node:assert/strict');const fs=require('node:fs');
const {registerLocalScheme,createShell}=require('../../../apps/desktop/src/shell.cjs');
const root=process.env.ANVIL_IX06_ROOT;if(!root||!path.isAbsolute(root))throw Error('QA_ROOT_REQUIRED');
electron.app.setName('Anvil-IX06-QA');electron.app.setPath('appData',path.join(root,'appdata'));registerLocalScheme(electron);
const write=value=>process.stdout.write('ANVIL_QA '+JSON.stringify(value)+'\n'),sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(name,read){for(let i=0;i<400;i++){if(await read().catch(()=>false))return;await sleep(50);}throw Error('QA_WAIT_LIMIT '+name);}
// Windows의 Electron 주 프로세스는 표준 입력을 읽지 못해 부모가 만든 설정 파일을 읽는다.
let shell;
const input=JSON.parse(fs.readFileSync(process.env.ANVIL_IX06_QA_CONFIG,'utf8'));
electron.app.whenReady().then(async()=>{
 const {origin,loginName,password,projectId,projectName}=input,{ANVIL_IX06_PHASE:phase,ANVIL_IX06_CERTIFICATE:fingerprint}=process.env,ses=electron.session.fromPartition('persist:anvil-web');
 ses.setCertificateVerifyProc((request,done)=>done(phase!=='untrusted'&&request.hostname==='localhost'&&request.certificate.fingerprint===fingerprint?0:-3));
 shell=await createShell(electron);const local=shell.window.webContents;shell.window.setFocusable(false);const [w,h]=shell.window.getSize();shell.window.setPosition(-w-4000,-h-4000,false);
 const connect=()=>local.executeJavaScript(`(()=>{const o=document.getElementById('origin');o.value=${JSON.stringify(origin)};o.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('connect-form').requestSubmit();})()`,true);
 const quit=()=>local.executeJavaScript("window.confirm=()=>true;document.getElementById('quit').click()",true);
 if(phase==='second')assert.equal(shell.getState().origin,origin);assert.equal(shell.getRemote(),null);write({case:'starts-without-connecting',originRemembered:shell.getState().origin!==null});
 if(phase==='untrusted'){await connect();await until('tls',async()=>shell.getState().error==='TLS_ERROR');write({case:'unknown-certificate-rejected'});await quit();return;}
 await connect();await until('loaded',async()=>shell.getState().status.startsWith('화면불러옴'));const web=()=>shell.getRemote().webContents,js=code=>web().executeJavaScript(code,true);
 const signedIn=()=>js("document.body.innerText.includes('로그아웃')"),loginNeeded=()=>js("document.body.innerText.includes('Anvil 로그인')");await until('login',async()=>await loginNeeded()||await signedIn());const login=await loginNeeded();write({case:login?'login-required':'login-kept'});
 const fill=(name,value)=>js(`(()=>{const e=document.querySelector('input[name=${name}]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 if(login){await fill('username',loginName);await fill('password',password);await js("document.querySelector('input[name=password]').form.requestSubmit()");await until('signed-in',signedIn);}
 await js(`location.hash='#/projects/${projectId}/workspace'`);await until('project',()=>js(`document.body.innerText.includes(${JSON.stringify(projectName)})`));
 // 브라우저와 같은 서버의 같은 프로젝트·작업 권한을 본다. 앱 자체의 프로젝트 자료는 없다.
 const project=await js(`fetch('/api/v1/projects/${projectId}').then(r=>r.json())`);write({case:'same-project',id:project.id,control:project.controlState});
 const visible=await local.executeJavaScript("document.documentElement.outerHTML+JSON.stringify([localStorage.length,sessionStorage.length,document.cookie])"),cookies=await ses.cookies.get({}),secret=cookies.find(c=>c.name==='__Host-anvil.sid');
 assert.ok(secret?.httpOnly&&secret.secure);for(const value of [password,secret.value])assert.equal(visible.includes(value),false);assert.equal(await js("document.cookie.includes('anvil.sid')"),false);
 assert.deepEqual(await js("({node:typeof require,process:typeof process,bridge:typeof window.anvilDesktop})"),{node:'undefined',process:'undefined',bridge:'undefined'});write({case:'secret-not-in-renderer'});
 // 창을 닫아도 화면과 로그인은 그대로이고 서버에 아무 명령도 보내지 않는다.
 const sent=[];ses.webRequest.onSendHeaders(d=>{if(d.method!=='GET')sent.push(d.url);});shell.show();shell.window.close();assert.equal(shell.window.isVisible(),false);await sleep(1500);assert.equal(web().isDestroyed(),false);shell.show();
 assert.equal(await js(`fetch('/api/v1/projects/${projectId}').then(r=>r.status)`),200);assert.deepEqual(sent,[]);write({case:'close-window-keeps-work'});
 write({case:'quit-requested'});await quit();
}).catch(async error=>{const web=shell?.getRemote()?.webContents;write({error:error instanceof Error?error.message:'QA_FAILED',state:shell?.getState(),page:await web?.executeJavaScript('document.body.innerText.slice(0,400)').catch(()=>null)});electron.app.exit(1);});
