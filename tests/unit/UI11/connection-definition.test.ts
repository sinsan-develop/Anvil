import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'vite';
import {fileURLToPath} from 'node:url';
import {transferFixture} from '../UI09/transfer-fixture.ts';
import {canonicalJson,contentHash} from '../../../contracts/canonical.ts';
import {readCandidateInput,candidateReadiness,candidateCapabilities} from '../../../apps/server/modules/connections/candidate-input.ts';
/** 실제 ReactDOM의 요소/이벤트/effect를 실행하는 최소 메모리 DOM. 레이아웃·브라우저 보안·시각 검증은 아니다. */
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
const document:any=new MemoryNode('#document',9);document.ownerDocument=document;document.createElement=(n:string)=>new MemoryNode(n,1,document);document.createElementNS=(_ns:string,n:string)=>document.createElement(n);document.createTextNode=(s:string)=>{const n=new MemoryNode('#text',3,document);n.data=s;return n;};document.documentElement=document.createElement('html');document.body=document.createElement('body');document.documentElement.appendChild(document.body);document.activeElement=document.body;
const saved=new Map<string,PropertyDescriptor|undefined>();let ui:any;
const NativeChannel=globalThis.MessageChannel,channels:MessageChannel[]=[];class OwnedChannel extends NativeChannel{constructor(){super();channels.push(this);}}

