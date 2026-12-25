import {ApiClient,ApiError} from '../../api/client.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';

export interface BackupRef{id:string;version:1;contentHash:string}
export interface BackupItem{ref:BackupRef;createdAt:string;bytes:number;rows:number;files:number;documents:number;skippedFiles:number;checkedLinks:number;available:boolean}
export interface BackupList{projectId:string;configured:boolean;items:BackupItem[]}
export interface BackupChange{table:string;added:number;gone:number}
export interface BackupCheck{ref:BackupRef;checkedAt:string;documentList:{id:string;title:string;version:number;readable:boolean}[];excluded:{name:string;reason:string}[];skipped:{artifactId:string;reason:string}[];changes:BackupChange[]}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,count=(v:unknown)=>Number.isSafeInteger(v)&&(v as number)>=0;
const validRef=(v:any):v is BackupRef=>v?.version===1&&uuid.test(v.id)&&/^[0-9a-f]{64}$/.test(v.contentHash),base=(pid:string)=>{if(!uuid.test(pid))throw new ApiError('CLIENT_PATH_INVALID');return`/api/v1/projects/${pid}/full-backups`;};
const validItem=(v:any)=>validRef(v?.ref)&&Number.isFinite(Date.parse(v.createdAt))&&[v.bytes,v.rows,v.files,v.documents,v.skippedFiles,v.checkedLinks].every(count)&&typeof v.available==='boolean';
/** 한 번 누를 때 명령 하나. 답을 받지 못하면 이 명령을 그대로 다시 보낸다. */
export const prepareBackup=(projectId:string,session:DocumentSession,controlGeneration:number)=>Object.freeze({schemaVersion:1,projectId,commandId:crypto.randomUUID(),clientId:session.clientId,controlGeneration,operation:'createProjectBackup',targetId:null,expectedVersion:0,baselineRefs:[],approvalRef:null,payload:{}});
export type BackupCommand=ReturnType<typeof prepareBackup>;
export async function createBackup(client:ApiClient,session:DocumentSession,command:BackupCommand):Promise<BackupRef>{
 let response:Response,v:any;try{response=await client.transport.call(globalThis,base(command.projectId),{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json','X-Anvil-CSRF':session.csrfToken,'Idempotency-Key':command.commandId},body:JSON.stringify(command)});v=await response.json();}catch{throw new ApiError('CONNECTION_LOST');}
 if(!response.ok)throw new ApiError(typeof v?.code==='string'&&/^[A-Z_]{1,64}$/.test(v.code)?v.code:'REQUEST_FAILED',response.status);
 if(v?.status!=='APPLIED'||v.commandId!==command.commandId||v.projectId!==command.projectId||v.data?.status!=='BACKUP_VERIFIED'||!validRef(v.data.ref))throw new ApiError('RESPONSE_INVALID');return v.data.ref;
}
export async function readBackups(client:ApiClient,projectId:string):Promise<BackupList>{const v=await client.get<BackupList>(base(projectId));if(v?.projectId!==projectId||typeof v.configured!=='boolean'||!Array.isArray(v.items)||!v.items.every(validItem))throw new ApiError('RESPONSE_INVALID');return v;}
export async function checkSavedBackup(client:ApiClient,projectId:string,ref:BackupRef):Promise<BackupCheck>{const v=await client.get<BackupCheck>(`${base(projectId)}/${ref.id}`);if(!validRef(v?.ref)||v.ref.id!==ref.id||v.ref.contentHash!==ref.contentHash||![v.documentList,v.excluded,v.skipped,v.changes].every(Array.isArray))throw new ApiError('RESPONSE_INVALID');return v;}
export const backupHref=(projectId:string,ref:BackupRef)=>`${base(projectId)}/${ref.id}/file`;
export const sizeText=(bytes:number)=>bytes<1024*1024?`${Math.max(1,Math.round(bytes/1024))}KB`:`${(bytes/1024/1024).toFixed(1)}MB`;

const groups:readonly (readonly [RegExp,string|null])[]=[
 [/^(commands|audit_events|authorization_receipts|notifications|notification_reads|users|project_membership_versions)$/,null],[/^agent_/,'임무'],[/^(document|artifacts|design_|screen_|trace_|form_)/,'문서'],[/^source_/,'작업 폴더와 파일 확인'],[/^conversation/,'대화'],[/^(knowledge|constitution|project_constitutions)/,'지식'],[/^(work_plan|plan_)/,'작업계획'],[/^assignment/,'임무 준비'],[/^(baseline|project_baselines)/,'기준'],[/methodolog/,'방법론'],[/^(approval|content_reviews)/,'검토와 승인'],[/^control_/,'작업 권한 인계'],[/^permission_/,'권한'],[/^projects$/,'프로젝트 정보'],
];
/** 사람이 아는 묶음 이름만 돌려준다. 조작할 때마다 저절로 쌓이는 기록은 차이로 세지 않는다. */
export function changeSummary(changes:readonly BackupChange[]):string[]{const found=new Set<string>();for(const c of changes){const hit=groups.find(([test])=>test.test(c.table));if(hit?.[1]===null)continue;found.add(hit?.[1]??'그 밖의 기록');}return[...found];}
const messages:Record<string,string>={
 PROJECT_CONTROL_REQUIRED:'이 기기에 작업 권한이 없습니다. "작업 권한 인계" 화면에서 이어받은 뒤 다시 만드세요.',PROJECT_WRITE_DENIED:'프로젝트 소유자만 백업을 만들 수 있습니다.',NOT_FOUND:'프로젝트 소유자만 백업을 볼 수 있습니다.',CONTROL_GENERATION_CONFLICT:'작업 권한이 바뀌었습니다. 화면을 새로 고친 뒤 다시 만드세요.',REAUTHENTICATION_REQUIRED:'비밀번호 확인 시간이 지났습니다. 비밀번호를 다시 입력하세요.',AUTH_RATE_LIMITED:'비밀번호 확인을 너무 많이 시도했습니다. 잠시 뒤 다시 시도하세요.',
 BACKUP_STORAGE_UNCONFIGURED:'서버에 백업을 보관할 폴더가 정해지지 않았습니다. 관리자가 보관 폴더를 설정해야 합니다.',BACKUP_STORAGE_FULL:'서버에 남은 공간이 없습니다. 백업을 만들지 않았습니다.',BACKUP_TOO_LARGE:'한 번에 백업할 수 있는 크기를 넘었습니다. 백업을 만들지 않았습니다.',BACKUP_ORIGINAL_UNREADABLE:'보관된 원본 중 읽을 수 없는 것이 있어 백업을 만들지 않았습니다. 관리자에게 알려 주세요.',BACKUP_FILE_MISSING:'보관된 백업 파일을 찾을 수 없습니다. 새로 만드세요.',
 CONNECTION_LOST:'서버의 답을 받지 못했습니다. "결과 확인"을 누르면 같은 요청으로 확인합니다. 백업이 두 번 만들어지지 않습니다.',
};
export const backupMessage=(cause:unknown):string=>{const code=cause instanceof ApiError?cause.code:'RESPONSE_INVALID';return messages[code]??(/^BACKUP_(MANIFEST|TABLE|ORIGINAL|LINK|DOCUMENT|FILE|UNLISTED|OTHER)/.test(code)?`백업 파일이 손상됐습니다. 이 백업은 쓰지 말고 새로 만드세요. (${code})`:`처리하지 못했습니다. (${code})`);};
