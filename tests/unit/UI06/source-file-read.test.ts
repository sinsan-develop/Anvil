import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {readFromPc,sourceFileMessage} from '../../../apps/web/src/features/design-trace/source-file-read.ts';
import {sourceFileProblems} from '../../../contracts/runtime/source-file-v1.ts';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,ref=(n:number)=>({id:id(n),version:1,contentHash:'a'.repeat(64)}),pid=id(1),session={user:{id:id(2)},clientId:id(3),csrfToken:'C'.repeat(43)} as any;
/** states는 상태 조회가 차례로 돌려줄 답이다. */
function server(states:unknown[],post:(command:any)=>Response|null=()=>null){
 const calls:string[]=[],commands:any[]=[];
 const client=new ApiClient((async(input:any,init:any)=>{const url=String(input);calls.push((init?.method??'GET')+' '+url);
  if(url===`/api/v1/projects/${pid}`)return Response.json({id:pid,participation:'OWNER',controlState:{status:'HELD',actorId:id(2),clientId:id(3),generation:4}});
  if(init?.method==='POST'){const command=JSON.parse(init.body);commands.push({url,headers:init.headers,command});return post(command)??Response.json({operationId:id(9),commandId:command.commandId,projectId:pid,status:'APPLIED',targetId:id(5),version:1,data:{ref:ref(5),status:'SOURCE_FILE_REQUESTED',expiresAt:'2090-01-01T00:00:00.000Z'},serverReceivedAt:'2026-12-25T00:00:00.000Z'});}
  return Response.json({projectId:pid,requestId:id(5),...(states.shift() as object)});}) as any);
 return{client,calls,commands,run:(path='docs/a.md',active=()=>true)=>readFromPc({client,session,projectId:pid,sourceRootId:id(8),path,active,sleep:async()=>{}})};
}
const read={expired:false,files:[{path:'docs/a.md',result:'READ',ref:ref(7)}]},waiting={expired:false,files:null};

test('요청을 한 번 보내고 PC의 답을 기다려 관측을 돌려준다',async()=>{
 const f=server([waiting,waiting,read]);assert.deepEqual(await f.run(),ref(7));assert.equal(f.commands.length,1);
 const {url,headers,command}=f.commands[0];assert.equal(url,`/api/v1/projects/${pid}/source-files`);assert.equal(headers['Idempotency-Key'],command.commandId);assert.equal(headers['X-Anvil-CSRF'],session.csrfToken);
 assert.deepEqual({...command,commandId:null},{schemaVersion:1,projectId:pid,commandId:null,clientId:id(3),controlGeneration:4,operation:'requestSourceFile',targetId:null,expectedVersion:0,baselineRefs:[],approvalRef:null,payload:{sourceRootId:id(8),paths:['docs/a.md']}});
});
test('폴더에서 복사한 역슬래시 경로는 고쳐 보내고, 폴더 밖 경로는 보내지 않는다',async()=>{
 const f=server([read]);await f.run(' docs\\a.md ');assert.deepEqual(f.commands[0].command.payload.paths,['docs/a.md']);
 for(const path of ['','../a.md','C:\\a.md','/a.md','a//b.md']){const g=server([]);await assert.rejects(g.run(path),{code:'SOURCE_FILE_INPUT_INVALID'},path);assert.deepEqual(g.calls,[]);}
});
test('읽지 못한 이유, 응답 없음, 거절을 구별하고 이유마다 다음 행동을 알린다',async()=>{
 for(const result of sourceFileProblems){await assert.rejects(server([{expired:false,files:[{path:'docs/a.md',result,ref:ref(7)}]}]).run(),{code:'SOURCE_FILE_'+result});assert.doesNotMatch(sourceFileMessage('SOURCE_FILE_'+result),/SOURCE_FILE_/);}
 await assert.rejects(server([waiting,{expired:true,files:null}]).run(),{code:'SOURCE_FILE_NO_ANSWER'});
 await assert.rejects(server([],()=>Response.json({code:'MISSION_PC_REQUIRED'},{status:409})).run(),{code:'MISSION_PC_REQUIRED',status:409});
 for(const code of ['SOURCE_FILE_NO_ANSWER','MISSION_PC_REQUIRED','PROJECT_OPERATION_DENIED','SOURCE_FILE_FOLDER_CHANGED'])assert.doesNotMatch(sourceFileMessage(code),/[A-Z]{3,}_/);
});
test('다른 요청·파일의 답은 쓰지 않고, 화면을 떠나면 멈춘다',async()=>{
 await assert.rejects(server([{expired:false,files:[{path:'docs/b.md',result:'READ',ref:ref(7)}]}]).run(),{code:'RESPONSE_INVALID'});
 let live=true;const f=server([waiting,waiting,waiting]);const wait=readFromPc({client:f.client,session,projectId:pid,sourceRootId:id(8),path:'docs/a.md',active:()=>live,sleep:async()=>{live=false;}});await assert.rejects(wait,{code:'DOCUMENT_SOURCE_CONTEXT_CHANGED'});
});
