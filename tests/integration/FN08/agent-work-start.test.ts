import assert from 'node:assert/strict';
import {test} from 'node:test';
import {connectPc} from '../../../apps/web/src/features/connections/pc-connect.ts';
import {startAgentWork,writeTargets} from '../../../apps/web/src/features/session-detail/agent-work.ts';
import {readMissions,readRuns,runState} from '../../../apps/web/src/features/session-detail/agent-mission-api.ts';
import type {AgentProcess} from '../../../apps/connector/runtime/writer-agent.ts';
import {assignmentOperations,confirmedAssignment} from '../support/assignment-journey.ts';
import {openDefinitionQa} from '../support/definition-journey.ts';
import {missionQa} from '../support/mission-journey.ts';
import {pc,poll,screen,sleep} from '../support/pc-journey.ts';
import {runtime} from '../support/writer-journey.ts';

test('작업 시작 한 번으로 남은 권한 회수·범위 확인·예약·임무 전달까지 끝나고, 응답을 잃거나 다시 눌러도 임무는 하나다',{timeout:240_000},async()=>{
 const qa=await openDefinitionQa(['requestApproval',...assignmentOperations],[],undefined,runtime),stop=new AbortController();let alive=0,starts=0;
 const agentProcess:AgentProcess={count:async()=>alive,start:async()=>{alive=1;starts++;},stop:async()=>{alive=0;}};
 try{
  const p=pc(qa,[],undefined,agentProcess),s=screen(qa),run=p.connect(),watching=run.then((v:any)=>poll(v.agent,stop.signal));watching.catch(()=>{});
  await connectPc({...s,projectId:qa.projectId,request:await p.link(qa.projectId),onStep:()=>{},sleep});const {identity}=await run,base=await confirmedAssignment(qa,['src/a.ts','src/b.ts']),{assignment}=base;
  const post=(url:string,body:unknown)=>qa.app.inject({method:'POST',url:'/api/v1/connector/'+url,headers:{host:qa.headers.host},payload:body as any}),ok=async(r:any)=>{const v=await r;assert.equal(v.statusCode,200,v.body);return v.json();};
  const m=missionQa({qa,registration:identity.registrationRef,signed:p.signed,post,ok} as any),understandingRef=await m.understood(assignment.ref),targets=writeTargets(assignment.snapshot.definition);assert.deepEqual(targets,['src/a.ts']);
  const steps:string[]=[],o={projectId:qa.projectId,assignmentRef:assignment.ref,understandingRef,targets,checks:['npm test'],onStep:(v:string)=>steps.push(v),sleep},lossy=screen(qa,['prepareNativeBoundary']);
  const ref=await startAgentWork({...lossy,...o});assert.deepEqual(steps,['파일 범위 확인 중','쓰기 권한 받는 중','작업 맡기는 중']);assert.equal(starts,1);assert.equal(lossy.operations.filter(v=>v==='requestAgentWork').length,1);
  const mission=(await m.exchange()).mission!;assert.deepEqual(mission.ref,ref);assert.equal(mission.snapshot.mode,'WORK');
  // 하는 중에는 남은 권한이라도 회수하지 않는다.
  const during=screen(qa);await assert.rejects(startAgentWork({...during,...o}),{code:'MISSION_ALREADY_OPEN'});assert.deepEqual(during.operations,[]);
  await m.exchange({missionRef:ref,events:[m.event(1,'DELIVERED'),m.event(2,'FAILED',{code:'AGENT_FAILED'})]});assert.equal((await readMissions(s.client,qa.projectId,assignment.ref)).items[0]!.open,false);
  // 끝난 뒤 다시 누르면 남은 권한을 먼저 회수한다.
  steps.length=0;const next=await startAgentWork({...screen(qa),...o});assert.notEqual(next.id,ref.id);assert.deepEqual(steps,['남은 권한 회수 중','파일 범위 확인 중','쓰기 권한 받는 중','작업 맡기는 중'].filter(v=>steps.includes(v)));assert.equal(steps[0],'남은 권한 회수 중');assert.equal(starts,2);
  // 다른 임무를 이어서 고르면 두 임무의 파일을 함께 받고, 정한 한도로 차례로 시작한다.
  await m.exchange({missionRef:next,events:[m.event(1,'DELIVERED'),m.event(2,'FAILED',{code:'CONNECTOR_STOPPED'})]});const second=(await base.assign(base.nodeId,'src/b.ts','둘째 목표')).assignment,secondRead=await m.understood(second.ref),ready=(await readRuns(s.client,qa.projectId)).ready;assert.deepEqual(ready.map(v=>v.targets).sort(),[['src/a.ts'],['src/b.ts']]);
  const chosen=ready.find(v=>v.assignmentRef.id===second.ref.id)!;assert.deepEqual(chosen.understandingRef,secondRead);const runRef=await startAgentWork({...screen(qa),...o,run:{next:[{...chosen,checks:['npm test']}],minutes:45,calls:10,auto:true}}),started=(await readRuns(s.client,qa.projectId)).run!;
  assert.deepEqual(started.ref,runRef);assert.deepEqual(started.steps.map(v=>[v.title===second.snapshot.definition.goal,v.progress]),[[false,'요청함'],[true,null]]);assert.deepEqual(started.steps.map(v=>v.draftRef),[assignment.snapshot.draftRef,second.snapshot.draftRef]);assert.equal(runState(started).active,true);
  const first=(await readMissions(s.client,qa.projectId,assignment.ref)).items[0]!;assert.deepEqual([first.auto,first.calls,first.run!.total],[true,10,2]);
  stop.abort();await watching;
 }finally{stop.abort();await qa.close();}
});

test('연결된 PC가 없으면 아무것도 바꾸지 않고 알린다',async()=>{
 const qa=await openDefinitionQa(['readProjectWriterAuthority','requestAgentWork'],[],undefined,runtime);try{
  const s=screen(qa),ref={id:qa.projectId,version:1,contentHash:'a'.repeat(64)};await assert.rejects(startAgentWork({...s,projectId:qa.projectId,assignmentRef:ref,understandingRef:ref,targets:['src/a.ts'],checks:['npm test'],onStep:()=>{},sleep}),{code:'MISSION_PC_REQUIRED'});assert.deepEqual(s.operations,[]);
 }finally{await qa.close();}
});
