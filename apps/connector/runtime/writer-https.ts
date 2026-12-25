import {randomBytes} from 'node:crypto';
import {request} from 'node:https';
import {parseWireJson} from '../../../contracts/canonical.ts';
import {recordV1,uuidV1,isoV1} from '../../../contracts/runtime/validation-v1.ts';
import {readWriterEvent,readWriterHead,type WriterReport} from '../../../contracts/runtime/project-writer-authority-v1.ts';
import {readWriterRuntimeV1,type WriterFactsV1,type WriterRequestReadV1} from '../../../contracts/runtime/writer-connector-v1.ts';
import {missionBodyHash,readMissionReply,type MissionExchange} from '../../../contracts/runtime/agent-mission-v1.ts';
import {readSourceFileReply,sourceFileBodyHash,type SourceFileExchange} from '../../../contracts/runtime/source-file-v1.ts';
import type {MissionServer} from './mission-agent.ts';
import type {SourceFileServer} from './source-file-agent.ts';
import {TrustHttpsClient,TrustHttpsError} from './trust-https.ts';
import type {WriterIdentity,WriterServer} from './writer-agent.ts';

const limit=8*1024*1024;
export type WriterPost=(path:string,body:unknown)=>Promise<{status:number;body:string;/** 서버가 답한 시각(Date 머리말) */at?:number|undefined}>;
/** 서버 인증서를 확인한 https로만 보낸다. 로그인 정보·cookie·origin은 싣지 않는다. 확인은 등록 키의 서명이 맡는다. */
export function writerHttpsPost(options:{origin:string;ca:string|null}):WriterPost{
 const {origin}=new TrustHttpsClient(options);
 return (path,body)=>new Promise((accept,reject)=>{
  const bytes=Buffer.from(JSON.stringify(body)),chunks:Buffer[]=[];let total=0;const fail=(code:string)=>{clearTimeout(timer);reject(new TrustHttpsError(code));};
  const req=request(new URL(path,origin),{method:'POST',ca:options.ca??undefined,rejectUnauthorized:true,agent:false,headers:{accept:'application/json','content-type':'application/json','content-length':bytes.length}},res=>{
   res.on('data',(part:Buffer)=>{total+=part.length;if(total>limit){fail('CONNECTOR_RESPONSE_INVALID');req.destroy();}else chunks.push(part);});
   res.on('end',()=>{clearTimeout(timer);const at=Date.parse(res.headers.date??'');accept({status:res.statusCode??0,at:Number.isFinite(at)?at:undefined,body:Buffer.concat(chunks).toString('utf8')});});res.on('error',()=>fail('CONNECTOR_RESULT_UNKNOWN'));
  });
  const timer=setTimeout(()=>{fail('CONNECTOR_HTTPS_TIMEOUT');req.destroy();},20_000);
  req.on('error',(error:any)=>fail(/CERT|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(String(error.code))?'CONNECTOR_TLS_FAILED':'CONNECTOR_RESULT_UNKNOWN'));req.end(bytes);
 });
}
function reply(v:{status:number;body:string}):any{
 let value:any;try{value=parseWireJson(v.body);}catch{throw new TrustHttpsError(v.status>=500?'CONNECTOR_RESULT_UNKNOWN':'CONNECTOR_RESPONSE_INVALID',v.status);}
 if(v.status===200)return value;
 // 서버 안에서 난 오류는 저장됐는지 알 수 없다. 거절과 구분한다.
 if(v.status>=500)throw new TrustHttpsError('CONNECTOR_RESULT_UNKNOWN',v.status);
 throw new TrustHttpsError(typeof value?.code==='string'&&/^[A-Z][A-Z0-9_]{2,80}$/.test(value.code)?value.code:'CONNECTOR_REQUEST_FAILED',v.status);
}
export function writerServer(o:{post:WriterPost;identity:WriterIdentity;sign:(document:WriterRequestReadV1|WriterReport|MissionExchange|SourceFileExchange)=>Promise<string>;now?:()=>number}):WriterServer&MissionServer&SourceFileServer{
 // 서명 시각은 서버 시각에 맞춘다. PC 시계가 크게 다르면 첫 요청이 거절되므로 그때 차이를 재고 한 번만 다시 보낸다.
 let skew=0;
 const signed=async(path:string,make:(now:number)=>Promise<unknown>)=>{
  const local=o.now??Date.now;let v=await o.post(path,await make(local()+skew));
  if(v.status===403&&v.at!==undefined){const next=v.at-local();if(Math.abs(next-skew)>2000){skew=next;v=await o.post(path,await make(local()+skew));}}
  return reply(v);
 };
 /** 본문의 해시까지 서명해 보낸다. */
 const exchange=async(path:string,purpose:'MISSION_EXCHANGE'|'SOURCE_FILE_EXCHANGE',body:unknown,bodyHash:string)=>signed(path,async now=>{const request={schemaVersion:1,purpose,installationId:o.identity.installationId,projectId:o.identity.projectId,registrationRef:o.identity.registrationRef,bodyHash,nonce:randomBytes(32).toString('base64url'),issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+30_000).toISOString()} as MissionExchange|SourceFileExchange;return{request,signature:await o.sign(request),body};});
 return {
  async requests(){
   const v=await signed('/api/v1/connector/writer-requests',async now=>{const request:WriterRequestReadV1={schemaVersion:1,purpose:'WRITER_REQUEST_READ',installationId:o.identity.installationId,projectId:o.identity.projectId,registrationRef:o.identity.registrationRef,nonce:randomBytes(32).toString('base64url'),issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+30_000).toISOString()};return{request,signature:await o.sign(request)};});
   try{
    if(!recordV1(v,['schemaVersion','projectId','installationId','runtime','head','requests','observedAt'])||v.schemaVersion!==1||!uuidV1(v.projectId)||!uuidV1(v.installationId)||!isoV1(v.observedAt)||!Array.isArray(v.requests)||v.requests.length>100)throw Error();
    return {installationId:v.installationId,projectId:v.projectId,runtime:readWriterRuntimeV1(v.runtime),head:v.head===null?null:readWriterHead(v.head),requests:v.requests.map(readWriterEvent),observedAt:v.observedAt};
   }catch{throw new TrustHttpsError('CONNECTOR_RESPONSE_INVALID',200);}
  },
  async observe(report:WriterReport,facts:WriterFactsV1){reply(await o.post('/api/v1/connector/writer-observations',{report,facts,signature:await o.sign(report)}));},
  async exchange(body){const v=await exchange('/api/v1/connector/missions','MISSION_EXCHANGE',body,missionBodyHash(body));try{return readMissionReply(v);}catch{throw new TrustHttpsError('CONNECTOR_RESPONSE_INVALID',200);}},
  async sourceFiles(body){const v=await exchange('/api/v1/connector/source-files','SOURCE_FILE_EXCHANGE',body,sourceFileBodyHash(body));try{return readSourceFileReply(v);}catch{throw new TrustHttpsError('CONNECTOR_RESPONSE_INVALID',200);}},
 };
}
