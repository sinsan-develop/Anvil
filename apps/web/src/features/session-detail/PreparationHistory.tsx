import { Help } from '../../shell/Help.ts';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';
import type {ConfirmedAssignmentView} from '../workspace/assignment-confirmation-api.ts';
import {readPreparationHistoryPage,readPreparationOriginal,type PreparationHistoryPage,type PreparationSummary,type PreparationOriginal,type WorkUnderstandingBasis} from './preparation-history-api.ts';
import {ordered} from '../knowledge/review-view.ts';
import {readCapabilityReport,type CapabilityReportView} from '../connections/capability-report-api.ts';
import {readExactNormalUnderstandingReview,understandingLabels,type NormalUnderstandingReview} from './understanding-history-api.ts';
type Position={cursor:string|null;history:(string|null)[]};
const first=():Position=>({cursor:null,history:[]});
const errorCode=(e:unknown)=>e instanceof ApiError&&/^[A-Z_]{1,80}$/.test(e.code)?e.code:'PREPARATION_HISTORY_RESPONSE_INVALID';
type WorkReviewBasis=Pick<WorkUnderstandingBasis,'scope'|'reviewRef'>;
const fullRef=(value:{id:string;version:number;contentHash:string})=>`${value.id} · v${value.version} · ${value.contentHash}`;
export function WorkPreparationUnderstandingSource({client,basis,onAuthenticationLost,isSourceCurrent,matchesSource}:{client:ApiClient;basis:WorkReviewBasis;onAuthenticationLost:()=>void;isSourceCurrent?:()=>boolean;matchesSource?:(review:NormalUnderstandingReview)=>boolean}){
 const key=ordered([basis.scope,basis.reviewRef]),transport=client.transport,context=useRef({key,client,transport,epoch:0});if(context.current.key!==key||context.current.client!==client||context.current.transport!==transport)context.current={key,client,transport,epoch:context.current.epoch+1};const owner=context.current;
 const sequence=useRef(0),alive=useRef(false),lost=useRef(onAuthenticationLost),sourceCurrent=useRef(isSourceCurrent);lost.current=onAuthenticationLost;sourceCurrent.current=isSourceCurrent;
 const [loaded,setLoaded]=useState<{owner:typeof owner;pending:boolean;value:NormalUnderstandingReview|null;error:string|null}|null>(null),shown=loaded?.owner===owner&&isSourceCurrent?.()!==false?loaded:null;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;sequence.current++;};},[]);
 async function inspect(){
  const ticket=++sequence.current,current=()=>alive.current&&context.current===owner&&sequence.current===ticket&&client.transport===owner.transport&&sourceCurrent.current?.()!==false;
  if(!current())return;
  setLoaded({owner,pending:true,value:null,error:null});
  try{
   const value=await readExactNormalUnderstandingReview(client,basis.scope,basis.reviewRef,current);if(!current())return;
   if(!value){setLoaded({owner,pending:false,value:null,error:'UNDERSTANDING_HISTORY_UNAVAILABLE'});return;}
   if(matchesSource&&!matchesSource(value))throw new ApiError('UNDERSTANDING_HISTORY_RESPONSE_INVALID');
   setLoaded({owner,pending:false,value,error:null});
  }
  catch(cause){if(!current())return;const code=cause instanceof ApiError&&/^[A-Z_]{1,80}$/.test(cause.code)?cause.code:'UNDERSTANDING_HISTORY_RESPONSE_INVALID';setLoaded({owner,pending:false,value:null,error:code});if(cause instanceof ApiError&&cause.status===401)lost.current();}
 }
 const review=shown?.value?.snapshot;
 return <section aria-label="정착 WORK 이해 판단 원문 검산"><div className="title-row"><h5>정착 이해 판단</h5><Help><span>명시한 과거 판단만 읽습니다.</span><span>현재 실행·재개 허가가 아닙니다.</span></Help></div><p>{fullRef(basis.reviewRef)}</p>
  <button type="button" disabled={shown?.pending===true} onClick={()=>void inspect()}>정착 이해 판단 원문 검산</button>
  {shown?.pending?<p role="status">정착 이해 판단 검산 중 · 이전 본문 숨김</p>:null}
  {shown?.error?<p role="alert">{shown.error} · 지정한 판단 미확인 · 최신 판단으로 대체하지 않습니다.</p>:null}
  {review?<article aria-label="정착 WORK 이해 판단 검산 결과"><p>{review.outcome==='ACCEPTED'?'정착 당시 6항목 적합':'정착 당시 불일치·부족 포함'} · 현재 판정 아님</p><p>정착 이유: {review.input.reason}</p><ul>{review.input.items.map(item=><li key={item.code}><h6>{understandingLabels[item.code]}</h6><p>{item.judgement} · {item.reason}</p><p>기준 검산 근거</p><ul>{item.sourceRefs.map(value=><li key={ordered(value)}>{fullRef(value)}</li>)}</ul><p>응답 검산 근거</p><ul>{item.responsePartRefs.map(value=><li key={ordered(value)}>{fullRef(value)}</li>)}</ul></li>)}</ul></article>:null}
 </section>;
}
export function PreparationHistory({client,confirmed,session,onAuthenticationLost}:{client:ApiClient;confirmed:ConfirmedAssignmentView;session:DocumentSession;onAuthenticationLost:()=>void}){
 const csrf=session.csrfToken,key=ordered([confirmed.projectId,confirmed.ref,session.user.id,session.clientId,csrf]),transport=client.transport;
 const context=useRef({key,client,transport,epoch:0});if(context.current.key!==key||context.current.client!==client||context.current.transport!==transport)context.current={key,client,transport,epoch:context.current.epoch+1};const owner=context.current;
 const sequence=useRef(0),originalSequence=useRef(0),lost=useRef(onAuthenticationLost);lost.current=onAuthenticationLost;
 const [opened,setOpened]=useState<typeof owner|null>(null),[target,setTarget]=useState<Position>(first),[position,setPosition]=useState<Position>(first),[attempt,setAttempt]=useState(0);
 const [loaded,setLoaded]=useState<{owner:typeof owner;attempt:number;value:PreparationHistoryPage|null;error:string|null}|null>(null);
 const [successfulSelection,setSuccessfulSelection]=useState<{owner:typeof owner;position:Position;item:PreparationSummary}|null>(null);
 const [selection,setSelection]=useState<{owner:typeof owner;item:PreparationSummary;attempt:number}|null>(null),[original,setOriginal]=useState<{selection:NonNullable<typeof selection>;value:PreparationOriginal|null;error:string|null}|null>(null);
 const reportSequence=useRef(0),alive=useRef(false);
 const [report,setReport]=useState<{binding:NonNullable<typeof original>;pending:boolean;value:CapabilityReportView|null;error:string|null}|null>(null);
 useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;sequence.current++;originalSequence.current++;reportSequence.current++;};},[]);
 const currentOwner=()=>alive.current&&context.current===owner&&client.transport===owner.transport&&session.csrfToken===csrf;
 const open=opened===owner,current=open&&loaded?.owner===owner&&loaded.attempt===attempt?loaded:null,page=current?.value??null,selected=selection?.owner===owner?selection:null,shown=page&&selected&&original?.selection===selected?original:null;
 const reportBinding=useRef(shown);reportBinding.current=shown;const reportShown=shown?.value&&report?.binding===shown?report:null;
 const shownTicket=originalSequence.current,sourceCurrent=()=>currentOwner()&&reportBinding.current===shown&&originalSequence.current===shownTicket;
 async function inspectCapability(){
  if(!currentOwner()||!shown?.value||shown.value.snapshot.intent.connectionKind==='REGISTERED_DEFINITION')return;const binding=shown,ticket=++reportSequence.current,pid=confirmed.projectId,intent=structuredClone(shown.value.snapshot.intent),reference=structuredClone(intent.capabilityRef);
  const active=()=>currentOwner()&&reportBinding.current===binding&&reportSequence.current===ticket;
  setReport({binding,pending:true,value:null,error:null});
  try{if(reference.version!==1)throw new ApiError('HUMAN_CAPABILITY_VERSION_UNSUPPORTED');const value=await readCapabilityReport(client,pid,reference);if(!active())return;if(ordered(value.snapshot.claim.connectionRef)!==ordered(intent.connectionRef)||ordered(value.snapshot.claim.environmentRef)!==ordered(intent.environmentRef))throw new ApiError('HUMAN_CAPABILITY_TARGET_MISMATCH');setReport({binding,pending:false,value,error:null});}
  catch(cause){if(!active())return;const code=cause instanceof ApiError&&cause.status===404?'HUMAN_CAPABILITY_NOT_CONFIRMED':errorCode(cause);setReport({binding,pending:false,value:null,error:code});if(cause instanceof ApiError&&cause.status===401)lost.current();}
 }
 useEffect(()=>{if(!open||!currentOwner())return;const ticket=++sequence.current,still=()=>currentOwner()&&sequence.current===ticket;let active=true;
 readPreparationHistoryPage(client,confirmed.projectId,confirmed.ref,target.cursor,()=>active&&still()).then(value=>{if(active&&still()&&value){setPosition(target);setLoaded({owner,attempt,value,error:null});if(successfulSelection?.owner===owner&&ordered(successfulSelection.position)===ordered(target)){const exact=value.items.find(item=>ordered(item)===ordered(successfulSelection.item));if(exact)setSelection({owner,item:exact,attempt});else setSuccessfulSelection(null);}else setSuccessfulSelection(null);}}).catch(cause=>{if(!active||!still())return;setLoaded({owner,attempt,value:null,error:errorCode(cause)});setSelection(null);setOriginal(null);if(cause instanceof ApiError&&[401,403,404].includes(cause.status))setSuccessfulSelection(null);if(cause instanceof ApiError&&cause.status===401)lost.current();});return()=>{active=false;};
 },[client,owner,open,attempt,target,confirmed.projectId,confirmed.ref]);
 useEffect(()=>{if(!open||!page||!selected||!currentOwner())return;const ticket=++originalSequence.current,still=()=>currentOwner()&&originalSequence.current===ticket;let active=true;
 readPreparationOriginal(client,confirmed.projectId,confirmed.ref,selected.item,()=>active&&still()).then(value=>{if(active&&still()&&value){setOriginal({selection:selected,value,error:null});setSuccessfulSelection({owner,position,item:selected.item});}}).catch(cause=>{if(!active||!still())return;setOriginal({selection:selected,value:null,error:errorCode(cause)});if(cause instanceof ApiError&&[401,403,404].includes(cause.status)){setSuccessfulSelection(null);setLoaded({owner,attempt,value:null,error:errorCode(cause)});setSelection(null);if(cause.status===401)lost.current();}});return()=>{active=false;};
 },[client,owner,open,page,selected,confirmed.projectId,confirmed.ref,attempt]);
 function navigate(next:Position){sequence.current++;originalSequence.current++;reportSequence.current++;setSelection(null);setOriginal(null);setLoaded(null);setTarget(next);setAttempt(v=>v+1);}
 function close(){sequence.current++;originalSequence.current++;reportSequence.current++;setOpened(null);setLoaded(null);setSelection(null);setOriginal(null);setSuccessfulSelection(null);}
 return <section className="status-card" aria-label="전체 실행 준비 이력" lang="ko"><div className="title-row"><h3>전체 준비 이력</h3><Help>저장된 과거 준비이며 현재 권한·실행 준비 완료·제어 세대는 미확인입니다.</Help></div>
 {!open?<button type="button" onClick={()=>{if(!currentOwner())return;setOpened(owner);setPosition(first());navigate(first());}}>전체 준비 이력 열기</button>:<><button type="button" onClick={close}>전체 준비 이력 닫기</button><button type="button" onClick={()=>navigate(first())}>준비 이력 첫 페이지 새로고침</button>
 {!current?<p role="status">준비 이력 조회 중 · 이전 자료 숨김</p>:null}{current?.error?<><p role="alert">{current.error} · 준비 이력 미확인</p><button type="button" onClick={()=>navigate(target)}>같은 준비 페이지 재시도</button>{successfulSelection?.owner===owner?<button type="button" onClick={()=>navigate(successfulSelection.position)}>직전 성공 준비 페이지·선택 다시 확인</button>:null}</>:null}
 {page?<><p>준비 이력 {position.history.length+1}페이지 · 현재 실행 허가 아님</p><button type="button" disabled={!position.history.length} onClick={()=>navigate({cursor:position.history.at(-1)??null,history:position.history.slice(0,-1)})}>더 최근 준비 보기</button>{page.items.length?<ul>{page.items.map(item=><li key={item.ref.id}><button type="button" aria-pressed={selected?.item.ref.id===item.ref.id} onClick={()=>{if(!currentOwner())return;originalSequence.current++;reportSequence.current++;setOriginal(null);setSelection({owner,item,attempt:(selected?.attempt??0)+1});}}>준비 원문 {item.ref.id}</button><p>{item.mode} · {item.checkedAt} · 부족 항목: {item.missingConditions.join(', ')}</p></li>)}</ul>:<p>조회된 과거 준비 기록 없음 · 미수행/완료 판정 아님</p>}{page.nextCursor?<button type="button" onClick={()=>navigate({cursor:page.nextCursor,history:[...position.history,position.cursor]})}>더 이전 준비 보기</button>:<p>조회된 범위의 더 이전 준비 없음</p>}</>:null}
 {page&&selected&&!shown?<p role="status">선택 준비 원문 검산 중 · 이전 본문 숨김</p>:null}{shown?.error?<p role="alert">{shown.error} · 원문 미확인</p>:null}
 {shown?.value?<article aria-label="선택 준비 고정 원문"><h4>준비 원문 · NOT_AUTHORIZED</h4><p>{shown.value.ref.id} · v{shown.value.ref.version} · {shown.value.ref.contentHash}</p><pre>{JSON.stringify(shown.value.snapshot,null,2)}</pre>
 <section aria-label="선택 준비의 사람 능력보고">{shown.value.snapshot.intent.connectionKind==='REGISTERED_DEFINITION'&&<p>원 능력 참조만 보존한 등록 준비입니다. <Help>능력·예산은 미검증이며 실행 허가가 아닙니다.</Help></p>}<p>능력 참조 {shown.value.snapshot.intent.capabilityRef.id} · v{shown.value.snapshot.intent.capabilityRef.version} · {shown.value.snapshot.intent.capabilityRef.contentHash}</p><button type="button" title="사람 주장 조회이며 실측·실행 허가가 아닙니다. 이 참조가 사람보고에 속하는지는 조회로 확인합니다." onClick={()=>void inspectCapability()} disabled={shown.value.snapshot.intent.connectionKind==='REGISTERED_DEFINITION'}>사람 능력보고 확인</button><button type="button" onClick={()=>{reportSequence.current++;setReport(null);}}>능력보고 닫기</button>
 {reportShown?.pending?<p role="status">사람 능력보고 조회 중 · 이전 보고 숨김</p>:null}
 {reportShown?.error?<p role="alert">{reportShown.error} · {reportShown.error==='HUMAN_CAPABILITY_NOT_CONFIRMED'?'해당 참조의 사람보고 미확인':reportShown.error==='HUMAN_CAPABILITY_TARGET_MISMATCH'?'선택 준비와 대상 불일치·미확인':'사람보고 미확인'} · 준비 원문은 유지됩니다.</p>:null}
 {reportShown?.value?<section aria-label="선택 준비 능력보고 원문"><div className="title-row"><h5>사람의 원주장 · 실측/실행 허가 아님</h5><Help>서버: UNVERIFIED · CANDIDATE_ONLY · executionAuthorized=false · dispatchPerformed=false</Help></div><p>{reportShown.value.ref.id} · v{reportShown.value.ref.version} · {reportShown.value.ref.contentHash}</p><p>보관 {reportShown.value.snapshot.recordedAt} · 관측 {reportShown.value.snapshot.claim.observedAt??'미확인'} · 기한 {reportShown.value.snapshot.claim.expiresAt}</p><p>연결 {ordered(reportShown.value.snapshot.claim.connectionRef)}<br/>환경 {ordered(reportShown.value.snapshot.claim.environmentRef)}</p><pre>{JSON.stringify(reportShown.value.snapshot.claim,null,2)}</pre><h6>현재성 · 원보고와 별도</h6><ul>{reportShown.value.currentnessIssues.map(issue=><li key={ordered(issue)}>{issue.code}</li>)}</ul></section>:null}
 </section>{shown.value.snapshot.intent.mode==='WORK'&&shown.value.snapshot.understandingBasis?<WorkPreparationUnderstandingSource key={ordered([shown.value.ref,shown.value.snapshot.understandingBasis])} client={client} basis={shown.value.snapshot.understandingBasis as WorkUnderstandingBasis} isSourceCurrent={sourceCurrent} onAuthenticationLost={()=>{if(sourceCurrent())lost.current();}}/>:null}<button type="button" onClick={()=>{originalSequence.current++;reportSequence.current++;setSelection(null);setOriginal(null);}}>준비 원문 닫기</button></article>:null}</>}
 </section>;
}
