import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,readdir,realpath,rename,rm,stat,type FileHandle} from 'node:fs/promises';
import path from 'node:path';
import type {PoolClient} from 'pg';
import {canonicalJson,contentHash} from '../../../../contracts/canonical.ts';
import {recordV1,refV1,uuidV1} from '../../../../contracts/runtime/validation-v1.ts';
import {AccessRepository,AuthFailure,type AuthenticatedIdentity} from '../access/repository.ts';
import {currentProjectController,persistProjectReceipt,projectMember,projectReplay,recordProjectDenial,type ProjectCommand} from '../access/project-command.ts';
import {ArtifactStore} from '../../storage/artifact-store.ts';
import {assertStoredArtifactReadable} from '../../storage/sensitive-inspection.ts';
import {BackupFileError,BackupWriter,backupLimits,checkBackup,sha256,type BackupLink,type BackupManifest} from './project-backup-file.ts';

/** 담지 않는 표와 이유. 여기에도 없고 읽을 수도 없는 표가 생기면 백업을 실패시킨다. 조용히 빠뜨리지 않는다. */
const auth='로그인·PC 연결 인증 정보라서 넣지 않습니다. 옮긴 곳에서 다시 연결합니다.',live='지금 실행 중인 권한과 예약이라서 넣지 않습니다. 복원해도 실행은 되살아나지 않습니다.',closed='이 계정으로 읽을 수 없는 내부 기록입니다. 승인 요청과 결정은 들어 있습니다.';
export const excludedTables:Readonly<Record<string,string>>=Object.freeze(Object.fromEntries([
 ...['connector_credentials','connector_registration_challenges','connector_registrations','connectors','source_read_credentials','source_read_challenges','execution_credentials','execution_challenges','installation_key_attempts','installation_key_failure_limits','installation_key_state_history','installation_key_states','installation_key_wrappings','installation_resource_events','installation_resource_intents','installation_resource_versions','installation_resources','native_channel_profile_heads','native_channel_profile_versions'].map(t=>[t,auth]),
 ...['project_writer_authority_events','project_writer_authority_heads','native_preparation_authorities','native_preparation_authority_events','native_preparation_ownership_bindings','native_preparation_ownership_results','native_receive_heads','native_receive_records','native_receive_security_aggregates','native_receive_storage_reservations','native_receive_tickets','execution_ownership_anchors','execution_ownership_bindings','execution_ownership_events','execution_ownership_heads','execution_ownership_observations','normal_start_preparation_admissions','normal_start_preparation_claims','normal_start_preparation_dispatches','normal_start_preparation_peer_results','writer_claims','delivery_outbox','project_control','project_storage_accounts','project_storage_reservations','fn01_project_quota','fn15_storage_anchors','fn15_storage_reservations','fn75_project_setup_reservations'].map(t=>[t,live]),
 ...['environment_approval_candidates','source_content_observations','source_content_policy_events','source_content_policy_management_origins','source_content_requests','source_content_verifications'].map(t=>[t,closed]),
]));
/** 프로젝트 밖에 있지만 이 프로젝트를 읽는 데 필요한 자료. 다른 프로젝트·사용자의 것은 고르지 않는다. */
const usedForms='SELECT * FROM anvil.form_versions v WHERE EXISTS(SELECT 1 FROM anvil.form_definitions d WHERE d.id=v.definition_id AND d.project_id=$1) OR EXISTS(SELECT 1 FROM anvil.document_versions x WHERE x.project_id=$1 AND x.form_definition_id=v.definition_id AND x.form_version=v.version) OR EXISTS(SELECT 1 FROM anvil.document_imports x WHERE x.project_id=$1 AND x.form_definition_id=v.definition_id AND x.form_version=v.version)',usedMethods='SELECT * FROM anvil.methodology_versions v WHERE EXISTS(SELECT 1 FROM anvil.methodology_definitions d WHERE d.id=v.definition_id AND d.project_id=$1) OR EXISTS(SELECT 1 FROM anvil.project_methodologies x WHERE x.project_id=$1 AND x.source_definition_id=v.definition_id AND x.source_version=v.version)';
const common:readonly (readonly [string,string])[]=[
 ['projects','SELECT * FROM anvil.projects WHERE id=$1'],
 ['users','SELECT id,display_name FROM anvil.users WHERE id IN(SELECT user_id FROM anvil.project_members WHERE project_id=$1)'],
 ['authorization_receipts',"SELECT * FROM anvil.authorization_receipts WHERE scope_kind='PROJECT' AND scope_id=$1"],
 ['project_drafts','SELECT * FROM anvil.project_drafts WHERE consumed_project_id=$1'],
 ['form_versions',usedForms],['form_definitions',`SELECT * FROM anvil.form_definitions WHERE project_id=$1 OR id IN(SELECT definition_id FROM(${usedForms}) u)`],
 ['methodology_versions',usedMethods],['methodology_definitions',`SELECT * FROM anvil.methodology_definitions WHERE project_id=$1 OR id IN(SELECT definition_id FROM(${usedMethods}) u)`],
 ['authoring_standard_versions','SELECT * FROM anvil.authoring_standard_versions'],
];
const lines=(name:string,source:string)=>`SELECT '${name}'::text AS name,count(*) AS rows,COALESCE(string_agg(v,E'\\n' ORDER BY v COLLATE "C"),'') AS body FROM(SELECT to_jsonb(x)::text v FROM(${source}) x) q`;
type Collected={name:string;rows:number;body:Buffer}[];
/** 한 문장으로 모두 읽어 같은 시점의 기록만 담는다. */
async function collect(db:PoolClient,actor:AuthenticatedIdentity,pid:string):Promise<{tables:Collected;links:BackupLink[];databaseVersion:string}>{
 await db.query("SELECT set_config('anvil.actor_id',$1,true),set_config('anvil.client_id',$2,true)",[actor.actorId,actor.clientId]);
 const special=new Set(common.map(([name])=>name)),all=(await db.query("SELECT c.relname AS name,has_table_privilege(c.oid,'SELECT') AS open FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='project_id' AND NOT a.attisdropped WHERE c.relnamespace='anvil'::regnamespace AND c.relkind='r' ORDER BY 1")).rows as {name:string;open:boolean}[];
 const wanted=all.filter(t=>!Object.hasOwn(excludedTables,t.name)),open=wanted.filter(t=>t.open&&!special.has(t.name)).map(t=>t.name);
 const rows=(await db.query([...open.map(t=>lines(t,`SELECT * FROM anvil."${t}" WHERE project_id=$1`)),...common.map(([name,sql])=>lines(name,sql)),'SELECT name,rows,body FROM anvil.project_backup_closed_rows($2,$3,$4,$1)'].join('\nUNION ALL\n'),[pid,actor.authSession!.id,actor.actorId,actor.clientId])).rows as {name:string;rows:string;body:string}[];
 const tables=rows.map(r=>({name:r.name,rows:Number(r.rows),body:Buffer.from(r.body)})).sort((a,b)=>a.name<b.name?-1:1),names=new Set(tables.map(t=>t.name));
 if(names.size!==tables.length||wanted.some(t=>!names.has(t.name)))throw new AuthFailure('BACKUP_TABLE_UNCLASSIFIED',503);
 if(tables.some(t=>t.body.length>backupLimits.rowBytes))throw new AuthFailure('BACKUP_TOO_LARGE',413);
 // 공용 양식·방법론 표는 이 프로젝트에 필요한 행만 담으므로 그 표들끼리의 참조는 확인 대상이 아니다.
 const links=((await db.query("SELECT DISTINCT c.relname::text AS table,(SELECT array_agg(a.attname::text ORDER BY k.n) FROM unnest(f.conkey) WITH ORDINALITY k(i,n) JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=k.i) AS columns,p.relname::text AS parent,(SELECT array_agg(a.attname::text ORDER BY k.n) FROM unnest(f.confkey) WITH ORDINALITY k(i,n) JOIN pg_attribute a ON a.attrelid=f.confrelid AND a.attnum=k.i) AS \"parentColumns\" FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_class p ON p.oid=f.confrelid WHERE f.contype='f' AND f.connamespace='anvil'::regnamespace ORDER BY 1,3,2,4")).rows as BackupLink[]).filter(l=>names.has(l.table)&&names.has(l.parent)&&!(special.has(l.table)&&special.has(l.parent)));
 const databaseVersion=(await db.query('SELECT max(id) AS id FROM anvil.schema_migrations')).rows[0].id as string;return{tables,links,databaseVersion};
}
interface Saved{ref:{id:string;version:1;contentHash:string};createdAt:string;bytes:number;rows:number;files:number;documents:number;skippedFiles:number;checkedLinks:number}
const saved=(v:any):Saved=>({ref:v.ref,createdAt:v.createdAt,bytes:v.bytes,rows:v.rows,files:v.files,documents:v.documents,skippedFiles:v.skippedFiles,checkedLinks:v.checkedLinks});
const explain=(error:unknown):never=>{if(error instanceof BackupFileError)throw new AuthFailure(error.code,409);const code=(error as NodeJS.ErrnoException)?.code;if(code==='ENOSPC'||code==='EDQUOT')throw new AuthFailure('BACKUP_STORAGE_FULL',507);if(code==='ENOENT')throw new AuthFailure('BACKUP_FILE_MISSING',404);throw error;};