before(async()=>{
 const entry=fileURLToPath(new URL('../../../apps/web/src/features/connections/ConnectionsPage.tsx',import.meta.url));
 const result:any=await build({configFile:false,envDir:false,logLevel:'silent',define:{'process.env.NODE_ENV':JSON.stringify('development')},build:{write:false,minify:false,lib:{entry:'virtual:candidate-pagination',name:'CandidatePaginationTest',formats:['iife']},rolldownOptions:{output:{codeSplitting:false}}},plugins:[{name:'candidate-memory-entry',resolveId(id){if(id.endsWith('virtual:candidate-pagination'))return '\0candidate-pagination';},load(id){if(id==='\0candidate-pagination')return `import * as React from 'react';import{createRoot}from'react-dom/client';import{ConnectionsPage}from${JSON.stringify(entry)};import{ApiClient}from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/api/client.ts',import.meta.url)))};import * as api from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/features/connections/api.ts',import.meta.url)))};import * as definition from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/features/connections/connection-definition-api.ts',import.meta.url)))};import * as approval from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/features/decisions/api.ts',import.meta.url)))};import{TransferPreparationRecordPanel}from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/features/transfers/TransferPreparationRecordPanel.tsx',import.meta.url)))};import * as preparation from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/features/transfers/preparation-record-api.ts',import.meta.url)))};export{React,createRoot,ConnectionsPage,ApiClient,api,definition,approval,TransferPreparationRecordPanel,preparation};`;}}]});
 const window:any={document,HTMLElement:MemoryNode,HTMLIFrameElement:class{},Node:MemoryNode,addEventListener(){},removeEventListener(){},getComputedStyle:()=>({}),location:{protocol:'https:'}};document.defaultView=window;
 for(const[key,value]of Object.entries({window,document,HTMLElement:MemoryNode,Node:MemoryNode,IS_REACT_ACT_ENVIRONMENT:true,MessageChannel:OwnedChannel})){saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});}
 ui=new Function((Array.isArray(result)?result[0]:result).output.find((o:any)=>o.type==='chunk').code+';return CandidatePaginationTest;')();
});
after(()=>{for(const c of channels){c.port1.close();c.port2.close();}for(const[k,v]of saved)if(v)Object.defineProperty(globalThis,k,v);else Reflect.deleteProperty(globalThis,k);});
const id=(n:number)=>`11111111-1111-4111-8111-${String(n).padStart(12,'0')}`;
const at='2026-11-01T00:00:00.000Z';
const claim=readCandidateInput('registerConnection',{kind:'CONNECTION_CANDIDATE',candidate:{label:'상세 원본 이름'},candidateRef:null,policyRef:{id:id(9),version:1,contentHash:'b'.repeat(64)},expiresAt:new Date(Date.now()+600000).toISOString(),reason:'합성 원형'},{now:new Date(),policyExpiresAt:new Date(Date.now()+1800000)});
const candidate={kind:claim.kind,input:claim,readiness:candidateReadiness(claim),capabilities:candidateCapabilities(claim)},detail={ref:{id:id(3),version:1,contentHash:contentHash(canonicalJson(candidate))},candidate,expired:false,createdAt:at,recordedBy:id(2),executionAuthorized:false,observedAt:at};
function page(cursor:string|null){return{view:'CANDIDATES_ONLY',items:[{ref:{id:id(cursor?4:3),version:1,contentHash:detail.ref.contentHash},kind:'CONNECTION_CANDIDATE',label:cursor?'두 번째 후보':'첫 후보',readiness:'NOT_READY',expiresAt:'2099-01-01T00:00:00.000Z',integrity:'NOT_RECHECKED'}],hasMore:!cursor,nextCursor:cursor?null:'CURSOR-1',observedAt:at};}
async function mount(){
 const calls:{url:string;method:string}[]=[],requests:string[]=[],container=document.createElement('div');document.body.appendChild(container);const root=ui.createRoot(container);let changes=0,lost=0;
 const session={user:{id:id(2)},clientId:id(2),csrfToken:'c'.repeat(43)};
 const state:{next:null|'FAIL'|'DELAY';release:null|((r:Response)=>void)}={next:null,release:null};
 function client(){return new ui.ApiClient(async(url:any,options:any)=>{const raw=String(url),u=new URL(raw,'https://anvil.invalid');const method=options?.method??'GET';calls.push({url:raw,method});assert.equal(method,'GET','목록 동작 POST0');if(u.pathname.endsWith('/connection-candidates')){requests.push(u.searchParams.get('cursor')??'FIRST');const mode=state.next;state.next=null;if(mode==='DELAY')return new Promise<Response>(resolve=>{state.release=resolve;});if(mode==='FAIL')return Response.json({code:'CANDIDATE_LIST_UNAVAILABLE'},{status:503});return Response.json(page(u.searchParams.get('cursor')));}if(u.pathname.includes('/connection-candidates/'))return Response.json(detail);return Response.json({code:'PROJECT_OPERATION_DENIED'},{status:403});});}
 const props:any={client:client(),projectId:id(1),session,buffer:null,onChange:()=>{changes++;},onAuthenticationLost:()=>{lost++;}};
 for(const k of['trust','limit','policy','materialPolicy','preparationPolicy','resultPolicy','limitPolicy','sourceObservationPolicy','hostTrustPolicy','baselinePolicy','sourceDeclarationPolicy','capabilityReport']){props[k+'Buffer']=null;props['on'+k[0]!.toUpperCase()+k.slice(1)+'Change']=()=>{changes++;};}
 const nodes=(n=container):MemoryNode[]=>[n,...n.childNodes.flatMap((c:MemoryNode)=>nodes(c))];
 const buttons=(label:string)=>nodes().filter(n=>n.tagName==='BUTTON'&&n.textContent===label);
 const commits:string[]=[];function Host(){ui.React.useLayoutEffect(()=>{commits.push(container.textContent);});return ui.React.createElement(ui.ConnectionsPage,props);}
 async function render(){await ui.React.act(async()=>root.render(ui.React.createElement(Host)));}
 async function click(label:string){const found=buttons(label);assert.equal(found.length,1,label+' 버튼');assert(!found[0]!.disabled,label+' 활성');await ui.React.act(async()=>found[0]!.dispatchEvent({type:'click',button:0,bubbles:true}));}
 async function filter(value:string){const node=nodes().find(n=>n.tagName==='SELECT'&&n.attributes.get('aria-label')==='후보 종류 필터');assert(node);const key=Object.keys(node).find(k=>k.startsWith('__reactProps$'));assert(key);await ui.React.act(async()=>{(node as any)[key].onChange({target:{value}});});}
 async function flush(){await ui.React.act(async()=>{await new Promise(r=>setImmediate(r));});}
 async function close(){await ui.React.act(async()=>root.unmount());document.body.removeChild(container);}
 await render();return{props,state,calls,requests,container,commits,buttons,nodes,render,click,filter,flush,close,client,changes:()=>changes,lost:()=>lost};
}

test('기존 후보 목록이 정상인 실제 설정Page에는 별도 ConnectionDefinition 작성 진입이 있다',async()=>{
 const f=await mount();try{assert.match(f.container.textContent,/첫 후보/);assert.equal(f.buttons('새 도구 후보').length,1,'후보 기능 보존');assert.equal(f.buttons('새 연결 정의 작성').length,1,'별도 설정 정의 작성 버튼');assert.equal(f.changes(),0);assert(f.calls.every(c=>c.method==='GET'));}finally{await f.close();}
});

