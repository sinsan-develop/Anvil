import {X509Certificate} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import type {FastifyInstance} from 'fastify';
import {codexPackages,nodePackage,type SetupPackage} from '../../../../contracts/runtime/connector-packages-v1.ts';
import type {WriterRuntimeV1} from '../../../../contracts/runtime/writer-connector-v1.ts';
import type {ConnectorBundle} from '../../../../scripts/build-connector.ts';
import {AuthFailure} from '../access/failure.ts';
import {sessionToken,type AccessRoutesOptions} from '../access/routes.ts';

export interface SetupPackages{node:typeof nodePackage;codex:SetupPackage&{executableSha256:string}}
const crlf=(text:string)=>text.replaceAll('\r\n','\n').replaceAll('\n','\r\n'),marks=['#ANVIL-SCRIPT','#ANVIL-DATA'] as const;
/**
 * 더블클릭하면 Windows PowerShell로 뒤쪽의 스크립트를 실행하는 파일. 실행 정책은 바꾸지 않는다.
 * 스스로 지우는 파일은 결과를 읽을 수 있게 멈췄다가 창을 닫는다. exit /b는 지워진 파일을 다시 찾아 오류를 낸다.
 */
export function commandFile(script:string,data:unknown,removesItself:boolean):string{
 const json=JSON.stringify(data);if(marks.some(v=>script.includes(v)||json.includes(v)))throw Error('CONNECTOR_SETUP_INVALID');
 const command="$t=[IO.File]::ReadAllText($env:ANVIL_SETUP).Split([string[]](('#ANVIL-'+'SCRIPT'),('#ANVIL-'+'DATA')),[StringSplitOptions]::None);& ([ScriptBlock]::Create($t[1])) $t[2]";
 return crlf(['@echo off','chcp 65001 >nul','title Anvil','setlocal DisableDelayedExpansion','set "ANVIL_SETUP=%~f0"','rem PowerShell 7 modules break Windows PowerShell','set "PSModulePath="','cd /d "%SystemRoot%"',
  `"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command "${command}" ${removesItself?'& pause & exit':'|| pause & exit /b'}`,marks[0],script,marks[1],json,''].join('\n'));
}
/** 비밀은 넣지 않는다. 서버 주소, 공개 인증서, 받을 파일의 해시, 프로그램뿐이다. */
export function setupFile(o:{origin:string;ca:string|null;bundle:ConnectorBundle;packages:SetupPackages}):string{
 const files:Record<string,string>={...o.bundle.files,'uninstall.cmd':commandFile(o.bundle.uninstall,{},true),...(o.ca===null?{}:{'ca.crt':o.ca})};
 return commandFile(o.bundle.install,{version:o.bundle.version,origin:o.origin,...o.packages,files:Object.fromEntries(Object.entries(files).map(([name,text])=>[name,Buffer.from(text,'utf8').toString('base64')]))},false);
}
/** 공개 인증서만 꺼낸다. 파일에 다른 것이 섞여 있어도 내보내지 않는다. */
export function publicCertificates(pem:string):string{
 const found=pem.match(/-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/g);if(!found)throw Error('CONNECTOR_SETUP_CA_INVALID');return found.map(v=>new X509Certificate(v).toString()).join('');
}
export interface ConnectorSetupSource{origin:string;/** null이면 공인 인증서를 쓰는 서버다. */ca:string|null;runtime:WriterRuntimeV1;bundle:URL}
export async function connectorSetup(source:ConnectorSetupSource):Promise<{file:string;downloadBytes:number}>{
 const codex=codexPackages[source.runtime.version],unavailable=(reason:string):never=>{console.error('ANVIL_CONNECTOR_SETUP_UNAVAILABLE '+reason);throw new AuthFailure('CONNECTOR_SETUP_UNAVAILABLE',409);};
 if(!codex)return unavailable('CODEX_PACKAGE_UNKNOWN '+source.runtime.version);
 let bundle:ConnectorBundle;try{bundle=JSON.parse(await readFile(source.bundle,'utf8'));}catch{return unavailable('BUNDLE_MISSING');}
 // 다르면 설치해도 연결되지 않는다.
 if(bundle.schemaVersion!==1||bundle.helperSourceSha256!==source.runtime.helperSourceSha256)return unavailable('BUNDLE_NOT_CURRENT');
 return {file:setupFile({origin:source.origin,ca:source.ca,bundle,packages:{node:nodePackage,codex:{...codex,executableSha256:source.runtime.executableSha256}}}),downloadBytes:nodePackage.bytes+codex.bytes};
}
/** 설치 파일에 넣을 인증 기관. 따로 정하지 않으면 서버 인증서 옆의 ca.crt를 보고, 이 서버 인증서를 발급한 것이 아니면 쓰지 않는다. 중계 서버를 거치면 PC는 그쪽의 공인 인증서를 보므로 넣지 않는다. */
export async function setupCa(certificate:string,chosen?:string,proxied=false):Promise<string|null>{
 if(proxied)return null;
 let text:string;try{text=await readFile(chosen??join(dirname(certificate),'ca.crt'),'utf8');}catch(error){if(chosen===undefined&&(error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
 const ca=publicCertificates(text);if(new X509Certificate(await readFile(certificate)).checkIssued(new X509Certificate(ca)))return ca;if(chosen!==undefined)throw Error('CONNECTOR_SETUP_CA_INVALID');return null;
}
export function registerConnectorSetup(app:FastifyInstance,access:AccessRoutesOptions,source:ConnectorSetupSource):void{
 const host=new URL(access.origin).host;
 app.register(async scope=>{
  scope.addHook('onRequest',async request=>{if(request.headers.host!==host)throw new AuthFailure('ORIGIN_INVALID',403);await access.repository.session(sessionToken(request));});
  scope.get('/api/v1/connector/setup',async()=>({downloadBytes:(await connectorSetup(source)).downloadBytes}));
  scope.get('/api/v1/connector/setup-file',async(_request,reply)=>reply.header('content-disposition','attachment; filename="Anvil-PC-Setup.cmd"').header('cache-control','no-store').type('application/octet-stream').send((await connectorSetup(source)).file));
 });
}
