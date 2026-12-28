/**
 * 저장소는 두 표를 직접 만지지 않고 DB 함수만 부른다. 이 도우미는 함수 호출을 시험용 메모리 표의 읽기·쓰기로 풀어 준다.
 * 함수 안의 권한·종류 검사는 흉내 내지 않는다. 그 검사는 실제 PostgreSQL 통합시험(writer-authority-*)이 맡는다.
 */
const json=(v:unknown)=>JSON.stringify(v),iso=(v:any)=>v instanceof Date?v.toISOString():v,num=(v:any)=>v===null?null:Number(v);
type Query=(sql:string,args:any[])=>Promise<{rows:any[];rowCount?:number|null}>;
const eventOf=(r:any)=>({ref:{id:r.id,version:Number(r.version),contentHash:r.content_hash},snapshot:{schemaVersion:1,purpose:'PROJECT_WRITER_AUTHORITY_EVENT',projectId:r.project_id,authorityEpoch:Number(r.authority_epoch),sequence:Number(r.sequence),kind:r.kind,previousRef:r.previous_ref,leaseId:r.lease_id,executionId:r.execution_id,executionGeneration:num(r.execution_generation),subject:r.subject_json,registrationRef:r.registration_ref,hostFingerprint:r.host_fingerprint,sourceScopes:r.source_scopes_json,scopeHash:r.scope_hash,commandRef:r.command_ref,authorizationReceiptRef:r.authorization_receipt_ref,auditRef:r.audit_ref,requestRef:r.request_ref,nonceDigest:r.nonce_digest,payload:r.payload_json,at:iso(r.at),expiresAt:iso(r.expires_at)}});
const headOf=(r:any)=>({ref:{id:r.id,version:Number(r.head_generation),contentHash:r.content_hash},snapshot:{schemaVersion:1,purpose:'PROJECT_WRITER_AUTHORITY_HEAD',headId:r.id,projectId:r.project_id,authorityEpoch:Number(r.authority_epoch),headGeneration:Number(r.head_generation),currentEventRef:r.current_event_ref,phase:r.phase,leaseId:r.lease_id,executionId:r.execution_id,executionGeneration:num(r.execution_generation),registrationRef:r.registration_ref,scopeHash:r.scope_hash,expiresAt:iso(r.expires_at)}});

export async function throughWriterFunctions(sql:string,args:any[],query:Query):Promise<{rows:any[];rowCount:number}|null>{
 const heads=async(pid:string)=>(await query('SELECT * FROM anvil.project_writer_authority_heads WHERE project_id=$1 FOR UPDATE',[pid])).rows;
 if(sql==='SELECT anvil.writer_authority_read($1,$2,$3,$4) AS state'){const pid=args[3],head=await heads(pid),events=(await query('SELECT * FROM anvil.project_writer_authority_events WHERE project_id=$1 ORDER BY authority_epoch,sequence LIMIT 10001',[pid])).rows;return{rows:[{state:{head:head.length?headOf(head[0]):null,events:events.map(eventOf)}}],rowCount:1};}
 const human=sql.startsWith('SELECT anvil.writer_authority_human_write('),connector=sql.startsWith('SELECT anvil.writer_authority_connector_write(');if(!human&&!connector)return null;
 const change=JSON.parse(args.at(-1)),pid=change.events[0].snapshot.projectId,before=(await heads(pid))[0]??null;
 for(const {ref,snapshot:s} of change.events)await query('INSERT INTO anvil.project_writer_authority_events',[s.projectId,ref.id,s.authorityEpoch,s.sequence,s.kind,json(s.previousRef),ref.contentHash,json(s.payload),s.at,s.expiresAt,s.leaseId,s.executionId,s.executionGeneration,json(s.subject),json(s.registrationRef),s.hostFingerprint,json(s.sourceScopes),s.scopeHash,json(s.commandRef),json(s.authorizationReceiptRef),json(s.auditRef),json(s.requestRef),s.nonceDigest]);
 if(change.head){const {ref,snapshot:s}=change.head,values=[s.projectId,ref.id,s.authorityEpoch,s.headGeneration,json(s.currentEventRef),s.phase,s.leaseId,s.executionId,s.executionGeneration,json(s.registrationRef),s.scopeHash,s.expiresAt,ref.contentHash];
  const saved=before?await query('UPDATE anvil.project_writer_authority_heads',[...values,before.head_generation,before.content_hash]):await query('INSERT INTO anvil.project_writer_authority_heads',values);if(saved.rowCount!==1)throw Error('WRITER_HEAD_CAS_INVALID');}
 return{rows:[{}],rowCount:1};
}
