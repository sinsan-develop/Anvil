import { Help } from '../../shell/Help.ts';
import type {DefinitionReportSelection} from './execution-preparation-api.ts';
import {normalInitialUnderstandingOwner,type NormalInitialUnderstandingReviewStorage} from '../session-detail/understanding-review-write.ts';
import {isKnownDocumentRejection} from '../design-trace/mutation-result.ts';
import {ExecutionPreparationEditor} from './ExecutionPreparationEditor.tsx';
import type {ExecutionPreparationBuffer,ExecutionPreparationChange} from './execution-preparation-api.ts';
import type {Ref} from '../connections/api.ts';
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ApiClient, ApiError } from '../../api/client.ts';
import { documentControl, type DocumentSession } from '../design-trace/editor-api.ts';
import { readAssignmentDraft, type AssignmentDraftView } from './assignment-api.ts';
import { contentCriteria, newAssignmentDecision, prepareAssignmentDecision, readAssignmentDecision, readConfirmedAssignment, sendAssignmentDecision, type AssignmentDecisionBuffer, type AssignmentDecisionView, type ConfirmedAssignmentView, type AssignmentReviewView } from './assignment-confirmation-api.ts';
import { ordered } from '../knowledge/review-view.ts';
import type { AssignmentContentReview, AssignmentReviewOutcome } from '../../../../server/modules/assignments/assignment-confirmation-input.ts';
import { WorkspaceContextPreparation, type OpenedContextSelection } from './WorkspaceContextPreparation.tsx';
import type { ContextPreparationBuffer } from './context-api.ts';
import { WorkspaceResponsibleSessions } from './WorkspaceResponsibleSessions.tsx';
import { sessionDetailHref } from '../../shell/routes.ts';
import type { ResponsibleSessionBuffer } from './responsible-session-api.ts';
import type { ExactWorkReviewCandidate } from './claim-understanding-history.ts';
import {PlanFiles,usesPlanFiles} from './assignment-plan-files.ts';
import {StageStartPanel} from '../session-detail/StageStartPanel.tsx';
import type {StageStartStorage} from '../session-detail/stage-start-api.ts';
type WorkspaceStageStart={storage:StageStartStorage;generation:number;onAuthenticationLost:()=>void};

