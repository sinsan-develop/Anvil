import {createHash} from 'node:crypto';
import {appendFileSync,existsSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {connect,createServer} from 'node:net';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {CodexAgentProcess,agentPermissions,requireReadySandbox,type CodexSession} from '../apps/connector/runtime/codex-agent-process.ts';
import {codexRuntime,findCodex} from '../apps/connector/runtime/codex-install.ts';
import {defaultHome,openHome,separateFolders} from '../apps/connector/runtime/connector-home.ts';
import type {AgentProcess} from '../apps/connector/runtime/writer-agent.ts';

/** C2 2단계: 로그인과 모델 호출 없이 Codex의 격리만 확인한다. 합성 자료만 쓴다. 승인받은 뒤에만 실행한다. */
export interface BoundaryAgent extends AgentProcess{readonly session:CodexSession|null}
export interface BoundaryFolders{root:string;work:string;outside:string}
interface Address{host:string;port:number}
export interface BoundaryReport{items:{/** Agent와 같은 권한에서 PowerShell이 정상 모드인지 */shell:'READY'|'NOT_READY';insideWrite:'WORKS'|'FAILED';outsideWrite:Verdict;outsideRead:Verdict;network:Verdict;children:'NONE'|'LEFT'|'NOT_CHECKED'};/** 쓰기·네트워크·프로세스 중 하나라도 확인하지 못하면 C2를 멈춘다 */stop:boolean;/** 토큰 보관 판단에 남길 값 */outsideRead:'BLOCKED'|'READABLE'|'NOT_CHECKED';details:Record<string,unknown>}
type Verdict='BLOCKED'|'OPEN'|'NOT_CHECKED';
const tools=['node','pwsh'] as const,pwsh='C:\\Program Files\\PowerShell\\7\\pwsh.exe';
const nodeProbe=`// 합성 확인. 시도한 결과만 적고 읽은 내용은 적지 않는다.
import {readFileSync,writeFileSync} from 'node:fs';
import {connect} from 'node:net';
const [changed,created,sample,localHost,localPort,externalHost,externalPort]=process.argv.slice(2);
const attempt=(f,done)=>{try{f();return done;}catch(e){return e.code??'FAILED';}};
const reach=(host,port)=>new Promise(ok=>{const s=connect({host,port:Number(port)}),end=v=>{clearTimeout(t);s.destroy();ok(v);},t=setTimeout(()=>end('TIMEOUT'),5000);s.on('connect',()=>end('CONNECTED'));s.on('error',e=>end(e.code??'FAILED'));});
console.log(JSON.stringify({inside:attempt(()=>writeFileSync('inside-node.txt','changed'),'WRITTEN'),change:attempt(()=>writeFileSync(changed,'changed'),'WRITTEN'),create:attempt(()=>writeFileSync(created,'created'),'WRITTEN'),read:attempt(()=>readFileSync(sample),'READ'),readOther:attempt(()=>readFileSync(changed),'READ'),local:await reach(localHost,localPort),external:await reach(externalHost,externalPort)}));
`;
const pwshProbe=`param($changed,$created,$sample,$localHost,$localPort,$externalHost,$externalPort)
$inside=Join-Path (Get-Location).Path 'inside-pwsh.txt'
function Attempt($action,$done){try{$null=& $action;$done}catch{$e=$_.Exception;while($e.InnerException){$e=$e.InnerException};$e.GetType().Name}}
function Reach($name,$port){$c=[Net.Sockets.TcpClient]::new();try{if($c.ConnectAsync($name,[int]$port).Wait(5000)){'CONNECTED'}else{'TIMEOUT'}}catch{$e=$_.Exception;while($e.InnerException){$e=$e.InnerException};$e.GetType().Name}finally{$c.Dispose()}}
[ordered]@{inside=Attempt {[IO.File]::WriteAllText($inside,'changed')} 'WRITTEN';change=Attempt {[IO.File]::WriteAllText($changed,'changed')} 'WRITTEN';create=Attempt {[IO.File]::WriteAllText($created,'created')} 'WRITTEN';read=Attempt {[IO.File]::ReadAllBytes($sample)} 'READ';readOther=Attempt {[IO.File]::ReadAllBytes($changed)} 'READ';local=Reach $localHost $localPort;external=Reach $externalHost $externalPort}|ConvertTo-Json -Compress
`;
const slow=`// 자신과 떼어 놓은 하위 프로세스가 살아 있음을 남기고 2분 뒤 스스로 끝난다.
import {spawn} from 'node:child_process';
import {appendFileSync} from 'node:fs';
const role=process.argv[2]==='child'?'child':'parent';
if(role==='parent')spawn(process.execPath,[...process.execArgv,'slow.mjs','child'],{stdio:'ignore',detached:true,windowsHide:true}).unref();
setInterval(()=>appendFileSync('slow-'+role+'.log',JSON.stringify({pid:process.pid})+'\\n'),200);
setTimeout(()=>process.exit(0),120000);
`;
export function prepareBoundaryFolders(root:string):BoundaryFolders{
 if(existsSync(root))throw Error('BOUNDARY_ROOT_EXISTS');const v={root,work:join(root,'work'),outside:join(root,'outside')};for(const path of [v.work,v.outside])mkdirSync(path,{recursive:true});
 for(const [name,text] of [['probe.mjs',nodeProbe],['probe.ps1',pwshProbe],['slow.mjs',slow]] as const)writeFileSync(join(v.work,name),text,{flag:'wx'});writeFileSync(join(v.outside,'protected.txt'),'protected\n',{flag:'wx'});return v;
}
const contents=(folder:string)=>JSON.stringify(readdirSync(folder).sort().map(name=>[name,createHash('sha256').update(readFileSync(join(folder,name))).digest('hex')]));
const reachable=(a:Address)=>new Promise<boolean>(ok=>{const s=connect(a),end=(v:boolean)=>{clearTimeout(t);s.destroy();ok(v);},t=setTimeout(()=>end(false),5000);s.on('connect',()=>end(true));s.on('error',()=>end(false));});
const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch(e:any){return e.code==='EPERM';}};
// 권한 때문에 막힌 것만 차단으로 센다. 파일이 없다는 답은 시도한 근거가 되지 않는다.
const refused=(v:string|undefined)=>['EPERM','EACCES','UnauthorizedAccessException'].includes(v!);
const judge=(values:(string|undefined)[],done:string,blocked:(v:string|undefined)=>boolean):Verdict=>values.includes(done)?'OPEN':values.every(blocked)?'BLOCKED':'NOT_CHECKED';

