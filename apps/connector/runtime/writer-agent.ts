import type {RuntimeRefV1} from '../../../contracts/runtime/validation-v1.ts';
import {writerSame,type WriterEvent,type WriterHead,type WriterReport} from '../../../contracts/runtime/project-writer-authority-v1.ts';
import {writerAssertionOf,writerFactsHash,type WriterFactsV1,type WriterRuntimeV1} from '../../../contracts/runtime/writer-connector-v1.ts';

/** 이 PC가 띄운 실행자. count는 지금 살아 있는 수이고, 알 수 없으면 null이다. stop은 0이 되거나 60초가 지나면 돌아온다. */
export interface AgentProcess{count():Promise<number|null>;start():Promise<void>;stop():Promise<void>}
export interface WriterServer{
 requests():Promise<{installationId:string;projectId:string;runtime:WriterRuntimeV1;head:WriterHead|null;requests:WriterEvent[];/** 서버가 답한 시각 */observedAt:string}>;
 observe(report:WriterReport,facts:WriterFactsV1):Promise<void>;
}
export interface WriterIdentity{installationId:string;projectId:string;registrationRef:RuntimeRefV1;connectorId:string;fingerprint:string}
const unsure=new Set(['CONNECTOR_RESULT_UNKNOWN','CONNECTOR_HTTPS_TIMEOUT']);

