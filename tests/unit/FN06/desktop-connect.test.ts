import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {browserFor,connectTitle,keepTitle,onEnter,shortcutText} from '../../../apps/connector/runtime/desktop-connect.ts';

const skip=process.platform!=='win32',url='https://localhost:3830/#/connect?x=1&y=2',edge='C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const registry=(values:Record<string,string>)=>async(key:string)=>Object.entries(values).find(([name])=>key.endsWith(name))?.[1]??null;

test('기본 브라우저가 정해져 있으면 그것으로, 없으면 "앱 선택" 대신 Edge로 연다',async()=>{
 for(const key of ['\\https\\UserChoice','\\https\\UserChoiceLatest\\ProgId']){const [file,args]=await browserFor(url,registry({[key]:'ChromeHTML','\\msedge.exe':edge}));assert.match(file,/rundll32\.exe$/);assert.equal(args.at(-1),url);}
 assert.deepEqual(await browserFor(url,registry({'\\msedge.exe':edge})),[edge,[url]]);
 assert.match((await browserFor(url,registry({})))[0],/rundll32\.exe$/);
});
test('Enter를 누를 때마다 다시 열고, 끝나면 더 듣지 않는다',()=>{
 const input=Object.assign(new EventEmitter(),{isTTY:true,paused:false,pause(){this.paused=true;}});let opened=0;const stop=onEnter(input as any,()=>{opened++;});
 input.emit('data','\r\n');input.emit('data','\r\n');assert.equal(opened,2);stop();input.emit('data','\r\n');assert.equal(opened,2);assert.equal(input.paused,true);
 const piped=Object.assign(new EventEmitter(),{pause(){throw Error('사용하지 않는다');}});onEnter(piped as any,()=>{opened++;})();assert.equal(piped.listenerCount('data'),0);
});
test('바탕 화면 파일의 창 제목은 설치와 제거가 안내하는 이름과 같다',()=>{
 const text=shortcutText({node:'n',script:'s',server:'https://localhost:3830',ca:null});assert.ok(text.includes('title '+connectTitle));
 for(const name of ['install','uninstall'])assert.ok(readFileSync(new URL(`../../../apps/connector/setup/${name}.ps1`,import.meta.url),'utf8').includes(`"${connectTitle}" 창을 닫아 주세요`));
});
test('폴더 고르기에 쓰는 PowerShell이 바꾼 창 제목을 되돌린다',{skip},()=>{
 const root=mkdtempSync(join(tmpdir(),'anvil-title-'));
 try{
  writeFileSync(join(root,'t.cs'),'class P{static void Main(string[] a){System.IO.File.AppendAllText(a[0],System.Console.Title+"\\n");}}');
  execFileSync(join(process.env.SystemRoot!,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),['-nologo','/out:'+join(root,'t.exe'),join(root,'t.cs')],{windowsHide:true});
  writeFileSync(join(root,'a.mjs'),`import {spawnSync} from 'node:child_process';import {keepTitle} from ${JSON.stringify(pathToFileURL(join(import.meta.dirname,'../../../apps/connector/runtime/desktop-connect.ts')).href)};
const show=()=>spawnSync(${JSON.stringify(join(root,'t.exe'))},[${JSON.stringify(join(root,'out'))}],{stdio:'inherit'}),change=()=>spawnSync('powershell.exe',['-NoProfile','-Command','1'],{stdio:'inherit'});
change();show();await keepTitle(async()=>{change();});show();await keepTitle(async()=>{change();throw Error('x');}).catch(()=>{});show();`);
  // 창 없는 콘솔에서 돌린다. 제목은 화면이 없어도 콘솔에 남는다.
  execFileSync(process.execPath,[join(root,'a.mjs')],{windowsHide:true,stdio:'ignore'});
  const [before,...after]=readFileSync(join(root,'out'),'utf8').trim().split('\n');assert.notEqual(before,connectTitle);assert.deepEqual(after,[connectTitle,connectTitle]);
 }finally{rmSync(root,{recursive:true,force:true});}
});
