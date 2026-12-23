import {createHash,createPublicKey,randomBytes,verify} from 'node:crypto';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';

/** C1 확인용 ChatGPT 로그인(로컬 앱용 OAuth, PKCE). 토큰은 메모리에만 두며 파일·DB·로그에 쓰지 않는다.
 * 사용자가 자기 브라우저에서 직접 로그인한다. 기존 `codex login` 정보는 읽지 않는다. */
const issuer='https://auth.openai.com',resource='https://api.openai.com/v1',planScope='chatgpt.tokens.use.direct';
const scope='openid profile email offline_access resource.invoke '+planScope,temporaryClient='dynamic_agent_client';
const clientPattern=/^[A-Za-z0-9_-]{1,200}$/,tokenPattern=/^[A-Za-z0-9._~+/=-]{1,16384}$/;

export interface ChatGptSignInOptions{
 hostId:string;agentName:string;/** 이전에 발급받은 앱 번호. 비밀이 아니다. */clientId?:string;timeoutMs:number;
 now:()=>number;open:(url:string)=>Promise<void>;fetch:(url:string,init?:RequestInit)=>Promise<Response>;
}
export interface ChatGptSignIn{readonly clientId:string;readonly expiresAt:number;accessToken():string;forget():void}
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v);

export function verifyIdToken(token:string,jwks:unknown,expected:{clientId:string;nonce:string;now:number}):string{
 try{
  const parts=token.split('.');if(parts.length!==3||token.length>32768)throw Error();
  const [head,body,signature]=parts as [string,string,string],json=(v:string):unknown=>JSON.parse(Buffer.from(v,'base64url').toString('utf8'));
  const header=json(head),claims=json(body);if(!object(header)||!object(claims)||header.alg!=='RS256'||typeof header.kid!=='string'||!object(jwks)||!Array.isArray(jwks.keys))throw Error();
  const keys=jwks.keys.filter(k=>object(k)&&k.kid===header.kid&&k.kty==='RSA'&&(k.alg===undefined||k.alg==='RS256')&&(k.use===undefined||k.use==='sig'));
  if(keys.length!==1||!verify('sha256',Buffer.from(head+'.'+body),createPublicKey({key:keys[0],format:'jwk'}),Buffer.from(signature,'base64url')))throw Error();
  const audience=Array.isArray(claims.aud)&&claims.aud.length===1?claims.aud[0]:claims.aud;
  if(claims.iss!==issuer||audience!==expected.clientId||claims.nonce!==expected.nonce||typeof claims.exp!=='number'||claims.exp<=expected.now-60||typeof claims.iat!=='number'||claims.iat>expected.now+60||typeof claims.sub!=='string'||!claims.sub)throw Error();
  return claims.sub;
 }catch{throw Error('CHATGPT_ID_TOKEN_INVALID');}
}

/** state가 맞는 callback 하나만 받는다. 그 밖의 요청은 400으로 답하고 계속 기다린다. */
async function authorize(o:ChatGptSignInOptions,state:string,nonce:string,challenge:string){
 const server=createServer();
 await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);}).catch(()=>{throw Error('CHATGPT_CALLBACK_LISTEN_FAILED');});
 let timer:NodeJS.Timeout|undefined;
 try{
  const redirectUri=`http://127.0.0.1:${(server.address() as AddressInfo).port}/auth/callback`;
  const url=new URL(issuer+'/api/accounts/authorize');
  for(const [k,v] of Object.entries({client_id:o.clientId??temporaryClient,...(o.clientId?{}:{agent_name_hint:o.agentName}),ext_agent_host_id:o.hostId,response_type:'code',redirect_uri:redirectUri,scope,resource,state,nonce,code_challenge_method:'S256',code_challenge:challenge}))url.searchParams.set(k,v);
  const callback=new Promise<URLSearchParams>((ok,fail)=>{
   timer=setTimeout(()=>fail(Error('CHATGPT_SIGN_IN_TIMEOUT')),o.timeoutMs);
   server.on('request',(request,response)=>{
    const target=new URL(request.url??'/','http://127.0.0.1'),q=target.searchParams;
    const valid=request.method==='GET'&&target.pathname==='/auth/callback'&&q.getAll('state').length===1&&q.get('state')===state&&(q.get('iss')??issuer)===issuer;
    response.writeHead(valid?200:400,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer',connection:'close'});
    response.end(valid?'Anvil 로그인 응답을 받았습니다. 이 창을 닫아도 됩니다.':'잘못된 요청입니다.');
    if(valid)ok(q);
   });
  });
  callback.catch(()=>{});
  await o.open(url.href).catch(()=>{throw Error('CHATGPT_BROWSER_OPEN_FAILED');});
  return {query:await callback,redirectUri};
 }finally{clearTimeout(timer);server.close();server.closeAllConnections();}
}

