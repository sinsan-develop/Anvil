import assert from 'node:assert/strict';
import {waitLimit} from '../../support/wait-limit.ts';
import {test,after,before} from 'node:test';
import {build} from 'vite';
import {fileURLToPath} from 'node:url';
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
 const entry=fileURLToPath(new URL('../../../apps/web/src/features/session-detail/AgentMissionPanel.tsx',import.meta.url));
 const result:any=await build({configFile:false,envDir:false,publicDir:false,logLevel:'silent',define:{'process.env.NODE_ENV':JSON.stringify('development')},build:{write:false,minify:false,lib:{entry:'virtual:mission-draft',name:'MissionDraftMemoryTest',formats:['iife']},rolldownOptions:{output:{codeSplitting:false}}},plugins:[{name:'rework-memory-entry',resolveId(id){if(id.endsWith('virtual:mission-draft'))return '\0mission-draft';},load(id){if(id==='\0mission-draft')return `import * as React from 'react';import{createRoot}from'react-dom/client';import{AgentMissionPanel}from${JSON.stringify(entry)};import{ApiClient}from${JSON.stringify(fileURLToPath(new URL('../../../apps/web/src/api/client.ts',import.meta.url)))};export{React,createRoot,AgentMissionPanel,ApiClient};`;}}]});
 const window:any={document,HTMLElement:MemoryNode,HTMLIFrameElement:class{},Node:MemoryNode,addEventListener(){},removeEventListener(){},getComputedStyle:()=>({}),location:{protocol:'https:'}};document.defaultView=window;
 for(const[key,value]of Object.entries({window,document,HTMLElement:MemoryNode,Node:MemoryNode,IS_REACT_ACT_ENVIRONMENT:true,MessageChannel:OwnedChannel})){saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});}
 ui=new Function((Array.isArray(result)?result[0]:result).output.find((o:any)=>o.type==='chunk').code+';return MissionDraftMemoryTest;')();
});
after(()=>{for(const c of channels){c.port1.close();c.port2.close();}for(const[k,v]of saved)if(v)Object.defineProperty(globalThis,k,v);else Reflect.deleteProperty(globalThis,k);});

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,h='a'.repeat(64),ref=(n:number)=>({id:id(n),version:1,contentHash:h}),pid=id(1),at='2026-12-25T00:00:00.000Z',session={user:{id:id(2)},clientId:id(3),csrfToken:'x'.repeat(43)};
const base={stopRequested:false,decisions:[],assignmentRef:ref(4),contextBundleRef:null,previousRef:null,prompt:'임무',requestedAt:at,expiresAt:'2026-12-25T00:30:00.000Z',progress:'결과 제출됨',open:false,understanding:null,review:null,calls:null,run:null,changed:null,takeover:null,auto:false};
const answered=(n:number)=>({sequence:2,eventId:id(n+500),kind:'ANSWERED',at,payload:{text:'답',commands:0,declined:0,fileChanges:0}});
const work=(n:number,output:string,exitCode:number|null=1,more:object={})=>({...base,mode:'WORK',targets:['a.ts'],checks:['npm test'],ref:ref(n),answer:'답',calls:50,events:[{sequence:1,eventId:id(n+400),kind:'EVIDENCE',at,payload:{files:[{path:'a.ts',before:h,after:h}],checks:[{command:'npm test',exitCode,output,startedAt:at,finishedAt:at,outputHash:h}],commit:null,agent:{version:'0.172.0',model:'m'}}},answered(n)],...more});
const nodes=(n:MemoryNode):MemoryNode[]=>[n,...n.childNodes.flatMap(nodes)];
async function settle(check:()=>boolean){for(const within=waitLimit();within();){if(check())return;await ui.React.act(async()=>{await new Promise<void>(r=>setImmediate(r));});}assert.fail('React 유한 정착 실패');}
async function open(items:any[],post:(body:any)=>Response|Promise<Response>=()=>{throw Error('SYNTHETIC_LOST');},changes:(mission:string)=>any=()=>{throw Error('SYNTHETIC_LOST');},/** 검수 초안. null이면 읽지 못한다 */drafts:readonly any[]|null=[],pcBusy=false){
 const state={items,busy:pcBusy,fail:false,drafts,reads:0,sent:[] as any[],opened:[] as string[]},container=document.createElement('div');document.body.appendChild(container);const root=ui.createRoot(container);
 const transport=async(url:string,init?:RequestInit)=>{if(init?.method==='POST'){const body=JSON.parse(String(init.body));state.sent.push(body);return post(body);}if(String(url).includes('/agent-missions/changes')){const mission=new URL(String(url),'https://x').searchParams.get('missionId')!;state.opened.push(mission);return Response.json({projectId:pid,missionId:mission,observedAt:at,...changes(mission)});}if(String(url).includes('/agent-missions/drafts'))return state.drafts?Response.json({projectId:pid,assignmentId:id(4),items:state.drafts,observedAt:at}):Response.json({code:'X'},{status:500});if(String(url).includes('/agent-missions')){state.reads++;if(state.fail)return Response.json({code:'X'},{status:500});return Response.json({projectId:pid,assignmentId:id(4),busy:state.busy,items:state.items,observedAt:at});}if(String(url).endsWith('/agent-runs'))return Response.json({projectId:pid,run:null,ready:[],observedAt:at});return Response.json({id:pid,participation:'OWNER',controlState:{actorId:id(2),clientId:id(3),generation:1,status:'HELD'}});};
 await ui.React.act(async()=>root.render(ui.React.createElement(ui.AgentMissionPanel,{client:new ui.ApiClient(transport),projectId:pid,assignmentRef:ref(4),session,onUnavailable:()=>{}})));
 const button=(name:string)=>nodes(container).find(n=>n.tagName==='BUTTON'&&n.textContent===name),area=()=>nodes(container).find(n=>n.tagName==='TEXTAREA');await settle(()=>!!button('고쳐 달라고 하기'));
 const props=(n:any)=>n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))!];
 return{state,area,button,all:()=>container.textContent as string,part:(label:string)=>nodes(container).find(n=>n.attributes.get('aria-label')===label),unfold:async(n:MemoryNode)=>{await ui.React.act(async()=>{props(n).onToggle({currentTarget:{open:true}});});},text:()=>area()?props(area()).value as string:null,click:async(name:string)=>{await ui.React.act(async()=>{props(button(name)).onClick();});},type:async(value:string)=>{const target={value};await ui.React.act(async()=>{props(area()).onChange({target,currentTarget:target});});},
  send:async()=>{const reads=state.reads;await ui.React.act(async()=>{props(nodes(container).find(n=>n.tagName==='FORM')).onSubmit({preventDefault(){}});});await settle(()=>state.reads>reads&&!nodes(container).some(n=>n.tagName==='TEXTAREA'&&props(n).disabled));},close:()=>ui.React.act(async()=>root.unmount())};
}
test('고쳐 달라고 하기를 누르면 실패한 명령과 출력이 채워지고, 누르기 전에는 아무것도 보내지 않는다',async()=>{
 const f=await open([work(5,'기대 2 실제 3')]);assert.equal(f.text(),null);await f.click('고쳐 달라고 하기');assert.match(f.text()!,/\[명령\] npm test\n\[결과\] 종료 코드 1/);assert.match(f.text()!,/기대 2 실제 3/);assert.equal(f.state.sent.length,0);await f.close();
});
test('통과한 결과와 이해 확인은 지금처럼 빈칸으로 연다',async()=>{
 for(const item of [work(5,'통과',0),work(5,'x',1,{events:[answered(5)]}),{...base,mode:'READ',targets:[],checks:[],ref:ref(5),answer:'답',events:[answered(5)]}]){const f=await open([item]);await f.click('고쳐 달라고 하기');assert.equal(f.text(),'');await f.close();}
});
test('같은 결과에서는 취소하거나 보내지 못해도 적던 글이 남고, 비우고 다시 열면 다시 채운다',async()=>{
 const f=await open([work(5,'출력')],()=>Response.json({code:'PROJECT_CONTROL_REQUIRED'},{status:409}));await f.click('고쳐 달라고 하기');await f.type('내가 적은 글');await f.click('취소');assert.equal(f.text(),null);await f.click('고쳐 달라고 하기');assert.equal(f.text(),'내가 적은 글');
 await f.send();assert.equal(f.state.sent[0].payload.reason,'내가 적은 글');assert.equal(f.text(),'내가 적은 글');await f.type(' ');await f.click('취소');await f.click('고쳐 달라고 하기');assert.match(f.text()!,/출력/);await f.close();
});
test('답을 잃은 사이 다음 결과가 나오면 칸을 닫고 이전 글을 새 결과에 쓰지 않는다',async()=>{
 const f=await open([work(5,'이전 출력')]);await f.click('고쳐 달라고 하기');await f.type('이전 결과에 적은 글');f.state.items=[work(6,'새 출력'),work(5,'이전 출력',1,{review:{decision:'REVISE',reason:'이전 결과에 적은 글',checks:null,reviewedAt:at}})];
 await f.send();assert.equal(f.state.sent.length,1);assert.equal(f.text(),null,'칸이 닫혀 있다');await f.click('고쳐 달라고 하기');assert.match(f.text()!,/새 출력/);assert.doesNotMatch(f.text()!,/이전/);await f.close();
});

