
import assert from 'node:assert/strict';
import {waitLimit} from '../../support/wait-limit.ts';
import test,{before,after} from 'node:test';
import {build} from 'vite';
import {fileURLToPath} from 'node:url';
import {seed,clientFixture} from './registered-preparation-options-fixture.ts';
/** 실제 ReactDOM handler/effect의 메모리 검증이다. 브라우저 보안·레이아웃·서버/DB 여정은 아니다. */
class MemoryNode{
 nodeType:number;nodeName:string;tagName:string;localName:string;namespaceURI='http://www.w3.org/1999/xhtml';parentNode:MemoryNode|null=null;childNodes:MemoryNode[]=[];ownerDocument:any;attributes=new Map<string,string>();style:Record<string,unknown>={};listeners=new Map<string,Function[]>();value='';checked=false;disabled=false;data='';
 constructor(name:string,type=1,owner?:any){this.nodeType=type;this.nodeName=type===1?name.toUpperCase():name;this.tagName=this.nodeName;this.localName=name;this.ownerDocument=owner;}
 get options():MemoryNode[]{return this.childNodes.flatMap(n=>n.tagName==='OPTION'?[n]:n.options);}
 get firstChild():MemoryNode|null{return this.childNodes[0]??null;}get lastChild():MemoryNode|null{return this.childNodes.at(-1)??null;}get nextSibling():MemoryNode|null{const a=this.parentNode?.childNodes;return a?.[a.indexOf(this)+1]??null;}
 get nodeValue():string|null{return this.nodeType===3?this.data:null;}set nodeValue(v:string|null){if(this.nodeType===3)this.data=v??'';}
 get textContent():string{return this.nodeType===3?this.data:this.childNodes.map(n=>n.textContent).join('');}
 set textContent(v:string){if(this.nodeType===3){this.data=String(v);return;}for(const n of this.childNodes)n.parentNode=null;this.childNodes=[];if(v)this.appendChild(this.ownerDocument.createTextNode(String(v)));}
 appendChild(n:MemoryNode){if(n.parentNode)n.parentNode.removeChild(n);n.parentNode=this;this.childNodes.push(n);return n;}
 insertBefore(n:MemoryNode,b:MemoryNode){if(n.parentNode)n.parentNode.removeChild(n);n.parentNode=this;const i=this.childNodes.indexOf(b);assert(i>=0);this.childNodes.splice(i,0,n);return n;}
 removeChild(n:MemoryNode){const i=this.childNodes.indexOf(n);assert(i>=0);this.childNodes.splice(i,1);n.parentNode=null;return n;}
 setAttribute(k:string,v:unknown){this.attributes.set(k,String(v));if(k==='disabled')this.disabled=true;}removeAttribute(k:string){this.attributes.delete(k);if(k==='disabled')this.disabled=false;}getAttribute(k:string){return this.attributes.get(k)??null;}
 addEventListener(k:string,f:Function){this.listeners.set(k,[...(this.listeners.get(k)??[]),f]);}removeEventListener(k:string,f:Function){this.listeners.set(k,(this.listeners.get(k)??[]).filter(v=>v!==f));}
 contains(n:MemoryNode|null):boolean{return !!n&&(n===this||this.childNodes.some(c=>c.contains(n)));}focus(){this.ownerDocument.activeElement=this;}
 dispatchEvent(e:any){e.target=this;e.preventDefault??=()=>{e.defaultPrevented=true;};e.stopPropagation??=()=>{e.cancelBubble=true;};const chain:MemoryNode[]=[];for(let n:MemoryNode|null=this;n;n=n.parentNode)chain.push(n);for(const n of chain)for(const f of n.listeners.get(e.type)??[])f(e);return !e.defaultPrevented;}
}
let ui:any;const saved=new Map<string,PropertyDescriptor|undefined>(),channels:MessageChannel[]=[];let document:any;
before(async()=>{
 const entry=fileURLToPath(new URL('../../../apps/web/src/features/workspace/ExecutionPreparationEditor.tsx',import.meta.url)),api=fileURLToPath(new URL('../../../apps/web/src/api/client.ts',import.meta.url)),approval=fileURLToPath(new URL('../../../apps/web/src/features/decisions/api.ts',import.meta.url)),assignment=fileURLToPath(new URL('../../../apps/web/src/features/workspace/assignment-api.ts',import.meta.url));
 const result:any=await build({configFile:false,envDir:false,publicDir:false,logLevel:'silent',define:{'process.env.NODE_ENV':JSON.stringify('development')},build:{write:false,minify:false,lib:{entry:'virtual:registered-preparation',name:'RegisteredPreparationFlow',formats:['iife']},rolldownOptions:{output:{codeSplitting:false}}},plugins:[{name:'registered-preparation-memory',resolveId(id){if(id.endsWith('virtual:registered-preparation'))return '\0registered-preparation';},load(id){if(id==='\0registered-preparation')return "import * as React from 'react';import{createRoot}from'react-dom/client';import{ExecutionPreparationEditor}from"+JSON.stringify(entry)+";import{ApiClient}from"+JSON.stringify(api)+";import{readApproval,prepareApprovalDecision,sendApprovalCommand}from"+JSON.stringify(approval)+";import{applyExecutionPreparationBuffer}from"+JSON.stringify(assignment)+";import{ApprovalsPage}from"+JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/features/decisions/ApprovalsPage.tsx',import.meta.url)))+";export{React,createRoot,ExecutionPreparationEditor,ApiClient,readApproval,prepareApprovalDecision,sendApprovalCommand,applyExecutionPreparationBuffer,ApprovalsPage};";}}]});
 document=new MemoryNode('#document',9);document.ownerDocument=document;document.createElement=(n:string)=>new MemoryNode(n,1,document);document.createElementNS=(_ns:string,n:string)=>document.createElement(n);document.createTextNode=(s:string)=>{const n=new MemoryNode('#text',3,document);n.data=s;return n;};document.documentElement=document.createElement('html');document.body=document.createElement('body');document.documentElement.appendChild(document.body);document.activeElement=document.body;
 const NativeChannel=globalThis.MessageChannel;class OwnedChannel extends NativeChannel{constructor(){super();channels.push(this);}}
 const window:any={document,HTMLElement:MemoryNode,HTMLIFrameElement:class{},Node:MemoryNode,addEventListener(){},removeEventListener(){},getComputedStyle:()=>({}),location:{protocol:'https:'}};document.defaultView=window;
 for(const[k,v]of Object.entries({window,document,HTMLElement:MemoryNode,Node:MemoryNode,IS_REACT_ACT_ENVIRONMENT:true,MessageChannel:OwnedChannel})){saved.set(k,Object.getOwnPropertyDescriptor(globalThis,k));Object.defineProperty(globalThis,k,{value:v,writable:true,configurable:true});}
 ui=new Function((Array.isArray(result)?result[0]:result).output.find((x:any)=>x.type==='chunk').code+';return RegisteredPreparationFlow;')();
});
after(()=>{for(const c of channels){c.port1.close();c.port2.close();}for(const[k,v]of saved)if(v)Object.defineProperty(globalThis,k,v);else Reflect.deleteProperty(globalThis,k);});
async function mount(options:{postHold?:boolean;provided?:boolean}={}){
 const f=seed(true),q=clientFixture(f),container=document.createElement('main');document.body.appendChild(container);const root=ui.createRoot(container);let buffer:any=null,props:any,releasePost:undefined|(()=>void),enteredPost=false;
 const transport=async(url:any,init:any)=>{const result=await q.client.transport(url,init);if(options.postHold&&init?.method==='POST'){enteredPost=true;await new Promise<void>(resolve=>{releasePost=resolve;});}return result;};
 const client=new ui.ApiClient(transport);props={client,confirmed:f.confirmed,session:f.session,providedHumanReportRef:options.provided===false?null:f.report.ref,owner:true,onAuthenticationLost(){}};
 const draft={projectId:f.confirmed.projectId,ref:f.confirmed.ref,snapshot:{definition:f.confirmed.snapshot.definition,previousRef:null,reason:'원 보관 임무',basis:{designRef:f.confirmed.ref}}};function Host(){const[parent,set]=ui.React.useState(null);buffer=parent?.executionPreparation??null;return ui.React.createElement(ui.ExecutionPreparationEditor,{...props,buffer,onChange:(change:any)=>set((previous:any)=>ui.applyExecutionPreparationBuffer(previous,draft,props.session,change))});}
 const nodes=(n:MemoryNode=container):MemoryNode[]=>[n,...n.childNodes.flatMap(c=>nodes(c))];
 const render=async()=>{await ui.React.act(async()=>root.render(ui.React.createElement(Host)));};
 const click=async(text:string)=>{const matches=nodes().filter(n=>n.tagName==='BUTTON'&&n.textContent===text);assert.equal(matches.length,1,text);assert.equal(matches[0]!.disabled,false,text+' 활성');await ui.React.act(async()=>matches[0]!.dispatchEvent({type:'click',button:0,bubbles:true}));};
 const change=async(label:string,value:any)=>{const node=nodes().find(n=>n.getAttribute('aria-label')===label);assert(node,label+' / '+container.textContent.slice(0,500));const key=Object.keys(node).find(k=>k.startsWith('__reactProps$'));assert(key);await ui.React.act(async()=>{(node as any)[key].onChange({target:typeof value==='boolean'?{checked:value}:{value}});});};
 const flush=async()=>{await ui.React.act(async()=>{await new Promise(r=>setImmediate(r));});};
 const wait=async(check:()=>boolean)=>{for(const within=waitLimit();!check()&&within();)await flush();assert(check(),'메모리 async 정착 / '+container.textContent.slice(0,500));};
 const freeze=async()=>{await click('새 실행 의도 준비');await wait(()=>buffer!==null);await change('준비 예약binding',f.binding.ref.id);await change('준비 맥락',f.context.ref.id);await click('이 능력 참조 명시 선택');await change('준비 범위 src/main.ts READ',true);await change('준비 mode','CONTEXT_REVIEW');await change('준비 이유','등록 정의의 원 Options 보관');await click('선택 원형 재조회');await wait(()=>!!buffer.sources);assert.match(container.textContent,/REGISTERED_DEFINITION_ONLY/);await click('의도 준비·입력 확인');await wait(()=>!!buffer.pending);assert.equal(buffer.pending.payload.connectionKind,'REGISTERED_DEFINITION');assert.equal(Object.keys(buffer.pending.payload).length,13);await change('준비 보관 확인',true);};
 await render();return{f,q,container,props,render,click,change,flush,wait,freeze,buffer:()=>buffer,enteredPost:()=>enteredPost,releasePost:()=>releasePost?.(),close:async()=>{await ui.React.act(async()=>root.unmount());document.body.removeChild(container);}};
}
test('실제 Editor 선택부터 등록 Options 보관과 GET 실패 복귀까지 원 명령·receipt를 보존한다',async()=>{
 const h=await mount();try{await h.freeze();const original=structuredClone(h.buffer().pending);h.q.setGet('DENIED');await h.click('준비본 보관');await h.wait(()=>!!h.buffer().failure);assert.equal(h.q.calls.filter(v=>v.method==='POST').length,1);assert.ok(h.buffer().savedReceipt);assert.equal(h.buffer().result,null);assert.equal(h.buffer().uncertain,false);assert.deepEqual(h.buffer().pending,original);assert(!h.container.textContent.includes('거절 확인 후 준비 수정'),'저장 확정 뒤 새 명령 작성0');assert(!h.container.textContent.includes('"claudeQueryParams"'),'보호 GET 실패 본문 숨김');h.q.setGet('NORMAL');await h.click('저장된 준비본 원문 다시 조회');await h.wait(()=>!!h.buffer().result);assert.equal(h.q.calls.filter(v=>v.method==='POST').length,1);assert.equal(h.buffer().pending,null);assert.ok(h.buffer().result);assert.equal(h.buffer().result.snapshot.options.format,'CLAUDE_QUERY_DATA_V1');assert.equal(h.buffer().result.snapshot.executionAuthorized,false);}finally{await h.close();}
});
test('실제 Editor의 응답 유실 UNKNOWN은 원 외피와 exact13을 hold하고 자동 POST를 만들지 않는다',async()=>{
 const h=await mount();try{await h.freeze();const original=structuredClone(h.buffer().pending);h.q.setPost('412');await h.click('준비본 보관');await h.wait(()=>!!h.buffer().failure);assert.equal(h.buffer().uncertain,true);assert.equal(h.buffer().savedReceipt,undefined);assert.equal(h.buffer().result,null);assert.deepEqual(h.buffer().pending,original);await h.flush();assert.equal(h.q.calls.filter(v=>v.method==='POST').length,1);}finally{await h.close();}
});
test('실제 Editor의 저장 응답 대기 중 주체 전환은 늦은 원문을 새 화면에 결박하지 않는다',async()=>{
 const h=await mount({postHold:true});try{await h.freeze();const original=structuredClone(h.buffer().pending);await h.click('준비본 보관');await h.wait(()=>h.enteredPost());assert.equal(h.enteredPost(),true);h.props.session={...h.f.session,user:{...h.f.session.user,id:h.f.otherUser}};await h.render();await ui.React.act(async()=>{h.releasePost();await new Promise(r=>setImmediate(r));});assert.deepEqual(h.buffer().pending,original);assert.equal(h.buffer().uncertain,true);assert.equal(h.buffer().result,null);assert.equal(h.buffer().savedReceipt,undefined);assert(!h.container.textContent.includes('"claudeQueryParams"'));assert.equal(h.q.calls.filter(v=>v.method==='POST').length,1);}finally{h.releasePost();await h.close();}
});
test('공유 fixture는 호출별 자료와 transport 상태를 분리하고 import 자체는 실행 공급자가 아니다',()=>{
 const a=seed(true),b=seed(true),x=clientFixture(a),y=clientFixture(b);a.session.user.id=a.otherUser;a.connection.definition.modelOptions.claudeQueryParams.model='다른 입력';assert.notEqual(a.session.user.id,b.session.user.id);assert.equal(b.connection.definition.modelOptions.claudeQueryParams.model,'auto');x.setPost('412');assert.equal(y.calls.length,0);assert.notEqual(x.calls,y.calls);
});


for(const mobile of [false,true])test('실제 Editor의 등록 준비는 별도 승인 요청·결정·복귀 뒤 동일 원 명령만 저장한다 · '+(mobile?'mobile':'PC'),async()=>{
 const h=await mount();h.props.mobile=mobile;await h.render();h.q.setPolicy('REQUIRE_APPROVAL');try{await h.freeze();const original=structuredClone(h.buffer().pending);await h.click('준비본 보관 승인 요청 준비');await h.wait(()=>!!h.buffer().approval?.request);await h.change('준비 승인 이유','등록 준비 보관만');for(const key of ['data','security','cost','interruption','unverified'])await h.change('준비 승인 위험 '+key,'원문 보존·미검증');await h.change('준비 승인 복구방법','원 기록 유지');await h.change('준비 승인 복구한계','실행 허가 아님');await h.change('준비 승인 기한',new Date(Date.now()+1800000).toISOString());await h.click('준비 승인 요청 명시 보관');await h.wait(()=>!!h.buffer().approval?.requestId);assert.equal(h.q.calls.filter(v=>v.method==='POST').length,1);
 const requestId=h.buffer().approval.requestId;
 const links=()=>{const walk=(node:MemoryNode):MemoryNode[]=>[node,...node.childNodes.flatMap(walk)];return walk(h.container).filter(n=>n.tagName==='A'&&n.textContent==='UI08에서 별도 결정');};
 const href='#/projects/'+h.f.confirmed.projectId+(mobile?'/mobile':'')+'/approvals/requests/'+requestId;
 assert.deepEqual(links().map(n=>n.getAttribute('href')),[href]);
 await h.change('준비 결정 요청ID',h.f.otherProject);
 assert.deepEqual(links().map(n=>n.getAttribute('href')),[href]);
 await h.change('준비 결정 요청ID',requestId);
 await ui.React.act(async()=>{const view=await ui.readApproval(h.props.client,h.f.confirmed.projectId,requestId),command=await ui.prepareApprovalDecision(h.f.confirmed.projectId,view,'APPROVE','준비 저장만 명시 결정',h.f.session,1);await ui.sendApprovalCommand(h.props.client,command,h.f.session);});assert.equal(h.q.calls.filter(v=>v.method==='POST').length,2);await h.click('별도 결정을 같은 준비 원명령에 결박');await h.wait(()=>!!h.buffer().pending?.approvalRef);assert.equal(h.buffer().pending.commandId,original.commandId);assert.deepEqual(h.buffer().pending.payload,original.payload);await h.click('준비본 보관');await h.wait(()=>!!h.buffer().result);const posted=h.q.calls.filter(v=>v.method==='POST').map(v=>JSON.parse(String(v.body)));assert.deepEqual(posted.map(v=>v.operation),['requestApproval','decideApproval','prepareExecution']);assert.equal(posted[2].commandId,original.commandId);assert.deepEqual(posted[2].payload,original.payload);assert.equal(h.buffer().result.snapshot.executionAuthorized,false);assert.equal(h.buffer().result.snapshot.dispatchPerformed,false);
 }finally{await h.close();}
});

test('실제 Editor의 POST 전 현재 DENY는 명확 거절이며 UNKNOWN hold로 바뀌지 않는다',async()=>{const h=await mount();try{await h.freeze();const original=structuredClone(h.buffer().pending);h.q.setPolicy('DENY');await h.click('준비본 보관');await h.wait(()=>!!h.buffer().failure);assert.equal(h.q.calls.filter(v=>v.method==='POST').length,0);assert.equal(h.buffer().failure.code,'PROJECT_OPERATION_DENIED');assert.equal(h.buffer().uncertain,false);assert.equal(h.buffer().savedReceipt,undefined);assert.deepEqual(h.buffer().pending,original);}finally{await h.close();}});

for(const mobile of [false,true])test('실제 UI08은 같은 승인 요청과 현재 원 준비만 작업공간 복귀 링크로 제공한다 · '+(mobile?'mobile':'PC'),async()=>{
 const h=await mount();h.q.setPolicy('REQUIRE_APPROVAL');
 const container=document.createElement('main');document.body.appendChild(container);const root=ui.createRoot(container);
 const findReturn=()=>{const walk=(node:MemoryNode):MemoryNode[]=>[node,...node.childNodes.flatMap(walk)];return walk(container).find(n=>n.tagName==='A'&&n.textContent==='원 준비를 이어갈 작업공간으로 돌아가기');};
 const projectId=h.f.confirmed.projectId,session=h.f.session;
 let preparation:any=null,wire:any=null,requestId='',returns=0;
 const client=new ui.ApiClient(async(url:string|URL|Request,init?:RequestInit)=>{
  assert.equal(init?.method,'GET');
  const path=String(url);
  if(path==='/api/v1/projects/'+projectId+'/approvals/'+requestId)return Response.json(wire);
  if(path.startsWith('/api/v1/projects/'+projectId+'/approvals?'))return Response.json({projectId,items:[],hasMore:false,nextCursor:null,observedAt:h.f.at});
  throw Error('UNEXPECTED_APPROVAL_VIEW_GET');
 });
 function Host(){
  const [buffer,setBuffer]=ui.React.useState(null);
  return ui.React.createElement(ui.ApprovalsPage,{mobile,onPreparationReturn:()=>returns++,client,projectId,session,requestId,buffer,onChange:setBuffer,candidate:null,onCandidateChange:()=>assert.fail('후보 변경 금지'),executionPreparation:preparation,onAuthenticationLost:()=>assert.fail('인증 전환 없음')});
 }
 const render=async(key:string)=>{await ui.React.act(async()=>root.render(ui.React.createElement(Host,{key})));};
 try{
  await h.freeze();await h.click('준비본 보관 승인 요청 준비');await h.wait(()=>!!h.buffer().approval?.request);
  await h.change('준비 승인 이유','현재 보관 후보만 승인');
  for(const key of ['data','security','cost','interruption','unverified'])await h.change('준비 승인 위험 '+key,'원문 보존');
  await h.change('준비 승인 복구방법','원 자료 유지');await h.change('준비 승인 복구한계','실행 권위 없음');
  await h.change('준비 승인 기한',new Date(Date.now()+1800000).toISOString());
  await h.change('준비 결정 요청ID',h.f.otherProject);
  assert.doesNotMatch(h.container.textContent,/UI08에서 별도 결정/);
  await h.click('준비 승인 요청 명시 보관');await h.wait(()=>!!h.buffer().approval?.request?.resultId);
  const original=structuredClone(h.buffer());requestId=original.approval.requestId;preparation=original;
  wire=await ui.readApproval(h.props.client,projectId,requestId);
  await render('PENDING');await h.wait(()=>container.textContent.includes('현재 v1 · 저장 PENDING'));
  assert.equal(findReturn(),undefined);
  const command=await ui.prepareApprovalDecision(projectId,wire,'APPROVE','보관만 결정',session,1);
  await ui.sendApprovalCommand(h.props.client,command,session);
  const approved=await ui.readApproval(h.props.client,projectId,requestId);
  wire=approved;await render('APPROVED');await h.wait(()=>container.textContent.includes('현재 v2 · 저장 APPROVED'));
  const link=findReturn();assert.ok(link);
  assert.equal(link.getAttribute('href'),'#/projects/'+projectId+(mobile?'/mobile':'/workspace'));
  for(const key of ['ctrlKey','metaKey','shiftKey','altKey']){await ui.React.act(async()=>assert.equal(link.dispatchEvent({type:'click',button:0,bubbles:true,[key]:true}),true));assert.equal(returns,0,'보조키 클릭 pane 변경0');}
  await ui.React.act(async()=>assert.equal(link.dispatchEvent({type:'auxclick',button:1,bubbles:true}),true));assert.equal(returns,0);
  await ui.React.act(async()=>assert.equal(link.dispatchEvent({type:'click',button:0,bubbles:true}),true));
  assert.equal(returns,mobile?1:0);
  assert.equal(container.textContent.includes(original.assignmentRef.contentHash),true);
  const before=returns;original.uncertain=true;
  await ui.React.act(async()=>assert.equal(link.dispatchEvent({type:'click',button:0,bubbles:true}),false));
  assert.equal(returns,before,'부적합 old click의 pane callback0');original.uncertain=false;
  const variants=[
   ['NO_SOURCE',null],['PROJECT',{...original,projectId:h.f.otherProject}],['USER',{...original,ownerUserId:h.f.otherUser}],['CLIENT',{...original,ownerClientId:h.f.otherClient}],
   ['VERSION',{...original,assignmentRef:{...original.assignmentRef,version:original.assignmentRef.version+1}}],
   ['COMMAND',{...original,pending:{...original.pending,commandId:h.f.otherClient}}],
   ['HASH',{...original,payloadHash:'0'.repeat(64)}],
   ['REQUEST',{...original,approval:{...original.approval,request:{...original.approval.request,resultId:h.f.otherProject}}}],
   ['UNKNOWN',{...original,uncertain:true}],
  ] as const;
  for(const [kind,value] of variants){
   preparation=value;await render('APPROVED');
   assert.equal(findReturn(),undefined,kind);
   assert.match(container.textContent,/복귀할 수 있는 원 실행 준비/);
  }
  preparation=original;
  const consumption={id:h.f.otherUser,status:'CONSUMED',commandId:original.pending.commandId,serverCommandId:h.f.otherClient,requestHash:'c'.repeat(64),scopeDigest:approved.request.scopeDigest,policyRef:approved.request.policyRef,consumedAt:h.f.at};
  for(const [kind,value] of [['EXPIRED',{...approved,expired:true,effectiveState:'EXPIRED'}],['REVOKED',{...approved,basisCurrent:false,effectiveState:'REVOKED'}],['CONSUMED',{...approved,consumption,currentVersion:3,storedStatus:'CONSUMED',effectiveState:'CONSUMED'}]] as const){
   wire=value;await render(kind);await h.wait(()=>container.textContent.includes('· '+kind));
   assert.equal(findReturn(),undefined,kind);
  }
  assert.deepEqual(h.buffer(),original);
  assert.deepEqual(h.q.calls.filter(v=>v.method==='POST').map(v=>JSON.parse(String(v.body)).operation),['requestApproval','decideApproval']);
 }finally{await ui.React.act(async()=>root.unmount());document.body.removeChild(container);await h.close();}
});
