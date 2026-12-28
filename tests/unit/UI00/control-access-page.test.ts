import assert from 'node:assert/strict';
import {waitLimit} from '../../support/wait-limit.ts';
import {test,after,before} from 'node:test';
import {build} from 'vite';
import {fileURLToPath} from 'node:url';
import {createControlHandoffSummary} from '../../../apps/server/modules/control-handoff/control-handoff-summary.ts';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {canonicalJson,contentHash} from '../../../contracts/canonical.ts';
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
 const entry=fileURLToPath(new URL('../../../apps/web/src/features/control-handoff/ControlAccessPage.tsx',import.meta.url));
 const result:any=await build({configFile:false,envDir:false,publicDir:false,logLevel:'silent',define:{'process.env.NODE_ENV':JSON.stringify('development')},build:{write:false,minify:false,lib:{entry:'virtual:control-acceptance',name:'ControlAcceptanceMemoryTest',formats:['iife']},rolldownOptions:{output:{codeSplitting:false}}},plugins:[{name:'rework-memory-entry',resolveId(id){if(id.endsWith('virtual:control-acceptance'))return '\0control-acceptance';},load(id){if(id==='\0control-acceptance')return `import * as React from 'react';import{createRoot}from'react-dom/client';import{ControlAccessPage,ControlSummaryView}from${JSON.stringify(entry)};import{ApiClient}from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/api/client.ts',import.meta.url)))};import{renderToStaticMarkup}from'react-dom/server';export{React,createRoot,ControlAccessPage,ControlSummaryView,ApiClient,renderToStaticMarkup};`;}}]});
 const window:any={document,HTMLElement:MemoryNode,HTMLIFrameElement:class{},Node:MemoryNode,addEventListener(){},removeEventListener(){},getComputedStyle:()=>({}),location:{protocol:'https:'}};document.defaultView=window;
 for(const[key,value]of Object.entries({window,document,HTMLElement:MemoryNode,Node:MemoryNode,IS_REACT_ACT_ENVIRONMENT:true,MessageChannel:OwnedChannel})){saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});}
 ui=new Function((Array.isArray(result)?result[0]:result).output.find((o:any)=>o.type==='chunk').code+';return ControlAcceptanceMemoryTest;')();
});
after(()=>{for(const c of channels){c.port1.close();c.port2.close();}for(const[k,v]of saved)if(v)Object.defineProperty(globalThis,k,v);else Reflect.deleteProperty(globalThis,k);});


