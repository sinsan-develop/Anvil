import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {canonicalJson,contentHash} from '../../../contracts/canonical.ts';
import {readCurrentSchemaManifest} from '../../integration/IX01/current-schema-baseline.ts';
import {classifyJ3FollowupDiagnostic,prepareJ3FollowupChildCandidate,verifyJ3FollowupCandidate,verifyJ3FollowupDynamicInputs,verifyJ3FollowupLockPolicy} from '../../../scripts/qa-ix01-j3-followup-candidate.ts';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const head='e87811c9f5e5d6a12effeaa0c863e8c20485eb48';
const childPath='tests/integration/IX01/methodology-design-plan-knowledge-source.test.ts';
const tc01Path='tests/integration/IX01/current-methodology-journey.test.ts';
const fixtureRoot='/synthetic-ix01-j3-followup';
const directPaths=[
  childPath,
  'apps/web/src/features/design-trace/stage-document-draft.ts',
  'contracts/references.ts',
  'tests/integration/IX01/current-schema-baseline.ts',
  'tests/integration/IX01/current-schema-installation.ts',
  'scripts/qa-ix01-current-journey.ts',
];
const gitBlob=(path:string,commit=head)=>execFileSync('git',['cat-file','blob',`${commit}:${path}`],{cwd:root});
const direct=directPaths.map(path=>({path,bytes:gitBlob(path)}));
const child=direct[0]!;
const historical=gitBlob('docs/04_test_reports/AV3/IX01/ACTUAL_JOURNEY_SQL_ALLOWLIST_20261104.tsv');
const sql=readCurrentSchemaManifest(historical).map(({id,path})=>({id,path,bytes:gitBlob(path)}));
const oldChild=gitBlob(childPath,'9e4f142a1fa09afdc51bc806c3968d44ecd40579');
const tc01Child=gitBlob(tc01Path);
const r9Path='scripts/qa-ix01-schema-closure.sh';
const dynamicInputs={
  legacy:{path:r9Path,bytes:gitBlob(r9Path)},
  packageJson:{path:'package.json',bytes:gitBlob('package.json')},
  lock:{path:'package-lock.json',bytes:gitBlob('package-lock.json')},
};
const changed=(bytes:Uint8Array)=>{
  const copy=Buffer.from(bytes);
  copy[0]=copy[0]!^1;
  return copy;
};

const scope={
  sourceHead:head,childPath,cwd:'/synthetic-ix01-j3-followup',uid:1000,host:'172.20.0.2',
  database:'anvil_v3_ix01_j3_followup_synthetic',artifactRoot:'/tmp/anvil-v3-ix01-j3-followup-synthetic/artifacts',
  issuedAt:'2026-11-29T00:00:00.000Z',expiresAt:'2026-11-29T00:01:30.000Z',
};
const now=Date.parse(scope.issuedAt);

test('J3 handoff serializes the exact child plan and owner marker from the ordered Git inputs',()=>{
  const draft=prepareJ3FollowupChildCandidate(scope,direct,historical,sql,now);
  const owner={
    schemaVersion:1,purpose:'IX01_ACTUAL_JOURNEY_OWNER',sourceHead:head,artifactRoot:scope.artifactRoot,
    uid:scope.uid,issuedAt:scope.issuedAt,expiresAt:scope.expiresAt,
  };
  const migrations=readCurrentSchemaManifest(historical).map(({id,path,sha256})=>({id,path,checksum:sha256}));
  const {childPath:_,...childScope}=scope;
  const plan={
    schemaVersion:1,purpose:'IX01_ACTUAL_JOURNEY_EXECUTION_PLAN',...childScope,
    sourceFiles:direct.map(({path,bytes})=>({path,sha256:contentHash(bytes)})),migrations,
    migrationPlanHash:contentHash(canonicalJson(migrations)),
    ownerMarker:{path:scope.artifactRoot+'/owner.json',sha256:contentHash(canonicalJson(owner))},
  };
  assert.equal(Object.keys(plan).length,14);
  assert.equal(Object.keys(owner).length,7);
  assert.deepEqual(draft,{
    kind:'J3_FOLLOWUP_CHILD_SERIALIZATION_ONLY',childPath,
    planJson:canonicalJson(plan),planSha256:contentHash(canonicalJson(plan)),
    ownerMarkerJson:canonicalJson(owner),ownerMarkerSha256:contentHash(canonicalJson(owner)),
    executionAuthorized:false,installationVerified:false,roleRevocationVerified:false,networkIsolationVerified:false,
  });
});

