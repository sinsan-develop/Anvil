import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {request} from 'node:http';
import {test} from 'node:test';
import {signInWithChatGpt,verifyIdToken} from '../../../apps/connector/security/chatgpt-sign-in.ts';
import type {ChatGptSignInOptions} from '../../../apps/connector/security/chatgpt-sign-in.ts';

const issuer='https://auth.openai.com',{publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048}),other=generateKeyPairSync('rsa',{modulusLength:2048});
const jwks={keys:[{...publicKey.export({format:'jwk'}),kid:'k1',alg:'RS256',use:'sig'}]},hostId='urn:uuid:8c10a7c8-bfa8-458c-a24b-1f0578119407';
const b64=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url');
function jwt(claims:Record<string,unknown>,key=privateKey,header:Record<string,unknown>={alg:'RS256',kid:'k1'}){const body=b64(header)+'.'+b64(claims);return body+'.'+sign('sha256',Buffer.from(body),key).toString('base64url');}
const now=1_790_000_000,claims={iss:issuer,aud:'oaiapp_synthetic',sub:'subject-synthetic',exp:now+300,iat:now,nonce:'n1'};
const scopes='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';

test('ID 토큰은 서명·발급자·대상·만료·nonce가 모두 맞아야 한다',()=>{
 const expected={clientId:'oaiapp_synthetic',nonce:'n1',now};
 assert.equal(verifyIdToken(jwt(claims),jwks,expected),'subject-synthetic');
 assert.equal(verifyIdToken(jwt({...claims,aud:['oaiapp_synthetic']}),jwks,expected),'subject-synthetic');
 for(const bad of [
  jwt(claims,other.privateKey),jwt(claims,privateKey,{alg:'none',kid:'k1'}),jwt(claims,privateKey,{alg:'HS256',kid:'k1'}),jwt(claims,privateKey,{alg:'RS256',kid:'k2'}),
  jwt({...claims,iss:'https://example.invalid'}),jwt({...claims,aud:'other'}),jwt({...claims,aud:['oaiapp_synthetic','other']}),jwt({...claims,exp:now-61}),jwt({...claims,iat:now+600}),jwt({...claims,nonce:'n2'}),jwt({...claims,sub:''}),'a.b','',
 ])assert.throws(()=>verifyIdToken(bad,jwks,expected),{message:'CHATGPT_ID_TOKEN_INVALID'});
});

interface Hooks{keep?:ChatGptSignInOptions['keep'];callback?:(url:URL)=>Record<string,string>|null;token?:(body:URLSearchParams,nonce:string)=>Record<string,unknown>;status?:number;clientId?:string}
/** 실제 외부 요청 없이 실제 loopback callback만 쓴다. */
async function run(hooks:Hooks={}){
 const opened:URL[]=[],posts:{url:string;body:URLSearchParams}[]=[],replies:number[]=[];let nonce='',challenge='';
 const options:ChatGptSignInOptions={
  hostId,agentName:'Anvil',...(hooks.keep?{keep:hooks.keep}:{}),...(hooks.clientId?{clientId:hooks.clientId}:{}),timeoutMs:3000,now:()=>now*1000,
  open:async url=>{
   const u=new URL(url);opened.push(u);nonce=u.searchParams.get('nonce')!;challenge=u.searchParams.get('code_challenge')!;
   const q=hooks.callback?hooks.callback(u):{code:'code-synthetic',state:u.searchParams.get('state')!,...(hooks.clientId?{}:{client_id:'oaiapp_synthetic'})};
   if(!q)return;const back=new URL(u.searchParams.get('redirect_uri')!);for(const [k,v] of Object.entries(q))back.searchParams.set(k,v);
   await new Promise<void>((ok,fail)=>request(back,r=>{replies.push(r.statusCode!);r.resume();r.on('end',ok);}).on('error',fail).end());
  },
  fetch:async (url,init)=>{
   if(url===issuer+'/.well-known/jwks.json')return Response.json(jwks);
   const body=new URLSearchParams(String(init?.body));posts.push({url,body});
   if(hooks.status)return new Response('{"error":"invalid_grant","detail":"PRIVATE"}',{status:hooks.status});
   const base={access_token:'PRIVATE_ACCESS',refresh_token:'PRIVATE_REFRESH',id_token:jwt({...claims,nonce}),token_type:'Bearer',expires_in:3600,scope:scopes};
   return Response.json({...base,...hooks.token?.(body,nonce)});
  }
 };
 const result=await signInWithChatGpt(options).then(value=>({value,error:null}),(error:Error)=>({value:null,error}));
 return {...result,opened,posts,replies,challenge};
}

