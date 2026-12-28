import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkNumber,connectLink,readConnectLink} from '../../../contracts/runtime/pc-connect-link.ts';
import {codexAgentArguments,requireReadySandbox,stopCodex} from '../../../apps/connector/runtime/codex-agent-process.ts';
import {findRegistration,registerHost} from '../../../apps/connector/runtime/register-host.ts';
import {TrustHttpsError} from '../../../apps/connector/runtime/trust-https.ts';
import {boundaryAllowsToken,boundaryRecord,separateFolders} from '../../../apps/connector/runtime/connector-home.ts';
import {shortcutText} from '../../../apps/connector/runtime/desktop-connect.ts';
import {writerServer} from '../../../apps/connector/runtime/writer-https.ts';
import type {SavedChatGptLogin} from '../../../apps/connector/security/chatgpt-sign-in.ts';
import {endSavedLogin,savedAccessToken} from '../../../apps/connector/security/saved-login.ts';
import {endings,waitings} from '../../../apps/connector/runtime/connector.ts';

const h='a'.repeat(64),ref=()=>({id:randomUUID(),version:5,contentHash:h}),nonce=()=>randomBytes(32).toString('base64url');
function registration(waits:number,change:Record<string,unknown>={},lost:Record<string,number>={}){
 const id=randomUUID(),calls:string[]=[],messages:string[]=[],signed:any[]=[],connectorId=randomUUID(),registrationRef={...ref(),id},expiresAt=new Date(Date.now()+60_000).toISOString(),registrationExpiresAt=new Date(Date.now()+600_000).toISOString(),drop=(name:string)=>{if((lost[name]??0)>0){lost[name]!--;throw Error('CONNECTOR_RESULT_UNKNOWN');}};let issuedOnce=false,proved=false;
 const payload={protocolVersion:1 as const,installationId:randomUUID(),registrationId:id,scopeDigest:h,publicKeyFingerprint:'f'.repeat(64),serverNonce:nonce(),clientNonce:nonce(),expiresAt,...change};
 const client={enroll:async()=>{calls.push('enroll');drop('enroll');return {challenge:{id:randomUUID(),payload},registrationExpiresAt};},prove:async()=>{calls.push('prove');if(proved)throw Error('CONNECTOR_PROOF_NOT_PENDING');proved=true;drop('prove');return {};},find:async()=>{calls.push('find');return {registrationId:id,state:issuedOnce?'ISSUED':'CONFIRMED',registrationRef,connectorRef:{id:connectorId}};},exchange:async(_:string,v:any)=>{calls.push(v.kind);if(v.kind==='ISSUE'&&issuedOnce)throw Error('ALREADY_ISSUED_RECONCILE');if(v.kind==='CHALLENGE'){if(waits-->0)throw Error('CONNECTOR_HUMAN_CONFIRMATION_REQUIRED');return {challenge:{id:randomUUID(),payload:{...payload,serverNonce:nonce()}}};}issuedOnce=true;drop('ISSUE');return {registrationRef,connectorRef:{id:connectorId},credential:'PRIVATE'};}} as any;
 let clock=Date.now();const run=registerHost({client,key:{publicKeySpki:'spki',fingerprint:'f'.repeat(64)},sign:async v=>{signed.push(v);return 'sig';},registrationId:id,projectId:randomUUID(),oneTimeCode:'code',notify:m=>messages.push(m),sleep:async ms=>{clock+=ms;},now:()=>clock});
 return {run,calls,messages,signed,registrationRef,connectorId,payload,registrationExpiresAt,waited:()=>clock-Date.now()};
}
test('등록은 화면 확인을 기다린 뒤 새 임의값으로 끝내고, 자격은 돌려주지 않는다',async()=>{
 const r=registration(2),v=await r.run;assert.deepEqual(r.calls,['enroll','prove','CHALLENGE','CHALLENGE','CHALLENGE','ISSUE']);
 assert.deepEqual(v.registrationRef,r.registrationRef);assert.equal(v.connectorId,r.connectorId);assert.equal(v.installationId,r.payload.installationId);assert.equal(JSON.stringify(v).includes('PRIVATE'),false);
 assert.equal(new Set(r.signed.map(s=>s.clientNonce)).size,4);assert.match(r.messages[0]!,/f{64}/);
});
test('승인 요청은 첫 문제의 2분이 아니라 등록 기한으로 서명하고, 그때까지 기다린다',async()=>{
 const r=registration(60);await r.run;assert.ok(r.waited()>170_000);
 assert.equal(r.signed[0].expiresAt,r.payload.expiresAt);for(const s of r.signed.slice(1,-1))assert.equal(s.expiresAt,r.registrationExpiresAt);
});
test('응답을 잃으면 같은 요청을 다시 보내고, 발급까지 끝났으면 등록 정보를 조회해 이어 간다',async()=>{
 const r=registration(0,{},{enroll:1,prove:1,ISSUE:1}),v=await r.run;assert.deepEqual(r.calls,['enroll','enroll','prove','prove','CHALLENGE','ISSUE','ISSUE','find']);
 assert.deepEqual(v.registrationRef,r.registrationRef);assert.equal(v.connectorId,r.connectorId);
});
test('화면 확인이 오지 않으면 기한에 멈추고, 다른 등록의 문서는 서명하지 않는다',async()=>{
 await assert.rejects(registration(999).run,{message:'CONNECTOR_CHALLENGE_EXPIRED'});
 for(const bad of [{registrationId:randomUUID()},{publicKeyFingerprint:h}]){const r=registration(0,bad);await assert.rejects(r.run,{message:'CONNECTOR_RESPONSE_INVALID'});assert.equal(r.signed.length,0);}
});
test('서버 응답: 거절 이유는 그대로, 서버 오류와 깨진 응답은 결과 불명으로 읽는다',async()=>{
 const identity={installationId:randomUUID(),projectId:randomUUID(),registrationRef:ref(),connectorId:randomUUID(),fingerprint:h},runtime={agent:'CODEX',version:'0.172.0',executableSha256:h,helperSourceSha256:h,isolation:'WINDOWS_MXC'};
 const read=(status:number,body:unknown)=>writerServer({identity,sign:async()=>'sig',post:async(path,sent:any)=>{assert.equal(path,'/api/v1/connector/writer-requests');assert.equal(sent.signature,'sig');assert.equal(Date.parse(sent.request.expiresAt)-Date.parse(sent.request.issuedAt)<=60_000,true);return {status,body:typeof body==='string'?body:JSON.stringify(body)};}}).requests();
 const good={schemaVersion:1,projectId:identity.projectId,installationId:identity.installationId,runtime,head:null,requests:[],observedAt:new Date().toISOString()};assert.deepEqual((await read(200,good)).requests,[]);
 for(const [status,body,code] of [[412,{code:'WRITER_REGISTRATION_CONFLICT'},'WRITER_REGISTRATION_CONFLICT'],[412,{code:'<script>'},'CONNECTOR_REQUEST_FAILED'],[503,{code:'STORAGE_FAILED'},'CONNECTOR_RESULT_UNKNOWN'],[502,'<html>','CONNECTOR_RESULT_UNKNOWN'],[200,'<html>','CONNECTOR_RESPONSE_INVALID'],[200,{...good,extra:1},'CONNECTOR_RESPONSE_INVALID'],[200,{...good,requests:[{}]},'CONNECTOR_RESPONSE_INVALID']] as const)await assert.rejects(read(status,body),{message:code});
});
test('중지는 지시 중지 → 남은 명령 정리 → 입력 닫기 → 세기 순서이고 60초를 넘기지 않는다',async()=>{
 const run=async(counts:(number|null)[],fail=false)=>{const order:string[]=[];let at=0;await stopCodex({session:{open:async()=>{},call:async m=>{order.push(m);if(fail)throw Error('closed');}},threads:new Map([['t1','u1'],['t2',null]]),end:()=>order.push('end'),count:async()=>{order.push('count');return counts.length>1?counts.shift()!:counts[0]!;},sleep:async ms=>{at+=ms;},now:()=>at});return {order,at};};
 const ok=await run([2,1,0]);assert.deepEqual(ok.order,['turn/interrupt','thread/backgroundTerminals/clean','thread/backgroundTerminals/clean','end','count','count','count']);
 for(const left of [1,null]){const v=await run([left]);assert.ok(v.at>=60_000&&v.at<61_000);}assert.equal((await run([0],true)).order.at(-2),'end');
});
test('격리가 준비되지 않았거나 PowerShell이 제한 모드이면 시작하지 않는다',async()=>{
 const session=(status:string,stdout:string)=>({open:async()=>{},call:async(m:string)=>m==='windowsSandbox/readiness'?{status}:{exitCode:0,stdout}});
 await requireReadySandbox(session('ready','MODE FullLanguage\r\nCODEPAGE 65001\r\n'),'D:\\x');
 await assert.rejects(requireReadySandbox(session('notConfigured',''),'D:\\x'),{message:'CODEX_SANDBOX_NOT_READY'});
 for(const out of ['MODE ConstrainedLanguage\r\nCODEPAGE 65001','MODE FullLanguage\r\nCODEPAGE 949'])await assert.rejects(requireReadySandbox(session('ready',out),'D:\\x'),{message:'CODEX_SHELL_NOT_READY'});
});
test('PowerShell 7이 없는 PC는 Windows에 있는 PowerShell로 같은 확인을 한다',async()=>{
 const used=async(has:(path:string)=>boolean,stdout='MODE FullLanguage\r\nCODEPAGE 65001\r\n')=>{let command:string[]=[];await requireReadySandbox({open:async()=>{},call:async(m,p:any)=>{if(m==='windowsSandbox/readiness')return{status:'ready'};command=p.command;return{exitCode:0,stdout};}},'D:\\x',has);return command[0]!;};
 assert.match(await used(()=>true),/\\PowerShell\\7\\pwsh\.exe$/);assert.match(await used(()=>false),/\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/);
 await assert.rejects(used(()=>false,'MODE ConstrainedLanguage\r\nCODEPAGE 65001'),{message:'CODEX_SHELL_NOT_READY'});
});
test('Agent는 작업 폴더와 기본 도구 경로만 읽는 권한으로 켜고, 시작 확인도 같은 권한으로 한다',async()=>{
 for(const login of [false,true]){
  const args=codexAgentArguments(login);for(const v of ['default_permissions="anvil"','permissions.anvil.filesystem={":minimal"="read",":workspace_roots"="write"}','permissions.anvil.network={enabled=false}','windows.sandbox="mxc"'])assert.equal(args[args.indexOf(v)-1],'-c',v);
  assert.deepEqual(args.slice(-4),['app-server','--listen','stdio://','--strict-config']);assert.equal(/sandbox_mode|sandbox_workspace_write|:root/.test(args.join(' ')),false);
 }
 const sent:any[]=[];await requireReadySandbox({open:async()=>{},call:async(m,p)=>{sent.push(p);return m==='windowsSandbox/readiness'?{status:'ready'}:{exitCode:0,stdout:'MODE FullLanguage\r\nCODEPAGE 65001\r\n'};}},'D:\\x');
 assert.equal(sent[1].permissionProfile,'anvil');assert.equal('sandboxPolicy' in sent[1],false);
});
test('로그인 보관은 지금 실행 정보와 지금 권한 설정으로 읽기 차단을 확인했을 때만 허용한다',()=>{
 const runtime={agent:'CODEX',version:'0.172.0',executableSha256:h,helperSourceSha256:h,isolation:'WINDOWS_MXC'} as const,ok=boundaryRecord(runtime,'BLOCKED');assert.equal(boundaryAllowsToken(JSON.stringify(ok),runtime),true);
 const {permissionsHash:_,...old}=ok;for(const bad of [boundaryRecord(runtime,'READABLE'),boundaryRecord(runtime,'NOT_CHECKED'),old,{...ok,permissionsHash:h},{...ok,runtimeHash:h}])assert.equal(boundaryAllowsToken(JSON.stringify(bad),runtime),false);
 assert.equal(boundaryAllowsToken('{',runtime),false);assert.equal(boundaryAllowsToken(JSON.stringify(ok),{...runtime,version:'0.173.0'}),false);
});

