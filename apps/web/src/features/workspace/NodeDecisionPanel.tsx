import { Help } from '../../shell/Help.ts';
import {useEffect,useRef,useState} from 'react';
import {ApiClient,ApiError} from '../../api/client.ts';
import {documentVersionHref} from '../../shell/routes.ts';
import type {VersionRef} from '../../../../../contracts/generated-types.ts';
import type {DocumentSession} from '../design-trace/editor-api.ts';
import {readDocument,type DocumentSummary} from '../design-trace/api.ts';
import {getPinnedForm} from '../methodologies/forms-api.ts';
import {readWorkPlan,type WorkPlanSummary} from '../design-trace/work-plan-api.ts';
import {readWorkPlanDecision} from '../design-trace/work-plan-decision-api.ts';
import {readWorkspaceMethodology} from './api.ts';
import {nodeDecisionContextKey,listNodeDecisions,listDocuments,listWorkPlans,previewNodeDecision,prepareNodeDecision,sendNodeDecision,readNodeDecision,nodeDecisionPacketState,type DecisionContext,type DecisionView,type DecisionPacket,type NodeDecisionBuffer} from './node-decision-api.ts';
export interface NodeDecisionStorage{buffers:Readonly<Record<string,NodeDecisionBuffer|undefined>>;onChange:(key:string,expected:DecisionPacket|null,change:(previous:NodeDecisionBuffer|null)=>NodeDecisionBuffer)=>void}
export interface NodeDecisionPanelProps{client:ApiClient;projectId:string;session:DocumentSession;applicationRef:VersionRef;nodeId:string;participation:string;controlState:{actorId:string|null;clientId:string|null;generation:number|null;status:string};storage:NodeDecisionStorage;onAuthenticationLost:()=>void}
export function NodeDecisionPanel(p:NodeDecisionPanelProps){
 const selectionRevision=useRef(0),operation=useRef(false),context:DecisionContext={client:p.client,projectId:p.projectId,session:p.session,applicationRef:p.applicationRef,nodeId:p.nodeId,controlGeneration:p.controlState.generation??0},key=nodeDecisionContextKey(context),scope=useRef(0),owner=useRef({key,client:p.client,transport:p.client.transport,csrf:p.session.csrfToken});
 if(owner.current.key!==key||owner.current.client!==p.client||owner.current.transport!==p.client.transport||owner.current.csrf!==p.session.csrfToken)owner.current={key,client:p.client,transport:p.client.transport,csrf:p.session.csrfToken};
 const linkOwner=useRef<typeof owner.current|null>(null);
 const [declaration,setDeclaration]=useState<Awaited<ReturnType<typeof previewNodeDecision>>|null>(null),[documents,setDocuments]=useState<DocumentSummary[]>([]),[plans,setPlans]=useState<WorkPlanSummary[]>([]),[history,setHistory]=useState<DecisionView[]>([]),[cursor,setCursor]=useState<string|null>(null),[docCursor,setDocCursor]=useState<string|null>(null),[planCursor,setPlanCursor]=useState<string|null>(null);
 const [design,setDesign]=useState<VersionRef|null>(null),[plan,setPlan]=useState<VersionRef|null>(null),[sources,setSources]=useState<VersionRef[]>([]),[value,setValue]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[supported,setSupported]=useState(true);
 const [dataKey,setDataKey]=useState<string|null>(null),[knownHead,setKnownHead]=useState<{key:string;ref:VersionRef;status:'ACTIVE'|'REVOKED'}|null>(null);
 const historyPage=useRef<{cursor:string|null;loading:boolean}>({cursor:null,loading:false});
 function replaceHistoryCursor(next:string|null){
  if(historyPage.current.loading)setBusy(false);
  historyPage.current={cursor:next,loading:false};
  setCursor(next);
 }
 const ready=dataKey===key,currentHead=knownHead?.key===key?knownHead.ref:null;
 const rememberHead=async(items:DecisionView[],check:()=>boolean)=>{const head=items[0]?.headRef;if(head&&items.some(v=>JSON.stringify(v.headRef)!==JSON.stringify(head)))throw new ApiError('NODE_DECISION_SOURCE_CONFLICT');if(!head){if(check())setKnownHead(null);return;}const current=items.find(v=>v.ref.id===head.id&&v.ref.version===head.version&&v.ref.contentHash===head.contentHash)??await readNodeDecision(context,head,check);if(!check())return;setKnownHead({key,ref:{...head},status:current.snapshot.status});};
 const b=p.storage.buffers[key],visible=b?.key===key?b:null,allowed=p.participation==='OWNER'&&p.controlState.status==='HELD'&&p.controlState.actorId===p.session.user.id&&p.controlState.clientId===p.session.clientId;
 const live=(epoch:number)=>()=>scope.current===epoch&&owner.current.key===key&&owner.current.client===p.client&&owner.current.transport===p.client.transport&&owner.current.csrf===p.session.csrfToken;
 const failure=(e:unknown)=>{const a=e instanceof ApiError?e:new ApiError('NODE_DECISION_READ_UNAVAILABLE');setError(a.code);if(a.status===401)p.onAuthenticationLost();};
 const empty=():NodeDecisionBuffer=>({key,packet:null,receipt:null,view:null,phase:'DRAFT',error:null});
 const invalidateSelection=()=>{selectionRevision.current++;setHistory([]);replaceHistoryCursor(null);if(visible?.view)p.storage.onChange(key,visible.packet,old=>({...old??empty(),view:null}));return selectionRevision.current;};
 useEffect(()=>{const epoch=++scope.current,check=live(epoch);replaceHistoryCursor(null);setDataKey(null);setKnownHead(null);if(visible?.view)p.storage.onChange(key,visible.packet,old=>({...old??empty(),view:null}));setDeclaration(null);setHistory([]);setDocuments([]);setPlans([]);setDesign(null);setPlan(null);setSources([]);setValue('');setReason('');setError(null);setSupported(true);setBusy(true);
  (async()=>{const method=await readWorkspaceMethodology(p.client,p.projectId,p.applicationRef);if(!check())return;const found=method.snapshot?.graph.nodes.find(n=>n.nodeId===p.nodeId);if(!found||!['HUMAN','DECISION'].includes(found.kind)||found.role!=='USER'){setSupported(false);return;}const d=await previewNodeDecision(method,p.nodeId,check);if(!check())return;setDeclaration(d);const [docs,ps,page]=await Promise.all([listDocuments(p.client,p.projectId,null),listWorkPlans(p.client,p.projectId,null),listNodeDecisions(context,null,check)]);if(!check())return;setDocuments(docs.items);setDocCursor(docs.nextCursor);setPlans(ps.items);setPlanCursor(ps.nextCursor);setHistory(page.items);await rememberHead(page.items,check);if(!check())return;if(visible?.receipt&&visible.packet){const observed=await readNodeDecision(context,visible.receipt.data.ref,check);if(!check())return;p.storage.onChange(key,visible.packet,old=>({...old??empty(),view:observed,phase:'SAVED',error:null}));}linkOwner.current=owner.current;setDataKey(key);replaceHistoryCursor(page.nextCursor);})().catch(e=>{if(check()){setDataKey(null);setHistory([]);if(visible?.packet)p.storage.onChange(key,visible.packet,old=>({...old??empty(),view:null,phase:old?.receipt?'READ_UNAVAILABLE':old?.phase??'DRAFT',error:'NODE_DECISION_READ_UNAVAILABLE'}));failure(e);}}).finally(()=>{if(check())setBusy(false);});return()=>{if(scope.current===epoch)scope.current++;};
 },[key,p.client,p.session.csrfToken,p.client.transport]);
 async function selectDesign(id:string){const epoch=scope.current,revision=invalidateSelection(),check=()=>live(epoch)()&&selectionRevision.current===revision;setDesign(null);setError(null);if(!id)return;setBusy(true);try{const entry=documents.find(d=>d.id===id);if(!entry)throw new ApiError('NODE_DECISION_SOURCE_REQUIRED');const d=await readDocument(p.client,p.projectId,id,entry.headVersion);if(!check())return;const form=await getPinnedForm(p.client,d.document.formRef);if(!check())return;if(form.definition.formCode!=='AF02'||!d.document.confirmed||!d.document.validation.validForConfirmation||d.document.contentReviews[0]?.ref.outcome!=='ACCEPTED')throw new ApiError('NODE_DECISION_SOURCE_CONFLICT');setDesign({id,version:d.document.version,contentHash:d.document.contentHash});}catch(e){if(check())failure(e);}finally{if(check())setBusy(false);}}
 async function selectPlan(id:string){const epoch=scope.current,revision=invalidateSelection(),check=()=>live(epoch)()&&selectionRevision.current===revision;setPlan(null);setError(null);if(!id)return;setBusy(true);try{const selected=plans.find(v=>v.ref.id===id);if(!selected)throw new ApiError('NODE_DECISION_SOURCE_REQUIRED');const v=await readWorkPlan(p.client,p.projectId,selected.ref),decision=await readWorkPlanDecision(p.client,p.projectId,v);if(!check())return;if(!decision.currentConfirmationValid)throw new ApiError('NODE_DECISION_SOURCE_CONFLICT');setPlan(v.ref);}catch(e){if(check())failure(e);}finally{if(check())setBusy(false);}}
 async function toggleSource(id:string,on:boolean){const epoch=scope.current,revision=invalidateSelection(),check=()=>live(epoch)()&&selectionRevision.current===revision;if(!on){setSources(v=>v.filter(r=>r.id!==id));return;}setBusy(true);try{const entry=documents.find(d=>d.id===id);if(!entry)throw new ApiError('NODE_DECISION_SOURCE_REQUIRED');const v=await readDocument(p.client,p.projectId,id,entry.headVersion);if(!check())return;if(!v.document.confirmed||!v.document.validation.validForConfirmation||v.document.contentReviews[0]?.ref.outcome!=='ACCEPTED')throw new ApiError('NODE_DECISION_SOURCE_CONFLICT');setSources(previous=>[...previous.filter(r=>r.id!==id),{id,version:v.document.version,contentHash:v.document.contentHash}]);}catch(e){if(check())failure(e);}finally{if(check())setBusy(false);}}
 async function save(revoke:boolean){const epoch=scope.current,revision=selectionRevision.current,check=()=>live(epoch)()&&selectionRevision.current===revision;if(operation.current||!ready||!allowed||busy||!declaration||!design||!plan||!sources.length||visible?.packet&&visible.phase!=='SAVED')return;operation.current=true;setBusy(true);setError(null);let packet:DecisionPacket|null=null;
  try{const base=currentHead??visible?.view?.headRef??visible?.receipt?.data.ref??null;packet=await prepareNodeDecision(context,{applicationRef:p.applicationRef,designRef:design,planRef:plan},sources,value,reason,base,revoke,check);if(!check())return;const owned=packet;p.storage.onChange(key,visible?.packet??null,()=>({...empty(),packet:owned}));
   const result=await sendNodeDecision(context,owned,check,state=>p.storage.onChange(key,owned,old=>({...old??empty(),packet:owned,receipt:state.receipt,phase:state.sent?'SENDING':'DRAFT'})));
   if(!check())return;p.storage.onChange(key,owned,old=>({...old??empty(),packet:owned,receipt:result.receipt,view:result.view,phase:'SAVED',error:null}));setKnownHead({key,ref:{...result.view.headRef},status:result.view.snapshot.status});setHistory(prev=>[...prev.filter(v=>v.ref.id!==result.view.ref.id||v.ref.version!==result.view.ref.version),result.view]);
  }catch(e){if(packet){const state=nodeDecisionPacketState(packet),owned=packet;p.storage.onChange(key,owned,old=>({...old??empty(),packet:owned,receipt:state.receipt,view:null,phase:state.receipt?'READ_UNAVAILABLE':state.sent?'UNKNOWN':'DRAFT',error:e instanceof ApiError?e.code:'NODE_DECISION_OUTCOME_UNKNOWN'}));}if(check())failure(e);}finally{operation.current=false;if(check())setBusy(false);}}
 async function refresh(){
  if(busy||historyPage.current.loading)return;
  const active=live(scope.current);
  replaceHistoryCursor(null);
  const request=historyPage.current,check=()=>active()&&historyPage.current===request;
  request.loading=true;setBusy(true);setError(null);setDataKey(null);
  if(visible?.view)p.storage.onChange(key,visible.packet,old=>({...old??empty(),view:null}));
  try{
   const page=await listNodeDecisions(context,null,check);if(!check())return;
   await rememberHead(page.items,check);if(!check())return;
   if(visible?.receipt&&visible.packet){
    const view=await readNodeDecision(context,visible.receipt.data.ref,check);if(!check())return;
    p.storage.onChange(key,visible.packet,old=>({...old??empty(),view,phase:'SAVED',error:null}));
   }
   setHistory(page.items);linkOwner.current=owner.current;setDataKey(key);replaceHistoryCursor(page.nextCursor);
  }catch(e){
   if(!check())return;
   setHistory([]);setKnownHead(null);replaceHistoryCursor(null);
   if(visible?.packet)p.storage.onChange(key,visible.packet,old=>({...old??empty(),view:null,phase:old?.receipt?'READ_UNAVAILABLE':old?.phase??'DRAFT',error:'NODE_DECISION_READ_UNAVAILABLE'}));
   failure(e);
  }
 }
 async function moreHistory(){
  const page=historyPage.current;
  if(!ready||busy||!cursor||page.cursor!==cursor||page.loading)return;
  const current=live(scope.current),check=()=>current()&&historyPage.current===page;
  page.loading=true;setBusy(true);
  try{
   const next=await listNodeDecisions(context,cursor,check);
   if(!check())return;
   setHistory(previous=>[...previous,...next.items]);
   replaceHistoryCursor(next.nextCursor);
  }catch(e){
   if(!check())return;
   setHistory([]);replaceHistoryCursor(null);
   if(visible?.view)p.storage.onChange(key,visible.packet,old=>({...old??empty(),view:null}));
   failure(e);
  }
 }
 async function fixed(r:VersionRef){const epoch=scope.current,check=live(epoch);setBusy(true);try{const v=await readNodeDecision(context,r,check);await rememberHead([v],check);if(check())p.storage.onChange(key,visible?.packet??null,old=>({...old??empty(),view:v}));}catch(e){if(check()){p.storage.onChange(key,visible?.packet??null,old=>({...old??empty(),view:null,error:'NODE_DECISION_READ_UNAVAILABLE'}));failure(e);}}finally{if(check())setBusy(false);}}
 if(!supported)return null;
 const held=!!visible?.packet&&visible.phase!=='SAVED';
 return <section className="status-card" aria-label="사람 판단 기록"><h3>사람 판단 기록 <Help>확정 설계·계획에 대한 판단을 보관합니다. 기준 활성화·완료·분기·실행 허가를 만들지 않습니다.</Help></h3>
  {!allowed?<p role="status">현재 OWNER와 원 클라이언트의 제어가 필요합니다. 읽기에는 별도 명시 정책이 적용됩니다.</p>:null}{error?<p role="alert">{error}</p>:null}{busy?<p role="status">원 자료 확인 중</p>:null}
  <label>확정 설계<select aria-label="확정 설계" disabled={!ready||busy||held} value={ready?design?.id??'':''} onChange={e=>void selectDesign(e.target.value)}><option value="">명시 선택</option>{(ready?documents:[]).map(d=><option key={d.id} value={d.id}>{d.title} · {d.headVersion}</option>)}</select></label>
  <label>확정 계획<select aria-label="확정 계획" disabled={!ready||busy||held} value={ready?plan?.id??'':''} onChange={e=>void selectPlan(e.target.value)}><option value="">명시 선택</option>{(ready?plans:[]).map(d=><option key={d.ref.id} value={d.ref.id}>{d.title} · {d.ref.version}</option>)}</select></label>
  <fieldset disabled={!ready||busy||held}><legend>근거 문서</legend>{(ready?documents:[]).map(d=><label key={d.id}><input type="checkbox" aria-label={'근거 '+d.title} checked={sources.some(r=>r.id===d.id)} onChange={e=>void toggleSource(d.id,e.target.checked)}/>{d.title} · {d.headVersion}</label>)}</fieldset>
  {docCursor?<button type="button" disabled={busy} onClick={()=>{const check=live(scope.current);void listDocuments(p.client,p.projectId,docCursor).then(v=>{if(check()){setDocuments(x=>[...x,...v.items]);setDocCursor(v.nextCursor);}}).catch(e=>{if(check())failure(e);});}}>문서 더 보기</button>:null}
  {planCursor?<button type="button" disabled={busy} onClick={()=>{const check=live(scope.current);void listWorkPlans(p.client,p.projectId,planCursor).then(v=>{if(check()){setPlans(x=>[...x,...v.items]);setPlanCursor(v.nextCursor);}}).catch(e=>{if(check())failure(e);});}}>계획 더 보기</button>:null}
  <label>판단값<select aria-label="판단값" disabled={!ready||busy||held} value={ready?value:''} onChange={e=>{selectionRevision.current++;setValue(e.target.value);}}><option value="">선언값 선택</option>{(ready?declaration?.values:[])?.map(v=><option key={v} value={v}>{v}</option>)}</select></label>
  <label>판단 이유<textarea aria-label="판단 이유" maxLength={20000} disabled={!ready||busy||held} value={ready?reason:''} onChange={e=>{selectionRevision.current++;setReason(e.target.value);}}/></label>
  <button type="button" disabled={!ready||!allowed||busy||held||!design||!plan||!sources.length||!value||!reason.trim()} onClick={()=>void save(false)}>판단 기록</button>
  <button type="button" disabled={!ready||!allowed||busy||held||!design||!plan||!sources.length||!reason.trim()||!currentHead||knownHead?.key!==key||knownHead.status!=='ACTIVE'} onClick={()=>void save(true)}>판단 철회</button>
  <button type="button" disabled={busy} onClick={()=>void refresh()}>이력 보호 재조회</button>
  {visible?.phase==='DRAFT'&&visible.packet?<button type="button" disabled={busy} onClick={()=>{if(!nodeDecisionPacketState(visible.packet!).sent)p.storage.onChange(key,visible.packet,()=>empty());}}>전송 전 입력 다시 편집</button>:null}
  {visible?.phase==='UNKNOWN'?<p role="status">원 명령의 결과가 불명입니다. <Help>원 입력을 보존하며 새 명령을 만들지 않습니다.</Help></p>:null}{visible?.phase==='READ_UNAVAILABLE'?<p role="status">원 저장 응답을 보존했습니다. <Help>같은 참조만 재조회합니다.</Help></p>:null}
  {(ready?history:[]).map(v=><p key={v.ref.id+':'+v.ref.version}><button type="button" disabled={busy} onClick={()=>void fixed(v.ref)}>고정 이력 {v.ref.version}</button> · {v.snapshot.status} · {v.snapshot.value}</p>)}
  {ready&&cursor?<button type="button" disabled={busy} onClick={()=>void moreHistory()}>이력 더 보기</button>:null}
  {ready&&visible?.view?<div aria-label="보호 판단 원문"><p>보관 버전 {visible.view.ref.version} · {visible.view.snapshot.status} · {visible.view.snapshot.value}</p><p>{visible.view.snapshot.reason}</p>{!busy&&p.participation==='OWNER'&&linkOwner.current===owner.current?<ul aria-label="당시 판단 근거 문서"><li><a href={documentVersionHref(p.projectId,visible.view.basisSnapshot.designRef)}>당시 확정 설계 원문 보기</a></li><li><a href={documentVersionHref(p.projectId,visible.view.basisSnapshot.planDocumentRef)}>당시 확정 계획 작성 문서 보기</a></li>{(visible.view.snapshot.sourceDocumentRefs as VersionRef[]).map((ref,index)=><li key={[ref.id,ref.version,ref.contentHash].join(':')}><a href={documentVersionHref(p.projectId,ref)}>당시 근거 문서 {index+1} 보기</a></li>)}</ul>:null}<p className="meta">판단 저장 사실 · 완료·자동 분기·실행 허가 없음</p></div>:null}
 </section>;
}
