import { Help } from '../../shell/Help.ts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ApiClient, ApiError } from '../../api/client.ts';
import { documentControl, type DocumentSession } from '../design-trace/editor-api.ts';
import type { PlanRef } from '../design-trace/work-plan-api.ts';
import { ordered } from '../knowledge/review-view.ts';
import type { ConfirmedAssignmentView } from './assignment-confirmation-api.ts';
import { ContextKnowledgeOriginal } from './ContextKnowledgeOriginal.tsx';
import { ContextSourcePicker } from './ContextSourcePicker.tsx';
import { ContextDeliveryLimits, contextDeliveryLimitsValid } from './ContextDeliveryLimits.tsx';
import { ContextDeliveryParts } from './ContextDeliveryParts.tsx';
import { newContextPreparation, prepareContextWrite, sendContextPreparation, readContextPreparation, listContextPreparations, type ContextPreparationBuffer } from './context-api.ts';
import { contextObservation } from './context-observation.ts';
import { reuseContextPreparationInput } from './context-reuse.ts';
import {appendContextSourceToBuffer,contextSourceSelectionState,removeContextSourceFromBuffer} from './context-source-selection.ts';
import {ContextApprovalEditor} from './ContextApprovalEditor.tsx';
import {checkContextApprovalBinding} from './context-approval.ts';
import {editContextPreparationBuffer} from './context-preparation-edit.ts';
import type { ContextSourceSelection } from '../../../../server/modules/context/context-input.ts';

const labels = { PURPOSE_REASON: '목적과 이유', RULES_SCOPE: '헌법과 범위', LATEST_INSTRUCTIONS: '최신 관련 지시', DECISIONS_REASON: '결정과 이유', CURRENT_POSITION: '현재 위치', ACTUAL_GAPS: '실제 공백', NEXT_ACTION: '다음 행동' };
export interface OpenedContextSelection { ref: PlanRef; isCurrent: () => boolean }

