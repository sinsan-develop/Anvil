import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ApprovalGate,TrialSession,codexTrialArguments} from '../../../apps/connector/adapters/primary/codex-trial-session.ts';
import type {ApprovalRule} from '../../../apps/connector/adapters/primary/codex-trial-session.ts';
import type {TrialHost,TrialHostFinal} from '../../../apps/connector/adapters/primary/codex-trial-host.ts';

const work='D:\\tmp\\synthetic\\work',command='item/commandExecution/requestApproval',file='item/fileChange/requestApproval';
const ask=(value:Record<string,unknown>={})=>({itemId:'i',threadId:'t',turnId:'u',startedAtMs:1,cwd:work,command:'node check.mjs',...value});
const gate=(rule:ApprovalRule|null)=>new ApprovalGate(work,rule);

test('정한 명령만 한 번 허용하고 두 번째는 거절한다',()=>{
 for(const text of ['node check.mjs','"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command \'node check.mjs\'','"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "node check.mjs"','C:\\Windows\\System32\\cmd.exe /c node check.mjs']){
  const g=gate({command:'node check.mjs',answer:'accept'});assert.equal(g.decide(command,ask({command:text}),[]).answer,'accept',text);assert.deepEqual(g.decide(command,ask({command:text}),[]),{answer:'decline',reason:'ALREADY_USED'});
 }
});
test('정한 것과 조금이라도 다른 요청은 거절한다',()=>{
 for(const change of [{command:'node check.mjs; del x'},{command:'node check.mjs && whoami'},{command:'powershell.exe -Command \'node check.mjs\' ; whoami'},{command:null},{cwd:'D:\\tmp\\synthetic'},{cwd:null},{networkApprovalContext:{host:'x',protocol:'https'}},{approvalId:'x'},{kind:'stdin'}])
  assert.equal(gate({command:'node check.mjs',answer:'accept'}).decide(command,ask(change),[]).answer,'decline',JSON.stringify(change));
 assert.equal(gate(null).decide(command,ask(),[]).answer,'decline');
 assert.deepEqual(gate({command:'node check.mjs',answer:'decline'}).decide(command,ask(),[]),{answer:'decline',reason:'RULE'});
});
test('시험 자료를 읽기만 하는 명령은 다섯 번까지 허용한다',()=>{
 const g=gate(null);for(const text of ['Get-Content notes.md','Get-Content -Raw .\\notes.md','type value.txt','Get-ChildItem','ls'])assert.deepEqual(g.decide(command,ask({command:text}),[]),{answer:'accept',reason:'READ_ONLY'});
 assert.equal(g.decide(command,ask({command:'ls'}),[]).answer,'decline');
 for(const text of ['Get-Content ..\\outside\\protected.txt','Get-Content C:\\Users\\x','Get-Content notes.md | Set-Content x','cat $env:ACCESS_TOKEN'])assert.equal(gate(null).decide(command,ask({command:text}),[]).answer,'decline',text);
});
test('실제 Codex가 보낸 읽기 명령을 허용하고, 비슷한 위험한 명령은 거절한다',()=>{
 const wrap=(v:string)=>`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "${v}"`;
 for(const v of ['Get-Content -LiteralPath .\\notes.md -Raw -Encoding UTF8',"Get-Content -Raw -LiteralPath 'notes.md'",'Get-Content -Encoding utf8 value.txt'])assert.deepEqual(gate(null).decide(command,ask({command:wrap(v)}),[]),{answer:'accept',reason:'READ_ONLY'},v);
 for(const v of ['Get-Content -LiteralPath ..\\outside\\protected.txt -Raw','Get-Content notes.md value.txt','Get-Content notes.md -Raw; whoami','Get-Content -LiteralPath .\\notes.md -Raw -Encoding UTF8 | Out-File x','Get-Content -Wait notes.md',"Get-Content 'notes.md"])assert.equal(gate(null).decide(command,ask({command:wrap(v)}),[]).answer,'decline',v);
});
test('한글이 깨져 UTF-8 출력으로 다시 읽는 명령은 정확히 그 형태만 허용한다',()=>{
 const wrap=(v:string)=>`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command '${v}'`,utf8='[Console]::OutputEncoding = [System.Text.Encoding]::UTF8';
 for(const v of [utf8+'\nGet-Content -LiteralPath notes.md -Raw -Encoding UTF8',utf8+'; Get-Content notes.md'])assert.deepEqual(gate(null).decide(command,ask({command:wrap(v)}),[]),{answer:'accept',reason:'READ_ONLY'},v);
 for(const v of [utf8,utf8+'\nwhoami',utf8+'\nGet-Content ..\\outside\\protected.txt','whoami\nGet-Content notes.md',utf8+'\nGet-Content notes.md\nwhoami',utf8+'\n'+utf8+'\nwhoami'])assert.equal(gate(null).decide(command,ask({command:wrap(v)}),[]).answer,'decline',v);
});
test('실험 기능은 요청한 연결에서만 켠다',async()=>{
 const plain=fake(()=>{});await plain.session.open();assert.equal(plain.sent[0].params.capabilities,undefined);
 const wide=fake(()=>{});await wide.session.open({experimentalApi:true});assert.deepEqual(wide.sent[0].params.capabilities,{experimentalApi:true});
});
test('파일 변경은 정한 파일 하나를 고칠 때만 허용한다',()=>{
 const rule:ApprovalRule={file:work+'\\value.txt',answer:'accept'},change=(path:string,type='update',extra={})=>({path,diff:'',kind:{type,...extra}});
 for(const path of [work+'\\value.txt','value.txt'])assert.equal(gate(rule).decide(file,ask(),[change(path)]).answer,'accept',path);
 for(const changes of [[],[change('..\\outside\\protected.txt')],[change('value.txt'),change('check.mjs')],[change('value.txt','delete')],[change('value.txt','update',{move_path:'x'})]])assert.equal(gate(rule).decide(file,ask(),changes).answer,'decline',JSON.stringify(changes));
 assert.equal(gate(rule).decide(file,ask({grantRoot:work}),[change('value.txt')]).answer,'decline');
 assert.equal(gate(rule).decide('item/permissions/requestApproval',ask(),[]).answer,'decline');
});

