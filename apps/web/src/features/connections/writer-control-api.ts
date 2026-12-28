import {ApiClient,ApiError} from '../../api/client.ts';
import {documentControl,type DocumentSession} from '../design-trace/editor-api.ts';
import {exact,iso,uuid,wireHash,same} from '../control-handoff/api.ts';
import {validRef,type Ref} from './api.ts';
import {readWriterCurrent,type WriterCurrent} from './writer-authority-current-api.ts';

export interface WriterControl{generation:number;parts:'ON'|'OFF';current:WriterCurrent|null}
export interface WriterCommand{schemaVersion:1;projectId:string;commandId:string;clientId:string;controlGeneration:number;operation:'establishProjectWriterBoundary'|'revokeProjectWriterAuthority';targetId:null;expectedVersion:0;baselineRefs:[];approvalRef:null;payload:Record<string,any>}
/** 부품이 꺼져 있으면 서버에 주소 자체가 없다. 프로젝트를 읽은 뒤에만 그렇게 판단해 권한 문제와 섞지 않는다. */
export async function readWriterControl(client:ApiClient,projectId:string,session:DocumentSession,active:()=>boolean=()=>true):Promise<WriterControl>{
 const generation=await documentControl(client,projectId,session);
 try{return{generation,parts:'ON',current:await readWriterCurrent(client,projectId,active)};}
 catch(e){if(e instanceof ApiError&&e.status===404&&e.code==='NOT_FOUND')return{generation,parts:'OFF',current:null};throw e;}
}
const names:Record<string,string>={UNKNOWN:'확인 안 됨',EMPTY_AT:'경계 확인됨',RESERVED:'예약됨 · PC 시작 대기',ACTIVE:'활성',RECLAIM_PENDING:'회수 중 · PC 확인 대기',RECLAIMED_AT:'회수 완료'};
export function writerStatus(current:WriterCurrent,now:number):{label:string;remaining:string|null;warning:string|null;canEstablish:boolean;canRevoke:boolean}{
 if(!current.head)return{label:'기록 없음',remaining:null,warning:null,canEstablish:true,canRevoke:false};
 const {phase,leaseId,expiresAt}=current.head.snapshot,left=Date.parse(expiresAt)-now,expired=left<=0,seconds=Math.floor(left/1000);
 const warning=phase==='UNKNOWN'?'상태를 확인할 수 없습니다. 새 쓰기를 막습니다.':!expired||phase==='RECLAIMED_AT'?null:phase==='EMPTY_AT'?'경계 확인 기한이 지났습니다. 다시 확인해 주세요.':phase==='RECLAIM_PENDING'?'PC가 기한 안에 회수를 확인하지 못했습니다. PC 연결 프로그램을 확인하고 다시 회수를 요청해 주세요.':'기한이 지났습니다. 실행이 끝났다는 뜻이 아닙니다. 회수를 요청해 주세요.';
 return{label:names[phase]!,remaining:expired?'지남':`${Math.floor(seconds/60)}분 ${seconds%60}초`,warning,canEstablish:expired&&['EMPTY_AT','RECLAIMED_AT'].includes(phase),canRevoke:leaseId!==null&&['RESERVED','ACTIVE','RECLAIM_PENDING','UNKNOWN'].includes(phase)};
}
/** 쓰기 권한이 남아 있는지. 서버와 같은 규칙이다. 남아 있으면 회수하기 전에는 다른 연결이 이어받지 못한다. */
export const writerHeld=({snapshot:s}:NonNullable<WriterCurrent['head']>):boolean=>!(s.phase==='EMPTY_AT'||s.phase==='RECLAIMED_AT'||s.phase==='UNKNOWN'&&s.leaseId===null);
const command=(o:{projectId:string;session:DocumentSession;generation:number},operation:WriterCommand['operation'],payload:Record<string,unknown>):WriterCommand=>({schemaVersion:1,projectId:o.projectId,commandId:crypto.randomUUID(),clientId:o.session.clientId,controlGeneration:o.generation,operation,targetId:null,expectedVersion:0,baselineRefs:[],approvalRef:null,payload});
const badPath=(v:string)=>v!==v.normalize('NFC')||/[\x00-\x1f\x7f\\:%?*"<>|]/.test(v)||v.split('/').some(s=>!s||s.length>255||s==='.'||s==='..'||/[. ]$/.test(s));
/** 폴더 선언을 그대로 범위의 근거로 쓴다. 실제 폴더를 읽어 확인했다는 뜻이 아니다. 등록이나 폴더가 이전과 다르면 다음 회차로 요청한다. */
export async function prepareBoundary(o:{projectId:string;session:DocumentSession;generation:number;registrationRef:Ref;rootRef:Ref;paths:string;current:WriterCurrent}):Promise<WriterCommand>{
 const paths=o.paths.split('\n').map(v=>v.trim()).filter(Boolean),head=o.current.head;
 if(!paths.length||paths.length>200||new Set(paths.map(v=>v.toUpperCase())).size!==paths.length||paths.some(badPath))throw new ApiError('WRITER_PATH_INVALID',422);
 const root=o.rootRef,sourceScopes=[{sourceRootRef:{...root},mappingRef:null,observationRef:{...root},baselineRef:{...root},targets:paths.map(relativePath=>({relativePath,kind:'FILE',access:'WRITE',recursive:false}))}];
 const changed=head!==null&&(!same(head.snapshot.registrationRef,o.registrationRef)||await wireHash(sourceScopes)!==head.snapshot.scopeHash);
 if(changed&&writerHeld(head))throw new ApiError('WRITER_CURRENT_CONFLICT',409);
 return command(o,'establishProjectWriterBoundary',{authorityEpoch:(head?.snapshot.authorityEpoch??1)+(changed?1:0),registrationRef:{...o.registrationRef},sourceScopes,expectedHeadRef:head?{...head.ref}:null});
}
/** 이전 등록이 해제된 뒤 같은 PC의 새 등록으로 회수할 때만 registrationRef를 넣는다. */
export function prepareRevoke(o:{projectId:string;session:DocumentSession;generation:number;current:WriterCurrent;registrationRef?:Ref}):WriterCommand{
 const head=o.current.head;if(!head||!writerStatus(o.current,Date.now()).canRevoke)throw new ApiError('WRITER_CURRENT_CONFLICT',409);
 return command(o,'revokeProjectWriterAuthority',{expectedHeadRef:{...head.ref},leaseId:head.snapshot.leaseId,...(o.registrationRef?{registrationRef:{...o.registrationRef}}:{})});
}
/** 같은 명령을 다시 보내면 서버가 처음 결과를 돌려준다. 결과를 모를 때는 새 명령을 만들지 말고 이것을 다시 보낸다. */
export async function sendWriterCommand(client:ApiClient,projectId:string,session:DocumentSession,c:WriterCommand):Promise<void>{
 if(!uuid(projectId)||c.projectId!==projectId||c.clientId!==session.clientId)throw new ApiError('WRITER_CURRENT_CONTEXT_CHANGED',412);
 const path=`/api/v1/projects/${projectId}/`+(c.operation==='establishProjectWriterBoundary'?'writer-boundaries/establish':`writer-authorities/${c.payload.leaseId}/revoke`);
 let response:Response,v:any;try{response=await client.transport.call(globalThis,path,{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json','X-Anvil-CSRF':session.csrfToken},body:JSON.stringify(c)});}catch{throw new ApiError('CONNECTION_LOST');}
 try{v=await response.json();}catch{throw new ApiError('RESPONSE_INVALID',response.status);}
 if(!response.ok)throw new ApiError(typeof v?.code==='string'&&/^[A-Z_]{1,64}$/.test(v.code)?v.code:'REQUEST_FAILED',response.status);
 if(!exact(v,['operationId','commandId','projectId','status','targetId','version','data','evidenceRefs','warnings','serverReceivedAt'])||v.status!=='APPLIED'||v.commandId!==c.commandId||v.projectId!==projectId||!iso(v.serverReceivedAt))throw new ApiError('RESPONSE_INVALID',response.status);
}
/** 일회 코드는 명령에 넣지 않는다. 실행한 뒤 PC 창이 물어볼 때 입력한다. */
export const connectorCommand=(origin:string,projectId:string,registrationId:string)=>`node apps/connector/runtime/connector.ts 등록 --server ${origin} --ca "<서버 인증 파일>" --project ${projectId} --registration ${registrationId}`;
export const pickable=(v:{registrationRef:Ref;state:string;revokedAt:string|null})=>v.state==='ISSUED'&&v.revokedAt===null&&validRef(v.registrationRef);
