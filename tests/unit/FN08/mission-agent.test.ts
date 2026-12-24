import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {appendFileSync,mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,test} from 'node:test';
import {MissionAgent,type MissionRunner} from '../../../apps/connector/runtime/mission-agent.ts';
import {CodexMissionRunner} from '../../../apps/connector/runtime/codex-mission-runner.ts';
import {ReadOnlyGate} from '../../../apps/connector/runtime/read-only-gate.ts';
import {agentPermissionSettings,codexAgentArguments,readPermissions,readPermissionSettings,requireReadySandbox} from '../../../apps/connector/runtime/codex-agent-process.ts';
import {missionEnds,missionRef,readMissionBody,type MissionEvent} from '../../../contracts/runtime/agent-mission-v1.ts';

const roots:string[]=[],folder=()=>{const v=mkdtempSync(join(tmpdir(),'anvil-mission-'));roots.push(v);return v;};after(()=>roots.forEach(v=>rmSync(v,{recursive:true,force:true})));
const hash='a'.repeat(64),identity={installationId:randomUUID(),projectId:randomUUID(),registrationRef:{id:randomUUID(),version:5,contentHash:hash},connectorId:randomUUID(),fingerprint:hash},tick=()=>new Promise(r=>setImmediate(r));
const mission=()=>{const now=Date.now(),snapshot={schemaVersion:1 as const,purpose:'AGENT_MISSION' as const,missionId:randomUUID(),projectId:identity.projectId,mode:'READ' as const,assignmentRef:{id:randomUUID(),version:1,contentHash:hash},contextBundleRef:null,previousRef:null,registrationRef:identity.registrationRef,prompt:'임무',requestedAt:new Date(now).toISOString(),expiresAt:new Date(now+1_800_000).toISOString()};return{ref:missionRef(snapshot),snapshot};};
/** 서버의 규칙(이어진 순번, 같은 기록 다시 받기)만 흉내 낸다. 실제 서버와의 왕복은 통합시험이 본다. */
function server(m:ReturnType<typeof mission>|null){
 const got:MissionEvent[]=[],state={mission:m,lose:0,code:null as string|null,calls:0};
 const exchange=async(input:any)=>{
  state.calls++;if(state.code)throw Error(state.code);const body=readMissionBody(input);
  for(const e of body.events){const old=got[e.sequence-1];if(old){assert.deepEqual(old,e);continue;}if(e.sequence!==got.length+1)throw Error('MISSION_EVENT_GAP');got.push(e);}
  if(state.lose>0){state.lose--;throw Error('CONNECTOR_RESULT_UNKNOWN');}
  return{schemaVersion:1 as const,installationId:identity.installationId,projectId:identity.projectId,runtime:{} as any,mission:state.mission&&!missionEnds(got.at(-1)?.kind)?{...state.mission,lastSequence:got.length}:null,observedAt:new Date().toISOString()};
 };
 return{got,state,exchange};
}
function runner(){
 const calls:any[]=[],done=Promise.withResolvers<any>();let stops=0;
 const v:MissionRunner={run:async o=>{calls.push(o);return done.promise;},stop:async()=>{stops++;done.reject(Error('TRIAL_CONNECTION_CLOSED'));}};
 return{...v,calls,done,stops:()=>stops};
}
const result={text:'{"purpose":"x"}',commands:2,declined:1,fileChanges:0};
const open=(s:ReturnType<typeof server>,r:MissionRunner,directory:string)=>new MissionAgent({identity,directory,server:s,runner:r,notify:()=>{}});