async function definitionMount(projectOverride?:string,extra:Record<string,unknown>={},intercept?:(path:string,init:any)=>Response|null|Promise<Response|null>){
 const container=document.createElement('div');document.body.appendChild(container);const root=ui.createRoot(container),calls:{path:string;method:string;body?:string}[]=[];let lost=0,stored:any=null;const mode:{post:string;get:number;policy:string;waiting:null|((r:Response)=>void)}={post:'OK',get:200,policy:'AUTO',waiting:null};
 const session={user:{id:id(2)},clientId:id(2),csrfToken:'c'.repeat(43)},pid=projectOverride??id(1);let tick:()=>void=()=>{};
 const policy=()=>{const rules=['registerConnection','readConnectionDefinition'].map((op,n)=>({ruleId:'R'+n,subjectRef:{kind:'HUMAN',userId:session.user.id},operations:[op],targetScopes:[{kind:'PROJECT',projectId:pid}],disposition:op==='registerConnection'?mode.policy:'AUTO',limitPolicyRef:null,expiresAt:'2099-01-01T00:00:00.000Z'}));return{configured:true,policy:{ref:{id:id(9),version:1,contentHash:contentHash(canonicalJson({rules,reason:'정의 정책',reviewRefs:[]}))},rules,reason:'정의 정책',reviewRefs:[],createdAt:at}};};
 function client(){return new ui.ApiClient(async(url:any,init:any)=>{const path=String(url),method=init?.method??'GET';calls.push({path,method,body:init?.body});if(intercept){const response=await intercept(path,init);if(response)return response;}if(path.endsWith('/connection-candidates?limit=50'))return Response.json(page(null));if(path==='/api/v1/projects/'+pid)return Response.json({id:pid,participation:'OWNER',controlState:{actorId:session.user.id,clientId:session.clientId,generation:1,status:'HELD'}});if(path.endsWith('/permission-policy'))return Response.json(policy());const relative=path.slice(('/api/v1/projects/'+pid+'/').length);if(Object.hasOwn(extra,relative))return Response.json(extra[relative]);if(method==='POST'){if(mode.post==='DELAY')return new Promise<Response>(r=>mode.waiting=r);if(mode.post==='LOST')throw Error('합성 응답 유실');const rejection={code:'VERSION_CONFLICT',message:'요청을 처리하지 못했습니다',requestId:'req-synthetic',targetId:null,retryDisposition:'not-retryable',details:{}};if(mode.post==='409')return Response.json(rejection,{status:409});if(mode.post==='ONLY_CODE_409')return Response.json({code:'VERSION_CONFLICT'},{status:409});if(mode.post==='NO_CODE_409'){const{code,...missing}=rejection;return Response.json(missing,{status:409});}if(mode.post==='HTML_409')return new Response('<html>proxy conflict</html>',{status:409,headers:{'content-type':'text/html'}});if(mode.post==='OVERSIZE_409')return new Response(' '.repeat(2097153)+JSON.stringify(rejection),{status:409,headers:{'content-type':'application/json'}});if(mode.post==='BAD_DTO_409')return Response.json({...rejection,details:[]},{status:409});const c=JSON.parse(init.body),definition={id:id(70),version:1,status:'NOT_READY',...c.payload.definition},ref={id:definition.id,version:1,contentHash:contentHash(canonicalJson(definition))};stored={operationId:id(71),projectId:pid,commandId:c.commandId,status:'APPLIED',targetId:ref.id,version:1,data:{ref,definition,status:'CONNECTION_DEFINITION_STORED',previousRef:null},serverReceivedAt:new Date().toISOString()};return Response.json(stored);}if(path.includes('/connections/')){if(mode.get!==200)return Response.json({code:'ACCESS_DENIED'},{status:mode.get});return Response.json({projectId:pid,ref:stored.data.ref,definition:stored.data.definition,observedAt:new Date().toISOString(),currentStatus:{headVersion:1,configurationCurrent:true,support:'UNVERIFIED',executionAuthorized:false}});}return Response.json({code:'PROJECT_OPERATION_DENIED'},{status:403});});}
 const props:any={client:client(),projectId:pid,session,buffer:null,onChange:()=>{},onAuthenticationLost:()=>lost++,definitionBuffer:null,onDefinitionChange:(old:any,next:any)=>{if(props.definitionBuffer!==old)return false;props.definitionBuffer=next;tick();return true;},onDefinitionApproval:()=>true,definitionApprovalId:null};for(const k of ['trust','limit','policy','materialPolicy','preparationPolicy','resultPolicy','limitPolicy','sourceObservationPolicy','hostTrustPolicy','baselinePolicy','sourceDeclarationPolicy']){props[k+'Buffer']=null;props['on'+k[0]!.toUpperCase()+k.slice(1)+'Change']=()=>{};}
 props.onTrustChange=(change:any)=>{props.trustBuffer=typeof change==='function'?change(props.trustBuffer):change;tick();};
 function Host(){const[,set]=ui.React.useState(0);tick=()=>set((n:number)=>n+1);return ui.React.createElement(ui.ConnectionsPage,props);}
 const nodes=(n=container):MemoryNode[]=>[n,...n.childNodes.flatMap((c:MemoryNode)=>nodes(c))],buttons=(label:string)=>nodes().filter(n=>n.tagName==='BUTTON'&&n.textContent===label);
 async function render(){await ui.React.act(async()=>root.render(ui.React.createElement(Host)));}
 async function flush(){await ui.React.act(async()=>{await new Promise(r=>setImmediate(r));});}
 async function wait(s:string){for(const until=performance.now()+10000;!container.textContent.includes(s)&&performance.now()<until;)await flush();assert(container.textContent.includes(s),s+' / '+nodes().filter(n=>n.attributes.get('role')==='alert').map(n=>n.textContent).join('|'));}
 async function click(s:string){const n=buttons(s);assert.equal(n.length,1,s);assert(!n[0]!.disabled);await ui.React.act(async()=>n[0]!.dispatchEvent({type:'click',button:0,bubbles:true}));}
 async function input(label:string,value:string){const n=nodes().find(n=>n.attributes.get('aria-label')===label);assert(n,label);const key=Object.keys(n).find(k=>k.startsWith('__reactProps$'));assert(key);await ui.React.act(async()=>(n as any)[key].onChange({target:{value}}));}
 async function draft(){await click('새 연결 정의 작성');for(const [k,v]of Object.entries({label:'새 설정 원문',toolProduct:'Claude',toolVersion:'2.1.224',adapterKind:'SDK_OBJECT'}))await input('연결 정의 '+k,v);await input('연결 정의 이유','설정 저장 이유');await input('연결 정의 모델 옵션','{"model":"auto"}');await click('연결 정의 원명령 준비');await wait(mode.policy==='AUTO'?'PREPARED':'REQUIRED');}
 async function close(){await ui.React.act(async()=>root.unmount());document.body.removeChild(container);}
 await render();return{container,props,mode,calls,buttons,nodes,click,input,draft,wait,flush,close,render,client,policy,lost:()=>lost,stored:()=>stored};
}
test('실제 Page 입력→원명령 준비→명시 저장→고정 GET은 별도 정의를 보존하고 실제능력을 false로 둔다',async()=>{
 const f=await definitionMount();try{await f.draft();const body=f.props.definitionBuffer.pending.body;await f.click('연결 정의 저장');await f.wait(id(70));assert.equal(f.props.definitionBuffer.pending.state,'STORED');assert.equal(f.props.definitionBuffer.pending.body,body);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);assert.equal(f.props.definitionBuffer.definition.modelOptions.model,'auto');assert(f.container.textContent.includes('실제 실행 허가 false'));assert(f.calls.some(c=>c.path.includes('/connections/')));}finally{await f.close();}
});
test('POST 적용 후 GET403/401은 receipt·원body를 보존하며 새 POST나 수정 권한을 만들지 않는다',async()=>{
 for(const status of [403,401]){const f=await definitionMount();try{await f.draft();f.mode.get=status;const body=f.props.definitionBuffer.pending.body;await f.click('연결 정의 저장');await f.wait('원명령 보존');assert.equal(f.props.definitionBuffer.pending.state,'STORED');assert(f.props.definitionBuffer.pending.receipt);assert.equal(f.props.definitionBuffer.pending.body,body);assert.equal(f.buttons('연결 정의 거절 확인 후 수정').length,0);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);assert.equal(f.lost(),status===401?1:0);}finally{await f.close();}}
});
test('UNKNOWN은 동일 원명령 bytes로만 명시 재확인하고 명확409는 별도수정한다',async()=>{
 const f=await definitionMount();try{await f.draft();f.mode.post='LOST';await f.click('연결 정의 저장');await f.wait('같은 연결 정의 명령 결과 재확인');const original=f.calls.filter(c=>c.method==='POST')[0]!.body;f.mode.post='OK';await f.click('같은 연결 정의 명령 결과 재확인');await f.wait(id(70));assert.equal(f.calls.filter(c=>c.method==='POST')[1]!.body,original);}finally{await f.close();}
 const g=await definitionMount();try{await g.draft();g.mode.post='409';await g.click('연결 정의 저장');await g.wait('연결 정의 거절 확인 후 수정');assert.equal(g.props.definitionBuffer.pending.state,'REJECTED');await g.click('연결 정의 거절 확인 후 수정');assert.equal(g.props.definitionBuffer.pending,null);}finally{await g.close();}
});
test('실제 기존 승인 준비함수는 nested 정책·유한기한을 확인하며 후보 원형도 보존한다',async()=>{
 const f=await definitionMount();try{f.mode.policy='REQUIRE_APPROVAL';await f.draft();const w=ui.definition.newDefinitionApproval(f.props.definitionBuffer,f.props.session);w.details={reason:'승인 요청',risks:{data:'자료',security:'보안',cost:'비용',interruption:'중단',unverified:'미확인'},rollback:{method:'이력 보존',limitations:'실행 없음',evidenceRefs:[]},expiresAt:new Date(Date.now()+600000).toISOString()};const prepared=await ui.approval.prepareApprovalRequest(w,f.props.session);assert.equal(prepared.payload.details.actionScope.payloadHash,contentHash(canonicalJson(w.candidate.payload)));assert.deepEqual(Object.keys(prepared.payload),['details']);assert.equal(prepared.payload.details.actionScope.targetRef,null);for(const expiry of ['invalid','2099-01-02T00:00:00.000Z','2000-01-01T00:00:00.000Z'])await assert.rejects(ui.approval.prepareApprovalRequest({...w,details:{...w.details,expiresAt:expiry}},f.props.session));f.mode.policy='AUTO';await assert.rejects(ui.approval.prepareApprovalRequest(w,f.props.session));
 const b=ui.api.newCandidate(f.props.projectId,f.props.session,1,'CONNECTION_CANDIDATE');b.input={...claim,policyRef:claim.policyRef};b.pending=await ui.api.prepareCandidate(b,f.props.session);const candidate=ui.approval.newApprovalRequest(b,f.props.session);candidate.details={...w.details,expiresAt:new Date(Date.now()+60000).toISOString()};assert.equal((await ui.approval.prepareApprovalRequest(candidate,f.props.session)).payload.details.actionScope.operation,'registerConnection');
 }finally{await f.close();}
});
test('CSRF/transport의 관측 ABA는 옛POST401을 폐기하고 UNKNOWN body를 부모에 보존한다',async()=>{
 for(const mode of ['CSRF','TRANSPORT']){const f=await definitionMount();try{await f.draft();f.mode.post='DELAY';await f.click('연결 정의 저장');assert(f.mode.waiting);const body=f.props.definitionBuffer.pending.body,release=f.mode.waiting!;const original=f.props.session;if(mode==='CSRF')f.props.session={...original,csrfToken:'d'.repeat(43)};else f.props.client.transport=f.client().transport;await f.render();if(mode==='CSRF'){f.props.session=original;await f.render();}await ui.React.act(async()=>release(Response.json({code:'AUTH_REQUIRED'},{status:401})));await f.flush();assert.equal(f.lost(),0);assert.equal(f.props.definitionBuffer.pending.state,'UNKNOWN');assert.equal(f.props.definitionBuffer.pending.body,body);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);}finally{await f.close();}}
});

