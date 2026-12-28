import test,{before,after} from 'node:test';
import {waitLimit} from '../../support/wait-limit.ts';
import assert from 'node:assert/strict';
import {build} from 'vite';
import {fileURLToPath} from 'node:url';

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
let digestStarted=0,digestCompleted=0;const subtle=globalThis.crypto.subtle,originalDigest=subtle.digest;
const NativeChannel=globalThis.MessageChannel,channels:MessageChannel[]=[];class OwnedChannel extends NativeChannel{constructor(){super();channels.push(this);}}
before(async()=>{
 Object.defineProperty(subtle,'digest',{configurable:true,value:async(...args:Parameters<SubtleCrypto['digest']>)=>{digestStarted++;try{return await Reflect.apply(originalDigest,subtle,args);}finally{digestCompleted++;}}});
 const entry=fileURLToPath(new URL('../../../apps/web/src/notifications/ProjectNotificationsPanel.tsx',import.meta.url));
 const result:any=await build({configFile:false,envDir:false,logLevel:'silent',define:{'process.env.NODE_ENV':JSON.stringify('development')},build:{write:false,minify:false,lib:{entry:'virtual:scope-boundary',name:'ScopeBoundaryTest',formats:['iife']},rolldownOptions:{output:{codeSplitting:false}}},plugins:[{name:'scope-boundary-memory',resolveId(id){if(id.endsWith('virtual:scope-boundary'))return '\0scope-boundary';},load(id){if(id==='\0scope-boundary')return `import * as React from 'react';import{createRoot}from'react-dom/client';import{ProjectNotificationsPanel}from${JSON.stringify(entry)};import{ApiClient}from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/api/client.ts',import.meta.url)))};import{NotificationScope,mergeNotificationPending}from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/notifications/project-notifications-api.ts',import.meta.url)))};export{React,createRoot,ProjectNotificationsPanel,ApiClient,NotificationScope,mergeNotificationPending};`;}}]});
 const window:any={document,HTMLElement:MemoryNode,HTMLIFrameElement:class{},Node:MemoryNode,addEventListener(){},removeEventListener(){},getComputedStyle:()=>({}),location:{protocol:'https:'}};document.defaultView=window;
 for(const [key,value]of Object.entries({window,document,HTMLElement:MemoryNode,Node:MemoryNode,IS_REACT_ACT_ENVIRONMENT:true,MessageChannel:OwnedChannel})){saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});}
 ui=new Function((Array.isArray(result)?result[0]:result).output.find((o:any)=>o.type==='chunk').code+';return ScopeBoundaryTest;')();
});
after(()=>{Reflect.deleteProperty(subtle,'digest');for(const channel of channels){channel.port1.close();channel.port2.close();}for(const[key,value]of saved)if(value)Object.defineProperty(globalThis,key,value);else Reflect.deleteProperty(globalThis,key);});