const labels = { PURPOSE_SCOPE:'목적·범위', BASELINE_TASK:'설계·계획·업무·단계', INPUT_OUTPUT:'입출력·책임', COMPLETION_VERIFICATION:'완료·검증', BOUNDARIES:'미확인 경계', RECORD_RECOVERY:'기록·복구' };
function StoredAssignmentReview({value}:{value:AssignmentReviewView}){
 return <details><summary>항목별 보관 검토 보기</summary><section aria-label={'보관 임무 검토 상세 '+value.ref.id}><p>보관된 사람 판단 · 독립 검수 증명 아님 · 현재 실행·배정 허가 아님</p><p>검토 원문: {value.ref.id} · v{value.ref.version} · {value.ref.contentHash}</p><p>대상 초안: {value.snapshot.draftRef.id} · v{value.snapshot.draftRef.version} · {value.snapshot.draftRef.contentHash}</p><p>당시 검토자: {value.snapshot.reviewedBy.userId} · <time dateTime={value.snapshot.reviewedAt}>{value.snapshot.reviewedAt}</time></p><p>보관된 종합 판단: {value.snapshot.outcome}</p><p>{value.snapshot.reason}</p><ol>{value.snapshot.items.map(item=><li key={item.criterionId}><h6>{labels[item.criterionId]} · {item.outcome}</h6><p>{item.reason}</p></li>)}</ol><p>추가 증거 참조 연결은 미지원 <Help>원문의 판단/이유를 표시하며 실제 근거 진위·현재 적합 여부를 다시 판정하지 않습니다.</Help></p></section></details>;
}
export function AssignmentContentDecision({mobile=false,providedDefinitionReport=null,normalInitialReviews,stageStart,providedHumanReportRef,executionPreparationBuffer,onExecutionPreparationChange,client,session,draft,buffer,onChange,contextBuffer,onContextChange,responsibleBuffer,onResponsibleChange,owner,busy,run}:{mobile?:boolean;normalInitialReviews?:NormalInitialUnderstandingReviewStorage;stageStart?:WorkspaceStageStart;providedHumanReportRef?:Ref|null;providedDefinitionReport?:DefinitionReportSelection|null;executionPreparationBuffer?:ExecutionPreparationBuffer|null;onExecutionPreparationChange?:(change:ExecutionPreparationChange)=>void;client:ApiClient;session:DocumentSession;draft:AssignmentDraftView;buffer:AssignmentDecisionBuffer|null;onChange:Dispatch<SetStateAction<AssignmentDecisionBuffer|null>>;contextBuffer:ContextPreparationBuffer|null;onContextChange:Dispatch<SetStateAction<ContextPreparationBuffer|null>>;responsibleBuffer?:ResponsibleSessionBuffer|null;onResponsibleChange?:Dispatch<SetStateAction<ResponsibleSessionBuffer|null>>;owner:boolean;busy:boolean;run:(action:()=>Promise<void>)=>void}) {
  const workEpoch=normalInitialUnderstandingOwner(client,session);
  const [workReviews,setWorkReviews]=useState<{context:object;epoch:string;items:ExactWorkReviewCandidate[]}|null>(null);
  const [openedContext,setOpenedContext]=useState<OpenedContextSelection|null>(null);
  const key=ordered({projectId:draft.projectId,ref:draft.ref,userId:session.user.id,clientId:session.clientId,csrf:session.csrfToken,owner,generation:buffer?.controlGeneration??null});
  const scope=useRef({key,client,transport:client.transport});
  if(scope.current.key!==key||scope.current.client!==client||scope.current.transport!==client.transport)scope.current={key,client,transport:client.transport};
  const context=scope.current,sequence=useRef(0),alive=useRef(true),latestBuffer=useRef(buffer);latestBuffer.current=buffer;
  const [decision,setDecision]=useState<AssignmentDecisionView|null>(null),[confirmed,setConfirmed]=useState<ConfirmedAssignmentView|null>(null),[hidden,setHidden]=useState(false),[filesShown,setFilesShown]=useState(false),[viewOwner,setViewOwner]=useState<object|null>(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;sequence.current++;};},[]);
  useEffect(()=>{sequence.current++;setDecision(null);setConfirmed(null);setHidden(false);setViewOwner(null);},[context]);
  const visible=!hidden&&viewOwner===context,child=draft.snapshot.definition.parentAssignmentRef!==null;
  const confirmedSequence=sequence.current,planFiles=usesPlanFiles(draft.snapshot.definition),confirming=buffer?.mode==='CONFIRM'&&!buffer.result;
  function selectOpenedContext(source:OpenedContextSelection|null){
    const current=()=>alive.current&&scope.current===context&&client.transport===context.transport&&sequence.current===confirmedSequence;
    if(!owner||!visible||!confirmed||!current()||source&&!source.isCurrent())return;
    setOpenedContext(previous=>{
      if(!current()||source&&!source.isCurrent())return previous;
      return source?{ref:source.ref,isCurrent:()=>current()&&source.isCurrent()}:null;
    });
  }
  const stageKey=stageStart&&confirmed&&visible&&!child&&owner?ordered([confirmed.ref,confirmed.snapshot.definition.taskRef,stageStart.generation]):null;
  const stageOwner=useRef<{key:string|null;context:typeof context}|null>(null),stageSequence=sequence.current;
  useLayoutEffect(()=>{
    stageOwner.current={key:stageKey,context};
    return ()=>{stageOwner.current=null;};
  },[stageKey,context]);
  const stageCurrent=()=>stageKey!==null&&stageOwner.current?.key===stageKey&&stageOwner.current.context===context&&
    scope.current===context&&client.transport===context.transport&&sequence.current===stageSequence;
  function selectWorkReview(candidate:ExactWorkReviewCandidate){
    if(!owner||!visible||busy||!confirmed||!alive.current||scope.current!==context||normalInitialUnderstandingOwner(client,session)!==workEpoch||
       candidate.scope.projectId!==confirmed.projectId||ordered(candidate.assignmentRef)!==ordered(confirmed.ref))return;
    setWorkReviews(previous=>{
      const items=previous?.context===context&&previous.epoch===workEpoch?previous.items:[];
      return {context,epoch:workEpoch,items:[...items.filter(v=>ordered(v.scope)!==ordered(candidate.scope)),structuredClone(candidate)]};
    });
  }
  const workCandidates=workReviews?.context===context&&workReviews.epoch===workEpoch?workReviews.items:[];
  const sameTarget=!buffer||ordered(buffer.draft.ref)===ordered(draft.ref),bound=!buffer||buffer.projectId===draft.projectId&&buffer.ownerUserId===session.user.id&&buffer.ownerClientId===session.clientId;
  const update=(change:(b:AssignmentDecisionBuffer)=>AssignmentDecisionBuffer)=>{const binding=buffer?.bindingId;onChange(current=>current&&current.bindingId===binding?change(current):current);};
  const begin=()=>{const n=++sequence.current;return()=>alive.current&&scope.current===context&&client.transport===context.transport&&sequence.current===n;};
  const perform=(action:()=>Promise<void>)=>{const captured=context,ticket=sequence.current+1;run(async()=>{try{await action();}catch(error){if(alive.current&&scope.current===captured&&client.transport===captured.transport&&sequence.current===ticket)throw error;}});};
  async function load(){const current=begin();setDecision(null);setConfirmed(null);setHidden(true);const value=await readAssignmentDecision(client,draft.projectId,draft);if(current()){setDecision(value);setViewOwner(context);setHidden(false);}}
  async function prepare(mode:'REVIEW'|'CONFIRM'){
    if(!owner||!bound||buffer?.pending||buffer?.uncertain||buffer?.dirty&&!confirm('미저장 임무 판단을 버리고 새 판단을 준비할까요?'))return;
    const current=begin(),original=structuredClone(draft),identity=structuredClone(session);setDecision(null);setConfirmed(null);setHidden(true);
    const latest=await readAssignmentDraft(client,original.projectId,original.ref);if(!current())return;
    const generation=await documentControl(client,original.projectId,identity);if(!current())return;
    const value=await readAssignmentDecision(client,original.projectId,latest);if(!current())return;
    if(value.currentIssue||latest.headVersion!==latest.ref.version)throw new ApiError(value.currentIssue??'VERSION_CONFLICT',409);
    if(mode==='CONFIRM'&&(!value.latestReviewAccepted||value.contentIssues.length||value.confirmedRef))throw new ApiError('ASSIGNMENT_REVIEW_REQUIRED',422);
    setDecision(value);setViewOwner(context);setHidden(false);setConfirmed(null);onChange(newAssignmentDecision(latest,identity,generation,mode,mode==='CONFIRM'?[value.reviews[0]!.ref]:[]));
  }
  async function save(){
    if(!buffer||!bound||!sameTarget||!owner||hidden)return;
    const captured=structuredClone(buffer),identity=structuredClone(session),current=begin(),input=ordered(buffer.input);let postAccepted=false;
    try{const generation=await documentControl(client,draft.projectId,identity);if(!current())return;
      if(latestBuffer.current?.bindingId!==captured.bindingId||ordered(latestBuffer.current.input)!==input)return;
      if(generation!==captured.controlGeneration)throw new ApiError('CONTROL_GENERATION_CONFLICT',409);
      const command=prepareAssignmentDecision(captured,identity);update(b=>({...b,pending:command,uncertain:true,failure:null}));
      const result=await sendAssignmentDecision(client,command,captured.draft,identity);postAccepted=true;if(!current())return;
      if(child){
        if(captured.mode==='CONFIRM'){const fixed=await readConfirmedAssignment(client,draft.projectId,result.ref,captured.draft);if(!current())return;if(ordered(fixed.snapshot)!==ordered(result.snapshot))throw new ApiError('ASSIGNMENT_INTEGRITY_FAILED');}
        else{const fixed=await readAssignmentDecision(client,draft.projectId,captured.draft);if(!current())return;if(!fixed.reviews.some(r=>ordered(r.ref)===ordered(result.ref)&&ordered(r.snapshot)===ordered(result.snapshot)))throw new ApiError('ASSIGNMENT_INTEGRITY_FAILED');}
      }
      update(b=>({...b,result,pending:null,uncertain:false,dirty:false,failure:null}));setDecision(null);
    }catch(cause){if(!current())return;const failure=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');update(b=>({...b,failure:{code:failure.code,status:failure.status},uncertain:captured.uncertain||postAccepted||!isKnownDocumentRejection(failure)}));throw failure;}
  }
  async function readConfirmed(){const current=begin();setConfirmed(null);setDecision(null);setHidden(true);const value=await readAssignmentDecision(client,draft.projectId,draft);if(!current())return;if(!value.confirmedRef)throw new ApiError('NOT_FOUND',404);const read=await readConfirmedAssignment(client,draft.projectId,value.confirmedRef,draft);if(current()){setDecision(value);setConfirmed(read);setViewOwner(context);setHidden(false);}}
  const locked=busy||!owner||!sameTarget||!bound||!!buffer?.pending||!!buffer?.result||hidden;
  return <section aria-label="임무 내용 검토·별도 확정"><div className="title-row"><h5>임무 내용 검토·별도 확정</h5><Help><span>내용 적합은 사람 판단입니다.</span><span>내용 확정은 실제 배정·실행 허가가 아닙니다.</span></Help></div><p>초안 원본 {draft.ref.id} · v{draft.ref.version} · {draft.ref.contentHash}</p>
    <button disabled={busy} onClick={()=>perform(load)}>임무 판단 이력 조회</button><button disabled={busy||!owner||!bound||!!buffer?.pending||!!buffer?.uncertain} onClick={()=>perform(()=>prepare('REVIEW'))}>임무 내용 검토 준비</button><button disabled={busy||!owner||!bound||!!buffer?.pending||!!buffer?.uncertain} onClick={()=>perform(()=>prepare('CONFIRM'))}>임무 별도 확정 준비</button><button disabled={busy} onClick={()=>perform(readConfirmed)}>확정 임무 원본 재조회</button>
    <button disabled={busy} onClick={()=>{sequence.current++;setDecision(null);setConfirmed(null);setHidden(true);setViewOwner(null);}}>임무 판단 원문 닫기</button>
    {decision&&visible?<><p>현재 원본: {decision.currentIssue??'대조됨'} · 실행 준비 완료 아님</p><ul>{decision.contentIssues.map((i,n)=><li key={n}>확정 불가: {i.code} · {i.location}{i.code==='SOURCE_SCOPE_MISSING'?<p>{draft.snapshot.definition.parentAssignmentRef===null?'작업계획의 허용 파일에 정확한 파일 경로가 아닌 줄이 있습니다. 예: *가 든 표기, 같은 파일의 중복, 파일 이름으로 쓸 수 없는 글자. 고쳐 확정한 계획으로 임무를 다시 만들어 주세요.':'하위 임무는 파일 범위를 직접 정해야 하고, 상위 임무에도 파일 범위가 있어야 합니다.'}</p>:null}</li>)}</ul>{decision.reviews.length?<ol>{decision.reviews.map(r=><li key={r.ref.contentHash}>감사 순번 {r.serverSequence} · {r.snapshot.outcome} · {r.snapshot.reason} · {r.sameAuthor?'작성자와 검토자 같음':'작성자와 검토자 다름'} · 독립 검수 증명 아님<StoredAssignmentReview value={r}/></li>)}</ol>:<p>저장된 사람 검토 없음</p>}{decision.hasMoreReviews?<p>이전 검토가 더 있음 · 최근200건만 표시</p>:null}</>:null}
    {planFiles&&!hidden&&(decision&&visible&&!decision.contentIssues.length&&!decision.confirmedRef||confirming)?<PlanFiles key={key} client={client} draft={draft} onShown={setFilesShown}/>:null}
    {buffer&&bound&&!hidden?<><p>보관 판단의 초안 {buffer.draft.ref.id} · v{buffer.draft.ref.version} · {buffer.mode==='REVIEW'?'사람 내용 검토':'별도 내용 확정'}</p>{!sameTarget?<p>원 초안으로 돌아가세요. <Help>열린 초안과 보관 판단 대상이 다릅니다.</Help></p>:null}<fieldset disabled={locked}><legend>임무 내용 판단</legend>
      {buffer.mode==='REVIEW'?<>{contentCriteria.map((criterion,index)=>{const input=buffer.input as AssignmentContentReview,item=input.items[index]!;return <fieldset key={criterion}><legend>{labels[criterion]}</legend><label>{criterion} 판단<select value={item.outcome} onChange={event=>update(b=>{const value=structuredClone(b.input as AssignmentContentReview);value.items[index]!.outcome=event.target.value as AssignmentReviewOutcome;return{...b,input:value,acknowledged:false,dirty:true};})}>{['NOT_EXECUTED','ACCEPTED','REWORK','BLOCKED'].map(v=><option key={v}>{v}</option>)}</select></label><label>{criterion} 이유<textarea maxLength={20000} value={item.reason} onChange={event=>update(b=>{const value=structuredClone(b.input as AssignmentContentReview);value.items[index]!.reason=event.target.value;return{...b,input:value,acknowledged:false,dirty:true};})}/></label><p>추가 증거 참조는 미연결 · 자동 적합 없음</p></fieldset>;})}<label>임무 검토 종합 판단<select value={(buffer.input as AssignmentContentReview).outcome} onChange={event=>update(b=>({...b,input:{...(b.input as AssignmentContentReview),outcome:event.target.value as AssignmentReviewOutcome},acknowledged:false,dirty:true}))}>{['NOT_EXECUTED','ACCEPTED','REWORK','BLOCKED'].map(v=><option key={v}>{v}</option>)}</select></label></>:<p>최신 적합 검토의 내용만 확정합니다. <Help>실행·비용·Agent 허가는 별도입니다.</Help></p>}
      <label>임무 내용 판단 이유<textarea maxLength={20000} value={buffer.input.reason} onChange={event=>update(b=>({...b,input:{...b.input,reason:event.target.value},acknowledged:false,dirty:true}))}/></label><label><input type="checkbox" checked={buffer.acknowledged} onChange={event=>update(b=>({...b,acknowledged:event.target.checked,dirty:true}))}/>임무 내용 판단을 직접 확인했습니다</label>
    </fieldset>{buffer.result?<p role="status">{buffer.mode==='REVIEW'?'임무 내용 검토 저장 확인':'임무 내용 확정 저장 확인 · 실행 허가 아님'}</p>:<button disabled={busy||!owner||!sameTarget||planFiles&&confirming&&!buffer.pending&&!filesShown} onClick={()=>perform(save)}>{buffer.pending?'같은 임무 판단 명령 결과 확인':'임무 내용 판단 저장'}</button>}
      {buffer.pending&&buffer.failure&&!buffer.uncertain?<button disabled={busy} onClick={()=>{if(confirm('거절된 원 판단 명령을 확인했습니다. 입력을 수정할까요?'))update(b=>({...b,pending:null,failure:null}));}}>거절 임무 판단 확인 후 수정</button>:null}
    </>:null}{hidden?<p>원문 조회 미확인 <Help>이전 판단·확정 원문은 숨깁니다. 보관 입력·미확인 명령은 유지합니다.</Help></p>:null}
    {confirmed&&visible?<section aria-label="내용 확정 임무"><h6>내용 확정 임무</h6><p>{confirmed.ref.id} · v{confirmed.ref.version} · {confirmed.ref.contentHash}</p><p>원 초안 hash {confirmed.snapshot.draftRef.contentHash}</p><p>실행 허가 없음 · Agent 전달 없음 · READY 아님</p>{!child?<a href={sessionDetailHref(draft.projectId,draft.ref)}>책임자·실행 상세</a>:<p>고정 부모 {draft.snapshot.definition.parentAssignmentRef!.id} · v{draft.snapshot.definition.parentAssignmentRef!.version} · {draft.snapshot.definition.parentAssignmentRef!.contentHash} · 부모 현재성 재검사 전 · 실행 권한 아님</p>}<pre>{JSON.stringify(confirmed.snapshot,null,2)}</pre></section>:null}
    {confirmed&&visible&&!child&&onExecutionPreparationChange?<ExecutionPreparationEditor mobile={mobile} exactWorkCandidates={workCandidates} normalInitialReviews={normalInitialReviews} savedContextBuffer={contextBuffer} openedContext={openedContext} client={client} confirmed={confirmed} session={session} providedDefinitionReport={providedDefinitionReport} providedHumanReportRef={providedHumanReportRef??null} buffer={executionPreparationBuffer??null} onChange={onExecutionPreparationChange} owner={owner} onAuthenticationLost={()=>run(async()=>{throw new ApiError('AUTH_REQUIRED',401);})}/>:null}
    {confirmed&&visible&&!child?<WorkspaceContextPreparation key={ordered(confirmed.ref)} client={client} confirmed={confirmed} session={session} buffer={contextBuffer} onChange={onContextChange} owner={owner} busy={busy} run={run} onOpenedContext={onExecutionPreparationChange?selectOpenedContext:undefined}/>:null}
    {stageStart&&confirmed&&stageKey!==null?<StageStartPanel key={stageKey} client={client} assignment={confirmed} session={session} storage={stageStart.storage} continueHref={sessionDetailHref(draft.projectId,draft.ref)}
      isSourceCurrent={stageCurrent} expectedControlGeneration={stageStart.generation}
      onUnavailable={code=>{if(code==='AUTH_REQUIRED'&&stageCurrent())stageStart.onAuthenticationLost();}}/>:null}
    {confirmed&&visible&&!child&&onResponsibleChange?<WorkspaceResponsibleSessions onWorkReviewCandidate={selectWorkReview} normalInitialReviews={normalInitialReviews} key={[ordered(confirmed.ref),session.user.id,session.clientId].join(':')} client={client} confirmed={confirmed} session={session} buffer={responsibleBuffer??null} onChange={onResponsibleChange} owner={owner} busy={busy} run={run}/>:null}
  </section>;
}