test('실제 FN14 Panel은 저장 정의를 보호 GET으로 명시 선택하고 고정 임무 준비에만 결박한다',async()=>{
 const fixture=transferFixture(),f=await definitionMount(fixture.confirmed.projectId,fixture.responses);let container:MemoryNode|undefined,root:any;
 try{await f.draft();await f.click('연결 정의 저장');await f.wait(id(70));const stored=f.stored(),posts=f.calls.filter(c=>c.method==='POST').length;
 container=document.createElement('div');document.body.appendChild(container);root=ui.createRoot(container);const buffers:Record<string,any>={};let refresh=()=>{};
 function Host(){const[,set]=ui.React.useState(0);refresh=()=>set((v:number)=>v+1);return ui.React.createElement(ui.TransferPreparationRecordPanel,{client:f.props.client,session:f.props.session,confirmed:fixture.confirmed,state:{roles:[],bindings:[]},contexts:[],storage:{buffers,onChange:(old:any,next:any)=>{if((buffers[next.key]??null)!==old)return false;buffers[next.key]=next;refresh();return true;}},onAuthenticationLost:()=>assert.fail('인증상실0')});}
 const nodes=(n:MemoryNode=container!):MemoryNode[]=>[n,...n.childNodes.flatMap(c=>nodes(c))];
 async function click(label:string){const n=nodes().filter(n=>n.tagName==='BUTTON'&&n.textContent===label);assert.equal(n.length,1,label);await ui.React.act(async()=>n[0]!.dispatchEvent({type:'click',button:0,bubbles:true}));}
 async function input(label:string,value:string){const n=nodes().find(n=>n.attributes.get('aria-label')===label);assert(n);const k=Object.keys(n).find(k=>k.startsWith('__reactProps$'));assert(k);await ui.React.act(async()=>(n as any)[k].onChange({target:{value}}));}
 await ui.React.act(async()=>root.render(ui.React.createElement(Host)));await click('새 준비기록 작성');await click('맥락 미수집 명시 선택');await click('역할 미선택 명시');await click('기존 결박 미수집 명시 선택');await input('준비기록 이유','정확 등록 정의로 준비만 저장');await input('등록 연결 ID',stored.data.ref.id);await input('등록 연결 버전','1');await input('등록 연결 hash',stored.data.ref.contentHash);await click('등록 대상 보호 조회·선택');for(const until=performance.now()+10000;!Object.values(buffers).some((v:any)=>v.targetConnectionRef)&&performance.now()<until;)await f.flush();const b:any=Object.values(buffers)[0];assert.deepEqual(b.targetConnectionRef,stored.data.ref);await click('준비기록 원명령 준비');for(const until=performance.now()+10000;!Object.values(buffers).some((v:any)=>v.pending)&&performance.now()<until;)await f.flush();const prepared:any=Object.values(buffers)[0];assert(prepared.pending,container!.textContent);assert.deepEqual(prepared.pending.command.payload.targetConnectionRef,stored.data.ref);assert.deepEqual(prepared.pending.command.payload.assignmentRef,fixture.confirmed.ref);assert.equal(f.calls.filter(c=>c.method==='POST').length,posts,'FN14 선택/준비 POST0');
 }finally{if(root){await ui.React.act(async()=>root.unmount());document.body.removeChild(container!);}await f.close();}
});

