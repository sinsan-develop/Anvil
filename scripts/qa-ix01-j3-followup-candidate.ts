import {createHash} from 'node:crypto';
import {types} from 'node:util';
import {canonicalJson,parseWireJson} from '../contracts/canonical.ts';
import {verifyCurrentSchemaSources} from '../tests/integration/IX01/current-schema-baseline.ts';
// The TC01 CLI is gated by import.meta.main. Only its pure R9 text extraction is used here.
import {currentLegacyModuleSource} from './qa-ix01-current-journey.ts';

const sourceHead='e87811c9f5e5d6a12effeaa0c863e8c20485eb48';
const childPath='tests/integration/IX01/methodology-design-plan-knowledge-source.test.ts';
const childSha256='fe44cd02b2225c524c2abe16a906171d972d79b25964610105a2a9a6905132d4';
const reviewedSources=[
  [childPath,39589,childSha256],
  ['apps/web/src/features/design-trace/stage-document-draft.ts',6017,'39bebdc4f09197a58687a4387f8e563cf7ed08235a14580c83babb86dd8165ee'],
  ['contracts/references.ts',335,'42bfcdd12103c7c7e57b46d64d7b3939266dfe814cd03d579172c95e967bd8a5'],
  ['tests/integration/IX01/current-schema-baseline.ts',9378,'6c574464a72cc64fb9f44476d1da6252a69fef2bce2157e95725a864b32d4f9c'],
  ['tests/integration/IX01/current-schema-installation.ts',8051,'8cfd7df086e5ef1b94027b735b84b4857ff94c11f537ee3138b2698ebff2e1b9'],
  ['scripts/qa-ix01-current-journey.ts',64628,'7edb32eec83874eda1df7be277747cdad2480cccbcc607bacbdf145673ec5e5c'],
] as const;
const migrationPathOrder='44d4e4f1133f03b99c7a86634682d56ff25485bcb014c65483bd691706414a12';
const sha256=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
type SourceBlob={readonly path:string;readonly bytes:Uint8Array};

function checkedSource(source:SourceBlob|undefined,[path,size,hash]:readonly [string,number,string]):Buffer{
  const bytes=source?.bytes;
  if(source?.path!==path||!types.isUint8Array(bytes)||types.isSharedArrayBuffer(bytes.buffer)||bytes.byteLength!==size){
    throw Error('J3_FOLLOWUP_SOURCE_INVALID');
  }
  const snapshot=Buffer.from(bytes);
  if(snapshot.length!==size||sha256(snapshot)!==hash)throw Error('J3_FOLLOWUP_SOURCE_INVALID');
  return snapshot;
}

const r9Record=['scripts/qa-ix01-schema-closure.sh',35588,'b7b730518bf917f0462ee48fbc2569444f50d141d1b28b49c94bec1680daf733'] as const;
const packageRecord=['package.json',976,'281575a15bdfc1204c4df3390d260117a874d274281320016779c8207a8a345c'] as const;
const lockRecord=['package-lock.json',76254,'ca586e2dd02c11c41da55a64aa4f07d3848936fe44dca1897f8586ac4fb0f1d6'] as const;
// Independent fingerprint of the marker-delimited module after removing the auto-main line.
const extractedR9Record=Object.freeze({bytes:33478,sha256:'1ee090f4e5e46c096cec8e5f4e82c35d09c3604893a68367181cc85cdec20f1b'});
const sourceFact=([path,bytes,sha256]:readonly [string,number,string])=>Object.freeze({path,bytes,sha256});
const jsonObject=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value);

/** The existing launchers' lock policy. A matching policy alone does not pin the lock bytes. */
export function verifyJ3FollowupLockPolicy(text:string):number{
  const invalid=()=>Error('J3_FOLLOWUP_LOCK_POLICY_INVALID');
  let lock:unknown;
  try{lock=parseWireJson(text);}catch{throw invalid();}
  if(!jsonObject(lock)||lock.lockfileVersion!==3||!jsonObject(lock.packages)||!Object.hasOwn(lock.packages,''))throw invalid();
  const entries=Object.entries(lock.packages);
  for(const [path,row] of entries){
    if(path==='')continue;
    if(!jsonObject(row)||row.link===true||typeof row.resolved!=='string'||!row.resolved.startsWith('https://registry.npmjs.org/')||
      typeof row.integrity!=='string'||!/^sha(?:256|384|512)-[A-Za-z0-9+/=]+$/.test(row.integrity))throw invalid();
  }
  return entries.length-1;
}

