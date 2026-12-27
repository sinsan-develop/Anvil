import { Help } from '../../shell/Help.ts';
import {TransferPreparationRecordPanel} from './TransferPreparationRecordPanel.tsx';
import type {PreparationStorage} from './preparation-record-api.ts';
import type {TransferManifestStorage} from './transfer-manifest-api.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';
import {listStoredCheckpoints,readStoredCheckpoint} from '../session-detail/checkpoint-api.ts';
import type {ConfirmedAssignmentView} from '../workspace/assignment-confirmation-api.ts';
import {useLayoutEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {routeHref,sessionDetailHref} from '../../shell/routes.ts';
import type {PlanRef} from '../design-trace/work-plan-api.ts';
import {SessionDetailContent} from '../session-detail/SessionDetailPage.tsx';
import {PreparationHistory} from '../session-detail/PreparationHistory.tsx';
import {readTransferRecords,readTransferContext} from './transfer-read.ts';
import {TransferContextOriginals} from './TransferContextOriginals.tsx';
import {TransferTargetCandidates} from './TransferTargetCandidates.tsx';
import {validRef} from '../connections/api.ts';
import {ordered} from '../knowledge/review-view.ts';
import {readAssignmentResultPage,readAssignmentResult,type AssignmentResultPage,type ResultSummary,type SubmittedResultView} from '../session-detail/result-api.ts';
import {CheckpointJournalComparison} from '../session-detail/CheckpointJournalComparison.tsx';
import type {CheckpointStoredInspection} from '../session-detail/checkpoint-journal-comparison.ts';
type Records=NonNullable<Awaited<ReturnType<typeof readTransferRecords>>>;
type Context=NonNullable<Awaited<ReturnType<typeof readTransferContext>>>;
const labels={PURPOSE_REASON:'목적과 이유',RULES_SCOPE:'헌법과 범위',LATEST_INSTRUCTIONS:'최신 관련 지시',DECISIONS_REASON:'결정과 이유',CURRENT_POSITION:'현재 위치',ACTUAL_GAPS:'실제 공백',NEXT_ACTION:'다음 행동'};
/** 기존 기록과 불변 인계본을 확인하는 화면이다. */
export function TransferPreparationPage({selectedTarget,client,projectId,assignmentRef,onAuthenticationLost,session,preparation,manifestStorage,manifestRouteGeneration}:{selectedTarget?:{ref:PlanRef;current:()=>boolean}|null;client:ApiClient;projectId:string;assignmentRef?:PlanRef;onAuthenticationLost:()=>void;session?:DocumentSession;preparation?:PreparationStorage;manifestStorage?:TransferManifestStorage;manifestRouteGeneration?:Readonly<{current:number}>}){
 const [rawRecords,setRecords]=useState<Records|null>(null),[rawContext,setContext]=useState<Context|null>(null),[pending,setPending]=useState(false),[error,setError]=useState<string|null>(null);
 const sequence=useRef(0),flight=useRef(false),lost=useRef(onAuthenticationLost);lost.current=onAuthenticationLost;
 const key=JSON.stringify([projectId,assignmentRef]),latest=useRef(key);latest.current=key;
 const owner=useRef({client,transport:client.transport,key,session,csrf:session?.csrfToken,epoch:0}),recordOwner=useRef<object|null>(null),contextOwner=useRef<object|null>(null);if(owner.current.client!==client||owner.current.transport!==client.transport||owner.current.key!==key||owner.current.session!==session||owner.current.csrf!==session?.csrfToken)owner.current={client,transport:client.transport,key,session,csrf:session?.csrfToken,epoch:owner.current.epoch+1};const scope=owner.current,owned=()=>owner.current===scope&&client.transport===scope.transport;
 const records=owned()&&recordOwner.current===scope?rawRecords:null,context=owned()&&contextOwner.current===scope?rawContext:null;
 useLayoutEffect(()=>{setPending(false);flight.current=false;return()=>{sequence.current++;flight.current=false;};},[scope]);
 function begin(){const ticket=++sequence.current;flight.current=true;setPending(true);setError(null);return()=>owned()&&sequence.current===ticket&&latest.current===key;}
 function fail(cause:unknown,active:()=>boolean){if(!active())return;const e=cause instanceof ApiError?cause:new ApiError('TRANSFER_READ_INVALID');setRecords(null);setContext(null);setError(/^[A-Z_]{1,80}$/.test(e.code)?e.code:'TRANSFER_READ_INVALID');if(e.status===401)lost.current();}
 function finish(active:()=>boolean){if(active()){flight.current=false;setPending(false);}}
 async function read(){if(!owned()||!assignmentRef||flight.current)return;const selected=structuredClone(assignmentRef),active=begin();recordOwner.current=null;setRecords(null);setContext(null);try{const v=await readTransferRecords(client,projectId,selected,active);if(active()&&v){recordOwner.current=scope;setRecords(v);}}catch(e){fail(e,active);}finally{finish(active);}}
 async function inspect(ref:PlanRef){if(!owned()||!records?.detail.confirmed||flight.current)return;const expected=structuredClone(records.detail.confirmed.ref),selected=structuredClone(ref),active=begin();setContext(null);try{const v=await readTransferContext(client,projectId,expected,selected,active);if(active()&&v){contextOwner.current=scope;setContext(v);}}catch(e){fail(e,active);}finally{finish(active);}}
 return <section aria-label="읽기 인계 준비" lang="ko"><div className="title-row"><h2>읽기 인계 준비</h2><Help><span>단계책임자 임무의 기존 기록·대상 후보 조회입니다.</span><span>같은 Agent의 새 세션으로 이어받기는 임무 상세의 Agent 이해 확인에서 합니다.</span><span>총괄 교체와 다른 Agent로 이전은 아직 미구현입니다.</span></Help></div>
  <p role="status">실제 중지·쓰기 회수 미확인 · 이 화면은 기록 확인용이며 실제 이전·재개를 하지 않습니다. <Help>기존 기록을 읽어도 안전이나 이전 완료로 판정하지 않습니다.</Help></p>
  <ol aria-label="이전 단계"><li>기록·안전 상태: 기존 원문 조회만 제공</li><li>인계 내용: 준비기록 확인 및 불변 인계본 저장·조회</li><li>대상 도구: 보관 후보 비교만 제공 · 다른 Agent로 이전은 미구현</li><li>이해 대조·재개: 같은 Agent의 새 세션으로 이어받기는 임무 상세에서 진행</li></ol>
  <a href={assignmentRef?sessionDetailHref(projectId,assignmentRef):routeHref('session',projectId)}>임무 상세로 돌아가기</a>
  {assignmentRef?<><p>선택 임무 {assignmentRef.id} · v{assignmentRef.version} · {assignmentRef.contentHash}</p><button type="button" disabled={pending} onClick={()=>void read()}>{records||error?'인계 기록 다시 조회':'기존 인계 기록 조회'}</button></>:<p>임무 상세에서 고정 임무를 선택해 읽기 인계 준비로 이동하세요.</p>}
  {pending?<p role="status">고정 기록 조회 중 · 앞선 선택 원문 숨김</p>:null}{error?<p role="alert">{error} · 인계 기록 미확인. 다른 버전이나 빈 결과로 대체하지 않습니다.</p>:null}
  {records?<section aria-label="인계 기록 조회 결과"><SessionDetailContent detail={records.detail}/>
   {records.detail.confirmed&&session?<PreparationHistory client={client} confirmed={records.detail.confirmed} session={session} onAuthenticationLost={()=>{if(owned()&&recordOwner.current===scope)lost.current();}}/>:null}
   <div className="title-row"><h3>보관 맥락 후보</h3><Help><span>목록은 현재 의미 적합·전달 확인이 아닙니다.</span><span>현황 파일/실제 파일 차이·회수 공백은 임무 상세에서 별도 확인해야 합니다.</span></Help></div>
   {!records.contexts?<p>내용 확정 임무 없음 <Help>맥락 후보를 추정하지 않습니다.</Help></p>:<><p>조회 시각 {records.contexts.observedAt} · 읽은 후보 {records.contexts.items.length}개</p><ul>{records.contexts.items.map(item=><li key={item.ref.id}><p>{item.ref.id} · v{item.ref.version} · {item.ref.contentHash}</p><p>필수 누락 {item.missingRequired.length}개 · {item.currentCheck.state}</p><button type="button" disabled={pending} onClick={()=>void inspect(item.ref)}>고정 맥락 확인</button></li>)}</ul>{!records.contexts.items.length?<p>조회 범위의 맥락 후보 없음 <Help>인계 자료 완비나 작업 없음이 아닙니다.</Help></p>:null}{records.contexts.hasMore?<p>이전 후보가 더 있습니다 · 최근50건만 조회, 전체 인계 이력 아님</p>:null}</>}
  </section>:null}
  {records?.detail.confirmed&&records.detail.state&&session&&preparation&&!pending?<TransferPreparationRecordPanel selectedTarget={selectedTarget} client={client} session={session} confirmed={records.detail.confirmed} state={records.detail.state} contexts={records.contexts?.items.map(item=>item.ref)??[]} storage={preparation} manifestStorage={manifestStorage} manifestRouteGeneration={manifestRouteGeneration} onAuthenticationLost={onAuthenticationLost}/>:null}
  {records?.detail.confirmed&&!pending?<TransferCheckpointHistory client={client} confirmed={records.detail.confirmed} session={session} onUnavailable={e=>{sequence.current++;flight.current=false;setPending(false);setRecords(null);setContext(null);setError(e.code);if(e.status===401)lost.current();}}/>:null}
  {records?.detail.confirmed&&!pending?<TransferTargetCandidates key={JSON.stringify([projectId,records.detail.confirmed.ref])} client={client} confirmed={records.detail.confirmed} onAuthenticationLost={onAuthenticationLost}/>:null}
  {context&&!pending?<section aria-label="인계 맥락 고정 원문"><div className="title-row"><h3>선택 맥락의 보관 metadata 원문</h3><Help><span>이 metadata 조회만으로 본문을 수집하지 않습니다.</span><span>항목 원문은 아래에서 명시 선택하며 새 인계 manifest 저장·Agent 전달·자동 재개는 하지 않습니다.</span></Help></div><p>{context.ref.id} · v{context.ref.version} · {context.ref.contentHash}</p><p>현재 원문 대조 {context.currentCheck.state} · {context.currentCheck.issues.join(', ')||'추가 보고 없음 · 의미 적합 미확인'}</p><p>필수 누락 {context.manifest.missingRequired.length}개 · 실제 전달 0 · 안전/권한/예산 미검증</p><ul>{context.manifest.items.map(item=><li key={item.itemId}>{labels[item.category as keyof typeof labels]} ({item.category}) · {item.includedState} · {item.reason}</li>)}</ul><p>누락: {context.manifest.missingRequired.join(', ')||'당시 metadata상 없음 · 전체 맥락 완비 판정 아님'}</p><ul>{context.manifest.unverified.map(issue=><li key={issue}>{issue}</li>)}</ul><details><summary>고정 참조·누락·전달 계획 metadata</summary><pre>{JSON.stringify(context.manifest,null,2)}</pre></details></section>:null}
  {context&&!pending&&records?.detail.confirmed?<TransferContextOriginals key={JSON.stringify([records.detail.confirmed.ref,context.ref])} client={client} projectId={projectId} assignmentRef={records.detail.confirmed.ref} context={context} onUnavailable={e=>{sequence.current++;flight.current=false;setPending(false);setRecords(null);setContext(null);setError(e.code);if(e.status===401)lost.current();}}/>:null}
 </section>;
}

/** 보호 원문을 읽은 뒤 당시 선언만 표시한다. 누락을 빈 목록이나 완료로 해석하지 않는다. */
function CheckpointStateSummary({state}:{state:unknown}){
 const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
 const text=(v:unknown):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=20000&&v.isWellFormed();
 const sequence=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?String(v):'미확인';
 const s=object(state),position=object(s?.currentPosition),ack=object(s?.lastServerAck);
 function items(value:unknown){
  if(!Array.isArray(value)||value.length>200)return <p>미확인 · 항목 형상 또는 기록 없음</p>;
  const rows=value.map(object);
  if(rows.some(v=>!v||!text(v.itemId)||!text(v.description)||!Array.isArray(v.evidenceRefs)||v.evidenceRefs.length>200||!v.evidenceRefs.every(validRef)))return <p>미확인 · 항목 형상 또는 기록 없음</p>;
  return rows.length?<ul>{rows.map((v,i)=><li key={i}><span>{v!.itemId as string}</span> · {v!.description as string}</li>)}</ul>:<p>당시 기재 항목 없음 · 완료나 작업 없음 판정 아님</p>;
 }
 const forbidden=s?.forbiddenActions,decisions=s?.pendingDecisions;
 const validDecisions=Array.isArray(decisions)&&decisions.length<=200&&decisions.every(v=>{const d=object(v);return d&&text(d.decisionId)&&text(d.question)&&text(d.reason)&&typeof d.requiredFrom==='string'&&['HUMAN','COORDINATOR','STAGE_OWNER'].includes(d.requiredFrom);});
 return <section aria-label="기록 당시 작업 상태"><div className="title-row"><h4>기록 당시 작업 상태</h4><Help>사람이 기록한 선언이며 현재 진행·완료 인수·중지·회수·재개 가능 여부는 미확인입니다.</Help></div>
  <h5>기록 당시 위치</h5><p>{text(position?.description)?position.description:'미확인 · 위치 기록 없음'}</p>
  <h5>완료 주장 · 근거 인수 미확인</h5>{items(s?.completedItems)}
  <h5>진행 중</h5>{items(s?.inProgress)}<h5>남은 일</h5>{items(s?.remaining)}
  <h5>다음 행동</h5><p>{text(s?.nextAction)?s.nextAction:'미확인 · 다음 행동 기록 없음'}</p>
  <p>당시 로컬 순번 {sequence(s?.lastLocalSequence)} · 서버 ACK 순번 {sequence(ack?.sequence)} · 현재 전달 완료 미확인</p>
  <h5>판단 대기</h5>{validDecisions?<ul>{decisions.length?decisions.map((v,i)=><li key={i}>{v.decisionId} · {v.question} · {v.reason} · 요청 대상 {v.requiredFrom}</li>):<li>당시 기재 항목 없음 · 결정 완료 판정 아님</li>}</ul>:<p>미확인 · 판단 대기 기록 형상 확인 불가</p>}
  <h5>당시 금지 행동</h5>{Array.isArray(forbidden)&&forbidden.length<=200&&forbidden.every(text)?<ul>{forbidden.length?forbidden.map((v,i)=><li key={i}>{v}</li>):<li>당시 기재 없음 · 행동 허용 아님</li>}</ul>:<p>미확인 · 금지 행동 기록 형상 확인 불가</p>}
 </section>;
}

/** 기존 보호 GET의 명시 표시만 담당하며 저장·이전·재개를 실행하지 않는다. */
function TransferCheckpointHistory({client,confirmed,session,onUnavailable}:{client:ApiClient;confirmed:ConfirmedAssignmentView;session?:DocumentSession;onUnavailable:(error:ApiError)=>void}){
 const key=ordered([confirmed.projectId,confirmed.ref,session?.user.id??null,session?.clientId??null,session?.csrfToken??null]);
 const owner=useRef({client,transport:client.transport,key,session});if(owner.current.client!==client||owner.current.transport!==client.transport||owner.current.key!==key||owner.current.session!==session)owner.current={client,transport:client.transport,key,session};const scope=owner.current,active=()=>owner.current===scope&&client.transport===scope.transport;
 const[rawPage,setPage]=useState<{owner:object;value:NonNullable<Awaited<ReturnType<typeof listStoredCheckpoints>>>}|null>(null),[rawRecord,setRecord]=useState<{owner:object;value:CheckpointStoredInspection;ticket:number;current:()=>boolean}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),sequence=useRef(0),flight=useRef(false);
 useLayoutEffect(()=>{
  flight.current=false;setBusy(false);setError(null);
  const route=globalThis.location?.hash,hash=(value:string)=>{try{return new URL(value).hash;}catch{return null;}};
  const changed=(event:HashChangeEvent)=>{
   if(owner.current!==scope||client.transport!==scope.transport)return;
   const before=event.oldURL?hash(event.oldURL):route,after=event.newURL?hash(event.newURL):globalThis.location?.hash;
   if(before!==route||after!==route||globalThis.location?.hash!==route){
    sequence.current++;flight.current=false;setBusy(false);setError(null);setPage(null);setRecord(null);
   }
  };
  globalThis.addEventListener?.('hashchange',changed);
  return()=>{sequence.current++;flight.current=false;globalThis.removeEventListener?.('hashchange',changed);};
 },[scope]);
 const page=active()&&rawPage?.owner===scope?rawPage.value:null,selection=active()&&rawRecord?.owner===scope&&rawRecord.current()?rawRecord:null,record=selection?.value;
 async function run(action:(current:()=>boolean,ticket:number)=>Promise<void>){if(!active()||flight.current)return;flight.current=true;const ticket=++sequence.current,route=globalThis.location?.hash,current=()=>active()&&sequence.current===ticket&&globalThis.location?.hash===route;setBusy(true);setError(null);setRecord(null);try{await action(current,ticket);}catch(cause){if(!current())return;setPage(null);setRecord(null);const e=cause instanceof ApiError?cause:new ApiError('CHECKPOINT_RESPONSE_INVALID');setError(/^[A-Z_]{1,80}$/.test(e.code)?e.code:'CHECKPOINT_RESPONSE_INVALID');if([401,403,404].includes(e.status))onUnavailable(e);}finally{if(current()){flight.current=false;setBusy(false);}}}
 async function list(cursor:string|null){await run(async current=>{setPage(null);const v=await listStoredCheckpoints(client,confirmed,cursor,current);if(current()&&v)setPage({owner:scope,value:v});});}
 async function read(ref:Parameters<typeof readStoredCheckpoint>[2]){await run(async (current,ticket)=>{const v=await readStoredCheckpoint(client,confirmed,ref,current);if(current()&&v)setRecord({owner:scope,value:v,ticket,current});});}
 return <section aria-label="이전 작업현황 기록"><div className="title-row"><h3>이전 작업현황 기록</h3><Help><span>과거 사람의 선언입니다.</span><span>현재 사실·중지·쓰기 회수·인계 확정·새 writer·재개는 미확인입니다.</span><span>전체 프로젝트 저장량 검증 공급자 미연결로 신규 저장은 412로 차단됩니다.</span></Help></div><button type="button" disabled={busy} onClick={()=>void list(null)}>이전 작업현황 목록 조회</button>{busy?<p role="status">정확 확정 임무의 보관 기록 대조 중 · 이전 본문 숨김</p>:null}{error?<p role="alert">{error} · 보관 기록 미확인</p>:null}{page?<section aria-label="이전 작업현황 목록"><p>관측 시각 {page.observedAt}</p>{page.items.length?<ul>{page.items.map((item:any)=><li key={item.ref.id}><p>{item.recordedAt} · 순번 {item.serverSequence}</p><button type="button" disabled={busy} onClick={()=>void read(item.ref)}>작업현황 원문 {item.ref.id}</button></li>)}</ul>:<p>이 조회 범위의 보관 기록 없음 <Help>작업 없음이나 회수 완료가 아닙니다.</Help></p>}{page.hasMore?<button type="button" disabled={busy} onClick={()=>void list(page.nextCursor)}>더 이전 작업현황</button>:null}</section>:null}{record?<section aria-label="이전 작업현황 고정 원문"><p>{record.ref.id} · v{record.ref.version} · {record.ref.contentHash}</p><p>기록 시각 {record.snapshot.recordedAt} · 공유 감사 순번 {record.serverSequence}</p><p>당시 미확인: {record.snapshot.gaps.join(', ')}</p><Help showLabel>원문·hash 검산은 현재 사실·완료·안전한 이전·실행 허가가 아닙니다.</Help><CheckpointStateSummary state={record.snapshot.input?.state}/><pre>{record.recordText}</pre>{selection?<TransferCheckpointResults key={selection.ticket} client={client} confirmed={confirmed} stored={record} session={session} checkpointCurrent={selection.current} onUnavailable={onUnavailable}/>:null}<button type="button" onClick={()=>{sequence.current++;setRecord(null);}}>이전 작업현황 원문 닫기</button></section>:null}</section>;
}

