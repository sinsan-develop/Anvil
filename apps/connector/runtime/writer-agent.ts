import type {RuntimeRefV1} from '../../../contracts/runtime/validation-v1.ts';
import {writerLimits,writerSame,type WriterEvent,type WriterHead,type WriterReport} from '../../../contracts/runtime/project-writer-authority-v1.ts';
import {writerAssertionOf,writerFactsHash,type WriterFactsV1,type WriterRuntimeV1} from '../../../contracts/runtime/writer-connector-v1.ts';
import {runtimeAdvice} from './codex-install.ts';

/** 이 PC가 띄운 실행자. count는 지금 살아 있는 수이고, 알 수 없으면 null이다. stop은 0이 되거나 60초가 지나면 돌아온다. */
export interface AgentProcess{count():Promise<number|null>;start():Promise<void>;stop():Promise<void>}
export interface WriterServer{
 requests():Promise<{installationId:string;projectId:string;runtime:WriterRuntimeV1;head:WriterHead|null;requests:WriterEvent[];/** 서버가 답한 시각 */observedAt:string}>;
 observe(report:WriterReport,facts:WriterFactsV1):Promise<void>;
}
export interface WriterIdentity{installationId:string;projectId:string;registrationRef:RuntimeRefV1;connectorId:string;fingerprint:string}
const unsure=new Set(['CONNECTOR_RESULT_UNKNOWN','CONNECTOR_HTTPS_TIMEOUT']);

