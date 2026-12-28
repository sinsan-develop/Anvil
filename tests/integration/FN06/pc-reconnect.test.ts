import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {AgentProcess} from '../../../apps/connector/runtime/writer-agent.ts';
import {writerRuntimeRef} from '../../../apps/server/modules/executions/writer-authority-source.ts';
import {connectPc,projectState} from '../../../apps/web/src/features/connections/pc-connect.ts';
import {openDefinitionQa} from '../support/definition-journey.ts';
import {pc,poll,screen,sleep,type Qa} from '../support/pc-journey.ts';
import {runtime} from '../support/writer-journey.ts';

const open=()=>openDefinitionQa(['prepareNativeBoundary','readNativePreparationAuthority'],[],undefined,runtime);
const current=async(qa:Qa)=>(await qa.read('writer-authorities/current')).head;
const agent=()=>{const seen={count:0,stops:0};return{seen,process:{count:async()=>seen.count,start:async()=>{seen.count=2;},stop:async()=>{seen.stops++;seen.count=0;}} as AgentProcess};};
/** 화면에서 연결을 누르고 PC 프로그램이 답하게 한다. 끝나면 PC 프로그램은 계속 돌고 있다. */
async function connect(qa:Qa,p:any,lose:string[]=[]){
 const s=screen(qa,lose),stop=new AbortController(),request=await p.link(qa.projectId),run=p.connect(),watching=run.then((v:any)=>poll(v.agent,stop.signal));run.catch(()=>{});watching.catch(()=>{});const steps:string[]=[];
 let view:any;for(let n=0;n<=lose.length+4&&!view;n++)try{view=await connectPc({...s,projectId:qa.projectId,request,onStep:v=>steps.push(v),sleep});}catch(e:any){if(e.code!=='CONNECTION_LOST'){stop.abort();throw e;}}
 return{view,steps,operations:s.operations,close:async()=>{stop.abort();await watching.catch(()=>{});}};
}
/** 쓰기 예약을 저장하고 PC가 활성으로 확인할 때까지 기다린다. */
async function activate(qa:Qa){
 const head=await current(qa),scopes=await scopesOf(qa,head),r=await qa.app.inject({method:'POST',url:`/api/v1/projects/${qa.projectId}/native-boundary-preparations`,headers:qa.headers,payload:qa.command('prepareNativeBoundary',{registrationRef:head.snapshot.registrationRef,nativeFactoryRef:writerRuntimeRef(runtime),sourceScopes:scopes,expectedWriterHeadRef:head.ref,reason:'쓰기 예약'},{targetId:head.ref.id,expectedVersion:head.ref.version,baselineRefs:[head.ref]})});assert.equal(r.statusCode,200,r.body);
 for(let n=0;n<200;n++){const v=await current(qa);if(v.snapshot.phase==='ACTIVE')return v;await sleep(100);}throw Error('활성이 되지 않음');
}
async function scopesOf(qa:Qa,head:any){for(const {ref} of (await qa.read('source-roots')).items){const v=await qa.read(`source-roots/${ref.id}/versions/${ref.version}`),registration=await qa.read('connector-registrations/'+head.snapshot.registrationRef.id);if(v.snapshot.declaration.connectorId===registration.connectorRef.id)return[{sourceRootRef:ref,mappingRef:null,observationRef:ref,baselineRef:ref,targets:[{relativePath:'anvil/result.txt',kind:'FILE',access:'WRITE',recursive:false}]}];}throw Error('폴더 없음');}

test('같은 PC로 다시 연결하면 연결 한 번에 남은 권한 회수와 새 폴더 확인까지 끝난다',{timeout:180_000},async()=>{
 const qa=await open(),a=agent();let last:any;try{
  const p=pc(qa,[],undefined,a.process),first=await connect(qa,p);const old=await activate(qa);assert.equal(a.seen.count,2);await first.close();
  // PC 프로그램을 다시 켜면 이전 실행자는 끝나 있다. 응답을 잃어도 다시 누르면 이어진다.
  a.seen.count=0;const next=p.restart(),request=await next.link(qa.projectId);assert.deepEqual(await projectState({...screen(qa),projectId:qa.projectId,request}),{problem:null,replaces:null},'같은 PC라 알릴 것이 없다');
  last=await connect(qa,next,['revokeConnector','revokeProjectWriterAuthority']);assert.equal(last.steps.at(-1),'연결됨');assert.ok(last.steps.includes('이전 권한 회수 중'));
  assert.deepEqual(last.operations.filter((v:string)=>['revokeConnector','registerConnector','revokeProjectWriterAuthority'].includes(v)).filter((v:string,i:number,all:string[])=>all.indexOf(v)===i),['revokeConnector','registerConnector','revokeProjectWriterAuthority']);
  const head=(await current(qa)).snapshot;assert.equal(head.phase,'EMPTY_AT');assert.equal(head.registrationRef.id,last.view.registrationRef.id);assert.equal(head.authorityEpoch,old.snapshot.authorityEpoch+2);
  assert.equal((await qa.read('connector-registrations/'+first.view.registrationRef.id)).state,'REVOKED');assert.equal((await activate(qa)).snapshot.phase,'ACTIVE');
 }finally{await last?.close();await qa.close();}
});

test('다른 PC는 남은 권한이 있으면 아무것도 바꾸기 전에 막히고, 없으면 이전 PC를 끊고 이어받는다',{timeout:180_000},async()=>{
 const qa=await open(),a=agent();let last:any;try{
  const p=pc(qa,[],undefined,a.process),first=await connect(qa,p),other=pc(qa),target=async(own=other)=>({...screen(qa),projectId:qa.projectId,request:await own.link(qa.projectId)});
  assert.deepEqual(await projectState(await target()),{problem:null,replaces:'SINSAN-PC'},'끊을 PC를 누르기 전에 알린다');await activate(qa);
  const blocked=await target();assert.equal((await projectState(blocked)).problem,'PC_CONNECT_PREVIOUS_PC');await assert.rejects(connectPc({...blocked,onStep:()=>{},sleep}),{code:'PC_CONNECT_PREVIOUS_PC'});assert.deepEqual(blocked.operations,[]);assert.equal((await qa.read('connector-registrations/'+first.view.registrationRef.id)).state,'ISSUED');
  // 안내대로 이전 PC에서 다시 연결하면 회수되고, 그다음 다른 PC가 이어받는다.
  await first.close();a.seen.count=0;const again=await connect(qa,p.restart());await again.close();assert.deepEqual(await projectState(await target()),{problem:null,replaces:'SINSAN-PC'});
  last=await connect(qa,other);const head=(await current(qa)).snapshot;assert.equal(head.phase,'EMPTY_AT');assert.equal(head.registrationRef.id,last.view.registrationRef.id);assert.equal((await qa.read('connector-registrations/'+again.view.registrationRef.id)).state,'REVOKED');
 }finally{await last?.close();await qa.close();}
});
