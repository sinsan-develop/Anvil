import {execFile,spawn} from 'node:child_process';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {windowsFolder} from './windows-folder.ts';

const system=(name:string)=>join(windowsFolder(),'System32',name);
async function powershell(script:string):Promise<string>{
 return (await promisify(execFile)(system('WindowsPowerShell\\v1.0\\powershell.exe'),['-NoProfile','-STA','-Command','[Console]::OutputEncoding=[Text.Encoding]::UTF8;'+script],{encoding:'utf8'})).stdout.replace(/^\uFEFF/,'').trim();
}
/** 고르지 않고 닫으면 null이다. */
export const pickFolder=async():Promise<string|null>=>await keepTitle(()=>powershell("Add-Type -AssemblyName System.Windows.Forms;$f=New-Object System.Windows.Forms.Form -Property @{TopMost=$true};$d=New-Object System.Windows.Forms.FolderBrowserDialog;$d.Description='Anvil에서 쓸 작업 폴더를 골라 주세요.';if($d.ShowDialog($f) -eq 'OK'){[Console]::Write($d.SelectedPath)}"))||null;
export const desktopFolder=()=>powershell("[Console]::Write([Environment]::GetFolderPath('Desktop'))");
type Registry=(key:string)=>Promise<string|null>;
const registry:Registry=async key=>{try{const {stdout}=await promisify(execFile)(system('reg.exe'),['query',key,...(key.endsWith('.exe')?['/ve']:['/v','ProgId'])],{encoding:'utf8',windowsHide:true});return /REG_SZ\s+(.+?)\s*$/m.exec(stdout)?.[1]??null;}catch{return null;}};
/** 기본 브라우저가 정해지지 않은 새 계정에서는 Windows가 "앱 선택"으로 넘겨 열리지 않는다. 그때는 Windows에 있는 Edge로 연다. */
export async function browserFor(url:string,read:Registry=registry):Promise<[string,string[]]>{
 const https='HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\';
 const chosen=await read(https+'UserChoice')??await read(https+'UserChoiceLatest\\ProgId'),edge=chosen?null:await read('HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe');
 return edge?[edge.replaceAll('"',''),[url]]:[system('rundll32.exe'),['url.dll,FileProtocolHandler',url]];
}
/** 연결 창이 끝나도 브라우저는 닫히지 않게 따로 띄운다. */
export const openBrowser=async(url:string):Promise<void>=>{const [file,args]=await browserFor(url);await new Promise<void>((ok,fail)=>{const c=spawn(file,args,{stdio:'ignore',detached:true});c.on('error',fail);c.on('spawn',()=>{c.unref();ok();});});};
/** 멈추는 함수를 돌려준다. 키보드가 이어지지 않은 실행에서는 아무것도 하지 않는다. */
export function onEnter(input:NodeJS.ReadStream,work:()=>void):()=>void{if(!input.isTTY)return()=>{};input.on('data',work);return()=>{input.off('data',work);input.pause();};}
/** 설치와 제거가 닫아 달라고 안내하는 창 이름. */
export const connectTitle='Anvil PC 연결';
/** Windows PowerShell은 창 제목을 자기 이름으로 바꾸고 되돌리지 않는다. */
export async function keepTitle<T>(work:()=>Promise<T>):Promise<T>{try{return await work();}finally{process.title=connectTitle;}}
/** 더블클릭용 파일. 서버 주소와 공개 인증서 위치만 담고 비밀은 넣지 않는다. */
export function shortcutText(o:{node:string;script:string;server:string;ca:string|null}):string{
 const quote=(v:string)=>{if(!v||/["\u0000-\u001f]/.test(v))throw Error('CONNECTOR_SHORTCUT_INVALID');return '"'+v.replaceAll('%','%%')+'"';};
 return ['@echo off','chcp 65001 >nul','title '+connectTitle,`${quote(o.node)} ${quote(o.script)} connect --server ${quote(o.server)}${o.ca===null?'':' --ca '+quote(o.ca)}`,'pause',''].join('\r\n');
}
