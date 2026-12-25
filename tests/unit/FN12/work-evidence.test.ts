import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,test} from 'node:test';
import {checkRunner,gitCommit,targetHashes} from '../../../apps/connector/runtime/work-evidence.ts';

const root=mkdtempSync(join(tmpdir(),'anvil-evidence-'));after(()=>rmSync(root,{recursive:true,force:true}));
const folder=(name:string)=>{const v=join(root,name);mkdirSync(v,{recursive:true});return v;},sha=(v:string)=>createHash('sha256').update(v).digest('hex'),[a,b]=['a'.repeat(40),'b'.repeat(40)];
test('바꿔도 되는 파일은 직접 읽어 해시를 적고, 없으면 없다고 적고, 폴더 밖을 가리키면 읽지 않는다',async()=>{
 const work=folder('파일');mkdirSync(join(work,'src'));writeFileSync(join(work,'src','a.ts'),'가\n');assert.deepEqual(await targetHashes(work,['src/a.ts','없음.md']),[sha('가\n'),null]);
 const out=folder('밖');writeFileSync(join(out,'x'),'비밀');symlinkSync(out,join(work,'link'),'junction');await assert.rejects(targetHashes(work,['link/x']),{message:'EVIDENCE_PATH_INVALID'});await assert.rejects(targetHashes(work,['src']),{message:'EVIDENCE_PATH_INVALID'});
});
test('commit은 Git을 실행하지 않고 읽고, 모르면 없다고 적는다',()=>{
 const work=folder('저장소'),git=join(work,'.git');assert.equal(gitCommit(work),null);mkdirSync(join(git,'refs','heads'),{recursive:true});writeFileSync(join(git,'HEAD'),'ref: refs/heads/main\n');assert.equal(gitCommit(work),null);
 writeFileSync(join(git,'packed-refs'),`# pack-refs\n${b} refs/heads/main\n`);assert.equal(gitCommit(work),b);writeFileSync(join(git,'refs','heads','main'),a+'\n');assert.equal(gitCommit(work),a);writeFileSync(join(git,'HEAD'),b+'\n');assert.equal(gitCommit(work),b);
 const tree=folder('작업본'),own=join(git,'worktrees','t');mkdirSync(own,{recursive:true});writeFileSync(join(tree,'.git'),'gitdir: '+own+'\n');writeFileSync(join(own,'HEAD'),'ref: refs/heads/main\n');writeFileSync(join(own,'commondir'),'../..\n');assert.equal(gitCommit(tree),a);
});
test('확인 명령은 적은 글자 그대로 Agent와 같은 격리에서 실행하고, 본 결과만 적는다',async()=>{
 const calls:any[]=[],answers=[{exitCode:0,stdout:'ok\r\n',stderr:''},{exitCode:3,stdout:'가'.repeat(5000)+'\0끝',stderr:'오류'}],session:any={call:async(method:string,p:any,ms:number)=>{calls.push([method,p,ms]);return answers.shift();}};
 const got=await checkRunner({session,cwd:root}).run(['node --test "a b"','npm test'],Date.now()+60_000);
 assert.equal(calls[0][0],'command/exec');const p=calls[0][1];assert.match(p.command.join(' '),/cmd\.exe \/d \/s \/c chcp 65001>nul&%ANVIL_CHECK%$/);assert.deepEqual(p.env,{ANVIL_CHECK:'node --test "a b"'});assert.equal(p.permissionProfile,'anvil');assert.equal(p.cwd,root);assert.ok(p.timeoutMs<=60_000&&calls[0][2]>p.timeoutMs);
 assert.deepEqual([got[0]!.command,got[0]!.exitCode,got[0]!.output,got[0]!.outputHash],['node --test "a b"',0,'ok\r\n',sha('ok\r\n')]);assert.ok(Date.parse(got[0]!.finishedAt)>=Date.parse(got[0]!.startedAt));
 assert.equal(got[1]!.exitCode,3);assert.ok(got[1]!.output.endsWith('끝\n오류')&&got[1]!.output.length<=4000&&!got[1]!.output.includes('\0'));
});
test('시간 안에 끝나지 않은 명령은 종료 코드를 지어내지 않고, 남은 시간이 없으면 실행하지 않는다',async()=>{
 let n=0;const session:any={call:async(_m:string,p:any)=>{n++;await new Promise(r=>setTimeout(r,p.timeoutMs));return{exitCode:124,stdout:'',stderr:''};}};
 const got=await checkRunner({session,cwd:root}).run(['오래','다음'],Date.now()+1100);assert.deepEqual(got.map(v=>v.exitCode),[null,null]);assert.equal(n,1);
 const quick:any={call:async()=>({exitCode:124,stdout:'',stderr:''})};assert.equal((await checkRunner({session:quick,cwd:root}).run(['직접 124'],Date.now()+60_000))[0]!.exitCode,124);
});
test('중지하면 실행 중인 확인 명령을 끝내고 다음 명령을 시작하지 않는다',async()=>{
 const calls:string[]=[],running=Promise.withResolvers<any>(),session:any={call:(method:string)=>{calls.push(method);if(method==='command/exec')return running.promise;running.resolve({exitCode:1,stdout:'',stderr:''});return Promise.resolve({});}},checks=checkRunner({session,cwd:root}),done=checks.run(['하나','둘'],Date.now()+60_000);
 await checks.stop();await assert.rejects(done,{message:'AGENT_STOPPED'});assert.deepEqual(calls,['command/exec','command/exec/terminate']);await checks.stop();assert.equal(calls.length,2);
});
