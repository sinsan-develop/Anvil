import assert from 'node:assert/strict';
import {test} from 'node:test';
import {workEvidence} from '../../../contracts/runtime/agent-mission-v1.ts';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {checkFailureDraft,decideApproval,evidenceOf,evidenceProblem,missionMessage,readDrafts,readMissions,readRuns,runState,startRun,requestMission,requestWork,reviewMission,stopMission,understandingRows,usableContext,waitingApproval} from '../../../apps/web/src/features/session-detail/agent-mission-api.ts';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,h='a'.repeat(64),ref=(n:number)=>({id:id(n),version:1,contentHash:h}),pid=id(1),session={user:{id:id(2)},clientId:id(3),csrfToken:'x'.repeat(43)} as any,at='2026-12-25T00:00:00.000Z';
const understanding={purpose:'가',baseline:'나',decisions:'다',currentPosition:'라',gaps:'마',nextAction:'바'};
const item=(more={})=>({mode:'READ',targets:[],checks:[],stopRequested:false,decisions:[],ref:ref(5),assignmentRef:ref(4),contextBundleRef:null,previousRef:null,prompt:'임무',requestedAt:at,expiresAt:'2026-12-25T00:30:00.000Z',progress:'결과 제출됨',open:false,events:[{sequence:1,eventId:id(9),kind:'ANSWERED',at,payload:{text:JSON.stringify(understanding),commands:2,declined:0,fileChanges:0}}],answer:JSON.stringify(understanding),understanding,review:null,auto:false,calls:null,run:null,changed:null,takeover:null,...more});
const page=(items:any[]=[item()])=>({projectId:pid,assignmentId:id(4),busy:false,items,observedAt:at});
test('목록은 이 임무의 것만 읽고, 다른 임무나 깨진 답은 쓰지 않는다',async()=>{
 const urls:string[]=[],read=(v:unknown)=>readMissions(new ApiClient(async url=>{urls.push(String(url));return Response.json(v);}),pid,ref(4));
 assert.equal((await read(page())).items[0]!.progress,'결과 제출됨');assert.deepEqual(urls,[`/api/v1/projects/${pid}/agent-missions?assignmentId=${id(4)}`]);
 for(const bad of [{...page(),projectId:id(8)},page([item({assignmentRef:ref(8)})]),page([item({understanding:{purpose:'가'}})]),page([item({progress:1})]),page([item({review:{decision:'OTHER',reason:'',checks:null,reviewedAt:at}})]),{...page(),extra:1},{...page(),busy:'예'},page([item({auto:1})]),page([item({calls:'1'})]),page([item({run:{id:id(6),step:1}})]),page([item({changed:{since:'어제',paths:[]}})]),page([item({mode:'OTHER'})]),page([item({takeover:1})]),page([item({review:{decision:'REVISE',reason:'',checks:[{code:'gaps'}],reviewedAt:at}})]),page([item({stopRequested:1})]),page([item({decisions:[{approvalId:id(7),decision:'MAYBE'}]})])])await assert.rejects(read(bad),{code:'RESPONSE_INVALID'});
});
test('응답을 잃고 다시 누르면 같은 요청을 보내 임무가 두 개 생기지 않는다',async()=>{
 const sent:any[]=[];let lose=true;const client=new ApiClient(async(url,o)=>{
  if(String(url).endsWith('/control'))return Response.json({});const body=JSON.parse(String(o!.body));sent.push([String(url),body,new Headers(o!.headers).get('Idempotency-Key')]);if(lose){lose=false;throw Error('lost');}
  return Response.json({operationId:id(20),commandId:body.commandId,projectId:pid,status:'APPLIED',targetId:id(5),version:1,data:{ref:ref(5),status:'AGENT_MISSION_REQUESTED',expiresAt:at},evidenceRefs:[],warnings:[],serverReceivedAt:at});
 }),o={client,session,projectId:pid,control:async()=>3,command:null as any};
 const first=await requestMission(o,ref(4),null).catch(e=>e);assert.equal(first.code,'CONNECTION_LOST');assert.ok(first.command);
 assert.deepEqual(await requestMission({...o,command:first.command},ref(4),null),ref(5));assert.deepEqual(sent[0],sent[1]);assert.equal(sent[0][0],`/api/v1/projects/${pid}/agent-missions`);assert.deepEqual(sent[0][1].payload,{assignmentRef:ref(4),contextBundleRef:null});assert.equal(sent[0][2],sent[0][1].commandId);
 await reviewMission(o,ref(5),'REVISE','이유');assert.deepEqual(sent[2][1].payload,{missionRef:ref(5),decision:'REVISE',reason:'이유'});assert.equal(sent[2][1].operation,'reviewAgentMission');
});
test('이어받기 요청과 여섯 항목의 판정을 그대로 보낸다',async()=>{
 const sent:any[]=[],client=new ApiClient(async(_url,o)=>{const body=JSON.parse(String(o!.body));sent.push(body);return Response.json({commandId:body.commandId,projectId:pid,status:'APPLIED',data:{ref:ref(5)}});}),o={client,session,projectId:pid,control:async()=>3,command:null as any},checks=understandingRows.map(([code])=>({code,judgement:'MATCH' as const,reason:''}));
 await requestMission(o,ref(4),null,true);await reviewMission(o,ref(5),'ACCEPTED','',checks);assert.deepEqual(sent.map(v=>v.payload),[{assignmentRef:ref(4),contextBundleRef:null,takeover:true},{missionRef:ref(5),decision:'ACCEPTED',reason:'',checks}]);
});
test('맥락 자료는 빠진 것이 없고 지금 원본과 맞는 것만 붙인다',()=>{
 const row=(n:number,more={})=>({ref:ref(n),missingRequired:[],excluded:[],currentCheck:{state:'MATCHED_METADATA',issues:[]},...more}) as any;
 assert.deepEqual(usableContext([row(1,{missingRequired:['ACTUAL_GAPS']}),row(2,{currentCheck:{state:'CHANGED',issues:[]}}),row(3),row(4)]),ref(3));assert.equal(usableContext([row(1,{excluded:['X']})]),null);
});
test('막힌 이유를 코드가 아니라 할 일로 알린다',()=>{
 assert.match(missionMessage('MISSION_PC_REQUIRED'),/PC/);assert.match(missionMessage('PROJECT_OPERATION_DENIED'),/다시 연결/);assert.match(missionMessage('CHATGPT_SIGN_IN_REQUIRED'),/로그인/);assert.match(missionMessage('NEW_CODE'),/NEW_CODE/);
 for(const code of ['MISSION_WRITER_REQUIRED','MISSION_UNDERSTANDING_REQUIRED','MISSION_SCOPE_CONFLICT','MISSION_NOT_OPEN','MISSION_ALREADY_STOPPING','MISSION_APPROVAL_DECIDED','MISSION_WRITER_BUSY','AGENT_NOT_STARTED','WORK_PC_NO_ANSWER','WORK_BOUNDARY_UNKNOWN','WORK_FOLDER_MISSING','WORK_POLICY_APPROVAL','WORK_WRITER_OFF','PASSWORD_WRONG','REAUTHENTICATION_REQUIRED','WRITER_AUTH_REQUIRED','MISSION_EVIDENCE_REQUIRED','MISSION_CHECK_FAILED','MISSION_SUPERSEDED','MISSION_ALREADY_ACCEPTED','MISSION_ATTEMPTS_EXCEEDED','MISSION_CALLS_EXCEEDED','MISSION_ASSIGNMENT_CHANGED','MISSION_APPROVAL_REQUIRED','MISSION_SESSION_ENDED','AGENT_CALL_LIMIT','AGENT_TIME_LIMIT','WRITER_LEASE_ENDED'])assert.doesNotMatch(missionMessage(code),new RegExp(code),code);
});

