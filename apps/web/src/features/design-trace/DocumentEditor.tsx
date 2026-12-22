import { ControlTakeoverLink } from '../control-handoff/ControlTakeoverPanel.tsx';
import { Help } from '../../shell/Help.ts';
import {ProposalDiffTraceEditor} from './ProposalDiffTraceEditor.tsx';
import {readDocumentSourceRefs} from './document-source-refs.ts';
import {DocumentSourceRefs} from './DocumentSourceRefs.tsx';
import type {DocumentPreparationGate} from './document-preparation-gate.ts';
import{QuarantinedOriginalNotice}from'./QuarantinedOriginalNotice.tsx';
import{isConfirmedArtifactQuarantine,documentFailure,documentMutationUncertain}from'./mutation-result.ts';
import {DocumentUploadApprovalEditor} from './DocumentUploadApprovalEditor.tsx';
import {matchesDocumentSaveInput} from './document-upload-approval.ts';
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { VersionRef } from '../../../../../contracts/generated-types.ts';
import { ApiClient, ApiError } from '../../api/client.ts';
import { continueDocumentSave, prepareDocumentSave, type DocumentBuffer, type DocumentSession } from './editor-api.ts';
import { adoptDocumentConflict, canCompareDocumentConflict, canPrepareManualConflict, compareDocumentConflict, type DocumentConflictComparison } from './conflict-api.ts';
import { DocumentImport } from './DocumentImport.tsx';
import { DocumentStageSelector } from './DocumentStageSelector.tsx';
import { sameStageRef, type StageNodeRef } from './stage-api.ts';
import { applyDocumentProposal, compareDocumentProposal, continueDocumentProposal, prepareDocumentProposal, prepareProposalApplication, type DocumentProposalBuffer } from './proposal-api.ts';
import { PinnedFormOriginal } from '../methodologies/PinnedFormOriginal.tsx';
import {DocumentAttachments} from './DocumentAttachments.tsx';
import {DocumentFormEntry} from './DocumentFormEntry.tsx';
import {preparedOnClient,discardPreparedOutput} from './stage-document-draft.ts';

// 편집기의 원 상태 갱신으로 만들어진 버퍼만 최초 준비 객체를 계승한다.
const editedDrafts=new WeakMap<DocumentBuffer,DocumentBuffer>();
function selectionMatches(buffer:DocumentBuffer,session:DocumentSession,client:ApiClient,origin=editedDrafts.get(buffer)??buffer){
  const s=buffer.preparedStageOutput;
  return !!s&&preparedOnClient(origin,s,client,session)&&buffer.documentId===null&&buffer.baseVersion===0&&
    !buffer.savedRef&&!buffer.reconciliation&&!buffer.saveUncertain&&!buffer.proposalState&&
    !buffer.failure&&s.projectId===buffer.projectId&&s.userId===buffer.ownerUserId&&
    s.userId===session.user.id&&s.clientId===session.clientId&&s.controlGeneration===buffer.controlGeneration&&
    s.applicationRef.id===buffer.stageNodeRef?.applicationId&&s.nodeId===buffer.stageNodeRef.nodeId&&
    s.formRef.id===buffer.formRef.id&&s.formRef.version===buffer.formRef.version&&s.formRef.contentHash===buffer.formRef.contentHash;
}

