import {invokeProtectedHost} from '../runtime/windows-host.ts';
import type {ProtectedHostOptions} from '../runtime/windows-host.ts';
import type {SavedChatGptLogin} from './chatgpt-sign-in.ts';

/** ChatGPT 갱신용 토큰의 보호 저장. 서명 키 저장소와 도우미·폴더를 나눈다. */
export class WindowsTokenStore{
 readonly options:ProtectedHostOptions;
 constructor(options:ProtectedHostOptions){this.options={...options};}
 async save(login:SavedChatGptLogin):Promise<void>{if((await this.#call({operation:'SAVE',login})).saved!==true)throw Error('TOKEN_STORE_FAILED');}
 async load():Promise<SavedChatGptLogin|null>{
  const {login}=await this.#call({operation:'LOAD'}) as {login:any};if(login===null)return null;
  if(!login||Object.keys(login).sort().join()!=='clientId,hostId,refreshToken,schemaVersion,scope,subject'||login.schemaVersion!==1||['clientId','hostId','refreshToken','scope','subject'].some(k=>typeof login[k]!=='string'))throw Error('TOKEN_STORE_FAILED');
  return login;
 }
 async delete():Promise<void>{if((await this.#call({operation:'DELETE'})).deleted!==true)throw Error('TOKEN_STORE_FAILED');}
 async #call(request:Record<string,unknown>){return invokeProtectedHost(this.options,request).catch(()=>{throw Error('TOKEN_STORE_FAILED');});}
}
