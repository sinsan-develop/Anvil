import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {after,before,test} from 'node:test';
import {compileTrialHost,startTrialHost} from '../../../apps/connector/adapters/primary/codex-trial-host.ts';
import type {TrialHost} from '../../../apps/connector/adapters/primary/codex-trial-host.ts';

const skip=process.platform!=='win32',fixture=resolve('tests/unit/FN06/fixtures/codex-trial-child.mjs');
let dir='',helper='';const nodeHash=skip?'':createHash('sha256').update(readFileSync(process.execPath)).digest('hex');
before(async()=>{if(skip)return;dir=mkdtempSync(join(tmpdir(),'anvil-c1-host-'));helper=(await compileTrialHost(dir)).path;});
after(()=>{if(dir)rmSync(dir,{recursive:true,force:true,maxRetries:20,retryDelay:100});});
const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch{return false;}};
function start(mode:string,extra:{maxSeconds?:number;hash?:string;args?:string[]}={}){
 const lines:any[]=[],errors:string[]=[],waiting:(()=>void)[]=[];
 const host=startTrialHost({helper,executable:process.execPath,executableHash:extra.hash??nodeHash,cwd:dir,maxSeconds:extra.maxSeconds??20,args:[fixture,mode,...(extra.args??[])],env:{SystemRoot:'C:\\Windows',PATH:'C:\\Windows\\System32',TEMP:dir,TMP:dir,ACCESS_TOKEN:'synthetic-token'},onLine:v=>{lines.push(JSON.parse(v));waiting.splice(0).forEach(f=>f());},onError:v=>errors.push(v)});
 const line=async(n:number)=>{while(lines.length<=n)await Promise.race([new Promise<void>(ok=>waiting.push(ok)),host.closed.then(()=>{if(lines.length<=n)throw Error('HOST_CLOSED_EARLY');})]);return lines[n];};
 return {host,lines,errors,line};
}
const final=(h:TrialHost)=>h.closed;
// 콘솔 프로그램마다 Windows가 conhost를 함께 띄운다.
const own=(v:{image:string}[])=>v.filter(p=>!/\\conhost\.exe$/i.test(p.image));

test('줄 단위로 주고받고, 인자는 그대로·토큰은 환경변수로만 전달하며 정상 종료한다',{skip},async()=>{
 const args=['a b','q"x','끝\\'],r=start('echo',{args}),first=await r.line(0);assert.deepEqual(first.args,args);assert.equal(first.token,'synthetic-token');assert.equal(first.cwd.toLowerCase(),dir.toLowerCase());
 r.host.write({text:'한글 줄'});assert.deepEqual(await r.line(1),{echo:{text:'한글 줄'}});
 const probe=own(await r.host.probe()) as any[];assert.equal(probe.length,1);assert.equal(probe[0]!.pid,(await r.host.ready).pid);assert.match(probe[0]!.image,/node\.exe$/i);
 r.host.end();const f=await final(r.host);assert.equal(f.ok,true);assert.equal(f.forced,false);assert.equal(f.exitCode,0);assert.equal(f.active,0);assert.deepEqual(r.errors,['synthetic stderr']);
});
test('실행 파일 해시가 다르면 실행하지 않는다',{skip},async()=>{
 const r=start('echo',{hash:'0'.repeat(64)});await assert.rejects(r.host.ready,{message:'TRIAL_HOST_NOT_STARTED'});const f=await final(r.host);assert.equal(f.ok,false);assert.equal(f.created,false);assert.equal(r.lines.length,0);
});
test('중지하면 하위 프로세스까지 모두 끝난다',{skip},async()=>{
 const r=start('tree'),p=await r.line(0);assert.ok(alive(p.self)&&alive(p.child));r.host.stop();const f=await final(r.host);
 assert.equal(f.forced,true);assert.equal(f.active,0);assert.equal(alive(p.self),false);assert.equal(alive(p.child),false);
});
test('본체가 먼저 끝나고 남은 하위 프로세스를 세어 기록한 뒤 종료한다',{skip},async()=>{
 const r=start('orphan'),p=await r.line(0),f=await final(r.host);assert.equal(f.exitCode,0);assert.deepEqual(own(f.remaining).map((v:any)=>v.pid),[p.child]);assert.equal(f.forced,true);assert.equal(f.active,0);assert.equal(alive(p.child),false);
});
test('시간 상한이 되면 스스로 전체를 끝낸다',{skip},async()=>{
 const r=start('tree',{maxSeconds:2}),p=await r.line(0),f=await final(r.host);assert.equal(f.timedOut,true);assert.equal(f.active,0);assert.equal(alive(p.child),false);
});
test('조종하던 프로그램이 사라지면 연결 프로그램이 전체를 끝낸다',{skip},async()=>{
 const r=start('tree'),p=await r.line(0);r.host.abandon();const f=await final(r.host);assert.equal(f.active,0);assert.equal(alive(p.child),false);
});
test('묶음 안 프로세스는 32개를 넘지 못한다',{skip},async()=>{
 const r=start('burst'),v=await r.line(0);assert.deepEqual(v,{started:31,failed:9});assert.equal(own(await r.host.probe()).length,32);r.host.stop();assert.equal((await final(r.host)).active,0);
});
test('시간 상한과 해시 형식이 틀리면 시작하지 않는다',{skip},()=>{
 for(const extra of [{maxSeconds:0},{maxSeconds:601},{hash:'x'}])assert.throws(()=>start('echo',extra),{message:'TRIAL_HOST_OPTIONS_INVALID'});
 assert.equal(existsSync(helper),true);
});
