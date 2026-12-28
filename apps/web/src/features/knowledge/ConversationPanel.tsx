import{ConversationUploadApprovalEditor}from'./ConversationUploadApprovalEditor.tsx';
import{matchesConversationInput}from'./conversation-upload-approval.ts';
import { Help } from '../../shell/Help.ts';
import type{SetStateAction}from'react';
import{QuarantinedOriginalNotice}from'../design-trace/QuarantinedOriginalNotice.tsx';
import{useEffect,useRef,useState}from'react';
import{ApiClient,ApiError}from'../../api/client.ts';
import{documentControl,type DocumentSession}from'../design-trace/editor-api.ts';
import{isKnownDocumentRejection,isConfirmedArtifactQuarantine,documentFailure}from'../design-trace/mutation-result.ts';
import{readInstructionParts,type InstructionPartsResult,newConversation,prepareConversationReply,prepareConversation,sendConversation,listConversations,listConversationMessages,readConversationMessage,type ConversationBuffer,type ConversationSummary,type ConversationView,type MessageSummary}from'./conversation-api.ts';
/** 지식 출처의 명시 재검산 성공 결과만 같은 화면에서 전달한다. 저장/작성 버퍼와 분리한다. */
export interface ConversationSourceNavigation{projectId:string;userId:string;clientId:string;original:ConversationView}
export function ConversationPanel({client,projectId,session,buffer,onChange,onAuthenticationLost,onKnowledgeSource,knowledgeUnavailable=false,onKnowledgeAttach,knowledgeAttachUnavailable=true,navigation=null}:{client:ApiClient;projectId:string;session:DocumentSession;buffer:ConversationBuffer|null;onChange:(b:ConversationBuffer|null)=>void;onAuthenticationLost:()=>void;onKnowledgeSource?:(v:ConversationView)=>void;knowledgeUnavailable?:boolean;onKnowledgeAttach?:(v:ConversationView)=>void;knowledgeAttachUnavailable?:boolean;navigation?:ConversationSourceNavigation|null}){
 const[conversations,setConversations]=useState<ConversationSummary[]>([]),[next,setNext]=useState<string|null>(null),[selected,setSelected]=useState<{id:string;head:number}|null>(null),[messages,setMessages]=useState<MessageSummary[]>([]),[messageNext,setMessageNext]=useState<string|null>(null),[rawView,setView]=useState<ConversationView|null>(null),[loading,setLoading]=useState(false),[working,setWorking]=useState(false),[error,setError]=useState<ApiError|null>(null);
 const alive=useRef(true),locked=useRef(false),request=useRef(0),viewBinding=useRef<{view:ConversationView;epoch:number;request:number}|null>(null);
 const originalElement=useRef<HTMLElement>(null),navigationSeen=useRef(navigation),loadingOwner=useRef<number|null>(null);
 const[focusOriginal,setFocusOriginal]=useState<ConversationView|null>(null);
 navigationSeen.current=navigation;
 const[approvalBusy,setApprovalBusy]=useState(false),epoch=useRef(0),known=useRef(new Set([buffer])),latest=useRef(buffer),context=useRef({client,transport:client.transport,projectId,user:session.user.id,device:session.clientId,csrf:session.csrfToken,generation:buffer?.controlGeneration});
 const prior=context.current;
 if(prior.client!==client||prior.transport!==client.transport||prior.projectId!==projectId||prior.user!==session.user.id||prior.device!==session.clientId||prior.csrf!==session.csrfToken||prior.generation!==buffer?.controlGeneration||!known.current.has(buffer)){epoch.current++;known.current=new Set([buffer]);request.current++;}
 context.current={client,transport:client.transport,projectId,user:session.user.id,device:session.clientId,csrf:session.csrfToken,generation:buffer?.controlGeneration};latest.current=buffer;
 const view=viewBinding.current?.epoch===epoch.current?rawView:null;
 function beginLoading(n:number){loadingOwner.current=n;setLoading(true);}
 function finishLoading(n:number){if(loadingOwner.current===n){loadingOwner.current=null;setLoading(false);}}
 useEffect(()=>{if(view&&focusOriginal===view){originalElement.current?.focus();originalElement.current?.scrollIntoView?.({block:'start'});}},[view,focusOriginal]);
 function acceptView(v:ConversationView){viewBinding.current={view:v,epoch:epoch.current,request:request.current};setView(v);}
 function managedChange(action:SetStateAction<ConversationBuffer|null>){const next=typeof action==='function'?action(latest.current):action;known.current.add(next);latest.current=next;onChange(next);}
 const work=buffer&&buffer.projectId===projectId&&buffer.ownerUserId===session.user.id&&buffer.ownerClientId===session.clientId?buffer:null;
 function fail(e:unknown){const a=e instanceof ApiError?e:new ApiError('RESPONSE_INVALID');setError(a);if(a.status===401)onAuthenticationLost();return a;}
 async function list(cursor:string|null=null){const n=++request.current;beginLoading(n);setError(null);if(!cursor)setConversations([]);try{const v=await listConversations(client,projectId,cursor);if(!alive.current||n!==request.current)return;setConversations(previous=>cursor?[...new Map([...previous,...v.items].map(i=>[i.id,i])).values()]:v.items);setNext(v.nextCursor);}catch(e){if(alive.current&&n===request.current){setConversations([]);setNext(null);fail(e);}}finally{if(alive.current&&n===request.current)finishLoading(n);}}
 useEffect(()=>{alive.current=true;void list();return()=>{alive.current=false;request.current++;};},[projectId]);
 useEffect(()=>{
  if(!navigation||navigation.projectId!==projectId||navigation.userId!==session.user.id||navigation.clientId!==session.clientId)return;
  if(locked.current||working||approvalBusy){setError(new ApiError('CONVERSATION_NAVIGATION_BUSY'));return;}
  const target=navigation.original,n=++request.current,e=epoch.current,transport=client.transport;
  const active=()=>alive.current&&navigationSeen.current===navigation&&request.current===n&&epoch.current===e&&client.transport===transport;
  beginLoading(n);setError(null);
  void listConversationMessages(client,projectId,target.conversationId).then(page=>{
   if(!active())return;const matches=page.items.filter(item=>item.sourceRef.id===target.sourceRef.id);
   if(page.observedHeadSequence<target.serverSequence||matches.length>1||matches.some(item=>item.sourceRef.contentHash!==target.sourceRef.contentHash||item.serverSequence!==target.serverSequence))throw new ApiError('RESPONSE_INVALID');
   setSelected({id:target.conversationId,head:page.observedHeadSequence});setMessages(page.items);setMessageNext(page.nextCursor);acceptView(target);setFocusOriginal(target);
  }).catch(cause=>{if(active())fail(cause);}).finally(()=>{if(active())finishLoading(n);});
  return()=>{if(request.current===n)request.current++;if(alive.current)finishLoading(n);};
 },[navigation]);
 async function open(cid:string,cursor:string|null=null){const n=++request.current;beginLoading(n);setError(null);setView(null);if(!cursor){setMessages([]);setSelected(null);}try{const v=await listConversationMessages(client,projectId,cid,cursor);if(!alive.current||n!==request.current)return;setSelected({id:cid,head:v.observedHeadSequence});setMessages(previous=>cursor?[...new Map([...previous,...v.items].map(i=>[i.sourceRef.id,i])).values()]:v.items);setMessageNext(v.nextCursor);}catch(e){if(alive.current&&n===request.current){setMessages([]);setSelected(null);setMessageNext(null);fail(e);}}finally{if(alive.current&&n===request.current)finishLoading(n);}}
 async function inspect(item:MessageSummary){if(!selected)return;const cid=selected.id,n=++request.current;setView(null);setError(null);beginLoading(n);try{const v=await readConversationMessage(client,projectId,cid,item.sourceRef);if(alive.current&&n===request.current)acceptView(v);}catch(e){if(alive.current&&n===request.current)fail(e);}finally{if(alive.current&&n===request.current)finishLoading(n);}}
 async function start(existing=false,correct=false,reply=false){
  if(buffer||locked.current||existing&&!selected||correct&&(!view||view.message.kind!=='USER_INSTRUCTION')||reply&&(!view||!selected||view.conversationId!==selected.id||loading))return;
  const target=selected?{...selected}:null,original=view?structuredClone(view):null,ticket=request.current;locked.current=true;setWorking(true);setError(null);
  try{const generation=await documentControl(client,projectId,session);if(!alive.current||ticket!==request.current)return;
   const b=reply?await prepareConversationReply(client,projectId,session,generation,target!.id,target!.head,original!.sourceRef):newConversation(projectId,session,generation,existing?target!.id:null,existing?target!.head:0);
   if(!alive.current||ticket!==request.current)return;if(correct&&original){b.kind='USER_INSTRUCTION';b.supersedesInstructionRef=original.sourceRef;}onChange(b);
  }catch(e){if(alive.current&&ticket===request.current)fail(e);}finally{locked.current=false;if(alive.current)setWorking(false);}
 }
 async function previousInstruction(){
  if(locked.current||loading||working||!view||!selected||view.conversationId!==selected.id||view.message.kind!=='USER_INSTRUCTION'||!view.message.supersedesInstructionRef)return;
  const target=view,cid=selected.id,ref={...view.message.supersedesInstructionRef},n=++request.current;setView(null);setError(null);beginLoading(n);
  try{const prior=await readConversationMessage(client,projectId,cid,ref);if(!alive.current||n!==request.current)return;if(prior.message.kind!=='USER_INSTRUCTION'||prior.serverSequence>=target.serverSequence)throw new ApiError('CONVERSATION_PREVIOUS_INVALID');acceptView(prior);}catch(e){if(alive.current&&n===request.current)fail(e);}finally{if(alive.current&&n===request.current)finishLoading(n);}
 }
 async function replyOriginal(){
  if(locked.current||loading||working||!view||!selected||view.conversationId!==selected.id||!view.message.replyTo)return;
  const target=view,cid=selected.id,ref={...view.message.replyTo},n=++request.current;setView(null);setError(null);beginLoading(n);
  try{const original=await readConversationMessage(client,projectId,cid,ref);if(!alive.current||n!==request.current)return;if(original.serverSequence>=target.serverSequence)throw new ApiError('CONVERSATION_REPLY_INVALID');acceptView(original);}catch(e){if(alive.current&&n===request.current)fail(e);}finally{if(alive.current&&n===request.current)finishLoading(n);}
 }
 function edit(patch:Partial<ConversationBuffer>){if(!work||working||work.pending||work.result)return;onChange({...work,...patch,dirty:true,failure:null});}
 async function save(){
  if(!work||locked.current||approvalBusy||work.result||work.pending?.uploadApproval&&!work.pending.uploadApproval.commandHash)return;
  const ticket=epoch.current;let current=work;
  const active=()=>alive.current&&ticket===epoch.current&&known.current.has(latest.current)&&!!latest.current&&(current.pending?matchesConversationInput(latest.current,current.pending,session):latest.current===work);
  locked.current=true;setWorking(true);setError(null);
  try{
   if(!current.pending){const pending=await prepareConversation(current,session);if(!active())return;current={...current,pending};managedChange(current);}
   const result=await sendConversation(client,current,session,p=>{if(active()){current={...current,pending:p};managedChange(current);}},active);
   if(!active())return;current={...current,result,pending:null,failure:null,uncertain:false,dirty:false};managedChange(current);setSelected(null);setMessages([]);setView(null);void list();
  }catch(e){if(!active())return;const a=e instanceof ApiError?e:new ApiError('RESPONSE_INVALID');current={...current,failure:documentFailure(a),uncertain:isConfirmedArtifactQuarantine(a)?false:current.uncertain||a.code!=='CONVERSATION_CONTINUATION_PAUSED'&&!isKnownDocumentRejection(a)};managedChange(current);fail(a);}finally{locked.current=false;if(alive.current)setWorking(false);}
 }
 function close(){if(!work||working||approvalBusy||work.uncertain||work.pending&&!isKnownDocumentRejection(work.failure))return;if((work.dirty||work.pending)&&!confirm('미저장 대화 입력과 명확히 거절된 명령만 닫을까요? 저장된 원문은 삭제하지 않습니다.'))return;onChange(null);}
 return<section aria-label="프로젝트 대화 원문"><header><div className="title-row"><h3>프로젝트 대화 원문</h3><Help>프로젝트 공통 사용자 발언의 원문 보관입니다. 역할/Agent 연결·전달·실행은 아직 하지 않습니다.</Help></div><button type="button" disabled={!!buffer||working} onClick={()=>void start()}>새 프로젝트 대화</button></header>
 {buffer&&!work?<p role="alert">다른 사용자·기기의 대화 입력은 열거나 전송하지 않습니다.</p>:null}
 {work?<section aria-label="대화 작성"><p>{work.conversationId?'기존 대화에 새 발언':'새 프로젝트 공통 대화'}{work.replyTo?' · 답글 대상 '+work.replyTo.id+' · '+work.replyTo.contentHash:''}{work.supersedesInstructionRef?' · 앞 지시를 보존한 정정':''}</p><fieldset disabled={working||!!work.pending||!!work.result}><label>발언 종류<select aria-label="발언 종류" value={work.kind} disabled={!!work.supersedesInstructionRef} onChange={e=>edit({kind:e.target.value as ConversationBuffer['kind']})}><option value="USER_MESSAGE">사용자 발언</option><option value="USER_INSTRUCTION">사용자 지시</option></select></label><label>대화 원문<textarea aria-label="대화 원문" rows={6} value={work.body} onChange={e=>edit({body:e.target.value})}/></label></fieldset>
 <ConversationUploadApprovalEditor key={epoch.current} client={client} session={session} buffer={work} disabled={working} onChange={managedChange} onBusy={setApprovalBusy} onAuthenticationLost={onAuthenticationLost}/><button type="button" disabled={working||approvalBusy||!!work.result||!work.body.trim()||!!work.pending?.uploadApproval&&!work.pending.uploadApproval.commandHash} onClick={()=>void save()}>{work.pending?.uploadApproval?.commandHash&&!work.pending.append&&!work.uncertain?'승인 결박된 원문으로 같은 발언 저장 재개':work.pending?'같은 발언 명령 결과 확인':'원문 발언 저장'}</button><button type="button" disabled={working||approvalBusy||work.uncertain||!!work.pending&&!isKnownDocumentRejection(work.failure)} onClick={close}>대화 작성 닫기</button>
 <QuarantinedOriginalNotice failure={work.failure}/>{work.failure?<p role="alert">{work.failure.code}{work.uncertain?' · 결과 미확인: 원래 명령을 유지합니다.':''}</p>:null}{work.result?<p role="status">원문 발언 저장 확인 · 서버 순번 {work.result.serverSequence} · Agent 전달 아님</p>:null}</section>:null}
 {error&&!work?.failure?<p role="alert">{error.code}</p>:null}{loading?<p aria-live="polite">대화 확인 중</p>:null}
 <button type="button" disabled={loading} onClick={()=>void list()}>대화 목록 새로 확인</button><ul>{conversations.map(c=><li key={c.id}>프로젝트 대화 {c.id.slice(0,8)} · 마지막 순번 {c.headSequence}<button type="button" disabled={loading} onClick={()=>void open(c.id)}>대화 발언 보기</button></li>)}</ul>{next?<button type="button" disabled={loading} onClick={()=>void list(next)}>대화 다음 목록</button>:null}
 {selected?<section aria-label="대화 발언 목록"><p>관측한 마지막 순번 {selected.head}</p><button type="button" disabled={!!buffer||working} onClick={()=>void start(true)}>이 대화에 발언 작성</button><ol>{messages.map(m=><li key={m.sourceRef.id}>순번 {m.serverSequence} · {m.kind==='USER_INSTRUCTION'?'사용자 지시':'사용자 발언'}{m.supersedesInstructionRef?' · 앞 지시 정정':''} · 저장됨<button type="button" disabled={loading} onClick={()=>void inspect(m)}>발언 원문 보기</button></li>)}</ol>{messageNext?<button type="button" disabled={loading} onClick={()=>void open(selected.id,messageNext)}>이전 발언 더 보기</button>:null}</section>:null}
{view?<section ref={originalElement} tabIndex={-1} aria-label="보관 발언"><h4>{view.message.kind==='USER_INSTRUCTION'?'사용자 지시 원문':'사용자 발언 원문'}</h4><pre aria-label="보관 대화 원문">{view.body}</pre><p>서버 순번 {view.serverSequence} · 원문 저장됨 · Agent 전달/실행 아님</p><details><summary>원문 출처·정정 참조</summary><pre>{JSON.stringify({sourceRef:view.sourceRef,authorRef:view.authorRef,replyTo:view.message.replyTo,supersedesInstructionRef:view.message.supersedesInstructionRef},null,2)}</pre></details>{view.message.kind==='USER_INSTRUCTION'&&selected&&view.conversationId===selected.id&&viewBinding.current?.view===view&&viewBinding.current.epoch===epoch.current&&viewBinding.current.request===request.current?<InstructionPartsLookup key={epoch.current+':'+request.current} client={client} projectId={projectId} conversationId={selected.id} view={view} active={(()=>{const e=epoch.current,n=request.current;return()=>alive.current&&epoch.current===e&&request.current===n&&viewBinding.current?.view===view;})()} onAuthenticationLost={onAuthenticationLost}/>:null}{view.message.kind==='USER_INSTRUCTION'&&view.message.supersedesInstructionRef?<button type="button" disabled={loading||working||!selected} onClick={()=>void previousInstruction()}>정정 전 사용자 지시 원문 보기</button>:null}{view.message.replyTo?<button type="button" disabled={loading||working||!selected} onClick={()=>void replyOriginal()}>답글 대상 원 발언 보기</button>:null}<button type="button" disabled={!!buffer||loading||working||!selected} onClick={()=>void start(true,false,true)}>이 발언에 답글 작성</button>{onKnowledgeSource?<button type="button" disabled={knowledgeUnavailable||loading||working} onClick={()=>onKnowledgeSource(view)}>이 원문을 출처로 지식 작성</button>:null}{onKnowledgeAttach?<button type="button" disabled={knowledgeAttachUnavailable||loading||working} onClick={()=>onKnowledgeAttach(view)}>이 발언을 현재 지식 출처에 붙이기</button>:null}{view.message.kind==='USER_INSTRUCTION'?<button type="button" disabled={!!buffer||working||!selected} onClick={()=>void start(true,true)}>이 지시를 정정</button>:null}</section>:null}
 </section>;
}


