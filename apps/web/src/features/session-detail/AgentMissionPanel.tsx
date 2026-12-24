import {useEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';
import {documentControl,type DocumentSession} from '../design-trace/editor-api.ts';
import type {PlanRef} from '../design-trace/work-plan-api.ts';
import {listContextPreparations} from '../workspace/context-api.ts';
import {missionMessage,readMissions,requestMission,reviewMission,understandingRows,usableContext,type MissionCommand,type MissionItem,type MissionWrite} from './agent-mission-api.ts';

const when=(v:string)=>new Date(v).toLocaleString('ko-KR',{hour12:false});
function Answer({item}:{item:MissionItem}){
 const last=item.events.at(-1),counts=last?.kind==='ANSWERED'||last?.kind==='PROGRESS'?last.payload:null;
 return <>{item.understanding?<dl>{understandingRows.map(([key,label])=><div key={key}><dt>{label}</dt><dd style={{whiteSpace:'pre-wrap'}}>{item.understanding![key]}</dd></div>)}</dl>:item.answer?<><p>정해진 형식이 아닌 답입니다. 받은 그대로 보여 줍니다.</p><pre style={{whiteSpace:'pre-wrap'}}>{item.answer}</pre></>:null}
  {last?.kind==='FAILED'?<p role="alert">{missionMessage(last.payload.code)}</p>:null}
  {counts?<p>실행한 명령 {counts.commands}개 · 거절한 명령 {counts.declined}개{last?.kind==='ANSWERED'?` · 바꾼 파일 ${counts.fileChanges}개`:''}</p>:null}
  {item.review?<p>{item.review.decision==='ACCEPTED'?'이해한 내용이 맞다고 확인함':'고쳐 달라고 함'} · {when(item.review.reviewedAt)}{item.review.reason?<> · {item.review.reason}</>:null}</p>:null}</>;
}
/** 확정한 임무를 연결된 PC의 Agent에게 읽기로만 맡기고, 이해한 내용을 사람이 확인한다. */
export function AgentMissionPanel({client,projectId,assignmentRef,session,onUnavailable}:{client:ApiClient;projectId:string;assignmentRef:PlanRef;session:DocumentSession;onUnavailable:(code:string)=>void}){
 const [items,setItems]=useState<MissionItem[]|null>(null),[failure,setFailure]=useState<string|null>(null),[busy,setBusy]=useState(false),[reason,setReason]=useState(''),[revising,setRevising]=useState(false),[turn,setTurn]=useState(0);
 const live=useRef(true),working=useRef(false),pending=useRef<{name:string;command:MissionCommand}|null>(null),unavailable=useRef(onUnavailable);unavailable.current=onUnavailable;
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const failed=(cause:unknown)=>{if(!live.current)return;const e=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');setFailure(e.code);if(e.status===401)unavailable.current('AUTH_REQUIRED');};
 const open=!!items?.some(v=>v.open);
 // 끝나지 않은 임무가 있을 때만 3초마다 다시 읽는다.
 useEffect(()=>{let current=true,timer:ReturnType<typeof setTimeout>|undefined;void readMissions(client,projectId,assignmentRef).then(v=>{if(!current)return;setItems(v);if(v.some(i=>i.open))timer=setTimeout(()=>setTurn(n=>n+1),3000);}).catch(cause=>{if(!current)return;failed(cause);if(open)timer=setTimeout(()=>setTurn(n=>n+1),10_000);});return()=>{current=false;clearTimeout(timer);};},[client,projectId,assignmentRef.id,assignmentRef.version,assignmentRef.contentHash,turn]);
 async function run(name:string,work:(o:MissionWrite)=>Promise<unknown>){
  if(working.current)return;working.current=true;setBusy(true);setFailure(null);const o:MissionWrite={client,session,projectId,control:()=>documentControl(client,projectId,session),command:pending.current?.name===name?pending.current.command:null};
  try{await work(o);pending.current=null;if(live.current){setRevising(false);setReason('');}}
  catch(cause){pending.current=cause instanceof ApiError&&'command'in cause?{name,command:cause.command as MissionCommand}:null;failed(cause);}
  finally{working.current=false;if(live.current){setBusy(false);setTurn(n=>n+1);}}
 }
 const start=()=>run('request',async o=>{const context=o.command?null:usableContext((await listContextPreparations(client,projectId,assignmentRef).catch(()=>({items:[]}))).items);await requestMission(o,assignmentRef,context);});
 const latest=items?.[0],review=(decision:'ACCEPTED'|'REVISE')=>run(decision+latest!.ref.id+reason,o=>reviewMission(o,latest!.ref,decision,decision==='REVISE'?reason.trim():'')),asking=latest?.progress==='결과 제출됨'&&!latest.review;
 return <section className="status-card" aria-label="Agent 이해 확인"><div className="title-row"><h3>Agent 이해 확인</h3><Help><span>연결된 PC의 Agent가 확정한 임무와 작업 폴더를 읽고, 무엇을 어떻게 이해했는지 답합니다. 파일은 바꾸지 않습니다.</span><span>빠진 것이 없는 맥락 자료가 있으면 함께 보냅니다. 이 확인이 실제 작업을 시작하지는 않습니다.</span></Help></div>
  {failure?<p role="alert">{missionMessage(failure)}</p>:null}{!items&&!failure?<p role="status">불러오는 중</p>:null}
  {items&&!open&&!asking?<button type="button" className="primary" disabled={busy} onClick={()=>void start()}>{busy?'보내는 중…':latest?.review?.decision==='REVISE'?'고친 답 받기':latest?'다시 시키기':'이해했는지 확인하기'}</button>:null}
  {latest?<article aria-label="최근 답변"><p role="status">{latest.progress}{latest.open?' · PC 창을 닫지 마세요':''} <small>{when(latest.requestedAt)} 요청{latest.contextBundleRef?' · 맥락 자료 포함':''}</small></p><Answer item={latest}/>
   {asking?<div className="action-row"><button type="button" className="primary" disabled={busy||revising} onClick={()=>void review('ACCEPTED')}>맞게 이해함</button><button type="button" disabled={busy} onClick={()=>setRevising(v=>!v)}>{revising?'취소':'고쳐 달라고 하기'}</button></div>:null}
   {asking&&revising?<form onSubmit={e=>{e.preventDefault();void review('REVISE');}}><label>고칠 점<textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={5000} rows={3} disabled={busy}/></label><button type="submit" disabled={busy||!reason.trim()}>보내기</button></form>:null}
   {latest.prompt?<details><summary>Agent에게 보낸 내용</summary><pre style={{whiteSpace:'pre-wrap'}}>{latest.prompt}</pre></details>:null}</article>:null}
  {items&&items.length>1?<details><summary>이전 답변 {items.length-1}개</summary>{items.slice(1).map(v=><article key={v.ref.id}><p>{v.progress} <small>{when(v.requestedAt)} 요청</small></p><Answer item={v}/></article>)}</details>:null}
 </section>;
}
