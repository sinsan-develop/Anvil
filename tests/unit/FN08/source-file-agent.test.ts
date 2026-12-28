import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {appendFileSync,mkdirSync,mkdtempSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,test} from 'node:test';
import {readSourceFile,SourceFileAgent} from '../../../apps/connector/runtime/source-file-agent.ts';
import {readSourceFileBody,readSourceFileReply,readSourceFileRequest,sourceFileRef,type SourceFileBody} from '../../../contracts/runtime/source-file-v1.ts';

const roots:string[]=[],folder=()=>{const v=mkdtempSync(join(tmpdir(),'anvil-source-'));roots.push(v);return v;};after(()=>roots.forEach(v=>rmSync(v,{recursive:true,force:true})));
const ref=()=>({id:randomUUID(),version:1,contentHash:'a'.repeat(64)}),identity={installationId:randomUUID(),projectId:randomUUID(),registrationRef:ref(),connectorId:randomUUID(),fingerprint:'a'.repeat(64)},sha=(v:string)=>createHash('sha256').update(v).digest('hex');
const request=(path:string,paths:string[])=>{const now=Date.now(),snapshot=readSourceFileRequest({schemaVersion:1,purpose:'SOURCE_FILE',requestId:randomUUID(),projectId:identity.projectId,registrationRef:identity.registrationRef,sourceRootRef:ref(),folder:path,paths,requestedAt:new Date(now).toISOString(),expiresAt:new Date(now+120_000).toISOString()});return{ref:sourceFileRef(snapshot),snapshot};};
function server(next:ReturnType<typeof request>|null){const got:SourceFileBody[]=[],state={next,error:null as string|null};return{got,state,sourceFiles:async(body:SourceFileBody)=>{got.push(readSourceFileBody(body));if(state.error)throw Error(state.error);if(body.report)state.next=null;return readSourceFileReply({schemaVersion:1,installationId:identity.installationId,projectId:identity.projectId,request:state.next});}};}

test('요청받은 파일을 읽어 크기와 해시만 보낸다',async()=>{
 const cwd=folder();writeFileSync(join(cwd,'a.md'),'가나');mkdirSync(join(cwd,'dir'));const r=request(cwd,['a.md','없음.md','dir']),s=server(r);
 await new SourceFileAgent({identity,cwd,server:s,notify:()=>{}}).step();
 assert.deepEqual(s.got,[{report:null},{report:{requestRef:r.ref,files:[{path:'a.md',result:'READ',bytes:6,hash:sha('가나')},{path:'없음.md',result:'MISSING',bytes:null,hash:null},{path:'dir',result:'NOT_FILE',bytes:null,hash:null}]}}]);
});
test('요청한 폴더가 이 PC의 작업 폴더가 아니면 읽지 않는다',async()=>{
 const cwd=folder();writeFileSync(join(cwd,'a.md'),'x');const s=server(request(folder(),['a.md']));await new SourceFileAgent({identity,cwd,server:s,notify:()=>{}}).step();
 assert.deepEqual(s.got[1]!.report!.files,[{path:'a.md',result:'OTHER_FOLDER',bytes:null,hash:null}]);
});
test('폴더 밖을 가리키는 링크는 읽지 않는다',async()=>{
 const cwd=folder(),other=folder();writeFileSync(join(other,'secret.md'),'x');symlinkSync(other,join(cwd,'link'),'junction');
 assert.deepEqual(await readSourceFile(cwd,'link/secret.md'),{path:'link/secret.md',result:'OUTSIDE',bytes:null,hash:null});
});
test('읽는 동안 바뀐 파일과 너무 큰 파일은 관측으로 보내지 않는다',async()=>{
 const cwd=folder(),path=join(cwd,'a.md');writeFileSync(path,'처음');
 assert.equal((await readSourceFile(cwd,'a.md',{during:()=>appendFileSync(path,'더')})).result,'CHANGED');
 assert.equal((await readSourceFile(cwd,'a.md',{limit:3})).result,'TOO_LARGE');
});
test('답이 닿았는지 모르면 같은 관측을 다시 보내고, 요청이 끝났으면 버린다',async()=>{
 const cwd=folder();writeFileSync(join(cwd,'a.md'),'x');const s=server(request(cwd,['a.md'])),agent=new SourceFileAgent({identity,cwd,server:s,notify:()=>{}});
 const send=s.sourceFiles;let lost=true;s.sourceFiles=async body=>{if(body.report&&lost){lost=false;s.got.push(body);throw Error('CONNECTOR_RESULT_UNKNOWN');}return send(body);};
 await assert.rejects(agent.step(),/CONNECTOR_RESULT_UNKNOWN/);writeFileSync(join(cwd,'a.md'),'그 사이 바뀜');await agent.step();assert.deepEqual(s.got.at(-1),s.got[1]);
 const late=server(request(cwd,['a.md'])),other=new SourceFileAgent({identity,cwd,server:late,notify:()=>{}}),ok=late.sourceFiles;late.sourceFiles=async body=>{if(body.report)throw Error('SOURCE_FILE_EXPIRED');return ok(body);};await other.step();late.state.next=null;late.sourceFiles=ok;await other.step();assert.deepEqual(late.got.at(-1),{report:null});
});
