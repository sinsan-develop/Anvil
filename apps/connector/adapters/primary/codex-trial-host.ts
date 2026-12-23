import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

/** C1 확인용 연결 프로그램(CodexTrialHost.cs)의 컴파일과 조종. 제품의 Agent 실행 경로가 아니다. */
export interface TrialHostFinal{ok:boolean;created:boolean;pid:number;exitCode:number;forced:boolean;timedOut:boolean;/** 강제 종료 직전에 남아 있던 프로세스 */remaining:TrialProcess[];active:number;elapsedMs:number}
export interface TrialProcess{pid:number;image:string;startedAt:string}
export interface TrialHost{
 ready:Promise<TrialProcess>;closed:Promise<TrialHostFinal>;
 write(value:unknown):void;end():void;stop():void;/** 조종 입력을 끊는다. 연결 프로그램이 전체를 끝낸다. */abandon():void;probe():Promise<TrialProcess[]>;
}
export interface TrialHostOptions{helper:string;executable:string;executableHash:string;cwd:string;maxSeconds:number;args:string[];env:Record<string,string>;onLine:(line:string)=>void;onError:(line:string)=>void}
const compiler='C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

export async function compileTrialHost(directory:string):Promise<{path:string;sha256:string}>{
 // csc는 `/`가 든 상대경로의 폴더 부분을 버린다(CS1504). 반드시 절대경로를 넘긴다.
 const source=fileURLToPath(new URL('../../native/CodexTrialHost.cs',import.meta.url)),path=join(directory,'CodexTrialHost.exe');
 const child=spawn(compiler,['/nologo','/target:exe','/platform:x64','/optimize+','/warnaserror+','/codepage:65001','/utf8output','/r:System.Web.Extensions.dll','/out:'+path,source],{windowsHide:true,timeout:60_000,env:{SystemRoot:'C:\\Windows',TEMP:directory,TMP:directory},stdio:['ignore','pipe','ignore']});
 let output='';child.stdout.setEncoding('utf8').on('data',v=>{output+=v;});
 const code=await new Promise<number|null>((ok,fail)=>{child.on('error',fail);child.on('close',ok);});
 if(code!==0)throw Error('TRIAL_HOST_COMPILE_FAILED '+[...new Set(output.match(/CS\d{4}/g)??[])].join(','));
 return {path,sha256:createHash('sha256').update(await readFile(path)).digest('hex')};
}
export function startTrialHost(o:TrialHostOptions):TrialHost{
 if(![o.helper,o.executable,o.cwd].every(isAbsolute)||!/^[0-9a-f]{64}$/i.test(o.executableHash)||!Number.isSafeInteger(o.maxSeconds)||o.maxSeconds<1||o.maxSeconds>600)throw Error('TRIAL_HOST_OPTIONS_INVALID');
 const child=spawn(o.helper,[o.executable,o.executableHash,o.cwd,String(o.maxSeconds),...o.args],{cwd:o.cwd,env:o.env,shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
 const ready=Promise.withResolvers<TrialProcess>(),closed=Promise.withResolvers<TrialHostFinal>();ready.promise.catch(()=>{});closed.promise.catch(()=>{});
 const probes:PromiseWithResolvers<TrialProcess[]>[]=[];let final:TrialHostFinal|null=null;
 child.stdin.on('error',()=>{});child.on('error',()=>{ready.reject(Error('TRIAL_HOST_NOT_STARTED'));closed.reject(Error('TRIAL_HOST_FAILED'));});
 const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
 lines.on('line',line=>{
  const kind=line.slice(0,2),text=line.slice(2);
  if(kind==='O ')o.onLine(text);else if(kind==='E ')o.onError(text);
  else if(kind==='C '){
   const value=JSON.parse(text);
   if(value.kind==='READY')ready.resolve(value.process);else if(value.kind==='PROBE')probes.shift()?.resolve(value.processes);
   else if(value.kind==='FINAL'){const {kind:_,...rest}=value;final=rest;}
  }
 });
 lines.on('close',()=>{
  ready.reject(Error('TRIAL_HOST_NOT_STARTED'));probes.splice(0).forEach(p=>p.reject(Error('TRIAL_HOST_CLOSED')));
  if(final)closed.resolve(final);else closed.reject(Error('TRIAL_HOST_FAILED'));
 });
 const send=(line:string)=>{if(child.stdin.writable)child.stdin.write(line+'\n');};
 return {
  ready:ready.promise,closed:closed.promise,write:v=>send('W '+JSON.stringify(v)),end:()=>send('EOF'),stop:()=>send('STOP'),abandon:()=>child.stdin.end(),
  probe:()=>{if(final||!child.stdin.writable)return Promise.reject(Error('TRIAL_HOST_CLOSED'));const p=Promise.withResolvers<TrialProcess[]>();probes.push(p);send('PROBE');return p.promise;}
 };
}
