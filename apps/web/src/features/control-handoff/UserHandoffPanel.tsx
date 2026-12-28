import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';
import {routeHref} from '../../shell/routes.ts';
import type {ControlSession} from './api.ts';
import {reauthenticateForTakeover} from './takeover-api.ts';
import {askHandoff,handoffProblems,offerHandoff,personName,readHandoff,takeHandoff,type HandoffView} from './user-handoff-api.ts';

type Act=(password:string,reason:string)=>void;
const clock=(value:string)=>new Date(value).toLocaleString('ko-KR');
/** 비밀번호를 확인하고 한 번 누른다. */
function Confirm({label,reason=false,busy,onAct}:{label:string;reason?:boolean;busy:boolean;onAct:Act}){
 const [password,setPassword]=useState(''),[why,setWhy]=useState('');
 const submit=(event:FormEvent)=>{event.preventDefault();if(busy||!password||reason&&!why.trim())return;setPassword('');onAct(password,why.trim());};
 return <form onSubmit={submit}>
  {reason?<label>요청 이유<textarea maxLength={1000} value={why} disabled={busy} onChange={event=>setWhy(event.target.value)} required/></label>:null}
  <label>비밀번호 확인<input type="password" value={password} disabled={busy} onChange={event=>setPassword(event.target.value)} autoComplete="current-password" required/></label>
  <button disabled={busy||!password||reason&&!why.trim()}>{label}</button>
 </form>;
}
const limited='소유자가 아닙니다. 넘겨받아도 문서 작업과 승인만 할 수 있고, PC 연결과 Agent 실행은 소유자로 지정해야 할 수 있습니다.';
/** 지금 할 수 있는 일 하나만 보여 준다. */
export function UserHandoffView({value,me,busy,onAct}:{value:HandoffView;me:string;busy:boolean;onAct:Act}){
 const {role,people,request,summary,holderId}=value,name=(id:string)=>personName(people,id),ready=summary?.snapshot.transferState==='READY',owner=(id:string)=>people.find(p=>p.userId===id)?.participation==='OWNER';
 if(role==='NONE')return <p>지금은 다른 사용자와 주고받을 일이 없습니다. 작업 권한이 다른 기기에 있다면 위의 이 기기에서 이어서 작업을 쓰세요.</p>;
 if(role==='HOLDER'){
  if(!request)return <p>이 프로젝트의 작업 권한은 나에게 있습니다. 다른 사용자가 요청하면 여기에 보입니다.</p>;
  const by=request.snapshot.requestedBy.actorId;
  return <><dl><dt>요청한 사용자</dt><dd>{name(by)}</dd><dt>이유</dt><dd style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{request.snapshot.reason}</dd><dt>요청 기한</dt><dd>{clock(request.snapshot.expiresAt)}</dd></dl>
   {owner(by)?null:<p>{limited}</p>}
   {ready?<p role="status">넘겼습니다. 상대방이 {clock(summary!.snapshot.validUntil)}까지 이어받을 수 있습니다. 이어받기 전까지는 내가 계속 작업할 수 있습니다.</p>:<>
    {summary?<div role="alert">{handoffProblems(summary).map(text=><p key={text}>{text}</p>)}</div>:null}
    <Confirm label="넘기기" busy={busy} onAct={onAct}/></>}
  </>;
 }
 const holder=holderId?name(holderId):'확인하지 못함';
 if(!request)return <><p>지금 담당: {holder}</p><Confirm label="작업 권한 요청" reason busy={busy} onAct={onAct}/></>;
 if(!ready)return <p role="status">요청했습니다. {holder} 사용자가 넘기면 이곳에서 이어받을 수 있습니다. 요청 기한은 {clock(request.snapshot.expiresAt)}입니다.</p>;
 return <><p>{holder} 사용자가 넘겼습니다. {clock(summary!.snapshot.validUntil)}까지 이어받을 수 있습니다.</p>{owner(me)?null:<p>{limited}</p>}<Confirm label="이어받기" busy={busy} onAct={onAct}/></>;
}
const problem=(cause:unknown)=>{const e=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');return e.status===409||e.status===412?'그 사이 상태가 바뀌어 처리하지 않았습니다. 아래의 새 상태를 확인하세요.':e.status===403?'이 작업을 할 권한이 없거나 비밀번호 확인 시간이 지났습니다.':e.code==='AUTH_RATE_LIMITED'?'비밀번호 확인을 너무 많이 시도했습니다. 잠시 뒤 다시 시도하세요.':'결과를 확인하지 못했습니다. 아래의 현재 상태를 확인하세요.';};
interface Props{client:ApiClient;projectId:string;session:ControlSession;onSession:(session:unknown)=>void;onAuthenticationLost:()=>void}
/** 두 사용자가 작업 권한을 넘기고 받는다. 상태 확인을 누르기 전에는 아무 요청도 보내지 않고, 결과를 모르면 다시 보내지 않고 상태를 읽는다. */
export function UserHandoffPanel({client,projectId,session,onSession,onAuthenticationLost}:Props){
 const [value,setValue]=useState<HandoffView|null>(null),[busy,setBusy]=useState(false),[failure,setFailure]=useState<string|null>(null),[taken,setTaken]=useState(false);
 const mounted=useRef(false),running=useRef(false);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 async function load(own:ControlSession){
  try{const next=await readHandoff(client,own,projectId);if(mounted.current)setValue(next);return next;}
  catch(cause){if(!mounted.current)return null;setValue(null);setFailure('상태를 확인하지 못했습니다. 잠시 뒤 다시 확인하세요.');if(cause instanceof ApiError&&cause.status===401)onAuthenticationLost();return null;}
 }
 async function run(work:()=>Promise<void>){if(running.current)return;running.current=true;setBusy(true);setFailure(null);try{await work();}finally{running.current=false;if(mounted.current)setBusy(false);}}
 const check=()=>run(async()=>{setTaken(false);await load(session);});
 const act:Act=(password,reason)=>{const shown=value;if(!shown)return;void run(async()=>{
  let own:ControlSession;
  try{own=await reauthenticateForTakeover(client,session,password);}
  catch(cause){if(mounted.current)setFailure(cause instanceof ApiError&&cause.status===401?'비밀번호가 맞지 않습니다. 아무것도 바꾸지 않았습니다.':problem(cause));return;}
  onSession(own);const taking=shown.role==='NEXT'&&!!shown.request;let refused:unknown=null;
  try{if(shown.role==='HOLDER')await offerHandoff(client,own,projectId,shown.request!.requestRef);else if(taking)await takeHandoff(client,own,projectId,shown.summary!);else await askHandoff(client,own,projectId,reason);}
  catch(cause){refused=cause;}
  if(!mounted.current)return;if(refused instanceof ApiError&&refused.status===401){onAuthenticationLost();return;}
  const after=await load(own);if(!mounted.current||!after)return;
  // 응답을 잃어도 지금 상태가 바라던 상태이면 끝난 것이다.
  if(taking&&after.role==='HOLDER')setTaken(true);else if(refused&&!(shown.role==='NEXT'&&!taking&&after.request))setFailure(problem(refused));
 });};
 return <section className="status-card auth-form" aria-label="다른 사용자와 주고받기">
  <div className="title-row"><h3>다른 사용자와 주고받기</h3><Help><span>작업 권한은 한 사람만 가집니다. 요청 → 넘기기 → 이어받기 순서로 옮깁니다.</span><span>넘기기 전에 PC 연결을 해제하고 진행 중인 Agent 임무를 끝내야 합니다. 저장된 문서와 이력은 바뀌지 않습니다.</span></Help></div>
  <button type="button" disabled={busy} onClick={()=>{void check();}}>{value?'다시 확인':'주고받기 상태 확인'}</button>
  {busy?<p role="status">확인 중입니다.</p>:null}
  {failure?<p role="alert">{failure}</p>:null}
  {taken?<p role="status">이어받았습니다. 이제 이 기기에서 작업할 수 있습니다. <a href={routeHref('workspace',projectId)}>프로젝트 작업으로 가기</a></p>:null}
  {value&&!taken?<UserHandoffView value={value} me={session.user.id} busy={busy} onAct={act}/>:null}
 </section>;
}
