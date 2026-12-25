import {useEffect,useRef,useState} from 'react';
import type {WorkEvidence} from '../../../../../contracts/runtime/agent-mission-v1.ts';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';
import {documentControl,type DocumentSession} from '../design-trace/editor-api.ts';
import type {PlanRef} from '../design-trace/work-plan-api.ts';
import {listContextPreparations} from '../workspace/context-api.ts';
import {AgentWorkSection,type WorkAccess} from './AgentWorkSection.tsx';
import {decideApproval,evidenceOf,evidenceProblem,missionMessage,readMissions,requestMission,reviewMission,stopMission,understandingRows,usableContext,waitingApproval,type ApprovalChoice,type MissionApproval,type MissionCommand,type MissionItem,type MissionWrite} from './agent-mission-api.ts';

const when=(v:string)=>new Date(v).toLocaleString('ko-KR',{hour12:false});
const changes={ADD:'새 파일',UPDATE:'고침',DELETE:'지움'};
export function Approval({value,busy,onDecide}:{value:MissionApproval;busy:boolean;onDecide:(decision:ApprovalChoice)=>void}){
 return <section aria-label="승인 요청"><p role="alert">{value.type==='COMMAND'?'이 명령을 실행하려 합니다.':'이 파일을 바꾸려 합니다.'}</p>{value.command!==null?<pre style={{whiteSpace:'pre-wrap'}}>{value.command}</pre>:null}
  {value.files.map(f=><details key={f.path} open><summary>{changes[f.change]} · {f.path}</summary><pre style={{whiteSpace:'pre-wrap'}}>{f.diff||'(내용 없음)'}</pre></details>)}
  <div className="action-row"><button type="button" className="primary" disabled={busy} onClick={()=>onDecide('ACCEPT')}>허용</button><button type="button" disabled={busy} onClick={()=>onDecide('DECLINE')}>거절</button></div></section>;
}
/** PC가 직접 본 것. Agent의 답과 나누어 보여 준다. */
export function Evidence({value}:{value:WorkEvidence}){
 const {files,checks,commit,agent}=value,state=(f:WorkEvidence['files'][number])=>f.before===f.after?f.after===null?'없음':'그대로':f.before===null?'새로 생김':f.after===null?'지워짐':'바뀜';
 return <section aria-label="PC가 확인한 증거"><div className="title-row"><h4>PC가 확인한 증거</h4><Help><span>Agent의 말이 아니라 PC의 연결 프로그램이 파일과 명령을 직접 확인한 결과입니다.</span></Help></div>
  <ul>{files.map(f=><li key={f.path} title={f.after??undefined}>{state(f)} · {f.path}</li>)}</ul>
  {checks.map(c=><details key={c.command} open={c.exitCode!==0}><summary>{c.exitCode===null?'시간 안에 끝나지 않음':`종료 코드 ${c.exitCode}`} · {c.command} <small>{((Date.parse(c.finishedAt)-Date.parse(c.startedAt))/1000).toFixed(1)}초</small></summary><pre style={{whiteSpace:'pre-wrap'}}>{c.output||'(출력 없음)'}</pre></details>)}
  <p><small>{commit===null?'Git 저장소 아님':commit.before===commit.after?`commit 그대로 ${commit.after?.slice(0,9)??''}`:`commit ${commit.before?.slice(0,9)??'없음'} → ${commit.after?.slice(0,9)??'없음'}`} · Codex {agent.version} · {agent.model}</small></p></section>;
}
function Answer({item}:{item:MissionItem}){
 const evidence=evidenceOf(item),last=item.events.at(-1),counts=last?.kind==='ANSWERED'||last?.kind==='PROGRESS'?last.payload:null;
 return <>{item.understanding?<dl>{understandingRows.map(([key,label])=><div key={key}><dt>{label}</dt><dd style={{whiteSpace:'pre-wrap'}}>{item.understanding![key]}</dd></div>)}</dl>:item.answer?<>{item.mode==='READ'?<p>정해진 형식이 아닌 답입니다. 받은 그대로 보여 줍니다.</p>:null}<pre style={{whiteSpace:'pre-wrap'}}>{item.answer}</pre></>:null}
  {evidence?<Evidence value={evidence}/>:null}
  {last?.kind==='FAILED'?<p role="alert">{missionMessage(last.payload.code)}</p>:null}
  {last?.kind==='STOPPED'?<p role={last.payload.processes===0?undefined:'alert'}>{last.payload.processes===0?'남은 프로세스 0개를 확인했습니다.':last.payload.processes===null?'남은 프로세스를 셀 수 없습니다. PC에서 확인해 주세요.':`프로세스 ${last.payload.processes}개가 남아 있습니다. PC에서 확인해 주세요.`}</p>:null}
  {counts?<p>실행한 명령 {counts.commands}개 · 거절한 명령 {counts.declined}개{last?.kind==='ANSWERED'?` · 바꾼 파일 ${counts.fileChanges}개`:''}</p>:null}
  {item.review?<p>{item.review.decision==='ACCEPTED'?item.mode==='WORK'?'합격':'이해한 내용이 맞다고 확인함':'고쳐 달라고 함'} · {when(item.review.reviewedAt)}{item.review.reason?<> · {item.review.reason}</>:null}</p>:null}</>;
}
/** 확정한 임무를 연결된 PC의 Agent에게 읽기로만 맡겨 이해한 내용을 확인하고, 맞으면 같은 임무의 파일 작업을 맡긴다. */
export function AgentMissionPanel({client,projectId,assignmentRef,session,onUnavailable,work}:{client:ApiClient;projectId:string;assignmentRef:PlanRef;session:DocumentSession;onUnavailable:(code:string)=>void;work?:WorkAccess}){
 const [items,setItems]=useState<MissionItem[]|null>(null),[failure,setFailure]=useState<string|null>(null),[pcBusy,setPcBusy]=useState(false),[busy,setBusy]=useState(false),[reason,setReason]=useState(''),[revising,setRevising]=useState(false),[turn,setTurn]=useState(0);
 const live=useRef(true),working=useRef(false),pending=useRef<{name:string;command:MissionCommand}|null>(null),unavailable=useRef(onUnavailable);unavailable.current=onUnavailable;
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const failed=(cause:unknown)=>{if(!live.current)return;const e=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');setFailure(e.code);if(e.status===401)unavailable.current('AUTH_REQUIRED');};
 const open=!!items?.some(v=>v.open);
 // 끝나지 않은 임무가 있을 때만 3초마다 다시 읽는다.
 useEffect(()=>{let current=true,timer:ReturnType<typeof setTimeout>|undefined;void readMissions(client,projectId,assignmentRef).then(v=>{if(!current)return;setItems(v.items);setPcBusy(v.busy);if(v.items.some(i=>i.open))timer=setTimeout(()=>setTurn(n=>n+1),3000);}).catch(cause=>{if(!current)return;failed(cause);if(open)timer=setTimeout(()=>setTurn(n=>n+1),10_000);});return()=>{current=false;clearTimeout(timer);};},[client,projectId,assignmentRef.id,assignmentRef.version,assignmentRef.contentHash,turn]);
 async function run(name:string,work:(o:MissionWrite)=>Promise<unknown>){
  if(working.current)return;working.current=true;setBusy(true);setFailure(null);const o:MissionWrite={client,session,projectId,control:()=>documentControl(client,projectId,session),command:pending.current?.name===name?pending.current.command:null};
  try{await work(o);pending.current=null;if(live.current){setRevising(false);setReason('');}}
  catch(cause){pending.current=cause instanceof ApiError&&'command'in cause?{name,command:cause.command as MissionCommand}:null;failed(cause);}
  finally{working.current=false;if(live.current){setBusy(false);setTurn(n=>n+1);}}
 }
 const start=()=>run('request',async o=>{const context=o.command?null:usableContext((await listContextPreparations(client,projectId,assignmentRef).catch(()=>({items:[]}))).items);await requestMission(o,assignmentRef,context);});
 const latest=items?.[0],read=items?.find(v=>v.mode==='READ'),approval=latest?waitingApproval(latest):null,review=(decision:'ACCEPTED'|'REVISE')=>run(decision+latest!.ref.id+reason,o=>reviewMission(o,latest!.ref,decision,decision==='REVISE'?reason.trim():'')),asking=latest?.progress==='결과 제출됨'&&!latest.review,problem=asking&&latest?.mode==='WORK'?evidenceProblem(latest):null,accepted=!open&&read?.review?.decision==='ACCEPTED'?read:null;
 return <section className="status-card" aria-label="Agent 이해 확인"><div className="title-row"><h3>Agent 이해 확인</h3><Help><span>연결된 PC의 Agent가 확정한 임무와 작업 폴더를 읽고, 무엇을 어떻게 이해했는지 답합니다. 파일은 바꾸지 않습니다.</span><span>빠진 것이 없는 맥락 자료가 있으면 함께 보냅니다. 맞게 이해했다고 확인하면 파일 작업을 맡길 수 있습니다.</span></Help></div>
  {failure?<p role="alert">{missionMessage(failure)}</p>:null}{!items&&!failure?<p role="status">불러오는 중</p>:null}
  {items&&!open&&!asking?<button type="button" className={accepted?undefined:'primary'} disabled={busy} onClick={()=>void start()}>{busy?'보내는 중…':read?.review?.decision==='REVISE'?'고친 답 받기':accepted?'이해했는지 다시 확인하기':latest?'다시 시키기':'이해했는지 확인하기'}</button>:null}
  {accepted&&work&&!asking?<AgentWorkSection client={client} projectId={projectId} assignmentRef={assignmentRef} understandingRef={accepted.ref} session={session} blocked={busy||pcBusy} pcBusy={pcBusy} checks={items!.find(v=>v.mode==='WORK')?.checks??[]} access={work}/>:null}
  {latest?<article aria-label="최근 답변"><p role="status">{latest.mode==='WORK'?'파일 작업 · ':''}{latest.progress}{latest.open?' · PC 창을 닫지 마세요':''} <small>{when(latest.requestedAt)} 요청{latest.contextBundleRef?' · 맥락 자료 포함':''}</small></p>{approval?<Approval key={approval.approvalId} value={approval} busy={busy} onDecide={decision=>void run('decide'+approval.approvalId+decision,o=>decideApproval(o,latest.ref,approval.approvalId,decision))}/>:null}<Answer item={latest}/>
   {latest.open?<div className="action-row"><button type="button" disabled={busy||latest.stopRequested} onClick={()=>void run('stop'+latest.ref.id,o=>stopMission(o,latest.ref))}>{latest.stopRequested?'중지하는 중…':'중지'}</button></div>:null}
   {problem?<p role="alert">{missionMessage(problem)}</p>:null}
   {asking?<div className="action-row"><button type="button" className="primary" disabled={busy||revising||!!problem} onClick={()=>void review('ACCEPTED')}>{latest.mode==='WORK'?'합격':'맞게 이해함'}</button><button type="button" disabled={busy} onClick={()=>setRevising(v=>!v)}>{revising?'취소':'고쳐 달라고 하기'}</button></div>:null}
   {asking&&revising?<form onSubmit={e=>{e.preventDefault();void review('REVISE');}}><label>고칠 점<textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={5000} rows={3} disabled={busy}/></label><button type="submit" disabled={busy||!reason.trim()}>보내기</button></form>:null}
   {latest.prompt?<details><summary>Agent에게 보낸 내용</summary><pre style={{whiteSpace:'pre-wrap'}}>{latest.prompt}</pre></details>:null}</article>:null}
  {items&&items.length>1?<details><summary>이전 답변 {items.length-1}개</summary>{items.slice(1).map(v=><article key={v.ref.id}><p>{v.mode==='WORK'?'파일 작업 · ':''}{v.progress} <small>{when(v.requestedAt)} 요청</small></p><Answer item={v}/></article>)}</details>:null}
 </section>;
}
