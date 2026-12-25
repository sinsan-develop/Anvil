import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';

const compiler=await createServer({configFile:fileURLToPath(new URL('../../../apps/web/vite.config.ts',import.meta.url)),configLoader:'runner',server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true},logLevel:'silent'});after(async()=>{await compiler.close();});
const {AgentWorkSection}=await compiler.ssrLoadModule('/src/features/session-detail/AgentWorkSection.tsx'),{Approval}=await compiler.ssrLoadModule('/src/features/session-detail/AgentMissionPanel.tsx');
const section=(more={},access={})=>renderToStaticMarkup(createElement(AgentWorkSection,{client:null,projectId:'p',assignmentRef:null,understandingRef:null,session:null,blocked:false,pcBusy:false,access:{targets:['문서/a.md'],failure:null,onFailure:()=>{},onSession:()=>{},...access},...more}));
test('파일 작업은 바꿀 파일을 보여 주고, 바꿀 파일이 없으면 시작 단추가 없다',()=>{
 assert.match(section(),/문서\/a\.md/);assert.match(section(),/작업 시작/);assert.doesNotMatch(section({},{targets:[]}),/작업 시작/);
 assert.match(section({},{failure:'WORK_PC_NO_ANSWER'}),/PC가 응답하지 않습니다/);assert.doesNotMatch(section({},{failure:'WORK_CANCELLED'}),/role="alert"/);assert.match(section({blocked:true,pcBusy:true}),/다른 임무를 하고 있습니다/);
});
test('승인은 실행할 명령과 바꿀 내용을 글자 그대로 보여 준다',()=>{
 const command=renderToStaticMarkup(createElement(Approval,{value:{approvalId:'1',type:'COMMAND',command:'npm test <b>',files:[]},busy:false,onDecide:()=>{}}));assert.match(command,/npm test &lt;b&gt;/);assert.match(command,/허용.*거절/);
 const file=renderToStaticMarkup(createElement(Approval,{value:{approvalId:'1',type:'FILE_CHANGE',command:null,files:[{path:'문서/a.md',change:'DELETE',diff:'-옛 내용'}]},busy:true,onDecide:()=>{}}));assert.match(file,/지움 · 문서\/a\.md/);assert.match(file,/-옛 내용/);assert.equal(file.match(/disabled=""/g)!.length,2);
});