export async function signInWithChatGpt(o:ChatGptSignInOptions):Promise<ChatGptSignIn>{
 if(!/^urn:uuid:[0-9a-f-]{36}$/.test(o.hostId)||!o.agentName||(o.clientId!==undefined&&(!clientPattern.test(o.clientId)||o.clientId===temporaryClient))||!Number.isSafeInteger(o.timeoutMs)||o.timeoutMs<1||o.timeoutMs>600_000)throw Error('CHATGPT_SIGN_IN_OPTIONS_INVALID');
 const random=()=>randomBytes(32).toString('base64url'),state=random(),nonce=random(),verifier=random();
 const {query,redirectUri}=await authorize(o,state,nonce,createHash('sha256').update(verifier).digest('base64url'));
 if(query.has('error'))throw Error('CHATGPT_SIGN_IN_DENIED');
 const code=query.get('code'),clientId=o.clientId??query.get('client_id');
 if(!code||!clientId||!clientPattern.test(clientId)||clientId===temporaryClient)throw Error('CHATGPT_REGISTRATION_INCOMPLETE');
 const signal=()=>AbortSignal.timeout(30_000);
 let token:unknown,jwks:unknown;
 try{
  const response=await o.fetch(issuer+'/api/accounts/oauth/token',{method:'POST',redirect:'error',signal:signal(),headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',client_id:clientId,code,code_verifier:verifier,redirect_uri:redirectUri,resource}).toString()});
  if(response.status!==200)throw Error();token=await response.json();
 }catch{throw Error('CHATGPT_TOKEN_EXCHANGE_FAILED');}
 if(!object(token)||typeof token.access_token!=='string'||!tokenPattern.test(token.access_token)||token.token_type!=='Bearer'||typeof token.id_token!=='string'||typeof token.scope!=='string'||!Number.isSafeInteger(token.expires_in)||(token.expires_in as number)<1)throw Error('CHATGPT_TOKEN_RESPONSE_INVALID');
 if(!token.scope.split(' ').includes(planScope))throw Error('CHATGPT_PLAN_USE_NOT_GRANTED');
 try{const response=await o.fetch(issuer+'/.well-known/jwks.json',{redirect:'error',signal:signal()});if(response.status!==200)throw Error();jwks=await response.json();}catch{throw Error('CHATGPT_SIGNING_KEYS_UNAVAILABLE');}
 verifyIdToken(token.id_token,jwks,{clientId,nonce,now:Math.floor(o.now()/1000)});
 // 갱신용 토큰과 ID 토큰은 보관하지 않는다. 접근 토큰은 closure에만 있어 직렬화되지 않는다.
 let held:string|null=token.access_token;
 return Object.freeze({clientId,expiresAt:o.now()+(token.expires_in as number)*1000,accessToken:()=>{if(held===null)throw Error('CHATGPT_SIGN_IN_FORGOTTEN');return held;},forget:()=>{held=null;}});
}
