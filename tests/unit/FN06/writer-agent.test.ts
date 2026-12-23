import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {WriterAgent,type AgentProcess} from '../../../apps/connector/runtime/writer-agent.ts';
import {readWriterReport,writerHash} from '../../../contracts/runtime/project-writer-authority-v1.ts';
import {writerFactsHash,type WriterRuntimeV1} from '../../../contracts/runtime/writer-connector-v1.ts';

const ref=(v:unknown={n:randomUUID()})=>({id:randomUUID(),version:1,contentHash:writerHash(v)}),hash=()=>ref().contentHash;
const runtime:WriterRuntimeV1={agent:'CODEX',version:'0.172.0',executableSha256:'a'.repeat(64),helperSha256:'b'.repeat(64),isolation:'WINDOWS_MXC'};
const identity={installationId:randomUUID(),projectId:randomUUID(),registrationRef:ref(),connectorId:randomUUID(),fingerprint:hash()};
type Stage='ACTIVATE'|'EXTEND'|'RECLAIM'|null;
/** 서버 한 대와 프로세스 묶음 하나를 흉내 낸다. */
function world(o:{count?:number|null;stopLeaves?:number;sendError?:string;serverRuntime?:WriterRuntimeV1}={}){
 const calls:string[]=[],sent:any[]=[],messages:string[]=[];let count:number|null=o.count??0,phase:string|null=null,requests:any[]=[];if(o.count===null)count=null;
 const process:AgentProcess={count:async()=>count,start:async()=>{calls.push('start');count=2;},stop:async()=>{calls.push('stop');if(count!==null)count=o.stopLeaves??0;}};
 const ask=(stage:Stage)=>{const lease=stage===null?null:randomUUID();requests=(stage===null?['WRITER_BOUNDARY','SOURCE_WRITE_BOUNDARY']:['WRITER_AUTHORITY','SOURCE_WRITE_FENCE']).map(purpose=>({ref:ref(),snapshot:{projectId:identity.projectId,authorityEpoch:1,leaseId:lease,executionId:lease&&randomUUID(),executionGeneration:lease&&1,registrationRef:identity.registrationRef,nonceDigest:hash(),scopeHash:hash(),expiresAt:new Date(Date.now()+120_000).toISOString(),payload:{purpose,expectedHeadRef:stage===null?null:ref(),...(stage?{stage}:{})}}}));};
 const agent=new WriterAgent({identity,runtime,process,notify:m=>messages.push(m),
  server:{requests:async()=>({installationId:identity.installationId,projectId:identity.projectId,runtime:o.serverRuntime??runtime,head:phase&&{snapshot:{phase}} as any,requests}),observe:async(report,facts)=>{if(o.sendError)throw Error(o.sendError);sent.push({report:readWriterReport(report),facts});requests=requests.filter(r=>r.ref.id!==report.requestRef.id);}}});
 return {agent,calls,sent,messages,ask,phase:(v:string|null)=>{phase=v;},set:(v:number|null)=>{count=v;}};
}
test('경계 확인은 프로세스가 0개일 때만 두 관측을 보낸다',async()=>{
 const w=world();w.ask(null);await w.agent.step();assert.equal(w.sent.length,2);
 for(const {report,facts} of w.sent){assert.deepEqual(facts,{schemaVersion:1,runtime,trackedProcesses:0,writeGate:'CLOSED'});assert.equal(report.factsHash,writerFactsHash(facts));assert.equal(report.phase,'BOUNDARY_BOOTSTRAP');assert.deepEqual(report.observerRef,{id:identity.connectorId,version:1,contentHash:identity.fingerprint});}
 for(const count of [1,null]){const b=world({count});b.phase('ACTIVE');b.ask(null);await b.agent.step();assert.equal(b.sent.length,0,String(count));assert.ok(b.messages.length);}
});
test('활성 요청이 오면 한 번만 띄우고 살아 있음을 보고한다. 연장은 띄우지 않고 센다',async()=>{
 const w=world();w.phase('RESERVED');w.ask('ACTIVATE');await w.agent.step();assert.deepEqual(w.calls,['start']);assert.equal(w.sent.length,2);assert.equal(w.sent[0].facts.trackedProcesses,2);assert.equal(w.sent[0].report.phase,'LEASE_CURRENT');
 w.phase('ACTIVE');w.ask('EXTEND');await w.agent.step();assert.deepEqual(w.calls,['start']);assert.equal(w.sent.length,4);
 w.set(0);w.ask('EXTEND');await w.agent.step();assert.deepEqual(w.calls,['start']);assert.ok(!w.sent.slice(4).some(v=>v.report.purpose==='WRITER_AUTHORITY'));assert.match(w.messages.at(-1)!,/끝나 있어/);
});
test('회수는 중지한 뒤 0이 확인될 때만 보고하고, 남으면 확인 안 됨으로 둔다',async()=>{
 const w=world({count:3});w.phase('RECLAIM_PENDING');w.ask('RECLAIM');await w.agent.step();assert.deepEqual(w.calls,['stop']);assert.equal(w.sent.length,2);assert.equal(w.sent[0].facts.trackedProcesses,0);
 const left=world({count:3,stopLeaves:1});left.phase('RECLAIM_PENDING');left.ask('RECLAIM');await left.agent.step();assert.equal(left.sent.length,0);assert.match(left.messages.at(-1)!,/확인 안 됨/);
 // 중지를 되풀이해 보내지 않는다. 나중에 스스로 끝나면 그때 보고한다.
 await left.agent.step();assert.deepEqual(left.calls,['stop']);left.set(0);await left.agent.step();assert.equal(left.sent.length,2);
 const unknown=world({count:null});unknown.phase('RECLAIM_PENDING');unknown.ask('RECLAIM');await unknown.agent.step();assert.equal(unknown.sent.length,0);
});
test('권한이 없는데 남은 실행자는 중지하고, 권한이 살아 있으면 그대로 둔다',async()=>{
 for(const phase of [null,'EMPTY_AT','RECLAIMED_AT','UNKNOWN']){const w=world({count:1});w.phase(phase);await w.agent.step();assert.deepEqual(w.calls,['stop'],String(phase));}
 for(const phase of ['RESERVED','ACTIVE','RECLAIM_PENDING']){const w=world({count:1});w.phase(phase);await w.agent.step();assert.deepEqual(w.calls,[],phase);}
});
test('서버 설정의 실행 정보가 이 PC와 다르면 아무것도 띄우거나 보고하지 않는다',async()=>{
 const w=world({serverRuntime:{...runtime,version:'0.173.0'}});w.phase('RESERVED');w.ask('ACTIVATE');await assert.rejects(w.agent.step(),{message:'WRITER_RUNTIME_CHANGED'});assert.deepEqual(w.calls,[]);assert.equal(w.sent.length,0);
});
test('띄운 뒤 보고가 거절되면 실행자를 남기지 않고, 결과를 모르면 다음 조회에 맡긴다',async()=>{
 const denied=world({sendError:'WRITER_NOT_CONFIRMED'});denied.phase('RESERVED');denied.ask('ACTIVATE');await assert.rejects(denied.agent.step(),{message:'WRITER_NOT_CONFIRMED'});assert.deepEqual(denied.calls,['start','stop']);
 const lost=world({sendError:'CONNECTOR_RESULT_UNKNOWN'});lost.phase('RESERVED');lost.ask('ACTIVATE');await assert.rejects(lost.agent.step(),{message:'CONNECTOR_RESULT_UNKNOWN'});assert.deepEqual(lost.calls,['start']);
});