/** 목록에는 내용 없이 있다는 것만 온다. */
const seen=[{sequence:1,eventId:id(300),kind:'CHANGES',at,payload:{}},answered(5)];
const diff={path:'a.ts',change:'MODIFIED',diff:'@@ -1,1 +1,1 @@\n-옛 줄\n+새 줄',omitted:null};
test('파일 작업마다 바뀐 내용을 오래된 것부터 보이고, 마지막 작업만 바로 읽고 이전 것은 펼칠 때 읽는다',async()=>{
 const f=await open([work(7,'x',1,{events:seen}),work(6,'x',1,{events:seen,review:{decision:'REVISE',reason:'고쳐',checks:null,reviewedAt:at}}),work(5,'x',1)],undefined,m=>({files:[{...diff,diff:diff.diff+m.slice(-1)}]}));
 await settle(()=>f.all().includes('새 줄7'));assert.deepEqual(f.state.opened,[id(7)]);const box=f.part('바뀐 내용')!,rows=nodes(box).filter(n=>n.tagName==='DETAILS'&&/^(?:이전|마지막) 작업/.test(n.textContent));assert.deepEqual(rows.map(n=>n.textContent.slice(0,2)),['이전','이전','마지']);assert.match(rows[0]!.textContent,/기록되지 않음/);
 await f.unfold(rows[1]!);await settle(()=>f.all().includes('새 줄6'));assert.deepEqual(f.state.opened,[id(7),id(6)]);await f.unfold(rows[1]!);assert.equal(f.state.opened.length,2);await f.close();
});
test('내용을 남기지 못한 파일은 이유를 보이고, 바뀐 파일이 없으면 없다고 적는다',async()=>{
 const of=(omitted:string,path:string)=>({path,change:'MODIFIED',diff:null,omitted});
 const f=await open([work(5,'x',1,{events:seen})],undefined,()=>({files:[of('SECRET','s'),of('NOT_TEXT','b'),of('TOO_LARGE','l'),of('INVISIBLE','e'),{path:'n',change:'ADDED',diff:'',omitted:null},{path:'z',change:'SAME',diff:null,omitted:null}]}));await settle(()=>f.all().includes('비밀번호나 키로 보이는'));
 for(const t of ['글자 파일이 아니라','너무 커서','보이지 않는 글자만','빈 파일','그대로 · z'])assert(f.all().includes(t),t);await f.close();
 const same=await open([work(5,'x',1,{events:seen})],undefined,()=>({files:[{path:'a.ts',change:'SAME',diff:null,omitted:null}]}));await settle(()=>same.all().includes('바뀐 파일이 없습니다'));await same.close();
});
test('바뀐 내용을 읽지 못하면 다시 읽을 수 있고, 형식이 다르거나 다른 작업의 답이면 보이지 않는다',async()=>{
 let n=0;const f=await open([work(5,'x',1,{events:seen})],undefined,()=>++n===1?{files:[{...diff,omitted:'SECRET'}]}:n===2?{missionId:id(9),files:[diff]}:{files:[diff]});await settle(()=>!!f.button('다시 읽기'));assert(!f.all().includes('새 줄'));await f.click('다시 읽기');await settle(()=>!!f.button('다시 읽기')&&n===2);assert(!f.all().includes('새 줄'));await f.click('다시 읽기');await settle(()=>f.all().includes('새 줄'));await f.close();
});
test('이해 확인만 있거나 아직 하는 중인 작업은 바뀐 내용을 보이지 않는다',async()=>{
 const read=await open([{...base,mode:'READ',targets:[],checks:[],ref:ref(5),answer:'답',events:[answered(5)]}]);assert.equal(read.part('바뀐 내용'),undefined);await read.close();
});

