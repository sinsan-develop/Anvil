import type {RuntimeRefV1} from '../../../contracts/runtime/validation-v1.ts';
import {writerSame,type WriterEvent,type WriterHead,type WriterReport} from '../../../contracts/runtime/project-writer-authority-v1.ts';
import {writerAssertionOf,writerFactsHash,type WriterFactsV1,type WriterRuntimeV1} from '../../../contracts/runtime/writer-connector-v1.ts';

/** 이 PC가 띄운 실행자. count는 지금 살아 있는 수이고, 알 수 없으면 null이다. stop은 0이 되거나 60초가 지나면 돌아온다. */
export interface AgentProcess{count():Promise<number|null>;start():Promise<void>;stop():Promise<void>}
export interface WriterServer{
 requests():Promise<{installationId:string;projectId:string;runtime:WriterRuntimeV1;head:WriterHead|null;requests:WriterEvent[]}>;
 observe(report:WriterReport,facts:WriterFactsV1):Promise<void>;
}
export interface WriterIdentity{installationId:string;projectId:string;registrationRef:RuntimeRefV1;connectorId:string;fingerprint:string}
const unsure=new Set(['CONNECTOR_RESULT_UNKNOWN','CONNECTOR_HTTPS_TIMEOUT']);

export interface WriterAgentOptions{identity:WriterIdentity;runtime:WriterRuntimeV1;process:AgentProcess;server:WriterServer;notify:(message:string)=>void;now?:()=>number}
/** 서버의 요청을 하나씩 확인하고, 직접 센 사실이 물음에 맞을 때만 보고한다. C2에서는 Agent에게 쓰기를 시키지 않으므로 쓰기 문은 늘 닫혀 있다. */
export class WriterAgent{
 readonly #o:WriterAgentOptions;#stopped=false;
 constructor(o:WriterAgentOptions){this.#o=o;}
 async step():Promise<{phase:string|null;expiresAt:string|null;processes:number|null}>{
  const {identity,runtime,process,server,notify}=this.#o,state=await server.requests(),phase=state.head?.snapshot.phase??null;
  if(state.installationId!==identity.installationId||state.projectId!==identity.projectId)throw Error('WRITER_REGISTRATION_CONFLICT');
  if(!writerSame(state.runtime,runtime))throw Error('WRITER_RUNTIME_CHANGED');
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
