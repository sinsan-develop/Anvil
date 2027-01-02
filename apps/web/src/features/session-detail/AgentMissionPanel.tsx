import {useEffect,useRef,useState} from 'react';
import {draftItems,draftResults,type WorkChanges,type WorkEvidence} from '../../../../../contracts/runtime/agent-mission-v1.ts';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';
import {documentControl,type DocumentSession} from '../design-trace/editor-api.ts';
import type {PlanRef} from '../design-trace/work-plan-api.ts';
import {sessionDetailHref} from '../../shell/routes.ts';
import {listContextPreparations} from '../workspace/context-api.ts';
import {AgentWorkSection,type WorkAccess} from './AgentWorkSection.tsx';
import {checkFailureDraft,decideApproval,draftFindings,evidenceOf,evidenceProblem,hasChanges,judgements,missionMessage,readChanges,readDrafts,readMissions,reasonLimit,requestDraft,readRuns,runState,runToShow,workUnderstanding,requestMission,reviewMission,stopMission,understandingRows,usableContext,waitingApproval,type ApprovalChoice,type DraftItem,type Judgement,type MissionApproval,type MissionCheck,type MissionCommand,type MissionItem,type MissionWrite,type ReadyStep,type RunView} from './agent-mission-api.ts';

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
const states={ADDED:'새로 생김',MODIFIED:'바뀜',DELETED:'지워짐',SAME:'그대로'},unseen={NOT_TEXT:'글자 파일이 아니라 내용을 남기지 않았습니다.',TOO_LARGE:'바뀐 내용이 너무 커서 남기지 않았습니다.',SECRET:'비밀번호나 키로 보이는 글이 있어 내용을 남기지 않았습니다.',INVISIBLE:'줄 끝처럼 보이지 않는 글자만 바뀌었습니다.'};
/** 작업 하나의 바뀐 내용. 펼쳤을 때 한 번 읽는다. */
function ChangeItem({client,projectId,item,last}:{client:ApiClient;projectId:string;item:MissionItem;last:boolean}){
 const [shown,setShown]=useState(last),[files,setFiles]=useState<WorkChanges['files']|null>(null),[failure,setFailure]=useState<string|null>(null),[turn,setTurn]=useState(0),id=item.ref.id,recorded=hasChanges(item),wanted=shown&&recorded&&!files;
 useEffect(()=>{if(!wanted)return;let current=true;setFailure(null);readChanges(client,projectId,id).then(v=>{if(current)setFiles(v);}).catch(cause=>{if(current)setFailure(cause instanceof ApiError?cause.code:'RESPONSE_INVALID');});return()=>{current=false;};},[client,projectId,id,wanted,turn]);
 const same=files?.filter(f=>f.change==='SAME')??[];
 return <details open={shown} onToggle={e=>setShown(e.currentTarget.open)}><summary>{last?'마지막 작업':'이전 작업'} · {item.progress} <small>{when(item.requestedAt)} 요청</small></summary>
  {!recorded?<p>바뀐 내용이 기록되지 않음</p>:failure?<p role="alert">{missionMessage(failure)} <button type="button" onClick={()=>setTurn(n=>n+1)}>다시 읽기</button></p>:!files?<p role="status">불러오는 중</p>:null}
  {files?.filter(f=>f.change!=='SAME').map(f=><details key={f.path} open><summary>{states[f.change]} · {f.path}</summary>{f.omitted?<p>{unseen[f.omitted]}</p>:<pre style={{whiteSpace:'pre-wrap'}}>{f.diff||'(빈 파일)'}</pre>}</details>)}
  {files&&same.length===files.length?<p>바뀐 파일이 없습니다.</p>:same.length?<p><small>그대로 · {same.map(f=>f.path).join(', ')}</small></p>:null}</details>;
}
/** 이 임무에서 한 파일 작업들의 바뀐 내용을 한 순서대로 본다. */
export function Changes({client,projectId,items}:{client:ApiClient;projectId:string;items:MissionItem[]}){
 const works=items.filter(v=>v.mode==='WORK'&&!v.open).reverse();if(!works.length)return null;
 return <section aria-label="바뀐 내용"><div className="title-row"><h4>바뀐 내용</h4><Help><span>PC의 연결 프로그램이 작업 전과 후의 파일을 직접 비교했습니다. 바꿔도 되는 파일만 비교합니다.</span><span>-는 없어진 줄, +는 새로 생긴 줄입니다. 먼저 한 작업부터 보여 주고, 이전 작업은 펼치면 읽습니다.</span></Help></div>
  {works.map((v,n)=><ChangeItem key={v.ref.id} client={client} projectId={projectId} item={v} last={n===works.length-1}/>)}</section>;
}
/** 끝난 파일 작업을 새 세션이 검수한 초안. 판정은 사람이 하고, 초안이 없거나 실패해도 판정을 막지 않는다. */
export function Draft({item,value,asking,busy,pcBusy,added,tooLong,onRequest,onStop,onAdd,onReload}:{item:MissionItem;/** undefined면 아직 없고, null이면 읽지 못했다 */value:DraftItem|undefined|null;asking:boolean;busy:boolean;pcBusy:boolean;/** 지적을 이미 고칠 점에 넣었다 */added:boolean;tooLong:boolean;onRequest:()=>void;onStop:(v:DraftItem)=>void;onAdd:(text:string)=>void;onReload:()=>void}){
 if(!asking&&!value)return null;const problem=evidenceProblem(item)==='MISSION_EVIDENCE_REQUIRED'?'PC가 직접 확인한 증거가 빠져 있어 초안을 만들 수 없습니다.':hasChanges(item)?null:missionMessage('MISSION_DRAFT_PC_OLD'),findings=draftFindings(value?.draft??null);
 return <section aria-label="검수 초안"><div className="title-row"><h4>검수 초안</h4><Help><span>같은 PC의 Codex가 새 세션에서 바뀐 내용과 확인 결과를 읽고 적는 초안입니다. 파일은 바꾸지 않습니다.</span><span>합격은 초안과 관계없이 직접 정합니다. 초안이 놓치거나 틀릴 수 있습니다.</span></Help></div>
  {value===null?<p role="status">검수 초안을 불러오지 못했습니다. <button type="button" onClick={onReload}>다시 읽기</button></p>:null}
  {value?.open?<div className="action-row"><p role="status">초안을 만드는 중 · {value.progress}</p><button type="button" disabled={busy||value.stopRequested} onClick={()=>onStop(value)}>{value.stopRequested?'중지하는 중…':'초안 중지'}</button></div>:null}
  {value&&!value.open&&!value.answer?<p role="status">{value.failure?missionMessage(value.failure):`초안을 받지 못했습니다 · ${value.progress}`}</p>:null}
  {value?.draft?<><p><small>같은 Codex의 새 세션이 만든 초안 · {when(value.requestedAt)} 요청</small></p><dl>{draftItems.map(([key,label])=>{const v=value.draft![key];return <div key={key}><dt>{label} · {v.result==='FIX'?<strong>{draftResults.FIX}</strong>:draftResults[v.result]}</dt><dd style={{whiteSpace:'pre-wrap'}}>{v.reason}{v.evidence.trim()?<><br/><small>{v.evidence}</small></>:null}</dd></div>;})}</dl></>:value?.answer?<><p>정해진 형식이 아닌 초안입니다. 받은 그대로 보여 줍니다.</p><pre style={{whiteSpace:'pre-wrap'}}>{value.answer}</pre></>:null}
  {asking&&value!==null&&!value?.open?<div className="action-row">{findings?<button type="button" disabled={busy||added} onClick={()=>onAdd(findings)}>고칠 점에 넣기</button>:null}<button type="button" disabled={busy||pcBusy||!!problem} onClick={onRequest}>{value?'검수 초안 다시 받기':'검수 초안 받기'}</button></div>:null}
  {tooLong?<p role="alert">합치면 5,000자를 넘어 넣지 않았습니다. 고칠 점을 줄인 뒤 다시 눌러 주세요.</p>:null}
  {asking&&!value?.open&&(problem||pcBusy)?<p><small>{problem??'PC가 다른 일을 하고 있습니다. 끝난 뒤에 받을 수 있습니다.'}</small></p>:null}</section>;
}
/** 이전 작업 뒤에 바뀐 파일. 그 사이 PC에서 고친 것이 섞였는지 사람이 알 수 있게 한다. */
export function Changed({value}:{value:MissionItem['changed']}){
 if(!value)return null;return value.paths.length?<p role="alert">이전 작업{value.since==='FINISHED'?'이 끝난 뒤':'을 시작한 뒤'} 바뀐 파일이 있는 채로 시작했습니다: {value.paths.join(', ')}</p>:<p>이전 작업 뒤에 바뀐 파일이 없습니다.</p>;
}
/** 이어받은 답을 항목마다 판정한다. 하나라도 맞음이 아니면 이유를 적어 고쳐 달라고만 할 수 있다. */
export function TakeoverReview({busy,onReview}:{busy:boolean;onReview:(decision:'ACCEPTED'|'REVISE',checks:MissionCheck[])=>void}){
 const [value,setValue]=useState<Partial<Record<MissionCheck['code'],{judgement:Judgement;reason:string}>>>({}),checks=understandingRows.flatMap(([code])=>{const v=value[code];return v?[{code,judgement:v.judgement,reason:v.judgement==='MATCH'?'':v.reason.trim()}]:[];});
 const ready=checks.length===understandingRows.length&&checks.every(c=>c.judgement==='MATCH'||c.reason),passed=ready&&checks.every(c=>c.judgement==='MATCH');
 return <form aria-label="이어받은 이해 판정" onSubmit={e=>{e.preventDefault();if(ready)onReview(passed?'ACCEPTED':'REVISE',checks);}}><div className="title-row"><h4>항목별 판정</h4><Help><span>위의 답이 이전 기록과 맞는지 항목마다 고릅니다. 모두 맞아야 작업을 이어서 맡길 수 있습니다.</span></Help></div>
  {understandingRows.map(([code,label])=>{const v=value[code];return <div key={code}><label>{label} <select required value={v?.judgement??''} disabled={busy} onChange={e=>setValue(old=>({...old,[code]:{judgement:e.target.value as Judgement,reason:old[code]?.reason??''}}))}><option value="" disabled>고르기</option>{Object.entries(judgements).map(([k,name])=><option key={k} value={k}>{name}</option>)}</select></label>
   {v&&v.judgement!=='MATCH'?<label>이유<textarea required maxLength={5000} rows={2} disabled={busy} value={v.reason} onChange={e=>setValue(old=>({...old,[code]:{judgement:v.judgement,reason:e.target.value}}))}/></label>:null}</div>;})}
  <button type="submit" className="primary" disabled={busy||!ready}>{ready&&!passed?'고쳐 달라고 하기':'모두 맞음으로 확인'}</button></form>;
}
/** 차례로 하는 임무들이 어디까지 갔는지. 승인이 필요한 임무는 이름을 눌러 연다. */
export function RunStatus({projectId,run}:{projectId:string;run:RunView}){
 const {active,message}=runState(run);
 return <section aria-label="이어서 하기"><div className="title-row"><h4>이어서 하기</h4><Help><span>임무마다 시간은 {run.minutes}분, 명령은 {run.calls}개까지입니다.{run.auto?' 적힌 파일의 변경과 확인 명령은 묻지 않습니다.':''}</span><span>확인 명령이 모두 통과해야 다음 임무로 넘어갑니다. 임무 이름을 누르면 그 임무의 화면이 열립니다.</span></Help></div>
  <ol>{run.steps.map(s=><li key={s.assignmentRef.id}><a href={sessionDetailHref(projectId,s.draftRef)}>{s.title}</a> · {s.progress??(active?'기다리는 중':'시작 안 함')}{s.pause?' · 이 뒤에서 멈춤':''}</li>)}</ol>{message?<p role="status">{message}</p>:null}</section>;
}
function Answer({item}:{item:MissionItem}){
 const evidence=evidenceOf(item),last=item.events.at(-1),counts=last?.kind==='ANSWERED'||last?.kind==='PROGRESS'?last.payload:null;
 return <>{item.understanding?<dl>{understandingRows.map(([key,label])=><div key={key}><dt>{label}</dt><dd style={{whiteSpace:'pre-wrap'}}>{item.understanding![key]}</dd></div>)}</dl>:item.answer?<>{item.mode==='READ'?<p>정해진 형식이 아닌 답입니다. 받은 그대로 보여 줍니다.</p>:null}<pre style={{whiteSpace:'pre-wrap'}}>{item.answer}</pre></>:null}
  <Changed value={item.changed}/>{evidence?<Evidence value={evidence}/>:null}
  {last?.kind==='FAILED'?<p role="alert">{missionMessage(last.payload.code)}</p>:null}
  {last?.kind==='STOPPED'?<p role={last.payload.processes===0?undefined:'alert'}>{last.payload.processes===0?'남은 프로세스 0개를 확인했습니다.':last.payload.processes===null?'남은 프로세스를 셀 수 없습니다. PC에서 확인해 주세요.':`프로세스 ${last.payload.processes}개가 남아 있습니다. PC에서 확인해 주세요.`}</p>:null}
  {counts?<p>실행한 명령 {counts.commands}개 · 거절한 명령 {counts.declined}개{last?.kind==='ANSWERED'?` · 바꾼 파일 ${counts.fileChanges}개`:''}</p>:null}
  {item.review?<p>{item.review.decision==='ACCEPTED'?item.mode==='WORK'?'합격':'이해한 내용이 맞다고 확인함':'고쳐 달라고 함'} · {when(item.review.reviewedAt)}{item.review.reason?<> · {item.review.reason}</>:null}</p>:null}
  {item.review?.checks?.some(c=>c.judgement!=='MATCH')?<ul>{item.review.checks.filter(c=>c.judgement!=='MATCH').map(c=><li key={c.code}>{understandingRows.find(r=>r[0]===c.code)![1]}: {judgements[c.judgement]} · {c.reason}</li>)}</ul>:null}</>;
}
/** 확정한 임무를 연결된 PC의 Agent에게 읽기로만 맡겨 이해한 내용을 확인하고, 맞으면 같은 임무의 파일 작업을 맡긴다. */
export function AgentMissionPanel({client,projectId,assignmentRef,session,onUnavailable,work}:{client:ApiClient;projectId:string;assignmentRef:PlanRef;session:DocumentSession;onUnavailable:(code:string)=>void;work?:WorkAccess}){
 const [items,setItems]=useState<MissionItem[]|null>(null),[failure,setFailure]=useState<string|null>(null),/** 읽기만 실패했을 때. 다시 읽으면 지운다. */[readFailure,setReadFailure]=useState<string|null>(null),[pcBusy,setPcBusy]=useState(false),[busy,setBusy]=useState(false),/** 결과 하나에 적는 고칠 점. 다른 결과가 최근 것이 되면 쓰지 않는다. */[draft,setDraft]=useState<{id:string;text:string;open:boolean}|null>(null),[drafts,setDrafts]=useState<DraftItem[]|null>([]),/** 이 글자 수에서는 지적을 넣지 못했다 */[tooLong,setTooLong]=useState<string|null>(null),[turn,setTurn]=useState(0),[runs,setRuns]=useState<{run:RunView|null;ready:ReadyStep[]}>({run:null,ready:[]});
 const live=useRef(true),working=useRef(false),/** 무엇인가 누른 뒤 아직 한 번도 읽지 못했다 */unread=useRef(false),pending=useRef<{name:string;command:MissionCommand}|null>(null),unavailable=useRef(onUnavailable);unavailable.current=onUnavailable;
 useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
 const failed=(cause:unknown,show=setFailure)=>{if(!live.current)return;const e=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');show(e.code);if(e.status===401)unavailable.current('AUTH_REQUIRED');};
 const open=!!items?.some(v=>v.open);
 // 끝나지 않은 임무나 초안, PC가 하는 다른 일, 이어지는 임무가 있을 때만 3초마다 다시 읽는다.
 useEffect(()=>{let current=true,timer:ReturnType<typeof setTimeout>|undefined;void Promise.all([readMissions(client,projectId,assignmentRef).then(async v=>({...v,/* 초안을 읽지 못해도 결과는 그대로 보인다. */drafts:v.items.some(i=>i.mode==='WORK')?await readDrafts(client,projectId,assignmentRef).catch(()=>null):[]})),readRuns(client,projectId)]).then(([v,r])=>{if(!current)return;unread.current=false;setReadFailure(null);setItems(v.items);setDrafts(v.drafts);setPcBusy(v.busy);setRuns(r);if(v.busy||v.items.some(i=>i.open)||v.drafts?.some(d=>d.open)||r.run&&runState(r.run).active)timer=setTimeout(()=>setTurn(n=>n+1),3000);}).catch(cause=>{if(!current)return;failed(cause,setReadFailure);if(unread.current||open||pcBusy||drafts?.some(d=>d.open)||runs.run&&runState(runs.run).active)timer=setTimeout(()=>setTurn(n=>n+1),10_000);});return()=>{current=false;clearTimeout(timer);};},[client,projectId,assignmentRef.id,assignmentRef.version,assignmentRef.contentHash,turn]);
 async function run(name:string,work:(o:MissionWrite)=>Promise<unknown>,/** 적던 고칠 점을 남긴다 */keep=false){
  if(working.current)return;working.current=true;setBusy(true);setFailure(null);setReadFailure(null);const o:MissionWrite={client,session,projectId,control:()=>documentControl(client,projectId,session),command:pending.current?.name===name?pending.current.command:null};
  try{await work(o);pending.current=null;if(live.current&&!keep)setDraft(null);}
  catch(cause){pending.current=cause instanceof ApiError&&'command'in cause?{name,command:cause.command as MissionCommand}:null;failed(cause);}
  finally{working.current=false;unread.current=true;if(live.current){setBusy(false);setTurn(n=>n+1);}}
 }
 const start=(takeover=false)=>run(takeover?'takeover':'request',async o=>{const context=o.command?null:usableContext((await listContextPreparations(client,projectId,assignmentRef).catch(()=>({items:[]}))).items);await requestMission(o,assignmentRef,context,takeover);});
 const latest=items?.[0],mine=draft&&draft.id===latest?.ref.id?draft:null,reason=mine?.text??'',revising=!!mine?.open,judge=(decision:'ACCEPTED'|'REVISE',checks:MissionCheck[])=>void run('judge'+latest!.ref.id+JSON.stringify(checks),o=>reviewMission(o,latest!.ref,decision,decision==='REVISE'?'항목별 이유를 보고 고쳐 주세요.':'',checks)),read=items?.find(v=>v.mode==='READ'),approval=latest?waitingApproval(latest):null,review=(decision:'ACCEPTED'|'REVISE')=>run(decision+latest!.ref.id+reason,o=>reviewMission(o,latest!.ref,decision,decision==='REVISE'?reason.trim():'')),shownRun=runToShow(runs.run,assignmentRef,latest??null),asking=latest?.progress==='결과 제출됨'&&!latest.review,problem=asking&&latest?.mode==='WORK'?evidenceProblem(latest):null,checked=latest?.mode==='WORK'&&!latest.open&&latest.answer!==null?drafts&&drafts.find(d=>d.subjectRef.id===latest.ref.id):undefined,addFindings=(text:string)=>{const old=reason.trim()?reason:checkFailureDraft(latest!),all=old?old+'\n\n'+text:text;if(all.length>reasonLimit){setTooLong(latest!.ref.id+reason);return;}setTooLong(null);setDraft({id:latest!.ref.id,text:all,open:true});},accepted=!open&&read?.review?.decision==='ACCEPTED'?read:null,startable=items?workUnderstanding(items):null;
 return <section className="status-card" aria-label="Agent 이해 확인"><div className="title-row"><h3>Agent 이해 확인</h3><Help><span>연결된 PC의 Agent가 확정한 임무와 작업 폴더를 읽고, 무엇을 어떻게 이해했는지 답합니다. 파일은 바꾸지 않습니다.</span><span>빠진 것이 없는 맥락 자료가 있으면 함께 보냅니다. 맞게 이해했다고 확인하면 파일 작업을 맡길 수 있습니다.</span></Help></div>
  {failure??readFailure?<p role="alert">{missionMessage((failure??readFailure)!)}</p>:null}{!items&&!failure&&!readFailure?<p role="status">불러오는 중</p>:null}
  {items&&!open&&!asking?<button type="button" className={accepted?undefined:'primary'} disabled={busy} onClick={()=>void start()}>{busy?'보내는 중…':read?.review?.decision==='REVISE'?'고친 답 받기':accepted?'이해했는지 다시 확인하기':latest?'다시 시키기':'이해했는지 확인하기'}</button>:null}
  {items&&!open&&!asking&&items.some(v=>v.mode==='WORK')?<><button type="button" disabled={busy} onClick={()=>void start(true)}>새 세션으로 이어받기</button><Help><span>저장된 기록만으로 새 세션이 어디까지 했는지 이해하게 합니다. 이전 세션이 답하지 않아도 됩니다.</span><span>여섯 항목을 확인한 뒤에 작업을 이어서 맡길 수 있습니다.</span></Help></>:null}
  {startable&&work&&!asking?<AgentWorkSection client={client} projectId={projectId} assignmentRef={assignmentRef} understandingRef={startable.ref} session={session} blocked={busy||pcBusy} pcBusy={pcBusy} checks={items!.find(v=>v.mode==='WORK')?.checks??[]} ready={runs.ready} access={work}/>:null}
  {shownRun?<RunStatus projectId={projectId} run={shownRun}/>:null}
  {latest?<article aria-label="최근 답변"><p role="status">{latest.mode==='WORK'?'파일 작업 · ':latest.takeover!==null?'이어받기 · ':''}{latest.progress}{latest.open?' · PC 창을 닫지 마세요':''} <small>{when(latest.requestedAt)} 요청{latest.contextBundleRef?' · 맥락 자료 포함':''}</small></p>{approval?<Approval key={approval.approvalId} value={approval} busy={busy} onDecide={decision=>void run('decide'+approval.approvalId+decision,o=>decideApproval(o,latest.ref,approval.approvalId,decision))}/>:null}<Answer item={latest}/>
   {latest.open?<div className="action-row"><button type="button" disabled={busy||latest.stopRequested} onClick={()=>void run('stop'+latest.ref.id,o=>stopMission(o,latest.ref))}>{latest.stopRequested?'중지하는 중…':'중지'}</button></div>:null}
   {problem?<p role="alert">{missionMessage(problem)}</p>:null}
   {latest.mode==='WORK'&&!latest.open&&latest.answer!==null?<Draft item={latest} value={checked} asking={asking} busy={busy} pcBusy={pcBusy} added={!!checked?.draft&&reason.includes(draftFindings(checked.draft))} tooLong={tooLong===latest.ref.id+reason} onRequest={()=>void run('draft'+latest.ref.id+(checked?.ref.id??''),o=>requestDraft(o,assignmentRef,latest.ref),true)} onStop={v=>void run('stop'+v.ref.id,o=>stopMission(o,v.ref),true)} onAdd={addFindings} onReload={()=>setTurn(n=>n+1)}/>:null}
   {asking&&latest.takeover!==null?<TakeoverReview key={latest.ref.id} busy={busy} onReview={judge}/>:null}
   {asking&&latest.takeover===null?<div className="action-row"><button type="button" className="primary" disabled={busy||revising||!!problem} onClick={()=>void review('ACCEPTED')}>{latest.mode==='WORK'?'합격':'맞게 이해함'}</button><button type="button" disabled={busy} onClick={()=>setDraft({id:latest.ref.id,text:revising||reason.trim()?reason:checkFailureDraft(latest),open:!revising})}>{revising?'취소':'고쳐 달라고 하기'}</button></div>:null}
   {asking&&latest.takeover===null&&revising?<form onSubmit={e=>{e.preventDefault();void review('REVISE');}}><label>고칠 점<textarea value={reason} onChange={e=>setDraft({id:latest.ref.id,text:e.target.value,open:true})} required maxLength={reasonLimit} rows={problem==='MISSION_CHECK_FAILED'?12:3} disabled={busy}/></label><button type="submit" disabled={busy||!reason.trim()}>보내기</button></form>:null}
   {latest.prompt?<details><summary>Agent에게 보낸 내용</summary><pre style={{whiteSpace:'pre-wrap'}}>{latest.prompt}</pre></details>:null}</article>:null}
  {items?<Changes client={client} projectId={projectId} items={items}/>:null}
  {items&&items.length>1?<details><summary>이전 답변 {items.length-1}개</summary>{items.slice(1).map(v=><article key={v.ref.id}><p>{v.mode==='WORK'?'파일 작업 · ':v.takeover!==null?'이어받기 · ':''}{v.progress} <small>{when(v.requestedAt)} 요청</small></p><Answer item={v}/></article>)}</details>:null}
 </section>;
}
