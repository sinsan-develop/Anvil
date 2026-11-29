import {createPublicKey,verify} from 'node:crypto';
import {canonicalJson,contentHash,parseWireJson} from '../contracts/canonical.ts';

interface SignerPin {
  readonly spki: Uint8Array;
  readonly sha256: string;
}
interface SignedRecord {
  readonly json: string;
  readonly signature: string;
}
export interface J3ApprovalEvidenceBinding {
  readonly approvalId: string;
  readonly attemptId: string;
  readonly planSha256: string;
  readonly sourceFilesSha256: string;
  readonly gitSha256: string;
  readonly dockerSha256: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
}
const sha256 = (value: string) => typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const id = (value: string) => typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const invalid = (): never => { throw Error('IX01_J3_APPROVAL_EVIDENCE_INVALID'); };

function readSignedRecord(record: SignedRecord, signer: SignerPin): unknown {
  if(typeof record.json!=='string'||record.json.length>4096||Buffer.byteLength(record.json)>4096||
     typeof record.signature!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(record.signature)||
     signer.spki.byteLength!==91||!sha256(signer.sha256))return invalid();
  const spki=Buffer.from(signer.spki),signature=Buffer.from(record.signature,'base64url');
  if(contentHash(spki)!==signer.sha256||signature.length!==64||signature.toString('base64url')!==record.signature)return invalid();
  const key=createPublicKey({key:spki,format:'der',type:'spki'});
  if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1'||
     !key.export({format:'der',type:'spki'}).equals(spki)||
     !verify('sha256',Buffer.from(record.json),{key,dsaEncoding:'ieee-p1363'},signature))return invalid();
  const value=parseWireJson(record.json);
  if(canonicalJson(value)!==record.json)return invalid();
  return value;
}

/**
 * Verifies evidence from two independently pinned signers. The protected
 * platform must supply both pins and the expected attempt; this function
 * neither consumes an approval nor authorizes any effects.
 */
export function verifyJ3ApprovalEvidence(
  expected: J3ApprovalEvidenceBinding, approval: SignedRecord, consumption: SignedRecord,
  issuer: SignerPin, ledger: SignerPin, now: number,
){
  try{
    const {approvalId,attemptId,planSha256,sourceFilesSha256,gitSha256,dockerSha256,issuedAt,expiresAt}=expected;
    if(!id(approvalId)||!id(attemptId)||![planSha256,sourceFilesSha256,gitSha256,dockerSha256].every(sha256)||
       ![issuedAt,expiresAt,now].every(Number.isSafeInteger)||issuedAt<0||now<issuedAt||now>=expiresAt||
       expiresAt-issuedAt>1800000||issuer.sha256===ledger.sha256)return invalid();
    const approved=readSignedRecord(approval,issuer);
    if(canonicalJson(approved)!==canonicalJson({
      purpose:'IX01_J3_FOLLOWUP_APPROVAL_V1',approvalId,attemptId,planSha256,sourceFilesSha256,gitSha256,dockerSha256,issuedAt,expiresAt,
    }))return invalid();
    const consumed=readSignedRecord(consumption,ledger) as {consumedAt?:unknown};
    const at=consumed?.consumedAt,approvalSha256=contentHash(approval.json);
    if(typeof at!=='number'||!Number.isSafeInteger(at)||at<issuedAt||at>now||
       canonicalJson(consumed)!==canonicalJson({
         purpose:'IX01_J3_FOLLOWUP_CONSUMPTION_V1',approvalId,attemptId,planSha256,approvalSha256,consumedAt:at,status:'COMMITTED',
       }))return invalid();
    return Object.freeze({approvalSha256,consumptionSha256:contentHash(consumption.json),executionAuthorized:false as const});
  }catch{return invalid();}
}
