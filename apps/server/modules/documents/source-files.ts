import {randomUUID,verify} from 'node:crypto';
import type {PoolClient} from 'pg';
import {canonicalJson,contentHash} from '../../../../contracts/canonical.ts';
import {readSourceFileBody,readSourceFileExchange,readSourceFileReply,readSourceFileRequest,sourceFileBodyHash,sourceFileExchangeBytes,sourceFileLimits,sourceFilePaths,sourceFileRef} from '../../../../contracts/runtime/source-file-v1.ts';
import {recordV1,refV1,uuidV1,type RuntimeRefV1 as Ref} from '../../../../contracts/runtime/validation-v1.ts';
import {AccessRepository,AuthFailure,type AuthenticatedIdentity} from '../access/repository.ts';
import {authorizeMaterial,currentProjectController,persistProjectReceipt,projectReplay,recordProjectDenial,type ProjectCommand} from '../access/project-command.ts';
import {connectorRef} from '../connections/project-registrations.ts';
import {ProjectSourceRoots} from '../connections/project-source-roots.ts';
import {canonicalBase64,publicKeyFingerprint,readHostPublicKey} from '../connections/registration-proof.ts';
import {registrationRow} from '../executions/writer-authority-source.ts';
import type {DocumentSourceObservationPort,ObservationRecord,ObservationScope} from './document-source-observation.ts';