test('새 연결은 공식 인가 주소와 PKCE로 로그인하고 토큰을 직렬화되지 않게 돌려준다',async()=>{
 const r=await run();assert.equal(r.error,null);const u=r.opened[0]!,p=u.searchParams;
 assert.equal(u.origin+u.pathname,issuer+'/api/accounts/authorize');
 assert.equal(p.get('client_id'),'dynamic_agent_client');assert.equal(p.get('agent_name_hint'),'Anvil');assert.equal(p.get('ext_agent_host_id'),hostId);
 assert.equal(p.get('scope'),scopes);assert.equal(p.get('resource'),'https://api.openai.com/v1');assert.equal(p.get('response_type'),'code');assert.equal(p.get('code_challenge_method'),'S256');
 assert.match(p.get('redirect_uri')!,/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
 const post=r.posts[0]!;assert.equal(post.url,issuer+'/api/accounts/oauth/token');
 assert.equal(post.body.get('client_id'),'oaiapp_synthetic');assert.equal(post.body.get('redirect_uri'),p.get('redirect_uri'));assert.equal(post.body.get('resource'),'https://api.openai.com/v1');
 assert.equal(createHash('sha256').update(post.body.get('code_verifier')!).digest('base64url'),r.challenge);
 assert.equal(r.value!.clientId,'oaiapp_synthetic');assert.equal(r.value!.expiresAt,now*1000+3600_000);assert.equal(r.value!.accessToken(),'PRIVATE_ACCESS');
 const {inspect}=await import('node:util');for(const text of [JSON.stringify(r.value),inspect(r.value,{depth:9,showHidden:true})])assert.equal(/PRIVATE|subject-synthetic/.test(text),false);
 r.value!.forget();assert.throws(()=>r.value!.accessToken(),{message:'CHATGPT_SIGN_IN_FORGOTTEN'});
});
test('이미 발급받은 앱 번호가 있으면 이름 힌트 없이 그 번호로 로그인한다',async()=>{
 const r=await run({clientId:'oaiapp_synthetic'});assert.equal(r.error,null);assert.equal(r.opened[0]!.searchParams.get('client_id'),'oaiapp_synthetic');assert.equal(r.opened[0]!.searchParams.has('agent_name_hint'),false);
});
test('사용자가 거절하면 코드 교환을 하지 않는다',async()=>{
 const r=await run({callback:u=>({error:'access_denied',state:u.searchParams.get('state')!})});assert.equal(r.error!.message,'CHATGPT_SIGN_IN_DENIED');assert.equal(r.posts.length,0);
});
test('state가 다른 callback은 무시하고 진짜 callback을 계속 기다린다',async()=>{
 const r=await run({callback:()=>({code:'x',state:'wrong',client_id:'oaiapp_synthetic'})});assert.deepEqual(r.replies,[400]);assert.equal(r.error!.message,'CHATGPT_SIGN_IN_TIMEOUT');assert.equal(r.posts.length,0);
});
test('새 연결에 발급된 앱 번호가 없거나 임시 번호면 멈춘다',async()=>{
 for(const id of [{},{client_id:'dynamic_agent_client'}] as Record<string,string>[]){const r=await run({callback:u=>({code:'x',state:u.searchParams.get('state')!,...id})});assert.equal(r.error!.message,'CHATGPT_REGISTRATION_INCOMPLETE');assert.equal(r.posts.length,0);}
});
test('요금제 사용 권한이 없거나 토큰 응답이 틀리면 원문 없이 멈춘다',async()=>{
 const cases:[Hooks,string][]=[
  [{token:()=>({scope:'openid profile email'})},'CHATGPT_PLAN_USE_NOT_GRANTED'],[{status:400},'CHATGPT_TOKEN_EXCHANGE_FAILED'],
  [{token:()=>({token_type:'mac'})},'CHATGPT_TOKEN_RESPONSE_INVALID'],[{token:()=>({access_token:'bad token'})},'CHATGPT_TOKEN_RESPONSE_INVALID'],[{token:()=>({expires_in:0})},'CHATGPT_TOKEN_RESPONSE_INVALID'],
  [{token:()=>({id_token:jwt({...claims,nonce:'other'})})},'CHATGPT_ID_TOKEN_INVALID'],
 ];
 for(const [hooks,code] of cases){const r=await run(hooks);assert.equal(r.error!.message,code);assert.equal(/PRIVATE/.test(String(r.error!.stack)+JSON.stringify(r.error)),false);assert.equal(r.posts.length,1);}
});
test('보관 함수를 준 때만 갱신용 토큰을 넘기고, 보관하지 못하면 로그인을 끝내지 않는다',async()=>{
 const kept:unknown[]=[],r=await run({keep:async v=>{kept.push(v);}});assert.equal(r.error,null);assert.deepEqual(kept,[{schemaVersion:1,clientId:'oaiapp_synthetic',hostId,subject:'subject-synthetic',scope:scopes,refreshToken:'PRIVATE_REFRESH'}]);
 assert.equal((await run({keep:async()=>{throw Error('PRIVATE');}})).error!.message,'CHATGPT_TOKEN_SAVE_FAILED');
 assert.equal((await run({keep:async()=>{},token:()=>({refresh_token:undefined})})).error!.message,'CHATGPT_TOKEN_RESPONSE_INVALID');
});