test('J3 handoff rejects cross-profile scope, invalid window and unverified inputs before serialization',()=>{
  for(const other of [
    {...scope,childPath:tc01Path},{...scope,sourceHead:'9e4f142a1fa09afdc51bc806c3968d44ecd40579'},
    {...scope,cwd:'/home/daon/anvil-ix01-journey-20261104-j3-qa'},
    {...scope,artifactRoot:'/tmp/anvil-v3-ix01-current-tc01-20261108-a14/artifacts'},
    {...scope,database:'anvil_v3_ix01_20261104_j3_a1'},{...scope,host:'127.0.0.1'},
    {...scope,host:'172.20.999.2'},{...scope,uid:1001},{...scope,expiresAt:'2026-11-29T00:01:30.001Z'},
    {...scope,executionAuthorized:true},Object.fromEntries(Object.entries(scope).filter(([key])=>key!=='host')),
  ]){
    assert.throws(()=>prepareJ3FollowupChildCandidate(other,direct,historical,sql,now),/J3_FOLLOWUP_CHILD_SCOPE_INVALID/);
  }
  assert.throws(()=>prepareJ3FollowupChildCandidate(scope,direct,historical,sql,Date.parse(scope.expiresAt)),/J3_FOLLOWUP_CHILD_SCOPE_INVALID/);
  for(const files of [direct.slice(1),[{path:childPath,bytes:oldChild},...direct.slice(1)], [child,child,...direct.slice(2)]]){
    assert.throws(()=>prepareJ3FollowupChildCandidate(scope,files,historical,sql,now),/J3_FOLLOWUP_SOURCE_INVALID/);
  }
  for(const files of [sql.slice(0,105),[sql[1]!,sql[0]!,...sql.slice(2)],[sql[0]!,...sql.slice(0,-1)],
    sql.map((row,i)=>i===129?{...row,bytes:changed(row.bytes)}:row)]){
    assert.throws(()=>prepareJ3FollowupChildCandidate(scope,direct,historical,files,now),/IX01_CURRENT_SQL_BASELINE_INVALID/);
  }
});

test('reviewed Git bytes and ordered 130-source baseline bind a source-only candidate',()=>{
  const candidate=verifyJ3FollowupCandidate(direct,historical,sql);
  assert.deepEqual(candidate,{
    sourceHead:head, childPath, childSha256:'fe44cd02b2225c524c2abe16a906171d972d79b25964610105a2a9a6905132d4',
    directSourceCount:6, migrationCount:130, migrationBytes:4004568,
    migrationPathOrderSha256:'44d4e4f1133f03b99c7a86634682d56ff25485bcb014c65483bd691706414a12',
    scope:'REVIEWED_SOURCE_BYTES_ONLY', dependencyClosureVerified:false, executionAuthorized:false,
  });
});