test('임무를 받아 한 번만 실행하고, 답을 못 받아도 같은 기록을 이어 보낸다',async()=>{
 const s=server(mission()),r=runner(),dir=folder(),agent=open(s,r,dir);
 await agent.step();assert.equal(r.calls.length,1);assert.equal(r.calls[0].prompt,'임무');r.calls[0].received();r.calls[0].progress(1,0);
 s.state.lose=1;await assert.rejects(agent.step(),{message:'CONNECTOR_RESULT_UNKNOWN'});await agent.step();r.calls[0].progress(2,1);await agent.step();r.done.resolve(result);await tick();await agent.step();
 assert.deepEqual(s.got.map(e=>[e.sequence,e.kind]),[[1,'DELIVERED'],[2,'RECEIVED'],[3,'PROGRESS'],[4,'PROGRESS'],[5,'ANSWERED']]);assert.deepEqual(s.got[4]!.payload,result);
 await agent.step();assert.equal(r.calls.length,1);assert.deepEqual(readdirSync(dir),[],'전달이 끝난 기록은 지운다');
});
test('실행 중에 프로그램이 꺼졌으면 다시 실행하지 않고 결과를 모른다고 알린다',async()=>{
 const s=server(mission()),r=runner(),dir=folder();await open(s,r,dir).step();r.calls[0].received();
 appendFileSync(join(dir,readdirSync(dir)[0]!),'{"sequence":3,"eve');
 const next=runner(),again=open(s,next,dir);await again.step();await again.step();
 assert.equal(next.calls.length,0);assert.deepEqual(s.got.map(e=>e.kind),['DELIVERED','RECEIVED','FAILED']);assert.deepEqual(s.got[2]!.payload,{code:'RESULT_UNKNOWN'});
});
test('끝낸 결과는 꺼졌다 켜져도 그대로 전한다',async()=>{
 const s=server(mission()),r=runner(),dir=folder(),agent=open(s,r,dir);await agent.step();r.calls[0].received();r.done.resolve(result);await tick();
 const next=runner(),again=open(s,next,dir);await again.step();await again.step();assert.equal(next.calls.length,0);assert.deepEqual(s.got.map(e=>e.kind),['DELIVERED','RECEIVED','ANSWERED']);
});
test('실행하지 못한 이유는 정해진 코드로만 알리고, 원문 오류는 보내지 않는다',async()=>{
 for(const [message,code] of [['CHATGPT_SIGN_IN_REQUIRED','CHATGPT_SIGN_IN_REQUIRED'],['spawn C:\\비밀 EPERM','AGENT_FAILED']] as const){
  const s=server(mission()),r=runner(),agent=open(s,r,folder());await agent.step();r.done.reject(Error(message));await tick();await agent.step();assert.deepEqual(s.got.at(-1)!.payload,{code});
 }
});
test('기한이 지났거나 서버에 없는 임무는 실행을 멈추고 버린다',async()=>{
 for(const end of ['MISSION_EXPIRED','MISSION_NOT_FOUND',null]){
  const s=server(mission()),r=runner(),dir=folder(),agent=open(s,r,dir);await agent.step();if(end)s.state.code=end;else s.state.mission=null;
  await agent.step();assert.equal(r.stops(),1,String(end));assert.deepEqual(readdirSync(dir),[]);s.state.code=null;s.state.mission=null;await agent.step();assert.equal(r.calls.length,1);
 }
});
test('다른 PC나 다른 프로젝트의 임무는 실행하지 않는다',async()=>{
 const m=mission(),snapshot={...m.snapshot,registrationRef:{...identity.registrationRef,id:randomUUID()}},r=runner();
 await assert.rejects(open(server({ref:missionRef(snapshot),snapshot}),r,folder()).step(),{message:'WRITER_REGISTRATION_CONFLICT'});assert.equal(r.calls.length,0);
});
test('프로그램을 끝내면 실행을 멈추고 그 사실을 마지막으로 전한다',async()=>{
 const s=server(mission()),r=runner(),agent=open(s,r,folder());await agent.step();r.calls[0].received();await agent.stop();assert.equal(r.stops(),1);assert.deepEqual(s.got.at(-1)!.payload,{code:'CONNECTOR_STOPPED'});
});

