import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {canonicalJson,contentHash} from '../../../contracts/canonical.ts';
import {readCurrentSchemaManifest} from '../../integration/IX01/current-schema-baseline.ts';
import {j3FollowupRuntimeProfile,prepareJ3FollowupRuntimeHandoff} from '../../../scripts/qa-ix01-j3-followup-runtime.ts';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const reviewedHead='e87811c9f5e5d6a12effeaa0c863e8c20485eb48',executionHead='f067378c80f2869bc267a3b619e90db37b9ec960';
const childPath='tests/integration/IX01/methodology-design-plan-knowledge-source.test.ts';
const git=(path:string)=>execFileSync('git',['cat-file','blob',`${reviewedHead}:${path}`],
  {cwd:root,env:{...process.env,GIT_NO_LAZY_FETCH:'1'}});
const source=(path:string)=>({path,bytes:git(path)});
const direct=[
  childPath,'apps/web/src/features/design-trace/stage-document-draft.ts','contracts/references.ts',
  'tests/integration/IX01/current-schema-baseline.ts','tests/integration/IX01/current-schema-installation.ts','scripts/qa-ix01-current-journey.ts',
].map(source);
const historical=git('docs/04_test_reports/AV3/IX01/ACTUAL_JOURNEY_SQL_ALLOWLIST_20261104.tsv');
const manifest=readCurrentSchemaManifest(historical);
const sql=manifest.map(({id,path})=>({id,path,bytes:git(path)}));
const dynamic={legacy:source('scripts/qa-ix01-schema-closure.sh'),packageJson:source('package.json'),lock:source('package-lock.json')};
const now=Date.parse('2026-11-29T00:00:00.000Z'),containerId='a'.repeat(64),networkId='b'.repeat(64);
const profile={
  workspace:'/home/daon/anvil-ix01-journey-20261129-130-qa',
  receipt:'/home/daon/.local/share/anvil-v3-qa-receipts/ix01-journey-20261129-130',
  artifactRoot:'/tmp/anvil-v3-ix01-journey-20261129-130/artifacts',
  container:'anvil-ix01-journey-pg-20261129-130',network:'anvil-ix01-journey-net-20261129-130',
  database:'anvil_v3_ix01_20261129_130',owner:'IX01_JOURNEY_20261129_130',uid:1000,
};

function fixture(){
  const plan={schemaVersion:1,purpose:'IX01_J3_FOLLOWUP_RUNTIME_PLAN',approvalId:'fixture-only',executionHead,reviewedHead,
    issuedAt:now,expiresAt:now+1800000,resources:profile};
  const planJson=canonicalJson(plan),planSha256=contentHash(planJson);
  const evidence={
    planSha256,containerId,networkId,host:'172.20.0.2',expiresAt:now+120000,
    containerName:profile.container,networkName:profile.network,owner:profile.owner,internal:true,driver:'bridge',
    endpoints:[{containerId,host:'172.20.0.2'}],scram:true,rolesRevoked:true,
    ledger:manifest.map(({id,sha256:checksum})=>({id,checksum})),
  };
  return {plan,planJson,planSha256,evidence};
}

test('J3 production preparation rejects a valid packet without protected run authorization',async()=>{
  const {prepareProtectedJ3Runtime}=await import('../../../scripts/qa-ix01-current-journey.ts');
  const {plan}=fixture(),issuedAt=Date.now();
  const current={...plan,issuedAt,expiresAt:issuedAt+1800000};
  const planJson=canonicalJson(current),planSha256=contentHash(planJson);
  await assert.rejects(prepareProtectedJ3Runtime(planJson,planSha256),/IX01_J3_PROTECTED_APPROVAL_UNAVAILABLE/);
  const foreign=canonicalJson({...current,resources:{...profile,database:'anvil_v3_development'}});
  await assert.rejects(prepareProtectedJ3Runtime(foreign,contentHash(foreign)),/J3_RUNTIME_PLAN_INVALID/);
});

