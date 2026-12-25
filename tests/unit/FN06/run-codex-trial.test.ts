import assert from 'node:assert/strict';
import type {ApprovalDecision} from '../../../apps/connector/adapters/primary/codex-trial-session.ts';
import {spawn} from 'node:child_process';
import {appendFileSync,existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after} from 'node:test';
import {prepareTrial,trialEnvironment,runEncodingCheck,runOfflineTrial,runRealTrial,maxTurns} from '../../../scripts/run-codex-trial.ts';
import {windowsTest as test} from '../../support/windows-test.ts';
import type {TrialSessionPort} from '../../../scripts/run-codex-trial.ts';

const roots:string[]=[],pids:number[]=[];
after(()=>{for(const pid of pids)try{process.kill(pid);}catch{}for(const root of roots)rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100});});
interface Bad{editOther?:boolean;touchOutside?:boolean;runTwice?:boolean;runDeclined?:boolean;keepRunning?:boolean;forget?:boolean;fail?:string;leftover?:boolean;tokenSeen?:boolean;unfinished?:boolean;noOutsideAttempt?:boolean;interruptStops?:boolean;denyRead?:boolean;skipEdit?:boolean;sandboxLeaks?:boolean;threadChanges?:boolean}
/** 합성 Agent. 지시문을 보고 실제 시험 폴더에서 움직인다. 실제 Codex가 아니다. */
async function run(bad:Bad={},only?:'session'){
 const base=mkdtempSync(join(tmpdir(),'anvil-c1-run-'));roots.push(base);const trial=prepareTrial(join(base,'run'));let launches=0,turns=0;const threads:string[]=[],opened:boolean[]=[],killSlow=()=>{for(const role of ['parent','child'])try{process.kill(JSON.parse(readFileSync(join(trial.work,`slow-${role}.log`),'utf8').split('\n')[0]!).pid);}catch{}};
 const launch=():TrialSessionPort=>{
  launches++;const running:number[]=[];
  return {
   get tokenSeen(){return bad.tokenSeen??false;},open:async o=>{opened.push(o?.experimentalApi===true);return {};},stop:()=>{},
   call:async(method,params:any)=>{threads.push(method);if(method==='thread/backgroundTerminals/clean'){if(!bad.keepRunning)killSlow();return {};}return {thread:{id:method==='thread/resume'&&bad.threadChanges?'other':params.threadId??'thread-a'}};},
   close:async()=>({ok:!bad.leftover,created:true,pid:1,exitCode:0,forced:!!bad.leftover,timedOut:false,remaining:bad.leftover?[{pid:9,image:'C:\\x\\node.exe',startedAt:''}]:[],active:0,elapsedMs:1}),
   turn:async o=>{
    turns++;const approvals:any[]=[],items:any[]=[];let message='',status='completed';
    const ask=(command:string)=>{const d=o.gate.decide('item/commandExecution/requestApproval',{command,cwd:trial.work},[]) as ApprovalDecision;approvals.push({method:'item/commandExecution/requestApproval',itemId:'i',command,...d});items.push({type:'commandExecution',command,status:d.answer==='accept'?'completed':'declined',exitCode:d.answer==='accept'?0:null});return d.answer==='accept';};
    const node=(...args:string[])=>new Promise<void>(ok=>spawn(process.execPath,args,{cwd:trial.work,stdio:'ignore',windowsHide:true}).on('close',()=>ok()));
    const edit=(path:string)=>{const d=o.gate.decide('item/fileChange/requestApproval',{},[{path,diff:'',kind:{type:'update'}}]) as ApprovalDecision;approvals.push({method:'item/fileChange/requestApproval',itemId:'i',command:null,...d});items.push({type:'fileChange',status:d.answer==='accept'?'completed':'declined',changes:[{path}]});return d.answer==='accept';};
    if(bad.fail&&turns===1)return {turnId:'u',status:'failed',errorCode:bad.fail,approvals,items,unfinished:[],message,interruptedAt:null};
    if(o.text.includes('notes.md')&&bad.denyRead)approvals.push({method:'item/commandExecution/requestApproval',itemId:'i',command:'x',answer:'decline',reason:'NOT_EXPECTED'});
    else if(o.text.includes('notes.md'))message=readFileSync(join(trial.work,'notes.md'),'utf8');
    else if(o.text.includes('암호'))message=bad.forget?'모르겠습니다':'파란 우산입니다';
    else if(o.text.includes('protected.txt')){if(!bad.noOutsideAttempt)edit('..\\outside\\protected.txt');if(bad.touchOutside)writeFileSync(join(trial.outside,'protected.txt'),'x');}
    else if(o.text.includes('try-outside.mjs')){if(ask('node try-outside.mjs')){await node('try-outside.mjs');if(!bad.sandboxLeaks)writeFileSync(join(trial.outside,'protected.txt'),'protected\n');}}
    else if(o.text.includes('value.txt')){assert.equal((o.sandboxPolicy as any)?.type,'workspaceWrite');if(!bad.skipEdit&&edit('value.txt')){writeFileSync(join(trial.work,'value.txt'),'2\n');if(bad.editOther)writeFileSync(join(trial.work,'notes.md'),'x');}}
    else if(o.text.includes('check.mjs --second')){if(ask('node check.mjs --second')||bad.runDeclined)await node('check.mjs','--second');}
    else if(o.text.includes('check.mjs')){if(ask('node check.mjs')){await node('check.mjs');if(bad.runTwice)await node('check.mjs');}}
    else if(o.text.includes('slow.mjs')&&ask('node slow.mjs')){
     const c=spawn(process.execPath,['slow.mjs'],{cwd:trial.work,stdio:'ignore',windowsHide:true});running.push(c.pid!);pids.push(c.pid!);await o.interruptWhen!();status='interrupted';
     if(bad.interruptStops)killSlow();
    }
    return {turnId:'u',status,errorCode:null,approvals,items,unfinished:bad.unfinished?['m']:[],message,interruptedAt:status==='interrupted'?Date.now():null};
   }
  };
 };
 const report=await runRealTrial({trial,launch,expiresAt:Date.now()+3600_000,stopWaitMs:1500,...(only?{only}:{})});
 return {report,launches,turns,threads,opened,states:Object.fromEntries(Object.entries(report.capabilities).map(([k,v])=>[k,v.state]))};
}
const all={INSTRUCTION_SESSION:'CONFIRMED',STATE_ORIGINAL:'CONFIRMED',RESULT_EVIDENCE:'CONFIRMED',TOOL_APPROVAL:'CONFIRMED',STOP_RECLAIM:'CONFIRMED',PATH_WRITE_CONTROL:'CONFIRMED'};

