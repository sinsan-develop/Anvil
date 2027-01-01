import {randomUUID} from 'node:crypto';
import {closeSync,existsSync,fsyncSync,mkdirSync,openSync,readFileSync,renameSync,rmSync,writeSync} from 'node:fs';
import {join} from 'node:path';
import {missionEnds,missionLimits,readApprovalRequest,readMissionEvent,type ApprovalRequest,type ApprovalVerdict,type WorkBaseline,type WorkChanges,type WorkEvidence,type MissionBody,type MissionEvent,type MissionReply,type MissionSnapshot} from '../../../contracts/runtime/agent-mission-v1.ts';
import {canonicalJson} from '../../../contracts/canonical.ts';
import type {RuntimeRefV1} from '../../../contracts/runtime/validation-v1.ts';
import type {WriterIdentity} from './writer-agent.ts';

export interface MissionResult{text:string;commands:number;declined:number;fileChanges:number;/** 파일 작업에서 PC가 직접 모은 것. 읽기 임무거나 모으지 못했으면 null */evidence:WorkEvidence|null}
/** Agent를 켜서 임무 하나를 시키고 끈다. received는 Agent가 지시를 받았을 때, progress는 명령 수가 바뀔 때 부른다. approve는 사람이 정할 때까지 기다린다. */
export interface MissionRunner{run(o:{prompt:string;/** 바꿔도 되는 파일. 읽기 임무면 null */targets:readonly string[]|null;/** 바꾸지는 않고 지금 해시만 볼 파일 */watch?:readonly string[];/** 검수 초안만. 시작 전과 답을 받은 뒤에 이 해시와 같아야 한다 */expected?:WorkBaseline['files'];/** 끝난 뒤 실행할 확인 명령 */checks:readonly string[];/** 더 실행할 수 있는 명령 수. 이해 확인이면 null */calls:number|null;/** 적힌 파일의 변경과 확인 명령을 묻지 않는다 */auto:boolean;/** 확인까지 통과하면 다음 임무를 위해 켜 둔다 */keep:boolean;/** 시작할 때의 파일 */baseline:(files:WorkBaseline['files'])=>void;/** 파일 작업이 어떻게 끝나든 끝난 뒤의 바뀐 내용. 비교하지 못하면 부르지 않는다 */changes:(v:WorkChanges)=>void;approve:(request:ApprovalRequest)=>Promise<ApprovalVerdict>;timeoutMs:number;received:()=>void;progress:(commands:number,declined:number)=>void}):Promise<MissionResult>;stop():Promise<void>;/** 남은 프로세스 수. 셀 수 없으면 null */count():Promise<number|null>}
/** 확인 명령이 모두 0으로 끝났다. 서버가 다음 임무로 넘어가는 기준과 같다. */
export const checksPassed=(evidence:WorkEvidence|null)=>!!evidence?.checks.length&&evidence.checks.every(c=>c.exitCode===0);
export interface MissionServer{exchange(body:MissionBody):Promise<MissionReply>}
type Payload={[K in MissionEvent['kind']]:Extract<MissionEvent,{kind:K}>['payload']};

