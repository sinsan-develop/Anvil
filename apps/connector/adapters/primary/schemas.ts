import {readFileSync} from 'node:fs';
import {Ajv} from 'ajv';
import type {ValidateFunction} from 'ajv';

// 고정 공개 JSON만 읽는다. uint8은 0.172.0에서 추가됐다. caller 경로·외부 ref·계정/프로젝트 원문을 읽지 않는다.
export type CodexSchemaVersion='0.161.0'|'0.172.0';
const roots:Record<CodexSchemaVersion,URL>={
 '0.161.0':new URL('../../../../contracts/vendor/codex/0.161.0/schema/',import.meta.url),
 '0.172.0':new URL('../../../../contracts/vendor/codex/0.172.0/schema/',import.meta.url)
};
const ajv=new Ajv({strict:true,allowUnionTypes:true,allErrors:false,messages:false});
for(const name of ['int64','uint64','uint','uint32','uint16','uint8','int32']){
 ajv.addFormat(name,{type:'number',validate:(v:number)=>Number.isSafeInteger(v)
  &&(!name.startsWith('u')||v>=0)
  &&(name!=='uint32'||v<=4294967295)&&(name!=='uint16'||v<=65535)&&(name!=='uint8'||v<=255)
  &&(name!=='int32'||(v>=-2147483648&&v<=2147483647))});
}
ajv.addFormat('double',{type:'number',validate:Number.isFinite});
export const requestMethods=['initialize','thread/start','thread/resume','turn/start','turn/steer','turn/interrupt'] as const;
export type CodexMethod=typeof requestMethods[number];
export const approvalMethods=['item/commandExecution/requestApproval','item/fileChange/requestApproval','item/permissions/requestApproval'] as const;
export const notificationMethods=['thread/started','thread/status/changed','thread/tokenUsage/updated','turn/started','turn/completed','turn/plan/updated','turn/diff/updated','item/started','item/completed','item/commandExecution/outputDelta','item/agentMessage/delta','error'] as const;
export type InboundMethod=typeof approvalMethods[number]|typeof notificationMethods[number];
const responseFiles:Record<Exclude<CodexMethod,'initialize'>,string>={
 'thread/start':'v2/ThreadStartResponse.json','thread/resume':'v2/ThreadResumeResponse.json',
 'turn/start':'v2/TurnStartResponse.json','turn/steer':'v2/TurnSteerResponse.json','turn/interrupt':'v2/TurnInterruptResponse.json'
};
function pinned(version:CodexSchemaVersion){
 const root=roots[version],documents=new Map<string,any>(),validators=new Map<string,ValidateFunction>();
 function load(file:string):any{
  if(!documents.has(file))documents.set(file,JSON.parse(readFileSync(new URL(file,root),'utf8')));
  return documents.get(file);
 }
 function compile(key:string,schema:()=>any):ValidateFunction{
  if(!validators.has(key))validators.set(key,ajv.compile(schema()));
  return validators.get(key)!;
 }
 const entry=(file:string,method:string)=>{const doc=load(file);return (doc.oneOf??doc.anyOf??[]).find((v:any)=>v.properties?.method?.enum?.includes(method));};
 function branch(file:string,method:string,value:unknown):boolean{
  const validate=compile(file+':'+method,()=>{
   const doc=load(file),found=entry(file,method);
   if(!found)throw Error('PINNED_SCHEMA_BRANCH_MISSING');
   // 모든 갈래에 공통인 항목(emittedAtMs)은 문서 맨 위에 있다.
   return {...found,properties:{...doc.properties,...found.properties},$schema:doc.$schema,definitions:doc.definitions??{}};
  });
  return validate(value)===true;
 }
 return {
  validateRequest:(method:CodexMethod,value:unknown):boolean=>branch('ClientRequest.json',method,value),
  validateInbound:(method:InboundMethod,value:unknown,request:boolean):boolean=>branch(request?'ServerRequest.json':'ServerNotification.json',method,value),
  hasNotification:(method:string):boolean=>entry('ServerNotification.json',method)!==undefined,
  validateNotification:(method:string,value:unknown):boolean=>branch('ServerNotification.json',method,value),
  validateInitialized:(value:unknown):boolean=>compile('initialized',()=>load('ClientNotification.json'))(value)===true,
  validateError:(value:unknown):boolean=>compile('rpc-error',()=>load('JSONRPCError.json'))(value)===true,
  validateResult(method:CodexMethod,value:unknown):boolean{
   const validate=compile('result:'+method,()=>{
    if(method!=='initialize')return load(responseFiles[method]);
    const doc=load('codex_app_server_protocol.schemas.json');
    return {$schema:doc.$schema,$ref:'#/definitions/InitializeResponse',definitions:doc.definitions};
   });
   return validate(value)===true;
  }
 };
}
export type CodexSchemas=ReturnType<typeof pinned>;
const loaded=new Map<CodexSchemaVersion,CodexSchemas>();
/** 고정한 두 버전만 고른다. 0.172.0은 C1 실제 확인용이며 기본값은 0.161.0이다. */
export function codexSchemas(version:CodexSchemaVersion='0.161.0'):CodexSchemas{
 if(!Object.hasOwn(roots,version))throw Error('PINNED_SCHEMA_VERSION_UNSUPPORTED');
 if(!loaded.has(version))loaded.set(version,pinned(version));
 return loaded.get(version)!;
}
/** 기존 0.161.0 사용처용. */
export function validateRequest(method:CodexMethod,value:unknown):boolean{return codexSchemas().validateRequest(method,value);}
