import { Help } from '../../shell/Help.ts';
import {useEffect,useLayoutEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {documentControl,documentDraftHash,type DocumentSession,type DocumentContent} from '../design-trace/editor-api.ts';
import {listDocuments,readDocument,type DocumentPage} from '../design-trace/api.ts';
import type {StageNodeRef} from '../design-trace/stage-api.ts';
import {ordered} from '../knowledge/review-view.ts';
import type {DesignChangePage,ImpactTargetRef} from './api.ts';
import {newImpactReview,prepareImpactReview,sendImpactReview,type ImpactReviewBuffer} from './impact-review-api.ts';
import type {ChangeEditorGate} from './DesignChangesPage.tsx';

export function ImpactReviewEditor({client,projectId,session,page,buffer,onChange,canPrepare,reading,gate,isSourceCurrent,onOpen,onAuthenticationLost}:{client:ApiClient;projectId:string;session:DocumentSession;page:DesignChangePage|null;buffer:ImpactReviewBuffer|null;onChange:Dispatch<SetStateAction<ImpactReviewBuffer|null>>;canPrepare:boolean;reading:boolean;gate:ChangeEditorGate;isSourceCurrent:()=>boolean;onOpen:(id:string)=>void;onAuthenticationLost:()=>void}){
 const[busy,setBusy]=useState(false),[error,setError]=useState<ApiError|null>(null),[ack,setAck]=useState(false),[documents,setDocuments]=useState<DocumentPage|null>(null),[evidence,setEvidence]=useState<Awaited<ReturnType<typeof readDocument>>|null>(null);const alive=useRef(true),flight=useRef(false);
 const [dispatchRevision,setDispatchRevision]=useState(0);
 const bufferOwner=useRef({value:buffer});if(bufferOwner.current.value!==buffer)bufferOwner.current={value:buffer};
 const attempt=useRef<object|null>(null);
 const waiting=useRef<{next:ImpactReviewBuffer;current:()=>boolean;resolve:(ok:boolean)=>void}|null>(null);
 useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;attempt.current=null;waiting.current?.resolve(false);waiting.current=null;};},[]);
 useLayoutEffect(()=>{
  const pending=waiting.current;if(!pending)return;
  waiting.current=null;pending.resolve(buffer===pending.next&&pending.current());
 },[buffer,dispatchRevision]);
 useEffect(()=>{setAck(false);setEvidence(null);setDocuments(null);},[buffer?.bindingId]);
 const bound=!buffer||buffer.projectId===projectId&&buffer.ownerUserId===session.user.id&&buffer.ownerClientId===session.clientId,locked=busy||reading||!!buffer?.pending||!!buffer?.result||!bound;
 async function perform(action:()=>Promise<void>){if(flight.current||!gate.acquire())return;flight.current=true;setBusy(true);setError(null);try{await action();}catch(cause){if(!alive.current)return;const failure=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');setError(failure);if(failure.status===401)onAuthenticationLost();}finally{flight.current=false;gate.release();if(alive.current)setBusy(false);}}
 const update=(change:(value:ImpactReviewBuffer)=>ImpactReviewBuffer)=>{const binding=buffer?.bindingId;onChange(current=>current&&current.bindingId===binding?change(current):current);};
 async function prepare(){if(!page||!canPrepare||buffer||!gate.allowed())return;const generation=await documentControl(client,projectId,session);if(!alive.current)return;if(!gate.allowed())throw new ApiError('CHANGE_EDITOR_CONFLICT',409);const value=newImpactReview(projectId,session,generation,page);onChange(current=>current??value);}
 async function list(cursor:string|null){setDocuments(null);setEvidence(null);const value=await listDocuments(client,projectId,cursor);if(alive.current)setDocuments(value);}
 async function inspect(id:string,version:number){setEvidence(null);const value=await readDocument(client,projectId,id,version),d=value.document;if(await documentDraftHash(d.title,d.formRef,d.content as DocumentContent,d.stageNodeRef as StageNodeRef|null)!==d.contentHash)throw new ApiError('DOCUMENT_INTEGRITY_FAILED');if(alive.current)setEvidence(value);}
 function item(index:number,change:(value:ImpactReviewBuffer['input']['items'][number])=>ImpactReviewBuffer['input']['items'][number]){if(locked)return;update(value=>({...value,dirty:true,failure:null,input:{...value.input,items:value.input.items.map((row,n)=>n===index?change(row):row)}}));}
 function addEvidence(index:number){if(!evidence||locked)return;const d=evidence.document,ref:ImpactTargetRef={kind:'DOCUMENT_VERSION',id:d.id,versionRef:{id:d.id,version:d.version,contentHash:d.contentHash}};item(index,value=>({...value,evidenceRefs:value.evidenceRefs.some(v=>ordered(v)===ordered(ref))?value.evidenceRefs:[...value.evidenceRefs,ref]}));}
 async function save(){
  if(!buffer||!bound||reading||!gate.allowed()||!isSourceCurrent())return;
  const ticket={};attempt.current=ticket;
  const sourceCurrent=()=>alive.current&&attempt.current===ticket&&isSourceCurrent();
  const original=bufferOwner.current,originalFingerprint=ordered(buffer),previouslyUncertain=!!buffer.pending&&buffer.uncertain;
  let owner=original,fingerprint=originalFingerprint,staged:{value:ImpactReviewBuffer;fingerprint:string}|null=null,sent=false;
  const owns=()=>sourceCurrent()&&bufferOwner.current===owner&&ordered(owner.value)===fingerprint;
  const finish=(change:(value:ImpactReviewBuffer)=>ImpactReviewBuffer)=>{
   const predecessor=owner,expected=fingerprint;
   onChange(current=>current&&current===predecessor.value&&ordered(current)===expected&&owns()?change(current):current);
  };
  try{
   if(page&&(ordered(page.change.ref)!==ordered(buffer.change.ref)||!buffer.pending&&ordered(page.latestImpactRef)!==ordered(buffer.base.ref)))throw new ApiError('IMPACT_REVIEW_LATEST_REQUIRED',409);
   const generation=await documentControl(client,projectId,session);
   if(!owns())return;
   if(!gate.allowed())throw new ApiError('CHANGE_EDITOR_CONFLICT',409);
   if(generation!==buffer.controlGeneration)throw new ApiError('CONTROL_GENERATION_CONFLICT',409);
   const pending=prepareImpactReview(buffer,session,!!buffer.pending||ack);
   const next={...buffer,pending,uncertain:true,failure:null},nextFingerprint=ordered(next);
   staged={value:next,fingerprint:nextFingerprint};
   const committed=await new Promise<boolean>(resolve=>{
    let accepted=false;
    const waiter={next,current:sourceCurrent,resolve:(ok:boolean)=>{accepted=ok;resolve(ok);}};waiting.current=waiter;
    onChange(current=>current===buffer&&ordered(current)===originalFingerprint&&sourceCurrent()&&
     (accepted?bufferOwner.current.value===next&&ordered(next)===nextFingerprint:waiting.current===waiter&&owns())?next:current);
    setDispatchRevision(value=>value+1);
   });
   if(!committed||!sourceCurrent()||bufferOwner.current.value!==next||ordered(next)!==nextFingerprint||!gate.allowed())return;
   owner=bufferOwner.current;fingerprint=nextFingerprint;
   sent=true;
   const result=await sendImpactReview(client,next,session);
   if(owns())finish(current=>({...current,pending:null,result,dirty:false,uncertain:false,failure:null}));
  }catch(cause){
   if(!owns())return;
   const failure=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');
   finish(current=>({...current,failure:{code:failure.code,status:failure.status},uncertain:previouslyUncertain||!!current.pending&&(failure.status===0||failure.status>=500||failure.code==='RESPONSE_INVALID')}));
   setError(failure);if(failure.status===401)onAuthenticationLost();
  }finally{
   // 이 호출이 전송하지 않은 정확한 표시만 이전 입력으로 돌린다.
   const unsent=staged;
   if(!sent&&unsent)onChange(current=>current===unsent.value&&ordered(current)===unsent.fingerprint?buffer:current);
  }
 }
 return<section aria-label="사람 영향 검토 입력"><div className="title-row"><h3>사람 영향 검토</h3><Help><span>판단·이유·문서 근거를 새 이력으로 보존합니다.</span><span>미확인을 자동 무영향으로 바꾸지 않으며 검토 저장은 변경 승인·기준 적용·계획 개정·작업 재개가 아닙니다.</span></Help></div>
  {error?<p role="alert">{error.code} · 입력·미확인 명령은 자동 재발행하지 않습니다.</p>:null}
  <button disabled={busy||reading||!page||!!buffer||!canPrepare} onClick={()=>void perform(prepare)}>사람 영향 검토 준비</button>{!canPrepare?<p>변경 요청 입력/미확인 명령을 먼저 마무리하거나 미전송 입력을 닫으세요.</p>:null}
  {buffer&&bound?<><p className="meta">검토 대상 요청 {buffer.change.ref.id} · 영향 v{buffer.base.ref.version} · {buffer.base.ref.contentHash}</p><Help showLabel>새 입력은 모두 미확인으로 시작합니다. 각 판단 이유를 직접 작성하고 공백을 그대로 보존합니다.</Help>
   <button disabled={locked} onClick={()=>void perform(()=>list(null))}>검토 근거 문서 목록 조회</button>
   {documents?<><ul>{documents.items.map(d=><li key={d.id}><button disabled={locked} onClick={()=>void perform(()=>inspect(d.id,d.headVersion))}>검토 근거 원문: {d.title} v{d.headVersion}</button></li>)}</ul>{documents.hasMore?<button disabled={locked} onClick={()=>{const cursor=documents.nextCursor;void perform(()=>list(cursor));}}>검토 근거 문서 다음 목록</button>:null}</>:null}
   {evidence?<details open><summary>선택한 문서 근거 · 자동 영향 없음 판정 아님</summary><p>{evidence.document.id} · v{evidence.document.version} · {evidence.document.contentHash}</p><pre aria-label="선택한 검토 근거 원문">{evidence.body}</pre></details>:null}
   <fieldset disabled={locked}><legend>대상별 사람 판단</legend>{buffer.input.items.map((row,index)=><section key={index}><h4>{row.targetRef.kind} · {row.targetRef.localCode??row.targetRef.id}</h4><label>영향 항목 {index+1} 판단<select value={row.state} onChange={event=>item(index,value=>({...value,state:event.target.value as typeof value.state}))}><option value="UNKNOWN">미확인 · 영향 없음 아님</option><option value="AFFECTED">영향 있음 · 재확인 대상</option><option value="UNAFFECTED">영향 없음 · 실제 문서 근거 필요</option></select></label><label>영향 항목 {index+1} 판단 이유<textarea maxLength={20000} value={row.reason} onChange={event=>item(index,value=>({...value,reason:event.target.value}))}/></label><button type="button" disabled={!evidence} onClick={()=>addEvidence(index)}>영향 항목 {index+1}에 선택 근거 연결</button><ul>{row.evidenceRefs.map((ref,n)=><li key={n}>{ref.id} · v{ref.versionRef.version} · {ref.versionRef.contentHash}<button type="button" onClick={()=>item(index,value=>({...value,evidenceRefs:value.evidenceRefs.filter((_,i)=>i!==n)}))}>영향 항목 {index+1} 근거 {n+1} 제거</button></li>)}</ul></section>)}
   <label>영향 검토 전체 이유<textarea maxLength={20000} value={buffer.input.reason} onChange={event=>update(value=>({...value,dirty:true,failure:null,input:{...value.input,reason:event.target.value}}))}/></label><label><input type="checkbox" checked={ack} onChange={event=>setAck(event.target.checked)}/>대상·미확인 공백을 보존하며 검토만 저장함을 확인합니다</label></fieldset>
   <h4>보존하는 미확인 공백</h4><ul>{buffer.input.coverageGaps.map((gap,n)=><li key={n}>{gap.code}{gap.targetRef?' · '+(gap.targetRef.localCode??gap.targetRef.id):''}</li>)}</ul>
   {!buffer.result?<><button disabled={busy||!buffer.pending&&(!ack||!buffer.input.reason.trim())} onClick={()=>void perform(save)}>{buffer.pending?'같은 영향 검토 명령 결과 확인':'사람 영향 검토 저장'}</button>{buffer.pending&&buffer.failure&&!buffer.uncertain?<button disabled={busy} onClick={()=>{if(confirm('미적용 거절을 확인했습니다. 원 검토 입력을 수정할까요?'))update(value=>({...value,pending:null,failure:null}));}}>거절 확인 후 영향 검토 입력 수정</button>:null}</>:<><p role="status">영향 검토 저장 영수증 확인 · 기준 미적용</p><p>저장 영향 v{buffer.result.latestImpactRef.version} · 현재 최신 상태는 별도 재조회가 필요합니다.</p><button disabled={busy||reading} onClick={()=>onOpen(buffer.change.ref.id)}>검토한 변경 요청 재조회</button></>}
   {!buffer.pending?<button disabled={busy} onClick={()=>{if(!buffer.result&&buffer.dirty&&!confirm('미저장 영향 검토 입력을 닫을까요?'))return;const binding=buffer.bindingId;onChange(current=>current?.bindingId===binding?null:current);}}>영향 검토 입력 닫기</button>:null}
  </>:null}
 </section>;
}
