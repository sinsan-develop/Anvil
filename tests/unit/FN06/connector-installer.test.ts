import test,{after,before} from 'node:test';
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {rootCertificates} from 'node:tls';
import {dirname,join} from 'node:path';
import {promisify} from 'node:util';
import {commandFile,setupFile,type SetupPackages} from '../../../apps/server/modules/connections/connector-setup.ts';
import {buildConnector,type ConnectorBundle} from '../../../scripts/build-connector.ts';

const skip=process.platform!=='win32',run=promisify(execFile),sha=(v:Buffer|string)=>createHash('sha256').update(v).digest('hex'),windows=process.env.SystemRoot??'C:\\Windows';
// 한글, 공백, 셸이 특별하게 보는 글자가 든 사용자 폴더에서도 돼야 한다.
const root=skip?'':mkdtempSync(join(tmpdir(),'anvil-설치 100% & ')),registry='HKCU:\\Software\\AnvilSetupTest-'+randomUUID();
let bundle:ConnectorBundle,packages:SetupPackages,server:Server,asked:string[]=[],serve:(name:string)=>Buffer|null,ca:string;const content:Record<string,Buffer>={};
const system=(name:string)=>join(windows,'System32',name);
before(async()=>{
 if(skip)return;const at=(...v:string[])=>join(root,'만들기',...v);await buildConnector(at('bundle.json'));bundle=JSON.parse(readFileSync(at('bundle.json'),'utf8'));
 mkdirSync(at('node-v1','x'),{recursive:true});copyFileSync(process.execPath,at('node-v1','node.exe'));await run(system('tar.exe'),['-a','-cf','node.zip','node-v1/node.exe'],{cwd:at()});
 mkdirSync(at('codex','bin'),{recursive:true});writeFileSync(at('codex','bin','codex.exe'),'fake codex');writeFileSync(at('codex','codex-package.json'),JSON.stringify({version:'0.172.0',target:'x86_64-pc-windows-msvc'}));await run(system('tar.exe'),['-czf','../codex.tar.gz','bin','codex-package.json'],{cwd:at('codex')});
 content['/node.zip']=readFileSync(at('node.zip'));content['/codex.tar.gz']=readFileSync(at('codex.tar.gz'));
 server=createServer((q,r)=>{asked.push(q.url!);const v=serve(q.url!);if(!v){r.destroy();return;}const from=Number(/^bytes=(\d+)-$/.exec(q.headers.range??'')?.[1]??0);if(from>=v.length&&from){r.writeHead(416).end();return;}r.writeHead(from?206:200,{'content-length':v.length-from,...(from?{'content-range':`bytes ${from}-${v.length-1}/${v.length}`}:{})});r.end(v.subarray(from));});
 await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok));const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
 packages={node:{version:'24.22.1',url:base+'/node.zip',sha256:sha(content['/node.zip']!),bytes:content['/node.zip']!.length,installedBytes:statSync(process.execPath).size,entry:'node-v1/node.exe',executableSha256:sha(readFileSync(process.execPath))},
  codex:{version:'0.172.0',url:base+'/codex.tar.gz',sha256:sha(content['/codex.tar.gz']!),bytes:content['/codex.tar.gz']!.length,installedBytes:1000,executableSha256:sha('fake codex')}};
 ca=rootCertificates[0]!;
});
after(async()=>{if(skip)return;server.close();await run(system('reg.exe'),['delete',registry.replace(':',''),'/f']).catch(()=>{});rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:200});});

interface Pc{home:string;local:string;desktop:string;at:(...v:string[])=>string;env:NodeJS.ProcessEnv;key:string}
function pc():Pc{const home=mkdtempSync(join(root,'사용자 ')),local=join(home,'Local'),desktop=join(home,'바탕 화면');for(const v of [local,desktop,join(home,'Temp')])mkdirSync(v);serve=name=>content[name]??null;asked=[];
 return {home,local,desktop,at:(...v)=>join(local,'Programs','AnvilConnector',...v),key:registry+'\\'+randomUUID(),env:{SystemRoot:windows,SystemDrive:windows.slice(0,2),PATH:join(windows,'System32'),PATHEXT:'.COM;.EXE;.BAT;.CMD',TEMP:join(home,'Temp'),TMP:join(home,'Temp'),LOCALAPPDATA:local,APPDATA:join(home,'Roaming'),USERPROFILE:home}};}
