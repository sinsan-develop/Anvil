import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {rootCertificates} from 'node:tls';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Pool} from 'pg';
import {buildApp} from '../../../apps/server/app.ts';
import {AccessRepository,AuthFailure} from '../../../apps/server/modules/access/repository.ts';
import {publicCertificates,setupCa,type ConnectorSetupSource} from '../../../apps/server/modules/connections/connector-setup.ts';
import {readPcSetup,SetupPc,setupProblem} from '../../../apps/web/src/features/connections/SetupPc.ts';
import {ApiClient,ApiError} from '../../../apps/web/src/api/client.ts';

const helper='a'.repeat(64),runtime={agent:'CODEX',version:'0.172.0',executableSha256:'b'.repeat(64),helperSourceSha256:helper,isolation:'WINDOWS_MXC'} as const,origin='https://localhost:3830',token='t'.repeat(43);
const bundle={schemaVersion:1,helperSourceSha256:helper,version:'0.1.0',files:{'runtime/connector.mjs':'console.log("연결")'},install:'Write-Host 설치\n',uninstall:'Write-Host 제거\n'};
async function server(work:(app:ReturnType<typeof buildApp>)=>Promise<void>,change:Partial<ConnectorSetupSource>={},stored:unknown=bundle,setup=true){
 const root=mkdtempSync(join(tmpdir(),'anvil-setup-')),file=join(root,'bundle.json');if(stored!==null)writeFileSync(file,JSON.stringify(stored));
 const pool=new Pool({host:'127.0.0.1',port:1,connectionTimeoutMillis:50}),repository=new AccessRepository(pool,{installationId:randomUUID(),key:randomBytes(32)});repository.session=async v=>{if(v!==token)throw new AuthFailure('AUTH_REQUIRED');return {} as any;};
 const app=buildApp({},undefined,{repository,origin},undefined,undefined,{enabled:true,...(setup?{setup:{origin,ca:rootCertificates[0]!,runtime,bundle:pathToFileURL(file),...change}}:{})} as any);
 try{await work(app);}finally{await app.close();await pool.end();rmSync(root,{recursive:true,force:true});}
}
const get=(app:ReturnType<typeof buildApp>,url:string,headers:Record<string,string>={})=>app.inject({method:'GET',url:'/api/v1/connector/'+url,headers:{host:'localhost:3830',cookie:'__Host-anvil.sid='+token,...headers}});
const dataOf=(file:string)=>JSON.parse(file.split('#ANVIL-DATA')[1]!);