test('old J3, TC01, duplicate, reordered, missing, and same-size modified inputs fail closed',()=>{
  for(const substitute of [{path:childPath,bytes:oldChild},{path:tc01Path,bytes:tc01Child},{path:childPath,bytes:tc01Child}]){
    assert.throws(()=>verifyJ3FollowupCandidate([substitute,...direct.slice(1)],historical,sql),/J3_FOLLOWUP_SOURCE_INVALID/);
  }
  for(const sources of [direct.slice(1),[direct[1]!,...direct.slice(1)],[direct[1]!,child,...direct.slice(2)],
    direct.map((row,i)=>i===1?{...row,bytes:changed(row.bytes)}:row)]){
    assert.throws(()=>verifyJ3FollowupCandidate(sources,historical,sql),/J3_FOLLOWUP_SOURCE_INVALID/);
  }
  assert.throws(()=>verifyJ3FollowupCandidate(direct,changed(historical),sql),/IX01_HISTORICAL_SQL_BASELINE_INVALID/);
  for(const sources of [sql.slice(0,105),[sql[1]!,sql[0]!,...sql.slice(2)],[sql[0]!,...sql.slice(0,-1)],
    sql.map((row,i)=>i===129?{...row,bytes:changed(row.bytes)}:row)]){
    assert.throws(()=>verifyJ3FollowupCandidate(direct,historical,sources),/IX01_CURRENT_SQL_BASELINE_INVALID/);
  }
});

function failedTap(path=`${fixtureRoot}/${childPath}`,line=173,column=3,code='ERR_ASSERTION'){
  return [
    'TAP version 13','not ok 1 - IX01 source fixture','  ---','  duration_ms: 1','  error: PRIVATE_FIXTURE',
    `  code: '${code}'`,'  stack: |-',
    `    TestContext.<anonymous> (file://${path}:${line}:${column})`,'  ...',
    '1..1','# tests 1','# suites 0','# pass 0','# fail 1','# cancelled 0','# skipped 0','# todo 0','# duration_ms 1','',
  ].join('\n');
}

test('a single failed synthetic TAP capture yields only an in-bounds hint tied to the current child',()=>{
  const stdout=failedTap();
  const hint=classifyJ3FollowupDiagnostic(child,{status:1,stdout,stderr:''});
  assert.deepEqual(hint,{kind:'SYNTHETIC_FAILURE_HINT',line:173,column:3,code:'ERR_ASSERTION'});
  assert.doesNotMatch(JSON.stringify(hint),/PRIVATE_FIXTURE|methodology-design/);
  const lastContentLine=child.bytes.toString('utf8').split('\n').findIndex(line=>line.includes('격리 합성 범위'))+1;
  const limit=child.bytes.toString('utf8').split('\n')[lastContentLine-1]!.length+1;
  assert.equal(classifyJ3FollowupDiagnostic(child,{status:1,stdout:failedTap(undefined,lastContentLine,limit)})?.column,limit);
  assert.equal(classifyJ3FollowupDiagnostic(child,{status:1,stdout:failedTap(undefined,lastContentLine,limit+1)}),null);
});

test('unknown, cross-profile and ambiguous captures do not yield a hint',()=>{
  const stdout=failedTap();
  for(const source of [{path:childPath,bytes:changed(child.bytes)},{path:childPath,bytes:oldChild},{path:tc01Path,bytes:tc01Child}]){
    assert.equal(classifyJ3FollowupDiagnostic(source,{status:1,stdout}),null);
  }
  for(const capture of [
    {status:0,stdout},{status:1,stdout,signal:'SIGTERM'},{status:1,stdout,code:'ETIMEDOUT'},
    {status:1,stdout,stderr:'x'.repeat(65536)},
    {status:1,stdout:failedTap(`${fixtureRoot}/${tc01Path}`)},
    {status:1,stdout:failedTap(`/home/daon/anvil-ix01-journey-20261104-j3-qa/${childPath}`)},
    {status:1,stdout:failedTap(undefined,9999)},
    {status:1,stdout:failedTap(undefined,173,3,'UNKNOWN_CODE')},
    {status:1,stdout:stdout.replace('  ...','  ...\nnot ok 2 - second test')},
    {status:1,stdout:stdout.replace('  ...','  code: ERR_ASSERTION\n  ...')},
    {status:1,stdout:stdout.replace('  ...',`    again (file://${fixtureRoot}/${childPath}:173:3)\n  ...`)},
    {status:1,stdout:stdout.replace('  ...',`    another child (file://${fixtureRoot}/${tc01Path}:173:3)\n  ...`)},
    {status:1,stdout:stdout.replace('  ...','')},
    {status:1,stdout:stdout.replace('IX01 source fixture','IX01 source fixture # TODO')},
    {status:1,stdout:stdout.replace('1..1','# SKIP\n1..1')},
    {status:1,stdout:JSON.stringify({purpose:'IX01_CURRENT_TC01_CHILD_FAILURE',handoffHash:'a'.repeat(64)})},
  ]){
    assert.equal(classifyJ3FollowupDiagnostic(child,capture),null);
  }
});