export function WorkspaceContextPreparation({ client, confirmed, session, buffer, onChange, owner, busy, run, onOpenedContext }: { client: ApiClient; confirmed: ConfirmedAssignmentView; session: DocumentSession; buffer: ContextPreparationBuffer | null; onChange: Dispatch<SetStateAction<ContextPreparationBuffer | null>>; owner: boolean; busy: boolean; run: (action: () => Promise<void>) => void; onOpenedContext?: (selection: OpenedContextSelection | null) => void }) {
 const live=useRef({client,session,transport:client.transport,confirmed:ordered(confirmed.ref),binding:buffer?.bindingId,epoch:0});
 if(live.current.client!==client||live.current.session!==session||live.current.transport!==client.transport||live.current.confirmed!==ordered(confirmed.ref)||live.current.binding!==buffer?.bindingId)live.current={client,session,transport:client.transport,confirmed:ordered(confirmed.ref),binding:buffer?.bindingId,epoch:live.current.epoch+1};
 const epoch=live.current.epoch,transport=client.transport;
 const alive = useRef(true), sequence = useRef(0); useEffect(() => { alive.current = true; return () => { alive.current = false; sequence.current++; }; }, []);
 const routeEpoch=useRef(0),renderedRoute=useRef(typeof window==='undefined'?'':window.location.hash).current;
 useEffect(()=>{
  const routeChanged=()=>{routeEpoch.current++;};
  window.addEventListener('hashchange',routeChanged);
  return ()=>{window.removeEventListener('hashchange',routeChanged);routeEpoch.current++;};
 },[]);
 const [original,setOriginal]=useState<{itemId:string;nonce:number;contextId:string;kind:ContextSourceSelection['kind']}|null>(null);
 const [selected, setSelected] = useState<keyof typeof labels>('PURPOSE_REASON');
 const [{ opened, page }, observe] = useReducer(contextObservation, { sequence: 0, opened: null, page: null });
 const renderedSequence=sequence.current,renderedRouteEpoch=routeEpoch.current;
 const begin = () => { const next = ++sequence.current; onOpenedContext?.(null); observe({ kind: 'BEGIN', sequence: next }); return next; };
 const current = (ticket: number) => alive.current && sequence.current === ticket && live.current.epoch===epoch && client.transport===transport;
 const bound = !buffer || buffer.projectId === confirmed.projectId && buffer.ownerUserId === session.user.id && buffer.ownerClientId === session.clientId;
 const sameTarget = !buffer || ordered(buffer.assignmentRef) === ordered(confirmed.ref);
 const update = (change: (current: ContextPreparationBuffer) => ContextPreparationBuffer) => { const binding = buffer?.bindingId; onChange(current => current && current.bindingId === binding && current.ownerUserId===session.user.id && current.ownerClientId===session.clientId && current.controlGeneration===buffer?.controlGeneration && ordered(current.input)===ordered(buffer?.input) && ordered(current.pending)===ordered(buffer?.pending) ? change(current) : current); };
 async function prepare() {
  if (!owner || !bound || buffer?.pending || buffer?.uncertain || buffer?.dirty && !confirm('미저장 맥락 준비 입력을 버리고 새로 준비할까요?')) return;
  const ticket = begin();
  const generation = await documentControl(client, confirmed.projectId, session); if (!current(ticket)) return;
  const next = newContextPreparation(confirmed, session, generation), previous = buffer?.bindingId ?? null;
  onChange(current => (current?.bindingId ?? null) === previous ? next : current);
 }
 async function save() {
  if (!buffer || !owner || !bound || !sameTarget || buffer.resultRef) return;
  if (!contextDeliveryLimitsValid(buffer.input.limits)) throw new ApiError('CONTEXT_INPUT_INVALID');
  const ticket = begin();
  const previouslyUncertain = !!buffer.pending && buffer.uncertain;
  try {
   const generation = await documentControl(client, confirmed.projectId, session); if (!current(ticket)) return;
   if (generation !== buffer.controlGeneration) throw new ApiError('CONTROL_GENERATION_CONFLICT', 409);
   await checkContextApprovalBinding(buffer,session);if(!current(ticket))return;
   const command = prepareContextWrite(buffer, session);
   const apply=(change:(b:ContextPreparationBuffer)=>ContextPreparationBuffer)=>onChange(b=>b&&b.bindingId===buffer.bindingId&&b.ownerUserId===session.user.id&&b.ownerClientId===session.clientId&&b.controlGeneration===buffer.controlGeneration&&ordered(b.input)===ordered(command.payload)&&(b.pending===null||ordered(b.pending)===ordered(command))?change(b):b);
   apply(current => ({ ...current, pending: command, uncertain: true, failure: null, result: null }));
   const resultRef = await sendContextPreparation(client, command, session.csrfToken); if (!current(ticket)) return;
   apply(current => ({ ...current, pending: null, resultRef, result: null, uncertain: false, dirty: false, failure: null }));
  } catch (cause) {
   if (!current(ticket)) return; const failure = cause instanceof ApiError ? cause : new ApiError('RESPONSE_INVALID');
   onChange(b=>b&&b.bindingId===buffer.bindingId&&b.ownerUserId===session.user.id&&b.ownerClientId===session.clientId&&b.controlGeneration===buffer.controlGeneration&&ordered(b.input)===ordered(buffer.input)&&(!buffer.pending||ordered(b.pending)===ordered(buffer.pending))?{...b,failure:{code:failure.code,status:failure.status},uncertain:previouslyUncertain||failure.status===0||failure.status>=500||['RESPONSE_INVALID','CONTEXT_INTEGRITY_FAILED'].includes(failure.code)}:b); throw failure;
  }
 }
 async function read(ref: PlanRef) {
  if (!bound || !sameTarget || (onOpenedContext && (!current(renderedSequence)||routeEpoch.current!==renderedRouteEpoch||window.location.hash!==renderedRoute))) return;
  const ticket=begin(),route=routeEpoch.current;
  const isCurrent=()=>current(ticket)&&(!onOpenedContext||routeEpoch.current===route&&window.location.hash===renderedRoute);
  try{
   const value=await readContextPreparation(client,confirmed.projectId,ref);if(!isCurrent())return;
   if(ordered(value.manifest.assignmentRef)!==ordered(confirmed.ref))throw new ApiError('CONTEXT_ASSIGNMENT_INVALID');
   observe({kind:'OPENED',sequence:ticket,value});
   onOpenedContext?.({ref:value.ref,isCurrent});
  }catch(error){if(isCurrent())throw error;}
 }
 async function list() { const ticket = begin(); const value = await listContextPreparations(client, confirmed.projectId, confirmed.ref); if (current(ticket)) observe({ kind: 'LISTED', sequence: ticket, value }); }
 async function reuse(ref: PlanRef) {
  if (!owner || !bound || !sameTarget || buffer?.pending || buffer?.uncertain || buffer?.dirty && !confirm('미저장 맥락 준비 입력을 버리고 이 후보의 선택·한도로 새 입력을 만들까요?')) return;
  const previous=buffer,ticket=begin();
  const next=await reuseContextPreparationInput(client,confirmed,session,ref,()=>current(ticket));if(!next||!current(ticket))return;
  onChange(value=>value===previous&&!value?.pending&&!value?.uncertain?next:value);
 }
 const locked = busy || !owner || !bound || !sameTarget || !!buffer?.pending || !!buffer?.uncertain || !!buffer?.resultRef;
 const selectionState=buffer?contextSourceSelectionState(buffer.input,selected):'SLOT_MISSING';
 const rulesSource = useMemo(() => ({buffer, owner, bound, sameTarget, epoch, selected}), [buffer, owner, bound, sameTarget, epoch, selected]);
 const committedRulesSource = useRef<typeof rulesSource | null>(null);
 useLayoutEffect(() => {
  committedRulesSource.current = rulesSource;
  return () => { committedRulesSource.current = null; };
 }, [rulesSource]);
 const rulesSourceCurrent = useCallback(() => committedRulesSource.current === rulesSource && live.current.epoch === epoch
  && client.transport === transport && rulesSource.selected === 'RULES_SCOPE' && rulesSource.owner && rulesSource.bound && rulesSource.sameTarget,
 [rulesSource, epoch, client, transport]);
 function attach(selection: ContextSourceSelection) {
  if (locked) return;
  if (selected === 'RULES_SCOPE') {
   if (!rulesSourceCurrent()) return;
   onChange(current => current === buffer && rulesSourceCurrent() ? appendContextSourceToBuffer(current,buffer,session,selected,selection) : current);
  } else onChange(current => appendContextSourceToBuffer(current,buffer,session,selected,selection));
 }
 return <section aria-label="임무 맥락 준비"><div className="title-row"><h6>임무 맥락 준비</h6><Help>Agent 전달·실행 허가 아님 · 예산·선정의 의미·최신 관련 지시 전체성은 미확인입니다.</Help></div>
  <button disabled={busy || !owner || !bound || !!buffer?.pending || !!buffer?.uncertain} onClick={() => run(prepare)}>새 맥락 준비 입력</button><button disabled={busy || !bound || !sameTarget} onClick={() => run(list)}>확정 임무의 준비 후보 목록</button>
  {!bound ? <p>보관 입력의 사용자·기기가 다릅니다. <Help>원 입력과 미확인 명령은 유지합니다.</Help></p> : !sameTarget ? <p>원 임무로 돌아가세요. <Help>보관 준비의 확정 임무가 다릅니다.</Help></p> : buffer ? <>
   <p>고정 임무 {buffer.assignmentRef.id} · v{buffer.assignmentRef.version} · {buffer.assignmentRef.contentHash}</p><p>예산 참조 {buffer.budgetRef ? '있음 · 실제 예산 미검증' : '없음 · BUDGET_UNVERIFIED'}</p>
   <fieldset disabled={locked}><legend>필수 맥락과 선택 이유</legend>{buffer.input.slots.map(slot => <fieldset key={slot.code}><legend>{labels[slot.code]}</legend><p>{slot.sources.length ? '선택 원문 ' + slot.sources.length + '개 · 현재 권한/효력은 저장 시 재확인' : '원문 미선택 · 필수 누락'}</p>
    <ul>{slot.sources.map(source => <li key={ordered(source)}>{source.kind} · {source.kind === 'USER_INSTRUCTION' ? source.messageRef.id : source.versionRef.id} · {source.kind === 'USER_INSTRUCTION' ? '불변 발언' : 'v' + source.versionRef.version}<code>{source.kind === 'USER_INSTRUCTION' ? source.messageRef.contentHash : source.versionRef.contentHash}</code><button type="button" disabled={locked} onClick={() => {if(locked)return;onChange(current=>removeContextSourceFromBuffer(current,buffer,session,slot.code,source));}}>이 원문 선택 해제</button></li>)}</ul>
    <label>{labels[slot.code]} 선택/미선택 이유<textarea maxLength={20000} value={slot.reason} onChange={event=>{const value=event.target.value;onChange(current=>editContextPreparationBuffer(current,buffer,session,{kind:'SLOT_REASON',code:slot.code,value}));}} /></label>
   </fieldset>)}<label>원문을 추가할 필수 슬롯<select value={selected} onChange={event => setSelected(event.target.value as keyof typeof labels)}>{Object.entries(labels).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
    {selectionState==='SLOT_FULL'?<p role="status">이 슬롯은 원문 1개만 선택합니다. 조회는 가능하며, 다른 원문을 추가하려면 기존 선택을 먼저 해제하세요.</p>:selectionState==='TOTAL_FULL'?<p role="status">전체 원문 선택 200개에 도달했습니다. 조회는 가능하며, 추가하려면 기존 선택을 먼저 해제하세요.</p>:null}
    <ContextSourcePicker key={selected + ':' + buffer.bindingId + ':' + epoch} client={client} projectId={confirmed.projectId} taskRef={confirmed.snapshot.definition.taskRef} code={selected} disabled={locked} isSourceCurrent={selected==='RULES_SCOPE'?rulesSourceCurrent:undefined} selectionBlocked={selectionState!=='AVAILABLE'} run={run} onSelect={attach} />
    <label>준비 이유<textarea maxLength={20000} value={buffer.input.reason} onChange={event=>{const value=event.target.value;onChange(current=>editContextPreparationBuffer(current,buffer,session,{kind:'PREPARATION_REASON',value}));}} /></label>
    <ContextDeliveryLimits limits={buffer.input.limits} disabled={locked} onChange={(limits,field)=>onChange(current=>editContextPreparationBuffer(current,buffer,session,{kind:'DELIVERY_LIMIT',field,value:limits[field]}))}/>
   </fieldset>
   {!buffer.resultRef ? <button disabled={busy || !owner || !sameTarget || !contextDeliveryLimitsValid(buffer.input.limits)} onClick={() => run(save)}>{buffer.pending ? '같은 준비 명령 결과 확인' : '준비 저장'}</button> : <><p>준비 저장 영수증 확인 · 본문/현재 상태는 별도 재조회</p><button disabled={busy} onClick={() => run(() => read(buffer.resultRef!))}>저장 후보 정확 재조회</button></>}
   {buffer.pending&&!buffer.resultRef?<ContextApprovalEditor client={client} session={session} buffer={buffer} disabled={busy||!owner||!bound||!sameTarget} update={change=>onChange(b=>b&&b.bindingId===buffer.bindingId&&b.ownerUserId===session.user.id&&b.ownerClientId===session.clientId&&b.controlGeneration===buffer.controlGeneration&&ordered(b.pending)===ordered(buffer.pending)&&ordered(b.input)===ordered(buffer.input)?change(b):b)} onAuthenticationLost={()=>run(async()=>{throw new ApiError('AUTH_REQUIRED',401);})}/>:null}
   {buffer.closedContextApprovals?.length?<p>종결 승인·원명령 보존 {buffer.closedContextApprovals.length}건 · 서버 이력은 유지합니다.</p>:null}
   {buffer.pending ? <p>미확인 명령 {buffer.pending.commandId} · 원입력 보존 · 자동 재발행 없음</p> : null}{buffer.failure ? <p role="alert">{buffer.failure.code} · 입력과 명령을 보존했습니다.</p> : null}
   {buffer.pending && buffer.failure && !buffer.uncertain && !buffer.contextApproval ? <button disabled={busy} onClick={() => { if (confirm('거절된 원 명령을 확인했습니다. 보존한 입력을 수정할까요?')) update(current => ({ ...current, pending: null, failure: null })); }}>거절 확인 후 입력 수정</button> : null}
  </> : <p>확정 임무의 준비 입력은 아직 없습니다.</p>}
  {opened && bound && sameTarget ? <section aria-label="저장 맥락 metadata"><p>이번 조회 원문 대조: {opened.currentCheck.state} · {opened.observedAt} · 실행 준비 판정 아님</p><p>필수 누락: {opened.manifest.missingRequired.join(', ') || '당시 metadata상 없음 · 의미/예산 미검증'}</p><ul>{opened.manifest.items.map(item => <li key={item.itemId}>{labels[item.category as keyof typeof labels]} · 당시 {item.includedState} · {item.reason}{item.includedState==='INCLUDED'&&opened.manifest.sourceBindings.find(b=>b.itemId===item.itemId)?.selection?<button type="button" disabled={busy} onClick={()=>setOriginal(o=>({itemId:item.itemId,contextId:opened.ref.id,kind:opened.manifest.sourceBindings.find(b=>b.itemId===item.itemId)!.selection!.kind,nonce:(o?.nonce??0)+1}))}>선택 {opened.manifest.sourceBindings.find(b=>b.itemId===item.itemId)?.selection?.kind==='KNOWLEDGE_VERSION'?'지식':opened.manifest.sourceBindings.find(b=>b.itemId===item.itemId)?.selection?.kind==='DOCUMENT_VERSION'?'문서':'지시'} 원문 보기: {item.itemId}</button>:null}</li>)}</ul><p>계획 부분 {opened.manifest.deliveryPlan.parts.length}개 · 실제 전달0</p><ul>{opened.manifest.unverified.map(issue => <li key={issue}>{issue}</li>)}</ul>
   <ContextDeliveryParts parts={opened.manifest.deliveryPlan.parts} />
   {original?.contextId===opened.ref.id?<ContextKnowledgeOriginal key={opened.ref.contentHash+':'+original.nonce} client={client} projectId={confirmed.projectId} contextRef={opened.ref} assignmentRef={confirmed.ref} itemId={original.itemId} kind={original.kind} onClose={()=>setOriginal(null)} onFailure={error=>run(async()=>{throw error;})}/>:null}
   <button disabled={busy||!owner||!!buffer?.pending||!!buffer?.uncertain} onClick={()=>run(()=>reuse(opened.ref))}>이 후보의 선택·한도로 새 입력</button><Help showLabel>원 저장본은 유지하며 새 준비 이유를 입력해 별도로 저장합니다. 현재 원문 효력·예산·실행 준비가 확인되는 것은 아닙니다.</Help>
  </section> : null}
  {page && bound && sameTarget ? <><ul>{page.items.map(item => <li key={item.ref.id}>{item.ref.id} · {item.currentCheck.state} · 누락 {item.missingRequired.length}개<button disabled={busy} onClick={() => run(() => read(item.ref))}>이 후보 정확 재조회</button></li>)}</ul>{page.hasMore ? <p>이전 후보가 더 있습니다 · 최근50건만 조회, 전체 이력 조회 아님</p> : null}</> : null}
 </section>;
}
