import assert from 'node:assert/strict';
import test from 'node:test';
import {ownTargets,readWorkTargets} from '../../../apps/web/src/features/session-detail/agent-work.ts';

const ref={id:'a0000000-0000-4000-8000-000000000001',version:1,contentHash:'a'.repeat(64)},scope=(access:string)=>({targets:[{relativePath:'src/a.ts',access}]});
test('임무에 파일 범위가 있거나 하위 임무면 계획을 읽지 않는다',async()=>{
 assert.deepEqual(ownTargets({allowedScopes:[scope('WRITE')],parentAssignmentRef:null}),['src/a.ts']);assert.deepEqual(ownTargets({allowedScopes:[scope('READ')],parentAssignmentRef:null}),[]);
 assert.deepEqual(ownTargets({allowedScopes:[],parentAssignmentRef:ref}),[]);assert.equal(ownTargets({allowedScopes:[],parentAssignmentRef:null}),null);
 const client={get:async()=>{throw Error('계획을 읽으면 안 된다');}} as any;
 assert.deepEqual(await readWorkTargets(client,{confirmed:{snapshot:{definition:{allowedScopes:[scope('WRITE')],parentAssignmentRef:null}}}} as any),['src/a.ts']);
});