test('로그인한 사람만 설치 파일을 받고, 파일에는 이 서버의 주소·공개 인증서·확인한 해시가 들어간다',()=>server(async app=>{
 for(const url of ['setup','setup-file']){assert.equal((await get(app,url,{cookie:''})).statusCode,401);assert.equal((await get(app,url,{host:'evil.example'})).statusCode,403);}
 assert.ok((await get(app,'setup')).json().downloadBytes>200_000_000);const r=await get(app,'setup-file');assert.equal(r.statusCode,200);
 assert.match(String(r.headers['content-disposition']),/^attachment; filename="Anvil-PC-Setup\.cmd"$/);assert.equal(r.headers['content-type'],'application/octet-stream');assert.match(String(r.headers['cache-control']),/no-store/);
 const v=dataOf(r.body);assert.equal(v.origin,origin);assert.equal(v.codex.executableSha256,runtime.executableSha256);assert.match(v.codex.url,/^https:\/\/releases\.openai\.com\/codex\/releases\/0\.172\.0\//);assert.match(v.node.url,/^https:\/\/nodejs\.org\//);for(const p of [v.node,v.codex])assert.match(p.sha256,/^[0-9a-f]{64}$/);
 assert.equal(Buffer.from(v.files['runtime/connector.mjs'],'base64').toString(),bundle.files['runtime/connector.mjs']);assert.match(Buffer.from(v.files['ca.crt'],'base64').toString(),/BEGIN CERTIFICATE/);assert.match(Buffer.from(v.files['uninstall.cmd'],'base64').toString(),/제거/);
 assert.equal(r.body.includes(token),false);assert.doesNotMatch(r.body.replaceAll('\r\n',''),/\n/);
}));
test('공인 인증서를 쓰는 서버의 설치 파일에는 인증서를 넣지 않는다',()=>server(async app=>{assert.equal('ca.crt'in dataOf((await get(app,'setup-file')).body).files,false);},{ca:null}));
test('묶음이 없거나 서버와 맞지 않거나 받을 Codex를 모르면 만들지 않는다',async()=>{
 for(const [change,stored] of [[{},null],[{},{...bundle,helperSourceSha256:'c'.repeat(64)}],[{runtime:{...runtime,version:'0.999.0'}},bundle]] as const)await server(async app=>{for(const url of ['setup','setup-file']){const r=await get(app,url);assert.equal(r.statusCode,409);assert.equal(r.json().code,'CONNECTOR_SETUP_UNAVAILABLE');}},change,stored);
 await server(async app=>{assert.equal((await get(app,'setup')).statusCode,404);},{},bundle,false);
});
test('인증 파일에 개인키가 섞여 있어도 공개 인증서만 내보낸다',()=>{
 const key='-----BEGIN PRIVATE '+'KEY-----\nQUJD\n-----END PRIVATE '+'KEY-----\n',text=publicCertificates(key+rootCertificates[0]+'\n'+key);assert.doesNotMatch(text,/PRIVATE/);assert.match(text,/BEGIN CERTIFICATE/);assert.throws(()=>publicCertificates(key),/CONNECTOR_SETUP_CA_INVALID/);
});
test('인증 기관 파일은 서버 인증서를 발급한 것일 때만 쓰고, 직접 정한 파일이 틀리면 알린다',async()=>{
 const root=mkdtempSync(join(tmpdir(),'anvil-ca-')),cert=join(root,'server.crt'),own=join(root,'ca.crt'),self=rootCertificates[0]!,other=rootCertificates[1]!;
 try{writeFileSync(cert,self);assert.equal(await setupCa(cert),null);writeFileSync(own,self);assert.match((await setupCa(cert))!,/BEGIN CERTIFICATE/);writeFileSync(own,other);assert.equal(await setupCa(cert),null);
  await assert.rejects(setupCa(cert,own),/CONNECTOR_SETUP_CA_INVALID/);await assert.rejects(setupCa(cert,join(root,'none')),/ENOENT/);
  // PC는 중계 서버의 공인 인증서를 본다. 이 서버의 인증 기관을 넣으면 오히려 거절한다.
  writeFileSync(own,self);assert.equal(await setupCa(cert,own,true),null);
 }finally{rmSync(root,{recursive:true,force:true});}
});
test('화면은 Windows에서만 설치 단추를 보여 주고 실패하면 할 일을 알려 준다',async()=>{
 const client=new ApiClient(async()=>new Response(JSON.stringify({downloadBytes:256_022_436}),{headers:{'content-type':'application/json'}}));
 assert.match(renderToStaticMarkup(h(SetupPc,{client,windows:true})),/<button[^>]*>이 PC에 설치<\/button>/);const other=renderToStaticMarkup(h(SetupPc,{client,windows:false}));assert.match(other,/Windows PC에서 설치할 수 있습니다/);assert.doesNotMatch(other,/이 PC에 설치/);
 assert.equal(await readPcSetup(client),256_022_436);await assert.rejects(readPcSetup(new ApiClient(async()=>new Response('{}',{headers:{'content-type':'application/json'}}))),{code:'RESPONSE_INVALID'});
 assert.match(setupProblem(new ApiError('NOT_FOUND',404)),/꺼져/);assert.match(setupProblem(new ApiError('CONNECTOR_SETUP_UNAVAILABLE',409)),/관리자/);assert.match(setupProblem(new ApiError('AUTH_REQUIRED',401)),/로그인/);
});