const id=(n:number)=>`a6170000-0000-4000-8000-${String(n).padStart(12,'0')}`,pid=id(1),uid=id(2),cid=id(3),nid=id(4),at='2026-10-27T00:00:00.000Z';
const session={user:{id:uid},clientId:cid,csrfToken:'C'.repeat(43)};
function dto(readAt:string|null=null){return{id:nid,eventRef:{kind:'APPROVAL_REQUESTED',serverCommandId:id(7),requestRef:{id:id(5),version:1,contentHash:'a'.repeat(64)},channel:'IN_APP',occurredAt:at},recipientRef:{kind:'HUMAN',userId:uid},projectRef:{id:pid},severity:'ACTION_REQUIRED',reason:'APPROVAL_REQUESTED',authenticatedTarget:{kind:'APPROVAL_REQUEST',projectId:pid,approvalRequestId:id(5)},deliveryState:'STORED_IN_APP',readAt};}
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>resolve=r);return{promise,resolve};}
async function fixture(pages?:{read:(path:string)=>Response|Promise<Response>}){
 let pending:any=null,shown=true,currentSession=session,projectId:string|null=pid,lost=0,postLost=false,read=false,readMode:string|null='503',hold:ReturnType<typeof deferred<Response>>|null=null;
 let postReply:(()=>Response|Promise<Response>)|null=null;
 const posts:string[]=[],gets:string[]=[],unknown:string[]=[],scope=new ui.NotificationScope();
 const client=new ui.ApiClient(async(path:string,init:any)=>{
  if(init?.method==='POST'){assert.equal(path,`/api/v1/projects/${pid}/commands`);posts.push(init.body);if(postReply)return postReply();const c=JSON.parse(init.body);read=true;if(postLost){postLost=false;throw Error('response lost');}return Response.json({commandId:c.commandId,operationId:id(8),projectId:pid,status:'APPLIED',targetId:nid,version:1,data:{status:'NOTIFICATION_READ',ref:c.payload.notificationRef,readAt:at},evidenceRefs:[],warnings:[],serverReceivedAt:at});}
  gets.push(path);
  if(path===`/api/v1/projects/${pid}`)return Response.json({id:pid,participation:'OWNER',controlState:{actorId:uid,clientId:cid,generation:3,status:'HELD'}});
  if(pages&&path.startsWith(`/api/v1/projects/${pid}/notifications?`))return pages.read(path);
  if(path.startsWith(`/api/v1/projects/${pid}/notifications?`))return Response.json({items:[dto()],hasMore:false,nextCursor:null,observedAt:at,baselineVersion:null});
  if(path===`/api/v1/projects/${pid}/notifications/${nid}`){if(!read)return Response.json(dto());if(hold){const wait=hold;hold=null;return wait.promise;}if(readMode==='503'||readMode==='403'||readMode==='401')return Response.json({code:'NOTIFICATION_STORAGE_FAILED'},{status:Number(readMode)});if(readMode==='HASH')return Response.json({...dto(at),eventRef:{...dto().eventRef,serverCommandId:id(90)}});return Response.json(dto(readMode));}
  unknown.push(path);throw Error('UNEXPECTED_REQUEST');
 });
 const container=document.createElement('div');document.body.appendChild(container);const root=ui.createRoot(container);
 function render(){scope.bind(currentSession,client,projectId);const s=currentSession,p=projectId;root.render(shown?ui.React.createElement(ui.ProjectNotificationsPanel,{client,session:s,projectId:p,buffer:pending,scope,onChange:(expected:string|null,next:any)=>{if(s!==currentSession||p!==projectId)return false;const merged=ui.mergeNotificationPending(pending,expected,next);if(merged===pending)return false;pending=merged;render();return true;},onAuthenticationLost(){lost++;}}):null);}
 const nodes=(n:MemoryNode=container):MemoryNode[]=>[n,...n.childNodes.flatMap(c=>nodes(c))],button=(name:string)=>{const b=nodes().find(n=>n.tagName==='BUTTON'&&n.textContent===name);assert(b,name+' / '+container.textContent);return b;};
 const settle=()=>ui.React.act(async()=>{await new Promise(r=>setImmediate(r));}),wait=async(check:()=>boolean)=>{for(const within=waitLimit();!check()&&within();)await settle();assert(check(),container.textContent);};
 const click=async(name:string)=>{const b=button(name);assert(!b.disabled);await ui.React.act(async()=>b.dispatchEvent({type:'click',button:0,bubbles:true}));};
 await ui.React.act(async()=>render());assert.equal(gets.length,0);await click('알림 처음 조회');await wait(()=>nodes().some(n=>n.tagName==='BUTTON'&&n.textContent==='알림 상세 조회'));await click('알림 상세 조회');await wait(()=>container.textContent.includes('선택한 승인 알림'));
 return{filter:async(value:string)=>{const n=nodes().find(n=>n.tagName==='SELECT')!,key=Object.keys(n).find(k=>k.startsWith('__reactProps'))!;await ui.React.act(async()=>(n as any)[key].onChange({target:{value}}));},transport:async()=>{const old=client.transport;client.transport=(...args:Parameters<typeof fetch>)=>old(...args);await ui.React.act(async()=>render());},posts,gets,unknown,container,readVerified:()=>nodes().some(n=>n.tagName==='DD'&&n.textContent==='읽음 · '+at),button,click,wait,settle,pending:()=>pending,lost:()=>lost,mode:(mode:string|null)=>{readMode=mode;},losePost:()=>{postLost=true;},replyToPost:(reply:()=>Response|Promise<Response>)=>{postReply=reply;},hold:()=>{hold=deferred<Response>();return hold;},route:async(show:boolean)=>{shown=show;await ui.React.act(async()=>render());},context:async(s=session,p:string|null=pid)=>{currentSession=s;projectId=p;await ui.React.act(async()=>render());},replace:async(next:any=null)=>{pending=next;await ui.React.act(async()=>render());},close:async()=>{await ui.React.act(async()=>root.unmount());document.body.removeChild(container);}};
}

