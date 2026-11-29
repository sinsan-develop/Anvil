import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {test} from 'node:test';
import {canonicalJson,contentHash} from '../../../contracts/canonical.ts';
import {openJ3ApprovalSession,verifyJ3ApprovalEvidence} from '../../../scripts/qa-ix01-j3-approval-evidence.ts';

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

test('J3 session cannot consume before approval verification or retry uncertain consumption',async()=>{
  const issuer=signer(),ledger=signer();
  const sourceFiles=[{path:'scripts/qa-ix01-current-journey.ts',sha256:'e'.repeat(64)}];
  const approvedBinding={...binding,sourceFilesSha256:contentHash(canonicalJson(sourceFiles))};
  const decision=issuer.record({purpose:'IX01_J3_FOLLOWUP_APPROVAL_V1',...approvedBinding});
  let calls=0,clock=now;
  const platform={
    binding:approvedBinding,decision,issuer:issuer.pin,ledger:ledger.pin,sourceFiles,
    now:()=>clock,assertPlatformCurrent(){},
    async consume(approvalSha256:string){
      calls++;
      return ledger.record({
        purpose:'IX01_J3_FOLLOWUP_CONSUMPTION_V1',approvalId:binding.approvalId,attemptId:binding.attemptId,
        planSha256:binding.planSha256,approvalSha256,consumedAt:1400,status:'COMMITTED',
      });
    },
  };
  assert.throws(()=>openJ3ApprovalSession({...platform,sourceFiles:[]}),/IX01_J3_APPROVAL_EVIDENCE_INVALID/);
  assert.throws(()=>openJ3ApprovalSession({...platform,decision:{...decision,json:decision.json+' '}}),/IX01_J3_APPROVAL_EVIDENCE_INVALID/);
  assert.equal(calls,0);
  const committed=openJ3ApprovalSession(platform);
  assert.throws(()=>committed.assertConsumed(),/IX01_J3_APPROVAL_EVIDENCE_INVALID/);
  await committed.consume();
  committed.assertConsumed();
  await assert.rejects(committed.consume(),/IX01_J3_APPROVAL_EVIDENCE_INVALID/);
  const uncertain=openJ3ApprovalSession({...platform,async consume(){calls++;throw Error('UNKNOWN');}});
  await assert.rejects(uncertain.consume(),/UNKNOWN/);
  assert.throws(()=>uncertain.assertConsumed(),/IX01_J3_APPROVAL_EVIDENCE_INVALID/);
  await assert.rejects(uncertain.consume(),/IX01_J3_APPROVAL_EVIDENCE_INVALID/);
  assert.equal(calls,2);
  clock=binding.expiresAt;
  assert.throws(()=>committed.assertConsumed(),/IX01_J3_APPROVAL_EVIDENCE_INVALID/);
});
