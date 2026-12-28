import { Help } from '../../shell/Help.ts';
import { PaneTabs } from '../../shell/PaneTabs.tsx';
import type {DefinitionCapabilityReportView} from './definition-capability-report-api.ts';
import {NativeBoundaryPreparationPanel} from './NativeBoundaryPreparationPanel.tsx';
import type {NativeBuffer} from './native-boundary-preparation-api.ts';
import {WriterAuthorityCurrentPanel} from './WriterAuthorityCurrentPanel.tsx';
import {EnvironmentConfigurationPanel} from './EnvironmentConfigurationPanel.tsx';
import type {EnvironmentBuffer,EnvironmentView} from './environment-configuration-api.ts';
import {newDefinition,editDefinition} from './connection-definition-api.ts';
import {DefinitionCapabilityReportsPanel} from './DefinitionCapabilityReportsPanel.tsx';
import {newDefinitionReportFor,type DefinitionCapabilityReportBuffer,type DefinitionCapabilityReportChange} from './definition-capability-report-api.ts';
import {ConnectionDefinitionPanel} from './ConnectionDefinitionPanel.tsx';
import type {DefinitionBuffer,DefinitionView} from './connection-definition-api.ts';
import {CapabilityReportsPanel} from './CapabilityReportsPanel.tsx';
import type {CapabilityReportBuffer,CapabilityReportChange} from './capability-report-api.ts';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {CandidateProfile} from './CandidateProfile.ts';
import './connections.css';
import {ApiClient,ApiError} from '../../api/client.ts';
import {documentControl,type DocumentSession} from '../design-trace/editor-api.ts';
import {candidateAccess,capabilityNames,listCandidates,newCandidate,prepareCandidate,readCandidate,sendCandidate,type CandidateBuffer,type CandidateHit,type CandidateKind,type CandidateView,type Ref} from './api.ts';
import {SetupPc} from './SetupPc.ts';
import {TrustPanel} from './TrustPanel.tsx';
import {WriterControlPanel} from './WriterControlPanel.tsx';
import {LimitPolicyPanel} from './LimitPolicyPanel.tsx';
import {CandidateDocumentationEditor,CandidateDocumentationFact} from './CandidateDocumentation.tsx';
import {CandidateActionPolicy} from './CandidateActionPolicy.tsx';
import {CandidatePolicyPanel} from './CandidatePolicyPanel.tsx';
import type {CandidatePolicyBuffer,CandidatePolicyChange} from './candidate-policy-api.ts';
import {readPreviousCandidate} from './candidate-history.ts';
import type {CandidateDocumentation} from './candidate-documentation.ts';
import type {LimitBuffer,LimitBufferChange} from './limit-policy-api.ts';
import type {TrustBuffer,TrustBufferChange} from './trust-api.ts';

