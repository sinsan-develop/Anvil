import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {test} from 'node:test';
import {canonicalJson,contentHash} from '../../../contracts/canonical.ts';
import {verifyJ3ApprovalEvidence} from '../../../scripts/qa-ix01-j3-approval-evidence.ts';

function signer(){
  const keys=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const spki=keys.publicKey.export({format:'der',type:'spki'});
  return {
    pin:{spki,sha256:contentHash(spki)},
    record(value:object){
      const json=canonicalJson(value);
      return {json,signature:sign('sha256',Buffer.from(json),{key:keys.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')};
    },
  };
}

const binding={
  approvalId:'approval-one',attemptId:'attempt-one',planSha256:'a'.repeat(64),
  sourceFilesSha256:'b'.repeat(64),gitSha256:'c'.repeat(64),dockerSha256:'d'.repeat(64),
  issuedAt:1000,expiresAt:2000,
};
const now=1500;

test('J3 verifies an external approval and an independently signed committed receipt for the exact attempt',()=>{
  const issuer=signer(),ledger=signer();
  const approval=issuer.record({purpose:'IX01_J3_FOLLOWUP_APPROVAL_V1',...binding});
  const consumption=ledger.record({
    purpose:'IX01_J3_FOLLOWUP_CONSUMPTION_V1',approvalId:binding.approvalId,attemptId:binding.attemptId,
    planSha256:binding.planSha256,approvalSha256:contentHash(approval.json),consumedAt:1400,status:'COMMITTED',
  });
  assert.deepEqual(verifyJ3ApprovalEvidence(binding,approval,consumption,issuer.pin,ledger.pin,now),{
    approvalSha256:contentHash(approval.json),consumptionSha256:contentHash(consumption.json),executionAuthorized:false,
  });
});

test('J3 rejects replay across attempts, mismatched pins, altered evidence and ambiguous consumption',()=>{
  const issuer=signer(),ledger=signer();
  const approval=issuer.record({purpose:'IX01_J3_FOLLOWUP_APPROVAL_V1',...binding});
  const receipt={
    purpose:'IX01_J3_FOLLOWUP_CONSUMPTION_V1',approvalId:binding.approvalId,attemptId:binding.attemptId,
    planSha256:binding.planSha256,approvalSha256:contentHash(approval.json),consumedAt:1400,status:'COMMITTED',
  };
  const consumption=ledger.record(receipt);
  const rejects=(work:()=>unknown)=>assert.throws(work,{message:'IX01_J3_APPROVAL_EVIDENCE_INVALID'});
  for(const expected of [{...binding,attemptId:'other-attempt'},{...binding,sourceFilesSha256:'e'.repeat(64)}]){
    rejects(()=>verifyJ3ApprovalEvidence(expected,approval,consumption,issuer.pin,ledger.pin,now));
  }
  for(const invalidReceipt of [
    ledger.record({...receipt,status:'UNKNOWN'}),ledger.record({...receipt,consumedAt:now+1}),
    ledger.record({...receipt,approvalSha256:'e'.repeat(64)}),issuer.record(receipt),
    {...consumption,json:consumption.json.replace('attempt-one','attempt-two')},
  ]){
    rejects(()=>verifyJ3ApprovalEvidence(binding,approval,invalidReceipt,issuer.pin,ledger.pin,now));
  }
  rejects(()=>verifyJ3ApprovalEvidence(binding,approval,consumption,issuer.pin,issuer.pin,now));
  rejects(()=>verifyJ3ApprovalEvidence(binding,approval,consumption,{...issuer.pin,sha256:'0'.repeat(64)},ledger.pin,now));
  rejects(()=>verifyJ3ApprovalEvidence(binding,approval,consumption,issuer.pin,ledger.pin,binding.expiresAt));
});
