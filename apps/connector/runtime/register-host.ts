import {randomBytes} from 'node:crypto';
import {refV1,uuidV1} from '../../../contracts/runtime/validation-v1.ts';
import type {HostProofPayload} from '../../server/modules/connections/registration-proof.ts';
import type {TrustHttpsClient} from './trust-https.ts';
import type {WriterIdentity} from './writer-agent.ts';

/** 화면에서 코드 발급 → PC 키 증명 → 화면에서 지문 확인 → 등록 완료. 이미 있는 등록 규약을 그대로 쓴다. */
export async function registerHost(o:{client:Pick<TrustHttpsClient,'enroll'|'prove'|'exchange'>;key:{publicKeySpki:string;fingerprint:string};sign:(payload:HostProofPayload)=>Promise<string>;registrationId:string;projectId:string;oneTimeCode:string;notify:(message:string)=>void;sleep:(ms:number)=>Promise<void>;now?:()=>number}):Promise<WriterIdentity>{
 const now=o.now??Date.now,nonce=()=>randomBytes(32).toString('base64url'),id=o.registrationId,invalid=()=>Error('CONNECTOR_RESPONSE_INVALID');
 const own=(payload:any)=>{if(payload?.registrationId!==id||payload.publicKeyFingerprint!==o.key.fingerprint)throw invalid();return payload as HostProofPayload;};
 const enrolled=await o.client.enroll({registrationId:id,oneTimeCode:o.oneTimeCode,observedHostFingerprint:o.key.fingerprint,clientNonce:nonce(),connectorVersion:'anvil-connector-1',publicKeySpki:o.key.publicKeySpki});
 const first=own(enrolled.challenge?.payload);await o.client.prove(id,{challengeId:enrolled.challenge.id,payload:first,signature:await o.sign(first)});
 o.notify('이 PC의 키를 증명했습니다. 화면에서 지문을 비교하고 확인을 눌러 주세요: '+o.key.fingerprint);
 for(const until=Date.parse(first.expiresAt);;){
  const payload={...first,clientNonce:nonce()};let fresh;
  try{fresh=await o.client.exchange(id,{kind:'CHALLENGE',payload,signature:await o.sign(payload)});}
  catch(error){if((error as Error).message!=='CONNECTOR_HUMAN_CONFIRMATION_REQUIRED')throw error;if(now()+3000>=until)throw Error('CONNECTOR_CHALLENGE_EXPIRED');await o.sleep(3000);continue;}
  const second=own(fresh.challenge?.payload),issued=await o.client.exchange(id,{kind:'ISSUE',challengeId:fresh.challenge.id,payload:second,signature:await o.sign(second)});
  // 함께 오는 상태 조회용 자격은 15분짜리이고 쓰지 않으므로 보관하지 않는다.
  if(!refV1(issued.registrationRef)||!uuidV1(issued.connectorRef?.id)||issued.registrationRef.id!==id)throw invalid();
  return {installationId:second.installationId,projectId:o.projectId,registrationRef:issued.registrationRef,connectorId:issued.connectorRef.id,fingerprint:o.key.fingerprint};
 }
}
