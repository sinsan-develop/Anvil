import { Help } from '../../shell/Help.ts';
import {documentVersionHref} from '../../shell/routes.ts';
import {ExportApprovalPanel} from './ExportApprovalPanel.tsx';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';
import {listDocuments} from '../design-trace/api.ts';
import {ExportScope,canReleaseUnsentExport,prepareUnsentExportRelease,markExportDispatch,markExportApprovalRequired,listExports,readExport,readCommandExport,exportDocument,prepareExport,sendExport,exportPendingMatches,exportFileHref,type ExportPending,type ExportJob,type ExportSelection} from './project-backups-api.ts';
interface Props{client:ApiClient;session:DocumentSession;projectId:string|null;buffer:ExportPending|null;scope:ExportScope;onChange:(expected:string|null,next:ExportPending|null)=>boolean;onAuthenticationLost:()=>void}
export function ProjectBackupsPanel({client,session,projectId,buffer,scope,onChange,onAuthenticationLost}:Props){
 const local=useRef(new ExportScope());local.current.bind(session,client,projectId);useEffect(()=>()=>local.current.dispose(),[]);
 const editorScope=useRef({session,client,projectId,scope,transport:client.transport,userId:session.user.id,clientId:session.clientId,csrf:session.csrfToken});
 const oldScope=editorScope.current;
 if(oldScope.session!==session||oldScope.client!==client||oldScope.projectId!==projectId||oldScope.scope!==scope||oldScope.transport!==client.transport||oldScope.userId!==session.user.id||oldScope.clientId!==session.clientId||oldScope.csrf!==session.csrfToken)
  editorScope.current={session,client,projectId,scope,transport:client.transport,userId:session.user.id,clientId:session.clientId,csrf:session.csrfToken};
 const editorOwner=editorScope.current,mounted=useRef(false);
 useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const editorCurrent=()=>mounted.current&&editorScope.current===editorOwner&&editorOwner.transport===client.transport&&editorOwner.userId===session.user.id&&editorOwner.clientId===session.clientId&&editorOwner.csrf===session.csrfToken;
 type ListedDocuments={owner:typeof editorOwner;page:Awaited<ReturnType<typeof listDocuments>>;restoreEligible:boolean};
 const [docPage,setDocPage]=useState<ListedDocuments|null>(null),docPageLive=useRef<ListedDocuments|null>(null);
 function showDocPage(value:ListedDocuments|null){docPageLive.current=value;setDocPage(value);}
 const [docId,setDocId]=useState(''),[version,setVersion]=useState(''),[document,setDocument]=useState<Awaited<ReturnType<typeof exportDocument>>|null>(null),[artifactId,setArtifactId]=useState(''),[reason,setReason]=useState(''),[consent,setConsent]=useState(false),[jobs,setJobs]=useState<ExportJob[]|null>(null),[cursor,setCursor]=useState<string|null>(null),[selected,setSelected]=useState<{job:ExportJob;owner?:{buffer:ExportPending|null}}|null>(null),[error,setError]=useState<string|null>(null),[followup,setFollowup]=useState(false),[busy,setBusy]=useState(false);
 type EditReturn={owner:typeof editorOwner;selection:ExportSelection};
 const [editReturn,setEditReturn]=useState<EditReturn|null>(null),editReturnLive=useRef<EditReturn|null>(null);
 function showEditReturn(value:EditReturn|null){editReturnLive.current=value;setEditReturn(value);}
 type Ticket={local:ReturnType<ExportScope['ticket']>;owner:ReturnType<ExportScope['ticket']>};
 type Confirmation={pending:ExportPending;ticket:Ticket};const [confirmation,setConfirmation]=useState<Confirmation|null>(null),confirmLive=useRef<Confirmation|null>(null),busyLive=useRef(busy);busyLive.current=busy;
 const lock=useRef<Ticket|null>(null),visible=useRef<Ticket|null>(null);
 useEffect(()=>{confirmLive.current=null;setConfirmation(null);showEditReturn(null);lock.current=null;visible.current=null;showDocPage(null);setDocId('');setVersion('');setDocument(null);setArtifactId('');setReason('');setConsent(false);setJobs(null);setCursor(null);setSelected(null);setError(null);setFollowup(false);setBusy(false);},[projectId,session,session.user.id,session.clientId,session.csrfToken,client,client.transport]);
 const bufferScope=useRef({buffer});if(bufferScope.current.buffer!==buffer)bufferScope.current={buffer};
 const live=useRef({client,session,projectId,buffer});live.current={client,session,projectId,buffer};
 const matches=(t:Ticket)=>local.current.current(t.local)&&scope.current(t.owner)&&live.current.client===client&&live.current.session===session&&live.current.projectId===projectId;
 const activeView=!visible.current||matches(visible.current),work=buffer&&projectId&&buffer.ownerUserId===session.user.id&&buffer.ownerClientId===session.clientId&&buffer.projectId===projectId?buffer:null,bound=!!work&&exportPendingMatches(work,client,session,projectId!),unresolved=!!work&&!work.receipt;
 function begin(){if(!projectId||lock.current&&matches(lock.current)||live.current.buffer!==buffer)return null;const t={local:local.current.ticket(),owner:scope.ticket()};lock.current=t;visible.current=t;setBusy(true);setError(null);setFollowup(false);return t;}
 function finish(t:Ticket){if(lock.current===t)lock.current=null;if(matches(t))setBusy(false);}
 function fail(cause:unknown,t:Ticket,isFollowup=false){if(!matches(t))return;const e=cause instanceof ApiError?cause:new ApiError('RESPONSE_INVALID');setError(e.code);setFollowup(isFollowup);if([403,404].includes(e.status)){setSelected(null);setJobs(null);setDocument(null);const b=live.current.buffer;if(b)onChange(b.bindingId,{...b,accessLost:true});}if(e.status===401)onAuthenticationLost();}
 const listed=activeView&&docPage?.owner===editorOwner?docPage:null,docs=listed?.page.items??[],docCursor=listed?.page.nextCursor??null;
 async function loadDocs(next=false){if(unresolved||!editorCurrent())return;const t=begin();if(!t)return;if(listed)showDocPage({...listed,restoreEligible:false});setDocument(null);setArtifactId('');setSelected(null);try{const page=await listDocuments(client,projectId!,next?docCursor:null);if(matches(t)&&editorCurrent())showDocPage({owner:editorOwner,page,restoreEligible:true});}catch(e){if(editorCurrent())fail(e,t);}finally{finish(t);}}
 function closeRelease(){confirmLive.current=null;setConfirmation(null);}
 const priorSelection=activeView&&editReturn?.owner===editorOwner&&editReturnLive.current===editReturn?editReturn.selection:null;
 const canRelease=!!work&&bound&&!busy&&!lock.current&&live.current.buffer===work&&activeView&&canReleaseUnsentExport(client,work,session,()=>true);
 function releaseCurrent(p:ExportPending,t:Ticket){return matches(t)&&live.current.buffer===p&&!lock.current&&!busyLive.current;}
 function openRelease(){if(!work||!canRelease)return;const t={local:local.current.ticket(),owner:scope.ticket()},c={pending:work,ticket:t};visible.current=t;confirmLive.current=c;setConfirmation(c);setError(null);}
 function confirmRelease(){const c=confirmLive.current;if(!c||!releaseCurrent(c.pending,c.ticket))return;try{const edit=prepareUnsentExportRelease(client,c.pending,session,()=>confirmLive.current===c&&releaseCurrent(c.pending,c.ticket));if(!onChange(c.pending.bindingId,null))return;live.current.buffer=null;closeRelease();showEditReturn({owner:editorOwner,selection:edit.selection});setDocId(edit.selection.documentRef.id);setVersion(String(edit.selection.documentRef.version));setArtifactId(edit.selection.artifactRef.artifactId);setReason(edit.reason);setDocument(null);setConsent(false);setSelected(null);setFollowup(false);setError(null);}catch(cause){if(releaseCurrent(c.pending,c.ticket))setError(cause instanceof ApiError?cause.code:'EXPORT_CONTEXT_CHANGED');}}
 const shownConfirmation=confirmation&&confirmLive.current===confirmation&&canRelease&&releaseCurrent(confirmation.pending,confirmation.ticket)?confirmation:null;
 const restoring=priorSelection&&docId===priorSelection.documentRef.id&&version===String(priorSelection.documentRef.version)?editReturn:null;
 const inputVersion=Number(version);
 const canReadVersion=!!listed&&!work&&activeView&&/^([1-9][0-9]*)$/.test(version)&&Number.isSafeInteger(inputVersion)
  &&(docs.some(d=>d.id===docId)||listed.restoreEligible&&!!restoring);
 const versionBufferOwner=bufferScope.current;
 async function loadVersion(){
  if(!canReadVersion||!editorCurrent()||bufferScope.current!==versionBufferOwner||visible.current&&!matches(visible.current)
   ||docPageLive.current!==listed||restoring&&editReturnLive.current!==restoring)return;
  const t=begin();if(!t)return;
  const current=()=>matches(t)&&editorCurrent()&&bufferScope.current===versionBufferOwner&&live.current.buffer===versionBufferOwner.buffer
   &&docPageLive.current===listed&&(!restoring||editReturnLive.current===restoring);
  setDocument(null);setArtifactId('');setConsent(false);
  try{
   const d=await exportDocument(client,projectId!,docId,inputVersion);if(!current())return;
   if(restoring){
    const {documentRef,artifactRef}=restoring.selection;
    if(d.ref.id!==documentRef.id||d.ref.version!==documentRef.version||d.ref.contentHash!==documentRef.contentHash
     ||!d.artifacts.some(a=>a.ref.artifactId===artifactRef.artifactId&&a.ref.bytes===artifactRef.bytes&&a.ref.contentHash===artifactRef.contentHash&&a.ref.mediaType===artifactRef.mediaType))
     throw new ApiError('EXPORT_CONTEXT_CHANGED');
    setArtifactId(artifactRef.artifactId);
   }
   setDocument(d);
  }catch(e){if(current())fail(e,t);}finally{finish(t);}
 }
 async function prepare(){if(work||!activeView||!document||!consent||!reason.trim())return;const selected=document.artifacts.find(a=>a.ref.artifactId===artifactId);if(!selected)return;const selection:ExportSelection={kind:'DOCUMENT_ARTIFACT',documentRef:document.ref,artifactRef:selected.ref};const t=begin();if(!t)return;setSelected(null);try{const p=await prepareExport(client,projectId!,session,selection,reason,()=>matches(t));if(matches(t))onChange(null,p);}catch(e){fail(e,t);}finally{finish(t);}}
 async function send(){if(!work||!bound||work.receipt||work.accessLost||work.dispatchState==='REQUIRED')return;const t=begin();if(!t)return;setSelected(null);const sent=markExportDispatch(work);if(!onChange(work.bindingId,sent)){finish(t);return;}live.current.buffer=sent;try{const receipt=await sendExport(client,sent,session,()=>matches(t));if(!matches(t)||live.current.buffer!==sent)return;const confirmed={...sent,receipt};if(!onChange(sent.bindingId,confirmed))return;live.current.buffer=confirmed;bufferScope.current={buffer:confirmed};await readConfirmed(confirmed,t);}catch(e){if(matches(t)&&live.current.buffer===sent&&e instanceof ApiError&&e.code==='APPROVAL_REQUIRED'&&e.status===412&&sent.command.approvalRef===null&&sent.approvalEligible===true){const next=markExportApprovalRequired(sent);if(onChange(sent.bindingId,next))live.current.buffer=next;}fail(e,t);}finally{finish(t);}}
 async function readConfirmed(p:ExportPending,t:Ticket){
  const owner=bufferScope.current;
  const current=()=>matches(t)&&bufferScope.current===owner&&owner.buffer===p&&live.current.buffer===p&&!p.accessLost&&exportPendingMatches(p,client,session,projectId!);
  if(!current())return;
  try{const job=await readCommandExport(client,p);if(current())setSelected({job,owner});}
  catch(e){if(current())fail(e,t,true);}
 }
 async function retryConfirmed(){
  if(!work?.receipt||!bound||work.accessLost)return;
  const t=begin();if(!t)return;setSelected(null);
  try{await readConfirmed(work,t);}finally{finish(t);}
 }
 async function list(next=false){if(unresolved)return;const t=begin();if(!t)return;setSelected(null);try{const p=await listExports(client,projectId!,next?cursor:null);if(matches(t)){setJobs(p.items);setCursor(p.nextCursor);}}catch(e){fail(e,t);}finally{finish(t);}}
 async function inspect(j:ExportJob){if(unresolved)return;const t=begin();if(!t)return;setSelected(null);try{const item=await readExport(client,projectId!,j.ref);if(matches(t))setSelected({job:item});}catch(e){fail(e,t);}finally{finish(t);}}
 const shown=activeView&&(!selected?.owner||selected.owner===bufferScope.current)?selected?.job??null:null;
 return <section aria-label="선택 문서 원본 반출" className="status-card"><div className="title-row"><h2>선택 문서 원본 반출</h2><Help><span>고정 문서 버전의 본문 또는 첨부 1개를 별도로 보관합니다.</span><span>전체 프로젝트·DB snapshot·소스·관계 복원은 포함하지 않습니다.</span></Help></div>
 {!projectId?<p>프로젝트를 선택하면 반출을 준비할 수 있습니다.</p>:<>
 <Help showLabel>전체 새로고침 후에는 메모리의 원명령을 복구하지 못합니다. 미확인 전송은 새 명령을 만들지 말고 같은 명령으로 재확인하세요. 저장소 미설정·미적용 상태는 서버 오류로 표시됩니다.</Help>
 <button disabled={busy||unresolved} onClick={()=>void loadDocs()}>반출할 문서 조회</button>{docCursor?<button disabled={busy||unresolved} onClick={()=>void loadDocs(true)}>문서 다음 페이지</button>:null}
 <fieldset disabled={busy||!!work||!activeView}><legend>고정 원본 선택</legend>
 <label>반출 문서<select aria-label="반출 문서" value={activeView?docId:''} onChange={e=>{if(e.target.value!==priorSelection?.documentRef.id)showEditReturn(null);setDocId(e.target.value);setVersion('');setDocument(null);setArtifactId('');setConsent(false);}}><option value="">문서를 명시적으로 선택하세요</option>{priorSelection&&!docs.some(d=>d.id===priorSelection.documentRef.id)?<option value={priorSelection.documentRef.id}>이전 선택 {priorSelection.documentRef.id} · 원문 재조회 필요</option>:null}{activeView?docs.map(d=><option key={d.id} value={d.id}>{d.title} · 현재 {d.headVersion}판</option>):null}</select></label>
 <label>반출할 고정 버전<input inputMode="numeric" value={activeView?version:''} onChange={e=>{if(e.target.value!==String(priorSelection?.documentRef.version))showEditReturn(null);setVersion(e.target.value);setDocument(null);setArtifactId('');setConsent(false);}}/></label>
 <button disabled={!canReadVersion} onClick={()=>void loadVersion()}>고정 버전 조회</button>
 {activeView&&document?<><p>{document.ref.id} / {document.ref.version}판 / {document.ref.contentHash}</p><label>원본 1개<select aria-label="원본 1개" value={artifactId} onChange={e=>{setArtifactId(e.target.value);setConsent(false);}}><option value="">본문 또는 첨부를 선택하세요</option>{document.artifacts.map((a,index)=><option key={index} value={a.ref.artifactId}>{a.label} · {a.ref.bytes} bytes · {a.ref.contentHash}</option>)}</select></label></>:null}
 <label>반출 이유<textarea aria-label="반출 이유" maxLength={20000} value={activeView?reason:''} onChange={e=>setReason(e.target.value)}/></label>
 <label className="check-label"><input type="checkbox" checked={activeView&&consent} onChange={e=>setConsent(e.target.checked)}/>선택 원본 1개만 보관하며 전체 백업·복원이 아님을 확인했습니다</label>
 <button disabled={!document||!artifactId||!consent||!reason.trim()} onClick={()=>void prepare()}>반출 명령 준비</button>
 </fieldset>
 {priorSelection?<p>이전 선택 {priorSelection.documentRef.id} · {priorSelection.documentRef.version}판 · {priorSelection.documentRef.contentHash} · 원본 {priorSelection.artifactRef.artifactId}. 보존 입력입니다. <Help>원문을 다시 조회하고 범위를 다시 확인하세요.</Help></p>:null}
 {work?<div><p>원명령: {work.command.commandId}</p>{work.receipt?<><p role="status">보관 명령 결과 확인: {work.receipt.id} / {work.receipt.contentHash}</p><button disabled={busy||!bound||!!work.accessLost} onClick={()=>void retryConfirmed()}>확정 반출 결과 다시 조회</button><button disabled={busy} onClick={()=>{if(onChange(work.bindingId,null)){live.current.buffer=null;bufferScope.current={buffer:null};setSelected(null);setDocument(null);setArtifactId('');setConsent(false);}}}>확인 결과 닫기</button></>:<><Help showLabel>아직 보관 성공이 확인되지 않았습니다. 준비만으로 전송하지 않습니다.</Help><button disabled={busy||!bound||work.accessLost||work.dispatchState==='REQUIRED'} onClick={()=>void send()}>같은 반출 명령 전송·재확인</button></>}{!bound?<p>주체·클라이언트·인증 맥락이 바뀌어 전송을 잠갔습니다.</p>:null}{work.accessLost?<p>현재 접근 권한을 확인할 수 없어 링크와 전송을 잠갔습니다. <Help>원명령은 보존합니다.</Help></p>:null}</div>:null}
 {canRelease?<button type="button" onClick={openRelease}>미전송 준비 해제·편집</button>:null}
 {shownConfirmation?<section aria-label="미전송 준비 해제 확인"><Help showLabel>서버로 전송하지 않은 준비만 해제합니다. 이전 선택과 이유는 편집 입력으로 돌려놓고 원문 재조회와 범위 확인을 다시 받습니다.</Help><button type="button" onClick={confirmRelease}>해제하고 편집으로 돌아가기</button><button type="button" onClick={closeRelease}>준비 유지</button></section>:null}
 {work&&bound&&(work.dispatchState==='REQUIRED'||work.dispatchState==='BOUND')?<ExportApprovalPanel key={work.bindingId} client={client} session={session} buffer={work} disabled={busy||!!work.accessLost||!!work.receipt} onChange={(expected,next)=>{const accepted=onChange(expected,next);if(accepted){live.current.buffer=next;setError(null);setFollowup(false);}return accepted;}} onAuthenticationLost={onAuthenticationLost}/>:null}
 <button disabled={busy||unresolved} onClick={()=>void list()}>보관 결과 목록 조회</button>{cursor?<button disabled={busy||unresolved} onClick={()=>void list(true)}>보관 결과 다음 페이지</button>:null}
 {activeView&&jobs!==null?<ul>{jobs.map(j=><li key={j.ref.id}>{j.manifest.createdAt} · {j.ref.id}<button disabled={busy||unresolved} onClick={()=>void inspect(j)}>보관 결과 상세 조회</button></li>)}</ul>:<p>아직 보관 결과를 조회하지 않았습니다.</p>}
 {activeView&&jobs?.length===0?<p>조회된 선택 원본 반출이 없습니다.</p>:null}
 {shown&&!work?.accessLost?<section aria-label="보관 반출 상세"><h3>보관 반출 상세</h3><dl>
  <dt>고정 문서 ID</dt><dd>{shown.manifest.selection.documentRef.id}</dd>
  <dt>문서 버전</dt><dd>{shown.manifest.selection.documentRef.version}판</dd>
  <dt>문서 SHA-256</dt><dd>{shown.manifest.selection.documentRef.contentHash}</dd>
  <dt>반출 원본 ID</dt><dd>{shown.manifest.selection.artifactRef.artifactId}</dd>
  <dt>원본 크기</dt><dd>{shown.manifest.selection.artifactRef.bytes} bytes</dd>
  <dt>원본 SHA-256</dt><dd>{shown.manifest.selection.artifactRef.contentHash}</dd>
  <dt>보관 참조</dt><dd>{shown.ref.id} / {shown.ref.version}판 / {shown.ref.contentHash}</dd>
  <dt>보관 시각</dt><dd>{shown.manifest.createdAt}</dd>
 </dl><p>제외: 프로젝트 DB snapshot, 프로젝트 소스, 다른 자료, 실행 상태 복원</p>{shown.sourceAvailability==='READY'?<><a href={exportFileHref(projectId,shown)}>별도 보관 복사본 다운로드</a><p><a href={documentVersionHref(projectId,shown.manifest.selection.documentRef)}>반출한 고정 문서 원문 열기</a></p></>:<p>원본의 현재 격리·검사 상태 때문에 다운로드를 차단했습니다.</p>}</section>:null}
 </>}{activeView&&error?<p role="alert">{followup?'보관 명령은 확인됐지만 후속 조회 실패: ':''}{error}</p>:null}{busy&&activeView?<p role="status">처리 중입니다.</p>:null}</section>;
}
