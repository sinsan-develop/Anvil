import type {FastifyInstance} from 'fastify';
import {parseWireJson} from '../../../../contracts/canonical.ts';
import {AuthFailure} from '../access/repository.ts';
import type {AccessRoutesOptions} from '../access/routes.ts';
import {login,readCommand} from '../executions/agent-mission-routes.ts';
import {explained} from '../executions/project-writer-authority-routes.ts';
import {SourceFiles} from './source-files.ts';

/** 실제 PC 연결을 켠 앱에만 등록한다. */
export function registerSourceFileRoutes(app:FastifyInstance,access:AccessRoutesOptions):void{
 const files=new SourceFiles(access.repository);
 app.register(async scope=>{
  scope.removeContentTypeParser('application/json');scope.addContentTypeParser('application/json',{parseAs:'string'},(_r,raw,done)=>{try{done(null,parseWireJson(String(raw)));}catch{done(new AuthFailure('INPUT_INVALID',400),undefined);}});
  scope.post<{Params:{projectId:string};Body:any}>('/api/v1/projects/:projectId/source-files',{bodyLimit:65536},request=>explained(async()=>{const {token,csrf,command}=readCommand(request,access);return files.request(token,csrf,command);}));
  scope.get<{Params:{projectId:string;requestId:string}}>('/api/v1/projects/:projectId/source-files/:requestId',request=>explained(async()=>files.state(login(request,access,false),request.params.projectId,request.params.requestId)));
  scope.post('/api/v1/connector/source-files',{bodyLimit:65536},request=>explained(async()=>{if(request.headers.host!==new URL(access.origin).host||request.headers.cookie!==undefined||request.headers.authorization!==undefined||request.headers.origin!==undefined)throw new AuthFailure('ORIGIN_INVALID',403);return files.exchange(request.body);}));
 });
}
