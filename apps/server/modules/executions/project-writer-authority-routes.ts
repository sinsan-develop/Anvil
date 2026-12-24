import {parseWireJson} from '../../../../contracts/canonical.ts';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {AccessRoutesOptions} from '../access/routes.ts';
import {AuthFailure} from '../access/repository.ts';
import {projectMember,currentProjectController,authorizeMaterial} from '../access/project-command.ts';
import {uuidV1,recordV1} from '../../../../contracts/runtime/validation-v1.ts';
import {writerSame} from '../../../../contracts/runtime/project-writer-authority-v1.ts';
import {WriterAuthorityModel,ProjectWriterAuthorityRepository,isWriterRevoke} from './project-writer-authority.ts';
import {WriterConnectorService} from './writer-authority-source.ts';
export interface WriterAuthorityRoutesOptions{enabled:true;model?:WriterAuthorityModel;persistence?:ProjectWriterAuthorityRepository;/** 실제 등록 PC 연결. 있으면 persistence와 PC 주소를 모두 이것이 맡는다. */connector?:WriterConnectorService;/** 다른 PC에 놓을 설치 파일의 재료. */setup?:import('../connections/connector-setup.ts').ConnectorSetupSource;observationSource?:{transport:'SOURCE_ONLY_MODEL';read(request:FastifyRequest):Promise<unknown>;transaction?(request:FastifyRequest,accept:(db:import('pg').PoolClient,actor:import('../access/repository.ts').AuthenticatedIdentity,report:unknown)=>Promise<unknown>):Promise<unknown>}}
/** 운영자가 다음 행동을 알 수 있도록 실제 연결의 거절 이유를 그대로 내보낸다. 모르는 오류는 감춘다. */
const reasons:Record<string,number>={WRITER_REGISTRATION_CONFLICT:409,WRITER_REGISTRATION_REVOKED:409,WRITER_REGISTRATION_PAUSED:409,WRITER_PREVIOUS_PC_REQUIRED:409,WRITER_CURRENT_CONFLICT:409,WRITER_REQUEST_CONFLICT:409,HEAD_HISTORY_CONFLICT:409,WRITER_COMMAND_CONFLICT:409,WRITER_AUTH_REQUIRED:412,WRITER_POLICY_DENIED:412,WRITER_APPROVAL_INVALID:412,WRITER_DEADLINE:412,WRITER_RUNTIME_CHANGED:412,WRITER_NOT_CONFIRMED:412,WRITER_CAPACITY_EXCEEDED:412,WRITER_PROOF_INVALID:403,WRITER_AUTHORITY_INVALID:422,WRITER_FACTS_INVALID:422,WRITER_RUNTIME_INVALID:422,WRITER_REQUEST_READ_INVALID:422,
 WRITER_ACCESS_DENIED:403,MISSION_INPUT_INVALID:422,MISSION_NOT_FOUND:409,MISSION_EVENT_CONFLICT:409,MISSION_EVENT_GAP:409,MISSION_EXPIRED:409,MISSION_ALREADY_OPEN:409,MISSION_NOT_ANSWERED:409,MISSION_ALREADY_REVIEWED:409};