const login:SavedChatGptLogin={schemaVersion:1,clientId:'oaiapp_synthetic',hostId:'urn:uuid:'+randomUUID(),subject:'s',scope:'openid chatgpt.tokens.use.direct',refreshToken:'OLD'};
function store(value:SavedChatGptLogin|null|'BROKEN'){const v={value,async load(){if(v.value==='BROKEN')throw Error('TOKEN_STORE_FAILED');return v.value;},async save(l:SavedChatGptLogin){v.value=l;},async delete(){v.value=null;}};return v;}
test('보관한 로그인은 쓸 때마다 새 것으로 바뀌고, 못 쓰게 된 것만 지운다',async()=>{
 const s=store(login),ok={access_token:'A',refresh_token:'NEW',token_type:'Bearer',expires_in:3600};assert.equal(await savedAccessToken({store:s,now:Date.now,fetch:async()=>Response.json(ok)}),'A');assert.equal((s.value as SavedChatGptLogin).refreshToken,'NEW');
 await assert.rejects(savedAccessToken({store:s,now:Date.now,fetch:async()=>new Response('',{status:503})}),{message:'CHATGPT_REFRESH_UNAVAILABLE'});assert.ok(s.value);
 await assert.rejects(savedAccessToken({store:s,now:Date.now,fetch:async()=>Response.json({error:'invalid_grant'},{status:400})}),{message:'CHATGPT_SIGN_IN_REQUIRED'});assert.equal(s.value,null);
 assert.equal(await savedAccessToken({store:s,now:Date.now,fetch:async()=>{throw Error('부르면 안 된다');}}),null);
});
test('연결 해제는 폐기 결과와 상관없이 이 PC의 로그인을 지우고, 미확인을 구분한다',async()=>{
 const server=(status:number)=>async(url:string)=>url.includes('.well-known')?Response.json({revocation_endpoint:'https://auth.openai.com/revoke'}):new Response('',{status});
 for(const [value,status,expected] of [[login,200,'REVOKED'],[login,503,'NOT_CONFIRMED'],['BROKEN',200,'NOT_CONFIRMED'],[null,200,'NONE']] as const){const s=store(value);assert.equal(await endSavedLogin({store:s,fetch:server(status),sleep:async()=>{}}),expected);assert.equal(s.value,null);}
});
test('작업 폴더와 비밀 폴더는 서로 안에 있을 수 없다',()=>{
 assert.equal(separateFolders('D:\\work','C:\\Users\\x\\AnvilConnector'),true);assert.equal(separateFolders('D:\\work','D:\\work2'),true);
 for(const [a,b] of [['D:\\work','D:\\work'],['D:\\','D:\\home'],['D:\\home\\work','D:\\HOME']] as const)assert.equal(separateFolders(a,b),false,a+b);
});
test('연결 주소에는 일회 값의 원문이 없고, 화면은 같은 내용을 읽는다',async()=>{
 const code=nonce(),v={fingerprint:'b'.repeat(64),host:'SINSAN-PC',folder:'D:\\작업\\내 프로젝트',startedAt:Date.parse('2026-12-24T00:00:00.000Z'),project:randomUUID()},link=await connectLink('https://localhost:3830',code,v),url=new URL(link);
 assert.equal(url.origin+url.pathname+url.search,'https://localhost:3830/');assert.equal(link.includes(code),false);
 const read=readConnectLink(url.hash)!;assert.equal(read.codeDigest,createHash('sha256').update(code).digest('hex'));assert.equal(JSON.stringify(read).includes(code),false);const {codeDigest:_,...rest}=read;assert.deepEqual(rest,v);
 for(const bad of ['','#/connect/','#/connect/e30','#/projects',url.hash+'x!'])assert.equal(readConnectLink(bad),null,bad);
});
test('확인 번호는 6자리이고, 지문이나 일회 값이 다르면 달라진다',async()=>{
 const a=await checkNumber('a'.repeat(64),'b'.repeat(64));assert.match(a,/^\d{3} \d{3}$/);assert.equal(a,await checkNumber('a'.repeat(64),'b'.repeat(64)));
 assert.notEqual(a,await checkNumber('c'.repeat(64),'b'.repeat(64)));assert.notEqual(a,await checkNumber('a'.repeat(64),'d'.repeat(64)));
});
test('PC는 화면의 등록 요청이 생길 때까지 묻고, 기한이 지나면 멈춘다',async()=>{
 let clock=0,asked=0;const wait=(found:number,until:number)=>findRegistration({client:{find:async()=>{if(++asked<found)throw Error(asked%2?'NOT_FOUND':'CONNECTOR_RESULT_UNKNOWN');return {registrationId:'r'};}} as any,code:'c',until,sleep:async ms=>{clock+=ms;},now:()=>clock});
 assert.equal((await wait(4,60_000)).registrationId,'r');assert.equal(asked,4);asked=0;await assert.rejects(wait(9999,clock+60_000),{message:'CONNECT_NOT_APPROVED'});
 await assert.rejects(findRegistration({client:{find:async()=>{throw Error('CONNECTOR_TLS_FAILED');}} as any,code:'c',until:clock+9999,sleep:async()=>{},now:()=>clock}),{message:'CONNECTOR_TLS_FAILED'});
});
test('화면 승인을 기다리는 동안 서버가 잠깐 오류를 내도 기한까지 다시 묻고, 거절은 바로 전한다',async()=>{
 let clock=0,asked=0;const flaky=(status:number)=>findRegistration({client:{find:async()=>{if(++asked<3)throw new TrustHttpsError('CONNECTOR_REQUEST_FAILED',status);return {registrationId:'r'};}} as any,code:'c',until:clock+60_000,sleep:async ms=>{clock+=ms;},now:()=>clock});
 assert.equal((await flaky(500)).registrationId,'r');assert.equal(asked,3);asked=0;await assert.rejects(flaky(403),{message:'CONNECTOR_REQUEST_FAILED'});assert.equal(asked,1);
});
test('잠시 멈춘 연결은 끝난 연결로 다루지 않는다',()=>{assert.ok(!('WRITER_REGISTRATION_PAUSED' in endings));assert.match(waitings.WRITER_REGISTRATION_PAUSED!,/권한/);});
test('바로가기는 한글과 %가 든 경로에서도 연결 명령을 그대로 넘긴다',{skip:process.platform!=='win32'},()=>{
 const root=mkdtempSync(join(tmpdir(),'anvil-바로 가기-'));try{
  const folder=join(root,'인증 & %TEMP% 100%');mkdirSync(folder);const script=join(folder,'connector.mjs'),ca=join(folder,'서버.crt'),file=join(root,'Anvil PC 연결.cmd');writeFileSync(script,'console.log(JSON.stringify(process.argv.slice(2)))');
  writeFileSync(file,shortcutText({node:process.execPath,script,server:'https://localhost:3830',ca}));
  const out=execFileSync('cmd.exe',['/d','/c','call','.\\Anvil PC 연결.cmd'],{encoding:'utf8',input:'\n',cwd:root});
  assert.deepEqual(JSON.parse(out.split(/\r?\n/).find(v=>v.startsWith('['))!),['connect','--server','https://localhost:3830','--ca',ca]);
  assert.doesNotMatch(shortcutText({node:process.execPath,script,server:'https://anvil.example',ca:null}),/--ca/);
 }finally{rmSync(root,{recursive:true,force:true});}
 for(const bad of ['C:\\a"b','C:\\a\nb'])assert.throws(()=>shortcutText({node:bad,script:'x',server:'https://localhost:3830',ca:'y'}),{message:'CONNECTOR_SHORTCUT_INVALID'});
});