/** Node를 이미 받아 둔 PC. 큰 파일을 시험마다 다시 받지 않는다. */
const ready=():Pc=>{const p=pc();mkdirSync(p.at('node','24.22.1'),{recursive:true});copyFileSync(process.execPath,p.at('node','24.22.1','node.exe'));return p;};
/** 받은 파일에서 스크립트만 꺼내 시험용 위치로 돌린다. 나머지는 받은 파일 그대로다. */
const start=(p:Pc,file:string)=>{const at=join(p.home,randomUUID()+'.cmd');writeFileSync(at,file);
 const command=`$t=[IO.File]::ReadAllText('${at.replaceAll("'","''")}').Split([string[]]("#ANVIL-SCRIPT","#ANVIL-DATA"),[StringSplitOptions]::None);& ([ScriptBlock]::Create($t[1])) $t[2] -Local $env:LOCALAPPDATA -Desktop '${p.desktop}' -Registry '${p.key}' -NoStart`;
 const child=spawn(system('WindowsPowerShell\\v1.0\\powershell.exe'),['-NoProfile','-NonInteractive','-Command','[Console]::OutputEncoding=[Text.Encoding]::UTF8;'+command],{env:p.env,stdio:['ignore','pipe','pipe']});let out='';
 child.stdout.setEncoding('utf8').on('data',v=>{out+=v;});child.stderr.setEncoding('utf8').on('data',v=>{out+=v;});return {child,said:()=>out,done:new Promise<{code:number|null;out:string}>(ok=>child.on('close',code=>ok({code,out})))};};
const install=(p:Pc,o:Partial<Parameters<typeof setupFile>[0]>={})=>start(p,setupFile({origin:'https://localhost:3830',ca,bundle,packages,...o}));
const uninstall=(p:Pc)=>start(p,readFileSync(p.at('app','uninstall.cmd'),'utf8'));
const registered=async(p:Pc)=>(await run(system('reg.exe'),['query',p.key.replace(':','')+'\\AnvilConnector']).catch(()=>({stdout:''}))).stdout;

