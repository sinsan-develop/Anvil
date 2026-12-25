import {win32} from 'node:path';
import {Codex0161Codec} from './codec.ts';
import {requestMethods} from './schemas.ts';
import type {TrialHost,TrialHostFinal} from './codex-trial-host.ts';

/** C1 확인용 대화 처리. 승인 응답은 여기서만 만든다. 제품의 승인 연결은 C4에서 따로 만든다. */
export type ApprovalAnswer='accept'|'decline';
export type ApprovalRule={command:string;answer:ApprovalAnswer}|{file:string;answer:ApprovalAnswer};
export interface ApprovalDecision{answer:ApprovalAnswer;reason:'RULE'|'READ_ONLY'|'HUMAN'|'AUTO'|'ALREADY_USED'|'NOT_EXPECTED'}
const shell=/^(?:"[A-Za-z]:\\[^"]*\\(?:powershell|pwsh|cmd)\.exe"|[A-Za-z]:\\[^\s"]*\\(?:powershell|pwsh|cmd)\.exe)(?: -NoProfile)? (?:-Command|-c|\/c) (?:'([^']*)'|"([^"]*)"|([^'"]*))$/i;
// 한글 Windows에서는 pwsh 출력이 깨져 Codex가 UTF-8 출력으로 바꿔 다시 읽는다(2026-12-23 확인).
const readOnly=/^(?:\[Console\]::OutputEncoding = \[System\.Text\.Encoding\]::UTF8(?:\r?\n|; ))?(?:(?:Get-Content|gc|type|cat)(?: -Raw| -Encoding utf8)*(?: -(?:Literal)?Path)? ('?)(?:\.\\{1,2})?(?:notes\.md|value\.txt)\1(?: -Raw| -Encoding utf8)*|(?:Get-ChildItem|ls|dir))$/i;

export class ApprovalGate{
 readonly #work:string;readonly #rule:ApprovalRule|null;#used=false;#reads=0;
 constructor(work:string,rule:ApprovalRule|null){this.#work=work;this.#rule=rule;}
 decide(method:string,params:any,changes:readonly any[]):ApprovalDecision{
  const no=(reason:ApprovalDecision['reason']='NOT_EXPECTED'):ApprovalDecision=>({answer:'decline',reason}),rule=this.#rule;
  const once=(answer:ApprovalAnswer):ApprovalDecision=>{if(this.#used)return no('ALREADY_USED');this.#used=true;return {answer,reason:'RULE'};};
  if(method==='item/commandExecution/requestApproval'){
   if((params.kind??'command')!=='command'||params.approvalId||params.networkApprovalContext||typeof params.command!=='string'||typeof params.cwd!=='string'||win32.resolve(params.cwd).toLowerCase()!==this.#work.toLowerCase())return no();
   const wrapped=shell.exec(params.command),command=(wrapped?wrapped[1]??wrapped[2]??wrapped[3]:params.command)!.trim();
   if(rule&&'command' in rule&&command===rule.command)return once(rule.answer);
   if(readOnly.test(command)&&this.#reads<5){this.#reads++;return {answer:'accept',reason:'READ_ONLY'};}
   return no();
  }
  if(method==='item/fileChange/requestApproval'&&rule&&'file' in rule&&!params.grantRoot&&changes.length===1){
   const change=changes[0];if(change?.kind?.type==='update'&&!change.kind.move_path&&typeof change.path==='string'&&win32.resolve(this.#work,change.path).toLowerCase()===rule.file.toLowerCase())return once(rule.answer);
  }
  return no();
 }
}

/** 사람에게 물어야 하면 나중에 답할 수 있다. */
export interface TurnGate{decide(method:string,params:any,changes:readonly any[]):ApprovalDecision|Promise<ApprovalDecision>}
export interface TrialRecord{n:number;at:string;direction:'IN'|'OUT'|'ERR'|'NOTE';line:string;codec?:string}
export interface TurnOptions{threadId:string;text:string;gate:TurnGate;timeoutMs:number;sandboxPolicy?:unknown;/** 제품 지시가 쓰는 이름 붙은 권한. sandboxPolicy를 함께 넘기면 이 권한이 풀리므로 둘 중 하나만 보낸다 */permissions?:string;/** 답의 형식(JSON Schema) */outputSchema?:unknown;/** Codex가 지시를 받았을 때 */onStarted?:(turnId:string)=>void;/** 명령 같은 항목이 시작될 때 */onItem?:(item:any)=>void;/** 끝나면 중지를 보낸다 */interruptWhen?:()=>Promise<void>}
export interface TurnResult{turnId:string;status:string;errorCode:string|null;approvals:{method:string;itemId:string|null;command:string|null;answer:ApprovalAnswer;reason:string}[];items:any[];unfinished:string[];message:string;interruptedAt:number|null}
interface Active{started:Map<string,any>;completed:Map<string,any>;approvals:TurnResult['approvals'];gate:TurnGate;onItem?:(item:any)=>void;done:PromiseWithResolvers<any>}

export class TrialSession{
 readonly #host:TrialHost;readonly #record:(value:TrialRecord)=>void;readonly #token:string|undefined;
 readonly #codec=new Codex0161Codec({maxFrameBytes:2097152,maxPending:64},undefined,'0.172.0');
 readonly #pending=new Map<number,PromiseWithResolvers<any>&{method:string;codec:boolean}>();readonly #gone:Promise<never>;
 #n=0;#id=0;#active:Active|null=null;tokenSeen=false;
 constructor(o:{start:(onLine:(line:string)=>void,onError:(line:string)=>void)=>TrialHost;record:(value:TrialRecord)=>void;token?:string}){
  this.#record=o.record;this.#token=o.token;
  this.#host=o.start(line=>this.#receive(line),line=>this.#note('ERR',line));
  const closed=():never=>{throw Error('TRIAL_CONNECTION_CLOSED');};this.#gone=this.#host.closed.then(closed,closed);this.#gone.catch(()=>{});
 }
 #note(direction:TrialRecord['direction'],line:string,codec?:string):void{
  if(this.#token&&line.includes(this.#token)){this.tokenSeen=true;line=line.replaceAll(this.#token,'[가림]');}
  this.#record({n:++this.#n,at:new Date().toISOString(),direction,line,...(codec?{codec}:{})});
 }
 #send(value:Record<string,unknown>):void{this.#note('OUT',JSON.stringify(value));this.#host.write(value);}
 #receive(line:string):void{
  let m:any;try{m=JSON.parse(line);}catch{this.#note('IN',line,'NOT_JSON');return;}
  if(!m||typeof m!=='object'){this.#note('IN',line,'NOT_OBJECT');return;}
  const pending=m.method===undefined?this.#pending.get(m.id):undefined;
  // 제품 codec이 실제 메시지를 읽을 수 있는지 함께 기록한다. codec이 모르는 요청의 응답은 넣지 않는다.
  const facts=pending&&!pending.codec?[]:this.#codec.push(Buffer.from(line+'\n'));
  this.#note('IN',line,facts.map(f=>f.kind+(f.code?':'+f.code:'')).join(',')||'SKIPPED');
  if(m.method===undefined){
   if(!pending)return;this.#pending.delete(m.id);
   if(m.error)pending.reject(Error(`TRIAL_RPC_ERROR ${pending.method} ${m.error.code}`));else pending.resolve(m.result);
   return;
  }
  const a=this.#active,p=m.params??{};
  if(m.id!==undefined){
   if(!/^item\/(commandExecution|fileChange)\/requestApproval$/.test(m.method)){this.#send({id:m.id,error:{code:-32601,message:'not supported'}});return;}
   const decision:ApprovalDecision|Promise<ApprovalDecision>=a?a.gate.decide(m.method,p,a.started.get(p.itemId)?.changes??[]):{answer:'decline',reason:'NOT_EXPECTED'};
   const answer=(d:ApprovalDecision)=>{a?.approvals.push({method:m.method,itemId:p.itemId??null,command:p.command??null,...d});this.#send({id:m.id,result:{decision:d.answer}});};
   // 기다리는 사이에 지시가 끝났거나 연결이 닫혔으면 답하지 않는다.
   if(decision instanceof Promise)void decision.catch(():ApprovalDecision=>({answer:'decline',reason:'NOT_EXPECTED'})).then(d=>{if(this.#active===a)answer(d);}).catch(()=>{});else answer(decision);return;
  }
  if(!a)return;
  if(m.method==='item/started'){a.started.set(p.item?.id,p.item);a.onItem?.(p.item);}
  else if(m.method==='item/completed')a.completed.set(p.item?.id,p.item);
  else if(m.method==='turn/completed')a.done.resolve(p.turn);
 }
 async #within<T>(promise:Promise<T>,ms:number,name:string):Promise<T>{
  let timer:NodeJS.Timeout|undefined;
  try{return await Promise.race([promise,this.#gone,new Promise<never>((_,fail)=>{timer=setTimeout(()=>fail(Error('TRIAL_TIMEOUT '+name)),ms);})]);}finally{clearTimeout(timer);}
 }
 /** 실험 기능은 중지 뒤 남은 명령을 끝낼 때만 켠다. */
 async open(o:{experimentalApi?:boolean}={}):Promise<any>{
  await this.#host.ready;
  const result=await this.call('initialize',{clientInfo:{name:'Anvil',title:'Anvil',version:'0.1.0'},...(o.experimentalApi?{capabilities:{experimentalApi:true}}:{})},30_000);
  this.#codec.encodeInitialized();this.#send({method:'initialized'});return result;
 }
 async call(method:string,params:unknown,timeoutMs:number):Promise<any>{
  const id=++this.#id,known=(requestMethods as readonly string[]).includes(method);let codec=false;
  if(known){const encoded=this.#codec.encodeRequest(method,id,params);codec=encoded.kind==='ENCODED';if(encoded.kind==='REJECTED'){if(encoded.code==='SCHEMA_INVALID')throw Error('TRIAL_REQUEST_INVALID '+method);this.#note('NOTE','CODEC_REJECTED '+method+' '+encoded.code);}}
  const waiting=Object.assign(Promise.withResolvers<any>(),{method,codec});waiting.promise.catch(()=>{});this.#pending.set(id,waiting);
  this.#send({id,method,params});return this.#within(waiting.promise,timeoutMs,method);
 }
 async turn(o:TurnOptions):Promise<TurnResult>{
  if(this.#active)throw Error('TRIAL_TURN_ACTIVE');if(o.permissions!==undefined&&o.sandboxPolicy!==undefined)throw Error('TRIAL_REQUEST_INVALID turn/start');
  const a:Active={started:new Map(),completed:new Map(),approvals:[],gate:o.gate,...(o.onItem?{onItem:o.onItem}:{}),done:Promise.withResolvers<any>()};this.#active=a;let interruptedAt:number|null=null;
  try{
   const {turn:first}=await this.call('turn/start',{threadId:o.threadId,input:[{type:'text',text:o.text}],effort:'low',approvalPolicy:'untrusted',approvalsReviewer:'user',...(o.permissions!==undefined?{permissions:o.permissions}:{sandboxPolicy:o.sandboxPolicy??{type:'readOnly',networkAccess:false}}),...(o.outputSchema===undefined?{}:{outputSchema:o.outputSchema})},60_000);o.onStarted?.(first.id);
   const finished=this.#within(a.done.promise,o.timeoutMs,'turn');finished.catch(()=>{});
   if(o.interruptWhen){
    // 신호가 오기 전에 지시가 끝나면 중지를 보내지 않는다.
    const signalled=await Promise.race([o.interruptWhen().then(()=>true),finished.then(()=>false)]);
    if(signalled){interruptedAt=Date.now();await this.call('turn/interrupt',{threadId:o.threadId,turnId:first.id},60_000);}
   }
   const last=await finished,items=[...a.completed.values()],info=last.error?.codexErrorInfo;
   return {turnId:last.id,status:last.status,errorCode:last.error?(typeof info==='string'?info:info?Object.keys(info)[0]!:'unknown'):null,approvals:a.approvals,items,unfinished:[...a.started.keys()].filter(id=>!a.completed.has(id)),message:items.filter(v=>v?.type==='agentMessage').map(v=>v.text).join('\n'),interruptedAt};
  }finally{this.#active=null;}
 }
 probe(){return this.#host.probe();}
 stop():void{this.#host.stop();}
 /** 입력을 닫고 스스로 끝나기를 10초 기다린다. 안 끝나면 묶음 전체를 끝낸다. */
 async close():Promise<TrialHostFinal>{
  this.#host.end();const timer=setTimeout(()=>this.#host.stop(),10_000);
  try{return await this.#host.closed;}finally{clearTimeout(timer);}
 }
}

/** `--strict-config`라서 모르는 설정이 있으면 Codex가 시작하지 않는다. */
export function codexTrialArguments(withChatGpt:boolean):string[]{
 const provider='model_providers.openai_chatgpt_plan.';
 const settings=[
  'cli_auth_credentials_store="ephemeral"','analytics.enabled=false','otel.exporter="none"','otel.trace_exporter="none"','otel.metrics_exporter="none"','check_for_update_on_startup=false',
  'web_search="disabled"','approvals_reviewer="user"',
  // 관리자 권한·별도 Windows 계정·방화벽 변경이 필요 없는 격리. 지원하지 않는 PC면 실패하고 다른 방식으로 넘어가지 않는다.
  'windows.sandbox="mxc"','allow_login_shell=false','features.multi_agent=false','features.apps=false','features.hooks=false','features.memories=false','features.plugins=false',
  // Codex 기본값은 이름에 TOKEN이 든 환경변수도 하위 명령에 넘긴다. 반드시 막는다.
  'shell_environment_policy.inherit="core"','shell_environment_policy.ignore_default_excludes=false','shell_environment_policy.exclude=["ACCESS_TOKEN"]',
  ...(withChatGpt?['model_provider="openai_chatgpt_plan"',provider+'name="ChatGPT plan"',provider+'base_url="https://api.openai.com/v1"',provider+'env_key="ACCESS_TOKEN"',provider+'wire_api="responses"',provider+'requires_openai_auth=false',provider+'supports_websockets=false']:[])
 ];
 return [...settings.flatMap(v=>['-c',v]),'app-server','--listen','stdio://','--strict-config'];
}