const one=(result='OK',reason='살펴봤다')=>({result,reason,evidence:'a.ts의 줄'}),checked=(more:object={})=>({task:one('FIX','실패 처리가 없다'),existing:one(),usability:one('NA','해당 없음'),settings:one('UNKNOWN','자료 없음'),access:one(),verification:one(),...more});
const drafted=(more:object={})=>({ref:ref(80),subjectRef:ref(5),requestedAt:at,stopRequested:false,progress:'결과 제출됨',open:false,failure:null,draft:checked(),answer:'{}',...more}),pass=(n=5)=>work(n,'통과',0,{events:[...work(n,'통과',0).events.slice(0,1),{sequence:2,eventId:id(301),kind:'CHANGES',at,payload:{}},{...answered(n),sequence:3}]}),files=()=>({files:[diff]});
const disabled=(f:any,name:string)=>!!f.button(name)?.disabled;
test('검수 초안이 없거나, 하는 중이거나, 실패했거나, 지적이 있어도 합격과 고쳐 달라고 하기는 그대로 누를 수 있다',async()=>{
 for(const [draft,seen] of [[[],'검수 초안 받기'],[[drafted({open:true,progress:'실행 중',draft:null,answer:null})],'초안을 만드는 중'],[[drafted({progress:'끝내지 못함',failure:'DRAFT_FILES_CHANGED',draft:null,answer:null})],'파일이 바뀌어'],[[drafted()],'실패 처리가 없다'],[[drafted({draft:null,answer:'그냥 글'})],'정해진 형식이 아닌'],[null,'검수 초안을 불러오지 못했습니다']] as const){
  const f=await open([pass()],undefined,files,draft);await settle(()=>f.all().includes(seen));assert(!disabled(f,'합격'),seen);assert(!disabled(f,'고쳐 달라고 하기'),seen);await f.close();
 }
});
test('검수 초안은 같은 Codex의 새 세션이 만들었다고 밝히고, 항목마다 결과와 이유를 보인다',async()=>{
 const f=await open([pass()],undefined,files,[drafted()]);await settle(()=>!!f.part('검수 초안'));const t=f.part('검수 초안')!.textContent;for(const part of ['같은 Codex의 새 세션','맡긴 일','고칠 점 있음','실패 처리가 없다','a.ts의 줄','확인 못 함','해당 없음'])assert(t.includes(part),part);await f.close();
 const other=await open([pass()],undefined,files,[drafted({subjectRef:ref(6)})]);await settle(()=>!!other.button('검수 초안 받기'));assert(!other.all().includes('실패 처리가 없다'),'다른 작업의 초안은 보이지 않는다');await other.close();
});
test('초안 받기는 누를 때만 보내고, 적던 고칠 점을 지우지 않는다',async()=>{
 const f=await open([pass()],body=>Response.json({commandId:body.commandId,projectId:pid,status:'APPLIED',data:{ref:ref(80)}}),files,[]);await f.click('고쳐 달라고 하기');await f.type('내가 적은 글');assert.equal(f.state.sent.length,0);await f.click('검수 초안 받기');await settle(()=>f.state.sent.length===1);
 assert.deepEqual([f.state.sent[0].operation,f.state.sent[0].payload],['requestAgentMission',{assignmentRef:ref(4),subjectRef:ref(5)}]);assert.equal(f.text(),'내가 적은 글');await f.close();
});
test('고칠 점에 넣기는 누를 때만 지적을 쓰던 글 뒤에 붙이고, 두 번 붙이지 않는다',async()=>{
 const f=await open([pass()],undefined,files,[drafted()]);await settle(()=>!!f.button('고칠 점에 넣기'));await f.click('고쳐 달라고 하기');assert.equal(f.text(),'');await f.type('내가 적은 글');await f.click('고칠 점에 넣기');assert.equal(f.text(),'내가 적은 글\n\n검수 초안의 지적:\n- 맡긴 일: 실패 처리가 없다 (a.ts의 줄)');assert(disabled(f,'고칠 점에 넣기'));assert.equal(f.state.sent.length,0);await f.close();
 const closed=await open([pass()],undefined,files,[drafted()]);await settle(()=>!!closed.button('고칠 점에 넣기'));await closed.click('고칠 점에 넣기');assert.equal(closed.text(),'검수 초안의 지적:\n- 맡긴 일: 실패 처리가 없다 (a.ts의 줄)');await closed.close();
});
test('합쳐 5,000자를 넘으면 붙이지 않고 알리며, 지적이 없으면 단추도 없다',async()=>{
 const f=await open([pass()],undefined,files,[drafted()]);await settle(()=>!!f.button('고칠 점에 넣기'));await f.click('고쳐 달라고 하기');await f.type('가'.repeat(4990));await f.click('고칠 점에 넣기');assert.equal(f.text(),'가'.repeat(4990));assert(f.all().includes('5,000자를 넘어'));await f.close();
 const none=await open([pass()],undefined,files,[drafted({draft:checked({task:one()})})]);await settle(()=>!!none.part('검수 초안'));assert.equal(none.button('고칠 점에 넣기'),undefined);await none.close();
});
test('만드는 중에는 중지할 수 있고, 바뀐 내용의 기록이 없는 작업에서는 받을 수 없는 이유를 보인다',async()=>{
 const f=await open([pass()],body=>Response.json({commandId:body.commandId,projectId:pid,status:'APPLIED',data:{ref:ref(80)}}),files,[drafted({open:true,progress:'실행 중',draft:null,answer:null})]);await settle(()=>!!f.button('초안 중지'));assert.equal(f.button('검수 초안 받기'),undefined);await f.click('초안 중지');await settle(()=>f.state.sent.length===1);assert.deepEqual([f.state.sent[0].operation,f.state.sent[0].payload],['stopAgentMission',{missionRef:ref(80)}]);await f.close();
 const old=await open([work(5,'통과',0)],undefined,files,[]);await settle(()=>!!old.button('검수 초안 받기'));assert(disabled(old,'검수 초안 받기'));assert(old.all().includes('새로 설치'));await old.close();
});
test('이해 확인에는 검수 초안이 없다',async()=>{
 const read=await open([{...base,mode:'READ',targets:[],checks:[],ref:ref(5),answer:'답',events:[answered(5)]}],undefined,files,[]);assert.equal(read.part('검수 초안'),undefined);await read.close();
});
const making=()=>drafted({open:true,progress:'실행 중',draft:null,answer:null}),later=async(t:any,f:any,ms:number)=>{await ui.React.act(async()=>{t.mock.timers.tick(ms);});};
test('초안을 만드는 중에 읽기가 한 번 실패해도 다시 읽어 초안을 보인다',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=await open([pass()],undefined,files,[making()]);f.state.busy=true;await settle(()=>f.all().includes('초안을 만드는 중'));f.state.fail=true;const n=f.state.reads;await later(t,f,3000);await settle(()=>f.state.reads>n&&f.all().includes('처리하지 못했습니다'));
 f.state.fail=false;f.state.busy=false;f.state.drafts=[drafted()];await later(t,f,10_000);await settle(()=>f.all().includes('실패 처리가 없다'));await f.close();
});
test('PC가 다른 일을 하는 동안 다시 읽어, 끝나면 초안을 받을 수 있다',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=await open([pass()],undefined,files,[],true);await settle(()=>f.all().includes('PC가 다른 일을 하고 있습니다'));assert(disabled(f,'검수 초안 받기'));f.state.busy=false;await later(t,f,3000);await settle(()=>!disabled(f,'검수 초안 받기'));await f.close();
});
test('응답을 잃었지만 만들어진 초안이 끝난 뒤 다시 받으면 새 요청을 보낸다',async()=>{
 const f=await open([pass()],undefined,files,[]);f.state.drafts=[drafted({progress:'끝내지 못함',failure:'AGENT_TIME_LIMIT',draft:null,answer:null})];await f.click('검수 초안 받기');await settle(()=>!!f.button('검수 초안 다시 받기')&&!disabled(f,'검수 초안 다시 받기'));await f.click('검수 초안 다시 받기');await settle(()=>f.state.sent.length===2);assert.notEqual(f.state.sent[0].commandId,f.state.sent[1].commandId);await f.close();
});
test('초안을 요청한 바로 뒤의 읽기가 실패해도 다시 읽어 진행 상황을 보인다',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=await open([pass()],body=>Response.json({commandId:body.commandId,projectId:pid,status:'APPLIED',data:{ref:ref(80)}}),files,[]);await settle(()=>!!f.button('검수 초안 받기')&&!disabled(f,'검수 초안 받기'));f.state.drafts=[making()];f.state.busy=true;f.state.fail=true;const n=f.state.reads;await f.click('검수 초안 받기');await settle(()=>f.state.reads>n&&f.all().includes('처리하지 못했습니다'));
 f.state.fail=false;await later(t,f,10_000);await settle(()=>f.all().includes('초안을 만드는 중'));assert(!f.all().includes('처리하지 못했습니다'),'다시 읽었으면 실패 안내를 지운다');await f.close();
});
test('누른 일이 거절된 이유는 그 뒤의 읽기가 실패하거나 성공해도 남는다',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=await open([pass()],()=>Response.json({code:'SYNTHETIC_REFUSED',message:'거절',requestId:'r'},{status:409}),files,[]);await settle(()=>!!f.button('검수 초안 받기')&&!disabled(f,'검수 초안 받기'));f.state.fail=true;const n=f.state.reads;await f.click('검수 초안 받기');await settle(()=>f.state.reads>n&&f.all().includes('SYNTHETIC_REFUSED'));
 f.state.fail=false;const m=f.state.reads;await later(t,f,10_000);await settle(()=>f.state.reads>m);assert(f.all().includes('SYNTHETIC_REFUSED'));await f.close();
});
