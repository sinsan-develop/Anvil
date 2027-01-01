import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,test} from 'node:test';
import {MissionAgent,type MissionRunner} from '../../../apps/connector/runtime/mission-agent.ts';
import {CodexMissionRunner} from '../../../apps/connector/runtime/codex-mission-runner.ts';
import {draftSchema,missionEnds,missionRef,understandingSchema,readMissionBody,readMissionSnapshot,type MissionEvent} from '../../../contracts/runtime/agent-mission-v1.ts';

const roots:string[]=[],folder=()=>{const v=mkdtempSync(join(tmpdir(),'anvil-run-'));roots.push(v);return v;};after(()=>roots.forEach(v=>rmSync(v,{recursive:true,force:true})));
const hash='a'.repeat(64),ref=()=>({id:randomUUID(),version:1,contentHash:hash}),identity={installationId:randomUUID(),projectId:randomUUID(),registrationRef:ref(),connectorId:randomUUID(),fingerprint:hash},settle=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
const runId=randomUUID(),work=(step:number,more:boolean,change:object={})=>{const now=Date.now(),snapshot=readMissionSnapshot({schemaVersion:1,purpose:'AGENT_MISSION',missionId:randomUUID(),projectId:identity.projectId,mode:'WORK',assignmentRef:ref(),contextBundleRef:null,previousRef:null,registrationRef:identity.registrationRef,prompt:'작업 '+step,understandingRef:ref(),leaseId:randomUUID(),targets:['a.ts'],checks:['npm test'],auto:true,limits:{calls:7},run:{id:runId,step,total:3,more},requestedAt:new Date(now).toISOString(),expiresAt:new Date(now+1_800_000).toISOString(),...change});return{ref:missionRef(snapshot),snapshot};};
/** 서버 역할. 끝난 임무 다음에는 next가 정한 임무를 준다. */
function server(missions:ReturnType<typeof work>[]){
 const got=new Map<string,MissionEvent[]>();let at=0;const state={stop:false};
 return{state,kinds:(n:number)=>(got.get(missions[n]!.ref.id)??[]).map(e=>e.kind),got:(n:number)=>got.get(missions[n]!.ref.id)??[],exchange:async(input:any)=>{
  const body=readMissionBody(input);if(body.missionRef){const all=got.get(body.missionRef.id)??[];all.push(...body.events);got.set(body.missionRef.id,all);if(missions[at]?.ref.id===body.missionRef.id&&missionEnds(all.at(-1)?.kind))at++;}
  const m=missions[at];return{schemaVersion:1 as const,installationId:identity.installationId,projectId:identity.projectId,runtime:{} as any,mission:m?{...m,lastSequence:got.get(m.ref.id)?.length??0,stopRequested:state.stop,decisions:[]}:null,observedAt:new Date().toISOString()};
 }};
}
const evidence=(exitCode:number|null)=>{const at=new Date().toISOString();return{files:[{path:'a.ts',before:null,after:hash}],checks:[{command:'npm test',startedAt:at,finishedAt:at,exitCode,output:'',outputHash:hash}],commit:null,agent:{version:'1',model:'m'}};};
function runner(){const calls:any[]=[],ends:PromiseWithResolvers<any>[]=[];let stops=0;const v:MissionRunner={run:async o=>{const d=Promise.withResolvers<any>();calls.push(o);ends.push(d);return d.promise;},stop:async()=>{stops++;ends.at(-1)?.reject(Error('AGENT_STOPPED'));},count:async()=>0};return{...v,calls,ends,stops:()=>stops};}
const open=(s:ReturnType<typeof server>,w:MissionRunner,notify:(text:string)=>void=()=>{},leaseEnded=()=>false)=>new MissionAgent({identity,directory:folder(),server:s,runner:runner(),writer:w,notify,leaseEnded}),done=(exitCode:number|null=0)=>({text:'끝',commands:1,declined:0,fileChanges:1,evidence:evidence(exitCode)});

