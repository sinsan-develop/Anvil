import { Help } from '../../shell/Help.ts';
import {useEffect,useRef,useState} from 'react';
import {ordered} from '../knowledge/review-view.ts';
import {validateStoredResultReview} from './stored-result-reviews-api.ts';
import type {RecordedResultReview} from './result-review-write-api.ts';
import {ApiClient,ApiError} from '../../api/client.ts';
import type {ConfirmedAssignmentView} from '../workspace/assignment-confirmation-api.ts';
import type {SubmittedResultView} from './result-api.ts';
import type {StoredResultRework} from './result-rework-write-api.ts';
import {readStoredResultReworkPage,readStoredResultRework,type StoredResultReworkPage,type StoredReworkSummary} from './stored-result-reworks-api.ts';
import {ReworkReviewOriginal} from './ReworkReviewOriginal.tsx';
import {StoredReworkResponsibility} from './StoredReworkResponsibility.tsx';
/** 기록 발견/명시선택만 한다. 현재 세션 배정·재개·실행 허가로 쓰지 않는다. */
export function StoredResultReworkHistory({client,result,assignment,review,isSourceCurrent,onAuthenticationLost,onAccessUnavailable}:{client:ApiClient;result:SubmittedResultView;assignment:ConfirmedAssignmentView;review?:RecordedResultReview;isSourceCurrent?:()=>boolean;onAuthenticationLost:()=>void;onAccessUnavailable:(code:string)=>void}){
 type Owner={key:string;client:ApiClient;transport:typeof fetch};
 type Target={owner:Owner;cursor:string|null;index:number;history:(string|null)[];revision:number};
 const ownerKey=JSON.stringify([result.snapshot.scope.projectId,result.ref,assignment.projectId,assignment.ref,review?.ref??null]),owner=useRef<Owner>({key:ownerKey,client,transport:client.transport});
 if(owner.current.key!==ownerKey||owner.current.client!==client||owner.current.transport!==client.transport)owner.current={key:ownerKey,client,transport:client.transport};
 const scope=owner.current,mounted=useRef(true),sequence=useRef(0),detailSequence=useRef(0),flight=useRef<Target|null>(null),latest=useRef<Target|null>(null);
 const [rawTarget,setTarget]=useState<Target|null>(null),[position,setPosition]=useState<{owner:Owner;history:(string|null)[];index:number}|null>(null),[loaded,setLoaded]=useState<{target:Target;value:StoredResultReworkPage|null;error:string|null}|null>(null),[selection,setSelection]=useState<{target:Target;item:StoredReworkSummary;attempt:number}|null>(null),[original,setOriginal]=useState<{selection:NonNullable<typeof selection>;value:StoredResultRework|null;error:string|null}|null>(null),lost=useRef(onAuthenticationLost),unavailable=useRef(onAccessUnavailable);lost.current=onAuthenticationLost;unavailable.current=onAccessUnavailable;
 const current=(o:Owner)=>mounted.current&&owner.current===o&&client.transport===o.transport&&isSourceCurrent?.()!==false;
 const target=rawTarget?.owner===scope&&current(scope)?rawTarget:null;latest.current=target;
 const shown=target&&loaded?.target===target?loaded:null,busy=!!target&&!shown,nav=position?.owner===scope?position:null,pageNumber=(nav?.index??0)+1;
 const selected=selection?.target===target&&shown?.value?selection.item:null,itemKey=selected&&selection?String(target!.revision)+':'+selection.attempt+':'+selected.ref.id:null,detail=selection&&selected&&original?.selection===selection?original:null;
 const failure=(cause:unknown)=>{const e=cause instanceof ApiError?cause:new ApiError('RESULT_REWORK_HISTORY_RESPONSE_INVALID'),code=/^[A-Z_]{1,80}$/.test(e.code)?e.code:'RESULT_REWORK_HISTORY_RESPONSE_INVALID';if([401,403,404].includes(e.status))unavailable.current(code);if(e.status===401&&current(scope))lost.current();return code;};
 const selectedCurrent=()=>!!target&&current(scope)&&latest.current===target&&sequence.current===target.revision&&selection?.attempt===detailSequence.current;
 function detailUnavailable(error:ApiError){if(selectedCurrent()){detailSequence.current++;failure(error);setOriginal(null);setSelection(null);}}
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;sequence.current++;detailSequence.current++;};},[]);
 function load(cursor:string|null,index:number,history:(string|null)[]){if(!current(scope)||flight.current?.owner===scope&&latest.current===flight.current)return;const next={owner:scope,cursor,index,history,revision:++sequence.current};flight.current=next;setSelection(null);setOriginal(null);setTarget(next);}
 function select(item:StoredReworkSummary){if(!target||!shown?.value?.items.includes(item)||busy||!current(scope)||review&&ordered(item.reviewRef)!==ordered(review.ref))return;setOriginal(null);setSelection({target,item,attempt:++detailSequence.current});}
 useEffect(()=>{if(!target)return;let active=true;const check=()=>active&&current(target.owner)&&latest.current===target;
  const read=async()=>{
   if(review){
    const verified=await validateStoredResultReview(result,review);if(!check())return null;
    if(!verified||verified.snapshot.input.outcome!=='REWORK'||assignment.projectId!==result.snapshot.scope.projectId||ordered(assignment.ref)!==ordered(result.snapshot.scope.assignmentRef))throw new ApiError('RESULT_REWORK_HISTORY_RESPONSE_INVALID');
   }
   return readStoredResultReworkPage(client,result,target.cursor,check);
  };
  read().then(value=>{if(check()&&value){setPosition({owner:target.owner,history:[...target.history.slice(0,target.index),target.cursor],index:target.index});setLoaded({target,value,error:null});}}).catch(cause=>{if(check())setLoaded({target,value:null,error:failure(cause)});}).finally(()=>{if(flight.current===target)flight.current=null;if(mounted.current&&owner.current===target.owner&&latest.current===target&&client.transport!==target.owner.transport){setSelection(null);setOriginal(null);setTarget(null);}});return()=>{active=false;};
 },[target]);
 useEffect(()=>{if(!selection||!selected||!target||!shown?.value)return;let active=true;const check=()=>active&&current(target.owner)&&latest.current===target&&detailSequence.current===selection.attempt;
  readStoredResultRework(client,assignment,result,selected,check).then(value=>{
   if(!check()||!value)return;
   if(review){
    const picked=new Set(value.snapshot.input.missingItems),remaining=new Set(value.snapshot.remainingMissingItems),items=review.snapshot.input.items;
    if(ordered(value.snapshot.input.reviewRef)!==ordered(review.ref)||ordered(value.snapshot.criteriaRef)!==ordered(review.snapshot.input.criteriaRef)
     ||items.length!==picked.size+remaining.size||items.some(i=>!picked.has(i.criterionId)&&!remaining.has(i.criterionId))
     ||Date.parse(review.snapshot.reviewedAt)>Date.parse(value.snapshot.requestedAt))throw new ApiError('RESULT_REWORK_HISTORY_RESPONSE_INVALID');
   }
   setOriginal({selection,value,error:null});
  }).catch(cause=>{if(check())setOriginal({selection,value:null,error:failure(cause)});}).finally(()=>{if(mounted.current&&owner.current===target.owner&&latest.current===target&&client.transport!==target.owner.transport){setSelection(null);setOriginal(null);setTarget(null);}});return()=>{active=false;};
 },[selection,shown?.value]);
 const pageItems=shown?.value?.items.filter(item=>!review||ordered(item.reviewRef)===ordered(review.ref))??[];
 function close(){sequence.current++;detailSequence.current++;flight.current=null;latest.current=null;setTarget(null);setLoaded(null);setSelection(null);setOriginal(null);setPosition(null);}
 return <section className="status-card" aria-label={review?"선택 검수의 보관 보완 이력":"보관 보완 이력"}><div className="title-row"><h5>{review?"선택 검수의 보관 보완 이력":"보관 보완 이력"}</h5><Help><span>보관 초안만 찾습니다.</span><span>최신 자동선택·현재 예약/권한 확인·실제 배정/실행은 하지 않습니다.</span></Help></div><button type="button" disabled={busy} onClick={()=>load(null,0,[null])}>{review?(target?'이 검수의 보완 목록 다시 조회':'이 검수의 보완 목록 조회'):(target?'보관 보완 목록 다시 조회':'보관 보완 목록 조회')}</button>{review&&target?<button type="button" onClick={close}>보관 보완 이력 닫기</button>:null}
  {busy?<p role="status">보관 보완 목록 조회 중 · 이전 원문은 숨깁니다.</p>:null}{shown?.error?<p role="alert">{shown.error} · 보완 이력 미확인</p>:null}
  {shown?.value?<><p>보관 보완 {pageNumber}페이지 · {pageItems.length}개 · 현재 배정 미선택</p>{pageItems.length?<ul>{pageItems.map(i=><li key={i.ref.id}><button type="button" aria-pressed={selected?.ref.id===i.ref.id} onClick={()=>select(i)}>보관 보완 원문 {i.ref.id}</button><p>검수 {i.reviewRef.id} · 요청자 {i.requestedBy.userId} · <time dateTime={i.requestedAt}>{i.requestedAt}</time></p><p>보완 조건: {i.missingItems.join(', ')} · Anvil 예약 세션 {i.stageSessionRef.id}</p></li>)}</ul>:review?<p>현재 페이지에 이 검수의 보완 없음 · 전체 이력 부재나 완료 판정 아님</p>:<p>보관 보완 없음 · 완료/정상 판정 아님</p>}{shown.value.nextCursor?<button type="button" disabled={busy} onClick={()=>load(shown.value!.nextCursor,nav!.index+1,nav!.history)}>더 이전 보완 목록 조회</button>:null}</>:null}
  {nav&&(nav.index>0||shown?.error&&target&&target.index>nav.index)?<button type="button" disabled={busy} onClick={()=>{const index=shown?.error&&target&&target.index>nav.index?nav.index:nav.index-1;load(nav.history[index]!,index,nav.history);}}>더 최근 보완 목록 조회</button>:null}
  {shown?.error&&target?<button type="button" disabled={busy} onClick={()=>load(target.cursor,target.index,target.history)}>같은 보완 목록 다시 조회</button>:null}
  {selected&&!detail?<p role="status">선택 보완 고정 원문 대조 중 · 이전 원문은 숨깁니다.</p>:null}{detail?.error?<p role="alert">{detail.error} · 보완 원문 미확인</p>:null}
  {detail?.value?<article aria-label="보관 보완 원문"><h5>보관 보완 원문 · 현재 예약/권한·실제 배정/실행 아님</h5><p>{detail.value.ref.id} · {detail.value.ref.contentHash}</p><p>{detail.value.snapshot.input.reason}</p><p>선택 부족 조건: {detail.value.snapshot.input.missingItems.join(', ')}</p><p>남은 부족 조건: {detail.value.snapshot.remainingMissingItems.join(', ')||'없음 · 완료 판정 아님'}</p><p>원 예약 세션 {detail.value.snapshot.stageSessionRef.id} · 업무 완료·정식 실패집계·실행 허가 없음</p><details><summary>보완 조건·원제출/검수/범위·요청자 전체 원문</summary><pre>{JSON.stringify(detail.value,null,2)}</pre></details>
   {!review?<ReworkReviewOriginal key={itemKey} client={client} assignment={assignment} result={result} rework={detail.value} onUnavailable={detailUnavailable}/>:null}
   <StoredReworkResponsibility key={'responsibility:'+itemKey} client={client} assignment={assignment} result={result} rework={detail.value} current={selectedCurrent} onUnavailable={detailUnavailable}/>
  </article>:null}
 </section>;
}
