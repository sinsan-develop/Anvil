import {missionExchangeBytes} from '../../../contracts/runtime/agent-mission-v1.ts';
import {sourceFileExchangeBytes} from '../../../contracts/runtime/source-file-v1.ts';
import assert from 'node:assert/strict';
import {createHash,createPublicKey,randomBytes,randomUUID,verify} from 'node:crypto';
import {copyFileSync,existsSync,renameSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {after,before,test} from 'node:test';
import {buildConnectorHelper,helperSourceSha256} from '../../../apps/connector/runtime/connector-helpers.ts';
import {forceRemaining,remainingProcesses,startRunHost,type RunProcess} from '../../../apps/connector/runtime/codex-run-host.ts';
import {WindowsProtectedStore} from '../../../apps/connector/security/secret-store.ts';
import {WindowsTokenStore} from '../../../apps/connector/security/token-store.ts';
import {writerReportBytes,type WriterReport} from '../../../contracts/runtime/project-writer-authority-v1.ts';
import {writerRequestReadBytes,type WriterRequestReadV1} from '../../../contracts/runtime/writer-connector-v1.ts';

// 실제 도우미를 임시 폴더에 만들어 실행한다. 합성 자식 프로세스만 띄운다.
const skip=process.platform!=='win32',fixture=resolve('tests/unit/FN06/fixtures/codex-trial-child.mjs');
let dir='',nodeHash='';const helpers:Record<string,{path:string;sha256:string;sourceSha256:string}>={};
const folder=()=>{const path=join(dir,randomUUID());mkdirSync(path);return path;};
before(async()=>{if(skip)return;dir=mkdtempSync(join(tmpdir(),'anvil-c2-helpers-'));nodeHash=createHash('sha256').update(readFileSync(process.execPath)).digest('hex');
 for(const name of ['ProtectedStore','TokenStore','CodexRunHost'] as const)helpers[name]=await buildConnectorHelper(name,dir);});
after(()=>{if(dir)rmSync(dir,{recursive:true,force:true,maxRetries:20,retryDelay:100});});
const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch{return false;}},own=(v:RunProcess[])=>v.filter(p=>!/\\conhost\.exe$/i.test(p.image));
const until=async(check:()=>boolean|Promise<boolean>)=>{for(let n=0;n<300;n++){if(await check())return;await new Promise(ok=>setTimeout(ok,50));}throw Error('기다린 상태가 오지 않았다');};
const ref=(version=1)=>({id:randomUUID(),version,contentHash:createHash('sha256').update(randomUUID()).digest('hex')}),h=()=>ref().contentHash;

test('도우미는 한 번만 만들고 같은 파일을 다시 쓴다',{skip},async()=>{assert.deepEqual(await buildConnectorHelper('CodexRunHost',dir),helpers.CodexRunHost);assert.equal(readdirSync(dir).some(v=>v.endsWith('.new')),false);});

test('다른 폴더에서 만들어도 식별값은 같고, 소스나 컴파일 옵션이 바뀌면 달라진다',{skip},async()=>{
 const other=await buildConnectorHelper('CodexRunHost',folder());assert.equal(other.sourceSha256,helpers.CodexRunHost!.sourceSha256);assert.notEqual(other.path,helpers.CodexRunHost!.path);
 const id=helperSourceSha256('class A{\n}\n',['/optimize+']);assert.match(id,/^[0-9a-f]{64}$/);assert.equal(helperSourceSha256('class A{\r\n}\r\n',['/optimize+']),id);
 for(const [source,options] of [['class B{\n}\n',['/optimize+']],['class A{\n}\n',['/optimize-']]] as const)assert.notEqual(helperSourceSha256(source,options),id);
 assert.equal(new Set(Object.values(helpers).map(v=>v.sourceSha256)).size,3);
});
test('소스가 바뀌면 옛 도우미가 실행 중이어도 새로 만들어 쓴다',{skip},async()=>{
 const at=folder(),state=folder(),source=join(at,'changed.cs'),old=await buildConnectorHelper('CodexRunHost',at),host=await startRunHost({helper:old.path,helperHash:old.sha256,stateDirectory:state,executable:process.execPath,executableHash:nodeHash,cwd:dir,args:[fixture,'echo'],env:{SystemRoot:'C:\\Windows',PATH:'C:\\Windows\\System32',TEMP:dir,TMP:dir,ACCESS_TOKEN:'synthetic-token'},onLine:()=>{},onError:()=>{}});
 try{
  await host.ready;writeFileSync(source,readFileSync('apps/connector/native/CodexRunHost.cs','utf8')+'// 바뀐 소스\n');
  const next=await buildConnectorHelper('CodexRunHost',at,source);assert.notEqual(next.path,old.path);assert.notEqual(next.sourceSha256,old.sourceSha256);
  assert.equal(own((await remainingProcesses({helper:next.path,helperHash:next.sha256,stateDirectory:state}))!).length,1);assert.deepEqual(await buildConnectorHelper('CodexRunHost',at),old);
 }finally{host.end();await host.closed;}
});
test('만든 파일이 기록과 다르거나 기록이 없거나 깨졌으면 쓰지 않고 새로 만든다',{skip},async()=>{
 const at=folder(),made=await buildConnectorHelper('TokenStore',at),record=made.path+'.json',ok=async()=>{const v=await buildConnectorHelper('TokenStore',at);assert.equal(v.path,made.path);assert.equal(v.sourceSha256,made.sourceSha256);assert.equal(createHash('sha256').update(readFileSync(v.path)).digest('hex'),v.sha256);assert.equal(JSON.parse(readFileSync(record,'utf8')).sha256,v.sha256);return v;};
 copyFileSync(helpers.CodexRunHost!.path,made.path);assert.notEqual((await ok()).sha256,helpers.CodexRunHost!.sha256);
 renameSync(record,record+'.old');await ok();writeFileSync(record,'broken');await ok();
 writeFileSync(record,JSON.stringify({...JSON.parse(readFileSync(record,'utf8')),sourceSha256:'0'.repeat(64)}));await ok();rmSync(made.path);await ok();
});

