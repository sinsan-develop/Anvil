import { Help } from '../../shell/Help.ts';
import {useEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';
import {definitionOwned,newDefinition,editDefinition,prepareDefinition,markDefinitionUnknown,sendDefinition,readDefinition,failDefinition,editRejectedDefinition,bindDefinitionApproval,type DefinitionBuffer,type DefinitionView} from './connection-definition-api.ts';
import {readEnvironmentConfiguration,type EnvironmentView} from './environment-configuration-api.ts';
interface Props{onTransferTarget?:(v:DefinitionView)=>void;onHumanReport?:(v:DefinitionView)=>void;client:ApiClient;projectId:string;session:DocumentSession;buffer:DefinitionBuffer|null;onChange:(expected:DefinitionBuffer|null,next:DefinitionBuffer)=>boolean;onApprovalRequest:(b:DefinitionBuffer)=>boolean;approvalRequestId:string|null;onAuthenticationLost:()=>void}
export function ConnectionDefinitionPanel({onTransferTarget,onHumanReport,client,projectId,session,buffer,onChange,onApprovalRequest,approvalRequestId,onAuthenticationLost}:Props){
 const identity=JSON.stringify([projectId,session.user.id,session.clientId,session.csrfToken]),owner=useRef({identity,client,transport:client.transport,session,sequence:0,pending:false});if(owner.current.identity!==identity||owner.current.client!==client||owner.current.transport!==client.transport||owner.current.session!==session)owner.current={identity,client,transport:client.transport,session,sequence:0,pending:false};
 const scope=owner.current,alive=useRef(true);useEffect(()=>{alive.current=true;return()=>{alive.current=false;owner.current.sequence++;};},[]);
 const[jsonDraft,setJsonDraft]=useState<{owner:object;values:Record<string,string>;invalid:string[]}|null>(null);
 const jsonState=jsonDraft?.owner===scope?jsonDraft:null;
 const[bub,setBusy]=useState<object|null>(null),[error,setError]=useState<{owner:object;value:string}|null>(null),[shown,storeShown]=useState<{owner:object;view:DefinitionView}|null>(null),[refId,setRefId]=useState(''),[refVersion,setRefVersion]=useState('1'),[refHash,setRefHash]=useState('');
 const displayed=useRef(shown);function setShown(next:typeof shown){displayed.current=next;storeShown(next);}
 const environmentRequest=useRef(0),environmentFlight=useRef<object|null>(null);
 const[environment,setEnvironment]=useState<{selection:NonNullable<typeof shown>;view:EnvironmentView|null;error:string|null;loading:boolean}|null>(null);
 const environmentShown=shown&&shown.owner===scope&&environment?.selection===shown?environment:null;
 async function inspectEnvironment(){
  const selection=displayed.current,ref=selection?.view.definition.environmentRef;
  if(!selection||selection!==shown||selection.owner!==scope||!ref||environmentFlight.current===selection)return;
  const sequence=scope.sequence,ticket=++environmentRequest.current;
  const active=()=>current(sequence)&&displayed.current===selection&&environmentRequest.current===ticket;
  if(!active())return;
  environmentFlight.current=selection;setEnvironment({selection,view:null,error:null,loading:true});
  try{const value=await readEnvironmentConfiguration(client,projectId,'ENVIRONMENT_VERSION',ref,active);if(active())setEnvironment({selection,view:value,error:null,loading:false});}
  catch(e){if(active()){const a=e instanceof ApiError?e:new ApiError('RESPONSE_INVALID');setEnvironment({selection,view:null,error:a.code,loading:false});if(a.status===401)onAuthenticationLost();}}
  finally{if(environmentRequest.current===ticket)environmentFlight.current=null;}
 }
 function closeEnvironment(){environmentRequest.current++;environmentFlight.current=null;setEnvironment(null);}
 const renderedRoute=globalThis.location?.hash;
 const b=buffer&&definitionOwned(buffer,client,session,projectId)?buffer:null,busy=bub===scope,view=shown?.owner===scope?shown.view:null,locked=!!b?.pending;
 const live=useRef({buffer,session,client});live.current={buffer,session,client};
 const current=(sequence:number)=>alive.current&&owner.current===scope&&scope.sequence===sequence&&client.transport===scope.transport&&live.current.session===session&&globalThis.location?.hash===renderedRoute;
 function replace(old:DefinitionBuffer|null,next:DefinitionBuffer){if(owner.current!==scope||client.transport!==scope.transport||!onChange(old,next))throw new ApiError('CONNECTION_COMMAND_PRESERVED',412);}
 async function run(action:(check:()=>boolean)=>Promise<void>){if(scope.pending)return;scope.pending=true;const seq=++scope.sequence,check=()=>current(seq);setBusy(scope);setError(null);setShown(null);try{await action(check);}catch(e){if(check()){const a=e instanceof ApiError?e:new ApiError('RESPONSE_INVALID');setError({owner:scope,value:a.code});if(a.status===401)onAuthenticationLost();}}finally{scope.pending=false;if(owner.current===scope){setBusy(null);}}}
 function edit(field:string,value:any){if(!b||locked)return;setShown(null);try{replace(b,field==='reason'?editDefinition(b,{reason:value}):editDefinition(b,{definition:{...b.definition,[field]:value}}));}catch(e){setError({owner:scope,value:e instanceof ApiError?e.code:'CONNECTION_DEFINITION_INPUT_INVALID'});}}
 function jsonField(field:string,raw:string){const values={...(jsonState?.values??{}),[field]:raw};try{const value=JSON.parse(raw);setJsonDraft({owner:scope,values,invalid:(jsonState?.invalid??[]).filter(k=>k!==field)});edit(field,value);}catch{setJsonDraft({owner:scope,values,invalid:[...new Set([...(jsonState?.invalid??[]),field])]});setShown(null);}}
 async function save(){if(!b)return;await run(async check=>{let work=markDefinitionUnknown(b);replace(b,work);let applied=false;try{const stored=await sendDefinition(client,session,work,check);if(!check())return;replace(work,stored);work=stored;applied=true;const value=await readDefinition(client,projectId,stored.pending!.receipt.data.ref,check);if(check())setShown({owner:scope,view:value});}catch(e){if(!check())return;const next=failDefinition(work,e,applied);replace(work,next);throw e;}});}
 return <section aria-label="연결 정의 설정"><div className="title-row"><h3>연결 정의 설정</h3><Help><span>명시 설정 저장만 지원합니다.</span><span>NOT_READY · 실제 연결·계정·능력 미검증 · 실행 허가 false</span></Help></div>
 {!b?<>{buffer?<p>원래 연결 문맥의 원명령을 보존했습니다. <Help>해당 문맥에서 재확인하세요.</Help></p>:<button type="button" onClick={()=>replace(null,newDefinition(client,session,projectId))}>새 연결 정의 작성</button>}</>:<>
 <fieldset disabled={locked||busy}><legend>별도 설정 원형</legend>{(['label','toolProduct','toolVersion','adapterKind'] as const).map(k=><label key={k}>{k}<input aria-label={'연결 정의 '+k} value={b.definition[k]} onChange={e=>edit(k,e.target.value)}/></label>)}
 <label>설정 이유<textarea aria-label="연결 정의 이유" value={b.reason} onChange={e=>edit('reason',e.target.value)}/></label>
 <label>모델 옵션 JSON<textarea aria-label="연결 정의 모델 옵션" value={jsonState?.values.modelOptions??JSON.stringify(b.definition.modelOptions)} onChange={e=>jsonField('modelOptions',e.target.value)}/></label>
 {(['connectorId','accountRef','environmentRef','capabilityReportRef'] as const).map(k=><label key={k}>{k} · 명시 null은 미확인<textarea aria-label={'연결 정의 '+k} value={jsonState?.values[k]??JSON.stringify(b.definition[k])} onChange={e=>jsonField(k,e.target.value)}/></label>)}
 </fieldset>
 {!b.pending?<button type="button" disabled={busy||!!jsonState?.invalid.length} onClick={()=>void run(async check=>{const next=await prepareDefinition(client,session,b,check);if(check())replace(b,next);})}>연결 정의 원명령 준비</button>:<><p>정의 원명령 {b.pending.command.commandId} · {b.pending.state}</p>
 {b.pending.state==='REQUIRED'?<><button type="button" disabled={busy} onClick={()=>onApprovalRequest(b)}>연결 정의 일회 승인 요청 작성</button>{approvalRequestId?<button type="button" disabled={busy} onClick={()=>void run(async check=>{const next=await bindDefinitionApproval(client,session,b,approvalRequestId,check);if(check())replace(b,next);})}>연결 정의 별도 승인 결정 확인</button>:null}</>:null}
 {['PREPARED','BOUND','UNKNOWN'].includes(b.pending.state)?<button type="button" disabled={busy} onClick={()=>void save()}>{b.pending.state==='UNKNOWN'?'같은 연결 정의 명령 결과 재확인':'연결 정의 저장'}</button>:null}
 {b.pending.state==='REJECTED'?<button type="button" disabled={busy} onClick={()=>replace(b,editRejectedDefinition(b))}>연결 정의 거절 확인 후 수정</button>:null}
 {b.pending.state==='STORED'?<button type="button" disabled={busy} onClick={()=>{setJsonDraft(null);setShown(null);replace(b,newDefinition(client,session,projectId));}}>다른 연결 정의 작성</button>:null}
 {b.pending.receipt?<button type="button" disabled={busy} onClick={()=>void run(async check=>{const value=await readDefinition(client,projectId,b.pending!.receipt.data.ref,check);if(check())setShown({owner:scope,view:value});})}>저장 연결 정의 고정 조회</button>:null}</>}
 </>}
 <fieldset disabled={busy}><legend>알려진 연결 정의 고정 조회</legend><label>연결 ID<input aria-label="정의 조회 ID" value={refId} onChange={e=>{scope.sequence++;setShown(null);setRefId(e.target.value);}}/></label><label>버전<input aria-label="정의 조회 버전" value={refVersion} onChange={e=>{scope.sequence++;setShown(null);setRefVersion(e.target.value);}}/></label><label>hash<input aria-label="정의 조회 hash" value={refHash} onChange={e=>{scope.sequence++;setShown(null);setRefHash(e.target.value);}}/></label><button type="button" onClick={()=>void run(async check=>{const value=await readDefinition(client,projectId,{id:refId,version:Number(refVersion),contentHash:refHash},check);if(check())setShown({owner:scope,view:value});})}>알려진 연결 정의 조회</button></fieldset>
 {jsonState?.invalid.length?<p role="alert">JSON 입력을 완성하세요: {jsonState.invalid.join(', ')}</p>:null}{busy?<p role="status">연결 정의 고정 자료 확인 중</p>:null}{error?.owner===scope?<p role="alert">{error.value}</p>:null}{b?.failure?<p role="alert">{b.failure.code} · 원명령 보존</p>:null}
 {view?<section aria-label="연결 정의 고정 원문"><p>{view.ref.id} · v{view.ref.version} · {view.ref.contentHash}</p><p>NOT_READY · UNVERIFIED · 설정 head 일치 {String(view.currentStatus.configurationCurrent)} · 실제 실행 허가 false</p><pre>{JSON.stringify(view.definition,null,2)}</pre>
 {view.definition.environmentRef?<button type="button" disabled={!!environmentShown?.loading} onClick={()=>void inspectEnvironment()}>당시 환경 정의 열기</button>:<p>당시 환경 참조 미기록</p>}
 {environmentShown?<section aria-label="연결 정의 당시 환경 원문">
 {environmentShown.loading?<p role="status">당시 환경 보호 자료 확인 중</p>:null}
 {environmentShown.error?<p role="alert">{environmentShown.error}</p>:null}
 {environmentShown.view?<><p>저장 당시 환경 원형 검산 · {environmentShown.view.historyVerification}</p><p>{environmentShown.view.ref.id} · v{environmentShown.view.ref.version} · {environmentShown.view.ref.contentHash}</p><p>현재 구성 {environmentShown.view.current.configurationCurrentness} · 확인 {environmentShown.view.current.checkedAt}</p><p>{environmentShown.view.current.issues.map(issue=>issue.code).join(' · ')}</p><pre>{JSON.stringify(environmentShown.view.snapshot,null,2)}</pre><p>실제 실행 허가 false · 실제 관측 미확인</p></>:null}
 <button type="button" onClick={closeEnvironment}>당시 환경 원문 닫기</button></section>:null}
 {onTransferTarget?<button type="button" disabled={busy} onClick={()=>{if(shown&&displayed.current===shown&&shown.owner===scope&&current(scope.sequence)&&!scope.pending&&globalThis.location?.hash===renderedRoute)onTransferTarget(view);}}>이 등록 정의를 인계 준비 대상으로 선택</button>:null}
 {onHumanReport?<button type="button" disabled={!!view.definition.environmentRef} aria-describedby={view.definition.environmentRef?'definition-report-blocked':undefined} onClick={()=>onHumanReport(view)}>이 정의로 사람 보고 작성</button>:null}<button type="button" onClick={()=>setShown(null)}>연결 정의 원문 닫기</button>
 {onHumanReport&&view.definition.environmentRef?<p className="meta"><span id="definition-report-blocked">환경이 연결된 정의로는 사람 보고를 보관할 수 없습니다.</span> <Help>연결된 환경을 확인하는 기능이 아직 없어 서버가 보관을 거절합니다. 사람 보고가 필요하면 환경을 연결하지 않은 정의에서 작성하세요.</Help></p>:null}</section>:null}
 </section>;
}
