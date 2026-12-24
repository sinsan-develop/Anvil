import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {findRegistration,registerHost} from '../../../apps/connector/runtime/register-host.ts';
import {readProtocolReply} from '../../../apps/connector/runtime/trust-https.ts';
import {WriterAgent} from '../../../apps/connector/runtime/writer-agent.ts';
import {writerServer} from '../../../apps/connector/runtime/writer-https.ts';
import {proofBytes,publicKeyFingerprint} from '../../../apps/server/modules/connections/registration-proof.ts';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {connectPc,connectPermissions,disconnectPc,knownPc} from '../../../apps/web/src/features/connections/pc-connect.ts';
import {writerReportBytes} from '../../../contracts/runtime/project-writer-authority-v1.ts';
import {writerRequestReadBytes} from '../../../contracts/runtime/writer-connector-v1.ts';
import {connectLink,readConnectLink} from '../../../contracts/runtime/pc-connect-link.ts';
import {openDefinitionQa} from '../support/definition-journey.ts';
import {runtime} from '../support/writer-journey.ts';

const sleep=async(ms:number)=>{await wait(Math.min(ms,100));};
type Qa=Awaited<ReturnType<typeof openDefinitionQa>>;
/** 실제 PC 프로그램 코드와 실제 서버를 잇는다. 통신만 메모리로 바꾼다. */
function pc(qa:Qa,lose:string[]=[],host=generateKeyPairSync('ec',{namedCurve:'prime256v1'})):any{
 const publicKeySpki=host.publicKey.export({type:'spki',format:'der'}).toString('base64url'),key={publicKeySpki,fingerprint:publicKeyFingerprint(publicKeySpki)};
 const signed=(bytes:Buffer)=>sign('sha256',bytes,{key:host.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url'),sent:string[]=[];
 const send=async(name:string,url:string,payload:any)=>{sent.push(name);const r=await qa.app.inject({method:'POST',url:'/api/v1/connectors/'+url,headers:{host:qa.headers.host,origin:qa.headers.origin},payload}),at=lose.indexOf(name);if(at>=0){lose.splice(at,1);throw Error('CONNECTOR_RESULT_UNKNOWN');}return readProtocolReply(r.statusCode,r.body);};
 const client={enroll:(v:any)=>send('enroll','enroll',v),find:(oneTimeCode:string)=>send('find','find-registration',{oneTimeCode}),prove:(id:string,v:any)=>send('prove',`registrations/${id}/proof`,v),exchange:(id:string,v:any)=>send(v.kind,`registrations/${id}/exchange`,v)};
 const code=randomBytes(32).toString('base64url'),process={count:async()=>0,start:async()=>{throw Error('켜면 안 된다');},stop:async()=>{}};
 const connect=async()=>{
  const found=await findRegistration({client,code,until:Date.now()+40_000,sleep}),identity=await registerHost({client,key,sign:async v=>signed(proofBytes(v)),registrationId:found.registrationId,projectId:found.projectId,oneTimeCode:code,notify:()=>{},sleep});
  const server=writerServer({identity,sign:async(v:any)=>signed(v.purpose==='WRITER_REQUEST_READ'?writerRequestReadBytes(v):writerReportBytes(v)),post:async(url,payload:any)=>{const r=await qa.app.inject({method:'POST',url,headers:{host:qa.headers.host},payload});return {status:r.statusCode,body:r.body};}});
  return {identity,agent:new WriterAgent({identity,runtime,process,server,notify:()=>{}})};
 };
 const link=(project:string|null=null,startedAt=Date.now())=>connectLink(qa.headers.origin,code,{fingerprint:key.fingerprint,host:'SINSAN-PC',folder:'D:\\작업\\내 프로젝트',startedAt,project}).then(v=>readConnectLink(new URL(v).hash)!);
 return {key,code,client,connect,link,sent,signed,restart:()=>pc(qa,[],host)};
}
/** 화면의 요청을 실제 서버로 보낸다. 끊을 요청은 서버가 처리한 뒤 응답만 버린다. */
function screen(qa:Qa,lose:string[]=[]){
 const operations:string[]=[],urls:string[]=[],session={user:{id:qa.user},clientId:qa.own.clientId,csrfToken:qa.own.csrfToken} as any;
 const client=new ApiClient(async(url:any,options:any)=>{urls.push(String(url));const operation=options?.body?JSON.parse(options.body).operation:'';if(operation)operations.push(operation);const r=await qa.app.inject({method:options?.method??'GET',url:String(url),headers:{...Object.fromEntries(new Headers(options?.headers)),...qa.headers},...(options?.body?{payload:options.body}:{})}),at=lose.indexOf(operation);if(at>=0){lose.splice(at,1);throw Error('lost');}return new Response(r.body,{status:r.statusCode,headers:{'content-type':'application/json'}});});
 return {client,session,operations,urls};
}
const poll=async(agent:WriterAgent,stop:AbortSignal)=>{while(!stop.aborted){await agent.step();await wait(100);}};
const rows=async(qa:Qa,sql:string)=>(await qa.pool.query(sql,[qa.projectId])).rows;

test('기존 일회 코드 방식도 등록 기한 10분에서 실제 PC 프로그램 코드로 발급된다',async()=>{
 const qa=await openDefinitionQa(['registerConnector','confirmConnectorRegistration'],[],undefined,runtime);try{
  const p=pc(qa),expiresAt=new Date(Date.now()+590_000).toISOString(),made=await qa.save('registerConnector',{kind:'HOST_TRUST_REGISTRATION',hostLabel:'시험 PC',expectedHostFingerprint:p.key.fingerprint,policyRef:qa.policyRef,expiresAt,reason:'PC 연결'}),id=made.registrationRef.id;
  const run=registerHost({client:p.client,key:p.key,sign:async v=>p.signed(proofBytes(v)),registrationId:id,projectId:qa.projectId,oneTimeCode:made.oneTimeCode,notify:()=>{},sleep});run.catch(()=>{});
  let v:any;for(let n=0;n<100&&v?.state!=='PROVED_WAITING_CONFIRMATION';n++){v=await qa.read('connector-registrations/'+id);await wait(50);}
  await qa.save('confirmConnectorRegistration',{registrationId:id,observedHostFingerprint:p.key.fingerprint,scopeDigest:v.scopeDigest,decision:'APPROVE',reason:'지문 확인'},{targetId:id,expectedVersion:v.registrationRef.version});
  assert.equal((await run).registrationRef.id,id);assert.equal((await rows(qa,"SELECT 1 FROM anvil.audit_events WHERE project_id=$1 AND reason_code='EXPLICIT_HOST_FINGERPRINT_COMPARISON'")).length,1);
 }finally{await qa.close();}
});

test('연결을 누르면 정책·등록·확인·폴더·경계까지 한 번에 끝나고, 응답을 잃어도 등록은 하나다',{timeout:60_000},async()=>{
 const qa=await openDefinitionQa(['requestApproval'],[],undefined,runtime),stop=new AbortController();try{
  const p=pc(qa,['enroll','prove','CHALLENGE','ISSUE']),s=screen(qa,['registerConnector','confirmConnectorRegistration','saveSourceRoot','establishProjectWriterBoundary']),request=await p.link(qa.projectId),steps:string[]=[],run=p.connect();run.catch(()=>{});
  const watching=run.then((v:any)=>poll(v.agent,stop.signal));watching.catch(()=>{});assert.equal(await knownPc(s.client,qa.projectId,request),false);
  let view:any;for(let n=0;n<6&&!view;n++)try{view=await connectPc({...s,projectId:qa.projectId,request,onStep:v=>steps.push(v),sleep});}catch(e:any){assert.equal(e.code,'CONNECTION_LOST');}
  assert.equal(view.state,'ISSUED');assert.equal(steps.at(-1),'연결됨');const {identity}=await run;assert.equal(identity.registrationRef.id,view.registrationRef.id);assert.equal(identity.projectId,qa.projectId);
  const regs=await rows(qa,'SELECT id,state,failed_attempts,code_digest,scope_json FROM anvil.connector_registrations WHERE project_id=$1');assert.equal(regs.length,1);assert.equal(regs[0].failed_attempts,0);assert.equal(regs[0].code_digest,request.codeDigest);
  const reasons=(await rows(qa,'SELECT reason_code FROM anvil.audit_events WHERE project_id=$1')).map(v=>v.reason_code);assert.ok(reasons.includes('CONNECT_SCREEN_CHECK_NUMBER_APPROVAL'));assert.equal(reasons.includes('EXPLICIT_HOST_FINGERPRINT_COMPARISON'),false);
  const roots=await qa.read('source-roots');assert.equal(roots.items.length,1);assert.equal((await qa.read(`source-roots/${roots.items[0].ref.id}/versions/1`)).snapshot.declaration.pathHint,'D:\\작업\\내 프로젝트');
  const head=(await qa.read('writer-authorities/current')).head.snapshot;assert.equal(head.phase,'EMPTY_AT');assert.equal(head.registrationRef.id,view.registrationRef.id);
  const {policy}=await qa.read('permission-policy');assert.deepEqual(policy.rules[0].operations,['requestApproval']);assert.equal(policy.rules.length,2);assert.deepEqual(policy.rules[1].operations,connectPermissions.map(([v])=>v));assert.deepEqual(policy.rules[1].targetScopes,[{kind:'PROJECT',projectId:qa.projectId}]);
  // 끝난 뒤 다시 눌러도 아무 명령도 보내지 않는다.
  const again=screen(qa);assert.equal((await connectPc({...again,projectId:qa.projectId,request,onStep:()=>{},sleep})).registrationRef.id,view.registrationRef.id);assert.deepEqual(again.operations,[]);assert.equal(await knownPc(again.client,qa.projectId,request),true);
  for(const url of s.urls){assert.ok(url.startsWith('/api/v1/'),url);assert.equal(url.includes(p.code),false);}
  // 다시 등록한 PC는 이 프로젝트의 쓰기 기록을 이어받지 못한다. 정책과 등록을 건드리기 전에 알린다.
  const other=screen(qa),next=pc(qa);await assert.rejects(connectPc({...other,projectId:qa.projectId,request:await next.link(),onStep:()=>{},sleep}),{code:'PC_CONNECT_PROJECT_BOUND'});assert.deepEqual(other.operations,[]);
  stop.abort();await watching;await disconnectPc({...again,projectId:qa.projectId,registrationId:view.registrationRef.id});assert.equal((await qa.read('connector-registrations/'+view.registrationRef.id)).state,'REVOKED');
 }finally{stop.abort();await qa.close();}
});

test('폴더 확인 전에 PC 창을 닫았어도 PC에서 다시 시작하면 같은 프로젝트에 연결된다',{timeout:60_000},async()=>{
 const qa=await openDefinitionQa(['requestApproval'],[],undefined,runtime),stop=new AbortController();try{
  const p=pc(qa),s=screen(qa),first=p.connect();first.catch(()=>{});let closed=false;
  // 등록까지만 하고 PC가 사라진다. 폴더 확인 요청은 답을 받지 못한다.
  await assert.rejects(connectPc({...s,projectId:qa.projectId,request:await p.link(),onStep:()=>{},sleep:async ms=>{await sleep(ms);if(s.operations.includes('establishProjectWriterBoundary'))closed=true;},active:()=>!closed}),{code:'PC_CONNECT_CANCELLED'});await first;
  const again=p.restart(),run=again.connect(),watching=run.then((v:any)=>poll(v.agent,stop.signal));watching.catch(()=>{});
  const view=await connectPc({...s,projectId:qa.projectId,request:await again.link(),onStep:()=>{},sleep});assert.equal(view.state,'ISSUED');assert.equal((await run).identity.registrationRef.id,view.registrationRef.id);
  const head=(await qa.read('writer-authorities/current')).head.snapshot;assert.equal(head.phase,'EMPTY_AT');assert.equal(head.registrationRef.id,view.registrationRef.id);stop.abort();await watching;
 }finally{stop.abort();await qa.close();}
});

test('다른 키, 모르는 일회 값, 지난 주소, 거절 정책은 연결되지 않는다',{timeout:60_000},async()=>{
 const qa=await openDefinitionQa(['requestApproval'],[],undefined,runtime);try{
  const p=pc(qa),s=screen(qa),request=await p.link();await assert.rejects(p.client.find(randomBytes(32).toString('base64url')),{message:'NOT_FOUND'});
  // 주소의 지문이 실제 PC의 키와 다르면 PC의 등록 시작이 거절되고 화면은 승인하지 않는다.
  const wrong={...request,fingerprint:'e'.repeat(64)},run=p.connect();run.catch(()=>{});const stop=new AbortController();setTimeout(()=>stop.abort(),4000);
  await assert.rejects(connectPc({...s,projectId:qa.projectId,request:wrong,onStep:()=>{},sleep,active:()=>!stop.signal.aborted}),{code:'PC_CONNECT_CANCELLED'});await assert.rejects(run,{message:'CONNECTOR_HOST_OR_CODE_MISMATCH'});assert.equal(s.operations.includes('confirmConnectorRegistration'),false);
  // 같은 일회 값으로는 다른 내용의 등록을 또 만들 수 없다.
  await assert.rejects(connectPc({...s,projectId:qa.projectId,request,onStep:()=>{},sleep}),(e:any)=>['IDEMPOTENCY_CONFLICT','CONNECT_CODE_ALREADY_USED'].includes(e.code));
  await assert.rejects(connectPc({...s,projectId:qa.projectId,request:await pc(qa).link(null,Date.now()-600_000),onStep:()=>{},sleep}),{code:'PC_CONNECT_EXPIRED'});
  assert.equal((await rows(qa,'SELECT 1 FROM anvil.connector_registrations WHERE project_id=$1')).length,1);assert.equal((await rows(qa,'SELECT 1 FROM anvil.connector_credentials WHERE project_id=$1')).length,0);
 }finally{await qa.close();}
});