export interface WriterAgentOptions{identity:WriterIdentity;runtime:WriterRuntimeV1;process:AgentProcess;server:WriterServer;/** 지금 파일 작업 임무를 하고 있는지 */writing?:()=>boolean;notify:(message:string)=>void;now?:()=>number}
/** 서버의 요청을 하나씩 확인하고, 직접 센 사실이 물음에 맞을 때만 보고한다. 쓰기 문은 파일 작업 임무를 하는 동안만 열려 있다. */
export class WriterAgent{
 readonly #o:WriterAgentOptions;#stopped=false;/** 마지막으로 확인한 쓰기 기한. 두 시계 중 하나라도 지나면 끝난 것이다. */#until:{wall:number;elapsed:number}|null=null;#ended=false;/** 마지막 답의 서버 시각과 그때의 경과 시간. */#served={at:0,elapsed:0};/** 실행자가 이미 끝났다고 안내한 요청. 같은 요청은 기한까지 계속 온다. */#noticed:string|null=null;
 constructor(o:WriterAgentOptions){this.#o=o;}
 /** 쓰기 기한이 지나 실행자를 멈춘 상태인지. */
 get expired(){return this.#ended;}
 #left(){const u=this.#until;return u?Math.min(u.wall-(this.#o.now??Date.now)(),u.elapsed-performance.now()):Infinity;}
 /** 기한이 지났으면 서버에 닿지 않아도 실행자에게 멈추라고 한다. 다 끝나지 않아도 강제로 끝내지 않는다. 만료는 회수가 아니므로 권한은 화면에서 회수해야 끝난다. */
 async #expire(){
  if(this.#ended||this.#left()>0)return;this.#ended=true;if(await this.#o.process.count()!==0)await this.#o.process.stop();const n=await this.#o.process.count();
  this.#o.notify(`쓰기 기한이 지나 실행자를 멈췄습니다. ${n===null?'남은 프로세스는 셀 수 없습니다(확인 안 됨).':`남은 프로세스 ${n}개.`} 화면에서 회수해 주세요.`);
 }
 /** 답이 늦어도 기한에는 멈춘다. 방금 활성이 됐으면 아는 기한이 옛 예약 것이므로 새 기한을 받은 뒤에 판단한다. */
 async #read(activated=false){
  if(!activated)await this.#expire();const wall=(this.#o.now??Date.now)(),elapsed=performance.now(),left=this.#left();let expiring:Promise<void>|undefined;
  const timer=!activated&&!this.#ended&&left<60_000?setTimeout(()=>{expiring=this.#expire();expiring.catch(()=>{});},Math.max(0,left)+1):undefined;
  let state;try{state=await this.#o.server.requests();}finally{clearTimeout(timer);await expiring;}
  this.#served={at:Date.parse(state.observedAt),elapsed:performance.now()};
  const head=state.head?.snapshot;if(head&&['RESERVED','ACTIVE','RECLAIM_PENDING'].includes(head.phase)){const left=Date.parse(head.expiresAt)-Date.parse(state.observedAt);this.#until={wall:wall+left,elapsed:elapsed+left};if(left>0)this.#ended=false;}else this.#until=null;
  if(head?.phase!=='RECLAIM_PENDING')await this.#expire();return state;
 }
 async step():Promise<{phase:string|null;expiresAt:string|null;processes:number|null}>{
  const {identity,runtime,process,server,notify}=this.#o;let state=await this.#read();const phase=state.head?.snapshot.phase??null;
  if(state.installationId!==identity.installationId||state.projectId!==identity.projectId)throw Error('WRITER_REGISTRATION_CONFLICT');
  if(!writerSame(state.runtime,runtime)){notify(runtimeAdvice(state.runtime,runtime));throw Error('WRITER_RUNTIME_CHANGED');}
  let started=false,activated=false;if(phase!=='RECLAIM_PENDING')this.#stopped=false;
  // 권한이 없는 상태에서 실행자가 남아 있으면 먼저 멈춘다.
  if(!['RESERVED','ACTIVE','RECLAIM_PENDING'].includes(phase??'')&&(await process.count()??0)>0&&!state.requests.some(r=>r.snapshot.leaseId===null))await process.stop();
  try{for(const request of state.requests){
   const stage=request.snapshot.payload.stage??null;
   if(stage==='ACTIVATE'&&!started&&await process.count()===0){started=true;await process.start();}
   if(stage==='RECLAIM'&&!this.#stopped&&await process.count()!==0){this.#stopped=true;await process.stop();}
   const count=await process.count();if(count===null){notify('확인 안 됨: 남은 프로세스를 셀 수 없어 보고하지 않았습니다.');continue;}
   const facts:WriterFactsV1={schemaVersion:1,runtime,trackedProcesses:count,writeGate:count&&this.#o.writing?.()?'OPEN':'CLOSED'};
   if(!writerAssertionOf(request.snapshot.payload.purpose,stage,facts)){
    if(count)notify(`확인 안 됨: 프로세스 ${count}개가 남아 있어 새 쓰기를 계속 막습니다.`);
    else if(this.#noticed!==request.ref.id){this.#noticed=request.ref.id;notify('실행자가 이미 끝나 있어 연장하지 않았습니다. 화면에서 회수해 주세요.');}
    continue;
   }
   // 켜는 데 오래 걸려 기한이 지났으면 서버는 근거가 맞지 않는다고만 답한다. 그 이유를 구별해 준다.
   const late=(ms:number)=>this.#served.at+performance.now()-this.#served.elapsed+ms>=Date.parse(request.snapshot.expiresAt);
   if(late(0))throw Error('WRITER_DEADLINE');await server.observe(this.#report(request,facts),facts).catch((e:Error)=>{throw e.message==='WRITER_PROOF_INVALID'&&late(5000)?Error('WRITER_DEADLINE'):e;});if(stage==='ACTIVATE')activated=true;
  }}catch(error){
   // 서버가 분명히 거절했으면 방금 띄운 실행자를 남기지 않는다. 결과를 모르면 다음 조회에서 상태를 보고 정한다.
   if(started&&!unsure.has((error as Error).message))await process.stop();throw error;
  }
  // 활성이 되면 기한이 예약 때보다 길어진다. 바로 다시 읽어 짧은 예약 기한으로 멈추지 않게 한다.
  if(activated)state=await this.#read(true);
  return {phase:state.head?.snapshot.phase??null,expiresAt:state.head?.snapshot.expiresAt??null,processes:await process.count()};
 }
 #report(request:WriterEvent,facts:WriterFactsV1):WriterReport{
  const s=request.snapshot,i=this.#o.identity;
  // PC 시계는 서버와 다를 수 있다. 서버가 답한 시각에 그 뒤 지난 시간을 더한다. 서버 시계가 더 느리게 갈 수도 있어(WSL에서 5% 확인) 5초는 빼고 더한다.
  const now=Math.max(Math.floor(this.#served.at+Math.max(0,performance.now()-this.#served.elapsed-5000)),Date.parse(s.at)||0);
  return {schemaVersion:1,phase:s.leaseId===null?'BOUNDARY_BOOTSTRAP':'LEASE_CURRENT',purpose:s.payload.purpose,installationId:i.installationId,projectId:i.projectId,authorityEpoch:s.authorityEpoch,leaseId:s.leaseId,executionId:s.executionId,executionGeneration:s.executionGeneration,expectedHeadRef:s.payload.expectedHeadRef,registrationRef:i.registrationRef,observerRef:{id:i.connectorId,version:1,contentHash:i.fingerprint},requestRef:request.ref,nonceDigest:s.nonceDigest!,scopeHash:s.scopeHash,factsHash:writerFactsHash(facts),observedAt:new Date(now).toISOString(),expiresAt:new Date(Math.min(now+writerLimits.observationMs,Date.parse(s.expiresAt))).toISOString()};
 }
}
