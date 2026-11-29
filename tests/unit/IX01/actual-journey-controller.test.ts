import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const historicalJ3='9e4f142a1fa09afdc51bc806c3968d44ecd40579';
const childPath='tests/integration/IX01/methodology-design-plan-knowledge-source.test.ts';
const ledgerHelperPath='tests/integration/IX01/journey-ledger-projection.ts';
const gitBlobPaths=['scripts/qa-ix01-actual-journey.sh','scripts/qa-ix01-schema-closure.sh','docs/04_test_reports/AV3/IX01/ACTUAL_JOURNEY_SQL_ALLOWLIST_20261104.tsv',childPath,ledgerHelperPath] as const;
type GitBlobPath=typeof gitBlobPaths[number];
function readGitBlob(path:GitBlobPath,revision:'HEAD'|typeof historicalJ3='HEAD'){
 assert(gitBlobPaths.includes(path));
 return execFileSync('git',['cat-file','blob',revision+':'+path],{
  cwd:process.cwd(),stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_NO_REPLACE_OBJECTS:'1'},
 });
}
async function importGitBlobModule(path:GitBlobPath,begin:string,end:string){
 const source=readGitBlob(path).toString('utf8'),parts=source.split(begin+'\n');
 assert.equal(parts.length,2);const endings=parts[1]!.split(end);assert.equal(endings.length,2);
 return import('data:text/javascript;base64,'+Buffer.from(endings[0]!).toString('base64'));
}
const c:any=await importGitBlobModule('scripts/qa-ix01-actual-journey.sh','// IX01_JOURNEY_CONTROLLER_BEGIN','// IX01_JOURNEY_CONTROLLER_END');
const legacy:any=await importGitBlobModule('scripts/qa-ix01-schema-closure.sh','// IX01_CONTROLLER_BEGIN','// IX01_CONTROLLER_END');
const body=readGitBlob('scripts/qa-ix01-actual-journey.sh').toString('utf8').split('// IX01_JOURNEY_CONTROLLER_BEGIN\n')[1]!.split('// IX01_JOURNEY_CONTROLLER_END')[0]!;
const sha=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
const now=Date.parse('2026-11-04T00:00:00.000Z'),cid='b'.repeat(64),nid='c'.repeat(64);
const manifest=readGitBlob('docs/04_test_reports/AV3/IX01/ACTUAL_JOURNEY_SQL_ALLOWLIST_20261104.tsv').toString('utf8');
const order=manifest.split('\n').filter(x=>x&&!x.startsWith('#')).slice(1).map(x=>x.split('\t')[0]!);
const summary='TAP version 13\nok 1 - 격리 합성 source 시험\n1..1\n# tests 1\n# suites 0\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1\n';
function fixture(){
 const calls:string[]=[],plan={schemaVersion:1,purpose:'IX01_ACTUAL_JOURNEY_PREPARER',approvalId:'SYNTHETIC_ONLY',executionHead:'d'.repeat(40),sqlHead:c.fixed.sqlHead,instance:'d'.repeat(32),uid:1000,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+1800000).toISOString(),manifestHash:sha(manifest),packageHash:'e'.repeat(64),lockHash:'f'.repeat(64),npmCliHash:c.fixed.npmCliHash,nodeHash:c.fixed.nodeHash,sourceFiles:c.requiredSources.map((path:string)=>({path,sha256:'a'.repeat(64)}))};
 const metadata={id:cid,name:c.fixed.container,image:c.fixed.image,planHash:sha(JSON.stringify(plan)),instance:plan.instance,networkId:null as string|null,running:true,isolated:true};
 const ports:any={now:()=>now,preflight:async()=>{calls.push('preflight');return{manifest,sourceVerified:true,toolchainVerified:true,pathsVerified:true};},claim:async()=>{calls.push('claim');},npm:async()=>{calls.push('npm');},secrets:async()=>{calls.push('secrets');return{bootstrap:'1'.repeat(64),app:'2'.repeat(64),migrator:'3'.repeat(64)};},create:async()=>{calls.push('create');return cid;},inspect:async()=>{calls.push('inspect');return{...metadata};},start:async()=>{calls.push('start');},finalServer:async()=>{calls.push('finalServer');return true;},roles:async(phase:string)=>{calls.push('roles:'+phase);return{systemHash:'9'.repeat(64),memberships:[]};},bootstrap:async()=>{calls.push('bootstrap');},install:async(row:any)=>{calls.push('sql:'+row.path);},ledger:async(row:any)=>{calls.push('ledger:'+row.path);},verifyLedger:async()=>{calls.push('verifyLedger');},secureHost:async()=>{calls.push('secureHost');return{scram:true,hostTrust:false,passwordsConfigured:true};},revoke:async()=>{calls.push('revoke');},networkCreate:async()=>{calls.push('networkCreate');return nid;},networkConnect:async()=>{calls.push('networkConnect');metadata.networkId=nid;},networkInspect:async()=>{calls.push('networkInspect');return{id:nid,name:c.fixed.network,internal:true,containerId:cid,address:'172.20.0.2',planHash:metadata.planHash};},artifact:async()=>{calls.push('artifact');return{ownerValid:true,planValid:true};},child:async()=>{calls.push('child');return{status:0,signal:null,stdout:summary,stderr:''};},stop:async()=>{calls.push('stop');metadata.running=false;},remove:async()=>{calls.push('remove');},networkRemove:async()=>{calls.push('networkRemove');},absent:async()=>{calls.push('absent');return true;},artifactCleanup:async()=>{calls.push('artifactCleanup');},record:async()=>{calls.push('record');}};
 return{plan,ports,calls,metadata};
}
test('기본·plan·import는 실제 포트 생성과 외부 효과가 없다',async()=>{let factories=0;const factory=()=>{factories++;throw Error('FORBIDDEN');};assert.equal((await c.main([],{},factory)).actualExecuted,false);assert.equal((await c.main(['--plan'],{},factory)).actualExecuted,false);await assert.rejects(c.main(['--run'],{},factory));assert.equal(factories,0);});
test('명시105 manifest는 원순서·hash·bytes와 단일0037을 보존한다',()=>{const rows=c.parseManifest(manifest);assert.equal(rows.length,105);assert.equal(rows.reduce((n:number,r:any)=>n+r.bytes,0),2376141);assert.equal(sha(JSON.stringify(rows.map((r:any)=>r.path))),c.fixed.orderHash);assert.equal(rows.filter((r:any)=>r.path.includes('0037_provider')).length,1);});
test('성공SQL 뒤만 원장에 기록하고 회수·SCRAM·역할·child·소유 확인 후 정리한다',async()=>{const f=fixture(),r=await c.runController(f.plan,f.ports);assert.equal(r.status,'CLEANED',JSON.stringify(r));assert.equal(r.journey,'PASSED');assert.equal(f.calls.filter(x=>x.startsWith('sql:')).length,105);for(const p of order)assert.equal(f.calls.indexOf('ledger:'+p),f.calls.indexOf('sql:'+p)+1);assert(f.calls.indexOf('revoke')<f.calls.indexOf('child'));assert(f.calls.indexOf('secureHost')<f.calls.indexOf('networkConnect'));assert(f.calls.indexOf('roles:FINAL')>f.calls.indexOf('child'));assert(f.calls.indexOf('remove')>f.calls.indexOf('stop'));assert(f.calls.indexOf('networkRemove')>f.calls.indexOf('remove'));assert(f.calls.indexOf('artifactCleanup')>f.calls.indexOf('absent'));assert.equal(r.sourceCleanup,'SEPARATE_MAIN_VERIFICATION_REQUIRED');});
test('SQL 실패·미정착은 그SQL 원장을 쓰지 않고 후속 조회·mutation·삭제0',async()=>{for(const failure of [new c.UnknownOutcome('SQL_UNKNOWN'),new c.KnownDdlFailure('42601')]){const f=fixture();f.ports.install=async()=>{f.calls.push('sqlFailure');throw failure;};const r=await c.runController(f.plan,f.ports);assert.equal(r.status,'UNKNOWN');assert.deepEqual(f.calls.slice(f.calls.indexOf('sqlFailure')+1),['record']);assert(!f.calls.some(x=>x.startsWith('ledger:')));}});
test('SQL commit 뒤 ledger 실패는 불명 공백으로 남기며 보충·재설치0',async()=>{const f=fixture();f.ports.ledger=async()=>{f.calls.push('ledgerFailure');throw Error('PRIVATE');};const r=await c.runController(f.plan,f.ports);assert.equal(r.status,'UNKNOWN');assert.equal(r.code,'LEDGER_UNKNOWN');assert.equal(f.calls.filter(x=>x.startsWith('sql:')).length,1);assert.deepEqual(f.calls.slice(f.calls.indexOf('ledgerFailure')+1),['record']);assert(!JSON.stringify(r).includes('PRIVATE'));});
test('child nonzero·timeout·signal·overflow·불완전TAP 뒤 효과0',async()=>{for(const [value,want]of [[{status:1,signal:null,stdout:summary},'TEST_NONZERO'],[{status:null,code:'ETIMEDOUT',stdout:''},'TEST_TIMEOUT'],[{status:null,signal:'SIGKILL',stdout:''},'TEST_SIGNAL'],[{status:0,code:'ENOBUFS',stdout:''},'TEST_OUTPUT_UNKNOWN'],[{status:0,stdout:summary.replace('# skipped 0','# skipped 1')},'TEST_OUTPUT_UNKNOWN']]as const){const f=fixture();f.ports.child=async()=>{f.calls.push('child');return value;};const r=await c.runController(f.plan,f.ports);assert.equal(r.status,'UNKNOWN');assert.equal(r.code,want);assert.deepEqual(f.calls.slice(f.calls.indexOf('child')+1),['record']);}});
test('잘못된IP·roles·artifact는 child를 열지 않으며 소유불일치는 삭제0',async()=>{for(const mode of ['IP','ROLE','ROOT','OWNER']){const f=fixture();if(mode==='IP')f.ports.networkInspect=async()=>({id:nid,name:c.fixed.network,internal:true,containerId:cid,address:'127.0.0.1',planHash:f.metadata.planHash});if(mode==='ROLE')f.ports.roles=async(phase:string)=>{f.calls.push('roles:'+phase);if(phase==='REVOKED')throw Error('BAD');return{systemHash:'9'.repeat(64),memberships:[]};};if(mode==='ROOT')f.ports.artifact=async()=>({ownerValid:false,planValid:true});if(mode==='OWNER')f.ports.inspect=async()=>({...f.metadata,instance:'0'.repeat(32)});const r=await c.runController(f.plan,f.ports);assert.equal(r.status,'UNKNOWN');assert(!f.calls.includes('child'));assert(!f.calls.includes('remove'));}});
test('중복intent·기한·불명create는 새실행/기존자원 채택0',async()=>{let f=fixture();f.ports.claim=async()=>{f.calls.push('claim');throw Error('EXISTS');};await c.runController(f.plan,f.ports);assert(!f.calls.includes('create'));f=fixture();f.ports.now=()=>now+1800000;await assert.rejects(c.runController(f.plan,f.ports));assert.deepEqual(f.calls,[]);f=fixture();f.ports.create=async()=>{f.calls.push('create');throw Error('LOST');};await c.runController(f.plan,f.ports);assert.deepEqual(f.calls.slice(f.calls.indexOf('create')+1),['record']);});
test('공유실제명령/오류parser는 비밀argv0·0037atomic·ledger 값을 소비한다',()=>{const secrets={bootstrap:'1'.repeat(64),app:'2'.repeat(64),migrator:'3'.repeat(64)},args=c.buildCreateArgs('a'.repeat(64));assert(args.includes('POSTGRES_PASSWORD'));assert(!args.some((x:string)=>x.includes(secrets.bootstrap)));assert.equal(args[args.indexOf('--network')+1],'none');assert(args.includes('none'));assert(c.psqlArgs(cid,'anvil_v3_migrator','db/migrations/0037_provider_session_claims.sql.pending').includes('--single-transaction'));assert(!c.psqlArgs(cid,'anvil_v3_migrator','db/migrations/0066_export_locked_metadata_reader.sql.pending').includes('--single-transaction'));assert(c.ledgerSql(c.parseManifest(manifest)[0]).includes('INSERT INTO anvil.schema_migrations'));assert.equal(c.parseChild({status:1,stdout:summary}).code,'TEST_NONZERO');assert(c.npmArgs('npm-cli').includes('--ignore-scripts'));assert(!c.childArgs().some((x:string)=>x==='npm'));});