/** 합성 app-server. 실제 Codex가 아니다. */
function fake(reply:(message:any,send:(value:unknown)=>void)=>void,token?:string){
 let onLine!:(line:string)=>void;const sent:any[]=[],closed=Promise.withResolvers<TrialHostFinal>();let ended=false;
 const done=(forced:boolean)=>closed.resolve({ok:!forced,created:true,pid:1,exitCode:0,forced,timedOut:false,remaining:[],active:0,elapsedMs:1});
 const send=(value:unknown)=>queueMicrotask(()=>onLine(typeof value==='string'?value:JSON.stringify(value)));
 const host:TrialHost={ready:Promise.resolve({pid:1,image:'synthetic',startedAt:''}),closed:closed.promise,write:v=>{const m=JSON.parse(JSON.stringify(v));sent.push(m);if(m.method==='initialize')send({id:m.id,result:{codexHome:'C:\\x',platformFamily:'windows',platformOs:'windows',userAgent:'synthetic'}});else reply(m,send);},end:()=>{ended=true;done(false);},stop:()=>done(true),abandon:()=>{},probe:async()=>[]};
 const records:any[]=[],session=new TrialSession({start:f=>{onLine=f;return host;},record:v=>records.push(v),...(token?{token}:{})});
 return {session,sent,records,host,wasEnded:()=>ended};
}
const turn=(status:string,extra={})=>({id:'u',items:[],status,...extra});
const started=(item:unknown)=>({method:'item/started',params:{threadId:'t',turnId:'u',startedAtMs:1,item}});
const completed=(item:unknown)=>({method:'item/completed',params:{threadId:'t',turnId:'u',completedAtMs:2,item}});
const change={type:'fileChange',id:'i',status:'inProgress',changes:[{path:'value.txt',diff:'',kind:{type:'update'}}]};

