import {randomUUID,verify} from 'node:crypto';
import type {PoolClient} from 'pg';
import {canonicalJson} from '../../../../contracts/canonical.ts';
import {isVersionRef} from '../../../../contracts/references.ts';
import type {VersionRef} from '../../../../contracts/generated-types.ts';
import {checkCommands,draftOf,missionBodyHash,missionCalls,missionEnds,missionExchangeBytes,missionLimits,missionMinutes,missionProgress,missionRef,readMissionBody,readMissionEvent,readMissionExchange,readMissionReply,readMissionSnapshot,understandingChecks,understandingItems,understandingOf,workChanges,type MissionEvent,type MissionSnapshot,type UnderstandingCheck,type WorkChanges,type WorkEvidence} from '../../../../contracts/runtime/agent-mission-v1.ts';
import {readRunSnapshot,runRef,type RunStep} from '../../../../contracts/runtime/agent-run-v1.ts';
import {missionTargetsV1} from '../../../../contracts/runtime/mission-files-v1.ts';
import {recordV1,uuidV1} from '../../../../contracts/runtime/validation-v1.ts';
import {readWriterHead} from '../../../../contracts/runtime/project-writer-authority-v1.ts';
import type {WriterRuntimeV1} from '../../../../contracts/runtime/writer-connector-v1.ts';
import {AccessRepository,AuthFailure,type AuthenticatedIdentity} from '../access/repository.ts';
import {authorizeMaterial,currentProjectController,persistProjectReceipt,projectReplay,recordProjectDenial,type ProjectCommand} from '../access/project-command.ts';
import {canonicalBase64,publicKeyFingerprint,readHostPublicKey} from '../connections/registration-proof.ts';
import type {MethodologyNode} from '../../../../contracts/methodologies.ts';
import type {ProjectAssignmentConfirmations} from '../assignments/project-assignment-confirmations.ts';
import type {ProjectMethodologies} from '../methodologies/project-methodologies.ts';
import type {ProjectContexts} from '../context/project-contexts.ts';
import {startContextBody} from './normal-start-context-body.ts';
import {changesText,checkPrompt,missionPrompt,workPrompt} from './mission-prompt.ts';
import {takeoverRecord} from './mission-takeover.ts';
import {registrationRow} from './writer-authority-source.ts';

