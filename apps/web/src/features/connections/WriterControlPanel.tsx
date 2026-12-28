import { Help } from '../../shell/Help.ts';
import { FailureLine } from '../../shell/FailureLine.ts';
import {useEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';
import type {Ref} from './api.ts';
import {listSourceRoots,type RootHit} from './source-roots-api.ts';
import {listHumanRegistrations,type TrustHit} from './trust-api.ts';
import {pickable,prepareBoundary,prepareRevoke,readWriterControl,sendWriterCommand,writerStatus,type WriterCommand,type WriterControl} from './writer-control-api.ts';

interface Props{client:ApiClient;projectId:string;session:DocumentSession;onAuthenticationLost:()=>void}
interface Shown{control:WriterControl;registrations:TrustHit[];roots:RootHit[];readAt:number}
const every=10_000,rejected=(status:number)=>[400,403,404,409,412,422].includes(status);
const guide:Record<string,string>={WRITER_REGISTRATION_CONFLICT:'이전 PC 연결이 아직 해제되지 않았거나 고른 PC의 연결이 끝났습니다. PC에서 "Anvil PC 연결"을 다시 실행하면 이어집니다.',WRITER_REGISTRATION_REVOKED:'이 PC의 연결이 해제됐습니다. 그 PC에서 "Anvil PC 연결"을 다시 실행하면 남은 권한을 회수하고 이어집니다.',WRITER_REGISTRATION_PAUSED:'프로젝트의 권한 설정 때문에 PC 연결이 잠시 멈췄습니다.',WRITER_PREVIOUS_PC_REQUIRED:'이전 PC에 쓰기 권한이 남아 있습니다. 그 PC에서 회수해야 합니다.',WRITER_PATH_INVALID:'폴더 안의 파일 이름을 한 줄에 하나씩 적어 주세요. 예: notes/result.txt',WRITER_AUTH_REQUIRED:'최근 5분 안에 다시 로그인을 확인한 뒤 요청해 주세요.',REAUTHENTICATION_REQUIRED:'최근 5분 안에 다시 로그인을 확인한 뒤 요청해 주세요.',WRITER_SOURCE_NOT_CURRENT:'폴더 선언이 바뀌었거나 이 PC의 폴더가 아닙니다.'};
export function WriterControlPanel(props:Props){return <WriterControlScope key={JSON.stringify([props.projectId,props.session.user.id,props.session.clientId,props.session.csrfToken])} {...props}/>;}
function WriterControlScope({client,projectId,session,onAuthenticationLost}:Props){
 const [open,setOpen]=useState(false),[shown,setShown]=useState<Shown|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[pending,setPending]=useState<WriterCommand|null>(null),[notice,setNotice]=useState<string|null>(null);
 const [registration,setRegistration]=useState(''),[root,setRoot]=useState(''),[paths,setPaths]=useState('');
 const alive=useRef(true),sequence=useRef(0),lock=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;sequence.current++;};},[]);
 function fail(e:unknown){const a=e instanceof ApiError?e:new ApiError('RESPONSE_INVALID');setError(a.code);if(a.status===401)onAuthenticationLost();return a;}
 async function read(){
  const seq=++sequence.current,active=()=>alive.current&&seq===sequence.current;
  try{
   const control=await readWriterControl(client,projectId,session,active);if(!active())return;
   const [trust,roots]=control.parts==='ON'?await Promise.all([listHumanRegistrations(client,projectId),listSourceRoots(client,projectId)]):[{items:[]},{items:[]}];
   if(active()){setShown({control,registrations:trust.items.filter(pickable),roots:roots.items.filter(v=>v.status==='DECLARED'),readAt:Date.now()});setError(null);}
  }catch(e){if(active()){setShown(null);fail(e);}}
 }
 // 만료와 회수 결과를 놓치지 않도록 열려 있는 동안 다시 읽는다.
 useEffect(()=>{if(!open)return;void read();const timer=setInterval(()=>{if(!lock.current)void read();},every);return()=>{clearInterval(timer);sequence.current++;};},[open,client]);
 async function send(make:()=>Promise<WriterCommand>|WriterCommand){
  if(lock.current)return;lock.current=true;setBusy(true);setNotice(null);let kept:WriterCommand|null=null;
  try{kept=await make();if(!alive.current)return;setPending(kept);await sendWriterCommand(client,projectId,session,kept);if(!alive.current)return;setPending(null);await read();if(alive.current)setNotice('요청을 저장했습니다. PC의 연결 프로그램이 확인하면 상태가 바뀝니다.');}
  catch(e){if(alive.current){const a=fail(e);if(kept&&rejected(a.status))setPending(null);}}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 const current=shown?.control.current??null,status=current&&writerStatus(current,shown!.readAt),pick=<T extends {[k in K]:Ref},K extends string>(items:T[],key:K,id:string)=>items.find(v=>v[key].id===id)?.[key]??null;
 const registrationRef=shown&&pick(shown.registrations,'registrationRef',registration),rootRef=shown&&pick(shown.roots,'ref',root);
 return <section aria-label="쓰기 권한 관리"><button type="button" onClick={()=>setOpen(!open)}>{open?'쓰기 권한 관리 닫기':'쓰기 권한 관리 열기'}</button>{open?<>
  {shown?<p>실행 부품: {shown.control.parts==='ON'?'켜짐':'꺼짐'} <Help>서버의 보호 설정으로만 켜고 끕니다. 켜져 있어도 Agent에게 일을 시키는 기능은 아직 없습니다.</Help></p>:error?null:<p role="status">확인 중</p>}
  {status?<><p role="status">쓰기 권한: {status.label}{status.remaining?` · 남은 기한 ${status.remaining}`:''}</p>{status.warning?<p role="alert">{status.warning}</p>:null}</>:null}
  {pending?<><p role="alert">보낸 요청의 결과를 확인하지 못했습니다. 새 요청을 만들지 않습니다.</p><button type="button" disabled={busy} onClick={()=>void send(()=>pending)}>같은 요청 결과 확인</button></>:null}
  {status?.canEstablish&&!pending?<fieldset disabled={busy}><legend>쓰기 경계 확인</legend>
   <label>등록된 PC<select aria-label="등록된 PC" value={registration} onChange={e=>setRegistration(e.target.value)}><option value="">선택하세요</option>{shown!.registrations.map(v=><option key={v.registrationRef.id} value={v.registrationRef.id}>{v.hostLabel}</option>)}</select></label>
   <label>작업 폴더<select aria-label="작업 폴더" value={root} onChange={e=>setRoot(e.target.value)}><option value="">선택하세요</option>{shown!.roots.map(v=><option key={v.ref.id} value={v.ref.id}>{v.displayName}</option>)}</select></label>
   <label>쓸 수 있는 파일<textarea aria-label="쓸 수 있는 파일" value={paths} placeholder="notes/result.txt" onChange={e=>setPaths(e.target.value)}/></label>
   <button type="button" disabled={!registrationRef||!rootRef||!paths.trim()} onClick={()=>void send(()=>prepareBoundary({projectId,session,generation:shown!.control.generation,registrationRef:registrationRef!,rootRef:rootRef!,paths,current:current!}))}>경계 확인 요청</button></fieldset>:null}
  {status?.canRevoke&&!pending?<button type="button" disabled={busy} onClick={()=>{if(confirm('쓰기 권한 회수를 요청할까요? PC에서 실행 중인 작업을 중지하고 남은 프로세스가 없는지 확인합니다.'))void send(()=>prepareRevoke({projectId,session,generation:shown!.control.generation,current:current!}));}}>쓰기 권한 회수 요청</button>:null}
  {notice?<p role="status">{notice}</p>:null}
  {error?<FailureLine code={error}>{guide[error]?' · '+guide[error]:null}</FailureLine>:null}
  <button type="button" disabled={busy} onClick={()=>void read()}>상태 새로고침</button>
 </>:null}</section>;
}
