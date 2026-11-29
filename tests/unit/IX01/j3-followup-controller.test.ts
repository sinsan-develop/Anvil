import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {readCurrentSchemaManifest} from '../../integration/IX01/current-schema-baseline.ts';
import {createJ3FollowupController,type J3FollowupInput,type J3FollowupPorts} from '../../../scripts/qa-ix01-j3-followup-controller.ts';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const sourceHead='e87811c9f5e5d6a12effeaa0c863e8c20485eb48';
const childPath='tests/integration/IX01/methodology-design-plan-knowledge-source.test.ts';
const git=(path:string)=>execFileSync('git',['cat-file','blob',`${sourceHead}:${path}`],{cwd:root,env:{...process.env,GIT_NO_LAZY_FETCH:'1'}});
const historicalTsv=git('docs/04_test_reports/AV3/IX01/ACTUAL_JOURNEY_SQL_ALLOWLIST_20261104.tsv');
const manifest=readCurrentSchemaManifest(historicalTsv);
const sql=manifest.map(({id,path})=>({id,path,bytes:git(path)}));
const directSources=[
  childPath,'apps/web/src/features/design-trace/stage-document-draft.ts','contracts/references.ts',
  'tests/integration/IX01/current-schema-baseline.ts','tests/integration/IX01/current-schema-installation.ts','scripts/qa-ix01-current-journey.ts',
].map(path=>({path,bytes:git(path)}));
const now=Date.parse('2026-11-29T00:00:00.000Z');
const container='a'.repeat(64),none='b'.repeat(64),bridge='c'.repeat(64),host='172.20.0.2';
const title='IX01 실제 저장 여정 source — 명시 승인·최신 manifest·새 자원 전에는 실행 불가';
const tap=[
  'TAP version 13',`# Subtest: ${title}`,`ok 1 - ${title}`,
  '  ---','  duration_ms: 1','  type: \'test\'','  ...','1..1','# tests 1','# suites 0','# pass 1','# fail 0',
  '# cancelled 0','# skipped 0','# todo 0','# duration_ms 2','',
].join('\n');

function fixture(){
  const events:string[]=[];
  const input:J3FollowupInput={
    kind:'J3_FOLLOWUP_SOURCE_EXERCISE',sourceHead,directSources,historicalTsv,sql,containerId:container,
    issuedAt:now,expiresAt:now+90000,
  };
  const ledger:{id:string;checksum:string}[]=[];
  let endpoint:'none'|'detached'|'bridge'='none';
  let request:Parameters<J3FollowupPorts['captureChild']>[0]|undefined;
  const ports:J3FollowupPorts={
    now:()=>now,assertOwned(id){assert.equal(id,container);},
    schema:{
      assertCurrent:()=>{},
      async install(_bytes,row){
        if(row.id==='0076_native_first_receive'){
          assert.equal(row.transformation,'0076_MOVE_COMMIT_TO_END_V1');
          assert.equal(row.sourceSha256,manifest.find(m=>m.id===row.id)?.sha256);
        }
        events.push('sql');return 'SETTLED';
      },
      async appendLedger(row){ledger.push({id:row.id,checksum:row.sha256});events.push('ledger');return 'SETTLED';},
      async readLedger(){events.push('verify-ledger');return ledger;},
    },
    async secureAndVerifyRevocation(id){assert.equal(id,container);events.push('secure');return {scram:true,rolesRevoked:true};},
    network:{
      containerNetworks(){events.push('container');return endpoint==='none'?[{id:none,host:null}]:endpoint==='bridge'?[{id:bridge,host}]:[];},
      createInternalBridge(){events.push('create');return bridge;},
      inspectNone(id){assert.equal(id,none);events.push('inspect-none');return {id:none,name:'none',driver:'null'};},
      inspectBridge(id){assert.equal(id,bridge);events.push('inspect-bridge');return {id:bridge,driver:'bridge',internal:true,endpoints:endpoint==='bridge'?[{id:container,host}]:[]};},
      disconnect(id,networkId){assert.deepEqual([id,networkId],[container,none]);events.push('disconnect');endpoint='detached';},
      connect(id,networkId){assert.deepEqual([id,networkId,endpoint],[container,bridge,'detached']);events.push('connect');endpoint='bridge';},
    },
    async captureChild(value){
      request=value;events.push('child');
      return {status:0,signal:null,stdout:tap,stderr:'',planSha256:value.planSha256,ownerMarkerSha256:value.ownerMarkerSha256};
    },
    async cleanup(id,networkId){assert.deepEqual([id,networkId],[container,bridge]);events.push('cleanup');return 'CONFIRMED';},
  };
  return {input,ports,events,ledger,request:()=>request};
}

