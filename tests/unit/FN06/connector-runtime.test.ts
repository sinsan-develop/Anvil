import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {codexAgentArguments,requireReadySandbox,stopCodex} from '../../../apps/connector/runtime/codex-agent-process.ts';
import {registerHost} from '../../../apps/connector/runtime/register-host.ts';
import {boundaryAllowsToken,boundaryRecord,separateFolders} from '../../../apps/connector/runtime/connector-home.ts';
import {writerServer} from '../../../apps/connector/runtime/writer-https.ts';
import type {SavedChatGptLogin} from '../../../apps/connector/security/chatgpt-sign-in.ts';
import {endSavedLogin,savedAccessToken} from '../../../apps/connector/security/saved-login.ts';

const h='a'.repeat(64),ref=()=>({id:randomUUID(),version:5,contentHash:h}),nonce=()=>randomBytes(32).toString('base64url');
function registration(waits:number,change:Record<string,unknown>={}){
 const id=randomUUID(),calls:string[]=[],messages:string[]=[],signed:any[]=[],connectorId=randomUUID(),registrationRef={...ref(),id},expiresAt=new Date(Date.now()+60_000).toISOString();
 const payload={protocolVersion:1 as const,installationId:randomUUID(),registrationId:id,scopeDigest:h,publicKeyFingerprint:'f'.repeat(64),serverNonce:nonce(),clientNonce:nonce(),expiresAt,...change};
 const client={enroll:async()=>{calls.push('enroll');return {challenge:{id:randomUUID(),payload}};},prove:async()=>{calls.push('prove');return {};},exchange:async(_:string,v:any)=>{calls.push(v.kind);if(v.kind==='CHALLENGE'){if(waits-->0)throw Error('CONNECTOR_HUMAN_CONFIRMATION_REQUIRED');return {challenge:{id:randomUUID(),payload:{...payload,serverNonce:nonce()}}};}return {registrationRef,connectorRef:{id:connectorId},credential:'PRIVATE'};}} as any;
 let clock=Date.now();const run=registerHost({client,key:{publicKeySpki:'spki',fingerprint:'f'.repeat(64)},sign:async v=>{signed.push(v);return 'sig';},registrationId:id,projectId:randomUUID(),oneTimeCode:'code',notify:m=>messages.push(m),sleep:async ms=>{clock+=ms;},now:()=>clock});
 return {run,calls,messages,signed,registrationRef,connectorId,payload};
}
test('등록은 화면 확인을 기다린 뒤 새 임의값으로 끝내고, 자격은 돌려주지 않는다',async()=>{
 const r=registration(2),v=await r.run;assert.deepEqual(r.calls,['enroll','prove','CHALLENGE','CHALLENGE','CHALLENGE','ISSUE']);
 assert.deepEqual(v.registrationRef,r.registrationRef);assert.equal(v.connectorId,r.connectorId);assert.equal(v.installationId,r.payload.installationId);assert.equal(JSON.stringify(v).includes('PRIVATE'),false);
 assert.equal(new Set(r.signed.map(s=>s.clientNonce)).size,4);assert.match(r.messages[0]!,/f{64}/);
});
test('화면 확인이 오지 않으면 기한에 멈추고, 다른 등록의 문서는 서명하지 않는다',async()=>{
 await assert.rejects(registration(999).run,{message:'CONNECTOR_CHALLENGE_EXPIRED'});
 for(const bad of [{registrationId:randomUUID()},{publicKeyFingerprint:h}]){const r=registration(0,bad);await assert.rejects(r.run,{message:'CONNECTOR_RESPONSE_INVALID'});assert.equal(r.signed.length,0);}
});
test('서버 응답: 거절 이유는 그대로, 서버 오류와 깨진 응답은 결과 불명으로 읽는다',async()=>{
 const identity={installationId:randomUUID(),projectId:randomUUID(),registrationRef:ref(),connectorId:randomUUID(),fingerprint:h},runtime={agent:'CODEX',version:'0.172.0',executableSha256:h,helperSha256:h,isolation:'WINDOWS_MXC'};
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
test('Agent는 작업 폴더와 기본 도구 경로만 읽는 권한으로 켜고, 시작 확인도 같은 권한으로 한다',async()=>{
 for(const login of [false,true]){
  const args=codexAgentArguments(login);for(const v of ['default_permissions="anvil"','permissions.anvil.filesystem={":minimal"="read",":workspace_roots"="write"}','permissions.anvil.network={enabled=false}','windows.sandbox="mxc"'])assert.equal(args[args.indexOf(v)-1],'-c',v);
  assert.deepEqual(args.slice(-4),['app-server','--listen','stdio://','--strict-config']);assert.equal(/sandbox_mode|sandbox_workspace_write|:root/.test(args.join(' ')),false);
 }
 const sent:any[]=[];await requireReadySandbox({open:async()=>{},call:async(m,p)=>{sent.push(p);return m==='windowsSandbox/readiness'?{status:'ready'}:{exitCode:0,stdout:'MODE FullLanguage\r\nCODEPAGE 65001\r\n'};}},'D:\\x');
 assert.equal(sent[1].permissionProfile,'anvil');assert.equal('sandboxPolicy' in sent[1],false);
});
test('로그인 보관은 지금 실행 정보와 지금 권한 설정으로 읽기 차단을 확인했을 때만 허용한다',()=>{
 const runtime={agent:'CODEX',version:'0.172.0',executableSha256:h,helperSha256:h,isolation:'WINDOWS_MXC'} as const,ok=boundaryRecord(runtime,'BLOCKED');assert.equal(boundaryAllowsToken(JSON.stringify(ok),runtime),true);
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
