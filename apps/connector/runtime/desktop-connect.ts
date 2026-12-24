import {execFile,spawn} from 'node:child_process';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {windowsFolder} from './windows-folder.ts';

const system=(name:string)=>join(windowsFolder(),'System32',name);
async function powershell(script:string):Promise<string>{
 return (await promisify(execFile)(system('WindowsPowerShell\\v1.0\\powershell.exe'),['-NoProfile','-STA','-Command','[Console]::OutputEncoding=[Text.Encoding]::UTF8;'+script],{encoding:'utf8'})).stdout.replace(/^\uFEFF/,'').trim();
}
/** 고르지 않고 닫으면 null이다. */
export const pickFolder=async():Promise<string|null>=>await powershell("Add-Type -AssemblyName System.Windows.Forms;$f=New-Object System.Windows.Forms.Form -Property @{TopMost=$true};$d=New-Object System.Windows.Forms.FolderBrowserDialog;$d.Description='Anvil에서 쓸 작업 폴더를 골라 주세요.';if($d.ShowDialog($f) -eq 'OK'){[Console]::Write($d.SelectedPath)}")||null;
export const desktopFolder=()=>powershell("[Console]::Write([Environment]::GetFolderPath('Desktop'))");
export const openBrowser=async(url:string):Promise<void>=>{await new Promise<void>((ok,fail)=>{const c=spawn(system('rundll32.exe'),['url.dll,FileProtocolHandler',url],{stdio:'ignore'});c.on('error',fail);c.on('spawn',ok);});};
/** 더블클릭용 파일. 서버 주소와 공개 인증서 위치만 담고 비밀은 넣지 않는다. */
export function shortcutText(o:{node:string;script:string;server:string;ca:string|null}):string{
 const quote=(v:string)=>{if(!v||/["\u0000-\u001f]/.test(v))throw Error('CONNECTOR_SHORTCUT_INVALID');return '"'+v.replaceAll('%','%%')+'"';};
 return ['@echo off','chcp 65001 >nul','title Anvil PC 연결',`${quote(o.node)} ${quote(o.script)} connect --server ${quote(o.server)}${o.ca===null?'':' --ca '+quote(o.ca)}`,'pause',''].join('\r\n');
}
