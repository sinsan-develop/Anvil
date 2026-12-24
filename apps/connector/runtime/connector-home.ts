import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {dirname,isAbsolute,join,relative,resolve} from 'node:path';
import {readWriterRuntimeV1,writerRuntimeHash,type WriterRuntimeV1} from '../../../contracts/runtime/writer-connector-v1.ts';
import {WindowsProtectedStore} from '../security/secret-store.ts';
import {WindowsTokenStore} from '../security/token-store.ts';
import {agentPermissionSettings} from './codex-agent-process.ts';
import {buildConnectorHelper,fileSha256} from './connector-helpers.ts';
import type {WriterIdentity} from './writer-agent.ts';

/** 이 PC에 남기는 설정. 비밀은 넣지 않는다. 등록 키와 토큰은 각 도우미가 암호화해 따로 둔다. ca는 서버의 공개 인증서다. */
export interface ConnectorConfig{schemaVersion:1;keyId:string;publicKeySpki:string;fingerprint:string;hostId:string;clientId:string|null;connection:{origin:string;ca:string;identity:WriterIdentity}|null;folder?:string}
export const defaultHome=()=>join(process.env.LOCALAPPDATA!,'AnvilConnector');
export const defaultCodex=()=>join(process.env.APPDATA!,'npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe');

/** 두 폴더가 서로 안에 들어 있지 않은지. Agent 작업 폴더 안에 등록 키·토큰이 있으면 안 된다. */
export function separateFolders(a:string,b:string):boolean{const inside=(x:string,y:string)=>{const v=relative(x,y);return v===''||!v.startsWith('..')&&!isAbsolute(v);};return !inside(a.toLowerCase(),b.toLowerCase())&&!inside(b.toLowerCase(),a.toLowerCase());}

type OutsideRead='BLOCKED'|'READABLE'|'NOT_CHECKED';
const permissionsHash=()=>createHash('sha256').update(JSON.stringify(agentPermissionSettings)).digest('hex');
export const boundaryRecord=(runtime:WriterRuntimeV1,outsideRead:OutsideRead)=>({schemaVersion:1,runtimeHash:writerRuntimeHash(runtime),permissionsHash:permissionsHash(),outsideRead,checkedAt:new Date().toISOString()});
/** 폴더 밖 읽기가 막힌 것을 지금 이 실행 정보와 권한 설정으로 확인했을 때만 토큰을 보관할 수 있다. */
export function boundaryAllowsToken(text:string,runtime:WriterRuntimeV1):boolean{try{const v=JSON.parse(text);return v.schemaVersion===1&&v.outsideRead==='BLOCKED'&&v.runtimeHash===writerRuntimeHash(runtime)&&v.permissionsHash===permissionsHash();}catch{return false;}}

export async function openHome(root:string){
 if(process.platform!=='win32'||!isAbsolute(root)||resolve(root)!==root)throw Error('CONNECTOR_HOME_INVALID');
 const at=(name:string)=>join(root,name);for(const v of ['bin','keys','token','run','codex'])mkdirSync(at(v),{recursive:true});
 const helpers={keys:await buildConnectorHelper('ProtectedStore',at('bin')),token:await buildConnectorHelper('TokenStore',at('bin')),run:await buildConnectorHelper('CodexRunHost',at('bin'))};
 const file=at('connector.json'),options=(h:{path:string;sha256:string},folder:string)=>({executablePath:h.path,protectedRoot:at(folder),expectedExecutableHash:h.sha256});
 return {root,helpers,keys:new WindowsProtectedStore(options(helpers.keys,'keys')),tokens:new WindowsTokenStore(options(helpers.token,'token')),runDirectory:at('run'),codexRoot:at('codex'),
  config():ConnectorConfig|null{if(!existsSync(file))return null;const v=JSON.parse(readFileSync(file,'utf8'));if(v?.schemaVersion!==1||typeof v.keyId!=='string'||!/^[0-9a-f]{64}$/.test(v.fingerprint)||v.connection===undefined)throw Error('CONNECTOR_CONFIG_INVALID');return v;},
  save(v:ConnectorConfig){writeFileSync(file+'.new',JSON.stringify(v,null,1)+'\n');renameSync(file+'.new',file);},
  tokenAllowed(runtime:WriterRuntimeV1):boolean{try{return boundaryAllowsToken(readFileSync(at('boundary-check.json'),'utf8'),runtime);}catch{return false;}},
  saveBoundary(runtime:WriterRuntimeV1,outsideRead:OutsideRead){writeFileSync(at('boundary-check.json'),JSON.stringify(boundaryRecord(runtime,outsideRead),null,1)+'\n');}
 };
}
export type ConnectorHome=Awaited<ReturnType<typeof openHome>>;
/** Codex를 켜지 않고 설치된 파일에서만 읽는다. */
export async function codexRuntime(executable:string,helperSourceSha256:string):Promise<WriterRuntimeV1>{
 const path=realpathSync(executable);let folder=dirname(path),version='';
 for(let n=0;n<10&&!version;n++,folder=dirname(folder)){const file=join(folder,'package.json');if(existsSync(file)){const v=JSON.parse(readFileSync(file,'utf8'));if(typeof v.name==='string'&&v.name.startsWith('@openai/codex'))version=/^\d+\.\d+\.\d+/.exec(v.version)?.[0]??'';}}
 return readWriterRuntimeV1({agent:'CODEX',version,executableSha256:await fileSha256(path),helperSourceSha256,isolation:'WINDOWS_MXC'});
}
/** 이 PC에서 한 번에 하나만 돌게 한다. 프로그램이 어떻게 끝나든 Windows가 이름을 풀어 준다. */
export async function single(keyId:string):Promise<()=>void>{
 const server=createServer();await new Promise<void>((ok,fail)=>{server.once('error',()=>fail(Error('CONNECTOR_ALREADY_RUNNING')));server.listen('\\\\.\\pipe\\anvil-connector-'+keyId,ok);});return ()=>{server.close();};
}