/** Checks the inputs outside the static import walk without evaluating R9 or resolving installed packages. */
export function verifyJ3FollowupDynamicInputs(input:{readonly legacy:SourceBlob;readonly packageJson:SourceBlob;readonly lock:SourceBlob}){
  const legacy=checkedSource(input.legacy,r9Record);
  checkedSource(input.packageJson,packageRecord);
  const lock=checkedSource(input.lock,lockRecord);
  const extracted=currentLegacyModuleSource(legacy,r9Record[2]);
  if(Buffer.byteLength(extracted)!==extractedR9Record.bytes||sha256(extracted)!==extractedR9Record.sha256){
    throw Error('J3_FOLLOWUP_R9_EXTRACTION_INVALID');
  }
  const registryPackageCount=verifyJ3FollowupLockPolicy(lock.toString('utf8'));
  return Object.freeze({
    sourceHead,legacy:sourceFact(r9Record),extractedR9:extractedR9Record,packageJson:sourceFact(packageRecord),
    lock:Object.freeze({...sourceFact(lockRecord),registryPackageCount}),scope:'REVIEWED_DYNAMIC_INPUT_BYTES_ONLY' as const,
    installedDependenciesVerified:false as const,linuxToolsVerified:false as const,executionAuthorized:false as const,
  });
}

function verifiedJ3FollowupSources(directSources:readonly SourceBlob[],historicalTsv:unknown,orderedSql:unknown){
  if(!Array.isArray(directSources)||directSources.length!==reviewedSources.length)throw Error('J3_FOLLOWUP_SOURCE_INVALID');
  // Each position admits exactly one distinct literal path.
  for(const [index,expected] of reviewedSources.entries())checkedSource(directSources[index],expected);
  const migrations=verifyCurrentSchemaSources(historicalTsv,orderedSql);
  const migrationBytes=migrations.reduce((total,row)=>total+row.bytes,0);
  const migrationPathOrderSha256=sha256(JSON.stringify(migrations.map(row=>row.path)));
  if(migrations.length!==130||migrationBytes!==4004568||migrationPathOrderSha256!==migrationPathOrder){
    throw Error('J3_FOLLOWUP_MIGRATION_ORDER_INVALID');
  }
  return {migrations,migrationBytes,migrationPathOrderSha256};
}

/** Checks the six reviewed Git blobs and original migration bytes, not dependency closure or installation. */
export function verifyJ3FollowupCandidate(directSources:readonly SourceBlob[],historicalTsv:unknown,orderedSql:unknown){
  const {migrations,migrationBytes,migrationPathOrderSha256}=verifiedJ3FollowupSources(directSources,historicalTsv,orderedSql);
  return Object.freeze({
    sourceHead,childPath,childSha256,directSourceCount:reviewedSources.length,migrationCount:migrations.length,
    migrationBytes,migrationPathOrderSha256,scope:'REVIEWED_SOURCE_BYTES_ONLY' as const,
    dependencyClosureVerified:false as const,executionAuthorized:false as const,
  });
}

const fixtureChild=`file:///synthetic-ix01-j3-followup/${childPath}`;
const syntheticCwd='/synthetic-ix01-j3-followup';
const syntheticDatabase='anvil_v3_ix01_j3_followup_synthetic';
const syntheticArtifact='/tmp/anvil-v3-ix01-j3-followup-synthetic/artifacts';
const childScopeKeys=['sourceHead','childPath','cwd','uid','host','database','artifactRoot','issuedAt','expiresAt'] as const;

/** Serializes the J3 child contract in a synthetic namespace. Creates no owner marker, process or authority. */
export function prepareJ3FollowupChildCandidate(scope:unknown,directSources:readonly SourceBlob[],historicalTsv:unknown,orderedSql:unknown,observedAt:number){
  const invalid='J3_FOLLOWUP_CHILD_SCOPE_INVALID';
  if(!jsonObject(scope)||types.isProxy(scope)||Reflect.ownKeys(scope).length!==childScopeKeys.length)throw Error(invalid);
  const values=Object.fromEntries(childScopeKeys.map(key=>{
    const field=Object.getOwnPropertyDescriptor(scope,key);
    if(!field?.enumerable||!Object.hasOwn(field,'value'))throw Error(invalid);
    return [key,field.value];
  }));
  const {host,issuedAt,expiresAt}=values;
  if(values.sourceHead!==sourceHead||values.childPath!==childPath||values.cwd!==syntheticCwd||values.uid!==1000||
    values.database!==syntheticDatabase||values.artifactRoot!==syntheticArtifact||
    typeof host!=='string'||!/^172\.(1[6-9]|2[0-9]|3[01])\.(?:0|[1-9][0-9]{0,2})\.(?:0|[1-9][0-9]{0,2})$/.test(host)||
    host.split('.').some(octet=>Number(octet)>255)||typeof issuedAt!=='string'||typeof expiresAt!=='string')throw Error(invalid);
  const issued=Date.parse(issuedAt),expires=Date.parse(expiresAt);
  if(!Number.isFinite(issued)||!Number.isFinite(expires)||new Date(issued).toISOString()!==issuedAt||
    new Date(expires).toISOString()!==expiresAt||!Number.isSafeInteger(observedAt)||observedAt<issued||
    observedAt>=expires||expires-issued>90000)throw Error(invalid);

  const verified=verifiedJ3FollowupSources(directSources,historicalTsv,orderedSql);
  const migrations=verified.migrations.map(({id,path,sha256:checksum})=>({id,path,checksum}));
  const sourceFiles=reviewedSources.map(([path,,sha256])=>({path,sha256}));
  const ownerMarkerJson=canonicalJson({
    schemaVersion:1,purpose:'IX01_ACTUAL_JOURNEY_OWNER',sourceHead,artifactRoot:syntheticArtifact,uid:1000,issuedAt,expiresAt,
  });
  const ownerMarkerSha256=sha256(ownerMarkerJson);
  const planJson=canonicalJson({
    schemaVersion:1,purpose:'IX01_ACTUAL_JOURNEY_EXECUTION_PLAN',sourceHead,cwd:syntheticCwd,uid:1000,host,
    database:syntheticDatabase,artifactRoot:syntheticArtifact,issuedAt,expiresAt,sourceFiles,migrations,
    migrationPlanHash:sha256(canonicalJson(migrations)),
    ownerMarker:{path:syntheticArtifact+'/owner.json',sha256:ownerMarkerSha256},
  });
  return Object.freeze({
    kind:'J3_FOLLOWUP_CHILD_SERIALIZATION_ONLY' as const,childPath,planJson,planSha256:sha256(planJson),ownerMarkerJson,ownerMarkerSha256,
    executionAuthorized:false as const,installationVerified:false as const,roleRevocationVerified:false as const,networkIsolationVerified:false as const,
  });
}

