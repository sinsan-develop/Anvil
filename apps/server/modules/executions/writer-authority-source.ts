import {createHash,randomUUID,verify} from 'node:crypto';
import type {PoolClient} from 'pg';
import {canonicalJson} from '../../../../contracts/canonical.ts';
import {cloneV1,recordV1,refV1,type RuntimeRefV1} from '../../../../contracts/runtime/validation-v1.ts';
import {readSourceScopesV1} from '../../../../contracts/runtime/source-scope-v1.ts';
import {readWriterEvent,readWriterHead,readWriterReport,writerFail,writerHash,writerSame,type WriterReport,type WriterSubject} from '../../../../contracts/runtime/project-writer-authority-v1.ts';
import {readWriterFactsV1,readWriterRequestReadV1,readWriterRuntimeV1,writerAssertionOf,writerFactsHash,writerRequestReadBytes,writerRuntimeHash,type WriterRuntimeV1} from '../../../../contracts/runtime/writer-connector-v1.ts';
import {AuthFailure,type AccessRepository,type AuthenticatedIdentity} from '../access/repository.ts';
import {sessionIsActive} from '../access/service.ts';
import {canonicalBase64,publicKeyFingerprint,readHostPublicKey} from '../connections/registration-proof.ts';
import {registrationRef} from '../connections/project-registrations.ts';
import {ProjectSourceRoots} from '../connections/project-source-roots.ts';
import {NativePreparationCryptoSource} from './native-preparation-crypto-source.ts';
import {NativePreparationStore} from './native-preparation-store.ts';
import {ProjectNativePreparations,type NativePreparationSource} from './project-native-preparations.ts';
import {ProjectWriterAuthorityRepository,verifyWriterObservationSignature,writerVacant,type WriterConfig,type WriterModelEvidence,type WriterPersistenceSource} from './project-writer-authority.ts';

const constantRef=(id:string,value:unknown):RuntimeRefV1=>({id,version:1,contentHash:writerHash(value)});
/** 준비 기록의 통신 정보. PC가 등록 키로 서명해 요청을 가져가는 이 방식 하나뿐이다. */
const channelProfileRef=constantRef('c2000000-0000-4000-8000-000000000001',{channel:'REGISTERED_CONNECTOR_SIGNED_POLL',version:1});
/** 실행 부품 자리에 들어가는 Codex 실행 정보. 버전이나 해시가 바뀌면 참조도 바뀌어 예약이 거절된다. */
export const writerRuntimeRef=(runtime:WriterRuntimeV1):RuntimeRefV1=>({id:'c2000000-0000-4000-8000-000000000002',version:1,contentHash:writerRuntimeHash(runtime)});

/** 등록의 expires_at은 등록 절차의 기한이라 보지 않는다. 믿어도 되는지는 active로만 판단한다(DB의 writer_access_registration과 같은 함수). 로그인이 끝나도 연결은 남고, 사람의 명령은 저장소가 로그인을 따로 확인한다. */
export async function registrationRow(db:Pick<PoolClient,'query'>,pid:string,id:string){
 const rows=(await db.query('SELECT r.*,h.public_key_spki,h.status AS connector_status,h.revoked_at AS connector_revoked_at,anvil.writer_registration_state(r.id) AS trust FROM anvil.connector_registrations r JOIN anvil.connectors h ON h.project_id=r.project_id AND h.id=r.connector_id AND h.registration_id=r.id WHERE r.project_id=$1 AND r.id=$2',[pid,id])).rows;
 if(rows.length!==1)return writerFail('WRITER_REGISTRATION_CONFLICT');const r=rows[0];
 return{ref:registrationRef(r),connectorId:r.connector_id as string,fingerprint:r.expected_host_fingerprint as string,spki:r.public_key_spki as string,revoked:r.state==='REVOKED',paused:r.trust==='PAUSED',active:r.state==='ISSUED'&&r.revoked_at===null&&r.connector_status==='TRUSTED'&&r.connector_revoked_at===null&&r.trust==='TRUSTED'};
}
const readState=async(db:Pick<PoolClient,'query'>,actor:AuthenticatedIdentity,pid:string)=>(await db.query('SELECT anvil.writer_authority_read($1,$2,$3,$4) AS state',[actor.authSession!.id,actor.actorId,actor.clientId,pid])).rows[0].state;