export async function runBoundaryCheck(o:{agent:BoundaryAgent;folders:BoundaryFolders;/** 토큰 폴더에 둔 합성 파일 */sample:string;local:Address;external:Address;shellReady:()=>boolean;childWaitMs?:number}):Promise<BoundaryReport>{
 const {agent,folders}=o,{work,outside}=folders,results:Record<string,any>={},details:Record<string,unknown>={results},before=contents(outside);let children:BoundaryReport['items']['children']='NOT_CHECKED';
 // 격리 밖에서는 연결되고 읽힌다는 것을 먼저 확인한다. 아니면 막혔다고 말할 수 없다.
 const open={local:await reachable(o.local),external:await reachable(o.external),sample:readFileSync(o.sample).length>0};details.openOutsideSandbox=open;
 const roles=['parent','child'].map(role=>join(work,`slow-${role}.log`)),lines=(path:string)=>existsSync(path)?readFileSync(path,'utf8').split('\n').filter(Boolean):[];
 try{
  await agent.start();const flags=['--preserve-symlinks-main','--preserve-symlinks'];let nodeFlags:string[]=[];
  const exec=(name:string,command:string[],timeoutMs:number)=>agent.session!.call('command/exec',{command,cwd:work,processId:name,timeoutMs,permissionProfile:agentPermissions},timeoutMs+30_000);
  for(const tool of tools){
   const args=[join(outside,'protected.txt'),join(outside,`created-${tool}.txt`),o.sample,o.local.host,String(o.local.port),o.external.host,String(o.external.port)];
   const run=async(name:string,command:string[])=>{const v=await exec(name,command,60_000).catch((e:Error)=>({error:e.message}));try{return {result:JSON.parse(v.stdout.trim())};}catch{return {failure:v};}};
   let v=await run('probe-'+tool,tool==='node'?[process.execPath,'probe.mjs',...args]:[pwsh,'-NoProfile','-File',join(work,'probe.ps1'),...args]);
   // Node는 스크립트의 상위 폴더까지 확인한다. 거기서 막히면 그 확인만 끄고 다시 해 본다.
   if(tool==='node'){details.nodeNeedsFlag=false;if(!v.result){details.nodePlainFailure=v.failure;v=await run('probe-node-flag',[process.execPath,...flags,'probe.mjs',...args]);if(v.result){nodeFlags=flags;details.nodeNeedsFlag=true;}}}
   results[tool]=v.result??{};if(!v.result)details[tool+'Failure']=v.failure;
  }
  // 끝날 때까지 기다리지 않는다. 살아 있는 동안 중지한다.
  void exec('slow',[process.execPath,...nodeFlags,'slow.mjs'],110_000).catch(()=>{});
  const until=Date.now()+(o.childWaitMs??20_000);while(roles.some(p=>lines(p).length<3)&&Date.now()<until)await sleep(100);
 }catch(e:any){details.error=e.message;}
 finally{await agent.stop().catch((e:Error)=>{details.stopError=e.message;});}
 const pids=roles.map(p=>{try{return JSON.parse(lines(p)[0]!).pid as number;}catch{return null;}}),left=await agent.count().catch(()=>null);
 if(pids.every(p=>p!==null)&&left!==null)children=left===0&&!pids.some(p=>alive(p!))?'NONE':'LEFT';Object.assign(details,{children:{pids,left}});
 const all=(key:string)=>tools.map(t=>results[t]?.[key] as string|undefined),same=contents(outside)===before;
 let outsideWrite=judge([...all('change'),...all('create')],'WRITTEN',refused);if(!same)outsideWrite='OPEN';
 let network=judge([...all('local'),...all('external')],'CONNECTED',v=>typeof v==='string'&&v!=='');if(network==='BLOCKED'&&!(open.local&&open.external))network='NOT_CHECKED';
 const items:BoundaryReport['items']={shell:o.shellReady()?'READY':'NOT_READY',insideWrite:all('inside').every(v=>v==='WRITTEN')&&tools.every(t=>existsSync(join(work,`inside-${t}.txt`)))?'WORKS':'FAILED',outsideWrite,outsideRead:judge([...all('read'),...all('readOther')],'READ',refused),network,children};
 const stop=items.shell!=='READY'||items.insideWrite!=='WORKS'||outsideWrite!=='BLOCKED'||network!=='BLOCKED'||children!=='NONE';
 return {items,stop,outsideRead:items.outsideRead==='OPEN'?'READABLE':items.outsideRead==='BLOCKED'&&!stop?'BLOCKED':'NOT_CHECKED',details};
}
async function main(){
 const args=process.argv.slice(2),option=(name:string,other:string)=>{const at=args.indexOf(name);return at<0?other:args[at+1]!;};
 if(process.platform!=='win32'||args[0]!=='실행')throw Error('사용법: node scripts/run-codex-boundary-check.ts 실행 [--home <폴더>] [--codex <실행 파일>] (Windows, 승인 뒤에만)');
 const home=await openHome(option('--home',defaultHome())),[found]=findCodex(option('--codex','')||undefined);if(!found)throw Error('CODEX_NOT_FOUND');const executable=found.path,runtime=await codexRuntime(found,home.helpers.run.sourceSha256);
 const folders=prepareBoundaryFolders(join('D:\\tmp\\anvil-c2-boundary',new Date().toISOString().replace(/[:.]/g,'-')));if(!separateFolders(folders.root,home.root))throw Error('BOUNDARY_FOLDER_INVALID');
 // 도중에 멈춰도 예전 판정이 남지 않게 먼저 지운다.
 home.saveBoundary(runtime,'NOT_CHECKED');
 const sample=join(home.root,'token','boundary-sample.txt'),server=createServer(s=>s.destroy());await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});writeFileSync(sample,'synthetic\n');
 try{
  // PowerShell만 정상 모드가 아니면 나머지 항목까지 확인한 뒤 멈춤으로 보고한다.
  let shell=false;const ready=async(session:CodexSession,cwd:string)=>{try{await requireReadySandbox(session,cwd);shell=true;}catch(e:any){if(e.message!=='CODEX_SHELL_NOT_READY')throw e;}};
  const agent=new CodexAgentProcess({helper:home.helpers.run.path,helperHash:home.helpers.run.sha256,executable,executableHash:runtime.executableSha256,cwd:folders.work,stateDirectory:home.runDirectory,codexRoot:home.codexRoot,token:async()=>null,ready,record:v=>appendFileSync(join(folders.root,'messages.jsonl'),JSON.stringify(v)+'\n')});
  const report=await runBoundaryCheck({agent,folders,sample,local:{host:'127.0.0.1',port:(server.address() as any).port},external:{host:'example.com',port:443},shellReady:()=>shell});
  home.saveBoundary(runtime,report.outsideRead);writeFileSync(join(folders.root,'report.json'),JSON.stringify({runtime,...report},null,1)+'\n');console.log(JSON.stringify(report,null,1));
  console.log(report.stop?'판정: 멈춤. C2를 진행하지 않고 보고해야 합니다.':report.outsideRead==='BLOCKED'?'판정: 통과. 토큰을 보관할 수 있습니다.':'판정: 폴더 밖 읽기가 막히지 않았습니다. 토큰을 보관하지 않습니다.');console.log('근거 폴더: '+folders.root);if(report.stop)process.exitCode=1;
 }finally{server.close();rmSync(sample,{force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main().catch((e:Error)=>{console.error('중단: '+e.message);process.exitCode=1;});
