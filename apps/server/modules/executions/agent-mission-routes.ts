import type {FastifyInstance,FastifyRequest} from 'fastify';
import {parseWireJson} from '../../../../contracts/canonical.ts';
import {recordV1,uuidV1} from '../../../../contracts/runtime/validation-v1.ts';
import type {WriterRuntimeV1} from '../../../../contracts/runtime/writer-connector-v1.ts';
import {AuthFailure} from '../access/repository.ts';
import type {AccessRoutesOptions} from '../access/routes.ts';
import type {ProjectCommand} from '../access/project-command.ts';
import {ProjectAssignmentConfirmations} from '../assignments/project-assignment-confirmations.ts';
import {ProjectAssignmentDrafts} from '../assignments/project-assignment-drafts.ts';
import {ProjectContextSources} from '../context/context-sources.ts';
import {ProjectContexts} from '../context/project-contexts.ts';
import {ProjectDocuments} from '../documents/project-documents.ts';
import {ProjectConversations} from '../knowledge/conversations.ts';
import {ProjectKnowledge} from '../knowledge/knowledge.ts';
import {ProjectMethodologies} from '../methodologies/project-methodologies.ts';
import {ProjectWorkPlans} from '../traceability/work-plans.ts';
import {AgentMissions} from './agent-missions.ts';
import {explained} from './project-writer-authority-routes.ts';

/** 화면 로그인만 받는다. */
export function login(request:FastifyRequest,access:Pick<AccessRoutesOptions,'origin'>,write:boolean):string{
 if(request.headers.host!==new URL(access.origin).host||write&&request.headers.origin!==access.origin||request.headers.authorization!==undefined)throw new AuthFailure('ORIGIN_INVALID',403);
 const cookies=(request.headers.cookie??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith('__Host-anvil.sid='));if(cookies.length!==1)throw new AuthFailure('AUTH_REQUIRED',401);return cookies[0]!.slice('__Host-anvil.sid='.length);
}
/** 이 프로젝트에 대한 화면의 명령. */
export function readCommand(request:FastifyRequest<{Params:{projectId:string}}>,access:Pick<AccessRoutesOptions,'origin'>){
 const token=login(request,access,true),csrf=request.headers['x-anvil-csrf'],body=request.body as any;if(typeof csrf!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(csrf))throw new AuthFailure('CSRF_INVALID',403);
 if(!recordV1(body,['schemaVersion','projectId','commandId','clientId','controlGeneration','operation','targetId','expectedVersion','baselineRefs','approvalRef','payload'])||body.schemaVersion!==1||body.projectId!==request.params.projectId||!uuidV1(body.projectId)||!uuidV1(body.commandId)||request.headers['idempotency-key']!==body.commandId||!uuidV1(body.clientId)||!Number.isSafeInteger(body.controlGeneration)||typeof body.operation!=='string'||!Array.isArray(body.baselineRefs)||typeof body.payload!=='object'||body.payload===null)throw new AuthFailure('INPUT_INVALID',422);
 return{token,csrf,command:body as ProjectCommand};
}

/** 실제 PC 연결을 켠 앱에만 등록한다. 꺼져 있으면 이 주소들은 없다. */
export function registerAgentMissionRoutes(app:FastifyInstance,access:AccessRoutesOptions,runtime:WriterRuntimeV1):void{
 const documents=new ProjectDocuments(access.artifactRoot),methods=new ProjectMethodologies(),drafts=new ProjectAssignmentDrafts(new ProjectWorkPlans(documents),methods),confirmations=new ProjectAssignmentConfirmations(drafts);
 const contexts=new ProjectContexts(new ProjectContextSources({confirmations,drafts,documents,knowledge:new ProjectKnowledge(documents),conversations:new ProjectConversations(documents)}),confirmations),missions=new AgentMissions({access:access.repository,runtime,confirmations,contexts,methods});
 app.register(async scope=>{
  scope.removeContentTypeParser('application/json');scope.addContentTypeParser('application/json',{parseAs:'string'},(_r,raw,done)=>{try{done(null,parseWireJson(String(raw)));}catch{done(new AuthFailure('INPUT_INVALID',400),undefined);}});
  scope.post<{Params:{projectId:string};Body:any}>('/api/v1/projects/:projectId/agent-missions',{bodyLimit:65536},request=>explained(async()=>{const {token,csrf,command}=readCommand(request,access);return missions.command(token,csrf,command);}));
  scope.get<{Params:{projectId:string};Querystring:Record<string,unknown>}>('/api/v1/projects/:projectId/agent-missions',request=>explained(async()=>missions.list(login(request,access,false),request.params.projectId,String(request.query.assignmentId))));
  scope.get<{Params:{projectId:string}}>('/api/v1/projects/:projectId/agent-missions/recent',request=>explained(async()=>missions.recent(login(request,access,false),request.params.projectId)));
  scope.get<{Params:{projectId:string};Querystring:Record<string,unknown>}>('/api/v1/projects/:projectId/agent-missions/changes',request=>explained(async()=>missions.changes(login(request,access,false),request.params.projectId,String(request.query.missionId))));
  scope.get<{Params:{projectId:string};Querystring:Record<string,unknown>}>('/api/v1/projects/:projectId/agent-missions/drafts',request=>explained(async()=>missions.drafts(login(request,access,false),request.params.projectId,String(request.query.assignmentId))));
  scope.get<{Params:{projectId:string}}>('/api/v1/projects/:projectId/agent-runs',request=>explained(async()=>missions.runs(login(request,access,false),request.params.projectId)));
  scope.post('/api/v1/connector/missions',{bodyLimit:1_048_576},request=>explained(async()=>{if(request.headers.host!==new URL(access.origin).host||request.headers.cookie!==undefined||request.headers.authorization!==undefined||request.headers.origin!==undefined)throw new AuthFailure('ORIGIN_INVALID',403);return missions.exchange(request.body);}));
 });
}
