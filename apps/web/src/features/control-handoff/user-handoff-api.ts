import {ApiClient,ApiError} from '../../api/client.ts';
import {ControlApi,exact,uuid,type ControlRef,type ControlSession,type ControlRequestReadResult} from './api.ts';
import type {ProtectedHandoffSummary} from '../../../../server/modules/control-handoff/control-handoff-protected-summary.ts';
import {selfRequestCommand} from './state.ts';

export type HandoffPerson={userId:string;displayName:string;participation:'OWNER'|'HANDOFF_ELIGIBLE'};
/** HOLDER는 지금 담당, NEXT는 이어받을 수 있는 다른 사용자, NONE은 이 화면으로 할 일이 없는 경우다. */
export type HandoffView={role:'HOLDER'|'NEXT'|'NONE';holderId:string|null;people:HandoffPerson[];request:ControlRequestReadResult|null;summary:ProtectedHandoffSummary|null};

export async function readHandoffPeople(client:ApiClient,projectId:string):Promise<HandoffPerson[]>{
 if(!uuid(projectId))throw new ApiError('CLIENT_PATH_INVALID');const v=await client.get<unknown>(`/api/v1/projects/${projectId}/control/people`);
 if(!exact(v,['projectId','people'])||v.projectId!==projectId||!Array.isArray(v.people)||v.people.some(p=>!exact(p,['userId','displayName','participation'])||!uuid(p.userId)||typeof p.displayName!=='string'||!p.displayName.trim()||!['OWNER','HANDOFF_ELIGIBLE'].includes(String(p.participation))))throw new ApiError('RESPONSE_INVALID');
 return v.people as HandoffPerson[];
}
export const personName=(people:HandoffPerson[],userId:string)=>people.find(p=>p.userId===userId)?.displayName??'이름을 확인하지 못한 사용자';
/** 지금 유효한 요청 하나와 그 확인 결과까지 한 번에 읽는다. */
export async function readHandoff(client:ApiClient,session:ControlSession,projectId:string,now:()=>number=Date.now):Promise<HandoffView>{
 const api=new ControlApi(client.transport,session,projectId),none={role:'NONE' as const,holderId:null,people:[],request:null,summary:null};
 // 조회자는 서버가 거절한다. 이 화면으로 할 일이 없는 것과 같다.
 const state=await api.state().catch(e=>{if(e instanceof ApiError&&e.status===403)return null;throw e;}),basis=state?.control.basis;
 if(!state||!basis||state.control.state!=='HELD'&&(state.control.state!=='OTHER_CLIENT'||basis.actorId===session.user.id))return none;
 const role=state.control.state==='HELD'?'HOLDER' as const:'NEXT' as const,people=await readHandoffPeople(client,projectId),list=await api.list(role==='HOLDER'?'CONTROLLER':'OWN');
 let request:ControlRequestReadResult|null=null,summary:ProtectedHandoffSummary|null=null;
 for(const item of list.items){if(item.current.expired||item.current.baseControlState!=='MATCHED')continue;const v=await api.request(item.requestRef);if(role==='HOLDER'||v.snapshot.targetClientRef.clientId===session.clientId){request=v;break;}}
 if(request){const head=await api.protectedHead(request.requestRef);if(head.head.state==='AVAILABLE'){const v=await api.protectedSummary(request.requestRef,head.head.summaryRef as ControlRef);if(Date.parse(v.snapshot.validUntil)>now())summary=v;}}
 return{role,holderId:basis.actorId,people,request,summary};
}
/** 이어받기를 요청한다. 요청만으로는 권한이 옮겨지지 않는다. */
export async function askHandoff(client:ApiClient,session:ControlSession,projectId:string,reason:string):Promise<void>{
 const api=new ControlApi(client.transport,session,projectId),state=await api.state();
 await api.send(selfRequestCommand(session,projectId,state,reason,new Date(Date.parse(state.observedAt)+30*60_000).toISOString()));
}
/** 지금 담당이 넘겨도 되는 상태인지 서버가 확인하게 한다. 확인되면 상대방이 수락할 수 있다. */
export const offerHandoff=(client:ApiClient,session:ControlSession,projectId:string,requestRef:ControlRef)=>new ControlApi(client.transport,session,projectId).prepareProtected({schemaVersion:1,operation:'prepareControlHandoff',commandId:crypto.randomUUID(),projectId,clientId:session.clientId,payload:{requestRef:{...requestRef}}});
/** 확인된 요약 그대로 수락한다. 그 사이 상태가 바뀌었으면 서버가 거절한다. */
export async function takeHandoff(client:ApiClient,session:ControlSession,projectId:string,summary:ProtectedHandoffSummary):Promise<void>{
 await new ControlApi(client.transport,session,projectId).accept({schemaVersion:1,operation:'acceptControl',commandId:crypto.randomUUID(),projectId,clientId:session.clientId,payload:{requestRef:{...summary.snapshot.requestRef},summaryVersion:summary.ref.version,reason:'화면에서 확인하고 이어받음'}},summary);
}
const reasons:Record<string,string>={
 WRITER_AUTHORITY_ACTIVE:'PC에 쓰기 권한이 남아 있습니다. 도구·환경에서 회수해 주세요.',
 PC_CONNECTED:'내 PC가 아직 연결돼 있습니다. 도구·환경에서 연결을 해제해 주세요. 해제하지 않으면 다음 담당이 자기 PC를 연결할 수 없습니다.',
 AGENT_MISSION_OPEN:'진행 중인 Agent 임무가 있습니다. 끝나거나 중지한 뒤 넘겨 주세요.',
};
/** 아직 넘길 수 없는 이유. 아는 이유가 없으면 확인하지 못했다고만 알린다. */
export const handoffProblems=(summary:ProtectedHandoffSummary):string[]=>{if(summary.snapshot.transferState==='READY')return[];const found=Object.keys(reasons).filter(code=>summary.snapshot.gaps.includes(code)).map(code=>reasons[code]!);return found.length?found:['넘겨도 되는 상태인지 확인하지 못했습니다. 잠시 뒤 다시 눌러 주세요.'];};
