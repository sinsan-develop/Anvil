import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';

const compiler=await createServer({configFile:fileURLToPath(new URL('../../../apps/web/vite.config.ts',import.meta.url)),configLoader:'runner',server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true},logLevel:'silent'});after(async()=>{await compiler.close();});
const {AgentWorkSection}=await compiler.ssrLoadModule('/src/features/session-detail/AgentWorkSection.tsx'),{Approval,Evidence}=await compiler.ssrLoadModule('/src/features/session-detail/AgentMissionPanel.tsx');
const section=(more={},access={})=>renderToStaticMarkup(createElement(AgentWorkSection,{client:null,projectId:'p',assignmentRef:null,understandingRef:null,session:null,blocked:false,pcBusy:false,checks:[],access:{targets:['문서/a.md'],failure:null,onFailure:()=>{},onSession:()=>{},...access},...more}));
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
