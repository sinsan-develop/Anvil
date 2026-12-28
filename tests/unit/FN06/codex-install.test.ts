import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,realpathSync,rmdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {after,test} from 'node:test';
import {chooseCodex,codexPicker,findCodex} from '../../../apps/connector/runtime/codex-install.ts';
import {windowsFolder} from '../../../apps/connector/runtime/windows-folder.ts';
import {codexEnvironment} from '../../../apps/connector/runtime/codex-agent-process.ts';
import {buildConnectorHelper} from '../../../apps/connector/runtime/connector-helpers.ts';
import type {WriterRuntimeV1} from '../../../contracts/runtime/writer-connector-v1.ts';

const skip=process.platform!=='win32',root=realpathSync(mkdtempSync(join(tmpdir(),'anvil-codex-install-')));after(()=>rmSync(root,{recursive:true,force:true}));
let n=0;const folder=()=>{const v=join(root,String(++n));mkdirSync(v);return v;},put=(path:string,text:string)=>{mkdirSync(dirname(path),{recursive:true});writeFileSync(path,text);return path;};
const sha=(text:string)=>createHash('sha256').update(text).digest('hex'),helper='b'.repeat(64),wanted=(text:string,version='0.172.0'):WriterRuntimeV1=>({agent:'CODEX',version,executableSha256:sha(text),helperSourceSha256:helper,isolation:'WINDOWS_MXC'});
const exe='vendor/x86_64-pc-windows-msvc/bin/codex.exe';
/** npm은 플랫폼 꾸러미를 안쪽이나 옆에 둔다. */
function npm(prefix:string,version:string,text:string,beside=false){const base=join(prefix,'node_modules/@openai/codex'),platform=beside?join(prefix,'node_modules/@openai/codex-win32-x64'):join(base,'node_modules/@openai/codex-win32-x64');put(join(base,'package.json'),JSON.stringify({name:'@openai/codex',version}));put(join(platform,'package.json'),JSON.stringify({name:'@openai/codex',version:version+'-win32-x64'}));return put(join(platform,exe),text);}
function official(home:string,version:string,text:string){const base=join(home,'packages/standalone/releases',version+'-x86_64-pc-windows-msvc');put(join(base,'codex-package.json'),JSON.stringify({layoutVersion:1,version,target:'x86_64-pc-windows-msvc'}));return put(join(base,'bin/codex.exe'),text);}
const env=(o:{path?:string[];appData?:string;codexHome?:string}={})=>({PATH:(o.path??[]).join(';'),APPDATA:o.appData??folder(),CODEX_HOME:o.codexHome??folder()});

