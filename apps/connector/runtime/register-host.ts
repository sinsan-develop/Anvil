import {randomBytes} from 'node:crypto';
import {isoV1,refV1,uuidV1} from '../../../contracts/runtime/validation-v1.ts';
import type {HostProofPayload} from '../../server/modules/connections/registration-proof.ts';
import type {TrustHttpsClient} from './trust-https.ts';
import type {WriterIdentity} from './writer-agent.ts';

type Client=Pick<TrustHttpsClient,'enroll'|'prove'|'exchange'|'find'>;
const code=(error:unknown)=>(error as Error).message,invalid=()=>Error('CONNECTOR_RESPONSE_INVALID');
/** 서버 안에서 난 오류도 저장됐는지 알 수 없으므로 같은 요청을 다시 보낸다. */
const unsure=(error:unknown)=>['CONNECTOR_RESULT_UNKNOWN','CONNECTOR_HTTPS_TIMEOUT'].includes(code(error))||code(error)==='CONNECTOR_REQUEST_FAILED'&&(error as {status?:number}).status!>=500;
/** 이 PC가 만든 일회 값으로 된 등록 요청이 화면에서 생길 때까지 묻는다. */
export async function findRegistration(o:{client:Pick<TrustHttpsClient,'find'>;code:string;until:number;sleep:(ms:number)=>Promise<void>;now?:()=>number}):Promise<Record<string,any>>{
 for(const now=o.now??Date.now;;){
  try{return await o.client.find(o.code);}catch(error){if(code(error)!=='NOT_FOUND'&&!unsure(error))throw error;}
  if(now()+3000>=o.until)throw Error('CONNECT_NOT_APPROVED');await o.sleep(3000);
 }
}
/** 일회 값으로 등록 시작 → PC 키 증명 → 화면에서 확인 → 등록 완료. 응답을 잃으면 같은 요청을 다시 보낸다. */
export async function registerHost(o:{client:Client;key:{publicKeySpki:string;fingerprint:string};sign:(payload:HostProofPayload)=>Promise<string>;registrationId:string;projectId:string;oneTimeCode:string;notify:(message:string)=>void;sleep:(ms:number)=>Promise<void>;now?:()=>number;proved?:string}):Promise<WriterIdentity>{
 const now=o.now??Date.now,nonce=()=>randomBytes(32).toString('base64url'),id=o.registrationId;let until=now()+60_000;
 const own=(payload:any)=>{if(payload?.registrationId!==id||payload.publicKeyFingerprint!==o.key.fingerprint)throw invalid();return payload as HostProofPayload;};
 const send=async<T>(work:(again:boolean)=>Promise<T>):Promise<T>=>{for(let again=false;;again=true)try{return await work(again);}catch(error){if(!unsure(error)||now()+3000>=until)throw error;await o.sleep(3000);}};
 const request={registrationId:id,oneTimeCode:o.oneTimeCode,observedHostFingerprint:o.key.fingerprint,clientNonce:nonce(),connectorVersion:'anvil-connector-1',publicKeySpki:o.key.publicKeySpki};
 const enrolled=await send(()=>o.client.enroll(request)),first=own(enrolled.challenge?.payload);
 // 첫 문제의 기한은 2분이지만 화면 확인은 등록 기한까지 할 수 있다. 승인 요청도 등록 기한으로 서명해야 서버가 받는다.
 const expiresAt=enrolled.registrationExpiresAt;if(!isoV1(expiresAt))throw invalid();until=Date.parse(expiresAt);
 const proof={challengeId:enrolled.challenge.id,payload:first,signature:await o.sign(first)};
 await send(async again=>{try{await o.client.prove(id,proof);}catch(error){if(!again||code(error)!=='CONNECTOR_PROOF_NOT_PENDING')throw error;}});
 o.notify(o.proved??'이 PC의 키를 증명했습니다. 화면에서 지문을 비교하고 확인을 눌러 주세요: '+o.key.fingerprint);
 for(;;){
  const payload={...first,clientNonce:nonce(),expiresAt},ask={kind:'CHALLENGE' as const,payload,signature:await o.sign(payload)};let fresh;
  try{fresh=await send(()=>o.client.exchange(id,ask));}
  catch(error){if(code(error)!=='CONNECTOR_HUMAN_CONFIRMATION_REQUIRED')throw error;if(now()+3000>=until)throw Error('CONNECTOR_CHALLENGE_EXPIRED');await o.sleep(3000);continue;}
  const second=own(fresh.challenge?.payload),answer={kind:'ISSUE' as const,challengeId:fresh.challenge.id,payload:second,signature:await o.sign(second)};
  const issued=await send(async again=>{try{return await o.client.exchange(id,answer);}catch(error){if(!again||code(error)!=='ALREADY_ISSUED_RECONCILE')throw error;const v=await o.client.find(o.oneTimeCode);if(v.state!=='ISSUED')throw invalid();return v;}});
  // 함께 오는 상태 조회용 자격은 15분짜리이고 쓰지 않으므로 보관하지 않는다.
  if(!refV1(issued.registrationRef)||!uuidV1(issued.connectorRef?.id)||issued.registrationRef.id!==id)throw invalid();
  return {installationId:second.installationId,projectId:o.projectId,registrationRef:issued.registrationRef,connectorId:issued.connectorRef.id,fingerprint:o.key.fingerprint};
 }
}
