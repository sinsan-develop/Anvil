import test from 'node:test';
import assert from 'node:assert/strict';
import {WriterAuthorityModel,type WriterModelPorts} from '../../../apps/server/modules/executions/project-writer-authority.ts';
import {writerHash,type WriterReport} from '../../../contracts/runtime/project-writer-authority-v1.ts';

const id=(n:number)=>`ab290101-0000-4000-8000-${String(n).padStart(12,'0')}`;
const ref=(n:number)=>({id:id(n),version:1,contentHash:'a'.repeat(64)});
const start=Date.parse('2026-12-23T00:00:00.000Z'),iso=(n:number)=>new Date(n).toISOString();
const minute=60_000;

function fixture(){
 let now=start,counter=100,authAt=start,idleAt=start+24*60*minute;
 const subject={userId:id(2),clientId:id(3),humanSessionId:id(4),controlGeneration:1,credentialGeneration:1};
 const sourceScopes=[{sourceRootRef:ref(5),mappingRef:null,observationRef:ref(6),baselineRef:ref(7),targets:[{relativePath:'src/main.ts',kind:'FILE' as const,access:'WRITE' as const,recursive:false as const}]}];
 const config={projectId:id(1),installationId:id(8),authorityEpoch:1,registrationRef:ref(9),hostFingerprint:'b'.repeat(64),sourceScopes};
 const late=iso(start+24*60*minute);
 const operations=['establishProjectWriterBoundary','revokeProjectWriterAuthority','readProjectWriterAuthority','prepareNativeBoundary'];
 let assertion='BOUNDARY_CLOSED';
 const ports:WriterModelPorts={transport:'SOURCE_ONLY_MODEL',
  current:async input=>({subject,role:'OWNER',control:{userId:subject.userId,clientId:subject.clientId,generation:1},
   session:{id:subject.humanSessionId,status:'ACTIVE',credentialGeneration:1,reauthenticatedAt:iso(authAt),idleExpiresAt:iso(idleAt),absoluteExpiresAt:late},
   policy:{ref:ref(10),rules:[{ruleId:'writer',subjectRef:{kind:'HUMAN',userId:subject.userId},operations,targetScopes:[{kind:'PROJECT',projectId:config.projectId}],disposition:'AUTO',limitPolicyRef:null,expiresAt:late}]},
   registration:{ref:config.registrationRef,installationId:config.installationId,hostFingerprint:config.hostFingerprint,status:'ACTIVE',expiresAt:late},
   scopeHash:writerHash(sourceScopes),provenance:{ref:ref(11),projectId:config.projectId,installationId:config.installationId,historyHash:input.historyHash,origin:'NEW_PROJECT'},
   quota:{state:'VERIFIED',usedBytes:0,heldBytes:0,proofRef:ref(12)},approval:null}) as any,
  allocate:count=>Array.from({length:count},()=>id(counter++)),
  preparation:async command=>({transport:'SOURCE_ONLY_MODEL',preparationRef:command.payload.preparationRef,nativeFactoryRef:command.payload.nativeFactoryRef,commandRef:{id:command.commandId,version:1,contentHash:writerHash(command)},authorizationReceiptRef:ref(96),auditRef:ref(97),subject,registrationRef:config.registrationRef,sourceScopes,executionId:command.payload.executionId,executionGeneration:command.payload.executionGeneration,expiresAt:iso(now+2*minute)}) as any,
  observe:async report=>({transport:'SOURCE_ONLY_MODEL',report,proofRef:ref(13),factsRef:{...ref(14),contentHash:report.factsHash},assertion,credentialPurpose:report.purpose,registrationRef:report.registrationRef,observerRef:report.observerRef}) as any};
 const model=new WriterAuthorityModel(config,ports,{now:()=>now,monotonic:()=>now-start});
 // 사람은 명령을 낼 때만 다시 인증한다. 관측과 연장은 그 뒤 재인증 없이 이어진다.
 const command=(operation:string,payload:any)=>{authAt=now;return {schemaVersion:1 as const,projectId:config.projectId,commandId:id(counter++),clientId:subject.clientId,controlGeneration:1,operation,targetId:null,expectedVersion:0,baselineRefs:[],approvalRef:null,payload};};
 const boundary=(expectedHeadRef:unknown)=>command('establishProjectWriterBoundary',{authorityEpoch:1,registrationRef:config.registrationRef,sourceScopes,expectedHeadRef});
 const report=(request:any):WriterReport=>{const v=request.snapshot;return {schemaVersion:1,phase:v.leaseId===null?'BOUNDARY_BOOTSTRAP':'LEASE_CURRENT',purpose:v.payload.purpose,installationId:config.installationId,projectId:config.projectId,authorityEpoch:1,leaseId:v.leaseId,executionId:v.executionId,executionGeneration:v.executionGeneration,expectedHeadRef:v.payload.expectedHeadRef,registrationRef:v.registrationRef,observerRef:ref(15),requestRef:request.ref,nonceDigest:v.nonceDigest,scopeHash:v.scopeHash,factsHash:'d'.repeat(64),observedAt:iso(now),expiresAt:iso(now+minute)};};
 const answer=async(refs:any[])=>{for(const r of refs){const request=model.inspect().events.find(e=>e.ref.id===r.id)!,p=request.snapshot.payload;assertion=p.purpose==='SOURCE_WRITE_FENCE'?'SOURCE_WRITE_CLOSED':p.stage==='RECLAIM'?'PROCESS_TERMINATED':request.snapshot.leaseId?'PROCESS_CURRENT':'BOUNDARY_CLOSED';await model.acceptObservation(report(request));}};
 const head=()=>model.inspect().head!;
 const establish=async(expected:unknown=null)=>answer((await model.establish(boundary(expected))).requestRefs);
 const reserve=async()=>model.reserveWriterAuthority(command('prepareNativeBoundary',{expectedHeadRef:head().ref,leaseId:id(counter++),executionId:id(counter++),executionGeneration:1,preparationRef:ref(52),nativeFactoryRef:ref(53)}));
 const activate=async()=>answer((await reserve()).requestRefs);
 const revoke=async()=>model.revoke(command('revokeProjectWriterAuthority',{expectedHeadRef:head().ref,leaseId:head().snapshot.leaseId}));
 return {model,config,ports,boundary,establish,reserve,activate,revoke,answer,head,report,advance:(ms:number)=>{now+=ms;},idleUntil:(ms:number)=>{idleAt=now+ms;},stale:()=>{authAt=now-6*minute;},now:()=>now};
}
const phase=(f:ReturnType<typeof fixture>)=>f.head().snapshot.phase;