test('Codex를 설치 방법과 상관없이 찾고 버전은 설치 정보에서 읽는다',{skip},()=>{
 const appData=folder(),other=folder(),codexHome=folder(),bare=folder();
 const a=npm(join(appData,'npm'),'0.172.0','a'),b=npm(other,'0.171.0','b',true),c=official(codexHome,'0.173.0','c'),d=put(join(bare,'codex.exe'),'d');
 assert.deepEqual(new Set(findCodex(undefined,env({path:[other,bare],appData,codexHome})).map(v=>v.path+' '+v.version)),new Set([a+' 0.172.0',b+' 0.171.0',c+' 0.173.0',d+' null']));
});
test('설치 파일이 전용 폴더에 둔 Codex를 가장 먼저 찾는다',{skip},()=>{
 const local=folder(),appData=folder(),mine=put(join(local,'Programs','AnvilConnector','codex','0.172.0','bin','codex.exe'),'mine');npm(join(appData,'npm'),'0.171.0','user');
 assert.deepEqual(findCodex(undefined,{...env({appData}),LOCALAPPDATA:local}).map(v=>v.path)[0],mine);
});
test('--codex로 정하면 그 파일만 보고, 같은 파일은 한 번만 센다',{skip},()=>{
 const appData=folder(),a=npm(join(appData,'npm'),'0.172.0','a'),only=put(join(folder(),'codex.exe'),'x');
 assert.deepEqual(findCodex(only,env({appData})),[{path:only,version:null}]);
 assert.deepEqual(findCodex(undefined,env({path:[join(appData,'npm'),dirname(a)],appData})),[{path:a,version:'0.172.0'}]);
 assert.deepEqual(findCodex(join(root,'none','codex.exe'),env({appData})),[]);
});
test('없는 폴더, 상대 경로, 깨진 설치 정보가 있어도 멈추지 않는다',{skip},()=>{
 const appData=folder(),codexHome=folder(),bad=npm(join(appData,'npm'),'0.172.0','a');writeFileSync(join(dirname(bad),'../../../package.json'),'{');official(codexHome,'not-a-version','c');
 const found=findCodex(undefined,env({path:['','.','relative',join(root,'none'),'"'+folder()+'"'],appData,codexHome}));
 assert.ok(found.every(v=>v.version===null||/^\d+\.\d+\.\d+$/.test(v.version)));assert.ok(found.some(v=>v.path===bad));
 assert.deepEqual(findCodex(undefined,env()),[]);assert.deepEqual(findCodex(undefined,{}),[]);
});
test('서버가 확인한 파일과 같은 것을 고른다. 버전을 몰라도 해시가 같으면 쓴다',{skip},async()=>{
 const appData=folder(),codexHome=folder(),bare=folder();npm(join(appData,'npm'),'0.171.0','old');const right=official(codexHome,'0.172.0','right');
 assert.deepEqual(await chooseCodex(findCodex(undefined,env({appData,codexHome})),wanted('right'),helper),{path:right,runtime:wanted('right')});
 const same=put(join(bare,'codex.exe'),'right');assert.deepEqual(await chooseCodex(findCodex(undefined,env({path:[bare]})),wanted('right'),helper),{path:same,runtime:wanted('right')});
});
test('맞는 Codex가 없으면 이유에 맞는 할 일을 알려 준다',{skip},async()=>{
 const appData=folder(),bare=folder();npm(join(appData,'npm'),'0.171.0','old');put(join(bare,'codex.exe'),'unknown');const old=findCodex(undefined,env({appData})),unknown=findCodex(undefined,env({path:[bare]}));
 const say=async(v:ReturnType<typeof findCodex>,server=wanted('right'),mine=helper)=>{const r=await chooseCodex(v,server,mine);assert.ok('advice'in r);return r.advice;};
 assert.equal(await say([]),'이 PC에서 Codex를 찾지 못했습니다. Codex 0.172.0을 설치해 주세요. 화면에서 "이 PC에 설치"를 눌러 받은 파일을 실행하면 설치됩니다.');
 assert.equal(await say(old),'이 PC의 Codex는 0.171.0이고 서버는 0.172.0을 씁니다. Codex 0.172.0을 설치해 주세요. 화면에서 "이 PC에 설치"를 눌러 받은 파일을 실행하면 설치됩니다.');
 for(const v of [unknown,findCodex(npm(folder(),'0.172.0','broken'),env())])assert.equal(await say(v),'이 PC의 Codex 파일이 서버가 확인한 것과 다릅니다. Codex 0.172.0을 다시 설치해 주세요. 화면에서 "이 PC에 설치"를 눌러 받은 파일을 실행하면 설치됩니다.');
 assert.equal(await say(old,wanted('old','0.171.0'),'c'.repeat(64)),'이 PC의 Anvil 프로그램이 서버와 다른 버전입니다. 화면에서 "이 PC에 설치"를 눌러 받은 파일을 다시 실행해 주세요.');
});
test('기다리는 동안 Codex를 설치하면 그 파일로 이어 가고, 프로그램이 다르면 기다리지 않는다',{skip},async()=>{
 const codexHome=folder(),pick=codexPicker(()=>findCodex(undefined,env({codexHome}))),server=wanted('right');
 const before=await pick(server,helper);assert.ok('advice'in before&&before.install);assert.deepEqual(await pick(server,helper),before);
 const path=official(codexHome,'0.172.0','half');assert.ok('advice'in await pick(server,helper));
 writeFileSync(path,'right');assert.deepEqual(await pick(server,helper),{path,runtime:server});
 const wrong=await pick(server,'c'.repeat(64));assert.ok('advice'in wrong&&!wrong.install);
});
test('Windows 폴더는 시스템이 알려 주는 곳을 쓰고, 드라이브의 절대 경로가 아니면 거절한다',()=>{
 assert.equal(windowsFolder({SystemRoot:'D:\\Windows'}),'D:\\Windows');
 for(const v of [undefined,'','Windows','\\\\server\\Windows','C:Windows','D:\\Win;C:\\x','D:\\'])assert.throws(()=>windowsFolder({SystemRoot:v}),{message:'WINDOWS_FOLDER_UNKNOWN'});
});
const withRoot=async<T>(value:string,work:()=>T|Promise<T>)=>{const before=process.env.SystemRoot;process.env.SystemRoot=value;try{return await work();}finally{process.env.SystemRoot=before;}};
test('다른 위치의 Windows에서도 그 안의 컴파일러로 같은 도우미를 만든다',{skip},async()=>{
 const link=join(root,'OtherWindows'),here=await buildConnectorHelper('TokenStore',folder());symlinkSync(windowsFolder(),link,'junction');
 try{const there=await withRoot(link,()=>buildConnectorHelper('TokenStore',folder()));assert.equal(there.sourceSha256,here.sourceSha256);}finally{rmdirSync(link);}
 await assert.rejects(withRoot(join(root,'NoWindows'),()=>buildConnectorHelper('TokenStore',folder())),/^Error: CONNECTOR_HELPER_BUILD_FAILED/);
});
test('실행자의 환경도 같은 Windows 폴더를 쓴다',{skip},async()=>{
 const v=await withRoot('D:\\Windows',()=>codexEnvironment(folder()));assert.equal(v.SystemRoot,'D:\\Windows');assert.equal(v.WINDIR,'D:\\Windows');assert.equal(v.SystemDrive,'D:');assert.equal(v.ComSpec,'D:\\Windows\\System32\\cmd.exe');assert.ok(!/C:\\Windows/i.test(v.PATH!));
});
