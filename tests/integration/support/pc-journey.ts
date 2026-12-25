import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {findRegistration,registerHost} from '../../../apps/connector/runtime/register-host.ts';
import {readProtocolReply} from '../../../apps/connector/runtime/trust-https.ts';
import {WriterAgent,type AgentProcess} from '../../../apps/connector/runtime/writer-agent.ts';
import {writerServer} from '../../../apps/connector/runtime/writer-https.ts';
import {proofBytes,publicKeyFingerprint} from '../../../apps/server/modules/connections/registration-proof.ts';
import {ApiClient} from '../../../apps/web/src/api/client.ts';
import {writerReportBytes} from '../../../contracts/runtime/project-writer-authority-v1.ts';
import {writerRequestReadBytes} from '../../../contracts/runtime/writer-connector-v1.ts';
import {connectLink,readConnectLink} from '../../../contracts/runtime/pc-connect-link.ts';
import type {openDefinitionQa} from './definition-journey.ts';
import {runtime} from './writer-journey.ts';

export const sleep=async(ms:number)=>{await wait(Math.min(ms,100));};
export type Qa=Awaited<ReturnType<typeof openDefinitionQa>>;
const idle:AgentProcess={count:async()=>0,start:async()=>{throw Error('켜면 안 된다');},stop:async()=>{}};
/** 실제 PC 프로그램 코드와 실제 서버를 잇는다. 통신만 메모리로 바꾼다. */
export function pc(qa:Qa,lose:string[]=[],host=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),process:AgentProcess=idle):any{
 const publicKeySpki=host.publicKey.export({type:'spki',format:'der'}).toString('base64url'),key={publicKeySpki,fingerprint:publicKeyFingerprint(publicKeySpki)};
 const signed=(bytes:Buffer)=>sign('sha256',bytes,{key:host.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url'),sent:string[]=[];
 const send=async(name:string,url:string,payload:any)=>{sent.push(name);const r=await qa.app.inject({method:'POST',url:'/api/v1/connectors/'+url,headers:{host:qa.headers.host,origin:qa.headers.origin},payload}),at=lose.indexOf(name);if(at>=0){lose.splice(at,1);throw Error('CONNECTOR_RESULT_UNKNOWN');}return readProtocolReply(r.statusCode,r.body);};
 const client={enroll:(v:any)=>send('enroll','enroll',v),find:(oneTimeCode:string)=>send('find','find-registration',{oneTimeCode}),prove:(id:string,v:any)=>send('prove',`registrations/${id}/proof`,v),exchange:(id:string,v:any)=>send(v.kind,`registrations/${id}/exchange`,v)};
 const code=randomBytes(32).toString('base64url');
 const connect=async()=>{
  const found=await findRegistration({client,code,until:Date.now()+40_000,sleep}),identity=await registerHost({client,key,sign:async v=>signed(proofBytes(v)),registrationId:found.registrationId,projectId:found.projectId,oneTimeCode:code,notify:()=>{},sleep});
  const server=writerServer({identity,sign:async(v:any)=>signed(v.purpose==='WRITER_REQUEST_READ'?writerRequestReadBytes(v):writerReportBytes(v)),post:async(url,payload:any)=>{const r=await qa.app.inject({method:'POST',url,headers:{host:qa.headers.host},payload});return {status:r.statusCode,body:r.body};}});
  return {identity,agent:new WriterAgent({identity,runtime,process,server,notify:()=>{}})};
 };
 const link=(project:string|null=null,startedAt=Date.now())=>connectLink(qa.headers.origin,code,{fingerprint:key.fingerprint,host:'SINSAN-PC',folder:'D:\\작업\\내 프로젝트',startedAt,project}).then(v=>readConnectLink(new URL(v).hash)!);
 return {key,code,client,connect,link,sent,signed,restart:()=>pc(qa,[],host,process)};
}
/** 화면의 요청을 실제 서버로 보낸다. 끊을 요청은 서버가 처리한 뒤 응답만 버린다. */
export function screen(qa:Qa,lose:string[]=[],own:Qa['own']=qa.own){
 const operations:string[]=[],urls:string[]=[],session={user:{id:qa.user},clientId:own.clientId,csrfToken:own.csrfToken} as any,headers={...qa.headers,cookie:'__Host-anvil.sid='+own.token,'x-anvil-csrf':own.csrfToken};
 const client=new ApiClient(async(url:any,options:any)=>{urls.push(String(url));const operation=options?.body?JSON.parse(options.body).operation??String(url):'';if(operation)operations.push(operation);const r=await qa.app.inject({method:options?.method??'GET',url:String(url),headers:{...Object.fromEntries(new Headers(options?.headers)),...headers},...(options?.body?{payload:options.body}:{})}),at=lose.indexOf(operation);if(at>=0){lose.splice(at,1);throw Error('lost');}return new Response(r.body,{status:r.statusCode,headers:{'content-type':'application/json'}});});
 return {client,session,operations,urls};
}
/** 실제 연결 프로그램처럼 서버가 바빠 답을 모르면 기다렸다 다시 한다. 그 밖의 오류에는 멈춘다. */
export const poll=async(agent:WriterAgent,stop:AbortSignal)=>{while(!stop.aborted){await agent.step().catch(e=>{if(!['CONNECTOR_RESULT_UNKNOWN','CONNECTOR_HTTPS_TIMEOUT'].includes(e?.message))throw e;});await wait(100);}};
