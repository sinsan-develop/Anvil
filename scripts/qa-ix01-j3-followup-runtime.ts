import {canonicalJson,contentHash,parseWireJson} from '../contracts/canonical.ts';
import {readCurrentSchemaManifest,verifyCurrentSchemaLedger} from '../tests/integration/IX01/current-schema-baseline.ts';
import {verifyJ3FollowupCandidate,verifyJ3FollowupDynamicInputs} from './qa-ix01-j3-followup-candidate.ts';

// WORK_STATUS reserves the paths and Docker names. The database and owner label are
// proposed for the same namespace and must be registered by the real platform.
export const j3FollowupRuntimeProfile=Object.freeze({
  workspace:'/home/daon/anvil-ix01-journey-20261129-130-qa',
  receipt:'/home/daon/.local/share/anvil-v3-qa-receipts/ix01-journey-20261129-130',
  artifactRoot:'/tmp/anvil-v3-ix01-journey-20261129-130/artifacts',
  container:'anvil-ix01-journey-pg-20261129-130',network:'anvil-ix01-journey-net-20261129-130',
  database:'anvil_v3_ix01_20261129_130',owner:'IX01_JOURNEY_20261129_130',uid:1000,
});

type ReviewedSources=Readonly<{
  direct:Parameters<typeof verifyJ3FollowupCandidate>[0];
  historical:Uint8Array;
  sql:Parameters<typeof verifyJ3FollowupCandidate>[2];
  dynamic:Parameters<typeof verifyJ3FollowupDynamicInputs>[0];
}>;
export const j3ReviewedPaths=Object.freeze([
  'tests/integration/IX01/methodology-design-plan-knowledge-source.test.ts',
  'apps/web/src/features/design-trace/stage-document-draft.ts','contracts/references.ts',
  'tests/integration/IX01/current-schema-baseline.ts','tests/integration/IX01/current-schema-installation.ts',
  'scripts/qa-ix01-current-journey.ts',
]);
function exact(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
  return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
function hex(value:unknown,width:number):value is string{
  return typeof value==='string'&&value.length===width&&/^[a-f0-9]+$/.test(value);
}
function time(value:unknown):value is number{
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000;
}
function ipv4(value:unknown):value is string{
  return typeof value==='string'&&/^172\.(1[6-9]|2[0-9]|3[01])\.(?:0|[1-9][0-9]{0,2})\.(?:0|[1-9][0-9]{0,2})$/.test(value)&&
    value.split('.').every(octet=>Number(octet)<=255);
}

export function readJ3FollowupRuntimePlan(planJson:string,planSha256:string,now:number){
  const planInvalid='J3_RUNTIME_PLAN_INVALID';
  if(typeof planJson!=='string'||planJson.length>8192||Buffer.byteLength(planJson)>8192||!hex(planSha256,64)||contentHash(planJson)!==planSha256)throw Error(planInvalid);
  let plan:unknown;
  try{plan=parseWireJson(planJson);}catch{throw Error(planInvalid);}
  if(!exact(plan,['schemaVersion','purpose','approvalId','executionHead','reviewedHead','issuedAt','expiresAt','resources'])||
    canonicalJson(plan)!==planJson||plan.schemaVersion!==1||plan.purpose!=='IX01_J3_FOLLOWUP_RUNTIME_PLAN'||
    typeof plan.approvalId!=='string'||plan.approvalId.length<1||plan.approvalId.length>128||!/^[a-zA-Z0-9_-]+$/.test(plan.approvalId)||
    !hex(plan.executionHead,40)||!hex(plan.reviewedHead,40)||!time(now)||!time(plan.issuedAt)||!time(plan.expiresAt)||
    plan.issuedAt>now||now>=plan.expiresAt||plan.expiresAt-plan.issuedAt>1800000||
    canonicalJson(plan.resources)!==canonicalJson(j3FollowupRuntimeProfile))throw Error(planInvalid);
  const {approvalId,executionHead,reviewedHead,issuedAt,expiresAt}=plan;
  return Object.freeze({approvalId,executionHead,reviewedHead,issuedAt,expiresAt});
}

export function verifyJ3RuntimeSources(reviewedHead:string,sources:ReviewedSources){
  const reviewed=verifyJ3FollowupCandidate(sources.direct,sources.historical,sources.sql);
  const dynamic=verifyJ3FollowupDynamicInputs(sources.dynamic);
  if(reviewedHead!==reviewed.sourceHead||reviewedHead!==dynamic.sourceHead)throw Error('J3_RUNTIME_PLAN_INVALID');
  return reviewed;
}

/** Real-target serialization only. The execution launcher hash comes from a separate checkout check. */
export function prepareJ3FollowupRuntimeHandoff(planJson:string,planSha256:string,observed:unknown,sources:ReviewedSources,now:number,executionLauncherSha256?:string){
  const plan=readJ3FollowupRuntimePlan(planJson,planSha256,now),evidenceInvalid='J3_RUNTIME_EVIDENCE_INVALID';
  if(executionLauncherSha256!==undefined&&!hex(executionLauncherSha256,64))throw Error('J3_RUNTIME_PLAN_INVALID');

  // A future protected adapter must supply these observations from one owned attempt.
  // A matching shape here is not evidence of any external effect or durable approval.
  let evidence:unknown;
  try{evidence=parseWireJson(canonicalJson(observed));}catch{throw Error(evidenceInvalid);}
  if(!exact(evidence,['planSha256','containerId','networkId','host','expiresAt','containerName','networkName','owner','internal','driver','endpoints','scram','rolesRevoked','ledger'])||
    evidence.planSha256!==planSha256||!hex(evidence.containerId,64)||!hex(evidence.networkId,64)||evidence.containerId===evidence.networkId||
    !ipv4(evidence.host)||!time(evidence.expiresAt)||evidence.expiresAt<=now||evidence.expiresAt>plan.expiresAt||
    evidence.containerName!==j3FollowupRuntimeProfile.container||evidence.networkName!==j3FollowupRuntimeProfile.network||
    evidence.owner!==j3FollowupRuntimeProfile.owner||evidence.internal!==true||evidence.driver!=='bridge'||
    evidence.scram!==true||evidence.rolesRevoked!==true||
    canonicalJson(evidence.endpoints)!==canonicalJson([{containerId:evidence.containerId,host:evidence.host}]))throw Error(evidenceInvalid);

  const reviewed=verifyJ3RuntimeSources(plan.reviewedHead,sources);
  verifyCurrentSchemaLedger(sources.historical,evidence.ledger);
  const migrations=readCurrentSchemaManifest(sources.historical).map(({id,path,sha256:checksum})=>({id,path,checksum}));
  const sourceFiles=sources.direct.map(({path,bytes})=>({
    path,sha256:(path==='scripts/qa-ix01-current-journey.ts'?executionLauncherSha256:undefined)??contentHash(bytes),
  }));
  const {workspace,database,artifactRoot,uid}=j3FollowupRuntimeProfile;
  const issuedAt=new Date(now).toISOString(),expiresAt=new Date(Math.min(now+90000,evidence.expiresAt)).toISOString();
  const ownerMarkerJson=canonicalJson({
    schemaVersion:1,purpose:'IX01_ACTUAL_JOURNEY_OWNER',sourceHead:plan.executionHead,artifactRoot,uid,issuedAt,expiresAt,
  });
  const ownerMarkerSha256=contentHash(ownerMarkerJson);
  const childPlanJson=canonicalJson({
    schemaVersion:1,purpose:'IX01_ACTUAL_JOURNEY_EXECUTION_PLAN',sourceHead:plan.executionHead,cwd:workspace,uid,host:evidence.host,
    database,artifactRoot,issuedAt,expiresAt,sourceFiles,migrations,migrationPlanHash:contentHash(canonicalJson(migrations)),
    ownerMarker:{path:`${artifactRoot}/owner.json`,sha256:ownerMarkerSha256},
  });
  return Object.freeze({
    kind:'J3_FOLLOWUP_RUNTIME_SERIALIZATION_ONLY' as const,planSha256,containerId:evidence.containerId,networkId:evidence.networkId,
    childPlanJson,childPlanSha256:contentHash(childPlanJson),ownerMarkerJson,ownerMarkerSha256,
    argv:Object.freeze(['--test','--test-reporter=tap',reviewed.childPath] as const),
    executionAuthorized:false as const,liveVerified:false as const,
  });
}
