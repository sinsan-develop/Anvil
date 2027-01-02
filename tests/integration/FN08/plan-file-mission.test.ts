import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import pg from 'pg';
import {connectPc} from '../../../apps/web/src/features/connections/pc-connect.ts';
import * as work from '../../../apps/web/src/features/session-detail/agent-work.ts';
import {readMissions,readRuns} from '../../../apps/web/src/features/session-detail/agent-mission-api.ts';
import {readSessionDetail} from '../../../apps/web/src/features/session-detail/api.ts';
import type {AgentProcess} from '../../../apps/connector/runtime/writer-agent.ts';
import {assignmentOperations,confirmedAssignment} from '../support/assignment-journey.ts';
import {openDefinitionQa} from '../support/definition-journey.ts';
import {missionQa} from '../support/mission-journey.ts';
import {pc,poll,screen,sleep} from '../support/pc-journey.ts';
import {runtime} from '../support/writer-journey.ts';

const files=['src/a.ts','src/new.ts'],open=()=>openDefinitionQa(['requestApproval',...assignmentOperations],[],undefined,runtime);
test('임의 번호 없이 만든 임무도 계획의 허용 파일로 확정부터 파일 작업 합격까지 간다',{timeout:240_000},async()=>{
 const qa=await open(),stop=new AbortController();let alive=0;const agentProcess:AgentProcess={count:async()=>alive,start:async()=>{alive=1;},stop:async()=>{alive=0;}};
 try{
  const p=pc(qa,[],undefined,agentProcess),s=screen(qa),run=p.connect(),watching=run.then((v:any)=>poll(v.agent,stop.signal));watching.catch(()=>{});
  await connectPc({...s,projectId:qa.projectId,request:await p.link(qa.projectId),onStep:()=>{},sleep});const {identity}=await run,base=await confirmedAssignment(qa,files,true),{assignment}=base;
  assert.deepEqual(assignment.snapshot.definition.allowedScopes,[]);
  const post=(url:string,body:unknown)=>qa.app.inject({method:'POST',url:'/api/v1/connector/'+url,headers:{host:qa.headers.host},payload:body as any}),ok=async(r:any)=>{const v=await r;assert.equal(v.statusCode,200,v.body);return v.json();};
  const m=missionQa({qa,registration:identity.registrationRef,signed:p.signed,post,ok} as any),understandingRef=await m.understood(assignment.ref);
  const prompt=(await readMissions(s.client,qa.projectId,assignment.ref)).items[0]!.prompt!;for(const f of files)assert(prompt.includes(`${f} (WRITE)`),f);
  const second=(await base.assign(base.nodeId,'','둘째 목표')).assignment;await m.understood(second.ref);
  assert.deepEqual((await readRuns(s.client,qa.projectId)).ready.map(v=>v.targets),[files,files]);
  // 화면이 시작 전에 보여 주고 그대로 쓰는 파일
  const detail=(await readSessionDetail(s.client,qa.projectId,assignment.snapshot.draftRef,()=>true))!,targets=await work.readWorkTargets(s.client,detail);assert.deepEqual(targets,files);
  const ref=await work.startAgentWork({...screen(qa),projectId:qa.projectId,assignmentRef:assignment.ref,understandingRef,targets:targets!,checks:['npm test'],onStep:()=>{},sleep});
  const mission=(await m.exchange()).mission!;assert.deepEqual(mission.ref,ref);assert(mission.snapshot.mode==='WORK');assert.deepEqual(mission.snapshot.targets,files);for(const f of files)assert(mission.snapshot.prompt!.includes('- '+f),f);
  await m.finish(mission);await ok(m.review(ref,'ACCEPTED'));assert.equal((await readMissions(s.client,qa.projectId,assignment.ref)).items.find(v=>v.mode==='WORK')!.review!.decision,'ACCEPTED');
  stop.abort();await watching;
 }finally{stop.abort();await qa.close();}
});

test('계획의 허용 파일이 정확한 경로가 아니면 확정되지 않고, 임무에 범위를 정했으면 전과 같다',{timeout:120_000},async()=>{
 for(const [plan,fromPlan,pass] of [[['src/**'],true,false],[['src/a.ts','src/A.ts'],true,false],[['src/a.ts','src/**'],false,true]] as const){
  const qa=await open();try{const made=confirmedAssignment(qa,[...plan],fromPlan);if(pass)assert.equal((await made).assignment.snapshot.contentConfirmed,true);else await assert.rejects(made,{code:'ASSIGNMENT_CONTENT_INCOMPLETE'},plan.join());}finally{await qa.close();}
 }
});

test('하위 임무는 계획의 파일을 물려받지 않고, DB도 같은 규칙으로 막는다',{timeout:120_000},async()=>{
 const qa=await open(),db=new pg.Client(JSON.parse(readFileSync(process.env.ANVIL_MIGRATOR_CONFIG!,'utf8')));
 try{
  const base=await confirmedAssignment(qa,files,true),root=base.assignment;await assert.rejects(base.assign(base.nodeId,'','하위',root.ref),{code:'ASSIGNMENT_CONTENT_INCOMPLETE'});
  await db.connect();const of=async(change:object)=>(await db.query('SELECT anvil.assignment_plan_files($1,$2::jsonb) v',[qa.projectId,JSON.stringify({...root.snapshot.definition,...change})])).rows[0].v,{taskRef}=root.snapshot.definition;
  assert.deepEqual(await of({}),files);assert.equal(await of({parentAssignmentRef:root.ref}),null);assert.equal(await of({taskRef:{...taskRef,taskCode:'FN99'}}),null);assert.equal(await of({taskRef:{...taskRef,planRef:{...taskRef.planRef,contentHash:'b'.repeat(64)}}}),null);
  // 시험 DB에서 카드만 잠시 바꿔 같은 함수가 정확하지 않은 표기를 거절하는지 본다.
  for(const [refs,pass] of [[['src/x.ts'],true],[['src/**'],false],[['src/a.ts','src/A.ts'],false],[[' a.ts'],false],[['\u3000a.ts'],false],[['a.ts\u00a0'],false],[['\ufeffa.ts'],false],[['src/CON.txt'],false],[[1],false],[[],false]] as const){
   await db.query('BEGIN');try{await db.query('ALTER TABLE anvil.plan_tasks DISABLE TRIGGER USER');assert.equal((await db.query("UPDATE anvil.plan_tasks SET card_json=jsonb_set(card_json,'{allowedFileRefs}',$2::jsonb) WHERE project_id=$1",[qa.projectId,JSON.stringify(refs)])).rowCount,1);assert.deepEqual(await of({}),pass?refs:null,JSON.stringify(refs));}finally{await db.query('ROLLBACK');}
  }
 }finally{await db.end().catch(()=>{});await qa.close();}
});