const readApprovalRequired='NOTIFICATION_READ_APPROVAL_NOT_CONNECTED';
function rejectedRead(status=412,code=readApprovalRequired,details={}){
 return Response.json({code,message:'요청을 처리하지 못했습니다',requestId:'req-1',targetId:null,retryDisposition:'not-retryable',details},{status});
}
test('첫 읽음 POST의 확정 승인 미연결 응답 뒤 보호 페이지와 상세 탐색이 다시 열린다',async()=>{
 const f=await fixture({read:()=>Response.json(notificationPage())});
 const reply=deferred<Response>();
 try{
  f.replyToPost(()=>reply.promise);await f.click('명시적으로 읽음 표시');await f.wait(()=>f.posts.length===1);
  assert(f.pending());assert.equal(f.button('알림 다음 조회').disabled,true);assert.equal(f.button('상세 닫기').disabled,true);
  const before=f.gets.length;reply.resolve(rejectedRead());await f.wait(()=>f.container.textContent.includes('읽음에 필요한 승인 연결이 없습니다.'));
  assert.equal(f.pending(),null);assert.equal(f.gets.length,before);
  assert(!f.readVerified());assert(!f.container.textContent.includes('같은 명령 결과 재확인'));
  assert.equal(f.button('알림 상세 조회').disabled,false);assert.equal(f.button('상세 닫기').disabled,false);
  await f.click('알림 다음 조회');await f.wait(()=>f.container.textContent.includes('이번 응답 1건'));
  assert.match(f.gets.at(-1)!,/cursor=fixed-notification-cursor$/);assert.equal(f.posts.length,1);
  await f.click('알림 상세 조회');await f.wait(()=>f.container.textContent.includes('선택한 승인 알림'));
  await f.click('상세 닫기');assert.equal(f.posts.length,1);
 }finally{reply.resolve(Response.json({}));await f.close();}
});
for(const [name,reply] of [
 ['다른 412',()=>rejectedRead(412,'PERMISSION_POLICY_UNCONFIGURED')],
 ['불완전 오류 봉투',()=>Response.json({code:readApprovalRequired},{status:412})],
 ['503',()=>rejectedRead(503,'STORAGE_FAILED')],
] as const)test(`${name}는 첫 쓰기에서도 원 명령을 보존한다`,async()=>{
 const f=await fixture();try{
  f.replyToPost(reply);await f.click('명시적으로 읽음 표시');await f.wait(()=>!f.container.textContent.includes('알림 조회·결과 확인 중'));
  assert.equal(f.posts.length,1);assert.equal(f.pending().body,f.posts[0]);assert.equal(f.pending().receipt,null);
  assert.equal(f.button('알림 처음 조회').disabled,true);assert(!f.readVerified());
 }finally{await f.close();}
});
for(const status of [412,403])test(`선행 응답 유실 뒤 동일 명령 ${status}는 불명을 해제하지 않는다`,async()=>{
 const f=await fixture();try{
  f.losePost();await f.click('명시적으로 읽음 표시');await f.wait(()=>f.container.textContent.includes('처리 결과 미확인.'));
  const original=f.pending();f.replyToPost(()=>rejectedRead(status,status===412?readApprovalRequired:'PROJECT_OPERATION_DENIED'));
  await f.click('같은 명령 결과 재확인');await f.wait(()=>!f.container.textContent.includes('알림 조회·결과 확인 중'));
  assert.equal(f.posts.length,2);assert.equal(f.posts[0],f.posts[1]);assert.equal(f.pending().command,original.command);
  assert.equal(f.pending().receipt,null);assert.equal(f.button('알림 처음 조회').disabled,true);
 }finally{await f.close();}
});
for(const context of ['UNMOUNT','ACTOR','TRANSPORT','BUFFER','BUFFER_ABA'] as const)test(`첫 거절의 지연 응답은 ${context} 뒤 원 명령을 해제하지 않는다`,async()=>{
 const f=await fixture();const reply=deferred<Response>();
 try{
  f.replyToPost(()=>reply.promise);await f.click('명시적으로 읽음 표시');await f.wait(()=>f.posts.length===1);
  const original=f.pending();let expected=original;
  if(context==='UNMOUNT')await f.route(false);
  else if(context==='ACTOR')await f.context({...session,user:{id:id(99)}});
  else if(context==='TRANSPORT')await f.transport();
  else if(context==='BUFFER'){expected={...original};await f.replace(expected);}
  else{await f.replace();await f.replace(original);}
  reply.resolve(rejectedRead());await f.settle();await f.settle();
  assert.equal(f.pending(),expected);assert.equal(f.pending().receipt,null);assert.equal(f.lost(),0);
  assert.equal(f.posts.length,1);assert(!f.container.textContent.includes('읽음에 필요한 승인 연결이 없습니다.'));
 }finally{reply.resolve(Response.json({}));await f.close();}
});
test('읽음 POST확정 뒤 GET503은 원영수증 보존→명시 정확GET만으로 동일 readAt을 확인한다',async()=>{
 const f=await fixture();try{await f.click('명시적으로 읽음 표시');await f.wait(()=>f.container.textContent.includes('후속 조회 실패'));const original=f.pending(),before=f.gets.length;assert.equal(f.posts.length,1);assert.equal(original.receipt.readAt,at);
  f.mode(at);await f.click('읽음 원알림 다시 확인');await f.wait(()=>!f.container.textContent.includes('후속 조회 실패')&&f.readVerified());
  assert.equal(f.gets.length,before+1);assert.equal(f.gets.at(-1),`/api/v1/projects/${pid}/notifications/${nid}`);assert.equal(f.posts.length,1);assert.equal(f.pending().receipt,original.receipt);assert.equal(f.pending().command,original.command);assert.deepEqual(f.unknown,[]);
 }finally{await f.close();}
});
for(const mode of [null,'2026-10-27T00:00:01.000Z','HASH'])test(`확정 원알림 ${mode??'null readAt'} 응답은 재확인 성공이 아니며 POST를 추가하지 않는다`,async()=>{
 const f=await fixture();try{await f.click('명시적으로 읽음 표시');await f.wait(()=>f.container.textContent.includes('후속 조회 실패'));const receipt=f.pending().receipt,command=f.pending().command;
  f.mode(mode);await f.click('읽음 원알림 다시 확인');await f.wait(()=>f.container.textContent.includes('후속 조회 실패'));assert(!f.readVerified());assert.equal(f.posts.length,1);assert.equal(f.pending().receipt,receipt);assert.equal(f.pending().command,command);
  f.mode(at);await f.click('읽음 원알림 다시 확인');await f.wait(()=>f.readVerified());assert.equal(f.posts.length,1);
 }finally{await f.close();}
});
test('확정 상태 왕복은 자동GET·POST 없이 원영수증 재확인과 명시 닫기를 제공한다',async()=>{
 const f=await fixture();try{await f.click('명시적으로 읽음 표시');await f.wait(()=>f.container.textContent.includes('후속 조회 실패'));const original=f.pending(),before=f.gets.length;
  await f.route(false);await f.route(true);assert.equal(f.gets.length,before);assert.equal(f.posts.length,1);assert.equal(f.pending(),original);
  f.mode(at);await f.click('읽음 원알림 다시 확인');await f.wait(()=>f.readVerified());await f.click('상세 닫기');assert.equal(f.pending(),null);assert(!f.container.textContent.includes('읽음 처리 확인'));assert.equal(f.posts.length,1);
 }finally{await f.close();}
});
test('읽음 확정 후 권한403은 원영수증 보존·상세숨김, 접근재확인도 동일 readAt만 수용한다',async()=>{
 const f=await fixture();try{f.mode('403');await f.click('명시적으로 읽음 표시');await f.wait(()=>f.pending()?.accessLost);const receipt=f.pending().receipt;assert(receipt);assert(!f.container.textContent.includes('선택한 승인 알림'));
  f.mode(null);await f.click('원알림 접근 다시 확인');await f.wait(()=>f.container.textContent.includes('후속 조회 실패'));assert.equal(f.pending().accessLost,true);assert.equal(f.pending().receipt,receipt);assert(!f.container.textContent.includes('선택한 승인 알림'));
  f.mode(at);await f.click('원알림 접근 다시 확인');await f.wait(()=>f.readVerified());assert.equal(f.pending().accessLost,false);assert.equal(f.pending().receipt,receipt);assert.equal(f.posts.length,1);
 }finally{await f.close();}
});
test('재확인 연속 클릭은 원 ticket에서 정확GET 1개만 발행한다',async()=>{
 const f=await fixture();try{await f.click('명시적으로 읽음 표시');await f.wait(()=>f.container.textContent.includes('후속 조회 실패'));const late=f.hold(),before=f.gets.length,b=f.button('읽음 원알림 다시 확인');
  await ui.React.act(async()=>{b.dispatchEvent({type:'click',button:0});b.dispatchEvent({type:'click',button:0});});assert.equal(f.gets.length,before+1);late.resolve(Response.json(dto(at)));await f.wait(()=>f.readVerified());assert.equal(f.posts.length,1);
 }finally{await f.close();}
});
for(const status of [200,401])for(const change of ['프로젝트ABA','세션','이탈','버퍼','버퍼ABA']as const)test(`재확인 지연${status}은 ${change} 뒤 상세·인증 상태에 반영하지 않는다`,async()=>{
 const f=await fixture();try{await f.click('명시적으로 읽음 표시');await f.wait(()=>f.container.textContent.includes('후속 조회 실패'));const receipt=f.pending().receipt,late=f.hold();await f.click('읽음 원알림 다시 확인');
  if(change==='프로젝트ABA'){await f.context(session,id(9));await f.context();}else if(change==='세션')await f.context({...session,csrfToken:'D'.repeat(43)});else if(change==='이탈')await f.route(false);else if(change==='버퍼ABA'){const original=f.pending();await f.replace();await f.replace(original);}else await f.replace();
  const before=digestStarted;late.resolve(Response.json(status===200?dto(at):{code:'AUTH_REQUIRED'},{status}));if(status===200)await f.wait(()=>digestStarted>before&&digestCompleted===digestStarted);await f.settle();await f.settle();
  assert(!f.readVerified());assert.equal(f.lost(),0);assert.equal(f.posts.length,1);if(change!=='버퍼')assert.equal(f.pending().receipt,receipt);
 }finally{await f.close();}
});
test('현재 재확인401은 원 receipt를 보존하며 인증소실만 전달한다',async()=>{
 const f=await fixture();try{await f.click('명시적으로 읽음 표시');await f.wait(()=>f.container.textContent.includes('후속 조회 실패'));const receipt=f.pending().receipt;f.mode('401');await f.click('읽음 원알림 다시 확인');await f.wait(()=>f.lost()===1);assert.equal(f.pending().receipt,receipt);assert.equal(f.posts.length,1);
 }finally{await f.close();}
});
test('원 POST UNKNOWN은 화면 왕복 뒤 동일 명령 POST 재확인을 유지한다',async()=>{
 const f=await fixture();try{f.losePost();await f.click('명시적으로 읽음 표시');await f.wait(()=>f.container.textContent.includes('처리 결과 미확인.'));const original=f.pending();assert.equal(original.receipt,null);await f.route(false);await f.route(true);assert.equal(f.posts.length,1);
  f.mode(at);await f.click('같은 명령 결과 재확인');await f.wait(()=>f.container.textContent.includes('읽음 처리 확인'));assert.equal(f.posts.length,2);assert.equal(f.posts[0],f.posts[1]);assert.equal(f.pending().command,original.command);assert.equal(f.pending().body,original.body);
 }finally{await f.close();}
});
for(const status of [200,401])test(`최초 읽음 확정 직후 후속GET 지연${status}도 교체한 버퍼에 반영하지 않는다`,async()=>{
 const f=await fixture();try{const late=f.hold();await f.click('명시적으로 읽음 표시');await f.wait(()=>!!f.pending()?.receipt);const receipt=f.pending().receipt;assert.equal(receipt.readAt,at);await f.replace();
  const before=digestStarted;late.resolve(Response.json(status===200?dto(at):{code:'AUTH_REQUIRED'},{status}));if(status===200)await f.wait(()=>digestStarted>before&&digestCompleted===digestStarted);await f.settle();await f.settle();
  assert.equal(f.pending(),null);assert(!f.readVerified());assert.equal(f.lost(),0);assert.equal(f.posts.length,1);
 }finally{await f.close();}
});