test('claim 생성 뒤 응답유실은 INTENT_UNKNOWN이며 기존intent 확정과 구분한다',async()=>{
 for(const error of [Error('AFTER_EXCLUSIVE_CREATE'),new c.ClaimAlreadyExists()]){const f=fixture();f.ports.claim=async()=>{f.calls.push('claim');throw error;};const r=await c.runController(f.plan,f.ports);assert.equal(r.status,error instanceof c.ClaimAlreadyExists?'REJECTED':'UNKNOWN');if(!(error instanceof c.ClaimAlreadyExists))assert.equal(r.code,'INTENT_UNKNOWN');assert(!f.calls.includes('npm'));assert(!f.calls.includes('create'));assert(!f.calls.includes('remove'));}
});
test('실제child 계약의 prefix/ext 조건으로 원14키 계획과 root package 제외를 검산한다',async()=>{const f=fixture();let observed=false;const original=f.ports.child;f.ports.child=async(plan:any,...args:any[])=>{observed=true;assert.equal(Object.keys(plan).length,14);assert(plan.sourceFiles.some((r:any)=>r.path===c.fixed.test));assert(!plan.sourceFiles.some((r:any)=>['package.json','package-lock.json'].includes(r.path)));for(const r of plan.sourceFiles){assert(/^(apps|contracts|scripts|tests|db|docs)\//.test(r.path));assert(/\.(ts|tsx|mts|cjs|json|md|sql|sql\.pending)$/.test(r.path));}return original(plan,...args);};assert.equal((await c.runController(f.plan,f.ports)).journey,'PASSED');assert(observed);});
test('각설치/원장/회수/child await 뒤 만료와 PG최대10분을 후속효과0으로 닫는다',async()=>{
 for(const method of ['install','ledger','revoke','child']){const f=fixture();let clock=now;f.ports.now=()=>clock;const original=f.ports[method];f.ports[method]=async(...args:any[])=>{const value=await original(...args);clock+=600000;return value;};const r=await c.runController(f.plan,f.ports);assert.equal(r.status,'UNKNOWN');assert.equal(r.code,'DEADLINE');assert(!f.calls.includes('remove'));if(method==='install')assert(!f.calls.some(x=>x.startsWith('ledger:')));if(method==='revoke')assert(!f.calls.includes('networkCreate'));if(method==='child')assert(!f.calls.includes('roles:FINAL'));}
 const f=fixture();let clock=now;f.ports.now=()=>clock;f.ports.npm=async()=>{f.calls.push('npm');clock+=1200000;};f.ports.install=async()=>{f.calls.push('PG_DEADLINE');clock+=540000;};const r=await c.runController(f.plan,f.ports);assert.equal(r.code,'DEADLINE');assert(!f.calls.some(x=>x.startsWith('ledger:')));
});
test('제한TAP parser는 중복·모순·plan mismatch·ANSI·잘림·상한을 거절한다',()=>{for(const raw of [summary+'# pass 1\n',summary.replace('1..1','1..2'),summary.replace('ok 1','not ok 1'),'\x1b[31m'+summary,summary.replace('# duration_ms 1\n',''),summary.replace('1..1','ok 2 - extra\n1..1'),'x'.repeat(65537)])assert.equal(c.parseChild({status:0,stdout:raw,stderr:''}).code,'TEST_OUTPUT_UNKNOWN');assert.equal(c.parseChild({status:0,stdout:summary,stderr:'고정 합성 warning\n'}).ok,true);});
test('actual 공유operation은 원SQL bytes/hash와 ledger·0037 Tx를 실제CLI에 전달한다',()=>{const commands:any[]=[],legacy={bootstrapSql:(db:string)=>'DB '+db+' '+db,parsePsqlFailure:()=>new c.UnknownOutcome(),DdlFailure:class{},roleMetadataSql:()=> 'ROLE_READ',revokeSql:()=> 'REVOKE_READ'};const ops=c.makeOperations((file:string,args:string[],input:unknown)=>{commands.push({file,args,input});return '';},legacy);const bytes=Buffer.from('SELECT 1;'),row={path:'db/migrations/0037_provider_session_claims.sql.pending',id:'0037_provider_session_claims',sha256:sha(bytes),bytes:bytes.length};ops.install(row,cid,bytes,100);ops.ledger(row,cid,100);assert.deepEqual(commands[0].input,bytes);assert(commands[0].args.includes('--single-transaction'));assert.equal(commands[0].args[0],'--config');assert.equal(commands[1].input,c.ledgerSql(row));const before=commands.length;assert.throws(()=>ops.install({...row,sha256:'0'.repeat(64)},cid,bytes,100));assert.equal(commands.length,before);});


test('순차 영수증은105 원순서와 각 SQL/ledger 정착 및 불명공백을 보존한다',async()=>{let f=fixture(),r=await c.runController(f.plan,f.ports);assert.deepEqual(r.receipts.map((x:any)=>x.path),order);assert(r.receipts.every((x:any)=>x.sql==='SETTLED'&&x.ledger==='SETTLED'));assert(Buffer.byteLength(JSON.stringify(r))<=65536);f=fixture();f.ports.ledger=async()=>{throw Error('LOST');};r=await c.runController(f.plan,f.ports);assert.equal(r.receipts.length,1);assert.equal(r.receipts[0].sql,'SETTLED');assert.equal(r.receipts[0].ledger,'UNKNOWN');assert.equal(r.receipts[0].path,order[0]);});
test('actual 역할 mapper는 원 systemHash를 ordinary roles로 재계산하지 않는다',async()=>{
 const names=['pg_database_owner','pg_read_all_data','pg_write_all_data','pg_monitor','pg_read_all_settings','pg_read_all_stats','pg_stat_scan_tables','pg_read_server_files','pg_write_server_files','pg_execute_server_program','pg_signal_backend','pg_checkpoint'];
 const data={sessionUser:'anvil_v3_bootstrap',currentUser:'anvil_v3_bootstrap',roles:[...names,'anvil_v3_bootstrap'].map(name=>({name,superuser:name==='anvil_v3_bootstrap',inherit:true,createRole:name==='anvil_v3_bootstrap',createDb:name==='anvil_v3_bootstrap',replication:name==='anvil_v3_bootstrap',bypassRls:name==='anvil_v3_bootstrap',login:name==='anvil_v3_bootstrap',validUntil:null})),memberships:['pg_read_all_settings','pg_read_all_stats','pg_stat_scan_tables'].map(role=>({role,member:'pg_monitor',grantor:'anvil_v3_bootstrap',adminOption:false}))};
 const value=JSON.stringify(data),expected=legacy.verifyRoleMetadata(value,'PRISTINE',[],[],[]),mapped=c.mapVerifiedRoles(legacy,value,'PRISTINE',[],[],[]);assert.deepEqual(mapped,expected);assert.equal(mapped.systemHash,expected.systemHash);assert(!mapped.roles.some((r:any)=>r.name.startsWith('pg_')));assert.notEqual(mapped.systemHash,sha(JSON.stringify(mapped.roles)));
});
test('actual 공유run 경계는 명령 정착 뒤 기한을 재검사하고 stdout 상한을 전달한다',()=>{let clock=0,commands=0;const run=c.makeJourneyCommandRunner(()=>{if(clock>=10)throw new c.UnknownOutcome('DEADLINE');},(_file:string,_args:string[],options:any)=>{commands++;assert.equal(options.maxBuffer,65536);assert(!Object.hasOwn(options.env,'NODE_OPTIONS'));clock=10;return 'READ';},{PATH:'/safe'},'/safe',()=>10);assert.throws(()=>run('/usr/bin/docker',['inspect'],'',10));assert.equal(commands,1);assert.throws(()=>run('/usr/bin/docker',['rm'],'',10));assert.equal(commands,1);});


test('actual inspect formatter는 Env를 조회하지 않고 정확 격리 metadata만 소유로 읽는다',()=>{
 const f=fixture(),format=c.inspectArgs(cid).join(' ');assert(!format.includes('.Env'));assert(format.includes('.Config.Labels'));
 const tmpfs={'/var/lib/postgresql/data':'rw,noexec,nosuid,size=268435456,uid=999,gid=999','/var/run/postgresql':'rw,noexec,nosuid,size=16777216,uid=999,gid=999','/tmp':'rw,noexec,nosuid,size=16777216,uid=999,gid=999'};
 const raw={Id:cid,Name:'/'+c.fixed.container,Image:c.fixed.image,State:{Running:true},Labels:{'anvil.owner':c.fixed.owner,'anvil.instance':f.plan.instance,'anvil.plan':f.metadata.planHash},User:'999:999',HostConfig:{Privileged:false,ReadonlyRootfs:true,NetworkMode:'none',LogConfig:{Type:'none',Config:{}},CapDrop:['ALL'],SecurityOpt:['no-new-privileges'],PidsLimit:64,Memory:536870912,NanoCpus:1000000000,PublishAllPorts:false,PortBindings:{},Binds:null,Tmpfs:tmpfs},Mounts:Object.keys(tmpfs).map(Destination=>({Type:'tmpfs',Destination,RW:true,Source:''})),Networks:{none:{}}};
 assert.equal(c.inspectContainer(JSON.stringify(raw),f.plan,f.metadata.planHash,cid).isolated,true);
 for(const mutate of [(v:any)=>v.HostConfig.Privileged=true,(v:any)=>v.HostConfig.LogConfig.Type='fluentd',(v:any)=>v.User='0:0',(v:any)=>v.Mounts[0].Type='bind',(v:any)=>v.Labels['anvil.owner']='OTHER']){const bad=structuredClone(raw);mutate(bad);assert.throws(()=>c.inspectContainer(JSON.stringify(bad),f.plan,f.metadata.planHash,cid));}
});
test('외부계획의 exact/중복키/hash·package lock 및 npm-cli binding이 실행 전 필수다',async()=>{
 const f=fixture();for(const edit of [(v:any)=>v.extra=true,(v:any)=>v.packageHash='x',(v:any)=>v.lockHash=null,(v:any)=>v.npmCliHash='bad',(v:any)=>v.approvalId='',(v:any)=>v.sourceFiles=v.sourceFiles.filter((r:any)=>r.path!=='package-lock.json')]){const p=structuredClone(f.plan);edit(p);assert.throws(()=>c.validatePlan(p,now));}
 let factories=0;for(const raw of ['{"schemaVersion":1,"schemaVersion":1}',JSON.stringify(f.plan)])await assert.rejects(c.main(['--run'],{ANVIL_IX01_JOURNEY_OPT_IN:'EXACT_PLAN_APPROVED',ANVIL_IX01_JOURNEY_PLAN:raw,ANVIL_IX01_JOURNEY_PLAN_SHA256:raw.startsWith('{"schemaVersion":1,"schemaVersion"')?sha(raw):'0'.repeat(64)},()=>{factories++;throw Error('FORBIDDEN');}));assert.equal(factories,0);
});


test('npm actual 공통검산은11.19.1·entrypoint와 package 원문지문만 정확 허용한다',()=>{const f=fixture(),cli={uid:0,mode:0o755,bytes:54,sha256:c.fixed.npmCliHash},pkg={uid:0,mode:0o644,bytes:6597,sha256:c.fixed.npmPackageHash};assert.equal(c.validateNpmSource(cli,pkg,f.plan),true);assert.equal(c.npmVersionAllowed('11.19.1'),true);for(const v of ['11.12.0','11.12.1','11.19.0','12.0.0','11.19.1\n'])assert.equal(c.npmVersionAllowed(v),false);assert.throws(()=>c.validateNpmSource({...cli,sha256:'0'.repeat(64)},pkg,f.plan));assert.throws(()=>c.validateNpmSource(cli,{...pkg,sha256:'0'.repeat(64)},f.plan));assert.throws(()=>c.validateNpmSource({...cli,uid:1000},pkg,f.plan));});


test('actual 공유readiness는 최종PID1 뒤 pg_isready0만 허용하고1/2에서는 SQL0이다',async()=>{
 for(const status of [0,1,2]){const commands:string[][]=[];let polls=0;const ready=await c.observeJourneyReady(cid,100,legacy,async(args:string[])=>{commands.push(args);if(args.includes('cat'))return 'postgres\n';if(status)throw{status,stdout:'discarded',stderr:'discarded'};return 'ready';},async()=>{polls++;});assert.equal(ready,status===0);assert.equal(commands.length,2);assert.deepEqual(commands[1],['exec','--user','999:999',cid,'pg_isready','--host=/var/run/postgresql','--username=anvil_v3_bootstrap','--dbname='+c.fixed.database]);assert.equal(polls,status===0?0:1);assert(!commands.some(args=>args.includes('psql')));}
 const commands:string[][]=[];assert.equal(await c.observeJourneyReady(cid,100,legacy,async(args:string[])=>{commands.push(args);return 'bash\n';},async()=>{}),false);assert.equal(commands.length,1);
});
test('readiness timeout/signal/이상exit는 재조회·roles·정리를 열지 않는다',async()=>{
 for(const error of [{status:1,signal:'SIGTERM'},{status:2,code:'ETIMEDOUT'},{status:3},{code:'ENOBUFS'}]){const f=fixture();let reads=0;f.ports.finalServer=async()=>c.observeJourneyReady(cid,100,legacy,async(args:string[])=>{reads++;if(args.includes('cat'))return 'postgres\n';throw error;},async()=>{throw Error('POLL_FORBIDDEN');});const r=await c.runController(f.plan,f.ports);assert.equal(r.status,'UNKNOWN');assert.equal(reads,2);assert(!f.calls.some(x=>x.startsWith('roles:')));assert(!f.calls.includes('remove'));}
 const f=fixture();let polls=0;f.ports.finalServer=async()=>{polls++;return false;};assert.equal((await c.runController(f.plan,f.ports)).status,'UNKNOWN');assert.equal(polls,40);assert(!f.calls.some(x=>x.startsWith('roles:')));
});


test('actual finalServer 포트 자체는 postgres PID1만으로 roles 준비를 완료하지 않는다',async()=>{
 const source=body.split('finalServer:async(id,ms)=>')[1]!.split(',\n roles:')[0]!;
 const commands:string[][]=[];const ops={docker(args:string[]){commands.push(args);if(args.includes('cat'))return 'postgres\n';throw{status:1};}};
 const port=new Function('ops','legacy','observeJourneyReady','return async(id,ms)=>'+source)(ops,legacy,c.observeJourneyReady);
 assert.equal(await port(cid,100),false);assert.equal(commands.length,2);assert(commands[1]!.includes('pg_isready'));assert(!commands.some(x=>x.includes('psql')));
});


const diagnosticSource=readGitBlob(childPath,historicalJ3).toString('utf8');
function failedTap(code='ERR_ASSERTION',line=173,column=3){return 'TAP version 13\nnot ok 1 - 고정 여정\n  ---\n  error: PRIVATE_BODY_TOKEN_DSN\n  code: '+JSON.stringify(code)+'\n  stack: |-\n    TestContext.<anonymous> (file://'+c.fixed.source+'/'+c.fixed.test+':'+line+':'+column+')\n  ...\n1..1\n# tests 1\n# suites 0\n# pass 0\n# fail 1\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 1\n';}
test('고정시험 hash bounds와 캡처TAP만으로 안전정수·허용code 힌트를 만든다',()=>{
 const bounds=c.buildChildSourceBounds(diagnosticSource),tap=failedTap();const hint=c.parseChildDiagnostic({status:1,stdout:tap,stderr:''},bounds);assert.deepEqual(hint,{line:173,column:3,code:'ERR_ASSERTION'});assert(!JSON.stringify(hint).includes('PRIVATE'));assert(!JSON.stringify(hint).includes(c.fixed.test));assert.equal(c.parseChild({status:1,stdout:tap,stderr:''},bounds).code,'TEST_NONZERO');assert.deepEqual(c.parseChild({status:1,stdout:tap,stderr:''},bounds).hint,hint);assert.throws(()=>c.buildChildSourceBounds(diagnosticSource+'\n'));assert.equal(c.parseChildDiagnostic({status:1,stdout:tap},structuredClone(bounds)),null);assert.equal(c.parseChildDiagnostic({status:1,stdout:tap},new Proxy(bounds,{get(){throw Error('GETTER');}})),null);
 for(const code of ['23505','23503','42501','42601','42883','22P02','40001','40P01','57014'])assert.equal(c.parseChildDiagnostic({status:1,stdout:failedTap(code),stderr:''},bounds).code,code);
});
test('TAP의 메시지/경로/code위장·중복·과대위치·잘림·timeout는 힌트null이다',()=>{
 const bounds=c.buildChildSourceBounds(diagnosticSource),tap=failedTap();
 for(const stdout of [tap.replace(c.fixed.test,'other.test.ts'),tap.replace('ERR_ASSERTION','ERR_ASSERTION PRIVATE'),tap.replace('  stack: |-\n    TestContext.<anonymous>','  error2: |-\n    TestContext.<anonymous>'),tap.replace('  code: "ERR_ASSERTION"','  code: "ERR_ASSERTION"\n  code: "23505"'),tap.replace('  ...','    TestContext.<anonymous> (file://'+c.fixed.source+'/'+c.fixed.test+':173:3)\n  ...'),failedTap('ERR_ASSERTION',999999,3),failedTap('ERR_ASSERTION',173,999999),failedTap('ERR_ASSERTION',0,1),tap.replace('# duration_ms 1\n',''),tap+'# fail 1\n','x'.repeat(65537)])assert.equal(c.parseChildDiagnostic({status:1,stdout,stderr:''},bounds),null);
 for(const error of [{status:1,code:'ENOBUFS'},{status:1,code:'ETIMEDOUT'},{status:1,signal:'SIGTERM'},{status:0}])assert.equal(c.parseChildDiagnostic({...error,stdout:tap,stderr:''},bounds),null);
});
test('controller UNKNOWN 감사는 안전힌트만 보존하고 반환뒤 추가조회/삭제0이다',async()=>{
 const bounds=c.buildChildSourceBounds(diagnosticSource),f=fixture(),old=f.ports.preflight;f.ports.preflight=async(...args:any[])=>({...await old(...args),sourceBounds:bounds});f.ports.child=async()=>{f.calls.push('child');return{status:1,stdout:failedTap(),stderr:''};};let recorded:any;f.ports.record=async(value:any)=>{f.calls.push('record');recorded=value;};const r=await c.runController(f.plan,f.ports);assert.equal(r.status,'UNKNOWN');assert.equal(r.code,'TEST_NONZERO');assert.deepEqual(r.audit.childDiagnostic,{line:173,column:3,code:'ERR_ASSERTION'});assert.deepEqual(recorded.audit,r.audit);assert.deepEqual(f.calls.slice(f.calls.indexOf('child')+1),['record']);assert(!JSON.stringify(recorded).includes('PRIVATE_BODY_TOKEN_DSN'));assert(!JSON.stringify(recorded.audit).includes(c.fixed.source));
});


test('actual child 포트·공유parser·controller 감사는 같은 사전bounds와 캡처출력만 소비한다',async()=>{
 const bounds=c.buildChildSourceBounds(diagnosticSource),f=fixture(),oldPreflight=f.ports.preflight;f.ports.preflight=async(...args:any[])=>({...await oldPreflight(...args),sourceBounds:bounds});
 const expression=body.split('child:async(child,secrets,ms)=>')[1]!.split(',\n stop:')[0]!;let spawned=0;
 const spawn=(_file:string,args:string[],options:any)=>{spawned++;f.calls.push('child');assert.deepEqual(args,c.childArgs());assert.equal(options.maxBuffer,65536);assert(!args.some(x=>x.includes('2'.repeat(64))));return{status:1,signal:null,stdout:failedTap('23505'),stderr:'discarded warning'};};
 const actual=new Function('verify','baseEnv','fixed','hash','spawnSync','childArgs','sourceBounds','parseChildDiagnostic','return async(child,secrets,ms)=>'+expression)(()=>{}, {},c.fixed,sha,spawn,c.childArgs,bounds,c.parseChildDiagnostic);
 let returned:any;f.ports.child=async(...args:any[])=>{returned=await actual(...args);return returned;};const result=await c.runController(f.plan,f.ports);assert.equal(spawned,1);assert.equal(result.code,'TEST_NONZERO');assert.deepEqual(returned.safeDiagnostic,{line:173,column:3,code:'23505'});assert.deepEqual(result.audit.childDiagnostic,returned.safeDiagnostic);assert.deepEqual(f.calls.slice(f.calls.indexOf('child')+1),['record']);assert(!JSON.stringify(result).includes('PRIVATE_BODY_TOKEN_DSN'));
});


function tmpfsProjection(){
 const f=fixture(),args=c.buildCreateArgs(f.metadata.planHash,f.plan.instance),tmpfs:Record<string,string>={};
 for(let i=0;i<args.length;i++)if(args[i]==='--tmpfs'){const value=args[i+1]!,at=value.indexOf(':');tmpfs[value.slice(0,at)]=value.slice(at+1);}
 assert.equal(Object.keys(tmpfs).length,3);
 const raw:any={Id:cid,Name:'/'+c.fixed.container,Image:c.fixed.image,State:{Status:'created',Running:false},Labels:{'anvil.owner':c.fixed.owner,'anvil.instance':f.plan.instance,'anvil.plan':f.metadata.planHash},User:'999:999',HostConfig:{Privileged:false,ReadonlyRootfs:true,NetworkMode:'none',LogConfig:{Type:'none',Config:{}},CapDrop:['ALL'],SecurityOpt:['no-new-privileges'],PidsLimit:64,Memory:536870912,NanoCpus:1000000000,PublishAllPorts:false,PortBindings:{},Binds:null,Mounts:[],VolumesFrom:null,Tmpfs:tmpfs},Mounts:[],Networks:{none:{}}};
 return{f,raw,read:(v:any)=>c.inspectContainer(JSON.stringify(v),f.plan,f.metadata.planHash,cid)};
}
test('tmpfs 선언3과 빈 Mounts는 created/running/stopped에서 실제parser가 소비한다',()=>{
 const {raw,read}=tmpfsProjection();
 for(const [Status,Running]of [['created',false],['running',true],['exited',false]]as const){raw.State={Status,Running};const parsed=read(raw);assert.equal(parsed.isolated,true);assert.equal(parsed.running,Running);}
});
test('tmpfs 실제projection은 존재entry strict검산과 외부선언 거절을 함께 보존한다',()=>{
 const {raw,read}=tmpfsProjection();raw.Mounts=Object.keys(raw.HostConfig.Tmpfs).map(Destination=>({Type:'tmpfs',Destination,RW:true,Source:''}));assert.equal(read(raw).isolated,true);
 const edits=[(v:any)=>delete v.HostConfig.Tmpfs['/tmp'],(v:any)=>v.HostConfig.Tmpfs['/tmp']='rw',(v:any)=>v.HostConfig.Mounts=[{Type:'bind',Source:'/private',Target:'/tmp'}],(v:any)=>v.HostConfig.VolumesFrom=['other'],(v:any)=>v.HostConfig.Binds=['/private:/tmp'],(v:any)=>v.Mounts[0].RW=false,(v:any)=>delete v.Mounts[0].RW,(v:any)=>v.Mounts[0].Source='/private',(v:any)=>v.Mounts[0].Type='bind',(v:any)=>v.Mounts[0].Type='volume',(v:any)=>v.Mounts[0].Destination='/other',(v:any)=>v.Mounts.push({...v.Mounts[0]}),(v:any)=>v.Labels['anvil.owner']='OTHER',(v:any)=>v.Image='OTHER',(v:any)=>v.Networks={bridge:{}}];
 for(const edit of edits){const bad=structuredClone(raw);edit(bad);assert.throws(()=>read(bad));}
});
test('tmpfs actualparser 최초거절은 controller start/SQL/roles/cleanup을 열지 않는다',async()=>{
 for(const mode of ['RW','DECLARATION']){const {f,raw,read}=tmpfsProjection();raw.Mounts=Object.keys(raw.HostConfig.Tmpfs).map(Destination=>({Type:'tmpfs',Destination,RW:true,Source:''}));if(mode==='RW')raw.Mounts[0].RW=false;else raw.HostConfig.VolumesFrom=['other'];f.ports.inspect=async()=>{f.calls.push('actualInspect');return read(raw);};const result=await c.runController(f.plan,f.ports);assert.equal(result.status,'UNKNOWN');assert.equal(result.code,'OWNER');assert.equal(result.stage,'CREATE');assert.equal(result.completed,0);assert.deepEqual(f.calls.slice(f.calls.indexOf('actualInspect')+1),['record']);assert(!f.calls.includes('start'));assert(!f.calls.some(x=>x.startsWith('sql:')||x.startsWith('roles:')));assert(!f.calls.includes('stop'));assert(!f.calls.includes('remove'));}
});


test('J3 새profile7개와 plan은 J2/J1 소유형상을 채택하지 않는다',async()=>{
 const expected={source:'/home/daon/anvil-ix01-journey-20261104-j3-qa',receipt:'/home/daon/.local/share/anvil-v3-qa-receipts/ix01-journey-20261104-j3',artifact:'/tmp/anvil-v3-ix01-journey-20261104-j3/artifacts',container:'anvil-ix01-journey-pg-20261104-j3-a1',network:'anvil-ix01-journey-net-20261104-j3-a1',database:'anvil_v3_ix01_20261104_j3_a1',owner:'IX01_JOURNEY_20261104_J3'};
 for(const [key,value]of Object.entries(expected))assert.equal(c.fixed[key],value,key);
 let factories=0;for(const args of [[],['--plan']]){const plan=await c.main(args,{},()=>{factories++;throw Error('FORBIDDEN');});assert.equal(plan.source,expected.source);assert.equal(plan.actualExecuted,false);}assert.equal(factories,0);
 const {raw,read}=tmpfsProjection();assert.equal(read(raw).isolated,true);
 for(const change of [(v:any)=>v.Name='/anvil-ix01-journey-pg-20261104-j2-a1',(v:any)=>v.Labels['anvil.owner']='IX01_JOURNEY_20261104_J2',(v:any)=>v.Networks={'anvil-ix01-journey-net-20261104-j2-a1':{}},(v:any)=>v.Name='/anvil-ix01-journey-pg-20261104-j1-a1',(v:any)=>v.Labels['anvil.owner']='IX01_JOURNEY_20261104_J1',(v:any)=>v.Labels['anvil.instance']='1'.repeat(32),(v:any)=>v.Networks={'anvil-ix01-journey-net-20261104-j1-a1':{}}]){const bad=structuredClone(raw);change(bad);assert.throws(()=>read(bad));}
});


function actualLedgerPort(output:string,commands:any[]){
 const source=body.split('verifyLedger:async(expected,id,ms)=>')[1]!.split(',\n secureHost:')[0]!;
 const ops={sql(id:string,user:string,sql:string,ms:number){commands.push({id,user,sql,ms});return output;}};
 const canonical=(v:any):string=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
 return new Function('ops','readJson','canonical','UnknownOutcome','verifyLedgerProjection','return async(expected,id,ms)=>'+source)(ops,JSON.parse,canonical,c.UnknownOutcome,c.verifyLedgerProjection);
}
test('최종원장 actual포트는 DB순서와 무관한 정확105집합을 소비한다',async()=>{
 const expected=c.parseManifest(manifest),values=expected.map((r:any)=>({id:r.id,checksum:r.sha256})).reverse(),raw=JSON.stringify(values),commands:any[]=[];
 await actualLedgerPort(raw,commands)(expected,cid,123);assert.equal(commands.length,1);assert.equal(commands[0].id,cid);assert.equal(commands[0].user,'anvil_v3_migrator');assert.equal(commands[0].ms,123);assert.equal(commands[0].sql,"SELECT COALESCE(json_agg(json_build_object('id',id,'checksum',checksum) ORDER BY id),'[]'::json)::text FROM anvil.schema_migrations;");assert.equal(JSON.stringify(values),raw);
});
test('최종원장 strict공유검산은 누락/추가/중복/hash/shape를 거절한다',()=>{
 const expected=c.parseManifest(manifest),values=expected.map((r:any)=>({id:r.id,checksum:r.sha256}));assert.equal(c.verifyLedgerProjection(JSON.stringify(values),expected),true);
 const inputs=[JSON.stringify(values.slice(1)),JSON.stringify([...values,values[0]]),JSON.stringify([values[0],...values.slice(0,-1)]),JSON.stringify(values.map((r:any,i:number)=>i? r:{...r,checksum:'0'.repeat(64)})),JSON.stringify(values.map((r:any,i:number)=>i? r:{...r,extra:true})),JSON.stringify(values.map((r:any,i:number)=>i? r:{...r,id:'UNKNOWN'})),JSON.stringify(values.map((r:any,i:number)=>i? r:{...r,checksum:null})),JSON.stringify(values.map((r:any,i:number)=>i? r:[r.id,r.checksum])),JSON.stringify(values.map((r:any,i:number)=>i? r:null)),'null','{}','[]','[','x'.repeat(65537),JSON.stringify(values).replace('"id":','"id":"duplicate","id":')];
 for(const raw of inputs)assert.throws(()=>c.verifyLedgerProjection(raw,expected),(e:any)=>e instanceof c.UnknownOutcome&&e.code==='LEDGER_UNKNOWN');
});
test('최종원장 actual포트 거절뒤 controller는 감사기록외 효과0이다',async()=>{
 const expected=c.parseManifest(manifest),values=expected.map((r:any)=>({id:r.id,checksum:r.sha256}));
 for(const raw of [JSON.stringify(values.slice(1)),JSON.stringify([...values,values[0]]),JSON.stringify([values[0],...values.slice(0,-1)]),JSON.stringify(values.map((r:any,i:number)=>i?r:{...r,checksum:'0'.repeat(64)})),JSON.stringify(values.map((r:any,i:number)=>i?r:{...r,extra:true}))]){const f=fixture(),commands:any[]=[],port=actualLedgerPort(raw,commands);f.ports.verifyLedger=async(rows:any,id:string,ms:number)=>{f.calls.push('actualLedgerVerify');return port(rows,id,ms);};const r=await c.runController(f.plan,f.ports);assert.equal(r.code,'LEDGER_UNKNOWN');assert.equal(r.status,'UNKNOWN');assert.equal(r.stage,'LEDGER_VERIFY');assert.equal(r.completed,105);assert(r.receipts.every((x:any)=>x.sql==='SETTLED'&&x.ledger==='SETTLED'));assert.equal(commands.length,1);assert.deepEqual(f.calls.slice(f.calls.indexOf('actualLedgerVerify')+1),['record']);assert(!f.calls.includes('secureHost'));assert(!f.calls.includes('revoke'));assert(!f.calls.includes('child'));assert(!f.calls.includes('remove'));}
});


const ledgerHelperBytes=readGitBlob(ledgerHelperPath,historicalJ3);
test('새integration 원문hash/35067 bounds만 허용하고 구35006 원문은 거절한다',()=>{
 assert.equal(Buffer.byteLength(diagnosticSource),35067);assert.equal(c.fixed.testHash,'31ef540312f4741253205ade066d634942659ee40d47a56646a00d6f50e638f4');assert.equal(c.buildChildSourceBounds(diagnosticSource).sourceHash,c.fixed.testHash);
 const old=diagnosticSource.replace("import {assertJourneyLedgerProjection} from './journey-ledger-projection.ts';\n",'').replace("assertJourneyLedgerProjection((await admin.query('SELECT id,checksum FROM anvil.schema_migrations ORDER BY id')).rows,binding.migrations.map(({id,checksum})=>({id,checksum})));","same((await admin.query('SELECT id,checksum FROM anvil.schema_migrations ORDER BY id')).rows,binding.migrations.map(({id,checksum})=>({id,checksum})).toSorted((a,b)=>a.id.localeCompare(b.id)));");assert.equal(Buffer.byteLength(old),35006);assert.equal(sha(old),'87b70eebefe3d18ecb203a35956d3bf9f25063e8555de281e0537cced866f25e');assert.throws(()=>c.buildChildSourceBounds(old));
});
test('역사 J3는 현재 HEAD의 후속 자식 원문을 받아들이지 않는다',()=>{
 const bytes=readGitBlob(childPath);
 const sha256=sha(bytes);
 assert.equal(bytes.length,39589);
 assert.equal(sha256,'fe44cd02b2225c524c2abe16a906171d972d79b25964610105a2a9a6905132d4');
 assert.equal(c.fixed.test,childPath);
 assert.throws(()=>c.verifyJourneySourceFile({path:childPath,sha256},bytes),{message:'SOURCE'});
});
test('실제preflight source loop는 helper누락/호출자hash와함께오염을 거절한다',async()=>{
 assert(c.requiredSources.includes(ledgerHelperPath));assert.equal(ledgerHelperBytes.length,1018);assert.equal(sha(ledgerHelperBytes),'24ba5578602e9b2826ecaab0f8cf28bd76f8e9ca4df9b1945861dc018209e5ef');
 const missing=fixture();missing.plan.sourceFiles=missing.plan.sourceFiles.filter((r:any)=>r.path!==ledgerHelperPath);assert.throws(()=>c.validatePlan(missing.plan,now));
 const loop='for(const row of p.sourceFiles){'+body.split('for(const row of p.sourceFiles){')[1]!.split('if(!sourceBounds)')[0]!;
 const actualLoop=new Function('p','fixed','ordinary','readFile','hash','reject','buildChildSourceBounds','verifyJourneySourceFile','return async()=>{let sourceBounds=null;'+loop+"if(!sourceBounds)reject('SOURCE');return sourceBounds;}");
 for(const corrupt of [false,true]){const f=fixture(),files=new Map<string,Buffer>();for(const row of f.plan.sourceFiles){const bytes=row.path===c.fixed.test?Buffer.from(diagnosticSource):row.path===ledgerHelperPath?Buffer.from(ledgerHelperBytes):Buffer.from('SYNTHETIC:'+row.path);files.set(c.fixed.source+'/'+row.path,bytes);row.sha256=sha(bytes);}if(corrupt){const bad=Buffer.concat([ledgerHelperBytes,Buffer.from('\n')]);files.set(c.fixed.source+'/'+ledgerHelperPath,bad);f.plan.sourceFiles.find((r:any)=>r.path===ledgerHelperPath)!.sha256=sha(bad);}
 const run=actualLoop(f.plan,c.fixed,async()=>{},async(path:string)=>{assert(files.has(path));return files.get(path);},sha,(code:string)=>{throw Error(code);},c.buildChildSourceBounds,c.verifyJourneySourceFile);if(corrupt)await assert.rejects(run(),{message:'SOURCE'});else assert.equal((await run()).sourceHash,c.fixed.testHash);}
});
test('필수helper는 부모계획에서 child sourceFiles로 같은지문을 전달한다',async()=>{
 const f=fixture();assert(c.requiredSources.includes(ledgerHelperPath));f.plan.sourceFiles.find((r:any)=>r.path===ledgerHelperPath)!.sha256=sha(ledgerHelperBytes);f.metadata.planHash=sha(JSON.stringify(f.plan));let observed=false;const original=f.ports.child;f.ports.child=async(plan:any,...rest:any[])=>{observed=true;assert.deepEqual(plan.sourceFiles.find((r:any)=>r.path===ledgerHelperPath),{path:ledgerHelperPath,sha256:sha(ledgerHelperBytes)});return original(plan,...rest);};assert.equal((await c.runController(f.plan,f.ports)).journey,'PASSED');assert(observed);
});
