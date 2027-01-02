import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ApiError} from '../../../apps/web/src/api/client.ts';
import {PlanFilesView,readDraftPlanFiles} from '../../../apps/web/src/features/workspace/assignment-plan-files.ts';

const ref={id:'a0000000-0000-4000-8000-000000000001',version:1,contentHash:'a'.repeat(64)};
const view=(value:Parameters<typeof PlanFilesView>[0])=>renderToStaticMarkup(createElement(PlanFilesView,value));
test('확정하기 전에 바꿀 수 있게 되는 파일을 모두 보여 준다',()=>{
 const html=view({files:['src/b.ts','package.json'],failure:null});assert.match(html,/src\/b\.ts/);assert.match(html,/package\.json/);assert.match(html,/확정하면/);
});
test('정확한 경로가 아니거나 읽지 못했으면 그렇게 알린다',()=>{
 assert.match(view({files:[],failure:null}),/정확한 파일 경로/);assert.match(view({files:null,failure:'NETWORK_FAILED'}),/NETWORK_FAILED/);assert.match(view({files:null,failure:null}),/확인 중/);
});
test('임무에 파일 범위가 있거나 하위 임무면 계획을 읽지 않고, 원문이 다르면 거절한다',async()=>{
 const client={get:async()=>{throw new ApiError('ASSERT_NOT_READ');}} as any,draft=(definition:object)=>({projectId:ref.id,ref,snapshot:{definition,basis:{}}}) as any;
 assert.equal(await readDraftPlanFiles(client,draft({allowedScopes:[{}],parentAssignmentRef:null})),null);
 assert.equal(await readDraftPlanFiles(client,draft({allowedScopes:[],parentAssignmentRef:ref})),null);
 await assert.rejects(readDraftPlanFiles(client,draft({allowedScopes:[],parentAssignmentRef:null,taskRef:{}})),{code:'ASSIGNMENT_PLAN_ORIGINAL_UNVERIFIED'});
});