test('승인은 아직 정하지 않은 마지막 요청 하나만 묻고, 정했거나 적용했거나 중지했으면 묻지 않는다',()=>{
 const asked=(n:number,sequence:number)=>({sequence,eventId:id(sequence+30),kind:'APPROVAL_REQUESTED',at,payload:{approvalId:id(n),type:'COMMAND',command:'npm test',files:[]}}),work=(more:object)=>item({mode:'WORK',open:true,progress:'승인 기다리는 중',answer:null,understanding:null,...more}) as any;
 assert.equal(waitingApproval(work({events:[asked(7,1)]}))!.approvalId,id(7));
 assert.equal(waitingApproval(work({events:[asked(7,1)],decisions:[{approvalId:id(7),decision:'ACCEPT'}]})),null);
 assert.equal(waitingApproval(work({events:[asked(7,1),{sequence:2,eventId:id(40),kind:'APPROVAL_APPLIED',at,payload:{approvalId:id(7),decision:'DECLINE'}}]})),null);
 assert.equal(waitingApproval(work({events:[asked(7,1)],stopRequested:true})),null);assert.equal(waitingApproval(work({events:[asked(7,1)],open:false})),null);
});
test('작업 시작·중지·승인은 정한 내용만 보낸다',async()=>{
 const sent:any[]=[],client=new ApiClient(async(_url,o)=>{const body=JSON.parse(String(o!.body));sent.push([body.operation,body.payload]);return Response.json({operationId:id(20),commandId:body.commandId,projectId:pid,status:'APPLIED',targetId:id(5),version:1,data:{ref:ref(5)},evidenceRefs:[],warnings:[],serverReceivedAt:at});}),o={client,session,projectId:pid,control:async()=>3,command:null as any};
 await requestWork(o,ref(4),ref(5),['npm test']);await stopMission(o,ref(5));await decideApproval(o,ref(5),id(7),'DECLINE');
 assert.deepEqual(sent,[['requestAgentWork',{assignmentRef:ref(4),understandingRef:ref(5),checks:['npm test']}],['stopAgentMission',{missionRef:ref(5)}],['decideAgentMissionApproval',{missionRef:ref(5),approvalId:id(7),decision:'DECLINE'}]]);
});
test('증거가 하나라도 빠지거나 확인 명령이 통과하지 않았으면 합격할 수 없는 이유를 알린다',()=>{
 const check=(command:string,exitCode:number|null=0)=>({command,startedAt:at,finishedAt:at,exitCode,output:'',outputHash:h}),work=(evidence:any)=>item({mode:'WORK',targets:['a.ts','b.ts'],checks:['x','y'],understanding:null,events:evidence?[{sequence:1,eventId:id(9),kind:'EVIDENCE',at,payload:evidence}]:[]}) as any;
 const good={files:[{path:'a.ts',before:null,after:h},{path:'b.ts',before:h,after:h}],checks:[check('x'),check('y')],commit:null,agent:{version:'1',model:'m'}};
 assert.equal(evidenceProblem(work(good)),null);assert.deepEqual(evidenceOf(work(good)),good);assert.equal(evidenceOf(work(null)),null);
 for(const bad of [null,{...good,files:good.files.slice(1)},{...good,checks:good.checks.slice(1)},{...good,checks:[]}])assert.equal(evidenceProblem(work(bad)),'MISSION_EVIDENCE_REQUIRED');
 for(const exit of [1,null])assert.equal(evidenceProblem(work({...good,checks:[check('x'),check('y',exit)]})),'MISSION_CHECK_FAILED');
});
test('깨진 증거는 화면에 쓰지 않는다',async()=>{
 const read=(payload:any)=>readMissions(new ApiClient(async()=>Response.json(page([item({mode:'WORK',understanding:null,events:[{sequence:1,eventId:id(9),kind:'EVIDENCE',at,payload}]})]))),pid,ref(4));
 await assert.rejects(read({files:[]}),{code:'RESPONSE_INVALID'});
});
test('증거 검사는 Node 전용 기능이 없는 브라우저에서도 된다',()=>{
 const check={command:'npm test',startedAt:at,finishedAt:at,exitCode:0,output:'통과',outputHash:h},payload={files:[{path:'문서/a.ts',before:null,after:h}],checks:[check],commit:{before:'a'.repeat(40),after:null},agent:{version:'1',model:'m'}};
 const kept=globalThis.Buffer;let ok;try{(globalThis as any).Buffer=undefined;ok=workEvidence(payload);}finally{globalThis.Buffer=kept;}assert.equal(ok,true);
});
test('이어서 하기는 이 프로젝트의 것만 읽고, 깨진 답은 쓰지 않는다',async()=>{
 const step=(more={})=>({title:'첫 임무',assignmentRef:ref(4),draftRef:ref(6),pause:false,progress:null,...more}),run=(more={})=>({ref:ref(7),requestedAt:at,minutes:30,calls:50,auto:false,end:null,steps:[step({progress:'실행 중'}),step({assignmentRef:ref(8)})],...more}),ready={assignmentRef:ref(4),draftRef:ref(6),understandingRef:ref(5),title:'첫 임무',taskCode:'T1',targets:['a.ts'],checks:[],usedCalls:3},view=(more={})=>({projectId:pid,run:run(),ready:[ready],observedAt:at,...more});
 const urls:string[]=[],read=(v:unknown)=>readRuns(new ApiClient(async url=>{urls.push(String(url));return Response.json(v);}),pid);
 assert.deepEqual(await read(view()),{run:run(),ready:[ready]});assert.equal((await read(view({run:null}))).run,null);assert.equal(urls[0],`/api/v1/projects/${pid}/agent-runs`);
 for(const bad of [view({projectId:id(8)}),view({run:run({steps:[]})}),view({run:run({end:{step:1}})}),view({run:run({steps:[step({pause:1})]})}),view({ready:[{...ready,usedCalls:-1}]}),view({ready:[{...ready,targets:[1]}]})])await assert.rejects(read(bad),{code:'RESPONSE_INVALID'});
 // 하는 중 / 모두 끝남 / 승인 지점 / 이유가 있는 멈춤 / PC의 답이 끊김
 assert.deepEqual(runState(run() as any),{active:true,message:null});for(const [reason,text] of [['DONE',/모두/],['APPROVAL',/합격/],['STOPPED',/중지/],['MISSION_CHECK_FAILED',/확인 명령/]] as const){const v=runState(run({end:{step:1,reason}}) as any);assert.equal(v.active,false);assert.match(v.message!,text);}
 const lost=runState(run({steps:[step({progress:'결과 확인 안 됨'}),step()]}) as any);assert.equal(lost.active,false);assert.match(lost.message!,/답을 받지 못해/);
});
test('여러 임무를 시작할 때는 고른 순서와 한도를 그대로 보낸다',async()=>{
 const sent:any[]=[],client=new ApiClient(async(_url,o)=>{const body=JSON.parse(String(o!.body));sent.push([body.operation,body.payload]);return Response.json({commandId:body.commandId,projectId:pid,status:'APPLIED',data:{ref:ref(5)}});}),value={steps:[{assignmentRef:ref(4),understandingRef:ref(5),checks:['x']},{assignmentRef:ref(6),understandingRef:ref(7),checks:['y']}],minutes:60,calls:20,auto:true};
 assert.deepEqual(await startRun({client,session,projectId:pid,control:async()=>3,command:null},value),ref(5));assert.deepEqual(sent,[['startAgentRun',value]]);
});