test('빈 PC에 프로그램·Node·Codex·아이콘을 놓고, 그 아이콘의 프로그램이 실제로 실행된다',{skip},async()=>{
 const p=pc(),r=await install(p).done;assert.equal(r.code,0,r.out);assert.match(r.out,/설치를 마쳤습니다/);
 assert.equal(sha(readFileSync(p.at('node','24.22.1','node.exe'))),packages.node.executableSha256);assert.equal(readFileSync(p.at('codex','0.172.0','bin','codex.exe'),'utf8'),'fake codex');
 for(const [name,text] of Object.entries(bundle.files))assert.equal(readFileSync(p.at('app',name),'utf8'),text);assert.match(readFileSync(p.at('app','ca.crt'),'utf8'),/BEGIN CERTIFICATE/);
 const icon=readFileSync(join(p.desktop,'Anvil PC 연결.cmd'),'utf8');assert.ok(icon.includes(p.at('app','runtime','connector.mjs').replaceAll('%','%%')));assert.ok(icon.includes('--server "https://localhost:3830"'));
 assert.match((await run(p.at('node','24.22.1','node.exe'),[p.at('app','runtime','connector.mjs'),'상태'],{env:p.env})).stdout,/등록하지 않았|지문|연결/);
 assert.match(await registered(p),/Anvil PC/);assert.deepEqual(readdirSync(p.at()).sort(),['app','codex','node']);
});
test('다시 설치하면 받아 둔 것은 다시 받지 않고 프로그램만 바꾸며 연결 정보는 그대로다',{skip},async()=>{
 const p=ready();assert.equal((await install(p).done).code,0);const kept=join(p.local,'AnvilConnector','connector.json');mkdirSync(dirname(kept),{recursive:true});writeFileSync(kept,'keep');mkdirSync(p.at('codex','0.171.0'));asked=[];
 const newer={...bundle,files:{...bundle.files,'runtime/connector.mjs':bundle.files['runtime/connector.mjs']+'\n// newer'}},r=await install(p,{bundle:newer}).done;assert.equal(r.code,0,r.out);
 assert.deepEqual(asked,[]);assert.match(readFileSync(p.at('app','runtime','connector.mjs'),'utf8'),/\/\/ newer$/);assert.equal(readFileSync(kept,'utf8'),'keep');assert.deepEqual(readdirSync(p.at('codex')),['0.172.0']);
});
test('받은 파일의 해시가 다르거나 끊기면 멈추고, 이전 프로그램은 남으며, 다시 실행하면 이어서 된다',{skip},async()=>{
 const p=ready(),bad=Buffer.from(content['/codex.tar.gz']!);bad[bad.length>>1]!^=1;serve=name=>name==='/codex.tar.gz'?bad:content[name]!;
 const wrong=await install(p).done;assert.equal(wrong.code,1);assert.match(wrong.out,/확인한 것과 다릅니다/);assert.equal(existsSync(p.at('app')),false);assert.equal(existsSync(join(p.desktop,'Anvil PC 연결.cmd')),false);
 serve=()=>null;const cut=await install(p).done;assert.equal(cut.code,1);assert.match(cut.out,/인터넷 연결을 확인/);
 serve=name=>content[name]!;asked=[];const r=await install(p).done;assert.equal(r.code,0,r.out);assert.deepEqual(asked,['/codex.tar.gz']);
 const next={...packages,codex:{...packages.codex,version:'0.173.0',sha256:'0'.repeat(64),executableSha256:'1'.repeat(64)}},again=await install(p,{packages:next}).done;
 assert.equal(again.code,1);assert.equal(readFileSync(p.at('app','runtime','connector.mjs'),'utf8'),bundle.files['runtime/connector.mjs']);assert.ok(existsSync(p.at('codex','0.172.0','bin','codex.exe')));
});
test('무엇을 왜 어디에 설치하는지 받기 전에 알리고, 다시 설치할 때는 짧게 알린다',{skip},async()=>{
 const p=pc(),first=await install(p).done;assert.equal(first.code,0,first.out);const intro=first.out.slice(0,first.out.indexOf('내려받습니다'));
 for(const word of [/Anvil PC 연결을 설치합니다/,/Node\s*: 연결 프로그램을 실행/,/Codex\s*: Anvil이 이 PC에서 일을 맡기는/,/설치된 앱/,/관리자 권한/])assert.match(intro,word);assert.ok(intro.includes(p.at()),intro);
 const again=await install(p).done;assert.match(again.out,/새로 바꿉니다/);assert.doesNotMatch(again.out,/일을 맡기는/);
});
test('받다 만 파일은 이어서 받는다',{skip},async()=>{
 const p=ready(),all=content['/codex.tar.gz']!;mkdirSync(p.at('downloads'),{recursive:true});writeFileSync(p.at('downloads',packages.codex.sha256+'.part'),all.subarray(0,50));
 assert.equal((await install(p).done).code,0);assert.equal(readFileSync(p.at('codex','0.172.0','bin','codex.exe'),'utf8'),'fake codex');
});
test('이 PC에 맞는 Codex가 있으면 내려받지 않고, 다른 버전만 있으면 사용자의 것은 두고 따로 받는다',{skip},async()=>{
 const own=(p:Pc,text:string)=>{const file=join(p.home,'.codex','packages','standalone','releases','x','bin','codex.exe');mkdirSync(dirname(file),{recursive:true});writeFileSync(file,text);return file;};
 const same=pc();own(same,'fake codex');assert.equal((await install(same).done).code,0);assert.deepEqual(asked,['/node.zip']);assert.equal(existsSync(same.at('codex')),false);
 const other=ready(),file=own(other,'old codex');assert.equal((await install(other).done).code,0);assert.ok(asked.includes('/codex.tar.gz'));assert.equal(readFileSync(file,'utf8'),'old codex');
});
test('디스크가 모자라면 받기 전에 멈춘다',{skip},async()=>{
 const p=pc(),r=await install(p,{packages:{...packages,node:{...packages.node,installedBytes:Number.MAX_SAFE_INTEGER}}}).done;assert.equal(r.code,1);assert.match(r.out,/디스크 공간/);assert.deepEqual(asked,[]);
});
test('연결 창이 켜져 있으면 끝내지 않고 닫힐 때까지 기다렸다가 이어서 한다',{skip},async()=>{
 const p=ready();assert.equal((await install(p).done).code,0);const open=spawn(p.at('node','24.22.1','node.exe'),['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
 for(const next of [()=>install(p),()=>uninstall(p)]){
  const again=open.exitCode===null&&!open.killed?open:spawn(p.at('node','24.22.1','node.exe'),['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});await new Promise(ok=>setTimeout(ok,300));
  const work=next();for(let n=0;n<150&&!/창을 닫/.test(work.said());n++)await new Promise(ok=>setTimeout(ok,100));assert.match(work.said(),/창을 닫/);assert.equal(again.exitCode,null);again.kill();const r=await work.done;assert.equal(r.code,0,r.out);
 }
});
test('프로그램을 바꾸다 꺼졌으면 다음 실행 때 이전 프로그램부터 되돌린다',{skip},async()=>{
 const p=ready();assert.equal((await install(p).done).code,0);const {renameSync}=await import('node:fs');renameSync(p.at('app'),p.at('app.old'));serve=()=>null;
 const next={...packages,codex:{...packages.codex,sha256:'0'.repeat(64),executableSha256:'1'.repeat(64)}};assert.equal((await install(p,{packages:next}).done).code,1);assert.ok(existsSync(p.at('app','runtime','connector.mjs')));
});
test('제거하면 프로그램과 아이콘, 앱 목록만 지우고 등록 키와 남이 만든 아이콘은 남긴다',{skip},async()=>{
 const p=ready();assert.equal((await install(p).done).code,0);const keys=join(p.local,'AnvilConnector','keys','k');mkdirSync(dirname(keys),{recursive:true});writeFileSync(keys,'key');const icon=join(p.desktop,'Anvil PC 연결.cmd'),remover=readFileSync(p.at('app','uninstall.cmd'),'utf8');
 const r=await uninstall(p).done;assert.equal(r.code,0,r.out);assert.match(r.out,/신뢰를 해제/);assert.equal(existsSync(p.at()),false);assert.equal(existsSync(icon),false);assert.equal(await registered(p),'');assert.equal(readFileSync(keys,'utf8'),'key');
 writeFileSync(icon,'@echo mine');assert.equal((await start(p,remover).done).code,0);assert.equal(readFileSync(icon,'utf8'),'@echo mine');
});
test('받은 파일을 그대로 실행해도 한글이 든 경로와 내용을 읽고, 스스로 지워져도 오류를 내지 않는다',{skip},async()=>{
 const p=pc(),file=join(p.home,'Anvil-PC-설치 (1).cmd');writeFileSync(file,commandFile("param([string]$Json)\n[IO.File]::WriteAllText((Join-Path $env:TEMP 'out'),($Json|ConvertFrom-Json).말+$PSVersionTable.PSVersion.Major+[Environment]::CurrentDirectory);Remove-Item -LiteralPath $env:ANVIL_SETUP;exit 3",{말:'한글 "%PATH%" & ^'},true));
 // PowerShell 7에서 실행하면 넘어오는 값. 그대로 두면 Windows PowerShell의 기본 명령이 깨진다.
 const env={...p.env,PSModulePath:'C:\\Program Files\\PowerShell\\7\\Modules'},child=spawn(system('cmd.exe'),['/d','/s','/c',`""${file}""`],{env,windowsVerbatimArguments:true,stdio:['pipe','pipe','pipe']});let out='';for(const v of [child.stdout,child.stderr])v.on('data',b=>{out+=b.toString('utf8');});child.stdin.end('\r\n');
 await new Promise(ok=>child.on('close',ok));assert.ok(existsSync(join(p.home,'Temp','out')),out);assert.equal(readFileSync(join(p.home,'Temp','out'),'utf8'),'한글 "%PATH%" & ^5'+windows);assert.equal(existsSync(file),false);assert.doesNotMatch(out,/batch file|배치 파일/i);
});
test('설치에 실패하면 이유를 읽을 수 있게 멈춘다',{skip},async()=>{
 const p=pc(),file=join(p.home,'a.cmd');writeFileSync(file,commandFile("Write-Host '이유';exit 1",{},false));const child=spawn(system('cmd.exe'),['/d','/s','/c',`""${file}""`],{env:p.env,windowsVerbatimArguments:true,stdio:['pipe','pipe','ignore']});let out='';child.stdout.setEncoding('utf8').on('data',v=>{out+=v;});
 child.stdin.end('\r\n');await new Promise(ok=>child.on('close',ok));assert.match(out,/이유[\s\S]*(Press any key|계속하려면)/);
});