/** Separate request lifetime: the parent remounts this view on selection/subject epochs. */
export function InstructionPartsLookup({client,projectId,conversationId,view,active,onAuthenticationLost}:{client:ApiClient;projectId:string;conversationId:string;view:ConversationView;active:()=>boolean;onAuthenticationLost:()=>void}){
 const [result,setResult]=useState<InstructionPartsResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<ApiError|null>(null);
 const alive=useRef(true),ticket=useRef(0),inflight=useRef(false),latest=useRef(active);latest.current=active;
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;ticket.current++;};},[]);
 const current=(n:number)=>alive.current&&ticket.current===n&&latest.current();
 async function lookup(){
  if(inflight.current||!latest.current())return;const n=++ticket.current;inflight.current=true;setBusy(true);setResult(null);setError(null);
  try{const value=await readInstructionParts(client,projectId,conversationId,view,()=>current(n));if(current(n))setResult(value);}
  catch(e){if(!current(n))return;const a=e instanceof ApiError?e:new ApiError('RESPONSE_INVALID');setError(a);if(a.status===401)onAuthenticationLost();}
  finally{if(current(n)){inflight.current=false;setBusy(false);}}
 }
 function close(){ticket.current++;inflight.current=false;setBusy(false);setResult(null);setError(null);}
 if(view.message.kind!=='USER_INSTRUCTION'||!active())return null;
 return <section aria-label="지시 부분계획"><button type="button" disabled={busy} onClick={()=>void lookup()}>지시 부분계획 조회</button>{busy?<span role="status">부분계획 확인 중</span>:null}{result?<InstructionPartsDetails result={result}/>:null}{error?<p role="alert">부분계획을 확인하지 못했습니다. ({error.code})</p>:null}{busy||result||error?<button type="button" onClick={close}>부분계획 닫기</button>:null}</section>;
}
export function InstructionPartsDetails({result}:{result:InstructionPartsResult}){
 return <><p role="status">부분 {result.plan.parts.length}개 · 총 {result.plan.bodyRef.bytes} bytes</p><details><summary>지시·부분계획 참조</summary><pre>{JSON.stringify({instructionRef:result.instructionRef,partsRef:result.partsRef},null,2)}</pre></details></>;
}