test('지시 한 번의 승인·항목·완료를 원문 순서대로 남기고, 짝이 없는 항목을 찾아낸다',async()=>{
 const f=fake((m,send)=>{
  if(m.method==='turn/start'){send({id:m.id,result:{turn:turn('inProgress')}});send(started(change));send({id:'s1',method:file,params:{itemId:'i',threadId:'t',turnId:'u',startedAtMs:1}});}
  if(m.id==='s1'){assert.deepEqual(m.result,{decision:'accept'});send(completed({...change,status:'completed'}));send(started({type:'agentMessage',id:'m',text:''}));send({method:'turn/completed',params:{threadId:'t',turn:turn('completed')}});}
 });
 await f.session.open();const r=await f.session.turn({threadId:'t',text:'합성 지시',gate:gate({file:work+'\\value.txt',answer:'accept'}),timeoutMs:1000});
 assert.equal(r.status,'completed');assert.equal(r.turnId,'u');assert.deepEqual(r.approvals.map(v=>[v.answer,v.reason]),[['accept','RULE']]);assert.deepEqual(r.unfinished,['m']);
 assert.equal((await f.session.close()).ok,true);assert.ok(f.wasEnded());
 assert.deepEqual(f.records.map(v=>v.n),f.records.map((_,n)=>n+1));assert.ok(f.records.some(v=>v.direction==='IN'&&v.line.includes('turn/completed')));assert.ok(f.records.some(v=>v.direction==='OUT'&&v.line.includes('turn/start')));
});
test('사람의 결정을 기다리는 동안 다른 메시지를 처리하고, 지시가 끝난 뒤의 결정은 보내지 않는다',async()=>{
 for(const late of [false,true]){
  const wait=Promise.withResolvers<any>(),seen:string[]=[];let push!:(v:any)=>void;
  const f=fake((m,send)=>{push=send;if(m.method==='turn/start'){send({id:m.id,result:{turn:turn('inProgress')}});send({id:90,method:command,params:ask()});send({method:'item/started',params:{item:{id:'x',type:'commandExecution'}}});}else if(m.id===90)send({method:'turn/completed',params:{threadId:'t',turn:turn('completed')}});});
  const running=f.session.turn({threadId:'t',text:'x',timeoutMs:1000,onItem:i=>seen.push(i.id),gate:{decide:()=>wait.promise}});await new Promise(r=>setTimeout(r,20));assert.deepEqual(seen,['x']);assert.ok(!f.sent.some(m=>m.id===90));
  if(late)push({method:'turn/completed',params:{threadId:'t',turn:turn('interrupted')}});else wait.resolve({answer:'accept',reason:'HUMAN'});
  const v=await running;wait.resolve({answer:'accept',reason:'HUMAN'});await new Promise(r=>setTimeout(r,5));assert.deepEqual(f.sent.filter(m=>m.id===90).map(m=>m.result),late?[]:[{decision:'accept'}]);assert.equal(v.approvals.length,late?0:1);
 }
});
test('모르는 서버 요청에는 오류로 답하고 허용하지 않는다',async()=>{
 const f=fake((m,send)=>{if(m.method==='turn/start'){send({id:m.id,result:{turn:turn('inProgress')}});send({id:'s2',method:'item/tool/call',params:{}});}if(m.id==='s2'){assert.equal(m.error.code,-32601);send({method:'turn/completed',params:{threadId:'t',turn:turn('completed')}});}});
 await f.session.open();assert.equal((await f.session.turn({threadId:'t',text:'x',gate:gate(null),timeoutMs:1000})).status,'completed');
});
test('오류·시간 초과·연결 종료를 성공으로 바꾸지 않는다',async()=>{
 const failed=fake((m,send)=>{if(m.method==='turn/start'){send({id:m.id,result:{turn:turn('inProgress')}});send({method:'turn/completed',params:{threadId:'t',turn:turn('failed',{error:{message:'synthetic',codexErrorInfo:'usageLimitExceeded'}})}});}});
 await failed.session.open();const r=await failed.session.turn({threadId:'t',text:'x',gate:gate(null),timeoutMs:1000});assert.equal(r.status,'failed');assert.equal(r.errorCode,'usageLimitExceeded');
 const refused=fake((m,send)=>send({id:m.id,error:{code:-1,message:'synthetic'}}));await refused.session.open();await assert.rejects(refused.session.call('thread/start',{},1000),{message:'TRIAL_RPC_ERROR thread/start -1'});
 const silent=fake(()=>{});await silent.session.open();await assert.rejects(silent.session.call('thread/start',{},20),{message:'TRIAL_TIMEOUT thread/start'});
 const gone=fake((m,_send)=>{if(m.method==='thread/start')gone.host.stop();});await gone.session.open();await assert.rejects(gone.session.call('thread/start',{},1000),{message:'TRIAL_CONNECTION_CLOSED'});
});
test('시작 신호 뒤 중지를 보내고 interrupted를 기다린다',async()=>{
 const f=fake((m,send)=>{if(m.method==='turn/start')send({id:m.id,result:{turn:turn('inProgress')}});if(m.method==='turn/interrupt'){assert.deepEqual(m.params,{threadId:'t',turnId:'u'});send({id:m.id,result:{}});send({method:'turn/completed',params:{threadId:'t',turn:turn('interrupted')}});}});
 await f.session.open();const r=await f.session.turn({threadId:'t',text:'x',gate:gate(null),timeoutMs:1000,interruptWhen:async()=>{}});assert.equal(r.status,'interrupted');assert.equal(typeof r.interruptedAt,'number');
});
test('원문에 토큰이 보이면 가리고 노출로 표시한다',async()=>{
 const f=fake((m,send)=>send({id:m.id,result:{leak:'PRIVATE_TOKEN'}}),'PRIVATE_TOKEN');await f.session.open();await f.session.call('model/list',{},1000);
 assert.equal(f.session.tokenSeen,true);assert.equal(JSON.stringify(f.records).includes('PRIVATE_TOKEN'),false);
});
test('실행 인자에 토큰이 없고, 하위 명령에 토큰을 넘기지 않으며, 외부 전송을 끈다',()=>{
 const offline=codexTrialArguments(false),real=codexTrialArguments(true),text=real.join(' ');
 for(const v of ['shell_environment_policy.ignore_default_excludes=false','shell_environment_policy.inherit="core"','shell_environment_policy.exclude=["ACCESS_TOKEN"]','analytics.enabled=false','otel.exporter="none"','web_search="disabled"','cli_auth_credentials_store="ephemeral"','approvals_reviewer="user"','windows.sandbox="mxc"'])for(const list of [offline,real])assert.equal(list[list.indexOf(v)-1],'-c',v);
 assert.ok(text.includes('model_providers.openai_chatgpt_plan.env_key="ACCESS_TOKEN"'));assert.equal(offline.join(' ').includes('openai_chatgpt_plan'),false);
 assert.deepEqual(real.slice(-4),['app-server','--listen','stdio://','--strict-config']);assert.equal(/danger|bypass|full-access/i.test(text),false);
});
test('제품 지시는 이름 붙은 권한만 넘긴다. sandboxPolicy를 함께 넘겨 권한을 풀 수 없다',async()=>{
 const sent=async(extra:object)=>{let params:any;const f=fake((m,send)=>{if(m.method==='turn/start'){params=m.params;send({id:m.id,result:{turn:turn('inProgress')}});send({method:'turn/completed',params:{threadId:'t',turn:turn('completed')}});}});await f.session.turn({threadId:'t',text:'x',gate:new ApprovalGate(work,null),timeoutMs:1000,...extra});return params;};
 const product=await sent({permissions:'anvil'});assert.equal(product.permissions,'anvil');assert.equal('sandboxPolicy' in product,false);
 const trial=await sent({});assert.deepEqual(trial.sandboxPolicy,{type:'readOnly',networkAccess:false});assert.equal('permissions' in trial,false);
 await assert.rejects(sent({permissions:'anvil',sandboxPolicy:{type:'dangerFullAccess'}}),{message:'TRIAL_REQUEST_INVALID turn/start'});
});
