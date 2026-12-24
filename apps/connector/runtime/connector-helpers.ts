import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {windowsFolder} from './windows-folder.ts';

/** Windows에 기본으로 있는 C# 컴파일러로 도우미를 만든다. */
export const connectorHelpers={ProtectedStore:['System.Security.dll'],TokenStore:['System.Security.dll'],CodexRunHost:[]} as const;
export type ConnectorHelper=keyof typeof connectorHelpers;
export interface BuiltHelper{path:string;/** 이 PC에서 만든 파일의 해시. 띄우기 전에 대조한다. */sha256:string;/** 어느 PC에서나 같은 값. 서버 설정과 맞춘다. */sourceSha256:string}
export const helperCompileOptions=(name:ConnectorHelper)=>['/nologo','/target:exe','/platform:x64','/optimize+','/warnaserror+','/codepage:65001','/utf8output','/r:System.Core.dll','/r:System.Web.Extensions.dll',...connectorHelpers[name].map(v=>'/r:'+v)];
export const fileSha256=async(path:string)=>createHash('sha256').update(await readFile(path)).digest('hex');
/** 컴파일한 파일은 같은 소스여도 매번 다르다. 그래서 소스와 옵션으로 식별한다. PC마다 다른 경로는 넣지 않는다. */
export const helperSourceSha256=(source:string,options:readonly string[])=>createHash('sha256').update(JSON.stringify(['ANVIL_CONNECTOR_HELPER_V1',options,source.replaceAll('\r\n','\n')])).digest('hex');

/** 이 소스로 만든 파일이 기록과 같으면 다시 쓰고, 아니면 새로 만든다. 이름에 식별값이 있어 옛 도우미가 실행 중이어도 부딪히지 않는다. */
export async function buildConnectorHelper(name:ConnectorHelper,directory:string,source=fileURLToPath(new URL(`../native/${name}.cs`,import.meta.url))):Promise<BuiltHelper>{
 const options=helperCompileOptions(name),sourceSha256=helperSourceSha256(await readFile(source,'utf8'),options),path=join(directory,`Anvil${name}-${sourceSha256.slice(0,16)}.exe`),record=path+'.json',fresh=path+'.new';
 try{const v=JSON.parse(await readFile(record,'utf8'));if(v.schemaVersion===1&&v.sourceSha256===sourceSha256&&v.sha256===await fileSha256(path))return {path,sha256:v.sha256,sourceSha256};}catch{/* 없거나 깨졌으면 새로 만든다. */}
 const windows=windowsFolder(),child=spawn(join(windows,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),[...options,'/out:'+fresh,source],{windowsHide:true,timeout:120_000,env:{SystemRoot:windows,TEMP:directory,TMP:directory},stdio:['ignore','pipe','ignore']});
 let output='';child.stdout.setEncoding('utf8').on('data',v=>{output+=v;});
 const code=await new Promise<number|null>((ok,fail)=>{child.on('error',fail);child.on('close',ok);}).catch(()=>-1);
 if(code!==0)throw Error('CONNECTOR_HELPER_BUILD_FAILED '+name+' '+[...new Set(output.match(/CS\d{4}/g)??[])].join(','));
 // 기록을 먼저 남긴다. 그 사이에 꺼지면 파일이 기록과 달라 다음에 새로 만든다.
 const sha256=await fileSha256(fresh);await writeFile(record,JSON.stringify({schemaVersion:1,sourceSha256,sha256})+'\n');await rename(fresh,path);return {path,sha256,sourceSha256};
}
