import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';

const compiler=await createServer({configFile:fileURLToPath(new URL('../../../apps/web/vite.config.ts',import.meta.url)),configLoader:'runner',server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true},logLevel:'silent'});after(async()=>{await compiler.close();});
const {UserHandoffPanel,UserHandoffView}=await compiler.ssrLoadModule('/src/features/control-handoff/UserHandoffPanel.tsx'),{ControlAccessPage}=await compiler.ssrLoadModule('/src/features/control-handoff/ControlAccessPage.tsx');
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,me=id(1),other=id(2),session={user:{id:me,displayName:'나'},clientId:id(3),csrfToken:'a'.repeat(43)};
const people=(mine='OWNER',theirs='OWNER')=>[{userId:me,displayName:'나',participation:mine},{userId:other,displayName:'<다음>',participation:theirs}];
const request=(by:string)=>({snapshot:{requestedBy:{actorId:by,clientId:id(4)},reason:'휴가 <동안>',expiresAt:'2026-12-25T01:00:00.000Z'}}),summary=(transferState:string,gaps:string[]=[])=>({snapshot:{transferState,gaps,validUntil:'2026-12-25T00:10:00.000Z'}});
const show=(value:any)=>renderToStaticMarkup(createElement(UserHandoffView,{me,busy:false,onAct:()=>{},value:{people:people(),request:null,summary:null,holderId:me,...value}}));
const forbidden={client:new Proxy({},{get(){throw Error('확인 전 요청 금지');}}),projectId:id(9),session,onSession(){throw Error('금지');},onAuthenticationLost(){throw Error('금지');}};

test('화면을 열기만 하면 아무것도 조회하지 않고, 기존 단계별 화면은 접어서 남긴다',()=>{
 const html=renderToStaticMarkup(createElement(UserHandoffPanel,forbidden as any));assert.match(html,/다른 사용자와 주고받기/);assert.doesNotMatch(html,/type="password"/);
 const page=renderToStaticMarkup(createElement(ControlAccessPage,{...forbidden,client:{transport:()=>{throw Error('금지');}},onChange:()=>true} as any));
 const at=page.indexOf('<details'),end=page.lastIndexOf('</details>');assert(at>page.indexOf('다른 사용자와 주고받기'));assert.doesNotMatch(page.slice(at,at+60),/open/);for(const part of ['현재 제어 조회','요청 만료 시각','내 요청 목록 조회','인수 수락 명령 보존']){const n=page.indexOf(part);assert(n>at&&n<end,part);}
});
test('지금 담당은 요청한 사람의 이름과 이유를 보고 단추 하나로 넘기고, 막힌 이유를 안다',()=>{
 const idle=show({role:'HOLDER'});assert.match(idle,/작업 권한은 나에게 있습니다/);assert.doesNotMatch(idle,/type="password"/);
 const asked=show({role:'HOLDER',request:request(other)});for(const part of ['&lt;다음&gt;','휴가 &lt;동안&gt;','type="password"','>넘기기</button>'])assert.ok(asked.includes(part),part+asked);assert.doesNotMatch(asked,/소유자가 아닙니다/);
 assert.match(show({role:'HOLDER',request:request(other),people:people('OWNER','HANDOFF_ELIGIBLE')}),/소유자가 아닙니다/);
 const blocked=show({role:'HOLDER',request:request(other),summary:summary('UNKNOWN',['PC_CONNECTED'])});assert.match(blocked,/role="alert".*PC가 아직 연결/);assert.match(blocked,/>넘기기<\/button>/);
 const ready=show({role:'HOLDER',request:request(other),summary:summary('READY')});assert.match(ready,/까지 이어받을 수 있습니다/);assert.doesNotMatch(ready,/>넘기기<\/button>/);
});
test('이어받을 사람은 요청하고 기다렸다가, 넘겨진 뒤에만 이어받을 수 있다',()=>{
 const first=show({role:'NEXT',holderId:other});for(const part of ['&lt;다음&gt;','<textarea','type="password"','>작업 권한 요청</button>'])assert.ok(first.includes(part),part+first);
 for(const wait of [show({role:'NEXT',holderId:other,request:request(me)}),show({role:'NEXT',holderId:other,request:request(me),summary:summary('UNKNOWN',['PC_CONNECTED'])})]){assert.match(wait,/요청했습니다/);assert.doesNotMatch(wait,/<button[^>]*>(이어받기|작업 권한 요청)</);}
 const take=show({role:'NEXT',holderId:other,request:request(me),summary:summary('READY')});assert.match(take,/>이어받기<\/button>/);assert.match(take,/type="password"/);
 assert.match(show({role:'NONE',holderId:null}),/주고받을 일이 없습니다/);
});