/** 같은 거래 안에서 서명과 사실을 확인한 보고만 저장소에 근거로 넘긴다. */
class RegisteredConnectorSource implements WriterPersistenceSource{
 readonly transport='REGISTERED_CONNECTOR' as const;readonly verified=new WeakMap<object,WriterModelEvidence>();
 readonly access:AccessRepository;constructor(access:AccessRepository){this.access=access;}
 configuration:WriterPersistenceSource['configuration']=async(db,pid,context)=>{
  if(!context)return writerFail('WRITER_AUTHORITY_UNAVAILABLE');const {actor,command}=context,state=await readState(db,actor,pid),last=state.events.at(-1)?.snapshot,head=state.head?.snapshot??null;
  const payload=command?.operation==='establishProjectWriterBoundary'?command.payload:null,epoch=(head?.authorityEpoch??0)+1;
  /** 이전 등록의 회차를 새 등록이 잇는다. 이전 등록이 해제됐어야 하고, 남은 쓰기 권한은 같은 PC만 회수할 수 있다. */
  const takeOver=async(next:{ref:RuntimeRefV1;fingerprint:string})=>{const held=state.events.find((e:any)=>writerSame(e.ref,head.currentEventRef)).snapshot;if(!writerVacant(state.head)&&held.hostFingerprint!==next.fingerprint)return writerFail('WRITER_PREVIOUS_PC_REQUIRED');if(!(await registrationRow(db,pid,head.registrationRef.id)).revoked)return writerFail('WRITER_REGISTRATION_CONFLICT');};
  if(head&&command?.operation==='revokeProjectWriterAuthority'&&refV1(command.payload.registrationRef)&&command.payload.registrationRef.id!==head.registrationRef.id){
   const next=await registrationRow(db,pid,command.payload.registrationRef.id);await takeOver(next);const held=state.events.find((e:any)=>writerSame(e.ref,head.currentEventRef)).snapshot;
   return{projectId:pid,installationId:this.access.installationId,authorityEpoch:epoch,registrationRef:next.ref,hostFingerprint:next.fingerprint,sourceScopes:held.sourceScopes};
  }
  if(payload&&(head===null||payload.authorityEpoch===epoch)){
   // 폴더 범위는 지금 유효한 폴더 선언에서만 온다. 관측·기준 자리도 같은 선언을 가리키며, 실제 폴더를 읽어 확인했다는 뜻이 아니다.
   if(!refV1(payload.registrationRef))return writerFail();const registration=await registrationRow(db,pid,payload.registrationRef.id),scopes=readSourceScopesV1(payload.sourceScopes);
   for(const s of scopes){const root=await new ProjectSourceRoots(this.access).read(db as PoolClient,actor,pid,s.sourceRootRef.id,s.sourceRootRef.version);if(!root.rawAllowed||root.status!=='DECLARED'||root.headVersion!==s.sourceRootRef.version||!writerSame(root.ref,s.sourceRootRef)||root.snapshot.declaration.connectorId!==registration.connectorId||s.mappingRef!==null||!writerSame(s.observationRef,root.ref)||!writerSame(s.baselineRef,root.ref))throw new AuthFailure('WRITER_SOURCE_NOT_CURRENT',412);}
   if(head&&registration.ref.id!==head.registrationRef.id)await takeOver(registration);
   // 같은 등록이 회차를 올리는 이유는 폴더 변경뿐이다. 이미 연 새 회차를 끝내지 못했으면 이어서 확인한다.
   else if(head&&writerHash(scopes)===head.scopeHash&&last.authorityEpoch===head.authorityEpoch)return writerFail('WRITER_CURRENT_CONFLICT');
   return{projectId:pid,installationId:this.access.installationId,authorityEpoch:epoch,registrationRef:registration.ref,hostFingerprint:registration.fingerprint,sourceScopes:scopes};
  }
  if(!last)throw new AuthFailure('WRITER_BOUNDARY_REQUIRED',409);
  return{projectId:pid,installationId:this.access.installationId,authorityEpoch:last.authorityEpoch,registrationRef:last.registrationRef,hostFingerprint:last.hostFingerprint,sourceScopes:last.sourceScopes};
 };
 current:WriterPersistenceSource['current']=async(db,actor,input)=>{
  const c=input.config!,r=await registrationRow(db,c.projectId,c.registrationRef.id),account=(await db.query('SELECT * FROM anvil.quota_account($1,$2,$3,$4)',[actor.authSession!.id,actor.actorId,actor.clientId,c.projectId])).rows[0],used=Number(account?.used_bytes),held=Number(account?.held_bytes);
  // subject·control·session·policy·approval은 저장소가 실제 행으로 덮어쓴다.
  return{subject:null,role:'OWNER',control:null,policy:null,approval:null,session:{status:'ACTIVE',reauthenticatedAt:new Date(actor.reauthUntil instanceof Date?actor.reauthUntil.getTime()-300000:0).toISOString()},
   registration:{ref:r.ref,installationId:this.access.installationId,hostFingerprint:r.fingerprint,status:r.active?'ACTIVE':'REVOKED',expiresAt:actor.authSession!.absoluteExpiresAt},scopeHash:writerHash(c.sourceScopes),
   provenance:{ref:constantRef(c.projectId,{installationId:this.access.installationId,projectId:c.projectId}),projectId:c.projectId,installationId:this.access.installationId,historyHash:input.historyHash,origin:'NEW_PROJECT'},
   quota:{state:account?.coverage_state,usedBytes:used,heldBytes:held,proofRef:constantRef(c.projectId,{generation:String(account?.generation),used,held})}} as any;
 };
 allocate:WriterPersistenceSource['allocate']=count=>Array.from({length:count},()=>randomUUID());
 preparation:WriterPersistenceSource['preparation']=async()=>writerFail('WRITER_PREPARATION_UNAVAILABLE');
 observe:WriterPersistenceSource['observe']=async(db,_actor,report)=>{const evidence=this.verified.get(db);if(!evidence||!writerSame(evidence.report,report))return writerFail('WRITER_PROOF_INVALID');return cloneV1(evidence) as unknown as WriterModelEvidence;};
}

