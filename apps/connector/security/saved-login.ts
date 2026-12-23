import {refreshChatGpt,revokeChatGpt,type SavedChatGptLogin} from './chatgpt-sign-in.ts';

type Store={load():Promise<SavedChatGptLogin|null>;save(login:SavedChatGptLogin):Promise<void>;delete():Promise<void>};
type Fetch=(url:string,init?:RequestInit)=>Promise<Response>;
/** 보관한 로그인으로 접근 토큰을 새로 받는다. 보관한 것이 없으면 null. 더는 쓸 수 없다고 확인된 토큰만 지운다. */
export async function savedAccessToken(o:{store:Store;fetch:Fetch;now:()=>number}):Promise<string|null>{
 const login=await o.store.load();if(!login)return null;
 try{return (await refreshChatGpt({login,now:o.now,fetch:o.fetch,keep:v=>o.store.save(v)})).accessToken();}
 catch(error){if((error as Error).message==='CHATGPT_SIGN_IN_REQUIRED')await o.store.delete();throw error;}
}
/** 폐기를 요청한 뒤 결과와 상관없이 이 PC에서 지운다. NONE은 보관한 로그인이 없었다는 뜻이다. */
export async function endSavedLogin(o:{store:Store;fetch:Fetch;sleep:(ms:number)=>Promise<void>}):Promise<'NONE'|'REVOKED'|'NOT_CONFIRMED'>{
 let login:SavedChatGptLogin|null=null,readable=true;try{login=await o.store.load();}catch{readable=false;}
 const revoked=login!==null&&await revokeChatGpt({login,fetch:o.fetch,sleep:o.sleep});await o.store.delete();
 return revoked?'REVOKED':login===null&&readable?'NONE':'NOT_CONFIRMED';
}
