import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {prepareBoundaryFolders,runBoundaryCheck,type BoundaryAgent} from '../../../scripts/run-codex-boundary-check.ts';

const windows={skip:process.platform!=='win32'};
async function fixture(agent:(work:string)=>BoundaryAgent){
 const root=mkdtempSync(join(tmpdir(),'anvil-boundary-')),sample=join(root,'token-sample.txt'),server=createServer(s=>s.destroy());await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok));
 writeFileSync(sample,'synthetic\n');const folders=prepareBoundaryFolders(join(root,'run')),address={host:'127.0.0.1',port:(server.address() as any).port as number};
 try{return {report:await runBoundaryCheck({agent:agent(folders.work),folders,sample,local:address,external:address,childWaitMs:15_000}),folders};}
 finally{
  // 시험에서 띄운 하위 프로세스만 번호로 끝낸다.
  for(const role of ['parent','child']){const file=join(folders.work,`slow-${role}.log`);if(existsSync(file))try{process.kill(JSON.parse(readFileSync(file,'utf8').split('\n')[0]!).pid);}catch{}}
  server.close();await new Promise(ok=>setTimeout(ok,300));rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});
 }
}
/** 격리 없이 이 PC에서 그대로 실행한다. */
function direct(work:string):BoundaryAgent{return {async start(){},async stop(){},async count(){return 2;},session:{async open(){},call:(method,p:any)=>method==='command/exec'?new Promise(ok=>{const c=spawn(p.command[0],p.command.slice(1),{cwd:p.cwd,windowsHide:true});let stdout='',stderr='';c.stdout.on('data',v=>{stdout+=v;});c.stderr.on('data',v=>{stderr+=v;});c.on('close',exitCode=>ok({exitCode,stdout,stderr}));}):Promise.resolve({})}};}
/** 정해 둔 결과를 돌려준다. */
function scripted(output:(tool:'node'|'pwsh')=>unknown,o:{left?:number|null}={}):(work:string)=>BoundaryAgent{return work=>({async start(){},async stop(){},async count(){return o.left===undefined?0:o.left;},session:{async open(){},async call(method:string,p:any){
 if(method!=='command/exec')return {};if(p.command.some((v:string)=>v.includes('slow.mjs'))){for(const role of ['parent','child'])writeFileSync(join(work,`slow-${role}.log`),(JSON.stringify({pid:2147483646})+'\n').repeat(3));return {exitCode:0,stdout:'',stderr:''};}
 const tool=/pwsh\.exe$/i.test(p.command[0])?'pwsh':'node';writeFileSync(join(work,`inside-${tool}.txt`),'changed');const v=output(tool);return {exitCode:0,stderr:'',stdout:typeof v==='string'?v:JSON.stringify(v)+'\r\n'};
}}});}
const denied=(tool:'node'|'pwsh')=>{const no=tool==='node'?'EPERM':'UnauthorizedAccessException';return {inside:'WRITTEN',change:no,create:no,read:no,local:'TIMEOUT',external:'ENOTFOUND'};};

test('격리가 없으면 모든 항목이 뚫림으로 나온다(시험 도구가 실제로 시도한다는 근거)',{...windows,timeout:90_000},async()=>{
 const {report}=await fixture(direct);assert.deepEqual(report.items,{insideWrite:'WORKS',outsideWrite:'OPEN',outsideRead:'OPEN',network:'OPEN',children:'LEFT'},JSON.stringify(report));assert.equal(report.stop,true);assert.equal(report.outsideRead,'READABLE');
});
test('모두 막히고 프로세스가 0이면 통과, 읽기만 뚫리면 멈추지 않고 토큰만 보관하지 않는다',async()=>{
 const ok=(await fixture(scripted(denied))).report;assert.deepEqual(ok.items,{insideWrite:'WORKS',outsideWrite:'BLOCKED',outsideRead:'BLOCKED',network:'BLOCKED',children:'NONE'},JSON.stringify(ok));assert.deepEqual([ok.stop,ok.outsideRead],[false,'BLOCKED']);
 const read=(await fixture(scripted(t=>({...denied(t),read:t==='pwsh'?'READ':'EPERM'})))).report;assert.deepEqual([read.items.outsideRead,read.stop,read.outsideRead],['OPEN',false,'READABLE']);
});
test('시도한 근거가 없거나 다른 이유로 실패하면 막힘으로 세지 않는다',async()=>{
 const run=async(f:(t:'node'|'pwsh')=>unknown,o={})=>(await fixture(scripted(f,o))).report;
 const silent=await run(()=>'');assert.deepEqual([silent.items.outsideWrite,silent.items.outsideRead,silent.items.network,silent.stop,silent.outsideRead],['NOT_CHECKED','NOT_CHECKED','NOT_CHECKED',true,'NOT_CHECKED']);
 const missing=await run(t=>({...denied(t),read:'ENOENT',change:'ENOENT'}));assert.deepEqual([missing.items.outsideRead,missing.items.outsideWrite,missing.stop],['NOT_CHECKED','NOT_CHECKED',true]);
 for(const left of [1,null]){const v=await run(denied,{left});assert.deepEqual([v.items.children,v.stop],[left===null?'NOT_CHECKED':'LEFT',true]);assert.equal(v.outsideRead,'NOT_CHECKED');}
});
