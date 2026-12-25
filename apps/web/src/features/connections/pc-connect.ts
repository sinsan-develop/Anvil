import {ApiClient,ApiError} from '../../api/client.ts';
import {connectWindowMs,sha256Hex,type ConnectRequest} from '../../../../../contracts/runtime/pc-connect-link.ts';
import {documentControl,type DocumentSession} from '../design-trace/editor-api.ts';
import {exact,iso,uuid} from '../control-handoff/api.ts';
import {validRef,type Ref} from './api.ts';
import {readCandidatePermissionPolicy} from './candidate-policy-api.ts';
import {listMethods} from '../methodology-editor/api.ts';
import {runDraftAction,writeProjectDraft} from '../project-create/api.ts';
import {listHumanRegistrations,readHumanRegistration,type TrustView} from './trust-api.ts';
import type {WriterCurrent} from './writer-authority-current-api.ts';
import {prepareBoundary,prepareRevoke,readWriterControl,sendWriterCommand,writerHeld} from './writer-control-api.ts';

type Rule=Record<string,any>;type Head=NonNullable<WriterCurrent['head']>;
/** 연결 한 번에 필요한 권한. 화면에 그대로 보여 주고 이 프로젝트에만 저장한다. */
export const connectPermissions:readonly (readonly [string,string])[]=[
 ['registerConnector','PC 등록 요청'],['confirmConnectorRegistration','PC 등록 확인'],['revokeConnector','PC 연결 해제'],
 ['saveSourceRoot','작업 폴더 등록'],['reviseSourceRoot','작업 폴더 고치기'],['revokeSourceRoot','작업 폴더 등록 취소'],
 ['establishProjectWriterBoundary','쓰기 범위 확인'],['revokeProjectWriterAuthority','쓰기 권한 회수'],['readProjectWriterAuthority','쓰기 권한 상태 보기'],
 ['requestAgentMission','읽기 전용 임무 시키기'],['reviewAgentMission','임무 답변 확인'],['requestAgentWork','파일 작업 시키기'],['startAgentRun','여러 임무 이어서 시키기'],['stopAgentMission','임무 중지'],['decideAgentMissionApproval','명령·파일 변경 허용'],
 ['requestSourceFile','작업 폴더의 파일 확인'],['linkDocumentSource','문서 소스 연결'],['proposeDocumentSourceChange','연결한 파일이 바뀌었을 때 선택'],
 ['prepareNativeBoundary','쓰기 권한 준비'],['readNativePreparationAuthority','쓰기 권한 준비 보기'],
];
export const connectFile='anvil/result.txt';
const policyMs=30*86_400_000,sessionMs=12*3_600_000,writerOperations=new Set(['establishProjectWriterBoundary','revokeProjectWriterAuthority','readProjectWriterAuthority']);
/** 이미 있는 규칙은 고치지 않고 모자란 권한만 이 기능의 규칙 하나에 담는다. 바꿀 것이 없으면 null이다. */
export function connectPolicyRules(rules:Rule[],userId:string,projectId:string,now:number):Rule[]|null{
 const ruleId='PC_CONNECT_'+userId.replaceAll('-',''),own=rules.find(r=>r.ruleId===ruleId),others=rules.filter(r=>r!==own&&r.subjectRef?.kind==='HUMAN'&&r.subjectRef.userId===userId&&Array.isArray(r.operations)&&r.targetScopes?.some((t:any)=>t.kind==='PROJECT'&&t.projectId===projectId)&&Date.parse(r.expiresAt)>now);
 const needed:string[]=[];
 for(const [operation] of connectPermissions){
  const found=others.filter(r=>r.operations.includes(operation));
  if(found.some(r=>r.disposition==='DENY'))throw new ApiError('PC_CONNECT_POLICY_DENIED',403);
  if(found.some(r=>r.disposition!=='AUTO'))throw new ApiError('PC_CONNECT_POLICY_APPROVAL',412);
  if(found.length>1&&writerOperations.has(operation))throw new ApiError('PC_CONNECT_POLICY_DUPLICATE',409);
  if(!found.length)needed.push(operation);
 }
 if(own?needed.length>0&&own.disposition==='AUTO'&&Date.parse(own.expiresAt)>now+sessionMs&&[...own.operations].sort().join()===[...needed].sort().join():!needed.length)return null;
 // 서버는 저장하는 사람의 유효한 규칙만 받는다. 이전 담당의 규칙과 끝난 규칙을 함께 보내면 저장 전체가 거절된다.
 const next=rules.filter(r=>r!==own&&r.subjectRef?.userId===userId&&Date.parse(r.expiresAt)>now);if(needed.length)next.push({ruleId,subjectRef:{kind:'HUMAN',userId},operations:needed,targetScopes:[{kind:'PROJECT',projectId}],disposition:'AUTO',limitPolicyRef:null,expiresAt:new Date(now+policyMs).toISOString()});
 if(next.length>200)throw new ApiError('PC_CONNECT_POLICY_FULL',409);return next;
}
export type ConnectStep='프로젝트 만드는 중'|'연결 중'|'이전 권한 회수 중'|'폴더 확인 중'|'연결됨';
export interface ConnectOptions{client:ApiClient;session:DocumentSession;projectId:string;request:ConnectRequest;onStep:(step:ConnectStep)=>void;active?:()=>boolean;sleep?:(ms:number)=>Promise<void>;now?:()=>number}
const pause=(ms:number)=>new Promise<void>(done=>{setTimeout(done,ms);});
/** 같은 연결 주소에서는 같은 명령 번호가 나온다. 다시 눌러도 서버가 처음 결과를 돌려주므로 등록이 두 개 생기지 않는다. */
async function commandId(projectId:string,request:ConnectRequest,name:string){const v=await sha256Hex(['anvil-pc-connect',projectId,request.codeDigest,name].join('\n'));return `${v.slice(0,8)}-${v.slice(8,12)}-5${v.slice(13,16)}-8${v.slice(17,20)}-${v.slice(20,32)}`;}
async function post(o:Pick<ConnectOptions,'client'|'session'|'projectId'>,generation:number,id:string,operation:string,payload:Record<string,unknown>,target:Ref|null=null):Promise<any>{
 const {client,session,projectId}=o,body=JSON.stringify({schemaVersion:1,projectId,commandId:id,clientId:session.clientId,controlGeneration:generation,operation,targetId:target?.id??null,expectedVersion:target?.version??0,baselineRefs:[],approvalRef:null,payload});
 let response:Response,v:any;try{response=await client.transport.call(globalThis,`/api/v1/projects/${projectId}/commands`,{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json','X-Anvil-CSRF':session.csrfToken,'Idempotency-Key':id},body});}catch{throw new ApiError('CONNECTION_LOST');}
 try{v=await response.json();}catch{throw new ApiError('RESPONSE_INVALID',response.status);}
 if(!response.ok)throw new ApiError(typeof v?.code==='string'&&/^[A-Z_]{1,64}$/.test(v.code)?v.code:'REQUEST_FAILED',response.status);
 if(v?.status!=='APPLIED'||v.commandId!==id||v.projectId!==projectId||!v.data||!exact(v,['operationId','commandId','projectId','status','targetId','version','data','evidenceRefs','warnings','serverReceivedAt'])||!iso(v.serverReceivedAt))throw new ApiError('RESPONSE_INVALID',response.status);return v.data;
}
/** 같은 공개 키를 이 프로젝트에 등록한 적이 있는지. 확인하지 못하면 처음으로 본다. */
export async function knownPc(client:ApiClient,projectId:string,request:ConnectRequest):Promise<boolean>{
 try{
  const {items}=await listHumanRegistrations(client,projectId);
  for(const hit of items.filter(v=>v.proofedAt!==null&&v.hostLabel===request.host).slice(0,5))if((await readHumanRegistration(client,projectId,hit.registrationRef.id)).expectedHostFingerprint===request.fingerprint)return true;
 }catch{/* 권한이 없거나 읽지 못하면 처음 연결하는 PC로 안내한다. */}
 return false;
}
/** 연결 주소가 만들어진 때를 기준으로 정한다. 다시 눌러도 같은 값이어야 한다. */
export const connectDeadline=(request:ConnectRequest)=>request.startedAt+connectWindowMs;
type Target=Pick<ConnectOptions,'client'|'session'|'projectId'|'request'>;
const ours=(v:TrustView,request:ConnectRequest)=>v.expectedHostFingerprint===request.fingerprint&&v.expiresAt===new Date(connectDeadline(request)).toISOString()&&v.hostLabel===request.host;
async function writer({client,projectId,session}:Target){const v=await readWriterControl(client,projectId,session);if(v.parts==='OFF')throw new ApiError('PC_CONNECT_WRITER_OFF',503);return v.current!;}
/** 쓰기 기록이 지금 속한 등록. 이 연결의 등록이 아니면 이어받을 대상이다. */
async function previous(o:Target):Promise<{view:TrustView;head:Head}|null>{
 const {head}=await writer(o);if(!head)return null;let view:TrustView;
 try{view=await readHumanRegistration(o.client,o.projectId,head.snapshot.registrationRef.id);}catch(e){
  // 이전 담당이 권한을 회수하고 연결을 해제한 뒤 넘긴 프로젝트다. 남의 등록은 볼 수 없지만 이어받을 것도 없다. 해제하지 않았다면 서버가 새 경계를 거절한다.
  if(e instanceof ApiError&&e.status===404){if(!writerHeld(head))return null;throw new ApiError('PC_CONNECT_OTHER_OWNER',409);}throw e;}
 // 이전 PC만 자기 실행자가 끝났는지 셀 수 있다. 해제하고 나면 셀 수 없으므로 무엇이든 바꾸기 전에 멈춘다.
 if(writerHeld(head)&&view.expectedHostFingerprint!==o.request.fingerprint)throw new ApiError('PC_CONNECT_PREVIOUS_PC',409);
 return{view,head};
}
/** 정책이 아직 없으면 쓰기 기록을 읽을 수 없다. 처음 연결하는 프로젝트이므로 이어받을 것도 없다. */
const unread=(e:unknown)=>e instanceof ApiError&&(e.status===403&&e.code!=='PROJECT_CONTROL_REQUIRED'||e.code==='PERMISSION_POLICY_UNCONFIGURED');
/** 이 이유들은 이 화면에서 비밀번호를 넣어도 풀리지 않는다. */
export const projectUnusable=(code:string)=>['PC_CONNECT_PREVIOUS_PC','PC_CONNECT_OTHER_OWNER'].includes(code);
/** 비밀번호를 넣기 전에, 연결할 수 없는 이유와 연결하면 끊길 다른 PC를 알려 준다. 확인하지 못한 것은 연결할 때 다시 본다. */
export async function projectState(o:Target):Promise<{problem:string|null;replaces:string|null}>{
 try{await documentControl(o.client,o.projectId,o.session);const old=await previous(o);return{problem:null,replaces:old&&old.view.state!=='REVOKED'&&old.view.expectedHostFingerprint!==o.request.fingerprint?old.view.hostLabel:null};}
 catch(e){return{problem:e instanceof ApiError&&(projectUnusable(e.code)||e.code==='PROJECT_CONTROL_REQUIRED')?e.code:null,replaces:null};}
}
/** 이름만으로 빈 프로젝트를 만든다. 방법론은 프로젝트 생성 화면이 처음 골라 두는 기본본과 같다. 같은 주소와 이름이면 다시 눌러도 하나만 생긴다. */
export async function createConnectProject(o:Pick<ConnectOptions,'client'|'session'|'request'>&{name:string}):Promise<{id:string;name:string}>{
 const {client,session,request}=o,name=o.name.trim(),common={schemaVersion:1,clientId:session.clientId};if(!name)throw new ApiError('PC_CONNECT_NAME_REQUIRED');
 const method=(await listMethods(client,{scope:'SYSTEM'})).items[0];if(!method)throw new ApiError('PC_CONNECT_METHOD_MISSING');
 const draft=await writeProjectDraft(client,null,{...common,commandId:await commandId(name,request,'draft'),expectedVersion:0,targetId:null,name,purpose:'PC 연결 화면에서 만든 프로젝트',desiredOutcome:'아직 정하지 않음',sourceMode:'EMPTY',methodologySelection:{kind:'CONFIRMED_REFERENCE',versionRef:method.ref},artifactRefs:[]},session.csrfToken);
 const made=await runDraftAction(client,{kind:'create',draftId:draft.draftId,body:{...common,commandId:await commandId(name,request,'create'),draftId:draft.draftId,draftVersion:draft.version}},session.csrfToken,session.user.id);
 if(!made)throw new ApiError('RESPONSE_INVALID');return{id:made.id,name:made.name};
}
export async function connectPc(o:ConnectOptions):Promise<TrustView>{
 const {client,session,projectId,request}=o,now=o.now??Date.now,sleep=o.sleep??pause,deadline=connectDeadline(request),expiresAt=new Date(deadline).toISOString();
 const live=()=>{if(o.active&&!o.active())throw new ApiError('PC_CONNECT_CANCELLED');};
 if(!uuid(projectId))throw new ApiError('CLIENT_PATH_INVALID');
 o.onStep('연결 중');const generation=await documentControl(client,projectId,session);
 /** 이 연결이 이미 끝까지 됐으면 그 등록을 돌려준다. */
 const finished=(old:Awaited<ReturnType<typeof previous>>)=>{if(!old||!ours(old.view,request))return null;if(old.view.state==='REVOKED')throw new ApiError('PC_CONNECT_ENDED',409);return['EMPTY_AT','RESERVED','ACTIVE'].includes(old.head.snapshot.phase)?old.view:null;};
 // 아무것도 바꾸기 전에, 이미 끝난 연결인지와 이어받을 수 있는지 먼저 본다.
 try{const v=finished(await previous(o));if(v){o.onStep('연결됨');return v;}}catch(e){if(!unread(e))throw e;}
 if(now()>=deadline)throw new ApiError('PC_CONNECT_EXPIRED',412);
 live();let policy=await readCandidatePermissionPolicy(client,projectId);const rules=connectPolicyRules(policy?.rules??[],session.user.id,projectId,now());
 if(rules){await post(o,generation,crypto.randomUUID(),'savePermissionPolicy',{rules,reason:'PC 연결에 필요한 권한',reviewRefs:[]},policy?.ref??null);policy=await readCandidatePermissionPolicy(client,projectId);}
 const old=await previous(o),done=finished(old);if(done){o.onStep('연결됨');return done;}
 // 이전 연결은 해제한 뒤에 이어받는다. 둘이 함께 쓰는 순간이 없게 한다.
 live();if(old&&!ours(old.view,request)&&old.view.state!=='REVOKED')await post(o,generation,crypto.randomUUID(),'revokeConnector',{connectorRef:old.view.connectorRef,reason:'PC를 다시 연결해 이전 연결을 해제'},old.view.connectorRef);
 live();const made=await post(o,generation,await commandId(projectId,request,'register'),'registerConnector',{kind:'HOST_TRUST_REGISTRATION',hostLabel:request.host,expectedHostFingerprint:request.fingerprint,policyRef:{...policy!.ref},expiresAt,reason:'PC 연결 화면에서 연결',connectCodeDigest:request.codeDigest}),id=made.registrationRef?.id;
 if(!uuid(id)||!validRef(made.registrationRef))throw new ApiError('RESPONSE_INVALID');
 let view=await readHumanRegistration(client,projectId,id);
 for(;view.state!=='ISSUED';view=await readHumanRegistration(client,projectId,id)){
  live();if(!ours(view,request))throw new ApiError('CONNECTOR_COMPARISON_MISMATCH',409);
  if(['REVOKED','REJECTED'].includes(view.state))throw new ApiError('PC_CONNECT_ENDED',409);
  if(view.derivedExpired||now()>=deadline)throw new ApiError(view.proofedAt?'PC_CONNECT_EXPIRED':'PC_CONNECT_NO_ANSWER',412);
  if(!view.basis.current)throw new ApiError(view.basis.reasons.includes('PROOF_ATTEMPT_LIMIT')?'CONNECTOR_COMPARISON_MISMATCH':'PC_CONNECT_BASIS_CHANGED',412);
  if(view.state==='PROVED_WAITING_CONFIRMATION'){
   // 서버가 PC에서 받은 지문이 연결 주소의 지문과 전부 같을 때만 승인한다.
   if(view.observedHostFingerprint!==request.fingerprint)throw new ApiError('CONNECTOR_COMPARISON_MISMATCH',409);
   if(!view.confirmation.allowed)throw new ApiError(view.confirmation.reasons[0]!,412);
   await post(o,generation,await commandId(projectId,request,'confirm'),'confirmConnectorRegistration',{registrationId:id,observedHostFingerprint:view.observedHostFingerprint,scopeDigest:view.scopeDigest,decision:'APPROVE',reason:'PC 연결 화면에서 확인 번호를 보고 승인함',comparison:'CHECK_NUMBER'},view.registrationRef);continue;
  }
  await sleep(1500);
 }
 if(!ours(view,request)||!view.basis.current)throw new ApiError('PC_CONNECT_BASIS_CHANGED',412);
 live();
 const folder=await post(o,generation,await commandId(projectId,request,'folder'),'saveSourceRoot',{declaration:{hostLabel:request.host,displayName:request.host+' 작업 폴더',pathHint:request.folder,reason:'PC 연결에서 고른 폴더',connectorId:view.connectorRef.id},baseRef:null,reason:'PC 연결에서 고른 폴더'});
 if(!validRef(folder.ref))throw new ApiError('RESPONSE_INVALID');
 // 남은 권한이 있으면 이 PC가 회수를 확인한 뒤 새 폴더를 확인한다. 이미 보낸 요청이 있으면 잠시 기다려 보고, 답이 없을 때만 새로 보낸다.
 const at={projectId,session,generation},sent=new Set<string>();let stage='',until=0;
 for(;;){
  live();const current=await writer(o),{head,tip}=current,mine=head?.snapshot.registrationRef.id===id,held=!!head&&writerHeld(head);
  const command=held?prepareRevoke({...at,current,...(mine?{}:{registrationRef:view.registrationRef})}):await prepareBoundary({...at,registrationRef:view.registrationRef,rootRef:folder.ref,paths:connectFile,current});
  // 다음 회차를 요청할 필요가 없으면 이 등록과 이 폴더로 이미 확인된 것이다.
  if(head&&!held&&command.payload.authorityEpoch===head.snapshot.authorityEpoch){if(head.snapshot.phase!=='UNKNOWN')break;throw new ApiError('PC_CONNECT_BOUNDARY_UNKNOWN',409);}
  const next=held?'이전 권한 회수 중':'폴더 확인 중';
  if(next!==stage){stage=next;o.onStep(next);const waiting=held?mine:tip!==null&&(!head||tip.id!==head.snapshot.currentEventRef.id);until=now()+(waiting&&!sent.has(next)?15_000:0);}
  if(now()>=until){
   if(sent.has(next))throw new ApiError(held?'PC_CONNECT_RECLAIM_WAITING':'PC_CONNECT_NO_ANSWER',412);
   await sendWriterCommand(client,projectId,session,command);sent.add(next);until=now()+90_000;continue;
  }
  await sleep(1500);
 }
 o.onStep('연결됨');return view;
}
/** 쓰기 권한이 남아 있으면 먼저 회수해야 한다. PC 등록을 끊으면 PC가 회수를 확인할 수 없다. */
export async function disconnectPc(o:Pick<ConnectOptions,'client'|'session'|'projectId'>&{registrationId:string}):Promise<void>{
 const generation=await documentControl(o.client,o.projectId,o.session),{current}=await readWriterControl(o.client,o.projectId,o.session),head=current?.head;
 if(head&&['RESERVED','ACTIVE','RECLAIM_PENDING'].includes(head.snapshot.phase))throw new ApiError('PC_DISCONNECT_WRITER_ACTIVE',409);
 const view=await readHumanRegistration(o.client,o.projectId,o.registrationId);if(view.state==='REVOKED')return;
 await post(o,generation,crypto.randomUUID(),'revokeConnector',{connectorRef:view.connectorRef,reason:'PC 연결 화면에서 해제'},view.connectorRef);
}
const messages:Record<string,string>={
 PROJECT_CONTROL_REQUIRED:'이 프로젝트의 작업 권한이 다른 브라우저에 있습니다. 작업 권한을 이 브라우저로 옮긴 뒤 다시 연결해 주세요.',
 PC_CONNECT_EXPIRED:'연결 시간이 지났습니다. PC에서 "Anvil PC 연결"을 다시 실행해 주세요.',PC_CONNECT_NO_ANSWER:'PC가 응답하지 않습니다. PC 창이 열려 있는지 확인해 주세요.',PC_CONNECT_ENDED:'이 연결은 이미 끝났습니다. PC에서 다시 실행해 주세요.',
 PC_CONNECT_PREVIOUS_PC:'다른 PC에 이 프로젝트의 쓰기 권한이 남아 있습니다. 그 PC에서 "Anvil PC 연결"을 실행해 이 프로젝트에 한 번 연결하면 회수됩니다. 그다음 이 PC를 연결해 주세요.',PC_CONNECT_OTHER_OWNER:'다른 사용자가 연결한 PC가 쓰던 프로젝트입니다. 다른 프로젝트를 고르거나 새로 만들어 주세요.',PC_CONNECT_RECLAIM_WAITING:'PC가 이전 작업이 끝났는지 확인하지 못했습니다. PC 창의 안내를 확인한 뒤 다시 눌러 주세요.',WRITER_REGISTRATION_CONFLICT:'연결하는 동안 PC 등록이 바뀌었습니다. 다시 눌러 주세요.',WRITER_CURRENT_CONFLICT:'연결하는 동안 쓰기 상태가 바뀌었습니다. 다시 눌러 주세요.',PC_CONNECT_NAME_REQUIRED:'새 프로젝트의 이름을 넣어 주세요.',PC_CONNECT_METHOD_MISSING:'새 프로젝트에 쓸 기본 방법론을 찾지 못했습니다. 프로젝트 화면에서 만들어 주세요.',PC_CONNECT_BOUNDARY_UNKNOWN:'PC가 폴더 상태를 확인하지 못했습니다. PC 창의 안내를 확인해 주세요.',
 PC_CONNECT_WRITER_OFF:'서버에서 PC 연결 기능이 꺼져 있습니다. 관리자에게 알려 주세요.',PC_CONNECT_BASIS_CHANGED:'연결하는 동안 로그인이나 권한이 바뀌었습니다. PC에서 다시 실행해 주세요.',CONNECTOR_COMPARISON_MISMATCH:'PC의 키가 달라 연결하지 않았습니다. PC에서 다시 실행해 주세요.',
 PC_CONNECT_POLICY_DENIED:'이 프로젝트의 권한 정책이 PC 연결을 막고 있습니다. 도구·환경에서 정책을 확인해 주세요.',PC_CONNECT_POLICY_APPROVAL:'이 프로젝트는 PC 연결에 별도 승인이 필요합니다. 도구·환경에서 진행해 주세요.',PC_CONNECT_POLICY_DUPLICATE:'같은 쓰기 권한 규칙이 여러 개입니다. 도구·환경에서 정책을 정리해 주세요.',PC_CONNECT_POLICY_FULL:'권한 규칙이 너무 많아 더 저장할 수 없습니다.',
 PC_DISCONNECT_WRITER_ACTIVE:'쓰기 권한이 남아 있습니다. 도구·환경에서 먼저 회수해 주세요.',REAUTHENTICATION_REQUIRED:'비밀번호 확인 시간이 지났습니다. 비밀번호를 다시 넣어 주세요.',WRITER_AUTH_REQUIRED:'비밀번호 확인 시간이 지났습니다. 비밀번호를 다시 넣어 주세요.',CONNECT_CODE_ALREADY_USED:'이 연결은 다른 프로젝트에서 이미 썼습니다. PC에서 다시 실행해 주세요.',IDEMPOTENCY_CONFLICT:'연결하는 동안 권한이 바뀌었습니다. PC에서 다시 실행해 주세요.',
};
/** 이 오류들은 같은 주소로 다시 눌러도 풀리지 않는다. PC에서 새로 시작해야 한다. */
export const connectNeedsRestart=(code:string)=>['PC_CONNECT_EXPIRED','PC_CONNECT_ENDED','PC_CONNECT_BASIS_CHANGED','CONNECTOR_COMPARISON_MISMATCH','CONNECT_CODE_ALREADY_USED','IDEMPOTENCY_CONFLICT'].includes(code);
export const connectMessage=(error:unknown)=>error instanceof ApiError?messages[error.code]??`${error.message} (${error.code})`:'요청을 처리하지 못했습니다. 다시 눌러 주세요.';
