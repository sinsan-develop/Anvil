import assert from 'node:assert/strict';
import {test} from 'node:test';
import {materialRules} from '../../../apps/server/modules/access/project-command.ts';
import {policyEditorOperations} from '../../../apps/web/src/features/connections/policy-editor-profile.ts';
import {connectPermissions,connectPolicyRules} from '../../../apps/web/src/features/connections/pc-connect.ts';
const user='22222222-2222-4222-8222-222222222222',pid='11111111-1111-4111-8111-111111111111',now=Date.parse('2026-12-24T00:00:00.000Z'),all=connectPermissions.map(([v])=>v);
const rule=(ruleId:string,operations:string[],disposition='AUTO',ms=3_600_000,extra={})=>({ruleId,subjectRef:{kind:'HUMAN',userId:user},operations,targetScopes:[{kind:'PROJECT',projectId:pid}],disposition,limitPolicyRef:null,expiresAt:new Date(now+ms).toISOString(),...extra}),merge=(rules:any[])=>connectPolicyRules(rules,user,pid,now);

test('모자란 권한만 이 프로젝트의 규칙 하나로 더하고, 서버가 받지 않는 이전 담당의 규칙과 끝난 규칙은 보내지 않는다',()=>{
 const kept=[rule('A',['saveSourceRoot','exportProject'])],others=[...kept,rule('B',['registerConnector'],'DENY',-1),rule('D',all,'DENY',1000,{subjectRef:{kind:'HUMAN',userId:pid}})],next=merge(others)!;
 assert.deepEqual(next.slice(0,1),kept);assert.equal(next.length,2);assert.deepEqual(next[1]!.operations,all.filter(v=>v!=='saveSourceRoot'));assert.deepEqual(next[1]!.targetScopes,[{kind:'PROJECT',projectId:pid}]);assert.equal(merge(next),null);
 assert.doesNotThrow(()=>materialRules(next,pid,user,new Date(now)));assert.throws(()=>materialRules(others,pid,user,new Date(now)),{message:'POLICY_INPUT_INVALID'});
 const elsewhere=rule('C',all,'DENY',1000,{targetScopes:[{kind:'PROJECT',projectId:user}]});assert.deepEqual(merge([elsewhere])![0],elsewhere,'다른 범위의 규칙은 몰래 지우지 않는다');
});
test('이미 충분하면 바꾸지 않고, 곧 끝나거나 겹치는 자기 규칙만 고친다',()=>{
 const own=merge([])!;assert.equal(merge([rule('A',all)]),null);const soon={...own[0]!,expiresAt:new Date(now+60_000).toISOString()};
 const renewed=merge([soon])!;assert.equal(renewed.length,1);assert.ok(Date.parse(renewed[0]!.expiresAt)>now+86_400_000);
 assert.deepEqual(merge([own[0]!,rule('A',all)]),[rule('A',all)]);
});
test('막는 규칙, 승인이 필요한 규칙, 겹친 쓰기 규칙이 있으면 저장하지 않고 알린다',()=>{
 assert.throws(()=>merge([rule('A',['registerConnector'],'DENY')]),{code:'PC_CONNECT_POLICY_DENIED'});assert.throws(()=>merge([rule('A',['registerConnector'],'REQUIRE_APPROVAL')]),{code:'PC_CONNECT_POLICY_APPROVAL'});
 assert.throws(()=>merge([rule('A',all),rule('B',['readProjectWriterAuthority'])]),{code:'PC_CONNECT_POLICY_DUPLICATE'});
});
test('연결이 주는 권한은 모두 정책 화면에서도 볼 수 있다',()=>{
 const known=new Set<string>(Object.values(policyEditorOperations).flatMap(rows=>rows.map(([op])=>op)));for(const op of all)assert.ok(known.has(op),op);
});