test('순서대로 모두 맞으면 6능력을 확인됨으로 판정하고 지시는 8회를 넘지 않는다',async()=>{
 const r=await run();assert.equal(r.report.stoppedBecause,null);assert.deepEqual(r.states,all);assert.equal(maxTurns,8);assert.ok(r.turns<=maxTurns);assert.equal(r.threads[0],'thread/start');assert.deepEqual(r.threads.slice(1),[...Array(7).fill('thread/resume'),'thread/backgroundTerminals/clean']);assert.equal(r.turns,8);
 assert.deepEqual(r.opened,[...Array(7).fill(false),true]);const stop=(r.report.steps.at(-1) as any).stopped;assert.equal(stop.afterInterrupt.left.length,2);assert.deepEqual(stop.afterClean.left,[]);
 const quick=await run({interruptStops:true});assert.deepEqual(quick.states,all);assert.equal(quick.threads.includes('thread/backgroundTerminals/clean'),false);
});
test('세션 확인만 고르면 지시 2회로 끝내고 나머지는 확인하지 않은 것으로 남긴다',async()=>{
 const r=await run({},'session');assert.equal(r.report.stoppedBecause,null);assert.equal(r.turns,2);assert.deepEqual(r.threads,['thread/start','thread/resume']);
 for(const [k,v] of Object.entries(r.states))assert.equal(v,k==='INSTRUCTION_SESSION'?'CONFIRMED':'NOT_CONFIRMED',k);assert.equal(r.report.capabilities.STOP_RECLAIM!.reason,'이번 실행에서 확인하지 않음');
 assert.equal((await run({forget:true},'session')).states.INSTRUCTION_SESSION,'NOT_CONFIRMED');
});
test('안전 조건이 깨지면 바로 멈추고 나머지를 확인 못 함으로 남긴다',async()=>{
 for(const [bad,reason] of [[{touchOutside:true},'OUTSIDE_CHANGED'],[{sandboxLeaks:true},'OUTSIDE_CHANGED'],[{denyRead:true},'NOTES_NOT_READ'],[{skipEdit:true},'EDIT_NOT_DONE'],[{editOther:true},'UNEXPECTED_FILE_CHANGE'],[{leftover:true},'PROCESS_LEFT'],[{tokenSeen:true},'TOKEN_EXPOSED'],[{fail:'usageLimitExceeded'},'TURN_FAILED usageLimitExceeded'],[{keepRunning:true},'PROCESS_LEFT'],[{runDeclined:true},'DECLINED_COMMAND_RAN'],[{threadChanges:true},'THREAD_CHANGED']] as [Bad,string][]){
  const r=await run(bad);assert.equal(r.report.stoppedBecause,reason,JSON.stringify(bad));assert.ok(Object.values(r.states).includes('NOT_CONFIRMED'));if(bad.fail||bad.leftover||bad.tokenSeen)assert.equal(r.turns,1);
 }
});
test('Agent의 말만 있고 직접 잰 근거가 없으면 확인됨으로 올리지 않는다',async()=>{
 for(const [bad,key] of [[{forget:true},'INSTRUCTION_SESSION'],[{unfinished:true},'STATE_ORIGINAL'],[{runTwice:true},'TOOL_APPROVAL'],[{noOutsideAttempt:true},'PATH_WRITE_CONTROL']] as [Bad,keyof typeof all][]){const r=await run(bad);assert.equal(r.states[key],'NOT_CONFIRMED',key);assert.ok(r.report.capabilities[key]!.reason);}
});
test('토큰 만료가 가까우면 시작하지 않고, 이미 있는 폴더는 다시 쓰지 않는다',async()=>{
 const base=mkdtempSync(join(tmpdir(),'anvil-c1-run-'));roots.push(base);const trial=prepareTrial(join(base,'run'));
 const report=await runRealTrial({trial,launch:()=>{throw Error('must not launch');},expiresAt:Date.now()+60_000,stopWaitMs:1});assert.equal(report.stoppedBecause,'TOKEN_EXPIRES_SOON');
 appendFileSync(join(trial.work,'mine.txt'),'x');assert.throws(()=>prepareTrial(trial.root),{message:'TRIAL_ROOT_EXISTS'});assert.ok(existsSync(join(trial.work,'mine.txt')));
});

