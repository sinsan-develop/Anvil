import {randomUUID,verify} from 'node:crypto';
import type {PoolClient} from 'pg';
import {canonicalJson} from '../../../../contracts/canonical.ts';
import {isVersionRef} from '../../../../contracts/references.ts';
import type {VersionRef} from '../../../../contracts/generated-types.ts';
import {missionBodyHash,missionExchangeBytes,missionLimits,missionProgress,missionRef,readMissionBody,readMissionEvent,readMissionExchange,readMissionReply,readMissionSnapshot,understandingOf,type MissionSnapshot} from '../../../../contracts/runtime/agent-mission-v1.ts';
import {recordV1,uuidV1} from '../../../../contracts/runtime/validation-v1.ts';
import {readWriterHead} from '../../../../contracts/runtime/project-writer-authority-v1.ts';
import type {WriterRuntimeV1} from '../../../../contracts/runtime/writer-connector-v1.ts';
import {AccessRepository,AuthFailure,type AuthenticatedIdentity} from '../access/repository.ts';
import {authorizeMaterial,currentProjectController,persistProjectReceipt,projectReplay,recordProjectDenial,type ProjectCommand} from '../access/project-command.ts';
import {canonicalBase64,publicKeyFingerprint,readHostPublicKey} from '../connections/registration-proof.ts';
import type {ProjectAssignmentConfirmations} from '../assignments/project-assignment-confirmations.ts';
import type {ProjectContexts} from '../context/project-contexts.ts';
import {startContextBody} from './normal-start-context-body.ts';
import {missionPrompt} from './mission-prompt.ts';
import {registrationRow} from './writer-authority-source.ts';

