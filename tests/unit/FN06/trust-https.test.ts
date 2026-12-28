import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mock,test} from 'node:test';
import {TrustHttpsClient,readProtocolReply} from '../../../apps/connector/runtime/trust-https.ts';

test('native HTTPS 연결은 정확 Origin만 받고 임의 URL/평문/다른 경로를 거절한다',()=>{
 for(const origin of ['http://172.27.253.53:3830','https://user:pass@172.27.253.53:3830','https://172.27.253.53:3830/other','https://172.27.253.53:3830?token=x','https://172.27.253.53:3830#x'])assert.throws(()=>new TrustHttpsClient({origin,ca:'public-ca'}),{message:'CONNECTOR_HTTPS_CONFIG_INVALID'});
 assert.throws(()=>new TrustHttpsClient({origin:'https://172.27.253.53:3830',ca:''}),{message:'CONNECTOR_HTTPS_CONFIG_INVALID'});
 // 공인 인증서를 쓰는 서버는 따로 줄 인증서가 없다. Node가 아는 인증 기관으로 확인한다.
 assert.equal(new TrustHttpsClient({origin:'https://anvil.example',ca:null}).origin,'https://anvil.example');
 const client=new TrustHttpsClient({origin:'https://172.27.253.53:3830',ca:'public-ca'});assert.equal(client.origin,'https://172.27.253.53:3830');
});
test('native reply는 비밀 원문을 오류로 반사하지 않고 redirect·과대·잘못된 JSON을 성공 처리하지 않는다',()=>{
 for(const [status,body] of [[302,'{}'],[200,'x'.repeat(16385)],[200,'{"secret":"do-not-echo"'],[200,'{"x":1,"x":2}'],[200,'{"executionAuthorized":true,"grants":[]}'],[200,'{"executionAuthorized":false,"grants":["RUN"]}']] as const)assert.throws(()=>readProtocolReply(status,body),e=>e instanceof Error&&!e.message.includes('do-not-echo')&&!e.message.includes('xxxxx'));
 // 앱이 다시 켜지는 동안 중계 서버가 보내는 안내 화면이다. 거절이 아니므로 다시 시도할 수 있어야 한다.
 assert.throws(()=>readProtocolReply(502,'<html>502 Bad Gateway</html>'),{message:'CONNECTOR_RESULT_UNKNOWN',status:502});
 assert.throws(()=>readProtocolReply(403,'{"code":"ORIGIN_INVALID","secret":"do-not-echo"}'),{message:'ORIGIN_INVALID'});
 assert.throws(()=>readProtocolReply(403,'{"code":"PRIVATE_PASSWORD_VALUE"}'),{message:'CONNECTOR_REQUEST_FAILED'});
 assert.deepEqual(readProtocolReply(200,'{"status":"HOST_PROOF_REQUIRED","grants":[],"executionAuthorized":false}'),{status:'HOST_PROOF_REQUIRED',grants:[],executionAuthorized:false});
});
test('중계 서버의 502·504 HTML 화면은 결과를 모르는 것으로 보고, 다른 HTML 응답은 잘못된 응답으로 본다',async()=>{
 let status=502;const request=(_url:URL,_options:unknown,done:(res:unknown)=>void)=>Object.assign(new EventEmitter(),{destroy(){},end(){const res=Object.assign(new EventEmitter(),{statusCode:status,headers:{'content-type':'text/html'},destroy(){}});done(res);res.emit('data',Buffer.from('<html>x</html>'));res.emit('end');}});
 const fake=mock.module('node:https',{namedExports:{request}});
 try{const {TrustHttpsClient:Client}=await import('../../../apps/connector/runtime/trust-https.ts?proxy-page' as string),client=new Client({origin:'https://anvil.example',ca:null}),find=()=>client.find(Buffer.alloc(32).toString('base64url'));
  for(status of [502,504])await assert.rejects(find(),{message:'CONNECTOR_RESULT_UNKNOWN',status});
  for(status of [200,403])await assert.rejects(find(),{message:'CONNECTOR_RESPONSE_INVALID'});
 }finally{fake.restore();}
});
