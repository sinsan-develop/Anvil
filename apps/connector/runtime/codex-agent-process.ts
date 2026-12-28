import {existsSync,mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {codexTrialArguments,TrialSession} from '../adapters/primary/codex-trial-session.ts';
import type {TrialHost} from '../adapters/primary/codex-trial-host.ts';
import {remainingProcesses,startRunHost,type RunHost} from './codex-run-host.ts';
import {programFiles,windowsFolder} from './windows-folder.ts';
import type {AgentProcess} from './writer-agent.ts';

export interface CodexSession{open(o:{experimentalApi:boolean}):Promise<unknown>;call(method:string,params:unknown,timeoutMs:number):Promise<any>}
const check="try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch {}\n'MODE ' + $ExecutionContext.SessionState.LanguageMode\n'CODEPAGE ' + [Console]::OutputEncoding.CodePage";
/** 작업 폴더만 쓰고, Windows·Program Files·ProgramData만 더 읽는다. 적지 않은 곳은 읽기도 막힌다.
 * 명령이나 지시에 sandboxPolicy를 함께 넘기면 이 권한이 풀리므로 넘기지 않는다. */
export const agentPermissions='anvil';
export const agentPermissionSettings=[`default_permissions="${agentPermissions}"`,`permissions.${agentPermissions}.filesystem={":minimal"="read",":workspace_roots"="write"}`,`permissions.${agentPermissions}.network={enabled=false}`] as const;
/** 읽기 임무용. 위 권한에서 작업 폴더 쓰기만 뺀 것이라 확인된 경계보다 넓어지지 않는다. */
export const readPermissions='anvil_read';
export const readPermissionSettings=agentPermissionSettings.map(v=>v.replace(`="${agentPermissions}"`,`="${readPermissions}"`).replace(`permissions.${agentPermissions}.`,`permissions.${readPermissions}.`).replace('":workspace_roots"="write"','":workspace_roots"="read"'));
export const codexAgentArguments=(withChatGpt:boolean,readOnly=false):string[]=>[...(readOnly?readPermissionSettings:agentPermissionSettings).flatMap(v=>['-c',v]),...codexTrialArguments(withChatGpt)];
/** PowerShell 7이 있으면 그것, 없으면 Windows에 있는 것. */
export function readyShell(has:(path:string)=>boolean=existsSync):string{const latest=join(programFiles(),'PowerShell','7','pwsh.exe');return has(latest)?latest:join(windowsFolder(),'System32','WindowsPowerShell','v1.0','powershell.exe');}
/** 격리와 PowerShell이 확인한 상태와 다르면 시작하지 않는다. PowerShell 7이 없으면 Windows에 있는 것으로 같은 기준을 본다(5.1도 격리 안에서 통과함을 확인, 2026-12-25). */
export async function requireReadySandbox(session:CodexSession,cwd:string,has:(path:string)=>boolean=existsSync,permissions:string=agentPermissions):Promise<void>{
 if((await session.call('windowsSandbox/readiness',{},60_000))?.status!=='ready')throw Error('CODEX_SANDBOX_NOT_READY');
 const shell=readyShell(has);
 const v=await session.call('command/exec',{command:[shell,'-NoProfile','-Command',check],cwd,processId:'ready',timeoutMs:30_000,permissionProfile:permissions},60_000);
 if(v?.exitCode!==0||!/^MODE FullLanguage\r?$/m.test(v.stdout)||!/^CODEPAGE 65001\r?$/m.test(v.stdout))throw Error('CODEX_SHELL_NOT_READY');
}
/** 진행 중인 지시를 중지하고, 남은 명령을 정리하고, 입력을 닫은 뒤 0이 될 때까지 최대 60초 센다. 강제로 끝내지 않는다. */
export async function stopCodex(o:{session:CodexSession|null;threads:ReadonlyMap<string,string|null>;end:()=>void;count:()=>Promise<number|null>;sleep:(ms:number)=>Promise<unknown>;now:()=>number}):Promise<void>{
 const until=o.now()+60_000;
 for(const [threadId,turnId] of o.session?o.threads:[]){
  if(turnId)await o.session!.call('turn/interrupt',{threadId,turnId},15_000).catch(()=>{});
  await o.session!.call('thread/backgroundTerminals/clean',{threadId},15_000).catch(()=>{});
 }
 o.end();while(await o.count()!==0&&o.now()<until)await o.sleep(500);
}
/** 로그인·설정은 CODEX_HOME으로 나눈다. LOCALAPPDATA는 이 PC의 것을 써야 격리 안 PowerShell이 정상 모드로 돈다. */
export function codexEnvironment(root:string,token?:string):Record<string,string>{
 const system=windowsFolder(),profile=join(root,'profile'),temp=join(root,'temp');for(const v of [join(profile,'AppData','Roaming'),join(root,'codex'),temp])mkdirSync(v,{recursive:true});
 return {SystemRoot:system,WINDIR:system,SystemDrive:system.slice(0,2),ComSpec:system+'\\System32\\cmd.exe',PATHEXT:'.COM;.EXE;.BAT;.CMD',PATH:[system+'\\System32',system,system+'\\System32\\WindowsPowerShell\\v1.0',dirname(process.execPath)].join(';'),
  HOME:profile,USERPROFILE:profile,APPDATA:join(profile,'AppData','Roaming'),LOCALAPPDATA:process.env.LOCALAPPDATA!,CODEX_HOME:join(root,'codex'),TEMP:temp,TMP:temp,NO_COLOR:'1',RUST_LOG:'error',...(token?{ACCESS_TOKEN:token}:{})};
}
export interface CodexAgentOptions{helper:string;helperHash:string;executable:string;executableHash:string;cwd:string;stateDirectory:string;codexRoot:string;/** 보관한 로그인이 없으면 null. 로그인 없이도 켜지지만 지시는 할 수 없다. */token:()=>Promise<string|null>;/** 읽기 임무용으로 켠다 */readOnly?:boolean;/** 경계 확인만 바꿔 쓴다. 제품은 늘 기본값이다. */ready?:(session:CodexSession,cwd:string)=>Promise<void>;/** 로그인 없는 경계 확인만 원문을 남긴다. */record?:(entry:unknown)=>void}
export class CodexAgentProcess implements AgentProcess{
 readonly #o:CodexAgentOptions;#session:TrialSession|null=null;#host:RunHost|null=null;readonly threads=new Map<string,string|null>();
 constructor(o:CodexAgentOptions){this.#o=o;}
 /** 켜져 있는 동안만 있다. */
 get session():(CodexSession&Pick<TrialSession,'turn'|'tokenSeen'>)|null{return this.#session;}
 async count():Promise<number|null>{return (await remainingProcesses(this.#o).catch(()=>null))?.length??null;}
 async start():Promise<void>{
  const o=this.#o,token=await o.token();let line=(_:string)=>{},error=(_:string)=>{};
  const host=await startRunHost({...o,args:codexAgentArguments(token!==null,o.readOnly),env:codexEnvironment(o.codexRoot,token??undefined),onLine:v=>line(v),onError:v=>error(v)});this.#host=host;
  void host.closed.catch(()=>{}).then(()=>{if(this.#host===host){this.#host=null;this.#session=null;this.threads.clear();}});
  // 대화 처리는 C1에서 확인한 것을 쓴다. 강제 종료 자리는 비워 둔다. 원문은 남기지 않는다.
  const session=new TrialSession({...(token?{token}:{}),record:o.record??(()=>{}),start:(onLine,onError)=>{line=onLine;error=onError;return {...host,stop:()=>{},abandon:()=>{},closed:host.closed.then(f=>({ok:f.ended&&!f.fault,created:f.created,pid:f.pid,exitCode:f.exitCode,forced:false,timedOut:false,remaining:[],active:0,elapsedMs:f.elapsedMs}))} satisfies TrialHost;}});
  this.#session=session;
  try{await session.open({experimentalApi:true});await (o.ready?o.ready(session,o.cwd):requireReadySandbox(session,o.cwd,undefined,o.readOnly?readPermissions:agentPermissions));}catch(e){await this.stop();throw e;}
 }
 async stop():Promise<void>{await stopCodex({session:this.#session,threads:this.threads,end:()=>this.#host?.end(),count:()=>this.count(),sleep,now:Date.now});}
}
