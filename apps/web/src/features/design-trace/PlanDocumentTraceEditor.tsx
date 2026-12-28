import { Help } from '../../shell/Help.ts';
import {useEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import type {DocumentBuffer,DocumentSession} from './editor-api.ts';
import {prepareTaskTrace,sendTaskTrace,type TaskTraceBuffer} from './trace-api.ts';
import {documentMutationUncertain,isKnownDocumentRejection} from './mutation-result.ts';
import {TraceViewer} from './TraceViewer.tsx';
export function PlanDocumentTraceEditor({client,session,buffer,onChange,onAuthenticationLost}:{client:ApiClient;session:DocumentSession;buffer:DocumentBuffer;onChange:Dispatch<SetStateAction<DocumentBuffer|null>>;onAuthenticationLost:()=>void}){
 const plan=buffer.workPlanState!,s=plan.traceLink!,alive=useRef(true),running=useRef(false),[busy,setBusy]=useState(false),[show,setShow]=useState(false);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const locked=busy||!!s.pending||!!s.result;
 function update(change:(value:TaskTraceBuffer)=>TaskTraceBuffer){onChange(b=>b?.ownerUserId===session.user.id&&b.projectId===buffer.projectId&&b.workPlanState?.bindingId===plan.bindingId&&b.workPlanState.traceLink?.bindingId===s.bindingId?{...b,dirty:true,workPlanState:{...b.workPlanState,traceLink:change(b.workPlanState.traceLink)}}:b);}
 async function save(){if(running.current||s.result)return;running.current=true;setBusy(true);let next=s;
  try{if(!next.pending){next={...next,pending:prepareTaskTrace(buffer,session),failure:null};const captured=next;update(()=>captured);}const result=await sendTaskTrace(client,{...buffer,workPlanState:{...plan,traceLink:next}},session,()=>alive.current),id=next.pending!.commandId;
   onChange(b=>b?.ownerUserId===session.user.id&&b.projectId===buffer.projectId&&b.workPlanState?.bindingId===plan.bindingId&&b.workPlanState.traceLink?.bindingId===s.bindingId&&b.workPlanState.traceLink.pending?.commandId===id?{...b,dirty:false,workPlanState:{...b.workPlanState,traceLink:{...b.workPlanState.traceLink,result,failure:null,uncertain:false}}}:b);
  }catch(cause){const e=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');update(v=>v.result||v.pending?.commandId!==next.pending?.commandId?v:{...v,failure:{code:e.code,status:e.status},uncertain:next.pending?documentMutationUncertain(v.uncertain,e):v.uncertain});if(alive.current&&e.status===401)onAuthenticationLost();}finally{running.current=false;if(alive.current)setBusy(false);}}
 const canClose=!busy&&!s.uncertain&&(!s.pending||!!s.result||isKnownDocumentRejection(s.failure));
 return <section className="status-card" aria-label="계획 원문 상세화 연결"><div className="title-row"><h3>작업계획 원문 → 기준 설계 원문</h3><Help><span>보관한 계획에 고정된 두 문서 버전의 REFINES 추적입니다.</span><span>계획 내용·실행 순서·확정/승인 상태는 변경하지 않습니다.</span></Help></div><p className="meta">계획 원문 {s.input.from.versionRef.id} · v{s.input.from.versionRef.version} · {s.input.from.versionRef.contentHash}</p><p className="meta">설계 원문 {s.input.to?.versionRef.id} · v{s.input.to?.versionRef.version} · {s.input.to?.versionRef.contentHash}</p>
 <label>계획 원문 상세화 이유<textarea readOnly={locked} maxLength={20000} value={s.input.reason} onChange={e=>{const value=e.target.value;if(!locked)update(v=>({...v,input:{...v.input,reason:value},failure:null}));}}/></label>{s.failure?<p role="alert">{s.failure.code} · 입력/명령 보존</p>:null}
 <button disabled={busy||!!s.result} onClick={()=>{void save();}}>{s.pending?'같은 원문 상세화 명령 결과 확인':'계획 원문 상세화 저장'}</button><button disabled={!canClose} onClick={()=>{if(!buffer.dirty||confirm('미저장 원문 상세화 입력을 버리고 닫을까요?'))onChange(b=>b?.workPlanState?.traceLink?.bindingId===s.bindingId?{...b,dirty:false,workPlanState:{...b.workPlanState,traceLink:null}}:b);}}>원문 상세화 편집 닫기</button>
 {s.result?<><p role="status">계획 원문 상세화 저장 확인 · 실행/완료 아님</p><p className="meta">{s.result.id} · SHA256 {s.result.edgeHash}</p><button onClick={()=>setShow(v=>!v)}>원문 상세화 양방향 조회</button>{show?<TraceViewer client={client} projectId={buffer.projectId} designRef={plan.result!.designRef} onAuthenticationLost={onAuthenticationLost}/>:null}</>:null}</section>;
}
