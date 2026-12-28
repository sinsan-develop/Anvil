import type {FastifyInstance} from 'fastify';
import {parseWireJson} from '../../../../contracts/canonical.ts';
import {AuthFailure} from '../access/repository.ts';
import type {AccessRoutesOptions} from '../access/routes.ts';
import {login,readCommand} from '../executions/agent-mission-routes.ts';
import {ProjectFullBackups} from './project-full-backups.ts';

export function registerProjectFullBackupRoutes(app:FastifyInstance,access:AccessRoutesOptions):void{
 const backups=new ProjectFullBackups(access.repository,access.artifactRoot,access.exportRoot),base='/api/v1/projects/:projectId/full-backups';type One={Params:{projectId:string;id:string}};
 app.register(async scope=>{
  scope.removeContentTypeParser('application/json');scope.addContentTypeParser('application/json',{parseAs:'string'},(_r,raw,done)=>{try{done(null,parseWireJson(String(raw)));}catch{done(new AuthFailure('INPUT_INVALID',400),undefined);}});
  scope.post<{Params:{projectId:string};Body:any}>(base,{bodyLimit:16384},async request=>{const {token,csrf,command}=readCommand(request,access);return backups.create(token,csrf,command);});
  scope.get<{Params:{projectId:string}}>(base,async request=>backups.list(login(request,access,false),request.params.projectId));
  scope.get<One>(base+'/:id',async request=>backups.check(login(request,access,false),request.params.projectId,request.params.id));
  scope.get<One>(base+'/:id/file',async(request,reply)=>{const {file,item}=await backups.download(login(request,access,false),request.params.projectId,request.params.id);return reply.header('Content-Type','application/zip').header('Content-Length',item.bytes).header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff').header('Content-Disposition',`attachment; filename="anvil-backup-${item.createdAt.slice(0,10)}-${item.ref.id.slice(0,8)}.zip"`).send(file.createReadStream());});
 });
}
