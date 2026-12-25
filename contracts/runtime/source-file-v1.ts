import {canonicalJson,contentHash} from '../canonical.ts';
import {isRelativeSourceFileV1} from './source-scope-v1.ts';
import {cloneV1,hashV1,isoV1,recordV1,refV1,uuidV1,type RuntimeRefV1} from './validation-v1.ts';

/** 요청은 2분 안에 답해야 하고, 관측은 받은 때부터 10분 동안만 연결에 쓸 수 있다. */
export const sourceFileLimits={paths:20,bytes:50*1024*1024,requestMs:120_000,observationMs:600_000} as const;
const fail=():never=>{throw Error('SOURCE_FILE_INPUT_INVALID');};
export const sourceFilePaths=(v:unknown):v is string[]=>Array.isArray(v)&&v.length>0&&v.length<=sourceFileLimits.paths&&v.every(isRelativeSourceFileV1)&&new Set(v.map((p:string)=>p.toUpperCase())).size===v.length;
/** folder는 사람이 등록한 작업 폴더다. PC는 자기 작업 폴더와 다르면 읽지 않는다. */
export interface SourceFileRequest{schemaVersion:1;purpose:'SOURCE_FILE';requestId:string;projectId:string;registrationRef:RuntimeRefV1;sourceRootRef:RuntimeRefV1;folder:string;paths:string[];requestedAt:string;expiresAt:string}
export function readSourceFileRequest(v:unknown):SourceFileRequest{
 if(!recordV1(v,['schemaVersion','purpose','requestId','projectId','registrationRef','sourceRootRef','folder','paths','requestedAt','expiresAt'])||v.schemaVersion!==1||v.purpose!=='SOURCE_FILE'||!uuidV1(v.requestId)||!uuidV1(v.projectId)||!refV1(v.registrationRef)||!refV1(v.sourceRootRef)||typeof v.folder!=='string'||!v.folder||!v.folder.isWellFormed()||!sourceFilePaths(v.paths)||!isoV1(v.requestedAt)||!isoV1(v.expiresAt)||Date.parse(v.expiresAt)-Date.parse(v.requestedAt)!==sourceFileLimits.requestMs)return fail();
 return cloneV1(v) as unknown as SourceFileRequest;
}
export const sourceFileRef=(v:SourceFileRequest):RuntimeRefV1=>({id:v.requestId,version:1,contentHash:contentHash(canonicalJson(v))});

/** 읽지 못한 이유. 폴더가 다르거나, 없거나, 폴더 밖을 가리키거나, 파일이 아니거나, 너무 크거나, 읽는 동안 바뀌었거나, 그 밖에 읽을 수 없다. */
export const sourceFileProblems=['OTHER_FOLDER','MISSING','OUTSIDE','NOT_FILE','TOO_LARGE','CHANGED','UNREADABLE'] as const;
export type SourceFileProblem=typeof sourceFileProblems[number];
export type SourceFileResult={path:string;result:'READ';bytes:number;hash:string}|{path:string;result:SourceFileProblem;bytes:null;hash:null};
const result=(v:unknown)=>recordV1(v,['path','result','bytes','hash'])&&isRelativeSourceFileV1(v.path)&&(v.result==='READ'?Number.isSafeInteger(v.bytes)&&(v.bytes as number)>=0&&(v.bytes as number)<=sourceFileLimits.bytes&&hashV1(v.hash):sourceFileProblems.includes(v.result as SourceFileProblem)&&v.bytes===null&&v.hash===null);
export interface SourceFileReport{requestRef:RuntimeRefV1;files:SourceFileResult[]}
export interface SourceFileBody{report:SourceFileReport|null}
export function readSourceFileBody(v:unknown):SourceFileBody{
 if(!recordV1(v,['report'])||v.report!==null&&(!recordV1(v.report,['requestRef','files'])||!refV1(v.report.requestRef)||!Array.isArray(v.report.files)||!v.report.files.length||v.report.files.length>sourceFileLimits.paths||!v.report.files.every(result)))return fail();return cloneV1(v) as unknown as SourceFileBody;
}
export const sourceFileBodyHash=(v:SourceFileBody)=>contentHash(canonicalJson(readSourceFileBody(v)));

/** PC가 등록 키로 서명하는 문서. 본문은 해시로 묶고 60초 안에만 쓸 수 있다. */
export interface SourceFileExchange{schemaVersion:1;purpose:'SOURCE_FILE_EXCHANGE';installationId:string;projectId:string;registrationRef:RuntimeRefV1;bodyHash:string;nonce:string;issuedAt:string;expiresAt:string}
export function readSourceFileExchange(v:unknown):SourceFileExchange{
 if(!recordV1(v,['schemaVersion','purpose','installationId','projectId','registrationRef','bodyHash','nonce','issuedAt','expiresAt'])||v.schemaVersion!==1||v.purpose!=='SOURCE_FILE_EXCHANGE'||!uuidV1(v.installationId)||!uuidV1(v.projectId)||!refV1(v.registrationRef)||!hashV1(v.bodyHash)||typeof v.nonce!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(v.nonce)||!isoV1(v.issuedAt)||!isoV1(v.expiresAt)||Date.parse(v.expiresAt)<=Date.parse(v.issuedAt)||Date.parse(v.expiresAt)-Date.parse(v.issuedAt)>60_000)return fail();
 return cloneV1(v) as unknown as SourceFileExchange;
}
export const sourceFileExchangeBytes=(v:unknown)=>Buffer.concat([Buffer.from('ANVIL_SOURCE_FILE_EXCHANGE_V1\0','utf8'),Buffer.from(canonicalJson(readSourceFileExchange(v)),'utf8')]);

export interface SourceFileReply{schemaVersion:1;installationId:string;projectId:string;/** 아직 답하지 않은 요청 */request:{ref:RuntimeRefV1;snapshot:SourceFileRequest}|null}
export function readSourceFileReply(v:unknown):SourceFileReply{
 if(!recordV1(v,['schemaVersion','installationId','projectId','request'])||v.schemaVersion!==1||!uuidV1(v.installationId)||!uuidV1(v.projectId))return fail();const r=v.request;
 if(r!==null){if(!recordV1(r,['ref','snapshot'])||!refV1(r.ref))return fail();const s=readSourceFileRequest(r.snapshot);if(s.projectId!==v.projectId||canonicalJson(sourceFileRef(s))!==canonicalJson(r.ref))return fail();}
 return cloneV1(v) as unknown as SourceFileReply;
}
