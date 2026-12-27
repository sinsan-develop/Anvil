import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {readRecentMissions} from '../../../apps/web/src/features/session-detail/agent-mission-api.ts';

const compiler=await createServer({configFile:fileURLToPath(new URL('../../../apps/web/vite.config.ts',import.meta.url)),configLoader:'runner',server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true},logLevel:'silent'});after(async()=>{await compiler.close();});
const {MobileAgentWork,MobileAgentList}=await compiler.ssrLoadModule('/src/features/mobile/MobileAgentWork.tsx'),{MobileNavigation}=await compiler.ssrLoadModule('/src/features/mobile/MobileNavigation.tsx');
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,pid=id(1),ref=(n:number)=>({id:id(n),version:1,contentHash:'a'.repeat(64)});
const item=(over:any={})=>({title:'예약 <취소>',draftRef:ref(2),mode:'WORK',progress:'실행 중',requestedAt:'2026-12-25T00:00:00.000Z',...over}),show=(items:any[])=>renderToStaticMarkup(createElement(MobileAgentList,{projectId:pid,items}));

test('열기만 하면 요청하지 않고, 결정이 필요한 임무를 먼저 정확한 작업 화면으로 연결한다',()=>{
 const html=renderToStaticMarkup(createElement(MobileAgentWork,{client:new Proxy({},{get(){throw Error('요청 금지');}}),projectId:pid,onAuthenticationLost(){}}));assert.match(html,/Agent 작업 확인/);
 const list=show([item(),item({progress:'승인 기다리는 중',draftRef:ref(3)}),item({progress:'검수 완료',draftRef:ref(4)}),item({progress:'결과 제출됨',mode:'READ',draftRef:ref(5)})]);
 assert.match(list,/결정할 일 2건/);assert.ok(list.indexOf(id(3))<list.indexOf(id(2))&&list.indexOf(id(5))<list.indexOf(id(2)));assert.match(list,/예약 &lt;취소&gt;/);assert.match(list,new RegExp(`#/projects/${pid}/session/assignments/${id(3)}`));assert.match(show([item()]),/지금 결정할 일은 없습니다/);assert.match(show([]),/Agent에게 시킨 일이 없습니다/);
});
test('다른 프로젝트의 답이나 모르는 형식은 보이지 않는다',async()=>{
 const read=(v:any)=>readRecentMissions(new ApiClient(async()=>Response.json(v)),pid);assert.equal((await read({projectId:pid,items:[item()],observedAt:'2026-12-25T00:00:00.000Z'})).length,1);
 for(const v of [{projectId:id(9),items:[],observedAt:'x'},{projectId:pid,items:[item({draftRef:{id:'x'}})],observedAt:'x'},{projectId:pid,items:[{...item(),prompt:'원문'}],observedAt:'x'}])await assert.rejects(read(v),(e:any)=>e.code==='RESPONSE_INVALID');
});
test('모바일 도움말은 할 수 있는 일과 없는 일을 사실대로 적는다',()=>{
 const html=renderToStaticMarkup(createElement(MobileNavigation,{route:{screen:'mobile',projectId:pid},pane:'chat',onPaneChange(){}}));assert.match(html,/작업 권한이 이 기기에 있어야/);assert.match(html,/푸시 알림은 지원하지 않습니다/);assert.doesNotMatch(html,/중지\/재개·원격 접속·푸시는 이 화면에서 지원 또는 확인하지 않았습니다/);
});
test('PC 실행 화면도 임무를 고르기 전에 같은 결정할 일 목록을 열 수 있고, 열기만 하면 요청하지 않는다',async()=>{
 const {SessionDetailPage}=await compiler.ssrLoadModule('/src/features/session-detail/SessionDetailPage.tsx'),client=new ApiClient(async()=>{throw Error('요청 금지');});
 const show=(assignmentRef?:unknown)=>renderToStaticMarkup(createElement(SessionDetailPage,{client,projectId:pid,assignmentRef,criteria:{session:{user:{id:id(8)},clientId:id(9),csrfToken:'x'}},checkpoint:{buffers:{},onChange(){}},onAuthenticationLost(){}} as any));
 const empty=show();assert.match(empty,/Agent 작업 확인/);assert.match(empty,/프로젝트 작업에서 임무를 선택/);assert.doesNotMatch(show(ref(2)),/Agent 작업 확인/);
});
test('도구 이전 안내는 이미 되는 새 세션 이어받기를 미구현으로 적지 않고, 안 되는 일은 그대로 밝힌다',async()=>{
 const {TransferPreparationPage}=await compiler.ssrLoadModule('/src/features/transfers/TransferPreparationPage.tsx');
 const html=renderToStaticMarkup(createElement(TransferPreparationPage,{client:new ApiClient(async()=>{throw Error('요청 금지');}),projectId:pid,onAuthenticationLost(){}}));
 assert.doesNotMatch(html,/새 세션 미구현|이해 대조·재개: 미구현|이해 대조·재개는 아직 미구현/);assert.match(html,/같은 Agent의 새 세션으로 이어받기는 임무 상세/);assert.match(html,/다른 Agent로 이전은 미구현/);assert.match(html,/실제 중지·쓰기 회수 미확인/);
});
