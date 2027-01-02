import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';

const compiler=await createServer({configFile:fileURLToPath(new URL('../../../apps/web/vite.config.ts',import.meta.url)),configLoader:'runner',server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true},logLevel:'silent'});after(async()=>{await compiler.close();});
const {AgentWorkSection}=await compiler.ssrLoadModule('/src/features/session-detail/AgentWorkSection.tsx'),{Approval,Evidence,RunStatus,Changed,TakeoverReview}=await compiler.ssrLoadModule('/src/features/session-detail/AgentMissionPanel.tsx');
const ref=(n:number)=>({id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,version:1,contentHash:'a'.repeat(64)}),ready=(n:number,more={})=>({assignmentRef:ref(n),draftRef:ref(n+50),understandingRef:ref(n+100),title:'임무 '+n,taskCode:'T'+n,targets:['b.ts'],checks:['npm test'],usedCalls:0,...more});
const section=(more={},access={})=>renderToStaticMarkup(createElement(AgentWorkSection,{client:null,projectId:'p',assignmentRef:ref(1),understandingRef:ref(2),session:null,blocked:false,pcBusy:false,checks:[],ready:[],access:{targets:['문서/a.md'],failure:null,onFailure:()=>{},onSession:()=>{},...access},...more}));
test('파일 작업은 바꿀 파일을 보여 주고, 바꿀 파일이 없으면 시작 단추가 없다',()=>{
 assert.match(section(),/문서\/a\.md/);assert.match(section(),/작업 시작/);assert.doesNotMatch(section({},{targets:[]}),/작업 시작/);
 assert.match(section({},{failure:'WORK_PC_NO_ANSWER'}),/PC가 응답하지 않습니다/);assert.doesNotMatch(section({},{failure:'WORK_CANCELLED'}),/role="alert"/);assert.match(section({blocked:true,pcBusy:true}),/다른 임무를 하고 있습니다/);
});
test('승인은 실행할 명령과 바꿀 내용을 글자 그대로 보여 준다',()=>{
 const command=renderToStaticMarkup(createElement(Approval,{value:{approvalId:'1',type:'COMMAND',command:'npm test <b>',files:[]},busy:false,onDecide:()=>{}}));assert.match(command,/npm test &lt;b&gt;/);assert.match(command,/허용.*거절/);
 const file=renderToStaticMarkup(createElement(Approval,{value:{approvalId:'1',type:'FILE_CHANGE',command:null,files:[{path:'문서/a.md',change:'DELETE',diff:'-옛 내용'}]},busy:true,onDecide:()=>{}}));assert.match(file,/지움 · 문서\/a\.md/);assert.match(file,/-옛 내용/);assert.equal(file.match(/disabled=""/g)!.length,2);
 const two=renderToStaticMarkup(createElement(Approval,{value:{approvalId:'1',type:'FILE_CHANGE',command:null,files:['a','b'].map(path=>({path,change:'ADD',diff:'새 내용'}))},busy:false,onDecide:()=>{}}));assert.equal(two.match(/<details open="">/g)?.length,2,'파일이 여럿이어도 내용을 펼쳐 보인다');
});
test('확인 명령은 이전 것을 채워 두고, 증거는 종료 코드와 바뀐 파일을 그대로 보여 준다',()=>{
 assert.match(section({checks:['npm test','npx tsc']}),/npm test\nnpx tsc<\/textarea>/);
 const at='2026-12-25T00:00:00.000Z',h='a'.repeat(64),check={command:'npm test',startedAt:at,finishedAt:'2026-12-25T00:00:02.000Z',exitCode:1,output:'<실패>',outputHash:h};
 const html=renderToStaticMarkup(createElement(Evidence,{value:{files:[{path:'a.ts',before:null,after:h},{path:'b.ts',before:h,after:h},{path:'c.ts',before:null,after:null}],checks:[check,{...check,command:'오래',exitCode:null}],commit:{before:'b'.repeat(40),after:'b'.repeat(40)},agent:{version:'0.172.0',model:'m'}}}));
 for(const part of ['새로 생김 · a.ts','그대로 · b.ts','없음 · c.ts','종료 코드 1','&lt;실패&gt;','시간 안에 끝나지 않음','commit 그대로'])assert.ok(html.includes(part),part+html);
});
test('이어서 할 임무는 다른 임무만 고를 수 있고, 남은 명령 수가 없으면 시작할 수 없다',()=>{
 const html=section({ready:[ready(1,{usedCalls:12}),ready(3)]});assert.match(html,/임무 3/);assert.match(html,/바꿀 파일: b\.ts/);assert.doesNotMatch(html,/임무 1</);assert.match(html,/max="38"[^>]*value="38"|value="38"[^>]*max="38"/);assert.match(html,/묻지 않기/);assert.doesNotMatch(html,/<details open/);
 assert.match(section({ready:[ready(1,{usedCalls:50})]}),/명령을 더 실행할 수 없습니다/);
});
test('이어서 하기는 어디까지 했고 왜 멈췄는지, 어디서 사람을 기다리는지 보여 준다',()=>{
 const step=(n:number,progress:string|null,pause=false)=>({title:'임무 '+n,assignmentRef:ref(n),draftRef:ref(n+50),pause,progress}),show=(end:any,steps:any[])=>renderToStaticMarkup(createElement(RunStatus,{projectId:ref(9).id,run:{ref:ref(7),requestedAt:'2026-12-25T00:00:00.000Z',minutes:30,calls:50,auto:true,end,steps}}));
 const now=show(null,[step(1,'결과 제출됨'),step(2,'승인 기다리는 중',true),step(3,null)]);for(const part of ['임무 1','결과 제출됨','승인 기다리는 중','기다리는 중','이 뒤에서 멈춤'])assert.ok(now.includes(part),part);assert.match(now,/href="#[^"]*00000000-0000-4000-8000-000000000052/);
 const ended=show({step:1,reason:'MISSION_CHECK_FAILED'},[step(1,'결과 제출됨'),step(2,null)]);assert.match(ended,/통과하지 못한 확인 명령/);assert.match(ended,/시작 안 함/);
});
test('이전 작업 뒤에 바뀐 파일을 이름으로 알린다',()=>{
 const show=(value:any)=>renderToStaticMarkup(createElement(Changed,{value}));assert.match(show({since:'FINISHED',paths:['a.ts']}),/role="alert".*끝난 뒤.*a\.ts/);assert.match(show({since:'STARTED',paths:['a.ts']}),/시작한 뒤/);assert.match(show({since:'FINISHED',paths:[]}),/바뀐 파일이 없습니다/);assert.equal(show(null),'');
});
test('이어받은 답은 여섯 항목을 모두 고르기 전에는 통과도 고쳐 달라고도 할 수 없다',()=>{
 const html=renderToStaticMarkup(createElement(TakeoverReview,{busy:false,onReview:()=>{}}));
 for(const name of ['목적과 이유','기준과 범위','결정과 이유','지금 상태','부족한 점','다음 할 일'])assert.ok(html.includes(name),name);assert.equal(html.match(/<select/g)!.length,6);assert.match(html,/맞음.*다름.*부족/);assert.equal(html.match(/<button[^>]*disabled=""/g)!.length,1);
});
test('합격한 임무에는 작업 시작을 다시 보이지 않고, 끝난 이어서 하기 안내는 그 뒤의 임무에 남기지 않는다',async()=>{
 const {workUnderstanding,runToShow}=await compiler.ssrLoadModule('/src/features/session-detail/agent-mission-api.ts');
 const at=(n:number)=>`2026-12-25T00:0${n}:00.000Z`,item=(n:number,mode:string,decision:string|null,run:string|null=null)=>({ref:ref(n),mode,open:false,requestedAt:at(n),run:run?{id:run}:null,review:decision?{decision}:null});
 const read=item(1,'READ','ACCEPTED');assert.equal(workUnderstanding([read])?.ref.id,read.ref.id);assert.equal(workUnderstanding([item(2,'WORK','REVISE'),read])?.ref.id,read.ref.id);assert.equal(workUnderstanding([item(2,'WORK','ACCEPTED'),read]),null);
 const again=item(3,'READ','ACCEPTED');assert.equal(workUnderstanding([again,item(2,'WORK','ACCEPTED'),read])?.ref.id,again.ref.id,'이해를 다시 확인하면 새로 시작할 수 있다');assert.equal(workUnderstanding([{...item(2,'WORK',null),open:true},read]),null);
 const run=(end:any)=>({ref:ref(7),requestedAt:at(2),end,steps:[{assignmentRef:ref(20),progress:'결과 제출됨'}]}),done={step:1,reason:'MISSION_CHECK_FAILED'},own=item(2,'WORK','REVISE',ref(7).id);
 assert(runToShow(run(done),ref(20),own));assert.equal(runToShow(run(done),ref(20),item(3,'WORK','ACCEPTED')),null);assert.equal(runToShow(run(done),ref(21),null),null);assert(runToShow(run(null),ref(21),item(3,'WORK',null)),'진행 중이면 어디서나 보인다');
});
