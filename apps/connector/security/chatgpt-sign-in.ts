import {createHash,createPublicKey,randomBytes,verify} from 'node:crypto';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';

/** ChatGPT 로그인(로컬 앱용 OAuth, PKCE)과 갱신·폐기. 접근 토큰은 메모리에만 둔다. 갱신용 토큰은 `keep`을 준 때만 그 함수에 넘긴다.
 * 사용자가 자기 브라우저에서 직접 로그인한다. 기존 `codex login` 정보는 읽지 않는다. */
const issuer='https://auth.openai.com',resource='https://api.openai.com/v1',planScope='chatgpt.tokens.use.direct';
const scope='openid profile email offline_access resource.invoke '+planScope,temporaryClient='dynamic_agent_client';
const clientPattern=/^[A-Za-z0-9_-]{1,200}$/,tokenPattern=/^[A-Za-z0-9._~+/=-]{1,16384}$/;

export interface ChatGptSignInOptions{
 hostId:string;agentName:string;/** 이전에 발급받은 앱 번호. 비밀이 아니다. */clientId?:string;timeoutMs:number;
 now:()=>number;open:(url:string)=>Promise<void>;fetch:Fetch;
 /** 갱신용 토큰을 보호 저장할 때만 준다. 없으면 갱신용 토큰은 버린다. */keep?:(login:SavedChatGptLogin)=>Promise<void>;
}
type Fetch=(url:string,init?:RequestInit)=>Promise<Response>;
/** 이 PC에 보호 저장하는 것 전부. 접근 토큰과 ID 토큰은 넣지 않는다. */
export interface SavedChatGptLogin{schemaVersion:1;clientId:string;hostId:string;subject:string;scope:string;refreshToken:string}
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
 let token:any,jwks:unknown;
 try{
  const response=await o.fetch(issuer+'/api/accounts/oauth/token',{method:'POST',redirect:'error',signal:signal(),headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',client_id:clientId,code,code_verifier:verifier,redirect_uri:redirectUri,resource}).toString()});
  if(response.status!==200)throw Error();token=await response.json();
 }catch{throw Error('CHATGPT_TOKEN_EXCHANGE_FAILED');}
 const issued=readIssued(token);if(!issued||typeof token.id_token!=='string'||typeof token.scope!=='string'||o.keep&&!issued.refreshToken)throw Error('CHATGPT_TOKEN_RESPONSE_INVALID');
 if(!token.scope.split(' ').includes(planScope))throw Error('CHATGPT_PLAN_USE_NOT_GRANTED');
 try{const response=await o.fetch(issuer+'/.well-known/jwks.json',{redirect:'error',signal:signal()});if(response.status!==200)throw Error();jwks=await response.json();}catch{throw Error('CHATGPT_SIGNING_KEYS_UNAVAILABLE');}
 const subject=verifyIdToken(token.id_token,jwks,{clientId,nonce,now:Math.floor(o.now()/1000)});
 if(o.keep)await o.keep({schemaVersion:1,clientId,hostId:o.hostId,subject,scope:token.scope,refreshToken:issued.refreshToken!}).catch(()=>{throw Error('CHATGPT_TOKEN_SAVE_FAILED');});
 return held(clientId,issued,o.now());
}
function readIssued(v:unknown):{accessToken:string;refreshToken:string|null;expiresIn:number}|null{
 if(!object(v)||typeof v.access_token!=='string'||!tokenPattern.test(v.access_token)||v.token_type!=='Bearer'||!Number.isSafeInteger(v.expires_in)||(v.expires_in as number)<1)return null;
 return {accessToken:v.access_token,refreshToken:typeof v.refresh_token==='string'&&v.refresh_token.length<=8192&&tokenPattern.test(v.refresh_token)?v.refresh_token:null,expiresIn:v.expires_in as number};
}
/** 접근 토큰은 closure에만 있어 직렬화되지 않는다. */
function held(clientId:string,issued:{accessToken:string;expiresIn:number},now:number):ChatGptSignIn{
 let token:string|null=issued.accessToken;
 return Object.freeze({clientId,expiresAt:now+issued.expiresIn*1000,accessToken:()=>{if(token===null)throw Error('CHATGPT_SIGN_IN_FORGOTTEN');return token;},forget:()=>{token=null;}});
}
const form=(fetch:Fetch,url:string,fields:Record<string,string>)=>fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30_000),headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields).toString()});
const terminal=new Set(['invalid_grant','invalid_refresh_token','token_expired','refresh_token_expired','refresh_token_invalidated','refresh_token_reused']);

/** 갱신할 때마다 갱신용 토큰이 바뀐다. 새 것을 저장한 뒤에만 접근 토큰을 돌려준다. 같은 로그인의 갱신은 부르는 쪽이 한 번에 하나만 한다. */
export async function refreshChatGpt(o:{login:SavedChatGptLogin;now:()=>number;fetch:Fetch;keep:(login:SavedChatGptLogin)=>Promise<void>}):Promise<ChatGptSignIn>{
 let status:number,body:any;
 try{const response=await form(o.fetch,issuer+'/api/accounts/oauth/token',{grant_type:'refresh_token',client_id:o.login.clientId,refresh_token:o.login.refreshToken,resource});status=response.status;body=await response.json();}catch{throw Error('CHATGPT_REFRESH_UNAVAILABLE');}
 if(status!==200)throw Error(terminal.has(object(body)&&object(body.error)?body.error.code as string:body?.error)?'CHATGPT_SIGN_IN_REQUIRED':'CHATGPT_REFRESH_UNAVAILABLE');
 const issued=readIssued(body);if(!issued||!issued.refreshToken||body.scope!==undefined&&typeof body.scope!=='string')throw Error('CHATGPT_TOKEN_RESPONSE_INVALID');
 const granted=body.scope??o.login.scope;if(!granted.split(' ').includes(planScope))throw Error('CHATGPT_PLAN_USE_NOT_GRANTED');
 await o.keep({...o.login,scope:granted,refreshToken:issued.refreshToken}).catch(()=>{throw Error('CHATGPT_TOKEN_SAVE_FAILED');});
 return held(o.login.clientId,issued,o.now());
}

/** 폐기가 확인되면 true. 확인하지 못해도 던지지 않는다. 부르는 쪽이 이 PC의 토큰을 지우고 미확인을 알린다. */
export async function revokeChatGpt(o:{login:SavedChatGptLogin;fetch:Fetch;sleep:(ms:number)=>Promise<void>}):Promise<boolean>{
 for(let n=0;n<3;n++){
  if(n)await o.sleep(1000*n);
  try{
   const found=await o.fetch(issuer+'/.well-known/openid-configuration',{redirect:'error',signal:AbortSignal.timeout(30_000)});if(found.status!==200)continue;
   const value:any=await found.json(),url=typeof value?.revocation_endpoint==='string'?new URL(value.revocation_endpoint):null;
   if(!url||url.origin!==issuer||url.username||url.password)return false;
   const response=await form(o.fetch,url.href,{token:o.login.refreshToken,token_type_hint:'refresh_token',client_id:o.login.clientId});
   if(response.status===200)return true;if(response.status<500)return false;
  }catch{}
 }
 return false;
}
