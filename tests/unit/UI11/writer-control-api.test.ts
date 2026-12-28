import assert from 'node:assert/strict';
import {test} from 'node:test';
import {canonicalJson,contentHash} from '../../../contracts/canonical.ts';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {connectorCommand,prepareBoundary,prepareRevoke,readWriterControl,sendWriterCommand,writerStatus} from '../../../apps/web/src/features/connections/writer-control-api.ts';

const id=(n:number)=>`11111111-1111-4111-8111-${String(n).padStart(12,'0')}`,ref=(n:number)=>({id:id(n),version:1,contentHash:'a'.repeat(64)}),now=Date.parse('2026-12-24T00:00:00.000Z');
const session={user:{id:id(2)},clientId:id(3),csrfToken:'c'.repeat(43)},pid=id(1);
const scopes=[{sourceRootRef:ref(6),mappingRef:null,observationRef:ref(6),baselineRef:ref(6),targets:[{relativePath:'notes/a.txt',kind:'FILE',access:'WRITE',recursive:false}]}];
function current(phase:string,ms:number,scopeHash=contentHash(canonicalJson(scopes))){const lease=['EMPTY_AT','UNKNOWN'].includes(phase)?null:id(22),snapshot={schemaVersion:1,purpose:'PROJECT_WRITER_AUTHORITY_HEAD',headId:id(20),projectId:pid,authorityEpoch:1,headGeneration:1,currentEventRef:ref(21),phase,leaseId:lease,executionId:lease&&id(23),executionGeneration:lease&&1,registrationRef:ref(24),scopeHash,expiresAt:new Date(now+ms).toISOString()};
 return{head:{ref:{id:id(20),version:1,contentHash:contentHash(canonicalJson(snapshot))},snapshot},tip:ref(25),expired:ms<=0,executionAuthorized:false,dispatchPerformed:false,actualAuthorityAvailable:false,writerReleaseVerified:false} as any;}
const project={id:pid,participation:'OWNER',controlState:{actorId:id(2),clientId:id(3),generation:4,status:'HELD'}};
const api=(writer:()=>Response,posts:any[]=[])=>new ApiClient((async(url:any,init:any)=>{const path=String(url);assert.ok(path.startsWith('/api/v1/'));if(init.method==='POST'){posts.push({path,init});return writer();}return path.endsWith('/current')?writer():Response.json(project);}) as any);