test('다음 임무가 이어지면 실행자를 끄지 않고 바로 받고, 이어지지 않으면 끈다',async()=>{
 const w=runner(),s=server([work(1,true),work(2,true)]),agent=open(s,w);await agent.step();assert.deepEqual([w.calls[0].calls,w.calls[0].auto,w.calls[0].keep],[7,true,true]);w.calls[0].received();w.ends[0]!.resolve(done());await settle();
 await agent.step();assert.equal(w.calls.length,2);assert.equal(w.calls[1].prompt,'작업 2');assert.equal(w.stops(),0);w.calls[1].received();w.ends[1]!.resolve(done());await settle();await agent.step();assert.equal(w.stops(),1);
});
test('PC 창은 묻지 않기로 맡긴 작업에 허용해 달라고 하지 않는다',async()=>{
 for(const auto of[true,false]){const said:string[]=[],agent=open(server([work(1,false,{auto})]),runner(),t=>said.push(t));await agent.step();assert.equal(said.some(t=>t.includes('바꾸기 전에 화면에서 허용해 주세요')),!auto,said.join());assert(said[0]!.startsWith('파일 작업을 시작합니다.'));}
});
test('시작할 때의 파일은 받았다는 기록 바로 뒤에 한 번 알린다',async()=>{
 const w=runner(),s=server([work(1,false)]),agent=open(s,w),files=[{path:'a.ts',hash:null}];await agent.step();w.calls[0].baseline(files);await agent.step();assert.deepEqual(s.kinds(0),['DELIVERED']);w.calls[0].received();w.calls[0].received();await agent.step();
 assert.deepEqual(s.kinds(0),['DELIVERED','RECEIVED','BASELINE']);assert.deepEqual(s.got(0)[2]!.payload,{files});
});
test('끝내지 못하거나 중지해도 그때까지의 명령 수를 먼저 남긴다',async()=>{
 for(const stop of [false,true]){
  const w=runner(),s=server([work(1,true)]),agent=open(s,w);await agent.step();w.calls[0].received();await agent.step();w.calls[0].progress(5,1);if(stop){s.state.stop=true;await agent.step();}else w.ends[0]!.reject(Error('AGENT_CALL_LIMIT'));await settle();await agent.step();
  assert.deepEqual(s.kinds(0),['DELIVERED','RECEIVED','PROGRESS',stop?'STOPPED':'FAILED']);assert.deepEqual(s.got(0)[2]!.payload,{commands:5,declined:1});
 }
});
test('정한 시간이 다 되어 끝나면 시간 때문이라고 남긴다',async()=>{
 for(const [left,code] of [[1000,'AGENT_TIME_LIMIT'],[1_800_000,'AGENT_FAILED']] as const){
  const w=runner(),s=server([work(1,false,{expiresAt:new Date(Date.now()+left).toISOString()})]),agent=open(s,w);await agent.step();w.calls[0].received();await agent.step();w.ends[0]!.reject(Error('session closed'));await settle();await agent.step();
  assert.deepEqual(s.got(0).at(-1)!.payload,{code});
 }
});
test('쓰기 권한 기한이 끝나 멈춘 작업은 Agent의 실패가 아니라 권한 때문이라고 남긴다',async()=>{
 for(const [ended,code] of [[true,'WRITER_LEASE_ENDED'],[false,'AGENT_INTERRUPTED']] as const){
  const w=runner(),s=server([work(1,false)]),agent=open(s,w,undefined,()=>ended);await agent.step();w.calls[0].received();await agent.step();w.ends[0]!.reject(Error('AGENT_INTERRUPTED'));await settle();await agent.step();
  assert.deepEqual(s.got(0).at(-1)!.payload,{code});
 }
});
function codex(cwd:string,exitCode=0,commands=1){
 let schema:unknown;const order:string[]=[],asked:string[]=[],does=new Map<string,()=>void>();const session:any={tokenSeen:false,call:async(method:string)=>{order.push(method);does.get(method)?.();return method==='command/exec'?{exitCode,stdout:'',stderr:''}:{thread:{id:'t'},model:'m'};},turn:async(o:any)=>{order.push('turn');schema=o.outputSchema;o.onStarted('u');does.get('turn')?.();for(let n=0;n<commands;n++)o.onItem({type:'commandExecution'});asked.push((await o.gate.decide('item/fileChange/requestApproval',{},[{path:'a.ts',kind:{type:'update'},diff:'x'}])).reason);if(commands>7)await new Promise(()=>{});return{status:'completed',errorCode:null,approvals:[],items:[{type:'agentMessage',text:session.answer??'끝'}]};}};
 const process:any={threads:new Map(),session,count:async()=>0,start:async()=>{order.push('start');},stop:async()=>{order.push('stop');}},r=new CodexMissionRunner({process,cwd});
 return{order,asked,session,schema:()=>schema,on:(at:string,f:()=>void)=>{does.set(at,f);},run:(more:object={})=>r.run({prompt:'p',targets:['a.ts'],checks:['npm test'],calls:7,auto:true,keep:true,baseline:f=>{order.push('baseline '+f.map(v=>v.path+(v.hash?.slice(0,4)??'없음')).join());},approve:async()=>'DECLINE',timeoutMs:60_000,received:()=>{},progress:()=>{},changes:()=>{},...more})};
}
test('이어질 임무가 있고 확인 명령이 모두 통과했을 때만 실행자를 남긴다',async()=>{
 const cwd=folder();writeFileSync(join(cwd,'a.ts'),'');const ok=codex(cwd);await ok.run();assert.deepEqual(ok.order,['baseline a.tse3b0','thread/start','turn','command/exec']);assert.deepEqual(ok.asked,['AUTO']);
 const last=codex(cwd);await last.run({keep:false,auto:false});assert.equal(last.order.at(-1),'stop');assert.deepEqual(last.asked,['HUMAN']);const bad=codex(cwd,1);await bad.run();assert.equal(bad.order.at(-1),'stop');
});
test('정한 명령 수를 넘으면 그 자리에서 멈춘다. 꼭 맞으면 멈추지 않는다',async()=>{
 const over=codex(folder(),0,8);await assert.rejects(over.run(),{message:'AGENT_CALL_LIMIT'});assert.equal(over.order.at(-1),'stop');await codex(folder(),0,7).run();
});
const changed={files:[{path:'a.ts',change:'MODIFIED' as const,diff:'@@ -1,1 +1,1 @@\n-a\n+b',omitted:null}]};
test('바뀐 내용은 답, 실패, 중지 어느 쪽으로 끝나도 마지막 기록 바로 앞에 한 번 남는다',async()=>{
 for(const end of ['ANSWERED','FAILED','STOPPED'] as const){
  const w=runner(),s=server([work(1,false)]),agent=open(s,w);await agent.step();w.calls[0].received();await agent.step();w.calls[0].changes(changed);
  if(end==='ANSWERED')w.ends[0]!.resolve(done());else if(end==='FAILED')w.ends[0]!.reject(Error('AGENT_CALL_LIMIT'));else{s.state.stop=true;await agent.step();}await settle();await agent.step();
  assert.deepEqual(s.kinds(0),['DELIVERED','RECEIVED',...(end==='ANSWERED'?['EVIDENCE']:[]),'CHANGES',end]);assert.deepEqual(s.got(0).find(e=>e.kind==='CHANGES')!.payload,changed);
 }
});
test('Agent가 지시를 받기 전에 끝난 작업과 비교하지 못한 작업에는 바뀐 내용이 없다',async()=>{
 const w=runner(),s=server([work(1,false)]),agent=open(s,w);await agent.step();w.calls[0].changes(changed);w.ends[0]!.reject(Error('AGENT_NOT_STARTED'));await settle();await agent.step();assert.deepEqual(s.kinds(0),['DELIVERED','FAILED']);
 const w2=runner(),s2=server([work(1,false)]),other=open(s2,w2);await other.step();w2.calls[0].received();w2.ends[0]!.resolve(done());await settle();await other.step();assert.deepEqual(s2.kinds(0),['DELIVERED','RECEIVED','EVIDENCE','ANSWERED']);
});
test('바뀐 내용은 확인 명령이 끝나고 실행자를 멈춘 뒤에 비교하고, 실패해도 그때까지 바뀐 것을 남긴다',async()=>{
 for(const fail of [false,true]){
  const cwd=folder(),c=codex(cwd,0,fail?8:1),got:any[]=[];writeFileSync(join(cwd,'a.ts'),'처음\n');c.on('command/exec',()=>writeFileSync(join(cwd,'a.ts'),'확인 명령이 바꿈\n'));c.on('turn',()=>writeFileSync(join(cwd,'a.ts'),'고침\n'));
  const run=c.run({keep:false,changes:(v:any)=>{c.order.push('changes');got.push(v);}});if(fail)await assert.rejects(run,{message:'AGENT_CALL_LIMIT'});else await run;
  assert.deepEqual(c.order.slice(-2),['stop','changes']);assert.equal(got.length,1);assert.match(got[0].files[0].diff,fail?/^-처음\n\+고침$/m:/^-처음\n\+확인 명령이 바꿈$/m);
 }
});
test('로그인 정보가 나타난 대화에서는 바뀐 내용을 보내지 않고, 읽기 임무는 비교하지 않는다',async()=>{
 const cwd=folder(),c=codex(cwd),got:any[]=[];writeFileSync(join(cwd,'a.ts'),'1\n');c.on('turn',()=>{writeFileSync(join(cwd,'a.ts'),'2\n');c.session.tokenSeen=true;});await assert.rejects(c.run({changes:(v:any)=>got.push(v)}),{message:'AGENT_ANSWER_WITHHELD'});assert.deepEqual(got[0].files,[{path:'a.ts',change:'MODIFIED',diff:null,omitted:'SECRET'}]);
 const read=codex(cwd),none:any[]=[];await read.run({targets:null,watch:['a.ts'],checks:[],calls:null,changes:(v:any)=>none.push(v)}).catch(()=>{});assert.equal(none.length,0);
});
test('비교하지 못해도 답과 증거는 그대로 올라간다',async()=>{
 const cwd=folder(),c=codex(cwd),got:any[]=[];writeFileSync(join(cwd,'a.ts'),'1\n');const v=await c.run({changes:()=>{got.push(1);throw Error('x');}});assert.equal(v.text,'끝');assert.ok(v.evidence);assert.equal(got.length,1);
});
const checking=(change:object={})=>{const now=Date.now(),snapshot=readMissionSnapshot({schemaVersion:1,purpose:'AGENT_MISSION',missionId:randomUUID(),projectId:identity.projectId,mode:'CHECK',assignmentRef:ref(),contextBundleRef:null,previousRef:null,registrationRef:identity.registrationRef,subjectRef:ref(),files:[{path:'a.ts',hash}],limits:{calls:30},prompt:'검수',requestedAt:new Date(now).toISOString(),expiresAt:new Date(now+600_000).toISOString(),...change});return{ref:missionRef(snapshot),snapshot} as any;};
test('검수 초안은 읽기 실행자로만 켜고, 끝났을 때의 파일과 명령 한도를 함께 준다',async()=>{
 const reader=runner(),writer=runner(),s=server([checking()]),said:string[]=[],agent=new MissionAgent({identity,directory:folder(),server:s,runner:reader,writer,notify:t=>said.push(t)});await agent.step();
 assert.equal(writer.calls.length,0);const [o]=reader.calls;assert.deepEqual([o.targets,o.calls,o.checks,o.keep,o.auto,o.watch,o.expected],[null,30,[],false,false,[],[{path:'a.ts',hash}]]);assert.equal(agent.writing,false);assert.match(said[0]!,/검수/);
 o.received();o.progress(2,0);reader.ends[0]!.resolve({text:'{}',commands:2,declined:0,fileChanges:0,evidence:null});await settle();await agent.step();assert.deepEqual(s.kinds(0),['DELIVERED','RECEIVED','ANSWERED']);
});
test('검수 초안도 중지할 수 있고, 바뀐 내용이나 시작할 때의 파일은 적지 않는다',async()=>{
 const reader=runner(),s=server([checking()]),agent=new MissionAgent({identity,directory:folder(),server:s,runner:reader,writer:runner(),notify:()=>{}});await agent.step();reader.calls[0].received();await agent.step();s.state.stop=true;await agent.step();await settle();await agent.step();assert.deepEqual(s.kinds(0),['DELIVERED','RECEIVED','STOPPED']);assert.equal(reader.stops(),1);
});
test('작업이 끝난 뒤 파일이 바뀌었으면 Codex를 켜지 않고, 검수하는 사이 바뀌었으면 답을 버린다',async()=>{
 const cwd=folder(),file=join(cwd,'a.ts'),of=(t:string)=>createHash('sha256').update(t).digest('hex'),more=(h:string|null)=>({targets:null,checks:[],calls:30,auto:false,keep:false,expected:[{path:'a.ts',hash:h}]});writeFileSync(file,'끝');
 const before=codex(cwd);await assert.rejects(before.run(more(of('다름'))),{message:'DRAFT_FILES_CHANGED'});assert(!before.order.includes('start')&&!before.order.includes('turn'),before.order.join());
 const gone=codex(cwd);await assert.rejects(gone.run(more(null)),{message:'DRAFT_FILES_CHANGED'});
 const ok=codex(cwd);const v=await ok.run(more(of('끝')));assert.equal(v.evidence,null);assert.deepEqual(ok.order,['start','thread/start','turn','stop']);assert.equal(ok.schema(),draftSchema);
 const during=codex(cwd);during.on('turn',()=>writeFileSync(file,'그 사이'));await assert.rejects(during.run(more(of('끝'))),{message:'DRAFT_FILES_CHANGED'});assert.equal(during.order.at(-1),'stop');
});
test('검수도 명령 수를 넘으면 멈추고, 이해 확인은 지금처럼 명령 수를 세지 않는다',async()=>{
 const cwd=folder();writeFileSync(join(cwd,'a.ts'),'');const o={targets:null,checks:[],auto:false,keep:false};const over=codex(cwd,0,8);await assert.rejects(over.run({...o,calls:7}),{message:'AGENT_CALL_LIMIT'});
 const read=codex(cwd,0,7);await read.run({...o,calls:null});assert.equal(read.schema(),understandingSchema);
});
test('검수 초안의 답에 작업 폴더의 비밀값이 있으면 그 칸을 가리고, 다른 임무의 답은 그대로 둔다',async()=>{
 const cwd=folder(),p='hunter'+'22',text=`const config={password:"${p}"};\n`,hash=createHash('sha256').update(text).digest('hex'),answer=JSON.stringify({access:{result:'FIX',reason:'코드에 비밀번호가 있음',evidence:'a.ts 1행 '+p}});writeFileSync(join(cwd,'a.ts'),text);
 const draft=codex(cwd);draft.session.answer=answer;const v=await draft.run({targets:null,checks:[],calls:30,auto:false,keep:false,expected:[{path:'a.ts',hash}]});assert(!v.text.includes(p),v.text);assert.match(v.text,/코드에 비밀번호가 있음/);
 const read=codex(cwd);read.session.answer=answer;assert.equal((await read.run({targets:null,checks:[],calls:null,auto:false,keep:false})).text,answer);
});