test('예약 전에 만료된 경계는 새 관측 두 개로 다시 확인한 뒤 예약할 수 있다',async()=>{
 const f=fixture();await f.establish();f.advance(3*minute);await assert.rejects(()=>f.reserve(),/CONFLICT/);
 const old=f.head();await f.establish(old.ref);
 assert.equal(phase(f),'EMPTY_AT');assert.equal(f.head().ref.version,old.ref.version+1);
 await f.reserve();assert.equal(phase(f),'RESERVED');
});
test('회수를 마친 뒤 만료되면 다시 확인하고 새 예약을 할 수 있다',async()=>{
 const f=fixture();await f.establish();await f.activate();await f.answer((await f.revoke()).requestRefs);
 assert.equal(phase(f),'RECLAIMED_AT');f.advance(3*minute);await f.establish(f.head().ref);
 assert.equal(phase(f),'EMPTY_AT');assert.equal(f.head().snapshot.leaseId,null);await f.reserve();assert.equal(phase(f),'RESERVED');
});
test('재확인은 관측이 둘 다 와야 끝나고 하나만으로는 상태가 바뀌지 않는다',async()=>{
 const f=fixture();await f.establish();f.advance(3*minute);const old=f.head(),{requestRefs}=await f.model.establish(f.boundary(old.ref));
 await f.answer(requestRefs.slice(0,1));assert.deepEqual(f.head(),old);
});
test('아직 유효한 경계, 예전 상태 번호, 상태 번호 없는 재확인은 거절한다',async()=>{
 const f=fixture();await f.establish();await assert.rejects(()=>f.model.establish(f.boundary(f.head().ref)),/CONFLICT/);
 const old=f.head();f.advance(3*minute);await f.establish(old.ref);f.advance(3*minute);
 await assert.rejects(()=>f.model.establish(f.boundary(old.ref)),/CONFLICT/);await assert.rejects(()=>f.model.establish(f.boundary(null)),/CONFLICT/);
});
test('예약이 남아 있으면 만료돼도 재확인을 거절하고 회수가 먼저다',async()=>{
 for(const state of ['RESERVED','ACTIVE','RECLAIM_PENDING']){
  const f=fixture();await f.establish();if(state==='RESERVED')await f.reserve();else await f.activate();if(state==='RECLAIM_PENDING')await f.revoke();
  assert.equal(phase(f),state);f.advance(11*minute);await assert.rejects(()=>f.model.establish(f.boundary(f.head().ref)),/CONFLICT/);assert.equal(phase(f),state);
 }
});
test('활성 권한은 관측 두 개로 연장되고 기한은 최대 10분이다',async()=>{
 const f=fixture();await f.establish();await f.activate();
 assert.ok(Date.parse(f.head().snapshot.expiresAt)-f.now()>5*minute,'활성 기한이 관측 기한에 묶이면 안 된다');
 assert.ok(Date.parse(f.head().snapshot.expiresAt)-f.now()<=10*minute);
 const lease=f.head().snapshot.leaseId;f.advance(6*minute);const before=f.head(),{requestRefs}=await f.model.requestExtension();
 await f.answer(requestRefs.slice(0,1));assert.deepEqual(f.head(),before);await f.answer(requestRefs.slice(1));
 assert.equal(phase(f),'ACTIVE');assert.equal(f.head().snapshot.leaseId,lease);
 assert.equal(Date.parse(f.head().snapshot.expiresAt),f.now()+10*minute);
 assert.equal(f.model.inspect().events.at(-1)!.snapshot.kind,'EXTENDED');
});
test('연장 요청은 남은 기한이 5분 이하일 때만 만들고 답을 기다리는 동안 다시 만들지 않는다',async()=>{
 const f=fixture();await f.establish();await f.activate();const count=()=>f.model.inspect().events.length,before=count();
 assert.deepEqual((await f.model.requestExtension()).requestRefs,[]);assert.equal(count(),before);
 f.advance(6*minute);const first=await f.model.requestExtension();assert.equal(first.requestRefs.length,2);
 assert.deepEqual((await f.model.requestExtension()).requestRefs,first.requestRefs);assert.equal(count(),before+2);
});
test('로그인 기한에 묶여 더 늘릴 수 없으면 연장을 요청하지 않고, 기한이 늘면 요청한다',async()=>{
 const f=fixture();await f.establish();f.idleUntil(4*minute);await f.activate();const events=f.model.inspect().events.length;
 for(let n=0;n<3;n++)assert.deepEqual((await f.model.requestExtension()).requestRefs,[]);assert.equal(f.model.inspect().events.length,events);
 f.idleUntil(4*minute+30_000);assert.deepEqual((await f.model.requestExtension()).requestRefs,[]);
 f.idleUntil(30*minute);assert.equal((await f.model.requestExtension()).requestRefs.length,2);
});
test('만료된 활성, 회수 요청 뒤, 예약 상태는 연장하지 않는다',async()=>{
 const a=fixture();await a.establish();await a.activate();a.advance(11*minute);await assert.rejects(()=>a.model.requestExtension(),/CONFLICT/);
 const b=fixture();await b.establish();await b.activate();b.advance(6*minute);const pending=await b.model.requestExtension();await b.revoke();
 await assert.rejects(()=>b.answer(pending.requestRefs),/CONFLICT/);await assert.rejects(()=>b.model.requestExtension(),/CONFLICT/);
 const c=fixture();await c.establish();await c.reserve();await assert.rejects(()=>c.model.requestExtension(),/CONFLICT/);
});
test('회수가 만료된 뒤에도 다시 요청해 끝낼 수 있고 저장된 이력은 그대로 다시 읽힌다',async()=>{
 const f=fixture();await f.establish();await f.activate();f.advance(6*minute);await f.answer((await f.model.requestExtension()).requestRefs);
 await f.revoke();f.advance(3*minute);await f.answer((await f.revoke()).requestRefs);f.advance(3*minute);await f.establish(f.head().ref);await f.reserve();
 const state=f.model.inspect();assert.deepEqual(new WriterAuthorityModel(f.config,f.ports,undefined,state).inspect(),state);
});
test('사람 명령은 5분 안의 재인증이 필요하고 관측 수신에는 필요하지 않다',async()=>{
 const f=fixture(),first=f.boundary(null);f.stale();await assert.rejects(()=>f.model.establish(first),/WRITER_AUTH_REQUIRED/);
 const {requestRefs}=await f.model.establish(f.boundary(null));f.stale();await f.answer(requestRefs);assert.equal(phase(f),'EMPTY_AT');
});
