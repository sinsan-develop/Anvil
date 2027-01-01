import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalJson,contentHash} from '../../../contracts/canonical.ts';
import {draftOf,missionExchangeBytes,missionProgress,missionRef,readMissionBody,readMissionExchange,readMissionReply,readMissionSnapshot,understandingOf,type MissionEvent} from '../../../contracts/runtime/agent-mission-v1.ts';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,ref=(n:number)=>({id:id(n),version:1,contentHash:String(n).repeat(64).slice(0,64)}),at='2026-12-25T00:00:00.000Z';
const event=(sequence:number,kind:MissionEvent['kind'],payload:object={}):any=>({sequence,eventId:id(100+sequence),kind,at,payload});
const request={schemaVersion:1,purpose:'MISSION_EXCHANGE',installationId:id(1),projectId:id(2),registrationRef:ref(3),bodyHash:'a'.repeat(64),nonce:'A'.repeat(43),issuedAt:at,expiresAt:'2026-12-25T00:00:30.000Z'};
const answer={purpose:'목적',baseline:'기준',decisions:'결정',currentPosition:'지금',gaps:'부족',nextAction:'다음'};

test('PC 왕복 문서는 정한 칸과 60초 안의 기한만 받고 서명 바이트에 용도를 넣는다',()=>{
 assert.deepEqual(readMissionExchange(request),request);
 assert.equal(missionExchangeBytes(request).toString('utf8'),'ANVIL_MISSION_EXCHANGE_V1\0'+canonicalJson(request));
 for(const bad of [{...request,extra:1},{...request,purpose:'WRITER_REQUEST_READ'},{...request,nonce:'짧음'},{...request,bodyHash:'x'},{...request,expiresAt:at},{...request,expiresAt:'2026-12-25T00:01:00.001Z'}])assert.throws(()=>readMissionExchange(bad),/MISSION_INPUT_INVALID/);
});
test('진행 기록은 순번이 이어지고 종류마다 정한 내용만 담는다',()=>{
 const ok=[event(1,'DELIVERED'),event(2,'RECEIVED'),event(3,'PROGRESS',{commands:2,declined:1}),event(4,'ANSWERED',{text:JSON.stringify(answer),commands:2,declined:1,fileChanges:0})];
 assert.deepEqual(readMissionBody({missionRef:ref(4),events:ok}).events,ok);assert.deepEqual(readMissionBody({missionRef:null,events:[]}),{missionRef:null,events:[]});
 for(const events of [[event(1,'DELIVERED'),event(3,'RECEIVED')],[event(1,'OTHER' as any)],[event(1,'DELIVERED',{note:'x'})],[event(1,'ANSWERED',{text:'',commands:0,declined:0,fileChanges:0})],[event(1,'ANSWERED',{text:'가'.repeat(30000),commands:0,declined:0,fileChanges:0})],[event(1,'FAILED',{code:'소문자'})]])assert.throws(()=>readMissionBody({missionRef:ref(4),events}),/MISSION_INPUT_INVALID/);
 assert.throws(()=>readMissionBody({missionRef:null,events:[ok[0]]}),/MISSION_INPUT_INVALID/);
});
test('상태 문구는 실제로 받은 기록에서만 나온다',()=>{
 const s=(kinds:MissionEvent['kind'][],expired=false,reviewed=false)=>missionProgress(kinds,expired,reviewed);
 assert.equal(s([]),'요청함');assert.equal(s(['DELIVERED']),'전달됨');assert.equal(s(['DELIVERED','RECEIVED']),'Agent가 받음');assert.equal(s(['DELIVERED','RECEIVED','PROGRESS']),'실행 중');
 assert.equal(s(['DELIVERED','RECEIVED','ANSWERED']),'결과 제출됨');assert.equal(s(['DELIVERED','RECEIVED','ANSWERED'],true,true),'검수 완료');assert.equal(s(['DELIVERED','FAILED']),'끝내지 못함');
 assert.equal(s([],true),'전달되지 않음');assert.equal(s(['DELIVERED','RECEIVED'],true),'결과 확인 안 됨');
});
test('답이 정한 여섯 칸이 아니면 꾸며 내지 않고 null이다',()=>{
 assert.deepEqual(understandingOf(JSON.stringify(answer)),answer);
 for(const bad of ['그냥 글',JSON.stringify({...answer,gaps:1}),JSON.stringify({purpose:'x'}),'null'])assert.equal(understandingOf(bad),null);
});
test('PC는 서버가 준 임무의 해시와 프로젝트가 맞을 때만 받는다',()=>{
 const snapshot={schemaVersion:1,purpose:'AGENT_MISSION',missionId:id(5),projectId:id(2),mode:'READ',assignmentRef:ref(6),contextBundleRef:null,previousRef:null,registrationRef:ref(3),prompt:'임무를 설명해 주세요.',requestedAt:at,expiresAt:'2026-12-25T00:30:00.000Z'} as const;
 const runtime={agent:'CODEX',version:'0.172.0',executableSha256:'a'.repeat(64),helperSourceSha256:'b'.repeat(64),isolation:'WINDOWS_MXC'},reply={schemaVersion:1,installationId:id(1),projectId:id(2),runtime,mission:{ref:missionRef(snapshot),snapshot,lastSequence:0,stopRequested:false,decisions:[]},observedAt:at};
 assert.equal(missionRef(snapshot).contentHash,contentHash(canonicalJson(snapshot)));assert.deepEqual(readMissionReply(reply),reply);assert.equal(readMissionReply({...reply,mission:null}).mission,null);
 for(const mission of [{...reply.mission,snapshot:{...snapshot,prompt:'바뀜'}},{...reply.mission,lastSequence:-1}])assert.throws(()=>readMissionReply({...reply,mission}),/MISSION_INPUT_INVALID/);
 assert.throws(()=>readMissionReply({...reply,projectId:id(9)}),/MISSION_INPUT_INVALID/);
});
const approval=(more={})=>({approvalId:id(50),type:'COMMAND',command:'npm test',files:[],...more}),change=(more={})=>({path:'src/a.ts',change:'UPDATE',diff:'-a\n+b',...more});
test('승인 요청은 사람이 볼 내용을 다 담고, 담지 못하면 만들지 않는다',()=>{
 const ok=[event(1,'APPROVAL_REQUESTED',approval()),event(2,'APPROVAL_REQUESTED',approval({type:'FILE_CHANGE',command:null,files:[change()]})),event(3,'APPROVAL_APPLIED',{approvalId:id(50),decision:'ACCEPT'}),event(4,'STOPPED',{processes:0}),event(5,'STOPPED',{processes:null})];
 assert.deepEqual(readMissionBody({missionRef:ref(4),events:ok}).events,ok);
 for(const bad of [approval({command:null}),approval({command:' '}),approval({files:[change()]}),approval({type:'FILE_CHANGE'}),approval({type:'FILE_CHANGE',command:null}),approval({type:'FILE_CHANGE',command:null,files:[change({change:'MOVE'})]}),approval({command:'x'.repeat(100_001)}),approval({approvalId:'x'})])assert.throws(()=>readMissionBody({missionRef:ref(4),events:[event(1,'APPROVAL_REQUESTED',bad)]}),/MISSION_INPUT_INVALID/);
 for(const [kind,payload] of [['APPROVAL_APPLIED',{approvalId:id(50),decision:'MAYBE'}],['STOPPED',{processes:-1}],['STOPPED',{}]] as const)assert.throws(()=>readMissionBody({missionRef:ref(4),events:[event(1,kind,payload)]}),/MISSION_INPUT_INVALID/);
});
test('승인 대기와 중지는 받은 기록과 저장된 요청으로만 보여 준다',()=>{
 const run:MissionEvent['kind'][]=['DELIVERED','RECEIVED'];
 assert.equal(missionProgress([...run,'APPROVAL_REQUESTED','PROGRESS'],false,false),'승인 기다리는 중');assert.equal(missionProgress([...run,'APPROVAL_REQUESTED','APPROVAL_APPLIED'],false,false),'실행 중');
 assert.equal(missionProgress([...run,'APPROVAL_REQUESTED'],false,false,true),'중지하는 중');assert.equal(missionProgress([],false,false,true),'중지하는 중');assert.equal(missionProgress([...run,'STOPPED'],true,false,true),'중지됨');assert.equal(missionProgress([...run,'ANSWERED'],false,false,true),'결과 제출됨');
});
test('파일 작업 임무는 이해 확인, 쓰기 권한, 바꿀 파일을 함께 적어야 한다',()=>{
 const base={schemaVersion:1,purpose:'AGENT_MISSION',missionId:id(5),projectId:id(2),assignmentRef:ref(6),contextBundleRef:null,previousRef:null,registrationRef:ref(3),prompt:'작업',requestedAt:at,expiresAt:'2026-12-25T00:30:00.000Z'},work={...base,mode:'WORK',understandingRef:ref(7),leaseId:id(8),targets:['src/a.ts','docs/나.md'],checks:['npm test'],auto:false,limits:{calls:50},run:null} as any,run={id:id(9),step:1,total:2,more:true};
 assert.deepEqual(readMissionSnapshot(work),work);readMissionSnapshot({...work,run});readMissionSnapshot({...work,run:{...run,step:2,more:false}});
 for(const bad of [{auto:1},{limits:{calls:0}},{limits:{calls:51}},{limits:{}},{run:{...run,step:0}},{run:{...run,step:3}},{run:{...run,step:2}},{run:{...run,total:11}}])assert.throws(()=>readMissionSnapshot({...work,...bad}),/MISSION_INPUT_INVALID/,JSON.stringify(bad));
 for(const bad of [{...base,mode:'WORK'},{...work,targets:[]},{...work,targets:['../a']},{...work,targets:['a.ts','A.ts']},{...work,leaseId:null},{...work,checks:[]},{...work,checks:['a\nb']},{...work,checks:[' ']},{...work,checks:['a','a']},{...work,checks:Array.from({length:11},(_,n)=>'c'+n)},{...work,checks:['x'.repeat(1001)]},{...base,mode:'READ',leaseId:id(8)}])assert.throws(()=>readMissionSnapshot(bad),/MISSION_INPUT_INVALID/);
 const runtime={agent:'CODEX',version:'0.172.0',executableSha256:'a'.repeat(64),helperSourceSha256:'b'.repeat(64),isolation:'WINDOWS_MXC'},mission={ref:missionRef(work),snapshot:work,lastSequence:3,stopRequested:true,decisions:[{approvalId:id(50),decision:'ACCEPT'}]},reply={schemaVersion:1,installationId:id(1),projectId:id(2),runtime,mission,observedAt:at};
 assert.deepEqual(readMissionReply(reply),reply);for(const bad of [{...mission,stopRequested:1},{...mission,decisions:[{approvalId:id(50),decision:'X'}]}])assert.throws(()=>readMissionReply({...reply,mission:bad}),/MISSION_INPUT_INVALID/);
});
test('시작할 때의 파일은 이름과 해시만 담는다',()=>{
 const read=(p:object)=>readMissionBody({missionRef:ref(4),events:[event(1,'BASELINE',p)]}),file={path:'src/a.ts',hash:null};read({files:[file,{path:'b.ts',hash:'b'.repeat(64)}]});
 for(const bad of [{},{files:[]},{files:[file,file]},{files:[{...file,path:'../a'}]},{files:[{...file,hash:'x'}]},{files:[file],note:''}])assert.throws(()=>read(bad),/MISSION_INPUT_INVALID/);
});
test('증거는 PC가 본 파일·명령·commit만 정한 칸으로 담는다',()=>{
 const check={command:'npm test',startedAt:at,finishedAt:at,exitCode:0,output:'ok',outputHash:'a'.repeat(64)},file={path:'src/a.ts',before:null,after:'b'.repeat(64)},ok={files:[file],checks:[check,{...check,command:'x',exitCode:null}],commit:{before:'c'.repeat(40),after:null},agent:{version:'0.172.0',model:'m'}};
 const read=(p:object)=>readMissionBody({missionRef:ref(4),events:[event(1,'EVIDENCE',p)]});assert.deepEqual(read(ok).events[0]!.payload,ok);read({...ok,commit:null});
 for(const bad of [{...ok,files:[]},{...ok,files:[file,file]},{...ok,files:[{...file,path:'../a'}]},{...ok,files:[{...file,after:'x'}]},{...ok,checks:[{...check,exitCode:'0'}]},{...ok,checks:[{...check,output:'x'.repeat(4001)}]},{...ok,commit:{before:'main',after:null}},{...ok,agent:{version:'1'}},{...ok,note:''}])assert.throws(()=>read(bad),/MISSION_INPUT_INVALID/);
 assert.equal(missionProgress(['DELIVERED','RECEIVED','EVIDENCE','ANSWERED'],false,false),'결과 제출됨');
});
const checking={schemaVersion:1,purpose:'AGENT_MISSION',missionId:id(5),projectId:id(2),mode:'CHECK',assignmentRef:ref(6),contextBundleRef:null,previousRef:null,registrationRef:ref(3),subjectRef:ref(7),files:[{path:'src/a.ts',hash:'a'.repeat(64)},{path:'src/b.ts',hash:null}],limits:{calls:30},prompt:'검수',requestedAt:at,expiresAt:'2026-12-25T00:10:00.000Z'};
test('검수 초안 임무는 대상 작업과 끝났을 때의 파일을 꼭 담고, 쓰기 임무의 칸은 받지 않는다',()=>{
 assert.deepEqual(readMissionSnapshot(checking),checking);
 const {subjectRef:_s,...noSubject}=checking,{files:_f,...noFiles}=checking;
 for(const bad of [noSubject,noFiles,{...checking,files:[]},{...checking,files:[{path:'../x',hash:null}]},{...checking,files:[{path:'a',hash:'x'}]},{...checking,limits:{calls:51}},{...checking,targets:['src/a.ts']},{...checking,leaseId:id(8)},{...checking,mode:'READ'}])assert.throws(()=>readMissionSnapshot(bad),/MISSION_INPUT_INVALID/);
});
test('초안은 여섯 항목이 모두 정한 모양일 때만 초안으로 본다',()=>{
 const one=(result='OK')=>({result,reason:'이유',evidence:'src/a.ts 1행'}),good={task:one('FIX'),existing:one(),usability:one('NA'),settings:one('UNKNOWN'),access:one(),verification:one()};assert.deepEqual(draftOf(JSON.stringify(good)),good);
 const {task:_,...short}=good;for(const bad of ['글',JSON.stringify(short),JSON.stringify({...good,task:one('PASS')}),JSON.stringify({...good,task:{...one(),more:1}}),JSON.stringify({...good,task:{...one(),reason:1}}),'null'])assert.equal(draftOf(bad),null);
});