test('등록 키는 요청 조회와 관측 보고만 서명하고, 서버가 확인하는 바이트와 같다',{skip},async()=>{
 const store=new WindowsProtectedStore({executablePath:helpers.ProtectedStore!.path,protectedRoot:folder(),expectedExecutableHash:helpers.ProtectedStore!.sha256}),keyId=randomUUID(),key=await store.createHostKey(keyId);
 const pub=createPublicKey({key:Buffer.from(key.publicKeySpki,'base64url'),type:'spki',format:'der'}),valid=(bytes:Buffer,signature:string)=>verify('sha256',bytes,{key:pub,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64url'));
 const now=Date.now(),iso=(ms:number)=>new Date(now+ms).toISOString(),read:WriterRequestReadV1={schemaVersion:1,purpose:'WRITER_REQUEST_READ',installationId:randomUUID(),projectId:randomUUID(),registrationRef:ref(5),nonce:randomBytes(32).toString('base64url'),issuedAt:iso(0),expiresAt:iso(30_000)};
 assert.equal(valid(writerRequestReadBytes(read),await store.signWriterDocument(keyId,read)),true);
 const base={schemaVersion:1,installationId:read.installationId,projectId:read.projectId,authorityEpoch:1,registrationRef:read.registrationRef,observerRef:{id:randomUUID(),version:1,contentHash:key.fingerprint},requestRef:ref(),nonceDigest:h(),scopeHash:h(),factsHash:h(),observedAt:iso(0),expiresAt:iso(60_000)} as const;
 const boot=(purpose:string)=>({...base,phase:'BOUNDARY_BOOTSTRAP',purpose,leaseId:null,executionId:null,executionGeneration:null,expectedHeadRef:null}) as unknown as WriterReport,live=(purpose:string)=>({...base,phase:'LEASE_CURRENT',purpose,leaseId:randomUUID(),executionId:randomUUID(),executionGeneration:2,expectedHeadRef:ref(3)}) as unknown as WriterReport;
 for(const report of [boot('WRITER_BOUNDARY'),boot('SOURCE_WRITE_BOUNDARY'),live('WRITER_AUTHORITY'),live('SOURCE_WRITE_FENCE')])assert.equal(valid(writerReportBytes(report),await store.signWriterDocument(keyId,report)),true,report.purpose);
 const good=live('WRITER_AUTHORITY') as any,mission={...read,purpose:'MISSION_EXCHANGE' as const,bodyHash:h()};assert.equal(valid(missionExchangeBytes(mission),await store.signWriterDocument(keyId,mission)),true);
 const files={...mission,purpose:'SOURCE_FILE_EXCHANGE' as const};assert.equal(valid(sourceFileExchangeBytes(files),await store.signWriterDocument(keyId,files)),true);
 for(const bad of [{...read,expiresAt:iso(60_001)},{...read,purpose:'OTHER'},{...read,extra:1},{...read,bodyHash:h()},{...mission,bodyHash:'x'},{...mission,expiresAt:iso(60_001)},{...files,bodyHash:'x'},{...files,expiresAt:iso(60_001)},{...files,extra:1},{...good,observerRef:ref()},{...good,phase:'BOUNDARY_BOOTSTRAP'},{...good,leaseId:null},{...good,expiresAt:iso(120_001)},{...good,factsHash:'x'},{...good,requestRef:null},{...good,authorityEpoch:0}])await assert.rejects(store.signWriterDocument(keyId,bad as any),{message:'PROTECTED_STORE_FAILED'});
});

test('토큰 저장: 저장·읽기·교체·삭제가 되고 파일에는 원문이 없다',{skip},async()=>{
 const root=folder(),store=new WindowsTokenStore({executablePath:helpers.TokenStore!.path,protectedRoot:root,expectedExecutableHash:helpers.TokenStore!.sha256});
 const login={schemaVersion:1 as const,clientId:'oaiapp_synthetic',hostId:'urn:uuid:'+randomUUID(),subject:'user|synthetic',scope:'openid chatgpt.tokens.use.direct',refreshToken:'SYNTHETIC_ONE'},file=join(root,'chatgpt.login');
 assert.equal(await store.load(),null);await store.save(login);assert.deepEqual(await store.load(),login);assert.equal(readFileSync(file).includes('SYNTHETIC'),false);
 copyFileSync(file,join(dir,'one'));const second={...login,refreshToken:'SYNTHETIC_TWO'};await store.save(second);assert.deepEqual(await store.load(),second);assert.deepEqual(readdirSync(root),['chatgpt.login']);
 // 새 파일을 쓴 뒤 바꾸기 전에 꺼진 경우: 온전하면 새 것을, 깨졌으면 이전 것을 쓴다.
 copyFileSync(file,file+'.new');copyFileSync(join(dir,'one'),file);assert.deepEqual(await store.load(),second);assert.deepEqual(readdirSync(root),['chatgpt.login']);
 writeFileSync(file+'.new','broken');assert.deepEqual(await store.load(),second);assert.deepEqual(readdirSync(root),['chatgpt.login']);
 for(const bad of [{...login,refreshToken:'a b'},{...login,accessToken:'x'},{...login,schemaVersion:2}])await assert.rejects(store.save(bad as any),{message:'TOKEN_STORE_FAILED'});
 writeFileSync(file,'broken');await assert.rejects(store.load(),{message:'TOKEN_STORE_FAILED'});
 await store.delete();assert.equal(existsSync(file),false);assert.equal(await store.load(),null);await store.delete();
});

async function run(mode:string,state=folder(),hash=nodeHash){
 const lines:any[]=[],o={helper:helpers.CodexRunHost!.path,helperHash:helpers.CodexRunHost!.sha256,stateDirectory:state};
 const host=await startRunHost({...o,executable:process.execPath,executableHash:hash,cwd:dir,args:[fixture,mode],env:{SystemRoot:'C:\\Windows',PATH:'C:\\Windows\\System32',TEMP:dir,TMP:dir,ACCESS_TOKEN:'synthetic-token'},onLine:v=>lines.push(JSON.parse(v)),onError:()=>{}});
 return {host,lines,o,first:async()=>{await until(()=>lines.length>0);return lines[0];}};
}
test('실행 도우미는 띄운 프로세스를 세고, 스스로 끝나면 0을 결과 파일로 남긴다',{skip},async()=>{
 const r=await run('echo');await r.first();assert.equal(own(await r.host.probe()).length,1);assert.equal(own((await remainingProcesses(r.o))!).length,1);
 await assert.rejects(run('echo',r.o.stateDirectory),{message:'RUN_STILL_REMAINING'});
 r.host.end();const f=await r.host.closed;assert.equal(f.ended,true);assert.equal(f.exitCode,0);assert.deepEqual(await remainingProcesses(r.o),[]);
});
test('본체가 끝나도 남은 하위 프로세스를 강제로 끝내지 않고, 승인된 강제 종료 뒤에만 0이 된다',{skip},async()=>{
 const r=await run('orphan'),p=await r.first();await until(()=>!alive(p.self));
 const left=own((await remainingProcesses(r.o))!);assert.deepEqual(left.map(v=>v.pid),[p.child]);assert.equal(alive(p.child),true);
 let closed=false;void r.host.closed.then(()=>{closed=true;});await new Promise(ok=>setTimeout(ok,300));assert.equal(closed,false);
 assert.deepEqual(await forceRemaining(r.o),[]);assert.equal((await r.host.closed).ended,true);assert.equal(alive(p.child),false);assert.deepEqual(await remainingProcesses(r.o),[]);
});
test('결과도 묶음도 없으면 0이 아니라 모름이고, PC를 다시 켠 뒤에는 0이다',{skip},async()=>{
 const state=folder(),o={helper:helpers.CodexRunHost!.path,helperHash:helpers.CodexRunHost!.sha256,stateDirectory:state};assert.deepEqual(await remainingProcesses(o),[]);
 writeFileSync(join(state,'run.json'),JSON.stringify({schemaVersion:1,group:'Local\\AnvilRun-'+randomUUID(),startedAt:new Date().toISOString()}));
 assert.equal(await remainingProcesses(o),null);await assert.rejects(run('echo',state),{message:'RUN_STILL_REMAINING'});assert.deepEqual(await remainingProcesses({...o,bootAt:Date.now()+120_000}),[]);
 await assert.rejects(remainingProcesses({...o,helperHash:'0'.repeat(64)}),{message:'RUN_HELPER_CHANGED'});
});
test('실행 파일이 바뀌었으면 띄우지 않는다',{skip},async()=>{
 const r=await run('echo',folder(),'0'.repeat(64));await assert.rejects(r.host.ready,{message:'RUN_HOST_NOT_STARTED'});assert.equal((await r.host.closed).created,false);assert.deepEqual(await remainingProcesses(r.o),[]);
});