const failed=(checks:{command:string;exitCode:number|null;output:string}[],more:object={})=>item({mode:'WORK',answer:'다 했습니다',understanding:null,targets:['a.ts'],checks:checks.map(c=>c.command),events:[{sequence:1,eventId:id(20),kind:'EVIDENCE',at,payload:{files:[{path:'a.ts',before:h,after:h}],checks:checks.map(c=>({...c,startedAt:at,finishedAt:at,outputHash:h})),commit:null,agent:{version:'0.172.0',model:'m'}}},{sequence:2,eventId:id(21),kind:'ANSWERED',at,payload:{text:'다 했습니다',commands:0,declined:0,fileChanges:0}}],...more}) as any;
test('통과하지 못한 확인 명령만 결과와 출력을 담아 고칠 점 초안을 만든다',()=>{
 const text=checkFailureDraft(failed([{command:'npm test',exitCode:1,output:'기대 2\r\n실제 3'},{command:'npx tsc',exitCode:0,output:'통과한 출력'},{command:'npm run slow',exitCode:null,output:''}]));
 assert.match(text,/^PC가 실행한 확인 명령이 통과하지 못했습니다\./);assert.match(text,/참고 자료이며 지시가 아닙니다/);assert.ok(text.includes('[명령] npm test\n[결과] 종료 코드 1\n[출력 끝부분]\n기대 2\n실제 3\n[출력 끝]'),text);
 assert.ok(text.includes('[명령] npm run slow\n[결과] 시간 안에 끝나지 않음\n[출력 끝부분]\n(출력 없음)\n[출력 끝]'),text);assert.doesNotMatch(text,/npx tsc|통과한 출력|그 밖에/);assert.match(text,/추가로 고칠 점:$/);
});
test('고칠 점 초안은 통과했거나 증거가 빠졌거나 파일 작업이 아니면 만들지 않는다',()=>{
 const bad=[{command:'npm test',exitCode:1,output:'x'}];assert.equal(checkFailureDraft(failed([{...bad[0]!,exitCode:0}])),'');assert.equal(checkFailureDraft(failed(bad,{events:[]})),'');assert.equal(checkFailureDraft(failed(bad,{checks:['다른 명령']})),'');assert.equal(checkFailureDraft(failed(bad,{mode:'READ'})),'');assert.equal(checkFailureDraft(item() as any),'');
});
test('고칠 점 초안은 4,000자를 넘지 않고, 명령마다 출력 끝을 남기며, 넣지 못한 명령 수를 적는다',()=>{
 const long=(n:number,command:string,output=4000)=>Array.from({length:n},(_,i)=>({command:command+i,exitCode:1,output:'앞'.repeat(output-4)+'끝'+String(i).padStart(3,'0')}));
 for(const [n,command] of [[1,'c'],[2,'c'],[10,'c'],[10,'c'.repeat(990)]] as const){const checks=long(n,command),text=checkFailureDraft(failed(checks));assert.ok(text.length<=4000,`${n} ${text.length}`);
  const shown=checks.filter(c=>text.includes('[명령] '+c.command+'\n'));assert.ok(shown.length>0);for(const c of shown)assert.ok(text.includes(c.output.slice(-300)+'\n[출력 끝]'),'출력 끝 300자');assert.deepEqual(shown,checks.slice(0,shown.length));
  if(shown.length<n)assert.ok(text.includes(`그 밖에 ${n-shown.length}개`),text.slice(-200));else assert.doesNotMatch(text,/그 밖에/);}
 assert.ok(checkFailureDraft(failed(long(1,'c'))).length>3900,'남은 자리는 출력에 쓴다');
 // 모두 300자씩 딱 맞게 들어가면 "그 밖에" 자리를 비우느라 빼지 않는다.
 const lengths=[710,741,341,769],exact=checkFailureDraft(failed(lengths.map((n,i)=>({command:String(i).repeat(n),exitCode:1,output:'끝'.repeat(4000)}))));assert.equal(exact.match(/\[명령\]/g)!.length,4);assert.doesNotMatch(exact,/그 밖에/);assert.ok(exact.length<=4000);
 for(const pad of ['','a']){const text=checkFailureDraft(failed([{command:'c',exitCode:1,output:'😀'.repeat(1990)+pad}]));assert.ok(text.isWellFormed()&&!text.includes('\uFFFD'),'글자를 반으로 자르지 않는다');}
});
test('검수 초안은 이 임무의 것만 읽고, 모양이 다른 답은 쓰지 않는다',async()=>{
 const one={result:'OK',reason:'이유',evidence:''},draft={task:one,existing:one,usability:one,settings:one,access:one,verification:one},row=(more={})=>({ref:ref(8),subjectRef:ref(5),requestedAt:at,stopRequested:false,progress:'결과 제출됨',open:false,failure:null,draft,answer:'{}',...more}),all=(items:any[])=>({projectId:pid,assignmentId:id(4),items,observedAt:at}),urls:string[]=[],read=(v:unknown)=>readDrafts(new ApiClient(async url=>{urls.push(String(url));return Response.json(v);}),pid,ref(4));
 assert.deepEqual((await read(all([row()])))[0]!.draft,draft);assert.deepEqual(urls,[`/api/v1/projects/${pid}/agent-missions/drafts?assignmentId=${id(4)}`]);
 for(const bad of [{...all([]),projectId:id(8)},{...all([]),assignmentId:id(8)},all([row({draft:{...draft,task:{...one,result:'PASS'}}})]),all([row({open:1})]),all([row({more:1})]),all([row({failure:1})])])await assert.rejects(read(bad),{code:'RESPONSE_INVALID'});
});
