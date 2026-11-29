import {installCurrentSchema,type CurrentSchemaInstallationPorts} from '../tests/integration/IX01/current-schema-installation.ts';
import {runCurrentNetworkSteps} from './qa-ix01-current-journey.ts';
import {prepareJ3FollowupChildCandidate,verifyJ3FollowupCandidate} from './qa-ix01-j3-followup-candidate.ts';

type ChildDraft=ReturnType<typeof prepareJ3FollowupChildCandidate>;
type Endpoint={readonly id:string;readonly host:string|null};
export interface J3FollowupInput {
  kind:'J3_FOLLOWUP_SOURCE_EXERCISE';
  sourceHead:string;
  directSources:Parameters<typeof verifyJ3FollowupCandidate>[0];
  historicalTsv:Uint8Array;
  sql:Parameters<typeof installCurrentSchema>[1];
  containerId:string;
  issuedAt:number;
  expiresAt:number;
}

/** Source exercise ports only. No registered live platform may consume the synthetic child draft. */
export interface J3FollowupPorts {
  now():number;
  /** Assert ownership of this attempt and exact container ID, even after resource cleanup. */
  assertOwned(containerId:string):void;
  schema:CurrentSchemaInstallationPorts;
  secureAndVerifyRevocation(containerId:string):Promise<Readonly<{scram:boolean;rolesRevoked:boolean}>>;
  network:{
    containerNetworks(containerId:string):readonly Endpoint[];
    createInternalBridge():string;
    inspectNone(id:string):Readonly<{id:string;name:string;driver:string}>;
    inspectBridge(id:string):Readonly<{id:string;internal:boolean;driver:string;endpoints:readonly Endpoint[]}>;
    disconnect(containerId:string,networkId:string):void;
    connect(containerId:string,networkId:string):void;
  };
  captureChild(draft:ChildDraft):Promise<Readonly<{
    status:number|null;signal:string|null;error?:unknown;stdout:string;stderr:string;
    planSha256:string;ownerMarkerSha256:string;
  }>>;
  cleanup(containerId:string,networkId:string):Promise<'CONFIRMED'|'UNKNOWN'>;
}

const fullId=(id:unknown):id is string=>typeof id==='string'&&id.length===64&&/^[a-f0-9]+$/.test(id);
const requireFact=(fact:unknown)=>{if(!fact)throw Error('J3_FOLLOWUP_SEQUENCE_UNCONFIRMED');};

function verifiedBridge(containerId:string,ports:J3FollowupPorts['network'],fresh:()=>number){
  let noneId='',bridgeId='',host='';
  const readBridge=()=>{
    const fact=ports.inspectBridge(bridgeId);
    requireFact(fact?.id===bridgeId&&fact.internal===true&&fact.driver==='bridge'&&Array.isArray(fact.endpoints));
    return fact.endpoints;
  };
  const onlyNone=()=>{
    const networks=ports.containerNetworks(containerId);
    const endpoint=networks[0];
    if(networks.length!==1||!endpoint||!fullId(endpoint.id)||endpoint.host!==null||endpoint.id===containerId)throw Error('J3_FOLLOWUP_NONE_UNCONFIRMED');
    return endpoint.id;
  };
  const step=(work:()=>void)=>()=>{fresh();work();fresh();};
  runCurrentNetworkSteps({
    PRECHECK:step(()=>{noneId=onlyNone();}),
    CREATE:step(()=>{bridgeId=ports.createInternalBridge();requireFact(fullId(bridgeId)&&bridgeId!==noneId&&bridgeId!==containerId);}),
    CREATE_VERIFY:step(()=>requireFact(readBridge().length===0)),
    NONE_VERIFY:step(()=>{
      requireFact(onlyNone()===noneId);
      const fact=ports.inspectNone(noneId);
      requireFact(fact?.id===noneId&&fact.name==='none'&&fact.driver==='null');
    }),
    DISCONNECT:step(()=>requireFact(ports.disconnect(containerId,noneId)===undefined)),
    DETACHED_VERIFY:step(()=>requireFact(ports.containerNetworks(containerId).length===0&&readBridge().length===0)),
    CONNECT:step(()=>requireFact(ports.connect(containerId,bridgeId)===undefined)),
    ATTACHED_VERIFY:step(()=>{
      const networks=ports.containerNetworks(containerId),endpoints=readBridge();
      const endpoint=networks[0];
      if(networks.length!==1||endpoint?.id!==bridgeId||typeof endpoint.host!=='string'||
        endpoints.length!==1||endpoints[0]?.id!==containerId||endpoints[0]?.host!==endpoint.host)throw Error('J3_FOLLOWUP_ENDPOINT_UNCONFIRMED');
      host=endpoint.host;
    }),
  });
  return {id:bridgeId,host};
}