export function DocumentEditor({ createdOriginal, preparationGate, client, session, buffer, onChange, onSaved, onAuthenticationLost }: { createdOriginal?:import('../../shell/routes.ts').CreatedOriginalSelection; preparationGate?:DocumentPreparationGate; client: ApiClient; session: DocumentSession; buffer: DocumentBuffer; onChange: Dispatch<SetStateAction<DocumentBuffer | null>>; onSaved: (ref: VersionRef) => void; onAuthenticationLost: () => void }) {
  const [busy, setBusy] = useState(false), running = useRef(false), mounted = useRef(true);
  const [approvalBusy,setApprovalBusy]=useState(false),known=useRef(new Set([buffer])),epoch=useRef(0),latest=useRef(buffer),context=useRef({client,transport:client.transport,user:session.user.id,clientId:session.clientId,csrf:session.csrfToken,projectId:buffer.projectId,generation:buffer.controlGeneration});
  const prior=context.current;
  const previousBuffer=latest.current;
  const contextChanged=prior.client!==client||prior.transport!==client.transport||prior.user!==session.user.id||prior.clientId!==session.clientId||prior.csrf!==session.csrfToken||prior.projectId!==buffer.projectId||prior.generation!==buffer.controlGeneration;
  const external=!known.current.has(buffer);
  if(contextChanged||external){epoch.current++;known.current=new Set([buffer]);}
  latest.current=buffer;context.current={client,transport:client.transport,user:session.user.id,clientId:session.clientId,csrf:session.csrfToken,projectId:buffer.projectId,generation:buffer.controlGeneration};
  const marker=buffer.preparedStageOutput;
  const lastMarker=useRef(marker);
  const priorMarker=lastMarker.current;
  const transferable=marker!==priorMarker||(!contextChanged&&!external);
  const showSelection=!!marker&&transferable&&selectionMatches(buffer,session,client);
  const managedChange:Dispatch<SetStateAction<DocumentBuffer|null>>=edit=>onChange(previous=>{
    let next=typeof edit==='function'?edit(previous):edit;
    if(next?.preparedStageOutput&&previous){
      const origin=editedDrafts.get(previous)??previous;
      if(next.preparedStageOutput===previous.preparedStageOutput&&selectionMatches(next,session,client,origin)){
        if(next!==previous)editedDrafts.set(next,origin);
      }else{
        next={...next};delete next.preparedStageOutput;
      }
    }
    if(next)known.current.add(next);return next;
  });
  useLayoutEffect(()=>{
    if(priorMarker&&(priorMarker!==marker||!showSelection))discardPreparedOutput(editedDrafts.get(previousBuffer)??previousBuffer);
    lastMarker.current=marker;
    if(marker&&!showSelection){
      discardPreparedOutput(editedDrafts.get(buffer)??buffer);
      managedChange(previous=>{
        if(previous!==buffer)return previous;
        const next={...previous};delete next.preparedStageOutput;return next;
      });
    }
  });
  const conflictSequence=useRef(0);
  const [conflictResult,setConflictResult]=useState<{active:()=>boolean;input:DocumentBuffer;value:DocumentConflictComparison|null;error:ApiError|null}|null>(null),[acknowledged,setAcknowledged]=useState(false);
  const conflictVisible=conflictResult?.active()===true,comparison=conflictVisible?conflictResult!.value:null,comparisonError=conflictVisible?conflictResult!.error:null;
  const [manualAcknowledged, setManualAcknowledged] = useState(false);
  const [proposalAcknowledged, setProposalAcknowledged] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const completed=useRef<{ref:VersionRef;epoch:number;context:typeof context.current}|null>(null);
  useLayoutEffect(()=>{const done=completed.current;if(!done)return;const c=done.context;
    if(done.epoch!==epoch.current||c.csrf!==session.csrfToken||c.client!==client||c.transport!==client.transport||c.user!==session.user.id||c.clientId!==session.clientId||c.projectId!==buffer.projectId||c.generation!==buffer.controlGeneration){completed.current=null;return;}
    if(!buffer.pending&&buffer.savedRef?.id===done.ref.id&&buffer.savedRef.version===done.ref.version&&buffer.savedRef.contentHash===done.ref.contentHash){completed.current=null;onSaved(done.ref);}
  });
  const locked = busy || !!buffer.pending || !!buffer.importState || !!buffer.importPreparationId || !!buffer.proposalState;
  function change(patch: Partial<DocumentBuffer>) { if (!locked) managedChange(previous => previous?.ownerUserId === session.user.id && previous.projectId === buffer.projectId && previous.documentId === buffer.documentId ? { ...previous, ...patch, dirty: true, savedRef: null, failure: null } : previous); }
  async function save() {
    if (running.current || approvalBusy || buffer.proposalState || buffer.importState || buffer.importPreparationId || buffer.ownerUserId !== session.user.id) return;
    const release=preparationGate?.acquire();if(preparationGate&&!release)return;
    running.current = true; setBusy(true);
    let pending = buffer.pending;
    const saveContext=context.current,requestTransport=client.transport;
    const requestEpoch=epoch.current,active=()=>mounted.current&&client.transport===requestTransport&&session.user.id===saveContext.user&&session.clientId===saveContext.clientId&&session.csrfToken===saveContext.csrf&&requestEpoch===epoch.current&&known.current.has(latest.current)&&latest.current.ownerUserId===session.user.id&&(!pending?latest.current===buffer:matchesDocumentSaveInput(latest.current,pending,session));
    try {
      if (!pending) { pending = await prepareDocumentSave(buffer, session,editedDrafts.get(buffer)??buffer); if (!active()) return; const prepared = pending; managedChange(previous => active()&&previous === buffer && !previous.designDependencyState && previous.ownerUserId === session.user.id && previous.documentId === buffer.documentId && previous.projectId === buffer.projectId && !previous.importState && !previous.importPreparationId ? { ...previous, pending: prepared, failure: null } : previous); }
      const command = pending.upload.commandId;
      const ref = await continueDocumentSave(client, pending, session, value => managedChange(previous => active()&&previous?.pending?.upload.commandId === command ? { ...previous, pending: value } : previous), active);
      if(!active())return;
      completed.current={ref,context:saveContext,epoch:requestEpoch};
      managedChange(previous => active()&&previous?.pending?.upload.commandId === command ? { ...previous, ...(pending?.stageOutputItem?{stageOutputItem:structuredClone(pending.stageOutputItem)}:{}), documentId: ref.id, baseVersion: ref.version, baseHash: ref.contentHash, baseTitle: buffer.title, baseStageNodeRef: structuredClone(previous.pending!.stageNodeRef ?? null), pending: null, formEntry: undefined, dirty: false, savedRef: ref, failure: null,saveUncertain:false } : previous);
    } catch (cause) {
      const error = cause instanceof ApiError ? cause : new ApiError('RESPONSE_INVALID');
      if(!active())return;
      managedChange(previous => active()&&!previous?.designDependencyState && previous?.ownerUserId === session.user.id && previous.projectId === buffer.projectId && previous.documentId === buffer.documentId ? { ...previous, failure: documentFailure(error),saveUncertain:error.code==='SAVE_CONTINUATION_PAUSED'?previous.saveUncertain:documentMutationUncertain(previous.saveUncertain,error) } : previous);
      if (error.status === 401) onAuthenticationLost();
    } finally { release?.(); running.current = false; if (mounted.current) setBusy(false); }
  }
  async function compare() {
    if(running.current||!canCompareDocumentConflict(buffer))return;
    const request=++conflictSequence.current,ownerActive=proposalOperation(),input=buffer,pending=buffer.pending,pendingKey=JSON.stringify(pending);
    const active=()=>request===conflictSequence.current&&ownerActive()&&latest.current===input&&latest.current.pending===pending&&JSON.stringify(pending)===pendingKey&&canCompareDocumentConflict(latest.current);
    running.current=true;setBusy(true);setConflictResult(null);setAcknowledged(false);setManualAcknowledged(false);
    try{const value=await compareDocumentConflict(client,input,session,active);if(active())setConflictResult({active,input,value,error:null});}
    catch(cause){if(active()){const error=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');setConflictResult({active,input,value:null,error});if(error.status===401)onAuthenticationLost();}}
    finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  function adopt(resolution:'KEEP_INPUT'|'LATEST_METADATA'='KEEP_INPUT') {
    const result=conflictResult;if(!comparison||busy||!result?.active())return;
    try{
      // 실제 부모 buffer의 원 pending/소유권을 CAS 안에서 다시 대조한다.
      managedChange(previous=>previous===result.input&&result.active()&&canCompareDocumentConflict(previous)?adoptDocumentConflict(previous,comparison,session,resolution==='LATEST_METADATA'?manualAcknowledged:acknowledged,resolution):previous);
      setConflictResult(null);setAcknowledged(false);setManualAcknowledged(false);
    }catch(cause){if(result.active())setConflictResult({...result,error:cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID')});}
  }
  function proposalOperation(){const ticket=epoch.current,owner=context.current;
    return()=>mounted.current&&ticket===epoch.current&&known.current.has(latest.current)&&client.transport===owner.transport&&session.user.id===owner.user&&session.clientId===owner.clientId&&session.csrfToken===owner.csrf&&latest.current.projectId===owner.projectId&&latest.current.controlGeneration===owner.generation;
  }
  function proposalCheckpoint(value:DocumentProposalBuffer,active:()=>boolean){managedChange(b=>active()&&b?.ownerUserId===session.user.id&&b.projectId===buffer.projectId&&b.proposalState?.bindingId===value.bindingId&&!b.pending&&!b.importState&&!b.importPreparationId?{...b,proposalState:value}:b);}
  function proposalFailure(cause:unknown,mutation:boolean,active:()=>boolean){
    if(!active())return;const e=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');
    managedChange(b=>active()&&b?.ownerUserId===session.user.id&&b.projectId===buffer.projectId&&b.documentId===buffer.documentId?{...b,...(b.proposalState?{proposalState:{...b.proposalState,uncertain:isConfirmedArtifactQuarantine(e)?false:b.proposalState.uncertain||mutation&&(e.code==='RESPONSE_INVALID'||e.status>=500||e.status===0&&e.code!=='SAVE_CONTINUATION_PAUSED'),failure:documentFailure(e)}}:{failure:documentFailure(e)})}:b);
    if(active()&&e.status===401)onAuthenticationLost();
  }
  async function propose(){
    if(running.current||buffer.pending||buffer.importState||buffer.importPreparationId||buffer.ownerUserId!==session.user.id||buffer.proposalState?.proposal)return;
    const release=preparationGate?.acquire();if(preparationGate&&!release)return;
    const ownerActive=proposalOperation();let state=buffer.proposalState;const active=()=>ownerActive()&&(!state||latest.current.proposalState?.bindingId===state.bindingId);
    running.current=true;setBusy(true);setProposalAcknowledged(false);
    try{
      if(!state){state=await prepareDocumentProposal(buffer,session);if(!ownerActive())return;const prepared=state;managedChange(b=>ownerActive()&&b===buffer&&!b.proposalState?{...b,proposalState:prepared}:b);}
      state={...state,failure:null};const checkpoint=(p:DocumentProposalBuffer)=>proposalCheckpoint(p,ownerActive);
      checkpoint(state);const next=await continueDocumentProposal(client,state,session,checkpoint,active);if(active())checkpoint(next);
    }catch(cause){proposalFailure(cause,true,ownerActive);}finally{release?.();running.current=false;if(mounted.current)setBusy(false);}
  }
  async function compareProposal(){
    const state=buffer.proposalState;if(!state?.proposal||running.current)return;const ownerActive=proposalOperation(),active=()=>ownerActive()&&latest.current.proposalState?.bindingId===state.bindingId;
    running.current=true;setBusy(true);setProposalAcknowledged(false);
    try{const value=await compareDocumentProposal(client,state,session,active);if(active())proposalCheckpoint({...state,comparison:value,failure:null},active);}
    catch(cause){proposalFailure(cause,false,active);}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  async function applyProposal(){
    let state=buffer.proposalState;if(!state?.comparison||running.current||state.savedRef||!state.applyCommand&&!proposalAcknowledged)return;
    const saveContext=context.current,requestEpoch=epoch.current,ownerActive=proposalOperation(),active=()=>ownerActive()&&latest.current.proposalState?.bindingId===state!.bindingId;
    running.current=true;setBusy(true);
    try{
      if(!state.applyCommand){const command=await prepareProposalApplication(client,state,session,proposalAcknowledged);if(!active())return;state={...state,applyCommand:command,failure:null};}else state={...state,failure:null};
      proposalCheckpoint(state,active);
      const ref=await applyDocumentProposal(client,state,session,active);if(!active())return;
      const done={...state,savedRef:ref,uncertain:false,failure:null},content=state.comparison!.proposal.proposedContent;
      completed.current={ref,context:saveContext,epoch:requestEpoch};
      managedChange(b=>active()&&b?.proposalState?.bindingId===done.bindingId?{...b,proposalState:done,baseVersion:ref.version,baseHash:ref.contentHash,baseTitle:state!.comparison!.base.document.title,baseStageNodeRef:structuredClone(state!.comparison!.base.document.stageNodeRef as StageNodeRef|null),body:state!.comparison!.proposedBody,mediaType:content.body.mediaType,content:{attachments:structuredClone(content.attachments),sections:structuredClone(content.sections),sourceRefs:readDocumentSourceRefs(content.sourceRefs)},dirty:false,savedRef:ref}:b);
    }catch(cause){proposalFailure(cause,true,active);}finally{running.current=false;if(mounted.current)setBusy(false);}
  }
  const proposal = buffer.proposalState, proposalCanClose = proposal && !proposal.uncertain && (proposal.savedRef || !proposal.applyCommand && proposal.proposal || proposal.failure && [400,401,403,404,409,412,413,415,422].includes(proposal.failure.status));
  if(proposal?.diffTrace)return <ProposalDiffTraceEditor key={'DIFF_TRACE:'+epoch.current} client={client} session={session} buffer={buffer} onChange={managedChange} onAuthenticationLost={onAuthenticationLost}/>;
  return <section className="status-card definition-editor" aria-label="문서 초안 편집">
    <h2>문서 초안 편집</h2><p className="meta">기준 버전 {buffer.baseVersion} · 원본/구버전은 보존됩니다. <Help>이 저장은 사용자 확정이나 Agent 실행이 아닙니다.</Help></p>
    {showSelection?<p className="meta">저장 전 선택한 산출물 {marker.itemId} · 서버 귀속 미확인</p>:null}
    {buffer.ownerUserId === session.user.id ? <section aria-label="문서 작성 고정 양식"><p className="meta" style={{ overflowWrap: 'anywhere' }}>양식 {buffer.formRef.id} · v{buffer.formRef.version} · {buffer.formRef.contentHash}</p><PinnedFormOriginal key={JSON.stringify([session.user.id, session.clientId, buffer.projectId, buffer.documentId, buffer.baseVersion, buffer.formRef])} client={client} formRef={buffer.formRef} onAuthenticationLost={onAuthenticationLost} /></section> : null}
    <DocumentStageSelector key={buffer.projectId + ':' + buffer.formRef.id + ':' + buffer.formRef.version + ':' + buffer.formRef.contentHash} client={client} projectId={buffer.projectId} formRef={buffer.formRef} value={buffer.stageNodeRef ?? null} disabled={locked} onChange={value => change({ stageNodeRef: value })} onAuthenticationLost={onAuthenticationLost} />
    {!buffer.importCandidateRef ? <DocumentImport createdOriginal={createdOriginal} client={client} session={session} buffer={buffer} onChange={managedChange} onAuthenticationLost={onAuthenticationLost} disabled={!!buffer.formEntry||busy||!!buffer.pending||!!buffer.proposalState} /> : null}
    {buffer.importCandidateRef ? <p className="meta">가져오기 후보 {buffer.importCandidateRef} · 원본을 첨부로 보존합니다. 아직 별도 저장/확정 전이면 다음 동작을 직접 선택하세요.</p> : null}
    {buffer.savedRef ? <p role="status">초안 버전 {buffer.savedRef.version} 저장 확인</p> : null}
    <QuarantinedOriginalNotice failure={buffer.failure}/>{buffer.failure ? <p role="alert">{new ApiError(buffer.failure.code, buffer.failure.status).message} · {buffer.failure.code} · 입력과 기존 명령을 보존했습니다.<ControlTakeoverLink code={buffer.failure.code} projectId={buffer.projectId}/></p> : null}
    {buffer.pending ? <p>저장 결과 확인 전에는 입력을 바꾸거나 새 명령을 만들지 않습니다. <Help>자동 재전송하지 않습니다.</Help></p> : null}
    {proposal ? <section className="status-card" aria-label="문서 수정 제안"><div className="title-row"><h3>별도 수정 제안</h3><Help>이 기록만으로 현재 문서나 확정본은 바뀌지 않습니다.</Help></div>
      <QuarantinedOriginalNotice failure={proposal.failure}/>{proposal.failure ? <p role="alert">{proposal.failure.code} · 입력과 같은 명령을 보존했습니다.</p> : null}
      {!proposal.proposal ? <button disabled={busy} onClick={() => { void propose(); }}>같은 제안 명령 결과 확인</button> : <><p role="status">수정 제안 저장 확인 · {proposal.proposal.id}</p><button disabled={busy || !!proposal.applyCommand} onClick={() => { void compareProposal(); }}>제안 차이 비교</button></>}
      {proposal.comparison ? <><p>기준 버전 {proposal.baseRef.version} · 변경 시작 줄 {proposal.comparison.diff.startLine}</p><pre className="document-original" aria-label="제안 기준 원문">{proposal.comparison.base.body}</pre><pre className="document-original" aria-label="제안 새 원문">{proposal.comparison.proposedBody}</pre><pre aria-label="서버 생성 변경 구간">{JSON.stringify(proposal.comparison.diff, null, 2)}</pre><pre aria-label="제안 첨부와 항목 비교">{JSON.stringify({ before: { attachments: proposal.comparison.base.document.content.attachments, sections: proposal.comparison.base.document.content.sections, sourceRefs:proposal.comparison.base.document.content.sourceRefs }, after: { attachments: proposal.comparison.proposal.proposedContent.attachments, sections: proposal.comparison.proposal.proposedContent.sections, sourceRefs:proposal.comparison.proposal.proposedContent.sourceRefs } }, null, 2)}</pre>
        {!proposal.savedRef ? <><label><input type="checkbox" disabled={busy || !!proposal.applyCommand} checked={proposalAcknowledged} onChange={e => setProposalAcknowledged(e.target.checked)} />원문·첨부·항목 차이를 확인했고 이 제안을 새 초안으로 반영하겠습니다</label><button disabled={busy || !proposal.applyCommand && !proposalAcknowledged || !!proposal.comparison.proposal.selections.length} onClick={() => { void applyProposal(); }}>{proposal.applyCommand ? '같은 제안 반영 명령 결과 확인' : '이 제안으로 새 초안 저장'}</button></> : <p role="status">제안 반영 버전 {proposal.savedRef.version} 저장 확인 · 별도 확정 전</p>}
      </> : null}
      {proposalCanClose ? <button disabled={busy} onClick={() => onChange(b => b?.proposalState?.bindingId === proposal.bindingId ? { ...b, proposalState: null } : b)}>제안 작업 닫기</button> : null}
    </section> : null}
    {buffer.reconciliation ? <p className="meta">충돌 비교 후 기준 {buffer.reconciliation.fromVersion}→{buffer.reconciliation.toVersion} · 이전 거절 명령 {buffer.reconciliation.rejectedCommandId} · 아직 새 초안 저장 전이면 별도로 저장하세요.</p> : null}
    {buffer.reconciliation?.rejectedSnapshot ? <details><summary>거절된 저장 입력 보관</summary><pre className="document-original" aria-label="거절된 원래 저장 입력">{JSON.stringify({ title: buffer.reconciliation.rejectedSnapshot.title, body: buffer.reconciliation.rejectedSnapshot.body, formRef: buffer.reconciliation.rejectedSnapshot.formRef, content: buffer.reconciliation.rejectedSnapshot.content, mediaType: buffer.reconciliation.rejectedSnapshot.upload.payload.mediaType, reason: buffer.reconciliation.rejectedSnapshot.reason, commandId: buffer.reconciliation.rejectedSnapshot.saveCommandId }, null, 2)}</pre></details> : null}
    {canCompareDocumentConflict(buffer) ? <button disabled={busy} onClick={() => { void compare(); }}>최신 버전과 비교</button> : null}
    {comparisonError ? <p role="alert">{comparisonError.message} · {comparisonError.code} · 기존 입력과 명령을 유지했습니다.</p> : null}
    {comparison ? <section className="status-card" aria-label="문서 버전 충돌 비교"><div className="title-row"><h3>기준 {comparison.baseVersion} → 서버 {comparison.latest.document.version}</h3><Help><span>내 제목·본문·항목 위치로 새 초안을 준비합니다.</span><span>서버 최신본은 구버전으로 보존되며 자동 합치기/저장은 하지 않습니다.</span></Help></div><p>서버 제목: {comparison.latest.document.title} · 내 제목: {buffer.title}</p><pre aria-label="서버 최신 원문" className="document-original">{comparison.latest.body}</pre><pre aria-label="내 미저장 원문" className="document-original">{buffer.body}</pre>
      {!comparison.compatible ? <p role="alert">양식·첨부·원문 형식 또는 연결 자료가 달라 수동 조정이 필요합니다. 자동 채택하지 않습니다.</p> : null}
      <pre aria-label="충돌 양식·첨부·항목 비교">{JSON.stringify({ server: { formRef: comparison.latest.document.formRef, mediaType: comparison.latest.document.content.body.mediaType, attachments: comparison.latest.document.content.attachments, sections: comparison.latest.document.content.sections, sourceRefs:comparison.latest.document.content.sourceRefs }, input: { formRef: buffer.formRef, mediaType: buffer.mediaType, attachments: buffer.content.attachments, sections: buffer.content.sections, sourceRefs:buffer.content.sourceRefs } }, null, 2)}</pre>
      <label><input type="checkbox" disabled={busy || !comparison.compatible} checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} />양쪽 내용을 비교했고 내 입력을 새 초안으로 저장하겠습니다</label><button disabled={busy || !comparison.compatible || !acknowledged} onClick={() => adopt()}>내 입력으로 새 기준 초안 준비</button>
      {!comparison.compatible && canPrepareManualConflict(comparison) ? <><p>최신 양식·첨부·본문 형식을 유지한 편집 초안을 열 수 있습니다. <Help>내 제목·본문은 유지하고, 달라진 본문의 항목 위치는 비워 직접 다시 지정합니다. 거절된 원래 입력과 명령은 보관하며 자동 저장·합치기·확정은 하지 않습니다.</Help></p><label><input type="checkbox" disabled={busy} checked={manualAcknowledged} onChange={e => setManualAcknowledged(e.target.checked)} />최신 양식·첨부·형식을 유지하고 내 원문을 조정하며 항목 위치를 다시 지정하겠습니다</label><button disabled={busy || !manualAcknowledged} onClick={() => adopt('LATEST_METADATA')}>최신 양식·첨부로 수동 조정 초안 준비</button></> : null}
    </section> : null}
    <label>문서 제목<input value={buffer.title} maxLength={200} readOnly={locked} onChange={event => change({ title: event.target.value })} /></label>
    <DocumentFormEntry key={JSON.stringify([buffer.projectId,session.user.id,session.clientId,buffer.documentId,buffer.formRef])} client={client} session={session} buffer={buffer} locked={locked} onChange={managedChange} onAuthenticationLost={onAuthenticationLost}/>
    <label htmlFor={'document-body-' + buffer.documentId}>문서 본문 편집</label><textarea id={'document-body-' + buffer.documentId} value={buffer.body} rows={14} readOnly={locked||!!buffer.formEntry} onChange={event => change({ body: event.target.value })} />
    <fieldset disabled={locked||!!buffer.formEntry}><legend>양식 항목의 원문 위치</legend>{buffer.criteria.map(item => <label key={item.criterionId}>{item.title} 시작 줄<input type="number" min="1" value={buffer.content.sections.find(section => section.itemId === item.criterionId)?.anchor.slice(5) ?? ''} onChange={event => { const kept = buffer.content.sections.filter(section => section.itemId !== item.criterionId); change({ content: { ...buffer.content, sections: event.target.value ? [...kept, { itemId: item.criterionId, anchor: 'line:' + event.target.value }] : kept } }); }} /></label>)}</fieldset>
    <DocumentSourceRefs key={'DOCUMENT_SOURCES:'+epoch.current} client={client} projectId={buffer.projectId} session={session} generation={buffer.controlGeneration} value={buffer.content.sourceRefs} disabled={locked||approvalBusy||buffer.ownerUserId!==session.user.id} onAuthenticationLost={onAuthenticationLost} onChange={refs=>{const original=buffer,owner=context.current;managedChange(previous=>context.current===owner&&client.transport===owner.transport&&session.user.id===owner.user&&session.clientId===owner.clientId&&previous===original&&!previous.pending&&!previous.importState&&!previous.importPreparationId&&!previous.proposalState&&previous.ownerUserId===session.user.id?{...previous,content:{...previous.content,sourceRefs:refs},dirty:true,savedRef:null,failure:null}:previous);}}/>
    <DocumentAttachments key={JSON.stringify([buffer.projectId,session.user.id,session.clientId,buffer.documentId,buffer.baseVersion])} client={client} session={session} buffer={buffer} locked={locked} onChange={managedChange} onAuthenticationLost={onAuthenticationLost}/>
    <label htmlFor={'document-reason-' + buffer.documentId}>문서 변경 이유</label><textarea id={'document-reason-' + buffer.documentId} value={buffer.reason} rows={2} maxLength={20_000} readOnly={locked} onChange={event => change({ reason: event.target.value })} />
    <DocumentUploadApprovalEditor key={epoch.current} client={client} session={session} buffer={buffer} disabled={busy} onChange={managedChange} onBusy={setApprovalBusy} onAuthenticationLost={onAuthenticationLost}/>
    <div className="project-toolbar"><button disabled={busy || approvalBusy || !!buffer.pending?.uploadApproval&&!buffer.pending.uploadApproval.commandHash || !!buffer.proposalState || !!buffer.importState || !!buffer.importPreparationId || !buffer.pending && (!buffer.dirty || !buffer.title.trim() || !buffer.reason.trim())} onClick={() => { void save(); }}>{buffer.pending?.uploadApproval?.commandHash&&!buffer.pending.save&&!buffer.saveUncertain?'승인 결박된 원문으로 같은 저장 재개':buffer.pending ? '같은 저장 명령 결과 확인' : '새 초안 버전 저장'}</button>
      {buffer.documentId && !proposal ? <button disabled={locked || !buffer.dirty || !buffer.reason.trim() || buffer.title !== buffer.baseTitle || !sameStageRef(buffer.stageNodeRef ?? null, buffer.baseStageNodeRef ?? null)} onClick={() => { void propose(); }}>수정 제안으로 저장</button> : null}
      <button disabled={locked} onClick={() => { if (!buffer.dirty || confirm('이 문서의 미저장 편집 입력을 버릴까요?')) onChange(previous => previous === buffer ? null : previous); }}>편집 닫기</button></div>
  </section>;
}