test('I2 동일409의 정확 오류DTO만 REJECTED이며 proxy/누락/상한/형식불일치는 UNKNOWN 원body를 보존한다',async()=>{
 for(const mode of ['409','ONLY_CODE_409','NO_CODE_409','HTML_409','OVERSIZE_409','BAD_DTO_409']){const f=await definitionMount();try{await f.draft();const body=f.props.definitionBuffer.pending.body;f.mode.post=mode;await f.click('연결 정의 저장');const expected=mode==='409'?'REJECTED':'UNKNOWN';assert.equal(f.props.definitionBuffer.pending.state,expected,mode);assert.equal(f.props.definitionBuffer.pending.body,body);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);assert.equal(f.buttons('연결 정의 거절 확인 후 수정').length,mode==='409'?1:0);assert.equal(f.buttons('같은 연결 정의 명령 결과 재확인').length,mode==='409'?0:1);}finally{await f.close();}}
});

async function trustPanelMount(){
 const pid=id(1),userId=id(2),registrationId=id(180),connectorId=id(181),fingerprint='d'.repeat(64),policyRef={id:id(182),version:1,contentHash:'e'.repeat(64)},expiresAt=new Date(Date.now()+300000).toISOString();
 function view(state='PROVED_WAITING_CONFIRMATION',version=3,generation=1,rid=registrationId){
  const scope={kind:'HOST_TRUST_REGISTRATION',installationId:id(183),projectId:pid,subject:{kind:'HUMAN',userId,clientId:userId,credentialGeneration:1,controlGeneration:1},policyRef,expectedHostFingerprint:fingerprint,hostLabel:'이전 등록 host',expiresAt,credentialScope:'REGISTRATION_STATUS_ONLY',grants:[]},scopeDigest=contentHash(canonicalJson(scope));
  return{registrationRef:{id:rid,version,contentHash:contentHash(canonicalJson({registrationId:rid,version,state,scopeDigest}))},connectorRef:{id:connectorId,version:generation,contentHash:contentHash(canonicalJson({connectorId,registrationId:rid,scopeDigest,generation}))},hostLabel:scope.hostLabel,state,derivedExpired:false,expiresAt,proofedAt:state==='CREATED'?null:at,revokedAt:state==='REVOKED'?at:null,projectId:pid,connectorState:state==='REVOKED'?'REVOKED':'REGISTRATION_PENDING',expectedHostFingerprint:fingerprint,observedHostFingerprint:fingerprint,scopeDigest,scope,policyRef,createdAt:at,issuedAt:null,failedAttempts:0,credential:{issued:false,expiresAt:null,revokedAt:null,status:'NOT_ISSUED'},basis:{current:true,reasons:[]},confirmation:{allowed:state==='PROVED_WAITING_CONFIRMATION',reasons:state==='PROVED_WAITING_CONFIRMATION'?[]:['PROOF_NOT_READY']},grants:[],executionAuthorized:false,observedAt:new Date().toISOString()};
 }
 let current=view();const state={holdDetail:false,release:null as null|((response:Response)=>void),losePost:false,code:null as null|string},posts:any[]=[],receipts=new Map<string,any>();
 const f=await definitionMount(undefined,{},async(path,init)=>{
  if(path.endsWith('/permission-policy'))return Response.json({configured:true,policy:{ref:policyRef,rules:['registerConnector','confirmConnectorRegistration','revokeConnector'].map(operation=>({subjectRef:{kind:'HUMAN',userId},operations:[operation],targetScopes:[{kind:'PROJECT',projectId:pid}],disposition:'AUTO',expiresAt}))}});
  if(path.endsWith('/connector-registrations?limit=50')){const {registrationRef,connectorRef,hostLabel,state,derivedExpired,expiresAt,proofedAt,revokedAt}=current;return Response.json({view:'HOST_TRUST_REGISTRATIONS_ONLY',items:[{registrationRef,connectorRef,hostLabel,state,derivedExpired,expiresAt,proofedAt,revokedAt}],hasMore:false,nextCursor:null,observedAt:new Date().toISOString()});}
  if(path.includes('/connector-registrations/')){if(state.holdDetail){state.holdDetail=false;return new Promise<Response>(resolve=>{state.release=resolve;});}return Response.json(current);}
  if(init?.method!=='POST')return null;
  assert.equal(path,'/api/v1/projects/'+pid+'/commands');const command=JSON.parse(init.body);assert(['registerConnector','confirmConnectorRegistration','revokeConnector'].includes(command.operation));posts.push(command);let receipt=receipts.get(command.commandId);
  if(!receipt){
   const previousRef=command.operation==='revokeConnector'?current.connectorRef:current.registrationRef;
   current=command.operation==='registerConnector'?view('CREATED',1,1,id(184)):command.operation==='revokeConnector'?view('REVOKED',3,2):view(command.payload.decision==='APPROVE'?'CONFIRMED':'REJECTED',4);
   const data=command.operation==='registerConnector'?{status:'REGISTRATION_CREATED',registrationRef:current.registrationRef,connectorRef:current.connectorRef,oneTimeCode:state.code,secretDisposition:state.code?'DELIVERED_ONCE':'ALREADY_ISSUED_RECONCILE',grants:[],executionAuthorized:false}:command.operation==='revokeConnector'?{status:'REVOKED',connectorRef:current.connectorRef,registrationId,previousRef,grants:[],executionAuthorized:false}:{status:command.payload.decision==='APPROVE'?'CONFIRMED':'REJECTED',registrationRef:current.registrationRef,previousRef,grants:[],executionAuthorized:false};
   receipt={operationId:id(185),projectId:pid,commandId:command.commandId,status:'APPLIED',targetId:command.operation==='revokeConnector'?connectorId:current.registrationRef.id,version:command.operation==='revokeConnector'?current.connectorRef.version:current.registrationRef.version,serverReceivedAt:new Date().toISOString(),data};receipts.set(command.commandId,receipt);
  }
  if(state.losePost){state.losePost=false;throw Error('합성 신뢰 응답 유실');}return Response.json(receipt);
 });
 async function acknowledge(){await f.input('직접 비교한 공개키 지문',fingerprint);await f.input('신뢰 결정·회수 이유','원 등록 결정 이유');const box=f.nodes().find(n=>n.tagName==='INPUT'&&n.parentNode?.textContent.includes('서버의 현재 지문'));assert(box);const key=Object.keys(box).find(k=>k.startsWith('__reactProps$'));assert(key);await ui.React.act(async()=>(box as any)[key].onChange({target:{checked:true}}));}
 async function inspect(){await f.click('현재 신뢰 상세');await f.wait('서버 관측 지문 '+fingerprint);}
 async function draft(){await f.click('신뢰 등록 요청');await f.input('신뢰 host 이름','보존할 새 host');await f.input('예상 공개키 지문 SHA256','b'.repeat(64));await f.input('신뢰 등록 만료 UTC',expiresAt);await f.input('신뢰 등록 이유','보존할 새 등록 이유');}
 return{...f,state,posts,inspect,acknowledge,draft,detail:()=>structuredClone(current)};
}

