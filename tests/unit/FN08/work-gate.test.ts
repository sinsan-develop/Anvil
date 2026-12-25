import assert from 'node:assert/strict';
import test from 'node:test';
import {WorkGate} from '../../../apps/connector/runtime/work-gate.ts';
import type {ApprovalRequest,ApprovalVerdict} from '../../../contracts/runtime/agent-mission-v1.ts';

const work='D:\\일\\내 폴더',command='item/commandExecution/requestApproval',file='item/fileChange/requestApproval',change=(path:string,type='update',extra={})=>({path,kind:{type,...extra},diff:'-a\n+b'});
function gate(answer:ApprovalVerdict='ACCEPT',auto?:string[]){const asked:ApprovalRequest[]=[],g=new WorkGate(work,['src/a.ts','docs/나.md'],async r=>{asked.push(r);return answer;},auto);return{asked,run:(params:any,changes:any[]=[],method=command)=>Promise.resolve(g.decide(method,{cwd:work,...params},changes))};}

test('읽기 명령은 묻지 않고 허용하고, 다른 명령은 보낸 그대로 사람에게 묻는다',async()=>{
 const g=gate();assert.deepEqual(await g.run({command:'Get-Content src\\a.ts'}),{answer:'accept',reason:'READ_ONLY'});assert.equal(g.asked.length,0);
 assert.deepEqual(await g.run({command:'npm test'}),{answer:'accept',reason:'HUMAN'});assert.deepEqual(g.asked,[{type:'COMMAND',command:'npm test',files:[]}]);
 assert.deepEqual(await gate('DECLINE').run({command:'npm test'}),{answer:'decline',reason:'HUMAN'});
});
test('묻지 않기를 골랐으면 적힌 파일의 변경과 적어 둔 확인 명령만 묻지 않는다',async()=>{
 const wrap=(v:string)=>`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command '${v}'`,g=gate('DECLINE',['npm test','node a.js --x']);
 for(const c of ['npm test',wrap('npm test'),wrap('node a.js --x')])assert.deepEqual(await g.run({command:c}),{answer:'accept',reason:'AUTO'},c);
 assert.deepEqual(await g.run({},[change('src/a.ts')],file),{answer:'accept',reason:'AUTO'});assert.equal(g.asked.length,0);
 for(const c of ['npm test ; del x','npm test -- --y','NPM TEST',wrap('npm test; del x'),'npm install'])assert.deepEqual(await g.run({command:c}),{answer:'decline',reason:'HUMAN'},c);assert.equal(g.asked.length,5);
 assert.deepEqual(await g.run({command:'npm test',cwd:'D:\\일'}),{answer:'decline',reason:'NOT_EXPECTED'});assert.deepEqual(await g.run({},[change('src/b.ts')],file),{answer:'decline',reason:'NOT_EXPECTED'});
});
test('폴더 밖·인터넷·권한 확대 요청은 묻지 않고 거절한다',async()=>{
 for(const more of [{cwd:'D:\\일'},{cwd:null},{kind:'stdin'},{approvalId:'x'},{networkApprovalContext:{host:'x'}},{additionalPermissions:{}},{command:null},{command:' '},{command:'x'.repeat(100_001)}]){const g=gate();assert.deepEqual(await g.run({command:'npm test',...more}),{answer:'decline',reason:'NOT_EXPECTED'});assert.equal(g.asked.length,0);}
});
test('확정한 파일만 바꾸게 묻고, 하나라도 벗어나면 묻지 않고 거절한다',async()=>{
 const g=gate();assert.equal((await g.run({},[change(work+'\\SRC\\a.ts'),change('docs/나.md','add')],file)).answer,'accept');
 assert.deepEqual(g.asked,[{type:'FILE_CHANGE',command:null,files:[{path:'src/a.ts',change:'UPDATE',diff:'-a\n+b'},{path:'docs/나.md',change:'ADD',diff:'-a\n+b'}]}]);
 for(const [params,changes] of [[{},[]],[{},[change('src/b.ts')]],[{},[change('src/a.ts'),change('src/b.ts')]],[{},[change('..\\내 폴더2\\src\\a.ts')]],[{},[change('D:\\일\\src\\a.ts')]],[{},[change('src/a.ts','update',{move_path:'src/b.ts'})]],[{},[change('src/a.ts','rename')]],[{},[{...change('src/a.ts'),diff:undefined}]],[{},[{...change('src/a.ts'),diff:'x'.repeat(100_001)}]],[{grantRoot:work},[change('src/a.ts')]]] as const){const n=gate();assert.equal((await n.run(params,[...changes],file)).answer,'decline',JSON.stringify([params,changes]).slice(0,200));assert.equal(n.asked.length,0);}
 assert.equal((await gate().run({command:'npm test'},[],'item/other/requestApproval')).answer,'decline');
});
