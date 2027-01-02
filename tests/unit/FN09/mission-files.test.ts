import assert from 'node:assert/strict';
import test from 'node:test';
import {exactFilesV1,missionTargetsV1} from '../../../contracts/runtime/mission-files-v1.ts';
import {missionPrompt} from '../../../apps/server/modules/executions/mission-prompt.ts';

const ref={id:'a0000000-0000-4000-8000-000000000001',version:1,contentHash:'a'.repeat(64)};
const scope=(...targets:[string,'READ'|'WRITE'][])=>({sourceRootRef:ref,mappingRef:null,observationRef:ref,baselineRef:ref,targets:targets.map(([relativePath,access])=>({relativePath,kind:'FILE' as const,access,recursive:false as const}))});
test('계획의 허용 파일은 모두 정확한 파일 경로일 때만 쓴다',()=>{
 assert.deepEqual(exactFilesV1(['src/a.ts','Dockerfile','문서/설계.md']),['src/a.ts','Dockerfile','문서/설계.md']);
 for(const bad of [[],['src/**'],['src/a.ts','src/*.ts'],['src/'],['../a'],['/a'],['C:/a'],['a\\b'],[' a.ts'],['a.ts '],['\u3000a.ts'],['\u00a0a.ts'],['src/CON.txt'],['src/A.ts','src/a.ts'],['a.ts','a.ts'],Array.from({length:201},(_,n)=>`f${n}`),null,'a.ts',[1]])assert.equal(exactFilesV1(bad),null,JSON.stringify(bad)?.slice(0,60));
});
test('임무에 파일 범위가 있으면 계획의 파일로 넓히지 않는다',()=>{
 const plan=['src/a.ts','src/b.ts'];
 assert.deepEqual(missionTargetsV1({allowedScopes:[scope(['src/a.ts','WRITE'],['src/c.ts','READ'])],parentAssignmentRef:null},plan),['src/a.ts']);
 assert.deepEqual(missionTargetsV1({allowedScopes:[scope(['src/a.ts','READ'])],parentAssignmentRef:null},plan),[]);
 assert.deepEqual(missionTargetsV1({allowedScopes:[],parentAssignmentRef:null},plan),plan);
 assert.deepEqual(missionTargetsV1({allowedScopes:[],parentAssignmentRef:null},null),[]);
});
test('다른 폴더에 같은 경로가 있으면 전처럼 겹친 채로 돌려줘 저장할 때 거절되게 한다',()=>{
 assert.deepEqual(missionTargetsV1({allowedScopes:[scope(['src/a.ts','WRITE']),scope(['src/a.ts','WRITE'])],parentAssignmentRef:null},null),['src/a.ts','src/a.ts']);
});
test('상위 임무가 있으면 계획의 파일을 물려받지 않는다',()=>{
 assert.deepEqual(missionTargetsV1({allowedScopes:[],parentAssignmentRef:ref},['src/a.ts']),[]);
});
test('이해 확인 글은 계획에서 온 파일도 나중에 바꿀 파일로 적는다',()=>{
 const definition={purpose:'p',goal:'g',ownerRole:'r',inputs:['i'],outputs:['o'],included:['i'],excluded:['e'],acceptanceCriteria:['a'],verificationRequirements:['v'],integrationResponsibility:'x',allowedScopes:[],parentAssignmentRef:null} as any;
 assert.match(missionPrompt({definition,context:null,previous:null,planFiles:['src/new.ts']}),/나중에 바꿀 파일\(이번에는 바꾸지 않음\): src\/new\.ts \(WRITE\)/);
 assert.match(missionPrompt({definition,context:null,previous:null}),/나중에 바꿀 파일\(이번에는 바꾸지 않음\): \(적힌 것 없음\)/);
});