test('신뢰 새 등록 작성은 이전 상세·확인 입력과 늦은 상세 응답을 분리한다',{timeout:15000},async(t)=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'confirm');Object.defineProperty(globalThis,'confirm',{configurable:true,value:()=>true});t.after(()=>{if(original)Object.defineProperty(globalThis,'confirm',original);else Reflect.deleteProperty(globalThis,'confirm');});
 for(const status of [200,401]){const f=await trustPanelMount();try{
  await f.inspect();await f.acknowledge();await f.draft();
  assert.equal(f.buttons('신뢰 지문 확인·승인').length,0,'이전 상세 결정을 새 작성 옆에 유지하지 않는다');
  await f.inspect();
  for(const label of ['직접 비교한 공개키 지문','신뢰 결정·회수 이유'])assert.equal(f.nodes().find(n=>n.attributes.get('aria-label')===label)!.value,'');
  assert.equal(f.nodes().find(n=>n.tagName==='INPUT'&&n.parentNode?.textContent.includes('서버의 현재 지문'))!.checked,false);
  const draft=f.props.trustBuffer;f.state.holdDetail=true;await f.click('현재 신뢰 상세');assert(f.state.release);
  const late=f.detail();await f.click('신뢰 등록 요청');
  const reset=f.props.trustBuffer;assert.notEqual(reset,draft);await ui.React.act(async()=>{f.state.release!(Response.json(status===200?late:{code:'AUTH_REQUIRED'},{status}));});await f.flush();
  assert.equal(f.buttons('신뢰 지문 확인·승인').length,0);assert.equal(f.props.trustBuffer,reset);assert.equal(f.posts.length,0);assert.equal(f.lost(),0,'새 작성 이전 상세의 늦은401은 새 인증 문맥을 종료하지 않는다');
 }finally{await f.close();}}
});