export const explained=async<T>(work:()=>Promise<T>)=>{try{return await work();}catch(error){const status=error instanceof Error&&!(error instanceof AuthFailure)?reasons[error.message]:undefined;if(status)throw new AuthFailure((error as Error).message,status);throw error;}};
const unavailable=():never=>{throw new AuthFailure('WRITER_AUTHORITY_UNAVAILABLE',503);};
/** 명시 등록된 source-only 검수 입구. 기본 앱에는 등록하지 않는다. */
export function registerWriterAuthorityRoutes(app:FastifyInstance,options:WriterAuthorityRoutesOptions,access?:AccessRoutesOptions):void{
 app.register(async scope=>{
 scope.removeContentTypeParser('application/json');scope.addContentTypeParser('application/json',{parseAs:'string'},(_r,raw,done)=>{try{done(null,parseWireJson(String(raw)));}catch{done(new AuthFailure('INPUT_INVALID',400),undefined);}});
 const model=options.model,connector=options.connector,persistence=connector?.persistence??options.persistence,source=options.observationSource,read=source?.read,transaction=source?.transaction;
 const human=async(request:FastifyRequest,pid:string,write:boolean,work:(actor:any,db:import('pg').PoolClient)=>Promise<unknown>)=>{
  if((!(model instanceof WriterAuthorityModel)&&!(persistence instanceof ProjectWriterAuthorityRepository))||!access)return unavailable();if(!uuidV1(pid)||model&&model.config.projectId!==pid)throw new AuthFailure('INPUT_INVALID',422);
  if(request.headers.host!==new URL(access.origin).host||write&&request.headers.origin!==access.origin||request.headers.authorization!==undefined)throw new AuthFailure('ORIGIN_INVALID',403);
  const cookies=(request.headers.cookie??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith('__Host-anvil.sid='));if(cookies.length!==1)throw new AuthFailure('AUTH_REQUIRED',401);const token=cookies[0]!.slice('__Host-anvil.sid='.length),csrf=request.headers['x-anvil-csrf'];if(write&&(typeof csrf!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(csrf)))throw new AuthFailure('CSRF_INVALID',403);
  return access.repository.authenticated(token,write?csrf as string:null,async(db,actor)=>{const p=await projectMember(db,actor,pid,write);if(p.archived_at)throw new AuthFailure('PROJECT_ARCHIVED',412);if(p.participation!=='OWNER')throw new AuthFailure('PROJECT_OWNER_REQUIRED',403);if(write){if(!persistence&&(!(actor.reauthUntil instanceof Date)||actor.reauthUntil.getTime()<=Date.now()))throw new AuthFailure('REAUTHENTICATION_REQUIRED',412);if(!recordV1(request.body,['schemaVersion','projectId','commandId','clientId','controlGeneration','operation','targetId','expectedVersion','baselineRefs','approvalRef','payload'])||request.body.projectId!==pid)throw new AuthFailure('INPUT_INVALID',422);await currentProjectController(db,actor,request.body as any);await authorizeMaterial(db,actor,request.body as any,true);}else{const control=(await db.query('SELECT * FROM anvil.project_control WHERE project_id=$1 FOR SHARE',[pid])).rows[0];if(!control||control.revoked_at||control.actor_id!==actor.actorId||control.client_id!==actor.clientId)throw new AuthFailure('PROJECT_CONTROL_REQUIRED',403);await authorizeMaterial(db,actor,{schemaVersion:1,projectId:pid,commandId:pid,clientId:actor.clientId,controlGeneration:Number(control.generation),operation:'readProjectWriterAuthority',targetId:null,expectedVersion:0,baselineRefs:[],approvalRef:null,payload:{}});}return connector?explained(()=>work(actor,db)):work(actor,db);});
 };
 scope.get<{Params:{projectId:string}}>('/api/v1/projects/:projectId/writer-authorities/current',r=>human(r,r.params.projectId,false,(a,db)=>persistence?persistence.current(db,a,r.params.projectId):model!.current(a)));
 scope.post<{Params:{projectId:string}}>('/api/v1/projects/:projectId/writer-boundaries/establish',r=>human(r,r.params.projectId,true,(a,db)=>persistence?persistence.command(db,a,r.body as any):model!.establish(r.body,{caller:a})));
 scope.post<{Params:{projectId:string;leaseId:string}}>('/api/v1/projects/:projectId/writer-authorities/:leaseId/revoke',r=>human(r,r.params.projectId,true,(a,db)=>{if(!isWriterRevoke((r.body as any)?.payload)||(r.body as any).payload.leaseId!==r.params.leaseId)throw new AuthFailure('INPUT_INVALID',422);return persistence?persistence.command(db,a,r.body as any):model!.revoke(r.body,a);}));
 if(connector){
  const signed=(request:FastifyRequest)=>{if(!access||request.headers.host!==new URL(access.origin).host||request.headers.cookie!==undefined||request.headers.authorization!==undefined||request.headers.origin!==undefined)throw new AuthFailure('ORIGIN_INVALID',403);return request.body;};
  scope.post('/api/v1/connector/writer-requests',{bodyLimit:16384},request=>explained(()=>connector.requests(signed(request))));
  scope.post('/api/v1/connector/writer-observations',{bodyLimit:65536},request=>explained(()=>connector.observe(signed(request))));
 }else scope.post('/api/v1/connector/writer-observations',async request=>{
  if(!source||source.transport!=='SOURCE_ONLY_MODEL'||typeof read!=='function'||source.read!==read||request.headers.cookie!==undefined)return unavailable();const report=await read.call(source,request);if(source.read!==read||!writerSame(report,request.body))return unavailable();
  if(persistence){if(typeof transaction!=='function'||source.transaction!==transaction)return unavailable();let count=0,produced:unknown;const result=await transaction.call(source,request,async(db,actor,value)=>{if(++count!==1||!writerSame(value,report))return unavailable();produced=await persistence.acceptObservation(db,actor,value);return produced;});if(count!==1||source.transaction!==transaction||!writerSame(result,produced))return unavailable();return produced;}
  if(!model||model.transport!=='SOURCE_ONLY_MODEL')return unavailable();return model.acceptObservation(report);
 });
 });
}
