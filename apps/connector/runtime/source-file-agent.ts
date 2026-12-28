import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {open} from 'node:fs/promises';
import {isAbsolute,join,relative} from 'node:path';
import {sourceFileLimits,type SourceFileBody,type SourceFileProblem,type SourceFileReply,type SourceFileReport,type SourceFileResult} from '../../../contracts/runtime/source-file-v1.ts';
import type {WriterIdentity} from './writer-agent.ts';

export interface SourceFileServer{sourceFiles(body:SourceFileBody):Promise<SourceFileReply>}
/** 작업 폴더 안의 파일 하나를 읽어 크기와 해시를 잰다. 연 파일을 그대로 읽고, 앞뒤 정보가 다르면 쓰지 않는다. during은 시험에서 읽는 사이에 끼어든다. */
export async function readSourceFile(cwd:string,path:string,o:{limit?:number;during?:()=>void}={}):Promise<SourceFileResult>{
 const no=(result:SourceFileProblem):SourceFileResult=>({path,result,bytes:null,hash:null}),limit=o.limit??sourceFileLimits.bytes;
 try{
  const root=realpathSync.native(cwd),place=()=>realpathSync.native(join(root,path)),real=place(),inside=relative(root,real);if(!inside||inside.startsWith('..')||isAbsolute(inside))return no('OUTSIDE');
  const file=await open(real,'r');
  try{
   const seen=async()=>{const v=await file.stat({bigint:true});return{file:v.isFile(),size:v.size,mark:[v.dev,v.ino,v.size,v.mtimeNs,v.ctimeNs].join()};},before=await seen();if(!before.file)return no('NOT_FILE');if(before.size>limit)return no('TOO_LARGE');
   const hash=createHash('sha256'),part=Buffer.alloc(1024*1024);let bytes=0;
   for(;;){const {bytesRead}=await file.read(part,0,part.length,bytes);if(!bytesRead)break;bytes+=bytesRead;if(bytes>before.size)return no('CHANGED');hash.update(part.subarray(0,bytesRead));o.during?.();}
   const after=await seen();return after.mark!==before.mark||BigInt(bytes)!==before.size||place()!==real?no('CHANGED'):{path,result:'READ',bytes,hash:hash.digest('hex')};
  }finally{await file.close();}
 }catch(e){const code=(e as NodeJS.ErrnoException).code;return no(code==='ENOENT'||code==='ENOTDIR'?'MISSING':code==='EISDIR'?'NOT_FILE':'UNREADABLE');}
}
const sameFolder=(a:string,b:string)=>{try{return relative(realpathSync.native(a),realpathSync.native(b))==='';}catch{return false;}};
/** 화면에서 읽어 달라고 한 파일을 확인한다. 파일 내용은 보내지 않는다. */
export class SourceFileAgent{
 readonly #o:{identity:WriterIdentity;cwd:string;server:SourceFileServer;notify:(message:string)=>void};/** 아직 닿았는지 모르는 관측 */#report:SourceFileReport|null=null;
 constructor(o:{identity:WriterIdentity;cwd:string;server:SourceFileServer;notify:(message:string)=>void}){this.#o=o;}
 async #exchange(){
  const report=this.#report;let reply:SourceFileReply;
  try{reply=await this.#o.server.sourceFiles({report});}catch(error){if(report&&['SOURCE_FILE_EXPIRED','SOURCE_FILE_CONFLICT'].includes((error as Error).message)){this.#report=null;this.#o.notify('파일 확인 요청의 기한이 지났습니다. 화면에서 다시 눌러 주세요.');return null;}throw error;}
  this.#report=null;if(reply.projectId!==this.#o.identity.projectId||reply.installationId!==this.#o.identity.installationId)throw Error('CONNECTOR_RESPONSE_INVALID');return reply.request;
 }
 async step():Promise<void>{
  const request=await this.#exchange();if(!request)return;const {folder,paths}=request.snapshot,mine=sameFolder(folder,this.#o.cwd),files:SourceFileResult[]=[];
  for(const path of paths)files.push(mine?await readSourceFile(this.#o.cwd,path):{path,result:'OTHER_FOLDER',bytes:null,hash:null});
  this.#report={requestRef:request.ref,files};await this.#exchange();this.#o.notify(`화면에서 요청한 파일 ${paths.length}개를 확인했습니다.`);
 }
}
