import {useEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';
import {reauthenticateForTakeover} from '../control-handoff/takeover-api.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';
import type {PlanRef} from '../design-trace/work-plan-api.ts';
import {missionLimits} from '../../../../../contracts/runtime/agent-mission-v1.ts';
import {missionMessage,type ReadyStep} from './agent-mission-api.ts';
import {startAgentWork,type WorkStep} from './agent-work.ts';

/** 로그인이 바뀌면 이 화면이 새로 그려지므로, 실패한 이유는 위쪽 화면이 기억한다. */
export interface WorkAccess{/** 바꿀 파일. 계획에서 읽어야 하면 null */targets:string[]|null;/** 계획에서 바꿀 파일을 읽는다. 화면을 떠났으면 null */readTargets?:(active:()=>boolean)=>Promise<string[]|null>;failure:string|null;onFailure:(code:string|null)=>void;onSession:(value:unknown)=>void}
const commandsOf=(lines:string)=>[...new Set(lines.split('\n').map(v=>v.trim()).filter(Boolean))],allowed=(v:string[])=>v.length>0&&v.length<=missionLimits.checks;
/** 비밀번호 한 번과 단추 한 번으로 파일 작업을 맡긴다. */
export function AgentWorkSection({client,projectId,assignmentRef,understandingRef,session,blocked,pcBusy,checks,ready,access}:{client:ApiClient;projectId:string;assignmentRef:PlanRef;understandingRef:PlanRef;session:DocumentSession;blocked:boolean;/** PC가 다른 임무를 하는 중 */pcBusy:boolean;/** 바로 전 작업에서 쓴 확인 명령 */checks:string[];/** 지금 파일 작업을 시작할 수 있는 임무. 이 임무도 들어 있다 */ready:ReadyStep[];access:WorkAccess}){
 const [password,setPassword]=useState(''),[lines,setLines]=useState(checks.join('\n')),[step,setStep]=useState<WorkStep|'비밀번호 확인 중'|null>(null),live=useRef(true);useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);const {failure}=access,[found,setFound]=useState<string[]|null>(null),targets=access.targets??found,[unread,setUnread]=useState<string|null>(null),read=useRef(access.readTargets);read.current=access.readTargets;
 useEffect(()=>{if(access.targets||!read.current)return;let active=true;read.current(()=>active).then(v=>{if(active&&v)setFound(v);}).catch(e=>{if(active)setUnread(e instanceof ApiError?e.code:'RESPONSE_INVALID');});return()=>{active=false;};},[]);const commands=commandsOf(lines);
 const [next,setNext]=useState<{id:string;lines:string}[]>([]),[minutes,setMinutes]=useState<number>(missionLimits.minutes),[wanted,setWanted]=useState<number|null>(null),[auto,setAuto]=useState(false);
 const others=ready.filter(v=>v.assignmentRef.id!==assignmentRef.id),chosen=next.flatMap(v=>{const step=others.find(r=>r.assignmentRef.id===v.id);return step?[{...step,checks:commandsOf(v.lines)}]:[];}),left=Math.min(...[ready.find(v=>v.assignmentRef.id===assignmentRef.id),...chosen].map(v=>missionLimits.calls-(v?.usedCalls??0))),calls=Math.min(wanted??left,left);
 const valid=allowed(commands)&&chosen.every(v=>allowed(v.checks))&&left>0&&calls>0&&minutes>=missionLimits.minutes&&minutes<=missionLimits.maxMinutes,plain=!chosen.length&&minutes===missionLimits.minutes&&calls===left&&!auto;
 async function start(){
  if(step||!targets)return;const secret=password;setPassword('');setStep('비밀번호 확인 중');access.onFailure(null);let current:DocumentSession|null=null;
  try{
   try{current=await reauthenticateForTakeover(client,session as Parameters<typeof reauthenticateForTakeover>[1],secret);}catch(e){throw e instanceof ApiError&&e.status===401?new ApiError('PASSWORD_WRONG',412):e;}
   await startAgentWork({client,session:current,projectId,assignmentRef,understandingRef,targets,checks:commands,run:plain?null:{next:chosen,minutes,calls,auto},onStep:v=>{if(live.current)setStep(v);},active:()=>live.current});
  }catch(e){access.onFailure(e instanceof ApiError?e.code:'RESPONSE_INVALID');}
  // 화면을 떠났더라도 바뀐 로그인은 알려야 다른 화면의 저장이 막히지 않는다.
  finally{if(live.current)setStep(null);if(current)access.onSession(current);}
 }
 if(unread)return <p role="alert">{unread} · 바꿀 파일을 확인하지 못했습니다. 새로고침해 주세요.</p>;
 if(!targets)return <p role="status">바꿀 파일 확인 중</p>;
 if(!targets.length)return <p>이 임무에는 바꿀 파일이 정해져 있지 않아 파일 작업을 맡길 수 없습니다.</p>;
 return <section aria-label="파일 작업"><div className="title-row"><h4>파일 작업</h4><Help><span>Agent가 아래 파일만 바꿀 수 있습니다. 명령을 실행하거나 파일을 바꾸기 전에 매번 이 화면에서 묻습니다.</span><span>언제든 중지할 수 있고, 멈춘 뒤 PC에 남은 프로세스 수를 알려 줍니다.</span><span>확인 명령은 Agent가 끝난 뒤 PC가 작업 폴더에서 직접 실행합니다. 한 줄에 하나씩, 최대 10개입니다. 모두 종료 코드 0으로 끝나야 합격으로 정할 수 있습니다.</span></Help></div>
  <ul>{targets.map(v=><li key={v}>{v}</li>)}</ul>{failure&&failure!=='WORK_CANCELLED'?<p role="alert">{missionMessage(failure)}</p>:null}{pcBusy?<p role="status">{missionMessage('MISSION_WRITER_BUSY')}</p>:null}
  {step?<p role="status">{step}… · PC 창을 닫지 마세요</p>:<form onSubmit={e=>{e.preventDefault();void start();}}><label>확인 명령<textarea value={lines} onChange={e=>setLines(e.target.value)} rows={3} placeholder="npm test" required spellCheck={false} disabled={blocked}/></label>{commands.length>10?<p role="alert">확인 명령은 최대 10개입니다.</p>:null}{left<1?<p role="alert">{missionMessage('MISSION_CALLS_EXCEEDED')}</p>:null}
   <details><summary>이어서 할 임무와 한도{chosen.length?` · ${chosen.length}개 이어서`:''}{auto?' · 묻지 않기':''}</summary>
    <div className="title-row"><h5>이어서 할 임무</h5><Help><span>고른 순서대로 이 임무 다음에 합니다. 확인 명령이 모두 통과해야 다음 임무로 넘어갑니다.</span><span>승인 지점이 있으면 그 앞에서 멈추고, 앞 임무를 합격으로 정한 뒤 다시 시작합니다. 자동으로 넘어간 것은 합격이 아닙니다.</span></Help></div>
    {others.length?<ul>{others.map(v=>{const id=v.assignmentRef.id,at=next.findIndex(n=>n.id===id);return <li key={id}><label><input type="checkbox" checked={at>=0} disabled={blocked||at<0&&chosen.length+1>=missionLimits.steps} onChange={e=>{const on=e.target.checked;setNext(p=>on?[...p,{id,lines:v.checks.join('\n')||lines}]:p.filter(n=>n.id!==id));}}/>{at>=0?`${at+1}. `:''}{v.taskCode} · {v.title}</label><p>바꿀 파일: {v.targets.join(', ')}</p>{at>=0?<label>확인 명령<textarea value={next[at]!.lines} onChange={e=>{const value=e.target.value;setNext(p=>p.map(n=>n.id===id?{...n,lines:value}:n));}} rows={2} required spellCheck={false} disabled={blocked}/></label>:null}</li>;})}</ul>:<p>이해 확인을 마친 다른 임무가 없습니다.</p>}
    <label>임무마다 시간(분)<input type="number" min={missionLimits.minutes} max={missionLimits.maxMinutes} value={minutes} onChange={e=>setMinutes(Math.trunc(Number(e.target.value)))} disabled={blocked}/></label>
    <label>임무마다 명령 수<input type="number" min={1} max={Math.max(1,left)} value={calls} onChange={e=>setWanted(Math.trunc(Number(e.target.value)))} disabled={blocked}/></label>
    <div className="title-row"><label><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)} disabled={blocked}/>묻지 않기</label><Help><span>적힌 파일의 변경과 적어 둔 확인 명령은 묻지 않고 진행합니다. 다른 명령은 그대로 묻고, 다른 파일은 바꿀 수 없습니다.</span></Help></div>
   </details><label>비밀번호<input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" required disabled={blocked}/></label><button type="submit" className="primary" disabled={blocked||!password||!valid}>작업 시작</button></form>}</section>;
}