async function render(projectId:string){
 const {ControlAccessPage}=ui;let calls=0,lost=0;
 const html=ui.renderToStaticMarkup(ui.React.createElement(ControlAccessPage,{client:new ApiClient(async()=>{calls++;throw Error('페이지 열기 요청 금지');}),projectId,onAuthenticationLost:()=>{lost++;}}));
 assert.equal(calls,0);assert.equal(lost,0);return html;
}
test('인계 메뉴는 기존 제어 조회를 제공하되 열기만으로 조회·허가·수락하지 않는다',async()=>{
 const html=await render('11111111-1111-4111-8111-111111111111');
 for(const text of ['작업 권한 인계','선택 프로젝트 제어·준비 상태 조회','명시적으로 수락합니다','조회는 인수 요청·수락·새 권한 발급이 아닙니다'])assert.ok(html.includes(text),text);
 // UI12 adds explicit FN15 queries and a preserved SELF form; opening still sends nothing.
 assert.equal((html.match(/<button(?! type="button" class="help-tip-trigger)/g)??[]).length,6);
 assert.equal((html.match(/<textarea/g)??[]).length,1);assert.equal((html.match(/<input/g)??[]).length,1);assert.doesNotMatch(html,/<form/);
 for(const label of ['현재 제어 조회','인수 요청 이유','요청 만료 시각','내 요청 목록 조회','현재 제어자 요청 목록 조회','인수 수락 명령 보존','실제 보호 근거가 없으면 수락할 수 없습니다.']) assert.ok(html.includes(label),label);
 assert.match(html,/<button[^>]*disabled[^>]*>인수 수락 명령 보존<\/button>/);
});
test('제어 메뉴의 이동은 선택 프로젝트에만 연결하고 다른 프로젝트를 섞지 않는다',async()=>{
 const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
 const html=await render(second);assert.ok(html.includes('#/projects/'+second+'/workspace'));assert.equal(html.includes(first),false);
});

test('요약 30초 기한 경과와 원요청 20분 기한 내를 서버 관측으로 분리 표시한다',async()=>{
 const {ControlSummaryView}=ui;
 const projectId='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222',requestRef={id,version:1,contentHash:'a'.repeat(64)},basis={actorId:id,clientId:'33333333-3333-4333-8333-333333333333',generation:1,version:1};
 const expiresAt='2026-10-26T00:20:00.000Z';const record=createControlHandoffSummary({projectId,requestRef,version:1,controller:basis,baseControl:basis,observedAt:'2026-10-26T00:00:00.000Z',requestExpiresAt:expiresAt,collections:{activeExecutions:null,pendingCommands:null,pendingApprovals:null,sourceCheckpointRefs:null}});
 const summary={projectId,requestRef,summaryRef:record.summaryRef,body:record.body,observedAt:'2026-10-26T00:01:00.000Z',current:{expired:false,baseControlState:'MATCHED'},executionAuthorized:false,controlTransferred:false};
 const html=ui.renderToStaticMarkup(ui.React.createElement(ControlSummaryView,{summary,requestExpiresAt:expiresAt}));
 assert.ok(html.includes('요약 기한 경과'));assert.ok(html.includes('원요청은 관측 시점 기한 내'));assert.ok(html.includes(summary.observedAt));assert.ok(html.includes(record.body.validUntil));assert.doesNotMatch(html,/관측 시점 요약 기한 내/);
});


const allNodes=(n:MemoryNode):MemoryNode[]=>[n,...n.childNodes.flatMap(allNodes)];
async function settleUi(check:()=>boolean){for(const within=waitLimit();within();){if(check())return;await ui.React.act(async()=>{await new Promise<void>(r=>setImmediate(r));});}assert.fail('유한 React 정착 누락');}
const fixedIds={project:'11111111-1111-4111-8111-111111111111',actor:'44444444-4444-4444-8444-444444444444',client:'55555555-5555-4555-8555-555555555555'};
/** 검산 가능한 합성 wire이며 실제 보호 관측/권한 생산의 증거가 아니다. */
async function protectedDisplayWire(ready=false){
 const facts=await import('../FN15/control-handoff-summary-fixture.ts'),request=facts.requestBundle().request;
 const hash=(v:unknown)=>contentHash(canonicalJson(v)),scope={projectId:facts.projectId,requestRef:request.requestRef,baseControl:facts.baseControl};
 const keys=['activeExecutions','pendingCommands','pendingApprovals','sourceCheckpointRefs'] as const;
 const collections=Object.fromEntries(keys.map((key,index)=>[key,{
  state:ready?'VERIFIED_CURRENT':index===0||index===2?'UNKNOWN':index===1?'WAITING':'VERIFIED_CURRENT',scope,observedAt:facts.now,expiresAt:facts.requestExpiresAt,
  coverage:{profile:'FN15_KNOWN_SOURCE_SET_V1',sources:[key],scopeHash:hash(scope),watermarkHash:'b'.repeat(64)},
  items:!ready&&(index===0||index===1)?[{kind:key,ref:{id:facts.evidenceRef.id,version:2,contentHash:index===0?'c'.repeat(64):'d'.repeat(64)},observedAt:facts.now,expiresAt:facts.requestExpiresAt,
   provenance:index===0?'HISTORICAL_CLAIM':'SERVER_LEDGER',handoffDisposition:index===0?'UNKNOWN':'PRESERVE_BLOCKED_INPUT',reasonCode:index===0?'<script>보관된 차단 이유</script>':'ORIGINAL_INPUT_PRESERVED'}]:[],
  gaps:!ready&&index===0?['CURRENT_PROOF_UNAVAILABLE']:[],
 }]));
 const snapshot={schemaVersion:2,purpose:'CONTROL_HANDOFF_PROTECTED_SUMMARY',projectId:facts.projectId,requestRef:request.requestRef,summaryVersion:1,baseControl:facts.baseControl,targetActorRef:request.snapshot.targetActorRef,targetClientRef:request.snapshot.targetClientRef,observedAt:facts.now,validUntil:facts.requestExpiresAt,collections,gaps:ready?[]:['RUNTIME_UNVERIFIED'],transferState:ready?'READY':'UNKNOWN',executionAuthorized:false,dispatchPerformed:false,controlTransferred:false};
 const summary={ref:{id:request.requestRef.id,version:1,contentHash:hash(snapshot)},snapshot};
 const head={schemaVersion:2,purpose:'CONTROL_HANDOFF_PROTECTED_HEAD',projectId:facts.projectId,requestRef:request.requestRef,observedAt:facts.now,head:{state:'AVAILABLE',summaryRef:summary.ref},executionAuthorized:false,dispatchPerformed:false,controlTransferred:false};
 return{summary,head};
}
async function selectProtectedRequest(f:Awaited<ReturnType<typeof followupFixture>>){
 await f.click('현재 제어 조회');await settleUi(()=>f.container.textContent.includes('HELD'));
 await f.click('현재 제어자 요청 목록 조회');await settleUi(()=>f.container.textContent.includes('요청 1 원문 확인'));
 await f.click('요청 1 원문 확인');await settleUi(()=>f.container.textContent.includes('선택한 고정 요청'));
}
test('보호요약 항목 판정은 명시 펼침만으로 원참조·근거·기한을 표시하고 추가 요청0이다',async()=>{
 const wire=await protectedDisplayWire(),f=await followupFixture({role:'OWNER',protectedRead:path=>Response.json(path.includes('/head?')?wire.head:wire.summary)});
 try{
  await selectProtectedRequest(f);await f.click('최신 보호요약 고정 원문 조회');await settleUi(()=>f.container.textContent.includes('고정 보호요약'));
  assert.doesNotMatch(f.container.textContent,/보관된 차단 이유/);const count=f.calls.length,buffer=f.getBuffer();
  await f.click('항목별 인계 판정 펼치기');
  for(const text of ['저장 당시 관측','CURRENT_PROOF_UNAVAILABLE','HISTORICAL_CLAIM','PRESERVE_BLOCKED_INPUT','ORIGINAL_INPUT_PRESERVED',wire.summary.snapshot.validUntil,'c'.repeat(64),'d'.repeat(64),'확인된 빈 목록','보관 항목 0개 · 부재 확인 아님','UNKNOWN'])
   assert.ok(f.container.textContent.includes(text),text);
  assert.equal(allNodes(f.container).filter(n=>n.tagName==='SCRIPT').length,0);
  assert.ok(f.container.textContent.includes('<script>보관된 차단 이유</script>'));
  assert.equal(f.calls.length,count);assert.equal(f.getBuffer(),buffer);assert.equal(f.button('인수 수락 명령 보존').disabled,true);
  await f.click('항목별 인계 판정 접기');assert.doesNotMatch(f.container.textContent,/보관된 차단 이유/);assert.equal(f.calls.length,count);
 }finally{await f.close();}
});
for(const mode of ['403','401','hash'] as const){
 test('보호요약 상세 · 재조회 '+mode+' 실패는 과거 상세를 숨기고 원입력을 보존한다',async()=>{
  const wire=await protectedDisplayWire();let fail=false,release!:()=>void,waiting=false;
  const gate=new Promise<void>(resolve=>release=resolve);
  const f=await followupFixture({role:'OWNER',protectedRead:async path=>{
   if(path.includes('/head?'))return Response.json(wire.head);
   if(!fail)return Response.json(wire.summary);
   waiting=true;await gate;
   return mode==='hash'?Response.json({...wire.summary,ref:{...wire.summary.ref,contentHash:'f'.repeat(64)}}):Response.json({code:'ACCESS_DENIED'},{status:Number(mode)});
  }});
  try{
   await selectProtectedRequest(f);await f.click('최신 보호요약 고정 원문 조회');await settleUi(()=>f.container.textContent.includes('고정 보호요약'));
   await f.click('항목별 인계 판정 펼치기');const buffer=f.getBuffer();fail=true;
   await f.click('최신 보호요약 고정 원문 조회');await settleUi(()=>waiting);
   assert.doesNotMatch(f.container.textContent,/보관된 차단 이유|항목별 인계 판정/);
   await ui.React.act(async()=>{release();await new Promise(r=>setImmediate(r));});
   await settleUi(()=>f.container.textContent.includes(mode==='hash'?'RESPONSE_INVALID':'('+mode+')'));
   assert.doesNotMatch(f.container.textContent,/보관된 차단 이유|항목별 인계 판정/);
   assert.equal(f.getBuffer(),buffer);assert.equal(f.lost(),mode==='401'?1:0);
  }finally{release();await f.close();}
 });
}
for(const mode of ['요청재선택200','주체전환200','주체ABA401'] as const){
 test('보호요약 상세 · '+mode+' 뒤 늦은 응답은 표시·인증콜백0이다',async()=>{
  const wire=await protectedDisplayWire();let release!:()=>void,waiting=false;
  const gate=new Promise<void>(resolve=>release=resolve);
  const f=await followupFixture({role:'OWNER',protectedRead:async path=>{
   if(path.includes('/head?'))return Response.json(wire.head);
   waiting=true;await gate;
   return mode==='주체ABA401'?Response.json({code:'AUTH_REQUIRED'},{status:401}):Response.json(wire.summary);
  }});
  try{
   await selectProtectedRequest(f);const buffer=f.getBuffer();
   await f.click('최신 보호요약 고정 원문 조회');await settleUi(()=>waiting);
   if(mode==='요청재선택200'){
    // 진행 중 UI 버튼은 잠기지만 이미 발행된 이전 조작도 ticket 검사로 폐기된다.
    const button=f.button('요청 1 원문 확인'),propsKey=Object.keys(button).find(k=>k.startsWith('__reactProps'))!;
    await ui.React.act(async()=>{(button as any)[propsKey].onClick();});
   }else{
    const session=f.props.session;f.props.session={...session,user:{...session.user,id:fixedIds.project}};await f.render();
    if(mode==='주체ABA401'){f.props.session=session;await f.render();}
   }
   await ui.React.act(async()=>{release();await new Promise(r=>setImmediate(r));});
   assert.doesNotMatch(f.container.textContent,/고정 보호요약|항목별 인계 판정|보관된 차단 이유|AUTH_REQUIRED/);
   assert.equal(f.lost(),0);assert.equal(f.getBuffer(),buffer);
  }finally{release();await f.close();}
 });
}
async function followupFixture(options:{role:string;target?:boolean;acceptanceRead?:(path:string)=>Response|Promise<Response>;state?:string;expired?:boolean;wrongActor?:boolean;wrongBasis?:boolean;protectedRead?:(path:string)=>Response|Promise<Response>}){
 const facts=await import('../FN15/control-handoff-summary-fixture.ts'),bundle=facts.requestBundle(),request=bundle.request,projectId=facts.projectId,targetSession={user:{id:facts.controller,displayName:'현재 제어 사용자'},clientId:facts.controllerClient,csrfToken:'c'.repeat(43)};
 if(options.target){targetSession.user.id=facts.requester;targetSession.clientId=facts.requesterClient;}
 const container=document.createElement('div');document.body.appendChild(container);const root=ui.createRoot(container),calls:string[]=[];let buffer:any={bindingId:'99999999-9999-4999-8999-000000000090',ownerUserId:targetSession.user.id,ownerClientId:targetSession.clientId,projectId,reason:'원 입력',expiresAt:'',pending:null},lost=0;
 const state={schemaVersion:1,projectId,observedAt:facts.now,actorId:options.wrongActor?facts.requester:targetSession.user.id,clientId:targetSession.clientId,participation:options.role,control:{state:options.state??'HELD',basis:options.wrongBasis?{...facts.baseControl,clientId:facts.requesterClient}:facts.baseControl},executionAuthorized:false,controlTransferred:false};
 const current={expired:options.expired??false,baseControlState:'MATCHED'},read={projectId,requestRef:request.requestRef,snapshot:request.snapshot,observedAt:facts.now,current,executionAuthorized:false,controlTransferred:false};
 const client=new ui.ApiClient(async(path:string,init?:RequestInit)=>{calls.push(path);assert.notEqual(init?.method,'POST','명령 보존 전후 자동 POST0');const url=new URL(path,'https://test.invalid');
  if(url.pathname.includes('/acceptances/')&&options.acceptanceRead)return options.acceptanceRead(path);
  if(url.pathname.includes('/protected-handoff-summaries')&&options.protectedRead)return options.protectedRead(path);
  if(url.pathname.endsWith('/control-state'))return Response.json(state);
  if(url.pathname.endsWith('/control-requests'))return Response.json({projectId,view:options.target?'OWN':'CONTROLLER',limit:50,observedAt:facts.now,items:[{requestRef:request.requestRef,createdAt:request.snapshot.createdAt,expiresAt:request.snapshot.expiresAt,storedState:'PENDING',current,executionAuthorized:false,controlTransferred:false}],hasMore:false,nextCursor:null,executionAuthorized:false,controlTransferred:false});
  if(url.pathname.endsWith('/versions/1'))return Response.json(read);throw Error('예상 밖 IO '+path);
 });
 const props:any={client,projectId,session:targetSession,buffer,onChange:(expected:string|null,next:any)=>{if(buffer.bindingId!==expected)return false;buffer=next;props.buffer=buffer;root.render(ui.React.createElement(ui.ControlAccessPage,props));return true;},onAuthenticationLost:()=>{lost++;}};
 const render=async()=>ui.React.act(async()=>root.render(ui.React.createElement(ui.ControlAccessPage,props)));
 const button=(label:string)=>{const n=allNodes(container).find(x=>x.tagName==='BUTTON'&&x.textContent===label);assert.ok(n,label);return n;};
 const click=async(label:string)=>{const n=button(label);assert.equal(n.disabled,false,label);await ui.React.act(async()=>n.dispatchEvent({type:'click',button:0}));};
 const close=async()=>{await ui.React.act(async()=>root.unmount());document.body.removeChild(container);};await render();return{container,props,calls,render,button,click,close,getBuffer:()=>buffer,lost:()=>lost};
}

test('실제 UI의 물리검산 HELD 응답은 OWNER와 HE 모두 CONTROLLER조회·후속 보호요약 명령으로 연결한다',async()=>{
 for(const role of ['OWNER','HANDOFF_ELIGIBLE']){const f=await followupFixture({role});try{
  assert.equal(f.calls.length,0);await f.click('현재 제어 조회');await settleUi(()=>f.container.textContent.includes('HELD'));await f.click('현재 제어자 요청 목록 조회');await settleUi(()=>f.container.textContent.includes('요청 1 원문 확인'));await f.click('요청 1 원문 확인');await settleUi(()=>f.container.textContent.includes('선택한 고정 요청'));
  assert.equal(f.button('미확인 요약 준비 명령 보존').disabled,false);await f.click('보호요약 준비 명령 보존');assert.equal(f.getBuffer().pending.kind,'PROTECTED_PREPARE');assert.equal(f.getBuffer().pending.command.operation,'prepareControlHandoff');assert.equal(f.getBuffer().pending.command.clientId,f.props.session.clientId);assert.equal(f.getBuffer().pending.status,'READY');assert.equal(f.calls.length,3);
 }finally{await f.close();}}
});

test('HE 역할만·미확인·다른client·VIEWER·일치하지않는응답·만료요청·폐기문맥은 후속 UI를 열지 않는다',async()=>{
 for(const options of [{role:'HANDOFF_ELIGIBLE',state:'UNVERIFIED'},{role:'HANDOFF_ELIGIBLE',state:'OTHER_CLIENT'},{role:'VIEWER'},{role:'HANDOFF_ELIGIBLE',wrongActor:true},{role:'HANDOFF_ELIGIBLE',wrongBasis:true}]){const f=await followupFixture(options);try{await f.click('현재 제어 조회');await settleUi(()=>!f.container.textContent.includes('조회·결과 확인 중입니다.'));assert.equal(f.button('현재 제어자 요청 목록 조회').disabled,true);assert.equal(f.calls.length,1);assert.equal(f.getBuffer().pending,null);}finally{await f.close();}}
 const expired=await followupFixture({role:'HANDOFF_ELIGIBLE',expired:true});try{await expired.click('현재 제어 조회');await settleUi(()=>expired.container.textContent.includes('HELD'));await expired.click('현재 제어자 요청 목록 조회');await settleUi(()=>expired.container.textContent.includes('요청 1 원문 확인'));await expired.click('요청 1 원문 확인');await settleUi(()=>expired.container.textContent.includes('선택한 고정 요청'));assert.equal(expired.button('보호요약 준비 명령 보존').disabled,true);assert.equal(expired.button('미확인 요약 준비 명령 보존').disabled,true);assert.equal(expired.getBuffer().pending,null);}finally{await expired.close();}
 const stale=await followupFixture({role:'HANDOFF_ELIGIBLE'});try{await stale.click('현재 제어 조회');await settleUi(()=>stale.container.textContent.includes('HELD'));const original=stale.getBuffer();original.pending={bindingId:'99999999-9999-4999-8999-000000000091',status:'UNKNOWN',command:{schemaVersion:1,operation:'prepareControlHandoff',commandId:'99999999-9999-4999-8999-000000000092',projectId:stale.props.projectId,clientId:stale.props.session.clientId,payload:{requestRef:{id:fixedIds.project,version:1,contentHash:'a'.repeat(64)}}}};stale.props.session={...stale.props.session};await stale.render();assert.equal(stale.button('현재 제어자 요청 목록 조회').disabled,true);assert.equal(stale.getBuffer(),original);assert.equal(stale.getBuffer().pending.status,'UNKNOWN');assert.equal(stale.calls.length,1);assert.equal(stale.lost(),0);}finally{await stale.close();}
});

for(const transition of ['같은 문맥','session','csrf','transport'] as const){
 test('보존 결과 확인은 '+transition+'의 조회 소유권만 유지하며 이전 제어·요약을 되살리지 않는다',async()=>{
  const facts=await import('../FN15/control-handoff-summary-fixture.ts'),{createControlAcceptanceChain}=await import('../../../apps/server/modules/control-handoff/control-grant.ts');
  const wire=await protectedDisplayWire(),request=facts.requestBundle().request;
  const command={schemaVersion:1 as const,operation:'acceptControl' as const,commandId:'99999999-9999-4999-8999-000000000092',projectId:facts.projectId,clientId:facts.requesterClient,payload:{requestRef:request.requestRef,summaryVersion:1,reason:'원 수락 이유'}};
  const result=createControlAcceptanceChain({projectId:facts.projectId,command,requestRef:request.requestRef,summaryRef:wire.summary.ref,before:facts.baseControl,targetActorId:facts.requester,recordedAt:facts.now,ids:{acceptance:fixedIds.project,revocation:fixedIds.actor,grant:fixedIds.client,receipt:'99999999-9999-4999-8999-000000000093',audit:'99999999-9999-4999-8999-000000000094'}}).result;
  let release!:()=>void;const held=new Promise<void>(r=>{release=r;});
  const f=await followupFixture({role:'OWNER',target:true,state:'OTHER_CLIENT',protectedRead:path=>Response.json(path.includes('/head?')?wire.head:wire.summary),acceptanceRead:async()=>{await held;return Response.json(result);}});
  try{
   await f.click('현재 제어 조회');await settleUi(()=>f.container.textContent.includes('OTHER_CLIENT'));
   await f.click('내 요청 목록 조회');await settleUi(()=>f.container.textContent.includes('요청 1 원문 확인'));
   await f.click('요청 1 원문 확인');await settleUi(()=>f.container.textContent.includes('선택한 고정 요청'));
   await f.click('최신 보호요약 고정 원문 조회');await settleUi(()=>f.container.textContent.includes('고정 보호요약'));
   const original=f.getBuffer();original.pending={bindingId:'99999999-9999-4999-8999-000000000091',kind:'ACCEPT',status:'UNKNOWN',command,summary:wire.summary};const bytes=JSON.stringify(original);
   if(transition==='session')f.props.session={...f.props.session};
   if(transition==='csrf')f.props.session.csrfToken='d'.repeat(43);
   if(transition==='transport'){const transport=f.props.client.transport;f.props.client.transport=(...args:Parameters<typeof fetch>)=>transport(...args);}
   await f.render();
   if(transition!=='같은 문맥')assert.doesNotMatch(f.container.textContent,/OTHER_CLIENT|고정 보호요약|선택한 고정 요청/);
   const before=f.calls.length;await f.click('같은 명령 결과 재확인');await settleUi(()=>f.calls.length>before);
   assert.match(f.calls.at(-1)!,/\/acceptances\//);assert.equal(f.calls.length,before+1);
   assert.equal(JSON.stringify(f.getBuffer()),bytes,'원 UNKNOWN 입력과 명령 보존');
   if(transition==='같은 문맥')assert.match(f.container.textContent,/OTHER_CLIENT[\s\S]*고정 보호요약/);
   else assert.doesNotMatch(f.container.textContent,/OTHER_CLIENT|고정 보호요약|선택한 고정 요청/);
   release();await settleUi(()=>f.getBuffer().pending.status==='CONFIRMED'&&!f.container.textContent.includes('조회·결과 확인 중입니다.'));
   assert.deepEqual(f.getBuffer().pending.command,command);assert.equal(f.calls.length,before+2);assert.equal(f.lost(),0);
   assert.doesNotMatch(f.container.textContent,/고정 보호요약/);assert.match(f.container.textContent,/제어 전환 결과 확인/);
  }finally{release();await f.close();}
 });
}


for(const transition of ['같은 문맥','session','csrf','transport','sessionABA','새 요약'] as const){
 test('수락 확인 체크는 '+transition+'에서 정확 조회 문맥·요약에만 귀속된다',async()=>{
  const facts=await import('../FN15/control-handoff-summary-fixture.ts'),savedNow=Date.now;Date.now=()=>Date.parse(facts.now);
  let wire=await protectedDisplayWire(true);
  const f=await followupFixture({role:'OWNER',target:true,state:'OTHER_CLIENT',protectedRead:path=>Response.json(path.includes('/head?')?wire.head:wire.summary)});
  const checkbox=()=>{const n=allNodes(f.container).find(n=>n.tagName==='INPUT'&&Object.keys(n).some(k=>k.startsWith('__reactProps')&&(n as unknown as Record<string,{type?:string}>)[k]?.type==='checkbox'));assert.ok(n);return n;};
  const confirm=async()=>{const n=checkbox(),key=Object.keys(n).find(k=>k.startsWith('__reactProps'))!;await ui.React.act(async()=>(n as unknown as Record<string,{onChange:(e:unknown)=>void}>)[key]!.onChange({target:{checked:true}}));};
  const open=async()=>{
   await f.click('현재 제어 조회');await settleUi(()=>f.container.textContent.includes('OTHER_CLIENT'));
   await f.click('내 요청 목록 조회');await settleUi(()=>f.container.textContent.includes('요청 1 원문 확인'));
   await f.click('요청 1 원문 확인');await settleUi(()=>f.container.textContent.includes('선택한 고정 요청'));
   await f.click('최신 보호요약 고정 원문 조회');await settleUi(()=>f.container.textContent.includes('보호 검산 READY'));
  };
  try{
   await open();assert.equal(checkbox().checked,false);assert.equal(f.button('인수 수락 명령 보존').disabled,true);
   await confirm();assert.equal(checkbox().checked,true);assert.equal(f.button('인수 수락 명령 보존').disabled,false);
   const original=f.getBuffer(),session=f.props.session;
   if(transition==='session'||transition==='sessionABA')f.props.session={...session};
   if(transition==='csrf')session.csrfToken='d'.repeat(43);
   if(transition==='transport'){const transport=f.props.client.transport;f.props.client.transport=(...args:Parameters<typeof fetch>)=>transport(...args);}
   if(transition==='새 요약'){
    const snapshot={...wire.summary.snapshot,summaryVersion:2},ref={...wire.summary.ref,version:2,contentHash:contentHash(canonicalJson(snapshot))};
    wire={summary:{snapshot,ref},head:{...wire.head,head:{state:'AVAILABLE',summaryRef:ref}}};
   }
   await f.render();if(transition==='sessionABA'){f.props.session=session;await f.render();}
   await open();assert.equal(f.getBuffer(),original);assert.equal(f.getBuffer().pending,null);
   assert.equal(checkbox().checked,transition==='같은 문맥','다른 문맥·요약은 새 확인 필요');
   assert.equal(f.button('인수 수락 명령 보존').disabled,transition!=='같은 문맥');
   if(transition!=='같은 문맥')await confirm();
   await f.click('인수 수락 명령 보존');const prepared=JSON.stringify(f.getBuffer());
   assert.equal(f.getBuffer().pending.kind,'ACCEPT');assert.equal(f.getBuffer().pending.status,'READY');
   assert.deepEqual(f.getBuffer().pending.command.payload.requestRef,wire.summary.snapshot.requestRef);assert.deepEqual(f.getBuffer().pending.summary.ref,wire.summary.ref);
   f.props.session={...f.props.session};await f.render();assert.equal(JSON.stringify(f.getBuffer()),prepared);
   f.getBuffer().pending.status='UNKNOWN';const unknown=JSON.stringify(f.getBuffer());await f.render();await open();
   assert.equal(JSON.stringify(f.getBuffer()),unknown);assert.equal(checkbox().disabled,true);assert.equal(f.button('인수 수락 명령 보존').disabled,true);assert.equal(f.lost(),0);
  }finally{await f.close();Date.now=savedNow;}
 });
}

const takeoverProject='11111111-1111-4111-8111-111111111111',takeoverClient='33333333-3333-4333-8333-333333333333',takeoverUser='44444444-4444-4444-8444-444444444444',nextCsrf='n'.repeat(43);
const takeoverStatus=(over:Record<string,unknown>={})=>({projectId:takeoverProject,observedAt:'2026-12-22T00:00:00.000Z',state:'AVAILABLE',reason:null,control:{generation:1,version:1},previousDevice:{label:'회사 PC',lastSeenAt:'2026-12-21T09:00:00.000Z',sessionActive:true},approvalsToRepeat:2,...over});
async function takeoverFixture(reply:(path:string,init:RequestInit)=>Response|Promise<Response>){
 const container=document.createElement('div');document.body.appendChild(container);const root=ui.createRoot(container),calls:{path:string;init:RequestInit}[]=[],sessions:any[]=[];let lost=0;
 const props:any={client:new ui.ApiClient(async(path:string,init:RequestInit)=>{calls.push({path,init});return reply(path,init);}),projectId:takeoverProject,session:{user:{id:takeoverUser,displayName:'소유자'},clientId:takeoverClient,csrfToken:'c'.repeat(43)},onSession:(value:any)=>{sessions.push(value);props.session={...props.session,csrfToken:value.csrfToken};root.render(ui.React.createElement(ui.ControlAccessPage,props));},onAuthenticationLost:()=>{lost++;}};
 await ui.React.act(async()=>root.render(ui.React.createElement(ui.ControlAccessPage,props)));
 const find=(ok:(n:any)=>boolean)=>allNodes(container).find(ok) as any;
 const props$=(n:any)=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))!];
 const check=async()=>{const n=find(x=>x.tagName==='BUTTON'&&x.textContent==='이어받기 상태 확인');assert.ok(n);await ui.React.act(async()=>n.dispatchEvent({type:'click',button:0}));};
 const password=async(value:string)=>{const n=find(x=>x.tagName==='INPUT'&&(x.getAttribute('type')??x.type)==='password');assert.ok(n);await ui.React.act(async()=>props$(n).onChange({target:{value}}));};
 const end=async()=>{const n=find(x=>x.tagName==='INPUT'&&(x.getAttribute('type')??x.type)==='checkbox'&&(x.getAttribute('name')??x.name)==='end-previous-session');assert.ok(n);await ui.React.act(async()=>props$(n).onChange({target:{checked:true}}));};
 const submitButton=()=>find(x=>x.tagName==='BUTTON'&&x.textContent==='이 기기에서 이어서 작업');
 const submit=async()=>{const n=find(x=>x.tagName==='FORM');assert.ok(n);await ui.React.act(async()=>props$(n).onSubmit({preventDefault(){}}));};
 const close=async()=>{await ui.React.act(async()=>root.unmount());document.body.removeChild(container);};
 return{container,calls,sessions,check,password,end,submit,submitButton,close,text:()=>container.textContent as string,lost:()=>lost};
}
const posted=(init:RequestInit)=>JSON.parse(String(init.body));
const reauthenticated=()=>Response.json({user:{id:takeoverUser,displayName:'소유자'},clientId:takeoverClient,csrfToken:nextCsrf,reauthUntil:new Date(Date.now()+300_000).toISOString()});
const applied=(init:RequestInit)=>{const q=posted(init);return Response.json({operationId:takeoverUser,commandId:q.commandId,projectId:takeoverProject,status:'APPLIED',targetId:takeoverUser,version:1,data:{ref:{id:takeoverUser,version:1,contentHash:'a'.repeat(64)},previousControl:{actorId:takeoverUser,clientId:takeoverUser,generation:1,version:1},nextControl:{actorId:takeoverUser,clientId:takeoverClient,generation:2,version:2},endedSessions:1},evidenceRefs:[],warnings:[],serverReceivedAt:'2026-12-22T00:00:01.000Z'});};

test('이어받기는 상태를 확인하고 비밀번호와 옛 로그인 끝내기를 거쳐 한 번만 보낸다',async()=>{
 let moved=false;const f=await takeoverFixture((path,init)=>{if(path.endsWith('/auth/reauthenticate'))return reauthenticated();if(init.method==='POST'){moved=true;return applied(init);}return Response.json(moved?takeoverStatus({state:'CURRENT',control:{generation:2,version:2},previousDevice:null,approvalsToRepeat:0}):takeoverStatus());});
 try{
  assert.equal(f.calls.length,0,'화면을 여는 것만으로 조회하지 않는다');await f.check();await settleUi(()=>f.text().includes('회사 PC'));
  assert.ok(f.text().includes('2건'));assert.ok(f.text().includes('PC 연결은 그대로 이어집니다'));assert.ok(f.text().includes('10분 안에 멈출 수 있고'));assert.ok(f.text().includes('다음 임무는 시작하지 않습니다'));assert.equal(f.submitButton().disabled,true);await f.password('test-password-value');assert.equal(f.submitButton().disabled,true,'옛 로그인 끝내기를 선택해야 한다');await f.end();assert.equal(f.submitButton().disabled,false);
  await f.submit();await settleUi(()=>f.text().includes('이제 이 기기에서 저장할 수 있습니다'));
  const posts=f.calls.filter(c=>c.init.method==='POST');assert.deepEqual(posts.map(c=>c.path),['/api/v1/auth/reauthenticate','/api/v1/projects/'+takeoverProject+'/control/takeover']);
  const sent=posted(posts[1]!.init);assert.deepEqual(Object.keys(sent).sort(),['clientId','commandId','endPreviousSession','expectedGeneration','expectedVersion','reason','schemaVersion']);assert.equal(sent.clientId,takeoverClient);assert.equal(sent.expectedGeneration,1);assert.equal(sent.endPreviousSession,true);
  assert.equal((posts[1]!.init.headers as any)['X-Anvil-CSRF'],nextCsrf,'재인증으로 바뀐 값을 쓴다');assert.equal(f.sessions.length,1);assert.equal(f.sessions[0].csrfToken,nextCsrf);
  assert.equal(JSON.stringify(sent).includes('test-password-value'),false);assert.equal(f.lost(),0);
 }finally{await f.close();}
});
test('이어받을 수 없는 이유를 보여 주고 요청 단추를 만들지 않는다',async()=>{
 for(const [reason,text] of [['CONTROL_TAKEOVER_EXECUTION_PRESENT','실행 기록이 있는 프로젝트'],['CONTROL_TAKEOVER_EXECUTION_PRESENT','이전 브라우저에서 쓰기 권한을 회수'],['CONTROL_TAKEOVER_NOT_ALLOWED','다른 사용자'],['PROJECT_ARCHIVED','보관된 프로젝트']]){const f=await takeoverFixture(()=>Response.json(takeoverStatus({state:'UNAVAILABLE',reason,previousDevice:null})));try{await f.check();await settleUi(()=>f.text().includes(text!));assert.equal(f.submitButton(),undefined);}finally{await f.close();}}
});
test('비밀번호가 틀리면 이어받기를 보내지 않고 로그인 화면으로 보내지 않는다',async()=>{
 const f=await takeoverFixture(path=>path.endsWith('/auth/reauthenticate')?Response.json({code:'AUTH_REQUIRED'},{status:401}):Response.json(takeoverStatus({previousDevice:{label:'회사 PC',lastSeenAt:null,sessionActive:false}})));
 try{await f.check();await settleUi(()=>f.text().includes('회사 PC'));await f.password('wrong-password');await f.submit();await settleUi(()=>f.text().includes('비밀번호가 맞지 않습니다'));assert.equal(f.calls.filter(c=>c.path.endsWith('/control/takeover')&&c.init.method==='POST').length,0);assert.equal(f.lost(),0);}finally{await f.close();}
});
test('응답을 받지 못하면 다시 보내지 않고 현재 상태로 결과를 확인한다',async()=>{
 let sent=0;const f=await takeoverFixture((path,init)=>{if(path.endsWith('/auth/reauthenticate'))return reauthenticated();if(init.method==='POST'){sent++;throw Error('연결 끊김');}return Response.json(sent?takeoverStatus({state:'CURRENT',control:{generation:2,version:2},previousDevice:null,approvalsToRepeat:0}):takeoverStatus({previousDevice:{label:'회사 PC',lastSeenAt:null,sessionActive:false}}));});
 try{await f.check();await settleUi(()=>f.text().includes('회사 PC'));await f.password('test-password-value');await f.submit();await settleUi(()=>f.text().includes('이제 이 기기에서 저장할 수 있습니다'));assert.equal(sent,1);}finally{await f.close();}
});
test('상태 응답 형식이 다르거나 서버에 기능이 없으면 이어받기를 열지 않는다',async()=>{
 for(const reply of [()=>Response.json({...takeoverStatus(),projectId:takeoverUser}),()=>Response.json(takeoverStatus({extra:1})),()=>Response.json({code:'STORAGE_FAILED'},{status:503})]){const f=await takeoverFixture(reply);try{await f.check();await settleUi(()=>f.text().includes('이어받기 상태를 확인하지 못했습니다'));assert.equal(f.submitButton(),undefined);}finally{await f.close();}}
});
