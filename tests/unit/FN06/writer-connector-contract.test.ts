import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readWriterRuntimeV1,writerAssertionOf,writerRequestReadBytes,writerRuntimeHash} from '../../../contracts/runtime/writer-connector-v1.ts';

const h='a'.repeat(64),runtime={agent:'CODEX',version:'0.172.0',executableSha256:h,helperSourceSha256:'b'.repeat(64),isolation:'WINDOWS_MXC'},id='11111111-1111-4111-8111-111111111111';
const facts=(trackedProcesses:number,writeGate='CLOSED')=>({schemaVersion:1,runtime,trackedProcesses,writeGate});

test('판정은 센 사실이 요청의 물음에 맞을 때만 나온다. 남은 프로세스가 있으면 회수·경계가 아니고, 없으면 활성·연장이 아니다',()=>{
 for(const purpose of ['WRITER_BOUNDARY','SOURCE_WRITE_BOUNDARY'] as const){assert.equal(writerAssertionOf(purpose,null,facts(0)),'BOUNDARY_CLOSED');for(const v of [facts(1),facts(0,'OPEN')])assert.equal(writerAssertionOf(purpose,null,v),null);assert.equal(writerAssertionOf(purpose,'ACTIVATE',facts(0)),null);}
 for(const stage of ['ACTIVATE','EXTEND'] as const){assert.equal(writerAssertionOf('WRITER_AUTHORITY',stage,facts(1)),'PROCESS_CURRENT');assert.equal(writerAssertionOf('WRITER_AUTHORITY',stage,facts(0)),null);assert.equal(writerAssertionOf('SOURCE_WRITE_FENCE',stage,facts(1)),'SOURCE_WRITE_CLOSED');}
 // C4: 쓰는 중에는 연장만 받는다. 시작할 때는 여전히 닫혀 있어야 한다.
 assert.equal(writerAssertionOf('SOURCE_WRITE_FENCE','ACTIVATE',facts(1,'OPEN')),null);assert.equal(writerAssertionOf('SOURCE_WRITE_FENCE','EXTEND',facts(1,'OPEN')),'SOURCE_WRITE_HELD');assert.equal(writerAssertionOf('SOURCE_WRITE_FENCE','EXTEND',facts(0,'OPEN')),null);assert.equal(writerAssertionOf('SOURCE_WRITE_FENCE','RECLAIM',facts(0,'OPEN')),null);
 assert.equal(writerAssertionOf('WRITER_AUTHORITY','RECLAIM',facts(0)),'PROCESS_TERMINATED');assert.equal(writerAssertionOf('SOURCE_WRITE_FENCE','RECLAIM',facts(0)),'SOURCE_WRITE_CLOSED');
 for(const purpose of ['WRITER_AUTHORITY','SOURCE_WRITE_FENCE'] as const)assert.equal(writerAssertionOf(purpose,'RECLAIM',facts(1)),null);
 for(const v of [facts(-1),facts(1.5),{...facts(0),trackedProcesses:null},{...facts(0),extra:1},facts(0,'MAYBE')])assert.throws(()=>writerAssertionOf('WRITER_BOUNDARY',null,v),{message:'WRITER_FACTS_INVALID'});
});
test('실행 정보는 다섯 값이 모두 맞아야 하고 하나만 달라도 해시가 다르다',()=>{
 for(const bad of [{...runtime,agent:'CLAUDE'},{...runtime,version:'0.172'},{...runtime,executableSha256:'A'.repeat(64)},{...runtime,isolation:'NONE'},{...runtime,extra:1},{agent:'CODEX',version:'0.172.0',executableSha256:h,helperSha256:h,isolation:'WINDOWS_MXC'}])assert.throws(()=>readWriterRuntimeV1(bad),{message:'WRITER_RUNTIME_INVALID'});
 for(const other of [{...runtime,version:'0.172.1'},{...runtime,helperSourceSha256:h}])assert.notEqual(writerRuntimeHash(other),writerRuntimeHash(runtime));
});
test('요청 조회 문서는 60초를 넘길 수 없고 다른 용도의 서명과 섞이지 않는다',()=>{
 const at=Date.parse('2026-12-24T00:00:00.000Z'),read=(ms:number,extra={})=>({schemaVersion:1,purpose:'WRITER_REQUEST_READ',installationId:id,projectId:id,registrationRef:{id,version:1,contentHash:h},nonce:'n'.repeat(43),issuedAt:new Date(at).toISOString(),expiresAt:new Date(at+ms).toISOString(),...extra});
 assert.ok(writerRequestReadBytes(read(60_000)).toString().startsWith('ANVIL_WRITER_REQUEST_READ_V1\0'));
 for(const bad of [read(60_001),read(0),read(30_000,{purpose:'WRITER_REPORT'}),read(30_000,{nonce:'short'}),read(30_000,{extra:1})])assert.throws(()=>writerRequestReadBytes(bad),{message:'WRITER_REQUEST_READ_INVALID'});
});