test('reviewed Git dynamic inputs pin original R9, extracted text, package and registry lock separately',()=>{
  assert.deepEqual(verifyJ3FollowupDynamicInputs(dynamicInputs),{
    sourceHead:head,
    legacy:{path:r9Path,bytes:35588,sha256:'b7b730518bf917f0462ee48fbc2569444f50d141d1b28b49c94bec1680daf733'},
    extractedR9:{bytes:33478,sha256:'1ee090f4e5e46c096cec8e5f4e82c35d09c3604893a68367181cc85cdec20f1b'},
    packageJson:{path:'package.json',bytes:976,sha256:'281575a15bdfc1204c4df3390d260117a874d274281320016779c8207a8a345c'},
    lock:{path:'package-lock.json',bytes:76254,sha256:'ca586e2dd02c11c41da55a64aa4f07d3848936fe44dca1897f8586ac4fb0f1d6',registryPackageCount:146},
    scope:'REVIEWED_DYNAMIC_INPUT_BYTES_ONLY',installedDependenciesVerified:false,linuxToolsVerified:false,executionAuthorized:false,
  });
});

test('same-size mutations, historical package and mismatched fixed paths are rejected',()=>{
  for(const key of ['legacy','packageJson','lock'] as const){
    const input=dynamicInputs[key];
    assert.throws(()=>verifyJ3FollowupDynamicInputs({...dynamicInputs,[key]:{...input,bytes:changed(input.bytes)}}),/J3_FOLLOWUP_SOURCE_INVALID/);
  }
  const oldPackage=gitBlob('package.json','9e4f142a1fa09afdc51bc806c3968d44ecd40579');
  assert.throws(()=>verifyJ3FollowupDynamicInputs({...dynamicInputs,packageJson:{path:'package.json',bytes:oldPackage}}),/J3_FOLLOWUP_SOURCE_INVALID/);
  assert.throws(()=>verifyJ3FollowupDynamicInputs({...dynamicInputs,legacy:{...dynamicInputs.legacy,path:'scripts/qa-ix01-actual-journey.sh'}}),/J3_FOLLOWUP_SOURCE_INVALID/);
});

test('lock policy rejects bad version, registry, integrity, links and ambiguous records',()=>{
  const entry={resolved:'https://registry.npmjs.org/example/-/example-1.tgz',integrity:'sha512-YQ=='};
  const lock=(row:unknown,lockfileVersion=3)=>JSON.stringify({lockfileVersion,packages:{'':{},'node_modules/example':row}});
  assert.equal(verifyJ3FollowupLockPolicy(lock(entry)),1);
  for(const raw of [
    lock(entry,2),lock({...entry,resolved:'https://registry.npmjs.org.evil.example/example.tgz'}),
    lock({...entry,resolved:'file:../example'}),lock({...entry,integrity:'sha1-YQ=='}),lock({...entry,integrity:['sha512-YQ==']}),
    lock({...entry,link:true}),lock(null),'{"lockfileVersion":3,"lockfileVersion":3,"packages":{"":{}}}',
    '{"lockfileVersion":3,"packages":{}}',
  ]){
    assert.throws(()=>verifyJ3FollowupLockPolicy(raw),/J3_FOLLOWUP_LOCK_POLICY_INVALID/);
  }
});
