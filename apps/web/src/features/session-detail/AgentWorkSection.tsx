import {useEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';
import {reauthenticateForTakeover} from '../control-handoff/takeover-api.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';
import type {PlanRef} from '../design-trace/work-plan-api.ts';
import {missionMessage} from './agent-mission-api.ts';
import {startAgentWork,type WorkStep} from './agent-work.ts';

/** 로그인이 바뀌면 이 화면이 새로 그려지므로, 실패한 이유는 위쪽 화면이 기억한다. */
export interface WorkAccess{targets:string[];failure:string|null;onFailure:(code:string|null)=>void;onSession:(value:unknown)=>void}
/** 비밀번호 한 번과 단추 한 번으로 파일 작업을 맡긴다. */
export function AgentWorkSection({client,projectId,assignmentRef,understandingRef,session,blocked,pcBusy,checks,access}:{client:ApiClient;projectId:string;assignmentRef:PlanRef;understandingRef:PlanRef;session:DocumentSession;blocked:boolean;/** PC가 다른 임무를 하는 중 */pcBusy:boolean;/** 바로 전 작업에서 쓴 확인 명령 */checks:string[];access:WorkAccess}){
 const [password,setPassword]=useState(''),[lines,setLines]=useState(checks.join('\n')),[step,setStep]=useState<WorkStep|'비밀번호 확인 중'|null>(null),live=useRef(true);useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);const {targets,failure}=access,commands=[...new Set(lines.split('\n').map(v=>v.trim()).filter(Boolean))];
 async function start(){
  if(step)return;const secret=password;setPassword('');setStep('비밀번호 확인 중');access.onFailure(null);let current:DocumentSession|null=null;
  try{
   try{current=await reauthenticateForTakeover(client,session as Parameters<typeof reauthenticateForTakeover>[1],secret);}catch(e){throw e instanceof ApiError&&e.status===401?new ApiError('PASSWORD_WRONG',412):e;}
   await startAgentWork({client,session:current,projectId,assignmentRef,understandingRef,targets,checks:commands,onStep:v=>{if(live.current)setStep(v);},active:()=>live.current});
  }catch(e){access.onFailure(e instanceof ApiError?e.code:'RESPONSE_INVALID');}
  // 화면을 떠났더라도 바뀐 로그인은 알려야 다른 화면의 저장이 막히지 않는다.
  finally{if(live.current)setStep(null);if(current)access.onSession(current);}
 }
 if(!targets.length)return <p>이 임무에는 바꿀 파일이 정해져 있지 않아 파일 작업을 맡길 수 없습니다.</p>;
 return <section aria-label="파일 작업"><div className="title-row"><h4>파일 작업</h4><Help><span>Agent가 아래 파일만 바꿀 수 있습니다. 명령을 실행하거나 파일을 바꾸기 전에 매번 이 화면에서 묻습니다.</span><span>언제든 중지할 수 있고, 멈춘 뒤 PC에 남은 프로세스 수를 알려 줍니다.</span><span>확인 명령은 Agent가 끝난 뒤 PC가 작업 폴더에서 직접 실행합니다. 한 줄에 하나씩, 최대 10개입니다. 모두 종료 코드 0으로 끝나야 합격으로 정할 수 있습니다.</span></Help></div>
  <ul>{targets.map(v=><li key={v}>{v}</li>)}</ul>{failure&&failure!=='WORK_CANCELLED'?<p role="alert">{missionMessage(failure)}</p>:null}{pcBusy?<p role="status">{missionMessage('MISSION_WRITER_BUSY')}</p>:null}
  {step?<p role="status">{step}… · PC 창을 닫지 마세요</p>:<form onSubmit={e=>{e.preventDefault();void start();}}><label>확인 명령<textarea value={lines} onChange={e=>setLines(e.target.value)} rows={3} placeholder="npm test" required spellCheck={false} disabled={blocked}/></label>{commands.length>10?<p role="alert">확인 명령은 최대 10개입니다.</p>:null}<label>비밀번호<input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" required disabled={blocked}/></label><button type="submit" className="primary" disabled={blocked||!password||!commands.length||commands.length>10}>작업 시작</button></form>}</section>;
}
