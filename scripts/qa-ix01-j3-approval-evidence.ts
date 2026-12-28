import {createPublicKey,verify} from 'node:crypto';
import {canonicalJson,contentHash,parseWireJson} from '../contracts/canonical.ts';

export interface SignerPin {
  readonly spki: Uint8Array;
  readonly sha256: string;
}
export interface SignedRecord {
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
export function verifyJ3ApprovalDecision(expected:J3ApprovalEvidenceBinding,approval:SignedRecord,issuer:SignerPin,now:number){
  try{
    const {approvalId,attemptId,planSha256,sourceFilesSha256,gitSha256,dockerSha256,issuedAt,expiresAt}=expected;
    if(!id(approvalId)||!id(attemptId)||![planSha256,sourceFilesSha256,gitSha256,dockerSha256].every(sha256)||
       ![issuedAt,expiresAt,now].every(Number.isSafeInteger)||issuedAt<0||now<issuedAt||now>=expiresAt||
       expiresAt-issuedAt>1800000)return invalid();
    const approved=readSignedRecord(approval,issuer);
    if(canonicalJson(approved)!==canonicalJson({
      purpose:'IX01_J3_FOLLOWUP_APPROVAL_V1',approvalId,attemptId,planSha256,sourceFilesSha256,gitSha256,dockerSha256,issuedAt,expiresAt,
    }))return invalid();
    return contentHash(approval.json);
  }catch{return invalid();}
}

export function verifyJ3ApprovalEvidence(
  expected: J3ApprovalEvidenceBinding, approval: SignedRecord, consumption: SignedRecord,
  issuer: SignerPin, ledger: SignerPin, now: number,
){
  try{
    if(issuer.sha256===ledger.sha256)return invalid();
    const approvalSha256=verifyJ3ApprovalDecision(expected,approval,issuer,now);
    const {approvalId,attemptId,planSha256,issuedAt}=expected;
    const consumed=readSignedRecord(consumption,ledger) as {consumedAt?:unknown};
    const at=consumed?.consumedAt;
    if(typeof at!=='number'||!Number.isSafeInteger(at)||at<issuedAt||at>now||
       canonicalJson(consumed)!==canonicalJson({
         purpose:'IX01_J3_FOLLOWUP_CONSUMPTION_V1',approvalId,attemptId,planSha256,approvalSha256,consumedAt:at,status:'COMMITTED',
       }))return invalid();
    return Object.freeze({approvalSha256,consumptionSha256:contentHash(consumption.json),executionAuthorized:false as const});
  }catch{return invalid();}
}

/** Internal session for a separately authenticated platform transport. */
export function openJ3ApprovalSession(input:Readonly<{
  binding:J3ApprovalEvidenceBinding;
  decision:SignedRecord;
  issuer:SignerPin;
  ledger:SignerPin;
  sourceFiles:readonly Readonly<{path:string;sha256:string}>[];
  now():number;
  assertPlatformCurrent():void;
  consume(approvalSha256:string):Promise<SignedRecord>;
}>){
  const binding=Object.freeze({...input.binding}),decision=Object.freeze({...input.decision});
  const issuer={spki:Buffer.from(input.issuer.spki),sha256:input.issuer.sha256};
  const ledger={spki:Buffer.from(input.ledger.spki),sha256:input.ledger.sha256};
  const sourceFiles=Object.freeze(input.sourceFiles.map(row=>Object.freeze({path:row.path,sha256:row.sha256})));
  if(issuer.sha256===ledger.sha256||contentHash(canonicalJson(sourceFiles))!==binding.sourceFilesSha256)return invalid();
  let started=false,receipt:SignedRecord|undefined;
  const {now,assertPlatformCurrent,consume}=input;
  const assertCurrent=()=>{
    assertPlatformCurrent();
    return verifyJ3ApprovalDecision(binding,decision,issuer,now());
  };
  const approvalHash=assertCurrent();
  return Object.freeze({
    approvalHash,gitHash:binding.gitSha256,dockerHash:binding.dockerSha256,sourceFiles,
    assertCurrent,
    async consume(){
      if(started)return invalid();
      started=true;
      assertCurrent();
      const candidate=Object.freeze({...await consume(approvalHash)});
      assertCurrent();
      verifyJ3ApprovalEvidence(binding,decision,candidate,issuer,ledger,now());
      receipt=candidate;
    },
    assertConsumed(){
      if(!receipt)return invalid();
      assertCurrent();
      verifyJ3ApprovalEvidence(binding,decision,receipt,issuer,ledger,now());
    },
  });
}