const pageCursor='fixed-notification-cursor';
function notificationPage(next=true){return{items:[dto()],hasMore:next,nextCursor:next?pageCursor:null,observedAt:at,baselineVersion:null};}
async function pagedFixture(){
 let mode='LOST',hold:ReturnType<typeof deferred<Response>>|null=null;
 const f=await fixture({read:async path=>{
  const url=new URL(path,'https://test.invalid');
  if(!url.searchParams.has('cursor'))return Response.json(notificationPage());
  assert.equal(url.searchParams.get('cursor'),pageCursor);
  if(hold){const wait=hold;hold=null;return wait.promise;}
  if(mode==='LOST')throw Error('synthetic transport unavailable');
  if(mode==='INVALID')return new Response('<html>invalid</html>',{status:503,headers:{'content-type':'text/html'}});
  if(mode==='SHAPE')return Response.json({items:[]});
  if(mode==='SERVER_CODE')return Response.json({code:'CONNECTION_LOST'},{status:503});
  if(['401','403','404','400'].includes(mode))return Response.json({code:mode==='400'?'CURSOR_INVALID':'ACCESS_DENIED'},{status:Number(mode)});
  return Response.json(notificationPage(false));
 }});
 return{...f,pageMode:(value:string)=>{mode=value;},holdPage:()=>{hold=deferred<Response>();return hold;}};
}
const retryPage='같은 알림 페이지 다시 조회';
test('다음 알림 연결 오류는 원 filter/cursor의 명시 재조회만 허용하고 이전 상세를 숨긴다',async()=>{
 const f=await pagedFixture();try{
  const before=f.gets.length;await f.click('알림 다음 조회');await f.wait(()=>!f.container.textContent.includes('알림 조회·결과 확인 중'));
  assert.equal(f.gets.length,before+1);assert(!f.container.textContent.includes('선택한 승인 알림'));
  assert(!f.container.textContent.includes('같은 명령 결과'));assert.equal(f.button(retryPage).disabled,false);assert.equal(f.button('알림 다음 조회').disabled,true);
  const exact=f.gets.at(-1);assert.match(exact!,/readState=ALL&cursor=fixed-notification-cursor$/);await f.settle();assert.equal(f.gets.length,before+1);
  await f.click(retryPage);await f.wait(()=>!f.container.textContent.includes('알림 조회·결과 확인 중'));assert.equal(f.gets.at(-1),exact);assert.equal(f.gets.length,before+2);
  f.pageMode('OK');const late=f.holdPage(),button=f.button(retryPage),key=Object.keys(button).find(k=>k.startsWith('__reactProps'))!,action=(button as any)[key].onClick;
  await ui.React.act(async()=>{action();action();});assert.equal(f.gets.length,before+3);assert.equal(f.gets.at(-1),exact);
  late.resolve(Response.json(notificationPage(false)));await f.wait(()=>f.container.textContent.includes('이번 응답 1건'));
  assert(!f.container.textContent.includes(retryPage));assert(!f.container.textContent.includes('선택한 승인 알림'));assert.equal(f.posts.length,0);assert.equal(f.pending(),null);assert.equal(f.lost(),0);
 }finally{await f.close();}
});
for(const mode of ['401','403','404','400','INVALID','SHAPE','SERVER_CODE'])test('다음 알림 '+mode+' 실패는 보존 cursor 재조회를 폐기한다',async()=>{
 const f=await pagedFixture();try{
  await f.click('알림 다음 조회');await f.wait(()=>f.container.textContent.includes(retryPage));f.pageMode(mode);const before=f.gets.length;
  await f.click(retryPage);await f.wait(()=>!f.container.textContent.includes('알림 조회·결과 확인 중'));
  assert(!f.container.textContent.includes(retryPage));assert(!f.container.textContent.includes('선택한 승인 알림'));assert(!f.container.textContent.includes('같은 명령 결과'));
  assert.equal(f.button('알림 다음 조회').disabled,true);assert.equal(f.gets.length,before+1);assert.equal(f.posts.length,0);assert.equal(f.lost(),mode==='401'?1:0);
 }finally{await f.close();}
});
for(const change of ['PROJECT_ABA','SESSION','TRANSPORT'] as const)for(const status of [200,401])test('알림 페이지 재조회 지연'+status+'는 '+change+' 뒤 cursor·응답을 폐기한다',async()=>{
 const f=await pagedFixture();try{
  await f.click('알림 다음 조회');await f.wait(()=>f.container.textContent.includes(retryPage));
   const late=f.holdPage();await f.click(retryPage);
   if(change==='PROJECT_ABA'){await f.context(session,id(99));await f.context();}
   else if(change==='SESSION')await f.context({...session,csrfToken:'D'.repeat(43)});else await f.transport();
   const before=digestStarted;late.resolve(Response.json(status===200?notificationPage(false):{code:'AUTH_REQUIRED'},{status}));
   if(status===200)await f.wait(()=>digestStarted>before&&digestCompleted===digestStarted);await f.settle();await f.settle();
   assert(!f.container.textContent.includes(retryPage));assert(!f.container.textContent.includes('이번 응답 1건'));assert(!f.container.textContent.includes('선택한 승인 알림'));assert.equal(f.lost(),0);
  assert.equal(f.posts.length,0);assert.equal(f.pending(),null);
 }finally{await f.close();}
});


