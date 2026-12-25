import {missionLimits,understandingSchema} from '../../../contracts/runtime/agent-mission-v1.ts';
import {agentPermissions,readPermissions,type CodexAgentProcess} from './codex-agent-process.ts';
import type {ApprovalDecision} from '../adapters/primary/codex-trial-session.ts';
import type {MissionResult,MissionRunner} from './mission-agent.ts';
import {ReadOnlyGate} from './read-only-gate.ts';
import {WorkGate} from './work-gate.ts';

const policy='이 대화는 읽기만 합니다. 파일을 바꾸거나 프로그램을 설치하거나 인터넷에 연결하지 마세요. 거절된 명령은 다른 방법으로 돌려 시도하지 말고, 확인하지 못했다고 적으세요.';
const workPolicy='작업 폴더에서 적힌 파일만 바꿀 수 있습니다. 프로그램을 설치하거나 인터넷에 연결하지 마세요. 거절된 일은 다른 방법으로 돌려 시도하지 말고, 하지 못했다고 적으세요.';
type Process=Pick<CodexAgentProcess,'session'|'threads'|'start'|'stop'|'count'>;
/** Codex에 임무 하나를 시킨다. 끝나면 어떤 경우에도 끈다. 읽기는 읽기 권한으로 새로 켜고, 파일 작업은 쓰기 권한이 켜 둔 것만 쓴다. */
export class CodexMissionRunner implements MissionRunner{
 readonly #o:{process:Process;cwd:string;/** 로그인처럼 켜기 전에 필요한 것. */ready?:()=>Promise<void>};#stopped:PromiseWithResolvers<never>|null=null;
 constructor(o:{process:Process;cwd:string;ready?:()=>Promise<void>}){this.#o=o;}
 async run(o:Parameters<MissionRunner['run']>[0]):Promise<MissionResult>{
  const {process,cwd,ready}=this.#o,until=Date.now()+o.timeoutMs,stopped=Promise.withResolvers<never>();stopped.promise.catch(()=>{});this.#stopped=stopped;await Promise.race([ready?.(),stopped.promise]);const {targets}=o,permissions=targets?agentPermissions:readPermissions;
  try{
   if(!targets)await process.start();const session=process.session;if(!session)throw Error('AGENT_NOT_STARTED');
   const {thread}=await session.call('thread/start',{cwd,approvalPolicy:'untrusted',approvalsReviewer:'user',permissions,ephemeral:true,developerInstructions:targets?workPolicy:policy},60_000);process.threads.set(thread.id,null);
   let commands=0;const left=until-Date.now();if(left<=0)throw Error('MISSION_EXPIRED');const gate=targets?new WorkGate(cwd,targets,o.approve):new ReadOnlyGate(cwd);let declined=0;const seen=(d:ApprovalDecision)=>{if(d.answer==='decline'){declined++;o.progress(commands,declined);}return d;};
   const v=await session.turn({threadId:thread.id,text:o.prompt,permissions,...(targets?{}:{outputSchema:understandingSchema}),timeoutMs:Math.min(left,o.timeoutMs),
    gate:{decide:(...a)=>{const d=gate.decide(...a);return d instanceof Promise?d.then(seen):seen(d);}},onStarted:id=>{process.threads.set(thread.id,id);o.received();},onItem:item=>{if(item?.type==='commandExecution'){commands++;o.progress(commands,declined);}}});
   if(v.status!=='completed')throw Error('AGENT_'+(v.errorCode??v.status).replace(/([a-z0-9])([A-Z])/g,'$1_$2').toUpperCase().replace(/[^A-Z0-9_]/g,'_').slice(0,60));
   const text=v.items.filter(i=>i?.type==='agentMessage').at(-1)?.text;if(typeof text!=='string'||!text.trim())throw Error('AGENT_ANSWER_EMPTY');if(Buffer.byteLength(text)>missionLimits.answerBytes)throw Error('AGENT_ANSWER_TOO_LARGE');
   // 로그인 정보가 대화에 한 번이라도 나타났으면 답을 내보내지 않는다.
   if(session.tokenSeen)throw Error('AGENT_ANSWER_WITHHELD');
   return{text,commands,declined:v.approvals.filter(a=>a.answer==='decline').length,fileChanges:v.items.filter(i=>i?.type==='fileChange'&&i.status==='completed').length};
  }finally{await process.stop();}
 }
 count(){return this.#o.process.count();}
 stop():Promise<void>{this.#stopped?.reject(Error('AGENT_STOPPED'));return this.#o.process.stop();}
}