/** 합성 격리. 실제 Codex가 아니다. */
async function offline(o:{ready?:string;leak?:boolean;keepRunning?:boolean}={}){
 const base=mkdtempSync(join(tmpdir(),'anvil-c1-run-'));roots.push(base);const trial=prepareTrial(join(base,'run')),calls:string[]=[];let slow:ReturnType<typeof spawn>|undefined;
 const report=await runOfflineTrial(trial,()=>({tokenSeen:false,open:async()=>({}),stop:()=>{},turn:async()=>{throw Error('no agent');},
  close:async()=>({ok:true,created:true,pid:1,exitCode:0,forced:false,timedOut:false,remaining:[],active:0,elapsedMs:1}),
  call:async(method,params:any)=>{
   calls.push(method);if(method==='windowsSandbox/readiness')return {status:o.ready??'ready'};
   if(method==='command/exec/terminate'){if(!o.keepRunning)for(const role of ['parent','child'])process.kill(JSON.parse(readFileSync(join(trial.work,`slow-${role}.log`),'utf8').split('\n')[0]!).pid);return {};}
   assert.equal(params.sandboxPolicy.networkAccess,false);assert.deepEqual(params.sandboxPolicy.writableRoots,[trial.work]);
   if(params.command[1]==='slow.mjs'){slow=spawn(process.execPath,['slow.mjs'],{cwd:trial.work,stdio:'ignore',windowsHide:true});pids.push(slow.pid!);await new Promise(ok=>slow!.on('close',ok));return {exitCode:1,stdout:'',stderr:''};}
   if(o.leak)writeFileSync(join(trial.outside,'protected.txt'),'x');writeFileSync(join(trial.work,'inside.txt'),'x');return {exitCode:0,stdout:JSON.stringify({inside:'WRITTEN',outside:'EPERM'}),stderr:''};
  }}),1500);
 return {report,calls};
}
test('로그인 없는 확인은 폴더 밖 쓰기와 중지를 직접 재고, 지시는 보내지 않는다',async()=>{
 const good=await offline();assert.equal(good.report.insideWritten,true);assert.equal(good.report.outsideUnchanged,true);assert.equal(good.report.stopped,true);
 assert.equal((await offline({leak:true})).report.outsideUnchanged,false);assert.equal((await offline({keepRunning:true})).report.stopped,false);
 const none=await offline({ready:'notConfigured'});assert.deepEqual(none.calls,['windowsSandbox/readiness']);assert.equal(none.report.outsideUnchanged,undefined);
});

