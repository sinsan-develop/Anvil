import {execFileSync,spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {constants,lstatSync,realpathSync,readSync,readdirSync,mkdirSync,openSync,fstatSync,writeFileSync,fsyncSync,closeSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {types} from 'node:util';
import {canonicalJson,contentHash,parseWireJson} from '../contracts/canonical.ts';
import {readCurrentSchemaManifest,verifyCurrentSchemaSources,type SchemaMigrationBaseline} from '../tests/integration/IX01/current-schema-baseline.ts';
import {installCurrentSchema,verifyCurrentSchemaExecutionDelivery,type CurrentSchemaInstallationPorts,type CurrentSchemaInstallationResult} from '../tests/integration/IX01/current-schema-installation.ts';

export const currentProfile=Object.freeze({
 source:'/home/daon/anvil-ix01-current-tc01-20261108-a14-qa',
 receipt:'/home/daon/.local/share/anvil-v3-qa-receipts/ix01-current-tc01-20261108-a14',
 artifact:'/tmp/anvil-v3-ix01-current-tc01-20261108-a14',
 container:'anvil-ix01-current-tc01-pg-20261108-a14',network:'anvil-ix01-current-tc01-net-20261108-a14',
 database:'anvil_v3_ix01_current_tc01_20261108_a14',owner:'IX01_CURRENT_TC01_20261108_A14',
 uid:1000,daemon:'e3349f1d-dbfc-478a-96d9-295bf6c6839e',image:'sha256:594290e91b09c09728ed945ff89db65cd0fafff251f7c03c3d99c00ae5d9442f',
 node:'/opt/node-v24.22.1-linux-x64/bin/node',nodeHash:'e32e2d16081cf644f88392934288086e7662529d0d43277c34f7aad2207cfafb',
 npm:'/opt/node-v24.22.1-linux-x64/lib/node_modules/npm/bin/npm-cli.js',npmHash:'8e5f6f3429f8cdbe693cdc29904e9d5a7b127a494bd15c804bd54c7403bfcbe7',
 npmPackage:'/opt/node-v24.22.1-linux-x64/lib/node_modules/npm/package.json',npmPackageHash:'f6478d5600180a23f73e4217610c7709a71cedb4ae13f6c3e15ecb457f5d4fd6',
 npmVersion:'11.19.1',git:'/usr/bin/git',docker:'/usr/bin/docker',socket:'unix:///var/run/docker.sock',
 legacyHash:'b7b730518bf917f0462ee48fbc2569444f50d141d1b28b49c94bec1680daf733',
 manifest:'docs/04_test_reports/AV3/IX01/ACTUAL_JOURNEY_SQL_ALLOWLIST_20261104.tsv',
 launcher:'scripts/qa-ix01-current-journey.ts',child:'tests/integration/IX01/current-methodology-journey.test.ts',legacy:'scripts/qa-ix01-schema-closure.sh',
 forms:'docs/design/공식산출물_양식정의.md',standard:'docs/design/문서작성_공통기준.md',methods:'docs/design/기본방법론_상세검토안.md',
});
const f=currentProfile;
const requiredSources=Object.freeze([f.launcher,f.child,f.legacy,f.manifest,f.forms,f.standard,f.methods,'package.json','package-lock.json',
 'tests/integration/IX01/current-schema-baseline.ts','tests/integration/IX01/current-schema-installation.ts',
 'tests/integration/IX01/methodology-copy-application-scenario.ts','tests/integration/IX01/journey-context-lifecycle.ts',
 'tests/integration/FN12/result-qa-fence.ts']);
const hex=(v:unknown,size:number):v is string=>typeof v==='string'&&v.length===size&&/^[0-9a-f]+$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const exact=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(key=>Object.hasOwn(v,key));
const fail=(code:string):never=>{throw Error(code);};
const nowBound=1_800_000,pgBound=600_000;
/** 기한에는 이 실행기가 시작한 로컬 직접 자식만 종료한다. 원격 작업의 정착을 증명하지 않는다. */
export function currentLocalTimeoutOptions(timeout:number){
 if(!Number.isSafeInteger(timeout)||timeout<1)fail('IX01_CURRENT_DEADLINE');
 return {timeout,killSignal:'SIGKILL'} as const;
}
type SourceFact={path:string;sha256:string};
export interface CurrentPlan{schemaVersion:1;purpose:'IX01_CURRENT_TC01';profile:string;sourceHead:string;issuedAt:number;expiresAt:number;gitHash:string;dockerHash:string;sourceFiles:SourceFact[]}
export interface CurrentAuthorization{readonly plan:CurrentPlan;readonly planHash:string;readonly approvalHash:string;readonly approvalId:string}
type RuntimePlan=Readonly<Pick<CurrentPlan,'sourceHead'|'expiresAt'|'gitHash'|'dockerHash'>&{sourceFiles:readonly Readonly<SourceFact>[]}>;
type RuntimeProfile={readonly [K in keyof typeof currentProfile]:typeof currentProfile[K] extends string?string:number};
export interface CurrentInput{planRaw:string;planHash:string;approvalRaw:string;approvalHash:string}
type SqlInput={id:string;path:string;bytes:Uint8Array};
interface Prepared{historical:Uint8Array;sql:SqlInput[]}
interface Isolation{containerId:string;networkId:string;host:string}
interface CurrentHandoff extends Isolation{
 schemaVersion:1;purpose:'IX01_CURRENT_TC01_CHILD';profile:string;planHash:string;approvalHash:string;sourceHead:string;expiresAt:number;ledgerHash:string;
}
export interface CurrentPorts{
 now():number;assertCurrent():void;
 preflight(auth:CurrentAuthorization):Promise<Prepared>;
 claim(auth:CurrentAuthorization):Promise<'CLAIMED'|'DUPLICATE'>;
 prepareRuntime():Promise<void>;
 start():Promise<string>;
 schema:CurrentSchemaInstallationPorts;
 secure():Promise<void>;
 connect(containerId:string):Promise<Isolation&{expiresAt:number}>;
 child(handoff:Readonly<CurrentHandoff>):Promise<unknown>;
 cleanup(handoff:Readonly<CurrentHandoff>):Promise<void>;
 record(result:CurrentResult):Promise<void>;
}
type Stage='PREFLIGHT'|'CLAIM'|'RUNTIME'|'START'|'INSTALL'|'SECURE'|'NETWORK'|'CHILD'|'CLEANUP'|'RECORD';
export interface CurrentResult{
 readonly status:'REJECTED'|'UNKNOWN'|'CLEANED';readonly stage:Stage;readonly code:string;
 readonly planHash:string|null;readonly containerId:string|null;readonly networkId:string|null;
 readonly schema:CurrentSchemaInstallationResult|null;
 readonly ddlFailure?:Readonly<CurrentDdlDiagnostic>;
 readonly evidence:'RETAINED_WHEN_CREATED';
}

function rawJson(raw:string,hash:string,max=32768):unknown{
 if(typeof raw!=='string'||Buffer.byteLength(raw)>max||!hex(hash,64)||contentHash(raw)!==hash)fail('IX01_CURRENT_HASH_INVALID');
 try{return parseWireJson(raw);}catch{return fail('IX01_CURRENT_JSON_INVALID');}
}
function requireTime(start:unknown,end:unknown,at:number){
 if(typeof start!=='number'||typeof end!=='number'||![start,end,at].every(Number.isSafeInteger)||start>at||end<=at||end-start>nowBound)fail('IX01_CURRENT_DEADLINE');
}
export function readCurrentAuthorization(input:CurrentInput,at:number):CurrentAuthorization{
 const p=rawJson(input.planRaw,input.planHash),a=rawJson(input.approvalRaw,input.approvalHash);
 if(!exact(p,['schemaVersion','purpose','profile','sourceHead','issuedAt','expiresAt','gitHash','dockerHash','sourceFiles'])
  ||p.schemaVersion!==1||p.purpose!=='IX01_CURRENT_TC01'||p.profile!==f.owner||!hex(p.sourceHead,40)||!hex(p.gitHash,64)||!hex(p.dockerHash,64)
  ||!Array.isArray(p.sourceFiles)||p.sourceFiles.length!==requiredSources.length
  ||p.sourceFiles.some((row,index)=>!exact(row,['path','sha256'])||row.path!==requiredSources[index]||!hex(row.sha256,64)||row.path===f.legacy&&row.sha256!==f.legacyHash))return fail('IX01_CURRENT_PLAN_INVALID');
 requireTime(p.issuedAt,p.expiresAt,at);
 if(!exact(a,['schemaVersion','purpose','profile','decision','approvalId','planHash','sourceHead','issuedAt','expiresAt'])
  ||a.schemaVersion!==1||a.purpose!=='IX01_CURRENT_TC01_RUN_APPROVAL'||a.profile!==f.owner||a.decision!=='ALLOW_ONE_RUN'||!uuid(a.approvalId)
  ||a.planHash!==input.planHash||a.sourceHead!==p.sourceHead||a.issuedAt!==p.issuedAt||a.expiresAt!==p.expiresAt)return fail('IX01_CURRENT_APPROVAL_REQUIRED');
 const plan=p as unknown as CurrentPlan;
 for(const row of plan.sourceFiles)Object.freeze(row);
 Object.freeze(plan.sourceFiles);
 return Object.freeze({plan:Object.freeze(plan),planHash:input.planHash,approvalHash:input.approvalHash,approvalId:a.approvalId});
}
export const currentRequiredSources=requiredSources;
const address=(v:unknown):v is string=>typeof v==='string'&&/^172\.(1[6-9]|2\d|3[01])\.(?:0|[1-9]\d{0,2})\.(?:[1-9]\d{0,2})$/.test(v)&&v.split('.').every(n=>Number(n)<=254);
export function currentLedgerHash(historical:Uint8Array){
 return contentHash(canonicalJson(readCurrentSchemaManifest(historical).map(({id,sha256})=>({id,checksum:sha256}))));
}
export function verifyCurrentHandoff(raw:string,digest:string,auth:CurrentAuthorization,historical:Uint8Array,at:number):Readonly<CurrentHandoff>{
 const h=rawJson(raw,digest,4096);
 if(!exact(h,['schemaVersion','purpose','profile','planHash','approvalHash','sourceHead','expiresAt','ledgerHash','containerId','networkId','host'])
  ||h.schemaVersion!==1||h.purpose!=='IX01_CURRENT_TC01_CHILD'||h.profile!==f.owner||h.planHash!==auth.planHash||h.approvalHash!==auth.approvalHash||h.sourceHead!==auth.plan.sourceHead
  ||typeof h.expiresAt!=='number'||!Number.isSafeInteger(h.expiresAt)||h.expiresAt<=at||h.expiresAt>auth.plan.expiresAt||h.expiresAt-at>pgBound
  ||h.ledgerHash!==currentLedgerHash(historical)||!hex(h.containerId,64)||!hex(h.networkId,64)||h.containerId===h.networkId||!address(h.host))return fail('IX01_CURRENT_HANDOFF_INVALID');
 return Object.freeze(h as unknown as CurrentHandoff);
}
export function verifyCurrentChildOutcome(value:unknown,handoffHash:string):boolean{
 if(!exact(value,['status','signal','stdout','stderr','result'])||value.status!==0||value.signal!==null||typeof value.stdout!=='string'||value.stderr!=='')return false;
 const {stdout}=value;
 return Buffer.byteLength(stdout)<=8192&&/^TAP version 13\r?\n/.test(stdout)&&!/\bnot ok\b|Bail out!|# SKIP|# TODO|\x1b/.test(stdout)
  &&[ /^1\.\.1\r?$/gm,/^ok 1 - IX01 TC01 현재 격리 저장 여정\r?$/gm,/^# tests 1\r?$/gm,/^# pass 1\r?$/gm,/^# fail 0\r?$/gm,/^# cancelled 0\r?$/gm,/^# skipped 0\r?$/gm,/^# todo 0\r?$/gm].every(pattern=>[...stdout.matchAll(pattern)].length===1)
  &&[...stdout.matchAll(/^ok [0-9]+(?: |$)/gm)].length===1
  &&exact(value.result,['schemaVersion','purpose','handoffHash','ledgerCount','status'])&&value.result.schemaVersion===1
  &&value.result.purpose==='IX01_CURRENT_TC01_CHILD_RESULT'&&value.result.handoffHash===handoffHash&&value.result.ledgerCount===130&&value.result.status==='PASSED';
}
const runtimeSteps=['DIRECTORIES','CONFIG','TOOLS','LOCK','VERSION','PREINSTALL','INSTALL','POSTINSTALL'] as const;
const stepFailures=new WeakMap<object,{stage:'RUNTIME'|'START'|'NETWORK'|'CHILD';code:string}>();
function stoppedStep(stage:'RUNTIME'|'START'|'NETWORK'|'CHILD',step:string):never{
 const failure=Object.freeze(Object.create(null)) as object;
 stepFailures.set(failure,{stage,code:'STOPPED_'+stage+'_'+step});throw failure;
}
function stepFailureCode(stage:'RUNTIME'|'START'|'NETWORK'|'CHILD',error:unknown):string{
 const failure=error!==null&&(typeof error==='object'||typeof error==='function')?stepFailures.get(error):undefined;
 return failure?.stage===stage?failure.code:'STOPPED_'+stage;
}
// npm ci의 동기 자식 호출에만 적용한다. 기존보다 느슨한 mask로 바꾸지 않는다.
export function withCurrentNpmUmask(work:()=>string,mask:(value?:number)=>number=process.umask):string{
 const original=mask();
 if(!Number.isInteger(original)||original<0||original>0o777)fail('IX01_CURRENT_NPM_UMASK');
 try{mask(original|0o077);return work();}finally{mask(original);}
}
// 원 예외는 보관하거나 직렬화하지 않는다. 이 모듈이 발급한 고정 단계만 결과에 사용한다.
export function runCurrentRuntimeSteps(steps:Record<typeof runtimeSteps[number],()=>void>):void{
 for(const step of runtimeSteps){
  try{steps[step]();}catch{stoppedStep('RUNTIME',step);}
 }
}
export function currentRuntimeFailureCode(error:unknown):string{
 return stepFailureCode('RUNTIME',error);
}
const networkSteps=['PRECHECK','CREATE','CREATE_VERIFY','NONE_VERIFY','DISCONNECT','DETACHED_VERIFY','CONNECT','ATTACHED_VERIFY'] as const;
export function runCurrentNetworkSteps(steps:Record<typeof networkSteps[number],()=>void>):void{
 for(const step of networkSteps){
  try{steps[step]();}catch(error){
   const issued=error!==null&&(typeof error==='object'||typeof error==='function')?stepFailures.get(error):undefined;
   if(step==='ATTACHED_VERIFY'&&issued?.stage==='NETWORK'&&issued.code.startsWith('STOPPED_NETWORK_ATTACHED_VERIFY_'))throw error;
   stoppedStep('NETWORK',step);
  }
 }
}

type StartSyncStep='IMAGE_COLLISION'|'CREATE'|'CREATE_INSPECT'|'START'|'START_INSPECT'|'BOOTSTRAP_ROLES';
export async function runCurrentStartSteps(steps:Record<StartSyncStep,()=>void>&{READINESS():Promise<void>}):Promise<void>{
 let step:StartSyncStep|'READINESS'='IMAGE_COLLISION';
 try{
  steps.IMAGE_COLLISION();
  step='CREATE';steps.CREATE();
  step='CREATE_INSPECT';steps.CREATE_INSPECT();
  step='START';steps.START();
  step='START_INSPECT';steps.START_INSPECT();
  step='READINESS';await steps.READINESS();
  step='BOOTSTRAP_ROLES';steps.BOOTSTRAP_ROLES();
 }catch{stoppedStep('START',step);}
}

const tc01Requests=['TC01_BUILTIN','TC01_COPY','TC01_READ_V1','TC01_REVIEW_V1','TC01_REVISE_V2','TC01_READ_V2','TC01_REVIEW_V2',
 'TC01_REJECT_V1_REVIEW','TC01_AFTER_REJECT_V2','TC01_CONFIRM_V2','TC01_CONFIRMED_V2','TC01_CREATE_DRAFT','TC01_READ_DRAFT',
 'TC01_CREATE_PROJECT','TC01_READ_APPLICATION','TC01_REVISE_V3','TC01_READ_V3','TC01_READ_HISTORICAL_V2','TC01_READ_HISTORICAL_V1','TC01_REREAD_APPLICATION'] as const;
export type CurrentTc01RequestStage=typeof tc01Requests[number];
const tc01CopyChecks=['CURRENT','HTTP','SIZE','JSON','SHAPE','REF','RECEIPT','IDENTITY','HASH'] as const;
export type CurrentTc01CopyCheck=typeof tc01CopyChecks[number];
export type CurrentTc01DiagnosticStage=`${CurrentTc01RequestStage}_${'REQUEST'|'VERIFY'}`|`TC01_COPY_VERIFY_${CurrentTc01CopyCheck}`;
const childFailureStages=['HANDOFF','DATABASE','LEDGER','CATALOG','LOGIN','APP_LOAD','APP_BUILD','TC01','CLOSE','RESULT',
 ...tc01Requests.flatMap(stage=>[`${stage}_REQUEST`,`${stage}_VERIFY`] as const),...tc01CopyChecks.map(check=>`TC01_COPY_VERIFY_${check}` as const)] as const;
const childFailureStage=(value:unknown):value is typeof childFailureStages[number]=>typeof value==='string'&&childFailureStages.some(stage=>stage===value);
// 원 인계 검산 뒤의 자식만 실제 파일 writer에 연결한다. 진단 실패는 원 실패를 바꾸지 않는다.
export function recordCurrentChildFailure(stage:unknown,handoffHash:string,ports:{fresh():void;write(raw:string):void}):void{
 try{
  if(!childFailureStage(stage)||!hex(handoffHash,64))return;
  ports.fresh();ports.write(canonicalJson({schemaVersion:1,purpose:'IX01_CURRENT_TC01_CHILD_FAILURE',handoffHash,stage}));ports.fresh();
 }catch{/* 부재/불명은 부모의 원 EXIT_STATUS를 유지한다. */}
}
interface ChildFailureRead{handoffHash:string;fresh():void;read():string}
function readChildFailure(diagnostic:ChildFailureRead|undefined,now:()=>number,expiresAt:number):string|null{
 if(!diagnostic)return null;
 try{
  if(!hex(diagnostic.handoffHash,64)||now()>=expiresAt)return null;
  diagnostic.fresh();const raw=diagnostic.read();
  if(typeof raw!=='string'||Buffer.byteLength(raw)>4096)return null;
  const row=parseWireJson(raw);
  if(!exact(row,['schemaVersion','purpose','handoffHash','stage'])||row.schemaVersion!==1||row.purpose!=='IX01_CURRENT_TC01_CHILD_FAILURE'
   ||row.handoffHash!==diagnostic.handoffHash||!childFailureStage(row.stage))return null;
  diagnostic.fresh();if(now()>=expiresAt)return null;
  return row.stage;
 }catch{return null;}
}
const childExitCodes=new Set(['STOPPED_CHILD_EXIT_SPAWN_ERROR','STOPPED_CHILD_EXIT_STATUS','STOPPED_CHILD_EXIT_SIGNAL','STOPPED_CHILD_EXIT_DEADLINE',
 ...childFailureStages.map(stage=>'STOPPED_CHILD_EXIT_STATUS_'+stage)]);
export function verifyCurrentChildExit(child:Pick<ReturnType<typeof spawnSync>,'error'|'status'|'signal'>,now:()=>number,expiresAt:number,diagnostic?:ChildFailureRead):void{
 if(child.error)stoppedStep('CHILD','EXIT_SPAWN_ERROR');
 // 기존 status 거절 경계에서 signal 동반 여부만 고정 분류한다. 원 오류/신호 값은 보관하지 않는다.
 if(child.status!==0){
  if(child.signal)stoppedStep('CHILD','EXIT_SIGNAL');
  const stage=readChildFailure(diagnostic,now,expiresAt);
  stoppedStep('CHILD',stage?'EXIT_STATUS_'+stage:'EXIT_STATUS');
 }
 if(child.signal)stoppedStep('CHILD','EXIT_SIGNAL');
 if(now()>=expiresAt)stoppedStep('CHILD','EXIT_DEADLINE');
}
const childSteps=['ATTACHED_HOST','CURRENT','ARTIFACT','HANDOFF','OWNER','SOURCES','SPAWN','CURRENT_AFTER_SPAWN','EXIT'] as const;
export function runCurrentChildSteps<T>(steps:Record<typeof childSteps[number],()=>void>&{RESULT_READ():T}):T{
 for(const step of childSteps){
  try{steps[step]();}catch(error){
   if(step==='EXIT'&&childExitCodes.has(stepFailureCode('CHILD',error)))throw error;
   stoppedStep('CHILD',step);
  }
 }
 try{return steps.RESULT_READ();}catch{stoppedStep('CHILD','RESULT_READ');}
}

interface CurrentDdlDiagnostic{
 readonly sqlState:string;
 readonly diagnostic:Readonly<{kind:'RELATION'|'FUNCTION'|'COLUMN';identifier:string}>|null;
 readonly statementEndLine:number|null;
}
const ddlFailures=new WeakMap<object,Readonly<CurrentDdlDiagnostic>|null>();
// 원 R9 parser가 확정한 DdlFailure만 전달한다. 원 예외·메시지·SQL은 보관하지 않는다.
export function runCurrentDdlInstall(work:()=>void,legacy:Pick<LegacyR9,'parsePsqlFailure'|'DdlFailure'>):'SETTLED'|'UNKNOWN'{
 try{work();return 'SETTLED';}catch(error){
  let parsed:unknown;
  try{parsed=legacy.parsePsqlFailure(error);}catch{return 'UNKNOWN';}
  if(!parsed||typeof parsed!=='object'||types.isProxy(parsed)||!(parsed instanceof legacy.DdlFailure))return 'UNKNOWN';
  const data=(value:unknown,key:string):unknown=>{
   if(!value||typeof value!=='object'||types.isProxy(value))return undefined;
   const d=Object.getOwnPropertyDescriptor(value,key);return d&&Object.hasOwn(d,'value')?d.value:undefined;
  };
  const sqlState=data(parsed,'sqlState'),line=data(parsed,'statementEndLine'),raw=data(parsed,'diagnostic');
  let details:Readonly<CurrentDdlDiagnostic>|null=null;
  if(typeof sqlState==='string'&&/^[A-Z0-9]{5}$/.test(sqlState)){
   const kind=data(raw,'kind'),identifier=data(raw,'identifier');
   const expected=sqlState==='42P01'?'RELATION':sqlState==='42883'?'FUNCTION':sqlState==='42703'?'COLUMN':null;
   const pattern=kind==='COLUMN'?/^[a-z_][a-z0-9_]{0,62}$/:/^(?:anvil\.|pg_catalog\.)?[a-z_][a-z0-9_]{0,62}$/;
   const diagnostic=expected!==null&&kind===expected&&typeof identifier==='string'&&pattern.test(identifier)
    ?Object.freeze({kind:expected,identifier}):null;
   details=Object.freeze({sqlState,diagnostic,statementEndLine:typeof line==='number'&&Number.isSafeInteger(line)&&line>0?line:null});
  }
  const failure=Object.freeze(Object.create(null)) as object;ddlFailures.set(failure,details);throw failure;
 }
}
function currentDdlFailure(error:unknown):{diagnostic:Readonly<CurrentDdlDiagnostic>|null}|null{
 if(!error||(typeof error!=='object'&&typeof error!=='function')||!ddlFailures.has(error))return null;
 return {diagnostic:ddlFailures.get(error)!};
}

export async function runCurrentJourney(input:CurrentInput,ports:CurrentPorts):Promise<CurrentResult>{
 let auth:CurrentAuthorization|null=null,stage:Stage='PREFLIGHT',containerId:string|null=null,networkId:string|null=null,schema:CurrentSchemaInstallationResult|null=null,claimed=false,claimStarted=false;
 let ddlFailure:Readonly<CurrentDdlDiagnostic>|null=null;
 const result=(status:CurrentResult['status'],code:string):CurrentResult=>Object.freeze({status,stage,code,planHash:auth?.planHash??null,containerId,networkId,schema,evidence:'RETAINED_WHEN_CREATED',...(stage==='INSTALL'&&code==='DDL_REJECTED'&&ddlFailure?{ddlFailure}:{})});
 try{auth=readCurrentAuthorization(input,ports.now());}catch{return result('REJECTED','APPROVAL_OR_PLAN_INVALID');}
 const deadline=auth.plan.expiresAt;
 let observedAt=auth.plan.issuedAt;
 const fresh=()=>{const at=ports.now();if(!Number.isSafeInteger(at)||at<observedAt||at>=deadline)fail('IX01_CURRENT_DEADLINE');observedAt=at;ports.assertCurrent();};
 const call=async <T>(work:()=>Promise<T>)=>{fresh();const value=await work();fresh();return value;};
 try{
  const {historical,sql}=await call(()=>ports.preflight(auth!));
  verifyCurrentSchemaSources(historical,sql);
  const tsv=new Uint8Array(historical),sources=sql.map(row=>({id:row.id,path:row.path,bytes:new Uint8Array(row.bytes)}));
  stage='CLAIM';fresh();claimStarted=true;
  const claim=await ports.claim(auth);
  if(claim==='DUPLICATE'){claimStarted=false;return result('REJECTED','ALREADY_CLAIMED');}
  if(claim!=='CLAIMED')fail('IX01_CURRENT_CLAIM_UNKNOWN');
  claimed=true;fresh();
  stage='RUNTIME';await call(()=>ports.prepareRuntime());
  stage='START';const started=await call(()=>ports.start());if(!hex(started,64))fail('IX01_CURRENT_OWNER');containerId=started;
  stage='INSTALL';
  const installPorts:CurrentSchemaInstallationPorts={
   assertCurrent(){fresh();ports.schema.assertCurrent();},
   async install(raw,row){
    try{return await ports.schema.install(raw,row);}catch(error){
     const failure=currentDdlFailure(error);if(!failure)throw error;
     ddlFailure=failure.diagnostic;return 'DDL_REJECTED';
    }
   },
   appendLedger:row=>ports.schema.appendLedger(row),readLedger:()=>ports.schema.readLedger(),
  };
  schema=await installCurrentSchema(tsv,sources,installPorts);
  if(schema.status!=='VERIFIED')fail('IX01_CURRENT_INSTALL_STOPPED');
  stage='SECURE';await call(()=>ports.secure());
  stage='NETWORK';const isolation=await call(()=>ports.connect(containerId!));
  if(!exact(isolation,['containerId','networkId','host','expiresAt'])||isolation.containerId!==containerId||!hex(isolation.networkId,64)||isolation.networkId===containerId||!address(isolation.host)||!Number.isSafeInteger(isolation.expiresAt)||isolation.expiresAt<=ports.now()||isolation.expiresAt>deadline)fail('IX01_CURRENT_NETWORK');
  networkId=isolation.networkId;
  const handoff=Object.freeze({schemaVersion:1,purpose:'IX01_CURRENT_TC01_CHILD',profile:f.owner,planHash:auth.planHash,approvalHash:auth.approvalHash,sourceHead:auth.plan.sourceHead,expiresAt:Math.min(ports.now()+90_000,isolation.expiresAt),ledgerHash:currentLedgerHash(tsv),containerId:containerId!,networkId,host:isolation.host} as const);
  const raw=canonicalJson(handoff),digest=contentHash(raw);verifyCurrentHandoff(raw,digest,auth,tsv,ports.now());
  stage='CHILD';const child=await call(()=>ports.child(handoff));
  try{if(!verifyCurrentChildOutcome(child,digest))stoppedStep('CHILD','OUTPUT_VERIFY');}catch{stoppedStep('CHILD','OUTPUT_VERIFY');}
  if(ports.now()>=handoff.expiresAt)fail('IX01_CURRENT_CHILD_UNKNOWN');
  stage='CLEANUP';await call(()=>ports.cleanup(handoff));
  stage='RECORD';const done=result('CLEANED','TC01_PASSED');await call(()=>ports.record(done));return done;
 }catch(error){
  const stopped=result(claimStarted?'UNKNOWN':'REJECTED',schema?.status==='STOPPED'?schema.reason:stage==='RUNTIME'||stage==='START'||stage==='NETWORK'||stage==='CHILD'?stepFailureCode(stage,error):'STOPPED_'+stage);
  if(claimed&&stage!=='RECORD')try{await ports.record(stopped);}catch{/* 추가 실행 없이 감사 미정착을 보존한다. */}
  return stopped;
 }
}

const executionEnv=(receipt:string)=>({
 PATH:'/opt/node-v24.22.1-linux-x64/bin:/usr/bin:/bin',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',HOME:receipt,
 GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_SYSTEM:'/dev/null',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_COUNT:'0',
 GIT_OPTIONAL_LOCKS:'0',GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0',GIT_ATTR_NOSYSTEM:'1',GIT_PAGER:'cat',
});
const gitEnv=executionEnv(f.receipt);
const planPath=f.receipt+'-plan.json',approvalPath=f.receipt+'-approval.json';
const intentPath=f.receipt+'/intent.json',handoffPath=f.receipt+'/handoff.json',childResultPath=f.receipt+'/child-result.json';
type FileFact={dev:number;ino:number;uid:number;mode:number;size:number;mtimeMs:number;ctimeMs:number};
const unchangedFile=(a:FileFact,b:FileFact)=>a.dev===b.dev&&a.ino===b.ino&&a.uid===b.uid&&a.mode===b.mode&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
function plainFile(path:string,uid:number,max:number,mode?:number):Buffer{
 const before=lstatSync(path);
 if(!before.isFile()||before.nlink!==1||before.uid!==uid||(before.mode&0o022)!==0||before.size>max
  ||mode!==undefined&&(before.mode&0o777)!==mode||realpathSync(path)!==path)fail('IX01_CURRENT_FILE');
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  if(!unchangedFile(before,fstatSync(fd)))fail('IX01_CURRENT_FILE');
  const bytes=Buffer.alloc(before.size+1);
  let total=0;
  while(total<bytes.length){const count=readSync(fd,bytes,total,bytes.length-total,null);if(count===0)break;total+=count;}
  if(total!==before.size||!unchangedFile(before,fstatSync(fd))||!unchangedFile(before,lstatSync(path)))fail('IX01_CURRENT_FILE');
  return bytes.subarray(0,total);
 }finally{closeSync(fd);}
}
function syncDirectory(path:string){
 const fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{fsyncSync(fd);}finally{closeSync(fd);}
}
function createExclusive(path:string,raw:string,check:()=>void,uid:number=f.uid){
 check();const fd=openSync(path,'wx',0o600);
 try{writeFileSync(fd,raw,'utf8');fsyncSync(fd);}finally{closeSync(fd);}
 check();syncDirectory(path.slice(0,path.lastIndexOf('/')));
 if(plainFile(path,uid,65536,0o600).toString('utf8')!==raw)fail('IX01_CURRENT_DURABILITY');
}
function missing(path:string){
 try{lstatSync(path);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
 fail('IX01_CURRENT_RESOURCE_EXISTS');
}
function directoryPins(uid:number){
 const pins=new Map<string,{dev:number;ino:number;uid:number;mode:number}>();
 const pin=(path:string,privateLeaf=false)=>{
  let cursor='';
  for(const segment of path.split('/').filter(Boolean)){
   cursor+='/'+segment;const s=lstatSync(cursor);
   if(!s.isDirectory()||![0,uid].includes(s.uid)||((s.mode&0o022)!==0&&!(cursor==='/tmp'&&s.uid===0&&(s.mode&0o7777)===0o1777))
    ||cursor===path&&privateLeaf&&(s.uid!==uid||(s.mode&0o777)!==0o700))fail('IX01_CURRENT_DIRECTORY');
   const prior=pins.get(cursor);
   if(prior&&(prior.dev!==s.dev||prior.ino!==s.ino||prior.uid!==s.uid||prior.mode!==s.mode))fail('IX01_CURRENT_DIRECTORY_CHANGED');
   pins.set(cursor,{dev:s.dev,ino:s.ino,uid:s.uid,mode:s.mode});
  }
  if(realpathSync(path)!==path)fail('IX01_CURRENT_DIRECTORY');
 };
 const check=()=>{for(const [path,prior] of pins){
  const s=lstatSync(path);if(!s.isDirectory()||prior.dev!==s.dev||prior.ino!==s.ino||prior.uid!==s.uid||prior.mode!==s.mode)fail('IX01_CURRENT_DIRECTORY_CHANGED');
 }};
 return {pin,check};
}
function tooling(path:string,sha:string,max=160*1024*1024,mode?:number){
 if(contentHash(plainFile(path,0,max,mode))!==sha)fail('IX01_CURRENT_TOOL');
 const pinned=lstatSync(path);
 return ()=>{if(!unchangedFile(pinned,lstatSync(path)))fail('IX01_CURRENT_TOOL_CHANGED');};
}
const childFlags=['--test','--test-isolation=none','--test-reporter=tap'];
function verifiedHost(plan:RuntimePlan,child=false,f:RuntimeProfile=currentProfile,checkApproval=()=>{}){
 if(process.platform!=='linux'||process.getuid?.()!==f.uid||process.cwd()!==f.source||realpathSync(f.source)!==f.source||process.execPath!==f.node||!same(process.execArgv,child?childFlags:[]))fail('IX01_CURRENT_HOST');
 const checkNode=tooling(f.node,f.nodeHash,160*1024*1024,0o755),checkGit=tooling(f.git,plan.gitHash);
 const pins=directoryPins(f.uid);pins.pin(f.source,true);pins.pin(f.source+'/.git');pins.pin(f.receipt.slice(0,f.receipt.lastIndexOf('/')));
 const original=Date.now(),mono=performance.now();
 let last=original;
 const time=()=>last=Math.ceil(Math.max(last,Date.now(),original+performance.now()-mono));
 const fresh=()=>{checkApproval();if(time()>=plan.expiresAt)fail('IX01_CURRENT_DEADLINE');pins.check();checkNode();checkGit();};
 const gitBytes=(args:string[],maxBuffer=65536)=>{fresh();const out=execFileSync(f.git,['--no-pager','--no-optional-locks','--no-replace-objects','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-c','core.attributesFile=/dev/null','-c','core.excludesFile=/dev/null','-c','core.untrackedCache=false',...args],{cwd:f.source,env:executionEnv(f.receipt),...currentLocalTimeoutOptions(Math.min(10_000,plan.expiresAt-time())),maxBuffer,stdio:['ignore','pipe','pipe']});fresh();return out;};
 const git=(args:string[],maxBuffer?:number)=>gitBytes(args,maxBuffer).toString('utf8').trim();
 function sources(){
  fresh();
  const config=plainFile(f.source+'/.git/config',f.uid,8192).toString('utf8');
  if(/\[(?:include|includeIf|filter)|fsmonitor|hooksPath|sshCommand|credential|alternate|worktree/i.test(config))fail('IX01_CURRENT_GIT_CONFIG');
  for(const name of ['objects/info/alternates','info/attributes','config.worktree'])missing(f.source+'/.git/'+name);
  const tracked=git(['ls-files','-v','-z'],2*1024*1024).split('\0');
  if(tracked.pop()!==''||!tracked.length||tracked.some(row=>!row.startsWith('H '))
   ||git(['rev-parse','HEAD'])!==plan.sourceHead||git(['status','--porcelain','--untracked-files=all','--ignore-submodules=none'])!=='')fail('IX01_CURRENT_SOURCE');
  for(const row of plan.sourceFiles){
   if(contentHash(plainFile(f.source+'/'+row.path,f.uid,4*1024*1024))!==row.sha256)fail('IX01_CURRENT_SOURCE');
  }
  fresh();
 }
 return {pins,time,fresh,sources,gitBytes};
}
const intentFor=(auth:CurrentAuthorization)=>canonicalJson({schemaVersion:1,purpose:'IX01_CURRENT_TC01_INTENT',profile:f.owner,approvalId:auth.approvalId,planHash:auth.planHash,approvalHash:auth.approvalHash,sourceHead:auth.plan.sourceHead});
function fileInput(planHash:string,approvalHash:string):CurrentInput{
 if(!hex(planHash,64)||!hex(approvalHash,64)||process.platform!=='linux'||process.getuid?.()!==f.uid)fail('IX01_CURRENT_APPROVAL_REQUIRED');
 return {planHash,approvalHash,planRaw:plainFile(planPath,f.uid,32768,0o600).toString('utf8'),approvalRaw:plainFile(approvalPath,f.uid,32768,0o600).toString('utf8')};
}
function checkedRawFile(path:string,plan:RuntimePlan,f:RuntimeProfile=currentProfile):Buffer{
 const fact=plan.sourceFiles.find(row=>row.path===path);
 if(!fact)return fail('IX01_CURRENT_SOURCE');
 const bytes=plainFile(f.source+'/'+path,f.uid,4*1024*1024);
 if(contentHash(bytes)!==fact.sha256)fail('IX01_CURRENT_SOURCE');
 return bytes;
}
interface LegacyR9{
 DdlFailure:new (...args:never[])=>Error;
 parsePsqlFailure(error:unknown):unknown;
 buildPsqlArgs(id:string,db:string,user:string,path?:string,sha?:string):string[];
 bootstrapSql(database:string,selected:string[]):string;
 roleMetadataSql():string;
 verifyRoleMetadata(raw:string,phase:string,attempted:string[],completed:string[],selected:string[]):{systemHash:string;memberships:{role:string}[]};
 revokeSql(readers:string[],selected:string[]):string;
 finalServerArgs(id:string):string[];parseFinalServer(raw:string):boolean;
}
const workerMigration='db/migrations/0095_native_worker_deployment.sql.pending';
const workerRoles=['worker_owner','worker_publisher'] as const;
/** 0095의 두 역할만 먼저 검산한다. 나머지 역할/멤버십은 변경하지 않은 R9가 검산한다. */
export function verifyCurrentRoleMetadata(legacy:Pick<LegacyR9,'verifyRoleMetadata'>,raw:string,phase:string,attempted:string[],completed:string[],selected:string[]){
 const reject=():never=>fail('IX01_CURRENT_ROLE_METADATA');
 if(typeof raw!=='string'||Buffer.byteLength(raw)>16384||!['PRISTINE','INSTALLER','SETTLED','REVOKED'].includes(phase))return reject();
 let value:unknown;try{value=JSON.parse(raw);}catch{return reject();}
 if(!exact(value,['sessionUser','currentUser','roles','memberships'])||raw.replace(/\s/g,'')!==JSON.stringify(value)
  ||!Array.isArray(value.roles)||!Array.isArray(value.memberships)||value.roles.length>20||value.memberships.length>7)return reject();
 const selectedWorker=selected.filter(p=>p===workerMigration).length,attemptedWorker=attempted.filter(p=>p===workerMigration).length,completedWorker=completed.filter(p=>p===workerMigration).length;
 if(selectedWorker>1||attemptedWorker>1||completedWorker>1||completedWorker>attemptedWorker||attemptedWorker>selectedWorker
  ||(['PRISTINE','INSTALLER'].includes(phase)&&(attemptedWorker||completedWorker))
  ||(['SETTLED','REVOKED'].includes(phase)&&completedWorker!==selectedWorker))return reject();
 const expected=completedWorker===1,seen=new Set<string>(),otherRoles:unknown[]=[],otherMemberships:unknown[]=[],memberships:{role:string}[]=[];
 for(const row of value.roles){
  if(!exact(row,['name','superuser','inherit','createRole','createDb','replication','bypassRls','login','validUntil'])||typeof row.name!=='string')return reject();
  if(!workerRoles.some(name=>name===row.name)){otherRoles.push(row);continue;}
  if(!expected||seen.has(row.name)||row.validUntil!==null||['superuser','inherit','createRole','createDb','replication','bypassRls','login'].some(key=>row[key]!==false))return reject();
  seen.add(row.name);
 }
 if(seen.size!==(expected?2:0))return reject();
 for(const row of value.memberships){
  if(!exact(row,['role','member','grantor','adminOption']))return reject();
  if(![row.role,row.member,row.grantor].some(name=>workerRoles.some(worker=>worker===name))){otherMemberships.push(row);continue;}
  if(!expected||phase!=='SETTLED'||row.role!=='worker_owner'||row.member!=='anvil_v3_migrator'||row.grantor!=='anvil_v3_migrator'||row.adminOption!==true||memberships.length)return reject();
  memberships.push(Object.freeze({role:'worker_owner'}));
 }
 if(memberships.length!==(expected&&phase==='SETTLED'?1:0))return reject();
 const prior=legacy.verifyRoleMetadata(JSON.stringify({...value,roles:otherRoles,memberships:otherMemberships}),phase,attempted,completed,selected);
 return Object.freeze({rawHash:contentHash(raw),systemHash:prior.systemHash,memberships:Object.freeze([...prior.memberships,...memberships])});
}
/** 원 R9 회수와 0095의 임시 ADMIN membership 회수를 같은 거래에 둔다. 실행하지 않는다. */
export function currentRevokeSql(legacy:Pick<LegacyR9,'revokeSql'>,readers:string[],selected:string[]){
 const workerCount=readers.filter(name=>name==='worker_owner').length;
 if(workerCount!==(selected.includes(workerMigration)?1:0))return fail('IX01_CURRENT_ROLE_METADATA');
 const original=legacy.revokeSql(readers.filter(name=>name!=='worker_owner'),selected);
 if(!original.endsWith('COMMIT;'))return fail('IX01_CURRENT_ROLE_METADATA');
 return workerCount?original.slice(0,-7)+'REVOKE worker_owner FROM anvil_v3_migrator;COMMIT;':original;
}
const r9Entry="if(process.argv[1]==='-')main(process.argv.slice(2),process.env).catch(error=>{console.error(JSON.stringify(safeFailure(error)));process.exitCode=1;});";
export function currentLegacyModuleSource(bytes:Uint8Array,expectedSha:string){
 if(expectedSha!==f.legacyHash||bytes.length!==35588||contentHash(bytes)!==expectedSha)fail('IX01_CURRENT_LEGACY_HASH');
 const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes),start='// IX01_CONTROLLER_BEGIN\n',end='// IX01_CONTROLLER_END\n';
 const pieces=source.split(start);
 if(pieces.length!==2)return fail('IX01_CURRENT_LEGACY_SHAPE');
 const body=pieces[1]!.split(end);
 if(body.length!==2||!body[0]!.endsWith(r9Entry+'\n'))return fail('IX01_CURRENT_LEGACY_SHAPE');
 return body[0]!.slice(0,-r9Entry.length-1);
}
const tmpfs=Object.freeze({'/var/lib/postgresql/data':'rw,noexec,nosuid,size=268435456,uid=999,gid=999','/var/run/postgresql':'rw,noexec,nosuid,size=16777216,uid=999,gid=999','/tmp':'rw,noexec,nosuid,size=16777216,uid=999,gid=999'});
const noEntries=(v:unknown)=>v===null||Array.isArray(v)&&v.length===0||exact(v,[]);
/** Moby HostConfig.Mounts는 json omitempty다. 다른 필드의 부재 허용으로 확대하지 않는다. */
export function currentHostMountsEmpty(host:Record<string,unknown>):boolean{
 return !Object.hasOwn(host,'Mounts')||noEntries(host.Mounts);
}
/** Moby v28.5.2의 create 단계 EndpointSettings{}만 허용한다. 기동 후 none 검사는 별개다. */
export function currentCreatedUnallocatedNone(value:Record<string,unknown>):boolean{
 const host=value.host,networks=value.networks;
 if(value.running!==false||!host||typeof host!=='object'||Array.isArray(host)
  ||!Object.hasOwn(host,'NetworkMode')||Reflect.get(host,'NetworkMode')!=='none'||!exact(networks,['none']))return false;
 const endpoint=networks.none;
 const emptyStrings=['MacAddress','NetworkID','EndpointID','Gateway','IPAddress','IPv6Gateway','GlobalIPv6Address'];
 const zeros=['GwPriority','IPPrefixLen','GlobalIPv6PrefixLen'];
 const nulls=['IPAMConfig','Links','Aliases','DriverOpts','DNSNames'];
 return exact(endpoint,[...emptyStrings,...zeros,...nulls])&&emptyStrings.every(key=>endpoint[key]==='')
  &&zeros.every(key=>endpoint[key]===0)&&nulls.every(key=>endpoint[key]===null);
}
const facts=(value:string):Record<string,any>=>{const obj=parseWireJson(value);if(!obj||typeof obj!=='object'||Array.isArray(obj))return fail('IX01_CURRENT_OBSERVATION');return obj as Record<string,any>;};
const same=(a:unknown,b:unknown)=>canonicalJson(a)===canonicalJson(b);
const containerFormat='{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},"user":{{json .Config.User}},"labels":{{json .Config.Labels}},"running":{{json .State.Running}},"host":{{json .HostConfig}},"mounts":{{json .Mounts}},"networks":{{json .NetworkSettings.Networks}},"ports":{{json .NetworkSettings.Ports}}}';
const networkFormat='{"id":{{json .Id}},"name":{{json .Name}},"driver":{{json .Driver}},"internal":{{json .Internal}},"labels":{{json .Labels}},"containers":{{json .Containers}}}';
// 별도 무DB QA는 같은 관측 형식과 판정식을 재사용한다. TC01 진입/전이는 변경하지 않는다.
export const currentNetworkProbeContract=Object.freeze({image:f.image,tmpfs:Object.freeze({...tmpfs}),containerFormat,networkFormat});
export {verifyContainerObservation,verifyNetworkObservation};
export function currentNetworkFailureCode(error:unknown):string{return stepFailureCode('NETWORK',error);}
const ledgerSql="SELECT COALESCE(json_agg(json_build_object('id',id,'checksum',checksum) ORDER BY id),'[]'::json)::text FROM anvil.schema_migrations;";
const hba='local all all trust\nhost all all 0.0.0.0/0 scram-sha-256\nhost all all ::0/0 reject\n';

interface CurrentAttachedScope{
 readonly containerId:string;readonly networkId:string;readonly containerName:string;readonly networkName:string;
 readonly image:string;readonly labels:Readonly<Record<string,string>>;
 // 선택적 순수 검산 입력. 현재 A14 plan/실제 inspect/create 경로는 공급하지 않는다.
 // 관측 후보·이 값만으로 대역 예약/비충돌/실행 권한을 발급하지 않는다.
 readonly subnet?:string;
}
// 실제 inspect와 RAM 검증은 같은 판정식을 쓴다. 관측 자료 자체는 실행 권위를 발급하지 않는다.
function verifyContainerObservation(v:Record<string,any>,scope:Pick<CurrentAttachedScope,'containerId'|'containerName'|'image'|'labels'>,attached=false){
 const h=v.host;
 const reject=(check:string):never=>{if(attached)stoppedStep('NETWORK','ATTACHED_VERIFY_'+check);return fail('IX01_CURRENT_CONTAINER_OWNER');};
 // 원 OR의 왼쪽부터 같은 식을 한 번씩 평가하며 첫 실패 뒤에는 평가하지 않는다.
 if(v.id!==scope.containerId)reject('CONTAINER_IDENTITY');
 if(v.name!=='/'+scope.containerName)reject('CONTAINER_NAME');
 if(v.image!==scope.image)reject('CONTAINER_IMAGE');
 if(v.user!=='999:999')reject('CONTAINER_USER');
 if(!same(v.labels,scope.labels))reject('CONTAINER_LABELS');
 if(typeof v.running!=='boolean')reject('CONTAINER_STATE_TYPE');
 if(!h)reject('HOST_PRESENT');
 if(h.Privileged!==false)reject('HOST_PRIVILEGED');
 if(h.ReadonlyRootfs!==true)reject('HOST_READONLY');
 if(h.NetworkMode!=='none')reject('HOST_NETWORK_MODE');
 if(h.LogConfig?.Type!=='none')reject('HOST_LOG_DRIVER');
 if(!noEntries(h.LogConfig.Config))reject('HOST_LOG_CONFIG');
 if(!same(h.CapDrop,['ALL']))reject('HOST_CAP_DROP');
 if(!same(h.SecurityOpt,['no-new-privileges']))reject('HOST_SECURITY_OPT');
 if(h.PidsLimit!==64)reject('HOST_PIDS');
 if(h.Memory!==536870912)reject('HOST_MEMORY');
 if(h.NanoCpus!==1000000000)reject('HOST_CPUS');
 if(h.PublishAllPorts!==false)reject('HOST_PUBLISH');
 if(!noEntries(h.PortBindings))reject('HOST_PORT_BINDINGS');
 if(!noEntries(h.Binds))reject('HOST_BINDS');
 if(!currentHostMountsEmpty(h))reject('HOST_MOUNTS');
 if(!noEntries(h.VolumesFrom))reject('HOST_VOLUMES_FROM');
 if(!same(h.Tmpfs,tmpfs))reject('HOST_TMPFS');
 if(!Array.isArray(v.mounts))return reject('MOUNTS_SHAPE');
 if(v.mounts.some(m=>!m||m.Type!=='tmpfs'||!Object.hasOwn(tmpfs,m.Destination)||m.RW!==true||m.Source!==undefined&&m.Source!==''))reject('MOUNTS_ENTRY');
 if(new Set(v.mounts.map(m=>m.Destination)).size!==v.mounts.length)reject('MOUNTS_DUPLICATE');
 if(v.ports!==null&&(!exact(v.ports,['5432/tcp'])||v.ports['5432/tcp']!==null)&&!exact(v.ports,[]))reject('PORTS');
 return v;
}
function verifyNetworkObservation(v:Record<string,any>,scope:Pick<CurrentAttachedScope,'networkId'|'networkName'|'labels'>,attached=false){
 const reject=(check:string):never=>{if(attached)stoppedStep('NETWORK','ATTACHED_VERIFY_'+check);return fail('IX01_CURRENT_NETWORK');};
 if(v.id!==scope.networkId)reject('NETWORK_IDENTITY');
 if(v.name!==scope.networkName)reject('NETWORK_NAME');
 if(v.driver!=='bridge')reject('NETWORK_DRIVER');
 if(v.internal!==true)reject('NETWORK_INTERNAL');
 if(!same(v.labels,scope.labels))reject('NETWORK_LABELS');
 return v;
}
type AttachedCheck='NETWORK_ID'|'NETWORK_COMMAND'|'NETWORK_JSON'|'NETWORK_OWNER'|'CONTAINER_ID'|'CONTAINER_COMMAND'|'CONTAINER_JSON'|'CONTAINER_OWNER'
 |'RUNNING'|'NETWORK_SET'|'CONTAINER_SET'|'NAME'|'CIDR'|'ADDRESS'|'NETWORK_MATCH'|'IP_MATCH'|'ENDPOINT';
function attachedCheck<T>(check:AttachedCheck,work:()=>T):T{
 try{return work();}catch(error){
  const issued=error!==null&&(typeof error==='object'||typeof error==='function')?stepFailures.get(error):undefined;
  if((check==='NETWORK_OWNER'||check==='CONTAINER_OWNER')&&issued?.stage==='NETWORK'&&issued.code.startsWith('STOPPED_NETWORK_ATTACHED_VERIFY_'))throw error;
  stoppedStep('NETWORK','ATTACHED_VERIFY_'+check);
 }
}
/** 원 readNetwork → inspect → 교차 검산 순서. 포트 오류/출력은 보관하지 않고 내부 고정 코드만 발급한다. */
export function readCurrentAttachedHost(scope:CurrentAttachedScope,ports:{network():string;container():string}):string{
 attachedCheck('NETWORK_ID',()=>{if(!hex(scope.networkId,64))fail('IX01_CURRENT_NETWORK');});
 const networkRaw=attachedCheck('NETWORK_COMMAND',()=>ports.network());
 const n=attachedCheck('NETWORK_JSON',()=>facts(networkRaw));
 attachedCheck('NETWORK_OWNER',()=>verifyNetworkObservation(n,scope,true));
 attachedCheck('CONTAINER_ID',()=>{if(!hex(scope.containerId,64))fail('IX01_CURRENT_CONTAINER_ID');});
 const containerRaw=attachedCheck('CONTAINER_COMMAND',()=>ports.container());
 const v=attachedCheck('CONTAINER_JSON',()=>facts(containerRaw));
 attachedCheck('CONTAINER_OWNER',()=>verifyContainerObservation(v,scope,true));
 const entry=n.containers?.[scope.containerId],local=v.networks?.[scope.networkName];
 const ip=typeof entry?.IPv4Address==='string'&&/^(172\.[0-9.]+)\/(?:1[6-9]|2[0-9]|3[0-2])$/.exec(entry.IPv4Address)?.[1];
 const require=(ok:unknown,check:AttachedCheck)=>{if(!ok)stoppedStep('NETWORK','ATTACHED_VERIFY_'+check);};
 require(v.running,'RUNNING');
 require(exact(v.networks,[scope.networkName]),'NETWORK_SET');
 require(exact(n.containers,[scope.containerId]),'CONTAINER_SET');
 require(entry?.Name===scope.containerName,'NAME');
 if(!address(ip))stoppedStep('NETWORK','ATTACHED_VERIFY_'+(ip?'ADDRESS':'CIDR'));
 require(local?.NetworkID===scope.networkId,'NETWORK_MATCH');
 require(local?.IPAddress===ip,'IP_MATCH');
 require(hex(local?.EndpointID,64)&&local.EndpointID===entry.EndpointID,'ENDPOINT');
 if('subnet' in scope)attachedCheck('CIDR',()=>{
  const subnet=scope.subnet;
  const match=typeof subnet==='string'&&/^172\.(1[6-9]|2\d|3[01])\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\/28$/.exec(subnet);
  if(!match||match[0]!==subnet||Number(match[2])>254||Number(match[3])>240||Number(match[3])%16!==0)return fail('IX01_CURRENT_NETWORK');
  const prefix=`172.${match[1]}.${match[2]}.`,first=Number(match[3]);
  const host=(value:unknown):value is string=>address(value)&&value.startsWith(prefix)&&Number(value.split('.')[3])>first&&Number(value.split('.')[3])<first+15;
  if(!Array.isArray(n.ipam)||n.ipam.length!==1||!exact(n.ipam[0],['Subnet','Gateway']))fail('IX01_CURRENT_NETWORK');
  const row=n.ipam[0];
  if(row.Subnet!==subnet||!host(row.Gateway)||!host(ip)||ip===row.Gateway||entry.IPv4Address!==ip+'/28'||local.IPPrefixLen!==28)fail('IX01_CURRENT_NETWORK');
 });
 return ip;
}

function actualPorts(input:CurrentInput,auth:CurrentAuthorization):CurrentPorts{
 const runtime=protectedRuntime(currentProfile,auth.plan,auth.planHash,intentFor(auth));
 return {...runtime.ports,...runtime.tc01ChildPorts(input)};
}

// Private: only the TC01 entry and the fixed J3 admission path select profiles.
function protectedRuntime(f:RuntimeProfile,plan:RuntimePlan,planHash:string,intent:string,checkApproval?:()=>void){
 const host=verifiedHost(plan,false,f,checkApproval),checkDocker=tooling(f.docker,plan.dockerHash);
 const gitEnv=executionEnv(f.receipt),intentPath=f.receipt+'/intent.json',configPath=f.receipt+'/docker-config';
 const file=(path:string)=>checkedRawFile(path,plan,f);
 const write=(path:string,raw:string,check:()=>void)=>createExclusive(path,raw,check,f.uid);
 const labels={'anvil.owner':f.owner,'anvil.instance':plan.sourceHead.slice(0,32),'anvil.plan':planHash};
 const labelArgs=Object.entries(labels).flatMap(([k,v])=>['--label',k+'='+v]);
 const checkNpm=tooling(f.npm,f.npmHash,54,0o755),checkNpmPackage=tooling(f.npmPackage,f.npmPackageHash,6597,0o644);
 host.pins.pin('/tmp');host.pins.pin(realpathSync('/var/run'));
 const sock=realpathSync('/var/run/docker.sock'),socket=lstatSync(sock);
 if(sock!=='/run/docker.sock'&&sock!=='/var/run/docker.sock'||!socket.isSocket()||socket.uid!==0||(socket.mode&0o002)!==0)fail('IX01_CURRENT_DOCKER_SOCKET');
 let pgUntil=plan.expiresAt,legacy:LegacyR9|undefined,claimed=false,containerId='',networkId='',attached=false;
 let passwords:{bootstrap:string;app:string;migrator:string}|undefined;
 let expected:readonly SchemaMigrationBaseline[]=[],systemHash='';
 const installed:string[]=[];
 const assertCurrent=()=>{
  host.fresh();checkDocker();
  if(host.time()>=pgUntil)fail('IX01_CURRENT_PG_DEADLINE');
  const live=lstatSync(sock);if(!live.isSocket()||live.dev!==socket.dev||live.ino!==socket.ino||live.uid!==socket.uid||live.mode!==socket.mode||realpathSync('/var/run/docker.sock')!==sock)fail('IX01_CURRENT_DOCKER_SOCKET');
  if(claimed&&plainFile(intentPath,f.uid,4096,0o600).toString('utf8')!==intent)fail('IX01_CURRENT_INTENT');
 };
 const duration=(cap:number)=>Math.min(cap,pgUntil-host.time(),plan.expiresAt-host.time());
 function run(file:string,args:string[],input?:string|Uint8Array,cap=10_000,extra?:Record<string,string>,restrictNpmCreation=false){
  assertCurrent();
  const invoke=()=>execFileSync(file,args,{cwd:f.source,env:{...gitEnv,...extra},input,encoding:'utf8',maxBuffer:65536,...currentLocalTimeoutOptions(duration(cap)),stdio:['pipe','pipe','pipe']});
  const value=restrictNpmCreation?withCurrentNpmUmask(invoke):invoke();
  assertCurrent();return value;
 }
 const dockRaw=(args:string[],input?:string|Uint8Array,cap?:number,extra?:Record<string,string>)=>{
  assertCurrent();if(readdirSync(configPath).length)fail('IX01_CURRENT_DOCKER_CONFIG');
  return run(f.docker,['--config',configPath,'--host',f.socket,...args],input,cap,extra);
 };
 const daemon=()=>{
  if(!same(facts(dockRaw(['info','--format','{"ID":{{json .ID}},"Name":{{json .Name}}}'])),{ID:f.daemon,Name:'SINSAN'}))fail('IX01_CURRENT_DAEMON');
 };
 const docker=(args:string[],input?:string|Uint8Array,cap?:number,extra?:Record<string,string>)=>{daemon();return dockRaw(args,input,cap,extra);};
 const inspect=()=>{
  if(!hex(containerId,64))return fail('IX01_CURRENT_CONTAINER_ID');
  const v=facts(docker(['container','inspect','--format',containerFormat,containerId]));
  return verifyContainerObservation(v,{containerId,containerName:f.container,image:f.image,labels});
 };
 const noNetwork=(v:Record<string,any>)=>v.networks===null||exact(v.networks,[]);
 const none=(v:Record<string,any>)=>{
  if(!exact(v.networks,['none']))return false;
  const n=v.networks.none as {NetworkID?:unknown;IPAddress?:unknown}|null;
  return hex(n?.NetworkID,64)&&n?.IPAddress==='';
 };
 const onlyNone=()=>{const v=inspect();if(!v.running||!none(v))fail('IX01_CURRENT_NONE_ONLY');return v;};
 function readNetwork(){
  if(!hex(networkId,64))return fail('IX01_CURRENT_NETWORK');
  const v=facts(docker(['network','inspect','--format',networkFormat,networkId]));
  return verifyNetworkObservation(v,{networkId,networkName:f.network,labels});
 }
 const emptyEndpoints=(v:unknown)=>v===null||exact(v,[]);
 function attachedHost(){
  return readCurrentAttachedHost({containerId,networkId,containerName:f.container,networkName:f.network,image:f.image,labels},
   {network:()=>docker(['network','inspect','--format',networkFormat,networkId]),container:()=>docker(['container','inspect','--format',containerFormat,containerId])});
 }
 const sql=(user:string,raw:string|Uint8Array,cap=30_000,row?:SchemaMigrationBaseline)=>{
  const owner=attached?attachedHost:onlyNone;
  owner();
  const output=docker(legacy!.buildPsqlArgs(containerId,f.database,user,row?.path,row?.sha256),raw,cap);
  owner();return output;
 };
 const bootstrap='anvil_v3_bootstrap',migrator='anvil_v3_migrator',app='anvil_v3_app';
 const paths=()=>expected.map(row=>row.path);
 const roles=(phase:'PRISTINE'|'INSTALLER'|'SETTLED'|'REVOKED')=>{
  const v=verifyCurrentRoleMetadata(legacy!,sql(bootstrap,legacy!.roleMetadataSql(),10_000).trim(),phase,installed,installed,paths());
  if(!hex(v.systemHash,64)||systemHash&&v.systemHash!==systemHash)fail('IX01_CURRENT_ROLE');
  systemHash=v.systemHash;return v;
 };
 const ports:Omit<CurrentPorts,'child'|'cleanup'|'record'|'preflight'|'claim'>&{
  preflight():ReturnType<CurrentPorts['preflight']>;
  claim():ReturnType<CurrentPorts['claim']>;
 }={
  now:host.time,assertCurrent,
  async preflight(){
   host.sources();
   missing(f.source+'/.npmrc');missing(f.source+'/node_modules');missing(f.artifact);
   const historical=file(f.manifest);
   expected=readCurrentSchemaManifest(historical);
   const inputs=expected.map(row=>({id:row.id,path:row.path,bytes:plainFile(f.source+'/'+row.path,f.uid,row.bytes)}));
   verifyCurrentSchemaSources(historical,inputs);
   const source=currentLegacyModuleSource(file(f.legacy),f.legacyHash);
   legacy=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64')) as LegacyR9;
   return {historical,sql:inputs};
  },
  async claim(){
   assertCurrent();
   try{mkdirSync(f.receipt,{mode:0o700});}catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')return 'DUPLICATE';throw error;}
   host.pins.pin(f.receipt,true);assertCurrent();syncDirectory(f.receipt.slice(0,f.receipt.lastIndexOf('/')));
   write(intentPath,intent,assertCurrent);
   claimed=true;
   return 'CLAIMED';
  },
  async prepareRuntime(){
   const opts=['--userconfig='+f.receipt+'/npm-user.conf','--globalconfig='+f.receipt+'/npm-global.conf','--cache='+f.receipt+'/npm-cache','--registry=https://registry.npmjs.org/'];
   runCurrentRuntimeSteps({
    DIRECTORIES(){for(const path of [configPath,f.receipt+'/npm-cache']){assertCurrent();mkdirSync(path,{mode:0o700});host.pins.pin(path,true);}},
     CONFIG(){for(const path of [f.receipt+'/npm-user.conf',f.receipt+'/npm-global.conf'])write(path,'',assertCurrent);},
    TOOLS(){checkNpm();checkNpmPackage();},
    LOCK(){
    const lock=facts(file('package-lock.json').toString('utf8'));
   if(lock.lockfileVersion!==3||!lock.packages||Object.entries(lock.packages).some(([key,row]:[string,any])=>key!==''&&(!row||row.link===true||typeof row.resolved!=='string'||!row.resolved.startsWith('https://registry.npmjs.org/')||!/^sha(?:256|384|512)-[A-Za-z0-9+/=]+$/.test(row.integrity))))fail('IX01_CURRENT_NPM_LOCK');
    },
    VERSION(){if(run(f.node,[f.npm,'--version',...opts]).trim()!==f.npmVersion)fail('IX01_CURRENT_NPM_VERSION');},
    PREINSTALL(){
   checkNpm();checkNpmPackage();host.sources();missing(f.source+'/node_modules');missing(f.source+'/.npmrc');
   for(const path of [f.receipt+'/npm-user.conf',f.receipt+'/npm-global.conf'])if(plainFile(path,f.uid,0,0o600).length)fail('IX01_CURRENT_NPM_CONFIG');
    },
    INSTALL(){run(f.node,[f.npm,'ci','--ignore-scripts','--no-audit','--no-fund',...opts],undefined,600_000,undefined,true);},
    POSTINSTALL(){host.pins.pin(f.source+'/node_modules');host.sources();},
   });
  },
  async start(){
   await runCurrentStartSteps({
    IMAGE_COLLISION(){
   const image=facts(docker(['image','inspect','--format','{"id":{{json .Id}},"volumes":{{json .Config.Volumes}}}',f.image]));
   if(image.id!==f.image||!exact(image.volumes,['/var/lib/postgresql/data']))fail('IX01_CURRENT_IMAGE');
   if(docker(['container','ls','-a','--filter','name=^/'+f.container+'$','--format','{{.ID}}']).trim()
     ||docker(['network','ls','--filter','name=^'+f.network+'$','--format','{{.ID}}']).trim())fail('IX01_CURRENT_RESOURCE_EXISTS');
    },
    CREATE(){
    pgUntil=Math.min(plan.expiresAt,host.time()+pgBound);
   passwords={bootstrap:randomBytes(32).toString('hex'),app:randomBytes(32).toString('hex'),migrator:randomBytes(32).toString('hex')};
   containerId=docker(['create','--pull','never','--name',f.container,'--network','none','--user','999:999','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--log-driver','none','--pids-limit','64','--memory','512m','--cpus','1',
     ...Object.entries(tmpfs).flatMap(([k,v])=>['--tmpfs',k+':'+v]),...labelArgs,'--env','POSTGRES_USER='+bootstrap,'--env','POSTGRES_DB='+f.database,'--env','POSTGRES_PASSWORD','--env','POSTGRES_HOST_AUTH_METHOD=scram-sha-256','--env','POSTGRES_INITDB_ARGS=--auth-local=trust --auth-host=scram-sha-256',f.image,'postgres','-c','listen_addresses=*','-c','log_statement=none','-c','log_min_error_statement=fatal'],undefined,10_000,{POSTGRES_PASSWORD:passwords.bootstrap}).trim();
    },
    CREATE_INSPECT(){const created=inspect();if(created.running||!noNetwork(created)&&!none(created)&&!currentCreatedUnallocatedNone(created))fail('IX01_CURRENT_CONTAINER_OWNER');},
    START(){if(docker(['start',containerId]).trim()!==containerId)fail('IX01_CURRENT_CONTAINER_START');},
    START_INSPECT(){onlyNone();},
    async READINESS(){
   let ready=false;
   for(let count=0;count<40;count++){
    onlyNone();
    if(legacy!.parseFinalServer(docker(legacy!.finalServerArgs(containerId)))){
     try{docker(['exec','--user','999:999',containerId,'pg_isready','--host=/var/run/postgresql','--username='+bootstrap,'--dbname='+f.database]);ready=true;break;}
     catch(error){const e=error as {status?:number;signal?:string;code?:string};if(![1,2].includes(e.status??0)||e.signal||e.code)throw error;}
    }
    await new Promise<void>(resolve=>setTimeout(resolve,250));assertCurrent();
   }
   if(!ready)fail('IX01_CURRENT_POSTGRES_READY');
    },
    BOOTSTRAP_ROLES(){
   const db=facts(sql(bootstrap,"SELECT json_build_object('db',current_database(),'owner',pg_get_userbyid(datdba),'socket',inet_server_addr() IS NULL)::text FROM pg_catalog.pg_database WHERE datname=current_database();").trim());
   if(!same(db,{db:f.database,owner:bootstrap,socket:true}))fail('IX01_CURRENT_DATABASE');
   roles('PRISTINE');
   const oldDatabase='anvil_v3_ix01_ddl_20261104_r9_a1',original=legacy!.bootstrapSql(oldDatabase,paths());
   if(original.split(oldDatabase).length!==3)fail('IX01_CURRENT_BOOTSTRAP');
   sql(bootstrap,original.replaceAll(oldDatabase,f.database));roles('INSTALLER');
    },
   });
   return containerId;
  },
  schema:{
   assertCurrent,
   async install(raw,row){
    // fresh plan의 installer source와 원/실행 지문 쌍을 같은 stdin bytes에 결박한다.
    verifyCurrentSchemaExecutionDelivery(raw,row);
    return runCurrentDdlInstall(()=>{sql(migrator,raw,30_000,row);installed.push(row.path);},legacy!);
   },
   async appendLedger(row){
    if(!/^[a-z0-9_]+$/.test(row.id)||!hex(row.sha256,64))return 'UNKNOWN';
    try{sql(migrator,"INSERT INTO anvil.schema_migrations(id,checksum) VALUES('"+row.id+"','"+row.sha256+"');",10_000);return 'SETTLED';}catch{return 'UNKNOWN';}
   },
   async readLedger(){return parseWireJson(sql(migrator,ledgerSql,10_000).trim());},
  },
  async secure(){
   const before=roles('SETTLED'),s=passwords!;
   sql(bootstrap,"BEGIN;SET LOCAL password_encryption='scram-sha-256';ALTER ROLE "+bootstrap+" PASSWORD '"+s.bootstrap+"';ALTER ROLE "+app+" PASSWORD '"+s.app+"';ALTER ROLE "+migrator+" PASSWORD '"+s.migrator+"';COMMIT;");
   onlyNone();
   docker(['exec','-i','--user','999:999',containerId,'sh','-c','umask 077; cat > /var/lib/postgresql/data/pg_hba.conf'],hba);
   onlyNone();
   if(docker(['exec','--user','999:999',containerId,'cat','/var/lib/postgresql/data/pg_hba.conf'])!==hba)fail('IX01_CURRENT_SCRAM');
   const verified=facts(sql(bootstrap,"SELECT json_build_object('reload',pg_reload_conf(),'passwords',(SELECT count(*)=3 FROM pg_authid WHERE rolname IN('anvil_v3_bootstrap','anvil_v3_app','anvil_v3_migrator') AND rolpassword LIKE 'SCRAM-SHA-256$%'),'rules',(SELECT count(*)=3 AND bool_and(error IS NULL) FROM pg_hba_file_rules))::text;").trim());
   if(!same(verified,{reload:true,passwords:true,rules:true}))fail('IX01_CURRENT_SCRAM');
   sql(bootstrap,currentRevokeSql(legacy!,before.memberships.map(row=>row.role),paths()));roles('REVOKED');
  },
  async connect(id){
   let noneId='',ip='';
   runCurrentNetworkSteps({
    PRECHECK(){if(id!==containerId)fail('IX01_CURRENT_CONTAINER_ID');onlyNone();},
     CREATE(){networkId=docker(['network','create','--internal','--driver','bridge',...labelArgs,f.network]).trim();},
    CREATE_VERIFY(){if(networkId===containerId||!emptyEndpoints(readNetwork().containers))fail('IX01_CURRENT_NETWORK');},
    NONE_VERIFY(){
     const v=onlyNone();noneId=v.networks.none.NetworkID;
     if(!hex(noneId,64))fail('IX01_CURRENT_NONE_ONLY');
     const n=facts(docker(['network','inspect','--format',networkFormat,noneId]));
     if(n.id!==noneId||n.name!=='none'||n.driver!=='null')fail('IX01_CURRENT_NONE_ONLY');
    },
    DISCONNECT(){docker(['network','disconnect',noneId,containerId]);},
    DETACHED_VERIFY(){const detached=inspect();if(!detached.running||!noNetwork(detached)||!emptyEndpoints(readNetwork().containers))fail('IX01_CURRENT_NETWORK');},
    CONNECT(){docker(['network','connect',networkId,containerId]);},
    ATTACHED_VERIFY(){ip=attachedHost();attached=true;},
   });
   return {containerId,networkId,host:ip,expiresAt:pgUntil};
  },
 };
 function tc01ChildPorts(input:CurrentInput):Pick<CurrentPorts,'child'|'cleanup'|'record'>{
  const handoffPath=f.receipt+'/handoff.json',childResultPath=f.receipt+'/child-result.json';
  return {
  async child(handoff){
   let raw='',digest='';
   let child:ReturnType<typeof spawnSync>;
   return runCurrentChildSteps({
    ATTACHED_HOST(){if(handoff.host!==attachedHost()||handoff.containerId!==containerId||handoff.networkId!==networkId)fail('IX01_CURRENT_HANDOFF_INVALID');},
    CURRENT(){assertCurrent();},
    ARTIFACT(){mkdirSync(f.artifact,{mode:0o700});host.pins.pin(f.artifact,true);},
    HANDOFF(){raw=canonicalJson(handoff);digest=contentHash(raw);createExclusive(handoffPath,raw,assertCurrent);},
    OWNER(){createExclusive(f.artifact+'/owner.json',raw,assertCurrent);},
    SOURCES(){host.sources();assertCurrent();},
    SPAWN(){
     const s=passwords!;child=spawnSync(f.node,[...childFlags,f.source+'/'+f.child],{
      cwd:f.source,env:{...gitEnv,ANVIL_IX01_CURRENT_CHILD:'AUTHORIZED_PARENT',ANVIL_IX01_CURRENT_PLAN_SHA256:input.planHash,ANVIL_IX01_CURRENT_APPROVAL_SHA256:input.approvalHash,ANVIL_IX01_CURRENT_HANDOFF_SHA256:digest,ANVIL_IX01_CURRENT_APP_PASSWORD:s.app,ANVIL_IX01_CURRENT_MIGRATOR_PASSWORD:s.migrator},
      encoding:'utf8',...currentLocalTimeoutOptions(duration(Math.min(90_000,handoff.expiresAt-host.time()))),maxBuffer:8192,stdio:['ignore','pipe','pipe'],
     });
    },
    CURRENT_AFTER_SPAWN(){assertCurrent();},
    EXIT(){verifyCurrentChildExit(child,host.time,handoff.expiresAt,{
     handoffHash:digest,
     fresh(){assertCurrent();if(host.time()>=handoff.expiresAt||plainFile(handoffPath,f.uid,4096,0o600).toString('utf8')!==raw
      ||plainFile(f.artifact+'/owner.json',f.uid,4096,0o600).toString('utf8')!==raw)fail('IX01_CURRENT_CHILD_SCOPE');},
     read(){return plainFile(childResultPath,f.uid,4096,0o600).toString('utf8');},
    });},
    RESULT_READ(){
     const outcome=parseWireJson(plainFile(childResultPath,f.uid,4096,0o600).toString('utf8'));
     return {status:child.status,signal:child.signal,stdout:child.stdout,stderr:child.stderr,result:outcome};
    },
   });
  },
  async cleanup(handoff){
   if(handoff.host!==attachedHost())fail('IX01_CURRENT_NETWORK');
   roles('REVOKED');
   docker(['stop','--time','5',containerId]);
   if(inspect().running)fail('IX01_CURRENT_CONTAINER_STOP');
   docker(['container','rm',containerId]);
   if(!emptyEndpoints(readNetwork().containers))fail('IX01_CURRENT_NETWORK');
   docker(['network','rm',networkId]);
   if(docker(['container','ls','-a','--no-trunc','--filter','id='+containerId,'--format','{{.ID}}']).trim()
      ||docker(['network','ls','--no-trunc','--filter','id='+networkId,'--format','{{.ID}}']).trim())fail('IX01_CURRENT_RESOURCE_REMAINS');
   // 승인·인계·결과와 격리 원문 경로는 별도 감사에 남긴다.
  },
   async record(result){if(claimed)createExclusive(f.receipt+'/result.json',canonicalJson(result),()=>host.pins.check());},
  };
 }
  function runJ3Child(packet:Awaited<ReturnType<typeof import('./qa-ix01-j3-followup-runtime.ts')['prepareJ3FollowupRuntimeHandoff']>>,hostname:string,until:number){
   if(!checkApproval||!claimed||!attached||!passwords||packet.planSha256!==planHash||
      packet.containerId!==containerId||packet.networkId!==networkId||
      !same(packet.argv,['--test','--test-reporter=tap',f.child]))stoppedStep('CHILD','HANDOFF');
   const root=f.artifact+'/artifacts',marker=root+'/owner.json',handoff=f.receipt+'/j3-child-plan.json';
   const current=()=>{
    assertCurrent();
    if(host.time()>=until||attachedHost()!==hostname||host.time()>=until)stoppedStep('CHILD','CURRENT');
   };
   const requireChildInputs=()=>{
    current();
    if(plainFile(marker,f.uid,4096,0o600).toString('utf8')!==packet.ownerMarkerJson||
       plainFile(handoff,f.uid,65536,0o600).toString('utf8')!==packet.childPlanJson)stoppedStep('CHILD','HANDOFF');
   };
   current();host.sources();missing(f.artifact);
   mkdirSync(f.artifact,{mode:0o700});host.pins.pin(f.artifact,true);
   current();mkdirSync(root,{mode:0o700});host.pins.pin(root,true);
   write(handoff,packet.childPlanJson,current);
   write(marker,packet.ownerMarkerJson,current);
   requireChildInputs();
   const child=spawnSync(f.node,[...packet.argv],{
    cwd:f.source,env:{...gitEnv,ANVIL_IX01_ACTUAL_OPT_IN:'APPROVED',
     ANVIL_IX01_EXECUTION_PLAN:packet.childPlanJson,ANVIL_IX01_EXECUTION_PLAN_SHA256:packet.childPlanSha256,
     ANVIL_IX01_QA_APP:passwords.app,ANVIL_IX01_QA_MIGRATOR:passwords.migrator},
    encoding:'utf8',...currentLocalTimeoutOptions(duration(Math.min(90_000,until-host.time()))),maxBuffer:65536,stdio:['ignore','pipe','pipe'],
   });
   requireChildInputs();
   host.sources();
   current();
   return {status:child.status,signal:child.signal,error:child.error,stdout:child.stdout,stderr:child.stderr,
    planSha256:packet.childPlanSha256,ownerMarkerSha256:packet.ownerMarkerSha256};
  }
  return {
   ports,tc01ChildPorts,file,verifySources:host.sources,
   runJ3Child,
  reviewedLauncher(head:string){return host.gitBytes(['cat-file','blob',`${head}:${f.launcher}`]);},
  readSecuredLedger(hostname:string){
   if(!attached||attachedHost()!==hostname)stoppedStep('NETWORK','ATTACHED_VERIFY_IP_MATCH');
   roles('REVOKED');
   const ledger=parseWireJson(sql(bootstrap,ledgerSql,10_000).trim());
   if(attachedHost()!==hostname)stoppedStep('NETWORK','ATTACHED_VERIFY_IP_MATCH');
   return ledger;
  },
  ownedCandidates(){return {containerId:hex(containerId,64)?containerId:null,networkId:hex(networkId,64)?networkId:null};},
  recordRetained(result:unknown){if(claimed)write(f.receipt+'/result.json',canonicalJson(result),host.pins.check);},
 };
}

type ProtectedJ3PlatformSession=Parameters<typeof import('./qa-ix01-j3-approval-evidence.ts')['openJ3ApprovalSession']>[0];

// Only an independently provisioned platform connection may supply keys and
// receipts here. Workspace files, environment variables and CLI flags cannot.
function openProtectedJ3PlatformSession(_approvalId:string,_planHash:string):ProtectedJ3PlatformSession{
  return fail('IX01_J3_PROTECTED_APPROVAL_UNAVAILABLE');
}

/** Guarded execution of the fixed follow-up child. Its isolated resources are retained for separate cleanup. */
export async function prepareProtectedJ3Runtime(planJson:string,planHash:string){
 const j3=await import('./qa-ix01-j3-followup-runtime.ts');
 const plan=j3.readJ3FollowupRuntimePlan(planJson,planHash,Date.now());
 const platform=openProtectedJ3PlatformSession(plan.approvalId,planHash);
 if(platform.binding.approvalId!==plan.approvalId||platform.binding.planSha256!==planHash||
    platform.binding.issuedAt!==plan.issuedAt||platform.binding.expiresAt!==plan.expiresAt){
  return fail('IX01_J3_PROTECTED_APPROVAL_INVALID');
 }
 const {openJ3ApprovalSession}=await import('./qa-ix01-j3-approval-evidence.ts');
 const approval=openJ3ApprovalSession(platform);
 approval.assertCurrent();
 const profile=j3.j3FollowupRuntimeProfile;
 const {workspace,receipt,artifactRoot,container,network,database,owner,uid}=profile;
 const runtimeProfile=Object.freeze({...currentProfile,source:workspace,receipt,artifact:artifactRoot.slice(0,-'/artifacts'.length),
  container,network,database,owner,uid,child:j3.j3ReviewedPaths[0]!});
 const intent=canonicalJson({schemaVersion:1,purpose:'IX01_J3_FOLLOWUP_INTENT',profile:owner,
  approvalId:plan.approvalId,approvalHash:approval.approvalHash,planHash,sourceHead:plan.executionHead});
 const {gitHash,dockerHash}=approval;
 const sourceFiles=Object.freeze(approval.sourceFiles.map(({path,sha256})=>{
  if(!hex(sha256,64)||!/^[\p{L}\p{N}_./-]+$/u.test(path)||path.split('/').some(part=>!part||part.startsWith('.')))fail('IX01_J3_PROTECTED_SOURCES');
  return Object.freeze({path,sha256});
 }));
 if(new Set(sourceFiles.map(row=>row.path)).size!==sourceFiles.length||!hex(gitHash,64)||!hex(dockerHash,64)||!hex(approval.approvalHash,64))fail('IX01_J3_PROTECTED_APPROVAL_INVALID');
 const runtimePlan=Object.freeze({sourceHead:plan.executionHead,expiresAt:plan.expiresAt,gitHash,dockerHash,sourceFiles});
 let consuming=false;
 let runtime:ReturnType<typeof protectedRuntime>|undefined;
 let stage:Stage='PREFLIGHT',schema:CurrentSchemaInstallationResult|null=null;
 let ddlFailure:Readonly<CurrentDdlDiagnostic>|null=null;
 try{
  const bound=runtime=protectedRuntime(runtimeProfile,runtimePlan,planHash,intent,()=>{
   approval.assertCurrent();
   if(consuming)approval.assertConsumed();
  });
  const {ports}=bound;
  const preflight=await ports.preflight();
  const direct=j3.j3ReviewedPaths.map(path=>({path,bytes:path===runtimeProfile.launcher?
   bound.reviewedLauncher(plan.reviewedHead):bound.file(path)}));
  const dynamic={
   legacy:{path:runtimeProfile.legacy,bytes:bound.file(runtimeProfile.legacy)},
   packageJson:{path:'package.json',bytes:bound.file('package.json')},
   lock:{path:'package-lock.json',bytes:bound.file('package-lock.json')},
  };
  const sources={...preflight,direct,dynamic};
  j3.verifyJ3RuntimeSources(plan.reviewedHead,sources);
  const executionLauncherSha256=contentHash(bound.file(runtimeProfile.launcher));
  ports.assertCurrent();
  stage='CLAIM';
   await approval.consume();
  consuming=true;
  ports.assertCurrent();
  if(await ports.claim()!=='CLAIMED')fail('IX01_J3_RECEIPT_EXISTS');
  stage='RUNTIME';await ports.prepareRuntime();
  stage='START';const containerId=await ports.start();
  stage='INSTALL';
  schema=await installCurrentSchema(preflight.historical,preflight.sql,{
   ...ports.schema,
   async install(raw,row){
    try{return await ports.schema.install(raw,row);}catch(error){
     const failure=currentDdlFailure(error);
     if(!failure)throw error;
     ddlFailure=failure.diagnostic;
     return 'DDL_REJECTED';
    }
   },
  });
  if(schema.status!=='VERIFIED')fail('IX01_CURRENT_INSTALL_STOPPED');
  stage='SECURE';await ports.secure();
  stage='NETWORK';
  const isolation=await ports.connect(containerId);
  bound.verifySources();
  missing(runtimeProfile.artifact);
  const {networkId}=isolation,ledger=bound.readSecuredLedger(isolation.host);
  ports.assertCurrent();
   const now=ports.now();
   const packet=j3.prepareJ3FollowupRuntimeHandoff(planJson,planHash,{
   ...isolation,planSha256:planHash,containerName:container,networkName:network,owner,
   internal:true,driver:'bridge',endpoints:[{containerId,host:isolation.host}],scram:true,rolesRevoked:true,ledger,
   },sources,now,executionLauncherSha256);
   stage='CHILD';
   const {verifyJ3FollowupChildOutcome}=await import('./qa-ix01-j3-followup-controller.ts');
   const child=bound.runJ3Child(packet,isolation.host,Math.min(now+90_000,isolation.expiresAt));
   if(!verifyJ3FollowupChildOutcome({planSha256:packet.childPlanSha256,ownerMarkerSha256:packet.ownerMarkerSha256},child)){
    stoppedStep('CHILD','OUTPUT_VERIFY');
   }
   stage='RECORD';bound.recordRetained({status:'CHILD_PASSED_RETAINED',planHash,containerId,networkId,childPlanSha256:packet.childPlanSha256});
   return {status:'CHILD_PASSED_RETAINED' as const,planHash,containerId,networkId};
 }catch(error){
  const code=schema?.status==='STOPPED'?schema.reason:
    stage==='RUNTIME'||stage==='START'||stage==='NETWORK'||stage==='CHILD'?stepFailureCode(stage,error):'STOPPED_'+stage;
  const result={status:stage==='PREFLIGHT'?'REJECTED' as const:'UNKNOWN' as const,stage,code,planHash,
   ...(runtime?.ownedCandidates()??{containerId:null,networkId:null}),evidence:'RETAINED_WHEN_CREATED' as const,
   ...(stage==='INSTALL'&&code==='DDL_REJECTED'&&ddlFailure?{ddlFailure}:{})};
  if(stage!=='RECORD')try{runtime?.recordRetained(result);}catch{/* Retain resources even if recording is uncertain. */}
  return result;
 }
}

export function verifyCurrentChildEnvironment(env:NodeJS.ProcessEnv):void{
 const childKeys=['ANVIL_IX01_CURRENT_CHILD','ANVIL_IX01_CURRENT_PLAN_SHA256','ANVIL_IX01_CURRENT_APPROVAL_SHA256','ANVIL_IX01_CURRENT_HANDOFF_SHA256','ANVIL_IX01_CURRENT_APP_PASSWORD','ANVIL_IX01_CURRENT_MIGRATOR_PASSWORD'];
 // 고정 Node v24.22.1의 --test-isolation=none이 자식 안에서만 주입한다.
 if(Object.keys(env).some(key=>!Object.hasOwn(gitEnv,key)&&!childKeys.includes(key)&&!(key==='NODE_TEST_WORKER_ID'&&env[key]==='1'))
    ||Object.entries(gitEnv).some(([key,value])=>env[key]!==value)
    ||env.ANVIL_IX01_CURRENT_CHILD!=='AUTHORIZED_PARENT')fail('IX01_CURRENT_CHILD_ENV');
}

export function openCurrentChild(){
 if(process.argv.length!==2||process.argv[1]!==f.source+'/'+f.child)fail('IX01_CURRENT_CHILD_ARGV');
 const env=process.env;
 verifyCurrentChildEnvironment(env);
 const {ANVIL_IX01_CURRENT_PLAN_SHA256:planHash,ANVIL_IX01_CURRENT_APPROVAL_SHA256:approvalHash,ANVIL_IX01_CURRENT_HANDOFF_SHA256:digest,ANVIL_IX01_CURRENT_APP_PASSWORD:appPassword,ANVIL_IX01_CURRENT_MIGRATOR_PASSWORD:migratorPassword}=env;
 if(!hex(planHash,64)||!hex(approvalHash,64)||!hex(digest,64)||!hex(appPassword,64)||!hex(migratorPassword,64)||appPassword===migratorPassword)return fail('IX01_CURRENT_CHILD_ENV');
 const input=fileInput(planHash,approvalHash),auth=readCurrentAuthorization(input,Date.now()),host=verifiedHost(auth.plan,true);
 host.pins.pin(f.receipt,true);host.pins.pin(f.artifact,true);host.sources();
 const raw=plainFile(handoffPath,f.uid,4096,0o600).toString('utf8'),historical=checkedRawFile(f.manifest,auth.plan),handoff=verifyCurrentHandoff(raw,digest,auth,historical,host.time());
 const fresh=()=>{
  host.fresh();if(host.time()>=handoff.expiresAt||plainFile(intentPath,f.uid,4096,0o600).toString('utf8')!==intentFor(auth)
   ||plainFile(handoffPath,f.uid,4096,0o600).toString('utf8')!==raw||plainFile(f.artifact+'/owner.json',f.uid,4096,0o600).toString('utf8')!==raw)fail('IX01_CURRENT_CHILD_SCOPE');
 };
 fresh();
 if(!same(readdirSync(f.artifact),['owner.json']))fail('IX01_CURRENT_CHILD_ARTIFACT');
 createExclusive(f.receipt+'/child-intent.json',canonicalJson({schemaVersion:1,purpose:'IX01_CURRENT_TC01_CHILD_INTENT',handoffHash:digest}),fresh);
 return {
  handoff,historical,appPassword,migratorPassword,fresh,
   sourceBytes(path:string){fresh();return checkedRawFile(path,auth.plan);},
  failure(stage:unknown){recordCurrentChildFailure(stage,digest,{fresh,write(raw){createExclusive(childResultPath,raw,fresh);}});},
  finish(){createExclusive(childResultPath,canonicalJson({schemaVersion:1,purpose:'IX01_CURRENT_TC01_CHILD_RESULT',handoffHash:digest,ledgerCount:130,status:'PASSED'}),fresh);},
 };
}

function emit(value:unknown){console.log(canonicalJson(value));}
if(import.meta.main){
 void (async()=>{
  const [mode,planHash,approvalHash,...extra]=process.argv.slice(2);
  if(mode==='--plan'&&!planHash&&!approvalHash&&!extra.length){
   emit({purpose:'IX01_CURRENT_TC01_SOURCE',actualApprovalRequired:true,profile:f.owner,source:f.source,planPath,approvalPath,sourceFiles:requiredSources});
   return;
  }
  // 최초 Node 로드의 preload 금지는 별도 실행 승인과 env -i 호출의 선행이다.
  if(mode!=='--run'||extra.length||!hex(planHash,64)||!hex(approvalHash,64)||process.execArgv.length
    ||process.argv[1]!==f.source+'/'+f.launcher||Object.keys(process.env).length)return fail('IX01_CURRENT_RUN_NOT_APPROVED');
  const input=fileInput(planHash,approvalHash),auth=readCurrentAuthorization(input,Date.now()),result=await runCurrentJourney(input,actualPorts(input,auth));
  emit(result);if(result.status!=='CLEANED')process.exitCode=1;
 })().catch(()=>{emit({status:'REJECTED',code:'IX01_CURRENT_RUN_REJECTED'});process.exitCode=1;});
}