test('이전 등록의 승인·거절·회수는 신규 미저장 입력을 기본 폐기하거나 전송하지 않는다',{timeout:15000},async(t)=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'confirm');let confirmations=0;
 Object.defineProperty(globalThis,'confirm',{configurable:true,value:()=>{confirmations++;return false;}});t.after(()=>{if(original)Object.defineProperty(globalThis,'confirm',original);else Reflect.deleteProperty(globalThis,'confirm');});
 for(const label of ['신뢰 지문 확인·승인','신뢰 지문 확인·거절','신뢰 등록 회수']){
  const f=await trustPanelMount();try{
   await f.draft();await f.inspect();await f.acknowledge();const draft=f.props.trustBuffer,bytes=canonicalJson(draft),before=f.calls.length,count=confirmations;
   await f.click(label);assert.equal(confirmations,count+1);assert.equal(f.props.trustBuffer,draft);assert.equal(canonicalJson(f.props.trustBuffer),bytes);assert.equal(f.calls.length,before);assert.equal(f.posts.length,0);
  }finally{await f.close();}
 }
});

test('신뢰 초안 교체에 명시 동의한 기존 등록 승인·거절·회수는 원 목적 명령 하나만 보낸다',{timeout:15000},async(t)=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'confirm');let confirmations=0;
 Object.defineProperty(globalThis,'confirm',{configurable:true,value:()=>{confirmations++;return true;}});t.after(()=>{if(original)Object.defineProperty(globalThis,'confirm',original);else Reflect.deleteProperty(globalThis,'confirm');});
 for(const [label,operation,status] of [['신뢰 지문 확인·승인','confirmConnectorRegistration','CONFIRMED'],['신뢰 지문 확인·거절','confirmConnectorRegistration','REJECTED'],['신뢰 등록 회수','revokeConnector','REVOKED']]){
  const f=await trustPanelMount();try{
   await f.draft();await f.inspect();await f.acknowledge();const current=f.detail(),count=confirmations;
   await f.click(label!);await f.wait(status!);assert.equal(confirmations,count+1);assert.equal(f.posts.length,1);
   const command=f.posts[0];assert.equal(command.operation,operation);assert.equal(command.targetId,operation==='revokeConnector'?current.connectorRef.id:current.registrationRef.id);
   assert.equal(command.expectedVersion,operation==='revokeConnector'?current.connectorRef.version:current.registrationRef.version);assert.equal(command.payload.reason,'원 등록 결정 이유');assert.equal(f.props.trustBuffer.pending,null);
  }finally{await f.close();}
 }
});