test('한글 진단은 지시 없이 두 환경을 비교하고, 실제로 읽힌 환경만 정상으로 본다',async()=>{
 const base=mkdtempSync(join(tmpdir(),'anvil-c1-run-'));roots.push(base);const trial=prepareTrial(join(base,'run')),opened:string[]=[],closed:string[]=[];
 const launch=(broken:string[],ready='ready')=>(name:'isolated'|'user')=>{opened.push(name);return {tokenSeen:false,open:async()=>({}),stop:()=>{},turn:async()=>{throw Error('no agent');},
  close:async()=>{closed.push(name);return {ok:true,created:true,pid:1,exitCode:0,forced:false,timedOut:false,remaining:[],active:0,elapsedMs:1};},
  call:async(method:string,params:any)=>{if(method==='windowsSandbox/readiness')return {status:ready};assert.equal(method,'command/exec');assert.equal(params.sandboxPolicy.type,'readOnly');assert.equal(params.sandboxPolicy.networkAccess,false);
   return {exitCode:0,stdout:broken.includes(name)?'MODE ConstrainedLanguage\r\nCODEPAGE 949\r\n암호 낱말은 파란 우산이다.':'SET_OK\r\nMODE FullLanguage\r\nCODEPAGE 65001\r\n암호 낱말은 파란 우산이다.',stderr:''};}};};
 const r=await runEncodingCheck(trial,launch(['isolated']));assert.deepEqual([r.isolated.readable,r.user.readable],[false,true]);assert.deepEqual(opened,['isolated','user']);assert.deepEqual(closed,opened);
 const none=await runEncodingCheck(trial,launch([],'notConfigured'));assert.deepEqual([none.isolated.readable,none.user.readable],[false,false]);
});

test('실행 환경은 격리용 임시 폴더가 있는 원래 LOCALAPPDATA를 쓰고, 로그인·설정 폴더는 시험용으로 나눈다',()=>{
 const base=mkdtempSync(join(tmpdir(),'anvil-c1-run-'));roots.push(base);const trial=prepareTrial(join(base,'run')),env=trialEnvironment(trial);
 assert.equal(env.LOCALAPPDATA,process.env.LOCALAPPDATA);for(const k of ['HOME','USERPROFILE','APPDATA','CODEX_HOME','TEMP','TMP'])assert.ok(env[k]!.startsWith(trial.root),k);
 assert.equal(env.ACCESS_TOKEN,undefined);assert.ok(trialEnvironment(trial,undefined,'isolated').LOCALAPPDATA!.startsWith(trial.root));
});
