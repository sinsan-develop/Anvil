import {draftSchema,missionLimits,understandingSchema,type WorkBaseline,type WorkEvidence} from '../../../contracts/runtime/agent-mission-v1.ts';
import {agentPermissions,readPermissions,type CodexAgentProcess} from './codex-agent-process.ts';
import type {ApprovalDecision} from '../adapters/primary/codex-trial-session.ts';
import {checksPassed,type MissionResult,type MissionRunner} from './mission-agent.ts';
import {ReadOnlyGate} from './read-only-gate.ts';
import {targetContents,withoutSecrets,workChangesOf,type TargetContent} from './work-changes.ts';
import {checkRunner,gitCommit,targetHashes} from './work-evidence.ts';
import {WorkGate} from './work-gate.ts';

const policy='이 대화는 읽기만 합니다. 파일을 바꾸거나 프로그램을 설치하거나 인터넷에 연결하지 마세요. 거절된 명령은 다른 방법으로 돌려 시도하지 말고, 확인하지 못했다고 적으세요.';
const workPolicy='작업 폴더에서 적힌 파일만 바꿀 수 있습니다. 프로그램을 설치하거나 인터넷에 연결하지 마세요. 거절된 일은 다른 방법으로 돌려 시도하지 말고, 하지 못했다고 적으세요.';
type Process=Pick<CodexAgentProcess,'session'|'threads'|'start'|'stop'|'count'>;
/** Codex에 임무 하나를 시킨다. 끝나면 끈다. 이어질 파일 작업이 있고 확인까지 통과했을 때만 켜 둔다. 읽기는 읽기 권한으로 새로 켜고, 파일 작업은 쓰기 권한이 켜 둔 것만 쓴다. */
export class CodexMissionRunner implements MissionRunner{
 readonly #o:{process:Process;cwd:string;/** Codex 버전 */version?:string;/** 로그인처럼 켜기 전에 필요한 것. */ready?:()=>Promise<void>};#stopped:PromiseWithResolvers<never>|null=null;#checks:ReturnType<typeof checkRunner>|null=null;
 constructor(o:{process:Process;cwd:string;version?:string;ready?:()=>Promise<void>}){this.#o=o;}
 async run(o:Parameters<MissionRunner['run']>[0]):Promise<MissionResult>{
  const {process,cwd,ready}=this.#o,until=Date.now()+o.timeoutMs,stopped=Promise.withResolvers<never>();stopped.promise.catch(()=>{});this.#stopped=stopped;await this.#unchanged(o.expected);await Promise.race([ready?.(),stopped.promise]);const {targets}=o,permissions=targets?agentPermissions:readPermissions;
  let kept=false,before:{files:TargetContent[];commit:string|null}|null=null;const {session:used}=process;
  try{
   if(!targets)await process.start();const session=process.session;if(!session)throw Error('AGENT_NOT_STARTED');
   before=targets?await this.#seen(targets):null;const watched=targets??o.watch??[],now=before?.files.map(f=>f.hash)??(watched.length?await targetHashes(cwd,watched):[]);if(watched.length)o.baseline(watched.map((path,n)=>({path,hash:now[n]!})));
   const {thread,model}=await session.call('thread/start',{cwd,approvalPolicy:'untrusted',approvalsReviewer:'user',permissions,ephemeral:true,developerInstructions:targets?workPolicy:policy},60_000);process.threads.set(thread.id,null);
   let commands=0;const left=until-Date.now();if(left<=0)throw Error('MISSION_EXPIRED');const gate=targets?new WorkGate(cwd,targets,o.approve,o.auto?o.checks:null):new ReadOnlyGate(cwd);let declined=0;const seen=(d:ApprovalDecision)=>{if(d.answer==='decline'){declined++;o.progress(commands,declined);}return d;};
   const over=Promise.withResolvers<never>();over.promise.catch(()=>{});
   const turn=session.turn({threadId:thread.id,text:o.prompt,permissions,...(targets?{}:{outputSchema:o.expected?draftSchema:understandingSchema}),timeoutMs:Math.min(left,o.timeoutMs),
    gate:{decide:(...a)=>{const d=gate.decide(...a);return d instanceof Promise?d.then(seen):seen(d);}},onStarted:id=>{process.threads.set(thread.id,id);o.received();},onItem:item=>{if(item?.type==='commandExecution'){commands++;o.progress(commands,declined);if(o.calls!==null&&commands>o.calls)over.reject(Error('AGENT_CALL_LIMIT'));}}});turn.catch(()=>{});const v=await Promise.race([turn,over.promise]);
   if(v.status!=='completed')throw Error('AGENT_'+(v.errorCode??v.status).replace(/([a-z0-9])([A-Z])/g,'$1_$2').toUpperCase().replace(/[^A-Z0-9_]/g,'_').slice(0,60));
   const text=v.items.filter(i=>i?.type==='agentMessage').at(-1)?.text;if(typeof text!=='string'||!text.trim())throw Error('AGENT_ANSWER_EMPTY');if(Buffer.byteLength(text)>missionLimits.answerBytes)throw Error('AGENT_ANSWER_TOO_LARGE');
   await this.#unchanged(o.expected);const evidence=before&&await this.#evidence(session,targets!,o.checks,before,model,until);
   // 로그인 정보가 대화에 한 번이라도 나타났으면 답을 내보내지 않는다.
   if(session.tokenSeen)throw Error('AGENT_ANSWER_WITHHELD');kept=o.keep&&checksPassed(evidence);
   const shown=o.expected?withoutSecrets(text,(await targetContents(cwd,o.expected.map(f=>f.path))).map((f,n)=>({path:o.expected![n]!.path,text:f.text}))):text;
   return{text:shown,commands,declined:v.approvals.filter(a=>a.answer==='decline').length,/** 같은 파일을 여러 번 바꿔도 하나로 센다. */fileChanges:new Set(v.items.filter(i=>i?.type==='fileChange'&&i.status==='completed').flatMap(i=>(i.changes??[]).map((c:{path:string})=>c.path))).size,evidence};
  }finally{
   this.#checks=null;if(!kept)await process.stop();
   // 실패하거나 중지한 작업도 그때까지 바뀐 것을 남긴다. 비교하지 못해도 결과는 그대로 돌려준다.
   if(before)try{const v=workChangesOf(targets!,before.files,await targetContents(cwd,targets!),!used||used.tokenSeen);if(v)o.changes(v);}catch{}
  }
 }
 /** 검수할 파일이 작업이 끝났을 때와 같은지. 다르면 다른 내용을 검수한 초안이 된다. */
 async #unchanged(files:WorkBaseline['files']|undefined){if(!files)return;const now=await targetHashes(this.#o.cwd,files.map(f=>f.path));if(files.some((f,n)=>f.hash!==now[n]))throw Error('DRAFT_FILES_CHANGED');}
 async #seen(targets:readonly string[]){return{files:await targetContents(this.#o.cwd,targets),commit:gitCommit(this.#o.cwd)};}
 /** Agent가 끝난 뒤 PC가 직접 확인한다. 모으지 못하면 답만 보낸다. 증거가 없으면 합격은 DB가 막는다. */
 async #evidence(session:NonNullable<Process['session']>,targets:readonly string[],commands:readonly string[],before:{files:TargetContent[];commit:string|null},model:unknown,until:number):Promise<WorkEvidence|null>{
  try{
   const checks=await(this.#checks=checkRunner({session,cwd:this.#o.cwd})).run(commands,until),after=await this.#seen(targets);
   return{files:targets.map((path,n)=>({path,before:before.files[n]!.hash,after:after.files[n]!.hash})),checks,commit:before.commit===null&&after.commit===null?null:{before:before.commit,after:after.commit},agent:{version:this.#o.version??'확인 안 됨',model:typeof model==='string'&&model?model:'확인 안 됨'}};
  }catch{return null;}
 }
 count(){return this.#o.process.count();}
 async stop():Promise<void>{this.#stopped?.reject(Error('AGENT_STOPPED'));await this.#checks?.stop();await this.#o.process.stop();}
}