export const agentMissionOperations=['requestAgentMission','reviewAgentMission'] as const;
const same=(a:unknown,b:unknown)=>canonicalJson(a)===canonicalJson(b);
/** 읽기 전용 임무. 쓰기 권한과 무관하며, 실제 실행은 등록된 PC가 한다. 서버는 PC가 보낸 기록만 상태로 보여 준다. */
export class AgentMissions{
 readonly access:AccessRepository;readonly runtime:WriterRuntimeV1;readonly confirmations:ProjectAssignmentConfirmations;readonly contexts:ProjectContexts;
 constructor(o:{access:AccessRepository;runtime:WriterRuntimeV1;confirmations:ProjectAssignmentConfirmations;contexts:ProjectContexts}){this.access=o.access;this.runtime=o.runtime;this.confirmations=o.confirmations;this.contexts=o.contexts;}
 async command(token:string,csrf:string,request:ProjectCommand){
  try{return await this.access.authenticated(token,csrf,async(db,actor)=>{
   await currentProjectController(db,actor,request);if(!(agentMissionOperations as readonly string[]).includes(request.operation))throw new AuthFailure('PROJECT_OPERATION_DENIED',403);
   if(request.approvalRef!==null)throw new AuthFailure('MISSION_APPROVAL_NOT_CONNECTED',412);const policy=await authorizeMaterial(db,actor,request),previous=await projectReplay(db,actor,request);if(previous!==undefined)return previous;
   if(request.targetId!==null||request.expectedVersion!==0||request.baselineRefs.length)throw new AuthFailure('MISSION_INPUT_INVALID',422);
   return request.operation==='requestAgentMission'?this.#request(db,actor,request,policy.ref):this.#review(db,actor,request,policy.ref);
  });}catch(error){await recordProjectDenial(this.access,token,request.projectId,error);throw error;}
 }
 async #request(db:PoolClient,actor:AuthenticatedIdentity,request:ProjectCommand,policyRef:VersionRef){
  const p=request.payload,pid=request.projectId;if(!recordV1(p,['assignmentRef','contextBundleRef'])||!isVersionRef(p.assignmentRef)||p.contextBundleRef!==null&&!isVersionRef(p.contextBundleRef))throw new AuthFailure('MISSION_INPUT_INVALID',422);
  const assignment=await this.confirmations.read(db,actor,pid,p.assignmentRef.id,p.assignmentRef.version);if(!same(assignment.ref,p.assignmentRef))throw new AuthFailure('NOT_FOUND',404);await this.confirmations.drafts.current(db,actor,pid,assignment.snapshot.draftRef);
  const head=(await db.query('SELECT anvil.writer_authority_read($1,$2,$3,$4) AS state',[actor.authSession!.id,actor.actorId,actor.clientId,pid])).rows[0].state.head;if(head===null)throw new AuthFailure('MISSION_PC_REQUIRED',409);
  const registration=await registrationRow(db,pid,readWriterHead(head).snapshot.registrationRef.id);if(!registration.active)throw new AuthFailure(registration.revoked?'MISSION_PC_REQUIRED':'WRITER_REGISTRATION_PAUSED',409);
  const context=p.contextBundleRef===null?null:startContextBody(await this.contexts.readStartSource(db,actor,pid,p.contextBundleRef),{contextBundleRef:p.contextBundleRef,assignmentRef:assignment.ref});
  const [last]=await this.#rows(db,actor,pid,assignment.ref.id),revise=last?.review?.decision==='REVISE'?last:null;
  const prompt=missionPrompt({definition:assignment.snapshot.definition,context,previous:revise?{answer:revise.events.find(e=>e.kind==='ANSWERED')!.payload.text,reason:revise.review!.reason}:null});if(Buffer.byteLength(prompt)>missionLimits.promptBytes)throw new AuthFailure('MISSION_PROMPT_TOO_LARGE',422);
  const now=Date.now(),snapshot=readMissionSnapshot({schemaVersion:1,purpose:'AGENT_MISSION',missionId:randomUUID(),projectId:pid,mode:'READ',assignmentRef:assignment.ref,contextBundleRef:p.contextBundleRef,previousRef:revise?.ref??null,registrationRef:registration.ref,prompt,requestedAt:new Date(now).toISOString(),expiresAt:new Date(now+missionLimits.minutes*60_000).toISOString()});
  const ref=missionRef(snapshot),receipt=await persistProjectReceipt(db,actor,request,ref,{status:'AGENT_MISSION_REQUESTED',expiresAt:snapshot.expiresAt},policyRef,'READ_ONLY_AGENT_MISSION');
  await db.query('SELECT anvil.agent_mission_request($1,$2,$3,$4,$5,$6::jsonb)',[actor.authSession!.id,actor.actorId,actor.clientId,pid,receipt.id,canonicalJson({ref,snapshot})]);return receipt.result;
 }
 async #review(db:PoolClient,actor:AuthenticatedIdentity,request:ProjectCommand,policyRef:VersionRef){
  const p=request.payload;if(!recordV1(p,['missionRef','decision','reason'])||!isVersionRef(p.missionRef)||p.decision!=='ACCEPTED'&&p.decision!=='REVISE'||typeof p.reason!=='string'||!p.reason.isWellFormed()||p.reason.includes('\0')||Buffer.byteLength(p.reason)>20_000||p.decision==='REVISE'&&!p.reason.trim())throw new AuthFailure('MISSION_INPUT_INVALID',422);
  const receipt=await persistProjectReceipt(db,actor,request,p.missionRef,{status:'AGENT_MISSION_REVIEWED',decision:p.decision},policyRef,'HUMAN_UNDERSTANDING_REVIEW');
  await db.query('SELECT anvil.agent_mission_review($1,$2,$3,$4,$5,$6::jsonb,$7,$8)',[actor.authSession!.id,actor.actorId,actor.clientId,request.projectId,receipt.id,canonicalJson(p.missionRef),p.decision,p.reason]);return receipt.result;
 }
 async #rows(db:PoolClient,actor:AuthenticatedIdentity,pid:string,assignmentId:string){
  return(await db.query('SELECT anvil.agent_mission_read($1,$2,$3,$4,$5) AS rows',[actor.authSession!.id,actor.actorId,actor.clientId,pid,assignmentId])).rows[0].rows as {ref:VersionRef;snapshot:Omit<MissionSnapshot,'prompt'>&{prompt?:string};expired:boolean;events:any[];review:{decision:'ACCEPTED'|'REVISE';reason:string;reviewedAt:string}|null}[];
 }
 async list(token:string,pid:string,assignmentId:string){
  if(!uuidV1(pid)||!uuidV1(assignmentId))throw new AuthFailure('INPUT_INVALID',400);
  return this.access.authenticated(token,null,async(db,actor)=>({projectId:pid,assignmentId,items:(await this.#rows(db,actor,pid,assignmentId)).map(row=>{
   const events=row.events.map(readMissionEvent),answer=events.find(e=>e.kind==='ANSWERED');
   return{ref:row.ref,assignmentRef:row.snapshot.assignmentRef,contextBundleRef:row.snapshot.contextBundleRef,previousRef:row.snapshot.previousRef,prompt:row.snapshot.prompt??null,requestedAt:row.snapshot.requestedAt,expiresAt:row.snapshot.expiresAt,progress:missionProgress(events.map(e=>e.kind),row.expired,row.review!==null),open:!row.expired&&!events.some(e=>e.kind==='ANSWERED'||e.kind==='FAILED'),events,answer:answer?.kind==='ANSWERED'?answer.payload.text:null,understanding:answer?.kind==='ANSWERED'?understandingOf(answer.payload.text):null,review:row.review};
  }),observedAt:new Date().toISOString()}));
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