const failureTotals=['1..1','# tests 1','# suites 0','# pass 0','# fail 1','# cancelled 0','# skipped 0','# todo 0'];
const errorCodes=new Set(['ERR_ASSERTION','23505','23503','23502','23514','42501','42601','42883','42P01','42703','22P02','40001','40P01','57014']);
type Capture={readonly status?:unknown;readonly signal?:unknown;readonly code?:unknown;readonly stdout?:unknown;readonly stderr?:unknown};

/** Synthetic-only subset of historical J3 TAP diagnostics; the fixture URI is not an execution checkout. */
export function classifyJ3FollowupDiagnostic(child:SourceBlob,capture:Capture){
  const {status,signal,code:transportError,stdout,stderr}=capture;
  if(typeof status!=='number'||!Number.isInteger(status)||status<1||status>255||signal!=null||transportError!=null||
    typeof stdout!=='string'||(stderr!==undefined&&typeof stderr!=='string')||
    Buffer.byteLength(stdout)+Buffer.byteLength(stderr??'')>65536||/[\x1b\r]|Bail out!/.test(stdout))return null;
  let source:Buffer;
  try{source=checkedSource(child,reviewedSources[0]);}catch{return null;}
  const lines=stdout.split('\n');
  const testResult=lines[1]??'';
  if(lines.pop()!==''||lines[0]!=='TAP version 13'||!/^not ok 1(?: - .+)?$/.test(testResult)||
    /#\s*(?:SKIP|TODO)\b/i.test(testResult)||lines[2]!=='  ---')return null;
  const end=lines.indexOf('  ...',3);
  const duration=lines.at(-1)?.match(/^# duration_ms ([0-9]+(?:\.[0-9]+)?)$/);
  if(end<0||!duration||!Number.isFinite(Number(duration[1]))||lines.length!==end+failureTotals.length+2||
    !failureTotals.every((value,index)=>lines[end+1+index]===value))return null;
  const diagnostic=lines.slice(3,end);
  if(!diagnostic.every(line=>line.startsWith('  ')))return null;
  const codes=diagnostic.filter(line=>line.startsWith('  code:'));
  const codeMatch=codes[0]?.match(/^  code: (?:'([A-Z0-9_]+)'|"([A-Z0-9_]+)"|([A-Z0-9_]+))$/);
  const code=codeMatch?.[1]??codeMatch?.[2]??codeMatch?.[3];
  if(codes.length!==1||!code||!errorCodes.has(code))return null;
  const stack=diagnostic.findIndex(line=>/^  stack: \|-?$/.test(line));
  if(stack<0||diagnostic.filter(line=>line.startsWith('  stack:')).length!==1)return null;
  const frames=[];
  for(const row of diagnostic.slice(stack+1)){
    if(!row.startsWith('    '))break;
    const frame=row.match(/^ {4,}.+\((file:\/\/[^()]+):([1-9][0-9]{0,15}):([1-9][0-9]{0,15})\)$/);
    if(frame?.[1]?.endsWith('/'+childPath)||frame?.[1]?.endsWith('/current-methodology-journey.test.ts'))frames.push(frame);
  }
  const frame=frames[0];
  if(frames.length!==1||frame?.[1]!==fixtureChild)return null;
  const line=Number(frame[2]),column=Number(frame[3]);
  const sourceLine=source.toString('utf8').split('\n')[line-1];
  if(!Number.isSafeInteger(line)||!Number.isSafeInteger(column)||sourceLine===undefined||column>sourceLine.length+1)return null;
  return Object.freeze({kind:'SYNTHETIC_FAILURE_HINT' as const,line,column,code});
}