const same=(a:unknown,b:unknown)=>canonicalJson(a)===canonicalJson(b);
interface Observed{ref:Ref;sourceRootRef:Ref;registrationRef:Ref;relativePath:string;blobHash:string;proofRef:Ref;observedAt:string;expiresAt:string}
/** 사람이 고른 파일을 연결된 PC가 읽게 하고, 서명된 결과만 저장한다. 파일 내용은 받지 않는다. */
export class SourceFiles{
 readonly access:AccessRepository;constructor(access:AccessRepository){this.access=access;}
 async request(token:string,csrf:string,request:ProjectCommand){
  try{return await this.access.authenticated(token,csrf,async(db,actor)=>{
   await currentProjectController(db,actor,request);if(request.operation!=='requestSourceFile')throw new AuthFailure('PROJECT_OPERATION_DENIED',403);if(request.approvalRef!==null)throw new AuthFailure('SOURCE_FILE_APPROVAL_NOT_CONNECTED',412);
   const policy=await authorizeMaterial(db,actor,request),previous=await projectReplay(db,actor,request);if(previous!==undefined)return previous;
   const p=request.payload,pid=request.projectId;if(request.targetId!==null||request.expectedVersion!==0||request.baselineRefs.length||!recordV1(p,['sourceRootId','paths'])||!uuidV1(p.sourceRootId)||!sourceFilePaths(p.paths))throw new AuthFailure('SOURCE_FILE_INPUT_INVALID',422);
   const root=(await db.query('SELECT h.head_version::int AS version,v.connector_id FROM anvil.source_roots h JOIN anvil.source_root_versions v ON v.project_id=h.project_id AND v.root_id=h.id AND v.version=h.head_version WHERE h.project_id=$1 AND h.id=$2',[pid,p.sourceRootId])).rows[0];if(!root)throw new AuthFailure('NOT_FOUND',404);
   const view=await new ProjectSourceRoots(this.access).read(db,actor,pid,p.sourceRootId,root.version);if(!view.rawAllowed||view.status!=='DECLARED'||root.connector_id===null)throw new AuthFailure('SOURCE_FILE_FOLDER_CHANGED',409);
   const trust=(await db.query("SELECT r.id FROM anvil.connector_registrations r JOIN anvil.connectors h ON h.project_id=r.project_id AND h.id=r.connector_id AND h.registration_id=r.id WHERE r.project_id=$1 AND r.connector_id=$2",[pid,root.connector_id])).rows[0],registration=trust?await registrationRow(db,pid,trust.id):null;
   if(!registration?.active)throw new AuthFailure(registration?.paused?'WRITER_REGISTRATION_PAUSED':'MISSION_PC_REQUIRED',409);
   const now=Date.now(),snapshot=readSourceFileRequest({schemaVersion:1,purpose:'SOURCE_FILE',requestId:randomUUID(),projectId:pid,registrationRef:registration.ref,sourceRootRef:view.ref,folder:view.snapshot.declaration.pathHint,paths:p.paths,requestedAt:new Date(now).toISOString(),expiresAt:new Date(now+sourceFileLimits.requestMs).toISOString()});
   const ref=sourceFileRef(snapshot),receipt=await persistProjectReceipt(db,actor,request,ref,{status:'SOURCE_FILE_REQUESTED',expiresAt:snapshot.expiresAt},policy.ref,'READ_ONLY_SOURCE_FILE');
   await db.query('SELECT anvil.source_file_request($1,$2,$3,$4,$5,$6::jsonb)',[actor.authSession!.id,actor.actorId,actor.clientId,pid,receipt.id,canonicalJson({ref,snapshot})]);return receipt.result;
  });}catch(error){await recordProjectDenial(this.access,token,request.projectId,error);throw error;}
 }
 async state(token:string,projectId:string,requestId:string){
  if(!uuidV1(projectId)||!uuidV1(requestId))throw new AuthFailure('SOURCE_FILE_INPUT_INVALID',422);
  return this.access.authenticated(token,null,async(db,actor)=>{const v=(await db.query('SELECT anvil.source_file_state($1,$2,$3,$4,$5) AS v',[actor.authSession!.id,actor.actorId,actor.clientId,projectId,requestId])).rows[0].v;if(v===null)throw new AuthFailure('NOT_FOUND',404);return{projectId,requestId,...v};});
 }
 /** PC의 왕복. 등록 키의 서명만 믿는다. */
 async exchange(input:unknown){
  if(!recordV1(input,['request','signature','body']))throw Error('SOURCE_FILE_INPUT_INVALID');const request=readSourceFileExchange(input.request),body=readSourceFileBody(input.body),now=Date.now();
  if(request.installationId!==this.access.installationId)throw Error('WRITER_REGISTRATION_CONFLICT');const db=await this.access.pool.connect();let broken:Error|undefined;
  try{
   await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");const r=await registrationRow(db,request.projectId,request.registrationRef.id);
   const signed=(()=>{try{return sourceFileBodyHash(body)===request.bodyHash&&Date.parse(request.issuedAt)<=now+5000&&Date.parse(request.expiresAt)>now&&verify('sha256',sourceFileExchangeBytes(request),{key:readHostPublicKey(r.spki),dsaEncoding:'ieee-p1363'},canonicalBase64(input.signature,64));}catch{return false;}})();
   if(!signed||publicKeyFingerprint(r.spki)!==r.fingerprint)throw Error('WRITER_PROOF_INVALID');if(r.revoked)throw Error('WRITER_REGISTRATION_REVOKED');if(r.paused)throw Error('WRITER_REGISTRATION_PAUSED');if(!r.active||!same(r.ref,request.registrationRef))throw Error('WRITER_REGISTRATION_CONFLICT');
   const proof=contentHash(canonicalJson({request:request as any,signature:input.signature as string})),open=(await db.query('SELECT anvil.source_file_exchange($1,$2::jsonb,$3) AS v',[r.ref.id,canonicalJson(body.report as any),proof])).rows[0].v;
   const reply=readSourceFileReply({schemaVersion:1,installationId:this.access.installationId,projectId:request.projectId,request:open});await db.query('COMMIT');return reply;
  }catch(error){try{await db.query('ROLLBACK');}catch(e){broken=e as Error;}throw error;}finally{db.release(broken);}
 }
}
/** 문서 소스 연결에 PC의 관측을 넣어 주는 자리. 저장된 관측만 읽고, 없거나 기한이 지났으면 거절한다. */
export function sourceFileObservations(){
 const who=(actor:AuthenticatedIdentity,pid:string)=>[actor.authSession!.id,actor.actorId,actor.clientId,pid];
 const record=async(db:Pick<PoolClient,'query'>,scope:ObservationScope,o:Observed):Promise<ObservationRecord>=>{
  const r=(await db.query('SELECT r.id,r.connector_id,r.scope_digest,c.generation FROM anvil.connector_registrations r JOIN anvil.connectors c ON c.project_id=r.project_id AND c.id=r.connector_id AND c.registration_id=r.id WHERE r.project_id=$1 AND r.id=$2',[scope.projectId,o.registrationRef.id])).rows[0];if(!r)throw new AuthFailure('DOCUMENT_SOURCE_CURRENT_CHANGED',409);
  const snapshot={scope:{...scope,documentRef:{...scope.documentRef}},sourceRootRef:o.sourceRootRef,sourceSnapshotRef:o.ref,blobHash:o.blobHash,artifactRef:null,registrationRef:o.registrationRef,connectorRef:connectorRef(r,Number(r.generation)),proofRef:o.proofRef,observedAt:o.observedAt,expiresAt:o.expiresAt};
  return{ref:{id:o.ref.id,version:1,contentHash:contentHash(canonicalJson(snapshot as any))},snapshot};
 };
 const read:DocumentSourceObservationPort['read']=async(db,actor,scope,snapshotRef)=>{
  const o=(await db.query('SELECT anvil.source_file_read($1,$2,$3,$4,$5) AS v',[...who(actor,scope.projectId),snapshotRef.id])).rows[0].v as Observed|null;
  if(!o||!refV1(o.ref)||!same(o.ref,snapshotRef)||o.sourceRootRef.id!==scope.sourceRootId||o.relativePath!==scope.relativePath)throw new AuthFailure('DOCUMENT_SOURCE_OBSERVATION_EXPIRED',409);return record(db,scope,o);
 };
 return{
  read,
  current:(db,actor,v,signal)=>read(db,actor,v.snapshot.scope,v.snapshot.sourceSnapshotRef,signal),
  /** 고를 수 있는 관측. 새 것부터 준다. */
  options:async(db:PoolClient,actor:AuthenticatedIdentity,scope:Omit<ObservationScope,'relativePath'>&{relativePath:string|null},position:{at:string;id:string}|null,limit:number)=>{
   const rows=(await db.query('SELECT anvil.source_file_options($1,$2,$3,$4,$5,$6,$7,$8,$9) AS v',[...who(actor,scope.projectId),scope.sourceRootId,scope.relativePath,position?.at??null,position?.id??null,limit+1])).rows[0].v as Observed[],items=[];
   for(const o of rows.slice(0,limit))items.push({label:'PC에서 읽음',record:await record(db,{...scope,relativePath:o.relativePath},o)});return{items,hasMore:rows.length>limit};
  },
 } satisfies DocumentSourceObservationPort&Record<string,unknown>;
}
