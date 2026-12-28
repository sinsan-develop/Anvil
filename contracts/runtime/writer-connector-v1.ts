import {canonicalJson,contentHash} from '../canonical.ts';
import {recordV1,refV1,uuidV1,hashV1,isoV1,cloneV1,type RuntimeRefV1} from './validation-v1.ts';
import {writerFail,type WriterPurpose} from './project-writer-authority-v1.ts';

/** 무엇으로 실행하는가. 보호 설정 파일에 적힌 값과 PC가 잰 값이 모두 같아야 한다. 실행 도우미는 PC마다 만들어 파일이 달라지므로 소스와 컴파일 옵션의 해시로 맞춘다. */
export interface WriterRuntimeV1{agent:'CODEX';version:string;executableSha256:string;helperSourceSha256:string;isolation:'WINDOWS_MXC'}
export function readWriterRuntimeV1(v:unknown):WriterRuntimeV1{
 if(!recordV1(v,['agent','version','executableSha256','helperSourceSha256','isolation'])||v.agent!=='CODEX'||typeof v.version!=='string'||!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v.version)||!hashV1(v.executableSha256)||!hashV1(v.helperSourceSha256)||v.isolation!=='WINDOWS_MXC')return writerFail('WRITER_RUNTIME_INVALID');
 return cloneV1(v) as unknown as WriterRuntimeV1;
}
export const writerRuntimeHash=(v:unknown)=>contentHash(canonicalJson(readWriterRuntimeV1(v)));

/** PC가 직접 센 사실. 판정은 서버가 한다. trackedProcesses는 실행 도우미가 띄운 뒤 지금 살아 있는 프로세스 수다. */
export interface WriterFactsV1{schemaVersion:1;runtime:WriterRuntimeV1;trackedProcesses:number;writeGate:'OPEN'|'CLOSED'}
export type WriterAssertion='BOUNDARY_CLOSED'|'PROCESS_CURRENT'|'PROCESS_TERMINATED'|'SOURCE_WRITE_CLOSED'|'SOURCE_WRITE_HELD';
export function readWriterFactsV1(v:unknown):WriterFactsV1{
 if(!recordV1(v,['schemaVersion','runtime','trackedProcesses','writeGate'])||v.schemaVersion!==1||!Number.isSafeInteger(v.trackedProcesses)||v.trackedProcesses<0||v.trackedProcesses>1000||!['OPEN','CLOSED'].includes(v.writeGate))return writerFail('WRITER_FACTS_INVALID');
 readWriterRuntimeV1(v.runtime);return cloneV1(v) as unknown as WriterFactsV1;
}
export const writerFactsHash=(v:unknown)=>contentHash(canonicalJson(readWriterFactsV1(v)));
/** 사실이 요청의 물음에 맞을 때만 판정을 돌려준다. 맞지 않으면 null이고 상태는 바뀌지 않는다. */
export function writerAssertionOf(purpose:WriterPurpose,stage:'ACTIVATE'|'EXTEND'|'RECLAIM'|null,value:unknown):WriterAssertion|null{
 const f=readWriterFactsV1(value),stopped=f.trackedProcesses===0&&f.writeGate==='CLOSED';
 if(purpose==='WRITER_BOUNDARY'||purpose==='SOURCE_WRITE_BOUNDARY')return stage===null&&stopped?'BOUNDARY_CLOSED':null;
 // 연장은 이미 이 실행자가 쓰고 있을 때도 받는다. 시작과 회수는 쓰기 문이 닫혀 있어야 한다.
 if(purpose==='SOURCE_WRITE_FENCE'&&stage==='EXTEND'&&f.writeGate==='OPEN')return f.trackedProcesses>0?'SOURCE_WRITE_HELD':null;
 if(purpose==='SOURCE_WRITE_FENCE')return f.writeGate==='CLOSED'&&(stage!=='RECLAIM'||f.trackedProcesses===0)?'SOURCE_WRITE_CLOSED':null;
 if(stage==='RECLAIM')return stopped?'PROCESS_TERMINATED':null;
 return stage!==null&&f.trackedProcesses>0?'PROCESS_CURRENT':null;
}

/** PC가 "답할 요청이 있는지" 물을 때 등록 키로 서명하는 문서. 새 자격을 만들지 않으며 60초 안에만 쓸 수 있다. */
export interface WriterRequestReadV1{schemaVersion:1;purpose:'WRITER_REQUEST_READ';installationId:string;projectId:string;registrationRef:RuntimeRefV1;nonce:string;issuedAt:string;expiresAt:string}
export function readWriterRequestReadV1(v:unknown):WriterRequestReadV1{
 if(!recordV1(v,['schemaVersion','purpose','installationId','projectId','registrationRef','nonce','issuedAt','expiresAt'])||v.schemaVersion!==1||v.purpose!=='WRITER_REQUEST_READ'||!uuidV1(v.installationId)||!uuidV1(v.projectId)||!refV1(v.registrationRef)||typeof v.nonce!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(v.nonce)||!isoV1(v.issuedAt)||!isoV1(v.expiresAt)||Date.parse(v.expiresAt)<=Date.parse(v.issuedAt)||Date.parse(v.expiresAt)-Date.parse(v.issuedAt)>60000)return writerFail('WRITER_REQUEST_READ_INVALID');
 return cloneV1(v) as unknown as WriterRequestReadV1;
}
export const writerRequestReadBytes=(v:unknown)=>Buffer.concat([Buffer.from('ANVIL_WRITER_REQUEST_READ_V1\0','utf8'),Buffer.from(canonicalJson(readWriterRequestReadV1(v)),'utf8')]);
