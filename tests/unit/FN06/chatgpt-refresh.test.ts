import assert from 'node:assert/strict';
import {test} from 'node:test';
import {refreshChatGpt,revokeChatGpt} from '../../../apps/connector/security/chatgpt-sign-in.ts';
import type {SavedChatGptLogin} from '../../../apps/connector/security/chatgpt-sign-in.ts';

const scope='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct',now=1_790_000_000_000;
const login:SavedChatGptLogin={schemaVersion:1,clientId:'oaiapp_synthetic',hostId:'urn:uuid:8c10a7c8-bfa8-458c-a24b-1f0578119407',subject:'subject-synthetic',scope,refreshToken:'OLD_REFRESH'};
const good={access_token:'NEW_ACCESS',refresh_token:'NEW_REFRESH',token_type:'Bearer',expires_in:3600,scope};
async function refresh(reply:()=>Response|Promise<Response>,keep=async(_:SavedChatGptLogin)=>{}){
 const posts:{url:string;body:URLSearchParams}[]=[],kept:SavedChatGptLogin[]=[];
 const result=await refreshChatGpt({login,now:()=>now,keep:async v=>{await keep(v);kept.push(v);},fetch:async(url,init)=>{posts.push({url,body:new URLSearchParams(String(init?.body))});return reply();}}).then(value=>({value,error:null}),(error:Error)=>({value:null,error}));
 return {...result,posts,kept};
}

test('갱신은 저장된 앱 번호와 토큰만 보내고, 새 토큰을 저장한 뒤에만 쓴다',async()=>{
 const r=await refresh(()=>Response.json(good));assert.equal(r.error,null);
 assert.equal(r.posts.length,1);assert.equal(r.posts[0]!.url,'https://auth.openai.com/api/accounts/oauth/token');
 assert.deepEqual(Object.fromEntries(r.posts[0]!.body),{grant_type:'refresh_token',client_id:'oaiapp_synthetic',refresh_token:'OLD_REFRESH',resource:'https://api.openai.com/v1'});
 assert.deepEqual(r.kept,[{...login,refreshToken:'NEW_REFRESH'}]);assert.equal(r.value!.accessToken(),'NEW_ACCESS');assert.equal(r.value!.expiresAt,now+3_600_000);
 assert.doesNotMatch(JSON.stringify(r.value),/NEW_/);r.value!.forget();assert.throws(()=>r.value!.accessToken(),{message:'CHATGPT_SIGN_IN_FORGOTTEN'});
});
test('새 토큰을 저장하지 못하면 접근 토큰을 돌려주지 않는다',async()=>{
 const r=await refresh(()=>Response.json(good),async()=>{throw Error('PRIVATE disk');});assert.equal(r.error?.message,'CHATGPT_TOKEN_SAVE_FAILED');
});
test('쓸 수 없는 토큰은 다시 로그인으로, 일시 장애는 토큰을 지키는 오류로 나눈다',async()=>{
 for(const error of ['invalid_grant','invalid_refresh_token','token_expired','refresh_token_expired','refresh_token_invalidated','refresh_token_reused'])for(const body of [{error},{error:{code:error}}]){const r=await refresh(()=>Response.json(body,{status:400}));assert.equal(r.error?.message,'CHATGPT_SIGN_IN_REQUIRED',error);assert.equal(r.kept.length,0);}
 for(const reply of [()=>Response.json({error:'server_error'},{status:500}),()=>new Response('PRIVATE',{status:502}),()=>Response.json({error:'temporarily_unavailable'},{status:400}),()=>{throw Error('PRIVATE network');}]){const r=await refresh(reply);assert.equal(r.error?.message,'CHATGPT_REFRESH_UNAVAILABLE');}
});
test('갱신 응답이 형식에 맞지 않거나 요금제 사용이 빠지면 저장하지 않는다',async()=>{
 for(const bad of [{refresh_token:undefined},{refresh_token:'OLD REFRESH'},{access_token:''},{token_type:'mac'},{expires_in:0}]){const r=await refresh(()=>Response.json({...good,...bad}));assert.equal(r.error?.message,'CHATGPT_TOKEN_RESPONSE_INVALID',JSON.stringify(bad));assert.equal(r.kept.length,0);}
 const r=await refresh(()=>Response.json({...good,scope:'openid'}));assert.equal(r.error?.message,'CHATGPT_PLAN_USE_NOT_GRANTED');
});

const endpoint='https://auth.openai.com/api/accounts/oauth/revoke';
async function revoke(replies:(()=>Response)[],revocation_endpoint:unknown=endpoint){
 const posts:{url:string;body:URLSearchParams}[]=[],waits:number[]=[];
 const confirmed=await revokeChatGpt({login,sleep:async ms=>{waits.push(ms);},fetch:async(url,init)=>{if(url.endsWith('/.well-known/openid-configuration'))return Response.json({issuer:'https://auth.openai.com',revocation_endpoint});posts.push({url,body:new URLSearchParams(String(init?.body))});return replies.shift()!();}});
 return {confirmed,posts,waits};
}
test('폐기는 빈 200만 확인으로 보고, 일시 장애는 세 번까지 다시 보낸다',async()=>{
 const ok=await revoke([()=>new Response('',{status:200})]);assert.equal(ok.confirmed,true);assert.equal(ok.posts[0]!.url,endpoint);assert.deepEqual(Object.fromEntries(ok.posts[0]!.body),{token:'OLD_REFRESH',token_type_hint:'refresh_token',client_id:'oaiapp_synthetic'});
 const down=()=>new Response('',{status:503}),later=await revoke([down,()=>{throw Error('network');},()=>new Response('',{status:200})]);assert.equal(later.confirmed,true);assert.equal(later.posts.length,3);assert.equal(later.waits.length,2);
 const never=await revoke([down,down,down]);assert.equal(never.confirmed,false);assert.equal(never.posts.length,3);
 const denied=await revoke([()=>Response.json({error:'invalid_client'},{status:401})]);assert.equal(denied.confirmed,false);assert.equal(denied.posts.length,1);
});
test('폐기 주소가 OpenAI 로그인 서버가 아니면 토큰을 보내지 않는다',async()=>{
 for(const bad of ['https://example.invalid/revoke','http://auth.openai.com/revoke','https://auth.openai.com@example.invalid/',null]){const r=await revoke([],bad);assert.equal(r.confirmed,false);assert.equal(r.posts.length,0,String(bad));}
});
