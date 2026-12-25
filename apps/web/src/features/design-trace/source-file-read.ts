import {isRelativeSourceFileV1} from '../../../../../contracts/runtime/source-scope-v1.ts';
import {ApiClient,ApiError} from '../../api/client.ts';
import {exact,ref as validRef,uuid,type ControlRef as Ref} from '../control-handoff/api.ts';
import {missionMessage} from '../session-detail/agent-mission-api.ts';
import {documentControl,type DocumentSession,type DocumentWrite} from './editor-api.ts';

const pause=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms));
/** 연결된 PC가 작업 폴더의 파일을 읽게 하고, 저장된 관측을 돌려준다. 파일 내용은 오지 않는다. */
export async function readFromPc(o:{client:ApiClient;session:DocumentSession;projectId:string;sourceRootId:string;path:string;active:()=>boolean;sleep?:(ms:number)=>Promise<void>}):Promise<Ref>{
 const {client,session,projectId}=o,path=o.path.trim().replaceAll('\\','/').normalize('NFC'),live=()=>{if(!o.active())throw new ApiError('DOCUMENT_SOURCE_CONTEXT_CHANGED',412);};
 if(!uuid(projectId)||!uuid(o.sourceRootId)||!isRelativeSourceFileV1(path))throw new ApiError('SOURCE_FILE_INPUT_INVALID',422);
 const controlGeneration=await documentControl(client,projectId,session);live();
 const command:Omit<DocumentWrite,'operation'>&{operation:'requestSourceFile'}={schemaVersion:1,projectId,commandId:crypto.randomUUID(),clientId:session.clientId,controlGeneration,operation:'requestSourceFile',targetId:null,expectedVersion:0,baselineRefs:[],approvalRef:null,payload:{sourceRootId:o.sourceRootId,paths:[path]}};
 let response:Response,v:any;try{response=await client.transport.call(globalThis,`/api/v1/projects/${projectId}/source-files`,{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json','X-Anvil-CSRF':session.csrfToken,'Idempotency-Key':command.commandId},body:JSON.stringify(command)});v=await response.json();}catch{throw new ApiError('CONNECTION_LOST');}
 live();if(!response.ok)throw new ApiError(typeof v?.code==='string'&&/^[A-Z_]{1,64}$/.test(v.code)?v.code:'REQUEST_FAILED',response.status);
 const request=v?.data?.ref;if(v?.status!=='APPLIED'||v.commandId!==command.commandId||v.projectId!==projectId||!validRef(request))throw new ApiError('RESPONSE_INVALID');
 for(;;){
  const s=await client.get<any>(`/api/v1/projects/${projectId}/source-files/${request.id}`);live();
  if(!exact(s,['projectId','requestId','expired','files'])||s.projectId!==projectId||s.requestId!==request.id||typeof s.expired!=='boolean')throw new ApiError('RESPONSE_INVALID');
  if(s.files!==null){const file=Array.isArray(s.files)&&s.files.length===1?s.files[0]:null;if(!exact(file,['path','result','ref'])||file.path!==path||!validRef(file.ref)||typeof file.result!=='string'||!/^[A-Z_]{1,30}$/.test(file.result))throw new ApiError('RESPONSE_INVALID');if(file.result!=='READ')throw new ApiError('SOURCE_FILE_'+file.result,409);return file.ref;}
  if(s.expired)throw new ApiError('SOURCE_FILE_NO_ANSWER',409);await(o.sleep??pause)(1000);live();
 }
}
const messages:Record<string,string>={
 SOURCE_FILE_INPUT_INVALID:'작업 폴더 안의 파일 경로를 적어 주세요. 예: docs/설계.md',SOURCE_FILE_OTHER_FOLDER:'PC가 다른 작업 폴더로 연결되어 있습니다. 이 환경의 폴더로 "Anvil PC 연결"을 다시 실행해 주세요.',SOURCE_FILE_FOLDER_CHANGED:'이 환경은 지금 연결된 PC의 작업 폴더가 아닙니다. 다른 환경을 선택해 주세요.',
 SOURCE_FILE_MISSING:'그 파일이 작업 폴더에 없습니다. 경로를 확인해 주세요.',SOURCE_FILE_OUTSIDE:'작업 폴더 밖을 가리키는 파일이라 읽지 않았습니다.',SOURCE_FILE_NOT_FILE:'파일이 아니라 폴더입니다. 파일 경로를 적어 주세요.',SOURCE_FILE_TOO_LARGE:'50MB보다 큰 파일은 연결할 수 없습니다.',SOURCE_FILE_CHANGED:'읽는 동안 파일이 바뀌었습니다. 저장이 끝난 뒤 다시 눌러 주세요.',SOURCE_FILE_UNREADABLE:'PC에서 파일을 열지 못했습니다. 다른 프로그램이 쓰고 있는지 확인해 주세요.',
 SOURCE_FILE_NO_ANSWER:'PC가 응답하지 않습니다. PC의 "Anvil PC 연결" 창이 열려 있는지 확인한 뒤 다시 눌러 주세요.',PROJECT_OPERATION_DENIED:'이 프로젝트에는 파일을 확인하는 권한이 없습니다. PC 연결을 해제하고 "Anvil PC 연결"로 다시 연결하면 함께 허용됩니다.',CONNECTION_LOST:'서버의 답을 받지 못했습니다. 다시 눌러 주세요.',
};
export const sourceFileMessage=(code:string):string=>messages[code]??missionMessage(code);