test('알림 filter 변경은 이전 재조회 버튼을 폐기하고 새 미읽음 cursor만 명시 사용한다',async()=>{
 const f=await pagedFixture();try{
  await f.click('알림 다음 조회');await f.wait(()=>f.container.textContent.includes(retryPage));
  const b=f.button(retryPage),key=Object.keys(b).find(k=>k.startsWith('__reactProps'))!,oldAction=(b as any)[key].onClick;
  await f.filter('UNREAD');assert(!f.container.textContent.includes(retryPage));const before=f.gets.length;
  await ui.React.act(async()=>oldAction());assert.equal(f.gets.length,before);
  await f.click('알림 처음 조회');await f.wait(()=>f.container.textContent.includes('이번 응답 1건'));assert.match(f.gets.at(-1)!,/readState=UNREAD$/);
  await f.click('알림 다음 조회');await f.wait(()=>f.container.textContent.includes(retryPage));const exact=f.gets.at(-1);assert.match(exact!,/readState=UNREAD&cursor=fixed-notification-cursor$/);
  f.pageMode('OK');await f.click(retryPage);await f.wait(()=>f.container.textContent.includes('이번 응답 1건'));assert.equal(f.gets.at(-1),exact);assert.equal(f.gets.length,before+3);assert.equal(f.posts.length,0);
 }finally{await f.close();}
});