/** 실행 정보가 다를 때 사용자가 할 일. */
function runtimeAdvice(server:WriterRuntimeV1,mine:WriterRuntimeV1):string{
 if(server.version!==mine.version)return `이 PC의 Codex는 ${mine.version}이고 서버는 ${server.version}을 씁니다. Codex ${server.version}을 설치한 뒤 다시 실행해 주세요.`;
 if(server.executableSha256!==mine.executableSha256)return `이 PC의 Codex 파일이 서버가 확인한 것과 다릅니다. Codex ${server.version}을 다시 설치한 뒤 실행해 주세요.`;
 return '이 PC의 Anvil 프로그램이 서버와 다른 버전입니다. 프로그램을 업데이트한 뒤 다시 실행해 주세요.';
}
export interface WriterAgentOptions{identity:WriterIdentity;runtime:WriterRuntimeV1;process:AgentProcess;server:WriterServer;notify:(message:string)=>void;now?:()=>number}
/** 서버의 요청을 하나씩 확인하고, 직접 센 사실이 물음에 맞을 때만 보고한다. C2에서는 Agent에게 쓰기를 시키지 않으므로 쓰기 문은 늘 닫혀 있다. */
export class WriterAgent{
 readonly #o:WriterAgentOptions;#stopped=false;/** 마지막으로 확인한 쓰기 기한. 두 시계 중 하나라도 지나면 끝난 것이다. */#until:{wall:number;elapsed:number}|null=null;#ended=false;
 constructor(o:WriterAgentOptions){this.#o=o;}
 #left(){const u=this.#until;return u?Math.min(u.wall-(this.#o.now??Date.now)(),u.elapsed-performance.now()):Infinity;}
 /** 기한이 지났으면 서버에 닿지 않아도 실행자에게 멈추라고 한다. 다 끝나지 않아도 강제로 끝내지 않는다. 만료는 회수가 아니므로 권한은 화면에서 회수해야 끝난다. */
 async #expire(){
  if(this.#ended||this.#left()>0)return;this.#ended=true;if(await this.#o.process.count()!==0)await this.#o.process.stop();const n=await this.#o.process.count();
  this.#o.notify(`쓰기 기한이 지나 실행자를 멈췄습니다. ${n===null?'남은 프로세스는 셀 수 없습니다(확인 안 됨).':`남은 프로세스 ${n}개.`} 화면에서 회수해 주세요.`);
 }
 /** 답이 늦어도 기한에는 멈춘다. */
 async #read(){
  await this.#expire();const wall=(this.#o.now??Date.now)(),elapsed=performance.now(),left=this.#left();let expiring:Promise<void>|undefined;
  const timer=!this.#ended&&left<60_000?setTimeout(()=>{expiring=this.#expire();expiring.catch(()=>{});},Math.max(0,left)+1):undefined;
  let state;try{state=await this.#o.server.requests();}finally{clearTimeout(timer);await expiring;}
  const head=state.head?.snapshot;if(head&&['RESERVED','ACTIVE','RECLAIM_PENDING'].includes(head.phase)){const left=Date.parse(head.expiresAt)-Date.parse(state.observedAt);this.#until={wall:wall+left,elapsed:elapsed+left};if(left>0)this.#ended=false;}else this.#until=null;
  if(head?.phase!=='RECLAIM_PENDING')await this.#expire();return state;
 }
 async step():Promise<{phase:string|null;expiresAt:string|null;processes:number|null}>{
  const {identity,runtime,process,server,notify}=this.#o,state=await this.#read(),phase=state.head?.snapshot.phase??null;
  if(state.installationId!==identity.installationId||state.projectId!==identity.projectId)throw Error('WRITER_REGISTRATION_CONFLICT');
  if(!writerSame(state.runtime,runtime)){notify(runtimeAdvice(state.runtime,runtime));throw Error('WRITER_RUNTIME_CHANGED');}
  let started=false;if(phase!=='RECLAIM_PENDING')this.#stopped=false;
  // 권한이 없는 상태에서 실행자가 남아 있으면 먼저 멈춘다.
  if(!['RESERVED','ACTIVE','RECLAIM_PENDING'].includes(phase??'')&&(await process.count()??0)>0&&!state.requests.some(r=>r.snapshot.leaseId===null))await process.stop();
  try{for(const request of state.requests){
   const stage=request.snapshot.payload.stage??null;
   if(stage==='ACTIVATE'&&!started&&await process.count()===0){started=true;await process.start();}
   if(stage==='RECLAIM'&&!this.#stopped&&await process.count()!==0){this.#stopped=true;await process.stop();}
   const count=await process.count();if(count===null){notify('확인 안 됨: 남은 프로세스를 셀 수 없어 보고하지 않았습니다.');continue;}
   const facts:WriterFactsV1={schemaVersion:1,runtime,trackedProcesses:count,writeGate:'CLOSED'};
   if(!writerAssertionOf(request.snapshot.payload.purpose,stage,facts)){notify(count?`확인 안 됨: 프로세스 ${count}개가 남아 있어 새 쓰기를 계속 막습니다.`:'실행자가 이미 끝나 있어 연장하지 않았습니다. 화면에서 회수해 주세요.');continue;}
   await server.observe(this.#report(request,facts),facts);
  }}catch(error){
   // 서버가 분명히 거절했으면 방금 띄운 실행자를 남기지 않는다. 결과를 모르면 다음 조회에서 상태를 보고 정한다.
   if(started&&!unsure.has((error as Error).message))await process.stop();throw error;
  }
  return {phase,expiresAt:state.head?.snapshot.expiresAt??null,processes:await process.count()};
 }
 #report(request:WriterEvent,facts:WriterFactsV1):WriterReport{
  const s=request.snapshot,i=this.#o.identity,now=(this.#o.now??Date.now)();
  return {schemaVersion:1,phase:s.leaseId===null?'BOUNDARY_BOOTSTRAP':'LEASE_CURRENT',purpose:s.payload.purpose,installationId:i.installationId,projectId:i.projectId,authorityEpoch:s.authorityEpoch,leaseId:s.leaseId,executionId:s.executionId,executionGeneration:s.executionGeneration,expectedHeadRef:s.payload.expectedHeadRef,registrationRef:i.registrationRef,observerRef:{id:i.connectorId,version:1,contentHash:i.fingerprint},requestRef:request.ref,nonceDigest:s.nonceDigest!,scopeHash:s.scopeHash,factsHash:writerFactsHash(facts),observedAt:new Date(now).toISOString(),expiresAt:new Date(Math.min(now+60_000,Date.parse(s.expiresAt))).toISOString()};
 }
}
