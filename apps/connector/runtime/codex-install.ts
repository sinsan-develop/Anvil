import {existsSync,readFileSync,readdirSync,realpathSync,statSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {readWriterRuntimeV1,type WriterRuntimeV1} from '../../../contracts/runtime/writer-connector-v1.ts';
import {fileSha256} from './connector-helpers.ts';

export interface CodexInstall{path:string;/** 설치 정보에서 읽은 버전. 정보가 없으면 null이다. */version:string|null}
const target='x86_64-pc-windows-msvc',executable=join('vendor',target,'bin','codex.exe');
/** Codex를 켜지 않고 설치 정보에서만 읽는다. */
function installedVersion(path:string):string|null{
 let folder=dirname(path);
 for(let n=0;n<10;n++,folder=dirname(folder))for(const name of ['codex-package.json','package.json'])try{
  const v=JSON.parse(readFileSync(join(folder,name),'utf8')),ours=name==='codex-package.json'?v.target===target:typeof v.name==='string'&&v.name.startsWith('@openai/codex'),version=ours&&/^\d+\.\d+\.\d+/.exec(v.version)?.[0];if(version)return version;
 }catch{/* 없거나 깨졌으면 위 폴더에서 찾는다. */}
 return null;
}
const folders=(path:string):string[]=>{try{return readdirSync(path).map(v=>join(path,v));}catch{return [];}};
/** 이 PC의 Codex를 설치 방법과 상관없이 모은다. Codex 앱이 스스로 바꾸거나 지우는 폴더는 보지 않는다. only를 주면 그 파일만 본다. */
export function findCodex(only?:string,env:Record<string,string|undefined>=process.env):CodexInstall[]{
 const path=(env.PATH??'').split(';').map(v=>v.trim().replace(/^"(.*)"$/,'$1')).filter(isAbsolute),home=env.CODEX_HOME||(env.USERPROFILE?join(env.USERPROFILE,'.codex'):'');
 // npm은 실행 파일이 든 꾸러미를 안쪽이나 옆에 둔다.
 const npm=[...(env.APPDATA?[join(env.APPDATA,'npm')]:[]),...path].flatMap(prefix=>{const at=join(prefix,'node_modules','@openai','codex');if(!existsSync(at))return [];const base=realpathSync(at);return [join(base,'node_modules','@openai','codex-win32-x64',executable),join(dirname(base),'codex-win32-x64',executable)];});
 // 설치 파일이 Anvil 전용으로 둔 것. 사용자가 자기 Codex를 바꿔도 그대로다.
 const own=env.LOCALAPPDATA?folders(join(env.LOCALAPPDATA,'Programs','AnvilConnector','codex')).map(v=>join(v,'bin','codex.exe')):[];
 const official=home?folders(join(home,'packages','standalone','releases')).map(v=>join(v,'bin','codex.exe')):[],found=new Map<string,CodexInstall>();
 for(const v of only===undefined?[...own,...npm,...official,...path.map(p=>join(p,'codex.exe'))]:[only])try{const real=realpathSync(v),key=real.toLowerCase();if(!found.has(key))found.set(key,{path:real,version:installedVersion(real)});}catch{/* 없으면 건너뛴다. */}
 return [...found.values()];
}
export async function codexRuntime(v:CodexInstall,helperSourceSha256:string):Promise<WriterRuntimeV1>{if(v.version===null)throw Error('CODEX_VERSION_UNKNOWN');return readWriterRuntimeV1({agent:'CODEX',version:v.version,executableSha256:await fileSha256(v.path),helperSourceSha256,isolation:'WINDOWS_MXC'});}
const setup='화면에서 "이 PC에 설치"를 눌러 받은 파일을 실행하면 설치됩니다.',otherProgram='이 PC의 Anvil 프로그램이 서버와 다른 버전입니다. 화면에서 "이 PC에 설치"를 눌러 받은 파일을 다시 실행해 주세요.';
/** 실행 정보가 다를 때 사용자가 할 일. */
export function runtimeAdvice(server:WriterRuntimeV1,mine:Pick<WriterRuntimeV1,'version'|'executableSha256'>):string{
 if(server.version!==mine.version)return `이 PC의 Codex는 ${mine.version}이고 서버는 ${server.version}을 씁니다. Codex ${server.version}을 설치해 주세요. ${setup}`;
 if(server.executableSha256!==mine.executableSha256)return `이 PC의 Codex 파일이 서버가 확인한 것과 다릅니다. Codex ${server.version}을 다시 설치해 주세요. ${setup}`;
 return otherProgram;
}
/** install은 Codex를 설치하면 풀린다는 뜻이다. */
export type CodexChoice={path:string;runtime:WriterRuntimeV1}|{advice:string;install:boolean};
/** 서버가 확인한 것과 같은 파일을 고른다. 어디에 있는지가 아니라 해시로 정하므로 버전을 몰라도 된다. 없으면 할 일을 돌려준다. */
export async function chooseCodex(found:readonly CodexInstall[],server:WriterRuntimeV1,helperSourceSha256:string):Promise<CodexChoice>{
 if(server.helperSourceSha256!==helperSourceSha256)return {advice:otherProgram,install:false};
 for(const v of found)if((v.version===null||v.version===server.version)&&await fileSha256(v.path)===server.executableSha256)return {path:v.path,runtime:server};
 if(!found.length)return {advice:`이 PC에서 Codex를 찾지 못했습니다. Codex ${server.version}을 설치해 주세요. ${setup}`,install:true};
 const other=found.some(v=>v.version===server.version)?null:found.find(v=>v.version!==null);
 return {advice:runtimeAdvice(server,{version:other?.version??server.version,executableSha256:''}),install:true};
}
/** 설치를 기다리며 되풀이해 고른다. 파일이 그대로면 큰 파일을 다시 읽지 않는다. */
export function codexPicker(find:()=>CodexInstall[]):(server:WriterRuntimeV1,helperSourceSha256:string)=>Promise<CodexChoice>{
 let last:{key:string;choice:CodexChoice}|undefined;
 return async(server,helperSourceSha256)=>{
  const found=find(),key=JSON.stringify([server,helperSourceSha256,found.map(v=>{const s=statSync(v.path,{throwIfNoEntry:false});return [v,s?.size,s?.mtimeMs];})]);
  if(last?.key!==key)last={key,choice:await chooseCodex(found,server,helperSourceSha256)};return last.choice;
 };
}