test('신뢰 등록 POST 응답 유실의 pending은 새 작성으로 교체하지 않고 동일 명령만 복구한다',{timeout:15000},async()=>{
 const f=await trustPanelMount();try{
  await f.draft();f.state.losePost=true;await f.click('신뢰 등록 저장');await f.wait('CONNECTION_LOST');
  const pending=f.props.trustBuffer.pending,bytes=canonicalJson(pending);assert(pending);assert.equal(f.posts.length,1);assert.equal(f.props.trustBuffer.uncertain,true);assert.equal(f.buttons('신뢰 등록 요청')[0]!.disabled,true);
  await f.click('같은 신뢰 명령 결과 확인');await f.wait('최초 코드 재조회 불가');
  assert.equal(f.posts.length,2);assert.equal(canonicalJson(f.posts[0]),bytes);assert.equal(canonicalJson(f.posts[1]),bytes);assert.equal(f.props.trustBuffer.pending,null);assert.equal(f.props.trustBuffer.uncertain,false);assert.equal('oneTimeCode'in f.props.trustBuffer,false);
 }finally{await f.close();}
});

test('일회 코드가 오면 PC에서 실행할 명령을 화면 주소와 등록 번호로 보여 주고 코드는 명령에 넣지 않는다',{timeout:15000},async(t)=>{
 const saved=Object.getOwnPropertyDescriptor(globalThis,'location');Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:'https://localhost:3830',protocol:'https:'}});t.after(()=>{if(saved)Object.defineProperty(globalThis,'location',saved);else Reflect.deleteProperty(globalThis,'location');});
 const f=await trustPanelMount();try{
  f.state.code='Q'.repeat(43);await f.draft();await f.click('신뢰 등록 저장');await f.wait('PC에서 실행할 명령');
  const line=f.nodes().find(n=>n.attributes.get('aria-label')==='PC 등록 명령')!.textContent;assert.match(line,/^node apps\/connector\/runtime\/connector\.ts 등록 --server https:\/\/localhost:3830 --ca /);assert(line.includes('--registration '+f.detail().registrationRef.id));assert(!line.includes(f.state.code));
  assert.match(f.container.textContent,/대기 --folder/);
 }finally{await f.close();}
});