/** 프로젝트 하나의 기록과 원본을 파일 하나로 만들고, 별도 폴더에 풀어 검사한 것만 성공으로 남긴다. */
export class ProjectFullBackups{
 readonly access:AccessRepository;#root:string|undefined;#artifacts:ArtifactStore|undefined;
 constructor(access:AccessRepository,artifactRoot?:string,exportRoot?:string){this.access=access;this.#root=exportRoot;this.#artifacts=artifactRoot?new ArtifactStore(artifactRoot):undefined;}
 async #folder(pid:string,create:boolean){
  if(!this.#root||!this.#artifacts)throw new AuthFailure('BACKUP_STORAGE_UNCONFIGURED',503);let at=this.#root;
  for(const part of ['','full-backups',pid]){if(part){at=path.join(at,part);if(create)try{await mkdir(at,{mode:0o700});}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}}const s=await lstat(at);if(!s.isDirectory()||s.isSymbolicLink()||await realpath(at)!==path.resolve(at)||process.platform!=='win32'&&(s.uid!==process.getuid!()||(s.mode&0o077)!==0))throw new AuthFailure('BACKUP_STORAGE_UNSAFE',503);}
  return at;
 }
 async #open(pid:string,id:string):Promise<FileHandle>{return open(path.join(await this.#folder(pid,false),id+'.zip'),constants.O_RDONLY|(constants.O_NOFOLLOW??0));}
 async create(token:string,csrf:string,request:ProjectCommand){
  try{
   if(request.operation!=='createProjectBackup'||request.targetId!==null||request.expectedVersion!==0||request.baselineRefs.length||request.approvalRef!==null||!recordV1(request.payload,[]))throw new AuthFailure('BACKUP_INPUT_INVALID',422);
   const pid=request.projectId;if(!uuidV1(pid))throw new AuthFailure('BACKUP_INPUT_INVALID',422);
   // 이미 볼 수 있는 자료라도 한꺼번에 내보내므로, 제어 중인 소유자가 방금 비밀번호를 확인했을 때만 만든다.
   const permit=async(db:PoolClient,actor:AuthenticatedIdentity)=>{await currentProjectController(db,actor,request);const previous=await projectReplay(db,actor,request);if(previous!==undefined)return previous as any;if(!actor.reauthUntil||actor.reauthUntil.getTime()<=Date.now())throw new AuthFailure('REAUTHENTICATION_REQUIRED',412);return null;};
   const first=await this.access.authenticated(token,csrf,async(db,actor)=>{const previous=await permit(db,actor);if(previous)return{previous} as const;const data=await collect(db,actor,pid),project=(await db.query('SELECT name,clock_timestamp() AS at FROM anvil.projects WHERE id=$1',[pid])).rows[0];return{data,project,actorId:actor.actorId};});
   if('previous' in first)return first.previous;
   const {data,project,actorId}=first,id=randomUUID(),folder=await this.#folder(pid,true),part=path.join(folder,`.${id}.part`),target=path.join(folder,id+'.zip'),trial=path.join(folder,`.${id}.check`);
   // 중간에 꺼져 남은 미완성 파일만 지운다. 완성된 백업은 지우지 않는다.
   for(const name of await readdir(folder))if(/^\.[0-9a-f-]{36}\.(part|check)$/.test(name)&&Date.now()-(await stat(path.join(folder,name))).mtimeMs>3_600_000)await rm(path.join(folder,name),{recursive:true,force:true});
   let kept=false;
   try{
    const file=await open(part,'wx+',0o600);let summary:Saved;
    try{
     const manifest:BackupManifest={schemaVersion:1,kind:'ANVIL_PROJECT_BACKUP',backupId:id,projectId:pid,projectName:project.name,createdAt:(project.at as Date).toISOString(),createdBy:actorId,databaseVersion:data.databaseVersion,tables:data.tables.map(t=>({name:t.name,rows:t.rows,bytes:t.body.length,sha256:sha256(t.body)})),files:[],links:data.links,excluded:[...Object.entries(excludedTables).map(([name,reason])=>({name,reason})),{name:'소스 폴더',reason:'작업 폴더의 파일은 PC에 있고 서버에 없습니다. 저장소에서 따로 보관합니다.'}],skippedFiles:[]};
     const zip=new BackupWriter(file),artifacts=data.tables.find(t=>t.name==='artifacts')!.body;for(const t of data.tables)await zip.add(`data/${t.name}.jsonl`,t.body,true);
     for(const line of artifacts.length?artifacts.toString('utf8').split('\n'):[]){
      const r=JSON.parse(line);if(r.state!=='READY'){manifest.skippedFiles.push({artifactId:r.id,reason:r.state==='QUARANTINED'?'QUARANTINED':'NOT_READY'});continue;}
      let body:Buffer;try{body=await this.#artifacts!.read(pid,r.id,{bytes:Number(r.bytes),contentHash:r.content_hash} as any);}catch{throw new AuthFailure('BACKUP_ORIGINAL_UNREADABLE',503);}
      try{assertStoredArtifactReadable({state:r.state,inspection_json:r.inspection_json},body);}catch(e){if(e instanceof AuthFailure&&e.message==='ARTIFACT_SENSITIVE_CONTENT_SUSPECTED'){manifest.skippedFiles.push({artifactId:r.id,reason:'SENSITIVE_CONTENT_SUSPECTED'});continue;}throw e;}
      await zip.add(`files/${r.id}`,body,false);manifest.files.push({artifactId:r.id,bytes:body.length,sha256:r.content_hash,mediaType:r.media_type});
     }
     const manifestBytes=Buffer.from(canonicalJson(manifest as any));await zip.add('manifest.json',manifestBytes,true);const bytes=await zip.finish(),hash=sha256(manifestBytes);
     const report=await checkBackup(file,{expectedManifestHash:hash,folder:trial});
     summary={ref:{id,version:1,contentHash:hash},createdAt:manifest.createdAt,bytes,rows:report.rows,files:manifest.files.length,documents:report.documents.length,skippedFiles:manifest.skippedFiles.length,checkedLinks:report.checkedLinks};
    }finally{await file.close();await rm(trial,{recursive:true,force:true});}
    await rename(part,target);const {ref,...rest}=summary;
    const result=await this.access.authenticated(token,csrf,async(db,actor)=>{const previous=await permit(db,actor);if(previous)return previous;const done=(await persistProjectReceipt(db,actor,request,ref,{status:'BACKUP_VERIFIED',...rest},null,'OWNER_REAUTHENTICATED_PROJECT_BACKUP')).result;return done;});
    kept=result.data.ref.id===id;return result;
   }catch(error){
    // 저장됐는지 모르는 경우(COMMIT 응답 유실)에는 파일을 남긴다. 분명히 거절된 경우만 지운다.
    if(!(error instanceof AuthFailure)&&!(error instanceof BackupFileError)&&await stat(target).then(()=>true,()=>false))kept=true;return explain(error);
   }finally{await rm(part,{force:true});if(!kept)await rm(target,{force:true});}
  }catch(error){await recordProjectDenial(this.access,token,request.projectId,error);throw error;}
 }
 async #rows(db:PoolClient,actor:AuthenticatedIdentity,pid:string,id:string|null):Promise<Saved[]>{
  if(!uuidV1(pid)||id!==null&&!uuidV1(id))throw new AuthFailure('BACKUP_INPUT_INVALID',422);if((await projectMember(db,actor,pid)).participation!=='OWNER')throw new AuthFailure('NOT_FOUND',404);
  const rows=(await db.query("SELECT result_ref->'data' AS data FROM anvil.commands WHERE scope_kind='PROJECT' AND project_id=$1 AND operation='createProjectBackup' AND state='APPLIED' AND ($2::text IS NULL OR result_ref->'data'->'ref'->>'id'=$2) ORDER BY completed_at DESC,id LIMIT 50",[pid,id])).rows.map(r=>saved(r.data));
  if(rows.some(r=>!refV1(r.ref)))throw new AuthFailure('BACKUP_RECORD_INVALID',503);return rows;
 }
 async list(token:string,pid:string){
  const items=await this.access.authenticated(token,null,(db,actor)=>this.#rows(db,actor,pid,null));
  return{projectId:pid,configured:!!this.#root&&!!this.#artifacts,items:await Promise.all(items.map(async item=>({...item,available:await this.#open(pid,item.ref.id).then(async f=>{try{return(await f.stat()).size===item.bytes;}finally{await f.close();}},()=>false)})))};
 }
 /** 보관된 파일을 다시 검사하고, 지금 프로젝트와 무엇이 달라졌는지 비교한다. 아무것도 바꾸지 않는다. */
 async check(token:string,pid:string,id:string){
  const {item,now}=await this.access.authenticated(token,null,async(db,actor)=>{const [item]=await this.#rows(db,actor,pid,id);if(!item)throw new AuthFailure('NOT_FOUND',404);return{item,now:await collect(db,actor,pid)};});
  try{
   const file=await this.#open(pid,id);
   try{
    const before=new Map<string,Set<string>>(),report=await checkBackup(file,{expectedManifestHash:item.ref.contentHash,visit:(name,all)=>before.set(name,new Set(all))});if(report.manifest.projectId!==pid||report.manifest.backupId!==id)throw new BackupFileError('BACKUP_MANIFEST_CHANGED');
    const changes:{table:string;added:number;gone:number}[]=[];for(const name of new Set([...before.keys(),...now.tables.map(t=>t.name)])){const old=before.get(name)??new Set<string>(),t=now.tables.find(v=>v.name===name),current=new Set(t?.rows?t.body.toString('utf8').split('\n'):[]),added=[...current].filter(v=>!old.has(v)).length,gone=[...old].filter(v=>!current.has(v)).length;if(added||gone)changes.push({table:name,added,gone});}
    return{...item,checkedAt:new Date().toISOString(),documentList:report.documents,excluded:report.manifest.excluded,skipped:report.manifest.skippedFiles,changes};
   }finally{await file.close();}
  }catch(error){return explain(error);}
 }
 async download(token:string,pid:string,id:string){
  const [item]=await this.access.authenticated(token,null,(db,actor)=>this.#rows(db,actor,pid,id));if(!item)throw new AuthFailure('NOT_FOUND',404);
  try{const file=await this.#open(pid,id);if((await file.stat()).size!==item.bytes){await file.close();throw new BackupFileError('BACKUP_FILE_DAMAGED');}return{file,item};}catch(error){return explain(error);}
 }
}
