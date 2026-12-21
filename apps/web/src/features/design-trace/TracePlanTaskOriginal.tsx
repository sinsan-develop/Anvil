import { Help } from '../../shell/Help.ts';
import {useEffect,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import type {TraceRef} from './trace-api.ts';
import type {DesignAnchorContext,DesignAnchorSelection} from './design-anchor.ts';
import {traceAnchorSelection} from './trace-anchor-selection.ts';
import {readTracePlanTask,type TracePlanTaskView} from './trace-plan-task-api.ts';
import {StoredPlanTaskList} from './StoredPlanTasks.tsx';
import {TraceScreenLink} from './TraceScreenLink.tsx';
import type {ScreenRegion} from './design-index-api.ts';
import type {PlanRef} from './work-plan-api.ts';
import {workspaceTaskHref} from '../../shell/routes.ts';
export function TracePlanTaskOriginal({client,projectId,target,context,onClose,onAnchorSelect,onScreenOpen,onUnavailable,scopeCurrent}:{client:ApiClient;projectId:string;target:TraceRef;context:DesignAnchorContext|null;onClose:()=>void;onAnchorSelect?:(selection:DesignAnchorSelection|null)=>void;onScreenOpen?:(source:PlanRef,region:ScreenRegion)=>void;onUnavailable:(error:ApiError)=>void;scopeCurrent:()=>boolean}){
 const [value,setValue]=useState<TracePlanTaskView|null>(null),[error,setError]=useState<ApiError|null>(null);
 const {id,version,contentHash}=target.versionRef,code=target.localCode;
 useEffect(()=>{let active=true;const current=()=>active&&scopeCurrent();readTracePlanTask(client,projectId,target,current).then(v=>{if(current()&&v)setValue(v);}).catch(cause=>{if(!current())return;const e=cause instanceof ApiError?cause:new ApiError('TRACE_PLAN_TASK_UNVERIFIED');setValue(null);setError(e);if([401,403,404].includes(e.status))onUnavailable(e);});return()=>{active=false;};},[client,projectId,id,version,contentHash,code]);
 return <section className="status-card" aria-label="연결 계획 업무 원문"><h4>{code} 연결 계획 업무 원문</h4><button onClick={onClose}>계획 업무 원문 닫기</button><p className="meta">고정 계획 v{version} · 현재 실행·완료·시험 합격은 미확인 · 편집·명령 전송 없음</p><p className="meta">계획 {id} · SHA256 {contentHash}</p>
 {error?<p role="alert">{error.code} · 계획 업무 원문으로 채택하지 않았습니다.</p>:value?<><p className="meta">문서 {value.documentRef.id} v{value.documentRef.version} · SHA256 {value.documentRef.contentHash}</p><StoredPlanTaskList tasks={[value.task]}/><a href={workspaceTaskHref(projectId,value.planRef,value.task.taskCode)}>선택 업무로 임무 준비 화면 열기</a><Help showLabel>고정 버전·업무만 전달합니다. 단계를 선택하고 원문을 다시 확인한 뒤 별도로 초안을 준비하며 저장·확정·Agent 실행하지 않습니다.</Help><h4>원문 참조</h4><ul>{[...value.task.designRefs,...value.task.screenRefs].map((r,index)=>{const selection=context?traceAnchorSelection(context,r):null,sameDesign=context&&context.projectId===projectId&&context.documentRef.id===value.designRef.id&&context.documentRef.version===value.designRef.version&&context.documentRef.contentHash===value.designRef.contentHash;return <li key={index}>{r.localCode} · {r.kind} · v{r.versionRef.version} · {r.anchor}<p className="meta">{r.versionRef.id} · SHA256 {r.versionRef.contentHash}</p>{selection&&onAnchorSelect?<button onClick={()=>onAnchorSelect(selection)}>{r.localCode} 원 설계 위치 보기</button>:r.kind==='SCREEN_REGION'&&sameDesign&&onScreenOpen?<TraceScreenLink key={JSON.stringify([projectId,value.designRef,r])} client={client} projectId={projectId} sourceRef={value.designRef} target={r} onScreenOpen={onScreenOpen} onUnavailable={onUnavailable} scopeCurrent={scopeCurrent}/>:<p>원문 위치 이동 미확인 · 현재 문서·지원 종류·위치 참조 확인 필요 · 자동 이동하지 않음</p>}</li>;})}</ul></>:<p role="status">고정 계획 업무 원문 확인 중</p>}
 </section>;
}
