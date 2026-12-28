import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {registerHost} from '../../../apps/connector/runtime/register-host.ts';
import {writerServer} from '../../../apps/connector/runtime/writer-https.ts';
import {proofBytes} from '../../../apps/server/modules/connections/registration-proof.ts';
import {connectPc,connectPermissions,createConnectProject,disconnectPc,knownPc,projectState} from '../../../apps/web/src/features/connections/pc-connect.ts';
import {writerRequestReadBytes} from '../../../contracts/runtime/writer-connector-v1.ts';
import {openDefinitionQa} from '../support/definition-journey.ts';
import {pc,poll,screen,sleep,type Qa} from '../support/pc-journey.ts';
import {runtime} from '../support/writer-journey.ts';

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

test('연결을 누르면 정책·등록·확인·폴더·경계까지 한 번에 끝나고, 응답을 잃어도 등록은 하나다',{timeout:180_000},async()=>{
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
  // 같은 주소로 다시 열면 알릴 것이 없다. 작업 권한이 다른 브라우저에 있으면 권한을 옮기라고 한다.
  assert.deepEqual(await projectState({...again,projectId:qa.projectId,request}),{problem:null,replaces:null});
  const away=screen(qa,[],await qa.access.login(qa.loginName,qa.password,'다른 브라우저',qa.loginName)),target={...away,projectId:qa.projectId,request:await pc(qa).link()};
  assert.equal((await projectState(target)).problem,'PROJECT_CONTROL_REQUIRED');await assert.rejects(connectPc({...target,onStep:()=>{},sleep}),{code:'PROJECT_CONTROL_REQUIRED'});assert.deepEqual(away.operations,[]);
  stop.abort();await watching;await disconnectPc({...again,projectId:qa.projectId,registrationId:view.registrationRef.id});assert.equal((await qa.read('connector-registrations/'+view.registrationRef.id)).state,'REVOKED');
  // 해제한 연결을 같은 주소로 되살리지 않는다. PC에서 새로 시작해야 한다.
  await assert.rejects(connectPc({...screen(qa),projectId:qa.projectId,request,onStep:()=>{},sleep}),{code:'PC_CONNECT_ENDED'});
  // 화면에서 해제한 것은 다른 이유로 끊긴 것과 구별해 PC에 알린다. 이 PC의 키로 서명했을 때만 알려 준다.
  const {agent}=await run;await assert.rejects(agent.step(),{message:'WRITER_REGISTRATION_REVOKED'});
  const forged=writerServer({identity,sign:async(v:any)=>pc(qa).signed(writerRequestReadBytes(v)),post:async(url,payload:any)=>{const r=await qa.app.inject({method:'POST',url,headers:{host:qa.headers.host},payload});return {status:r.statusCode,body:r.body};}});await assert.rejects(forged.requests(),{message:'WRITER_REGISTRATION_CONFLICT'});
 }finally{stop.abort();await qa.close();}
});

test('폴더 확인 전에 PC 창을 닫았어도 PC에서 다시 시작하면 같은 프로젝트에 연결된다',{timeout:180_000},async()=>{
 const qa=await openDefinitionQa(['requestApproval'],[],undefined,runtime),stop=new AbortController();try{
  const p=pc(qa),s=screen(qa),first=p.connect();first.catch(()=>{});let closed=false;
  // 등록까지만 하고 PC가 사라진다. 폴더 확인 요청은 답을 받지 못한다.
  await assert.rejects(connectPc({...s,projectId:qa.projectId,request:await p.link(),onStep:()=>{},sleep:async ms=>{await sleep(ms);if(s.operations.includes('establishProjectWriterBoundary'))closed=true;},active:()=>!closed}),{code:'PC_CONNECT_CANCELLED'});await first;
  const again=p.restart(),run=again.connect(),watching=run.then((v:any)=>poll(v.agent,stop.signal));watching.catch(()=>{});
  const view=await connectPc({...s,projectId:qa.projectId,request:await again.link(),onStep:()=>{},sleep});assert.equal(view.state,'ISSUED');assert.equal((await run).identity.registrationRef.id,view.registrationRef.id);
  const head=(await qa.read('writer-authorities/current')).head.snapshot;assert.equal(head.phase,'EMPTY_AT');assert.equal(head.registrationRef.id,view.registrationRef.id);stop.abort();await watching;
 }finally{stop.abort();await qa.close();}
});

test('다른 키, 모르는 일회 값, 지난 주소, 거절 정책은 연결되지 않는다',{timeout:180_000},async()=>{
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

test('연결할 프로젝트가 없으면 이름만으로 만들어 바로 연결하고, 응답을 잃어도 프로젝트는 하나다',{timeout:180_000},async()=>{
 const qa=await openDefinitionQa(['requestApproval'],[],undefined,runtime),stop=new AbortController();try{
  const p=pc(qa),s=screen(qa,['/api/v1/project-drafts','/api/v1/projects']),request=await p.link(),name='새 프로젝트 '+qa.user.slice(0,8);let made:any;
  for(let n=0;n<4&&!made;n++)try{made=await createConnectProject({...s,request,name:` ${name} `});}catch(e:any){assert.equal(e.code,'CONNECTION_LOST');}
  assert.equal(made.name,name);assert.equal((await createConnectProject({...s,request,name})).id,made.id);
  const kept=(await qa.pool.query('SELECT p.id,p.purpose,p.desired_outcome FROM anvil.projects p JOIN anvil.project_members m ON m.project_id=p.id WHERE m.user_id=$1 AND p.name=$2',[qa.user,name])).rows;assert.equal(kept.length,1);assert.equal(kept[0].id,made.id);
  await assert.rejects(createConnectProject({...s,request,name:'  '}),{code:'PC_CONNECT_NAME_REQUIRED'});
  assert.equal((await projectState({...s,projectId:made.id,request})).problem,null);const run=p.connect(),watching=run.then((v:any)=>poll(v.agent,stop.signal));watching.catch(()=>{});
  const view=await connectPc({...s,projectId:made.id,request,onStep:()=>{},sleep});assert.equal(view.state,'ISSUED');assert.equal((await run).identity.projectId,made.id);stop.abort();await watching;
 }finally{stop.abort();await qa.close();}
});

test('다른 브라우저가 작업 권한을 가진 프로젝트도 PC를 연결한 적이 없으면 권한을 옮기라고 안내한다',async()=>{
 const qa=await openDefinitionQa(['requestApproval'],[],undefined,runtime);try{
  const away=screen(qa,[],await qa.access.login(qa.loginName,qa.password,'다른 브라우저',qa.loginName)),target={...away,projectId:qa.projectId,request:await pc(qa).link()};
  assert.equal((await projectState(target)).problem,'PROJECT_CONTROL_REQUIRED');await assert.rejects(connectPc({...target,onStep:()=>{},sleep}),{code:'PROJECT_CONTROL_REQUIRED'});
 }finally{await qa.close();}
});