test('J3 controller runs verified ledger, SCRAM/revoke, none-to-bridge checks, exact child and cleanup in order',async()=>{
  const f=fixture();
  const controller=createJ3FollowupController(f.ports);
  assert.deepEqual(await controller.run(f.input),{
    status:'SOURCE_SEQUENCE_COMPLETED',stage:'COMPLETE',executionAuthorized:false,liveVerified:false,
  });
  assert.deepEqual(f.events,[
    ...Array.from({length:130},()=>['sql','ledger']).flat(),'verify-ledger','secure',
    'container','create','inspect-bridge','container','inspect-none','disconnect','container','inspect-bridge',
    'connect','container','inspect-bridge','child','cleanup',
  ]);
  const draft=f.request()!;
  const plan=JSON.parse(draft.planJson);
  const owner=JSON.parse(draft.ownerMarkerJson);
  assert.equal(draft.executionAuthorized,false);
  assert.equal(draft.childPath,childPath);
  assert.equal(plan.host,host);assert.equal(plan.migrations.length,130);
  assert.deepEqual(plan.migrations.map(({id,checksum}:typeof f.ledger[number])=>({id,checksum})),f.ledger);
  assert.equal(plan.ownerMarker.sha256,draft.ownerMarkerSha256);
  assert.equal(owner.artifactRoot,plan.artifactRoot);
  assert.equal((await controller.run(f.input)).status,'STOPPED');
  assert.equal(f.events.filter(x=>x==='child').length,1);
});

test('J3 controller stops at the first unconfirmed gate and never cleans up after ambiguous child output',async()=>{
  for(const [fault,stage] of [
    ['unavailable','PREFLIGHT'],['105','PREFLIGHT'],['ledger','INSTALL'],['security','SECURE'],
    ['detach','NETWORK'],['bridge','NETWORK'],['output','CHILD'],['wrong-title','CHILD'],['binding','CHILD'],['late','CHILD'],
  ] as const){
    const f=fixture();
    switch(fault){
      case 'unavailable':f.ports.assertOwned=()=>{throw Error('PRIVATE_TEXT');};break;
      case '105':f.input.sql=sql.slice(0,105);break;
      case 'ledger':f.ports.schema.readLedger=async()=>[];break;
      case 'security':f.ports.secureAndVerifyRevocation=async()=>({scram:true,rolesRevoked:false});break;
      case 'detach':f.ports.network.disconnect=()=>{f.events.push('disconnect');};break;
      case 'bridge':f.ports.network.inspectBridge=()=>({id:bridge,driver:'bridge',internal:false,endpoints:[]});break;
      case 'output':{const capture=f.ports.captureChild;f.ports.captureChild=async draft=>({...await capture(draft),stdout:tap.replace('# skipped 0','# skipped 1')});break;}
      case 'wrong-title':{const capture=f.ports.captureChild;f.ports.captureChild=async draft=>({...await capture(draft),stdout:tap.replaceAll(title,'TC01')});break;}
      case 'binding':{const capture=f.ports.captureChild;f.ports.captureChild=async draft=>({...await capture(draft),planSha256:'0'.repeat(64)});break;}
      case 'late':{const capture=f.ports.captureChild;f.ports.captureChild=async draft=>{const result=await capture(draft);f.ports.now=()=>now+90000;return result;};break;}
    }
    const result=await createJ3FollowupController(f.ports).run(f.input);
    assert.deepEqual(result,{status:'STOPPED',stage,executionAuthorized:false,liveVerified:false},fault);
    assert(!f.events.includes('cleanup'),fault);
    if(stage!=='CHILD')assert(!f.events.includes('child'),fault);
    if(fault==='detach'||fault==='bridge')assert(!f.events.includes('connect'),fault);
  }
});