// Exact single-child TAP transcript, with only the optional Node timing/type block admitted.
const childTitle='IX01 실제 저장 여정 source — 명시 승인·최신 manifest·새 자원 전에는 실행 불가';
const summary=['1..1','# tests 1','# suites 0','# pass 1','# fail 0','# cancelled 0','# skipped 0','# todo 0'];
export function verifyJ3FollowupChildOutcome(
  draft:Pick<ChildDraft,'planSha256'|'ownerMarkerSha256'>,
  result:Awaited<ReturnType<J3FollowupPorts['captureChild']>>,
){
  if(result?.status!==0||result.signal!==null||result.error!=null||result.stderr!==''||typeof result.stdout!=='string'||
    result.stdout.length>65536||Buffer.byteLength(result.stdout)>65536||
    result.planSha256!==draft.planSha256||result.ownerMarkerSha256!==draft.ownerMarkerSha256)return false;
  const lines=result.stdout.split('\n');
  const duration=(line:string|undefined,prefix:string)=>{
    if(!line?.startsWith(prefix))return false;
    const number=line.slice(prefix.length);
    return /^[0-9]+(?:\.[0-9]+)?$/.test(number)&&Number.isFinite(Number(number));
  };
  if(lines.pop()!==''||!duration(lines.pop(),'# duration_ms ')||lines.shift()!=='TAP version 13')return false;
  const first=lines.shift();
  if((first===`# Subtest: ${childTitle}`?lines.shift():first)!==`ok 1 - ${childTitle}`)return false;
  if(lines[0]==='  ---'){
    lines.shift();
    if(!duration(lines.shift(),'  duration_ms: '))return false;
    const end=lines.shift();
    if((end==="  type: 'test'"?lines.shift():end)!=='  ...')return false;
  }
  return lines.length===summary.length&&summary.every((line,index)=>line===lines[index]);
}

/** Bounded parent for the synthetic J3 namespace only. No CLI, spawn, durable authority or live transport. */
export function createJ3FollowupController(ports?:J3FollowupPorts){
  let attempted=false;
  return Object.freeze({async run(input:J3FollowupInput){
    let stage='PREFLIGHT';
    const result=(status:'STOPPED'|'SOURCE_SEQUENCE_COMPLETED')=>Object.freeze({status,stage,executionAuthorized:false as const,liveVerified:false as const});
    if(attempted)return result('STOPPED');
    attempted=true;
    if(!ports)return result('STOPPED');
    try{
      const {kind,sourceHead,containerId,issuedAt,expiresAt}=input;
      requireFact(kind==='J3_FOLLOWUP_SOURCE_EXERCISE'&&fullId(containerId)&&Number.isSafeInteger(issuedAt)&&
        Number.isSafeInteger(expiresAt)&&expiresAt>issuedAt&&expiresAt-issuedAt<=1800000);
      let last=issuedAt;
      const fresh=()=>{
        requireFact(ports.assertOwned(containerId)===undefined);
        const at=ports.now();
        requireFact(Number.isSafeInteger(at)&&at>=last&&at<expiresAt);
        last=at;
        return at;
      };
      fresh();
      // Retain the audited snapshot for both installation and the later child handoff.
      verifyJ3FollowupCandidate(input.directSources,input.historicalTsv,input.sql);
      const direct=input.directSources.map(row=>({path:row.path,bytes:new Uint8Array(row.bytes)}));
      const historical=new Uint8Array(input.historicalTsv);
      const sql=input.sql.map(row=>({id:row.id,path:row.path,bytes:new Uint8Array(row.bytes)}));
      const verified=verifyJ3FollowupCandidate(direct,historical,sql);
      requireFact(sourceHead===verified.sourceHead);
      fresh();

      stage='INSTALL';
      const installed=await installCurrentSchema(historical,sql,{
        assertCurrent(){fresh();requireFact(ports.schema.assertCurrent()===undefined);},
        install(bytes,row){return ports.schema.install(bytes,row);},
        appendLedger(row){return ports.schema.appendLedger(row);},
        readLedger(){return ports.schema.readLedger();},
      });
      requireFact(installed.status==='VERIFIED');
      fresh();

      stage='SECURE';
      const security=await ports.secureAndVerifyRevocation(containerId);
      requireFact(security?.scram===true&&security.rolesRevoked===true);
      fresh();

      stage='NETWORK';
      const bridge=verifiedBridge(containerId,ports.network,fresh);
      stage='CHILD';
      const at=fresh(),childUntil=Math.min(expiresAt,at+90000);
      const draft=prepareJ3FollowupChildCandidate({
        sourceHead,childPath:verified.childPath,cwd:'/synthetic-ix01-j3-followup',uid:1000,host:bridge.host,
        database:'anvil_v3_ix01_j3_followup_synthetic',artifactRoot:'/tmp/anvil-v3-ix01-j3-followup-synthetic/artifacts',
        issuedAt:new Date(at).toISOString(),expiresAt:new Date(childUntil).toISOString(),
      },direct,historical,sql,at);
      requireFact(fresh()<childUntil);
      const capture=await ports.captureChild(draft);
      requireFact(fresh()<childUntil&&verifyJ3FollowupChildOutcome(draft,capture));
      stage='CLEANUP';
      fresh();
      requireFact(await ports.cleanup(containerId,bridge.id)==='CONFIRMED');
      fresh();
      stage='COMPLETE';
      return result('SOURCE_SEQUENCE_COMPLETED');
    }catch{return result('STOPPED');}
  }});
}
