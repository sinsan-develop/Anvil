import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {missionMessage,readMissions,requestMission,reviewMission,usableContext} from '../../../apps/web/src/features/session-detail/agent-mission-api.ts';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,h='a'.repeat(64),ref=(n:number)=>({id:id(n),version:1,contentHash:h}),pid=id(1),session={user:{id:id(2)},clientId:id(3),csrfToken:'x'.repeat(43)} as any,at='2026-12-25T00:00:00.000Z';
const understanding={purpose:'가',baseline:'나',decisions:'다',currentPosition:'라',gaps:'마',nextAction:'바'};
const item=(more={})=>({ref:ref(5),assignmentRef:ref(4),contextBundleRef:null,previousRef:null,prompt:'임무',requestedAt:at,expiresAt:'2026-12-25T00:30:00.000Z',progress:'결과 제출됨',open:false,events:[{sequence:1,eventId:id(9),kind:'ANSWERED',at,payload:{text:JSON.stringify(understanding),commands:2,declined:0,fileChanges:0}}],answer:JSON.stringify(understanding),understanding,review:null,...more});
const page=(items:any[]=[item()])=>({projectId:pid,assignmentId:id(4),items,observedAt:at});
test('목록은 이 임무의 것만 읽고, 다른 임무나 깨진 답은 쓰지 않는다',async()=>{
 const urls:string[]=[],read=(v:unknown)=>readMissions(new ApiClient(async url=>{urls.push(String(url));return Response.json(v);}),pid,ref(4));
 assert.equal((await read(page()))[0]!.progress,'결과 제출됨');assert.deepEqual(urls,[`/api/v1/projects/${pid}/agent-missions?assignmentId=${id(4)}`]);
 for(const bad of [{...page(),projectId:id(8)},page([item({assignmentRef:ref(8)})]),page([item({understanding:{purpose:'가'}})]),page([item({progress:1})]),page([item({review:{decision:'OTHER',reason:'',reviewedAt:at}})]),{...page(),extra:1}])await assert.rejects(read(bad),{code:'RESPONSE_INVALID'});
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
test('맥락 자료는 빠진 것이 없고 지금 원본과 맞는 것만 붙인다',()=>{
 const row=(n:number,more={})=>({ref:ref(n),missingRequired:[],excluded:[],currentCheck:{state:'MATCHED_METADATA',issues:[]},...more}) as any;
 assert.deepEqual(usableContext([row(1,{missingRequired:['ACTUAL_GAPS']}),row(2,{currentCheck:{state:'CHANGED',issues:[]}}),row(3),row(4)]),ref(3));assert.equal(usableContext([row(1,{excluded:['X']})]),null);
});
test('막힌 이유를 코드가 아니라 할 일로 알린다',()=>{
 assert.match(missionMessage('MISSION_PC_REQUIRED'),/PC/);assert.match(missionMessage('PROJECT_OPERATION_DENIED'),/다시 연결/);assert.match(missionMessage('CHATGPT_SIGN_IN_REQUIRED'),/로그인/);assert.match(missionMessage('NEW_CODE'),/NEW_CODE/);
});