test('화면에서 해제하면 오류 코드 없이 해제했다고 알리고, 로그인이 바뀐 것과 구별한다',()=>{
 assert.match(endings.WRITER_REGISTRATION_REVOKED!,/^화면에서 연결을 해제했습니다\./);assert.doesNotMatch(endings.WRITER_REGISTRATION_CONFLICT!,/해제했습니다/);
 for(const text of Object.values(endings))assert.doesNotMatch(text,/[A-Z]{3,}_/);
});
test('PC 시계 때문에 거절된 요청은 서버 시각에 맞춰 한 번만 다시 보낸다',async()=>{
 const identity={installationId:randomUUID(),projectId:randomUUID(),registrationRef:ref(),connectorId:randomUUID(),fingerprint:h},runtime={agent:'CODEX',version:'0.172.0',executableSha256:h,helperSourceSha256:h,isolation:'WINDOWS_MXC'};
 const run=async(skew:number,accept=true)=>{const sent:number[]=[],server=()=>Date.now()-skew;const s=writerServer({identity,sign:async()=>'sig',post:async(_,v:any)=>{const issued=Date.parse(v.request.issuedAt);sent.push(issued-server());
  const ok=accept&&issued<=server()+5000&&Date.parse(v.request.expiresAt)>server();return ok?{status:200,at:server(),body:JSON.stringify({schemaVersion:1,projectId:identity.projectId,installationId:identity.installationId,runtime,head:null,requests:[],observedAt:new Date(server()).toISOString()})}:{status:403,at:server(),body:'{"code":"WRITER_PROOF_INVALID"}'};}});return {s,sent};};
 for(const skew of [3_600_000,-3_600_000]){const v=await run(skew);await v.s.requests();assert.equal(v.sent.length,2);assert.ok(Math.abs(v.sent[1]!)<2000);await v.s.requests();assert.equal(v.sent.length,3,'맞춘 뒤에는 바로 통과한다');}
 // 시계가 맞는데 거절됐으면 서명이 틀린 것이다. 다시 보내지 않는다.
 const same=await run(0,false);await assert.rejects(same.s.requests(),{message:'WRITER_PROOF_INVALID'});assert.equal(same.sent.length,1);
 const always=await run(3_600_000,false);await assert.rejects(always.s.requests(),{message:'WRITER_PROOF_INVALID'});assert.equal(always.sent.length,2);
});
