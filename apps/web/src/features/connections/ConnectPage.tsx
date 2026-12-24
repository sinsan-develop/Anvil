import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {Help} from '../../shell/Help.ts';
import {openSessionChannel} from '../../shell/session-sync.ts';
import {checkNumber,readConnectLink,type ConnectRequest} from '../../../../../contracts/runtime/pc-connect-link.ts';
import {listProjects,type ProjectSummary} from '../projects/api.ts';
import {connectDeadline,connectMessage,connectNeedsRestart,connectPc,connectPermissions,createConnectProject,disconnectPc,knownPc,projectState,projectUnusable,type ConnectStep} from './pc-connect.ts';
import './pc-connect.css';

interface Session{user:{id:string;displayName:string};clientId:string;csrfToken:string;reauthUntil:string|null}
function readSession(value:unknown):Session{
 const v=value as Session;if(typeof v?.user?.id!=='string'||typeof v.user.displayName!=='string'||typeof v.clientId!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(v.csrfToken))throw new ApiError('RESPONSE_INVALID');return v;
}
/** 연결하는 동안 비밀번호 확인이 끝나지 않을 만큼 남아 있을 때만 다시 묻지 않는다. */
const confirmed=(session:Session|null)=>!!session?.reauthUntil&&Date.parse(session.reauthUntil)-Date.now()>120_000;
async function allProjects(client:ApiClient):Promise<ProjectSummary[]>{
 const items:ProjectSummary[]=[];let cursor:string|null=null;for(let page=0;page<20;page++){const v=await listProjects(client,'',false,cursor);items.push(...v.items);cursor=v.nextCursor;if(!cursor)break;}return items;
}
/** 목록에서 "새 프로젝트 만들기"를 고른 값. 프로젝트 번호와 겹치지 않는다. */
const creating='new';
/** PC 연결 프로그램이 여는 화면. 비밀번호와 "연결" 한 번으로 끝낸다. */
export function ConnectPage({client}:{client:ApiClient}){
 const [request,setRequest]=useState<ConnectRequest|null>(()=>readConnectLink(location.hash)),[number,setNumber]=useState('');
 const [session,setSession]=useState<Session|null>(null),[loading,setLoading]=useState(true),[projects,setProjects]=useState<Pick<ProjectSummary,'id'|'name'>[]>([]),[projectId,setProjectId]=useState(''),[known,setKnown]=useState<boolean|null>(null),[name,setName]=useState(''),[problem,setProblem]=useState<string|null>(null),[replaces,setReplaces]=useState<string|null>(null);
 const [loginName,setLoginName]=useState(''),[password,setPassword]=useState(''),[step,setStep]=useState<ConnectStep|null>(null),[busy,setBusy]=useState(false),[failure,setFailure]=useState<unknown>(null),[registration,setRegistration]=useState<string|null>(null),[ended,setEnded]=useState(false),[expired,setExpired]=useState(false);
 const alive=useRef(true),working=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{const changed=()=>{if(location.hash.startsWith('#/connect/')&&!working.current)setRequest(readConnectLink(location.hash));else if(!location.hash.startsWith('#/connect/'))location.reload();};addEventListener('hashchange',changed);return()=>removeEventListener('hashchange',changed);},[]);
 useEffect(()=>{setNumber('');if(!request)return;let current=true;void checkNumber(request.fingerprint,request.codeDigest).then(v=>{if(current)setNumber(v);});const timer=setInterval(()=>setExpired(Date.now()>=connectDeadline(request)),1000);setExpired(Date.now()>=connectDeadline(request));return()=>{current=false;clearInterval(timer);};},[request]);
 const showProjects=async()=>{const items=await allProjects(client);if(!alive.current)return;setProjects(items);setProjectId(old=>items.some(p=>p.id===old)?old:items.find(p=>p.id===request?.project)?.id??(items.length===1?items[0]!.id:items.length?'':creating));};
 useEffect(()=>{void(async()=>{try{const v=readSession(await client.get('/api/v1/session'));if(!alive.current)return;setSession(v);await showProjects();}catch(e){if(alive.current&&!(e instanceof ApiError&&e.status===401))setFailure(e);}finally{if(alive.current)setLoading(false);}})();},[]);
 // 확인이 끝나기 전에 연결을 눌러 거절된 경우에도 단추를 막도록, busy가 풀리면 다시 확인한다.
 useEffect(()=>{setKnown(null);setProblem(null);setReplaces(null);if(!session||!projectId||projectId===creating||!request||registration||working.current)return;let current=true;void knownPc(client,projectId,request).then(v=>{if(current)setKnown(v);});void projectState({client,session,projectId,request}).then(v=>{if(current&&!working.current){setProblem(v.problem);setReplaces(v.replaces);}});return()=>{current=false;};},[session?.user.id,projectId,request,busy,registration]);
 const signedIn=(v:unknown)=>{const next=readSession(v),channel=openSessionChannel(()=>{});channel.announce();channel.close();setSession(next);return next;};
 async function submit(event:FormEvent){
  event.preventDefault();if(working.current||!request)return;working.current=true;setBusy(true);setFailure(null);setProblem(null);const secret=password;setPassword('');
  try{
   let current=session,target=projectId;
   if(!current){current=signedIn(await client.postAuth('login',{loginName,password:secret,clientLabel:'웹 브라우저'}));current=signedIn(await client.postAuth('reauthenticate',{password:secret},current.csrfToken));await showProjects();return;}
   if(!confirmed(current))current=signedIn(await client.postAuth('reauthenticate',{password:secret},current.csrfToken));
   if(target===creating){setStep('프로젝트 만드는 중');const made=await createConnectProject({client,session:current,request,name});target=made.id;if(!alive.current)return;setProjects(old=>[...old.filter(p=>p.id!==made.id),made]);setProjectId(made.id);}
   const view=await connectPc({client,session:current,projectId:target,request,onStep:v=>{if(alive.current)setStep(v);},active:()=>alive.current});if(alive.current)setRegistration(view.registrationRef.id);
  }catch(e){if(alive.current){setStep(null);setFailure(e);if(e instanceof ApiError&&(e.status===401&&session||e.code==='REAUTHENTICATION_REQUIRED'||e.code==='WRITER_AUTH_REQUIRED'))setSession(old=>e.status===401?null:old&&{...old,reauthUntil:null});}}
  finally{working.current=false;if(alive.current)setBusy(false);}
 }
 async function disconnect(){
  if(working.current||!session||!registration)return;working.current=true;setBusy(true);setFailure(null);
  try{let current=session;if(!confirmed(current)){if(!password)throw new ApiError('REAUTHENTICATION_REQUIRED',412);const secret=password;setPassword('');current=signedIn(await client.postAuth('reauthenticate',{password:secret},current.csrfToken));}await disconnectPc({client,session:current,projectId,registrationId:registration});if(alive.current)setEnded(true);}
  catch(e){if(alive.current){setFailure(e);if(e instanceof ApiError&&e.code==='REAUTHENTICATION_REQUIRED')setSession(old=>old&&{...old,reauthUntil:null});}}
  finally{working.current=false;if(alive.current)setBusy(false);}
 }
 const passwordField=<label>비밀번호<input name="password" type="password" value={password} onChange={e=>setPassword(e.target.value)} required autoComplete="current-password" disabled={busy}/></label>;
 const shown=failure??(problem?new ApiError(problem):null),blocked=!!problem&&projectUnusable(problem),alert=shown?<p role="alert">{connectMessage(shown)}{shown instanceof ApiError&&shown.code==='PROJECT_CONTROL_REQUIRED'?<> <a href={`/#/projects/${projectId}/control`} target="_blank" rel="noreferrer">작업 권한 인계 열기</a></>:null}</p>:null,project=projects.find(p=>p.id===projectId);
 if(!request)return <main className="pc-connect"><section className="status-card auth-form"><h1>PC 연결</h1><p role="alert">연결 주소가 올바르지 않습니다. PC에서 "Anvil PC 연결"을 다시 실행해 주세요.</p></section></main>;
 if(registration)return <main className="pc-connect"><section className="status-card auth-form"><h1>{ended?'연결을 해제했습니다':'연결됨'}</h1><dl><dt>PC</dt><dd>{request.host}</dd><dt>폴더</dt><dd>{request.folder}</dd><dt>프로젝트</dt><dd>{project?.name}</dd></dl>{alert}
  {ended?<p>PC 창은 닫아도 됩니다.</p>:<><p role="status">PC 창을 열어 두면 연결이 유지됩니다.</p>{confirmed(session)?null:passwordField}<div className="action-row"><a className="button-link" href={`/#/projects/${projectId}/connections`}>프로젝트로 이동</a><button type="button" disabled={busy} onClick={()=>void disconnect()}>{busy?'해제하는 중':'연결 해제'}</button></div></>}</section></main>;
 const stopped=expired&&!busy||failure instanceof ApiError&&connectNeedsRestart(failure.code);
 return <main className="pc-connect"><section className="status-card auth-form">
  <div className="title-row"><h1>PC 연결</h1><Help label="연결하면 허용하는 일">이 프로젝트에서만 30일 동안 허용합니다: {connectPermissions.map(([,label])=>label).join(', ')}. 다른 권한 규칙은 바꾸지 않습니다. 쓸 수 있는 파일은 고른 폴더의 anvil/result.txt 하나입니다.</Help></div>
  <p className="pc-connect-number"><span>확인 번호</span><strong aria-live="polite">{number}</strong></p>
  <p>PC 창의 번호와 같을 때만 연결하세요. PC 창을 직접 열지 않았다면 이 화면을 닫으세요.</p>
  <dl><dt>PC</dt><dd>{request.host}{known===false?<span className="pc-connect-new">처음 연결하는 PC</span>:null}</dd><dt>폴더</dt><dd>{request.folder}</dd></dl>
  {replaces&&!stopped?<p role="status">연결하면 지금 연결된 PC({replaces})의 연결은 끊깁니다.</p>:null}
  {stopped?<p role="alert">{failure?connectMessage(failure):'연결 시간이 지났습니다. PC에서 "Anvil PC 연결"을 다시 실행해 주세요.'}</p>:<>{alert}
  {loading?<p role="status">로그인 상태를 확인하고 있습니다.</p>:<form onSubmit={e=>void submit(e)}>
   {session?<label>프로젝트<select value={projectId} onChange={e=>{setFailure(null);setProjectId(e.target.value);}} required disabled={busy}><option value="">프로젝트를 고르세요</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}<option value={creating}>새 프로젝트 만들기</option></select></label>
    :<label>사용자명<input name="username" value={loginName} onChange={e=>setLoginName(e.target.value)} required autoComplete="username" autoCapitalize="none" spellCheck={false} disabled={busy}/></label>}
   {session&&projectId===creating?<label>새 프로젝트 이름<input name="projectName" value={name} onChange={e=>setName(e.target.value)} required maxLength={200} autoComplete="off" disabled={busy}/></label>:null}
   {session&&confirmed(session)||busy||blocked?null:passwordField}
   <button className="primary" type="submit" disabled={busy||!number||!!session&&(!projectId||blocked)}>{busy?`${step??'확인 중'}…`:session?'연결':'로그인'}</button>
  </form>}</>}
 </section></main>;
}
