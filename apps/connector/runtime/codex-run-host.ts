import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {uptime} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileSha256} from './connector-helpers.ts';
import {windowsFolder} from './windows-folder.ts';

/** 실행용 도우미(CodexRunHost.cs)의 조종. 남은 프로세스를 스스로 강제로 끝내지 않는다. */
export interface RunProcess{pid:number;image:string;startedAt:string}
export interface RunFinal{ended:boolean;created:boolean;pid:number;exitCode:number;fault:boolean;elapsedMs:number}
export interface RunHost{ready:Promise<RunProcess>;closed:Promise<RunFinal>;write(value:unknown):void;end():void;probe():Promise<RunProcess[]>}
export interface RunHostOptions{helper:string;helperHash:string;executable:string;executableHash:string;cwd:string;stateDirectory:string;args:string[];env:Record<string,string>;onLine:(line:string)=>void;onError:(line:string)=>void}
interface RunRecord{schemaVersion:1;group:string;startedAt:string}
const recordOf=(directory:string)=>join(directory,'run.json'),resultOf=(directory:string,group:string)=>join(directory,`run-${group.slice(15)}.json`);

function readRecord(directory:string):RunRecord|null{
 if(!existsSync(recordOf(directory)))return null;
 try{const v=JSON.parse(readFileSync(recordOf(directory),'utf8'));if(v?.schemaVersion!==1||!/^Local\\AnvilRun-[0-9a-f-]{36}$/.test(v.group)||!Number.isFinite(Date.parse(v.startedAt)))throw Error();return v;}catch{throw Error('RUN_RECORD_INVALID');}
}
function ended(directory:string,r:RunRecord,bootAt:number):boolean{
 // PC를 다시 켰다면 그 전에 띄운 프로세스는 남아 있을 수 없다. 시계 오차 1분을 뺀다.
 if(Date.parse(r.startedAt)<bootAt-60_000)return true;
 try{const v=JSON.parse(readFileSync(resultOf(directory,r.group),'utf8'));return v.group===r.group&&v.remaining===0;}catch{return false;}
}
async function group(helper:string,mode:'count'|'force',name:string):Promise<{found:boolean;processes:RunProcess[]}>{
 const child=spawn(helper,[mode,name],{shell:false,windowsHide:true,timeout:20_000,env:{SystemRoot:windowsFolder()},stdio:['ignore','pipe','ignore']});let text='';child.stdout.setEncoding('utf8').on('data',v=>{text+=v;});
 const code=await new Promise<number|null>((ok,fail)=>{child.on('error',fail);child.on('close',ok);}).catch(()=>-1);
 const line=text.split(/\r?\n/).find(v=>v.startsWith('C '));if(code!==0||!line)throw Error('RUN_GROUP_UNKNOWN');const v=JSON.parse(line.slice(2));if(v.kind!=='GROUP')throw Error('RUN_GROUP_UNKNOWN');return v;
}
const verified=async(helper:string,hash:string)=>{if(await fileSha256(helper)!==hash)throw Error('RUN_HELPER_CHANGED');};
/** 우리가 마지막으로 띄운 묶음에 지금 남은 프로세스. 알 수 없으면 null이다. 0과 모름을 섞지 않는다. */
export async function remainingProcesses(o:{helper:string;helperHash:string;stateDirectory:string;bootAt?:number}):Promise<RunProcess[]|null>{
 const record=readRecord(o.stateDirectory),bootAt=o.bootAt??Date.now()-uptime()*1000;if(!record||ended(o.stateDirectory,record,bootAt))return [];
 await verified(o.helper,o.helperHash);const found=await group(o.helper,'count',record.group);
 if(found.found)return found.processes;
 // 세는 사이에 끝났으면 결과 파일이 막 생겼을 수 있다.
 return ended(o.stateDirectory,record,bootAt)?[]:null;
}
/** 사람이 남은 목록을 보고 승인한 뒤에만 부른다. 우리가 띄운 묶음만 끝낸다. */
export async function forceRemaining(o:{helper:string;helperHash:string;stateDirectory:string}):Promise<RunProcess[]|null>{
 const record=readRecord(o.stateDirectory);if(!record)return [];await verified(o.helper,o.helperHash);const v=await group(o.helper,'force',record.group);return v.found?v.processes:null;
}
export async function startRunHost(o:RunHostOptions):Promise<RunHost>{
 if(![o.helper,o.executable,o.cwd,o.stateDirectory].every(isAbsolute)||!/^[0-9a-f]{64}$/.test(o.executableHash))throw Error('RUN_HOST_OPTIONS_INVALID');
 const left=await remainingProcesses(o);if(left===null||left.length)throw Error('RUN_STILL_REMAINING');await verified(o.helper,o.helperHash);
 // 띄우기 전에 기록한다. 띄운 직후 꺼져도 무엇을 찾아야 하는지 남는다.
 const name='Local\\AnvilRun-'+randomUUID(),record:RunRecord={schemaVersion:1,group:name,startedAt:new Date().toISOString()};writeFileSync(recordOf(o.stateDirectory),JSON.stringify(record));
 // detached: 이 프로그램이 꺼져도 Windows가 도우미를 함께 끝내지 않게 한다.
 const child=spawn(o.helper,['run',resultOf(o.stateDirectory,name),name,o.executable,o.executableHash,o.cwd,...o.args],{cwd:o.cwd,env:o.env,shell:false,detached:true,windowsHide:true,stdio:['pipe','pipe','ignore']});
 const ready=Promise.withResolvers<RunProcess>(),closed=Promise.withResolvers<RunFinal>();ready.promise.catch(()=>{});closed.promise.catch(()=>{});
 const probes:PromiseWithResolvers<RunProcess[]>[]=[];let final:RunFinal|null=null;
 child.stdin.on('error',()=>{});child.on('error',()=>{ready.reject(Error('RUN_HOST_NOT_STARTED'));closed.reject(Error('RUN_HOST_FAILED'));});
 const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
 lines.on('line',line=>{
  const kind=line.slice(0,2),text=line.slice(2);if(kind==='O ')o.onLine(text);else if(kind==='E ')o.onError(text);
  else if(kind==='C '){const v=JSON.parse(text);if(v.kind==='READY')ready.resolve(v.process);else if(v.kind==='PROBE')probes.shift()?.resolve(v.processes);else if(v.kind==='FINAL'){const {kind:_,...rest}=v;final=rest;}}
 });
 lines.on('close',()=>{
  // 만들기 전에 거절된 실행은 남은 것이 없다. 기록도 그렇게 남긴다.
  if(final&&!final.created)writeFileSync(resultOf(o.stateDirectory,name),JSON.stringify({group:name,remaining:0,exitCode:-1,endedAt:new Date().toISOString()}));
  ready.reject(Error('RUN_HOST_NOT_STARTED'));probes.splice(0).forEach(p=>p.reject(Error('RUN_HOST_CLOSED')));if(final)closed.resolve(final);else closed.reject(Error('RUN_HOST_FAILED'));
 });
 const send=(line:string)=>{if(child.stdin.writable)child.stdin.write(line+'\n');};
 return {ready:ready.promise,closed:closed.promise,write:v=>send('W '+JSON.stringify(v)),end:()=>send('EOF'),
  probe:()=>{if(final||!child.stdin.writable)return Promise.reject(Error('RUN_HOST_CLOSED'));const p=Promise.withResolvers<RunProcess[]>();probes.push(p);send('PROBE');return p.promise;}};
}