interface Props{sources?:ReactNode;onTransferTargetSelect?:(view:DefinitionView)=>void;onDefinitionReportSelect?:(view:DefinitionCapabilityReportView)=>void;onCapabilityReportSelect?:(ref:Ref)=>void;nativeBuffer?:NativeBuffer|null;onNativeChange?:(expected:NativeBuffer|null,next:NativeBuffer|null)=>boolean;onNativeApproval?:(b:NativeBuffer)=>boolean;nativeApprovalId?:string|null;environmentPolicyBuffer?:CandidatePolicyBuffer|null;onEnvironmentPolicyChange?:(change:CandidatePolicyChange)=>void;environmentBuffer?:EnvironmentBuffer|null;onEnvironmentChange?:(expected:EnvironmentBuffer|null,next:EnvironmentBuffer|null)=>boolean;onEnvironmentApproval?:(b:EnvironmentBuffer)=>boolean;environmentApprovalId?:string|null;definitionReportBuffer?:DefinitionCapabilityReportBuffer|null;onDefinitionReportChange?:(change:DefinitionCapabilityReportChange)=>boolean;definitionBuffer?:DefinitionBuffer|null;onDefinitionChange?:(old:DefinitionBuffer|null,next:DefinitionBuffer)=>boolean;onDefinitionApproval?:(b:DefinitionBuffer)=>boolean;definitionApprovalId?:string|null;capabilityReportBuffer?:CapabilityReportBuffer|null;onCapabilityReportChange?:(change:CapabilityReportChange)=>void;client:ApiClient;projectId:string;session:DocumentSession;buffer:CandidateBuffer|null;onChange:(value:CandidateBuffer|null)=>void;onAuthenticationLost:()=>void;trustBuffer:TrustBuffer|null;onTrustChange:(value:TrustBufferChange)=>void;limitBuffer:LimitBuffer|null;onLimitChange:(change:LimitBufferChange)=>void;policyBuffer:CandidatePolicyBuffer|null;onPolicyChange:(change:CandidatePolicyChange)=>void;materialPolicyBuffer:CandidatePolicyBuffer|null;onMaterialPolicyChange:(change:CandidatePolicyChange)=>void;preparationPolicyBuffer:CandidatePolicyBuffer|null;onPreparationPolicyChange:(change:CandidatePolicyChange)=>void;resultPolicyBuffer:CandidatePolicyBuffer|null;onResultPolicyChange:(change:CandidatePolicyChange)=>void;limitPolicyBuffer:CandidatePolicyBuffer|null;onLimitPolicyChange:(change:CandidatePolicyChange)=>void;sourceObservationPolicyBuffer:CandidatePolicyBuffer|null;onSourceObservationPolicyChange:(change:CandidatePolicyChange)=>void;hostTrustPolicyBuffer:CandidatePolicyBuffer|null;onHostTrustPolicyChange:(change:CandidatePolicyChange)=>void;baselinePolicyBuffer:CandidatePolicyBuffer|null;onBaselinePolicyChange:(change:CandidatePolicyChange)=>void;sourceDeclarationPolicyBuffer:CandidatePolicyBuffer|null;onSourceDeclarationPolicyChange:(change:CandidatePolicyChange)=>void}
const asError=(e:unknown)=>e instanceof ApiError?e:new ApiError('RESPONSE_INVALID');
const rejection=(e:{status:number})=>[400,403,404,409,412,422].includes(e.status);
export function ConnectionsPage({sources,onTransferTargetSelect,onDefinitionReportSelect,onCapabilityReportSelect,nativeBuffer,onNativeChange,onNativeApproval,nativeApprovalId,environmentPolicyBuffer,onEnvironmentPolicyChange,environmentBuffer,onEnvironmentChange,onEnvironmentApproval,environmentApprovalId,definitionReportBuffer,onDefinitionReportChange,definitionBuffer,onDefinitionChange,onDefinitionApproval,definitionApprovalId,capabilityReportBuffer,onCapabilityReportChange,client,projectId,session,buffer,onChange,onAuthenticationLost,trustBuffer,onTrustChange,limitBuffer,onLimitChange,policyBuffer,onPolicyChange,materialPolicyBuffer,onMaterialPolicyChange,preparationPolicyBuffer,onPreparationPolicyChange,resultPolicyBuffer,onResultPolicyChange,limitPolicyBuffer,onLimitPolicyChange,sourceDeclarationPolicyBuffer,onSourceDeclarationPolicyChange,sourceObservationPolicyBuffer,onSourceObservationPolicyChange,baselinePolicyBuffer,onBaselinePolicyChange,hostTrustPolicyBuffer,onHostTrustPolicyChange}:Props){
 const[kind,setKind]=useState<CandidateKind|''>(''),[items,setItems]=useState<CandidateHit[]>([]),[cursor,setCursor]=useState<string|null>(null),[storedView,setView]=useState<CandidateView|null>(null),[loading,setLoading]=useState(false),[working,setWorking]=useState(false),[error,setError]=useState<ApiError|null>(null);
 const [viewTag,setViewTag]=useState<string|null>(null),viewIdentity=[projectId,session.user.id,session.clientId,kind].join(':'),[detailOwner,setDetailOwner]=useState<object|null>(null);
 const alive=useRef(true),lock=useRef(false),request=useRef(0);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;request.current++;};},[]);
 // 목록 탐색은 성공 이력과 아직 성공하지 않은 요청 대상을 분리한다.
 type Navigation={key:string;client:ApiClient;transport:typeof fetch;history:(string|null)[];index:number;target:{cursor:string|null;index:number};failed:boolean;pending:boolean};
 const navigationKey=JSON.stringify([projectId,session.user.id,session.clientId,session.csrfToken,kind]);
 const navigation=useRef<Navigation>({key:navigationKey,client,transport:client.transport,history:[null],index:0,target:{cursor:null,index:0},failed:false,pending:false});
 if(navigation.current.key!==navigationKey||navigation.current.client!==client||navigation.current.transport!==client.transport){navigation.current={key:navigationKey,client,transport:client.transport,history:[null],index:0,target:{cursor:null,index:0},failed:false,pending:false};request.current++;}
 const scope=navigation.current,[listOwner,setListOwner]=useState<Navigation|null>(null),visibleItems=listOwner===scope?items:[],visibleCursor=listOwner===scope?cursor:null;
 const view=!loading&&detailOwner===scope&&viewTag===viewIdentity?storedView:null;
 const listCurrent=(captured:Navigation,seq:number)=>alive.current&&navigation.current===captured&&client.transport===captured.transport&&request.current===seq;
 const work=buffer?.projectId===projectId&&buffer.ownerUserId===session.user.id&&buffer.ownerClientId===session.clientId?buffer:null;
 function fail(e:unknown){const a=asError(e);setError(a);if(a.status===401)onAuthenticationLost();}
 async function list(next:string|null=null,index=0){const captured=navigation.current;if(captured.pending)return;captured.pending=true;captured.target={cursor:next,index};const seq=++request.current;setListOwner(captured);setLoading(true);setView(null);setItems([]);setCursor(null);setError(null);try{const v=await listCandidates(client,projectId,kind,next);if(listCurrent(captured,seq)){captured.history=[...captured.history.slice(0,index),next];captured.index=index;captured.failed=false;setItems(v.items);setCursor(v.nextCursor);}}catch(e){if(listCurrent(captured,seq)){captured.failed=true;setItems([]);setCursor(null);fail(e);}}finally{captured.pending=false;if(alive.current&&navigation.current===captured&&request.current===seq)setLoading(false);}}
 useEffect(()=>{void list();},[scope]);
 async function start(nextKind:CandidateKind,source:CandidateView|null=null){if(work||lock.current)return;lock.current=true;setWorking(true);setError(null);try{const generation=await documentControl(client,projectId,session);if(!alive.current)return;const b=newCandidate(projectId,session,generation,nextKind);if(source)b.draft={candidate:structuredClone(source.candidate.input.candidate),candidateRef:source.ref,expiresAt:source.candidate.input.expiresAt,reason:''};onChange(b);}catch(e){if(alive.current)fail(e);}finally{lock.current=false;if(alive.current)setWorking(false);}}
 function edit(patch:Partial<CandidateBuffer['draft']>){if(!work||work.pending||work.result||working)return;onChange({...work,draft:{...work.draft,...patch},dirty:true,failure:null});}
 function field(name:string,value:unknown,include=true){if(!work)return;const c={...work.draft.candidate};if(include)c[name]=value;else delete c[name];edit({candidate:c});}
 async function save(){if(!work||lock.current||work.result)return;lock.current=true;setWorking(true);setError(null);let current=work;try{
  if(!current.pending){const access=await candidateAccess(client,projectId,session,current.kind,true);if(!alive.current)return;if(access.generation!==current.controlGeneration)throw new ApiError('CONTROL_GENERATION_CONFLICT',409);if(!Number.isFinite(Date.parse(current.draft.expiresAt))||Date.parse(current.draft.expiresAt)>Date.parse(access.validUntil))throw new ApiError('CANDIDATE_INPUT_INVALID',422);current={...current,input:{kind:current.kind,...structuredClone(current.draft),policyRef:access.policyRef}};const pending=await prepareCandidate(current,session);current={...current,pending};onChange(current);if(access.approvalRequired){current={...current,failure:{code:'APPROVAL_REQUIRED',status:412}};onChange(current);return;}}
  const result=await sendCandidate(client,current,session);current={...current,result:result.ref,pending:null,failure:null,uncertain:false,dirty:false};onChange(current);if(alive.current)void list();
 }catch(e){const a=asError(e);current={...current,failure:{code:a.code,status:a.status},uncertain:current.uncertain||!!current.pending&&!rejection(a)};onChange(current);if(alive.current)fail(a);}finally{lock.current=false;if(alive.current)setWorking(false);}}
 async function inspect(ref:Ref,previousOf:CandidateView|null=null){const captured=navigation.current,seq=++request.current,tag=viewIdentity;setLoading(true);setView(null);setError(null);try{const active=()=>listCurrent(captured,seq),v=previousOf?await readPreviousCandidate(client,projectId,previousOf,active):await readCandidate(client,projectId,ref);if(active()&&v){setView(v);setViewTag(tag);setDetailOwner(captured);}}catch(e){if(listCurrent(captured,seq))fail(e);}finally{if(alive.current&&navigation.current===captured&&seq===request.current)setLoading(false);}}
 const frozen=working||!!work?.pending||!!work?.result;
 return <section className="editor-page connections-page"><header><div className="title-row"><h2>도구·환경·권한</h2><Help><span>후보 저장은 신뢰 등록이나 연결 완료가 아닙니다. 실제 Agent를 실행하지 않습니다.</span><span>Windows 로컬 실행기와 WSL 시험·배포 대상은 서로 다릅니다.</span><span>이 화면은 어느 쪽에도 연결하지 않습니다.</span><span>후보 저장은 진행 중 실행의 허가 범위를 확대하지 않습니다.</span><span>신뢰 탭은 등록 상태조회 전용입니다.</span><span>실제 Windows↔WSL 연결·영구 PC·Agent 검사는 아직 미완료이며, 정책 생성·일회 승인 결정을 후보 저장으로 대체하거나 우회하지 않습니다.</span><span>재인증은 설정 화면의 기존 기능을 사용하고 입력은 이 화면에 보존합니다.</span></Help></div></header>
  <PaneTabs label="도구·환경 작업" tabs={[
   {id:'connection',label:'연결',content:<>
  <ConnectionDefinitionPanel onTransferTarget={onTransferTargetSelect} onHumanReport={onDefinitionReportChange?view=>onDefinitionReportChange(previous=>previous?.pending&&!previous.result?previous:newDefinitionReportFor(view,projectId,session)):undefined} client={client} projectId={projectId} session={session} buffer={definitionBuffer??null} onChange={onDefinitionChange??(()=>false)} onApprovalRequest={onDefinitionApproval??(()=>false)} approvalRequestId={definitionApprovalId??null} onAuthenticationLost={onAuthenticationLost}/>
  {onCapabilityReportChange&&<CapabilityReportsPanel onSelectForPreparation={onCapabilityReportSelect} client={client} projectId={projectId} session={session} buffer={capabilityReportBuffer??null} onChange={onCapabilityReportChange} onAuthenticationLost={onAuthenticationLost}/>}
  {onDefinitionReportChange?<DefinitionCapabilityReportsPanel onSelectForPreparation={onDefinitionReportSelect} client={client} projectId={projectId} session={session} buffer={definitionReportBuffer??null} onChange={onDefinitionReportChange} onAuthenticationLost={onAuthenticationLost}/>:null}
   </>},
   {id:'environment',label:'환경',content:<>
  <EnvironmentConfigurationPanel client={client} projectId={projectId} session={session} buffer={environmentBuffer??null} onChange={onEnvironmentChange??(()=>false)} onApprovalRequest={onEnvironmentApproval??(()=>false)} approvalRequestId={environmentApprovalId??null} onAuthenticationLost={onAuthenticationLost} onUseEnvironment={(view:EnvironmentView)=>{if(view.current.configurationCurrentness!=='MATCHED')return;try{const prior=definitionBuffer??null;if(prior?.pending)throw new ApiError('CONNECTION_COMMAND_PRESERVED',412);const work=prior??newDefinition(client,session,projectId),next=editDefinition(work,{definition:{...work.definition,environmentRef:view.ref}});if(!(onDefinitionChange??(()=>false))(prior,next))throw new ApiError('CONNECTION_COMMAND_PRESERVED',412);}catch(e){fail(e);}}}/>
   </>},
   {id:'source',label:'소스',content:<>
    {sources}
   </>},
   {id:'candidate',label:work?'후보 · 작성 중':'후보',content:<>
  <p>미연결 후보 · NOT_READY · 실제 Agent 미검증</p>
  <button disabled={!!work||working} onClick={()=>void start('CONNECTION_CANDIDATE')}>새 도구 후보</button><button disabled={!!work||working} onClick={()=>void start('ENVIRONMENT_CANDIDATE')}>새 환경 후보</button>
  {work?<section aria-label="후보 작성"><h3>{work.kind==='CONNECTION_CANDIDATE'?'도구 후보':'환경 후보'} {work.draft.candidateRef?`v${work.draft.candidateRef.version}에서 명시 개정`:'새 작성'}</h3><fieldset disabled={frozen}>
   <label>후보 이름<input aria-label="후보 이름" maxLength={200} value={work.draft.candidate.label} onChange={e=>field('label',e.target.value)}/></label>
   {work.kind==='CONNECTION_CANDIDATE'?(['toolProduct','toolVersion','adapterKind']as const).map((k,i)=><div key={k}><label><input type="checkbox" checked={Object.hasOwn(work.draft.candidate,k)} onChange={e=>field(k,'',e.target.checked)}/>{['제품','제품 버전','설치형·CLI·웹 유형'][i]} 정보 제공</label><input aria-label={['제품','제품 버전','설치형·CLI·웹 유형'][i]} disabled={!Object.hasOwn(work.draft.candidate,k)} maxLength={200} value={String(work.draft.candidate[k]??'')} onChange={e=>field(k,e.target.value)}/></div>):<><Help showLabel>실행 호스트 참조는 아직 미연결입니다. 소스/대상/명령/비밀은 실제 등록된 참조만 사용할 수 있으며 현재는 미제공 또는 명시적 빈 목록만 저장합니다. Secret 원문 입력은 받지 않습니다.</Help>{(['sourceRootRefs','targetHostRefs','commandProfileRefs','secretRefs']as const).map((k,i)=><label key={k}><input type="checkbox" checked={Object.hasOwn(work.draft.candidate,k)} onChange={e=>field(k,[],e.target.checked)}/>{['소스','시험·배포 대상','명령 정책','비밀 참조'][i]}: 명시적 빈 목록([]) · 해제 시 미제공</label>)}</>}
   {work.kind==='CONNECTION_CANDIDATE'?<CandidateDocumentationEditor key={[projectId,session.user.id,session.clientId].join(':')} candidate={work.draft.candidate} disabled={frozen||work.uncertain} onChange={candidate=>edit({candidate})}/>:null}
   <label>후보 만료 시각 UTC<input aria-label="후보 만료 시각 UTC" placeholder="2026-10-17T09:00:00.000Z" value={work.draft.expiresAt} onChange={e=>edit({expiresAt:e.target.value})}/></label>
   <label>후보 저장 이유<textarea aria-label="후보 저장 이유" maxLength={20000} value={work.draft.reason} onChange={e=>edit({reason:e.target.value})}/></label>
  </fieldset><button disabled={working||!!work.result||!work.draft.candidate.label.trim()||!work.draft.reason.trim()||!work.draft.expiresAt} onClick={()=>void save()}>{work.pending?'같은 후보 명령 결과 확인':'후보 저장'}</button>
  <button disabled={working||work.uncertain||!!work.pending} onClick={()=>{if(!work.dirty||confirm('미저장 후보 입력을 닫을까요? 서버 자료는 삭제하지 않습니다.'))onChange(null);}}>작성 닫기</button>
  {work.pending&&work.failure&&rejection(work.failure)&&!work.uncertain?<button disabled={working} onClick={()=>{if(confirm('서버가 거절한 명령을 보존 입력에서 분리하고 명시적으로 수정할까요? 새 저장은 다시 확인합니다.'))onChange({...work,pending:null,input:null,approvalCommandHash:undefined,failure:null});}}>거절된 입력 수정</button>:null}
  {work.pending&&work.pending.approvalRef===null&&work.failure?.code==='APPROVAL_REQUIRED'?<a href={`#/projects/${projectId}/approvals`}>후보 승인 요청</a>:null}
  {work.result?<p role="status">후보 저장 확인 · v{work.result.version} · 연결·실행 허가 아님</p>:null}{work.result?<button disabled={loading} onClick={()=>void inspect(work.result!)}>저장한 정확 버전 보기</button>:null}
  {work.failure?<p role="alert">{work.failure.code}{work.uncertain?' · 결과 미확인: 같은 명령으로만 확인하세요.':''}</p>:null}
  {work.pending?<p>보존 명령 {work.pending.commandId} · 현재 입력/프로젝트·정책 참조를 유지합니다.</p>:null}</section>:null}
  {error&&!work?.failure?<p role="alert">{error.code}</p>:null}
  <label>후보 종류 필터<select aria-label="후보 종류 필터" value={kind} onChange={e=>setKind(e.target.value as CandidateKind|'')}><option value="">전체 후보</option><option value="CONNECTION_CANDIDATE">도구 후보</option><option value="ENVIRONMENT_CANDIDATE">환경 후보</option></select></label><button disabled={loading} onClick={()=>void list()}>후보 목록 새로고침</button>
  {loading?<p aria-live="polite">후보 확인 중</p>:null}<ul>{visibleItems.map(i=><li key={i.ref.id}>{i.label} · {i.kind==='CONNECTION_CANDIDATE'?'도구':'환경'} · v{i.ref.version} · NOT_READY · 무결성 미재확인 · 만료 {i.expiresAt}<button disabled={loading} onClick={()=>void inspect(i.ref)}>정확 후보 버전 보기</button></li>)}</ul>{!loading&&!error&&!visibleItems.length?<p>조회된 후보가 없습니다.</p>:null}{listOwner===scope&&(scope.index>0||scope.failed)?<button disabled={loading} onClick={()=>{const index=scope.failed?scope.index:scope.index-1;void list(scope.history[index]!,index);}}>후보 이전 목록</button>:null}{visibleCursor?<button disabled={loading} onClick={()=>void list(visibleCursor,scope.index+1)}>후보 다음 목록</button>:null}{listOwner===scope&&scope.failed?<button disabled={loading} onClick={()=>void list(scope.target.cursor,scope.target.index)}>같은 후보 목록 다시 조회</button>:null}
  {view?<section aria-label="보관 후보"><h3>{view.candidate.input.candidate.label} · v{view.ref.version}</h3><p>NOT_READY · {view.expired?'기한 경과':'조회 시 기한 이내'} · 실행 허가 없음</p><p>기한 {view.candidate.input.expiresAt} · 이유 {view.candidate.input.reason}</p><details><summary>정확 버전·정책 참조·보관 입력</summary><pre>{JSON.stringify({ref:view.ref,input:view.candidate.input},null,2)}</pre></details><ul>{view.candidate.readiness.missingRequirements.map((r,i)=><li key={i}>{r.field}: {r.reason}</li>)}</ul><table aria-label="능력 확인"><thead><tr><th>필수 능력</th><th>문서 출처</th><th>실측·통제</th></tr></thead><tbody>{view.candidate.capabilities.map(c=><tr key={c.code}><td>{capabilityNames[c.code]}</td><td><CandidateDocumentationFact documentation={(view.candidate.input.candidate.documentation as CandidateDocumentation[]|undefined)?.find(d=>d.code===c.code)}/></td><td>미확인 · UNVERIFIED · 역할 배정 불가</td></tr>)}</tbody></table><button disabled={!!work||working} onClick={()=>void start(view.candidate.kind,view)}>이 버전에서 후보 개정</button></section>:null}
  {view?<CandidateProfile view={view}/>:null}
  {view?.candidate.input.candidateRef?<button type="button" disabled={loading} onClick={()=>void inspect(view.candidate.input.candidateRef!,view)}>이전 후보 버전 보기</button>:null}
<section aria-label="미구현 연결 기능"><button disabled>실제 Agent 시험</button><button disabled>역할 배정</button><button disabled>영구 PC·Agent 연결</button></section>
   </>},
   {id:'boundary',label:'실행 경계',content:<>
  <NativeBoundaryPreparationPanel client={client} projectId={projectId} session={session} buffer={nativeBuffer??null} onChange={onNativeChange??(()=>false)} onApprovalRequest={onNativeApproval??(()=>false)} approvalRequestId={nativeApprovalId??null} onAuthenticationLost={onAuthenticationLost}/>
  <WriterControlPanel client={client} projectId={projectId} session={session} onAuthenticationLost={onAuthenticationLost}/>
  <WriterAuthorityCurrentPanel client={client} projectId={projectId} session={session} onAuthenticationLost={onAuthenticationLost}/>
   </>},
   {id:'trust',label:'신뢰',content:<>
  <SetupPc client={client}/>
  <TrustPanel client={client} projectId={projectId} session={session} buffer={trustBuffer} onChange={onTrustChange} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel profile="PROJECT_HOST_TRUST" client={client} projectId={projectId} session={session} buffer={hostTrustPolicyBuffer} onChange={onHostTrustPolicyChange} onAuthenticationLost={onAuthenticationLost}/>
   </>},
   {id:'limit',label:'한도',content:<>
  <LimitPolicyPanel client={client} projectId={projectId} session={session} buffer={limitBuffer} onChange={onLimitChange} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel profile="PROJECT_LIMITS" client={client} projectId={projectId} session={session} buffer={limitPolicyBuffer} onChange={onLimitPolicyChange} onAuthenticationLost={onAuthenticationLost}/>
   </>},
   {id:'policy',label:'행동 정책',content:<>
  <CandidateActionPolicy client={client} projectId={projectId} session={session} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel client={client} projectId={projectId} session={session} buffer={policyBuffer} onChange={onPolicyChange} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel profile="PROJECT_MATERIAL" client={client} projectId={projectId} session={session} buffer={materialPolicyBuffer} onChange={onMaterialPolicyChange} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel profile="PROJECT_PREPARATION" client={client} projectId={projectId} session={session} buffer={preparationPolicyBuffer} onChange={onPreparationPolicyChange} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel profile="PROJECT_RESULTS" client={client} projectId={projectId} session={session} buffer={resultPolicyBuffer} onChange={onResultPolicyChange} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel profile="PROJECT_SOURCE_DECLARATIONS" client={client} projectId={projectId} session={session} buffer={sourceDeclarationPolicyBuffer} onChange={onSourceDeclarationPolicyChange} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel profile="PROJECT_SOURCE_OBSERVATIONS" client={client} projectId={projectId} session={session} buffer={sourceObservationPolicyBuffer} onChange={onSourceObservationPolicyChange} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel profile="PROJECT_BASELINES" client={client} projectId={projectId} session={session} buffer={baselinePolicyBuffer} onChange={onBaselinePolicyChange} onAuthenticationLost={onAuthenticationLost}/>
  <CandidatePolicyPanel profile="PROJECT_ENVIRONMENT" client={client} projectId={projectId} session={session} buffer={environmentPolicyBuffer??null} onChange={onEnvironmentPolicyChange??(()=>{})} onAuthenticationLost={onAuthenticationLost}/>
   </>},
  ]}/>
 </section>;
}