const work='D:\\일\\내 폴더',ask=(command:unknown,more={})=>new ReadOnlyGate(work).decide('item/commandExecution/requestApproval',{command,cwd:work,...more},[]).answer;
test('작업 폴더를 읽는 명령만 허용한다',()=>{
 const wrap=(v:string)=>`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "${v}"`;
 for(const v of ['Get-Content README.md','Get-Content -Raw .\\docs\\설계.md | Select-Object -First 80','Get-ChildItem -Recurse -Filter *.ts','rg -n export src','Select-String -Path src\\*.ts -Pattern main',`Get-Content '${work}\\a.md'`,'[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Content a.md'])assert.equal(ask(wrap(v)),'accept',v);
 for(const v of ['Set-Content a.md x','Get-Content a.md | Set-Content b.md','Get-Content a.md > b.md','Get-Content ..\\x','Get-Content C:\\Users\\x','Get-Content \\\\host\\x','Get-Content a,\\\\host\\x','Get-Content /etc/x','Get-Content ~\\x','Get-Content $env:ACCESS_TOKEN','Get-Content Env:PATH','Get-Content a.md; del a.md','rg --pre del x','rg --hostname-bin x y','node a.js','git log','Get-ChildItem | ForEach-Object { del $_ }','Get-Content (del a)','Get-Content a.md\ndel a.md','Get-Content a`md',''])assert.equal(ask(wrap(v)),'decline',v);
 for(const more of [{cwd:'D:\\일'},{kind:'stdin'},{approvalId:'x'},{networkApprovalContext:{}},{additionalPermissions:{}}])assert.equal(ask('Get-Content a.md',more),'decline',JSON.stringify(more));
 assert.equal(new ReadOnlyGate(work).decide('item/fileChange/requestApproval',{},[{path:'a',kind:{type:'update'}}]).answer,'decline');
});
test('읽기 임무의 권한은 쓰기용과 작업 폴더 쓰기 한 곳만 다르고, 시작 확인도 그 권한으로 한다',async()=>{
 assert.deepEqual(readPermissionSettings.map(v=>v.replaceAll(readPermissions,'anvil')),agentPermissionSettings.map(v=>v.replace('":workspace_roots"="write"','":workspace_roots"="read"')));
 assert.ok(readPermissionSettings.every(v=>codexAgentArguments(true,true).includes(v)));assert.ok(!codexAgentArguments(true,true).some(v=>v.includes('"write"')));
 const seen:any[]=[];await requireReadySandbox({open:async()=>{},call:async(method,p:any)=>{seen.push(p);return method==='windowsSandbox/readiness'?{status:'ready'}:{exitCode:0,stdout:'MODE FullLanguage\nCODEPAGE 65001\n'};}},work,()=>true,readPermissions);assert.equal(seen[1].permissionProfile,readPermissions);
});
test('Codex에는 읽기 권한과 답의 형식을 넘기고, 마지막 답과 세어 본 수만 돌려준다',async()=>{
 const calls:any[]=[],order:string[]=[];let started=false;
 const session:any={tokenSeen:false,call:async(method:string,p:any)=>{calls.push([method,p]);return{thread:{id:'t'}};},turn:async(o:any)=>{calls.push(['turn',o]);o.onStarted('u');o.onItem({type:'commandExecution'});return{turnId:'u',status:'completed',errorCode:null,approvals:[{answer:'decline'}],items:[{type:'agentMessage',text:'살펴보겠습니다'},{type:'commandExecution',status:'completed'},{type:'fileChange',status:'declined'},{type:'agentMessage',text:'{"purpose":"x"}'}]};}};
 const process:any={threads:new Map(),get session(){return started?session:null;},start:async()=>{order.push('start');started=true;},stop:async()=>{order.push('stop');}};
 const run=()=>new CodexMissionRunner({process,cwd:work,ready:async()=>{order.push('ready');}}).run({prompt:'임무',timeoutMs:1000,received:()=>order.push('received'),progress:(c,d)=>order.push(`progress ${c} ${d}`)});
 assert.deepEqual(await run(),{text:'{"purpose":"x"}',commands:1,declined:1,fileChanges:0});assert.deepEqual(order,['ready','start','received','progress 1 0','stop']);assert.equal(process.threads.get('t'),'u');
 assert.equal(calls[0][1].permissions,readPermissions);assert.equal(calls[0][1].ephemeral,true);assert.equal(calls[1][1].permissions,readPermissions);assert.equal(calls[1][1].outputSchema.required.length,6);assert.equal(calls[1][1].timeoutMs,1000);
 const good=session.turn;session.turn=async()=>({status:'failed',errorCode:'usageLimitExceeded',approvals:[],items:[]});await assert.rejects(run(),{message:'AGENT_USAGE_LIMIT_EXCEEDED'});assert.equal(order.at(-1),'stop');
 session.turn=async()=>({status:'completed',errorCode:null,approvals:[],items:[]});await assert.rejects(run(),{message:'AGENT_ANSWER_EMPTY'});
 session.turn=async()=>({status:'completed',errorCode:null,approvals:[],items:[{type:'agentMessage',text:'가'.repeat(30_000)}]});await assert.rejects(run(),{message:'AGENT_ANSWER_TOO_LARGE'});
 session.turn=good;session.tokenSeen=true;await assert.rejects(run(),{message:'AGENT_ANSWER_WITHHELD'});
});
test('로그인을 기다리는 동안 멈추면 바로 끝나고 Codex를 켜지 않는다',async()=>{
 const order:string[]=[],process:any={threads:new Map(),session:null,start:async()=>{order.push('start');},stop:async()=>{order.push('stop');}},runner=new CodexMissionRunner({process,cwd:work,ready:()=>new Promise(()=>{})});
 const running=runner.run({prompt:'임무',timeoutMs:60_000,received:()=>{},progress:()=>{}});await runner.stop();await assert.rejects(running,{message:'AGENT_STOPPED'});assert.ok(!order.includes('start'));
});
