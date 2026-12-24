import type {FastifyInstance,FastifyRequest} from 'fastify';
import {parseWireJson} from '../../../../contracts/canonical.ts';
import {recordV1,uuidV1} from '../../../../contracts/runtime/validation-v1.ts';
import type {WriterRuntimeV1} from '../../../../contracts/runtime/writer-connector-v1.ts';
import {AuthFailure} from '../access/repository.ts';
import type {AccessRoutesOptions} from '../access/routes.ts';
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

/** 실제 PC 연결을 켠 앱에만 등록한다. 꺼져 있으면 이 주소들은 없다. */
export function registerAgentMissionRoutes(app:FastifyInstance,access:AccessRoutesOptions,runtime:WriterRuntimeV1):void{
 const documents=new ProjectDocuments(access.artifactRoot),drafts=new ProjectAssignmentDrafts(new ProjectWorkPlans(documents),new ProjectMethodologies()),confirmations=new ProjectAssignmentConfirmations(drafts);
 const contexts=new ProjectContexts(new ProjectContextSources({confirmations,drafts,documents,knowledge:new ProjectKnowledge(documents),conversations:new ProjectConversations(documents)}),confirmations),missions=new AgentMissions({access:access.repository,runtime,confirmations,contexts});
 app.register(async scope=>{
  scope.removeContentTypeParser('application/json');scope.addContentTypeParser('application/json',{parseAs:'string'},(_r,raw,done)=>{try{done(null,parseWireJson(String(raw)));}catch{done(new AuthFailure('INPUT_INVALID',400),undefined);}});
  const login=(request:FastifyRequest,write:boolean)=>{
   if(request.headers.host!==new URL(access.origin).host||write&&request.headers.origin!==access.origin||request.headers.authorization!==undefined)throw new AuthFailure('ORIGIN_INVALID',403);
   const cookies=(request.headers.cookie??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith('__Host-anvil.sid='));if(cookies.length!==1)throw new AuthFailure('AUTH_REQUIRED',401);return cookies[0]!.slice('__Host-anvil.sid='.length);
  };
  scope.post<{Params:{projectId:string};Body:any}>('/api/v1/projects/:projectId/agent-missions',{bodyLimit:65536},request=>explained(async()=>{
   const token=login(request,true),csrf=request.headers['x-anvil-csrf'],body=request.body;if(typeof csrf!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(csrf))throw new AuthFailure('CSRF_INVALID',403);
   if(!recordV1(body,['schemaVersion','projectId','commandId','clientId','controlGeneration','operation','targetId','expectedVersion','baselineRefs','approvalRef','payload'])||body.schemaVersion!==1||body.projectId!==request.params.projectId||!uuidV1(body.projectId)||!uuidV1(body.commandId)||request.headers['idempotency-key']!==body.commandId||!uuidV1(body.clientId)||!Number.isSafeInteger(body.controlGeneration)||typeof body.operation!=='string'||!Array.isArray(body.baselineRefs)||typeof body.payload!=='object'||body.payload===null)throw new AuthFailure('INPUT_INVALID',422);
   return missions.command(token,csrf,body as any);
  }));
  scope.get<{Params:{projectId:string};Querystring:Record<string,unknown>}>('/api/v1/projects/:projectId/agent-missions',request=>explained(async()=>missions.list(login(request,false),request.params.projectId,String(request.query.assignmentId))));
  scope.post('/api/v1/connector/missions',{bodyLimit:1_048_576},request=>explained(async()=>{if(request.headers.host!==new URL(access.origin).host||request.headers.cookie!==undefined||request.headers.authorization!==undefined||request.headers.origin!==undefined)throw new AuthFailure('ORIGIN_INVALID',403);return missions.exchange(request.body);}));
 });
}