test('J3 production child dispatch follows consumption and verified isolation, and retains resources',()=>{
  const source=readFileSync(new URL('../../../scripts/qa-ix01-current-journey.ts',import.meta.url),'utf8');
  const entry=source.slice(source.indexOf('export async function prepareProtectedJ3Runtime'),source.indexOf('export function verifyCurrentChildEnvironment'));
  assert.match(entry,/openProtectedJ3PlatformSession\([\s\S]*openJ3ApprovalSession\([\s\S]*await approval\.consume\(\)[\s\S]*ports\.assertCurrent\(\)[\s\S]*ports\.claim\(\)[\s\S]*schema\.status!=='VERIFIED'[\s\S]*ports\.secure\(\)[\s\S]*ports\.connect\([\s\S]*readSecuredLedger\([\s\S]*bound\.runJ3Child\([\s\S]*verifyJ3FollowupChildOutcome\([\s\S]*CHILD_PASSED_RETAINED/);
  assert.doesNotMatch(entry,/\bcleanup\s*\(/);
  const launch=source.slice(source.indexOf('function runJ3Child('),source.indexOf('ports,tc01ChildPorts,file'));
  assert.match(launch,/packet\.argv[\s\S]*write\(handoff[\s\S]*write\(marker[\s\S]*requireChildInputs\(\)[\s\S]*spawnSync\(f\.node,[\s\S]*ANVIL_IX01_EXECUTION_PLAN_SHA256:packet\.childPlanSha256[\s\S]*requireChildInputs\(\)[\s\S]*host\.sources\(\)/);
});

test('J3 runtime serializes a real-target child packet without treating facts or approval IDs as execution authority',()=>{
  const {planJson,planSha256,evidence}=fixture();
  assert.deepEqual(j3FollowupRuntimeProfile,profile);
  const result=prepareJ3FollowupRuntimeHandoff(planJson,planSha256,evidence,{direct,historical,sql,dynamic},now);
  const plan=JSON.parse(result.childPlanJson),owner=JSON.parse(result.ownerMarkerJson);
  assert.equal(Object.keys(plan).length,14);
  assert.equal(Object.keys(owner).length,7);
  assert.equal(plan.cwd,profile.workspace);assert.equal(plan.database,profile.database);assert.equal(plan.artifactRoot,profile.artifactRoot);
  assert.equal(plan.sourceHead,executionHead);assert.equal(owner.sourceHead,executionHead);
  assert.equal(plan.expiresAt,new Date(now+90000).toISOString());
  assert.equal(plan.ownerMarker.path,profile.artifactRoot+'/owner.json');
  assert.equal(plan.ownerMarker.sha256,contentHash(result.ownerMarkerJson));
  assert.equal(plan.migrationPlanHash,contentHash(canonicalJson(plan.migrations)));
  assert.deepEqual(plan.migrations,manifest.map(({id,path,sha256:checksum})=>({id,path,checksum})));
  assert.equal(plan.sourceFiles[0]?.path,childPath);
  assert.equal(result.childPlanSha256,contentHash(result.childPlanJson));
  assert.deepEqual(result.argv,['--test','--test-reporter=tap',childPath]);
  assert.equal(result.executionAuthorized,false);assert.equal(result.liveVerified,false);
});

test('J3 child plan distinguishes the execution launcher from the independently reviewed blob',()=>{
  const {planJson,planSha256,evidence}=fixture();
  const launcher=direct.at(-1)!;
  const executionHash=contentHash('execution launcher');
  const packet=prepareJ3FollowupRuntimeHandoff(planJson,planSha256,evidence,{direct,historical,sql,dynamic},now,executionHash);
  assert.deepEqual(JSON.parse(packet.childPlanJson).sourceFiles,
    direct.map(({path,bytes})=>({path,sha256:path===launcher.path?executionHash:contentHash(bytes)})));
  assert.throws(()=>prepareJ3FollowupRuntimeHandoff(planJson,planSha256,evidence,{
    direct:[...direct.slice(0,-1),{...launcher,bytes:Buffer.from('execution launcher')}],historical,sql,dynamic,
  },now,executionHash),/J3_FOLLOWUP_SOURCE_INVALID/);
});

test('J3 runtime rejects namespace collisions and unbound or uncertain ledger, roles and network facts',()=>{
  const f=fixture();
  const sources={direct,historical,sql,dynamic};
  const prepare=(evidence:unknown=f.evidence,raw=f.planJson,digest=f.planSha256)=>prepareJ3FollowupRuntimeHandoff(raw,digest,evidence,sources,now);
  assert.throws(()=>prepare(f.evidence,f.planJson+'\n',contentHash(f.planJson+'\n')),/J3_RUNTIME_PLAN_INVALID/);
  assert.throws(()=>prepare(f.evidence,f.planJson,'0'.repeat(64)),/J3_RUNTIME_PLAN_INVALID/);
  for(const resources of [{...profile,workspace:'/synthetic-ix01-j3-followup'},{...profile,container:'anvil-ix01-journey-pg-20261104-j3-a1'},
    {...profile,receipt:'/home/daon/.local/share/anvil-v3-qa-receipts/ix01-current-tc01-20261108-a14'}]){
    const raw=canonicalJson({...f.plan,resources});
    assert.throws(()=>prepare(f.evidence,raw,contentHash(raw)),/J3_RUNTIME_PLAN_INVALID/);
  }
  for(const evidence of [{...f.evidence,planSha256:'0'.repeat(64)},{...f.evidence,rolesRevoked:false},{...f.evidence,scram:false},
    {...f.evidence,internal:false},{...f.evidence,endpoints:[]},{...f.evidence,endpoints:[{containerId,host:'172.20.0.3'}]},
    {...f.evidence,expiresAt:now},{...f.evidence,containerId:networkId},{...f.evidence,ledger:f.evidence.ledger.slice(0,105)}]){
    assert.throws(()=>prepare(evidence),/J3_RUNTIME_EVIDENCE_INVALID|IX01_CURRENT_LEDGER_PROJECTION_INVALID/);
  }
});