/** 정확한 체크포인트와 제출 원문을 모두 선택한 경우에만 보관 비교를 제공한다. */
function TransferCheckpointResults({client,confirmed,stored,session,checkpointCurrent,onUnavailable}:{client:ApiClient;confirmed:ConfirmedAssignmentView;stored:CheckpointStoredInspection;session?:DocumentSession;checkpointCurrent:()=>boolean;onUnavailable:(error:ApiError)=>void}){
 const [page,setPage]=useState<AssignmentResultPage|null>(null),[result,setResult]=useState<SubmittedResultView|null>(null),[pending,setPending]=useState<string|null>(null),[error,setError]=useState<string|null>(null);
 const mounted=useRef(false),sequence=useRef(0),flight=useRef<string|null>(null),transport=useRef(client.transport).current;
 useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;sequence.current++;flight.current=null;};},[]);
 const active=()=>mounted.current&&checkpointCurrent()&&client.transport===transport;
 const executionRefs:unknown=stored.snapshot.input.state.executionRefs;
 const hasExecutions=Array.isArray(executionRefs)&&executionRefs.length>0&&executionRefs.length<=200&&executionRefs.every(validRef);
 const sameExecution=(ref:PlanRef)=>hasExecutions&&executionRefs.some(e=>ordered(e)===ordered(ref));
 const items=page?.items.filter(i=>sameExecution(i.executionRef))??[];
 async function load(key:string,read:(current:()=>boolean)=>Promise<void>){
  if(!active()||flight.current===key)return;
  flight.current=key;const ticket=++sequence.current,current=()=>active()&&ticket===sequence.current;
  setPending(key);setResult(null);setError(null);
  try{await read(current);}
  catch(cause){
   if(!current())return;
   const e=cause instanceof ApiError?cause:new ApiError('RESULT_RESPONSE_INVALID');
   setError(/^[A-Z_]{1,80}$/.test(e.code)?e.code:'RESULT_RESPONSE_INVALID');
   if([401,403,404].includes(e.status))onUnavailable(e);
  }finally{
   if(active()&&ticket===sequence.current){flight.current=null;setPending(null);}
  }
 }
 async function list(cursor:string|null){
  await load('page:'+cursor,async current=>{
   setPage(null);
   const value=await readAssignmentResultPage(client,confirmed.projectId,confirmed.ref,cursor,current);
   if(current()&&value)setPage(value);
  });
 }
 async function select(item:ResultSummary){
  if(!page?.items.includes(item)||!sameExecution(item.executionRef))return;
  await load('result:'+ordered(item.ref),async current=>{
   const value=await readAssignmentResult(client,confirmed.projectId,confirmed.ref,item,current);
   if(!current()||!value)return;
   const {scope,manifest}=value.snapshot;
   if(scope.projectId!==confirmed.projectId||ordered(scope.assignmentRef)!==ordered(confirmed.ref)||!sameExecution(scope.executionRef)||ordered(manifest.checkpointRef)!==ordered(stored.ref)){
    throw new ApiError('CHECKPOINT_RESULT_NOT_MATCHED');
   }
   setResult(value);
  });
 }
 const comparisonTicket=sequence.current;
 return <section aria-label="체크포인트 제출 결과 대조">
  <h4>체크포인트 제출 결과 대조</h4>
  {hasExecutions?<button type="button" onClick={()=>void list(null)}>체크포인트의 제출 결과 목록 조회</button>:<p>기록의 실행 참조 미확인 · 제출 결과와 대조할 수 없습니다.</p>}
  {pending?<p role="status">보관 제출 결과 조회 중</p>:null}
  {error?<p role="alert">{error} · 제출 결과와 체크포인트의 대응 미확인</p>:null}
  {page?<><p>보관 목록 조회 시각 {page.observedAt}{result?'':' · 체크포인트 참조 미대조'}</p>
   {items.length?<ul>{items.map(item=><li key={item.ref.id}><time dateTime={item.submittedAt}>{item.submittedAt}</time> · {item.submissionState} <button type="button" onClick={()=>void select(item)}>제출 결과 원문 대조 {item.ref.id}</button></li>)}</ul>:<p>이 페이지에 기록의 실행과 일치하는 제출 결과 없음</p>}
   {page.nextCursor!==null?<button type="button" onClick={()=>void list(page.nextCursor)}>이전 제출 결과 더 보기</button>:null}
  </>:null}
  {result?<CheckpointJournalComparison key={comparisonTicket} client={client} file={null} stored={stored} result={result} session={session} sourceMode="STORED_ONLY" isSourceCurrent={()=>active()&&comparisonTicket===sequence.current} onUnavailable={code=>{
   if(active()&&comparisonTicket===sequence.current)onUnavailable(new ApiError(code,code==='AUTH_REQUIRED'?401:403));
  }}/>:null}
 </section>;
}
