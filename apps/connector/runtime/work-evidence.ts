import {createHash,randomUUID} from 'node:crypto';
import {existsSync,readFileSync,realpathSync,statSync} from 'node:fs';
import {isAbsolute,join,relative,resolve} from 'node:path';
import {missionLimits,type WorkEvidence} from '../../../contracts/runtime/agent-mission-v1.ts';
import {agentPermissions,type CodexSession} from './codex-agent-process.ts';
import {fileSha256} from './connector-helpers.ts';
import {windowsFolder} from './windows-folder.ts';

/** 작업 폴더 안의 실제 파일. 없으면 null이다. 링크로 작업 폴더 밖을 가리키면 읽지 않는다. */
export function insideFile(cwd:string,target:string):string|null{
 let real:string;try{real=realpathSync(join(cwd,target));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;return null;}
 const inside=relative(realpathSync(cwd),real);if(!inside||inside.startsWith('..')||isAbsolute(inside)||!statSync(real).isFile())throw Error('EVIDENCE_PATH_INVALID');return real;
}
/** 바꿔도 되는 파일의 지금 해시. 없으면 null이다. */
export async function targetHashes(cwd:string,targets:readonly string[]):Promise<(string|null)[]>{
 const all:(string|null)[]=[];for(const target of targets){const path=insideFile(cwd,target);all.push(path===null?null:await fileSha256(path));}return all;
}
const read=(path:string)=>existsSync(path)?readFileSync(path,'utf8').trim():null,commit=(v:string|null|undefined)=>v&&/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(v)?v:null;
/** 작업 폴더의 지금 commit. Git을 실행하지 않고 파일만 읽는다. Git 폴더가 아니거나 읽을 수 없으면 null이다. */
export function gitCommit(cwd:string):string|null{
 try{
  let git=join(cwd,'.git');if(!existsSync(git))return null;if(statSync(git).isFile()){const at=/^gitdir: (.+)$/.exec(read(git)!);if(!at)return null;git=resolve(cwd,at[1]!);}
  const head=read(join(git,'HEAD')),name=head&&/^ref: (refs\/[^\s\\:]+)$/.exec(head)?.[1];if(!name||name.includes('..'))return commit(head);
  const shared=read(join(git,'commondir')),common=shared?resolve(git,shared):git;
  return commit(read(join(git,name))??read(join(common,name))??read(join(common,'packed-refs'))?.split(/\r?\n/).find(v=>v.endsWith(' '+name))?.split(' ')[0]);
 }catch{return null;}
}
/** 사람이 적은 확인 명령을 모델 없이 차례로 실행한다. Agent와 같은 격리와 권한을 쓴다. */
export function checkRunner({session,cwd}:{session:Pick<CodexSession,'call'>;cwd:string}){
 let current:string|null=null,stopped=false;
 return{
  async run(commands:readonly string[],until:number):Promise<WorkEvidence['checks']>{
   const all:WorkEvidence['checks']=[];
   for(const command of commands){
    if(stopped)throw Error('AGENT_STOPPED');const startedAt=new Date().toISOString(),begin=performance.now(),timeoutMs=Math.floor(until-Date.now());let exitCode:number|null=null,output='';
    if(timeoutMs>=1000){
     const processId=current=randomUUID();
     // 글을 환경변수로 넘기면 따옴표와 &&가 적은 그대로 남는다. 출력은 UTF-8로 받는다.
     const v=await session.call('command/exec',{command:[join(windowsFolder(),'System32','cmd.exe'),'/d','/s','/c','chcp 65001>nul&%ANVIL_CHECK%'],env:{ANVIL_CHECK:command},cwd,processId,timeoutMs,outputBytesCap:1_048_576,permissionProfile:agentPermissions},timeoutMs+30_000).finally(()=>{current=null;});
     if(stopped)throw Error('AGENT_STOPPED');output=[v.stdout,v.stderr].filter(Boolean).join('\n');
     // Codex는 시간이 다 되어 끝낸 명령에 124를 준다. 명령이 스스로 낸 124와는 걸린 시간으로 가른다.
     exitCode=v.exitCode===124&&performance.now()-begin>=timeoutMs?null:v.exitCode;
    }
    all.push({command,startedAt,finishedAt:new Date().toISOString(),exitCode,output:output.replaceAll('\0','').slice(-missionLimits.checkOutput).toWellFormed(),outputHash:createHash('sha256').update(output).digest('hex')});
   }
   return all;
  },
  async stop():Promise<void>{stopped=true;if(current)await session.call('command/exec/terminate',{processId:current},15_000).catch(()=>{});},
 };
}
