import test,{after,before} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {buildConnector,type ConnectorBundle} from '../../../scripts/build-connector.ts';
import {helperSourceSha256} from '../../../apps/connector/runtime/connector-helpers.ts';

const at=mkdtempSync(join(tmpdir(),'anvil bundle ')),script=join(at,'runtime','connector.mjs');let bundle:ConnectorBundle;
before(async()=>{const file=join(at,'bundle.json');await buildConnector(file);bundle=JSON.parse(readFileSync(file,'utf8'));for(const [name,text] of Object.entries(bundle.files)){mkdirSync(dirname(join(at,name)),{recursive:true});writeFileSync(join(at,name),text);}});
after(()=>rmSync(at,{recursive:true,force:true}));
const run=(...args:string[])=>new Promise<{code:number;out:string}>(ok=>{execFile(process.execPath,[script,...args],{cwd:at,encoding:'utf8'},(error,out,err)=>ok({code:error?Number(error.code):0,out:out+err}));});

test('묶음은 프로그램 하나와 도우미 소스 셋이고 다른 꾸러미가 없어도 실행된다',async()=>{
 assert.deepEqual(Object.keys(bundle.files).sort(),['native/CodexRunHost.cs','native/ProtectedStore.cs','native/TokenStore.cs','runtime/connector.mjs']);
 const imported=[...bundle.files['runtime/connector.mjs']!.matchAll(/^import .*?from ["']([^"']+)["']/gm)].map(v=>v[1]!);
 assert.ok(imported.length);assert.deepEqual(imported.filter(v=>!v.startsWith('node:')),[]);
 const shown=await run();assert.equal(shown.code,2);assert.match(shown.out,/사용법/);
});
test('묶음에 서버 코드와 만든 PC의 경로가 들어가지 않는다',()=>{
 const text=bundle.files['runtime/connector.mjs']!;for(const bad of ['fastify','pg_advisory','INSERT INTO',process.cwd(),process.cwd().replaceAll('\\','\\\\')])assert.equal(text.includes(bad),false,bad);
});
test('도우미 소스는 저장소와 같고 식별값을 함께 적는다',()=>{
 for(const name of ['ProtectedStore','TokenStore','CodexRunHost'])assert.equal(bundle.files[`native/${name}.cs`],readFileSync(new URL(`../../../apps/connector/native/${name}.cs`,import.meta.url),'utf8'));
 const source=bundle.files['native/CodexRunHost.cs']!;
 assert.equal(bundle.helperSourceSha256,helperSourceSha256(source,['/nologo','/target:exe','/platform:x64','/optimize+','/warnaserror+','/codepage:65001','/utf8output','/r:System.Core.dll','/r:System.Web.Extensions.dll']));
});
test('Codex를 해시로 찾아 있으면 0, 없으면 1로 끝난다',async()=>{
 const file=join(at,'codex.exe');writeFileSync(file,'fake');const hash=createHash('sha256').update('fake').digest('hex');
 assert.equal((await run('find-codex','--codex',file,'--sha256',hash)).code,0);assert.equal((await run('find-codex','--codex',file,'--sha256','0'.repeat(64))).code,1);
});
