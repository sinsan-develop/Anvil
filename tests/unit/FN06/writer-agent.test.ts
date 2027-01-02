import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {waitings} from '../../../apps/connector/runtime/connector.ts';
import {WriterAgent,type AgentProcess} from '../../../apps/connector/runtime/writer-agent.ts';
import {readWriterReport,writerHash} from '../../../contracts/runtime/project-writer-authority-v1.ts';
import {writerFactsHash,type WriterRuntimeV1} from '../../../contracts/runtime/writer-connector-v1.ts';

const ref=(v:unknown={n:randomUUID()})=>({id:randomUUID(),version:1,contentHash:writerHash(v)}),hash=()=>ref().contentHash;
const runtime:WriterRuntimeV1={agent:'CODEX',version:'0.172.0',executableSha256:'a'.repeat(64),helperSourceSha256:'b'.repeat(64),isolation:'WINDOWS_MXC'};
const identity={installationId:randomUUID(),projectId:randomUUID(),registrationRef:ref(),connectorId:randomUUID(),fingerprint:hash()};
type Stage='ACTIVATE'|'EXTEND'|'RECLAIM'|null;
/** 서버 한 대와 프로세스 묶음 하나를 흉내 낸다. */
function world(o:{count?:number|null;stopLeaves?:number;writing?:boolean;startMs?:number;/** 서버 시각으로 요청에 남은 시간 */due?:number;onSent?:()=>void;sendError?:string;serverRuntime?:WriterRuntimeV1;readError?:string}={}){
 const calls:string[]=[],sent:any[]=[],messages:string[]=[];let count:number|null=o.count??0,phase:string|null=null,requests:any[]=[],slow:Promise<void>|undefined,left=600_000,shift=0;if(o.count===null)count=null;
 const process:AgentProcess={count:async()=>count,start:async()=>{calls.push('start');if(o.startMs)await new Promise(done=>setTimeout(done,o.startMs));count=2;},stop:async()=>{calls.push('stop');if(count!==null)count=o.stopLeaves??0;}};
 const ask=(stage:Stage)=>{const lease=stage===null?null:randomUUID();requests=(stage===null?['WRITER_BOUNDARY','SOURCE_WRITE_BOUNDARY']:['WRITER_AUTHORITY','SOURCE_WRITE_FENCE']).map(purpose=>({ref:ref(),snapshot:{projectId:identity.projectId,authorityEpoch:1,leaseId:lease,executionId:lease&&randomUUID(),executionGeneration:lease&&1,registrationRef:identity.registrationRef,nonceDigest:hash(),scopeHash:hash(),expiresAt:new Date(Date.now()+(o.due===undefined?120_000:o.due-3_600_000)).toISOString(),payload:{purpose,expectedHeadRef:stage===null?null:ref(),...(stage?{stage}:{})}}}));};
 const agent=new WriterAgent({identity,runtime,process,writing:()=>!!o.writing,notify:m=>messages.push(m),now:()=>Date.now()+shift,
  server:{requests:async()=>{await slow;if(o.readError)throw Error(o.readError);const at=Date.now()-3_600_000;return {installationId:identity.installationId,projectId:identity.projectId,runtime:o.serverRuntime??runtime,head:phase&&{snapshot:{phase,expiresAt:new Date(at+left).toISOString()}} as any,requests,observedAt:new Date(at).toISOString()};},observe:async(report,facts)=>{if(o.sendError)throw Error(o.sendError);sent.push({report:readWriterReport(report),facts});o.onSent?.();requests=requests.filter(r=>r.ref.id!==report.requestRef.id);}}});
 return {agent,o,slow:(p:Promise<void>)=>{slow=p;},left:(ms:number)=>{left=ms;},pass:(ms:number)=>{shift+=ms;},calls,sent,messages,ask,phase:(v:string|null)=>{phase=v;},set:(v:number|null)=>{count=v;}};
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
test('끝난 실행자의 같은 연장 요청에는 한 번만 안내하고 새 요청에는 다시 안내한다',async()=>{
 const w=world(),said=()=>w.messages.filter(m=>/끝나 있어/.test(m)).length;w.phase('ACTIVE');w.ask('EXTEND');for(let i=0;i<3;i++)await w.agent.step();assert.equal(said(),1);
 w.ask('EXTEND');await w.agent.step();assert.equal(said(),2);assert.deepEqual(w.calls,[]);assert.ok(!w.sent.some(v=>v.report.purpose==='WRITER_AUTHORITY'));
});
test('파일 작업 중에는 쓰기 문이 열렸다고 알리며 연장하고, 회수할 때는 끝난 뒤에만 닫혔다고 알린다',async()=>{
 const w=world({count:2,writing:true});w.phase('ACTIVE');w.ask('EXTEND');await w.agent.step();assert.deepEqual(w.sent.map(v=>v.facts.writeGate),['OPEN','OPEN']);
 w.phase('RECLAIM_PENDING');w.ask('RECLAIM');await w.agent.step();assert.deepEqual(w.calls,['stop']);assert.deepEqual(w.sent.slice(2).map(v=>[v.facts.trackedProcesses,v.facts.writeGate]),[[0,'CLOSED'],[0,'CLOSED']]);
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
test('실행 정보가 다르면 무엇을 해야 하는지 알려 준다',async()=>{
 const other='c'.repeat(64),said=async(serverRuntime:WriterRuntimeV1)=>{const w=world({serverRuntime});await assert.rejects(w.agent.step(),{message:'WRITER_RUNTIME_CHANGED'});assert.equal(w.messages.length,1);return w.messages[0]!;};
 assert.equal(await said({...runtime,version:'0.173.0',executableSha256:other,helperSourceSha256:other}),'이 PC의 Codex는 0.172.0이고 서버는 0.173.0을 씁니다. Codex 0.173.0을 설치해 주세요. 화면에서 "이 PC에 설치"를 눌러 받은 파일을 실행하면 설치됩니다.');
 assert.equal(await said({...runtime,executableSha256:other}),'이 PC의 Codex 파일이 서버가 확인한 것과 다릅니다. Codex 0.172.0을 다시 설치해 주세요. 화면에서 "이 PC에 설치"를 눌러 받은 파일을 실행하면 설치됩니다.');
 assert.equal(await said({...runtime,helperSourceSha256:other}),'이 PC의 Anvil 프로그램이 서버와 다른 버전입니다. 화면에서 "이 PC에 설치"를 눌러 받은 파일을 다시 실행해 주세요.');
});
test('띄운 뒤 보고가 거절되면 실행자를 남기지 않고, 결과를 모르면 다음 조회에 맡긴다',async()=>{
 const denied=world({sendError:'WRITER_NOT_CONFIRMED'});denied.phase('RESERVED');denied.ask('ACTIVATE');await assert.rejects(denied.agent.step(),{message:'WRITER_NOT_CONFIRMED'});assert.deepEqual(denied.calls,['start','stop']);
 const lost=world({sendError:'CONNECTOR_RESULT_UNKNOWN'});lost.phase('RESERVED');lost.ask('ACTIVATE');await assert.rejects(lost.agent.step(),{message:'CONNECTOR_RESULT_UNKNOWN'});assert.deepEqual(lost.calls,['start']);
});
test('쓰기 기한이 지나면 서버에 닿지 않아도 실행자를 한 번 멈추고 남은 수를 알린다',async()=>{
 // 서버 시계는 이 PC보다 한 시간 느리다. 기한은 서버가 답한 시각부터의 남은 시간으로 센다.
 const w=world({count:3});w.phase('ACTIVE');await w.agent.step();assert.deepEqual(w.calls,[]);
 w.o.readError='CONNECTOR_RESULT_UNKNOWN';w.pass(590_000);await assert.rejects(w.agent.step(),{message:'CONNECTOR_RESULT_UNKNOWN'});assert.deepEqual(w.calls,[]);
 assert.equal(w.agent.expired,false);w.pass(11_000);await assert.rejects(w.agent.step(),{message:'CONNECTOR_RESULT_UNKNOWN'});assert.deepEqual(w.calls,['stop']);assert.match(w.messages.at(-1)!,/기한.*남은 프로세스 0개/);assert.equal(w.agent.expired,true);
 // 다 끝나지 않아도 강제로 끝내지 않고 남은 수만 알린다.
 const left=world({count:3,stopLeaves:2});left.phase('ACTIVE');left.left(-1);await left.agent.step();assert.deepEqual(left.calls,['stop']);assert.match(left.messages.at(-1)!,/남은 프로세스 2개/);
 await left.agent.step();assert.deepEqual(left.calls,['stop']);left.left(600_000);await left.agent.step();left.left(-1);await left.agent.step();assert.deepEqual(left.calls,['stop','stop']);
 const unknown=world({count:3,stopLeaves:3});unknown.phase('ACTIVE');unknown.left(-1);unknown.set(null);await unknown.agent.step();assert.match(unknown.messages.at(-1)!,/셀 수 없/);
});
test('서버의 답을 기다리는 동안 기한이 지나도 바로 멈춘다',async()=>{
 const w=world({count:1});w.phase('ACTIVE');w.left(300);await w.agent.step();
 let release!:()=>void;const slow=new Promise<void>(r=>{release=r;});w.slow(slow);const step=w.agent.step();await new Promise(r=>setTimeout(r,600));assert.deepEqual(w.calls,['stop']);w.left(-1);release();await step;assert.deepEqual(w.calls,['stop']);
});
test('활성 보고가 받아들여지면 바로 새 기한을 읽어, 다음 조회가 늦어도 예약 기한으로 멈추지 않는다',async()=>{
 const w=world();w.phase('RESERVED');w.left(300);w.ask('ACTIVATE');w.o.onSent=()=>{w.phase('ACTIVE');w.left(600_000);};assert.equal((await w.agent.step()).phase,'ACTIVE');
 w.slow(new Promise(done=>setTimeout(done,500)));await w.agent.step();assert.deepEqual(w.calls,['start']);
});
test('활성이 된 직후 새 기한을 읽는 동안 옛 예약 기한이 지나도 실행자를 멈추지 않는다',async()=>{
 const begin=()=>{const w=world();w.phase('RESERVED');w.left(300);w.ask('ACTIVATE');return w;};
 const w=begin();w.o.onSent=()=>{w.phase('ACTIVE');w.left(600_000);w.slow(new Promise(done=>setTimeout(done,600)));};assert.equal((await w.agent.step()).processes,2);assert.deepEqual(w.calls,['start']);assert.equal(w.agent.expired,false);
 // 읽기 전에 이미 지났어도 같다.
 const passed=begin();passed.o.onSent=()=>{passed.phase('ACTIVE');passed.left(600_000);passed.pass(1000);};assert.equal((await passed.agent.step()).processes,2);assert.deepEqual(passed.calls,['start']);
 // 새 기한을 읽지 못했거나 활성이 아니면 옛 기한대로 멈춘다.
 const lost=begin();lost.o.onSent=()=>{lost.o.readError='CONNECTOR_RESULT_UNKNOWN';lost.pass(1000);};await assert.rejects(lost.agent.step(),{message:'CONNECTOR_RESULT_UNKNOWN'});await assert.rejects(lost.agent.step(),{message:'CONNECTOR_RESULT_UNKNOWN'});assert.deepEqual(lost.calls,['start','stop']);
 const still=begin();still.o.onSent=()=>{still.left(-1);};await still.agent.step();assert.deepEqual(still.calls,['start','stop']);
});
test('서버 시계가 PC보다 느리게 가도 실행자를 켠 뒤의 보고가 서버의 지금보다 늦지 않다',async()=>{
 const w=world({startMs:400});w.phase('RESERVED');w.ask('ACTIVATE');const from=Date.now();await w.agent.step();const passed=Date.now()-from;assert.ok(passed>=390);
 // 이 서버의 시계는 PC보다 10% 느리게 간다.
 for(const {report} of w.sent)assert.ok(Date.parse(report.observedAt)<=from-3_600_000+passed*0.9,'서버에서는 아직 오지 않은 시각');assert.equal(w.sent.length,2);
});
test('PC 시계가 서버와 달라도 관측 시각은 서버 시각을 넘지 않고 요청보다 이르지 않다',async()=>{
 // world의 서버 시계는 PC보다 한 시간 느리다.
 for(const ahead of [0,-7_200_000]){
  const w=world();w.pass(ahead);w.ask(null);const before=Date.now()-3_600_000;await w.agent.step();const after=Date.now()-3_600_000;
  for(const {report} of w.sent){const at=Date.parse(report.observedAt);assert.ok(at<=after&&at>=before,`${at-after}`);assert.ok(Date.parse(report.expiresAt)-at<=120_000);}assert.equal(w.sent.length,2);
 }
});
test('켜는 데 오래 걸려 기한이 지났으면 보고하지 않고 실행자를 멈추며, 연결은 끊지 않는 이유로 알린다',async()=>{
 const w=world({startMs:80,due:40});w.phase('RESERVED');w.ask('ACTIVATE');await assert.rejects(w.agent.step(),{message:'WRITER_DEADLINE'});assert.deepEqual(w.calls,['start','stop']);assert.equal(w.sent.length,0);
 // 보내는 동안 지났으면 서버는 근거가 맞지 않는다고만 답한다.
 const edge=world({due:1500,sendError:'WRITER_PROOF_INVALID'});edge.phase('RESERVED');edge.ask('ACTIVATE');await assert.rejects(edge.agent.step(),{message:'WRITER_DEADLINE'});assert.deepEqual(edge.calls,['start','stop']);
 const forged=world({sendError:'WRITER_PROOF_INVALID'});forged.phase('RESERVED');forged.ask('ACTIVATE');await assert.rejects(forged.agent.step(),{message:'WRITER_PROOF_INVALID'});
 assert.match(waitings.WRITER_DEADLINE!,/작업 시작/);
});
test('관측은 정한 최대인 120초까지 유효하게 보내 느린 PC도 켤 시간을 갖는다',async()=>{
 const w=world({due:200_000});w.ask(null);await w.agent.step();for(const {report} of w.sent)assert.equal(Date.parse(report.expiresAt)-Date.parse(report.observedAt),120_000);
});