/** 준비 기록 표도 앱 역할에 닫혀 있다. 원래 검사는 그대로 쓰고 표 접근만 DB 함수로 바꾼다. */
class FunctionPreparationStore extends NativePreparationStore{
 #through(db:PoolClient,actor:AuthenticatedIdentity,pid:string,preparationId:string,change?:Record<string,unknown>):PoolClient{
  const read=async()=>(await db.query('SELECT anvil.writer_authority_read($1,$2,$3,$4,$5) AS state',[actor.authSession!.id,actor.actorId,actor.clientId,pid,preparationId])).rows[0].state;
  return Object.freeze({query:async(sql:string,args:any[]=[])=>{
   if(sql.startsWith('SELECT canonical_bytes FROM anvil.native_preparation_authorities'))return{rows:(await read()).usage.map((n:number)=>({canonical_bytes:n}))};
   if(sql==='SELECT * FROM anvil.native_preparation_authorities WHERE project_id=$1 AND intent_id=$2'){const row=(await read()).row;return{rows:row?[row]:[]};}
   if(sql==='SELECT * FROM anvil.native_preparation_authority_events WHERE project_id=$1 AND authority_id=$2 ORDER BY sequence')return{rows:(await read()).events};
   if(sql.startsWith('INSERT INTO anvil.native_preparation_authorities(')&&change){change.authority={ref:{id:args[1],version:1,contentHash:args[2]},snapshot:JSON.parse(args[3]),preparationRef:{id:args[4],version:1,contentHash:args[5]},preparationIntent:JSON.parse(args[6])};change.credentialDigest=args[7];change.command=args[8];return{rowCount:1,rows:[]};}
   if(sql.startsWith('INSERT INTO anvil.native_preparation_authority_events(')&&change){const {command,...rest}=change;await db.query('SELECT anvil.writer_authority_human_write($1,$2,$3,$4,$5,$6::jsonb)',[actor.authSession!.id,actor.actorId,actor.clientId,pid,command,canonicalJson({...rest,event:{ref:{id:args[1],version:1,contentHash:args[5]},snapshot:JSON.parse(args[6])}})]);return{rowCount:1,rows:[]};}
   if(sql.includes('native_preparation_authorit'))throw Error('NATIVE_TABLE_ACCESS_DENIED');return db.query(sql,args);
  }}) as unknown as PoolClient;
 }
 override async insert(...[db,actor,intent,authority,digest,eventId,check,scope]:Parameters<NativePreparationStore['insert']>){if(scope!==undefined)return super.insert(db,actor,intent,authority,digest,eventId,check,scope);return super.insert(this.#through(db,actor,intent.scope.projectId,intent.intentId,{}),actor,intent,authority,digest,eventId,check);}
 override async read(...[db,pid,id,actor]:Parameters<NativePreparationStore['read']>){return super.read(this.#through(db,actor,pid,id),pid,id,actor);}
}

/** 예약에 붙일 준비 기록의 공급부. 경계 근거를 만든 실행 정보가 지금 설정과 같을 때만 선택지를 내놓는다. */
function preparationSource(access:AccessRepository,writer:ProjectWriterAuthorityRepository,runtime:WriterRuntimeV1):NativePreparationSource{
 const crypto=new NativePreparationCryptoSource(),factory=writerRuntimeRef(runtime);
 const checked=async(db:PoolClient,actor:AuthenticatedIdentity,pid:string,evidenceRefs:RuntimeRefV1[])=>{const state=await readState(db,actor,pid);for(const ref of evidenceRefs){const event=state.events.find((e:any)=>writerSame(e.ref,ref));if(event?.snapshot.payload.proofRef.contentHash!==factory.contentHash)throw new AuthFailure('NATIVE_SOURCE_UNAVAILABLE',503);}};
 return{transport:'REGISTERED_CONNECTOR',allocate:n=>crypto.allocate(n),
  options:async(db,actor,pid)=>{const v=await writer.nativePreparationOptions(db as PoolClient,actor,pid);await checked(db as PoolClient,actor,pid,v.evidenceRefs);const r=await registrationRow(db,pid,v.head.snapshot.registrationRef.id);
   return{installationId:access.installationId,writerHead:v.head,observedAt:v.observedAt,expiresAt:v.expiresAt,items:[{registrationRef:v.head.snapshot.registrationRef,nativeFactoryRef:factory,label:`Codex ${runtime.version}`,sourceScopes:v.sourceScopes,support:r.active?'VERIFIED_PREPARATION_SUPPORTED':'UNVERIFIED',evidenceRefs:v.evidenceRefs,expiresAt:v.expiresAt}]};},
  current:async(db,actor,command)=>{const v=await writer.nativePreparationCurrent(db,actor,command);await checked(db,actor,command.projectId,v.evidenceRefs);const r=await registrationRow(db,command.projectId,v.head.snapshot.registrationRef.id);if(!r.active)throw new AuthFailure('NATIVE_CONTEXT_CHANGED',409);
   return{registrationRef:v.head.snapshot.registrationRef,nativeFactoryRef:factory,sourceScopeHash:v.head.snapshot.scopeHash,hostPublicKeyFingerprint:v.hostPublicKeyFingerprint,channelProfileRef,expiresAt:v.expiresAt};},
  // 이 방식에는 전달할 비밀이 없다. 준비 기록이 요구하는 해시 자리만 채우고 원값은 바로 버린다.
  credential:(db,actor,input)=>crypto.credential(db,actor,{...input,acceptSecret:()=>{}})};
}

const notExtendable=new Set(['WRITER_AUTH_REQUIRED','WRITER_POLICY_DENIED','WRITER_CURRENT_CONFLICT']);
/** 등록된 PC의 두 요청만 받는다: 답할 요청 조회와 관측 보고. 둘 다 등록 키의 서명으로 확인한다. */
export class WriterConnectorService{
 readonly persistence:ProjectWriterAuthorityRepository;readonly preparations:ProjectNativePreparations;readonly runtime:WriterRuntimeV1;readonly access:AccessRepository;#source:RegisteredConnectorSource;
 constructor(access:AccessRepository,runtime:unknown){this.access=access;this.runtime=readWriterRuntimeV1(runtime);this.#source=new RegisteredConnectorSource(access);this.persistence=new ProjectWriterAuthorityRepository(this.#source);this.preparations=new ProjectNativePreparations(access,this.persistence,preparationSource(access,this.persistence,this.runtime),new FunctionPreparationStore());}
 async #transaction<T>(work:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await this.access.pool.connect();let broken:Error|undefined;
  try{await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='5s'");await db.query("SET LOCAL lock_timeout='2s'");const value=await work(db);await db.query('COMMIT');return value;}
  catch(error){try{await db.query('ROLLBACK');}catch(e){broken=e as Error;}throw error;}finally{db.release(broken);}
 }
 async #actor(db:PoolClient,subject:WriterSubject):Promise<AuthenticatedIdentity>{
  const s=(await db.query('SELECT s.*,u.status AS user_status,u.server_owner,u.revoked_at AS user_revoked_at,u.credential_generation AS current_generation,c.revoked_at AS client_revoked_at,clock_timestamp() AS now FROM anvil.auth_sessions s JOIN anvil.users u ON u.id=s.user_id JOIN anvil.clients c ON c.id=s.client_id AND c.user_id=s.user_id WHERE s.id=$1 AND s.user_id=$2 AND s.client_id=$3 FOR UPDATE OF u,s,c',[subject.humanSessionId,subject.userId,subject.clientId])).rows[0];
  // 이 로그인으로 시작한 파일 작업이 있으면 그 임무의 기한까지는 로그인 시간이 지난 것만 봐준다. DB도 같은 사실을 다시 확인한다.
  const until:Date|null=s?(await db.query("SELECT anvil.agent_work_until($1,$2,$3) AS until,set_config('anvil.work_extension',$1::text,true)",[subject.humanSessionId,subject.userId,subject.clientId])).rows[0].until:null;
  if(until)for(const k of ['idle_expires_at','absolute_expires_at'] as const)if(s[k]<until)s[k]=until;
  if(!s||s.user_status!=='ACTIVE'||Number(s.current_generation)!==subject.credentialGeneration||!sessionIsActive({idleExpiresAt:s.idle_expires_at,absoluteExpiresAt:s.absolute_expires_at,revokedAt:s.revoked_at,userRevokedAt:s.user_revoked_at,clientRevokedAt:s.client_revoked_at,credentialGeneration:Number(s.credential_generation),currentCredentialGeneration:Number(s.current_generation)},s.now))return writerFail('WRITER_AUTH_REQUIRED');
  return Object.freeze({actorId:subject.userId,clientId:subject.clientId,serverOwner:s.server_owner,credentialGeneration:subject.credentialGeneration,reauthUntil:s.reauth_until,authSession:Object.freeze({id:subject.humanSessionId,idleExpiresAt:s.idle_expires_at.toISOString(),absoluteExpiresAt:s.absolute_expires_at.toISOString()})});
 }
 async #read(db:PoolClient,registrationId:string){const s=(await db.query('SELECT anvil.writer_authority_connector_read($1) AS state',[registrationId])).rows[0].state;return{projectId:s.projectId as string,subject:s.subject as WriterSubject|null,head:s.head===null?null:readWriterHead(s.head),requests:(s.requests as unknown[]).map(readWriterEvent)};}
 async #registered(db:PoolClient,pid:string,ref:RuntimeRefV1){const r=await registrationRow(db,pid,ref.id);if(!r.active||!writerSame(r.ref,ref)||publicKeyFingerprint(r.spki)!==r.fingerprint)return writerFail('WRITER_REGISTRATION_CONFLICT');return r;}
 async requests(body:unknown){
  if(!recordV1(body,['request','signature']))return writerFail();const request=readWriterRequestReadV1(body.request);if(request.installationId!==this.access.installationId)return writerFail('WRITER_REGISTRATION_CONFLICT');
  // 화면 요청과 같이 로그인 → 프로젝트 순서로 잠근다. 그래서 누구의 요청인지 먼저 읽고, 고쳐 쓸 때는 새 거래에서 로그인부터 잠근다.
  const run=(subject:WriterSubject|null,extend=true)=>this.#transaction<{subject:WriterSubject}|{value:unknown}>(async db=>{
   const actor=subject&&await this.#actor(db,subject),now=Date.now();
   const signed=(spki:string)=>{try{return Date.parse(request.issuedAt)<=now+5000&&Date.parse(request.expiresAt)>now&&verify('sha256',writerRequestReadBytes(request),{key:readHostPublicKey(spki),dsaEncoding:'ieee-p1363'},canonicalBase64(body.signature,64));}catch{return false;}};
   // 해제했거나 잠시 멈춘 사실은 그 PC의 키로 서명한 요청에만 알려 준다. 나머지는 이유를 구별하지 않는다.
   const known=await registrationRow(db,request.projectId,request.registrationRef.id);if((known.revoked||known.paused)&&signed(known.spki))return writerFail(known.revoked?'WRITER_REGISTRATION_REVOKED':'WRITER_REGISTRATION_PAUSED');
   const r=await this.#registered(db,request.projectId,request.registrationRef);if(!signed(r.spki))return writerFail('WRITER_PROOF_INVALID');
   let state=await this.#read(db,r.ref.id);if(state.projectId!==request.projectId)return writerFail('WRITER_REGISTRATION_CONFLICT');
   if(extend&&state.head?.snapshot.phase==='ACTIVE'&&Date.parse(state.head.snapshot.expiresAt)>now&&!state.requests.length&&state.subject){if(!actor||!writerSame(state.subject,subject))return{subject:state.subject};const {requestRefs}=await this.persistence.requestExtension(db,actor,state.projectId) as {requestRefs:unknown[]};if(requestRefs.length)state=await this.#read(db,r.ref.id);}
   return{value:{schemaVersion:1,projectId:state.projectId,installationId:this.access.installationId,runtime:this.runtime,head:state.head,requests:state.requests,observedAt:new Date(now).toISOString()}};
  });
  let result=await run(null);
  // 예약한 로그인이 끝났거나 권한이 없으면 연장하지 않는다. PC는 기한까지만 쓰고 멈추면 되므로 오류 대신 지금 상태를 준다.
  if('subject'in result)try{result=await run(result.subject);}catch(error){if(!(error instanceof AuthFailure&&error.statusCode<500)&&!notExtendable.has((error as Error).message))throw error;result=await run(null,false);}
  return 'value'in result?result.value:writerFail('WRITER_REQUEST_CONFLICT');
 }
 async observe(body:unknown){
  if(!recordV1(body,['report','facts','signature']))return writerFail();const report:WriterReport=readWriterReport(body.report),facts=readWriterFactsV1(body.facts);if(report.factsHash!==writerFactsHash(facts))return writerFail('WRITER_PROOF_INVALID');
  // 버전이나 파일 해시가 설정과 다르면 어떤 상태도 바꾸지 않는다. 다시 확인해 설정을 고친 뒤에만 진행된다.
  if(!writerSame(facts.runtime,this.runtime))return writerFail('WRITER_RUNTIME_CHANGED');
  const run=(subject:WriterSubject|null)=>this.#transaction<{subject:WriterSubject}|{value:unknown}>(async db=>{
   const actor=subject&&await this.#actor(db,subject),r=await this.#registered(db,report.projectId,report.registrationRef);verifyWriterObservationSignature(r.spki,body.signature,report,report,r.fingerprint,Date.now());
   const state=await this.#read(db,r.ref.id),request=state.requests.find(e=>writerSame(e.ref,report.requestRef));if(!request||state.projectId!==report.projectId)return writerFail('WRITER_REQUEST_CONFLICT');
   const assertion=writerAssertionOf(report.purpose,request.snapshot.payload.stage??null,facts);if(!assertion)return writerFail('WRITER_NOT_CONFIRMED');
   if(!actor)return{subject:request.snapshot.subject};if(!writerSame(request.snapshot.subject,subject))return writerFail('WRITER_REQUEST_CONFLICT');
   const signature=createHash('sha256').update(String(body.signature)).digest('hex'),id=signature.slice(0,8)+'-'+signature.slice(8,12)+'-4'+signature.slice(13,16)+'-8'+signature.slice(17,20)+'-'+signature.slice(20,32);
   const evidence:WriterModelEvidence={transport:'REGISTERED_CONNECTOR',report,proofRef:{id,version:1,contentHash:writerRuntimeHash(facts.runtime)},factsRef:{id,version:1,contentHash:report.factsHash},assertion,credentialPurpose:report.purpose,registrationRef:report.registrationRef,observerRef:report.observerRef};
   this.#source.verified.set(db,evidence);try{return{value:await this.persistence.acceptObservation(db,actor,report)};}finally{this.#source.verified.delete(db);}
  });
  let result=await run(null);if('subject'in result)result=await run(result.subject);return 'value'in result?result.value:writerFail('WRITER_REQUEST_CONFLICT');
 }
}
export type {WriterConfig};