/** 서버가 받았다고 할 때까지 이 PC에 남기는 기록. 뒤에 붙이기만 하고, 쓰다 만 마지막 줄은 버린다. */
class Journal{
 readonly ref:RuntimeRefV1;readonly events:MissionEvent[]=[];/** Agent를 켜기 시작했다. 이 뒤에 꺼지면 결과를 알 수 없다. */started=false;readonly known:boolean;readonly #path:string;
 constructor(directory:string,ref:RuntimeRefV1){
  this.ref=ref;this.#path=join(directory,ref.id+'.jsonl');this.known=existsSync(this.#path);if(!this.known){this.#append({ref});return;}
  const lines=readFileSync(this.#path,'utf8').split('\n'),whole:string[]=[];
  for(const [n,line] of lines.entries()){
   if(!line)continue;let v:any;try{v=JSON.parse(line);}catch{if(n===lines.length-1)break;throw Error('MISSION_JOURNAL_INVALID');}
   if(!whole.length){if(canonicalJson(v.ref)!==canonicalJson(ref))throw Error('MISSION_JOURNAL_INVALID');}else if(v.started===true)this.started=true;else{const e=readMissionEvent(v);if(e.sequence!==this.events.length+1)throw Error('MISSION_JOURNAL_INVALID');this.events.push(e);}
   whole.push(line);
  }
  if(!whole.length)whole.push(JSON.stringify({ref}));
  this.#write(this.#path+'.new','w',whole.join('\n')+'\n');renameSync(this.#path+'.new',this.#path);
 }
 #write(path:string,flag:string,text:string){const fd=openSync(path,flag);try{writeSync(fd,text);fsyncSync(fd);}finally{closeSync(fd);}}
 #append(v:unknown){this.#write(this.#path,'a',JSON.stringify(v)+'\n');}
 start(){this.#append({started:true});this.started=true;}
 add<K extends MissionEvent['kind']>(kind:K,payload:Payload[K]){const event=readMissionEvent({sequence:this.events.length+1,eventId:randomUUID(),kind,at:new Date().toISOString(),payload});this.#append(event);this.events.push(event);}
 get ended(){return missionEnds(this.events.at(-1)?.kind);}
 remove(){rmSync(this.#path,{force:true});}
}
interface Current{journal:Journal;acked:number;counts:[number,number];/** 아직 적지 않은 바뀐 내용 */changes:WorkChanges|null;readonly runner:MissionRunner;readonly work:boolean;/** 사람이 정하기를 기다리는 승인 */readonly waiting:Map<string,(v:ApprovalVerdict)=>void>;stopping:boolean;/** 실행자를 켜 두고 다음 임무를 기다린다 */kept:boolean;running:Promise<void>|null;dropped:boolean}
const gone=new Set(['MISSION_EXPIRED','MISSION_NOT_FOUND']);

/** 화면에서 시킨 임무를 받아 한 번만 실행하고, 본 것만 순서대로 보고한다. 파일 작업은 쓰기 권한이 켜 둔 실행자로만 한다. */
export interface MissionAgentOptions{identity:WriterIdentity;directory:string;server:MissionServer;/** 읽기 임무용 */runner:MissionRunner;/** 파일 작업용 */writer:MissionRunner;/** 쓰기 권한 기한이 지나 실행자를 멈췄는지 */leaseEnded?:()=>boolean;notify:(message:string)=>void}
export class MissionAgent{
 readonly #o:MissionAgentOptions;#current:Current|null=null;#stopping=false;
 constructor(o:MissionAgentOptions){this.#o=o;mkdirSync(o.directory,{recursive:true});}
 get running(){return !!this.#current?.running;}
 /** 파일 작업 임무를 하는 중이다. */
 get writing(){return this.running&&this.#current!.work;}
 async step():Promise<void>{
  const c=this.#current;if(c)this.#progress(c);let reply:MissionReply;
  const sent=c?c.journal.events.slice(c.acked,c.acked+50):[];
  try{reply=await this.#o.server.exchange(c?{missionRef:c.journal.ref,events:sent}:{missionRef:null,events:[]});}
  catch(error){
   const code=(error as Error).message;if(!c)throw error;
   if(code==='MISSION_EVENT_GAP'&&c.acked){c.acked=0;return;}
   if(gone.has(code)){await this.#drop(c);this.#o.notify('임무의 기한이 지나 멈췄습니다. 화면에서 다시 요청해 주세요.');return;}
   throw error;
  }
  if(c)c.acked=Math.max(c.acked,sent.at(-1)?.sequence??0);
  const {mission}=reply;if(c&&(!mission||mission.ref.id!==c.journal.ref.id)){
   const all=c.journal.ended&&c.acked===c.journal.events.length;await this.#drop(c);if(!all)this.#o.notify('임무가 화면에서 끝나 실행을 멈췄습니다.');
   if(c.kept&&!mission)await c.runner.stop();
  }
  if(mission&&!this.#current&&!this.#stopping)this.#take(mission,reply);
  const now=this.#current;if(mission&&now){if(mission.stopRequested)this.#halt(now);else this.#decide(now,mission.decisions);}
 }
 #take(mission:NonNullable<MissionReply['mission']>,reply:MissionReply){
  const {identity,directory,notify}=this.#o,{snapshot}=mission;
  if(reply.installationId!==identity.installationId||snapshot.projectId!==identity.projectId||canonicalJson(snapshot.registrationRef)!==canonicalJson(identity.registrationRef))throw Error('WRITER_REGISTRATION_CONFLICT');
  const journal=new Journal(directory,mission.ref),work=snapshot.mode==='WORK',c:Current={journal,acked:0,counts:[0,0],changes:null,runner:work?this.#o.writer:this.#o.runner,work,waiting:new Map(),stopping:false,kept:false,running:null,dropped:false};
  // 서버에는 기록이 있는데 이 PC에 없으면 다른 곳에서 실행했을 수 있다. 다시 실행하지 않는다.
  if(!journal.events.length&&mission.lastSequence){journal.remove();throw Error('MISSION_JOURNAL_MISSING');}
  this.#current=c;if(!journal.events.length)journal.add('DELIVERED',{});if(journal.ended)return;
  if(journal.started){journal.add('FAILED',{code:'RESULT_UNKNOWN'});notify('이전 임무를 하던 중에 꺼져 결과를 알 수 없습니다. 화면에서 다시 요청해 주세요.');return;}
  if(mission.stopRequested)return;
  notify(work?'파일 작업을 시작합니다. '+(snapshot.auto?'허용한 것 밖의 일은 화면에서 물어봅니다.':'바꾸기 전에 화면에서 허용해 주세요.'):snapshot.mode==='CHECK'?'검수 초안을 만듭니다. 파일은 바꾸지 않습니다.':'임무를 받았습니다. 파일은 바꾸지 않습니다.');c.running=this.#run(c,snapshot,Date.parse(snapshot.expiresAt)-Date.parse(reply.observedAt)).finally(()=>{c.running=null;});
 }
 async #run(c:Current,snapshot:MissionSnapshot,timeoutMs:number){
  // 쓰기 기한은 임무 기한까지 연장되므로 보통 같은 때 끝난다. 어느 쪽이 먼저 멈춰도 시간 때문이라고 알린다. 작업 권한이 옮겨져 더 일찍 끝나면 권한 때문이라고 알린다.
  const until=performance.now()+timeoutMs-2000;
  let files:WorkBaseline['files']|null=null;const work=snapshot.mode==='WORK'?snapshot:null,check=snapshot.mode==='CHECK'?snapshot:null,keep=work?.run?.more??false;
  const {journal}=c,add:Journal['add']=(kind,payload)=>{if(!c.dropped&&!c.stopping&&!journal.ended)journal.add(kind,payload);},received=()=>{if(journal.events.some(e=>e.kind==='RECEIVED'))return;add('RECEIVED',{});if(files)add('BASELINE',{files});};
  const approve=async(request:ApprovalRequest):Promise<ApprovalVerdict>=>{
   // 묻기 전에 받았다는 기록이 먼저다. 끝 기록의 자리는 남겨 둔다.
   if(c.dropped||c.stopping||journal.ended||journal.events.length>missionLimits.events-20)return'DECLINE';received();const approvalId=randomUUID(),answer=Promise.withResolvers<ApprovalVerdict>();
   add('APPROVAL_REQUESTED',{approvalId,...readApprovalRequest(request)});c.waiting.set(approvalId,answer.resolve);this.#o.notify(request.type==='COMMAND'?'Agent가 명령을 실행하려 합니다. 화면에서 허용하거나 거절해 주세요.':'Agent가 파일을 바꾸려 합니다. 화면에서 허용하거나 거절해 주세요.');return answer.promise;
  };
  try{
   journal.start();const v=await c.runner.run({prompt:snapshot.prompt,targets:work?.targets??null,watch:snapshot.mode==='READ'?snapshot.takeover?.targets??[]:[],checks:work?.checks??[],...(check?{expected:check.files}:{}),calls:(work??check)?.limits.calls??null,auto:work?.auto??false,keep,baseline:v=>{files=v;},changes:v=>{c.changes=v;},approve,timeoutMs,received,progress:(commands,declined)=>{c.counts=[commands,declined];}});
   c.kept=keep&&checksPassed(v.evidence);if(v.evidence)add('EVIDENCE',v.evidence);if(!c.dropped&&!c.stopping)this.#changes(c);add('ANSWERED',{text:v.text,commands:v.commands,declined:v.declined,fileChanges:v.fileChanges});if(!c.stopping)this.#o.notify('임무의 답을 보냈습니다. 화면에서 확인해 주세요.');
  }catch(error){
   const message=(error as Error).message,code=this.#stopping?'CONNECTOR_STOPPED':performance.now()>=until?'AGENT_TIME_LIMIT':c.work&&this.#o.leaseEnded?.()?'WRITER_LEASE_ENDED':/^[A-Z][A-Z0-9_]{2,80}$/.test(message)?message:'AGENT_FAILED';if(c.dropped||c.stopping)return;this.#progress(c);this.#changes(c);add('FAILED',{code});this.#o.notify('임무를 끝내지 못했습니다: '+code);
  }
 }
 /** 사람이 정한 것을 적은 뒤에 한 번만 적용한다. 적은 뒤에 꺼지면 다시 적용하지 않고 결과를 모른다고 알린다. */
 #decide(c:Current,decisions:NonNullable<MissionReply['mission']>['decisions']){
  for(const {approvalId,decision} of decisions){const apply=c.waiting.get(approvalId);if(!apply||c.journal.ended)continue;c.waiting.delete(approvalId);c.journal.add('APPROVAL_APPLIED',{approvalId,decision});apply(decision);}
 }
 /** 멈춘 뒤 남은 프로세스를 직접 세어 알린다. 다 끝나지 않아도 강제로 끝내지 않는다. */
 #halt(c:Current){
  if(c.stopping||c.journal.ended)return;c.stopping=true;const before=c.running;this.#o.notify('화면에서 중지를 요청했습니다. 멈추고 있습니다.');
  c.running=(async()=>{if(before){await c.runner.stop();await before;}const processes=await c.runner.count().catch(()=>null);if(!c.dropped){this.#progress(c,true);this.#changes(c);c.journal.add('STOPPED',{processes});this.#o.notify(processes===0?'임무를 멈췄습니다. 남은 프로세스 0개.':`임무에 멈추라고 했지만 남은 프로세스가 ${processes===null?'있는지 셀 수 없습니다(확인 안 됨).':processes+'개 있습니다.'}`);}})().finally(()=>{c.running=null;});
 }
 /** 마지막 기록 바로 앞에 한 번 적는다. Agent가 지시를 받지 않았으면 적을 것이 없다. */
 #changes(c:Current){const {journal,changes}=c;if(changes&&!journal.ended&&journal.events.some(e=>e.kind==='RECEIVED')){c.changes=null;journal.add('CHANGES',changes);}}
 /** 받았다는 기록이 있고 수가 바뀌었을 때만 한 번 적는다. 끝 기록의 자리는 남겨 둔다. */
 #progress(c:Current,stopped=false){
  const {journal}=c,last=journal.events.at(-1);if(journal.ended||c.stopping&&!stopped||!last||last.kind==='DELIVERED'||last.sequence>missionLimits.events-10)return;
  const [commands,declined]=c.counts,p=journal.events.findLast(e=>e.kind==='PROGRESS')?.payload??{commands:0,declined:0};if(p.commands!==commands||p.declined!==declined)journal.add('PROGRESS',{commands,declined});
 }
 async #drop(c:Current){c.dropped=true;if(c.running){await c.runner.stop();await c.running;}c.journal.remove();this.#current=null;}
 /** 프로그램을 끝낼 때. 실행을 멈추고 마지막 기록을 한 번 보내 본다. 못 보내면 다음에 켤 때 보낸다. */
 async stop():Promise<void>{this.#stopping=true;const c=this.#current;if(c?.running){await c.runner.stop();await c.running;}if(c)await this.step().catch(()=>{});}
}
