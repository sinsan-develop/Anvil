import {ApiClient,ApiError} from '../../api/client.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';
import type {PlanRef} from '../design-trace/work-plan-api.ts';
import type {ContextPreparationPage} from '../workspace/context-api.ts';

/** 서버의 답 형식과 같은 순서로 보여 준다. */
export const understandingRows=[['purpose','목적과 이유'],['baseline','기준과 범위'],['decisions','결정과 이유'],['currentPosition','지금 상태'],['gaps','부족한 점'],['nextAction','다음 할 일']] as const;
export interface MissionItem{ref:PlanRef;assignmentRef:PlanRef;contextBundleRef:PlanRef|null;previousRef:PlanRef|null;prompt:string|null;requestedAt:string;expiresAt:string;progress:string;open:boolean;events:{sequence:number;eventId:string;kind:string;at:string;payload:any}[];answer:string|null;understanding:Record<typeof understandingRows[number][0],string>|null;review:{decision:'ACCEPTED'|'REVISE';reason:string;reviewedAt:string}|null}
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const exact=(v:any,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join()===[...keys].sort().join();
const reference=(v:any)=>exact(v,['id','version','contentHash'])&&uuid(v.id)&&Number.isSafeInteger(v.version)&&/^[0-9a-f]{64}$/.test(v.contentHash),optional=(v:any)=>v===null||reference(v),time=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v)),text=(v:unknown)=>v===null||typeof v==='string';
const same=(a:PlanRef,b:PlanRef)=>a.id===b.id&&a.version===b.version&&a.contentHash===b.contentHash;
function valid(v:any,assignment:PlanRef):v is MissionItem{
 return exact(v,['ref','assignmentRef','contextBundleRef','previousRef','prompt','requestedAt','expiresAt','progress','open','events','answer','understanding','review'])&&reference(v.ref)&&reference(v.assignmentRef)&&same(v.assignmentRef,assignment)&&optional(v.contextBundleRef)&&optional(v.previousRef)&&text(v.prompt)&&text(v.answer)&&time(v.requestedAt)&&time(v.expiresAt)&&typeof v.progress==='string'&&typeof v.open==='boolean'
  &&Array.isArray(v.events)&&v.events.every((e:any)=>exact(e,['sequence','eventId','kind','at','payload'])&&typeof e.kind==='string'&&time(e.at)&&!!e.payload)&&(v.understanding===null||exact(v.understanding,understandingRows.map(r=>r[0]))&&Object.values(v.understanding).every(x=>typeof x==='string'))
  &&(v.review===null||exact(v.review,['decision','reason','reviewedAt'])&&['ACCEPTED','REVISE'].includes(v.review.decision)&&typeof v.review.reason==='string'&&time(v.review.reviewedAt));
}
/** 최근 임무부터. 다른 버전의 임무 기록은 섞지 않는다. */
export async function readMissions(client:ApiClient,projectId:string,assignment:PlanRef):Promise<MissionItem[]>{
 const v=await client.get<any>(`/api/v1/projects/${projectId}/agent-missions?assignmentId=${assignment.id}`);
 if(!exact(v,['projectId','assignmentId','items','observedAt'])||v.projectId!==projectId||v.assignmentId!==assignment.id||!Array.isArray(v.items)||!v.items.every((i:any)=>valid(i,assignment)))throw new ApiError('RESPONSE_INVALID');return v.items;
}
export interface MissionCommand{schemaVersion:1;projectId:string;commandId:string;clientId:string;controlGeneration:number;operation:'requestAgentMission'|'reviewAgentMission';targetId:null;expectedVersion:0;baselineRefs:[];approvalRef:null;payload:Record<string,unknown>}
export interface MissionWrite{client:ApiClient;session:DocumentSession;projectId:string;/** 지금의 작업 권한 번호 */control:()=>Promise<number>;/** 결과를 모르는 이전 요청. 같은 내용을 그대로 다시 보낸다. */command:MissionCommand|null}
async function send(o:MissionWrite,operation:MissionCommand['operation'],payload:Record<string,unknown>):Promise<any>{
 const command:MissionCommand=o.command??{schemaVersion:1,projectId:o.projectId,commandId:crypto.randomUUID(),clientId:o.session.clientId,controlGeneration:await o.control(),operation,targetId:null,expectedVersion:0,baselineRefs:[],approvalRef:null,payload};
 const unknown=(code:string,status?:number)=>Object.assign(new ApiError(code,status),{command});let response:Response,v:any;
 try{response=await o.client.transport.call(globalThis,`/api/v1/projects/${o.projectId}/agent-missions`,{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json','X-Anvil-CSRF':o.session.csrfToken,'Idempotency-Key':command.commandId},body:JSON.stringify(command)});}catch{throw unknown('CONNECTION_LOST');}
 try{v=await response.json();}catch{throw unknown('RESPONSE_INVALID',response.status);}
 if(!response.ok){const code=typeof v?.code==='string'&&/^[A-Z_]{1,64}$/.test(v.code)?v.code:'REQUEST_FAILED';throw response.status>=500?unknown(code,response.status):new ApiError(code,response.status);}
 if(v?.status!=='APPLIED'||v.commandId!==command.commandId||v.projectId!==o.projectId||!reference(v.data?.ref))throw unknown('RESPONSE_INVALID',response.status);return v.data;
}
export const requestMission=async(o:MissionWrite,assignmentRef:PlanRef,contextBundleRef:PlanRef|null):Promise<PlanRef>=>(await send(o,'requestAgentMission',{assignmentRef,contextBundleRef})).ref;
export const reviewMission=async(o:MissionWrite,missionRef:PlanRef,decision:'ACCEPTED'|'REVISE',reason:string):Promise<PlanRef>=>(await send(o,'reviewAgentMission',{missionRef,decision,reason})).ref;
export const usableContext=(items:ContextPreparationPage['items']):PlanRef|null=>items.find(v=>!v.missingRequired.length&&!v.excluded.length&&v.currentCheck.state==='MATCHED_METADATA')?.ref??null;

const noPermission='이 프로젝트에는 임무를 시키는 권한이 없습니다. PC 연결을 해제하고 "Anvil PC 연결"로 다시 연결하면 함께 허용됩니다.';
const messages:Record<string,string>={
 MISSION_PC_REQUIRED:'연결된 PC가 없습니다. PC에서 "Anvil PC 연결"을 실행해 주세요.',WRITER_REGISTRATION_PAUSED:'권한 설정 때문에 PC 연결이 잠시 멈춰 있습니다.',MISSION_ALREADY_OPEN:'이 PC가 아직 다른 임무를 하고 있습니다. 끝난 뒤 다시 시켜 주세요.',MISSION_PROMPT_TOO_LARGE:'임무와 맥락 자료가 너무 큽니다. 맥락 자료를 줄여 주세요.',
 PROJECT_OPERATION_DENIED:noPermission,PERMISSION_POLICY_UNCONFIGURED:noPermission,PROJECT_CONTROL_REQUIRED:'다른 브라우저가 작업 권한을 가지고 있습니다. 작업 권한을 옮긴 뒤 다시 시켜 주세요.',MISSION_ALREADY_REVIEWED:'이미 확인한 답입니다.',CONNECTION_LOST:'서버의 답을 받지 못했습니다. 다시 누르면 같은 요청을 이어 갑니다.',
 CHATGPT_SIGN_IN_REQUIRED:'ChatGPT 로그인이 끝났습니다. 다시 시키면 PC에 로그인 화면이 열립니다.',CHATGPT_SIGN_IN_TIMEOUT:'ChatGPT 로그인을 기다리다 끝났습니다. 다시 시키면 PC에 로그인 화면이 열립니다.',TOKEN_STORAGE_NOT_ALLOWED:'이 PC에서는 Codex가 폴더 밖을 읽는 것을 막지 못해 로그인을 보관하지 않았습니다.',
 AGENT_USAGE_LIMIT_EXCEEDED:'ChatGPT 사용 한도에 닿았습니다. 한도가 풀린 뒤 다시 시켜 주세요.',CONNECTOR_STOPPED:'하던 중에 PC의 연결 프로그램을 끝냈습니다.',RESULT_UNKNOWN:'하던 중에 PC의 연결 프로그램이 꺼져 결과를 알 수 없습니다.',
};
export const missionMessage=(code:string):string=>messages[code]??`처리하지 못했습니다 (${code})`;
