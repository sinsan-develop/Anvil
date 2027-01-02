import {ApiClient,ApiError} from '../../api/client.ts';
import {editNative,failNative,markNativeUnknown,newNativeBuffer,prepareNative,readNativeOptions,sendNative} from '../connections/native-boundary-preparation-api.ts';
import {listSourceRoots,readSourceRoot} from '../connections/source-roots-api.ts';
import {readHumanRegistration} from '../connections/trust-api.ts';
import {prepareBoundary,prepareRevoke,readWriterControl,sendWriterCommand,writerHeld} from '../connections/writer-control-api.ts';
import {documentControl,type DocumentSession} from '../design-trace/editor-api.ts';
import type {PlanRef} from '../design-trace/work-plan-api.ts';
import {exactFilesV1,missionTargetsV1} from '../../../../../contracts/runtime/mission-files-v1.ts';
import type {SessionDetail} from './api.ts';
import {readAssignmentPlanOriginal} from './assignment-plan-original.ts';
import {readMissions,requestWork,startRun} from './agent-mission-api.ts';

export type WorkStep='남은 권한 회수 중'|'파일 범위 확인 중'|'쓰기 권한 받는 중'|'작업 맡기는 중';
/** 확정한 임무가 바꿔도 된다고 적은 파일. */
export const writeTargets=(definition:{allowedScopes:{targets:{relativePath:string;access:string}[]}[]}):string[]=>[...new Set(definition.allowedScopes.flatMap(s=>s.targets.filter(t=>t.access==='WRITE').map(t=>t.relativePath)))];
/** 임무만 보고 알 수 있는 바꿀 파일. 확정한 계획에서 읽어야 하면 null. */
export const ownTargets=({allowedScopes,parentAssignmentRef}:{allowedScopes:{targets:{relativePath:string;access:string}[]}[];parentAssignmentRef:unknown}):string[]|null=>allowedScopes.length||parentAssignmentRef!==null?writeTargets({allowedScopes}):null;
/** 작업 시작 전에 보여 줄 바꿀 파일. 화면을 떠났으면 null. */
export async function readWorkTargets(client:ApiClient,detail:Pick<SessionDetail,'projectId'|'draft'|'confirmed'>,active:()=>boolean=()=>true):Promise<string[]|null>{
 const {definition}=detail.confirmed!.snapshot,own=ownTargets(definition);if(own)return own;
 const plan=await readAssignmentPlanOriginal(client,detail,active);return plan&&missionTargetsV1(definition,exactFilesV1(plan.tasks.find(t=>t.taskCode===definition.taskRef.taskCode)!.allowedFileRefs));
}
export interface WorkOptions{client:ApiClient;/** 비밀번호를 방금 확인한 로그인 */session:DocumentSession;projectId:string;assignmentRef:PlanRef;understandingRef:PlanRef;targets:string[];/** 끝난 뒤 PC가 실행할 확인 명령 */checks:string[];/** 이어서 할 임무와 한도. 없으면 이 임무 하나를 기본 한도로 한다 */run?:{next:{assignmentRef:PlanRef;understandingRef:PlanRef;targets:string[];checks:string[]}[];minutes:number;calls:number;auto:boolean}|null;onStep:(step:WorkStep)=>void;active?:()=>boolean;sleep?:(ms:number)=>Promise<void>;now?:()=>number}
const pause=(ms:number)=>new Promise<void>(done=>{setTimeout(done,ms);}),/** 관측 요청의 기한(120초)보다 조금 길게 기다린다. */waitMs=130_000,totalMs=300_000;
/** 남은 권한 회수, 파일 범위 확인, 쓰기 예약, 임무 전달을 차례로 한다. 매번 서버의 지금 상태를 보고 다음 일을 정하므로 도중에 끊겨도 다시 누르면 된다. */
export async function startAgentWork(o:WorkOptions):Promise<PlanRef>{
 const {client,session,projectId,run}=o,targets=[...new Set([...o.targets,...run?.next.flatMap(v=>v.targets)??[]])],now=o.now??Date.now,sleep=o.sleep??pause,active=o.active??(()=>true),live=()=>{if(!active())throw new ApiError('WORK_CANCELLED');};
 const missions=await readMissions(client,projectId,o.assignmentRef);if(missions.busy)throw new ApiError('MISSION_WRITER_BUSY',409);if(missions.items.some(v=>v.open))throw new ApiError('MISSION_ALREADY_OPEN',409);
 const writer=async()=>{const v=await readWriterControl(client,projectId,session,active);if(v.parts==='OFF')throw new ApiError('WORK_WRITER_OFF',503);if(!v.current!.head)throw new ApiError('MISSION_PC_REQUIRED',409);return{current:v.current!,head:v.current!.head!};};
 const generation=await documentControl(client,projectId,session),id=(await writer()).head.snapshot.registrationRef.id;
 const view=await readHumanRegistration(client,projectId,id).catch(e=>{throw e instanceof ApiError&&e.status===404?new ApiError('MISSION_PC_REQUIRED',409):e;});if(view.state!=='ISSUED')throw new ApiError('MISSION_PC_REQUIRED',409);
 const rootRef=await folder(client,projectId,view.connectorRef.id),at={projectId,session,generation},sent=new Set<WorkStep>(),end=now()+totalMs;let stage:WorkStep|null=null,until=0;
 const step=(next:WorkStep,wait=0)=>{if(next!==stage){stage=next;until=now()+wait;o.onStep(next);}return now()>=until;};
 for(;;){
  live();if(now()>=end)throw new ApiError('WORK_PC_NO_ANSWER',412);const {current,head}=await writer(),{phase}=head.snapshot;
  if(writerHeld(head)){
   if(sent.has('쓰기 권한 받는 중')){if(phase==='ACTIVE')break;if(phase!=='RESERVED')throw new ApiError('MISSION_WRITER_REQUIRED',409);}
   // 이미 회수를 요청했으면 잠시 기다려 보고, 답이 없을 때만 다시 요청한다.
   else if(step('남은 권한 회수 중',phase==='RECLAIM_PENDING'?15_000:0)){if(sent.has('남은 권한 회수 중'))throw new ApiError('WORK_PC_NO_ANSWER',412);live();await sendWriterCommand(client,projectId,session,prepareRevoke({...at,current}));sent.add('남은 권한 회수 중');until=now()+waitMs;continue;}
  }else{
   const command=await prepareBoundary({...at,registrationRef:view.registrationRef,rootRef,paths:targets.join('\n'),current}),ready=command.payload.authorityEpoch===head.snapshot.authorityEpoch;
   if(ready&&phase==='UNKNOWN')throw new ApiError('WORK_BOUNDARY_UNKNOWN',409);
   if(ready&&!current.expired){step('쓰기 권한 받는 중');live();if(await reserve(o,active)){sent.add('쓰기 권한 받는 중');continue;}}
   else if(step('파일 범위 확인 중')){if(sent.has('파일 범위 확인 중'))throw new ApiError('WORK_PC_NO_ANSWER',412);live();await sendWriterCommand(client,projectId,session,command);sent.add('파일 범위 확인 중');until=now()+waitMs;continue;}
  }
  await sleep(1000);
 }
 live();o.onStep('작업 맡기는 중');const write={client,session,projectId,control:async()=>generation,command:null};
 return run?startRun(write,{steps:[o,...run.next].map(({assignmentRef,understandingRef,checks})=>({assignmentRef,understandingRef,checks})),minutes:run.minutes,calls:run.calls,auto:run.auto}):requestWork(write,o.assignmentRef,o.understandingRef,o.checks);
}
/** 지금 등록이 쓰는 작업 폴더. */
async function folder(client:ApiClient,projectId:string,connectorId:string){
 let cursor:string|null=null;
 do{
  const page=await listSourceRoots(client,projectId,cursor);
  for(const {ref} of page.items.filter(v=>v.status==='DECLARED')){const v=await readSourceRoot(client,projectId,ref.id,ref.version);if(v.rawAllowed&&v.snapshot.declaration.connectorId===connectorId)return v.ref;}
  cursor=page.nextCursor;
 }while(cursor);
 throw new ApiError('WORK_FOLDER_MISSING',409);
}
/** 쓰기 예약 한 번. 결과를 모르면 true를 돌려주고, 부른 쪽이 서버의 상태로 확인한다. 확인 기한이 막 지났으면 false다. */
async function reserve({client,session,projectId}:WorkOptions,active:()=>boolean):Promise<boolean>{
 try{
  const options=await readNativeOptions(client,projectId,active),selection=options.items.findIndex(v=>v.support==='VERIFIED_PREPARATION_SUPPORTED');if(selection<0)throw new ApiError('MISSION_PC_REQUIRED',409);
  const prepared=await prepareNative(client,session,editNative(newNativeBuffer(client,session,projectId,options),{selection,reason:'화면에서 작업 시작을 누름',acknowledged:true}),active);if(prepared.pending!.state!=='PREPARED')throw new ApiError('WORK_POLICY_APPROVAL',412);
  const buffer=markNativeUnknown(prepared);try{await sendNative(client,session,buffer,active);}catch(e){if(failNative(buffer,e,true).pending!.state!=='UNKNOWN')throw e;}return true;
 }catch(e){if(e instanceof ApiError&&e.code==='NATIVE_SOURCE_EXPIRED')return false;throw e;}
}
