import {win32} from 'node:path';
import type {ApprovalDecision} from '../adapters/primary/codex-trial-session.ts';

const shell=/^(?:"[A-Za-z]:\\[^"]*\\(?:powershell|pwsh)\.exe"|[A-Za-z]:\\[^\s"]*\\(?:powershell|pwsh)\.exe)(?: -NoProfile)? (?:-Command|-c) (?:'([^]*)'|"([^]*)"|([^'"]*))$/i,utf8=/^\[Console\]::OutputEncoding = \[System\.Text\.Encoding\]::UTF8(?:\r?\n|; ?)/i;
const first=/^(?:Get-Content|gc|type|cat|Get-ChildItem|gci|ls|dir|Get-Item|Test-Path|Select-String|sls|rg)$/i,later=/^(?:Select-Object|Select-String|sls|Sort-Object|Measure-Object|Out-String)$/i;
/** Codex가 셸로 감싼 명령의 안쪽. */
export const plainCommand=(command:string)=>{const wrapped=shell.exec(command);return (wrapped?wrapped[1]??wrapped[2]??wrapped[3]!:command).trim().replace(utf8,'').trim();};
/** 작업 폴더의 파일을 읽기만 하는 명령인지. 확실하지 않으면 아니라고 본다. 실제 차단은 읽기 전용 격리가 맡고, 이것은 한 겹 더 둔 것이다. */
export function readsOnly(command:string,work:string):boolean{
 // 작업 폴더의 절대 주소는 상대 주소와 같다. 나머지 절대 주소는 아래에서 걸린다.
 const text=plainCommand(command).replace(new RegExp(work.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=\\\\|[\'"\\s]|$)','gi'),'.');
 if(!text||!/^[\p{L}\p{N}\s_.\\/*?'"|,+=\-^]+$/u.test(text)||/[\r\n\t]/.test(text))return false;
 return text.split('|').every((part,n)=>{
  const words=part.trim().split(/\s+/);if(!(n?later:first).test(words[0]!))return false;
  return words.slice(1).every(word=>word.split(',').every(v=>{const path=v.replace(/^['"]+/,'');return !/^[\\/~]/.test(path)&&!/(?:^|[\\/])\.\.(?:[\\/'"]|$)/.test(path)&&!/^--(?:pre|hostname-bin|search-zip)/i.test(path)&&!/=['"]?[\\/~]/.test(path);}))&&!(/^rg$/i.test(words[0]!)&&words.some(w=>/^-[A-Za-z]*z/.test(w)));
 });
}
/** 읽기 임무의 승인 요청에 답한다. 읽기 명령만 허용하고 파일 변경과 권한 확대는 모두 거절한다. */
export class ReadOnlyGate{
 readonly #work:string;constructor(work:string){this.#work=work;}
 decide(method:string,params:any,_changes:readonly any[]):ApprovalDecision{
  const same=typeof params?.cwd==='string'&&win32.resolve(params.cwd).toLowerCase()===win32.resolve(this.#work).toLowerCase();
  const ok=method==='item/commandExecution/requestApproval'&&(params.kind??'command')==='command'&&!params.approvalId&&!params.networkApprovalContext&&!params.additionalPermissions&&typeof params.command==='string'&&same&&readsOnly(params.command,this.#work);
  return ok?{answer:'accept',reason:'READ_ONLY'}:{answer:'decline',reason:'NOT_EXPECTED'};
 }
}
