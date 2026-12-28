import {win32} from 'node:path';
import {readApprovalRequest,type ApprovalRequest,type ApprovalVerdict} from '../../../contracts/runtime/agent-mission-v1.ts';
import type {ApprovalDecision} from '../adapters/primary/codex-trial-session.ts';
import {plainCommand,ReadOnlyGate} from './read-only-gate.ts';

const kinds:Record<string,'ADD'|'UPDATE'|'DELETE'>={add:'ADD',update:'UPDATE',delete:'DELETE'},no:ApprovalDecision={answer:'decline',reason:'NOT_EXPECTED'};
/** 파일 작업의 승인 요청에 답한다. 읽기 명령은 바로 허용하고, 범위를 벗어난 것은 묻지 않고 거절하고, 나머지는 내용을 그대로 보여 주고 사람이 정하게 한다. */
export class WorkGate{
 readonly #work:string;readonly #targets:Map<string,string>;readonly #ask:(request:ApprovalRequest)=>Promise<ApprovalVerdict>;readonly #reads:ReadOnlyGate;readonly #auto:readonly string[]|null;
 constructor(work:string,targets:readonly string[],ask:(request:ApprovalRequest)=>Promise<ApprovalVerdict>,/** 묻지 않을 확인 명령. 넘기면 적힌 파일의 변경도 묻지 않는다 */auto:readonly string[]|null=null){this.#auto=auto;this.#work=work;this.#targets=new Map(targets.map(t=>[this.#key(t),t]));this.#ask=ask;this.#reads=new ReadOnlyGate(work);}
 #key(path:string){return win32.resolve(this.#work,path).toLowerCase();}
 decide(method:string,params:any,changes:readonly any[]):ApprovalDecision|Promise<ApprovalDecision>{
  const read=this.#reads.decide(method,params,changes);if(read.answer==='accept')return read;
  let request:ApprovalRequest;try{request=readApprovalRequest(this.#request(method,params??{},changes));}catch{return no;}
  if(this.#auto&&(request.type==='FILE_CHANGE'||this.#auto.includes(plainCommand(request.command))))return{answer:'accept',reason:'AUTO'};
  return this.#ask(request).then(v=>({answer:v==='ACCEPT'?'accept':'decline',reason:'HUMAN'}));
 }
 #request(method:string,p:any,changes:readonly any[]):unknown{
  if(method==='item/commandExecution/requestApproval')return (p.kind??'command')==='command'&&!p.approvalId&&!p.networkApprovalContext&&!p.additionalPermissions&&typeof p.cwd==='string'&&this.#key(p.cwd)===this.#key('.')?{type:'COMMAND',command:p.command,files:[]}:null;
  if(method!=='item/fileChange/requestApproval'||p.grantRoot)return null;
  return{type:'FILE_CHANGE',command:null,files:changes.map(c=>({path:c?.kind?.move_path||typeof c?.path!=='string'?null:this.#targets.get(this.#key(c.path)),change:kinds[c?.kind?.type],diff:c?.diff}))};
 }
}
