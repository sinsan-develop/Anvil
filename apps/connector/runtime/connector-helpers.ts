import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {readFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

/** Windows에 기본으로 있는 C# 컴파일러로 도우미를 만든다. 이미 있으면 다시 만들지 않는다(해시가 바뀌면 서버 설정과 달라진다). */
export const connectorHelpers={ProtectedStore:['System.Security.dll'],TokenStore:['System.Security.dll'],CodexRunHost:[]} as const;
export type ConnectorHelper=keyof typeof connectorHelpers;
const compiler='C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
export const fileSha256=async(path:string)=>createHash('sha256').update(await readFile(path)).digest('hex');

export async function buildConnectorHelper(name:ConnectorHelper,directory:string):Promise<{path:string;sha256:string}>{
 const path=join(directory,`Anvil${name}.exe`);if(existsSync(path))return {path,sha256:await fileSha256(path)};
 const source=fileURLToPath(new URL(`../native/${name}.cs`,import.meta.url)),fresh=path+'.new';
 const child=spawn(compiler,['/nologo','/target:exe','/platform:x64','/optimize+','/warnaserror+','/codepage:65001','/utf8output','/r:System.Core.dll','/r:System.Web.Extensions.dll',...connectorHelpers[name].map(v=>'/r:'+v),'/out:'+fresh,source],{windowsHide:true,timeout:120_000,env:{SystemRoot:'C:\\Windows',TEMP:directory,TMP:directory},stdio:['ignore','pipe','ignore']});
 let output='';child.stdout.setEncoding('utf8').on('data',v=>{output+=v;});
 const code=await new Promise<number|null>((ok,fail)=>{child.on('error',fail);child.on('close',ok);}).catch(()=>-1);
 if(code!==0)throw Error('CONNECTOR_HELPER_BUILD_FAILED '+name+' '+[...new Set(output.match(/CS\d{4}/g)??[])].join(','));
 await rename(fresh,path);return {path,sha256:await fileSha256(path)};
}
