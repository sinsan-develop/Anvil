import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {test} from 'node:test';
import {Codex0161Codec} from '../../../apps/connector/adapters/primary/codec.ts';

const root=new URL('../../../contracts/vendor/codex/0.172.0/',import.meta.url);
const frame=(value:unknown)=>Buffer.from(JSON.stringify(value)+'\n');
const initResult={codexHome:'C:\\synthetic-only',platformFamily:'windows',platformOs:'windows',userAgent:'synthetic'};
const thread={id:'thread-a',cliVersion:'0.172.0',createdAt:1,cwd:'C:\\synthetic-only',ephemeral:false,modelProvider:'synthetic',preview:'',projectId:null,sessionId:'session-a',source:'appServer',status:{type:'idle'},turns:[],updatedAt:1};
const threadResult={approvalPolicy:'untrusted',approvalsReviewer:'user',cwd:'C:\\synthetic-only',model:'synthetic',modelProvider:'synthetic',sandbox:{type:'readOnly',networkAccess:false},thread};
function ready(version?:'0.161.0'|'0.172.0'){
 const c=new Codex0161Codec({maxFrameBytes:65536,maxPending:8},undefined,version);
 assert.equal(c.encodeRequest('initialize','init',{clientInfo:{name:'anvil',version:'0.1'}}).kind,'ENCODED');
 assert.equal(c.push(frame({id:'init',result:initResult}))[0]!.kind,'RPC_RESPONSE');
 assert.equal(c.encodeInitialized().kind,'ENCODED');
 assert.equal(c.encodeRequest('thread/start',1,{}).kind,'ENCODED');
 assert.equal(c.push(frame({id:1,result:threadResult}))[0]!.kind,'RPC_RESPONSE');
 return c;
}
const unhandled={method:'thread/name/updated',params:{threadId:'thread-a',threadName:'synthetic'}};

test('0.172.0 고정본은 manifest의 파일 수·해시와 모두 일치한다',()=>{
 const manifest=JSON.parse(readFileSync(new URL('schema-manifest.json',root),'utf8'));
 const actual=readdirSync(new URL('schema/',root),{recursive:true,withFileTypes:true}).filter(v=>v.isFile());
 assert.equal(manifest.files.length,331);assert.equal(actual.length,331);
 for(const file of manifest.files){const bytes=readFileSync(new URL(file.path,root));assert.equal(bytes.length,file.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.sha256);}
});
test('버전을 정하지 않으면 0.161.0 동작 그대로 처리 목록 밖 알림에서 닫힌다',()=>{
 const f=ready().push(frame(unhandled));assert.equal(f[0]!.kind,'PROTOCOL_UNKNOWN');assert.equal(f[0]!.code,'UNSUPPORTED_METHOD');
});
test('0.172.0은 규격에 있는 처리 목록 밖 알림을 원문 없이 기록하고 연결을 유지한다',()=>{
 const c=ready('0.172.0'),f=c.push(frame(unhandled));
 assert.equal(f[0]!.kind,'UNHANDLED_NOTIFICATION');assert.equal(JSON.stringify(f).includes('thread-a'),false);assert.match(f[0]!.payloadDigest!,/^[0-9a-f]{64}$/);
 assert.equal(c.encodeRequest('turn/start',2,{threadId:'thread-a',input:[]}).kind,'ENCODED');
});
test('0.172.0도 규격에 없는 알림, 형식이 틀린 알림, 처리하지 않는 서버 요청에서는 닫힌다',()=>{
 for(const [value,code] of [
  [{method:'synthetic/not-in-schema',params:{}},'UNSUPPORTED_METHOD'],
  [{method:'thread/name/updated',params:{threadName:1}},'SCHEMA_INVALID'],
  [{id:'s1',method:'item/tool/call',params:{}},'UNSUPPORTED_METHOD'],
 ] as const){const f=ready('0.172.0').push(frame(value));assert.equal(f[0]!.kind,'PROTOCOL_UNKNOWN');assert.equal(f[0]!.code,code);}
});
test('0.172.0은 실제 알림에 붙는 발신 시각을 받아들이고, 기본값은 이전처럼 닫힌다',()=>{
 const real={method:'remoteControl/status/changed',params:{status:'disabled',serverName:'synthetic',installationId:'synthetic',environmentId:null},emittedAtMs:1798018970060},started={method:'thread/status/changed',params:{threadId:'thread-a',status:{type:'idle'}},emittedAtMs:1};
 assert.equal(ready('0.172.0').push(frame(real))[0]!.kind,'UNHANDLED_NOTIFICATION');assert.equal(ready('0.172.0').push(frame(started))[0]!.kind,'THREAD_FACT');
 assert.equal(ready('0.172.0').push(frame({...started,emittedAtMs:'x'}))[0]!.code,'SCHEMA_INVALID');assert.equal(ready('0.172.0').push(frame({...started,extra:1}))[0]!.code,'SCHEMA_INVALID');
 assert.equal(ready().push(frame(started))[0]!.code,'SCHEMA_INVALID');
});
test('0.172.0에서도 도구 승인 응답은 제품 codec이 만들지 않는다',()=>{
 assert.equal(ready('0.172.0').encodeToolDecision('a','accept').code,'SERVER_DECISION_VERIFIER_NOT_CONNECTED');
});
test('고정하지 않은 버전은 거절한다',()=>{
 assert.throws(()=>new Codex0161Codec({maxFrameBytes:1024,maxPending:1},undefined,'0.173.0' as any),/CODEC_OPTIONS_INVALID/);
});