test('실행 부품 꺼짐은 프로젝트를 읽을 수 있는데 주소만 없을 때로 읽고, 다른 오류와 섞지 않는다',async()=>{
 const off=await readWriterControl(api(()=>Response.json({code:'NOT_FOUND'},{status:404})),pid,session);assert.deepEqual(off,{generation:4,parts:'OFF',current:null});
 const on=await readWriterControl(api(()=>Response.json(current('ACTIVE',1000))),pid,session);assert.equal(on.parts,'ON');assert.equal(on.current!.head!.snapshot.phase,'ACTIVE');
 for(const [code,status] of [['WRITER_AUTHORITY_UNAVAILABLE',503],['PROJECT_CONTROL_REQUIRED',403],['AUTH_REQUIRED',401]] as const)await assert.rejects(readWriterControl(api(()=>Response.json({code},{status})),pid,session),{code});
});
test('상태마다 할 수 있는 일과 경고가 정해진다. 만료와 확인 불명은 경고다',()=>{
 const none={...current('ACTIVE',1),head:null,tip:null},at=(phase:string,ms:number)=>writerStatus(current(phase,ms),now);
 assert.deepEqual([writerStatus(none,now).canEstablish,writerStatus(none,now).canRevoke,writerStatus(none,now).warning],[true,false,null]);
 for(const [phase,ms,establish,revoke,warn] of [['EMPTY_AT',60000,false,false,false],['EMPTY_AT',0,true,false,true],['RESERVED',60000,false,true,false],['RESERVED',-1,false,true,true],['ACTIVE',600000,false,true,false],['ACTIVE',-1,false,true,true],['RECLAIM_PENDING',60000,false,true,false],['RECLAIM_PENDING',-1,false,true,true],['RECLAIMED_AT',60000,false,false,false],['RECLAIMED_AT',-1,true,false,false],['UNKNOWN',60000,false,false,true]] as const){const s=at(phase,ms);assert.deepEqual([s.canEstablish,s.canRevoke,s.warning!==null],[establish,revoke,warn],phase+ms);}
 assert.equal(at('ACTIVE',125000).remaining,'2분 5초');assert.equal(at('ACTIVE',-1).remaining,'지남');
});
test('경계 확인 명령은 고른 등록·폴더·파일로만 만들고, 이전과 다르면 다음 회차로 만든다',async()=>{
 const make=(o:any={})=>prepareBoundary({projectId:pid,session,generation:4,registrationRef:ref(24),rootRef:ref(6),paths:'notes/a.txt\n',current:{...current('EMPTY_AT',0),head:null},...o});
 const first=await make();assert.equal(first.operation,'establishProjectWriterBoundary');assert.equal(first.controlGeneration,4);assert.deepEqual(first.payload,{authorityEpoch:1,registrationRef:ref(24),sourceScopes:scopes,expectedHeadRef:null});
 const again=current('EMPTY_AT',0);assert.deepEqual((await make({current:again})).payload.expectedHeadRef,again.head.ref);
 assert.equal((await make({current:again})).payload.authorityEpoch,1);
 // 폴더나 PC가 바뀌면 회차를 하나 올린다. 남은 쓰기 권한이 있으면 회수하기 전에는 만들지 않는다.
 for(const change of [{paths:'notes/b.txt'},{registrationRef:ref(99)}]){const c=await make({current:again,...change});assert.equal(c.payload.authorityEpoch,2);assert.deepEqual(c.payload.expectedHeadRef,again.head.ref);await assert.rejects(make({current:current('ACTIVE',1000),...change}),{code:'WRITER_CURRENT_CONFLICT'});}
 for(const paths of ['','../a','C:/a','a\\b','a.txt\na.txt'])await assert.rejects(make({paths}),{code:'WRITER_PATH_INVALID'},paths);
});
test('회수 명령은 화면에 보인 상태 번호에 묶이고, 회수할 권한이 없으면 만들지 않는다',()=>{
 const c=current('ACTIVE',1000),command=prepareRevoke({projectId:pid,session,generation:4,current:c});assert.equal(command.operation,'revokeProjectWriterAuthority');assert.deepEqual(command.payload,{expectedHeadRef:c.head.ref,leaseId:id(22)});
 assert.deepEqual(prepareRevoke({projectId:pid,session,generation:4,current:c,registrationRef:ref(99)}).payload,{expectedHeadRef:c.head.ref,leaseId:id(22),registrationRef:ref(99)},'같은 PC를 다시 등록해 회수');
 assert.throws(()=>prepareRevoke({projectId:pid,session,generation:4,current:current('EMPTY_AT',1000)}),{code:'WRITER_CURRENT_CONFLICT'});
});
test('전송은 같은 출처의 정해진 두 주소로만 가고, 다른 명령의 응답은 받아들이지 않는다',async()=>{
 const posts:any[]=[],c=prepareRevoke({projectId:pid,session,generation:4,current:current('ACTIVE',1000)}),reply=(commandId:string)=>()=>Response.json({operationId:id(50),commandId,projectId:pid,status:'APPLIED',targetId:id(51),version:1,data:{},evidenceRefs:[],warnings:[],serverReceivedAt:new Date(now).toISOString()});
 await sendWriterCommand(api(reply(c.commandId),posts),pid,session,c);assert.equal(posts[0].path,`/api/v1/projects/${pid}/writer-authorities/${id(22)}/revoke`);assert.equal(posts[0].init.credentials,'same-origin');assert.equal(posts[0].init.headers['X-Anvil-CSRF'],session.csrfToken);assert.deepEqual(JSON.parse(posts[0].init.body),c);
 await assert.rejects(sendWriterCommand(api(reply(id(9))),pid,session,c),{code:'RESPONSE_INVALID'});
 await assert.rejects(sendWriterCommand(api(()=>Response.json({code:'WRITER_CURRENT_CONFLICT'},{status:409})),pid,session,c),{code:'WRITER_CURRENT_CONFLICT'});
});
test('PC에서 실행할 명령은 화면 주소와 등록 번호로 만들고 일회 코드를 넣지 않는다',()=>{
 const line=connectorCommand('https://localhost:3830',pid,id(24));assert.equal(line,`node apps/connector/runtime/connector.ts 등록 --server https://localhost:3830 --ca "<서버 인증 파일>" --project ${pid} --registration ${id(24)}`);
});
