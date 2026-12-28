import test from 'node:test';import assert from 'node:assert/strict';
import {createControlHandoffEvidenceSource,HandoffBudget} from '../../../apps/server/modules/control-handoff/control-handoff-evidence-source.ts';
import {requestBundle,projectId,baseControl,now} from './control-handoff-summary-fixture.ts';
const load=()=>import('../../../apps/server/modules/control-handoff/control-handoff-protected-summary.ts');
test('보호요약은 원 생산 provenance를 요구하고 parsed UNKNOWN을 READY로 바꾸지 않는다',async()=>{
 const m=await load(),request=requestBundle().request,scope={projectId,requestRef:request.requestRef,baseControl,sessionId:projectId,actorId:baseControl.actorId,clientId:baseControl.clientId};
 const packet={projectId,requestRef:request.requestRef,baseControl,writer:{head:null,events:[],commands:[],receipts:[],audits:[],approvals:[]},executions:[],pendingCommands:[],pendingApprovals:[],checkpoints:[],proofBasis:null};
 const db={query:async()=>({rows:[{packet}]})},lease=new HandoffBudget(30000,{now:()=>Date.parse(now),monotonic:()=>0}),source=createControlHandoffEvidenceSource(),evidence=await source.collect(db as never,scope,lease);
 const input={scope,request:request.snapshot,version:1,observedAt:now,evidence};
 const result=m.issueProtectedHandoffSummary(input,db,lease);assert.equal(result.snapshot.transferState,'UNKNOWN');assert.equal(result.snapshot.schemaVersion,2);
 assert.throws(()=>m.issueProtectedHandoffSummary({...input,evidence:structuredClone(evidence)},db,lease));
 const altered=structuredClone(result);altered.snapshot.transferState='READY';assert.throws(()=>m.readProtectedHandoffSummary(altered));await lease.close();
});
test('요약 시각을 정한 뒤 검산에 시간이 조금 걸려도 만들고, 오래됐거나 앞선 시각은 거절한다',async()=>{
 const m=await load(),request=requestBundle().request,scope={projectId,requestRef:request.requestRef,baseControl,sessionId:projectId,actorId:baseControl.actorId,clientId:baseControl.clientId};
 const packet={projectId,requestRef:request.requestRef,baseControl,writer:{head:null,events:[],commands:[],receipts:[],audits:[],approvals:[]},executions:[],pendingCommands:[],pendingApprovals:[],checkpoints:[],proofBasis:null};
 const make=async(shift:number)=>{let ms=0;const start=Date.parse(now),lease=new HandoffBudget(30000,{now:()=>start+ms,monotonic:()=>ms}),db={query:async()=>({rows:[{packet}]})},evidence=await createControlHandoffEvidenceSource().collect(db as never,scope,lease);ms=5_000;return()=>m.issueProtectedHandoffSummary({scope,request:request.snapshot,version:1,observedAt:new Date(start+ms-shift).toISOString(),evidence},db,lease);};
 const ok=(await make(40))();assert.equal(Date.parse(ok.snapshot.validUntil)<=Date.parse(ok.snapshot.observedAt)+600_000,true);
 for(const shift of [-50,1_500])assert.throws(await make(shift));
});
test('서버 기록으로 확인한 요약은 두 사람이 주고받을 수 있게 10분 동안 수락할 수 있고, 요청 기한과 10분을 넘지 않는다',async()=>{
 const m=await load(),request=requestBundle().request,scope={projectId,requestRef:request.requestRef,baseControl,sessionId:projectId,actorId:baseControl.actorId,clientId:baseControl.clientId};
 const packet={projectId,requestRef:request.requestRef,baseControl,writer:{head:null,events:[],commands:[],receipts:[],audits:[],approvals:[]},executions:[],pendingCommands:[],pendingApprovals:[],checkpoints:[],proofBasis:null},idle={projectId,requestRef:request.requestRef,gaps:[]};
 const db={query:async(sql:string)=>({rows:[{packet:/fn15_handoff_idle/.test(sql)?idle:packet}]})},lease=new HandoffBudget(30000,{now:()=>Date.parse(now),monotonic:()=>0}),evidence=await createControlHandoffEvidenceSource({ledger:true}).collect(db as never,scope,lease);
 const span=(minutes:number)=>{const r=m.issueProtectedHandoffSummary({scope,request:{...request.snapshot,expiresAt:new Date(Date.parse(now)+minutes*60_000).toISOString()},version:1,observedAt:now,evidence},db,lease);assert.equal(r.snapshot.transferState,'READY');for(const c of Object.values(r.snapshot.collections))assert(Date.parse(c.expiresAt)>=Date.parse(r.snapshot.validUntil));return Date.parse(r.snapshot.validUntil)-Date.parse(r.snapshot.observedAt);};
 assert.equal(span(30),600_000);assert.equal(span(4),240_000);await lease.close();
});