export const agentMissionOperations=['requestAgentMission','reviewAgentMission','requestAgentWork','stopAgentMission','decideAgentMissionApproval','startAgentRun'] as const;
const workStep=(p:unknown):p is {assignmentRef:VersionRef;understandingRef:VersionRef;checks:string[]}=>recordV1(p,['assignmentRef','understandingRef','checks'])&&isVersionRef(p.assignmentRef)&&isVersionRef(p.understandingRef)&&checkCommands(p.checks);
/** 오래된 임무는 본문 없이 온다. */
type StoredSnapshot=Exclude<MissionSnapshot,{mode:'CHECK'}> extends infer S?S extends MissionSnapshot?Omit<S,'prompt'>&{prompt?:string}:never:never;
const same=(a:unknown,b:unknown)=>canonicalJson(a)===canonicalJson(b);
const open=(row:{expired:boolean;events:{kind:any}[]})=>!row.expired&&!row.events.some(e=>missionEnds(e.kind));
/** 이 단계 뒤에 사람의 확인이 있어야 하는지. 같은 단계면 이어 가고, 다른 단계로 넘어갈 때 어느 한쪽에 승인 지점이 있거나 다음이 건별·사람·결정 단계이거나 모르는 단계면 멈춘다. */
export const waitsAfter=(nodes:readonly MethodologyNode[],now:string,next:string)=>{if(now===next)return false;const [a,b]=[now,next].map(id=>nodes.find(n=>n.nodeId===id));return !a||!b||a.approvalBoundary.length>0||b.approvalBoundary.length>0||b.mode!=='AUTO'||b.kind==='HUMAN'||b.kind==='DECISION';};
/** 이전 파일 작업 뒤에 바뀐 파일. 이전 작업이 증거를 남겼으면 끝난 뒤, 아니면 시작한 뒤에 바뀐 것이다. 비교할 기록이 없으면 null. */
export function changedSince(now:readonly {kind:string;payload:any}[],before:readonly {kind:string;payload:any}[]|undefined):{since:'FINISHED'|'STARTED';paths:string[]}|null{
 const files=now.find(e=>e.kind==='BASELINE')?.payload.files as {path:string;hash:string|null}[]|undefined,end=before?.find(e=>e.kind==='EVIDENCE')?.payload.files as {path:string;after:string|null}[]|undefined,start=before?.find(e=>e.kind==='BASELINE')?.payload.files as {path:string;hash:string|null}[]|undefined;
 const old=end?.map(f=>[f.path,f.after] as const)??start?.map(f=>[f.path,f.hash] as const);if(!files||!old)return null;const known=new Map(old);
 return{since:end?'FINISHED':'STARTED',paths:files.filter(f=>known.has(f.path)&&known.get(f.path)!==f.hash).map(f=>f.path)};
}
const readOf=(s:StoredSnapshot)=>s.mode==='READ'?s.takeover:undefined;
/** 고칠 점에 항목별 판정을 함께 적는다. */
const reasonOf=(r:{reason:string;checks:UnderstandingCheck[]|null})=>[r.reason,...(r.checks??[]).filter(c=>c.judgement!=='MATCH').map(c=>`- ${understandingItems.find(([code])=>code===c.code)![1]}: ${c.judgement==='MISMATCH'?'다름':'부족'} · ${c.reason}`)].join('\n');
/** 이해 확인(READ)과 파일 작업(WORK) 임무. 실제 실행은 등록된 PC가 한다. 서버는 PC가 보낸 기록만 상태로 보여 준다. */
export class AgentMissions{
 readonly access:AccessRepository;readonly runtime:WriterRuntimeV1;readonly confirmations:ProjectAssignmentConfirmations;readonly contexts:ProjectContexts;readonly methods:Pick<ProjectMethodologies,'readApplication'>;
 constructor(o:{access:AccessRepository;runtime:WriterRuntimeV1;confirmations:ProjectAssignmentConfirmations;contexts:ProjectContexts;methods:Pick<ProjectMethodologies,'readApplication'>}){this.access=o.access;this.runtime=o.runtime;this.confirmations=o.confirmations;this.contexts=o.contexts;this.methods=o.methods;}
 async command(token:string,csrf:string,request:ProjectCommand){
  try{return await this.access.authenticated(token,csrf,async(db,actor)=>{
   await currentProjectController(db,actor,request);if(!(agentMissionOperations as readonly string[]).includes(request.operation))throw new AuthFailure('PROJECT_OPERATION_DENIED',403);
   if(request.approvalRef!==null)throw new AuthFailure('MISSION_APPROVAL_NOT_CONNECTED',412);const policy=await authorizeMaterial(db,actor,request),previous=await projectReplay(db,actor,request);if(previous!==undefined)return previous;
   if(request.targetId!==null||request.expectedVersion!==0||request.baselineRefs.length)throw new AuthFailure('MISSION_INPUT_INVALID',422);
   switch(request.operation as typeof agentMissionOperations[number]){
    case'requestAgentMission':return recordV1(request.payload,['assignmentRef','subjectRef'])?this.#draft(db,actor,request,policy.ref):this.#request(db,actor,request,policy.ref);
    case'requestAgentWork':return this.#work(db,actor,request,policy.ref);
    case'startAgentRun':return this.#run(db,actor,request,policy.ref);
    case'reviewAgentMission':return this.#review(db,actor,request,policy.ref);
    default:return this.#control(db,actor,request,policy.ref);
   }
  });}catch(error){await recordProjectDenial(this.access,token,request.projectId,error);throw error;}
 }
 /** 확정한 임무와 지금 연결된 PC. */
 async #basis(db:PoolClient,actor:AuthenticatedIdentity,pid:string,ref:VersionRef){
  const assignment=await this.confirmations.read(db,actor,pid,ref.id,ref.version);if(!same(assignment.ref,ref))throw new AuthFailure('NOT_FOUND',404);await this.confirmations.drafts.current(db,actor,pid,assignment.snapshot.draftRef);
  const state=(await db.query('SELECT anvil.writer_authority_read($1,$2,$3,$4) AS state',[actor.authSession!.id,actor.actorId,actor.clientId,pid])).rows[0].state.head;if(state===null)throw new AuthFailure('MISSION_PC_REQUIRED',409);
  const head=readWriterHead(state),registration=await registrationRow(db,pid,head.snapshot.registrationRef.id);if(!registration.active)throw new AuthFailure(registration.revoked?'MISSION_PC_REQUIRED':'WRITER_REGISTRATION_PAUSED',409);
  const planFiles=await this.confirmations.drafts.planFiles?.(db,actor,pid,assignment.snapshot.definition)??null;return{assignment,head,registration,planFiles};
 }
 async #context(db:PoolClient,actor:AuthenticatedIdentity,pid:string,assignmentRef:VersionRef,ref:VersionRef|null){return ref===null?null:startContextBody(await this.contexts.readStartSource(db,actor,pid,ref),{contextBundleRef:ref,assignmentRef});}
 async #save(db:PoolClient,actor:AuthenticatedIdentity,request:ProjectCommand,policyRef:VersionRef,more:Record<string,unknown>,status:string,purpose:string,minutes:number=missionLimits.minutes){
  if(Buffer.byteLength(more.prompt as string)>missionLimits.promptBytes)throw new AuthFailure('MISSION_PROMPT_TOO_LARGE',422);const now=Date.now();
  const snapshot=readMissionSnapshot({schemaVersion:1,purpose:'AGENT_MISSION',missionId:randomUUID(),projectId:request.projectId,...more,requestedAt:new Date(now).toISOString(),expiresAt:new Date(now+minutes*60_000).toISOString()});
  const ref=missionRef(snapshot),receipt=await persistProjectReceipt(db,actor,request,ref,{status,expiresAt:snapshot.expiresAt},policyRef,purpose);
  await db.query('SELECT anvil.agent_mission_request($1,$2,$3,$4,$5,$6::jsonb)',[actor.authSession!.id,actor.actorId,actor.clientId,request.projectId,receipt.id,canonicalJson({ref,snapshot})]);return receipt.result;
 }
 async #request(db:PoolClient,actor:AuthenticatedIdentity,request:ProjectCommand,policyRef:VersionRef){
  const p=request.payload,pid=request.projectId;if(!recordV1(p,['assignmentRef','contextBundleRef',...(p?.takeover===true?['takeover']:[])])||!isVersionRef(p.assignmentRef)||p.contextBundleRef!==null&&!isVersionRef(p.contextBundleRef))throw new AuthFailure('MISSION_INPUT_INVALID',422);
  const {assignment,registration,planFiles}=await this.#basis(db,actor,pid,p.assignmentRef),context=await this.#context(db,actor,pid,assignment.ref,p.contextBundleRef);
  const rows=await this.#rows(db,actor,pid,assignment.ref.id),last=rows.find(m=>m.snapshot.mode==='READ'),revise=last?.review?.decision==='REVISE'?last:null,{definition}=assignment.snapshot;
  // 이어받기를 고쳐 달라고 했으면 고친 답도 이어받기다.
  const from=p.takeover===true||revise!==null&&readOf(revise.snapshot)!==undefined;if(from&&!rows.length)throw new AuthFailure('MISSION_TAKEOVER_EMPTY',409);
  const takeover=from?{targets:missionTargetsV1(definition,planFiles),record:takeoverRecord(rows,definition)}:null;
  const prompt=missionPrompt({definition,context,planFiles,...(takeover?{record:takeover.record}:{}),previous:revise?{answer:revise.events.find(e=>e.kind==='ANSWERED')!.payload.text,reason:reasonOf(revise.review!)}:null});
  return this.#save(db,actor,request,policyRef,{mode:'READ',assignmentRef:assignment.ref,contextBundleRef:p.contextBundleRef,previousRef:revise?.ref??(takeover?rows[0]!.ref:null),registrationRef:registration.ref,prompt,...(takeover?{takeover}:{})},'AGENT_MISSION_REQUESTED','READ_ONLY_AGENT_MISSION');
 }
 /** 끝난 파일 작업의 검수 초안. 읽기 전용이라 읽기 임무와 같은 권한을 쓴다. 대상이 맞는지는 DB가 마지막으로 본다. */
 async #draft(db:PoolClient,actor:AuthenticatedIdentity,request:ProjectCommand,policyRef:VersionRef){
  const p=request.payload,pid=request.projectId;if(!isVersionRef(p.assignmentRef)||!isVersionRef(p.subjectRef))throw new AuthFailure('MISSION_INPUT_INVALID',422);
  const {assignment,registration}=await this.#basis(db,actor,pid,p.assignmentRef),works=(await this.#rows(db,actor,pid,assignment.ref.id)).filter(m=>m.snapshot.mode==='WORK'),at=works.findIndex(m=>same(m.ref,p.subjectRef)),subject=works[at];if(at!==0||!subject)throw new AuthFailure('MISSION_SUPERSEDED',409);
  const answer=subject.events.find(e=>e.kind==='ANSWERED')?.payload.text as string|undefined,evidence=subject.events.find(e=>e.kind==='EVIDENCE')?.payload as WorkEvidence|undefined;if(answer===undefined)throw new AuthFailure('MISSION_NOT_ANSWERED',409);if(!evidence)throw new AuthFailure('MISSION_EVIDENCE_REQUIRED',409);
  const read=async(m:typeof subject)=>m.events.some(e=>e.kind==='CHANGES')?(await this.#changes(db,actor,pid,m.ref.id))?.files??null:null,changes=await read(subject);if(!changes)throw new AuthFailure('MISSION_DRAFT_PC_OLD',409);
  const before=works.slice(1).filter(m=>same((m.snapshot as {understandingRef?:unknown}).understandingRef,(subject.snapshot as {understandingRef?:unknown}).understandingRef));
  // 고쳐 달라고 한 것은 이해 확인을 새로 했어도 마지막 합격 뒤의 것을 모두 넣는다. 작업 지시도 그렇게 받았다.
  const done=works.findIndex(m=>m.review?.decision==='ACCEPTED'),since=works.slice(1,done<0?undefined:done),/* 이해 확인이 다른 작업은 바뀐 내용 없이 수만 알린다. */other=since.filter(m=>!before.includes(m)).length,asked=since.filter(m=>m.review?.decision==='REVISE').map(m=>reasonOf(m.review!)).reverse();
  const {definition}=assignment.snapshot,make=(earlier:WorkChanges['files'][],left:number)=>checkPrompt({definition,changes,earlier,left,/* 목록은 종류마다 최근 10개까지 온다. */more:works.length>=10,asked,evidence,answer});
  // 같은 이해 확인으로 한 이전 작업은 자리가 남는 만큼 최근 것부터 넣는다.
  const earlier:WorkChanges['files'][]=[];let size=Buffer.byteLength(make([],before.length+other))+1000;if(size-1000>missionLimits.promptBytes)throw new AuthFailure('MISSION_DRAFT_TOO_LARGE',422);
  for(const m of before){const files=await read(m);if(!files)continue;size+=Buffer.byteLength(changesText(files))+100;if(size>missionLimits.promptBytes)break;earlier.unshift(files);}
  return this.#save(db,actor,request,policyRef,{mode:'CHECK',assignmentRef:assignment.ref,contextBundleRef:null,previousRef:null,registrationRef:registration.ref,subjectRef:subject.ref,files:evidence.files.map(f=>({path:f.path,hash:f.after})),limits:{calls:missionLimits.draftCalls},prompt:make(earlier,before.length-earlier.length+other)},'AGENT_REVIEW_DRAFT_REQUESTED','READ_ONLY_REVIEW_DRAFT',missionLimits.draftMinutes);
 }
 async #changes(db:PoolClient,actor:AuthenticatedIdentity,pid:string,missionId:string):Promise<WorkChanges|null>{
  const v=(await db.query('SELECT anvil.agent_mission_changes($1,$2,$3,$4,$5) AS v',[actor.authSession!.id,actor.actorId,actor.clientId,pid,missionId])).rows[0].v;if(v!==null&&!workChanges(v))throw Error('MISSION_EVENT_INVALID');return v;
 }
 /** 이 임무(null이면 프로젝트 전체)의 검수 초안. 임무 목록에는 섞지 않는다. 파일 작업마다 최근 것 하나만 준다. */
 async #drafts(db:PoolClient,actor:AuthenticatedIdentity,pid:string,assignmentId:string|null){
  return(await db.query('SELECT anvil.agent_mission_drafts($1,$2,$3,$4,$5) AS v',[actor.authSession!.id,actor.actorId,actor.clientId,pid,assignmentId])).rows[0].v as {ref:VersionRef;subjectRef:VersionRef;requestedAt:string;expired:boolean;stopRequested:boolean;events:{kind:string;payload:any}[]}[];
 }
 async drafts(token:string,pid:string,assignmentId:string){
  if(!uuidV1(pid)||!uuidV1(assignmentId))throw new AuthFailure('INPUT_INVALID',400);
  return this.access.authenticated(token,null,async(db,actor)=>({projectId:pid,assignmentId,items:(await this.#drafts(db,actor,pid,assignmentId)).map(({events,expired,...v})=>{const last=events.at(-1),answer=last?.kind==='ANSWERED'?last.payload.text as string:null;return{...v,progress:missionProgress(events.map(e=>e.kind),expired,false,v.stopRequested),open:open({expired,events}),failure:last?.kind==='FAILED'?last.payload.code as string:null,draft:answer===null?null:draftOf(answer),answer};}),observedAt:new Date().toISOString()}));
 }
 /** 파일 작업. 사람이 통과시킨 이해 확인 그대로, 지금 활성인 쓰기 권한 안에서만 시킨다. 범위와 권한의 최종 대조는 DB가 한다. */
 async #work(db:PoolClient,actor:AuthenticatedIdentity,request:ProjectCommand,policyRef:VersionRef){
  const p=request.payload,pid=request.projectId;if(!workStep(p))throw new AuthFailure('MISSION_INPUT_INVALID',422);
  const {step,registration,leaseId}=await this.step(db,actor,pid,p),left=(await db.query('SELECT anvil.agent_work_left($1,$2,$3,$4,$5::jsonb) AS n',[actor.authSession!.id,actor.actorId,actor.clientId,pid,canonicalJson(p.understandingRef)])).rows[0].n;
  return this.#save(db,actor,request,policyRef,{mode:'WORK',...step,registrationRef:registration.ref,leaseId,auto:false,limits:{calls:Math.max(1,left)},run:null},'AGENT_WORK_REQUESTED','AGENT_WORK_MISSION');
 }
 /** 이어서 할 임무들을 한 번에 저장한다. 첫 임무는 지금 나가고, 다음부터는 앞 임무의 증거가 맞을 때 DB가 같은 내용으로 내보낸다. */
 async #run(db:PoolClient,actor:AuthenticatedIdentity,request:ProjectCommand,policyRef:VersionRef){
  const p=request.payload,pid=request.projectId;if(!recordV1(p,['steps','minutes','calls','auto'])||!missionMinutes(p.minutes)||!missionCalls(p.calls)||typeof p.auto!=='boolean'||!Array.isArray(p.steps)||!p.steps.length||p.steps.length>missionLimits.steps||!p.steps.every(workStep)||new Set(p.steps.map(s=>s.assignmentRef.id)).size!==p.steps.length)throw new AuthFailure('MISSION_INPUT_INVALID',422);
  const made:Awaited<ReturnType<AgentMissions['step']>>[]=[];for(const s of p.steps)made.push(await this.step(db,actor,pid,s));const nodes=((await this.methods.readApplication(db,actor,pid)).snapshot as {graph:{nodes:MethodologyNode[]}}|null)?.graph.nodes??[],{registration,leaseId}=made[0]!;
  const steps:RunStep[]=made.map(({step,title,nodeId},n)=>({missionId:randomUUID(),title,...step,pause:n+1<made.length&&waitsAfter(nodes,nodeId,made[n+1]!.nodeId)}));
  if(steps.some(s=>Buffer.byteLength(s.prompt)>missionLimits.promptBytes))throw new AuthFailure('MISSION_PROMPT_TOO_LARGE',422);
  const snapshot=readRunSnapshot({schemaVersion:1,purpose:'AGENT_RUN',runId:randomUUID(),projectId:pid,registrationRef:registration.ref,leaseId,minutes:p.minutes,calls:p.calls,auto:p.auto,steps,requestedAt:new Date().toISOString()}),ref=runRef(snapshot),receipt=await persistProjectReceipt(db,actor,request,ref,{status:'AGENT_RUN_STARTED'},policyRef,'AGENT_WORK_RUN');
  await db.query('SELECT anvil.agent_run_request($1,$2,$3,$4,$5,$6::jsonb)',[actor.authSession!.id,actor.actorId,actor.clientId,pid,receipt.id,canonicalJson({ref,snapshot})]);return receipt.result;
 }
 /** 임무 하나를 지금의 확정본, 통과한 이해 확인, 마지막 결과로 묶는다. */
 async step(db:PoolClient,actor:AuthenticatedIdentity,pid:string,p:{assignmentRef:VersionRef;understandingRef:VersionRef;checks:string[]}){
  const {assignment,head,registration,planFiles}=await this.#basis(db,actor,pid,p.assignmentRef),rows=await this.#rows(db,actor,pid,assignment.ref.id),last=rows.find(m=>m.snapshot.mode==='READ'),work=rows.find(m=>m.snapshot.mode==='WORK'),answered=rows.find(m=>m.snapshot.mode==='WORK'&&m.events.some(e=>e.kind==='ANSWERED')),/* 고치다 끊긴 작업이 있어도 고쳐 달라고 한 이유를 잃지 않는다. */revise=answered?.review?.decision==='REVISE'?answered:null,broken=work&&!work.events.some(e=>e.kind==='ANSWERED')?work:null;
  if(!last||!same(last.ref,p.understandingRef)||last.review?.decision!=='ACCEPTED')throw new AuthFailure('MISSION_UNDERSTANDING_REQUIRED',409);if(head.snapshot.leaseId===null)throw new AuthFailure('MISSION_WRITER_REQUIRED',409);
  const targets=missionTargetsV1(assignment.snapshot.definition,planFiles);if(!targets.length)throw new AuthFailure('MISSION_SCOPE_CONFLICT',409);
  const {contextBundleRef}=last.snapshot,prompt=workPrompt({definition:assignment.snapshot.definition,context:await this.#context(db,actor,pid,assignment.ref,contextBundleRef),understanding:last.events.find(e=>e.kind==='ANSWERED')!.payload.text,targets,checks:p.checks,interrupted:broken!==null,...(readOf(last.snapshot)?{record:readOf(last.snapshot)!.record}:{}),previous:revise?{answer:revise.events.find(e=>e.kind==='ANSWERED')!.payload.text,reason:revise.review!.reason}:null});
  return{step:{assignmentRef:assignment.ref,contextBundleRef,previousRef:(broken??revise)?.ref??null,prompt,understandingRef:last.ref,targets,checks:p.checks},title:assignment.snapshot.definition.goal as string,nodeId:assignment.snapshot.definition.taskRef.nodeId as string,registration,leaseId:head.snapshot.leaseId};
 }
 /** 중지와 도구 승인. 여기서는 사람의 결정만 저장하고, 실제로 적용됐는지는 PC가 보낸 기록으로만 안다. */
 async #control(db:PoolClient,actor:AuthenticatedIdentity,request:ProjectCommand,policyRef:VersionRef){
  const p=request.payload,stop=request.operation==='stopAgentMission';if(!recordV1(p,stop?['missionRef']:['missionRef','approvalId','decision'])||!isVersionRef(p.missionRef)||!stop&&(!uuidV1(p.approvalId)||p.decision!=='ACCEPT'&&p.decision!=='DECLINE'))throw new AuthFailure('MISSION_INPUT_INVALID',422);
  const receipt=await persistProjectReceipt(db,actor,request,p.missionRef,stop?{status:'AGENT_MISSION_STOP_REQUESTED'}:{status:'AGENT_MISSION_APPROVAL_DECIDED',approvalId:p.approvalId,decision:p.decision},policyRef,stop?'HUMAN_MISSION_STOP':'HUMAN_TOOL_APPROVAL');
  const args=[actor.authSession!.id,actor.actorId,actor.clientId,request.projectId,receipt.id,canonicalJson(p.missionRef)];
  if(stop)await db.query('SELECT anvil.agent_mission_stop($1,$2,$3,$4,$5,$6::jsonb)',args);else await db.query('SELECT anvil.agent_mission_decide($1,$2,$3,$4,$5,$6::jsonb,$7,$8)',[...args,p.approvalId,p.decision]);
  return receipt.result;
 }
 async #review(db:PoolClient,actor:AuthenticatedIdentity,request:ProjectCommand,policyRef:VersionRef){
  const p=request.payload;const checks=p?.checks??null;if(!recordV1(p,['missionRef','decision','reason',...(checks===null?[]:['checks'])])||checks!==null&&!understandingChecks(checks)||!isVersionRef(p.missionRef)||p.decision!=='ACCEPTED'&&p.decision!=='REVISE'||typeof p.reason!=='string'||!p.reason.isWellFormed()||p.reason.includes('\0')||Buffer.byteLength(p.reason)>20_000||p.decision==='REVISE'&&!p.reason.trim())throw new AuthFailure('MISSION_INPUT_INVALID',422);
  const work=(await this.#rows(db,actor,request.projectId,null)).find(m=>same(m.ref,p.missionRef))?.snapshot.mode==='WORK',receipt=await persistProjectReceipt(db,actor,request,p.missionRef,{status:'AGENT_MISSION_REVIEWED',decision:p.decision},policyRef,work?'HUMAN_WORK_REVIEW':'HUMAN_UNDERSTANDING_REVIEW');
  await db.query('SELECT anvil.agent_mission_review($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9::jsonb)',[actor.authSession!.id,actor.actorId,actor.clientId,request.projectId,receipt.id,canonicalJson(p.missionRef),p.decision,p.reason,checks&&canonicalJson(checks)]);return receipt.result;
 }
 async #rows(db:PoolClient,actor:AuthenticatedIdentity,pid:string,/** null이면 프로젝트 전체 */assignmentId:string|null){
  return(await db.query('SELECT anvil.agent_mission_read($1,$2,$3,$4,$5) AS rows',[actor.authSession!.id,actor.actorId,actor.clientId,pid,assignmentId])).rows[0].rows as {ref:VersionRef;snapshot:StoredSnapshot;expired:boolean;stopRequested:boolean;decisions:{approvalId:string;decision:'ACCEPT'|'DECLINE'}[];events:any[];review:{decision:'ACCEPTED'|'REVISE';reason:string;checks:UnderstandingCheck[]|null;reviewedAt:string}|null}[];
 }
 /** 마지막으로 시작한 실행과, 지금 파일 작업을 시작할 수 있는 임무. */
 async runs(token:string,pid:string){
  if(!uuidV1(pid))throw new AuthFailure('INPUT_INVALID',400);
  return this.access.authenticated(token,null,async(db,actor)=>{
   const {run,ready}=(await db.query('SELECT anvil.agent_run_read($1,$2,$3,$4) AS v',[actor.authSession!.id,actor.actorId,actor.clientId,pid])).rows[0].v;
   return{projectId:pid,run:run&&{...run,steps:run.steps.map(({mission,...s}:any)=>({...s,progress:mission&&missionProgress(mission.kinds,mission.expired,mission.reviewed,mission.stopRequested)}))},ready,observedAt:new Date().toISOString()};
  });
 }
 /** 임무마다 가장 최근에 시킨 일의 상태만 준다. 요청문과 답은 넣지 않는다. */
 async recent(token:string,pid:string){
  if(!uuidV1(pid))throw new AuthFailure('INPUT_INVALID',400);
  return this.access.authenticated(token,null,async(db,actor)=>{
   const seen=new Set<string>(),rows=(await this.#rows(db,actor,pid,null)).filter(r=>!seen.has(r.snapshot.assignmentRef.id)&&!!seen.add(r.snapshot.assignmentRef.id));
   const drafts=new Map((await db.query("SELECT assignment_id,version_json->'draftRef' AS draft,version_json->'definition'->>'goal' AS title FROM anvil.assignment_versions v WHERE project_id=$1 AND assignment_id=ANY($2::uuid[]) AND version=(SELECT max(version) FROM anvil.assignment_versions n WHERE n.project_id=v.project_id AND n.assignment_id=v.assignment_id)",[pid,[...seen]])).rows.map(r=>[r.assignment_id,r]));
   return{projectId:pid,items:rows.flatMap(r=>{const d=drafts.get(r.snapshot.assignmentRef.id);return d?[{title:d.title,draftRef:d.draft,mode:r.snapshot.mode,progress:missionProgress(r.events.map((e:any)=>e.kind),r.expired,r.review!==null,r.stopRequested),requestedAt:r.snapshot.requestedAt}]:[];}),observedAt:new Date().toISOString()};
  });
 }
 async list(token:string,pid:string,assignmentId:string){
  if(!uuidV1(pid)||!uuidV1(assignmentId))throw new AuthFailure('INPUT_INVALID',400);
  return this.access.authenticated(token,null,async(db,actor)=>({projectId:pid,assignmentId,busy:(await this.#rows(db,actor,pid,null)).some(r=>r.snapshot.assignmentRef.id!==assignmentId&&open(r))||(await this.#drafts(db,actor,pid,null)).some(open),items:(await this.#rows(db,actor,pid,assignmentId)).map((row,n,all)=>{
   /* 바뀐 내용은 있다는 것만 온다. */const events=row.events.map(e=>e.kind==='CHANGES'?e as MissionEvent:readMissionEvent(e)),answer=events.find(e=>e.kind==='ANSWERED');
   return{ref:row.ref,mode:row.snapshot.mode,targets:row.snapshot.mode==='WORK'?row.snapshot.targets:[],/* C4 때 만든 기록에는 없다. */checks:row.snapshot.mode==='WORK'?row.snapshot.checks??[]:[],assignmentRef:row.snapshot.assignmentRef,contextBundleRef:row.snapshot.contextBundleRef,previousRef:row.snapshot.previousRef,prompt:row.snapshot.prompt??null,auto:row.snapshot.mode==='WORK'?row.snapshot.auto??false:false,calls:row.snapshot.mode==='WORK'?row.snapshot.limits?.calls??null:null,run:row.snapshot.mode==='WORK'?row.snapshot.run??null:null,takeover:readOf(row.snapshot)?.record??null,changed:changedSince(events,all.slice(n+1).find(r=>r.snapshot.mode==='WORK'||r.events.some(e=>e.kind==='BASELINE'))?.events),requestedAt:row.snapshot.requestedAt,expiresAt:row.snapshot.expiresAt,progress:missionProgress(events.map(e=>e.kind),row.expired,row.review!==null,row.stopRequested),open:open(row),stopRequested:row.stopRequested,decisions:row.decisions,events,answer:answer?.kind==='ANSWERED'?answer.payload.text:null,understanding:answer?.kind==='ANSWERED'&&row.snapshot.mode==='READ'?understandingOf(answer.payload.text):null,review:row.review};
  }),observedAt:new Date().toISOString()}));
 }
 /** 파일 작업 하나의 바뀐 내용. 커질 수 있어 목록에 싣지 않고 사람이 펼칠 때 읽는다. */
 async changes(token:string,pid:string,missionId:string){
  if(!uuidV1(pid)||!uuidV1(missionId))throw new AuthFailure('INPUT_INVALID',400);
  return this.access.authenticated(token,null,async(db,actor)=>{
   const v=await this.#changes(db,actor,pid,missionId);if(v===null)throw new AuthFailure('NOT_FOUND',404);
   return{projectId:pid,missionId,files:v.files,observedAt:new Date().toISOString()};
  });
 }
 /** 등록된 PC의 왕복. 서명과 본문 해시가 맞을 때만 기록을 붙인다. */
 async exchange(input:unknown){
  if(!recordV1(input,['request','signature','body']))throw Error('MISSION_INPUT_INVALID');const request=readMissionExchange(input.request),body=readMissionBody(input.body),now=Date.now();
  if(request.installationId!==this.access.installationId)throw Error('WRITER_REGISTRATION_CONFLICT');
  const db=await this.access.pool.connect();let broken:Error|undefined;
  try{
   await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");
   const r=await registrationRow(db,request.projectId,request.registrationRef.id);
   const signed=(()=>{try{return missionBodyHash(body)===request.bodyHash&&Date.parse(request.issuedAt)<=now+5000&&Date.parse(request.expiresAt)>now&&verify('sha256',missionExchangeBytes(request),{key:readHostPublicKey(r.spki),dsaEncoding:'ieee-p1363'},canonicalBase64(input.signature,64));}catch{return false;}})();
   // 연결이 끝났거나 멈춘 사실은 그 PC에만 알려 준다.
   if(!signed||publicKeyFingerprint(r.spki)!==r.fingerprint)throw Error('WRITER_PROOF_INVALID');if(r.revoked)throw Error('WRITER_REGISTRATION_REVOKED');if(r.paused)throw Error('WRITER_REGISTRATION_PAUSED');if(!r.active||!same(r.ref,request.registrationRef))throw Error('WRITER_REGISTRATION_CONFLICT');
   const mission=(await db.query('SELECT anvil.agent_mission_exchange($1,$2::jsonb,$3::jsonb) AS mission',[r.ref.id,canonicalJson(body.missionRef),canonicalJson(body.events)])).rows[0].mission;
   const reply=readMissionReply({schemaVersion:1,installationId:this.access.installationId,projectId:request.projectId,runtime:this.runtime,mission,observedAt:new Date(now).toISOString()});await db.query('COMMIT');return reply;
  }catch(error){try{await db.query('ROLLBACK');}catch(e){broken=e as Error;}throw error;}finally{db.release(broken);}
 }
}
